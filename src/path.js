// Path model: a list of subpaths built from M, L, Q, C and Z segments.
// Elliptical arcs are converted to cubic Beziers when they are added, so the
// rest of the pipeline (flattening, stroking, rasterizing) only ever sees
// lines, quadratics and cubics.

import { apply } from './matrix.js';

export class Path {
  constructor() {
    /** @type {Array<Array<any>>} each command is [op, ...coords] */
    this.cmds = [];
    this.cx = 0; this.cy = 0;     // current point
    this.sx = 0; this.sy = 0;     // start of current subpath
    this.open = false;            // a subpath has been started
  }

  moveTo(x, y) {
    this.cmds.push(['M', x, y]);
    this.cx = this.sx = x; this.cy = this.sy = y; this.open = true;
    return this;
  }
  _ensure() { if (!this.open) this.moveTo(this.cx, this.cy); }
  lineTo(x, y) {
    this._ensure();
    this.cmds.push(['L', x, y]); this.cx = x; this.cy = y; return this;
  }
  quadTo(x1, y1, x, y) {
    this._ensure();
    this.cmds.push(['Q', x1, y1, x, y]); this.cx = x; this.cy = y; return this;
  }
  cubicTo(x1, y1, x2, y2, x, y) {
    this._ensure();
    this.cmds.push(['C', x1, y1, x2, y2, x, y]); this.cx = x; this.cy = y; return this;
  }
  close() {
    if (this.open) {
      this.cmds.push(['Z']);
      this.cx = this.sx; this.cy = this.sy; this.open = false;
    }
    return this;
  }

  /** SVG style elliptical arc from the current point to (x, y). */
  arcTo(rx, ry, xAxisRotationDeg, largeArc, sweep, x, y) {
    this._ensure();
    for (const c of arcToCubics(this.cx, this.cy, rx, ry, xAxisRotationDeg, largeArc, sweep, x, y)) {
      if (c.length === 2) this.lineTo(c[0], c[1]);
      else this.cubicTo(...c);
    }
    this.cx = x; this.cy = y;
    return this;
  }

  /** Canvas style arc around a centre. Angles in radians, y axis pointing down. */
  arc(cx, cy, r, a0, a1, counterclockwise = false) {
    const TAU = Math.PI * 2;
    const mod = (v) => ((v % TAU) + TAU) % TAU;
    let sweep;
    if (!counterclockwise) sweep = a1 - a0 >= TAU ? TAU : mod(a1 - a0);
    else sweep = a0 - a1 >= TAU ? -TAU : -mod(a0 - a1);
    const x0 = cx + r * Math.cos(a0), y0 = cy + r * Math.sin(a0);
    if (this.open) this.lineTo(x0, y0); else this.moveTo(x0, y0);
    const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9));
    const step = sweep / n;
    let a = a0;
    for (let i = 0; i < n; i++) {
      this.cubicTo(...arcSegment(cx, cy, r, r, 0, a, step));
      a += step;
    }
    return this;
  }

  rect(x, y, w, h) {
    return this.moveTo(x, y).lineTo(x + w, y).lineTo(x + w, y + h).lineTo(x, y + h).close();
  }
  ellipse(cx, cy, rx, ry) {
    this.moveTo(cx + rx, cy);
    for (let i = 0; i < 4; i++) this.cubicTo(...arcSegment(cx, cy, rx, ry, 0, (i * Math.PI) / 2, Math.PI / 2));
    return this.close();
  }
  circle(cx, cy, r) { return this.ellipse(cx, cy, r, r); }
  roundRect(x, y, w, h, rx, ry = rx) {
    rx = Math.min(Math.abs(rx), w / 2); ry = Math.min(Math.abs(ry), h / 2);
    if (rx === 0 || ry === 0) return this.rect(x, y, w, h);
    return this.moveTo(x + rx, y)
      .lineTo(x + w - rx, y).arcTo(rx, ry, 0, 0, 1, x + w, y + ry)
      .lineTo(x + w, y + h - ry).arcTo(rx, ry, 0, 0, 1, x + w - rx, y + h)
      .lineTo(x + rx, y + h).arcTo(rx, ry, 0, 0, 1, x, y + h - ry)
      .lineTo(x, y + ry).arcTo(rx, ry, 0, 0, 1, x + rx, y)
      .close();
  }
  polygon(points, closed = true) {
    points.forEach(([x, y], i) => (i === 0 ? this.moveTo(x, y) : this.lineTo(x, y)));
    return closed ? this.close() : this;
  }

  /** Append every command of another path. */
  addPath(other) {
    for (const c of other.cmds) this.cmds.push(c.slice());
    this.cx = other.cx; this.cy = other.cy; this.sx = other.sx; this.sy = other.sy; this.open = other.open;
    return this;
  }

  /** New path with every point mapped through an affine matrix (Beziers stay Beziers). */
  transform(m) {
    const p = new Path();
    for (const c of this.cmds) {
      const out = [c[0]];
      for (let i = 1; i < c.length; i += 2) out.push(...apply(m, c[i], c[i + 1]));
      p.cmds.push(out);
    }
    [p.cx, p.cy] = apply(m, this.cx, this.cy);
    [p.sx, p.sy] = apply(m, this.sx, this.sy);
    p.open = this.open;
    return p;
  }

  bounds() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of this.cmds) for (let i = 1; i < c.length; i += 2) {
      x0 = Math.min(x0, c[i]); x1 = Math.max(x1, c[i]);
      y0 = Math.min(y0, c[i + 1]); y1 = Math.max(y1, c[i + 1]);
    }
    return { x0, y0, x1, y1 }; // control point hull, a conservative box
  }

  toSVG(precision = 4) {
    const f = (v) => +v.toFixed(precision);
    return this.cmds.map((c) => c[0] + c.slice(1).map(f).join(' ')).join('');
  }

  static fromSVG(d) { return parseSVGPath(d); }
}

