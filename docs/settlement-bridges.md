# Settlement bridges

Bridges for worldgen's settlement roads where a river is too deep for a ford ([#1181](https://github.com/moritzbrantner/asset-tooling/issues/1181), worldgen#263, part of worldgen#258). They're built to the [kit standard](kit-standard.md) in one rolling release, `settlement-bridges` (`settlement-bridges.kit.tar`). worldgen draws roads as least-cost paths and knows each crossing's water span, the deck height at each bank and the road's heading. A bridge is therefore a **run of pieces fitted to the crossing by rule**: bays tile across the water and stretch to its span, and abutments stand on the banks. It is not a set of fixed lengths. `settlement-props` keeps its fixed 9 m pedestrian `footbridge` (#651) for Greyhaven's stream crossings; this kit is for roads. The era is medieval; later eras would add families under the same descriptor.

```sh
git lfs pull --include="assets/canonical/poly-haven.old-planks-02-diff-2k-jpg/**,assets/canonical/poly-haven.broken-wall-di*/**"
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-settlement-bridges.ts [--textures full|half] --out <directory> [--only <key,...>]
```

[`scripts/build-settlement-bridges.ts`](../scripts/build-settlement-bridges.ts) builds the pieces from [`adapters/blender/settlement_bridges.py`](../adapters/blender/settlement_bridges.py), encodes every texture as KTX2 and packs the tar with `descriptor.json` (also the `settlement-bridges-descriptor` attachment on the first piece), `lineage.json` and `export.ref.json`. `--only` builds part of the kit (keys with or without the `settlement-bridges.kit.` prefix). With `ASSET_TOOLING_BRIDGES_REVIEW=<dir>` it also writes every level with PNG textures and the descriptor there; with `ASSET_TOOLING_HIGH_TO_LOW_REVIEW=<dir>` each piece's triptych.

## Fitting a bridge to a crossing

Metres, +Y up, right-handed. Every piece runs along **+X (the road) from its pivot**. The pivot is on the road's centre line **at the deck's surface** (y = 0), because the road meets a bridge at deck level: worldgen places a piece at the deck height it measured at the bank. −Z and +Z are the river's two sides. Piers, piles and abutments reach `foot` (−5 m) below the deck, and the terrain buries whatever lies below the river bed or the bank.

Given the water span W between the bank points A and B:

1. **Bays fill W.** n = max(1, ceil(W / (length · stretch.max))) bays, each stretched along +X by s = W / (n · length). Bay k starts at A + k · W / n, with +X towards B. Every bay's stretch range spans 2 : 1, so any W of at least `stretch.min · length` fits: 6 m for the stone arch and 3.5 m for the trestle. That covers worldgen's measured 13, 13, 20 and 31 m crossings and the 10–35 m it asks for. `fitRunEdge` in [`scripts/fitted-kit.ts`](../scripts/fitted-kit.ts) is the reference, shared with [village-garden](village-garden.md)'s runs.
2. **An abutment stands on each bank** outside W. At A, its pivot is `run.length` back from A, so its +X end meets the first bay. At B it is turned round, with +X pointing back across the river and its pivot `run.length` beyond B. The road meets each abutment's `road` snap at deck level.
3. **Joints.** Stone arch bays own half a pier at each end, so neighbours meet at a pier centre and make a whole pier with both its cutwaters. A timber bay owns the bent at its pivot; put a `bent` on the last bay's far end.
4. **Slope.** Bays shear, y' = y + grade · x, with grade = (deck height at B − deck height at A) / W, up to `maxGrade` (0.06). Piers and piles stay plumb. A steeper crossing levels the deck at the higher bank. Abutments stay level at their bank's deck height.
5. **Collision.** Proxies are `solid` boxes in the piece's frame: scale them with the stretch, and under a shear turn each about +Z by atan(grade). The deck's box top is the walking surface (y = 0); parapets, railings, piers, bents and abutment bodies have their own boxes, and the arches' openings stay clear.

The descriptor's `spans` states the rule. Each piece's `run` carries the values a consumer fits by:

| `run` field | Meaning |
| --- | --- |
| `family`, `role` | `stone-arch` or `timber-beam`; `arch`, `bay`, `bent` or `abutment` |
| `length` | pivot to pivot along +X: an 8 m arch bay, a 5 m trestle bay, a 4 m stone and a 2 m timber abutment, 0 for a bent |
| `pivot`, `axis` | `start`, `+X` |
| `owns` | what a piece brings to its joints (half piers, the bent at the pivot) |
| `stretch` | `axis: "x"`, `min`, `max`: arch bays 0.75–1.5 (6–12 m), trestle bays 0.7–1.4 (3.5–7 m); bents and abutments 1 |
| `slope` | `mode: "shear"` on bays (`none` elsewhere) and `maxGrade` |
| `deck` | `top` (0), `width` (the 4 m roadway between parapets or kerbs) and `overall` width |
| `foot` | how far below the deck the piece reaches (−5 m) |
| `snaps` | named points: an abutment's `road` (its pivot, where the road meets it) and `bay` (its far end); a bay's `start` and `end`; a bent's own point |
| `arch` | arch bays only: the opening's x range, and the springing and crown heights of the intrados (under a stretch s the x values scale by s) |
| `era` | `medieval` |

## Pieces

Each key is `settlement-bridges.kit.<family>.<role>`.

| Piece | What it is |
| --- | --- |
| `stone-arch.arch` | one bay of a segmental-arch bridge, pier centre to pier centre. Half a pier with half its pointed cutwaters stands at each end. A ring of voussoirs, alternately long and short with a taller keystone, stands proud on both faces over a rubble barrel. Rubble spandrels rise to parapets, over a cobbled deck. The parapets' copes are weathered slabs of uneven length with chamfered, worn arrises and bevelled ends, open joints of uneven width, and each slab a little tilted and off line. About two in five carry lichen |
| `stone-arch.abutment` | the bank's end: the body down to the foot, with the wing walls splaying out over the last 2.2 m to the landward end. The deck and parapets run on over it, and the parapets end in squared terminal blocks under cap stones |
| `timber-beam.bay` | one trestle bay. It owns a bent at its pivot: four oak piles, the outer two raked, under a cap, with two crossed braces and an iron strap tying each pile's head to the cap (on alternate faces). Five stringers run to the next bent. Across them lie planks of uneven width with uneven gaps, each a little askew, with ragged ends. Two lines of butt-jointed running boards for the wheels run along the deck, between kerbs. A post-and-rail railing runs along both sides, with knee braces and a diagonal brace in each panel |
| `timber-beam.bent` | a bent alone with its two railing posts: it closes the last bay |
| `timber-beam.abutment` | a battered dry-stone pier on the bank carrying the deck's first 2 m, with taller railing end posts at the landward end |

Triangles per level, LOD0 to the last (measured 2026-12-21). Stone pieces pass the LOD policy (`lodChain`). The trestle's bay and bent end on the recipe's coarse level and carry a `lodChainExemption` instead. Their last level measures IoU 0.69 (bay) and 0.73 (bent) at its switch, where each pile and rail is under a pixel wide, and every earlier level keeps IoU ≥ 0.95, as for village-garden's thin fences.

| Piece | Triangles | Source | Bake |
| --- | --- | --- | --- |
| `stone-arch.arch` | 3,688 → 1,843 → 920 → 323 | 996,808 | 1024 px, 1.8 cm a texel (222 m²) |
| `stone-arch.abutment` | 1,778 → 889 → 443 → 178 | 614,644 | 1024 px, 1.2 cm |
| `timber-beam.bay` | 892 → 446 → 62 (coarse) | 758,060 | 1024 px, 1.5 cm |
| `timber-beam.bent` | 304 → 152 → 42 (coarse) | 117,272 | 512 px, 1.4 cm |
| `timber-beam.abutment` | 878 → 439 → 218 → 65 | 1,129,302 | 1024 px, 1.4 cm |

**Cost** (`releases/settlement-bridges.json`): measured 7 materials, 18.0 MiB of texture memory, a 7.0 MiB download, at most 3,688 triangles and 2 draw calls per entry. The budget allows 7, 19.5, 7.5, 3,800 and 2.

### High to low

Every piece is built [high to low](high-to-low.md). The recipe builds each piece twice from the same seeded keys:

- **level 0**, the game mesh: rubble faces on a 0.6 m grid (finer round the arch's curve), voussoirs, cutwaters and copes as single blocks, and timber swept along its axes;
- **`source`**, the detailed source: the rubble faces relieved on a 5 cm grid from the scan's height, so the stones stand out of their joints, and the garden's split, checked timber.

The shared fitted-kit steps (`scripts/fitted-kit.ts`, also used by village-garden) detail the source further with `mesh.high-to-low.source@1`: stone chips and fractures, or timber grain and splits. A bridge is many times a garden wall's area, so its edges split to 3 and 2.5 cm rather than 1.2 and 1 cm. Bridge timber is weathered: its relief is 9 mm deep (the garden's is 5 mm), so its checks, splits and plank gaps carry into the normal map. The steps then bake object-space normals and occlusion onto the game mesh's `TEXCOORD_1` with `bake@1`, and collapse lod1 to lod3 from the baked LOD0 with `simplify@1`. When a collapse loses a piece's silhouette at its switch, the recipe's coarse level (`level 2`) ends the chain on the plain atlas material. It has one quad per rubble face, the voussoir ring as one band, members as prisms or planes and the deck as one board.

## Materials and reuse

The recipe declares [`village_garden.py`](../adapters/blender/village_garden.py) as its input `garden`. It builds with that recipe's atlases, timber members, sections and battered rubble body, the same way `village_orchard.py` builds with `greyhaven_trees.py`. Its own instance of the garden module is set up for bridges: the materials take this kit's names, the foot sits `DROP` deep, a water-line tint replaces the garden's ground tint, and rubble faces get coarser steps. That makes two materials, both CC0 and catalogued:

- `settlement-bridges-timber`: weathered oak boards cut from Poly Haven's `old_planks_02`, end grain and iron;
- `settlement-bridges-stone`: Poly Haven's `broken_wall` scan, its joints darkened into voids. Spandrels, barrel, piers and deck use the rubble cell; voussoirs, copes and terminals use the jointless stone and lichen cells.

The rubble cell tiles along a face but not up it, so a tall face is cut into bands of its height, each shifted along by a quarter repeat. A mirrored band would repeat visibly. The tint darkens and greens the stone and timber below the water line the bridge is drawn for (2.4 m below the deck), adds a damp band just above it, and lightens the tops.

## Editing

The sizes are tables at the top of the recipe: `ARCH` (bay length and stretch, pier width, rise, crown depth, ring, parapets, cutwaters, abutment splay) and `BEAM` (bay length, piles and rake, cap, stringers, planks, kerbs, railing). `DROP`, `WATER`, `ROAD` and `MAX_GRADE` are shared. `STEP`, `RELIEF` and `ARC_STEP` set each level's grid, and `TRIANGLE_BUDGET` the full-detail ceilings, which the build also checks. To shape a piece interactively, load `kit_common.py`, `village_garden.py` and `settlement_bridges.py` as modules in a live Blender (each as its own module namespace, as `script_runner.py`'s `load_source` does: `runpy.run_path` returns a copy, which `setup` can't bind). Then call `setup(garden, common)` and `build(piece, collection, paths, level)`.

A new family (a later era, a footbridge) adds builders to `BUILDERS` and keys to `BRIDGES_PIECES`. The span rule, the high-to-low steps and the descriptor stay as they are.

## Review

Images in [`review/settlement-bridges/`](../review/settlement-bridges/) show the built LOD0 GLBs before the KTX2 pass, laid out by the span rule over four rivers: stone at 13 m (2 arches × 0.81) and 31 m (3 × 1.29), timber at 8 m (2 bays × 0.8) and 20 m (3 × 1.33). Blender's importer cannot show the object-space maps, so these renders leave them out; the triptychs show them.

- `game-stone.jpg`, `game-timber.jpg`: the 31 m stone and the 20 m timber crossing at about the Greyhaven game camera (12 m, 0.42 rad pitch);
- `overview.jpg`, `elevation.jpg`: all four crossings from afar and the 31 m stone bridge's elevation;
- `triptych-stone-arch-arch.jpg`, `triptych-timber-beam-bay.jpg`: source, game mesh and game mesh with its maps. At the game camera the arch measures IoU 0.995 and a colour difference of 8.8 without its maps and 6.5 with them; the bay measures 0.971, and 16.1 without its maps and 7.0 with them (its plank gaps, checks and grain come from the source's 9 mm timber relief).

These are provisional (Decision 7.1.4): the owner reviews them in their own time, and they go once accepted (Decision 7.1.11).

## Not yet

- Abutments end at their landward face and expect the bank to bury their wing walls; a bank lower than the deck by more than about 1 m shows the body's face.
- No consumer uses the kit yet. worldgen would place the pieces by the span rule above and replace its fords at the deeper crossings.
