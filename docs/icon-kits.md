# Icon kits

An icon set is a directory of hand-editable SVGs and one manifest, `icon-set.json`. The builder ([#1293](https://github.com/moritzbrantner/asset-tooling/issues/1293), part of [#135](https://github.com/moritzbrantner/asset-tooling/issues/135)) turns it into PNGs, atlases and one rolling release per set. It needs no Blender, FFmpeg or GPU.

```sh
bun scripts/build-icon-kit.ts --set <set directory> --out <directory>
```

`--frames <directory>` also builds the 9-slice frames and colour tokens of a HUD skin into the same release ([frame kits](frame-kits.md)).

The code is [`src/icon-kit.ts`](../src/icon-kit.ts). It knows no icon set by name: a new set is a new directory. The unpublished fixture in [`test/fixtures/icon-kit`](../test/fixtures/icon-kit) is a complete example, and [`review/icon-kit/sheet.jpg`](../review/icon-kit/sheet.jpg) is its review sheet.

## The manifest

```json
{
  "schema": "icon-set-v1",
  "set": "ability-icons",
  "provenance": "Original artwork for this repository.",
  "canvas": 64,
  "sizes": [32, 48, 64, 128],
  "padding": 1,
  "icons": [
    { "id": "fireball", "source": "flame.svg", "accent": "#ff7a2f" },
    { "id": "shield-bash", "source": "shield.svg" }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `set` | Name of the set, its tar, its bundle key and its release. A lowercase token. |
| `provenance` | Who drew the sources. For adapted artwork, also its origin and licence. Only original or CC0 artwork is allowed. |
| `canvas` | Every SVG's `width` and `height`. Icons are square and share one canvas, so stroke widths match across the set. |
| `sizes` | Edge of each PNG in pixels, ascending, up to 1024. |
| `padding` | Transparent pixels kept inside each edge, the same number at every size. The PNG stays exactly `size` × `size`; the drawing shrinks to fit. |
| `icons[].id` | The key a game looks up, such as an ability id: lowercase letters and digits, with single `-`, `_` or `.` between them. |
| `icons[].source` | SVG path inside the set's directory. Several icons may share one source. |
| `icons[].accent` | Optional lowercase `#rrggbb`. It replaces `currentColor` in the source's `fill`, `stroke` and `stop-color`. |

The order of `icons` doesn't matter; every output is sorted by id.

## The SVG sources

Sources must stay in the [rasterizable subset](vector-artwork.md#raster-derivation-imagevectorrasterize1): shapes and paths with hex colours, and linear or radial gradients. Text, filters, masks, CSS and `<use>` are rejected. Convert text to paths and apply an editor's styles as attributes ("presentation attributes" or "plain SVG" in most export dialogs).

The build checks every source first and lists all the problems in one error: missing files, unsupported features, a canvas of another size, `currentColor` without an accent, and an accent that nothing uses. It writes nothing until all sources pass.

## Output

| File | Content |
| --- | --- |
| `<id>-<size>px.png` | One straight-alpha sRGB PNG per icon and size. |
| `<id>.svg` | The source with its accent filled in, so it renders the same anywhere, at any size. Without an accent it is the source byte for byte. |
| `<set>.atlas-<size>px.png` and `.json` | One atlas per size and its [sprite-atlas manifest](sprite-atlases.md), for a client that wants only those two files. |
| `<set>.tar`, `.tar.sha256`, `export.ref.json` | The same atlases as a [`sprite-atlas-png-v1`](asset-bundles.md#sprite-atlas-png-profile) package, under key `<set>` and variant `<size>px`. |
| `<set>.descriptor.json` | Every icon, accent, atlas and file with its sha256 ([schema](../schemas/icon-kit-descriptor-v1.schema.json)). |
| `lineage.json` | The manifest's hash, the rasterizer and the tar. |
| `review/sheet.png` | Every icon at every size, in id order, on a light and a dark background. Not uploaded. |

The atlas profile holds only atlases, so the per-icon PNGs and the SVGs are release files beside the tar, pinned by the descriptor. The tar also carries each sprite's canonical pixels, which makes it far larger than the PNGs (1.6 MB for the five fixture icons). A web client should fetch the loose files.

Atlas cells are equal, untrimmed squares in a near-square grid, with a gutter of 3 px on each side (one repeated edge pixel and 2 px of transparency). Each sprite's `rect` in the manifest is its full icon, and its pivot is the centre. The profile allows 4 megapixels per atlas, about 240 icons at 128 px.

A rebuild gives the same bytes, except `lineage.json` when the manifest file itself changed.

## Adding a set

1. Put the sources and `icon-set.json` in `assets/icon-sets/<set>/`.
2. Build it and look at `review/sheet.png`, above all at the smallest size and on both backgrounds. A passing build doesn't mean the icons read well.
3. Add `releases/<set>.json`, named like the manifest's `set`:

   ```json
   {
     "script": "scripts/build-icon-kit.ts",
     "args": ["--set", "assets/icon-sets/<set>"]
   }
   ```

   CI publishes the release when the PR merges, and again whenever a file in that directory changes ([README](../README.md#publishing-a-rolling-release)). The kit budgets measure glTF cost, so an icon set has none.
4. Add the set to [`review/production-studio/releases.json`](../review/production-studio/releases.json) as `unsupported`, since the studio reviews 3D models, and to `scope.excluded` in [`src/style-conformance-greyhaven.json`](../src/style-conformance-greyhaven.json).
5. Describe the set in `docs/<set>.md`: its style, its id table and the review sheet.

## Comparing styles

Before a full set is drawn, a few icons in each candidate style go to the owner. Each candidate is an ordinary icon set under `review/<review>/<candidate>/`, and `review/<review>/review.json` names the candidates, the captions, the game's bar and slot colours and some reference images.

```sh
bun scripts/icon-style-review.ts --review review/ability-icon-styles --work .artifacts/ability-icon-styles
```

It writes one sheet per candidate and `overview.jpg` with all of them, every icon 1:1 in a slot of the game's colours. It needs Playwright's Chromium, and any reference images from Git LFS. Candidates have no `releases/` file, so they are never published.

A finished set uses the same script with one candidate, whose `set` is the path of its directory under `assets/icon-sets`, and `group` on each icon for one row per group: see [`review/ability-icons/review.json`](../review/ability-icons/review.json), the full mmorpg set ([ability icons](ability-icons.md)). With one candidate there is no `overview.jpg`.

Two optional fields show more. `variants` adds lines in another slot colour, such as a selected button, or without colour. `mocks` names HTML fragments of the game's HUD: each candidate's SVG goes into the elements marked `data-icon="<id>"`, and the copies appear side by side in `<mock>.jpg`. When a candidate names a frame set in `frames`, those frames border the elements marked `data-frame="<id>"` and its colour tokens are CSS variables in the mock: see [`review/zoo-hud`](../review/zoo-hud/review.json).

[`review/ability-icon-styles`](../review/ability-icon-styles/README.md) holds the candidates for the mmorpg ability bar ([#1294](https://github.com/moritzbrantner/asset-tooling/issues/1294)), and [`review/zoo-hud-icon-styles`](../review/zoo-hud-icon-styles/README.md) those for Zoo's HUD ([#1296](https://github.com/moritzbrantner/asset-tooling/issues/1296)), which use both fields.

## Tests

`bun test test/icon-kit.test.ts` covers the builder. A set needs no test of its own to build, because a source that doesn't pass the checks fails the build.
