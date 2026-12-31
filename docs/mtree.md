# MTree

[MTree (Modular Tree)](https://github.com/GoodPie/modular_tree) is the golden standard the Greyhaven tree kits are grown with ([#1138](https://github.com/moritzbrantner/asset-tooling/issues/1138)). The owner chose it on 2026-12-13: existing tools are the baseline. [Trees](trees.md) says when to use MTree and when the Tree node. The reference for how it is used is Cinematic Cookie's [*Creating Photorealistic Trees That Don't Suck!*](https://www.youtube.com/watch?v=gD_AbaqzBl8); worldgen's `docs/techniques.md` maps the techniques around it.

## The pin

[`src/mtree.ts`](../src/mtree.ts)'s `MTREE_SOURCE` pins the official MTree 5.6.0 Linux add-on archive (`modular_tree-5.6.0-linux_x64.zip`, 3,783,912 bytes, SHA-256 `698cf57c…c9044a`). It holds:

- **the core**, MTree's C++ tree generator as Python wheels for CPython 3.11 and 3.13 (PyPI [`modular-tree`](https://pypi.org/project/modular-tree/) 5.6.0; the cp313 wheel is byte-identical to PyPI's), **MIT**;
- **the add-on**, its Blender nodes, operators, mesh conversion and leaf distribution, **GPL-3.0-or-later**.

Acquisition is separate from generation, as for Blender:

```sh
bun scripts/install-mtree.ts            # downloads and checks it into .artifacts/toolchain/mtree/5.6.0/ (ignored)
ASSET_TOOLING_MTREE_ARCHIVE=<zip> ...   # or name any copy; a build checks its length and SHA-256 and fails closed
```

CI acquires it in the `blender-script` jobs and in the release build (`.github/actions/build-release`). A build reads the local archive and declares it as an input (`mtreeArchive`), so a new pin reruns every MTree run.

**Licences.** Nothing of MTree is copied into this repository. The adapter runs the add-on's two modules from the archive as they are and imports the core from its wheel. The meshes MTree generates are the kits' output, not GPL; the kits keep their own sources' licences (CC0 bark and needle maps). Running the GPL add-on code at build time does not make the generated assets GPL. The [third-party notices](../THIRD_PARTY_NOTICES.md) record both licences.

## How the pipeline runs it

[`adapters/blender/mtree_tree.py`](../adapters/blender/mtree_tree.py) is the kits' adapter. It runs headless in the pipeline's Blender (5.3.0, Python 3.13) without installing anything into Blender:

1. `load(archive)` checks the archive is MTree 5.6.0, extracts the wheel for Blender's Python (`cp313`, else fails closed) to a temporary directory and imports `m_tree`, and executes the add-on's `mesh_utils.py` and `resources/node_groups.py` from the archive.
2. `grow(m, spec, seed)` builds MTree's node chain, a `TrunkFunction` with `BranchFunction`s under it (branches, then twigs), from plain values, and executes it. Lengths and angles may be MTree's curve properties (`SimpleCurveProperty`, foot to tip of the parent).
3. `mesh(...)` meshes it with MTree's `ManifoldMesher` and turns it into a Blender mesh with the add-on's own conversion.
4. `leaf_cards(...)` puts the add-on's leaf distribution Geometry Nodes group on the tree with the kit's card quads as the leaf object, evaluates it and reads each card's corners.
5. `wood(...)` keeps the wood a level draws and caps every open end; `displace_foot(...)` displaces the trunk's foot; `wind(...)` derives `_WIND` from the hierarchy.

## What MTree gives, and what it doesn't

Checked by [`test/blender/recipes/mtree.test.ts`](../test/blender/recipes/mtree.test.ts) and the pines kit's test:

