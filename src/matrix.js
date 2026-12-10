// 2D affine transforms stored as [a, b, c, d, e, f], the same layout as
// SVG and Canvas2D:  x' = a*x + c*y + e,  y' = b*x + d*y + f

export const IDENTITY = Object.freeze([1, 0, 0, 1, 0, 0]);

/** Compose: the result applies `n` first, then `m`. */
export function multiply(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export const translate = (tx, ty = 0) => [1, 0, 0, 1, tx, ty];
export const scale = (sx, sy = sx) => [sx, 0, 0, sy, 0, 0];
export function rotate(rad, cx = 0, cy = 0) {
  const c = Math.cos(rad), s = Math.sin(rad);
  const r = [c, s, -s, c, 0, 0];
  if (cx === 0 && cy === 0) return r;
  return multiply(translate(cx, cy), multiply(r, translate(-cx, -cy)));
}
export const skewX = (rad) => [1, 0, Math.tan(rad), 1, 0, 0];
export const skewY = (rad) => [1, Math.tan(rad), 0, 1, 0, 0];

export function apply(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** Geometric mean scale factor, used to convert device tolerances to user space. */
export function meanScale(m) {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
}

export function isIdentity(m) {
  return m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;
}
