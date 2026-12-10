import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Path, parseSVGPath, arcToCubics } from '../src/path.js';
import { flatten, quadSegments, cubicSegments, evalQuad, evalCubic, signedArea, polylineLength } from '../src/flatten.js';
import { multiply, rotate, translate, scale, apply } from '../src/matrix.js';
import { rng, distToPolyline } from './helpers.js';

// ---------------------------------------------------------------- flattening

test('quadratic flattening never deviates more than the tolerance', () => {
  const r = rng(3);
  for (let t = 0; t < 300; t++) {
    const c = Array.from({ length: 6 }, () => r() * 200 - 100);
    const tol = [0.01, 0.05, 0.25, 1][t % 4];
    const n = quadSegments(...c, tol);
    const pts = [];
    for (let k = 0; k <= n; k++) pts.push(...evalQuad(...c, k / n));
    for (let k = 0; k <= 400; k++) {
      const [x, y] = evalQuad(...c, k / 400);
      assert.ok(distToPolyline(pts, x, y) <= tol * (1 + 1e-9), `curve ${t}`);
    }
  }
});

test('cubic flattening never deviates more than the tolerance', () => {
  const r = rng(4);
  for (let t = 0; t < 300; t++) {
    const c = Array.from({ length: 8 }, () => r() * 200 - 100);
    const tol = [0.01, 0.05, 0.25, 1][t % 4];
    const n = cubicSegments(...c, tol);
    const pts = [];
    for (let k = 0; k <= n; k++) pts.push(...evalCubic(...c, k / n));
    for (let k = 0; k <= 400; k++) {
      const [x, y] = evalCubic(...c, k / 400);
      assert.ok(distToPolyline(pts, x, y) <= tol * (1 + 1e-9), `curve ${t}`);
    }
  }
});

test('the segment count grows like 1/sqrt(tolerance), not 1/tolerance', () => {
  const c = [0, 0, 100, 0, 100, 100, 0, 100];
  const a = cubicSegments(...c, 0.1), b = cubicSegments(...c, 0.001);
  assert.ok(b / a > 8 && b / a < 12);
});

test('straight lines are never subdivided', () => {
  assert.equal(quadSegments(0, 0, 5, 5, 10, 10, 0.01), 1);
  assert.equal(cubicSegments(0, 0, 1, 1, 2, 2, 3, 3, 0.01), 1);
});

test('a flattened circle has the right area and perimeter', () => {
  const [poly] = flatten(new Path().circle(0, 0, 50), { tolerance: 0.001 });
  assert.ok(poly.closed);
  // four cubic quarter arcs are within 0.027% of a true circle radially
  assert.ok(Math.abs(Math.abs(signedArea(poly.pts)) - Math.PI * 2500) / (Math.PI * 2500) < 6e-4);
  assert.ok(Math.abs(polylineLength(poly.pts, true) - 100 * Math.PI) < 0.05);
});

// ---------------------------------------------------------------- matrices

test('matrix composition applies the right operand first', () => {
  const m = multiply(translate(10, 0), scale(2));
  assert.deepEqual(apply(m, 1, 1), [12, 2]);
  const [x, y] = apply(rotate(Math.PI / 2, 5, 5), 10, 5);
  assert.ok(Math.abs(x - 5) < 1e-12 && Math.abs(y - 10) < 1e-12);
});

test('transforming a path before flattening equals flattening then transforming', () => {
  const p = new Path().moveTo(0, 0).cubicTo(30, 0, 30, 30, 0, 30).quadTo(-20, 15, 0, 0).close();
  const m = multiply(rotate(0.7), scale(3, 1.5));
  const [a] = flatten(p, { matrix: m, tolerance: 0.01 });
  assert.ok(Math.abs(signedArea(a.pts) - signedArea(flatten(p, { tolerance: 1e-4 })[0].pts) * 4.5) < 2);
});

// ---------------------------------------------------------------- SVG path data

