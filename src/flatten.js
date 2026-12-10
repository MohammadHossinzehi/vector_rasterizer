// Curve flattening with a proven error bound.
//
// For a polynomial curve B(t) sampled at n uniform parameter steps h = 1/n,
// the distance between the curve and its chord on each step is at most
// h^2/8 * max|B''|  (the classic linear interpolation error bound).
//
//   quadratic: B'' = 2 (p0 - 2p1 + p2), constant, so the error is |d|/(4 n^2)
//   cubic:     B'' = 6 ((1-t) d1 + t d2), so |B''| <= 6 max(|d1|, |d2|)
//              and the error is at most 3 M / (4 n^2)
//
// Solving for n gives the segment counts below, which hold for every curve,
// not just on average. test/flatten.test.js samples curves densely to check it.

import { apply, isIdentity } from './matrix.js';

export function quadSegments(x0, y0, x1, y1, x2, y2, tol) {
  const dd = Math.hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2);
  return Math.max(1, Math.ceil(Math.sqrt(dd / (4 * tol))));
}

export function cubicSegments(x0, y0, x1, y1, x2, y2, x3, y3, tol) {
  const d1 = Math.hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2);
  const d2 = Math.hypot(x1 - 2 * x2 + x3, y1 - 2 * y2 + y3);
  const m = Math.max(d1, d2);
  return Math.max(1, Math.ceil(Math.sqrt((3 * m) / (4 * tol))));
}

export function evalQuad(x0, y0, x1, y1, x2, y2, t) {
  const u = 1 - t;
  return [u * u * x0 + 2 * u * t * x1 + t * t * x2, u * u * y0 + 2 * u * t * y1 + t * t * y2];
}

export function evalCubic(x0, y0, x1, y1, x2, y2, x3, y3, t) {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [a * x0 + b * x1 + c * x2 + d * x3, a * y0 + b * y1 + c * y2 + d * y3];
}

/**
 * Flatten a Path into polylines.
 * @returns {Array<{pts: number[], closed: boolean}>} pts is a flat [x0, y0, x1, y1, ...] array
 */
export function flatten(path, { tolerance = 0.05, matrix = null } = {}) {
  const src = matrix && !isIdentity(matrix) ? path.transform(matrix) : path;
  const out = [];
  let cur = null;
  let px = 0, py = 0;
  const begin = (x, y) => { cur = { pts: [x, y], closed: false }; out.push(cur); };
  const push = (x, y) => {
    const n = cur.pts.length;
    if (cur.pts[n - 2] !== x || cur.pts[n - 1] !== y) cur.pts.push(x, y);
  };
  for (const c of src.cmds) {
    switch (c[0]) {
      case 'M':
        begin(c[1], c[2]); px = c[1]; py = c[2]; break;
      case 'L':
        if (!cur) begin(px, py);
        push(c[1], c[2]); px = c[1]; py = c[2]; break;
      case 'Q': {
        if (!cur) begin(px, py);
        const n = quadSegments(px, py, c[1], c[2], c[3], c[4], tolerance);
        for (let k = 1; k < n; k++) push(...evalQuad(px, py, c[1], c[2], c[3], c[4], k / n));
        push(c[3], c[4]); px = c[3]; py = c[4]; break;
      }
      case 'C': {
        if (!cur) begin(px, py);
        const n = cubicSegments(px, py, c[1], c[2], c[3], c[4], c[5], c[6], tolerance);
        for (let k = 1; k < n; k++) push(...evalCubic(px, py, c[1], c[2], c[3], c[4], c[5], c[6], k / n));
        push(c[5], c[6]); px = c[5]; py = c[6]; break;
      }
      case 'Z':
        if (cur) {
          cur.closed = true;
          px = cur.pts[0]; py = cur.pts[1];
          // drop an explicit closing point that duplicates the start
          const n = cur.pts.length;
          if (n > 2 && cur.pts[n - 2] === px && cur.pts[n - 1] === py) cur.pts.length = n - 2;
          cur = null;
        }
        break;
    }
  }
  return out;
}

export function transformPolylines(polys, m) {
  if (!m || isIdentity(m)) return polys;
  return polys.map(({ pts, closed }) => {
    const q = new Array(pts.length);
    for (let i = 0; i < pts.length; i += 2) [q[i], q[i + 1]] = apply(m, pts[i], pts[i + 1]);
    return { pts: q, closed };
  });
}

export function polylineLength(pts, closed = false) {
  let len = 0;
  for (let i = 2; i < pts.length; i += 2) len += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
  if (closed && pts.length >= 4) len += Math.hypot(pts[0] - pts[pts.length - 2], pts[1] - pts[pts.length - 1]);
  return len;
}

/** Shoelace signed area of a closed polyline (positive = clockwise on a y down screen). */
export function signedArea(pts) {
  let a = 0;
  const n = pts.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    a += pts[i] * pts[j + 1] - pts[j] * pts[i + 1];
  }
  return a / 2;
}
