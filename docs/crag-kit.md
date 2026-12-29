# Crag kit

The crag kit ([#480](https://github.com/moritzbrantner/asset-tooling/issues/480)) dresses Greyhaven's box-shaped crags and cliffs (mmorpg `highlands::CRAGS`: footprints 6–10 m wide, 8–16 m tall, two of them sheer; the Redbrand Hollow's box cliffs), which otherwise draw as plain grey boxes. It is a reproducible procedural Blender recipe, [`adapters/blender/crag.py`](../adapters/blender/crag.py), with a descriptor and a `gltf-resources-v1` bundle in one rolling release, `crag-kit` (`crag.kit.tar`, Atlas Decision 7.1.5), never a numbered one.

Gameplay owns the collision: the box stays the collider, and the modules are presentation over it. Their box `collisionProxies` serve consumers without colliders.

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-crag-kit.ts --out <directory>
```

[`scripts/build-crag-kit.ts`](../scripts/build-crag-kit.ts) runs one `external.blender.script@1` job per part and level (the modules' LOD0 and lod1, the cap-corner's lod2, the macro texture and the five outcrops; `nature_lod.py` collapses the other modules' lod2 and lod3 from LOD0), imports each GLB through `scene.import.gltf@2` with no validator exceptions, brings the textures to the greyhaven-terrain sizes with `scene.textures.resize.gltf@1` and encodes them to KTX2 exactly as the terrain does (`encodeKtx2` from [`build-greyhaven-terrain.ts`](../scripts/build-greyhaven-terrain.ts) and `TERRAIN_KTX2` from [`src/ktx2-encodings.ts`](../src/ktx2-encodings.ts)), writes the descriptor from the recipe's observations and the measured bounds, and packs `<directory>/crag.kit.tar` with `lineage.json`, `descriptor.json` and `export.ref.json`. It needs KTX-Software's `ktx` CLI (`ASSET_TOOLING_KTX`, or `ktx` on PATH) and the hydrated scans:

```sh
git lfs pull --include="assets/canonical/poly-haven.rock-face-03-*/**,assets/canonical/poly-haven.rock-boulder-dry-diff-2k-jpg/**,assets/canonical/poly-haven.mossy-rock-diff-2k-jpg/**"
```

Snap Blender reads and writes only under `$HOME`, so set `TMPDIR` there. CI publishes the release when a change to its sources merges ([`releases/crag-kit.json`](../releases/crag-kit.json), read by [`scripts/publish-release.ts`](../scripts/publish-release.ts)); `gh workflow run publish-releases.yml -f release=crag-kit` republishes it.

`crag.build(part, lod, collection, inputs)` also runs in a live Blender session once `crag.use_common(runpy.run_path("adapters/blender/kit_common.py"))` has bound the shared helpers; `inputs` maps `diff`, `normal`, `arm`, `boulder` and `moss` to the scans' paths.

## Sources

All CC0 [Poly Haven](https://polyhaven.com) scans, already catalogued, stored and content-pinned (no new acquisition):

- [`rock_face_03`](https://polyhaven.com/a/rock_face_03) (`poly-haven.rock-face-03-{diff,nor-gl,arm}-2k-jpg`): the face texture of every module. It is Greyhaven's terrain rock layer (`greyhaven.terrain.rock`), so the crags match the escarpment.
- [`rock_boulder_dry`](https://polyhaven.com/a/rock_boulder_dry) (`poly-haven.rock-boulder-dry-diff-2k-jpg`) and [`mossy_rock`](https://polyhaven.com/a/mossy_rock) (`poly-haven.mossy-rock-diff-2k-jpg`): their mean colours, relative to `rock_face_03`'s, give the vertex-colour drift and moss tints and the macro texture's palette. The moss tint pushes `mossy_rock`'s mean (half grey rock) away from grey by `MOSS_CHROMA`.

## Modules

Metres, +Y up, right-handed. Every face, corner and cap module covers a 3 m cell (`CRAG_PITCH`).

| Key | Kind | Frame |
| --- | --- | --- |
| `crag.kit.face-sheer-1..3` | sheer face slab | the cell's back (z = 0) on the box face, origin at the cell's bottom centre, relief towards +Z |
| `crag.kit.face-climb-1..3` | climbable face slab | as above |
| `crag.kit.corner-sheer-1/2` | sheer edge column, 3 m tall | the vertical box edge on +Y through the origin; the box fills x < 0, z < 0 |
| `crag.kit.corner-climb-1/2` | climbable edge column | as above |
| `crag.kit.cap-1/2` | rim over a top edge, 3 m long | the top edge on +X through the origin; the box fills y < 0, z < 0 |
| `crag.kit.cap-corner` | rounded top corner | the top corner at the origin; the box fills x < 0, y < 0, z < 0 |
| `crag.kit.rock-macro` | macro-variation texture | a 1 m quad on the XZ plane facing +Y, u along +X, v along +Z (as the terrain layers) |

Triangles (LOD0 / lod1 / lod2 / lod3): faces 3,200 / 512 / 240 / 96, corners 2,400 / 384 / 180 / 72, caps 2,320 / 384 / 174 / 69, cap-corner 682 / 190 / 64. The modules' four KTX2 textures, which the 40 scenes share, take about 4.9 MB of the release tar; the outcrops' atlas brings it to about 20 MB. A 10 × 10 × 16 m crag takes 60 face slabs, 20 corners, 12 caps and 4 cap-corners: about 270,000 triangles if every module were at LOD0, about 43,000 at lod1.

- **Slabs, not tiles.** A face module is a rock slab that overhangs its cell by `OVERLAP` (0.5 m) on every side and sinks 0.15 m into the box along a ragged border. Neighbouring slabs interpenetrate, so their overlaps read as the joints of the rock and no cell edge or grid line shows. Inside its border a slab never drops below 6 cm off the face, so no crack opens onto the grey collider.
- **Sheer.** Smooth fracture planes (two ridges and a valley of tilted planes), a broad swell, shallow fracture steps and fine roughness, with dark vertical water streaks in `COLOR_0` and little moss. Unclimbable: no grip.
- **Climbable.** Strata 0.6–1.7 m thick whose bedding dips a little across the slab. Each stratum stands proud by its own depth, so ledges form where a stratum stands prouder than the one above; blocks along a stratum have their own depth and lean and are divided by slanted joints; one to three wandering cracks run through several strata. Moss collects on the ledges.
- **Corners** are slabs bent round the edge (radius 0.25 m) with 1.2 m arms, a little prouder than the faces, so they read as one rounded edge over the face slabs' ends.
- **Caps** curl 0.9 m down the face and 1.4 m back over the top, about 0.3 m proud at the edge and sinking into the top at the back; the walkable top stays the box's. **Cap-corner** is a lumpy rounded box corner that reaches 0.42 m past each face and 0.32 m above the top.

### Material

One material, `crag-rock`, on every module: `rock_face_03`'s base colour, OpenGL normal and AO/roughness/metal (`arm`, also the occlusion texture) maps at one repeat per 3 m, offset and mirrored per module so neighbours don't repeat. `COLOR_0` multiplies the base colour: cavities and joints darken, recessed rock is shadowed, moss gathers on up-facing rock, sheer faces carry streaks, and a broad drift moves towards `rock_boulder_dry`. Since every module embeds the same textures, the bundle stores the three KTX2 files once. The base colour, the `COLOR_0` multipliers, the macro texture and the outcrops' colour atlas go through Greyhaven's [stone grade](stone-grade.md) (#1000).

KTX2 (`KHR_texture_basisu`, required) as the terrain encodes it (#475/#478): ETC1S sRGB for base colour and UASTC linear for normals at 1024 px (`CRAG_TEXTURE_POLICY`: the terrain's normals are 512 px, but these faces are climbed), ETC1S linear for the AO/roughness/metal map at 512 px, all with full mip chains. Until #681 the base colour was UASTC. The outcrops' 4096 px atlas ships at 2048 px colour and 1024 px normals (`KTX2_MAX_EDGE`), down from 11.3 MB of UASTC normals.

### Rock macro variation

`crag.kit.rock-macro` is a tileable 1024 px texture (KTX2 ETC1S sRGB since #681, the base colour of a 1 m quad) to break the visible repeat of the rock texture at large world scale. Sample its base colour (sRGB-decoded, so linear) at world position / 32 m (`macro.worldMetres`): xz for the terrain's rock layer, the face-plane axes or triplanar for the crag modules. Multiply the linear base colour by 2 × its RGB: 0.5 leaves the colour unchanged. It mixes broad brightness swells (about ±18 %), patches tinted towards `rock_boulder_dry` and sparse moss-green, in periodic fractal noise.

## Layout

For an axis-aligned box W (x) by D (z) by H (y) with its base centre at the origin (`cragLayout()` in the build script is the reference implementation):

1. Split each vertical face of length L into n = max(1, round(L / 3)) columns and m = max(1, round(H / 3)) rows. For 6–16 m boxes the scales L / 3n and H / 3m stay within 0.75–1.25.
2. Place a face module of the crag's family (sheer or climb) on every cell, scaled (L / 3n, H / 3m, 1), its origin at the cell's bottom centre on the face plane and its +Z out of the box. Never repeat the variant of the cell's left or lower neighbour; mirror about half the cells (x scale −1).
3. Stack m corners of the same family on every vertical edge (scaled H / 3m in y), their +X+Z bisector out of the box.
4. Put a cap on every top cell (scaled L / 3n in x) and a cap-corner on every top corner.

A crag may mix families per face; the corners between a sheer and a climbable face may take either. The slabs overlap by design, so placement needs no extra offsets.

## Descriptor

The `crag-kit-descriptor-v1` attachment hangs on `crag.kit.face-sheer-1/default`:

- top level: `units`, `up`, `handedness`, `pitch` (3), `frames`, `layout` (the rule, the scale range and the variants of each family), `climbing`, `textures`, `macro` (`key`, `worldMetres`, `rule`), `lodSelection` and `assets`;
- each module: `key`, `role`, `family` (`sheer`, `climb` or `cap`), `kind` (`face`, `corner`, `cap`, `cap-corner`), `triangles`, `cell`, `bounds`, `collisionProxies` (boxes `{name, tag, center, size}`; `tag` is `climbable` on climbable faces and corners, `solid` elsewhere), `climb` and `lods`;
- `climb`, in the climbing kit's shape: `grip` (`rock` on climbable faces and corners, `null` on sheer ones and caps), `clips` (`Climb_*` or `null`), `approach` (`+Z`, or `+X+Z` for corners), `standOff` (0.36, the `Climb_*` clips' distance from the grip plane to the pelvis), the face plane (`face: {normal, z, width, height}` for faces, `faces` for corners, `top` and `lip` for caps) whose offset is the mean relief over the cell, `relief` (`plane` 0 and `min`, `mean`, `max` over the cell: how far the rock stands proud of the box face), `gripLine` (faces and corners), `tile` (`axes`, `pitch`, `overlap`) and, for sheer modules and caps, a `note`. Faces and corners carry the empty nodes `climb.bottom` and `climb.top` at the ends of `gripLine`;
- the macro entry: `key`, `role`, `family` and `kind` `macro`, `cell`, `bounds`, `macro` (`worldMetres`, `edge`, `mean`, `min`, `max` of the stored halved multipliers).

## Levels of detail

Every module ships `default` (LOD0), `lod1`, `lod2` and `lod3` as bundle variants in the same frame, LOD0 and `lod1` from the recipe, the relief sampled on a 0.1 m and 0.25 m grid. Since #1000 `lod2` and `lod3` are LOD0 collapsed by `nature_lod.py`'s `decimate` to 7.5 and 3 % of its triangles (`CRAG_DECIMATED_LEVELS`) on the same maps and `COLOR_0`: the 0.6 m grid they had before lost too much of the outline for the [kit LOD policy](levels-of-detail.md#kit-lod-policy). The cap-corner keeps the recipe's three levels (14 × 28, 8 × 14 and 5 × 8 segments), whose 64-triangle `lod2` ends its chain. The descriptor carries the greyhaven-nature [#449 LOD metadata](greyhaven-nature-bundle.md#lod-metadata), `lodSelection` plus per module `lods: { boundingSphere, levels: [{ variant, triangles, minScreenSize, referenceMaxDistance }] }` over LOD0 to lod2 with switches at 60 m and 180 m at a 60° vertical FOV (`CRAG_LOD_DISTANCES`), and since #1000 the policy's `lodPolicy` and a measured `lodChain` per module and outcrop (#960): every level with its triangles, tiers and silhouette against LOD0, ending at 60, 180 and 400 m (`CRAG_LOD_CHAIN_DISTANCES`; the outcrops' at 60, 180 and 300 m, since their lod3 thins the rubble round the foot). The macro texture has only `default`.

**Baked far levels (#1024).** Every module's and outcrop's `lod2` and `lod3` also ship as `lod2.baked` and `lod3.baked`: the same mesh with its own unique UVs and one material, `crag-baked`, on one 1024 px page for the kit. `crag-baked` is double-sided like `crag-rock` and `outcrop-rock` (#1038): a face module is an open relief shell, and seen from behind its baked levels were culled to a sliver (render-engine#348). The modules' maps (128 and 64 px) are baked from LOD0, the recipe's finest, `COLOR_0` included; the outcrops' (256 and 128 px: they stand up to 14 m and switch at fixed distances) from their sculpts, as LOD0 is, the colour through the stone grade. A consumer applies the macro texture to `crag-baked` as to `crag-rock`. See [baked levels](levels-of-detail.md#baked-levels).

## Outcrops

`crag.kit.outcrop-*` are freestanding rocks for spots no box dresses: buttresses, spires and the talus blocks beside them. They replace the look of low-poly rock drawn straight from its collision, such as mmorpg's basin and brook buttresses (`BASIN_ROCKS`, `WESTERN_ROCKS`). As with the box modules, the consumer keeps its collider.

| Key | Radii x × z (m) | Height (m) | LOD0 triangles | Baked maps |
| --- | --- | --- | --- | --- |
| `crag.kit.outcrop-buttress-1` | 3.9 × 4.7 | 14.0 | 2,000 (9,000 before #1000) | 2048 px |
| `crag.kit.outcrop-buttress-2` | 3.1 × 3.9 | 11.0 | 2,000 (7,500) | 2048 px |
| `crag.kit.outcrop-spire` | 2.6 × 2.8 | 13.2 | 2,000 (7,000) | 2048 px |
| `crag.kit.outcrop-talus-1` | 1.8 × 2.2 | 5.2 | 1,600 (3,500) | 1024 px |
| `crag.kit.outcrop-talus-2` | 1.3 × 1.6 | 3.4 | 2,000 (2,500) | 1024 px |

The baked-map column is each rock's area of the shared atlas.

- **Shape.** [`adapters/blender/cliff_outcrop.py`](../adapters/blender/cliff_outcrop.py) gives each height of a polar grid a radius. Dipping strata carry their own sets of fracture planes, so each has flat faces and sharp arrises and stands proud of or back from its neighbours, with cracks along the bedding and vertical joints. Ridged noise roughens the surface, and angular rubble gathers at the foot. CC0 scanned slabs stood in courses were tried and read as heaps of plates, so the outcrops stay sculpted until a scan of a whole formation can stand free (#1139, [rock scans](rock-scans.md)).
- **Top and foot.** The foot spreads into a low apron and the fractures fade out towards it. It blends from rock through gravel to grass along noisy edges, the crown is grass over rounded shoulders, and moss and grass catch on the ledges.
- **Colour.** The blend uses the terrain's own scans (`rock_face_03`, `forrest_ground_01`, `rocks_ground_02`, plus `mossy_rock`), each divided by its mean and multiplied by mmorpg's ground palette, as the clients do, so the foot's grass matches the grass around it. The palette is `PALETTE` in the recipe. Each rock has its own bake, because the blend differs across it, but the build packs the five bakes into one atlas (4096 px colour and normal, 2048 px roughness), so every outcrop and level draws with the single material `outcrop-rock`.
- **Moss in the material (#1139).** Every outcrop level carries a moss mask in `COLOR_0`'s alpha, on a white `COLOR_0`, and the descriptor's `surfaceDetail` gives `outcrop-rock` and `outcrop-rock-object` the `stone-rough` detail normal and Greyhaven moss, for render-engine's material moss (worldgen#212). The baked maps still carry the sculpt's moss.
- **Game mesh.** A decimated copy is UV-unwrapped and Cycles bakes the sculpt's colour, normal and roughness (half size) onto it. Since #1000 LOD0 is cut to the art direction's rock budget of 2,000 triangles (crag.py's `OUTCROP_TRIANGLES`, which runs `cliff_outcrop.py` with its own counts and leaves that recipe unchanged): the strata, fractures and cracks live in the baked normal map. The cut keeps every loose stone of the rubble at 16 triangles (`limestone_rocks.py`'s `kept_stones_mesh`), so the foot and footprint stay. `lod1`, `lod2` and `lod3` come from `nature_lod.py`'s `decimate` at 48, 23.5 and 11.5 % and share LOD0's maps.

Each outcrop also carries `collisionMesh`: a closed triangle mesh (at most 240 triangles, wound outward, metres in the outcrop's frame) of rings that follow the rock's real outline. The apron and rubble are left out, so a character walks onto them. mmorpg's content build scales it with a placement to generate that rock's collision, and commits the result for review, so a new art release can't silently change physics. Tune it with `SECTORS`, `COLLISION_FOOT` and `COLLISION_PERCENTILE`.

Beside it stands [`collisionPieces`](kit-standard.md#collision): convex solids on the outcrop as it is drawn, apron and loose stones included, 191 and 118 on the buttresses, 90 on the spire, 50 and 28 on the talus blocks. `CRAG_OUTCROP_CUT` sets how finely they are cut.

Each outcrop also declares `mossSites`, where the moss kit's `top-cap` lies on it ([moss](moss.md#where-the-hosts-take-moss-and-ivy-1135)).

The descriptor's `outcrops` lists each one's `key`, `role`, `triangles`, `bounds`, `bury`, `fit`, `collisionMesh` and `lods`. The origin is on the ground at the footprint centre, +Y up, and the foot runs `bury` (0.9 m) below y = 0 so it meets uneven ground. Scale an outcrop to its site's footprint and height; `fit` holds the unscaled radii, height and lean.

To shape one, run the recipe in a live Blender: `sculpt(name, part, collection)` builds the high-resolution rock, `sculpt_material(name, inputs)` its material. Raise `CELL` for quick looks.

### Object-space outcrops

The outcrops are built high to low already: a 3 cm sculpt, a 2,000-triangle game mesh, its maps baked from the sculpt. Their normal map is tangent space, though, and ships without tangents, so render-engine and three-lighting shade it in a frame they rebuild from the UVs rather than the one Blender baked against, and `lod1` reads LOD0's map on a collapse whose tangents changed. The [high-to-low module](high-to-low.md#the-module) (#1038) bakes the same sculpt again in **object space** onto LOD0's own UVs (`crag.py`'s outcrop bake at `lod` 0: `lod_bake.py`'s `bake_level` with `channel: "keep"` and the normal map alone), at the rock's place on the 4096 px atlas. An object-space map needs no tangents, so `lod1`, a collapse that keeps LOD0's UVs, reads it correctly too.

`default` and `lod1` ship **beside** themselves as `default.baked` and `lod1.baked`: the same meshes on `outcrop-rock-object`, which is `outcrop-rock`'s colour and roughness (the same KTX2 files) with that normal page (UASTC, 1024 px like the tangent page), its `extras.normalMapSpace: "object"`. mmorpg fetches the kit unpinned and reads every normal map in tangent space, so the tangent-space levels stay as they ship; a consumer that reads object-space maps draws each level's `.baked` variant (render-engine's kit reader does). Each outcrop's `lodBake.levels` lists all four (`lod0`, `lod1` on `outcrop-rock-object`; `lod2`, `lod3` on `crag-baked`), and `outcrops.objectSpace` states the rule. The cost is one material and one 1024 px normal texture.

The triptych, built in: `ASSET_TOOLING_HIGH_TO_LOW_REVIEW=<dir> bun scripts/build-crag-kit.ts --out <dir>` renders each outcrop's sculpt, its LOD0 without the normal map and with the object-space map (`scripts/review-triptych.py` mode `crag-outcrop`).

## Review

Shaped and reviewed in the live Blender (`blender`) with the layout rule on 8 × 7 × 12 m climbable, 10 × 6 × 9 m sheer and 6 × 6 × 16 m climbable boxes, from 30 m and at eye level.

Known gaps: the face relief is a height field over the box face, so it has no true overhangs; the climbable strata read as blocky sandstone; slabs of neighbouring cells meet at different LODs without stitching (the overlaps hide it); the macro texture is not applied by the modules' own glTF material, which has a single UV set, so a consumer shader samples it.
