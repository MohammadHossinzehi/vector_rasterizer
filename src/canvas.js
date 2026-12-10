// A small immediate mode canvas on top of the rasterizer: fill and stroke
// paths with solid colours or gradients, composited source over in
// premultiplied linear arithmetic on sRGB encoded values (what browsers do
// for Canvas2D by default).

import { Rasterizer, NONZERO } from './raster.js';
import { flatten, transformPolylines } from './flatten.js';
import { strokePolylines } from './stroke.js';
import { dashPolylines } from './dash.js';
import { toPaint } from './paint.js';
import { IDENTITY, meanScale, isIdentity } from './matrix.js';
import { encodePNG } from './png.js';

export class Canvas {
  constructor(width, height, background = null) {
    this.width = width;
    this.height = height;
    this.data = new Float32Array(width * height * 4); // premultiplied RGBA, 0..1
    this.raster = new Rasterizer(width, height);
    this.tolerance = 0.05; // device pixels
    if (background) this.clear(background);
  }

  clear(color = 'transparent') {
    const p = toPaint(color);
    for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) {
      const [r, g, b, a] = p.at(x + 0.5, y + 0.5);
      const i = (y * this.width + x) * 4;
      this.data[i] = r * a; this.data[i + 1] = g * a; this.data[i + 2] = b * a; this.data[i + 3] = a;
    }
    return this;
  }

  /** Coverage mask of a filled path, without painting. */
  fillMask(path, { rule = NONZERO, matrix = IDENTITY } = {}) {
    const polys = flatten(path, { tolerance: this.tolerance, matrix });
    return this.raster.reset().addPolylines(polys).coverage(rule);
  }

  /** Coverage mask of a stroked path, without painting. */
  strokeMask(path, opts = {}) {
    const { matrix = IDENTITY, dash = null, dashOffset = 0 } = opts;
    // Stroke in user space so that a non uniform transform shapes the pen
    // correctly, using a tolerance converted from device pixels.
    const userTol = this.tolerance / meanScale(matrix);
    let polys = flatten(path, { tolerance: userTol });
    if (dash) polys = dashPolylines(polys, dash, dashOffset);
    let outline = strokePolylines(polys, { ...opts, tolerance: userTol });
    if (!isIdentity(matrix)) outline = transformPolylines(outline, matrix);
    return this.raster.reset().addPolylines(outline).coverage(NONZERO);
  }

  fill(path, paint = 'black', opts = {}) {
    this.paintMask(this.fillMask(path, opts), paint, opts.opacity);
    return this;
  }

  stroke(path, paint = 'black', opts = {}) {
    this.paintMask(this.strokeMask(path, opts), paint, opts.opacity);
    return this;
  }

  /** Source over composite of a paint through a coverage mask. */
  paintMask(mask, paint, opacity = 1) {
    const p = toPaint(paint);
    const d = this.data, W = this.width;
    for (let k = 0; k < mask.length; k++) {
      const cov = mask[k];
      if (cov === 0) continue;
      const x = k % W, y = (k - x) / W;
      const [r, g, b, a0] = p.solid || p.at(x + 0.5, y + 0.5);
      const a = a0 * cov * opacity;
      if (a <= 0) continue;
      const i = k * 4, inv = 1 - a;
      d[i] = r * a + d[i] * inv;
      d[i + 1] = g * a + d[i + 1] * inv;
      d[i + 2] = b * a + d[i + 2] * inv;
      d[i + 3] = a + d[i + 3] * inv;
    }
  }

  /** Straight (non premultiplied) 8 bit RGBA, the layout of ImageData and PNG. */
  toRGBA8() {
    const out = new Uint8ClampedArray(this.width * this.height * 4);
    const d = this.data;
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3];
      if (a <= 0) continue;
      out[i] = Math.round((d[i] / a) * 255);
      out[i + 1] = Math.round((d[i + 1] / a) * 255);
      out[i + 2] = Math.round((d[i + 2] / a) * 255);
      out[i + 3] = Math.round(a * 255);
    }
    return out;
  }

  toPNG(opts) {
    return encodePNG(new Uint8Array(this.toRGBA8().buffer), this.width, this.height, opts);
  }
}
