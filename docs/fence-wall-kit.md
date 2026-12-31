# Fence and wall kit: pieces that connect

[#143](https://github.com/moritzbrantner/asset-tooling/issues/143): modular fences and walls on a square grid. Each style has an end, a straight, a corner, a tee and a cross. Their ports share one cross-section, so any two connected pieces meet in the same edge loop at any quarter turn, with matching normals and texture coordinates. It follows the [box-only fence pieces](fence-kit.md) (#179), which stay as the gallery's minimal fixture. This family adds:

- textured styles: a rail fence and a stone wall under cope stones;
- the cross piece;
- port profiles with an identity;
- seams that are continuous in texture as well as in geometry;
- components, so an edit to one piece keeps the others;
- a review kit that render-engine draws.

- **Parameters are data.** [`assets/recipes/fence-wall.json`](../assets/recipes/fence-wall.json) (schema [`fence-wall-recipe-v1`](../schemas/fence-wall-recipe-v1.schema.json)) declares every parameter with a typed descriptor, the component that reads it and the styles it applies to. It also declares the seed group, the variants and the preview layouts. The format is the [Outpost house family](outpost-house-recipe.md)'s, until [#1042](https://github.com/moritzbrantner/asset-tooling/issues/1042) settles the shared one. `bun scripts/build-fence-wall.ts params` lists it all as JSON.
- **Steps are operations.** `FENCE_WALL_OPERATIONS` ([`src/fence-wall-recipe.ts`](../src/fence-wall-recipe.ts)) has typed ports (piece meshes, a material set, a connection description, scenes) and JSON-Schema parameters, so workflow-editor offers the steps as nodes. [`scripts/fence-wall-components.ts`](../scripts/fence-wall-components.ts) builds them through `buildComponents` and `runAssetOperation` (#139).
- **No release.** Nothing is published and no consumer changes. The consumer proofs are follow-up issues (below).

## The connection description

Every style's descriptor carries it as `connection` (`fence-wall-connection-v1`, `fenceWallConnection`).

| Rule | What it says |
| --- | --- |
| Grid | Square cells of `cell` whole metres; cells are (x, z) with x east and z south |
| Frame | glTF, right-handed, +Y up. The origin is the cell's centre on the ground. East is +X, north −Z, west −X, south +Z |
| Ports at turn 0 | end `east`; straight `east, west`; corner `east, north`; tee `east, north, west`; cross all four. A port's anchor is its edge's midpoint on the ground (`fenceWallAnchor`) |
| Turns | 0–3 counter-clockwise quarter turns about +Y; east turns to north (`fenceWallPorts`, `turnPoint`) |
| Mirroring | Unsupported and never needed: every piece is symmetric about its arms, so a mirror image is one of its turns. A test checks this for every piece and turn |
| Profile | Every point a piece has on a port plane, as (across, up). It is symmetric about the centre line, so the two facing ports of a connection list the same points. The id hashes the style, the cell and the points: ports connect only when their ids are equal, so a fence never joins a wall, nor a 2 m piece a 3 m one |
| Tolerance | Points and anchors within 1 mm, UVs within 0.0005, normals within 0.001 |
| Overlap | No face on a port plane and nothing past the cell's edge. Two connected pieces meet in one shared edge loop, with no gap, no overlap and no hidden face |
| Textures | 1 m tiles. U runs along each arm's own axis (X or Z, signed); V runs up the sides, and out from the centre line on top, where faces are split. A port sits a whole number of tiles from the centre, so both sides sample the same texel on the joint at any turn. Under a half turn the pattern mirrors at the joint: a crease, not a step |

Placed on the cells of a grid, the pieces fence through cells: a puzzle's wall run, a field boundary. To fence the edges of a game's tiles, as Zoo's habitats do, place them on the tiles' corners with `cell` equal to the tile. Each arm then runs half way along a tile edge, and the corner, tee and cross pieces are the posts where habitat boundaries meet.

`evaluateFenceWallLayout` is the reference evaluator for previews and tests. Each placement has an id, a piece, a cell, its turns and a profile id. It reports connections, mismatches (`no-port`, or `profile` for another style or cell size) and open ends. It rejects duplicate ids, doubly occupied or fractional cells and turns outside 0–3. Placement, collision and traversal stay with the game; a rendered fence decides nothing.

## Styles and pieces

| Variant | Style | Cell | Height | Pieces (triangles) | Profile points |
| --- | --- | --- | --- | --- | --- |
| `rail-fence` | two rails between square posts with pitched caps, weathered grey-brown timber | 2 m | 1.1 m | end 36, straight 60, corner 60, tee 84, cross 108 | 12 |
| `paddock-fence` | three heavier rails between flat-topped posts | 3 m | 1.3 m | end 46, straight 82, corner 82, tee 118, cross 154 | 18 |
| `stone-wall` | a battered wall of coursed stone under a row of cope stones; piers with cap slabs at ends and junctions; straights without a pier | 2 m | 1.0 m | end 90, straight 212, corner 160, tee 230, cross 300 | 10 |

- **Rail fence.** A post stands at the cell's centre (a straight can go without one: `straight.post: none`). Each rail runs from the post's face to the port, open at the port.
- **Stone wall.** The body is a trapezoid from its footing (`wall.base` at `−sink`) to under the coping (`wall.top`). Its top face is split on the centre line.
- **Cope stones.** One stone is centred on every port, so the two pieces either side each lay half of it. The stones between are jittered in height and width by the `stones` seed group; the stones the ports cut keep the profile exactly.
- **Materials.** One material per style, `fence-wall-wood` or `fence-wall-stone`: the Outpost kit's tileable wood and coursed stone (`outpost.py`'s `material`), tinted and weathered.
- **Collision proxies.** Every piece has boxes in its own frame (`fenceWallProxies`): its post or pier, and one per arm from the post's face to the port, up to the top rail or the coping. A preview's proxies are its pieces' boxes, turned and moved to their cells.
- **Levels.** One level, declared as `lods` with full detail. The pieces are 36 to 300 triangles, and any coarser level would have to keep the profile's points.

The previews (`previews` in the manifest) are deterministic layouts that every variant assembles. The manifest fails if one has a mismatched port or an open end.

- `run`: an end, straights, a tee branching to a corner, and more ends.
- `yard`: four paddocks round a cross, with a lane running east to an end. It uses every piece and all four turns of the corner.

## Components

| Component | Operation | Reads | Output |
| --- | --- | --- | --- |
| `piece.<kind>` | `recipe.fence-wall.piece@1` ([`fence_wall.py`](../adapters/blender/fence_wall.py)) | the shared values its style reads; its own kind's (`end.*`, `straight.*`, `junction.*`); the `stones` sub-seed | the piece at turn 0, untextured, its port points in its observations |
| `materials` | `recipe.fence-wall.materials@1` (`fence_wall.py`, `outpost.py`) | `palette.*`, `weathering` | the style's material on one quad |
| `connection` | `recipe.fence-wall.connection@1` (TypeScript) | the shared values | the connection description, checked against every piece's port points |
| `assembly.<kind>` | `recipe.fence-wall.assembly@1` (glTF-Transform) | its piece and the material | the piece dressed, with tangents and COLOR_0 |
| `preview.<name>` | `recipe.fence-wall.assembly@1` | the pieces it uses and the material | the layout, each piece's mesh stored once |
| `descriptor` | `recipe.fence-wall.descriptor@1` (TypeScript) | the connection and every assembly | ports, anchors, levels, bounds, proxies and each preview's evaluation |

The `connection` component fails the build when a piece's port points leave the profile, when a port has a point too many or too few, or when a piece has geometry on an edge without a port. The assembly also checks the selected pieces' common profile, grid, style and placements directly, including when invoked without the connection node. A standalone piece or partial run may have open ends, but occupied neighbours must agree.

## Parameters and seed groups

| Key | Owner | Styles | Values |
| --- | --- | --- | --- |
| `style` | shared | all | `rail-fence`, `stone-wall`: picks the profile |
| `cell` | shared | all | 1–4 m, whole metres |
| `height`, `sink` | shared | all | the post's or wall's height (0.6–2 m) and how far it reaches below ground (0–0.3 m) |
| `cap` | shared | all | `flat` or `pitched` posts and piers |
| `rails`, `rail.height`, `rail.depth`, `post.width` | shared | rail fence | 1–3 rails per arm, their section, the straight's post |
| `wall.base`, `wall.top`, `coping.height`, `coping.width`, `coping.stones` | shared | stone wall | the wall's batter, the coping's section, cope stones per half cell |
| `end.width` | ends | all | the end's post or pier, as a multiple of a straight's |
| `straight.post` | straights | all | `post` or `none` |
| `junction.width` | junctions | all | the corner's, tee's and cross's post or pier |
| `palette.wood`, `palette.stone` | materials | one each | sRGB tints over the Outpost textures |
| `weathering` | materials | all | 0–1, the Outpost kit's baked wear |

The seed group `stones` (stone wall only) gives each piece its own sub-seed: `componentSeed` from the group's seed, the family, its version and the piece. A reseed moves every piece's inner cope stones and never a port's.

### What fails closed

The manifest and every request are checked before anything runs, and each failure names its JSON path:

- unknown fields, parameters and seed groups;
- out-of-range or off-step values, and unknown choices;
- a parameter or seed group the style does not read (`$.variants.stone-wall.params.rails: is not read by the stone-wall style`).

Each variant is then checked as a whole:

- the widest post or pier and its cap must fit half the cell;
- a rail must be no deeper than the post that hides its end, and the rails together must take at most half its height;
- the wall's top must be no thicker than its base, and the coping at least as wide as the top, with 0.3 m of wall below it;
- cope stones must be at least 8 cm long.

Every preview is evaluated too. `fence_wall.py` repeats these checks and refuses a piece that crosses its cell.

## Evidence

**Tests.** `bun test test/fence-wall-recipe.test.ts` needs no Blender and takes about a quarter of a second:

- **Manifest and schema.** Failures with their paths, including mismatched, open, doubled and fractional preview placements.
- **Turns.** Every piece and turn against a hand-written port table, all 4 × 4 compositions, and anchors that turn with their ports.
- **Mirroring.** Every piece's mirror image is one of its turns.
- **Evaluator.** Checked against the table over every piece, turn, side and neighbour, with the same profile and with another (1,600 cases): connections, both kinds of mismatch, and open ends, at negative cells.
- **Profiles.** Symmetric, turning with their ports, and changed only by the profile's own parameters. A piece's width, a straight's post, the caps, the material and a cope-stone reseed keep every logical connection; the rails, their height, the wall's height and the cell change it.
- **Stage parameters.** An end's edit reaches `piece.end` and the descriptor; a straight's edit, `piece.straight`; a junction's edit, the corner, tee and cross; a material edit, only the material; a reseed, every stone-wall piece but not the material or the connection. A reversed build lists the same stages with the same parameters.
- **Collision proxies.** Inside the cell, reaching every port.
- **The connection check.** It refuses a missing point, a point moved by 4 mm and geometry on an edge without a port, and accepts a 0.2 mm nudge. It runs through workflow-editor's executor with the same result as `runAssetOperation`.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/recipes/fence-wall.test.ts` builds every variant, plus a rail fence whose straights carry no post (about 65 s). On the GLBs Blender wrote, it checks:

- every piece stays inside its cell and above its footing, and has no face on any port plane;
- each piece has exactly the port points an independently written formula gives for its style, and none on an edge without a port;
- every joint the grid allows meets in the same points, with the same shading normals and the same UVs modulo the tile. That is each piece and turn against each facing neighbour and turn: 576 per configuration, 2,304 in all;
- the assemblies and previews are textured, with tangents and COLOR_0, and the previews evaluate clean;
- the edit sequence below.

A deliberately broken recipe fails the joint check at once: signed V on the top faces, instead of the distance from the centre line, fails at `rail-fence: end turned 0 meets end turned 2 to its east`.

### Edits: what reruns

`build --edits stone-wall` runs this sequence, each step over the last one's store and cache, and checks every claim (`editSequence`, [`scripts/build-fence-wall.ts`](../scripts/build-fence-wall.ts)). The numbers are from a local build on 2026-12-09:

| Step | Executed | Reused | Preserved | Bytes written | Seconds |
| --- | --- | --- | --- | --- | --- |
| cold | 15 | 0 | 0 | 3,336,179 | 9.6 |
| one piece: `end.width` 1.2 → 1.3 | 6: `piece.end`, `connection`, `assembly.end`, both previews, `descriptor` | 9 | 0 | 1,327,886 | 1.6 |
| material: `weathering` 0.3 → 0.4 | 9: `materials`, the five assemblies, both previews, `descriptor` | 6 | 0 | 3,299,428 | 2.1 |
| cope-stone reseed (7 → 8) | 14: every piece, `connection` and everything dressed | 1 (`materials`) | 0 | 2,966,190 | 7.9 |
| undo | 0 | 15 | 0 | 0 | 0 |
| reversed order, fresh store | 15 | 0 | 0 | 3,336,179 (the same objects as the cold build) | 9.8 |
| one piece, cache cleared, the other pieces and the material preserved | 10 | 0 | 5 | 0 | 1.1 |

The seconds are wall-clock on a shared 16-thread machine (load about 5), so only their proportions mean much; the counts are the evidence. Every variant builds cold in about 10 s: 15 components, six of them Blender runs.

- **One piece** (the end's width) reruns that piece, its assembly, the two previews that use it and the descriptor. The connection description reruns over the new piece and comes out as the same object, so every logical connection is unchanged.
- **The material** (the weathering) reruns no piece and not the connection.
- **A reseed** reruns every piece; the connection stays the same object, so no port moved.
- **Undo** builds nothing. A reversed build in a fresh store gives the same objects as the first cold build.
- **Preservation.** With the result cache deleted, the four other pieces and the material are kept by their recorded evidence alone, and the result equals the cached build.

## Review

At the Greyhaven game camera (12 m, pitched 0.42 rad, a 50° field of view, a 1920 × 1080 frame cropped to the subject), in EEVEE through [`scripts/review-outpost-house.py`](../scripts/review-outpost-house.py), which renders any GLB:

- [`review/fence-wall/run.jpg`](../review/fence-wall/run.jpg): the `run` preview of each variant from the front-right and the back-left.
- [`review/fence-wall/yard.jpg`](../review/fence-wall/yard.jpg): the `yard`.
- [`review/fence-wall/pieces.jpg`](../review/fence-wall/pieces.jpg): every piece on its own.

![The run preview at the game camera](../review/fence-wall/run.jpg)

![The yard preview at the game camera](../review/fence-wall/yard.jpg)

[`review/fence-wall/kit-review.jpg`](../review/fence-wall/kit-review.jpg) shows the same pieces and previews drawn by render-engine's engine-side kit review ([`examples/kit_review`](https://github.com/moritzbrantner/render-engine/blob/main/docs/kit-review.md) at render-engine `678b4a8`). It reads them through the kit reader from the review kit's bundle with KTX2 textures, one row per entry at the game camera. The pieces have one level each, so there is no switch to measure.

A piece on its own shows its open ports: an arm that ends on a port plane has no end face, so its inside shows (the stone corner and cross in the last row). That is the overlap rule at work. In a layout every port meets its neighbour, and the evaluator reports any that does not as an open end, to be closed with an end piece.

![The kit in render-engine](../review/fence-wall/kit-review.jpg)

## Run it

```sh
bun scripts/build-fence-wall.ts params
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-fence-wall.ts build --out <dir> [--variants a,b] [--edits stone-wall]
<blender> -b --factory-startup -P scripts/review-outpost-house.py -- --out <dir>/review --sheet run \
  rail=<dir>/pieces/rail-fence/preview-run.glb stone=<dir>/pieces/stone-wall/preview-run.glb
cargo run --release --example kit_review -- <dir>/bundle fence-wall.stone-wall.preview.yard fence-wall.rail-fence.cross --out <dir>/kit-review   # in render-engine
bun test test/fence-wall-recipe.test.ts
BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/recipes/fence-wall.test.ts
```

`build` writes:

- `<dir>/pieces/<variant>/`: `<piece>.glb` dressed with PNG textures, for Blender; `<piece>.raw.glb` as Blender wrote it; `preview-<name>.glb`; the descriptor; the component record;
- the review kit: `<dir>/bundle` and `<dir>/fence-wall.tar`, a `gltf-resources-v1` bundle with KTX2 textures and the `fence-wall-descriptor-v1` attachment, which render-engine's kit reader opens like any kit;
- `<dir>/report.json`.

## Not yet

- **High to low.** These pieces are built directly, with tiling textures. A bake from a detailed source would need its relief continuous across every joint at every turn, which means noise that is periodic per cell and unchanged by a quarter turn. The kit standard's module displaces in each mesh's own frame. Until it can do that, a per-piece bake would break the seams this family guarantees.
- **A release.** Pieces between styles (a fence meeting a wall at a pier) and gates come with a consumer that asks for them. Until then the evaluator reports such a meeting as a `profile` mismatch.
- **Consumer proofs.** They are follow-up issues: Zoo's habitat fences on tile corners, and puzzle-game-core's board. Zoo's pieces are not a variant here: they are flat-coloured pieces with the same ports in the [`zoo-scenery`](https://github.com/moenarch-games/kit-places/blob/main/kits/zoo-scenery.md#fence-junctions) release (#1301), checked with the same port check ([`test/fence-ports.ts`](../test/fence-ports.ts)). Each game keeps its placement legality and collision.
