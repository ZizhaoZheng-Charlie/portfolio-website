import { useEffect, useRef } from "react";
import type { ElectricTrailProps, TrailPoint } from "../types/electricTrail";
import {
  ambientScreenBolt,
  chainTrailBolt,
  fastFork,
  hash01,
  warpBolt,
  type BoltPoint,
} from "../lib/lightningBolt";

const TRAIL_TTL_MS = 4000;
const MOVE_TAIL_MS = 720;
const MAX_TRAIL_ANCHORS = 10;
const STOP_IDLE_MS = 90;
const STOP_FADE_MS = 680;
const AMBIENT_MIN_MS = 12000;
const AMBIENT_MAX_MS = 22000;

function traceSegment(
  ctx: CanvasRenderingContext2D,
  a: BoltPoint,
  b: BoltPoint
) {
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
}

function drawSegment(
  ctx: CanvasRenderingContext2D,
  a: BoltPoint,
  b: BoltPoint,
  color: string,
  alpha: number,
  flash: number
) {
  if (alpha <= 0.02) return;

  traceSegment(ctx, a, b);
  ctx.globalAlpha = alpha * (0.28 + flash * 0.15);
  ctx.strokeStyle = color;
  ctx.lineWidth = 3 + flash * 4;
  ctx.stroke();

  traceSegment(ctx, a, b);
  ctx.globalAlpha = alpha * (0.65 + flash * 0.2);
  ctx.strokeStyle = flash > 0.25 ? "#ffffff" : "#eefcff";
  ctx.lineWidth = 1 + flash * 0.6;
  ctx.stroke();
}

/** While moving: bright head, soft tail. */
function moveTrailAlpha(
  t: number,
  flicker: number,
  frame: number,
  seed: number
): number {
  const spatial = Math.pow(1 - t, 2.5);
  const pulse = 0.78 + hash01(frame, Math.floor(t * 40), seed) * 0.22;
  return spatial * pulse * flicker;
}

/** After stop: wipe from tail (t=1) toward cursor (t=0). */
function stopDissolveAlpha(
  t: number,
  progress: number,
  flicker: number
): number {
  const waveFront = 1 - progress;
  if (t > waveFront + 0.06) return 0;
  const edge = Math.min(1, (waveFront + 0.06 - t) / 0.12);
  const body = Math.pow(1 - t * 0.25, 1.4);
  return edge * body * flicker;
}

