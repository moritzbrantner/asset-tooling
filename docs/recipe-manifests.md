# Recipe parameter manifests

A Blender recipe's species and pieces as data ([#1042](https://github.com/moritzbrantner/asset-tooling/issues/1042), slice 1 of the authoring-foundations epic [#1041](https://github.com/moritzbrantner/asset-tooling/issues/1041)). Before, a recipe's species were Python tables inside the script (`PIECES`, `GROW`, `GROWN_LODS`, `VARIATION`, `SEED_STEP` in `greyhaven_trees.py`): no tool could list or edit them, the build could not validate them, and one tweak changed the script's hash and reran every run of the kit. Now each species is a piece of a typed manifest, validated before Blender starts, and each run declares only the piece it builds, so an edit to one species reruns that species' runs and reuses every other's.

| | |
| --- | --- |
| Manifests | [`assets/recipes/greyhaven-trees.json`](../assets/recipes/greyhaven-trees.json) (8 pieces, 105 parameters, 20 settings), [`assets/recipes/greyhaven-pines.json`](../assets/recipes/greyhaven-pines.json) (11 pieces, 114 parameters, 18 settings) |
| Format | `recipe-manifest-v1`: [`schemas/recipe-manifest-v1.schema.json`](../schemas/recipe-manifest-v1.schema.json), validated by `validateRecipeManifest` in [`src/recipe-manifest.ts`](../src/recipe-manifest.ts) (`asset-tooling/recipes/manifests`) |
| Read side | `bun scripts/recipe-params.ts [<recipe>]` |
| Recipes | [`greyhaven_trees.py`](../adapters/blender/greyhaven_trees.py) (`read_piece`, `Values`, `tree_spec`), [`greyhaven_pines.py`](../adapters/blender/greyhaven_pines.py) (`pine_spec`) |
| Builds | [`scripts/build-greyhaven-trees.ts`](../scripts/build-greyhaven-trees.ts), [`scripts/build-greyhaven-pines.ts`](../scripts/build-greyhaven-pines.ts), [`scripts/greyhaven-tree-components.ts`](../scripts/greyhaven-tree-components.ts) |

## The format

