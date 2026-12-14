# Rock kits from CC0 scans

The rock kits worldgen places, [`limestone-rocks`](limestone-rocks.md), [`river-stones`](river-stones.md) and the
[crag kit's](crag-kit.md#outcrops) outcrops, are built from CC0 photogrammetry scans since
[#1139](https://github.com/moritzbrantner/asset-tooling/issues/1139). Procedural sculpting (`cliff_outcrop.py`,
`nature_rock.py`, the Geometry Nodes rock family of #1124) is for gaps only: shapes no scan has.

**Why scans.** The owner wants a golden-standard baseline for every asset type, improved by our own tooling later, not
generators built from scratch (worldgen `docs/techniques.md`). No open-source procedural rock generator stands out, and
the free Geometry Nodes ones are stylised or low-poly. CC0 scans are the established baseline for realistic rock: games
build rocks and cliffs by kitbashing scanned rocks and baking them onto game meshes (the Megascans workflow in Unreal and
elsewhere), and [Poly Haven](https://polyhaven.com/models) publishes retopologised scans with PBR maps under CC0.

## Sources

Ten CC0 [Poly Haven](https://polyhaven.com/license) scans, catalogued one file each (`catalog/sources.json`, content-pinned
in Git LFS under `assets/canonical/`): the glTF, its binary buffer, and the 1K colour, OpenGL normal and
occlusion/roughness/metal maps (a plain roughness map for the two moss sets). The licence was checked on each asset's page
at download (2026-12-14), and every file's MD5 against Poly Haven's API. The kits' `lineage.json` lists every source with
its licence and its catalog entry (URL, evidence page, hashes), and which scan members each piece is built from (`scans`, the crag kit's
`outcropScans`).

| Scan | What it is | Used for |
| --- | --- | --- |
| [`rock_moss_set_01`](https://polyhaven.com/a/rock_moss_set_01) (Kless Gyzen) | six angular rocks, 2–3.4 m | limestone `block-3`, the slabs of the outcrops, ledge and crag outcrops, scree stones |
| [`rock_moss_set_02`](https://polyhaven.com/a/rock_moss_set_02) (Kless Gyzen) | seven angular rocks, 1–2.2 m | limestone `block-2`, slabs, the rubble at the foot, scree stones |
| [`namaqualand_boulder_03`](https://polyhaven.com/a/namaqualand_boulder_03) (Jenelle van Heerden, Dario Barresi) | a square-edged block, 3 m | limestone `block-1`, a slab in the crag outcrops |
| [`namaqualand_boulder_04`](https://polyhaven.com/a/namaqualand_boulder_04) (Jenelle van Heerden) | a rounded boulder, 2.5 m | river `boulder-1` |
| [`namaqualand_boulder_06`](https://polyhaven.com/a/namaqualand_boulder_06) (Greg Zaal, Jenelle van Heerden) | a rounded boulder, 1.2 m | river `boulder-2` |
| [`namaqualand_boulders_01`](https://polyhaven.com/a/namaqualand_boulders_01) (Greg Zaal, Jenelle van Heerden) | two water-worn cobbles, 0.6 m | river `boulder-3`, bank and bed cobbles |
| [`namaqualand_rocks_01`](https://polyhaven.com/a/namaqualand_rocks_01) (Greg Zaal, Jenelle van Heerden) | four stones, 0.2 m | bed, bank and bar stones |
| [`namaqualand_stones_01`](https://polyhaven.com/a/namaqualand_stones_01) (Greg Zaal, Jenelle van Heerden) | five pebbles, 0.1 m | bed and bar pebbles |
| [`rock_07`](https://polyhaven.com/a/rock_07) (Jenelle van Heerden) | a flat-faced slab, 0.3 m | river `step-1`, `step-2` |

The terrain's own scans (`rock_face_03`, `forrest_ground_01`, `rocks_ground_02`, `mossy_rock`) stay inputs too: the foot
of every rock blends into the ground's gravel and grass.

**Surveyed and not used.**

- Poly Haven's rock faces and cliffs (`rock_face_01`, `rock_face_02`, `mountainside`, `namaqualand_cliff_01`, `_02`, the
  coastal cliffs) are open at the back: one-sided faces, so they cannot stand free in a world that turns every rock. They
  fit a cliff dressed over a box, as the crag kit's modules are; that is a later change.
- `namaqualand_boulder_05` has unscanned black patches on its sides.
- [OpenGameArt's free photogrammetric rock](https://opengameart.org/content/free-photogrammetric-rock) (CC0, by Yughues)
  is one grey boulder with scanned ground baked round its foot; the Poly Haven boulders cover its role without the ground.
- [Blender Bazaar's Scanned Rocks](https://bazaar.blendernation.com/listing/scanned-rocks-asset-pack/) is ShareTextures'
  pack, sold as a pack (the pieces are CC0 and free one by one on ShareTextures). We use no paid packs, and Poly Haven's
  stable API URLs make the pins reproducible.

## How a piece is built

[`adapters/blender/rock_scan.py`](../adapters/blender/rock_scan.py) is the declared input `scan` of the three recipes. It
reads a scan's glTF and buffer with numpy (no importer, so the result does not depend on its version) and makes each
mesh node a member, in Blender's frame, with its UVs. Then, per piece:

- **One scan** (the limestone blocks, the river boulders and stepping stones): the member, turned about the up axis.
- **Courses of slabs** (`tiers`: the limestone outcrops and ledge, the crag's buttresses, spire and talus): scanned slabs
  laid flat on their broadest face, in rings, course on course, each course resting on the thinnest slab below it, drawn
  in towards the top and leaning as the sculpt leant; loose rubble at the foot. Limestone is bedded rock, so its outcrops
  are beds of slabs; a crag stacks more courses and narrows faster; a talus is a low heap whose slabs are tumbled
  (`jitter`).
- **A scatter** (scree, beds, banks and bars): the scanned stones and pebbles in the places the procedural scatter put its
  stones, each scaled to that stone's size.

Every piece is then scaled per axis to **the bounds it shipped with** (the `BOUNDS` tables, from the published
descriptors), so `footprint`, `bounds` and `bury` stay what worldgen's `RockKind::shapes` and every consumer read. The
kits' own steps follow unchanged: the game mesh decimated to the budget (a kitbash's slabs remeshed into one closed body
first, `body_mesh`, the loose stones kept at 16 triangles each), the Cycles bake of the scans' colour, normal and
roughness onto it, the atlas, the levels and KTX2.

- **The source material** (`scan_material`) is the scan's own maps on its own UVs. Its colour is divided by its mean and
  multiplied by the kit's rock palette, as the kits grade every scan, so scans of different stone read as one geology,
  and the limestone and crag atlases then go through the [stone grade](stone-grade.md). The scan's occlusion darkens its
  creases. The `Mask` attribute blends the foot into gravel and grass, and darkens river stones below the waterline.
- **Moss is not baked any more.** render-engine draws moss in the material (worldgen#212): each kit's descriptor gains
  `surfaceDetail` (the `stone-rough` detail normal and Greyhaven moss), and every level carries the moss mask in
  `COLOR_0`'s alpha (`ROCK_MOSS_MASK` in [`scripts/baked-rock-kit.ts`](../scripts/baked-rock-kit.ts): clumps on open faces, in the
  creases and in the damp band at the foot). render-engine multiplies it by the shading normal's upward facing, so moss
  grows on the scans' upward faces. `COLOR_0`'s colour stays white.
- **Collision** comes from the scans: `collision_mesh` remeshes the body coarsely and decimates it to a closed,
  outward-wound mesh (120 triangles for the limestone rocks, 200 for the crag outcrops), leaving the loose rubble out;
  `hull_mesh` is the convex hull (80 triangles) of a river boulder or stepping stone. Scree, beds, banks and bars stay
  walk-on and declare none.
- **Lineage.** Each piece's recipe run reports the scan members it took (`scans`), which the build writes to
  `lineage.json`.

## Gaps

No piece worldgen places stays procedural: every limestone, river-stone and crag-outcrop piece now comes from scans. The
procedural steps stay in the recipes for a gap (`bedded_arrays` and `scree_mesh` in `limestone_rocks.py`, `single_stone`
and `cluster` in `river_stones.py`, `cliff_outcrop.py`'s sculpt), and still build the crag kit's box modules (faces,
corners, caps), which tile over a box and no freestanding scan fits; the open-backed cliff scans above are their
candidates. `nature_rock.py` and `crag.py`'s modules are unchanged.

## Edit

The scans, members, turns and course settings are tables at the top of each recipe (`SCANNED`, `OUTCROP_SCANNED`). To try
another scan, catalogue its five files (`bun scripts/promote-catalog-lfs-source.ts <id> --from <file>`), add it to the
kit's scan table in TypeScript (`LIMESTONE_SCANS`, `RIVER_SCANS`, `CRAG_OUTCROP_SCANS`) and in Python (`SCANS`), and
its suite's `lfs` globs.
