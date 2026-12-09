/** Fixed star positions (deterministic — safe for React render purity). */
export const STAR_FIELD = Array.from({ length: 50 }, (_, i) => {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  const t = s - Math.floor(s);
  const u = Math.sin(i * 269.5 + 183.3) * 23421.6312;
  const v = u - Math.floor(u);
  const w = Math.sin(i * 419.2 + 95.4) * 91823.8841;
  const x = w - Math.floor(w);
  return {
    left: t * 100,
    top: v * 100,
    width: (x % 1) * 2 + 1,
    height: ((x * 1.7) % 1) * 2 + 1,
    animationDuration: ((t + v) % 1) * 3 + 2,
  };
});