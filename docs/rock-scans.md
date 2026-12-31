# Rock kits from CC0 scans

Since [#1139](https://github.com/moritzbrantner/asset-tooling/issues/1139), some of the rock pieces worldgen places are
built from CC0 photogrammetry scans: the [`limestone-rocks`](https://github.com/moenarch-games/kit-nature/blob/main/kits/limestone-rocks.md) blocks and scree, and the
[`river-stones`](https://github.com/moenarch-games/kit-nature/blob/main/kits/river-stones.md) beds, banks and bars. The rest stay procedurally sculpted (`cliff_outcrop.py`,
`limestone_rocks.py`'s `bedded_arrays`, `river_stones.py`'s `single_stone`) until a scan fits them (see [Gaps](#gaps)).

**Why scans.** The owner wants a golden-standard baseline for every asset type, improved by our own tooling later, not
generators built from scratch (worldgen `docs/techniques.md`). No open-source procedural rock generator stands out, and
the free Geometry Nodes ones are stylised or low-poly. CC0 scans are the established baseline for realistic rock: games
build rocks and cliffs by kitbashing scanned rocks and baking them onto game meshes (the Megascans workflow in Unreal and
elsewhere), and [Poly Haven](https://polyhaven.com/models) publishes retopologised scans with PBR maps under CC0.

## Sources

Six CC0 [Poly Haven](https://polyhaven.com/license) scans, catalogued one file each (`catalog/sources.json`, content-pinned
in Git LFS under `assets/canonical/`): the glTF, its binary buffer, and the 1K colour, OpenGL normal and
occlusion/roughness/metal maps (a plain roughness map for the two moss sets). The licence was checked on each asset's page
at download (2026-12-14), and every file's MD5 against Poly Haven's API. Each kit's `lineage.json` lists every source with
its licence and its catalog entry (URL, evidence page, hashes), and which scan members each piece is built from (`scans`;
a sculpted piece names none).

| Scan | What it is | Used for |
| --- | --- | --- |
| [`rock_moss_set_01`](https://polyhaven.com/a/rock_moss_set_01) (Kless Gyzen) | six angular rocks, 2–3.4 m | limestone `block-2`, `block-3`, scree stones |
| [`rock_moss_set_02`](https://polyhaven.com/a/rock_moss_set_02) (Kless Gyzen) | seven angular rocks, 1–2.2 m | limestone scree stones |
| [`namaqualand_boulder_03`](https://polyhaven.com/a/namaqualand_boulder_03) (Jenelle van Heerden, Dario Barresi) | a square-edged block, 3 m | limestone `block-1` |
| [`namaqualand_boulders_01`](https://polyhaven.com/a/namaqualand_boulders_01) (Greg Zaal, Jenelle van Heerden) | two water-worn cobbles, 0.6 m | river bank and bed cobbles |
| [`namaqualand_rocks_01`](https://polyhaven.com/a/namaqualand_rocks_01) (Greg Zaal, Jenelle van Heerden) | four stones, 0.2 m | river bed, bank and bar stones |
| [`namaqualand_stones_01`](https://polyhaven.com/a/namaqualand_stones_01) (Greg Zaal, Jenelle van Heerden) | five pebbles, 0.1 m | river bed and bar pebbles |

The terrain's own scans (`rock_face_03`, `forrest_ground_01`, `rocks_ground_02`, `mossy_rock`) stay inputs too: the foot
of every rock blends into the ground's gravel and grass, and the sculpted pieces are coloured from them.

**Tried and taken back (#1145).**

- Scanned slabs of the moss sets and `namaqualand_boulder_03`, laid in courses, for the limestone outcrops and ledge and
  the crag's buttresses, spire and talus: they read as heaps of plates. The formations wait for a closed scan of a whole
  formation, [#1146](https://github.com/moritzbrantner/asset-tooling/issues/1146).
- `namaqualand_boulder_04`, `namaqualand_boulder_06` and a `namaqualand_boulders_01` cobble for the river boulders, and
  `rock_07` for the stepping stones: angular, not water-worn. They wait for water-worn scans,
  [#1147](https://github.com/moritzbrantner/asset-tooling/issues/1147). `namaqualand_boulder_04`, `_06` and `rock_07` are no
  longer catalogued.

**Surveyed and not used.**

- Poly Haven's rock faces and cliffs (`rock_face_01`, `rock_face_02`, `mountainside`, `namaqualand_cliff_01`, `_02`, the
  coastal cliffs) are open at the back: one-sided faces, so they cannot stand free in a world that turns every rock. A
  workflow that closes their backs is #1146.
- `namaqualand_boulder_05` has unscanned black patches on its sides.
- [OpenGameArt's free photogrammetric rock](https://opengameart.org/content/free-photogrammetric-rock) (CC0, by Yughues)
  is one grey boulder with scanned ground baked round its foot.
- ambientCG publishes CC0 rock and cliff materials, but no 3D rock models.
- Sketchfab's formation and boulder scans found so far are CC BY or CC BY-NC-SA, or show no licence.
- [Blender Bazaar's Scanned Rocks](https://bazaar.blendernation.com/listing/scanned-rocks-asset-pack/) is ShareTextures'
  pack, sold as a pack (the pieces are CC0 and free one by one on ShareTextures, still to check in #1146 and #1147). We
  use no paid packs (nor Per's cliff scans, textures.com, CGTrader, Fab or Megascans), and Poly Haven's stable API URLs
  make the pins reproducible.

## How a piece is built

[`adapters/blender/rock_scan.py`](../adapters/blender/rock_scan.py) is the declared input `scan` of the two recipes. It
reads a scan's glTF and buffer with numpy (no importer, so the result does not depend on its version) and makes each
mesh node a member, in Blender's frame, with its UVs. Then, per piece:

- **One scan** (the limestone blocks): the member, turned about the up axis.
- **A scatter** (the limestone scree, the river beds, banks and bars): the scanned stones and pebbles in the places the
  procedural scatter put its stones, each scaled to that stone's size, cut to its share of the budget (`scatter_cut`), and
  what lies below the old foot cut away.

Every piece is then scaled to **the bounds it shipped with** (the `BOUNDS` tables, from the published descriptors), so
`footprint`, `bounds` and `bury` stay what worldgen's `RockKind::shapes` and every consumer read. The kits' own steps
follow unchanged: the game mesh decimated to the budget, the Cycles bake of the scans' colour, normal and roughness onto
it, the atlas, the levels and KTX2.

- **The source material** (`scan_material`) is the scan's own maps on its own UVs. Its colour is divided by its mean and
  multiplied by the kit's rock palette, as the kits grade every scan, so scans of different stone read as one geology,
  and the atlas then goes through the [stone grade](stone-grade.md) (in the river atlas only the scanned clusters'
  cells, so the sculpted stones keep theirs). The scan's occlusion darkens its creases. The `Mask` attribute blends the foot
  into gravel and grass, and darkens river stones below the waterline.
- **Moss in the material.** render-engine draws moss in the material (worldgen#212): each kit's descriptor gains
  `surfaceDetail` (the `stone-rough` detail normal and Greyhaven moss), and every level of every limestone, river-stone and
  crag-outcrop piece carries the moss mask in `COLOR_0`'s alpha (`ROCK_MOSS_MASK` in
  [`scripts/baked-rock-kit.ts`](../scripts/baked-rock-kit.ts): clumps on open faces, in the creases and in the damp band at
  the foot). render-engine multiplies it by the shading normal's upward facing. The scanned pieces bake no moss; the
  sculpted ones still carry the moss their sculpt bakes.
- **Collision** of a block comes from its scan: `collision_mesh` remeshes it coarsely and decimates it to a closed,
  outward-wound mesh of 120 triangles. Scree, beds, banks and bars stay walk-on and declare none.
- **Lineage.** Each piece's recipe run reports the scan members it took (`scans`), which the build writes to
  `lineage.json`.

## Gaps

These stay sculpted, as they shipped before #1139:

- the limestone outcrops and ledge (`bedded_arrays`) and the crag outcrops (`cliff_outcrop.py`'s sculpt): #1146;
- the river boulders and stepping stones (`single_stone`): #1147;
- the crag kit's box modules (faces, corners, caps), which tile over a box and no freestanding scan fits.

`scree_mesh` and `cluster` stay in the recipes for a gap. The greyhaven-nature rocks are sculpted by the [rock steps](geometry-nodes.md#bedded-rock).

## Edit

The scans, members and turns are tables at the top of each recipe (`SCANNED`, `SCREE_POOL`, `POOLS`). To try another
scan, catalogue its five files (`bun scripts/promote-catalog-lfs-source.ts <id> --from <file>`), add it to the kit's scan
table in TypeScript (`LIMESTONE_SCANS`, `RIVER_SCANS`) and in Python (`SCANS`), and its suite's `lfs` globs. Remove a scan
no shipped piece uses any more from all three and from the catalog.
