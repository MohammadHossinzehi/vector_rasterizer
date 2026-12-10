// Exact area coverage scanline rasterizer.
//
// Every edge deposits, into a per row accumulation buffer, the change in
// signed coverage it causes from one pixel column to the next. A prefix sum
// along the row then yields, for each pixel, the signed area of the pixel that
// lies to the right of the edges, weighted by winding direction. For a path
// whose edges do not cross inside a single pixel this equals the exact area of
// the pixel square covered by the shape; there is no supersampling anywhere.
//
// The per edge maths: within one pixel row an edge piece runs linearly from
// x = xa to x = xb over a height h. The coverage it gives column i is
//
//     cov(i) = dir * integral over the piece of clamp(i + 1 - x(y), 0, 1) dy
//            = dir * (R(i + 1) - R(i))
//
// where R(c) = integral of max(0, c - x(y)) dy is a ramp integral with a
// closed form (zero, quadratic, or linear in c depending on where c falls
// relative to [min(xa, xb), max(xa, xb)]). We store cov(i) - cov(i - 1) so
// the prefix sum reconstructs cov.

export const NONZERO = 'nonzero';
export const EVENODD = 'evenodd';

export class Rasterizer {
  constructor(width, height) {
    if (!(width > 0 && height > 0)) throw new RangeError('raster size must be positive');
    this.width = width | 0;
    this.height = height | 0;
    this.stride = this.width + 2;
    this.acc = new Float64Array(this.stride * this.height);
  }

  reset() { this.acc.fill(0); return this; }

  /** Add every edge of a set of polylines; open polylines are closed implicitly. */
  addPolylines(polys) {
    for (const { pts } of polys) {
      const n = pts.length;
      if (n < 4) continue;
      for (let i = 0; i < n; i += 2) {
        const j = (i + 2) % n;
        this.addLine(pts[i], pts[i + 1], pts[j], pts[j + 1]);
      }
    }
    return this;
  }

  /** Add one directed edge. Edges are clipped against x = 0 and x = width exactly. */
  addLine(x0, y0, x1, y1) {
    if (y0 === y1 || !Number.isFinite(x0 + y0 + x1 + y1)) return;
    const W = this.width;
    // Split at the vertical canvas borders, then clamp. A piece left of x = 0
    // collapses onto x = 0, where it still contributes its full winding to
    // every pixel to the right, which is exactly what an off canvas edge does.
    const ts = [0, 1];
    if (x0 !== x1) {
      for (const xb of [0, W]) {
        const t = (xb - x0) / (x1 - x0);
        if (t > 0 && t < 1) ts.push(t);
      }
      ts.sort((a, b) => a - b);
    }
    for (let k = 0; k + 1 < ts.length; k++) {
      const ta = ts[k], tb = ts[k + 1];
      const xa = x0 + (x1 - x0) * ta, ya = y0 + (y1 - y0) * ta;
      const xb = tb === 1 ? x1 : x0 + (x1 - x0) * tb, yb = tb === 1 ? y1 : y0 + (y1 - y0) * tb;
      this._edge(clamp(xa, 0, W), ya, clamp(xb, 0, W), yb);
    }
  }

  _edge(x0, y0, x1, y1) {
    if (y0 === y1) return;
    let dir = 1;
    if (y0 > y1) { dir = -1; [x0, y0, x1, y1] = [x1, y1, x0, y0]; }
    const H = this.height;
    if (y1 <= 0 || y0 >= H) return;
    const dxdy = (x1 - x0) / (y1 - y0);
    const rowStart = Math.max(0, Math.floor(y0));
    const rowEnd = Math.min(H, Math.ceil(y1));
    const acc = this.acc, stride = this.stride;
    for (let r = rowStart; r < rowEnd; r++) {
      const ya = Math.max(y0, r), yb = Math.min(y1, r + 1);
      const h = yb - ya;
      if (h <= 0) continue;
      const xa = x0 + (ya - y0) * dxdy;
      const xb = x0 + (yb - y0) * dxdy;
      const lo = Math.min(xa, xb), hi = Math.max(xa, xb);
      const i0 = Math.floor(lo);
      const i1 = Math.min(Math.ceil(hi), this.width + 1);
      const base = r * stride;
      const s = dir * h;
      if (i1 <= i0 + 1) {
        // the whole piece sits inside one column (or on its left border)
        const mid = (lo + hi) / 2 - i0;  // mean x offset inside column i0
        acc[base + i0] += s * (1 - mid);
        if (i0 + 1 < stride) acc[base + i0 + 1] += s * mid;
        continue;
      }
      let prev = 0;
      let rPrev = ramp(i0, lo, hi);
      for (let i = i0; i <= i1 && i < stride; i++) {
        const rNext = ramp(i + 1, lo, hi);
        const cov = rNext - rPrev; // fraction of the piece height, in [0, 1]
        acc[base + i] += s * (cov - prev);
        prev = cov;
        rPrev = rNext;
      }
    }
  }

  /**
   * Resolve accumulated winding area into coverage in [0, 1].
   * nonzero: min(1, |a|).  evenodd: a folded with period 2 (a triangle wave).
   */
  coverage(rule = NONZERO) {
    const { width: W, height: H, stride, acc } = this;
    const out = new Float32Array(W * H);
    const evenOdd = rule === EVENODD;
    for (let y = 0; y < H; y++) {
      let a = 0;
      const base = y * stride;
      for (let x = 0; x < W; x++) {
        a += acc[base + x];
        let c = Math.abs(a);
        if (evenOdd) { c %= 2; if (c > 1) c = 2 - c; }
        else if (c > 1) c = 1;
        out[y * W + x] = c < 1e-9 ? 0 : c;
      }
    }
    return out;
  }
}

/** integral over u in [0,1] of max(0, c - (lo + u (hi - lo))) du */
function ramp(c, lo, hi) {
  if (c <= lo) return 0;
  if (c >= hi) return c - (lo + hi) / 2;
  return ((c - lo) * (c - lo)) / (2 * (hi - lo));
}

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

/** Convenience: rasterize polylines straight to a coverage mask. */
export function rasterizePolylines(polys, width, height, rule = NONZERO) {
  return new Rasterizer(width, height).addPolylines(polys).coverage(rule);
}
