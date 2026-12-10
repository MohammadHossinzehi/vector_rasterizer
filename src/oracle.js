// Independent reference rasterizers used by the tests and the benchmark.
// They share no code with raster.js.

/** Winding number of point (px, py) against closed polylines. */
export function windingNumber(polys, px, py) {
  let w = 0;
  for (const { pts } of polys) {
    const n = pts.length;
    if (n < 4) continue;
    for (let i = 0; i < n; i += 2) {
      const j = (i + 2) % n;
      const x0 = pts[i], y0 = pts[i + 1], x1 = pts[j], y1 = pts[j + 1];
      if (y0 <= py) {
        if (y1 > py && (x1 - x0) * (py - y0) - (px - x0) * (y1 - y0) > 0) w++;
      } else if (y1 <= py && (x1 - x0) * (py - y0) - (px - x0) * (y1 - y0) < 0) w--;
    }
  }
  return w;
}

/** Brute force supersampling: k x k jittered free grid samples per pixel. */
export function supersample(polys, width, height, rule = 'nonzero', k = 16) {
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let hit = 0;
      for (let sy = 0; sy < k; sy++) {
        for (let sx = 0; sx < k; sx++) {
          const w = windingNumber(polys, x + (sx + 0.5) / k, y + (sy + 0.5) / k);
          if (rule === 'evenodd' ? (w & 1) : w !== 0) hit++;
        }
      }
      out[y * width + x] = hit / (k * k);
    }
  }
  return out;
}

/**
 * Exact coverage of one simple polygon (no self intersections): clip it
 * against every pixel square with Sutherland Hodgman and take the shoelace
 * area. Sutherland Hodgman may leave degenerate zero width bridges for a
 * concave polygon, but those carry zero signed area, so the result is exact.
 */
export function exactPolygonCoverage(pts, width, height) {
  const out = new Float64Array(width * height);
  const poly = [];
  for (let i = 0; i < pts.length; i += 2) poly.push([pts[i], pts[i + 1]]);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of poly) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  for (let y = Math.max(0, Math.floor(minY)); y < Math.min(height, Math.ceil(maxY)); y++) {
    for (let x = Math.max(0, Math.floor(minX)); x < Math.min(width, Math.ceil(maxX)); x++) {
      let p = poly;
      p = clipHalf(p, (q) => q[0] - x, 0);
      p = clipHalf(p, (q) => x + 1 - q[0], 0);
      p = clipHalf(p, (q) => q[1] - y, 1);
      p = clipHalf(p, (q) => y + 1 - q[1], 1);
      out[y * width + x] = Math.abs(shoelace(p));
    }
  }
  return out;
}

function clipHalf(poly, f) {
  const out = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    const fa = f(a), fb = f(b);
    if (fa >= 0) out.push(a);
    if ((fa >= 0) !== (fb >= 0)) {
      const t = fa / (fa - fb);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

function shoelace(p) {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % p.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}
