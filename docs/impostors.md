# Octahedral impostors

[#1060](https://github.com/moritzbrantner/asset-tooling/issues/1060), slice 3 of the procedural nature epic [#1013](https://github.com/moritzbrantner/asset-tooling/issues/1013). Forests are drawn in numbers. The tree, pine and bush kits used to end in a coarse hull (`lod2`), and `greyhaven-nature` and `greyhaven-old-growth` in [`lod_impostor.py`](../adapters/blender/lod_impostor.py)'s four colour-only crossed planes. Neither has normals, depth or views from above, so far forests read flat and don't take the sun's direction. This page describes the octahedral impostor that now ends the `greyhaven-trees`, `greyhaven-pines` and `woodland-bushes` chains, how it is built and how it is checked. Drawing it is render-engine's slice 1 of [render-engine#319](https://github.com/moritzbrantner/render-engine/issues/319), which waits on these atlases.

## The bake

`lod_impostor.py`'s `octahedral` mode is Brucks' octahedral impostor (Ryan Brucks, *Octahedral Impostors*, 2018). The piece is rendered orthographically from `frames` × `frames` directions, each into one `cell` px frame of one atlas:

- **`hemi-octahedral`** spreads the views over the upper hemisphere, for trees and bushes seen from the ground and from above.
- **`octahedral`** spreads them over the whole sphere, for pieces also seen from below, such as a big rock on a slope or a cliff.

Every frame covers the piece's bounding sphere: the box centre and the farthest vertex from it, plus 2 %, in the mesh node's own frame. One Cycles render per map draws all frames at once: one instance of the mesh per frame, turned so that its view looks down the camera, on the atlas's grid. Every map is dilated within each frame, and the texels the dilation doesn't reach take the frame's mean colour, so mips never bleed colour into the cut-out edge or between frames. The bake is deterministic: a fixed seed, one CPU thread and no denoising, so a rebuild writes the same bytes (the Blender test checks this).

| Map | glTF slot | Channels | Encoding |
| --- | --- | --- | --- |
| Albedo | `baseColorTexture` | RGB, A | the glTF base colour (texture times `COLOR_0`), sRGB; alpha the coverage, cut out at 0.5 |
| Normal | `normalTexture` | RGB | the shading normal in the mesh node's frame (glTF +Y up), `n * 0.5 + 0.5`, renormalised per texel |
| Depth | `normalTexture` | A | `0.5 + dot(p - center, view) / (2 * radius)`: 1 nearest the viewer, 0 at the back of the sphere |
| Translucency | `metallicRoughnessTexture` | R | the `translucency` parameter on every cut-out material (leaves, needles), 0 on opaque bark, at half the atlas's size; green is roughness 1 (times the factor 0.9), blue metalness 0 |

Frame (col, row), row 0 at the top of the atlas, looks from the unit vector towards the viewer. With `u = 2 (col + 0.5) / frames - 1` and `v = 2 (row + 0.5) / frames - 1`:

- `hemi-octahedral`: `x = (u + v) / 2`, `z = (u - v) / 2`, `y = 1 - |x| - |z|`;
- `octahedral`: `x = u`, `z = v`, `y = 1 - |u| - |v|`, and below the equator (`y < 0`) `x = (1 - |v|) sign(u)`, `z = (1 - |u|) sign(v)`;

then normalised. A frame's right is `normalize(cross(+Y, view))` and its up `cross(view, right)`. The frame spans `center ± radius` along both, left to right and top to bottom.

**What ships.** The output keeps the piece's node names and frame, so a consumer swaps the level in place. Its material (`material`, alphaMode MASK) carries the three maps and, in `extras`, `normalMapSpace: "object"` and `octahedralImpostor`: the layout (`octahedral-impostor-v1`: `layout`, `frames`, `frameSize`, `atlasSize`, `center`, `radius`, `depthRange`, the view rule and what each map holds). The kits repeat it as each piece's `impostor` in their descriptor. The mesh is a fallback for a renderer that does not read the layout: four single-sided quads through the centre (8 triangles), each perpendicular to the frame nearest one of +X, −X, +Z and −Z and showing it. Lit through the object-space normal map, they shade as the piece does from those four sides. A renderer that reads the layout draws one camera-facing quad over the sphere instead, finds the view's place on the grid, blends the nearest frames and offsets each by its depth (parallax).

**Translucency.** render-engine's `Translucency` lights leaves from behind. The impostor keeps it per texel: the leaf and needle cards bake the species' `impostor.translucency` (1 for every species so far) and the bark 0, so a backlit far crown still glows at its rim and its trunk stays dark.

## The operation

`mesh.impostor.octahedral@1` ([`src/impostor.ts`](../src/impostor.ts), the package subpath `asset-tooling/operations/mesh/impostor`) is a registered asset operation, one run of `lod_impostor.py` through `external.blender.script@1` on the managed Blender: a mesh GLB (`mesh`) in, the impostor GLB (`impostor`) out.

| Parameter | Default | |
| --- | --- | --- |
| `layout` | `hemi-octahedral` | or `octahedral` |
| `frames` | 16 | views per side: 4, 8, 16 or 32 |
| `cell` | 32 | each view's edge in px, a power of two from 16 to 256; `frames × cell` at most 4096 |
| `samples` | 16 | Cycles samples per pixel |
| `dilate` | 4 | texels each map spreads past the cut-out edge, within its frame |
| `translucency` | 1 | the cut-out materials' translucency |
| `material` | `Impostor` | the output material's name |

`runOctahedralImpostor(root, { parameters, mesh })` normalises the parameters and runs `runAssetOperation`, so an unchanged bake is a cache hit, keyed by its parameters, its input GLB, `lod_impostor.py` and the Blender release. `impostorWorkflowEntries()` gives workflow-editor's palette its node template and executor ([#1041](https://github.com/moritzbrantner/asset-tooling/issues/1041) slice 2), so it chains after any mesh step, such as `mesh.high-to-low.simplify@1`. `buildKitImpostor` is what the kits call: the bake, the import through `scene.import.gltf@2`, a zero `_WIND` for kits whose every vertex carries one, and the [gate](#the-gate) when `ASSET_TOOLING_IMPOSTOR_REVIEW=<dir>` is set.

**Regrowing.** The bake reads only the finished LOD0: one mesh node with any materials. When grown trees ([#1039](greyhaven-trees.md#grown-not-assembled)) replace a kit's meshes, the same step bakes them, with no change here; the oak and beech in `greyhaven-trees` are already grown season by season and bake like the others.

## The kits

Each kit bakes its impostor from the placed, finished LOD0, and adds it as variant `impostor`, the last of each piece's `lods.levels` (`minScreenSize` 0). The level before it now ends at the impostor's distance. The descriptor's `impostorRule` says how to draw it, and each piece's `impostor` gives its layout.

| Kit | Pieces | Level before | Impostor from | Frames × cell (atlas) | Parameters from |
| --- | --- | --- | --- | --- | --- |
| `greyhaven-trees` | 8 trees × 3 individuals | `lod2` hull | 450 m | 16 × 32 px (512 px); the young oak and beech and the sapling 16 × 16 px (256 px) | the species manifest's `impostor.*` |
| `greyhaven-pines` | 10 trees × 3 individuals (not the litter) | `lod2` hull or envelope | 450 m | 16 × 32 px (512 px); the three giants and the pole spruce 8 × 64 px (512 px); the young spruce and the sapling 16 × 16 px (256 px) | the species manifest's `impostor.*` |
| `woodland-bushes` | 12 bushes | `lod2` hull | 240 m | 16 × 16 px (256 px) | `WOODLAND_BUSH_IMPOSTOR` |

The distances are `greyhaven-nature`'s chain distances for its trees' `lod2` and its bushes' `lod2`. A frame is about the size of the piece's sphere on screen there: a 20 m tree's sphere is about 30–40 px high at 450 m on 1080p, a giant's 60–90 px, a sapling's 8 px, a hazel's about 13 px at 240 m. The atlas stays at 512 px, so a larger tree takes fewer, larger views:

- On the oak (30 px at 450 m), 16 frames of 32 px beat 8 frames of 64 px (FLIP 0.067 against 0.087 at 300 m, 0.049 against 0.076 at 450 m): between widely spaced frames, raised views ghost.
- On the spruce giant (79 px), 8 frames of 64 px beat 16 of 32 px (0.022 against 0.041): 32 px views lose its trunk and sprigs to coverage, and a conifer changes little between views.
- The saplings and young trees (8–18 px) lose nothing with 16 px views (the sapling's FLIP went from 0.061 to 0.035), at a quarter of the cost.

**Species as data** ([#1042](recipe-manifests.md)). The tree and pine manifests carry `impostor.frames`, `impostor.cell` and `impostor.translucency` for every tree. They are build parameters (`BUILD_PARAMETER_GROUPS` in [`src/recipe-manifest.ts`](../src/recipe-manifest.ts)): the kit build reads them (`buildParameters`), while the recipe's `species` input (`recipePieceInput`) and a component build's edits (`editsFor`) leave them out. So an edit to them rebakes the impostor and reruns nothing the recipe built.

### Budgets

Measured on local builds on 2026-12-09 (`scripts/report-kit-costs.ts`; GPU memory as the kit budgets count it, one byte a texel with mips). Each kit's `budget` in `releases/` is raised to fit. The KTX2 pass encodes the albedo as UASTC sRGB (the kits' rule for cut-out base colours), the normal and depth as UASTC and the translucency as ETC1S.

| Kit | Impostors | Download: impostors / kit | GPU textures: impostors / kit | Materials |
| --- | ---: | ---: | ---: | --- |
| `greyhaven-trees` | 24 | 8.38 / 22.09 MiB (13.71 before) | 12.77 / 18.44 MiB (5.67 before) | 11 (one more) |
| `greyhaven-pines` | 30 | 8.67 / 24.79 MiB (16.12 before) | 18.96 / 24.29 MiB (5.33 before) | 3 (one more) |
| `woodland-bushes` | 12 | 1.67 / 3.12 MiB (1.45 before) | 2.25 / 3.58 MiB (1.33 before) | 3 (one more) |

A 512 px impostor is 0.75 MiB of GPU memory (two 512 px maps and the 256 px translucency). The oak's downloads 0.56 MiB: the albedo 254 KiB, the normal and depth 303 KiB, the translucency 14 KiB. A 256 px impostor is about a quarter of that. Each impostor adds one draw call and 8 triangles where it replaces a hull of a few hundred. Two levers remain if the download matters more than the edge:

- ETC1S for the impostors' albedo, measured on the oak's: 76 KB instead of 190 KB, with 3.7 % of the covered texels cut out differently against UASTC's 1.6 %, and a mean colour error of 5.5 against 3.7 (0–255).
- A `--textures half` build, which quarters every texture, the atlases included (each frame stays aligned).

## The gate

[`scripts/review-impostor.py`](../scripts/review-impostor.py) (`impostorGate` in `src/impostor.ts`) checks an impostor against its mesh at the switch distance, from 8 views: every 45° of bearing, half way between frames, alternately 5° and 25° above the horizon. Each view is rendered at the kit LOD policy's 60° reference field of view on 1080p from the impostor's distance, so the piece covers exactly the pixels it does where the impostor takes over.

- **Mesh**: LOD0 rendered by `lod_impostor.py`'s own renderer from that direction: albedo and object-space normal, Cycles, the same cut-out. This is the reference render until render-engine draws impostors.
- **Impostor**: the view rebuilt from the atlas as a renderer draws it. The four frames around the view on the grid are weighted bilinearly, each sampled where the view's ray meets the surface its depth gives (two parallax steps), and albedo and normal are blended by coverage, as alpha to coverage or temporal anti-aliasing draws it.
- **Baseline**: another level rendered like the mesh: in the kit builds the level before, or the old crossed planes.

Every image is lit the same way, from its own normals (a sun from the upper left and a sky term), composited over a sky grey and scored against the mesh with FLIP: LDR-FLIP, a NumPy port of NVIDIA's reference implementation (Andersson et al. 2020), at 67 pixels per degree. The script writes each piece's mean FLIP per view and overall (`<name>.impostor.json`) and a sheet with rows for the mesh, the impostor, its FLIP map and the baseline (`<name>.impostor.png`). [`test/blender/recipes/impostor.test.ts`](../test/blender/recipes/impostor.test.ts) runs it on a woodland hazel at 60 m and requires FLIP below 0.08 and below 0.6 times the crossed planes'.

### Results

Every piece of the three kits, from local builds on 2026-12-09 (`ASSET_TOOLING_IMPOSTOR_REVIEW`), each at its own size where the impostor takes over (trees and pines 8–88 px, bushes 10–16 px), the baseline its `lod2`:

| Kit | Pieces | Impostor FLIP: mean (range), worst view | `lod2` FLIP: mean (range) | Impostor better |
| --- | ---: | --- | --- | ---: |
| `greyhaven-trees` | 24 | 0.037 (0.015–0.064), 0.079 | 0.164 (0.025–0.252) | 24 of 24 |
| `greyhaven-pines` | 30 | 0.026 (0.011–0.043), 0.052 | 0.094 (0.025–0.187) | 30 of 30 |
| `woodland-bushes` | 12 | 0.032 (0.027–0.039), 0.050 | 0.208 (0.125–0.280) | 12 of 12 |

The hulls lose most on broadleaf crowns and bushes, whose gaps and lit and shaded sides they fill in; they are closest on the bare snags (0.025–0.053, where the impostor scores 0.012–0.017). On the oak, the crossed planes the kits used to end in score 0.183 at 450 m, the octahedral impostor 0.049. The impostor's error is in the fine gaps of a crown, a little blur between views, and pale thin trunks where a frame is smaller than the tree on screen.

Sheets (rows: mesh, impostor, its FLIP map, `lod2`; eight views each): [`review/impostors/greyhaven-trees.gate.jpg`](../review/impostors/greyhaven-trees.gate.jpg) (oak, beech, birch, alder, young oak, sapling), [`greyhaven-pines.gate.jpg`](../review/impostors/greyhaven-pines.gate.jpg) (Scots pine, spruce, spruce giant, silver fir giant, young spruce, sapling) and [`woodland-bushes.gate.jpg`](../review/impostors/woodland-bushes.gate.jpg) (hazel, holly, bramble, juniper). [`greyhaven-trees.oak.atlas.jpg`](../review/impostors/greyhaven-trees.oak.atlas.jpg) shows the oak's four maps, and [`greyhaven-nature.rock-stratified.octahedral.gate.jpg`](../review/impostors/greyhaven-nature.rock-stratified.octahedral.gate.jpg) the rock in the full layout.

render-engine's [`examples/kit_review`](https://github.com/moritzbrantner/render-engine/blob/main/docs/kit-review.md) can't draw an impostor until render-engine#319 slice 1 does. Until then the gate scores against the reference render above, and the in-engine FLIP is that slice's gate.

## Not here

- `greyhaven-nature` and `greyhaven-old-growth` still end in the crossed planes (planes mode, unchanged). Swapping them is a one-line change in each build: `buildKitImpostor` in place of the planes run. That should follow render-engine#319, since their consumers draw the planes as a plain mesh today.
- No rock kit ships an impostor: the kit LOD policy forbids one for solid pieces. The `octahedral` layout is built and gated on `greyhaven-nature`'s stratified rock (3.2 × 3.0 × 2.2 m, FLIP 0.030 at 120 m from the 8 views, 16 × 32 px frames) for when a big-rock kit wants one.
- The impostor doesn't sway: its `_WIND` is zero. render-engine may sway it as a whole.
