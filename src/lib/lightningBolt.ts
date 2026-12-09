export type BoltPoint = { x: number; y: number };

export function hash01(x: number, y: number, salt: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233 + salt * 43.758) * 43758.5453;
  return s - Math.floor(s);
}

/** Fixed-cost zigzag (~7 verts). No recursion — stays fast every frame. */
export function fastBoltSegment(
  start: BoltPoint,
  end: BoltPoint,
  amplitude: number,
  seed: number,
  kinks = 5
): BoltPoint[] {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const amp = Math.min(amplitude, len * 0.45);

  const points: BoltPoint[] = [start];
  for (let k = 1; k <= kinks; k++) {
    const t = k / (kinks + 1);
    const envelope = 1 - Math.abs(t - 0.5) * 1.35;
    const jitter = (hash01(seed, k, 2) - 0.5) * 2 * amp * envelope;
    points.push({
      x: start.x + dx * t + nx * jitter,
      y: start.y + dy * t + ny * jitter,
    });
  }
  points.push(end);
  return points;
}

/** Shift kinks each frame — endpoints stay fixed (cheap living lightning). */
export function warpBolt(
  points: BoltPoint[],
  seed: number,
  frame: number,
  strength: number
): BoltPoint[] {
  if (points.length < 3 || strength <= 0) return points;

  const out: BoltPoint[] = new Array(points.length);
  out[0] = points[0];
  out[points.length - 1] = points[points.length - 1];

  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const next = points[i + 1];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const w =
      (hash01(seed, i, frame) - 0.5) * 2 * strength +
      (hash01(frame, seed, i) - 0.5) * strength * 0.45;
    out[i] = { x: points[i].x + nx * w, y: points[i].y + ny * w };
  }

  return out;
}

export function fastFork(
  origin: BoltPoint,
  angle: number,
  length: number,
  seed: number
): BoltPoint[] {
  const end: BoltPoint = {
    x: origin.x + Math.cos(angle) * length,
    y: origin.y + Math.sin(angle) * length,
  };
  return fastBoltSegment(origin, end, length * 0.22, seed, 3);
}

/** One continuous bolt along the pointer trail (shared seed = no broken joints). */
export function chainTrailBolt(
  anchors: BoltPoint[],
  maxSegments: number,
  amplitudeScale: number,
  seed: number
): BoltPoint[] {
  const limit = Math.min(Math.max(0, anchors.length - 1), maxSegments);
  if (limit === 0) {
    return anchors.length > 0 ? [{ x: anchors[0].x, y: anchors[0].y }] : [];
  }

  const out: BoltPoint[] = [{ x: anchors[0].x, y: anchors[0].y }];
  for (let i = 0; i < limit; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    const amp = Math.min(20, (5 + segLen * 0.12) * amplitudeScale);
    const seg = fastBoltSegment(a, b, amp, seed + i * 23, 3);
    out.push(...seg.slice(1));
  }
  return out;
}

export function ambientScreenBolt(
  width: number,
  height: number,
  seed: number
): BoltPoint[] {
  const x1 = hash01(seed, 1, 0) * width * 0.65 + width * 0.18;
  const x2 = x1 + (hash01(seed, 2, 0) - 0.5) * width * 0.28;
  return fastBoltSegment(
    { x: x1, y: -12 },
    { x: x2, y: height + 12 },
    38 + hash01(seed, 3, 0) * 42,
    seed,
    7
  );
}