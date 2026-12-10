import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Rasterizer, rasterizePolylines } from '../src/raster.js';
import { exactPolygonCoverage, supersample } from '../src/oracle.js';
import { signedArea } from '../src/flatten.js';
import { rng, sum, maxAbsDiff, meanAbsDiff, randomStarPolygon } from './helpers.js';

const poly = (pts) => [{ pts, closed: true }];

test('axis aligned rectangle at fractional coordinates gives exact per pixel overlap', () => {
  const [x0, y0, x1, y1] = [1.25, 0.5, 4.75, 2.2];
  const cov = rasterizePolylines(poly([x0, y0, x1, y0, x1, y1, x0, y1]), 6, 4);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 6; x++) {
    const ox = Math.max(0, Math.min(x + 1, x1) - Math.max(x, x0));
    const oy = Math.max(0, Math.min(y + 1, y1) - Math.max(y, y0));
    assert.ok(Math.abs(cov[y * 6 + x] - ox * oy) < 1e-6, `pixel ${x},${y}`);
  }
});

test('random simple polygons match the exact clipping oracle pixel for pixel', () => {
  const r = rng(42);
  for (let t = 0; t < 300; t++) {
    const W = 14, H = 11;
    const pts = randomStarPolygon(r, r() * 18 - 2, r() * 15 - 2, 3 + Math.floor(r() * 9), 0.3, 9);
    const cov = rasterizePolylines(poly(pts), W, H);
    const exact = exactPolygonCoverage(pts, W, H);
    assert.ok(maxAbsDiff(cov, exact) < 1e-6, `polygon ${t}`);
  }
});

test('total coverage equals polygon area when fully inside the canvas', () => {
  const r = rng(7);
  for (let t = 0; t < 200; t++) {
    const pts = randomStarPolygon(r, 20 + r() * 10, 20 + r() * 10, 3 + Math.floor(r() * 20), 1, 15);
    const cov = rasterizePolylines(poly(pts), 50, 50);
    assert.ok(Math.abs(sum(cov) - Math.abs(signedArea(pts))) < 1e-4, `polygon ${t}`);
  }
});

test('winding direction does not matter for nonzero coverage', () => {
  const pts = [2.3, 1.1, 9.7, 3.4, 6.2, 8.9, 1.4, 6.6];
  const rev = [];
  for (let i = pts.length - 2; i >= 0; i -= 2) rev.push(pts[i], pts[i + 1]);
  assert.ok(maxAbsDiff(rasterizePolylines(poly(pts), 12, 12), rasterizePolylines(poly(rev), 12, 12)) < 1e-9);
});

test('integer translation shifts the image exactly', () => {
  const pts = [2.3, 1.1, 9.7, 3.4, 6.2, 8.9, 1.4, 6.6];
  const a = rasterizePolylines(poly(pts), 20, 20);
  const moved = pts.map((v, i) => v + (i % 2 ? 4 : 3));
  const b = rasterizePolylines(poly(moved), 20, 20);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 17; x++) {
    assert.ok(Math.abs(a[y * 20 + x] - b[(y + 4) * 20 + x + 3]) < 1e-6);
  }
});

test('shapes partly or wholly off canvas are clipped exactly', () => {
  const r = rng(99);
  for (let t = 0; t < 200; t++) {
    const pts = randomStarPolygon(r, r() * 30 - 10, r() * 30 - 10, 3 + Math.floor(r() * 8), 2, 20);
    const cov = rasterizePolylines(poly(pts), 10, 10);
    const exact = exactPolygonCoverage(pts, 10, 10);
    assert.ok(maxAbsDiff(cov, exact) < 1e-6, `polygon ${t}`);
  }
  // a shape entirely to the left of the canvas leaves no trace
  assert.equal(sum(rasterizePolylines(poly([-9, 1, -2, 1, -2, 8, -9, 8]), 10, 10)), 0);
});

test('a pentagram has a hole under evenodd and none under nonzero', () => {
  const pts = [];
  for (let k = 0; k < 5; k++) {
    const a = -Math.PI / 2 + (k * 4 * Math.PI) / 5;
    pts.push(16 + 14 * Math.cos(a), 16 + 14 * Math.sin(a));
  }
  const nz = rasterizePolylines(poly(pts), 32, 32, 'nonzero');
  const eo = rasterizePolylines(poly(pts), 32, 32, 'evenodd');
  const centre = 16 * 32 + 16;
  assert.equal(nz[centre], 1);
  assert.equal(eo[centre], 0);
  // away from crossings both agree with a dense supersampled reference
  assert.ok(meanAbsDiff(nz, supersample(poly(pts), 32, 32, 'nonzero', 16)) < 0.01);
  assert.ok(meanAbsDiff(eo, supersample(poly(pts), 32, 32, 'evenodd', 16)) < 0.01);
});

test('nested contours: same direction stays filled for nonzero, opposite cuts a hole', () => {
  const outer = [2, 2, 18, 2, 18, 18, 2, 18];
  const innerSame = [6, 6, 14, 6, 14, 14, 6, 14];
  const innerOpp = [6, 6, 6, 14, 14, 14, 14, 6];
  const both = (inner, rule) => rasterizePolylines([{ pts: outer, closed: true }, { pts: inner, closed: true }], 20, 20, rule);
  assert.equal(sum(both(innerSame, 'nonzero')), 256);
  assert.equal(sum(both(innerOpp, 'nonzero')), 256 - 64);
  assert.equal(sum(both(innerSame, 'evenodd')), 256 - 64);
});

test('zero height edges, degenerate polygons and non finite input are ignored', () => {
  const ras = new Rasterizer(5, 5);
  ras.addLine(0, 2, 5, 2);
  ras.addLine(NaN, 0, 1, 1);
  ras.addPolylines([{ pts: [1, 1, 2, 2], closed: true }]); // a line, zero area
  assert.equal(sum(ras.coverage()), 0);
});

test('very thin slivers still integrate to their area', () => {
  const pts = [1, 1, 30, 1.001, 30, 1.002, 1, 1.0005];
  const cov = rasterizePolylines(poly(pts), 32, 4);
  assert.ok(Math.abs(sum(cov) - Math.abs(signedArea(pts))) < 1e-6);
});
