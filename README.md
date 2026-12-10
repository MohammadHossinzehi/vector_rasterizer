# vector_rasterizer

A 2D vector graphics rasterizer written from scratch in zero dependency JavaScript. It takes paths (lines, quadratic and cubic Beziers, elliptical arcs, or raw SVG path data), fills them with the nonzero or evenodd rule, strokes them with miter, round or bevel joins and butt, round or square caps, applies dash patterns, composites the result with alpha, and writes PNG files. A small SVG front end and a CLI sit on top.

The core is an **exact area coverage** scanline rasterizer in the family of FreeType's "gray" rasterizer and font-rs: every pixel receives the exact fraction of its square covered by the shape, computed in closed form, with no supersampling. That is how font engines get crisp, artifact free antialiasing, and it is the part of a graphics stack that is usually hidden inside a browser or a C library.

Rendering `examples/showcase.svg` (fill rules, Beziers, arcs, all three joins, dashes, dots and translucency) with this library and with Chromium gives a mean absolute difference of 0.2 out of 255 per channel over 144,000 pixels; the remaining differences are sub pixel antialiasing on edges and a slight dash phase drift along the rounded rectangle.

## Why it is interesting

Most hobby rasterizers either draw aliased pixels or average a grid of samples per pixel. Both are approximations: a 4x4 grid can only express 17 grey levels, and thin features fall between samples. This project computes coverage analytically and then proves it with tests:

* For any simple polygon the coverage of every pixel matches an independent oracle that clips the polygon against that pixel square (Sutherland Hodgman) and takes the shoelace area. 500 random polygons, including ones hanging off every edge of the canvas, agree to float32 precision.
* Curve flattening uses a derived error bound, not a heuristic. The test suite samples 600 random curves densely and checks that no point is further than the requested tolerance from the polyline.
* Stroke geometry is checked against areas you can work out on paper (an L shaped polyline of width 2 has area exactly 80 with miter joins, 79.5 with bevel, 79 + pi/4 with round) and against a supersampled Minkowski sum of the polyline and a disc for random zigzags.

## Running it

Node 18 or newer. There is nothing to install.

```bash
git clone https://github.com/MohammadHossinzehi/vector_rasterizer
cd vector_rasterizer

npm test                                     # 50 tests, about 1.5 s
npm run demo                                 # writes showcase.png from examples/showcase.svg
node bin/rasterize.js examples/showcase.svg out.png scale=3 background=white
node examples/bench.js                       # accuracy and speed versus supersampling
```

The CLI takes `input.svg output.png` and optional `scale=N`, `background=colour` and `tolerance=px` arguments.

### Browser playground

`docs/index.html` is a live editor: type SVG on the left, see it rasterized by this library on the right, and zoom up to 16x to look at individual pixel coverage. ES modules need an HTTP origin, so start the bundled static server with `npm run playground` and open `http://localhost:8000/docs/`.

### As a library

```js
import { Canvas, Path, linearGradient } from './src/index.js';
import { writeFileSync } from 'node:fs';

const c = new Canvas(200, 120, 'white');

const blob = Path.fromSVG('M20 60 C20 0 120 0 120 60 S180 120 180 60');
c.stroke(blob, '#dc143c', { width: 8, cap: 'round', join: 'round' });

const ring = new Path().circle(60, 60, 40).circle(60, 60, 25);
c.fill(ring, linearGradient(20, 0, 100, 0, [[0, '#4169e1'], [1, '#2e8b57']]), { rule: 'evenodd' });

c.stroke(new Path().rect(130, 20, 50, 40), 'black', { width: 2, dash: [6, 3], matrix: [1, 0, 0.3, 1, 0, 0] });

writeFileSync('out.png', c.toPNG());
```

Lower level pieces are exported too: `flatten`, `strokePolylines`, `dashPolylines`, `Rasterizer` (coverage masks without any colour), `encodePNG`, `parseSVGPath`, and the affine helpers in `matrix`.

## How it works

The pipeline is path, then flattening, then (for strokes) dashing and stroking, then rasterization, then compositing.

