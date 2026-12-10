// Stroker: turns flattened polylines into fillable outlines.
//
// An open polyline of half width w becomes ONE closed contour:
//   left offset forward, end cap, left offset of the reversed polyline
//   (which is the right side), start cap.
// A closed polyline becomes TWO contours, the left offset loop and the right
// offset loop, which run in opposite directions so the nonzero rule fills the
// band between them and leaves the hole empty.
//
// Joins: on the outer side of a turn we emit the miter, round or bevel
// geometry. On the inner side we route the outline through the vertex itself
// (the "pivot" trick used by Skia and others). That leaves a small loop that
// overlaps the stroke body with the same orientation, so under nonzero it
// adds winding where coverage is already full and never opens a gap, no
// matter how short the neighbouring segments are.

import { NONZERO } from './raster.js';

export const JOINS = ['miter', 'round', 'bevel'];
export const CAPS = ['butt', 'round', 'square'];

export function strokePolylines(polys, opts = {}) {
  const {
    width = 1,
    join = 'miter',
    cap = 'butt',
    miterLimit = 4,
    tolerance = 0.05,
  } = opts;
  if (!JOINS.includes(join)) throw new RangeError(`unknown join '${join}'`);
  if (!CAPS.includes(cap)) throw new RangeError(`unknown cap '${cap}'`);
  const hw = width / 2;
  const out = [];
  if (!(hw > 0)) return out;
  const ctx = { hw, join, cap, miterLimit, tol: tolerance };
  for (const poly of polys) {
    const pts = dedupe(poly.pts, poly.closed);
    if (pts.length === 2) {
      const dot = dotCap(pts[0], pts[1], ctx);
      if (dot) out.push({ pts: dot, closed: true });
      continue;
    }
    if (poly.closed && pts.length >= 6) {
      out.push({ pts: offsetLoop(pts, ctx), closed: true });
      out.push({ pts: offsetLoop(reversePts(pts), ctx), closed: true });
    } else {
      const fwd = pts, back = reversePts(pts);
      const o = [];
      offsetOpen(fwd, ctx, o);
      addCap(o, fwd, ctx);
      offsetOpen(back, ctx, o);
      addCap(o, back, ctx);
      out.push({ pts: o, closed: true });
    }
  }
  return out;
}

/** Strokes are always filled with nonzero, whatever the path's own fill rule. */
export const STROKE_FILL_RULE = NONZERO;

// ---------------------------------------------------------------------------

function dedupe(pts, closed) {
  const q = [];
  for (let i = 0; i < pts.length; i += 2) {
    const n = q.length;
    if (n && Math.abs(q[n - 2] - pts[i]) < 1e-12 && Math.abs(q[n - 1] - pts[i + 1]) < 1e-12) continue;
    q.push(pts[i], pts[i + 1]);
  }
  if (closed) {
    while (q.length > 2 && Math.abs(q[0] - q[q.length - 2]) < 1e-12 && Math.abs(q[1] - q[q.length - 1]) < 1e-12) q.length -= 2;
  }
  return q;
}

function reversePts(pts) {
  const r = [];
  for (let i = pts.length - 2; i >= 0; i -= 2) r.push(pts[i], pts[i + 1]);
  return r;
}

/** Unit left normal of the segment a to b, scaled by hw. Left means (-dy, dx). */
function normal(ax, ay, bx, by, hw) {
  const dx = bx - ax, dy = by - ay;
  const len = Math.hypot(dx, dy);
  return [(-dy / len) * hw, (dx / len) * hw];
}

/** Left side of an open polyline from its first to its last point, with joins. */
function offsetOpen(pts, ctx, out) {
  const n = pts.length / 2;
  let [nx, ny] = normal(pts[0], pts[1], pts[2], pts[3], ctx.hw);
  out.push(pts[0] + nx, pts[1] + ny);
  for (let i = 1; i < n - 1; i++) {
    const px = pts[2 * i], py = pts[2 * i + 1];
    const [mx, my] = normal(px, py, pts[2 * i + 2], pts[2 * i + 3], ctx.hw);
    addJoin(out, px, py, nx, ny, mx, my, ctx);
    nx = mx; ny = my;
  }
  out.push(pts[2 * n - 2] + nx, pts[2 * n - 1] + ny);
}

