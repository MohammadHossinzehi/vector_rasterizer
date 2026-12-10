// Colours and paints. Internally every colour is straight (non premultiplied)
// RGBA with components in [0, 1]; the canvas premultiplies when compositing.

const NAMED = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff',
  yellow: '#ffff00', cyan: '#00ffff', aqua: '#00ffff', magenta: '#ff00ff', fuchsia: '#ff00ff',
  gray: '#808080', grey: '#808080', silver: '#c0c0c0', maroon: '#800000', olive: '#808000',
  lime: '#00ff00', teal: '#008080', navy: '#000080', purple: '#800080', orange: '#ffa500',
  pink: '#ffc0cb', brown: '#a52a2a', gold: '#ffd700', indigo: '#4b0082', coral: '#ff7f50',
  crimson: '#dc143c', tomato: '#ff6347', salmon: '#fa8072', steelblue: '#4682b4',
  slategray: '#708090', darkslategray: '#2f4f4f', skyblue: '#87ceeb', royalblue: '#4169e1',
  seagreen: '#2e8b57', forestgreen: '#228b22', orchid: '#da70d6', khaki: '#f0e68c',
  transparent: 'rgba(0,0,0,0)',
};

/** Parse '#rgb', '#rgba', '#rrggbb', '#rrggbbaa', 'rgb()', 'rgba()', a CSS name, or an [r,g,b,a] array (0..255, alpha 0..1). */
export function parseColor(c) {
  if (Array.isArray(c)) return [c[0] / 255, c[1] / 255, c[2] / 255, c.length > 3 ? c[3] : 1];
  if (typeof c !== 'string') throw new TypeError(`bad colour ${c}`);
  let s = c.trim().toLowerCase();
  if (NAMED[s]) s = NAMED[s];
  if (s[0] === '#') {
    let h = s.slice(1);
    if (h.length === 3 || h.length === 4) h = [...h].map((ch) => ch + ch).join('');
    if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/.test(h)) throw new SyntaxError(`bad colour ${c}`);
    const v = (k) => parseInt(h.slice(k, k + 2), 16) / 255;
    return [v(0), v(2), v(4), h.length === 8 ? v(6) : 1];
  }
  const m = /^rgba?\(([^)]*)\)$/.exec(s);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    const comp = (p) => (p.endsWith('%') ? parseFloat(p) / 100 : parseFloat(p) / 255);
    const a = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3]);
    return [comp(parts[0]), comp(parts[1]), comp(parts[2]), a];
  }
  throw new SyntaxError(`bad colour ${c}`);
}

/**
 * A paint is either a solid colour or a function (x, y) => [r, g, b, a] evaluated
 * at pixel centres in device space.
 */
export function toPaint(p) {
  if (typeof p === 'function') return { solid: null, at: p };
  const c = parseColor(p);
  return { solid: c, at: () => c };
}

function sampleStops(stops, t) {
  t = Math.min(1, Math.max(0, t));
  if (t <= stops[0].offset) return stops[0].color;
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1], b = stops[i];
    if (t <= b.offset) {
      const u = b.offset === a.offset ? 1 : (t - a.offset) / (b.offset - a.offset);
      return a.color.map((v, k) => v + (b.color[k] - v) * u);
    }
  }
  return stops[stops.length - 1].color;
}

function prepStops(stops) {
  return stops
    .map(([offset, color]) => ({ offset, color: parseColor(color) }))
    .sort((a, b) => a.offset - b.offset);
}

/** Linear gradient between two device space points with [offset, colour] stops. */
export function linearGradient(x0, y0, x1, y1, stops) {
  const s = prepStops(stops);
  const dx = x1 - x0, dy = y1 - y0, len2 = dx * dx + dy * dy || 1;
  return (x, y) => sampleStops(s, ((x - x0) * dx + (y - y0) * dy) / len2);
}

/** Radial gradient centred at (cx, cy) with radius r. */
export function radialGradient(cx, cy, r, stops) {
  const s = prepStops(stops);
  return (x, y) => sampleStops(s, Math.hypot(x - cx, y - cy) / r);
}
