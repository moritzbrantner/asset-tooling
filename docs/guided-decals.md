# Guided decals

`asset-tooling/recipes/guided-decals` builds a 2D decal whose opacity and shape come from a saved guide instead of numeric shape parameters ([#140](https://github.com/moritzbrantner/asset-tooling/issues/140), 2D application; surfaces for [#135](https://github.com/moritzbrantner/asset-tooling/issues/135)). The guide is a painted mask or an externally drawn polyline. Typical results are a stain, a chalk mark, or a grass overlay with a path cut out of it.

```ts
import { buildGuidedDecal, loadGuidedDecalGuides } from "asset-tooling/recipes/guided-decals";

const guides = loadGuidedDecalGuides(recipe, (file) => readBesideRecipe(file)); // verifies every guide first
const build = await buildGuidedDecal(absoluteRoot, recipe, guides);              // build.decal, build.mask, build.fill, build.steps
```

The module adds no image, curve or raster kernel. Each stage is an existing registered operation with its own build identity and content-addressed output:

1. **Fill.** The first fill step is a generator (`image.procedural.texture.tileable-noise`). Up to seven transforms can follow it: `image.scalar.color-ramp`, `image.grayscale`, `image.blur`, `image.threshold`, `image.levels`, `image.convolve`, `image.morphology` or `image.flip`.
2. **Guide to mask.** A mask guide is the mask as saved. A polyline guide becomes one SVG `<polyline>`: a white stroke of `strokeWidth` pixels with round caps and joins (`decalPolylineSvg`). `image.vector.rasterize@1` rasterizes it at the canvas size with no padding, and `image.channel.extract@1` (alpha) turns its coverage into an opaque grayscale mask.
3. **Mask steps.** Up to eight of `image.blur`, `image.threshold`, `image.levels`, `image.convolve`, `image.morphology` or `image.flip` run in order. To invert, use `image.convolve` with weights `[-1]`, divisor 1 and bias 255. An inverted stroke is a path exclusion.
4. **Decal.** `image.mask.apply@1` (luma) multiplies the fill's alpha by the mask.

Every stage must keep the canvas size. A stage that would change it, or an operation outside these lists, fails.

## Recipe

```json
{
  "schema": "guided-decal-recipe-v1",
  "id": "chalk-arrow",
  "width": 128, "height": 64,
  "fill": [
    { "operation": "image.procedural.texture.tileable-noise", "parameters": { "seed": "17", "width": 128, "height": 64, "gridX": 32, "gridY": 16, "mode": "grayscale" } },
    { "operation": "image.scalar.color-ramp", "parameters": { "low": [196, 190, 176], "high": [250, 248, 240] } }
  ],
  "guides": {
    "stroke": { "kind": "polyline", "space": "decal-pixels", "file": "guides/chalk-arrow.polyline.json", "sha256": "aedd…", "bytes": 144 }
  },
  "shape": { "guide": "stroke", "strokeWidth": 5, "steps": [{ "operation": "image.blur", "parameters": { "radius": 1 } }] }
}
```

- `width` and `height` are 1–1024 pixels. The generator's own `width` and `height` must equal them.
- `guides` declares exactly the guide that `shape.guide` names. An unused or undeclared guide fails.
- `strokeWidth` is an integer from 1 to 128 pixels. Only polyline guides take it.

## Guide convention

Guides follow #140's convention for [terrain](terrain-patches.md#saved-guides) and [material](procedural-materials.md) guides.

- **Space `decal-pixels`:** the decal canvas in pixels, with x to the right, y down and the origin at the canvas's top-left corner. Pixel (i, j) covers [i, i + 1) × [j, j + 1), and its centre is (i + ½, j + ½). This is the only space a decal guide can declare. A guide is never stretched from another space.
- **Mask guide:** an opaque grayscale `rgba8+json` image (`src/image-rgba8.ts`) of exactly the canvas size, read as linear UNORM8. One guide pixel maps to one decal pixel, with no resampling, wrapping or clamping. To use a guide of another size, resample it explicitly and save the result as a new guide. The original stays as it was.
- **Polyline guide:** a JSON file `{ "schema": "decal-guide-polyline-v1", "space": "decal-pixels", "units": "px", "points": [[x, y], …] }` with 2–256 finite points inside [0, width] × [0, height]. A point may not repeat the one before it. The stroke is bounded: nothing is drawn beyond `strokeWidth / 2` of the polyline, apart from the rasterizer's one-pixel antialiasing.
- **Identity:** each guide declares a portable relative `file` (no `..`, `.`, absolute or empty segments), its `sha256` and its byte length (at most 8 MiB). `loadGuidedDecalGuides(recipe, read)` checks the length, the hash and the contents before anything runs. `read` resolves the path against the recipe's folder. A missing, altered or malformed guide fails. Guides are only read, never written.
- **Lineage:** a mask guide enters the object store as its own bytes. A polyline enters as the generated SVG, whose metadata records the polyline's SHA-256. `guidedDecalLineage(build)` lists the guide's pin without its path, plus every stage's operation, parameters and output hash. Moving a guide's file changes no identity. Editing its bytes changes only the stages downstream of the guide. The fill stages keep their identities.

## Example

```sh
bun examples/guided-decals/build.ts      # needs ffmpeg for the PNGs
python3 examples/guided-decals/review.py # Pillow review board
```

The build reads every recipe in `examples/guided-decals/recipes/`. It verifies each recipe's guide, builds the decal, then rebuilds it into a fresh object store and checks that the decal and lineage bytes match. It also checks that the guide files are unchanged. The fill, mask and decal PNGs, `<id>.lineage.json` and `summary.json` go to the ignored `.artifacts/guided-decals/`.

| Recipe | Guide | Mask steps | Result |
| --- | --- | --- | --- |
| `mud-splash` | painted 96×64 mask: soft-rimmed blobs and droplets | none | brown mud stain |
| `chalk-arrow` | 7-point polyline, 5 px stroke | blur 1 | chalk zigzag arrow |
| `meadow-path-cut` | 8-point polyline, 12 px stroke | invert, blur 2 | grass overlay with a path cut out of it |

[`review/guided-decals/board.jpg`](../review/guided-decals/board.jpg) shows, for each recipe, the fill, the saved guide drawn over the fill in magenta, the final mask, and the decal over a checkerboard and over a flat ground colour, at 3× nearest. The board shows that the guides control the decals. It is not consumer, camera or art acceptance.

## Tests

`bun test test/guided-decals.test.ts` covers:

- all-zero and all-one masks;
- one marked pixel and a half-weight pixel on an odd 3×5 guide, plain and flipped;
- polyline coverage, checked against the distance from each pixel centre to the segment (covered within 1.5 px, empty from 3.5 px at a 5 px stroke);
- an inverted polyline as a path exclusion, with no fill left within 1 px of the path;
- a fresh-store replay with identical bytes, unchanged guide bytes, and a moved guide file that keeps every identity;
- rejections before any output is written: path escapes, absolute paths, a wrong hash or length, a wrong space or units, size mismatches, colour or translucent masks, nonfinite, repeated, out-of-canvas or too few or too many points, a bad stroke width, an unknown or generator-less operation, a fill size mismatch, an unused or undeclared guide, and guides that were not loaded or don't match their declaration.

## Not covered

Guide selection, overlays and brush or point editing in the workbench (#127) are not part of this slice, and neither are translate, rotate or scale of a guide by non-quarter-turn amounts. Consumer adoption is left to the consuming game. The trunk-following application of #140 is tracked separately.
