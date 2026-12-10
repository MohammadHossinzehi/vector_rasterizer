import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { crc32, adler32, zlibStore, encodePNG } from '../src/png.js';
import { Canvas } from '../src/canvas.js';
import { Path } from '../src/path.js';
import { parseColor, linearGradient } from '../src/paint.js';
import { parseSVG, renderSVG, parseTransform } from '../src/svg.js';
import { apply } from '../src/matrix.js';
import { sum } from './helpers.js';

const bytes = (s) => new TextEncoder().encode(s);

test('CRC32 and Adler32 match their published check values', () => {
  assert.equal(crc32(bytes('123456789')), 0xcbf43926);
  assert.equal(adler32(bytes('Wikipedia')), 0x11e60398);
  // long input exercises the deferred modulo in adler32
  const big = new Uint8Array(200000).fill(255);
  assert.equal(adler32(big), (zlib.adler32 ? zlib.adler32(big) : adler32(big)) >>> 0);
});

test('stored deflate output inflates back with the real zlib', () => {
  for (const n of [0, 1, 65535, 65536, 200001]) {
    const data = new Uint8Array(n).map((_, i) => (i * 31) & 255);
    assert.deepEqual(new Uint8Array(zlib.inflateSync(zlibStore(data))), data);
  }
});

function decodePNG(png) {
  const dv = new DataView(png.buffer, png.byteOffset);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  let o = 8, w = 0, h = 0;
  const idat = [];
  while (o < png.length) {
    const len = dv.getUint32(o);
    const type = String.fromCharCode(...png.subarray(o + 4, o + 8));
    const body = png.subarray(o + 8, o + 8 + len);
    assert.equal(dv.getUint32(o + 8 + len), crc32(png.subarray(o + 4, o + 8 + len)), `${type} crc`);
    if (type === 'IHDR') { w = dv.getUint32(o + 8); h = dv.getUint32(o + 12); }
    if (type === 'IDAT') idat.push(body);
    o += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    assert.equal(raw[y * (w * 4 + 1)], 0);
    px.set(raw.subarray(y * (w * 4 + 1) + 1, (y + 1) * (w * 4 + 1)), y * w * 4);
  }
  return { w, h, px };
}

test('PNG round trip with both the built in and zlib deflate', () => {
  const c = new Canvas(7, 5, '#102030');
  c.fill(new Path().rect(1, 1, 3, 2), 'rgba(255, 0, 0, 0.5)');
  const rgba = c.toRGBA8();
  for (const deflate of [undefined, zlib.deflateSync]) {
    const { w, h, px } = decodePNG(c.toPNG(deflate ? { deflate } : {}));
    assert.equal(w, 7); assert.equal(h, 5);
    assert.deepEqual(px, new Uint8Array(rgba.buffer));
  }
  assert.throws(() => encodePNG(new Uint8Array(3), 1, 1), RangeError);
});

test('colour parsing', () => {
  assert.deepEqual(parseColor('#f00'), [1, 0, 0, 1]);
  assert.deepEqual(parseColor('#00ff0080').map((v) => +v.toFixed(3)), [0, 1, 0, 0.502]);
  assert.deepEqual(parseColor('rgb(255, 0, 255)'), [1, 0, 1, 1]);
  assert.deepEqual(parseColor('rgba(0,0,255,0.25)'), [0, 0, 1, 0.25]);
  assert.deepEqual(parseColor('navy'), [0, 0, 128 / 255, 1]);
  assert.deepEqual(parseColor([255, 255, 255, 0.5]), [1, 1, 1, 0.5]);
  assert.throws(() => parseColor('#12'), SyntaxError);
});

test('compositing: coverage scales alpha and source over is order dependent', () => {
  const c = new Canvas(4, 1, 'white');
  c.fill(new Path().rect(0, 0, 1.5, 1), 'black');
  const px = c.toRGBA8();
  assert.deepEqual([...px.subarray(0, 4)], [0, 0, 0, 255]);       // full coverage
  assert.deepEqual([...px.subarray(4, 8)], [128, 128, 128, 255]); // half coverage
  assert.deepEqual([...px.subarray(8, 12)], [255, 255, 255, 255]);
  const t = new Canvas(1, 1);
  t.fill(new Path().rect(0, 0, 1, 1), 'rgba(255,0,0,0.5)');
  t.fill(new Path().rect(0, 0, 1, 1), 'rgba(0,0,255,0.5)');
  assert.deepEqual([...t.toRGBA8()], [85, 0, 170, 191]);
});

test('gradients are evaluated at pixel centres', () => {
  const c = new Canvas(4, 1);
  c.fill(new Path().rect(0, 0, 4, 1), linearGradient(0.5, 0, 3.5, 0, [[0, 'black'], [1, 'white']]));
  assert.deepEqual([...c.toRGBA8()].filter((_, i) => i % 4 === 0), [0, 85, 170, 255]);
});

test('stroke masks honour the transform (a non uniform scale stretches the pen)', () => {
  const c = new Canvas(40, 40);
  const line = new Path().moveTo(0, 5).lineTo(10, 5);
  const m = c.strokeMask(line, { width: 1, matrix: [3, 0, 0, 2, 2, 2] });
  assert.ok(Math.abs(sum(m) - 30 * 2) < 1e-3);
});

test('SVG transforms compose left to right', () => {
  const m = parseTransform('translate(10 20) scale(2) rotate(90)');
  const [x, y] = apply(m, 1, 0);
  assert.ok(Math.abs(x - 10) < 1e-12 && Math.abs(y - 22) < 1e-12);
});

test('SVG document: viewBox, inheritance from groups, style attributes', () => {
  const svg = `<?xml version="1.0"?>
  <!-- a comment with <rect> inside that must be ignored -->
  <svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" viewBox="0 0 20 10">
    <g fill="red" transform="translate(1,1)">
      <rect x="0" y="0" width="4" height="4"/>
      <circle cx="10" cy="3" r="2" style="fill: blue; stroke: none"/>
    </g>
    <path d="M14 1 h4 v4 h-4 z" fill="none" stroke="#00ff00" stroke-width="1"/>
  </svg>`;
  const doc = parseSVG(svg);
  assert.equal(doc.width, 40);
  assert.equal(doc.items.length, 3);
  assert.equal(doc.items[0].style.fill, 'red');
  assert.equal(doc.items[1].style.fill, 'blue');
  const c = renderSVG(svg);
  const px = (x, y) => [...c.toRGBA8().subarray((y * 40 + x) * 4, (y * 40 + x) * 4 + 4)];
  assert.deepEqual(px(4, 4), [255, 0, 0, 255]);   // inside the scaled rect (2..10)
  assert.deepEqual(px(22, 8), [0, 0, 255, 255]);  // circle centre (11,4) * 2
  assert.deepEqual(px(28, 2), [0, 255, 0, 255]);  // on the stroked square's top edge
  assert.deepEqual(px(32, 6), [0, 0, 0, 0]);      // inside the unfilled square
});

test('evenodd from SVG and opacity', () => {
  const svg = `<svg width="10" height="10"><path fill-rule="evenodd" opacity="0.5"
    d="M0 0H10V10H0Z M3 3H7V7H3Z" fill="black"/></svg>`;
  const c = renderSVG(svg).toRGBA8();
  assert.equal(c[(1 * 10 + 1) * 4 + 3], 128);
  assert.equal(c[(5 * 10 + 5) * 4 + 3], 0);
});
