// A deliberately small SVG renderer: enough of the format to render icons,
// logos and test files, built on Canvas. Supported: <svg> width/height/viewBox,
// <g> with inherited presentation attributes, <path>, <rect> (incl. rx/ry),
// <circle>, <ellipse>, <line>, <polyline>, <polygon>; fill, stroke,
// stroke-width, fill-rule, stroke-linejoin, stroke-linecap,
// stroke-miterlimit, stroke-dasharray, stroke-dashoffset, opacity,
// fill-opacity, stroke-opacity, both as attributes and inside style="";
// transform lists (matrix, translate, scale, rotate, skewX, skewY).
// Not supported: text, images, gradients by reference, clipping, masks, CSS.

import { Path } from './path.js';
import { Canvas } from './canvas.js';
import { IDENTITY, multiply, translate, scale, rotate, skewX, skewY } from './matrix.js';

const INHERITED = [
  'fill', 'stroke', 'stroke-width', 'fill-rule', 'stroke-linejoin', 'stroke-linecap',
  'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'fill-opacity', 'stroke-opacity',
];

export function parseTransform(s) {
  let m = IDENTITY;
  if (!s) return m;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let t;
  const deg = Math.PI / 180;
  while ((t = re.exec(s))) {
    const a = t[2].split(/[\s,]+/).filter(Boolean).map(Number);
    let n;
    switch (t[1]) {
      case 'matrix': n = a.slice(0, 6); break;
      case 'translate': n = translate(a[0], a[1] || 0); break;
      case 'scale': n = scale(a[0], a.length > 1 ? a[1] : a[0]); break;
      case 'rotate': n = rotate(a[0] * deg, a[1] || 0, a[2] || 0); break;
      case 'skewX': n = skewX(a[0] * deg); break;
      case 'skewY': n = skewY(a[0] * deg); break;
    }
    m = multiply(m, n);
  }
  return m;
}

function parseAttrs(s) {
  const out = {};
  const re = /([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(s))) out[m[1]] = m[3] !== undefined ? m[3] : m[4];
  if (out.style) {
    for (const decl of out.style.split(';')) {
      const k = decl.indexOf(':');
      if (k > 0) out[decl.slice(0, k).trim()] = decl.slice(k + 1).trim();
    }
  }
  return out;
}

const num = (v, d = 0) => (v === undefined || v === '' ? d : parseFloat(v));

function points(s) {
  const v = (s || '').trim().split(/[\s,]+/).filter(Boolean).map(Number);
  const out = [];
  for (let i = 0; i + 1 < v.length; i += 2) out.push([v[i], v[i + 1]]);
  return out;
}

function shapeToPath(tag, a) {
  const p = new Path();
  switch (tag) {
    case 'path': return a.d ? Path.fromSVG(a.d) : null;
    case 'rect': {
      const w = num(a.width), h = num(a.height);
      if (!(w > 0 && h > 0)) return null;
      let rx = a.rx, ry = a.ry;
      if (rx === undefined && ry !== undefined) rx = ry;
      if (ry === undefined && rx !== undefined) ry = rx;
      return p.roundRect(num(a.x), num(a.y), w, h, num(rx), num(ry));
    }
    case 'circle': return num(a.r) > 0 ? p.circle(num(a.cx), num(a.cy), num(a.r)) : null;
    case 'ellipse': return num(a.rx) > 0 && num(a.ry) > 0 ? p.ellipse(num(a.cx), num(a.cy), num(a.rx), num(a.ry)) : null;
    case 'line': return p.moveTo(num(a.x1), num(a.y1)).lineTo(num(a.x2), num(a.y2));
    case 'polyline': return p.polygon(points(a.points), false);
    case 'polygon': return p.polygon(points(a.points), true);
  }
  return null;
}

/** Parse an SVG document into a flat draw list plus its intrinsic size. */
export function parseSVG(text) {
  text = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!DOCTYPE[^>]*>/gi, '');
  const re = /<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g;
  const stack = [{ style: { fill: 'black', stroke: 'none' }, matrix: IDENTITY, opacity: 1 }];
  const items = [];
  let width = 0, height = 0, root = null;
  let m;
  while ((m = re.exec(text))) {
    const [, closing, tag, attrText, selfClosing] = m;
    if (closing) { if ((tag === 'g' || tag === 'svg') && stack.length > 1) stack.pop(); continue; }
    const a = parseAttrs(attrText);
    const parent = stack[stack.length - 1];
    const style = { ...parent.style };
    for (const k of INHERITED) if (a[k] !== undefined) style[k] = a[k];
    let matrix = multiply(parent.matrix, parseTransform(a.transform));
    const opacity = parent.opacity * num(a.opacity, 1);
    if (tag === 'svg' && !root) {
      root = a;
      const vb = (a.viewBox || '').split(/[\s,]+/).filter(Boolean).map(Number);
      width = num(a.width, vb[2] || 300);
      height = num(a.height, vb[3] || 150);
      if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
        // preserveAspectRatio="xMidYMid meet"
        const s = Math.min(width / vb[2], height / vb[3]);
        const tx = (width - vb[2] * s) / 2 - vb[0] * s, ty = (height - vb[3] * s) / 2 - vb[1] * s;
        matrix = multiply(matrix, [s, 0, 0, s, tx, ty]);
      }
    }
    if (tag === 'g' || tag === 'svg') {
      if (!selfClosing) stack.push({ style, matrix, opacity });
      continue;
    }
    const path = shapeToPath(tag, a);
    if (path) items.push({ path, style, matrix, opacity });
  }
  return { width, height, items };
}

export function renderSVG(text, { scale: k = 1, background = null, tolerance } = {}) {
  const doc = parseSVG(text);
  const W = Math.max(1, Math.round(doc.width * k)), H = Math.max(1, Math.round(doc.height * k));
  const canvas = new Canvas(W, H, background);
  if (tolerance > 0) canvas.tolerance = tolerance;
  const base = scale(k);
  for (const { path, style, matrix, opacity } of doc.items) {
    const m = multiply(base, matrix);
    if (style.fill && style.fill !== 'none') {
      canvas.fill(path, style.fill, {
        rule: style['fill-rule'] === 'evenodd' ? 'evenodd' : 'nonzero',
        matrix: m,
        opacity: opacity * num(style['fill-opacity'], 1),
      });
    }
    const sw = num(style['stroke-width'], 1);
    if (style.stroke && style.stroke !== 'none' && sw > 0) {
      const dash = style['stroke-dasharray'] && style['stroke-dasharray'] !== 'none'
        ? style['stroke-dasharray'].split(/[\s,]+/).filter(Boolean).map(Number) : null;
      canvas.stroke(path, style.stroke, {
        width: sw,
        join: style['stroke-linejoin'] || 'miter',
        cap: style['stroke-linecap'] || 'butt',
        miterLimit: num(style['stroke-miterlimit'], 4),
        dash,
        dashOffset: num(style['stroke-dashoffset'], 0),
        matrix: m,
        opacity: opacity * num(style['stroke-opacity'], 1),
      });
    }
  }
  return canvas;
}