```
Path / SVG path data
   |  arcs become cubics when they are added (SVG 1.1 F.6.5 / F.6.6)
   v
flatten.js   Beziers to polylines with a guaranteed max deviation
   v
dash.js      cut into "on" intervals (strokes only)
stroke.js    offset outlines with joins and caps (strokes only)
   v
raster.js    exact area coverage into a float mask, nonzero or evenodd
   v
canvas.js    premultiplied source over compositing, solid or gradient paint
png.js       8 bit RGBA PNG with CRC32 and Adler32 written from scratch
```

### Coverage accumulation (src/raster.js)

Each edge is cut into pieces, one per pixel row. Within a row a piece runs linearly from `xa` to `xb` over a height `h` and has a direction (down is +1, up is -1). The coverage that piece contributes to pixel column `i` is the integral over the piece of `clamp(i + 1 - x(y), 0, 1)`, that is, how much of the row slice of the pixel lies to the right of the edge. Writing that clamp as the difference of two ramps gives

```
cov(i) = dir * h * (R(i + 1) - R(i)),   R(c) = mean over the piece of max(0, c - x)
```

and `R` has a three case closed form: zero left of the piece, quadratic across it, linear to its right. The rasterizer does not store `cov(i)` directly; it stores `cov(i) - cov(i - 1)` in a per row accumulation buffer. After all edges are in, one prefix sum per row reconstructs the signed area under every pixel, so an edge only touches the columns it actually crosses no matter how wide the shape is.

The fill rule is applied to the accumulated value `a`: nonzero uses `min(1, |a|)`, evenodd folds `|a|` with period 2. This is the same model FreeType uses. It is exact whenever edges do not cross each other inside a single pixel. Where they do (the tips of a pentagram, overlapping spokes), the pixel gets the sum of the individual contributions instead of the area of their union, an error that is invisible at normal sizes and that the benchmark quantifies.

Clipping is exact as well. Edges are split at `x = 0` and `x = width`; the parts left of the canvas are clamped onto `x = 0`, where they still add their full winding to every pixel on their right, which is precisely the effect an off screen edge should have. Rows above and below are skipped.

### Flattening with a proof (src/flatten.js)

For a polynomial curve sampled at `n` uniform steps the chord error on each step is at most `h^2 / 8 * max|B''|` with `h = 1/n`. A quadratic has constant second derivative `2(p0 - 2p1 + p2)`, a cubic's is bounded by `6 max(|p0 - 2p1 + p2|, |p1 - 2p2 + p3|)`. Solving for `n` gives

```
quadratic: n = ceil(sqrt(|p0 - 2p1 + p2| / (4 tol)))
cubic:     n = ceil(sqrt(3 M / (4 tol)))
```

so the segment count scales with the square root of the precision asked for, straight curves cost one segment, and the guarantee holds for every curve. Fills are flattened in device space; strokes are flattened and stroked in user space (so a non uniform transform shapes the pen correctly) with the tolerance divided by the transform's scale.

### Stroking (src/stroke.js)

An open polyline becomes one closed contour: the left offset going forward, the end cap, the left offset of the reversed polyline (the right side) coming back, and the start cap. A closed polyline becomes two loops in opposite directions, so the nonzero rule fills the band and leaves the hole.

At each vertex the cross product of the two normals says which side is outside the turn. The outer side gets the join: a miter tip at `p + (n + m) hw^2 / (hw^2 + n.m)` when its SVG ratio `1 / sin(theta / 2)` is within the miter limit, otherwise a bevel; or a round arc subdivided so its sagitta stays within tolerance. The inner side routes the outline through the vertex itself. That small loop overlaps the stroke body with the same orientation, so under nonzero it only adds winding where coverage is already full, and it never opens a gap even for hairpin turns or segments shorter than the stroke width. Strokes are therefore always filled with nonzero regardless of the path's own fill rule. Zero length subpaths become dots for round and square caps, as SVG specifies.

### Dashing (src/dash.js)

SVG semantics: odd arrays repeat, negative offsets wrap, zero length dashes make dots (with round caps you get a dotted line), every subpath restarts the pattern, and on a closed path the dash that runs over the seam is merged with the first one so the seam does not get two caps.

### Compositing and output