| | MTree 5.6.0 | What the adapter does |
| --- | --- | --- |
| **One connected mesh** | Yes. Trunk, branches and twigs are one mesh of quads; each branch grows out of its parent through a collar of faces, rather than being stuck into it. | Keeps it one piece. |
| **UVs** | Yes, one `UVMap`, tiling: once round each branch, and along it in the same scale (length over circumference), so the bark keeps its aspect on thick and thin wood. A collar's faces carry UVs in the parent's UV space. | Moves each face by whole repeats into its bark atlas cell, squeezing a face that crosses a repeat, as the kits' own tubes do. render-engine's `BARK_DETAIL_REPEATS` (a cell round a branch) still holds. |
| **Closed, wound outwards** | Faces wind outwards. Every branch end is left open, and some collar edges are shared by three faces (the mesher's way of joining a branch). | Caps every open rim, wound against its neighbours: a branch end with one fan from its first corner, any other rim with a fan round its centre (Blender's hole fill cannot close rims that touch a three-face edge). The three-face collar edges stay. Collision never uses this mesh (the kits' trunk tubes do). |
| **Hierarchy** | Per vertex: `radius`, `direction`, `stem_id`, `hierarchy_depth`, `branch_extent`, `pivot_position`, `phyllotaxis_angle`: its Pivot Painter data. | Reads them for the wind and the levels, then drops them so the glTF carries only the kit's attributes. |
| **Leaves** | The add-on's Geometry Nodes group: points on faces thinner than a radius, each instance's Z turned onto the branch, random or phyllotactic turn and size variation; the cards come before the tree in its output. | Gives it one quad per needle cell (in the leaf's YZ plane, so a card lies flat along a level twig), at the cell's share of a card count; reads the cards back for the kits' crown shading, culling and levels. |
| **Wind** | Pivot Painter exporters for Unity (vertex colours) and Unreal (textures). | Not used. `_WIND` keeps its contract: a branch takes its parent's weight at its pivot and rises to 1 over its extent; one phase per first-order branch (MTree's own golden-ratio hash of its `stem_id`). |
| **Levels of detail** | None for wood (a leaf LOD generator for cards and billboards). | Meshes the same tree with fewer sides, keeps only the trunk and branches thicker than a share of the trunk, and keeps the kits' card thinning, envelope and impostors. |
| **glTF** | Blender's exporter writes its meshes as they are. | Exports through the kits' usual path (tangents repaired, `_WIND` packed). |
| **Whorls** | No: branches follow a phyllotactic spiral at a density. | Not imitated; the conifers' layering comes from MTree's droop and the flat sprays. |
| **Trunk foot** | No. | `displace_foot`: the reference video's spherical-gradient displacement of a subdivided foot. |
| **Bark material** | No. | The kits' CC0 bark atlas. |

## Where it is used

- [`greyhaven-pines`](greyhaven-pines.md): the spruces and firs (`spruce`, `spruce-young`, `spruce-giant`, `silver-fir-giant`, `spruce-pole`), the `mtree` form.
- [`greyhaven-trees`](greyhaven-trees.md)' broadleaves, [`village-garden`](village-garden.md#fruit-trees)'s fruit trees and Studio's saved MTree graphs, through a second adapter: `mtree_wood` in [`world_sources.py`](../adapters/blender/world_sources.py) runs the core's wheel alone, pinned in [`world-sources.json`](../adapters/blender/world-sources.json).
- Trees described by their branch levels ([#1381](https://github.com/moritzbrantner/asset-tooling/issues/1381)): the Scots pines, snag and sapling of `greyhaven-pines`, the dead oak of `greyhaven-trees` and the hero trees of [`greyhaven-old-growth`](https://github.com/moenarch-games/kit-nature/blob/main/kits/greyhaven-old-growth.md). `level_chain` turns the levels into MTree's functions; `skeleton` in [`greyhaven_trees.py`](../adapters/blender/greyhaven_trees.py) reads the branches back from MTree's `BasicMesher`, and the kits draw them as their own bark tubes, so forks are overlapping tubes and not MTree's joined surface.
