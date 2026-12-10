// Accuracy and speed of the exact coverage rasterizer against brute force
// supersampling at several sample counts. Run: node examples/bench.js

import { Path } from '../src/path.js';
import { flatten } from '../src/flatten.js';
import { Rasterizer } from '../src/raster.js';
import { strokePolylines } from '../src/stroke.js';
import { supersample } from '../src/oracle.js';

const W = 160, H = 120;

function scene() {
  const p = new Path();
  p.circle(50, 60, 38);
  p.moveTo(100, 10).cubicTo(170, 20, 90, 70, 150, 110).lineTo(95, 105).quadTo(130, 60, 100, 10).close();
  for (let k = 0; k < 7; k++) {
    const a = (k * 2 * Math.PI) / 7;
    p.moveTo(80, 60).lineTo(80 + 55 * Math.cos(a), 60 + 55 * Math.sin(a)).lineTo(80 + 55 * Math.cos(a + 0.08), 60 + 55 * Math.sin(a + 0.08)).close();
  }
  return p;
}

const polys = flatten(scene(), { tolerance: 0.02 });
const strokes = strokePolylines(flatten(new Path().moveTo(10, 110).cubicTo(60, 10, 100, 130, 150, 20), { tolerance: 0.02 }), { width: 3.5, join: 'round', cap: 'round' });

function time(fn, reps) {
  fn();
  const t0 = performance.now();
  let out;
  for (let i = 0; i < reps; i++) out = fn();
  return { ms: (performance.now() - t0) / reps, out };
}

for (const [name, geo, rule] of [['filled scene (nonzero)', polys, 'nonzero'], ['filled scene (evenodd)', polys, 'evenodd'], ['stroked curve', strokes, 'nonzero']]) {
  const reference = supersample(geo, W, H, rule, 32);
  const exact = time(() => new Rasterizer(W, H).addPolylines(geo).coverage(rule), 20);
  console.log(`\n${name}, ${W}x${H}, reference = 32x32 supersampling`);
  console.log('method                 ms/frame   mean |err|    max |err|');
  const row = (label, { ms, out }) => {
    let mean = 0, max = 0;
    for (let i = 0; i < out.length; i++) { const e = Math.abs(out[i] - reference[i]); mean += e; max = Math.max(max, e); }
    console.log(`${label.padEnd(22)} ${ms.toFixed(2).padStart(8)}   ${(mean / out.length).toExponential(2).padStart(10)}   ${max.toFixed(4).padStart(9)}`);
  };
  row('exact area coverage', exact);
  for (const k of [2, 4, 8]) row(`supersample ${k}x${k}`, time(() => supersample(geo, W, H, rule, k), 1));
}
