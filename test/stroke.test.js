import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Path } from '../src/path.js';
import { flatten } from '../src/flatten.js';
import { strokePolylines, arcStep } from '../src/stroke.js';
import { dashPolylines, normalizeDashArray } from '../src/dash.js';
import { rasterizePolylines } from '../src/raster.js';
import { rng, sum, distToPolyline } from './helpers.js';

const W = 64, H = 64;
const TOL = 0.001;

function strokeCoverage(path, opts) {
  let polys = flatten(path, { tolerance: TOL });
  if (opts.dash) polys = dashPolylines(polys, opts.dash, opts.dashOffset);
  return rasterizePolylines(strokePolylines(polys, { tolerance: TOL, ...opts }), W, H);
}
const area = (path, opts) => sum(strokeCoverage(path, opts));
const near = (a, b, eps = 1e-3) => Math.abs(a - b) < eps;

test('a straight segment: butt, square and round caps', () => {
  const line = new Path().moveTo(10, 10).lineTo(30, 10);
  assert.ok(near(area(line, { width: 2 }), 40));
  assert.ok(near(area(line, { width: 2, cap: 'square' }), 44));
  assert.ok(near(area(line, { width: 2, cap: 'round' }), 40 + Math.PI, 0.01));
});

test('an L shaped polyline: miter fills the corner square, bevel cuts it in half', () => {
  const L = new Path().moveTo(10, 10).lineTo(30, 10).lineTo(30, 30);
  // union of [10,31]x[9,11] and [29,31]x[11,30] is 42 + 38; the outer 1 x 1 corner
  // square is fully present for miter, half for bevel, a quarter disc for round
  assert.ok(near(area(L, { width: 2, join: 'miter' }), 80));
  assert.ok(near(area(L, { width: 2, join: 'bevel' }), 79.5));
  assert.ok(near(area(L, { width: 2, join: 'round' }), 79 + Math.PI / 4, 0.01));
});

test('the miter limit falls back to a bevel exactly at the SVG ratio 1/sin(theta/2)', () => {
  // a 60 degree turn leaves 120 degrees between the segments: ratio 1/sin(60deg) = 1.1547
  const p = new Path().moveTo(10, 30).lineTo(30, 30).lineTo(30 + 10 * Math.cos(Math.PI / 3), 30 + 10 * Math.sin(Math.PI / 3));
  const ratio = 1 / Math.sin(Math.PI / 3);
  const above = area(p, { width: 4, miterLimit: ratio + 1e-6 });
  const below = area(p, { width: 4, miterLimit: ratio - 1e-6 });
  const bevel = area(p, { width: 4, join: 'bevel' });
  assert.ok(above > bevel + 0.1);
  assert.ok(near(below, bevel));
});

test('closed rectangles stroke into a frame with a real hole', () => {
  const sq = new Path().rect(10, 10, 20, 20);
  assert.ok(near(area(sq, { width: 4 }), 24 * 24 - 16 * 16));
  assert.ok(near(area(sq, { width: 4, join: 'bevel' }), 24 * 24 - 16 * 16 - 4 * 2));
  const cov = strokeCoverage(sq, { width: 4 });
  assert.equal(cov[20 * W + 20], 0); // the middle is empty
});

test('round joins and caps reproduce the Minkowski sum of polyline and disc', () => {
  const r = rng(5);
  for (let t = 0; t < 12; t++) {
    const pts = [];
    for (let k = 0; k < 2 + (t % 5); k++) pts.push(12 + r() * 40, 12 + r() * 40);
    const hw = 1 + r() * 4;
    const path = new Path().polygon(pts.reduce((a, v, i) => (i % 2 ? a[a.length - 1].push(v) : a.push([v]), a), []), false);
    const cov = strokeCoverage(path, { width: 2 * hw, join: 'round', cap: 'round' });
    // reference: supersample the set of points within hw of the polyline
    let err = 0;
    const k = 8;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let hit = 0;
      for (let sy = 0; sy < k; sy++) for (let sx = 0; sx < k; sx++) {
        if (distToPolyline(pts, x + (sx + 0.5) / k, y + (sy + 0.5) / k) <= hw) hit++;
      }
      err += Math.abs(cov[y * W + x] - hit / (k * k));
    }
    // sharp zigzags overlap themselves; the stroke is still a union, never a gap
    assert.ok(err / (W * H) < 0.004, `polyline ${t}: mean error ${err / (W * H)}`);
  }
});