test('path data parser handles every command, relative forms and implicit repeats', () => {
  const p = parseSVGPath('M10 10 h20 v20 H10 Z m40 0 l10 0 10 10 c5 0 5 5 10 5 s5 5 10 5 q5 0 5 5 t5 5 L60 60 V70 z');
  const ops = p.cmds.map((c) => c[0]).join('');
  assert.equal(ops, 'MLLLZMLLCCQQLLZ');
  assert.deepEqual(p.cmds[1], ['L', 30, 10]);
  assert.deepEqual(p.cmds[5], ['M', 50, 10]);  // relative m after Z starts from the subpath start
  assert.deepEqual(p.cmds[7], ['L', 70, 20]);  // implicit lineto after relative l
  // S reflects the previous cubic's second control point (75,25) around the current point (80,25)
  assert.deepEqual(p.cmds[9].slice(1, 3), [85, 25]);
});

test('compact number syntax: signs, exponents and chained decimals', () => {
  const p = parseSVGPath('M.5.5L-1e1-2.5.25.75');
  assert.deepEqual(p.cmds[0], ['M', 0.5, 0.5]);
  assert.deepEqual(p.cmds[1], ['L', -10, -2.5]);
  assert.deepEqual(p.cmds[2], ['L', 0.25, 0.75]);
});

test('arc flags may be packed without separators', () => {
  const a = parseSVGPath('M0 0a10 10 0 1010 0');
  const b = parseSVGPath('M0 0 a 10 10 0 1 0 10 0');
  assert.deepEqual(a.cmds, b.cmds);
});

test('malformed path data raises a SyntaxError with an offset', () => {
  assert.throws(() => parseSVGPath('10 10'), SyntaxError);
  assert.throws(() => parseSVGPath('M 10'), /offset/);
  assert.throws(() => parseSVGPath('M0 0 X 1 1'), /unknown command/);
  assert.throws(() => parseSVGPath('M0 0 L1 1 Z 5'), SyntaxError);
});

test('two half circle arcs make a circle of the right area', () => {
  const p = parseSVGPath('M 50 100 A 50 50 0 0 1 150 100 A 50 50 0 0 1 50 100 Z');
  const [poly] = flatten(p, { tolerance: 0.001 });
  assert.ok(Math.abs(Math.abs(signedArea(poly.pts)) - Math.PI * 2500) / (Math.PI * 2500) < 6e-4);
});

test('arcs with radii that are too small are scaled up (SVG F.6.6)', () => {
  const cubics = arcToCubics(0, 0, 1, 1, 0, false, true, 100, 0);
  // the radius becomes 50, a half circle, split into two quarter cubics
  assert.equal(cubics.length, 2);
  const mid = cubics[0].slice(4);
  assert.ok(Math.abs(mid[0] - 50) < 1e-9 && Math.abs(Math.abs(mid[1]) - 50) < 1e-9);
});

test('rotated elliptical arcs land exactly on their endpoint', () => {
  const r = rng(11);
  for (let t = 0; t < 100; t++) {
    const args = [r() * 100, r() * 100, 5 + r() * 60, 5 + r() * 60, r() * 360, r() < 0.5, r() < 0.5, r() * 100, r() * 100];
    const cs = arcToCubics(...args);
    const last = cs[cs.length - 1];
    assert.equal(last[4], args[7]);
    assert.equal(last[5], args[8]);
  }
  assert.deepEqual(arcToCubics(0, 0, 0, 5, 0, 0, 0, 10, 10), [[10, 10]]); // zero radius is a line
  assert.deepEqual(arcToCubics(3, 3, 5, 5, 0, 0, 0, 3, 3), []);         // same endpoint draws nothing
});

test('canvas style arc covers the requested sweep in either direction', () => {
  const quarter = (ccw) => {
    const p = new Path().moveTo(0, 0).arc(0, 0, 10, 0, Math.PI / 2, ccw).close();
    return Math.abs(signedArea(flatten(p, { tolerance: 1e-4 })[0].pts));
  };
  const rel = (a, b) => Math.abs(a - b) / b;
  assert.ok(rel(quarter(false), 25 * Math.PI) < 6e-4); // a quarter disc
  assert.ok(rel(quarter(true), 75 * Math.PI) < 6e-4);  // the other three quarters
});

test('toSVG round trips through the parser', () => {
  const p = new Path().moveTo(1, 2).lineTo(3, 4).quadTo(5, 6, 7, 8).cubicTo(9, 10, 11, 12, 13, 14).close();
  assert.deepEqual(parseSVGPath(p.toSVG()).cmds, p.cmds);
});