// ---------------------------------------------------------------------------
// Arcs

/** One cubic approximating an elliptical arc of at most 90 degrees. */
function arcSegment(cx, cy, rx, ry, phi, theta, delta) {
  const k = (4 / 3) * Math.tan(delta / 4);
  const cosP = Math.cos(phi), sinP = Math.sin(phi);
  const pt = (t, dx, dy) => {
    // point on the unrotated ellipse plus a tangent offset, then rotate by phi
    const ex = rx * (Math.cos(t) + dx), ey = ry * (Math.sin(t) + dy);
    return [cx + cosP * ex - sinP * ey, cy + sinP * ex + cosP * ey];
  };
  const t1 = theta + delta;
  const c1 = pt(theta, -k * Math.sin(theta), k * Math.cos(theta));
  const c2 = pt(t1, k * Math.sin(t1), -k * Math.cos(t1));
  const e = pt(t1, 0, 0);
  return [...c1, ...c2, ...e];
}

/**
 * SVG endpoint arc to a list of cubics, following the SVG 1.1 implementation
 * notes (F.6.5 centre conversion and F.6.6 out of range radii correction).
 */
export function arcToCubics(x1, y1, rx, ry, rotDeg, largeArc, sweep, x2, y2) {
  if (x1 === x2 && y1 === y2) return [];
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (rx === 0 || ry === 0) return [[x2, y2]];
  const phi = (rotDeg * Math.PI) / 180;
  const cosP = Math.cos(phi), sinP = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cosP * dx + sinP * dy, y1p = -sinP * dx + cosP * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) { const s = Math.sqrt(lambda); rx *= s; ry *= s; }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let coef = Math.sqrt(Math.max(0, num / den));
  if (!!largeArc === !!sweep) coef = -coef;
  const cxp = (coef * rx * y1p) / ry, cyp = (-coef * ry * x1p) / rx;
  const cx = cosP * cxp - sinP * cyp + (x1 + x2) / 2;
  const cy = sinP * cxp + cosP * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const theta = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let delta = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9));
  const out = [];
  for (let i = 0; i < n; i++) out.push(arcSegment(cx, cy, rx, ry, phi, theta + (i * delta) / n, delta / n));
  // land exactly on the requested endpoint
  const last = out[out.length - 1];
  last[4] = x2; last[5] = y2;
  return out;
}