test('a hairpin turn leaves no gap and no hole', () => {
  const p = new Path().moveTo(10, 20).lineTo(50, 20).lineTo(10, 20.5);
  const cov = strokeCoverage(p, { width: 6, join: 'miter' });
  for (let x = 12; x < 48; x++) assert.equal(cov[20 * W + x], 1);
});

test('zero length subpaths draw dots only for round and square caps', () => {
  const dot = new Path().moveTo(20, 20).lineTo(20, 20);
  assert.equal(area(dot, { width: 4 }), 0);
  assert.ok(near(area(dot, { width: 4, cap: 'square' }), 16));
  assert.ok(near(area(dot, { width: 4, cap: 'round' }), 4 * Math.PI, 0.01));
});

test('zero or negative widths and unknown styles', () => {
  assert.deepEqual(strokePolylines([{ pts: [0, 0, 5, 5], closed: false }], { width: 0 }), []);
  assert.throws(() => strokePolylines([], { join: 'sharp' }), RangeError);
  assert.throws(() => strokePolylines([], { cap: 'arrow' }), RangeError);
});

test('arcStep keeps the sagitta within tolerance', () => {
  for (const r of [0.5, 2, 10, 100]) for (const tol of [0.001, 0.05, 0.3]) {
    const s = arcStep(r, tol);
    assert.ok(r * (1 - Math.cos(s / 2)) <= tol + 1e-12);
  }
});

// ---------------------------------------------------------------- dashing

test('dash patterns: total on length and piece count', () => {
  const line = [{ pts: [0, 0, 20, 0], closed: false }];
  const d = dashPolylines(line, [2, 2]);
  assert.equal(d.length, 5);
  assert.ok(d.every(({ pts }) => near(pts[2] - pts[0], 2, 1e-9)));
  // odd arrays repeat: [3] means 3 on, 3 off
  assert.equal(dashPolylines(line, [3]).length, 4);
  // an offset shifts the pattern backwards along the path
  const shifted = dashPolylines(line, [2, 2], 1);
  assert.ok(near(shifted[0].pts[2] - shifted[0].pts[0], 1, 1e-9));
  // negative offsets wrap
  assert.deepEqual(dashPolylines(line, [2, 2], -3), dashPolylines(line, [2, 2], 1));
});

test('dashes follow corners', () => {
  const L = [{ pts: [0, 0, 3, 0, 3, 3], closed: false }];
  const [first] = dashPolylines(L, [4, 1]);
  assert.deepEqual(first.pts, [0, 0, 3, 0, 3, 1]);
});

test('zero length dashes become round dots', () => {
  const line = new Path().moveTo(10, 10).lineTo(26, 10);
  // dots at 0, 4, 8, 12 and 16 (the very end), each a disc of radius 1
  const a = area(line, { width: 2, cap: 'round', dash: [0, 4] });
  assert.ok(near(a, 5 * Math.PI, 0.03)); // inscribed polygons lose ~(2/3) tol per unit of arc
});

test('a closed path merges the dash that wraps around the start', () => {
  const sq = [{ pts: [0, 0, 10, 0, 10, 10, 0, 10], closed: true }]; // perimeter 40
  const d = dashPolylines(sq, [6, 4], 0); // pieces at 0..6, 10..16, 20..26, 30..36: no wrap
  assert.equal(d.length, 4);
  const w = dashPolylines(sq, [6, 4], 3); // starts mid dash, so the last dash joins the first
  assert.equal(w.length, 4);
  // a pattern longer than the perimeter keeps the path closed
  assert.deepEqual(dashPolylines(sq, [100, 1]), [{ pts: sq[0].pts, closed: true }]);
});

test('dash array validation', () => {
  assert.equal(normalizeDashArray([]), null);
  assert.equal(normalizeDashArray([0, 0]), null);
  assert.deepEqual(normalizeDashArray([1, 2, 3]), [1, 2, 3, 1, 2, 3]);
  assert.throws(() => normalizeDashArray([1, -1]), RangeError);
});
