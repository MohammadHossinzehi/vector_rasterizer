#!/usr/bin/env node
// Render an SVG file to a PNG.
//
//   node bin/rasterize.js input.svg output.png [scale=2] [background=white] [tolerance=0.05]

import { readFileSync, writeFileSync } from 'node:fs';
import zlib from 'node:zlib';
import { renderSVG } from '../src/svg.js';

const args = process.argv.slice(2);
const positional = args.filter((a) => !a.includes('='));
const opts = Object.fromEntries(args.filter((a) => a.includes('=')).map((a) => a.split(/=(.*)/s).slice(0, 2)));

if (positional.length < 2 || args.includes('help')) {
  console.log('usage: node bin/rasterize.js input.svg output.png [scale=N] [background=colour] [tolerance=px]');
  process.exit(positional.length < 2 ? 1 : 0);
}

const [input, output] = positional;
const t0 = performance.now();
const canvas = renderSVG(readFileSync(input, 'utf8'), {
  scale: opts.scale ? parseFloat(opts.scale) : 1,
  background: opts.background || null,
  tolerance: opts.tolerance ? parseFloat(opts.tolerance) : undefined,
});
const png = canvas.toPNG({ deflate: (b) => zlib.deflateSync(b, { level: 9 }) });
writeFileSync(output, png);
const ms = (performance.now() - t0).toFixed(1);
console.log(`${input} -> ${output}  ${canvas.width}x${canvas.height}  ${png.length} bytes  ${ms} ms`);