// ---------------------------------------------------------------------------
// SVG path data parser (SVG 1.1 / SVG 2 path grammar)

const PARAMS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

export function parseSVGPath(d) {
  let i = 0;
  const n = d.length;
  const isWs = (ch) => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === ',';
  const skip = () => { while (i < n && isWs(d[i])) i++; };
  const fail = (msg) => { throw new SyntaxError(`${msg} at offset ${i} in path data`); };
  const number = () => {
    skip();
    const m = /^[+\-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+\-]?\d+)?/.exec(d.slice(i, i + 64));
    if (!m) fail('expected a number');
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const flag = () => {
    skip();
    const ch = d[i];
    if (ch !== '0' && ch !== '1') fail('expected an arc flag');
    i++;
    return ch === '1';
  };
  const atNumber = () => { skip(); return i < n && /[+\-.\d]/.test(d[i]); };

  const p = new Path();
  let lastCtrl = null; // reflected control point source for S and T
  let cmd = null;
  skip();
  while (i < n) {
    let fresh = false;
    if (/[A-Za-z]/.test(d[i])) {
      cmd = d[i++]; fresh = true;
      if (!(cmd.toUpperCase() in PARAMS)) fail(`unknown command '${cmd}'`);
    } else if (cmd === null) fail('path data must start with a command');
    else if (!atNumber()) fail('unexpected character');
    const up = cmd.toUpperCase();
    const rel = cmd !== up;
    const ox = rel ? p.cx : 0, oy = rel ? p.cy : 0;
    switch (up) {
      case 'Z':
        if (!fresh) fail('numbers are not allowed after Z');
        p.close(); lastCtrl = null; break;
      case 'M': {
        const x = number() + ox, y = number() + oy;
        p.moveTo(x, y); lastCtrl = null;
        cmd = rel ? 'l' : 'L'; // implicit lineto for extra pairs
        break;
      }
      case 'L': { const x = number() + ox, y = number() + oy; p.lineTo(x, y); lastCtrl = null; break; }
      case 'H': { p.lineTo(number() + ox, p.cy); lastCtrl = null; break; }
      case 'V': { p.lineTo(p.cx, number() + oy); lastCtrl = null; break; }
      case 'C': {
        const a = [number() + ox, number() + oy, number() + ox, number() + oy, number() + ox, number() + oy];
        p.cubicTo(...a); lastCtrl = ['C', a[2], a[3]]; break;
      }
      case 'S': {
        const [rx, ry] = lastCtrl && lastCtrl[0] === 'C' ? [2 * p.cx - lastCtrl[1], 2 * p.cy - lastCtrl[2]] : [p.cx, p.cy];
        const a = [number() + ox, number() + oy, number() + ox, number() + oy];
        p.cubicTo(rx, ry, ...a); lastCtrl = ['C', a[0], a[1]]; break;
      }
      case 'Q': {
        const a = [number() + ox, number() + oy, number() + ox, number() + oy];
        p.quadTo(...a); lastCtrl = ['Q', a[0], a[1]]; break;
      }
      case 'T': {
        const [qx, qy] = lastCtrl && lastCtrl[0] === 'Q' ? [2 * p.cx - lastCtrl[1], 2 * p.cy - lastCtrl[2]] : [p.cx, p.cy];
        const x = number() + ox, y = number() + oy;
        p.quadTo(qx, qy, x, y); lastCtrl = ['Q', qx, qy]; break;
      }
      case 'A': {
        const rx = number(), ry = number(), rot = number();
        const large = flag(), sweep = flag();
        const x = number() + ox, y = number() + oy;
        p.arcTo(rx, ry, rot, large, sweep, x, y); lastCtrl = null; break;
      }
    }
    skip();
  }
  return p;
}