It generalises the [Outpost house family's manifest](outpost-house-recipe.md) (#1004) from one family-wide parameter list to recipes of many pieces:

| Field | What it holds |
| --- | --- |
| `recipe`, `label`, `description` | The family (`greyhaven-trees`), which every resolved piece names. |
| `version` | Generation semantics: bumped when the same values would build something else. The recipe accepts only its own (`MANIFEST_VERSION`). |
| `script` | The Blender recipe, repository-relative. |
| `individuals` | Individuals per piece; a form may have fewer (the needle litter has one). |
| `forms` | The kinds of piece the recipe builds, each with its `levels` of detail, optional `individuals` and whether it builds as components (`componentBuild`). The trees have `grown`, `bare` and `simulated` (the oak and beech grown season by season, [#1039](greyhaven-trees.md#grown-not-assembled)); the pines `grown`, `whorled`, `clump`, `bare` and `litter`. |
| `components` | The lockable components of a [component build](partial-regeneration.md): each `id` owns parameters, lists its component build's `stages` (what a workbench locks, by stage id: `structure`, `bark.lod0`…`bark.lod2`, `foliage`, `assembly.lod0`…`assembly.lod2`) and what it comes `after`. Empty while no form builds as components (the pines, #1045). |
| `seedGroups` | Named seeds and the components they feed (`structure` → structure and bark, `foliage` → foliage and assembly, `palette` → assembly). A group a build leaves unset takes the individual's own seed. |
| `parameters` | Each piece's parameters as typed descriptors, `ParamSpec`-like: `key` (dotted, `grow.cards`), `label`, `kind`, `component` (the one that reads it first), `forms` (the forms it applies to; every form when left out), the kind's range or options, `default` (the family's value; none means each piece sets it), `optional` (a piece may leave it unset; an optional group such as the birch's `twigBark.*` is set whole or not at all), `unit` and `help`. |
| `settings` | Family-wide values, described the same way, each with its default, read by every piece of their forms: the individuals' `variation.*` and `seedStep`, a grown crown's levels of detail `lod0.*`…`lod2.*`. |
| `pieces` | Each piece's `label`, `description`, `form`, `seed` and `params`, its values by key over the defaults. |

Kinds: `number` (`min`, `max`, optional `step`, `nullable`), `integer`, `boolean`, `choice` (`options`), `colour` (lowercase sRGB `#rrggbb`), `rgb` (three linear values 0..1, the whorled crowns' palette), `pair` (two numbers in range; `ordered` for a [least, most] range, `integer` for whole numbers, `nullable`) and `curve` (`[t, value]` points, t rising from 0 to 1: a crown envelope's profile).

A piece's own parameter list is every descriptor whose forms include its form: the alder reads `grow.*` and never `broken` or `branches.*`; the oak reads its growth model (`growth.*`), its wood (`wood.*`) and a crown's cards and palette, and no scaffold or envelope; the dead oak reads `branches.*` and `broken` and no crown; a spruce reads `crown.*`, a Scots pine `grow.*`, `sway` and `wind`, the sapling `clump.*`, the litter only `litter.*`.

## A run takes one piece

`resolveRecipePiece` fills a piece from the defaults and checks it; `recipePieceInput` writes it as canonical JSON (`recipe-piece-v1`): the recipe, version, piece, form, levels and seed, every value its form reads (`params`, by key, without the build parameters below) and its form's settings. No label, help, descriptor or other piece is in it. The kit builds declare it as each run's input `species`, so its SHA-256 is part of the run's cache key:

- an unchanged manifest gives every run the same spec, so a rebuild into the same directory reuses every run and packs the same bytes;
- an edit to one piece changes that piece's runs' specs and no other's; an edit to a label, help or description changes none;
- a family default changes the pieces that take it (raising `grow.cards`' default reruns the beech, the one tree without its own); a setting changes the pieces of its forms (a grown crown's `lod1.tube` never reruns the bare snag).

**Build parameters** (`BUILD_PARAMETER_GROUPS`). A group of a piece's parameters that a kit build's own steps read after the recipe, not the recipe: `impostor.*` (`frames`, `cell`, `translucency`), the piece's [octahedral impostor](impostors.md) (#1060). They sit in the manifest with the piece's other values and its listing shows them, but `recipePieceInput` and `editsFor` leave them out, and the build reads them with `buildParameters(resolved, "impostor")`. An edit to one rebakes that piece's impostor and reruns nothing the recipe built.

The recipe reads nothing species-specific of its own. `read_piece` checks the input against the run (schema, family, version, piece, form) before anything is built, and `tree_spec` / `pine_spec` read each value once with its type through `Values`, so a missing value, a value of the wrong type and a value the recipe does not read all fail, naming the key. The pines read through `greyhaven_trees.py`'s helpers, which remain a declared input of every pine run; the trees' manifest is not, so a broadleaf edit never reruns a conifer.

| Kit | Rebuild | Executed | Reused |
| --- | --- | --- | --- |
| trees (72 runs) | unchanged manifest | 0 | 72 |
| trees | one species edited (`grow.cards` of the birch) | 9 | 63 |
| trees since #1039 (96 steps) | one simulated species edited (`grow.cards` of the beech) | 15 | 81 |
| pines (92 runs) | unchanged manifest | 0 | 92 |
| pines | one species edited (`crown.cards` of the spruce) | 9 | 83 |

Since [#1039](greyhaven-trees.md#grown-not-assembled) the trees kit counts 96 steps. There are the 54 runs of the grown and bare trees, and each individual of the oak and beech has seven: its fused wood, the high-to-low simplify, the game stage, the bake and three levels. A simulated species is known up front by its wood run, which its other steps follow from (`greyhavenTreeRuns`). An edit to the beech's cards reruns its wood and game stages and its levels (five per individual). The wood comes out byte for byte the same, so the simplify and the bake are cache hits.

Runs are counted from the generation cache (`generationCacheStatistics`), never timed; each build reports them (`runs` in its result and its command's summary). [`test/recipe-manifest.test.ts`](../test/recipe-manifest.test.ts) checks this isolation over every run of both kits without Blender, and [`test/blender/recipe-manifests`](../test/blender/recipe-manifests/recipe-manifests.test.ts) through Blender on part of each kit.

## Validation

`validateRecipeManifest` fails before anything is imported, written or run, naming the JSON path, a dotted key in brackets:

```text
$.pieces.oak.params['grow.cards']: 6000 is above the maximum 5000
$.pieces.oak.params['broken']: is not a parameter of the grown form
$.pieces.oak.params['grow.base']: is required for the grown form and has no default
$.pieces.birch.params['twigBark.tint']: is needed with 'twigBark.cell' (its group is set whole or not at all)
$.pieces.oak.params['limbs.span']: must be [least, most]: 1 is above 0.86
$.version: is 2; the recipe builds version 1
```

It also checks unknown fields, the schema, every default, duplicate keys, a key that is also another's group, components and seed groups that name what exists, and stage ids that belong to one component. Each kit build pins its recipe, version, forms and pieces (`validateTreesManifest`, `validatePinesManifest`): a manifest without the sapling, or with four individuals, fails at `$.pieces` or `$.individuals`.

## Listing the parameters

```sh
bun scripts/recipe-params.ts                    # every recipe-manifest-v1 manifest: recipe, label, path
bun scripts/recipe-params.ts greyhaven-trees    # one recipe's parameters (recipe-parameters-v1)
```

The listing is the read side the [recipe server](recipe-server.md) (`GET /api/recipes/<recipe>`, #1067) and the workbench (#1014, #1046) use: the components with their stage ids, the seed groups, forms and settings, and every piece's own parameter list, each descriptor with that piece's `value`.

## Edits in a component build

A component build ([Greyhaven trees: partial regeneration](greyhaven-trees.md#partial-regeneration)) takes a piece and edits by key over its values (`set: { "grow.cards": 900, "grow.sun": "#c08a32" }`), each checked against its descriptor (`$.request.set['grow.cards']`). `editsFor` hands each stage the edits owned by its component and by the components it reads, so an edit reruns its owner and what comes after it: a palette edit (`grow.shade`, owned by `assembly`) the three assemblies, a foliage edit the foliage and the assemblies, a bark edit the barks, the foliage and the assemblies, a structure edit everything. Each stage takes the piece as the manifest has it (its `species` input) and records the edits it was grown with; a stage given an input grown with other edits fails.

The kit build itself runs one run per piece, individual and level (schema 1), driven by the same manifest. Per-species reuse needs no components there, a cold build as components would run eight stages per individual instead of three runs, and only the grown broadleaves build as components so far; generalising component keys to every manifest is slice 4 of #1041.

## Not yet

- The Outpost house keeps its own `outpost-house-recipe-v1` manifest (its `elevation` kind and its variants, validated by planning each one). Moving it to `recipe-manifest-v1` needs an extension kind and variants over pieces.
- The rocks (`nature_rock.py`, `cliff_outcrop.py`) follow in [#1056](https://github.com/moritzbrantner/asset-tooling/issues/1056).
- The pines' component builds are #1045.
