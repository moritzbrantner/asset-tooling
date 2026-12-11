# TreeGen: trees grown in Geometry Nodes

TreeGen grows whole trees in Blender Geometry Nodes ([#1104](https://github.com/moritzbrantner/asset-tooling/issues/1104)):

- **Branching:** a bent, flared trunk with stacked branching levels, cut back to a crown envelope.
- **Foliage:** real leaf and needle geometry grouped into shoots.
- **Bark:** procedural, with modelled furrows and root buttresses.

It covers the oak, beech, birch, Scots pine and spruce, and one seed grows one individual. Every group is a single, composable operation with a documented interface. A species is a JSON graph of group calls with the same structure as a Procgen Studio workflow. Its groups are therefore ready to become Studio nodes ([procgen-studio#7](https://github.com/moritzbrantner/procgen-studio/issues/7)) once [#1101](https://github.com/moritzbrantner/asset-tooling/issues/1101) runs a group as a producer step ([Decision 5.1.i1101](decisions/atlas.md)).

TreeGen is a source of high-detail trees for Blender and Studio. It does not replace the grown Greyhaven kit ([greyhaven-trees](greyhaven-trees.md), #1039, #1096), and no game consumes it yet. Building levels of detail and impostors from these trees is separate work.

## Open it

```sh
blender -b --factory-startup -P adapters/blender/treegen/build.py -- --out treegen.blend [--scene]
```

`--scene` adds a sky, ground and a row of the five species. Alternatively, from Blender's Python console:

```python
import sys; sys.path.insert(0, "<asset-tooling>/adapters/blender/treegen")
import build; build.build(scene=True)
```

Add a mesh object with a **Geometry Nodes** modifier. Choose **TreeGen Species · Oak**, **Beech**, **Birch**, **Scots Pine** or **Spruce**, then change **Seed** to grow a different individual of that species. The trunk height varies by up to ±12 %, along with its lean, bend and every branch, shoot and leaf. **Show Foliage** hides the leaves to reveal the branching. To change a species, open its node tree: each node is one group call, with values set in the node.

At default density, a tree is 10,000 to 75,000 shoot instances over a 30,000 to 100,000 vertex bark mesh. It takes under a second to evaluate. An Eevee frame takes 1–5 s, and a 24-sample Cycles CPU frame of four trees takes 10–20 s.

## Groups

All groups are prefixed `TreeGen · `. [`library.json`](../adapters/blender/treegen/library.json) lists every socket's name, type, default, limits and description. It is the node-template list Studio reads. The test checks it against the groups, so an interface change is a reviewed diff.

| Group | In → out | What it does |
| --- | --- | --- |
| Trunk | → curves | Trunk curve, level 0: height and seeded variation, taper, root flare, lean, slow bend, gnarl |
| Branches | curves → curves | Adds one level grown from the curves at **Parent Level**. Controls: sites per metre, whorls, start and end, the length profile (base, peak, tip), angles, phyllotaxis, planar sprays, gravity and upturn, wander, kinks, radius ratio. **Crown Prune** cuts branches back to an ellipsoid crown envelope given in fractions of tree height. **Collar** swells each branch where it joins its parent. Stack it three times for limbs, branches and twigs. |
| Bark Mesh | curves → mesh | Tubes per level (trunk, limbs, twigs), with seamless `bark_coord`, UVs, modelled furrows and root buttresses. It stores the bark's look as attributes; see [Bark](#bark). |
| Leaf Blade | → mesh | One leaf or needle, 1 m along +Y: outline, widest point, tip, lobes, serration, midrib fold, curl, twist, petiole, UVs |
| Leaf Spray | mesh → mesh | One shoot, 1 m along +Y: leaves alternate or spiral along it and end in a terminal leaf. Leaf colours, veins, translucency and roughness are inputs. The shoot is realized as one mesh. |
| Foliage | curves + mesh → instances | Shoots along every branch from **Min Level**, plus a cluster at each tip, turned towards the sky by **Up Bias** |
| Assemble | mesh + instances → geometry | Joins the bark and the foliage. **Show Foliage** switches the foliage. |

Curves carry the named attributes that later steps read: `level`, `blen` (branch length), `r0` (base radius), `bseed`, `tree_h` (tree height) and the built-in `radius`. No socket is a material or an object. Colours are colour sockets, and three generic materials, `TreeGen Bark`, `TreeGen Leaf` and `TreeGen Twig`, read the look from attributes:

| Attribute | Meaning |
| --- | --- |
| `Col` | Viewer colour: the bark's furrow, ridge-side and ridge-top colours over the modelled relief, a leaf's colour, a shoot's colour |
| `bark_plate`, `bark_top`, `bark_furrow` | Ridge-side, weathered ridge-top and furrow colours |
| `bark_coord` | Seamless bark coordinate: around the stem in radius units, up the stem stretched |
| `bark_h` | Modelled relief, 0 in a furrow to 1 on a ridge top (trunk and limbs) |
| `bark_a`, `bark_b`, `bark_c` | Ridge scale, ridge stretch, furrow width; ridge wobble, lichen, lenticels; ridge breaks, algae, moss |
| `leaf_look` | Vein strength, translucency, roughness |
| `leaf_rand`, `leaf_var` | Random per shoot (instance) and per leaf |

## Bark

One function, `bark_height` in [`nodes.py`](../adapters/blender/treegen/nodes.py), describes the relief:

- **Ridges:** stretched cells of a Voronoi edge pattern, with wavy edges (**Ridge Wobble**).
- **Plates:** a second, less stretched cell pattern cracks the ridges across into plates (**Ridge Breaks**).
- **Tops:** the ridge tops are rough.

**Bark Mesh** displaces the trunk by it, the limbs by half, so the furrows are modelled and show in the silhouette. The trunk mesh is dense enough for them: 96 sides and 2.5 cm rings on the oak. Slow swellings and root buttresses come on top. The bark material recomputes the same relief per pixel from the same attributes, so the shaded furrows sit in the modelled ones. On twigs, which are too thin to model, it is the only relief.

The colour follows the relief, in the material and in `Col` alike: **Furrow Color** deep down, **Plate Color** on the ridge sides and the weathered **Top Color** on the tops. The material adds three layers:

- flakes and fibres;
- green **Algae** in the furrows and on the weather side (−Y);
- **Moss** on upward faces near the ground, and pale **Lichen** on the ridge tops.

**Lenticels** add the birch's dashes and its black fissured foot. The oak's bark is deeply furrowed and broken into plates. The Scots pine has grey-brown plates that turn orange higher up, the spruce small scales, and the beech is smooth and grey (a wide **Furrow Width** that only undulates).

## Species

[`species/*.json`](../adapters/blender/treegen/species) holds one graph per species. Each node names a group, sets input values and links its geometry inputs to other nodes, as `"Curves": "limbs"` or `"node.Output"`. A value `"$Seed"` binds to a graph parameter:

| Species | Character |
| --- | --- |
| Oak | 13.5 m, a short gnarled trunk, heavy spreading limbs, a broad low dome of lobed leaves, deeply furrowed bark with buttresses, moss |
| Beech | 18 m, a long clean grey bole, steep limbs, a high domed crown of oval leaves in layered sprays, smooth bark with lichen |
| Birch | 14 m, a slender white stem with lenticels and black patches near the foot, a narrow airy crown of weeping shoots, small toothed leaves |
| Scots Pine | 19 m, a tall bare bole turning orange above 45 % of the height, an open umbrella of upturned needle tufts |
| Spruce | 21 m, a straight leader with whorls of five drooping branches, hanging curtains of short needles, a closed cone |

A new species is a new graph. Any group input can be tuned in the JSON.

## For Studio steps

[`build.export_glb`](../adapters/blender/treegen/build.py) writes a tree as a Studio step will hand it on:

- the shoots stay instances through `EXT_mesh_gpu_instancing`;
- `Col` becomes `COLOR_0` on every primitive, so a plain glTF viewer shows the species' colours;
- the materials keep their names.

The exporter flags are `export_gn_mesh`, `export_gpu_instances`, `export_vertex_color="NAME"` with `Col`, and `export_attributes`.

A birch is about 4 MB and a spruce about 15 MB. They were checked in Procgen Studio's own model stage (three.js r187). Curves between steps, such as the branching before **Bark Mesh**, travel in #1101's sidecar.

## Check

```sh
BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/recipes/treegen.test.ts
```

The test builds the library headless and compares `library.json` with the groups. It then checks that every species grows the same tree from the same seed and another from another seed, at a plausible height. Finally, it exports a birch and checks for GPU instancing and COLOR_0. To rebuild the manifest after an interface change:

```sh
blender -b --factory-startup -P adapters/blender/treegen/build.py -- --manifest adapters/blender/treegen/library.json
```