/** Left side of a closed polyline, as a loop with a join at every vertex. */
function offsetLoop(pts, ctx) {
  const n = pts.length / 2;
  const P = (i) => [pts[2 * (((i % n) + n) % n)], pts[2 * (((i % n) + n) % n) + 1]];
  const out = [];
  for (let i = 0; i < n; i++) {
    const [ax, ay] = P(i - 1), [px, py] = P(i), [bx, by] = P(i + 1);
    const [nx, ny] = normal(ax, ay, px, py, ctx.hw);
    const [mx, my] = normal(px, py, bx, by, ctx.hw);
    addJoin(out, px, py, nx, ny, mx, my, ctx);
  }
  return out;
}

/**
 * Join at vertex p between an incoming segment with left normal n and an
 * outgoing segment with left normal m (both of length hw).
 */
function addJoin(out, px, py, nx, ny, mx, my, ctx) {
  const { hw } = ctx;
  const cross = nx * my - ny * mx; // > 0: turning toward the left, left side is inner
  const dot = nx * mx + ny * my;
  const eps = 1e-12 * hw * hw;
  if (Math.abs(cross) <= eps && dot > 0) { // straight on
    out.push(px + nx, py + ny);
    return;
  }
  if (cross > eps) { // inner side: pivot through the vertex
    out.push(px + nx, py + ny, px, py, px + mx, py + my);
    return;
  }
  out.push(px + nx, py + ny);
  if (ctx.join === 'round') {
    let sweep = Math.atan2(cross, dot); // in (-pi, 0] on the outer side
    if (sweep > 0) sweep = -Math.PI;     // exact reversal
    arcPoints(out, px, py, Math.atan2(ny, nx), sweep, hw, ctx.tol);
  } else if (ctx.join === 'miter') {
    // miter tip = p + (n + m) * hw^2 / (hw^2 + n.m); the SVG miter ratio is |tip - p| / hw
    const k = hw * hw + dot;
    if (k > 1e-12 * hw * hw) {
      const tx = ((nx + mx) * hw * hw) / k, ty = ((ny + my) * hw * hw) / k;
      if (Math.hypot(tx, ty) / hw <= ctx.miterLimit) out.push(px + tx, py + ty);
    }
  }
  out.push(px + mx, py + my);
}

/** Interior points of a circular arc (excluding both endpoints). */
function arcPoints(out, cx, cy, a0, sweep, r, tol) {
  const step = arcStep(r, tol);
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / step));
  for (let k = 1; k < n; k++) {
    const a = a0 + (sweep * k) / n;
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
}

/** Largest angle whose chord stays within tol of a circle of radius r. */
export function arcStep(r, tol) {
  if (tol >= r) return Math.PI / 2;
  return Math.min(Math.PI / 2, 2 * Math.acos(1 - tol / r));
}

/** Cap at the end of `pts` (whose last point is where the outline currently is). */
function addCap(out, pts, ctx) {
  const n = pts.length;
  const ex = pts[n - 2], ey = pts[n - 1];
  const [nx, ny] = normal(pts[n - 4], pts[n - 3], ex, ey, ctx.hw);
  const dx = ny, dy = -nx; // forward direction, length hw  (n = (-dy, dx) => d = (ny, -nx))
  if (ctx.cap === 'square') {
    out.push(ex + nx + dx, ey + ny + dy, ex - nx + dx, ey - ny + dy);
  } else if (ctx.cap === 'round') {
    arcPoints(out, ex, ey, Math.atan2(ny, nx), -Math.PI, ctx.hw, ctx.tol);
  }
  // butt: the outline simply continues to the right side point
}

/** A zero length subpath draws a dot for round and square caps, nothing for butt. */
function dotCap(x, y, { hw, cap, tol }) {
  if (cap === 'square') return [x - hw, y - hw, x + hw, y - hw, x + hw, y + hw, x - hw, y + hw];
  if (cap === 'round') {
    const out = [x + hw, y];
    arcPoints(out, x, y, 0, 2 * Math.PI, hw, tol);
    return out;
  }
  return null;
}
