# Partial regeneration

Change one aspect of an asset and keep the accepted rest ([#139](https://github.com/moritzbrantner/asset-tooling/issues/139)): a tree's new crown on its accepted trunk and branches, a material's new palette on its accepted relief. A whole-asset seed cannot do that; components can.

`asset-tooling/recipes/components` ([`src/component-builds.ts`](../src/component-builds.ts)) is the mechanism. A recipe declares its components in dependency order, each an asset operation over only the parameters and seed groups it depends on and the components it reads. `buildComponents(root, recipe, stages, options)` runs each through `runAssetOperation`: the existing operation build identity, object store and result cache ([cache](cache.md#operation-result-entries)). There is no scheduler, cache or asset database of its own.

- **Reuse.** A component whose identity (operation, implementation, parameters, input objects) is unchanged is a verified cache hit: its executor does not run. Everything downstream of a changed component runs again, because its input object changed.
- **Seed groups.** A recipe names its seed groups (a tree's `structure`, `foliage` and `palette`; a material's `relief`). `componentSeed` derives a component's sub-seed from its group's seed, the recipe and its generation-semantics version, the component's stable id and a stream name, never from enumeration order or a shared advancing stream. Reseeding one group reruns only the components that draw from it.
- **Preservation.** `options.preserve` maps component ids to an accepted component's evidence from an earlier build's `record`. A preserved component is neither run nor looked up. Before anything runs, the build checks that the evidence names this component's operation and exactly its parameters, that its upstream components are preserved too (and are the objects it was built from), and that its object verifies in the store. A request that contradicts it fails closed. The implementation may differ: an accepted trunk outlives a recipe edit, and its evidence keeps the implementation that produced it.
- **Evidence.** `record` (schema `component-build-v1`) is canonical: every component's operation, implementation, parameters, inputs and output AssetRef. Cold, partial, restarted and preserving builds of the same request give the same record and outputs. `stages` and `totals` are observations of this execution: each component's status (`executed`, `reused` or `preserved`), the elements its executor generated, the bytes of output objects it added to the store, and its operation's observations. They are counts, never timings.
- **Failure.** A corrupt cache entry or object fails closed, as `runAssetOperation`'s contract says. Delete the corrupt object and `.asset-tooling/cache` and the next build matches the cold one. A cancelled build throws an `AbortError`; the components that finished keep their entries, so a restart reuses them.

Generated outputs stay disposable: the object store and cache are tool-owned state, and nothing here changes a published contract.

## The two-component fixture

[`src/component-fixture.ts`](../src/component-fixture.ts) is a small, independently authored sapling: a `stem` (a tapered tube bent by the `structure` seed group) and named leaf clusters attached to its upper rings (`leaves.<id>`, from the `foliage` group and their own id), assembled with a bark and leaf palette (`assembly`). It runs in milliseconds and shows every rule:

| Edit | Executed | Reused |
| --- | --- | --- |
| leaf palette | assembly | stem, both clusters |
| foliage reseed | both clusters, assembly | stem (same object; its geometry and the card ids in the package unchanged) |
| foliage reseed, stem preserved | both clusters, assembly | stem preserved: not run, not looked up |
| stem sides 6 → 8 (topology) | stem, both clusters, assembly | none: the attachment points moved |
| clusters declared in reverse order | nothing | everything (clusters are keyed by id) |
| add a cluster | the new cluster, assembly | stem, the other clusters |
| remove a cluster | assembly | the rest |
| crown cluster 12 → 18 cards | that cluster, assembly | the rest; card k comes from (cluster seed, k), so the 12 earlier cards keep their ids and positions |
| undo | nothing | everything, 0 bytes written |

The density row is the fixture's placement contract. A recipe whose placement draws from one stream per shoot (the Greyhaven trees' cards) re-places every card on a density edit; it promises nothing more.

## The reference material

[`src/component-material.ts`](../src/component-material.ts) is a height/noise → colour/normal material made only of existing operations: `image.procedural.height.tileable-noise` (the `relief` group), `image.normal.from-height`, four `image.scalar.color-ramp` maps (colour from the palette, roughness, cavity occlusion, metallic), `texture.orm.pack` and `material.pbr.bundle`. A palette edit runs the colour ramp and the bundle (2 of 8) and keeps the height, the normal and every other map as the same objects; a normal-strength edit runs the normal and the bundle; a roughness edit the roughness, ORM and bundle; a relief reseed all eight. The procedural-materials generators compute colour and height in one pass per pixel, so their presets are not split this way (`recipes/material-appearances` regenerates each state's maps and checks the relief instead).

## Run it

```sh
bun examples/partial-regeneration/build.ts     # the fixture's and the material's edit sequences, each step checked against a cold build
bun test test/component-builds.test.ts         # the contract: reuse without execution, cold equality, corruption, cancellation, preservation
```

`examples/partial-regeneration/build.ts` writes `report.json` (per step: executed, reused and preserved components, elements, bytes) and each fixture step's GLB to the ignored `.artifacts/partial-regeneration/`. One run:

| Sequence | Step | Executed | Reused | Elements | Bytes written |
| --- | --- | --- | --- | --- | --- |
| fixture | cold | 4 | 0 | 54 | 12,544 |
| fixture | leaf palette | 1 | 3 | 0 | 6,160 |
| fixture | foliage reseed | 3 | 1 | 18 | 10,040 |
| fixture | stem topology | 4 | 0 | 66 | 13,628 |
| fixture | reorder / undo | 0 | 4 | 0 | 0 |
| material | cold | 8 | 0 | 28,672 | 154,500 |
| material | palette | 2 | 6 | 4,096 | 22,781 |
| material | undo | 0 | 8 | 0 | 0 |

## A real recipe: the Greyhaven trees

The broadleaf Greyhaven trees build as eight components (structure, three levels of bark, foliage, three assemblies) through [`scripts/greyhaven-tree-components.ts`](../scripts/greyhaven-tree-components.ts): a foliage reseed or a palette edit reuses the unchanged trunk and branches. Their species, components and seed groups are a [recipe parameter manifest](recipe-manifests.md) (#1042), which names the component each parameter belongs to, so an edit by key reruns its owner and what comes after it. See [Greyhaven trees: partial regeneration](greyhaven-trees.md#partial-regeneration) for what is preserved, what is rebuilt and the before/after renders.

## A real recipe: the Outpost houses

The [Outpost house family](outpost-house-recipe.md) (#1004) builds whole timber-framed houses from the Outpost kit's modules as about thirty components: a structural plan (seed group `layout`), one component per module and its `lod1`, the materials, the far geometry and its bake, the proxies, the LOD chain, five assembled levels and a descriptor. Its parameters and seed groups are a typed manifest. A roofing or paint edit reruns the materials, the bake and the assemblies and keeps every module, the plan, the proxies and the chain as the same objects; a structural edit reruns the plan's dependants and reuses every module still used.

## Not yet

Rock outlines under new surface detail, sprite outlines under a new palette beyond [leaf artwork](leaf-artwork.md)'s masks, the conifers of [`greyhaven_pines.py`](greyhaven-pines.md), and the workbench's lock, reset and reseed controls are follow-ups of #139. [Terrain patches](terrain-patches.md) keep their own keyed components (#622), which predate this module.
