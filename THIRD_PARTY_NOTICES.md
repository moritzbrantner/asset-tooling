# Third-party notices

## Zoo animal models

The zebra and giraffe in the `zoo-animals` bundle are the existing low-poly models
of [moenarch-games/zoo](https://github.com/moenarch-games/zoo) at commit
`a357730f56407024b71189ee2d7937d69007ec28`, packaged as authored. They are
MIT licensed ([owner statement](https://github.com/moritzbrantner/asset-tooling/issues/128#issuecomment-6719424007)).
The notice is `licenses/zoo-animals-MIT.txt` (`Copyright (c) 2026 moritzbrantner`)
and travels with the bundle.

## World mesh sources

The optional local sources downloaded by `bun scripts/fetch-world-sources.ts` are listed with immutable URLs and SHA-256 hashes in [world-sources.json](adapters/blender/world-sources.json). These inputs are not bundled in the repository.

- [French Houses](https://github.com/IRCSS/Blender-Geometry-Node-French-Houses) by Shahriar Shahrabi, [MIT](licenses/ircss-french-houses.txt). Preserve this notice when distributing the house assets. The native Town House group follows its arrangement and proportions and is measured against it in `test/blender/oracles/town-house.test.ts`. Some rules of its GenerateHouse, Generate Windows and WindowBeams node groups are written anew in the part groups that group is made of (House Plan, Door, Window, Windows, Timber Frame and Roof, all in `adapters/blender/geometry_nodes/buildings.py`), read from the nodes and checked on its houses: a frame's members are squares set on edge; each beam along a floor's edges draws its own radius from 45 to 80 mm; a window stands halfway up its floor; windows go by the metre of wall and, like frames and posts, keep their size on a floor that leans; the slopes round off under a crest of ridge tiles. None of its meshes or nodes are in those groups.
- [Modular Tree 5.6.0](https://pypi.org/project/modular-tree/5.6.0/) by MaximeHerpin and Brandyn Britton. The native Python wheel includes its MIT licence. The Blender add-on is not used. It is also the oracle the native Tree group is measured against in `test/blender/oracles/tree.test.ts`. The group's joined limbs are a port of the method of its ManifoldMesher ([MIT](licenses/modular-tree-MIT.txt), Copyright (c) 2021 MaximeHerpin, `m_tree/source/meshers/manifold_mesher` at 5.6.0) to Geometry Nodes: the hole left in the parent, the limb's first ring made of the hole's rim, the weighted passes of smoothing, and the layout of the bark's UVs (once round a limb, along it by length over girth, a patch of the parent's bark at a joint). The group's forks are a port of the split in its BranchFunction (`m_tree/source/tree_functions/BranchFunction.cpp` at 5.6.0, the same licence): the chance at every ring, the fork's direction, its radius of 0.9 of the ring it leaves, the length and the narrowing it takes on from its limb, and a limb's end where it is broken. No file of it is copied, and the rest of the group is written from measurements of its output.
- [Infinigen2](https://github.com/princeton-vl/infinigen/tree/3a33ea7191a9cece395eb572ee6136643b3c2a80/src/infinigen2/objects), Princeton University, [BSD-3-Clause](https://github.com/princeton-vl/infinigen/blob/3a33ea7191a9cece395eb572ee6136643b3c2a80/LICENSE). The adapter reads the landscape and boulder preset parameters.
- [A.N.T. Landscape](https://github.com/blender/blender-addons/tree/b42d68627734cb18af0e6f41537063984313a284/ant_landscape) by Jimmy Hazevoet and contributors, GPL-2.0-or-later. Runs inside Blender, with the original source headers. It is also the oracle the native Terrain group is measured against in `test/blender/oracles/terrain.test.ts`. None of its code is in that group.
- The optional object runtime uses [Infinigen 1.27.0](https://pypi.org/project/infinigen/1.27.0/) and [ProcFunc 0.37.1](https://pypi.org/project/procfunc/0.37.1/) from Princeton University (BSD-3-Clause) with Blender's [bpy 4.2.0](https://pypi.org/project/bpy/4.2.0/). The packages and their licence files stay in the local Python environment.
- The [Boulder group](adapters/blender/geometry_nodes/boulders.py) follows the published parameters of Infinigen2's `boulder_rock_rand` (Princeton University, BSD-3-Clause, linked above): the kind of noise, its spacing and the number of layers. It contains no Infinigen or A.N.T. Landscape code. Its test runs both as the reference.
- The [Cliff group](adapters/blender/geometry_nodes/cliffs.py) is built on the parameters of Infinigen2's `landscape_cliff_rand` ([BSD-3-Clause](licenses/infinigen-BSD-3-Clause.txt), Copyright (c) 2023, Princeton University, `src/infinigen2/objects/ant_landscape.py` at the revision linked above): the kind of noise and its basis, the wave's place, the distortion and how far a seed varies it, the octaves, where the wave is cut, and flat facets. No file of it is copied. It contains no A.N.T. Landscape code: what that add-on's operator does with the parameters was measured on its output. `test/blender/oracles/cliff.test.ts` runs both as the reference.
- The Mesa group in the same module is built on the parameters of Infinigen2's `landscape_mesa_rand` in the same way and under the same notice: the kind of noise and its basis, the size of the noise and the distortion with what a seed varies of them, the height offset, the edge falloff, the cut and the strata. It contains no A.N.T. Landscape code either. `test/blender/oracles/mesa.test.ts` runs both as the reference.
- The [River group](adapters/blender/geometry_nodes/landforms.py) is built on the parameters of Infinigen2's `landscape_river_rand` in the same way and under the same notice: a marble of a triangle wave along X, the height, smooth strata and how many of them a seed draws. It contains no A.N.T. Landscape code either: what that add-on's operator does with the parameters was measured on its output. `test/blender/oracles/river.test.ts` runs both as the reference.
- The Canyon group in the same module is built on the parameters of Infinigen2's `landscape_canyon_rand` in the same way and under the same notice: a marble of the shape "Wave" with hard noise, its sizes, offset, distortion and octaves, the effect "Flat Turb" mixed in by "Max" with its sizes and heights, the edge falloff along X and its level, the cut, and sharp strata with how many a seed draws. It contains no A.N.T. Landscape code either. `test/blender/oracles/canyon.test.ts` runs both as the reference.
- The Volcano group in the same module is built on the parameters of Infinigen2's `landscape_volcano_rand` in the same way and under the same notice: a marble of the shape "Ring" with the bias "Tri" and the sharpness "Soft inv.", its distortion, the effect "Cracks" mixed in by "Add" with its sizes, heights, place and distortion and the frequency a seed draws, and the edge falloff along X and Y. It contains no A.N.T. Landscape code either. `test/blender/oracles/volcano.test.ts` runs both as the reference.
- The [Plant group](adapters/blender/geometry_nodes/plants.py) is a port of Infinigen 1.27.0's basal plant ([BSD-3-Clause](licenses/infinigen-BSD-3-Clause.txt), Copyright (c) 2023, Princeton University): `plant_phyllo_basal_rand` in `infinigen2/objects/phyllo_plant.py` with the leaves of `leaf.py` and `leaf_broadleaf.py`, by Alejandro Newell, Yiming Zuo and Alexander Raistrick. The layout of the leaves, their outlines, stalks, the stem, the bending and the ranges a seed draws from are theirs, rewritten as a Geometry Nodes group on the library's seed function. The module carries the licence text. `test/blender/oracles/plant.test.ts` runs Infinigen's own generator as the reference.
- The Flower group in the same module is a port of Infinigen 1.27.0's flower in the same way and under the same notice: `flower_rand` in `infinigen2/objects/flower.py`, by Alejandro Newell and Alexander Raistrick. The petal and the curve it follows, the layout of the petals round the centre, the centre and its grains, the noise that creases and ruffles the petals and the ranges a seed draws from are theirs. `test/blender/oracles/flower.test.ts` runs Infinigen's own generator as the reference.
- The [Table group](adapters/blender/geometry_nodes/furniture.py) is a port of Infinigen 1.27.0's dining table ([BSD-3-Clause](licenses/infinigen-BSD-3-Clause.txt), Copyright (c) 2023, Princeton University): `table_dining_rand` in `infinigen2/objects/table.py` with the bases of `furniture_bases.py` (four legs with stretchers, the pedestal, the two frames), the box with loops of `util/mesh.py` and the swept UVs of `util/curve.py`, by Yiming Zuo and Alexander Raistrick. Infinigen builds these as Geometry Nodes; the group builds the same nodes with the same numbers, and draws what a seed decides from the same ranges on the library's seed function. The module carries the licence text. `test/blender/oracles/table.test.ts` runs Infinigen's own generator as the reference.
- The Chair group in the same module is a port of Infinigen 1.27.0's dining chair in the same way and under the same notice: `chair_dining_rand` in `infinigen2/objects/chair.py` with its seat, its slatted and its solid back, the bending and leaning of the back, and the legs of `furniture_bases.py`, with `fill_between_curves` and the seamless extrusion of `util/mesh.py`, by Yiming Zuo, Lingjie Mei and Alexander Raistrick. Its wheeled base is not ported. `test/blender/oracles/chair.test.ts` runs Infinigen's own generator as the reference.
- The Bench group in the same module is a port of Infinigen 1.27.0's bench in the same way and under the same notice: `chair_bench_rand` in `infinigen2/objects/chair.py`, which has the dining chair's seat and backs on the four legs and the two frames of `furniture_bases.py` or on the grid of legs of `infinigen2/objects/storage.py` (`_grid_legs`, `storage_legs_grid_rand`) with `box` and `metric_box_uv` of `util/mesh.py`, by Yiming Zuo, Lingjie Mei and Alexander Raistrick. `test/blender/oracles/bench.test.ts` runs Infinigen's own generator as the reference.
- The Sofa group in the same module is a port of Infinigen 1.27.0's sofa in the same way and under the same notice: `sofa_rand` in `infinigen2/objects/sofa.py` with its arms and its boards, the box cushion and its piping of `infinigen2/objects/cushion.py`, `instances_on_line` of `util/instance.py` and the boxes of `util/mesh.py`, by Alexander Raistrick, Stamatis Alexandropoulos, Yiming Zuo and Karhan Kayan. The UVs are Blender's Cube Projection, which Infinigen applies to a sofa and the group works out in nodes; no Blender code is copied. `test/blender/oracles/sofa.test.ts` runs Infinigen's own generator as the reference.

## Village Blender library

[Quaternius Medieval Village MegaKit Standard](https://quaternius.com/packs/medievalvillagemegakit.html), CC0-1.0, supplies the separate glTF meshes and textures in the [Village workflow](docs/village.md) and its rendered review. The catalog entry `quaternius.medieval-village-megakit-standard` identifies the original archive. The first-party bay node group references the adapted parts at build time.

[py_straight_skeleton 0.1.0](https://pypi.org/project/py_straight_skeleton/0.1.0/) (Copyright 2024 ICON, BSD-3-Clause) computes roof faces in the optional Village outline workflow. The generated Blender add-on contains the original wheel including the copyright, terms and disclaimer in py_straight_skeleton-0.1.0.dist-info/LICENSE. Keep the wheel intact when sharing the add-on.

## TreeGen Studio

The Climbing Stems and Ivy Leaves [groups](adapters/blender/geometry_nodes/climbers.py) are ports of the hanging plants of
[TreeGen Studio](https://github.com/SamG-Coder/ProcThreeTree) (ProcThreeTree) 2.33.0 ([MIT](licenses/treegen-studio-MIT.txt),
Copyright (c) 2026 SamG-Coder and contributors): how stems climb a surface (`src/hanging/climb.js`), how a leaf sits and
hangs (`src/hanging/grow.js`), and the outline, sizes and colours of its English Ivy (`src/hanging/plants.js`), rewritten as
Geometry Nodes groups on the library's seed function. The module carries the licence text. `test/blender/oracles/climbers.test.ts`
runs TreeGen Studio's own code as the reference, and `scripts/tree-species.ts` measures its species. Both read the pinned
package that `scripts/treegen-studio.ts` fetches; it is not in this repository.

## MTree (Modular Tree)

The tree kits grow their spruces and firs with [MTree](https://github.com/GoodPie/modular_tree) 5.6.0
(#1138, [docs/mtree.md](docs/mtree.md)), from the pinned official release archive
`modular_tree-5.6.0-linux_x64.zip` (SHA-256 `698cf57c2fc9e695d241aea7d232493f48027b5930538e6062a6e9e320c9044a`,
`src/mtree.ts`). Nothing of it is copied into this repository: `scripts/install-mtree.ts` acquires the archive and
`adapters/blender/mtree_tree.py` runs it from there at build time.

- Its C++ core (`m_tree`, PyPI `modular-tree`) is MIT licensed, Copyright (c) 2021 MaximeHerpin.
- Its Blender add-on (`mesh_utils.py` and `resources/node_groups.py` are run) is GPL-3.0-or-later,
  Copyright 2021 MaximeHerpin and 2026 Brandyn Britton.

The meshes MTree generates are the kits' output; the kits keep their own sources' licences (their CC0 bark and needle
maps).

## CoACD

The rocks' and the dead wood's `collisionPieces` are cut with [CoACD](https://github.com/SarahWeiii/CoACD) 1.0.14, MIT
licensed, by Xinyue Wei and Minghua Liu, from the pinned PyPI wheel (`src/coacd.ts`). Nothing of it is copied into this repository:
`scripts/install-coacd.ts` acquires the wheel and `adapters/blender/convex_pieces.py` runs it from there at build time.
The pieces are the kits' output.

## Anatomical humans

The [anatomical humans](docs/anatomical-humans.md) are built with these pinned sources
(`adapters/blender/anatomical-humans/sources.json`). None is copied into this repository:
`scripts/install-anatomical-humans.ts` acquires them.

- [MPFB](https://github.com/makehumancommunity/mpfb2) 2.0.18: the add-on is GPL-3.0-or-later; its base mesh, targets and
  rigs are CC0-1.0. It runs in Blender at build time.
- [MakeHuman system assets](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html):
  CC0-1.0.
- [CMU Graphics Lab Motion Capture Database](http://mocap.cs.cmu.edu), in Bruce Hahne's BVH conversion. The recordings
  may be copied, changed, shared and included in products that are sold, but may not be sold themselves, even in converted
  form. The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF
  EIA-0196217. Used by the villagers and by the animation kit's everyday clips (docs/humanoid-animations.md), which the
  toy people of moenarch-games/kit-characters play too.
- [handhold](https://github.com/Ozbrett/handhold), MIT: closes the villagers' hands on what they hold and solves their arms at build time. Only the resulting joint turns are kept.
- [KIN-MUS UJI](https://doi.org/10.5281/zenodo.3469380), "A calibrated database of kinematics and EMG of the forearm and hand during activities of daily living" by N. Jarque-Bou, M. Vergara, J. L. Sancho-Bru, V. Gracia-Ibáñez and A. Roda-Sales, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): the villagers' grips follow its recordings of 22 people's hands. `adapters/blender/anatomical-humans/measured-hands.json` keeps, for twelve of its tasks, the median over the people of each one's median finger angles while handling the object; nothing else of it is included.
- [NeDO](https://github.com/zhojyu/nedo) (Neural Deformable Optimizer), Apache-2.0: simulates the skirts at build time.

## Leaf pictures

The pictures of [Dress Leaves](docs/geometry-nodes.md#dress-leaves) in `adapters/blender/mesh_operations/leaf_pictures` are laid
together by `scripts/leaf-pictures.py` from [ambientCG](https://ambientcg.com)'s
[LeafSet014](https://ambientcg.com/a/LeafSet014), [LeafSet016](https://ambientcg.com/a/LeafSet016) and
[LeafSet017](https://ambientcg.com/a/LeafSet017), CC0-1.0.