Colours are composited source over in premultiplied form and converted back to straight alpha for output. Gradients are functions evaluated at pixel centres. The PNG writer emits filter type 0 rows into a zlib stream; by default it uses stored deflate blocks so the module works unchanged in a browser, and the CLI passes Node's `zlib.deflateSync` for small files.

## Tests

`npm test` runs 50 tests with Node's built in runner. The important ones:

* **Coverage:** per pixel equality with a polygon clipping oracle for 500 random polygons, on and off canvas; total coverage equals shoelace area; winding direction and integer translation invariance; evenodd and nonzero on a pentagram and on nested contours; slivers 0.001 px thick.
* **Flattening:** dense sampling of 600 random quadratics and cubics against the tolerance; square root scaling; straight curves use one segment.
* **Paths:** every SVG command in absolute and relative form, implicit repeats, `S` and `T` reflection, packed arc flags, compact numbers like `M.5.5L-1e1-2.5`, error offsets, radius correction for undersized arcs, exact arc endpoints, canvas style arcs in both directions.
* **Strokes:** exact areas for caps, joins and frames; the miter limit switching to bevel exactly at `1/sin(theta/2)`; round strokes versus a supersampled Minkowski sum; hairpins; dots.
* **Dashes:** piece counts and lengths, offsets, corners, zero length dots, seam merging, validation.
* **Output:** CRC32 and Adler32 check values, stored deflate round tripped through real zlib, PNG decode of both deflate paths, colour parsing, exact compositing values, gradients, SVG documents with viewBox, groups, style attributes, evenodd and opacity.

The oracles (`src/oracle.js`) share no code with the rasterizer: a winding number point test for supersampling and a Sutherland Hodgman clipper for exact polygon coverage.

## Benchmark

`node examples/bench.js` rasterizes a scene of curves, a circle and overlapping spokes at 160x120 and compares against 32x32 supersampling as ground truth:

```
filled scene (nonzero)  ms/frame   mean |err|    max |err|
exact area coverage         0.71      1.09e-4      0.1950
supersample 4x4           211.92      1.15e-3      0.1094
supersample 8x8           957.42      4.10e-4      0.0625

stroked curve
exact area coverage         0.21      1.11e-4      0.0500
supersample 8x8          1377.38      2.00e-4      0.0625
```

The analytic rasterizer has lower mean error than 64 samples per pixel. Its max error sits at pixels where several edges cross, the documented limitation above; for strokes, which have no such crossings at their boundary, it beats 8x8 on both measures. (The supersampler is a deliberately naive reference with no acceleration, so only the error columns are a fair comparison.)

## Layout

```
src/
  path.js      Path builder, SVG path data parser, arc to cubic conversion
  flatten.js   bounded error flattening, polyline utilities
  raster.js    exact area coverage rasterizer
  stroke.js    joins, caps, inner pivot stroker
  dash.js      dash patterns
  paint.js     colours and gradients
  canvas.js    fill, stroke, compositing, RGBA and PNG output
  png.js       PNG, CRC32, Adler32, stored deflate
  svg.js       SVG subset renderer and transform lists
  matrix.js    affine transforms
  oracle.js    independent reference rasterizers for tests
bin/rasterize.js   CLI
docs/index.html    browser playground
examples/          showcase.svg, bench.js, serve.js
test/              node:test suites
```

## Limits

The SVG front end covers shapes, groups, transforms and presentation attributes, not text, images, CSS selectors, clipping, masks or gradient references. Compositing happens on sRGB encoded values, as Canvas2D does, rather than in linear light. Dash lengths are measured along the flattened polyline, so on tight curves the pattern can drift from a browser's by a fraction of a pixel.

## References

* Raph Levien, "Inside the fastest font renderer in the world" (font-rs), 2016
* David Turner, FreeType `ftgrays.c`, the gray scale anti aliased rasterizer
* W3C, SVG 1.1 Implementation Notes, appendix F.6 (elliptical arcs)
* W3C, SVG Strokes Module: `stroke-linejoin`, `stroke-miterlimit`, `stroke-dasharray`
* PNG Specification, Third Edition; RFC 1950 and RFC 1951

## License

MIT