export const ElectricTrail = ({
  color = "#5CE1FF",
  trailLength = 28,
  intensity = 58,
  enabled = true,
  minDistance = 12,
  maxDistance = 40,
}: ElectricTrailProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const trailRef = useRef<TrailPoint[]>([]);
  const pendingRef = useRef<TrailPoint | null>(null);
  const rafFlushRef = useRef<number | undefined>(undefined);
  const animRef = useRef<number | undefined>(undefined);
  const frameRef = useRef(0);
  const ambientRef = useRef<{ points: BoltPoint[]; born: number; ttl: number } | null>(
    null
  );
  const nextAmbientAtRef = useRef(0);
  const sizeRef = useRef({ w: 0, h: 0 });
  const lastMoveAtRef = useRef(0);
  const stopFadeStartRef = useRef<number | null>(null);
  const fadeSnapshotRef = useRef<TrailPoint[] | null>(null);
  const flashEnergyRef = useRef(0);
  const speedRef = useRef(0);

  useEffect(() => {
    if (!enabled) return;

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true, desynchronized: true });
    if (!ctx) return;

    const syncSize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      sizeRef.current = { w, h };
      canvas.width = w;
      canvas.height = h;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    };

    const ensureAnim = () => {
      if (animRef.current === undefined) {
        animRef.current = requestAnimationFrame(draw);
      }
    };

    syncSize();
    nextAmbientAtRef.current =
      performance.now() +
      AMBIENT_MIN_MS +
      hash01(Date.now(), 1, 2) * (AMBIENT_MAX_MS - AMBIENT_MIN_MS);

    const flushPoint = () => {
      rafFlushRef.current = undefined;
      const pt = pendingRef.current;
      if (!pt) return;
      pendingRef.current = null;

      const prev = trailRef.current;
      if (prev.length === 0) {
        trailRef.current = [pt];
        ensureAnim();
        return;
      }

      const last = prev[0];
      const dist = Math.hypot(pt.x - last.x, pt.y - last.y);
      if (dist < minDistance) return;

      const dt = Math.max(10, pt.timestamp - last.timestamp);
      const speed = dist / dt;
      speedRef.current = speed;
      pt.speed = speed;
      flashEnergyRef.current = Math.min(
        1,
        flashEnergyRef.current * 0.5 + Math.min(0.85, speed * 1.1)
      );

      const next: TrailPoint[] = [pt];
      if (dist > maxDistance) {
        const steps = Math.ceil(dist / maxDistance);
        for (let i = 1; i < steps; i++) {
          const t = i / steps;
          next.push({
            x: last.x + (pt.x - last.x) * t,
            y: last.y + (pt.y - last.y) * t,
            timestamp: pt.timestamp - (steps - i) * 5,
          });
        }
      }
      trailRef.current = [...next, ...prev].slice(0, trailLength);
      lastMoveAtRef.current = pt.timestamp;
      stopFadeStartRef.current = null;
      fadeSnapshotRef.current = null;
      ensureAnim();
    };

    const onPointerMove = (e: PointerEvent) => {
      const t = Date.now();
      lastMoveAtRef.current = t;
      stopFadeStartRef.current = null;
      fadeSnapshotRef.current = null;
      pendingRef.current = { x: e.clientX, y: e.clientY, timestamp: t };
      ensureAnim();
      if (rafFlushRef.current === undefined) {
        rafFlushRef.current = requestAnimationFrame(flushPoint);
      }
    };

    const drawPolylineWithFade = (
      points: BoltPoint[],
      seed: number,
      frame: number,
      flicker: number,
      dissolving: boolean,
      stopFadeProgress: number,
      headFlash: number
    ) => {
      const n = points.length;
      if (n < 2) return;

      for (let i = 0; i < n - 1; i++) {
        const t = i / (n - 1);
        const tNext = (i + 1) / (n - 1);
        const midT = (t + tNext) / 2;
        let alpha = dissolving
          ? stopDissolveAlpha(midT, stopFadeProgress, flicker)
          : moveTrailAlpha(midT, flicker, frame, seed);
        const flash =
          midT < 0.12 ? headFlash * (1 - midT / 0.12) : 0;
        alpha *= 1 + flash * 0.35;
        drawSegment(ctx, points[i], points[i + 1], color, alpha, flash);
      }
    };

    const draw = (now: number) => {
      animRef.current = undefined;
      frameRef.current += 1;
      const { w, h } = sizeRef.current;
      const frame = frameRef.current;

      const isStopFading = stopFadeStartRef.current !== null;
      const idleMs = now - lastMoveAtRef.current;
      const moving = idleMs <= STOP_IDLE_MS;

      if (!isStopFading) {
        const ttl = moving ? MOVE_TAIL_MS : TRAIL_TTL_MS;
        trailRef.current = trailRef.current.filter(
          (p) => now - p.timestamp < ttl
        );
      }

      if (
        trailRef.current.length > 1 &&
        idleMs > STOP_IDLE_MS &&
        stopFadeStartRef.current === null
      ) {
        stopFadeStartRef.current = now;
        fadeSnapshotRef.current = [...trailRef.current];
        ensureAnim();
      }

      let stopFadeProgress = 0;
      const dissolving = stopFadeStartRef.current !== null;
      if (dissolving) {
        stopFadeProgress = Math.min(
          1,
          (now - stopFadeStartRef.current!) / STOP_FADE_MS
        );
        if (stopFadeProgress >= 1) {
          trailRef.current = [];
          fadeSnapshotRef.current = null;
          stopFadeStartRef.current = null;
        }
      }

      const drawTrail = fadeSnapshotRef.current ?? trailRef.current;
      const hasTrail = drawTrail.length > 1;

      if (now >= nextAmbientAtRef.current && !hasTrail) {
        const seed = (Math.floor(now) ^ (frame << 2)) | 0;
        ambientRef.current = {
          points: ambientScreenBolt(w, h, seed),
          born: now,
          ttl: 160,
        };
        nextAmbientAtRef.current =
          now +
          AMBIENT_MIN_MS +
          hash01(now, seed, 5) * (AMBIENT_MAX_MS - AMBIENT_MIN_MS);
      }

      const amb = ambientRef.current;
      const ambAlive = amb !== null && (now - amb.born) / amb.ttl < 1;
      if (amb && !ambAlive) ambientRef.current = null;

      if (!hasTrail && !ambAlive && !dissolving) {
        ctx.clearRect(0, 0, w, h);
        return;
      }

      ctx.clearRect(0, 0, w, h);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.globalCompositeOperation = "lighter";

      const flicker = 0.72 + hash01(frame >> 1, 0, 9) * 0.28;
      flashEnergyRef.current *= moving ? 0.88 : 0.93;

      if (ambAlive && amb) {
        const life = (now - amb.born) / amb.ttl;
        const flash = life < 0.2 ? 1 - life / 0.2 : (1 - life) / 0.8;
        const n = amb.points.length;
        for (let i = 0; i < n - 1; i++) {
          drawSegment(ctx, amb.points[i], amb.points[i + 1], color, flash * 0.65, 0);
        }
      }

      if (drawTrail.length > 1) {
        const anchors: BoltPoint[] = drawTrail
          .slice(0, MAX_TRAIL_ANCHORS + 1)
          .map((p) => ({ x: p.x, y: p.y }));
        const seed = (drawTrail[0].timestamp | 0) ^ drawTrail.length;
        const ampScale = 0.45 + intensity / 160;
        let poly = chainTrailBolt(anchors, MAX_TRAIL_ANCHORS, ampScale, seed);

        const headSpeed = drawTrail[0].speed ?? speedRef.current;
        const warp = moving && !dissolving ? 2.5 + Math.min(5, headSpeed * 3) : 0;
        if (warp > 0) {
          poly = warpBolt(poly, seed, frame, warp);
        }

        const headFlash = flashEnergyRef.current * (0.4 + Math.min(0.6, headSpeed));
        drawPolylineWithFade(
          poly,
          seed,
          frame,
          flicker,
          dissolving,
          stopFadeProgress,
          dissolving ? 0 : headFlash
        );

        if (moving && !dissolving && headFlash > 0.2 && poly.length > 4) {
          const at = poly[Math.min(3, poly.length - 2)];
          const next = poly[Math.min(4, poly.length - 1)];
          const angle =
            Math.atan2(next.y - at.y, next.x - at.x) +
            (hash01(seed, frame, 8) - 0.5) * 1.1;
          const fork = fastFork(at, angle, 12 + headFlash * 14, seed + frame);
          drawPolylineWithFade(
            fork,
            seed + 1,
            frame,
            flicker * 0.85,
            false,
            0,
            0
          );
        }

        const head = drawTrail[0];
        const headAlpha = dissolving
          ? stopDissolveAlpha(0, stopFadeProgress, flicker) * 0.9
          : flicker * (0.85 + headFlash * 0.15);
        if (headAlpha > 0.04) {
          ctx.globalAlpha = headAlpha;
          ctx.fillStyle = "#ffffff";
          ctx.beginPath();
          ctx.arc(head.x, head.y, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";

      if (hasTrail || dissolving || ambAlive) {
        animRef.current = requestAnimationFrame(draw);
      }
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("resize", syncSize);

    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("resize", syncSize);
      if (rafFlushRef.current !== undefined) {
        cancelAnimationFrame(rafFlushRef.current);
      }
      if (animRef.current !== undefined) {
        cancelAnimationFrame(animRef.current);
      }
    };
  }, [enabled, trailLength, minDistance, maxDistance, intensity, color]);

  if (!enabled) return null;

  return (
    <canvas
      ref={canvasRef}
      className="fixed inset-0 pointer-events-none z-[35]"
      aria-hidden
    />
  );
};