// Dashing: cut flattened polylines into the "on" intervals of a dash pattern.
//
// Follows SVG stroke-dasharray semantics: an odd length array is repeated to
// make it even, negative values are an error, an all zero array disables
// dashing, and the offset may be negative or larger than the pattern. Each
// subpath restarts the pattern. On a closed subpath, a dash that runs off the
// end and one that starts at the very beginning are joined into a single
// dash so the seam does not get two caps.

export function normalizeDashArray(arr) {
  if (!arr || arr.length === 0) return null;
  if (arr.some((v) => !(v >= 0) || !Number.isFinite(v))) throw new RangeError('dash lengths must be finite and non negative');
  const a = arr.length % 2 ? [...arr, ...arr] : [...arr];
  const total = a.reduce((s, v) => s + v, 0);
  return total > 0 ? a : null;
}

export function dashPolylines(polys, dashArray, dashOffset = 0) {
  const pattern = normalizeDashArray(dashArray);
  if (!pattern) return polys;
  const total = pattern.reduce((s, v) => s + v, 0);
  const out = [];
  for (const { pts, closed } of polys) {
    const P = closed && pts.length >= 4 ? [...pts, pts[0], pts[1]] : pts;
    if (P.length < 4) { out.push({ pts: P, closed: false }); continue; }

    // locate the starting position inside the pattern
    let off = ((dashOffset % total) + total) % total;
    let idx = 0;
    while (off >= pattern[idx] && !(pattern[idx] === 0 && off === 0)) {
      off -= pattern[idx];
      idx = (idx + 1) % pattern.length;
    }
    let remaining = pattern[idx] - off; // length left in the current interval
    let on = idx % 2 === 0;
    let flips = 0;

    const pieces = [];
    let cur = on ? [P[0], P[1]] : null;
    // zero length intervals flip state on the spot; an "on" one becomes a dot
    const skipZeros = (x, y) => {
      while (remaining === 0) {
        if (on) { pieces.push(cur); cur = null; } else cur = [x, y];
        on = !on; flips++;
        idx = (idx + 1) % pattern.length;
        remaining = pattern[idx];
      }
    };
    skipZeros(P[0], P[1]);
    const startsOn = on && flips === 0;
    for (let i = 2; i < P.length; i += 2) {
      let ax = P[i - 2], ay = P[i - 1];
      const bx = P[i], by = P[i + 1];
      let segLen = Math.hypot(bx - ax, by - ay);
      while (segLen > 0) {
        if (remaining >= segLen) {
          remaining -= segLen;
          if (on) cur.push(bx, by);
          segLen = 0;
        } else {
          const t = remaining / segLen;
          const mx = ax + (bx - ax) * t, my = ay + (by - ay) * t;
          if (on) { cur.push(mx, my); pieces.push(cur); cur = null; }
          else cur = [mx, my];
          on = !on; flips++;
          segLen -= remaining;
          ax = mx; ay = my;
          idx = (idx + 1) % pattern.length;
          remaining = pattern[idx];
          skipZeros(mx, my);
        }
      }
    }
    if (on && cur) pieces.push(cur);
    // an off interval that ends exactly at the end of an open path, followed
    // by a zero length dash, still owes us a dot there
    if (!closed && !on && remaining === 0 && pattern[(idx + 1) % pattern.length] === 0) {
      pieces.push([P[P.length - 2], P[P.length - 1]]);
    }
    if (closed && flips === 0) { out.push({ pts, closed: true }); continue; }
    // merge the wrap around dash of a closed path
    if (closed && startsOn && on && pieces.length > 1) {
      const last = pieces.pop();
      const first = pieces[0];
      pieces[0] = [...last, ...first.slice(2)];
    }
    for (const p of pieces) out.push({ pts: p, closed: false });
  }
  return out;
}
