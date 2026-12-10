export function rng(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => {
    // xorshift32
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

export const sum = (a) => { let s = 0; for (const v of a) s += v; return s; };

export function maxAbsDiff(a, b) {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
}

export function meanAbsDiff(a, b) {
  let m = 0;
  for (let i = 0; i < a.length; i++) m += Math.abs(a[i] - b[i]);
  return m / a.length;
}

/**
 * Random star shaped simple polygon: vertices at jittered, increasing angles
 * around a centre. The jitter keeps every angular gap below pi, so the centre
 * stays inside and the polygon can never cross itself.
 */
export function randomStarPolygon(r, cx, cy, n, rMin, rMax) {
  const angles = Array.from({ length: n }, (_, k) => ((k + 0.4 * r()) * 2 * Math.PI) / n);
  const pts = [];
  for (const a of angles) {
    const rad = rMin + r() * (rMax - rMin);
    pts.push(cx + rad * Math.cos(a), cy + rad * Math.sin(a));
  }
  return pts;
}

/** Distance from a point to a polyline. */
export function distToPolyline(pts, px, py) {
  let best = Infinity;
  if (pts.length === 2) return Math.hypot(px - pts[0], py - pts[1]);
  for (let i = 2; i < pts.length; i += 2) {
    const ax = pts[i - 2], ay = pts[i - 1], bx = pts[i], by = pts[i + 1];
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    best = Math.min(best, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
  }
  return best;
}
