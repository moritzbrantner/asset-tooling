# Geometry Nodes groups as producer steps

A caller names a group in asset-tooling's reviewed Geometry Nodes library, supplies values for its exposed inputs and geometry for each geometry input, and receives each output's geometry with a generation receipt ([#1101](https://github.com/moritzbrantner/asset-tooling/issues/1101), [Decision 5.1.i1101](decisions/atlas.md)). The same request on the same pinned Blender reproduces the output bytes, and an unchanged request is reused from the cache. A second call lists the library's groups and their interfaces, which Procgen Studio turns into node templates ([procgen-studio#7](https://github.com/moritzbrantner/procgen-studio/issues/7)).

asset-tooling owns the library, Blender execution, the pinned toolchain, the interchange format and the receipts. Studio owns the palette, ports, inspector, viewer and run controls.

| | |
| --- | --- |
| Library | [`adapters/blender/geometry_nodes/`](../adapters/blender/geometry_nodes/): [`core.py`](../adapters/blender/geometry_nodes/core.py) and one module per family ([`starter.py`](../adapters/blender/geometry_nodes/starter.py)) |
| Seed function | [`src/seeded.ts`](../src/seeded.ts), [`adapters/blender/seeded.py`](../adapters/blender/seeded.py) and the core's Seeded Value block |
| Runner (Blender) | [`adapters/blender/geometry_nodes.py`](../adapters/blender/geometry_nodes.py) through `external.blender.script@1` |
| Interchange (Blender) | [`adapters/blender/geometry_nodes_interchange.py`](../adapters/blender/geometry_nodes_interchange.py) |
| [Mesh operations](#mesh-operations) | [`src/mesh-operations.ts`](../src/mesh-operations.ts), run by [`adapters/blender/mesh_operations.py`](../adapters/blender/mesh_operations.py) |
| API | `asset-tooling/operations/geometry-nodes` ([`src/geometry-nodes.ts`](../src/geometry-nodes.ts)) |
| CLI | [`scripts/geometry-nodes.ts`](../scripts/geometry-nodes.ts) |
| Schemas | [`geometry-nodes-request-v1`](../schemas/geometry-nodes-request-v1.schema.json), [`geometry-nodes-sidecar-v2`](../schemas/geometry-nodes-sidecar-v2.schema.json) (written), [`geometry-nodes-sidecar-v1`](../schemas/geometry-nodes-sidecar-v1.schema.json) (still read) |
| Tests | [`test/geometry-nodes.test.ts`](../test/geometry-nodes.test.ts) (no Blender), [`test/blender/recipes/geometry-nodes.test.ts`](../test/blender/recipes/geometry-nodes.test.ts) (`BLENDER_TESTS=1`) |

## The library

The library is the only source of groups. Arbitrary local `.blend` files cannot be run through this path.

It is Python that builds real Geometry Nodes trees through `bpy`, rather than a binary `.blend`:

- **Reviewable.** A change to a group is a text diff of nodes, links and socket settings in the pull request. A `.blend` would be an opaque Git LFS object (`assets/authored/**`) whose review needs Blender.
- **Identity from source.** Every digest is computed from the modules' SHA-256. It is the same in every checkout and needs no LFS hydration, so Studio's sibling checkout and every CI job read it as they read the other recipes.
- **The repository's rule for Blender work** (Decision 5.1.7): the scripted recipe is the reproducible build, and shapes found interactively go back into it.
- **Determinism.** Blender does not promise byte-identical `.blend` files across sessions. The groups the script builds are the same in every session, and the outputs are what the tests compare.

### Families and building blocks

The library is a directory, split by family ([#1122](https://github.com/moritzbrantner/asset-tooling/issues/1122), [Decision 5.1.i1122](decisions/atlas.md)):

- **`core.py`** holds the tree-building helpers, `Builder` (field arithmetic written as Math nodes, and the steps that several families take: join, switch, repeat over geometry, drop working attributes), `material` for a slot's plain colour and the **building blocks**: small groups that family groups use as nested group nodes. A block never runs as a step. The listing names it with role `block` and family `core`, and Studio may hide it from the palette.
- **One module per family**, every other `.py` in the directory, named by its file stem: `starter.py` holds the [starter groups](#starter-groups). A family module defines `FAMILY`, `GROUPS`, `GEOMETRY_KINDS` and `build(core)`. `build` returns the groups by name, each as its tree or as a function that builds it. A run calls only the function of the group it runs; the listing, the `.blend` and a preview session build them all. Materials that several groups of a family share are made in `build` itself, not in those functions, so that a run gives the same bytes whichever groups were built beside its own.
- **A large group is built in parts.** Blender works over the whole tree for every node and link added to it, so building time grows with the square of a tree's size. `with b.part("trees.Bark", "…"):` writes the nodes under it as a group of its own. The builder finds the part's inputs and outputs by itself: they are the values that cross its edge. Keep a tree under about 300 nodes. In a repeat zone, make the fields that are also read after the zone before the part, because a part that takes a value of the zone lies in it with everything it gives. Tree's 2,000 nodes took 73 s to build as one tree and take about 4 s as fifteen (2026-12-31, shared machine).
- **Identity per group.** A group's digest is the SHA-256 of the canonical JSON `{core, family, sha256}`: the core's and its own family module's SHA-256. A run sends Blender only those two modules, and its identity and cache key use that digest, so editing one family leaves every other family's cached runs valid. Editing the core moves every digest. The listing's `library.sha256` covers the core and every family; the blocks' digest covers the core alone.

To inspect or reshape the groups in Blender, write the library as a `.blend` (`bun scripts/geometry-nodes.ts library --blend library.blend`, through [`geometry_nodes_blend.py`](../adapters/blender/geometry_nodes_blend.py)) and open it. A change goes back into the Python modules, and the tests check it.

### Seeds

Every number a group draws comes from one function of its seed ([#1121](https://github.com/moritzbrantner/asset-tooling/issues/1121), [Decision 5.1.i1121](decisions/atlas.md)):

```text
hash(value, seed)          = lookup3(lookup3(value), seed)        # Blender's Hash Value node on integers
seeded(seed, slot, index)  = (hash(index, hash(slot, seed)) mod 2^24) / 2^24      # in [0, 1), exact in float32
in [min, max)              = min + seeded · (max − min)                            # float32 arithmetic
```

`lookup3` is Bob Jenkins' hash as Blender's `noise::hash` computes it. The core's **Seeded Value** block computes it with two Hash Value nodes. Its `Slot` names what a number is for, so two uses of one seed differ. Its `Index` defaults to each element's index, and a family links a field to it, such as a stratum's number, to share one value among elements. [`src/seeded.ts`](../src/seeded.ts) and [`adapters/blender/seeded.py`](../adapters/blender/seeded.py) compute the same numbers, and the Blender test compares all three bit for bit. No library tree uses Blender's Random Value node. Built-in nodes that take a seed (Distribute Points on Faces) are given one, but their internal sampling stays Blender's. Noise textures stay Blender's and are offset by seeded values.

Library rules, checked by the Blender tests: every group and socket has a description, socket names are unique on each side, inputs are geometry, [materials](#materials) or supported single values, outputs are geometry or one material, and every geometry socket declares its [geometry kind](#geometry-kinds). No library tree uses Random Value, and no group reads files, objects, collections, images, the scene frame or the network. `LIBRARY_VERSION` changes when the same group and inputs would build different geometry. The digests change with every edit anyway.

### Starter groups

Geometry sockets show their kind in brackets.

| Group | Inputs (type, default, limits) | Outputs |
| --- | --- | --- |
| **Scatter on Surface** | Surface [mesh]; Density (float, 10, 0–10000, points per m²); Seed (int, 0, 0–2147483647); Instance [mesh] (optional); Instance Scale (float, 1, 0–1000); Align to Normal (boolean, true) | **Points** [points]: a point cloud with `surface_normal` (plus the surface's interpolated attributes, `id` and `radius`). **Instances** [instances]: Instance on every point, scaled, +Z along the normal when aligned. |
| **Curve to Mesh** | Curve [curve]; Radius (float, 0.1, 0.001–100, distance); Resolution (int, 8, 3–256); Fill Caps (boolean, false) | **Mesh** [mesh]: a smooth-shaded tube with `UVMap`. U runs along the curve and V around the profile. Faces that wrap around a closed loop (the profile's seam, a closed curve's last segment) run forward to 1. |
| **Boolean Cut** | Mesh [mesh]; Cutter [mesh]; Hole Tolerant (boolean, false) | **Mesh** [mesh]: an exact boolean difference. It keeps the Mesh's materials and UVs and takes the Cutter's materials on the cut faces. |
| **Spiral** | Start Radius (float, 1, 0–1000, distance); End Radius (float, 1, 0–1000, distance); Turns (float, 2, 0.01–100); Height (float, 1, −1000–1000, distance); Resolution (int, 32, 3–256, points per turn) | **Curve** [curve]: one poly curve around Blender's +Z (glTF +Y), counter-clockwise seen from above. With N = floor(Resolution × Turns), point i of N + 1 lies at angle 2π · Turns · i / N, radius Start + (End − Start) · i / N and height Height · i / N. |
| **Points to Curve** | Points [points]; Cyclic (boolean, false); Smooth (boolean, false); Resolution (int, 12, 1–256, evaluated points per segment) | **Curve** [curve]: the points joined in point order into one curve, carrying their point attributes. A poly curve runs through every point. Smooth makes a cubic NURBS (order 4, endpoint knots) with the points as control points: it starts and ends on the first and last point and passes near the others. |
| **Instance on Points** | Points [points]; Instance [mesh]; Scale (float, 1, 0–1000); Align to Normal (boolean, false) | **Instances** [instances]: Instance on every point, in point order, uniformly scaled; with Align to Normal its +Z follows each point's `surface_normal` (points without one stay upright). **Mesh** [mesh]: the same instances realized into one mesh. |

Curves flow from group to group (Spiral or Points to Curve → Curve to Mesh), and points do too (Scatter on Surface → Instance on Points or Points to Curve), without committed fixtures.

### Materials

A group can take a material, and three groups make one ([#1309](https://github.com/moritzbrantner/asset-tooling/issues/1309)). The makers are Blender shader-node groups in [`materials.py`](../adapters/blender/geometry_nodes/materials.py); **Set Material** is in [`shading.py`](../adapters/blender/geometry_nodes/shading.py).

| Group | Inputs (type, default, limits) | Outputs |
| --- | --- | --- |
| **Stone Material** | Color (0.30, 0.28, 0.25); Roughness (0.9); Size (0.8 m, one weathered patch); Cracks (0.5, 0–1); Relief (0.03 m); Seed | **Material** [material]: weathered rock with patches, a coarse grain and cracks. |
| **Wood Material** | Color (0.22, 0.125, 0.065); Roughness (0.75); Size (0.03 m, between two rings); Grain Axis (2: 0 is X, 1 is Y, 2 is Z, up); Contrast (0.55, 0–1); Relief (0.004 m); Seed | **Material** [material]: solid timber, with rings on cut ends and grain on the sides. |
| **Plaster Material** | Color (0.62, 0.55, 0.44); Roughness (0.92); Size (0.9 m, one swell of the trowel); Stains (0.4, 0–1); Cracks (0.35, 0–1); Relief (0.012 m); Seed | **Material** [material]: lime plaster with swells, sand, stains and hairline cracks. |
| **Set Material** | Mesh [mesh]; Material [material], needed | **Mesh** [mesh]: the mesh with that material in place of its own. |

![A boulder, a beam, a board and a wall: wireframes with their triangle counts above, the same meshes with baked maps below](../review/shader-materials/wireframe-above-baked-below.jpg)

- **The graph** is Stone Material and a mesh → Set Material → Simplify Mesh → Bake Maps. [`examples/material-bake`](../examples/material-bake) holds it as five requests:

  ```sh
  cd examples/material-bake
  bun ../../scripts/geometry-nodes.ts run boulder.json stone.json dressed.json reduced.json baked.json --out out --warm
  ```

- **How a material travels.** glTF cannot hold shader nodes. The material goes from step to step as a plain colour and roughness, with a record in `extras.assetTooling.shaderGroup`: the group, its family, its digest and its values. Until the bake a viewer shows the plain colour. Bake Maps rebuilds the nodes from the record and bakes them like any other material.
- **Connecting it.** A material output is a GLB without a mesh, and a sidecar. Pass them under `geometry` in the request, by the material input's name. An input without one fails: `Set Material: material 'Material' is not bound; connect the output of a material group, such as Stone Material, to it`.
- **An edited library.** A record with another digest than the group has now is refused in every step, so a bake never paints with other nodes than the material was made with. Run the material group and the steps after it again.
- **The pattern** is solid. It follows the mesh's own coordinates in metres, needs no UVs, and shows more of itself on a bigger mesh. Seeds go up to 16777215, because a shader's numbers are float32, and move the pattern through a White Noise node: the library's Seeded Value cannot run in a shader.
- **Only Bake Maps** rebuilds the nodes. Bake Rock Surface paints from scans and ignores materials, and `studio-lods.ts` and the kits' own recipes see the plain colour.

To add a material, build a `ShaderNodeTree` in a family module, with Color and Roughness among its inputs and exactly the outputs Color, Roughness, Metallic and Normal. The runner lists it with one Material output, or names what is wrong. Another group takes a material by declaring a `NodeSocketMaterial` input; its kind needs no entry in `GEOMETRY_KINDS`.

## API

```ts
import { listGeometryNodeGroups, runGeometryNodeGroup } from "asset-tooling/operations/geometry-nodes";

const library = await listGeometryNodeGroups({ cacheDirectory });
const result = await runGeometryNodeGroup({
  schemaVersion: 1,
  group: "Curve to Mesh",
  values: { Radius: 0.2, Resolution: 12 },
  geometry: { Curve: { glb: "path.glb", sidecar: "path.geometry.json" } },
}, { outputDirectory, baseDirectory, cacheDirectory });
```

### Listing

`listGeometryNodeGroups(options?: { cacheDirectory?: string; blenderVersion?: string }): Promise<GeometryNodeLibraryListing>`

```jsonc
{
  "schema": "geometry-nodes-library-v1",
  "library": { "id": "asset-tooling.geometry-nodes", "version": 1, "path": "adapters/blender/geometry_nodes", "sha256": "…" },
  "blenderVersion": "5.3.0",
  "groups": [{
    "name": "Curve to Mesh", "description": "…", "supported": true, "diagnostics": [],
    "family": "starter", "role": "group", "digest": "…",
    "inputs": [
      { "name": "Curve", "identifier": "Socket_0", "type": "GEOMETRY", "geometryKind": "curve", "description": "…", "default": null, "min": null, "max": null, "subtype": null, "supported": true },
      { "name": "Radius", "identifier": "Socket_1", "type": "FLOAT", "geometryKind": null, "description": "Tube radius in metres.", "default": 0.1, "min": 0.001, "max": 100, "subtype": "DISTANCE", "supported": true }
    ],
    "outputs": [{ "name": "Mesh", "identifier": "Socket_4", "type": "GEOMETRY", "geometryKind": "mesh", … }]
  }]
}
```

`geometryKind` ([#1106](https://github.com/moritzbrantner/asset-tooling/issues/1106)) is the [geometry kind](#geometry-kinds) of a `GEOMETRY` socket, on inputs and outputs, `material` on a `MATERIAL` socket, and `null` on a value socket. It is an additive field of `geometry-nodes-library-v1`: every other field is unchanged, so a reader that ignores it keeps working, and a listing without it (from a checkout before #1106) has untyped geometry sockets.

`family`, `role` and `digest` ([#1122](https://github.com/moritzbrantner/asset-tooling/issues/1122)) are additive too. `family` names the module that builds the entry (`core` for a building block). `role` is `group` for a step or `block` for a [building block](#families-and-building-blocks), which is listed with its sockets, `supported: false` and a diagnostic saying it runs only inside other groups. `digest` is the entry's identity. `library.path` is now the library directory, and `library.sha256` covers every module.

Blender reads each interface from the groups the library builds. Defaults and limits are float32 values written as their shortest decimal. Socket types are `GEOMETRY`, `MATERIAL`, `FLOAT`, `INT`, `BOOLEAN`, `VECTOR` (a list of numbers), `RGBA` (four numbers) and `STRING`. A socket of any other type (object, rotation, menu…), an input whose default is an implicit field (position, normal…) or a value output makes the group `supported: false`. Its `diagnostics` name each such socket, for example `Paint: input socket 'Target' has unsupported type OBJECT`, and the group refuses to run. Unsupported sockets are never dropped silently.

The listing is cached in the process by library digest, runner digest and Blender version. It is also kept in the generation cache.

### Geometry kinds

A Blender geometry socket carries any component, so the kind each geometry socket takes or gives is reviewed metadata: the `GEOMETRY_KINDS` table in each family module. The runner checks the table against the interface Blender reads from every group. A geometry socket without a kind, an unknown kind, a kind for a socket the group does not have or for a value socket, and an input declaring `instances` each make the group `supported: false`, with a diagnostic naming the socket.

| Kind | Holds |
| --- | --- |
| `mesh` | A mesh: the GLB's triangles. |
| `curve` | Curves: the sidecar's `curves`. |
| `points` | A point cloud: the sidecar's `pointCloud`. |
| `instances` | Instances: the GLB's `EXT_mesh_gpu_instancing` nodes. Outputs only: an input's instances are realized into its mesh, so an input that wants them declares `mesh`. |
| `any` | Every component, mixed content included, but no material. |
| `material` | One [material](#materials) and no geometry. It follows from the socket's type, so the table does not name it. |

**Inputs.** `runGeometryNodeGroup` reads each input's content before Blender runs: the GLB's default scene as the interchange reads it (every mesh node, instances realized) and the sidecar's point cloud and curves. A typed input accepts geometry whose only component is its kind. Empty geometry is accepted, as an omitted input is. A mesh made of realized instances counts as `mesh`. Anything else is rejected, naming the group, the socket, the kind and what arrived, for example `Curve to Mesh: geometry 'Curve' expects curve geometry, but received a mesh (12 triangles)`. Mixed content (curves and a mesh, say) is rejected by every typed input and accepted only by `any`. Blender does not start, and nothing is written.

**Outputs.** A declared output kind is the producer's guarantee to the next step. After Blender runs, every output is checked against its kind before any file is written, and an output holding another component fails the run.

**Port typing.** `geometryKindAccepts(input, output)` says whether an output may feed an input from the listing alone: equal kinds, an `any` input, an `instances` output into a `mesh` input (the input realizes them), and an `any` output (checked when the step runs). A `material` feeds a `material` and nothing else. Every other pair is a wrong connection.

### A run

`runGeometryNodeGroup(request: GeometryNodesRequest, options: GeometryNodesRunOptions): Promise<GeometryNodesRunResult>`

Request ([`geometry-nodes-request-v1`](../schemas/geometry-nodes-request-v1.schema.json)):

| Field | |
| --- | --- |
| `schemaVersion` | `1` |
| `group` | A group name from the listing. |
| `values` | Values by input socket name. An omitted input takes its default. Values are checked against the socket's type and limits before Blender starts. |
| `geometry` | `{ glb, sidecar? }` by geometry input name: file paths, absolute or relative to `options.baseDirectory`. An omitted or `null` input is empty geometry; a [material](#materials) input needs its files. The sidecar may be v1 or v2. The content must be the socket's [kind](#geometry-kinds). |
| `blenderVersion` | Optional: the run fails closed unless the configured Blender is this release. |

Options: `outputDirectory` (absolute, required); `baseDirectory`; `cacheDirectory` (default `ASSET_TOOLING_GENERATION_CACHE_DIR`, else the repository's `.asset-tooling/cache`); `replay: true` to run Blender with a throwaway cache, which is the cache-independent check.

The run writes into `outputDirectory`, rewriting only files whose bytes change:

- `<output>.glb` and `<output>.geometry.json` for every output socket. The name is the socket name, lower-case and hyphenated (`points.glb`, `instances.geometry.json`).
- `geometry-nodes.receipt.json`: the receipt below.
- `generation.receipt.json`: the underlying `external.blender.script@1` receipt, with the whole tool and environment identity.

It returns:

```jsonc
{
  "group": "Curve to Mesh",
  "cacheKey": "…",               // SHA-256 of the identity below
  "cache": "hit" | "miss",
  "blenderVersion": "5.3.0",
  "outputs": { "Mesh": { "glb": { "path", "sha256", "byteLength" }, "sidecar": { … }, "summary": { "mesh": { "points", "faces", "triangles" } | null, "instances": { "count" } | null, "pointCloud": { "count" } | null, "curves": { "count", "points" } | null } } },
  "receipt": { "path", "sha256", "byteLength" },
  "generationReceipt": { "path", "sha256", "byteLength" }
}
```

A request that cannot run is rejected with a message naming what is wrong, for example `Curve to Mesh: input 'Radius' is 1000, outside 0.001..100`, `geometry 'Curve': the sidecar … belongs to another GLB`, `Curve to Mesh: geometry 'Curve' expects curve geometry, but received a mesh (12 triangles)`, an unsupported socket's diagnostic, or the Blender script's own error. Nothing is written in that case.

### Identity, cache and receipt

The identity of a run, `geometry-nodes-run-v2`, is: the library id and version, the group's family and the group's digest ([the core and its family](#families-and-building-blocks); v1 named the whole library's digest); the runner's and the interchange's digests; the group name; every value input's value, with defaults filled; each geometry input's GLB and sidecar SHA-256 and byte length (`null` for an empty input); and the Blender version. The cache key is the SHA-256 of its canonical JSON. A change to any component misses, and `test/geometry-nodes.test.ts` checks each one.

The step runs through `generateAsset` (`external.blender.script@1`), so it uses the existing contracts:

- **Pinned Blender** (Decision 5.1.8). The spec declares the configured Blender's exact version. The probe fails closed when the executable differs, for example when a request pins another `blenderVersion`.
- **Generation cache** ([cache.md](cache.md)). An unchanged request is a hit. The cached blob is verified against its SHA-256 before reuse, and a tampered blob fails closed with `generation cache blob hash mismatch`.
- **Warm Blender.** Inside `withWarmGeometryNodes` ([below](#a-warm-blender)), or in a process that installed one (`installWarmBlender`, [recipe-server.md](recipe-server.md)), the step runs warm with the cold run's bytes, cache key and receipt.

The receipt, `geometry-nodes-receipt-v1`, records the cache key, the identity, the Blender build (version, build hash, executable SHA-256), the underlying generation (spec SHA-256, output SHA-256 and the generation receipt's digest) and every output file with its summary. A replay on the same Blender writes the same bytes, receipt included.

### A warm Blender

A step starts Blender twice: to identify it, which a cache hit needs too, and to run. `withWarmGeometryNodes(body, options)` runs every step that `body` makes on one Blender instead:

```ts
const steps: BlenderStep[] = [];
const rock = await withWarmGeometryNodes(async () => {
  const sculpt = await runGeometryNodeGroup(sculptRequest, { outputDirectory, cacheDirectory });
  return runGeometryNodeGroup(simplifyRequest(sculpt), { outputDirectory: low, cacheDirectory });
}, { cacheDirectory, signal, steps });
```

- **Start and end.** The first step that needs Blender starts it. It is gone when the call returns or throws, and when the calling process exits; on Linux also when that process is killed in the middle of a run. A call inside or beside another shares its Blender.
- **The cold run decides.** The first run of each group and version (its Python files' SHA-256) on a Blender also runs cold, side by side, and the bytes and observations are compared. An identical one is kept in `<cacheDirectory>/warm-blender` and runs warm from then on, in later calls too. One that differs or fails warm returns the cold output and runs cold for the rest of the call. It is never kept, so the next call checks it again. `check: "always"` compares every run, `check: "off"` none.
- **Report.** `steps` receives each Blender run: `warm`, `cold` or `checked`, its seconds, and the reason for a cold one.
- **Cancel.** `signal` kills a warm run in flight. During a comparison the cold run finishes first. After a crash the step fails, and the next one gets a new Blender.
- **Blender itself.** `ASSET_TOOLING_BLENDER` must not be `scripts/blender-heavy.sh`: the warm Blender would keep the GPU lease that the cold runs beside it wait for, so the call refuses it. Put the whole command under `heavy`, or `heavy --gpu` when a step bakes or renders.
- **One at a time.** Steps that run side by side take turns on the one Blender. `workers` starts more.

What it saves is Blender's start: 0.4 to 1 s, twice for a step that runs and once for a cached one. That decides a graph of light or cached steps, not one of heavy ones. Seconds on a shared 8-core machine, 2026-12-22, all runs, waits for a Blender slot taken out:

| Graph | Cold | Warm |
| --- | --- | --- |
| A light step (Spiral), mean of eight, Blender 5.3.0 | 0.9, 1.0, 1.3 | 0.3, 0.3, 0.4 |
| The same, 5.3.1, busier machine | 3.0, 4.0, 4.2 | 0.6, 0.7, 1.0 |
| Bedded Rock (Detail 0.06) → Simplify Mesh → Bake Rock Surface (512) → Levels of Detail → Check Levels, with Collision Mesh, 5.3.0 | 49, 50, 60, 62, 112, 127 | 53, 56, 57, 63, 91, 98 |
| The same, 5.3.1 | 102, 106, 188 | 53, 70, 91 |
| Its six steps again, all cached, 5.3.0 | 4.6, 5.2, 5.4, 7.0, 7.2, 11.6 | 1.0, 1.1, 1.8, 1.9, 2.3, 2.7 |

Other work on the machine moved the rock graph's totals by more than the starts it saves. Its time goes into the steps themselves: the Python loop that fills a baked map's margins, the bake, the collapse, building the node trees and the silhouette renders.

### A preview session

A run builds the core's blocks and the group's family before it evaluates the group, and for a large family that is the whole wait: Town House took 32.1 s to build its 2,181 nodes and 0.05 s to evaluate ([#1451](https://github.com/moritzbrantner/asset-tooling/issues/1451) has the reason). That was Town House as one tree; as [its parts](#the-parts-of-a-house) the family builds in about 4.5 s, and the times below are from before. Tree is built in parts too. A warm Blender does not change that, because it starts every request from Blender's factory state. A preview session keeps the trees instead, so a changed value is answered from them:

```ts
import { openGeometryPreview } from "asset-tooling/operations/geometry-preview";

const session = openGeometryPreview({ cacheDirectory });
const house = await session.run(
  { schemaVersion: 1, group: "Town House", values: { Windows: 0.2 } },
  { outputDirectory, baseDirectory, signal, onPhase: (phase) => console.log(phase) },
);
await session.close();
```

- **The same request, checks and files.** `run` takes `runGeometryNodeGroup`'s request and makes its checks: the request's shape, each value against the interface, each input's [geometry kind](#geometry-kinds) and materials before Blender, each output's kind after it. It writes the same `<output>.glb` and `<output>.geometry.json`, and a rejected request writes nothing.
- **The same bytes.** For the same request the files have the ordinary run's bytes. `test/blender/recipes/geometry-preview.test.ts` compares them for Town House and for a spiral swept into a tube, over changed values and back.
- **Disposable** (Decision 7.1.4). A preview adds no generation-cache entry and writes no receipt. Its result says `preview: true`, and `geometry-nodes.preview.json` beside the outputs says so too. A directory that holds a run's receipts is refused, so a receipt never sits beside other bytes. Run the group for a verified output.
- **One Blender per family**, started by the first request for it (`adapters/blender/geometry_nodes_preview.py`). So a request runs in the state an ordinary run has: a factory-startup Blender holding the core's blocks and one family. Everything a request creates there (wrapper trees, host objects, imported inputs, materials) is removed after it; `status()` reports the data blocks each Blender holds, and fifty requests leave the number where it was. `families` (default 4) limits the Blenders kept; the one unused for longest is closed for a new family.
- **Nothing stale.** A Blender answers for the digests of what it built: the runner, the interchange, the core and the family module. Editing one of them gives the next request another Blender, which builds again. Blender checks each file's bytes against the digest before it executes them.
- **What a request is doing.** `onPhase` receives `building` (the family's trees are being built, with `expectedSeconds` from the last build when the session has a cache directory), `running`, or `ordinary`. The result carries `built`, `buildSeconds`, `seconds` and `timing`: the seconds spent preparing here, waiting for the Blender, and in Blender reading the inputs, evaluating the group and writing the outputs.
- **Giving a request up.** Requests for one family take turns. `signal` gives one up: while it waits, at once; while it runs, at once for its caller, and Blender finishes it, because Blender cannot stop an evaluation. The next request then waits for the rest of that evaluation. If the given-up one runs on for as long as the family took to build (at least 2 s; `abandonAfter` sets it), its Blender is replaced, since waiting longer would cost more than building again. `runTimeout` (600 s) replaces the Blender of any request that runs that long.
- **Other runners.** A [world mesh source](#world-mesh-sources) or a [mesh operation](#mesh-operations) has no kept trees. The session runs it through `runGeometryNodeGroup`, with its cache entry and receipts, and the result says `preview: false` with the reason.

`package.json` does not list the module under `exports`: the release planner takes any edit of that file for a dependency change and republishes every kit ([#1453](https://github.com/moritzbrantner/asset-tooling/issues/1453)). A consumer imports it by its path beside `src/geometry-nodes.ts`.

Seconds from the request to the files, Blender 5.3.0, on a shared 16-core machine at load 33 to 58, 2026-12-25:

| Request | Ordinary run | Preview, first | Preview, later |
| --- | --- | --- | --- |
| Town House, `Windows` changed | 84 | 64 (63 building) | 0.10, 0.11, 0.11 |
| Spiral, `Turns` changed | | 0.84 | 0.01, 0.01 |

A later request's time is the request itself. In a chain, each node also reads its inputs from the files the node before it wrote, and for a mesh the size of a house that read is most of the node ([#1452](https://github.com/moritzbrantner/asset-tooling/issues/1452)). Milliseconds for one node, same day, load 23 to 38:

| Node | Here, before and after | Blender reads the inputs | Evaluates | Writes |
| --- | --- | --- | --- | --- |
| Spiral | 6 | 0 | 2 to 3 | 3 to 4 |
| Curve to Mesh ← the spiral | 7 to 10 | 1 | 3 to 4 | 9 to 13 |
| Scatter on Surface ← the tube (46 to 76 KiB) | 7 to 10 | 6 to 8 | 4 | 4 to 8 |
| Town House | 9 to 16 | 0 | 21 to 28 | 46 |
| Scatter on Surface ← Town House (717 to 786 KiB, 11,000 to 12,000 triangles) | 10 to 11 | 535 to 803 | 5 to 8 | 15 to 18 |

### A saved graph

A kit can take its pieces from a graph saved in ProcGen Studio ([`src/geometry-graph.ts`](../src/geometry-graph.ts), [#1308](https://github.com/moritzbrantner/asset-tooling/issues/1308)), so the file is their definition. The [limestone rocks](https://github.com/moenarch-games/kit-nature/blob/main/kits/limestone-rocks.md#edit) are the first.

```ts
const graph = parseGeometryGraph(await readFile(file, "utf8"));
const steps = geometryGraphSteps(graph, ["ledge-baked"]); // the node and everything it reads, in order
const made = await runGeometryGraph(steps, { directory, cacheDirectory }); // made["ledge-baked"].outputs.Mesh
```

- Each node runs through `runGeometryNodeGroup` with its saved settings, so a step has the cache key and the bytes it has in Studio on the same Blender.
- Only library groups run. A starter or value node, a setting whose socket is gone, two connections on one input and a circle are refused by name.
- The library digest saved with a node is Studio's, for telling an old graph; the build uses the library in this repository.
- Put the file beside the kit's recipe in `adapters/blender/` and name it by that path in the code. The release plan and CI then follow it.

## CLI

```sh
bun scripts/geometry-nodes.ts list [--cache-dir <dir>]
bun scripts/geometry-nodes.ts run <request.json>... --out <dir> [--cache-dir <dir>] [--replay] [--warm]
bun scripts/geometry-nodes.ts library --blend <file.blend>
```

`run` reads one request file. Its relative geometry paths resolve against the file's directory. It prints the run result as JSON on stdout. A rejected request prints its diagnostic on stderr and exits 1. Several request files run in the order given, each into `<out>/<file name without extension>`, so a later one can read an earlier one's outputs; the results are then printed by those names. `--warm` runs them on [one Blender](#a-warm-blender) and prints on stderr how each step ran. `list` prints the listing. Set `ASSET_TOOLING_BLENDER` to the Blender to use.

## Geometry interchange

A geometry travels as two files. Both are written byte-deterministically, and both use glTF's frame: +Y up, metres, with Blender's (x, y, z) written as (x, z, −y). Positions, normals, Bezier handles and instance transforms are converted. Other named attributes, such as `surface_normal`, keep Blender's values verbatim. Convert them yourself if they are directions.

### The GLB: meshes and instances

- **Mesh.** One node named after the socket, with one primitive per material slot. All primitives share a vertex set, split only where a corner's normal, UVs or corner/face attribute values differ. Each mesh carries:
  - `NORMAL`: Blender's corner normals.
  - `TEXCOORD_n`: one per UV map, in the mesh's order (V flipped as glTF requires).
  - Materials: name, base colour, metallic, roughness, emission and alpha, plus a packed PNG or JPEG base colour image. A shader-node material carries its record in `extras.assetTooling.shaderGroup` ([materials](#materials)).
  - Baked maps: a normal map, and occlusion, roughness and metallic images as glTF packs them, each on the first UV map. An object-space normal map is marked `extras.normalMapSpace: "object"`, as in the [kit standard](kit-standard.md#high-to-low). A procedural bump or roughness is not a map and does not travel. Neither does a map on a second UV set, or a roughness map scaled by its factors.
  - Named point, face and corner attributes as custom attributes `_<name>`. 32-bit integers (`INT`, `INT32_2D`) are written as two `UNSIGNED_SHORT` components each, the low and then the high 16 bits of their bit pattern, because glTF forbids `UNSIGNED_INT` in custom vertex attributes ([#1106](https://github.com/moritzbrantner/asset-tooling/issues/1106); a GLB written before as `UNSIGNED_INT` still reads). Every other type is float32. The mesh's `extras.assetTooling.attributes` lists each attribute's name, glTF semantic, Blender domain and type. `extras.assetTooling.uvMaps` lists the UV map names. `sharp_face` travels as an attribute, so flat shading survives exactly.
- **Instances.** One `EXT_mesh_gpu_instancing` node per instanced mesh, with `TRANSLATION`, `ROTATION` and `SCALE`, and the instances' named attributes as `_<name>` instance attributes.
- **An output without a mesh or instances** is a valid GLB with an empty scene.

### The sidecar: point clouds and curves

[`schemas/geometry-nodes-sidecar-v2.schema.json`](../schemas/geometry-nodes-sidecar-v2.schema.json); `parseGeometrySidecar` checks the shape and the topology. Every output is written as v2. An input may carry v2 or [v1](../schemas/geometry-nodes-sidecar-v1.schema.json), which is v2 without `curves.evaluated`.

```jsonc
{
  "schema": "geometry-nodes-sidecar-v2",
  "socket": "Points",
  "frame": "gltf",
  "glb": { "sha256": "…", "byteLength": 144 },          // the GLB this sidecar belongs to
  "mesh": null | { "points", "faces", "triangles", "materials": ["stone", null], "uvMaps": ["UVMap"], "attributes": [{ "name", "semantic", "domain", "type" }] },
  "instances": null | { "count", "references": [{ "reference", "count" }], "attributes": [{ "name", "semantic", "domain": "INSTANCE", "type" }] },
  "pointCloud": null | {
    "count": 2,
    "positions": [x, y, z, x, y, z],
    "attributes": [{ "name": "surface_normal", "domain": "POINT", "type": "FLOAT_VECTOR", "data": [0, 0, 1, 0, 1, 0] }]
  },
  "curves": null | {
    "count": 2, "pointCount": 5,
    "offsets": [0, 2, 5],                                // curve i owns points offsets[i] … offsets[i + 1] − 1
    "types": ["POLY", "BEZIER"],                          // CATMULL_ROM, POLY, BEZIER, NURBS
    "cyclic": [false, true],
    "resolution": [12, 4],
    "positions": [x, y, z, …],
    "pointAttributes": [{ "name": "radius", "domain": "POINT", "type": "FLOAT", "data": […] }],
    "curveAttributes": [{ "name": "nurbs_order", "domain": "CURVE", "type": "INT8", "data": […] }],
    "evaluated": {                                       // v2: every curve's polyline as Blender evaluates it
      "pointCount": 30,
      "offsets": [0, 2, 30],                             // curve i owns evaluated points offsets[i] … offsets[i + 1] − 1
      "positions": [x, y, z, …]
    }
  }
}
```

- `mesh` and `instances` summarise the GLB. The point cloud and the curves are the data itself, so they are neither dropped nor meshed.
- Attribute `data` is flat, element after element. Floats are float32 written as their shortest round-trip decimal, integers as integers and booleans as booleans. Types are `FLOAT`, `INT`, `INT8`, `BOOLEAN`, `FLOAT2`, `INT16_2D`, `INT32_2D`, `FLOAT_VECTOR`, `FLOAT_COLOR`, `BYTE_COLOR` (sRGB, 0–1), `QUATERNION` and `FLOAT4X4`.
- Curve point attributes include Blender's built-ins: `radius`, `tilt`, `handle_left`/`handle_right` (converted to glTF's frame), handle types and `nurbs_weight`. Curve attributes include `nurbs_order`, `knots_mode` and `normal_mode` when present. Attributes are listed by name, and attributes whose names start with `.` (Blender's internal selection state) are not carried.
- A geometry with only a point cloud or curves still has its (empty) GLB, so every output has the same two files.

#### Evaluated curves and NURBS

The control data (positions, handles, weights, order, knots mode) is what Blender stores and what an input reads back. A consumer that draws or measures a curve uses `curves.evaluated` instead: each curve's polyline as Blender evaluates it, in glTF's frame ([#1106](https://github.com/moritzbrantner/asset-tooling/issues/1106)). The writer reads the curves it carries into a scratch object and resamples them with Resample Curve in Evaluated mode, so the polyline is what any Blender consumer of the sidecar gets:

- **Poly** curves are their own points.
- **Bezier** and **Catmull-Rom** segments are evaluated at the curve's resolution.
- **NURBS** curves are evaluated with their `nurbs_order`, `nurbs_weight` and `knots_mode` (uniform, endpoint, Bezier or endpoint-Bezier knots) at their resolution. The control points of a NURBS curve generally do not lie on it, so drawing them is not drawing the curve.
- A **cyclic** curve's polyline closes back to its first point, which is not repeated.
- A NURBS curve with **custom knots** (`knots_mode` 4) fails with a diagnostic naming the curve, on writing and on reading: its knots are not attributes, so the sidecar cannot carry them.

The evaluated polylines are derived data. An input's are not read, and a v1 input without them runs the same.

### Reading geometry in

Inputs may be GLBs from this producer or ordinary triangle GLBs. Reading supports any node hierarchy, `KHR_mesh_quantization`, `EXT_mesh_gpu_instancing`, embedded or data-URI buffers, `COLOR_n` and `_` custom attributes.

- Vertices of one glTF mesh with the same position are welded, as Blender's importer does with *merge vertices*. Faces arrive as triangles.
- Instances in an input are realized.
- Points, face and corner attributes come back on their domains from `extras.assetTooling`. Without it, `_` attributes are point attributes.
- In a GLB without `sharp_face`, triangles whose corner normals agree become flat-shaded and the rest smooth. No custom-normal data is created, so none leaks into the next group's attributes.
- A sidecar must pin the GLB it is given (SHA-256 and length), or the input is rejected.

### What cannot travel, and fails instead

Each of these fails with a diagnostic naming the socket and the item:

- an edge-domain mesh attribute (`sharp_edge` and custom normals travel through `NORMAL` instead);
- a string attribute;
- a volume or Grease Pencil;
- instances of objects, collections, curves, point clouds or nested instances (realize them in the group);
- a sheared instance transform;
- a material whose base colour comes from anything but an image texture, or an unpacked image;
- a metallic map in another image than its roughness, or a roughness map beside a constant metallic above zero (glTF multiplies the two);
- a GLB needing another required extension (Draco, meshopt), a sparse accessor, a non-triangle primitive or an external buffer.

Point clouds and curves carry their attributes, but not their materials.

## Tests

`bun test test/geometry-nodes.test.ts` (no Blender) covers:

- request validation and its JSON schema;
- values checked against an interface;
- unsupported sockets rejected by name, and a geometry socket without a kind;
- the cache key: every component moves it, and a group's digest moves with the core and its own family but not with another family;
- the seed function's TypeScript port against Hash Value outputs read from Blender, and against the Python port (`test/seeded.test.ts`);
- the sidecar's parser, canonical serialization and v1 and v2 schemas, with twenty-eight kinds of broken sidecars;
- geometry kinds: an input's content read from synthetic GLBs (nested and instanced nodes) and sidecars, every declared kind against every content (empty, mesh, realized instances, points, curves, mixed), every output kind against every component, and the port-typing rule for all 36 pairs;
- materials: an unbound material input, a material where geometry belongs and the reverse, and records of an unknown or edited group.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/recipes/geometry-nodes.test.ts` runs the producer on a real Blender and measures the geometry independently:

- **Listing.** The interfaces, geometry kinds included, match the reviewed expectation. Every starter group carries the starter family's digest; Seeded Value is listed as a block of the core and refuses to run. A kind table that disagrees with a group's interface (a missing, unknown or misplaced kind, an input declaring instances) makes it unsupported, naming each socket.
- **Geometry kinds.** Every geometry input of the library, given geometry of another kind (and Curve to Mesh mixed content), is rejected with the socket, the kind and what arrived. Nothing is written and Blender adds nothing to the cache; the same files on sockets of their kind do run.
- **Scatter on Surface.** Every scattered point lies on the box surface with its outward `surface_normal`. Four times the density gives about four times the points, and another seed moves them. Instances sit on their points, scaled and with +Z along the normal, through `EXT_mesh_gpu_instancing`.
- **Curve to Mesh.** Every tube vertex is the requested radius from the curve. The vertex count follows the resolution and a Bezier curve's own resolution. Capped tubes are closed, with a prism's volume. The UVs run forward across seams.
- **Boolean Cut.** The cut removes exactly 1 m³ of an 8 m³ block, and no face lies inside the cutter. The result is closed and keeps both meshes' materials. A cutter outside the block removes nothing.
- **Spiral.** For four parameter sets (helix, widening, narrowing flat spiral, fractional turns) every point is the analytic spiral's within 2·10⁻⁵ m, and the point count is floor(Resolution × Turns) + 1. Swept by Curve to Mesh, every tube vertex is the tube radius from the analytic spiral, one ring per spiral point.
- **Instance on Points.** Scattered points feed it: one instance per point, at that point, scaled, with +Z along its `surface_normal` when aligned and upright when not. The realized Mesh has a pebble's triangles per point, each around its point.
- **Points to Curve and NURBS.** The points become a poly curve in point order with their attributes; cyclic does not repeat the start. Smooth gives a cubic endpoint NURBS whose evaluated polyline lies on an independent Cox–de Boor evaluation, from the first to the last point, with resolution × (points − order + 1) + 1 points; its inner control points are off the curve. Curve to Mesh sweeps the evaluated curve. A NURBS curve with custom knots fails, naming it.
- **Chains.** Curve → tube → half a tube by boolean (half the volume, cut at x = 1) → points scattered on the cut tube, all on its surface. Spiral → Curve to Mesh replays byte for byte, is reused from the cache unchanged, and misses in both steps when the spiral changes.
- **Round trips.** Curves of all four types (cyclic flags, resolutions, Bezier handles, NURBS weights and order) and a point cloud with every attribute type survive the sidecar exactly; the Bezier and rational NURBS evaluated polylines lie on independently evaluated curves. A mesh keeps its point, face and corner attributes, UV maps, materials (with a packed image) and flat faces through valid glTF, and a second round trip reproduces the GLB byte for byte.
- **Seeds.** Seeded Value, over seeds and slots from −2³¹ to 2³¹ − 1 and ranges of either sign, equals `src/seeded.ts` bit for bit, and with a constant Index too. No library tree uses Random Value.
- **Replay and cache.** Two replays reproduce every output and the receipt byte for byte. An unchanged request is a cache hit with identical bytes, and a changed value or input geometry misses.
- **Fail-closed checks.** A tampered cache blob, a sidecar of another GLB, a request pinned to another Blender, an unknown group, an out-of-range value and an unsupported socket are all rejected.
- **CLI and warm Blender.** The CLI writes the API's bytes. A warm Blender writes the cold run's bytes.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/limestone-rocks/warm-graph.test.ts` runs a graph of node groups, every mesh operation and the fetched world generators cold, and then twice on one warm Blender, the second time in reverse. Every file, cache key and receipt must be the cold run's. A Blender with a patched Python module must be caught, and killing the caller or its Blender in the middle of a bake must leave no process. [`test/warm-session.test.ts`](../test/warm-session.test.ts) covers sessions and kept verdicts without Blender.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/recipes/mesh-operations.test.ts` chains Rock Field → Simplify Mesh → Bake Maps and measures the maps from their decoded pixels against the unbaked field: the normal map against its triangles, the colour against its materials. The same check fails a map in Blender's frame and one flat colour. It also covers the budget, the cache of each step, a byte-identical replay, maps passing through a further step and the refusals below.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/recipes/shader-materials.test.ts` runs the example graph and bakes every material onto a boulder. The maps' pixels must follow Color, Roughness and Relief, each changed in turn, and a bake of the same mesh without the material's record must fail the measure. It also covers seeds, a byte-identical replay and the refusals.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/limestone-rocks/rock-surface.test.ts` runs the limestone kit's own recipe for `outcrop-1` and bakes the same sculpt with Bake Rock Surface onto the recipe's reduced mesh. It reads both at the same 6,000 points: the colour of a half-metre patch must differ by less than 0.02 and the shading normals' mean cosine exceed 0.95. A flat colour, the mesh without its map and a reach of 8 cm fail that measure. It also checks the stones and the refused masks.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/recipes/rock-levels.test.ts` runs a Bedded Rock through its levels, their check and its hull. A level cut in half, a level that saves nothing and a mesh over its budget are refused by name.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/recipes/pack-atlas.test.ts` packs ten patches with noise for maps and reads every triangle of the results back from the GLBs: each texel must be the patch's own. Swapped rectangles, a rectangle one pixel off and a missing margin fail that measure. The [oracle](oracle-parity.md) is the limestone kit's own atlas step: `test/blender/limestone-rocks/limestone-rocks.test.ts` packs the pieces of its build at full detail and at the coarsest level. Rectangles, normal and roughness images are identical, and UVs agree within a thousandth of a pixel. The kit also applies its stone grade to the packed colour, which the operation leaves out ([#1264](https://github.com/moritzbrantner/asset-tooling/issues/1264)); with the grade applied, the colours are identical.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/recipes/geometry-preview.test.ts` checks a [preview session](#a-preview-session) against the ordinary run: Town House and a spiral swept into a tube have the run's bytes over changed values and back, and the comparison tells one value's house from another's. It also checks that the trees are built once, that a preview leaves no receipt and no cache entry and refuses a run's directory, that fifty requests leave Blender's data blocks where they were, that a given-up request rejects at once while the next is answered (by the same Blender, or a new one when the old one ran on), that an edited family module is built again and its change shows, and that a mesh operation runs as an ordinary step. It runs in a copy of `src` and `adapters` that holds two families, because one test edits a family module.

## Mesh operations

Geometry Nodes make the geometry. Reducing it and baking its surface are operations ([Decision 5.1.i1123](decisions/atlas.md)). `listGeometryOperations` lists them beside the groups, in the family `mesh_operations`, and `runGeometryNodeGroup` runs them with the same request, interchange, cache and receipts. A caller chains group → simplify → bake without telling them apart.

| Operation | Inputs | Output |
| --- | --- | --- |
| **Simplify Mesh** | Mesh [mesh]; Triangles (2000); Part Triangles (0) | **Mesh**: collapsed to the budget, within 3 %, keeping materials and attributes. Fails when separate parts cannot collapse that far. With Part Triangles, every loose part but the largest keeps that many. |
| **Bake Maps** | Detailed [mesh]; Mesh [mesh]; Texture Size (1024, a power of two); Samples (4); Margin (4); Occlusion (true) | **Mesh**: the reduced mesh on fresh UVs with one material: an object-space normal map, base colour, and occlusion, roughness and metallic in one image. With Occlusion on, the material also names that image as its `occlusionTexture`. |
| **Bake Rock Surface** | Detailed [mesh] with a `Mask` point colour; Mesh [mesh]; Texture Size (1024); Samples (4); Margin (4); Occlusion (false); Reach (0.5 m); Border (0); Tangent Space (false) | **Mesh**: as Bake Maps, with the rock kits' scanned surface. |
| **Levels of Detail** | Mesh [mesh], baked or not; Level 1 (0.48), Level 2 (0.235), Level 3 (0.115), shares of its triangles; Part Triangles (4) | **Level 1**, **Level 2**, **Level 3**: decimated as the kits' levels are, but every loose part keeps Part Triangles, so small stones stay solid instead of flat shards. They keep the UVs, so all four share one set of maps. |
| **Check Levels** | Mesh, Level 1, Level 2, Level 3 [mesh]; Triangles (2000); Mesh Ends (60 m), Level 1 Ends (180 m), Level 2 Ends (300 m) | **Levels**: the four side by side. Fails naming each level that breaks the [kit LOD policy](levels-of-detail.md#kit-lod-policy). |
| **Collision Mesh** | Mesh [mesh], the sculpted rock; Lean X (0), Lean Y (0); Bury (0.4 m) | **Mesh**: a closed hull round the largest loose part, wound outward, without the stones and the soft foot. |
| **Pack Atlas** | Mesh 1 [mesh], baked; Mesh 2 to Mesh 12 [mesh], optional; Atlas Size (2048, a power of two); Margin (2) | **Mesh 1** to **Mesh 12**: the same meshes on one shared material and atlas, their UVs moved. Empty where no mesh is connected. |
| **Grade Stone** | Mesh 1 [mesh], with a base colour map; Mesh 2 to Mesh 12 [mesh], optional | **Mesh 1** to **Mesh 12**: the same meshes with their colour maps graded. Meshes with the same map keep sharing it. Empty where no mesh is connected. |
| **Dress Leaves** | Mesh [mesh], a plant's loose leaves with UVs; Leaf (0: 0 hornbeam sprig, 1 oak sprig, 2 ivy leaf); Seed (0); Fit Cards (true) | **Mesh**: the leaves with a picture on every card, cut out and seen from both sides. See [Dress Leaves](#dress-leaves). |
| **Join Plant** | Wood [mesh]; Leaves [mesh] | **Mesh**: the whole plant in one mesh, both with their materials. See [Join Plant](#join-plant). |

They run `simplify` of [`high_to_low.py`](../adapters/blender/high_to_low.py) and `bake_level` of [`lod_bake.py`](../adapters/blender/lod_bake.py), the functions the [high-to-low module](high-to-low.md#the-module) runs for kits.

Each operation's own code is one module in [`adapters/blender/mesh_operations/`](../adapters/blender/mesh_operations/), beside a small runner. Its digest covers its interface, its module, the runner, the modules it loads and its scans. Adding or editing one operation therefore leaves the saved nodes and cached results of the others valid. Only an edit to the runner changes all of them. To add one, write a module with `run(inputs, values, meshes)` and list it in `MESH_OPERATIONS` of [`src/mesh-operations.ts`](../src/mesh-operations.ts) with its sockets and the modules it loads. Code that several operations need goes in `mesh_operations/shared/`, and each of them names it.

A GLB cannot hold the rock kits' material, which projects scans from three sides and blends them. **Bake Rock Surface** rebuilds it with `sculpt_material` of [`cliff_outcrop.py`](../adapters/blender/cliff_outcrop.py) from the mesh's `Mask` (red gravel, green grass, blue moss, alpha cavities) and five catalogued CC0 scans, whose digests are part of the operation's. Fetch the scans with `git lfs pull`; a pointer file fails and names the path. A missing or blank `Mask` is refused.

Both bakes refuse a mesh whose UV islands do not fit on the maps with **Margin** pixels between them. Take a larger Texture Size or a smaller Margin then.

**Reach** is how far outside the reduced rock a ray starts. Bake Maps measures its own from the 95th percentile of the gap between the meshes. On limestone `outcrop-1` that is 8 cm, less than some layers stand proud, and the relief came out 15 % too weak. Raise Reach when layers or stones stand further out than half a metre. **Border** keeps a share of the maps empty along their edges, and **Tangent Space** writes an ordinary normal map: a kit that packs several pieces into one atlas needs both.

Use **Part Triangles** for a rock with loose stones at its foot. One collapse over all parts takes the smallest stone of `outcrop-1` down to 2 triangles; at 16 each, all 20 stones survive the kit's budget of 2,000.

**Check Levels** measures every level's outline against the mesh at the pixel size where it takes over, with [`lod_silhouette.py`](../adapters/blender/lod_silhouette.py). The verdict is `checkLodChain` of [`src/kit-lod-policy.ts`](../src/kit-lod-policy.ts), the same check the kits pass, and the policy is part of the operation's digest. **Collision Mesh** needs the whole sculpt: give it the rock before Simplify Mesh, with the rock's own Lean X and Lean Y.

**Pack Atlas** copies the maps of up to twelve baked meshes, texel for texel, onto one set of images, so a set of assets draws with one material. Nothing is scaled.

- **Layout.** The largest maps come first, then in socket order, each at the first free multiple of its own edge, row by row. Powers of two placed so leave no gaps, and a mip level mixes no two maps until a map is down to one texel. The atlas edge is that of the largest map kind; a half-size roughness map gives a half-size roughness atlas.
- **Margin** is checked, not added: every mesh's UVs must stay that many pixels of its largest map away from the edges. Give Bake Rock Surface a Border to make the room.
- **Levels of detail** carry their mesh's maps, and meshes with the same maps share a rectangle. Connect them beside their mesh, or run Pack Atlas once per level with the level in its mesh's socket: the layout depends on the maps alone, so each run writes the same atlas. A mesh without that level goes in again as it is, to hold its place.
- **Refused by name:** a missing map, two materials with different maps, maps that are not power-of-two squares, a mesh whose maps don't fit, and meshes one material can't serve: object- beside tangent-space normals, an occlusion map on only some, or maps of other proportions.

The sockets are fixed because a group interface has no lists. Twelve hold the largest rock kit so far, the eleven river stones.

**Grade Stone** puts [Greyhaven's stone grade](../adapters/blender/stone_grade.py) on every base colour map, as the rock kits' atlas step does: lightness stays, colour speckle is softened, and colour is drawn towards one warm grey and kept under the [style check's](style-conformance.md) chroma limit for stone. Normal and roughness maps, UVs and shape are untouched.

- **After Pack Atlas.** The grade softens colour over a share of the whole image. Pieces graded one by one and packed afterwards give another atlas than the kits'.
- **One image stays one.** Maps with the same bytes are graded once, so the meshes of an atlas still share it.
- **Refused by name:** a mesh without a material, or with a material whose base colour is not a map.

Pack Atlas, then Grade Stone, on the pieces of the limestone kit give the kit's own atlas: the same rectangles and UVs, and every pixel of all three maps. [`limestone-rocks.test.ts`](../test/blender/limestone-rocks/limestone-rocks.test.ts) builds the kit and measures that.

Bake last, pack after that, and grade the packed atlas. An object-space map holds directions in the baked mesh's own frame, so a group that turns or instances the mesh would light it wrongly. A native group refuses such an input, and `studio-lods.ts` refuses to build levels from it. Every geometry input of an operation must be connected, except Mesh 2 to Mesh 12 of Pack Atlas and Grade Stone. Bake Maps fails when more than 10 % of the surface finds no detailed mesh behind it, which means the two inputs are not the same shape in the same place.

### Dress Leaves

[Dress Leaves](../adapters/blender/mesh_operations/dress_leaves.py) puts real leaves on the plain cards of [Tree](#leaves) and [Ivy Leaves](#ivy-leaves). A tree's card is about 30 cm long, three times a leaf, so it gets a sprig: a twig with nine or ten leaves. An ivy's card gets one leaf.

```jsonc
// Tree's Leaves -> Dress Leaves -> Scatter, Instance on Points or the levels of detail
{ "schemaVersion": 1, "group": "Dress Leaves", "values": { "Leaf": 1, "Seed": 4 }, "geometry": { "Mesh": { "glb": "out/tree/leaves.glb", "sidecar": "out/tree/leaves.geometry.json" } } }
```

- **Leaf** picks the picture. Each is four different sprigs or leaves, and **Seed** deals them to the cards, some turned over.
- **Fit Cards** makes every card as wide for its length as its picture is (0.76 for a sprig, 1.08 for ivy), round its own middle, so the stalk stays on its twig. Tree's narrow cards become 2.4 times as wide and, with about 0.42 of a sprig covered, show about as much leaf as before.
- For ivy turn **Cards** on in Ivy Leaves. The leaf with ivy's own five lobes would cut the picture off.
- **Mesh** keeps its slots. The one with the most surface is the leaves and gets the material, named after its picture: base colour with the cut-out in its alpha (`MASK` at 0.5), a tangent-space normal map, roughness 0.6. Stalks stay as they are.
- The [levels of detail](#leaves-and-twigs) treat dressed leaves as leaves.

![A tree: Tree's plain cards, hornbeam and oak](../review/dress-leaves/trees.jpg)

![From arm's length: plain cards, hornbeam, oak](../review/dress-leaves/near.jpg)

![Ivy: its plain leaves, and dressed](../review/dress-leaves/ivy.jpg)

![In Worldgen, by day, at the closest level](../review/dress-leaves/worldgen.jpg)

**What it costs.** 24 of Woodland's trees flown along the same route in Worldgen (RTX 3060 Ti, High, 1920 × 1080, three flights each in turn, 2026-12-31): the median GPU time of a frame is 5.76 to 5.83 ms with hornbeam and 5.75 to 5.86 ms with plain cards. The trees stood in one row, so a dense forest, where many cut-outs lie behind each other, is not measured. An idle Blender was open on the GPU. A kind of leaf takes about 7 MB of graphics memory uncompressed.

The pictures are made by [`scripts/leaf-pictures.py`](../scripts/leaf-pictures.py) from leaf scans of [ambientCG](https://ambientcg.com) (CC0), pinned by digest, and lie beside the step in `mesh_operations/leaf_pictures`. For another kind, add its scan and its picture there and its name to `LEAF_PICTURES`.

A material step such as Set Material cannot do this: it takes solid patterns that a bake turns into maps, and leaves are not baked.

### Join Plant

[Join Plant](../adapters/blender/mesh_operations/join_plant.py) puts a plant's **Wood** and its **Leaves** into one mesh. [Tree](#tree) and ivy give the two apart, because a graph often treats them differently. Join them last, where the plant is to be placed, scattered or opened in Worldgen as one piece:

- a tree: Tree's Mesh, and Tree's Leaves or those of [Dress Leaves](#dress-leaves)
- an ivy: Climbing Stems' Mesh, and Ivy Leaves or those of Dress Leaves

Both keep their slots, UVs and pictures. Where a slot of the leaves has the name of one of the wood, as an ivy's stalks have, it is called `Climber Stem (leaves)`. The [levels of detail](#leaves-and-twigs) thin the leaves as leaves and the wood as wood, by half each.

**Pieces of a run.** The meshes Dress Leaves and Join Plant take live on whole in what they make. So they are no pieces of their own in the levels of a Studio run, unless another step takes them too: a wood that a scatter places as well stays a piece. `carriedMeshes` of `asset-tooling/operations/geometry-nodes` names them for a run's nodes, and a step says so of its inputs with `carries` in `src/mesh-operations.ts`.

## World mesh sources

Run `bun scripts/fetch-world-sources.ts` once from asset-tooling. The [sources](../THIRD_PARTY_NOTICES.md#world-mesh-sources) live under the ignored `.asset-tooling/world-sources/`. The command repairs missing or altered files. Generation is offline and checks each required file before cache lookup. Use Blender 5.3 with CPython 3.13 on Linux x86-64 for the full selection.

`listGeometryOperations` adds fifteen mesh sources to the group listing for Studio. They run through `runGeometryNodeGroup` with the same typed settings, mesh interchange, generation receipts and replay option. For example, pass `{"schemaVersion":1,"group":"French House","values":{"Floors":3}}`. These are producer operations. The CLI list includes these sources. The exported library blend contains only native groups, including Street Path and Street Sweep.

The house evaluates GenerateHouse on HouseOne, realizes instances and maps its shader slots to portable base colours. MTree generates the wood and leaf outlines. Its basic mesher supplies eight-vertex rings for placing leaves on thin branches. The landscape adapter reads the named Infinigen2 presets from pinned Python syntax as data, samples their parameter ranges with the shared seed function and calls Blender's A.N.T. Landscape operator. It fits the output to the requested dimensions. This path does not install ProcFunc, run Infinigen's scene generator or reproduce its random stream or shading. The river is a relief mesh without water simulation.

These are inspection assets. The local workflows do not produce production LODs, wind, collision descriptors or rolling releases.

### Infinigen object generators

Install uv and run `bun scripts/fetch-world-sources.ts --infinigen` to include furniture and vegetation. This syncs the [pinned environment](../adapters/blender/infinigen-requirements.txt) in `.asset-tooling/infinigen-env`. Infinigen 1.27.0 uses Python 3.11, ProcFunc 0.37.1 and bpy 4.2.0. Keeping those separate lets the main Blender continue to use its own Python and MTree wheel.

Try a direct generation in Asset Tooling with `ASSET_TOOLING_BLENDER` set to the Blender executable or the shared machine's `scripts/blender-heavy.sh`.

```sh
mkdir -p .asset-tooling/table
echo '{"schemaVersion":1,"group":"Infinigen Table","values":{"Seed":42,"Depth":1.2}}' > .asset-tooling/table/request.json
bun scripts/geometry-nodes.ts run .asset-tooling/table/request.json --out .asset-tooling/table
```

[The bridge](../adapters/blender/infinigen_mesh.py) calls the upstream dining table, dining chair, bench, sofa, basal plant and flower generators. A shared hash of Seed initializes Infinigen's own random stream. The bridge checks package versions and evaluates the returned mesh with modifiers, excluding intermediate scene objects. Positions, triangle indices and face material slots travel as numeric arrays. Blender 5 validates and grounds the mesh, maps slots to portable colours and writes the usual GLB and sidecar. The generation inputs include the bridge, requirements and intermediate mesh. The bridge runs before the Blender 5 cache lookup even on a hit. It does not export procedural shader networks, subdivision controls, UVs or animation.

### Street groups

[Street Path and Street Sweep](../adapters/blender/geometry_nodes/streets.py) are native, editable Geometry Nodes groups. The path is a quadratic Bézier with a signed midpoint offset. Sweep takes a level, untilted curve with unit radius and builds a 0.12 m road bed and two raised sidewalks. The total width is Road Width plus twice Sidewalk. Keep the centre line's radius of curvature larger than half that width. The groups do not resolve intersections, terrain grades or overlapping segments.

## Rock Field

Connect an upward-facing **Terrain** mesh and a solid **Rock** mesh in metres.
Try the A.N.T. Landscape cliff or mesa with a boulder. The field assigns turf,
soil and exposed beds by slope and height. **Cliff Angle** sets the exposure
threshold and **Bed Height** controls layer thickness. Change the terrain
source for the actual relief.

Blender's [Poisson disk distribution](https://docs.blender.org/manual/en/latest/modeling/geometry_nodes/point/distribute_points_on_faces.html)
spaces anchors on gentle ground. **Density** limits candidates per square
metre. Set it to zero for bare relief. **Seed** varies placement, weathering,
rotation and proportions. **Scale** sets the largest stone and **Burial**
sets the fraction of its bounding height below the anchor. Inspect unusual
shapes and steep surfaces for contact. The border inset is approximate and
centre spacing permits overlapping footprints. The field limits realized
stones to 500,000 source faces in total. Reduce source detail for denser fields.

## Bedded Rock

[Bedded Rock](../adapters/blender/geometry_nodes/rocks.py) sculpts a low limestone outcrop from its seed: strata that dip across the rock, fracture faces and upright joints shared by neighbouring strata, a flat top, weathering, an apron at the foot and loose stones. It takes no geometry. The rock always fits **Width**, **Depth** and **Height**, so placement stays right when **Seed** changes.

Its `Mask` point colour paints gravel, grass, moss and cavities. Chain **Bedded Rock → Simplify Mesh → Bake Rock Surface**, with Part Triangles at 16 so the stones survive. Work at a **Detail** of 0.08 while choosing a rock and bake from 0.03, as the kit does. At 0.03 an outcrop has about 750,000 points.

It is `bedded_arrays` of [`limestone_rocks.py`](../adapters/blender/limestone_rocks.py) written as fields, with two flaws fixed ([#1124](https://github.com/moritzbrantner/asset-tooling/issues/1124)): the top no longer pinches to a point in its centre, nor darkens there. The same seed gives another rock than the recipe, since the two draw different numbers. Settings of the kit's pieces:

| | Seed | Width | Depth | Height | Lean X | Lean Y | Taper |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `outcrop-1` | 5401 | 12.06 | 7.792 | 4.462 | 0.3 | -0.1 | 0.2 |
| `outcrop-2` | 5402 | 8.551 | 5.91 | 3.214 | -0.2 | 0.15 | 0.24 |
| `ledge` | 5403 | 11.973 | 5.758 | 1.836 | 0 | 0.1 | 0.16 |

It also makes small free-standing rocks. The [greyhaven-nature rocks](https://github.com/moenarch-games/kit-nature/blob/main/kits/greyhaven-nature.md#rocks) set **Apron** and **Stones** to 0, **Bury** to 0.1 and **Detail** to 0.02 ([`src/nature-rocks.ts`](../src/nature-rocks.ts)). Raise **Taper** for a rounded boulder, and **Top Slope** with **Lean X** for a wedge. Above a **Top Slope** of about 0.35 the low side of the top falls out of Collision Mesh's reach and the hull is refused. The strata dip only a little, so steeply tilted beds are out of reach.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/recipes/bedded-rock.test.ts` checks the three footprints for two seeds each, byte-equal repeats, the stones, the mask and both fixes, measured on the recipe's sculpt too.

### Which kit makes its rocks how

The rock generators on `main`, as of 2026-12-24 ([#1305](https://github.com/moritzbrantner/asset-tooling/issues/1305)). A new rock goes through the graph steps, or starts from a scan where one fits.

| Generator | What it makes | Used by |
| --- | --- | --- |
| **Bedded Rock** ([`rocks.py`](../adapters/blender/geometry_nodes/rocks.py)) and the rock steps ([`src/rock-steps.ts`](../src/rock-steps.ts)) | A bedded sculpt, simplified, baked, with levels and a hull | `limestone-rocks` (outcrops and ledge), `greyhaven-nature` (all three rocks) |
| [`rock_scan.py`](../adapters/blender/rock_scan.py) | CC0 scans fitted or scattered. A source, not a generator: it stays ([rock scans](rock-scans.md)) | `limestone-rocks` (blocks, scree), `river-stones` (beds, banks, bars) |
| `bedded_arrays` in [`limestone_rocks.py`](../adapters/blender/limestone_rocks.py) | The numpy sculpt Bedded Rock was written from | The `limestone-rocks-layered` trial surface, and the tests that hold the graph steps against it. The wolf den does not call it |
| `sculpt` in [`cliff_outcrop.py`](../adapters/blender/cliff_outcrop.py) | Tall bedded outcrops with rubble | `crag-kit` outcrops |
| `single_stone` in [`river_stones.py`](https://github.com/moenarch-games/kit-nature/blob/main/kits/recipes/river_stones.py) | Water-worn lumps on an icosphere | `river-stones` (boulders, stepping stones) |
| Blocks in [`wolf_den.py`](https://github.com/moenarch-games/mmorpg/blob/develop/kits/recipes/wolf_den.py) | Jambs, lintel and mound of the den | `wolf-den` |
| `stone` in [`greyhaven_masonry.py`](https://github.com/moenarch-games/mmorpg/blob/develop/kits/recipes/greyhaven_masonry.py) | Loose boulders beside the masonry | `greyhaven-masonry` |
| **Boulder**, **Rock Field** ([`boulders.py`](../adapters/blender/geometry_nodes/boulders.py), [`geology.py`](../adapters/blender/geometry_nodes/geology.py)) | One boulder; stones spread over a terrain | Studio graphs only. Neither has the `Mask` that Bake Rock Surface paints from |

Shared code, not generators: `cliff_outcrop.py`'s `sculpt_material` (behind Bake Rock Surface and the crag outcrops), its `collision_mesh` (behind Collision Mesh), its bake and atlas (most rock recipes), and two small clean-up steps of `limestone_rocks.py` (`drop_splinters` and `inset_uvs`: river stones, wolf den, gravestones, monuments). Limestone caves carve a volume and are not built from rocks.

## Boulder

[Boulder](../adapters/blender/geometry_nodes/boulders.py) makes one closed boulder from its **Seed**: shallow bowls that meet in broken ridges, with thin layers running round them. It always fits **Width**, **Depth** and **Height** and stands on the ground at its footprint's centre. **Detail** is the distance between points, at least a 500th of the longest side. **Bowls** at 0 leaves a rough ball, **Roughness** at 0 leaves smooth bowls.

Its oracle ([oracle parity](oracle-parity.md)) is Infinigen's own `boulder_rock_rand`, run unchanged in the [pinned environment](#infinigen-object-generators) with the pinned A.N.T. Landscape sources and without network. The older **Infinigen Boulder** source is not that generator: it reads the preset's parameters and calls A.N.T. Landscape itself. Infinigen's other five boulder presets (crystalline, abstract, flat stones, ridged, cauliflower) are different shapes that this group does not make. The boulder has one plain stone colour, the same as Terrain; Infinigen's materials are not included.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/oracles/boulder.test.ts` measures 12 boulders of the group and 36 of the oracle at the same three sizes: how the bulk lies in its box, the volume against the box and the convex hull, the roughness at four scales and the angles between nearby normals. Each limit is the distance that 99 % of random picks of 12 oracle boulders keep to its other 24. A sphere, a box and the group at Roughness 0 miss. Without the Infinigen environment this comparison is skipped, and only size, closed surface and repeatability are checked.

## Terrain

[Terrain](../adapters/blender/geometry_nodes/terrain.py) raises a patch of mountain relief from its seed: rough high ground, smooth hollows and a border that runs out level. It takes no geometry and always fits **Width**, **Depth** and **Height**. It gives one open, smooth-shaded sheet in one plain stone colour, which Rock Field takes as its Terrain.

It is heterogeneous fractal noise as Musgrave published it (Ebert et al., *Texturing and Modeling*): each octave multiplies the height so far, so detail grows with height. **Features** counts the broad hills across the shorter side, so a relief looks the same at any size. Raise it for a large patch with many hills. **Contrast**, **Roughness** and **Octaves** shape the noise. **Edge Falloff** at 0 leaves the border open. **Detail** is the distance between points, and a side has at most 1,025 of them.

The defaults are the mountain preset of the pinned [A.N.T. Landscape](#world-mesh-sources), its oracle ([oracle parity](oracle-parity.md)). No code of the add-on is used: the method is the published one, and the contrast and the border's outline were measured on its output. The preset draws a strata count, but its strata type is none, so its relief has no terraces and neither has this one.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/oracles/terrain.test.ts` runs the oracle over 16 seeds and the group over 32, at 30 m and at 120 m, and compares heights, slopes and roughness at five distances. The averages and how much the seeds differ from one another are judged as for the [Cliff](#cliff), by the same code ([`relief-measure.ts`](../test/blender/oracles/relief-measure.ts)). **The group meets all 12 limits, and no gap is listed** (2026-12-31). Drawn from 400 of the group's own sheets per size, 16 against 32 missed a limit in 2 of 100 at 30 m and in 1.5 of 100 at 120 m (200 draws each); eight against eight missed one in about 20 of 100 (400 draws each). A flat plane, a sine surface, the mesa and volcano presets, three octaves and doubled features all miss. Without `bun scripts/fetch-world-sources.ts` the two oracle tests are skipped, which is not a pass.

**Plateau** cuts the top off flat and gives a mesa-like relief, but no setting reaches the mesa or volcano preset. Mesa needs noise with cracks between cells, which [Mesa](#mesa) has, volcano a crater. The *Infinigen* landscape sources stay as they are.

## Cliff

[Cliff](../adapters/blender/geometry_nodes/cliffs.py) raises a cliff from its seed: level ground in front, a cracked rock face, and a level top behind. It takes no geometry and always fits **Width** (along the face), **Depth** (from front to back) and **Height**. It gives one open sheet in one plain stone colour, the same as Terrain's. Its facets are flat, as Infinigen makes them. **Smooth** shades it smooth.

![The Infinigen Cliff source above, the Cliff group below, four seeds each at 30 m](../review/cliff/oracle-top-group-below.jpg)

The face is half a sine wave from the front to the back. Cracked noise pushes it back and forth into blocks and gullies: the distance to the second nearest of scattered centres minus the distance to the nearest (Worley), summed over **Octaves** that are each twice as fine and half as strong. **Distortion** is how far it pushes, and 0 leaves a smooth slope. **Features** counts the broadest blocks across the width, so twice the width with twice the features carries on the same cliff. **Foot** and **Plateau** are the shares of the wave's height that are cut flat into the ground in front and the top behind. **Detail** is the distance between points, and a side has at most 1,025 of them. The sheet is a height field: it has no overhangs, and a face steeper than its points are apart is stretched.

Its oracle ([oracle parity](oracle-parity.md)) is the **Infinigen Cliff** [source](#world-mesh-sources): the parameters of Infinigen2's `landscape_cliff_rand`, run by the pinned A.N.T. Landscape. The defaults are those parameters. Infinigen is BSD-3-Clause ([notice](../licenses/infinigen-BSD-3-Clause.txt)). A.N.T. Landscape is GPL and none of its code is used: what its operator does with the parameters was measured on its output. Read back from 700 of its cliffs, its noise has the average, spread, steepness and extremes of Blender's own `mathutils.noise.turbulence` on that basis, which the Voronoi node matches.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/oracles/cliff.test.ts` runs the oracle over 16 seeds and the group over 32, at 30 m and at 120 m, and compares six measures: heights, slopes, roughness at five distances, the rise from front to back, the share of level ground and top, and where the face stands. For each measure the averages may differ by at most what two halves of the oracle's seeds differ, and the seeds must differ from one another as much as the oracle's do, within what those halves show. Both limits are scaled to the number of seeds ([`relief-measure.ts`](../test/blender/oracles/relief-measure.ts)). **The group meets all 24 limits, and no gap is listed** (2026-12-23). A flat plane, a dome, the smooth slope without cracks, the cliff turned round, Terrain, the mountain and mesa presets, no distortion, one octave and four times the features all miss, and one cliff for every seed misses every variety. Without `bun scripts/fetch-world-sources.ts` the two oracle tests are skipped, which is not a pass.

Eight seeds a side, as Terrain's test had until [#1318](https://github.com/moritzbrantner/asset-tooling/issues/1318), are too few for six measures: drawn 400 times from one and the same generator, eight against eight missed a limit about every other time, and 16 against 32 an average in 4 of 100 and a variety in 4 of 100 per size. A copy whose seeds differ half or twice as much is caught in 98 and 96 of 100. Over 6,000 seeds the group and the oracle's formula have the same heights, level ground, face and slopes, on average and from seed to seed.

Not compared: a sheet whose depth is not its width (the source is square), and settings other than the defaults.

## Mesa

[Mesa](../adapters/blender/geometry_nodes/cliffs.py) raises a mesa from its seed: a flat-topped block of rock, split by cracks and stepped at its sides, on level ground. It is in the same family as Cliff and gives the same kind of sheet: open, fitted to **Width**, **Depth** and **Height**, one plain stone colour, flat facets unless **Smooth** is on.

![The Infinigen Mesa source above, the Mesa group below, four seeds each at 30 m](../review/mesa/oracle-top-group-below.jpg)

Two noises are multiplied. The cracks are the distance to the second nearest of scattered centres minus the distance to the nearest, which is 0 on the borders between cells. Turbulence moves the place it is read at, so the borders bend: **Distortion** is how far, and 0 leaves them straight. The blocks are heterogeneous terrain as Musgrave published it, over the distance to the nearest centre, in **Octaves** that are each half as large. **Features** counts the blocks across the width. The seed varies it from three quarters to one and a half times as many, and draws that as the source does, so a seed has blocks of the same size in both. **Ground** is how high the rock stands where a crack runs, **Rise** how far the blocks rise above that: more raises more of the mesa to its flat top. **Edge Falloff** brings the border down to level ground, as Terrain's does. **Terraces** counts the notches the sides step down in, and 0 cuts none.

Its oracle ([oracle parity](oracle-parity.md)) is the **Infinigen Mesa** [source](#world-mesh-sources): the parameters of Infinigen2's `landscape_mesa_rand` ([BSD-3-Clause](../licenses/infinigen-BSD-3-Clause.txt)), run by the pinned A.N.T. Landscape. The defaults are those parameters. None of the add-on's code is used. What its operator does with them was measured on its output with its seed at 0, where its noise starts at a known place and a formula can be checked point by point:

| Step | Measured |
| --- | --- |
| The noise | A factor times Blender's own `mathutils.noise.hetero_terrain` at twice the place, exactly, for every number of octaves and every basis. |
| The factor | Half of F2 − F1: the same average (0.0987 against 0.0981) and steepness (0.543 against 0.540) over 40 stretches of noise. Where the add-on places it was not found, and does not matter to a seeded group. |
| The distortion | The factor is read at the place moved along all three axes by the distortion times a quarter of 1 + six octaves of the older Perlin turbulence. That explains the field at three distortions to within 0.001. |
| Height and offset, border, terraces, cut | In that order: half the noise plus 0.2; times 1 − smoothstep(√(\|x\|³ + \|y\|³)); less π / (20 × strata) × \|sin(2π × strata × height)\|; cut at 0 and 0.25. Each exact to within 0.00004. |

The preset's `vl_basis_type`, `hard_noise`, `amplitude` and `gain` change nothing in this kind of noise. The older Perlin noise spreads 7.5 % wider than the Noise Texture node's, which the group makes up for. The Voronoi node has the older library's distances (means 0.5204 against 0.5196 over 400,000 places).

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/oracles/mesa.test.ts` judges it as Cliff's test does, with the same seeds and the same [judgement](../test/blender/oracles/relief-measure.ts), on heights, slopes, roughness, the outline from front to back and from left to right, and the share of level ground and top. **The group meets all 24 limits, and no gap is listed** (2026-12-23). A flat plane, a dome, a table without cracks, Terrain with and without a plateau, Cliff, the mountain and cliff presets, no terraces, half the rise, half the ground, one octave and three times the features all miss, and one mesa for every seed misses every variety.

The first run missed one limit: the slopes at 30 m were 0.0934 apart, against 0.0923. The group then drew its block size from its own slot of the seed, and its 32 test seeds had drawn smaller blocks than seeds do on average (a size of 0.68 against 0.75). Since it draws the size as the source does, the slopes are 0.0084 apart. Over 1,200 seeds the group and the measured formula agree in mean height, level ground and flat top to within 0.002 of the height or the sheet. The group's slopes are 1 % steeper and its roughness between neighbouring points 2 % higher.

Not compared: a sheet whose depth is not its width, and settings other than the defaults. The finest octaves are smaller than the distance between points at the sizes tested, in the source as in the group: what they add there is grain, not shape.

## River

[River](../adapters/blender/geometry_nodes/landforms.py) raises a river valley from its seed: a course that swings along the sheet, terraced slopes on either side and a crest along each edge. It is the first group of the `landforms` family. It takes no geometry and always fits **Width** (across the valley), **Depth** (the way the river runs) and **Height** (from the course to the crests). It gives one open sheet with two material slots, *River Bank* and *River Bed*. The bed is the ground under **Bed Level**, a share of the height, in a darker gravel, and 0 leaves the banks' stone everywhere. Its facets are flat, as Infinigen makes them. **Smooth** shades it smooth.

![The Infinigen River source above, the River group below, four seeds each at 30 m](../review/river/oracle-top-group-below.jpg)

The valley is a triangle wave across the sheet: 1 on a crest, 0 on the course half way to the next crest. Turbulence is added to the wave's phase, so the course and the valley with it swing from side to side (Perlin's marble). **Meander** is how far, and 0 leaves a straight valley. Every layer of the turbulence moves the wave, so Meander roughens the slopes as well: past 2 they break up into hollows unless **Octaves** or **Bends** is lowered. **Bends** counts the broadest swings along a stretch as long as one valley is wide. **Terraces** counts the steps of a slope from the course to a crest, with nearly level treads, and 0 leaves even slopes. The seed varies it from four fifths to six fifths as many and draws that as the source does, so a seed has as many terraces in both. **Channels** puts that many valleys side by side, with a crest at the left edge: twice the width with twice the channels carries on the same valley. **Bed Width** levels the ground along the course. The source has no level bed, so it is 0 by default. **Detail** is the distance between points, and a side has at most 1,025 of them.

![A bed of 5 m; two channels on 60 m with a bed of 3 m; Meander 3 with Bends 1, two octaves and a bed of 3 m on 30 by 60 m; four terraces at Meander 0.5](../review/river/settings.jpg)

Its oracle ([oracle parity](oracle-parity.md)) is the **Infinigen River** [source](#world-mesh-sources): the parameters of Infinigen2's `landscape_river_rand` ([BSD-3-Clause](../licenses/infinigen-BSD-3-Clause.txt)), run by the pinned A.N.T. Landscape. The defaults are those parameters. Like the cliff and the mesa, the river is only a set of parameters handed to that add-on. None of the add-on's code is used. What its operator does with them was measured on its output, on its sheet of 2 by 2:

| Step | Measured |
| --- | --- |
| The wave | With the distortion at its least and no strata the height is \|x\|, from 0 on the middle line to the height at either edge, to within 0.001 of the height. Twice the noise size makes the wave twice as broad. |
| The swing | With the saw bias the height is the phase itself. The distortion moves it in exact proportion (0.25, 0.5 and 1 give 1, 2.000 and 4.000 times as much), by the distortion times a noise, in radians. Over 80 seeds that noise has the spread (0.436 against 0.423), steepness (1.81 against 1.80), roughness at three distances (0.110, 0.425, 0.778 against 0.110, 0.422, 0.768) and extremes (±1.24 against ±1.20) of Blender's own `mathutils.noise.turbulence` on its original noise at the sheet's own coordinates, at eight octaves, and likewise at one. Where the add-on places it was not found, and does not matter to a seeded group. |
| The terraces | Smooth strata turn a height h of the wave, from 0 to 1, into h + π / 20 × sin(2π × strata × h) / strata, exact to 0.00009 at 1, 1.5 and 3 strata. They count against the height setting: with an offset, (height × h + offset) / height takes h's place, exact to 0.00000002. A tread's middle keeps 1.3 % of the slope. |
| The cut | The stepped wave runs from 0 to at most 0.226. The preset's minimum of 0 and maximum of 0.5 are never reached, and its `fx_frequency` and `fx_height` change nothing without an effect. |

Blender's original noise is not the Noise Texture node's. It has the statistics of the node's at 1.35 times the height and 0.94 times the fineness: over 250 places its spread, steepness, roughness at five distances and extremes are then within 3 % at eight octaves and within 6 % at one. The group uses the node's noise set so. Run inside one Blender over 600 seeds a side, the group and the add-on then differ in the averages of all eight measures by a tenth to a third of what two halves of 16 of the add-on's seeds typically differ by.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/oracles/river.test.ts` judges it as Cliff's test does, with the same seeds and the same [judgement](../test/blender/oracles/relief-measure.ts): the oracle over 16 seeds and the group over 32, at 30 m and at 120 m. It compares eight measures: heights, slopes, roughness at five distances, the outline from left to right, and four that tell a channel by its course, which is each row's lowest point. Those are the course's height all along (a bed), the mean cross-section to either side of it (banks above the bed on both sides), where the course lies, and how far it moves sideways over four distances. **The group meets all 32 limits, and no gap is listed** (2026-12-23). The closest is the outline at 30 m, 0.027 apart against 0.033. A flat plane, a dome, a straight valley without swings and terraces, the river turned upside down and turned a quarter round, Terrain, Cliff, the mountain and canyon presets, no meander, twice the meander, no terraces, two channels, a bed six metres wide, four times the bends and one octave all miss, and one river for every seed misses every variety. Without `bun scripts/fetch-world-sources.ts` the two oracle tests are skipped, which is not a pass.

Not compared: a sheet whose depth is not its width (the source is square), and settings other than the defaults. **Channels**, **Bed Width** and **Bed Level** have no counterpart in the source and are tested on their own. The source's river is a valley, not a river with water: it has no water surface, no fall along its course and no flow, and neither has this group.

## Canyon

[Canyon](../adapters/blender/geometry_nodes/landforms.py) raises a canyon from its seed: a level rim along the left and the right edge, and between them broken ground of terraced ridges over a stepped floor. It is in the same family as River and gives the same kind of sheet: open, fitted to **Width** (from rim to rim), **Depth** (the way the canyon runs) and **Height**, flat facets unless **Smooth** is on. It has two material slots, *Canyon Wall* and *Canyon Floor*. The floor's is a lighter sand and lies where the floor shows between the ridges.

![The Infinigen Canyon source above, the Canyon group below, four seeds each at 30 m](../review/canyon/oracle-top-group-below.jpg)

The ridges are a sine wave along X whose phase a second sine moves along Y, so its crests wind along the canyon. Hard turbulence, the sum of the absolute values of **Octaves** of noise, is added to the phase and breaks the ridges up: **Distortion** is how far, and 0 leaves smooth winding ridges. The wave lies in the same place for every seed, as the source's does, so every canyon has its main ridge left of the middle. The seed moves the turbulence, and the floor's steps: every seed has its own floor (a decided difference, below). **Features** is how many times the pattern fits across the width. The floor fills the ground between the ridges: **Floor** is its lowest step and **Floor Relief** how far its steps rise above that, both as shares of the ridges' height, and a relief of 0 leaves a level floor. **Rim** is the level the two edges are brought to, and **Edge Falloff** how far the rims reach in: higher values leave narrower rims, 0 none. **Terraces** counts the steps of the ridges' height, each with a notch. The seed draws from 6 to 11 of them as the source draws them, so a seed has as many in both, and 0 cuts none. **Plateau** cuts the highest ground flat. **Detail** is the distance between points, and a side has at most 1,025 of them.

![No distortion; a level floor at 0.2; no rims; twice the features on 30 by 45 m](../review/canyon/settings.jpg)

Its oracle ([oracle parity](oracle-parity.md)) is the **Infinigen Canyon** [source](#world-mesh-sources): the parameters of Infinigen2's `landscape_canyon_rand` ([BSD-3-Clause](../licenses/infinigen-BSD-3-Clause.txt)), run by the pinned A.N.T. Landscape. The defaults are those parameters. None of the add-on's code is used. What its operator does with them was measured on its output, step by step in the order it applies them. Heights are shares of its height setting, places are on its sheet of 2 by 2:

| Step | Measured |
| --- | --- |
| The wave | 0.5 − 0.5 sin(sin(2πX + sin(2πY)) + distortion × turbulence), read through the saw bias, where the height is the phase. A turn takes the noise size along X and that times `noise_size_y` along Y, and `noise_offset_y` moves Y. Exact to 0.002 of a turn, which is the least distortion the add-on allows. |
| The turbulence | Over 60 seeds it has the mean (0.598 against 0.591), spread (0.251 against 0.241), steepness (1.54 against 1.53) and roughness at three distances of Blender's own `mathutils.noise.turbulence` with `hard` on its original noise, at the preset's sizes too. The group sums the node's noise the same way: within 1.5 % on mean, spread and steepness, 3 to 6 % rougher. |
| The floor | The effect "Flat Turb", mixed in by "Max": the ground is the higher of wave and effect, exactly. The effect is `fx_offset` plus `fx_height` times four layers. A layer lies at 0 on half of the ground, at its height on three eighths and between on the rest, with speckled edges. The heights are an eighth, an eighth, a sixteenth and a twenty-fourth, and each layer is `fx_frequency` times as fine as the one before. **It is the same for every seed.** |
| The rims | Edge falloff "X": (h − edge level) × (1 − smoothstep(\|x\| ^ (falloff / 2))) + edge level, exact to 0.00000004. |
| The terraces | Sharp strata: h − π / (10 × strata) × \|sin(π × strata × h)\|, exact, after the rims. |
| The cut | At `maximum`, last. `minimum` is never reached. |

The floor's layers are the Noise Texture node's fractal noise, times a steepness and cut at 0 and 1. Over 16 places the whole floor then has the effect's mean (0.150 against 0.154), steepness (1.87 against 1.86), roughness at five distances (within 7 %) and shares of ground at each of eight heights (within 0.012). Which of its steps lie where is the group's own, since Blender's original noise cannot be read in nodes. Run inside one Blender over 200 seeds a side, when the group's floor was still one pattern for every seed, the group and the add-on differed in the averages of heights, slopes, roughness and the outline across by a seventh to a half of what two halves of 16 of the add-on's seeds typically differ by. The lowest tenth of the ground lay 0.015 to 0.02 of the height higher in the group, which is the difference between the two floors.

**Decided difference.** The owner decided on 2026-12-24 that one difference to Infinigen stays ([oracle parity](oracle-parity.md)). It is not a gap, and the comparison runs on the group as it is:

- **A floor of its own for every seed.** The source's floor is one pattern for every seed, and until this decision the group's was too. Each of the floor's four layers is now read at a place of its noise that the seed picks, by the library's [seed function](#seeds), so the steps lie elsewhere in every canyon and are of the same kind. With that the group still meets every limit below, so nothing is left out of the comparison and no limit is the owner's. A test of its own takes turbulence and terraces away, which leaves the seed nothing else to change: three seeds then give the same sheet without a floor, and with one their floors are 0.02 to 0.03 m apart on average and up to 0.6 m on a sheet 9 m high. The same seed writes the same bytes. The ridges' wave is not part of the decision and stays where the source has it.

![Four seeds at 30 m: the Infinigen Canyon source above, the group before the decision in the middle, where the floor's steps are the same on every seed, and after it below](../review/canyon/seeds-oracle-before-after.jpg)

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/oracles/canyon.test.ts` judges it as River's test does, with the same seeds and the same [judgement](../test/blender/oracles/relief-measure.ts), on nine measures: heights, slopes, the share of level and nearly level ground (treads and floor), roughness at five distances, the outline from left to right and from front to back, the heights along the two edges (the rims), the share of every row that lies under half the height of its lower edge (ground well below the rims all along), and the roughness of the lowest quarter of the ground at three distances, which is where the floor's steps lie. **The group meets all 36 limits, and no gap is listed** (2026-12-24, with a floor of its own for every seed). The closest are how much the outline from left to right and the share of low ground in a row vary between seeds at 30 m, both at 0.47 of their limits (0.296 against 0.629 and 0.436 against 0.926). A flat plane, a dome, a smooth trough, the canyon turned upside down and turned a quarter round, Terrain, Mesa, the mountain and river presets, no distortion, no floor, a level floor, no rims, rims twice as high, no terraces, twice the features and one octave all miss, and one canyon for every seed misses every variety.

**The floor is told by its roughness** ([#1376](https://github.com/moritzbrantner/asset-tooling/issues/1376)). A canyon with no floor at all (**Floor** and **Floor Relief** at 0) missed no limit of the first eight measures: the bottom of the wave lies as low and is nearly as level, so its level ground was 0.033 apart against a limit of 0.046. What differs is how rough the low ground is. A floor of steps is 3.7 times as rough there as the smooth bottom of a wave, in the source and in the group alike. The ninth measure reads that: the group is 0.036 apart from the source at 30 m against a limit of 0.337 and 0.044 against 0.299 at 120 m, and the canyon without a floor is 1.72 apart against 0.476, 3.6 times its limit. Terrain and Mesa miss it too, at 3.14 and 9.15 against the same limit.

**Not compared:** a sheet whose depth is not its width (the source is square), and settings other than the defaults.

## Volcano

[Volcano](../adapters/blender/geometry_nodes/landforms.py) raises a volcano from its seed: a cone with a crater in its middle and a round foot on level ground, its crust split by cracks. It is the third group of the `landforms` family and gives the same kind of sheet: open, fitted to **Width**, **Depth** and **Height**, flat facets unless **Smooth** is on. It has two material slots, *Volcano Rock* and *Volcano Lava*. The lava's lies on the floors of the broadest cracks, and **Lava** is how far up their sides it reaches: 0 leaves rock everywhere.

![The Infinigen Volcano source above, the Volcano group below, four seeds each at 30 m](../review/volcano/oracle-top-group-below.jpg)

The cone is a triangle wave whose phase falls in rings from a third of a turn in the middle, the crater's floor, to 0 at the rim, and ripples on beyond it. Turbulence is added to the phase and bends the cone and its crater out of round: **Distortion** is how far, and 0 leaves a round crater. **Crater** is how wide the crater is: 1 is two fifths of the shorter side from rim to rim. A crust is added to the cone: **Crust** is how far the cracks' floors stand above the cone, and **Cracks** how deep the cracks are cut into the crust above that, both as shares of the cone's height. The cracks are three layers of lines, each layer finer than the one before by a factor the seed draws from 1.4 to 1.6, as the source draws it. Every seed has its own lines, and with them its own lava (a decided difference, below). **Crack Distortion** makes the lines ragged. **Edge Falloff** brings the border down to level ground, as Terrain's does: 2 leaves a round foot. **Octaves** are the turbulence's layers. **Detail** is the distance between points, and a side has at most 1,025 of them.

![No distortion; no cracks; a crater twice as wide; cracks twice as deep with lava at 0.6](../review/volcano/settings.jpg)

Its oracle ([oracle parity](oracle-parity.md)) is the **Infinigen Volcano** [source](#world-mesh-sources): the parameters of Infinigen2's `landscape_volcano_rand` ([BSD-3-Clause](../licenses/infinigen-BSD-3-Clause.txt)), run by the pinned A.N.T. Landscape. The defaults are those parameters. None of the add-on's code is used. What its operator does with them was measured on its output, in the order it applies them. Heights are shares of its height setting, places are on its sheet of 2 by 2:

| Step | Measured |
| --- | --- |
| The rings | The marble's shape "Ring" is the phase 2 cos(t) / (1 + 2t) with t = π² times the squared distance from the middle, in noise sizes. Exact to 0.0015 of a turn, at two noise sizes and with offsets. |
| The wave | The bias "Tri" with the sharpness "Soft inv.": 1 at whole turns, 0 half way. Exact to 0.003. Without distortion and cracks the group's cone and the add-on's have the same heights to 0.0001 of the height. |
| The turbulence | The same as the [River](#river)'s, times the distortion. The preset's `frequency`, `gain` and `vl_basis_type` change nothing in it. |
| The cracks | The effect "Cracks", mixed in by "Add": the ground is wave plus effect, exactly. The effect is `fx_offset` plus `fx_height` times three layers. A layer stands at its height on three fifths of the ground and at 0 along lines on an eighth. The heights are 5/8 of `fx_amplitude`, the same again and half of that. A further layer is the first one, `fx_frequency` times as fine about the place −`fx_loc` / 2 × `fx_size` from the middle (exact to 0.0004), so near that place the layers' lines run together. **It is the same for every seed**, with its distortion. |
| The foot | Edge falloff "X Y": h × (1 − smoothstep(√(\|x\| ^ falloff + \|y\| ^ falloff))), exact to 0.00000002. |
| Strata and cut | None: the preset draws a strata count, but its strata type is none, and its cut is never reached. |

A layer of cracks is the absolute value of the Noise Texture node's noise, times a steepness, less a width and cut at 0 and 1: lines along which the noise passes 0. Over 10 places the three layers together then have the effect's mean (0.435 against 0.436), steepness (3.46 against 3.49) and roughness at five distances (within 2.5 %). As with the [Canyon](#canyon)'s floor, which lines lie where is the group's own. Run inside one Blender over 100 seeds a side, when the group's cracks were still one pattern for every seed, the group and the add-on differed in the averages of heights, slopes, level ground and both outlines by a seventh to three quarters of what two halves of 16 of the add-on's seeds typically differ by, and in roughness by four fifths.

**Decided difference.** The owner decided on 2026-12-24 that one difference to Infinigen stays ([oracle parity](oracle-parity.md)). It is not a gap, and the comparison runs on the group as it is:

- **Lava lines of its own for every seed.** The source's cracks are one pattern for every seed, and until this decision the group's were too: the same arcs lay in the same places on every volcano, which shows in a game, where the lava in them is coloured. The cracks' noise is now read at a place the seed picks, by the library's [seed function](#seeds). All three layers are moved alike, so the finer layers still run together with the first one about the same place. With that the group still meets every limit below, so nothing is left out of the comparison and no limit is the owner's. A test of its own takes the turbulence away, which leaves the seed nothing else to change: three seeds then give the same sheet without cracks, and with them the lava lies along other lines on each, with 7 to 12 % of its triangles in common and 600 to 874 of them. The same seed writes the same bytes.

![Four seeds at 30 m: the Infinigen Volcano source above, the group before the decision in the middle, where the lava lies along the same lines on every seed, and after it below](../review/volcano/seeds-oracle-before-after.jpg)

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/oracles/volcano.test.ts` judges it as River's test does, with the same seeds and the same [judgement](../test/blender/oracles/relief-measure.ts), on seven measures: heights, slopes, the share of level and nearly level ground (the ground around the foot), roughness at five distances, the outline from left to right and from front to back, and the mean height of twelve rings around the middle (a crater, a rim, flanks that fall to the foot). **The group meets all 28 limits, and no gap is listed** (2026-12-24, with lava lines of its own for every seed). A flat plane, a dome, a smooth cone with a crater, the volcano turned upside down, Terrain, the mesa preset, no distortion, no cracks, cracks twice as deep, smooth cracks, no foot, one octave and a crater half as wide all miss, and one volcano for every seed misses every variety. One octave misses four averages at about twice their limits (heights, level ground and the two outlines). Its slopes, which were 0.069 apart against 0.052 while every seed had the same cracks, are 0.051 apart with cracks of their own, just inside.

**The thin margins are the sample, not a weak measure** ([#1377](https://github.com/moritzbrantner/asset-tooling/issues/1377)). At 30 m the heights, the level ground and the two outlines are at 0.79 to 0.86 of their limits (heights 0.0112 against 0.0130), nearer than any other landform's. The four are one fact seen four times: each reads how high the mound stands on average. The first sixteen of the source's seeds, which the test uses, stand lower than its next sixteen (27 to 42). Against those the same four are at 0.31 to 0.45 of their limits (heights 0.0060 against 0.0193), and the source's two samples are themselves 0.21 to 0.25 of a limit apart. The group stands higher than both, by 1.1 % and 0.6 % of the height, so a small real difference remains under the sample's. No limit was widened, and the test still judges against the first sixteen: a change of Blender's noise could tip one of the four over, and would then be a real miss to look into.

**What the comparison tells of the crater's width** ([#1377](https://github.com/moritzbrantner/asset-tooling/issues/1377)). A volcano whose crater is half as wide (**Crater** at 0.5) missed no average on eight seeds, which is how a wrong shape is judged when it is far off. It is not far off: the setting makes the cone and its bends half as large and leaves the heights, the foot and the cracks. Built on the group's own 32 seeds and judged by the limits the group itself keeps, it misses two: its seeds are too alike from front to back and from left to right, 1.28 and 1.42 times the limit (0.631 against 0.495 and 0.736 against 0.518), because bends half as large even out over a band of the sheet. Against the source's next sixteen seeds it misses the same two, at 1.24 and 1.48. Its averages stay at or inside their limits (level ground 1.07, roughness 0.97), so the width is told by how much seeds differ and by a margin of a third, not by an average. A measure of the crater itself was tried and tells nothing: read around each sheet's own lowest central point, the half-way rise typically lies 0.12 of half the side out (±0.03 between seeds) in the source, in the group and in the half-wide volcano alike, because turbulence bends the source's crater into a gash whose width is the turbulence's and not the ring's. The ring's width is held by the measured formula and the settings test, where the cone is checked against it point by point.

**Not compared:** a sheet whose depth is not its width (the source is square), and settings other than the defaults.

## Town House

[Town House](../adapters/blender/geometry_nodes/buildings.py) builds the outside of a timber-framed house: a stone ground floor with one door, upper floors that jetty out over it, and a gable roof that flares at the eaves. It takes no geometry. The house stands on the ground at the centre of its footprint, its front towards glTF +Z and its ridge along X. All sizes are metres. It is [its parts](#the-parts-of-a-house) wired together: twelve groups that a graph can use one by one, to change a window or leave the timbers out.

![French Houses above, Town House as it was until 2026-12-24 in the middle and as it is below: four seeds with two floors above the ground](../review/town-house/2-floors-up-oracle-before-after.jpg)

![The same with four floors above the ground](../review/town-house/4-floors-up-oracle-before-after.jpg)

![The bare shell above, with tiles, dormers, chimneys, flower boxes and stones below](../review/town-house/detail-before-above-after-below.jpg)

Every side of a floor is split into equal bays of about **Window Spacing**, counted on that floor's own width, and each bay is a blank panel, a window or the door. **Windows** and **Gable Windows** are the shares of upper bays that get one, spread evenly. They hold where the upper walls start: windows go by the metre of wall, so a floor that leans out has more of them and one that leans in fewer. A window stands halfway up its floor. **Floors** counts the ground floor. Windows and timbers scale with **Floor Height** and keep their size where a wall leans: only their places move with it. A window's frame is a ridge, its members squares set on edge. The seed picks where windows, door and braces go, the lean and the roof's height within their settings. It also makes a house less regular, as the oracle's are: most windows are about as tall as each other, a few are shorter or taller; every floor band and corner post has its own girth, up to 28 % more or less than the next; the door stands a fifth deeper or shallower in its wall from house to house; and no wall is true, its points standing a few millimetres in or out, the ground floor's stone more than the plaster above. That costs no triangles.

Five kinds of detail sit on that shell, each with a setting that also takes it away:

- **Tile Course** lays the roof in courses this far apart. Every tile's lower edge stands a little proud and strays up or down the slope. The slopes round off under the ridge, and a narrow crest of ridge tiles stands on it up to the roof's height. At 0 the roof is a plain slab with a sharp ridge.
- **Dormers** is the number of places for a dormer on each side of the roof: a gabled box with a framed window. The seed fills four in five. A low or shallow roof gets none.
- **Chimneys** is the number of stacks near the ridge, each with a cap.
- **Flower Boxes** is the share of upper windows with a box under the sill, holding three clumps of leaves or flowers.
- **Stones** is how many stones show through the ground floor's plaster to a square metre, on blank panels and under the windows.

With all five at 0 the house is the bare shell. A house with three floors has about 9,000 triangles with them and 4,800 without.

Each part has its material slot with a plain colour, and the slots arrive in the GLB. There are no UVs or textures. The house kits name their materials by substance, so a graph that swaps them in would map the slots like this:

| Slot | Part | Kit material |
| --- | --- | --- |
| Ground Wall, Wall | walls of the ground floor and above | stone, plaster |
| Trim | floor bands, posts, braces | timber |
| Frame, Door | window and door frames with glazing bars, the door leaf | wood |
| Glass | panes | glass |
| Roof, Dormer Roof | the roof slab with its tiles and ridge, the dormers' roofs | shingle |
| Chimney, Stone | the stacks, the stones in the ground floor | stone |
| Planter | flower boxes | wood |
| Leaves, Flowers | what grows in them | foliage |
| Shutter | the shutters a [Window](#the-parts-of-a-house) may have; none on Town House | wood |

Its oracle ([oracle parity](oracle-parity.md)) is the pinned [French House](#world-mesh-sources), whose arrangement and proportions it follows. None of its meshes or nodes are used. Some of its rules are written anew in the group, read from its nodes (it is MIT) and checked on its houses: a frame's members are squares set on edge, 80 mm from the middle to a corner; each beam along a floor's edges draws its own radius from 45 to 80 mm; a window stands halfway up its floor; windows go by the metre of wall and keep their size on a floor that leans (over 24 of its four-floor houses the number of windows follows the lean, r = 0.78, and a window is 0.48 to 0.52 m or 1.14 to 1.20 m wide on every floor); its eaves hang 0.03 to 0.24 m under the top floor line whatever the pitch; and its slopes round off under a crest of ridge tiles 0.07 m wide. For a house like the oracle's, set Window Spacing 1.55, Jetty 0.17, Lean 0.08, Roof Height 2.26, Roof Variation 0.11, Overhang 0.55, Reveal 0.08, with Width 5.86, Depth 2.8, Ground Height 2.55 and Floor Height 1.7. Its glass lies 20 mm before the wall, which that Reveal gives. Its timbers stand as far out on a low floor as on a high one, while this group's grow with Floor Height: at another floor height, set Relief to 1.7 divided by it. The oracle's own Floors leaves out the ground floor.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/oracles/town-house.test.ts` runs both over eight seeds each with one, two, three and four floors above the ground floor. It compares openings per metre, their sizes and share of the facade, floor and roof heights, the roof's outline, relief and triangles per square metre. The averages may differ by at most what two halves of the oracle's own seeds differ (divided by √2, since a half has half the seeds), and the seeds must vary as much as those halves do. Every house of ours gets the width, depth and floor heights measured on the oracle's house of the same seed, and the Relief that follows from that floor height. The heights therefore show that the settings are obeyed and that the roof is as tall, not that the seed varies floors as the oracle does. A plain box, a house without openings, shifted floors, a steep roof and missing timbers all miss. A third test holds the relief to the same limits on two more sets of eight seeds per size, 3001 to 3308 and 4001 to 4308, which were first run when the group was done ([#1283](https://github.com/moritzbrantner/asset-tooling/issues/1283)). It prints their other numbers without judging them: eight seeds of a right copy miss an average in about one of five comparisons, so 76 numbers a set would not all hold by chance alone. Without `bun scripts/fetch-world-sources.ts` those three tests are skipped, which is not a pass.

The relief is the facade's distance to its wall as 20 quantiles: the walls' few millimetres, the glass, and the timbers from braces to frames. Flower boxes are not part of it. The measure looks through whatever hangs more than 0.15 m before a side's wall, and reads where that wall stands from the wall's own surfaces: read from all surfaces, as it was at first, a row that mostly showed a flower box took the box for the wall, and the oracle's boxes, which are of its timbers' material, came into its relief (0.3 to 2.5 % of a four-floor house's cells, 0.22 to 0.34 m out).

It does not meet every limit yet, so graphs keep the French House:

- On the test's own seeds 75 of the 76 numbers are within their limits. The windows per metre of wall of the houses with three floors above the ground differ 1.5 % less from one another than the least the oracle's do, 0.0540 against at least 0.0548 ([#1413](https://github.com/moritzbrantner/asset-tooling/issues/1413)). The roofs' outline, which was the gap before, is within its limit since the ridge is the oracle's: 0.0102 against at most 0.0122 at two floors (#1288).
- On the seeds it was not shaped with, 22 of the 24 relief numbers are within their limits. One of the two sets of houses with four floors differs less from one another than the least the oracle's do (0.00064 against at least 0.00078), and one average at one floor is 1 % over (0.00363 against at most 0.00360) ([#1283](https://github.com/moritzbrantner/asset-tooling/issues/1283)). Before, the group missed the same number in both of the sets that issue tried.

The gaps in how much houses differ come from one difference. The group spreads a floor's windows evenly along a side, and French Houses gives every window place its own chance and then thins them out. Its houses therefore differ more in how much window and frame they carry, at every number of floors.

**Not included:** interiors, brackets under the jetty and boarded gables. The dormers have gable roofs where the oracle's are arched, the plants are blocks, and tiles, stones and boxes are fewer and plainer than the oracle's. The footprint is a rectangle, while the oracle's is slightly askew. Openings sit in the middle of their bay. Windows are spread evenly along a side and are nearly all as tall, where the oracle's fall by chance and are 0.66 to 0.94 m tall.

### The parts of a house

A house is built by part groups, each a node that does one thing. Town House is those groups wired together inside Blender, so there is one source: what a graph of the parts builds and what the one group builds are the same nodes.

![The house as a graph of its parts in ProcGen Studio's editor](../review/town-house/parts-graph.jpg)

| Group | Settings | Reads | Hands on |
| --- | --- | --- | --- |
| **House Plan** | Seed, Width, Depth, Ground Height, Floor Height, Window Spacing, Jetty, Lean, Floors | | **Bays** [points]: every bay of every wall. **Eaves** [curve]: the line the roof sits on. **Outline** [curve]: every bay's rectangle on its wall, to look at; no part reads it. It builds no mesh. |
| **Door** | Width and Height (shares of its floor's height), Relief | Bays | **Mesh**: the door in the bay the seed picks, behind the wall, with its frame. **Bays**, the door's own marked as taken. |
| **Window** | Width, Height, Panes Across, Panes Down, Frame, Bar (metres), Relief, Reveal, Sill, Shutters | | **Mesh**: one window, upright at the origin. |
| **Windows** | Windows, Gable Windows, Wide Windows (shares) | Bays, Gable Bays, Window, Wide Window, Gable Window | **Mesh**: the window in every bay it picks, made the size of each opening. **Bays**, those marked as taken. **Sills** [points]: where the windows are. |
| **Walls** | | Bays | **Mesh**: a panel for every bay, cut round the opening where the bay was taken, and the jetty's underside. |
| **Timber Frame** | Relief | Bays | **Mesh**: floor bands, posts and braces. |
| **Wall Stones** | Stones | Bays | **Mesh**: stones in the ground floor's blank wall. |
| **Flower Boxes** | Flower Boxes | Sills | **Mesh**: boxes under upper windows. |
| **Roof** | Roof Height, Roof Variation, Roof Flare, Overhang, Tile Course, Dormers, Chimneys | Eaves | **Mesh**: slab, tiles, ridge, and the gables and walls that close it. **Gable Bays** [points]: the opening it left in each gable. **Dormer Places**, **Chimney Places** [points]. |
| **Dormers** | | Places | **Mesh**: a dormer at four in five of the places. |
| **Chimneys** | | Places | **Mesh**: a stack with a cap at every place. |
| **Join Parts** | | Part 1 to Part 10 | **Mesh**: the house, one slot per material name, flat faces, no working fields. |

![The walls; with the door and the windows; with timbers, stones and flower boxes; and the roof with its dormers and chimney](../review/town-house/parts-in-3d.jpg)

![House Plan on its own in the viewer: the outline of every bay, and the eaves](../review/town-house/parts-plan-in-viewer.jpg)

![The one Town House group, the graph of its parts, and the same graph with other Windows, from the corner and from the front: more panes, a thinner frame, a sill board and shutters](../review/town-house/parts-one-group-graph-other-windows.jpg)

- **Why the walls come after the windows.** A wall has to be left open where a door or a window goes, and a door stands behind it. Which bays those are is only known once Door and Windows have picked. So House Plan hands on bays and no mesh; Door and Windows each take bays, mark them and hand the rest on; Walls, Timber Frame and Wall Stones read the bays after both.
- **Why the roof has the gables.** A gable's outline is the roof's, so the roof closes itself: any roof on the same eaves brings gables that fit it. It leaves an opening in each where it has room, and hands that on as a bay for Windows to fill.
- **To change the windows,** change a Window node or feed another one into Windows. A window keeps its Width, less in a narrow bay, and its Height but for the few the seed makes shorter or taller. Frame and bars keep their width whatever the size: only the panes take up the rest. Town House gives its three windows the sizes of its floor height: Width 0.30 of it (a wide one 0.67), Height 0.455, Frame 0.094, Bar 0.034, with two panes by three, four by three in a wide window and two by two under a gable. Sill and Shutters are a Window's own and off in Town House. A shutter is half as wide as the glass, and Windows narrows the glass until the window has room in its bay with both shutters, clear of the posts; a gable's window hangs none, since the roof ends right beside it. So a wide window with shutters is only wide where **Window Spacing** leaves it a wide bay.
- **The seed is the plan's.** House Plan hands its Seed on with the bays and the eaves, and every part draws from it. A part has no seed of its own.
- **Material slots.** Each part paints its faces. A material read from a file is the one that another input or the family already has, where the name and the look are the same, so meshes join slot by slot, in Join Parts and in any other join. Join Parts also fixes the order: the joined house has one slot per name, in the order of the list in its description, whatever the parts were. A part with a material of one of those names and another look keeps it, in a slot of its own.
- **The graph** is ProcGen Studio's `projects/geometry/house.workflow.json`. `BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/recipes/town-house-parts.test.ts` runs the parts one by one through files for four houses of one to four floors and compares the joined mesh with Town House's for the same settings: the same triangles in every slot, the slots in the same order, no place apart at all (the limit is a thousandth of a millimetre). No triangle on either side has two corners at one place. Walls that are handed the bays without `house_open`, and timbers without `house_jetty`, build another house, and the comparison says which slot differs. Another Window with a sill board, fed into the same Windows node, changes the frames and nothing else. On two houses with shutters on every window no shutter on the upper walls reaches past a corner, lies through a timber or hangs in a gable.
- **Time.** A run builds the node trees of its own group and of what that is made of: a part only its own, Town House every part. Blender takes longer for every node the more nodes a tree already has, so twelve trees are quicker to build than one. On a shared 16-core machine at load 21 to 27 (2026-12-25, three rounds, one after the other in turn), Town House as the one tree of 2,181 nodes it was took 43.4, 48.3 and 47.5 s to build, and the family of parts 4.29, 4.45 and 4.52 s:

  | Tree | Seconds | Nodes |
  | --- | --- | --- |
  | The three groups the parts share (the mapping onto a wall, an opening, the roof's surface) | 0.49 | 287 |
  | House Plan | 1.05 | 374 |
  | Door | 0.05 | 77 |
  | Window | 0.11 | 109 |
  | Windows | 0.46 | 219 |
  | Walls | 0.22 | 178 |
  | Timber Frame | 0.46 | 241 |
  | Wall Stones | 0.06 | 103 |
  | Flower Boxes | 0.08 | 98 |
  | Roof | 1.30 | 386 |
  | Dormers | 0.11 | 119 |
  | Chimneys | 0.01 | 44 |
  | Join Parts | 0.06 | 82 |
  | Town House, the parts wired together | 0.01 | 22 |

  In a graph every node that runs builds its own part, and the three shared groups with it. After a change, only the changed node and those that read it run again: another Window reruns Window, Windows and Join Parts.

### Between the parts of a building

What travels between parts is geometry with named fields, through the [files](#geometry-interchange) a graph passes from node to node. A part of another style reads and writes the same fields: a sash window is a mesh with `window_fit` and `window_size` and goes into the same Windows node; a slate roof reads the same eaves; a terrace's plan hands on bays on its own wall lines. A field that is missing reads as 0, so a plan without a jetty or a lean leaves those out.

Every part lays its pieces out flat on their wall, as (u, v, d): metres along it, metres up, and metres before it. A point then stands in the world at

```text
off   = house_upper · (house_jetty + house_lean · (min(v, house_eave) − house_ground))
place = house_origin + house_along · (u + clamp(hold / house_half, −1, 1) · off) + out · (off + d) + up · v
```

where `out` is `house_along` turned a quarter to the right. `hold` is the point's own u for what stretches with a wall that leans (walls, bands), and for what keeps its size (an opening with its frame, a post, a flower box) the one place it is held at.

**A bay** is a point of a point cloud, at the middle of its foot. All fields are floats on the points unless a vector is named.

| Field | Meaning |
| --- | --- |
| `house_origin`, `house_along` (vectors) | Its wall's line on the ground: a place on it, where u is 0, and its direction, left to right seen from outside. |
| `house_half` | Half the wall's length on the ground. |
| `house_upper`, `house_jetty`, `house_lean`, `house_ground`, `house_eave` | Whether the bay is on a wall that stands out; by how many metres at `house_ground`; how many more for every metre of height; and the heights between which the wall leans. |
| `house_side`, `house_floor`, `house_bay`, `house_bays` | Which wall (0 the front, then a quarter turn each), which floor (0 the ground floor), which place along the wall, and how many bays that floor has on that wall. They number what the seed draws for the bay. |
| `house_left`, `house_wide`, `house_low`, `house_high` | The bay's rectangle on its wall laid flat: u of its left edge, its width, v of its foot, its height. |
| `house_room`, `house_headroom` | The width and the height an opening with its frame may take: clear of the posts at the bay's ends and of the band over it. |
| `house_metres` | How much wall the bay stands for against a bay at the foot of the upper walls: windows go by the metre of wall. |
| `house_seed`, `house_storey` | The plan's seed, and the floor height that members are sized by. |
| `house_open`, `house_door` | 1 once a part has taken the bay for an opening, and whether that is the door. Walls leaves a taken bay open. |
| `house_pane`, `house_sill`, `house_head`, `house_frame` | The opening: its width round the bay's middle, v of its sill and its head above the bay's foot, and the width of the frame round it. |
| `house_broad`, `house_attic` | Whether the window is a wide one, and whether the bay is a gable's opening, which widens with its wall. |

**The eaves** are one closed curve of four points, the corners of the walls' top, with `house_foot` (vector: the corner of the ground plan under it), `house_seed` and `house_storey`. A roof's ridge runs along X.

**A place on a roof** is a point on its surface with `house_seed` and `house_storey`. A dormer's place is the foot of its front, with `house_along` (vector, as a wall's), `house_run` (metres level to the ridge) and `house_rise` (metres of roof above it). A chimney's has `house_ridge`, the ridge's height.

**A window** is a mesh, upright, its glass towards −Y and the middle of its sill at the origin, with

| Field | On | Meaning |
| --- | --- | --- |
| `window_size` (vector) | faces | The glass it was made for, width and height, and the width of its frame. |
| `window_fit` (vector) | corners | The shares of the opening's width and height that the corner moves with. In an opening of another size the corner stands at its share of that opening, as far off it as it stood off its share in the window as made. A frame's corner has 0 or 1, a bar's the share it stands at, a shutter's left edge −0.5. What has a share under 0 or over 1 hangs beside the window: Windows gives it room, and leaves the whole piece out in a gable. |

Working fields are named `house_*`, and a part takes them off the meshes it hands on. To add a part, write a function in the family module that makes a `Part`, declares its sockets and builds between `start()` and `handed_on()`, and name it in `PARTS` and `GROUPS`; a part of another family copies the fields above, not the module.

## Victorian Terrace

[Victorian Terrace](../adapters/blender/geometry_nodes/victorian.py) builds the outside of a row of British terraced houses in brick, of the kind built street after street between about 1870 and 1900: a door and a canted bay window at the front, sash windows, a slate roof with its ridge along the street, chimney stacks on the party walls, front steps and a small walled front area. It takes no geometry. The row stands on the pavement, centred on its main walls' footprint, its front towards glTF +Z and the street along X. All sizes are metres.

**This is a first version. The owner has not yet seen or approved its look.** No game uses it yet, so there is no game camera to match ([style references](style-references/README.md) has none for it): the pictures are standalone renders at the Town House's level of detail.

![One house from the street](../review/victorian-terrace/three-quarter.jpg)

![The front straight on, and the back](../review/victorian-terrace/front-and-back.jpg)

![The bay window, the door and the front area](../review/victorian-terrace/close.jpg)

![A row of six from one group: Houses 6, both ends, Bay Window 2, Ornament 2, Variety 0.7, Seed 7](../review/victorian-terrace/row.jpg)

![The same row straight on](../review/victorian-terrace/row-front.jpg)

The bricks in these pictures are drawn by the review's own shader on the group's UVs. The group gives every slot a plain colour, as Town House does, and a UV map in metres for a consumer's textures.

| Setting | Default | |
| --- | --- | --- |
| **Seed** | 42 | The colour of every front door and, with Variety, which pairs of houses differ. |
| **Houses** | 1 | Houses in the row, 1 to 24. |
| **Frontage** | 4.88 (16 ft) | Street taken by one house, from party wall to party wall. |
| **Depth** | 7.92 (26 ft) | From the front wall to the back wall. The ridge is over its middle. |
| **Floors** | 2 | Two or three storeys under the roof. |
| **Storey Height** | 3.05 | From the ground floor to the floor above. Upper storeys are 0.93 of it. |
| **Steps** | 2 | Steps up to the front door; the ground floor is that many risers of 165 mm above the pavement. |
| **Bay Window** | 1 | 0 none, 1 on the ground floor, 2 through two storeys. One of the [window settings](#windows). |
| **Door On Right** | off | Which side the first house's door is on, seen from the street. |
| **Ornament** | 1 | 0: plain stone lintels and sills. 1: lintels that stand out, with keystones, a string course at the first floor, and stone pilasters beside the front door. 2: also a corbelled course with dentils under the eaves and a cornice on the bay. 3: also a hood on brackets over the door. |
| **Window Width**, **Window Height**, **Sill Height**, **Panes Across**, **Panes Up**, **Arched Heads** | | See [Windows](#windows). |
| **Roof Pitch** | 30° | Degrees the roof rises from the eaves. |
| **Slate Course** | 0.203 (8 in) | Slope shown by one course of slates. 0 leaves a plain slab. |
| **Chimney Height** | 0.9 | The stacks over the ridge, without their pots. 0 leaves them out. |
| **Front Area** | 1.8 (6 ft) | Between the front wall and the pavement, with a low wall, gate piers and half of each neighbour's wall. Under 0.9 the house stands on the pavement and keeps only its steps. |
| **Left End**, **Right End** | off | Whether the row ends there with a gable wall in brick and a verge. Off leaves a flat party wall, in its own slot, for the next piece. |
| **Variety** | 0 | How far pairs of houses differ. See below. |

### Windows

Seven settings shape the windows. Each does one thing, and each is cut down where the house has no room for it, so no value builds a window through a floor or a party wall.

![The default house; Window Width 0.95 and Window Height 2.1; Arched Heads with Panes Across 3 and Panes Up 2](../review/victorian-terrace/windows.jpg)

| Setting | Default | Limits | |
| --- | --- | --- | --- |
| **Window Width** | 1.22 (4 ft) | 0.6 to 1.8 | The opening of a room's sash window, in the brick. The window over the door is two thirds of it, and a bay's front is one window and its two piers wide. Cut down to the room's wall less 0.7 m. |
| **Window Height** | 1.83 (6 ft) | 1 to 2.4 | From sill to head on the ground floor. Upper windows are 0.88 of it. Cut down to leave 0.33 m of wall, a lintel's worth, under the floor above. |
| **Sill Height** | 0.76 (2 ft 6 in) | 0.3 to 1.2 | From a floor up to the sills of its windows. |
| **Panes Across** | 2 | 1 to 4 | Panes side by side in each sash, with a glazing bar between two. 1 is one pane over one, 2 the Victorian two over two. A sash under 0.7 m wide, such as a bay's sides, keeps one. |
| **Panes Up** | 1 | 1 to 3 | Rows of panes in each sash. Panes Across 3 with Panes Up 2 is the older six over six. |
| **Arched Heads** | off | | An arch of brick over the windows and doors of the flat walls, in the slot Arch Brick, where a stone lintel was. The arch rises an eighth of the opening's width and fills the opening's upper corners back to the frame; the frame behind it stays square. A bay keeps its band of stone. |
| **Bay Window** | 1 | 0 to 2 | No bay, a bay on the ground floor, or one through two storeys. |

A door's head stays level with the ground-floor windows' heads, but never lower than its leaf and a fanlight need. With Ornament 1 and more a keystone sits in a lintel and in an arch alike.

### A row

**Houses** builds the whole row as one mesh, and that is how a street should be made: the walls, the roof, the eaves and the ridge then run through, with no wall between two houses built twice. Neighbours are mirror images, as terraces were built: doors stand in pairs, and the rooms beside them back on to each other, so their fireplaces share a stack on the party wall. Each house builds its own half of that stack, with a pot for each of its fireplaces (one in the front room and one in the back room on every floor). A lone house therefore has a stack one flue wide, flush with its party wall. A stack stands on the roof astride the ridge, its underside following both slopes, so no part of it lies in the plane of the wall below. A downpipe stands on every second party line, between two doors: the house with its door on the left has it.

Rows also meet when they are placed: two groups set a whole number of frontages apart, the second with **Door On Right** switched as the count requires, touch on one plane, and their half stacks make one. The test places two single houses and finds every part of the group's own row of two in the same place.

A real street keeps its eaves, floor heights and spacing, and varies what its builders varied, usually a pair or a short run at a time. With **Variety** the seed gives some pairs a smaller bay or none, plainer or richer ornament, or single panes where the street has glazing bars (two over two where it has none). Floors, eaves, ridge, stacks and spacing stay. Front doors take one of four colours from the seed at any Variety.

### Parts, slots and UVs

A wall is made of panels, a blank one or one with an opening, as Town House's are. The group is nevertheless a family of its own, `victorian`, and not a second group of `buildings`: a run builds every group of its family, and when this was written the Town House's tree took three times as long to build as a terrace's, so each would have slowed the other ([#1449](https://github.com/moritzbrantner/asset-tooling/issues/1449)). Every opening is set back in the brick, and what stands in it is built part by part from a list written as a table: a sash window is its box, the upper sash before the lower one with its horns, both meeting rails, the glazing bars, two panes, a stone sill and a lintel. A door is its frame, a fanlight over a bar, a four-panel leaf with a knob and a letter plate, the stone over it and the steps.

| Slot | Part |
| --- | --- |
| Brick | walls, bay, chimney stacks, the corbelled course, the front area's walls and piers |
| Party Wall | an end wall that is not a gable end: the face the next piece meets |
| Arch Brick | the arches over openings, with Arched Heads |
| Dressings | stone: sills, lintels, keystones, string course, the bay's bands and cornice, hood, steps, copings |
| Slate | the roof, its ridge tiles and the bay's roof |
| Paintwork | sash boxes and sashes, door frames, the back door |
| Sash Glass | panes and fanlights |
| Interior | the dark far side of every opening, behind the glass |
| Chimney Pots | the pots |
| Ironwork | gutters, downpipes, door knobs and letter plates |
| Door Green, Door Red, Door Blue, Door Black | a front door's leaf |

The mesh lists all slots whether a part uses them or not, after the one empty slot every library mesh has; the GLB has a primitive for each slot with faces. The UV map `UVMap` is in metres on every face: U runs level along the face and V up it, up the slope on a roof. A brick texture drawn four courses to a foot therefore has level courses all round, and reveals, sills, lintels and stacks are whole bricks and courses. U starts again on every wall, so bricks do not turn a corner in bond.

The mesh is closed: no face is missing where a neighbour is, at the back or underneath, and every part is a closed solid. One house with the defaults has 3,364 triangles (Town House: 12,800), a rich one with three floors and a two-storey bay about 4,500, and the row of six in the pictures 19,996. An arch adds 68 to an opening. No triangle is without area.

### Sizes and their sources

No outside tool builds such a house, so there is no [oracle](oracle-parity.md). Looked at, and why not used:

- [Building Tools](https://github.com/ranjian0/building_tools) (MIT) is the one open building generator for Blender with a licence that would allow a port. It works on faces picked by hand in edit mode, and has no sash window, canted bay, chimney stack or slate courses to port or to compare with.
- Infinigen (BSD-3-Clause, pinned [here](#world-mesh-sources)) has a window generator for rooms: a frame with panes, shutters and curtains. It has no sash, and no house fronts.
- French Houses, the Town House's oracle, builds timber-framed houses.
- Buildify, Procedural Building Generator 2 and the other Geometry Nodes building libraries on sale forbid passing on their node groups. Archipack, Sverchok and blosm are GPL, which this repository does not copy or translate.
- Free models: none of a British terrace under CC0 was found. Those on CGTrader, Sketchfab and Fab carry royalty-free or attribution licences, which do not allow a measured copy to be passed on as ours.

The group is therefore built from published measurements. Each is a named constant in the module, with its source beside it:

| What | Size | Source |
| --- | --- | --- |
| Frontage and depth | 16 by 26 ft | Forest of Dean District Council, *Residential design guide for alterations and extensions*: the Victorian terraced form "normally has a quite narrow frontage - about 5 metres (16 feet) but is relatively deep about 8 metres (26 feet)". London's common house was a rod wide, 16 ft 6 in (S. E. Rasmussen, *London: The Unique City*, as quoted by The Great Wen, "A common little London house"). |
| Front area | 6 ft | Wikipedia, "Byelaw terraced house": a small front garden 6 ft deep. |
| Brick, with its joint | 9 × 4½ × 3 in | Wikipedia, "Brick": the imperial brick. |
| Sash window, width | 4 ft, the default of Window Width | Wikipedia, "Sash window": standard units about 4 ft wide in late Victorian houses. |
| Sash members | stiles 50, top rail 60, bottom rail 90, meeting rails 35, sash 49 thick, bars 20, box 155 deep (mm) | London Borough of Camden, a sash window specification among its planning records. |
| Horns | 70 mm | London Borough of Haringey, window specification: "short Victorian horn". |
| Box behind the brick | half a brick, 4½ in | London's Building Acts of 1709 (frames four inches back) and 1774 (boxes behind the masonry), followed across England: Hull City Council, *The conservation and renewal of timber windows*. |
| Bay | sides at 45° to the wall | Wikipedia, "Bay window": inside corners of 90, 135 and 150 degrees are usual. |
| Slate course | 8 in | H. Fidler, *Notes on Building Construction*: Countess slates, 20 × 10 in, with a 3 in lap, show 8 in nailed at the head and 8½ in nailed near the centre. |
| Roof pitch | 30°, at least 20° | The same guide: "the roof pitch is about 30 degrees". Natural slate is laid from 20° (BS 5534, as slate quarries quote it). |
| Flues | a brick square, half a brick between | R. Taylor, "Chimneys and Flues", *The Building Conservation Directory*, 1999: "the usual dimension for a brick flue came to be just 9 x 9 in", the wall between flues "usually 4½ in". One flue for every fireplace. |

By eye, with no source found: storey heights (the sources give rooms from 2.4 to 3.6 m high), the default heights of sills and windows (2 ft 6 in and 6 ft), how far an arch rises (an eighth of its span), the door (2 ft 9 in by 6 ft 8 in) and its four panels, how far the bay stands out (0.6 m), every stone dressing, the eaves, pots, steps and the front area's wall. Only facts and sizes were taken from these sources, no drawings or text.

### Tests

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/victorian/victorian-terrace.test.ts` builds the group and reads its GLBs:

- **Listed, and from its seed.** The settings above, the slots, and a default house of the size, floors, bay, door side, pots and ornament its settings name.
- **Every setting changes what it names and leaves the rest.** Twenty settings are changed in nine houses: settings share a house where no two of them may change the same slot, or where each has a measure of its own. In every house the slots that may change all do, every other slot keeps each of its triangles, and a measure of what each setting names is at the value set. Door On Right gives the mirror image, corner for corner in every slot, but for the downpipe.
- **Same seed, same bytes.** A street of six built twice, once past the cache, has one SHA-256, and another seed another. Without Variety the seed changes the door slots and nothing else.
- **Closed.** Of 600 lines through a row, none leaves it more often than it enters it, in seven rows: one house, a street of six, three floors up four steps, rich ornament, a gable end, a plain slab without stacks, and arched heads. With one triangle of an end wall taken out, or the wall turned inside out, some do. No triangle is without area.
- **UVs in metres.** Every edge of every triangle is as long in the UV map as on the house, and on a wall V is the height.
- **A row.** Two houses placed side by side meet on one plane with one outline, both halves of their stack on the party line, and the group's row of two has every part of theirs in the same place. A street of six with Variety keeps one eaves line and one ridge, its stacks on every second party wall and its doors in pairs.
- **Sizes.** The default house and the varied street are within the ranges the sources give: frontage, depth, storey, pitch, window width and height to width, glass behind the wall's face, slate course, flue spacing and pots to a floor. A house 7.5 m wide and 5.5 m deep under a 55° roof with 0.45 m courses misses each.

**Not included:** interiors, a back addition, a basement or area steps, railings, a porch, a frame shaped to its arch (behind an arch the sash and the fanlight stay square), a gable over the bay (a two-storey bay ends in its own hipped roof, which runs into the eaves, [#1438](https://github.com/moritzbrantner/asset-tooling/issues/1438)), brick and slate materials ([#1439](https://github.com/moritzbrantner/asset-tooling/issues/1439)), stucco, parapets between the houses, curtains, and any bond other than what the consumer's texture draws. The corbelled course, the string course and the gutters stop at each pair with another ornament. Every house of a row has the same floors and frontage. Smaller defects are listed in [#1440](https://github.com/moritzbrantner/asset-tooling/issues/1440).

## Tree

[Tree](../adapters/blender/geometry_nodes/trees.py) grows a tree from its **Seed**, as wood and as leaves. The wood: a trunk that narrows fast above its foot, branches at even distances, each turned by the golden angle from the one before, and twigs on the branches. It takes no geometry and stands at the origin. It is the tree for Studio graphs; the tree kits grow with MTree ([Trees](trees.md)).

- **Levels** counts the branching: 0 is a bare trunk, 1 adds branches, 2 twigs. **Base**, **Density**, **Branch Length** and **Angle** place the branches, **Twig Density** and **Twig Length** every level after them. A level has at most 20,000 limbs.
- Every limb is a row of rings whose direction wanders a little at each ring (**Bend**) and turns upwards (**Upward Pull**), so it bends along itself. A branch starts 0.385 times as thick as the ring of its parent it grows on and narrows evenly to a twentieth of that, which is Modular Tree's end radius. **Breaks** says how often a limb is broken off, per metre.
- **Forks** says how often a branch splits in two, per metre. A twig splits about a third as often. See [Forks](#forks).
- **Mesh** is the wood, with the limbs joined into one surface. It has one material slot, **Bark**, with a plain brown, and the UV map `UVMap`. The point attribute `level` (0 for the trunk) travels in the GLB.
- **Joints** says how far a limb grows out of the one it sits on. Above 0, Tree makes the joints the way Modular Tree does, whose mesher (MIT) is ported here: it leaves out the parent's faces under the limb, makes the limb's first ring of that hole's rim, and smooths the whole tree in four passes, each drawing a point towards the middle of its neighbours. 1 smooths in full, less smooths less. Every ring starts wider by what the smoothing takes, so a limb ends as thick as it is set. A hole is about **Detail** tall, which on a trunk with closer rings is two or three of them, and a limb has as many sides as its hole's rim has points: with 16 **Sides** on the trunk, branches get 8 to 12 and twigs 6 to 8. A whole tree has about as many triangles as with plain tubes.
- Some limbs stay plain tubes that start inside their parent: forks, a limb at its parent's first ring, one whose hole would overlap an earlier limb's, and limbs on wood thinner than 2 mm. A level with more than eight limbs to the height of one hole gets no joints at all. At **Joints** 0 every limb is such a tube and shares no vertices with another.
- **Foliage** is a point cloud on the bark of the last level's limbs and of every limb thinner than **Foliage Radius**, **Foliage Density** points per metre, from each limb's foot on. `surface_normal` is where a leaf points, 50° off the limb, `direction` where the limb goes and `radius` the limb's. `away` is which way the parent's bark looks at a limb's foot, and zero at every other point. Connect it to **Instance on Points** with Align to Normal and a leaf of your own whose +Z is its tip.
- **Leaves** is a mesh of leaf cards on those points, with the one slot **Leaf** and the UV map `UVMap`. See [Leaves](#leaves).

![Modular Tree above, Tree below](../review/tree/oracle-top-group-bottom.jpg)

[Leaves and twigs](#leaves-and-twigs) says how its levels of detail are made.

![Plain tubes left, joined limbs in the middle, Modular Tree right](../review/tree/joints-plain-joined-oracle.jpg)

![The faces of a joint: the hole's rim on the trunk, the ring on the bark, and the branch](../review/tree/joint-wire.jpg)

### Forks

A fork is made the way Modular Tree splits a limb. Its BranchFunction (MIT, the same licence as the joints) is ported here:

- Every ring of a limb that another ring grows from may split, with the chance of **Forks** times the distance between rings. A twig's chance is 0.36 of a branch's: the MTree source sets 0.22 a metre for branches, which is what **Forks** is when nothing is set, and 0.08 for twigs.
- The fork starts somewhere between that ring and the next. It is as long as the limb has left from the next ring on, so it reaches no farther than its limb would.
- It is 0.9 times as thick as the ring it leaves. From its second ring on it is 0.9 times as thick as the limb is that far along, so both narrow to the same share of where they started. Where the limb has narrowed below that by the place the fork starts, the fork starts thinner, with its end inside the limb.
- Its direction is halfway between the limb's and a random one across the limb. Half of what that one rises or falls in the limb's own upright plane is taken out, so a fork leaves mostly sideways, at any angle up to about 60°.
- A fork may fork again, three times at most, where Modular Tree sets no limit. It has twigs like any limb, from 0.18 of its own length on.
- A limb is broken as Modular Tree breaks it: at any ring, the first included, with the chance of **Breaks** times the distance between rings. The stretch before the break has no twigs, as the last stretch of the trunk has none.

A fork stays a plain tube that starts on its limb's axis. A fork on a limb's first stretch starts outside the limb's parent, measured from the bark as Modular Tree's mesher measures a limb.

Not ported: Modular Tree bends every limb under its weight after each step, where Tree has **Bend** and **Upward Pull**. Its split at a limb's last ring is a fork a fraction of a millimetre long, with no wood to see, which Tree does not make. The MTree source puts eight leaves on each of those.

![Modular Tree above, Tree before its forks were ported in the middle, Tree with them below, its leaves still starting 10 cm along a limb: seeds 101 to 103 at 8 m](../review/tree/forks-oracle-before-after.jpg)

Counted on the limbs both tools grow and not on the surface, for the 8 m tree, on average over the twelve seeds of the comparison. Each cell is limbs, metres of them, and metres thinner than 12 mm. Tree's limbs are counted from the bark of their parent on, as Modular Tree's mesher lays a limb:

| | Modular Tree | Tree before | Tree |
| --- | --- | --- | --- |
| Branches | 12.0, 31.8 m, 16.6 m | 12.0, 30.5 m, 17.1 m | 12.0, 30.7 m, 17.2 m |
| Forks of branches | 7.8, 9.0 m, 6.6 m | 5.8, 7.6 m, 6.2 m | 6.8, 8.8 m, 7.2 m |
| Twigs | 63.1, 43.2 m, 42.5 m | 57.6, 38.3 m, 38.3 m | 60.9, 40.6 m, 40.6 m |
| Forks of twigs | 3.2, 0.6 m, 0.6 m | 1.0, 0.3 m, 0.3 m | 1.4, 0.5 m, 0.5 m |
| All but the trunk | 86.2, 84.5 m, 66.2 m | 76.4, 76.7 m, 61.8 m | 81.1, 80.6 m, 65.5 m |

One of Modular Tree's 7.8 forks of branches and half of its forks of twigs are the short ones at a limb's end that Tree does not make. Nine of Tree's 144 branches on these seeds are broken and two of Modular Tree's, where four would be expected of either: that is chance, and it is most of what Tree's branches and twigs are short of.

### Bark

The bark's UVs are laid out the way Modular Tree's mesher lays its own (MIT, the same port as the joints):

- **U** goes once round a limb, from 0 to 1. Where it starts again the vertices are doubled, along one line of each limb.
- **V** runs along the limb and grows by the distance over the girth, so a texture that repeats is as long on the bark as it is wide, on a twig as on the trunk. A limb's V goes on from its parent's where it starts, so no two limbs show the same piece of a texture.
- A joined limb has a patch of its parent's bark between the rim of its hole and its ring on the bark. The rim keeps the parent's UVs, so no seam runs round the hole. The seam is the ring on the bark, where the limb's own bark starts.
- The flat end of a tube is a disc as wide in the texture as the limb is thick. Modular Tree leaves its tubes open there.

Three things differ from Modular Tree's layout. The girth is that of a ring with corners, in the middle between two rings, and has no millimetre added: on plain tubes every face is then exactly as long in the texture as it is wide. The patch's circle is where the limb stands in its hole and as wide as the limb, not in the hole's middle at 0.6 of its smaller side, and each of its points lies towards its point of the rim, so that no face turns over. And the texture is not mirrored, which Modular Tree's is as the MTree source turns its faces outwards.

![Modular Tree left, Tree right: a checker of eight squares round a limb](../review/tree/bark-checker-oracle-left-group-right.jpg)

![Modular Tree left, Tree right, with furrows that run along the limbs](../review/tree/bark-furrows-oracle-left-group-right.jpg)

The textures are in the renders only: the group's material is a plain colour.

Measured on four seeds of each size, per triangle, by how many times as far a step in V reaches as the same step in U:

| Bark stretched by more than | a tenth | a quarter | twice |
| --- | --- | --- | --- |
| Modular Tree, 8 m | 77 to 78 % | 30 to 35 % | 11 to 13 % |
| Tree, joined, 8 m | 40 to 44 % | 26 to 29 % | 7 % |
| Tree, plain tubes, 8 m | 15 to 20 % | 4 to 5 % | 0.2 to 0.3 % |
| Modular Tree, 12 m | 77 to 78 % | 26 to 30 % | 11 to 13 % |
| Tree, joined, 12 m | 35 to 40 % | 21 to 23 % | 4 % |
| Tree, plain tubes, 12 m | 14 to 19 % | 6 to 7 % | 0.2 to 0.3 % |

On plain tubes what is left is where a limb narrows fast: U goes once round it however thin it gets, so the two triangles of a face that narrows cannot both be square. A fork narrows fastest over its first ring's distance, as Modular Tree's does, which is two points of a hundred more of stretched bark on the tree with the most forks. Joined, the smoothing moves the points round every joint after the UVs are laid, as it does in Modular Tree, and stretches the collar of each limb and the faces beside its hole. No triangle of Tree's is turned over in the texture or without area in it. Modular Tree's patch has one triangle without area and about three turned over at every joint: 108 and 324 of 8,754 on the first 8 m tree.

### Leaves

**Leaves** is a second mesh: leaf cards on the points of **Foliage**. A card is one flat face of two triangles with its stalk on its point. Its UVs take the whole texture: U goes across the leaf, V from its stalk to its tip. Its slot **Leaf** has a plain green.

- **Leaves per Point** (4) is how many cards each point has. 0 makes none.
- **Leaf Size** (0.314 m) is a leaf's length and **Leaf Width** (0.315) its width as a share of that.
- **Leaf Tilt** (68.75°) is how far a leaf's tip may be raised or lowered from level. Every leaf's width stays level, so its face never looks down. 0 lays every leaf flat, facing up.
- **Leaf Turn** (180°) is how far a leaf may be turned from pointing away from its twig, seen from above. 180 points it any way. At 0 the first card of a point points where the point's `surface_normal` looks and each further one the golden angle on.
- At a limb's foot no card points into the limb it grows on. A card that would is mirrored in the parent's bark, seen from above, and its tip is raised where that bark looks up and lowered where it looks down. Its tilt and its size stay as drawn.

The leaves are a mesh of their own and not a second slot of **Mesh**, for three reasons. In a graph the two go different ways: the wood to a bake, to collision and to the levels of detail, the leaves to a material that is cut out and seen from both sides. Everything that reads **Mesh** as wood, the comparison with Modular Tree among it, would have to tell the slots apart. And a change to the leaves leaves the wood's bytes and every cached step after it as they were. The GLB interchange handles both the same: one GLB for each output, with a primitive for each slot. Where one file is wanted, join the two meshes; they keep their slots.

The oracle is the **MTree** source with its Leaves, four when nothing is set. It puts that many on each ring of a limb thinner than 12 mm, each an outline of eight corners 31.4 cm long and 14 cm wide, tilted by up to 1.2 radians and turned any way. Those leaves are the source's own and not Modular Tree's: its leaf code is not used there. The settings above are that source's numbers when nothing is set. A card is as long as its leaf and as wide as gives the card that outline's area, 311 cm², so that a leaf drawn to fill the card covers as much.

![The MTree source's leaves left, Tree's leaf cards right](../review/tree/leaves-oracle-left-group-right.jpg)

![The same two trees from nearer](../review/tree/leaves-close-oracle-left-group-right.jpg)

The leaf's outline on the cards is in the render only: the group's material is a plain green, and a card is a rectangle until [Dress Leaves](#dress-leaves) puts a sprig on it. The source's leaves have no UVs. Seed 101, which is shown, is by far the leafiest of the oracle's first four 8 m trees: 1,776 leaves, where the other three have 1,360 to 1,468. Tree has 1,348 on it.

**Where the leaves are.** That source puts its leaves on the rings of Modular Tree's basic mesher that are thinner than 12 mm, whatever the limb's level: one ring at every step of a third of a metre and one at each end of a limb, 4.8 to 5.4 rings to the metre of thin limb on its trees. So **Foliage** has its points on the last level's limbs all along and on every other limb where it is thinner than **Foliage Radius** (12 mm), **Foliage Density** (5) to the metre. Foliage Radius 0 leaves the points on the last level alone.

**Where a limb's first leaves are.** A limb's first ring in Modular Tree's basic mesher is where the limb starts, and that is on its parent's axis, in the middle of the parent's wood. The MTree source puts leaves there as on any ring. So the oracle's twig of 0.69 m has four rings with leaves, at its start, after one and two thirds of a metre and at its end, and the first four leaves are placed in the middle of the branch and pass through its bark.

Tree's row of points starts at the limb's foot too, but from the bark on: the first point is where the limb comes out of its parent, on the side of the limb that looks away from the parent, and the next ones follow every 20 cm. A twig of 0.67 m has four points, at its foot and 20, 40 and 60 cm along it. No card of the first point points into the parent: see **Leaf Turn** above. A fork starts inside the limb it splits from, wherever that limb's bark is, so its row starts half a distance along it, 10 cm, as every row did until [#1338](https://github.com/moritzbrantner/asset-tooling/issues/1338). A card is a flat face 10 cm wide, so beside its stalk its corners can still cut a thin limb's bark, at a foot as anywhere along a twig. A leaf drawn on the card is narrow there.

![Modular Tree above, Tree with its leaves starting 10 cm along a limb in the middle, Tree with them starting at the foot below: seeds 101 to 103 at 8 m, as plain cards](../review/tree/leaf-foot-oracle-main-change.jpg)

Over 12 seeds of each size, by the same rules as the wood (the limit is the oracle's own spread between its seeds):

| How far off the oracle's average | 8 m | at most | 12 m | at most |
| --- | --- | --- | --- | --- |
| Leaves per tree | 18 | 174 | 166 | 468 |
| Leaf area in all (m²) | 0.57 | 5.41 | 5.16 | 14.6 |
| Leaf area by height (m² a slice) | 0.399 | 0.665 | 0.811 | 1.87 |
| Leaves by how far they face from up (share in each 15°) | 0.0025 | 0.0055 | 0.0021 | 0.0051 |
| Tilt (degrees) | 0.27 | 0.53 | 0.22 | 0.41 |
| Facing one way round (0 is evenly) | 0.0039 | 0.017 | 0.0003 | 0.011 |

A leaf's area and length are the oracle's within what a GLB's coordinates are stored to, a micrometre a corner. How much the seeds vary is within the limits for all eight measures at both sizes. Nothing is over its limit.

The 8 m tree has 1,441 leaves on average over the twelve seeds and the oracle's 1,422. It had 1,103 ([#1338](https://github.com/moritzbrantner/asset-tooling/issues/1338)). Of the 319 that were missing, 56 came with the [forks](#forks), which gave the tree as much limb thinner than 12 mm as the oracle's has (65.5 m against 66.2 m, where it had 61.8 m). The rest were the first leaves of every twig: 16 leaves on the oracle's twig against 12, on 61 twigs. The 12 m tree has 2,666 and the oracle's 2,501. Its twigs are a metre long and have five points either way.

One test is on the feet alone, on plain tubes, where every limb's rings can be read. Every first point of a limb is outside its parent's wood, on the bark that `away` says. From stalk to tip no leaf of it runs through the parent, but for the few millimetres a limb thickens under a leaf that lies along it. A point moved 3 mm under the bark and a leaf turned round in its stalk are seen. One thing is counted and allowed: a twig that starts where a fork leaves the same limb has its foot in the fork's wood, which is so for 1 of the 59 feet of the first 8 m tree.

A tree without leaves, leaves that all face up and twice as many miss the limits. A test of the settings checks that a card is flat, has the texture's corners at its own and starts on its point, that a twig of 0.675 m has four points, and that each setting does what it names.

### Compared with Modular Tree

The oracle ([oracle parity](oracle-parity.md)) is the pinned [Modular Tree](#world-mesh-sources) as the **MTree** source runs it, without leaves. The group's laws were measured on its output, but for two that are ports of Modular Tree's own: its [forks](#forks) and its joints. The joints have one change: the limb's ring on the bark is always round, where Modular Tree's is two heaps of points when the hole is long and narrow. MTree grows whole steps of a third of a metre, one short of the length asked for: its Spread of 3 m gives branches of 2.67 m, which is Tree's Branch Length. Its trunk is a 48th longer than its Height.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/oracles/tree.test.ts` grows 12 trees of each at 8 m and 12 more at 12 m, on other seeds than the group was shaped with. [`tree-skeleton.ts`](../test/blender/oracles/tree-skeleton.ts) recovers trunk, branches and twigs from the triangles alone, the same way for MTree's one merged surface and for separate tubes. It compares height, crown, limbs and lengths by level, radii along the limbs, angles, bending, spacing, bark area by height and triangles per metre. Tree is compared with its limbs joined, which is what it makes when nothing is set. The joints have a test of their own: trunk and branches are one closed surface with no face folded to nothing, the smoothing takes out creases that stitching alone leaves, the trunk stays as thick as a plain one within 4 %, and the triangles within a tenth. The averages may differ by at most what two halves of the oracle's own seeds differ (divided by √2), and so for how much the seeds vary. Where every oracle tree is the same, the limit is what slicing them at another distance changes. A bare pole, right angles, no taper, half the branches and straight limbs miss.

Of the 72 numbers, 15 are over their limits and listed in `GAPS` ([#1259](https://github.com/moritzbrantner/asset-tooling/issues/1259)): the trunk's radius and the radius of the second level at both sizes, the triangles per metre at both, at 8 m the branches' radius, length and angle and the number of limbs of the second level, and five of the numbers for how much seeds vary. There were 24 before the forks were ported. Eleven of those are within their limits now and two are new: the triangles per metre at 8 m, and how much the turn from branch to branch varies at 8 m.

One test does not read the surface. It counts the limbs both tools grow: Tree's from its plain tubes, where every limb is a part, and Modular Tree's from [`tree_limbs_oracle.py`](../test/blender/oracles/tree_limbs_oracle.py), which grows the source's trees through the source's own code and writes the rings of Modular Tree's basic mesher, the ones the source puts its leaves on. Limbs per tree, metres of limb and metres of limb thinner than 12 mm are within the oracle's own spread at both sizes: the 8 m tree is 2.4 limbs, 1.8 m and 0.3 m off, where 9.9, 9.6 and 8.0 are allowed. A tube's first ring lies inside its parent, so Tree's limbs are longer in this count by that hidden start, about two metres a tree, one of them of thin limb. A tree that never forks misses.

The bark has two tests. [`tree-bark.ts`](../test/blender/oracles/tree-bark.ts) reads points, triangles and UVs, the same way for both tools: Tree's from its GLB, Modular Tree's from [`tree_bark_oracle.py`](../test/blender/oracles/tree_bark_oracle.py). The MTree source leaves the UVs out of its mesh, and released kits are built from it, so it is not changed for a test: the helper grows the same trees through the source's own code and writes them with the UVs Modular Tree's mesher gave them. The test checks that they are the source's trees. One test, on six trees joined and as plain tubes: every vertex has a UV, no triangle is turned over or without area in the texture, the mesh has the one slot Bark, and the seams are where they should be. A seam is an edge whose two faces disagree about a corner's UV by more than a whole number of U. Plain tubes have one round each flat end and nowhere else, and one edge between every two rings where U starts again. A joined limb has lost the end inside its parent and has a seam round its foot instead. The other, on four seeds of each size against MTree's: every tree of ours has less of its bark stretched by more than a tenth, a quarter and twice than the oracle's best tree, as plain tubes at least 79 % of the bark is within a tenth of square and 92 % within a quarter, joined 55 % and 68 %, and Modular Tree has its seams round the feet of its limbs too. A texture twice as long, a mirrored one, one laid on a single point and one whose U does not close round the limb miss.

The leaves have four tests, read by [`tree-leaves.ts`](../test/blender/oracles/tree-leaves.ts) from the GLBs of both tools: the comparison, the wrong leaves that must miss, the settings, and the first leaves of a limb against its parent's wood. They are described under [Leaves](#leaves).

Without `bun scripts/fetch-world-sources.ts` the five oracle tests are skipped, which is not a pass.

**Known gaps** ([#1259](https://github.com/moritzbrantner/asset-tooling/issues/1259)). 24 of the 68 numbers are over their limits, listed below. The group was shaped as plain tubes, and compared that way (Joints 0, last run on 2026-12-23, no longer part of the test) 15 are over: at both sizes the trunk's radius (2 to 3 mm off on average, and every oracle tree has the same), the branches' radius and their angle (0.5° and 1.7°), at 8 m also crown spread, twigs per tree, branch length and twig angle, at 12 m the twigs' radius, and four of the numbers for how much seeds vary.

Joined, which is what the test compares: the trunk's radius and the branches' angle at 12 m are nearer than as plain tubes (1.7 mm and 3 mm, 1°), and crown spread is within its limit. New are the twigs' radius at both sizes (3 cm and 2 cm off where a twig flares into its branch), triangles per metre at 12 m (6 fewer, since twigs get 6 sides from their holes where plain ones have 9), branches per tree and twig length at 12 m, and more of the numbers for how much seeds vary. Part of this list is the reading and not the tree: the skeleton does not place every plain tube that stands on a joint, so it finds fewer limbs on a joined tree than on the same tree as tubes.

## Plant

[Plant](../adapters/blender/geometry_nodes/plants.py) ([#1329](https://github.com/moritzbrantner/asset-tooling/issues/1329)) grows a rosette from its **Seed**: **Leaves** round a short stem, each a golden angle on from the one before, the lowest standing steepest. It takes no geometry. Its stem stands over the origin with its foot on the ground, and nothing is under the ground (**Foot on Ground**, [#1344](https://github.com/moritzbrantner/asset-tooling/issues/1344)).

It is a port of Infinigen's basal plant (BSD-3-Clause, [notice](../THIRD_PARTY_NOTICES.md#world-mesh-sources)): the same layout of leaves, the same two leaves (one widest near its foot that runs to a point, one broad oval), stalks, stem and bending, and the same ranges for what a seed decides. The numbers come from the library's seed function, so a seed here is not Infinigen's plant of that seed. The veins Infinigen presses into a leaf, at most 0.4 % of its length deep, are left out.

- **Variety** says how far a seed's plant strays from the settings: at 1 as far as Infinigen's plants differ from one another, at 0 not at all. Every setting below is the middle of what Infinigen draws. The stem's lean and each leaf's own size, roll and bend are the seed's at any Variety.
- **Leaf Length** (metres, stalk included; a plant's leaves are 0.55 to 1.45 of it), **Leaf Width**, **Broad Leaves** (the share of seeds that grow the oval leaf) and **Stalk** (the share of a leaf that is bare stalk) shape a leaf.
- **Lower Angle** and **Upper Angle** are the degrees above level at which the lowest and the top leaf leave the stem. **Droop** hangs a leaf by that share of its length, **Leaf Bend** curls it up or down, **Twist** turns its tip and **Wave** swings its middle line sideways.
- **Stem Height**, **Stem Radius**, **Lean**, **Stem Wander** and **First Leaf** (where on the stem the lowest leaf sits) shape the stem. **Scale** sizes the whole plant.
- **Foot on Ground**, on by default, keeps the stem's foot on the ground. A leaf that would hang below the foot hangs only as far as the ground, where its tip comes to rest two thousandths of Scale over it, so that it does not lie in the plane of level terrain ([#1435](https://github.com/moritzbrantner/asset-tooling/issues/1435)): it keeps the largest share of its own hang that leaves it above the ground. A point that lies under the foot before the leaf hangs at all, as on the low side of a leaning stem, is laid at that height too. Off stands the plant on its lowest point, as Infinigen does, and the stem's foot is then wherever that leaves it.
- **Detail** says how finely it is built. At 1 it is built as Infinigen builds it: 190 triangles to a leaf, 212 to a stalk, 5,400 to 5,800 for twelve leaves. At 0.5 a leaf takes 54 and a stalk 56, about 1,500 for twelve leaves, and the shape still meets every limit below. At 0.25 twelve leaves take about 300 and the plant shows its edges from near.
- **Mesh** has the material slots `Plant Leaf` and `Plant Stem` (the stalks are stem), each with a plain colour. The leaves have the UV map `UVMap`: a leaf fills the square, across its width and from foot to tip. Stem and stalks have no UVs.

![Infinigen's basal plant above, Plant below: twelve, six and twenty-four leaves](../review/plant/oracle-top-group-below.jpg)

![The same plants at Detail 1, 0.5 and 0.25](../review/plant/detail-1-half-quarter.jpg)

![Three plants from the side, six, twelve and twenty-four leaves: Foot on Ground off above, where the stems hang 23, 16 and 26 cm in the air, and on below](../review/plant/foot-on-ground.jpg)

**Decided difference.** The owner decided on 2026-12-24 that one difference to Infinigen stays ([oracle parity](oracle-parity.md)). It is not a gap, and the test names it where it applies it (`AS_ORACLE`):

- **Foot on Ground** ([#1344](https://github.com/moritzbrantner/asset-tooling/issues/1344)). Infinigen grows these plants for pots, where leaves hang over the rim, and stands a plant on its lowest point. Scattered over terrain, that leaves the stem's foot in the air under the rosette: on the test's 24 seeds by 11.6 cm on average, by 38 cm at most and by more than 5 cm on 17. With Foot on Ground, the default, the foot is on the ground and nothing is under it. A plant is then lower, 10 cm on average where it was 21 cm from its leaf tips to its top, because its leaves no longer hang under its foot. Off is the plant as it was before the setting, byte for byte on the 29 plants that were compared with the build before it, and as the oracle stands it. Where a plant stands seen from above is not part of this: its stem stays over the origin.

The oracle ([oracle parity](oracle-parity.md)) is Infinigen's own `plant_phyllo_basal_rand`, run unchanged in the [pinned environment](#infinigen-object-generators) with a number of leaves and a seed, which is what the **Infinigen Plant** source hands it. That source then stands the plant's bounding box over the origin, where Plant stands its stem.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/oracles/plant.test.ts` grows 48 of the oracle's plants and 24 of the group's with 12, 6 and 24 leaves, on other seeds than the group was looked at with. The group's stand as the oracle's do, with Foot on Ground off. [`plant_measure.py`](../test/blender/oracles/plant_measure.py) takes both apart the same way, by material slot and by what is connected, into blades, stalks and the stem. It measures 36 numbers: how many leaves, stalks and stems; a leaf's length, width, outline, arch, angle to level at its foot and overall, and roll; how far a plant's leaves differ in length and angle; how evenly they stand round the plant and how near to a golden spiral they leave the stem; height, reach, leaf area, how much of the ground it covers and the area by height; the stalk's length, share and thickness; the stem's height, radius, span, lean and bow; and the triangles of the plant, a leaf, a stalk and the stem. Each limit is the distance that 99 % of random picks of 24 oracle plants keep to its other 24, with as many of each number of leaves ([`plant-parity.ts`](../test/blender/oracles/plant-parity.ts)). A bare stem, a ball, plants with twice the leaves and plants at Variety 0 miss. Every setting has a check of its own. Without the Infinigen environment only the listing, the slots, the UVs and the bytes are checked.

Foot on Ground has a test of its own on the same 24 seeds, each grown with and without it. With it, the stem's foot and the plant's lowest point are at 0 and the stem is over the origin. Of the points that near the ground, all are the foot's: no leaf comes closer than its clearance. It is the same plant: as many leaves, stalks and triangles, the same stem in the same place, and leaves that hang less or as far, never further. A plant none of whose leaves hangs under its foot, 3 of the 24, has the same bytes either way. Without it, the first seed's plant has the numbers it had before the setting was there.

**Plant meets every limit** on the test's seeds with Foot on Ground off (2026-12-24, as on 2026-12-23), with no known gaps: at Detail 1 all 36, with the oracle's triangles (6,388 on average against 6,408), and at Detail 0.5 the 32 that are about shape, with 27 % of the triangles. The nearest to its limit is the ground covered, at 0.27 of the oracle's spread against a limit of 0.45. With Foot on Ground on, five of the 36 leave the oracle's spread, as the decision means them to: the plant's height (0.93 of the spread against a limit of 0.74), how much of it is under the stem's foot (1.38 against 0.77) and the leaf area in its lowest, second and top quarter (1.11, 0.95 and 0.92 against 0.69, 0.76 and 0.77). The other 31 stay within their limits, and the test requires that of the 16 the setting has nothing to do with. ProcGen Studio's graphs still use the Infinigen source: changing them over is a separate step.

**Not included:** veins, textures, wind, levels of detail beyond Detail, and Infinigen's other plants (the ascending plant with a long stem, and maple and ginkgo leaves).

## Flower

[Flower](../adapters/blender/geometry_nodes/plants.py) ([#1329](https://github.com/moritzbrantner/asset-tooling/issues/1329)), in Plant's family, grows a flower head from its **Seed**: **Petals** round a flat centre that grains stand on. Each petal is a radian (57°) round from the one before and tilted a little further, from **Outer Angle** to **Inner Angle**, so a flower is open where the angles are small and a bud where they are large. It has no stem and takes no geometry. Its centre is over the origin and its lowest point on the ground. It has no **Foot on Ground** as [Plant](#plant) has: a head has no stem that could hang in the air, and its centre lies 3 to 10 mm above its lowest point (six seeds), which is the grains and petals under it. Both groups are stood by the same step of the module.

It is a port of Infinigen's flower (BSD-3-Clause, [notice](../THIRD_PARTY_NOTICES.md#world-mesh-sources)): the same petal bent along the same curve, the same layout, centre and grains, and the same ranges for what a seed decides, on the library's seed function. The noise that creases a petal and the noise that pushes the petals about are read where Infinigen reads them, which is the same place for every flower: a seed changes the flower, not the noise.

- **Variety** works as it does for Plant: at 1 a seed's flower strays from the settings as far as Infinigen's flowers differ, at 0 not at all. Each petal's roll and the grains' places are the seed's at any Variety.
- **Radius** is the metres from the middle to the tip of a petal lying flat, **Centre** the centre's share of it. **Petals** overlap: five in six would go round the centre side by side. **Petal Width** is Infinigen's number for how far a petal spreads, as a share of Radius; a petal is a good third of it across.
- **Curl** turns a petal's tip up or down, **Wrinkle** creases it along its length and **Ruffle** pushes its points out of place. Both are metres and do not grow with Radius, so a small flower is creased more for its size.
- **Grains** is how many grains stand on the centre per square metre of its surface, **Grain Size** their radius. They stand upright on both sides of the centre, as Infinigen's do. 0 leaves the centre bare.
- **Detail** at 1 builds it as Infinigen does: 160 triangles to a petal, 80 to a grain and 112 for the centre, about 4,600 for a flower. At 0.5 a petal takes 48, but with eight faces across in place of sixteen its creases come out coarser: how much surface a petal has for its length and width no longer meets its limit, nor does the thickness of a grain with three sides ([#1346](https://github.com/moritzbrantner/asset-tooling/issues/1346)).
- **Mesh** has the material slots `Flower Petal` and `Flower Centre` (the grains are centre), each with a plain colour, and is shaded flat as Infinigen's is. The petals have the UV map `UVMap`: a petal fills the square, across its width and from foot to tip.

![Infinigen's flower above, Flower below: the first six of each on the test's seeds](../review/flower/oracle-top-group-below.jpg)

![Three of the larger ones of each, closer](../review/flower/close-oracle-top-group-below.jpg)

The oracle ([oracle parity](oracle-parity.md)) is Infinigen's own `flower_rand`, run unchanged in the [pinned environment](#infinigen-object-generators) with a seed, which is all the **Infinigen Flower** source hands it.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/oracles/flower.test.ts` grows 48 of the oracle's flowers and 24 of the group's, on other seeds than the group was looked at with. It shares Plant's helpers: [`plant_measure.py`](../test/blender/oracles/plant_measure.py) reads the petals as blades, the centre as the stem and the grains as stalks, with a radian in place of the golden angle. It judges 30 numbers: how many petals and grains; a petal's length, width, outline, curl, angle to level at its foot and overall, and roll; how far the petals differ in length and angle; how evenly they stand round the centre and how near to a spiral of radians; height, reach, petal area, cover and the area by height; a grain's length and thickness; the centre's height and radius; and the triangles of the flower, a petal and the centre. Each limit is the distance that 99 % of random picks of 24 oracle flowers keep to its other 24. A bare centre, a ball, flowers with twice the petals and flowers at Variety 0 miss. Every setting has a check of its own.

**Flower meets every limit** on the test's seeds (2026-12-23), with no known gaps, at Detail 1. The nearest to its limit is how evenly the petals stand round the centre, at 0.65 of the oracle's spread against a limit of 0.73. A larger run on other seeds, 192 of the oracle's flowers against 96 of the group's, showed no measure whose average differs by more than chance allows. ProcGen Studio's garden graph still uses the Infinigen source: changing it over is a separate step.

**Not included:** a stem, leaves, textures, wind, and Infinigen's petal and centre materials.

## Climbing Stems

[Climbing Stems](../adapters/blender/geometry_nodes/climbers.py) ([#1563](https://github.com/moritzbrantner/asset-tooling/issues/1563)) grows a vine's woody stems over any mesh from its **Seed**: up a wall, round its corners, over its top, up a trunk or a rock. [Ivy Leaves](#ivy-leaves) puts the leaves on. They are two groups, so that another plant's leaves can go on the same stems.

![Ivy on a wall, a pillar, a trunk and a rock](../review/climbers/wall-pillar-trunk-rock.jpg)

It is a port of the climbing vines of [TreeGen Studio](https://github.com/SamG-Coder/ProcThreeTree) 2.33.0 (`growClimb`, MIT, [notice](../THIRD_PARTY_NOTICES.md#treegen-studio)). A stem's tip goes 5 cm at a time: up towards the light, sideways by its own lean and some wander, and back in at the edge of the fan. It grows side shoots left and right in turn, and usually ends where it meets another stem, always where the surface does.

- **Surface** is the mesh, with its faces looking outwards. **Foot** is where the vine is rooted, in Blender's axes: on the surface, or on the ground up to 80 cm beside it. **Feet** is a point cloud that stands in for it, with a vine from every point. Where nothing is in reach nothing grows.
- **Height** and **Spread** are the metres it climbs and spreads to each side. **Main Stems** leave the foot; TreeGen Studio grows three, and two up to a Height of 1.5 m. **Levels** says how often stems branch, **Branching** how densely side shoots follow each other.
- **Thickness** scales the stems: 1 is a young vine, whose main stems are about 2 cm thick at the foot. **Sides** is for the main stems, and side shoots have two fewer.
- **Stems** is every stem as a curve with `radius`, `surface_normal` and `level` (0 for a main stem). **Mesh** is the tubes, open at their ends, with the slot **Climber Stem** and the UV map `UVMap`.

A vine 3 m high grows in 0.1 to 0.3 s. A run that builds the family's nodes first takes about 5 s, and only the first of a [preview session](#a-preview-session) does.

![TreeGen Studio's stems above, Climbing Stems below: two seeds each on a wall, a pillar and a trunk](../review/climbers/oracle-top-group-below.jpg)

**Decided difference.** At an outside corner two faces are equally near. TreeGen Studio takes the one it finds first, so whether a stem goes round or ends there depends on the order of the triangles: with the same 192 seeds, 0.20 to 0.27 of a vine is behind the test's pillar for five orders of them. Here every stem goes round. The test judges the pillar only by what the corners don't decide (`ROUND_CORNERS`), and checks that vines do go round both sides and over the top.

The oracle ([oracle parity](oracle-parity.md)) is TreeGen Studio's own code, run unchanged. [`scripts/treegen-studio.ts`](../scripts/treegen-studio.ts) fetches the pinned package.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/oracles/climbers.test.ts` grows 96 of the oracle's vines and 24 of the group's on each of four things: a wall, a trunk, an inside corner and the pillar. [`climbing-parity.ts`](../test/blender/oracles/climbing-parity.ts) measures both by 29 numbers: how many stems of each level and how long, how high and wide, how much of them at which height, how steep, how bent and how thick. Each limit is the distance that 99 % of random picks of as many of the oracle's vines keep to its others. **Climbing Stems meets every limit**, with no known gaps. The oracle's stems drawn straight, and its vines at two thirds of their size, miss.

**Not included:** strands that hang free where a surface ends, and the thin shoots TreeGen Studio covers a wall with between the stems. For a denser cover raise Branching and Levels, or grow more vines.

## Ivy Leaves

[Ivy Leaves](../adapters/blender/geometry_nodes/climbers.py) puts English ivy on **Stems**, those of [Climbing Stems](#climbing-stems) or any curves with `surface_normal`: a leaf on its stalk every **Spacing** metres, left and right in turn, its face to the light and its tip hanging.

```sh
bun scripts/geometry-nodes.ts run stems.json leaves.json --out out --warm
```

```jsonc
// stems.json
{ "schemaVersion": 1, "group": "Climbing Stems", "values": { "Seed": 3, "Foot": [0, 0, 0], "Height": 2.5 }, "geometry": { "Surface": { "glb": "wall.glb" } } }
// leaves.json
{ "schemaVersion": 1, "group": "Ivy Leaves", "values": { "Seed": 3 }, "geometry": { "Stems": { "glb": "out/stems/stems.glb", "sidecar": "out/stems/stems.geometry.json" } } }
```

- **Leaf Size** is about a leaf's length: each has 0.72 to 1.22 of it, and the last ones on a stem are young and smaller. **Stalk** is the stalk's length as a share of the leaf's. **Bare Foot** leaves the old foot of the main stems without leaves.
- A leaf has ivy's five lobes in 11 triangles, or with **Cards** is a folded card of 4 for a leaf texture. Both have the same UVs, so a texture fits either. **Stalks** adds 6 triangles to a leaf. A vine 3 m high has 600 to 900 leaves: 10,000 to 16,000 triangles, or 2,400 to 3,600 as cards without stalks. A larger Spacing with a larger Leaf Size costs less again.
- **Leaf** is a mesh of your own in place of ivy's: 1 long, its stalk at the origin, its tip along +Y and its face up +Z, in Blender's axes. **Foliage** is a point on the stem for every leaf, with `surface_normal`, `direction` and `size`.
- **Mesh** has the slots **Ivy Leaf** and **Climber Stem** (the stalks), each with a plain colour.

![Ivy on the pillar from near](../review/climbers/close.jpg)

How a leaf sits and hangs, the outline and the sizes are those of TreeGen Studio's English Ivy (`src/hanging/grow.js` and `plants.js`). The same test gives the group the oracle's own shoots of eight vines and compares the leaves: which way faces and tips look, on average and in their spread, by eight numbers. **Ivy Leaves meets every limit**, and leaves pressed flat on the wall miss all eight. One thing is ours: TreeGen Studio makes a leaf young by how far its shoot was meant to grow, this by how far it did, so that every stem ends in young leaves. It makes leaves 1 to 2 % smaller on average.

Levels of detail come from [Application LODs](#leaves-and-twigs), for the stems and the leaves alike.

[Dress Leaves](#dress-leaves) puts a real ivy leaf on every card.

**Not included:** wind, and other climbers' leaves.

## Table

[Table](../adapters/blender/geometry_nodes/furniture.py) ([#1358](https://github.com/moritzbrantner/asset-tooling/issues/1358)) builds a dining table from its **Seed**, **Length**, **Depth** and **Height**: a slab on four legs with or without stretchers, on a turned pedestal, or on two frames. It takes no geometry. The table's middle is over the origin and its lowest point on the floor. All sizes are metres. It is the first group of the `furniture` family.

It is a port of Infinigen's dining table (BSD-3-Clause, [notice](../THIRD_PARTY_NOTICES.md#world-mesh-sources)). Infinigen builds its furniture as Geometry Nodes, so the port is node for node: the top's box with its loops, the tapered legs and their stretchers, the pedestal's outline turned round its axis, the two frames, and the UVs. Given the numbers Infinigen draws for a table, Table builds that table point for point. What a seed decides is drawn from the same ranges and as often, but on the library's seed function, so a seed here is not Infinigen's table of that seed.

- **Base** says what the top stands on: 1 four legs, 2 a pedestal, 3 two frames. At 0 the seed picks, four legs for 10 tables in 18, a pedestal for 5 and frames for 3. **Stretchers** (1 none, 2 a rail from each leg to the next, 3 two that cross) and **Floor Rail** (1 without, 2 with a rail that closes each frame along the floor) leave their choice to the seed at 0 in the same way.
- **Variety** says how far a seed's table strays from the settings below: at 1 as far as Infinigen's tables differ from one another, at 0 not at all. Every setting is the middle of what Infinigen draws.
- **Top Thickness** is metres, at most half the height. **Corner Length**, **Corner Depth** and **Edge Rounding** place the top's loops, as shares of its length, depth and thickness. They show once the table is subdivided: the corners turn over that much of the top, seen from above, and the edges over that much of its thickness.
- **Leg Thickness**: a leg is 0.02 m plus this share of the table's shorter side across, from corner to corner at its top, and half as wide at its foot. A frame's bar takes three quarters of the share. **Leg Inset** moves four legs in from the top's edge, **Splay** sets their feet further out than their tops (1 is upright), and **Stretcher Height** says where on a leg its stretcher starts.
- **Pedestal Top** and **Pedestal Foot** are its radii under the top and on the floor, as shares of the table's length. **Pedestal Column** is how far down it stays a column before it widens, **Pedestal Hollow** bends the widening from a bell (0) to a sweep with a flat foot (1), and **Pedestal Neck** swells or waists the column.
- **Subdivision** is how often the surface is subdivided. 0 is the mesh the source hands over, of flat faces: 524 triangles on a pedestal, 604 to 716 on four legs, 1,060 or 1,708 on frames. 3 is what Infinigen renders, with round corners: 34,000 to 110,000 triangles.
- **Mesh** has the material slots `Table Top` and `Table Base` (whatever stands under the top), each with a plain colour. The UV map `UVMap` is in metres, one unit to a metre of surface: flat on each side of the top, and along and round every leg, rail and frame.

Two things are as Infinigen has them and may surprise. A splayed leg is turned and stretched whole, so its ends are tilted: a corner of its foot reaches a few millimetres below the others (1.3 mm on average over the test's tables, 13 mm under the thickest legs of a table 3 m long), the table stands on that corner, and its top is that much above **Height**. And the pedestal's mesh is drawn 2.6 % wider than its radii say, which is what subdividing takes off again.

![Infinigen's tables above; below, Table given what Infinigen drew for each](../review/table/oracle-top-rebuilt-below.jpg)

![Infinigen's tables of eight seeds above, Table's of eight seeds of its own below](../review/table/oracle-top-seeds-below.jpg)

![Four legs, frames and a pedestal as Infinigen renders them above; below, Table at Subdivision 0, 1 and 3](../review/table/rendered-top-subdivision-0-1-3-below.jpg)

The oracle ([oracle parity](oracle-parity.md)) is Infinigen's own `table_dining_rand`, run unchanged in the [pinned environment](#infinigen-object-generators) with a length, a depth, a height and a seed, which is what the **Infinigen Table** source hands it. The source takes the mesh as Blender's viewport has it, where Infinigen leaves its subdivision for the render, so what it hands over is the mesh before subdividing.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/oracles/table.test.ts` builds 54 of the oracle's tables on seeds the group was not looked at with: 16 each of the source's default size (1.6 by 0.9 by 0.75 m), its smallest (1 by 0.65 by 0.6 m) and its largest (3 by 1.3 by 1 m), and six low ones (0.35 m), under which Infinigen splays legs less. [`furniture_measure.py`](../test/blender/oracles/furniture_measure.py) reads both sides the same way. There are two comparisons:

- **The same table.** [`furniture_oracle.py`](../test/blender/oracles/furniture_oracle.py) notes the numbers the generator hands its builders. With those as settings and Variety 0, the group has to build each of the 54 tables: as many triangles in each part, and no point further than a hundredth of a millimetre from the oracle's, with each corner's UV beside it. Three of them, one on each base, are compared again at Subdivision 3 with the mesh Infinigen renders. All three bases, all three kinds of stretchers and frames with and without a rail are among the 54.
- **The same seeds.** Left to its Seed, the group builds 24 tables, eight of each size. Of every table 26 numbers are measured: the top's height, size, thickness, loops and roundness; how many pieces of the base reach the floor, how many are stretchers and how many are closed rings; how far out the base stands on the floor and under the top; its outline cut level at a quarter and at nine tenths of its height, and how far out that is; the stretchers' height; the base's surface; the triangles of the table, the top and the base; and open edges. Each limit is the distance that 99 % of random picks of 24 of the oracle's 48 tables keep to its other 24, with as many of each size ([`furniture-parity.ts`](../test/blender/oracles/furniture-parity.ts)). A box of the table's size, a top without a base, a table twice as high, Infinigen's dining chairs and tables at Variety 0 miss.

Twenty-four tables say little about how often a seed picks a base, so the test also counts the group's draws over 100,000 seeds without building them. It first checks that the 24 built tables have exactly the numbers the seed function gives, and then that the bases, the stretchers, the floor rail, the top's thickness and its loops come as often and as large as Infinigen's code draws them, within 2 %. Every setting has a check of its own. Without the Infinigen environment only the listing, the slots, the UVs and the bytes are checked.

**Table meets every limit** on the test's seeds (2026-12-24), with no known gaps. All 54 rebuilt tables and the three rendered ones are the oracle's within 0.0006 mm, UVs included. Left to its Seed it is inside all 26 limits; the nearest is the number of closed rings (frames with a floor rail), at 0.48 of the oracle's spread against a limit of 0.68. ProcGen Studio's graph `garden` still uses the Infinigen source: changing it over is a separate step.

**Not included:** Infinigen's other tables (round tops, coffee, side and cocktail tables, and the coffee table with storage), its wood and stone shaders, and levels of detail other than Subdivision.

## Chair

[Chair](../adapters/blender/geometry_nodes/furniture.py) ([#1358](https://github.com/moritzbrantner/asset-tooling/issues/1358)) builds a dining chair from its **Seed**: a seat whose front and rear edges bow out, a back of slats under a rail or of one panel that leans and follows the seat's rear edge, and four legs with or without stretchers. It takes no geometry. The middle of the seat is over the origin, the chair faces +X, and its lowest point is on the floor. All sizes are metres.

It is a port of Infinigen's dining chair (BSD-3-Clause, [notice](../THIRD_PARTY_NOTICES.md#world-mesh-sources)), node for node like [Table](#table), whose legs and stretchers it shares. Given the numbers Infinigen draws for a chair on legs, Chair builds that chair point for point as long as the edges are left as built. What a seed decides is drawn from the same ranges and as often, on the library's seed function, so a seed here is not Infinigen's chair of that seed.

- **Scale** sizes the whole chair. **Variety** says how far a seed's chair strays from the settings below: at 1 as far as Infinigen's chairs differ from one another, at 0 not at all. Every setting is the middle of what Infinigen draws.
- **Depth**, **Width**, **Seat Height** and **Seat Thickness** size the seat. **Front Bow** and **Rear Bow** bow its front and rear edges out, as shares of the depth, and **Front Dip** lowers the middle of the front edge.
- **Back** says what the back is: 1 slats under a rail, 2 one panel. At 0 the seed picks, slats for 3 chairs in 5. **Back Height** is metres over the seat, **Back Lean** how far behind its foot the top stands, as a share of the height, and **Back Curve** bows the middle of its line backward (above 0) or forward.
- **Slat Width**, **Slat Depth** (against the width), **Slat Gap** and **Slat Shape** (1 round with 24 sides, 2 square; the seed picks round for 2 backs in 3) shape the slats: as many are set as fit across the width. **Rail Height** is the rail's; **Rail Corner** and **Rail Edge** place its loops. **Panel Thickness** and **Panel Rise** (how far the middle of its top rises) shape a panel.
- **Leg Thickness** (metres from corner to corner at a leg's top), **Leg Inset**, **Splay**, **Stretchers** and **Stretcher Height** are the legs', as the table's are. **Legs Under Seat**, on by default, ends each leg below the seat's upper face: half the seat's thickness below the lowest of the face over the leg. Off, all four end half the thickness below the seat's corners, as Infinigen ends them.
- **Rounded** rounds the edges as Infinigen does: the seat's by **Seat Rounding** (a share of its thickness), a panel's by **Panel Rounding** (a share of its), and the edges of slats and rail by a millimetre. Rounded chairs take about 1,200 triangles with a panel and 2,100 to 5,600 with slats, 2,700 on average. With Rounded off every edge is as built and a chair takes 1,600 on average: the millimetre off the edges of slats and rail is most of what rounding adds, and cannot be seen.
- **Subdivision** is how often the surface is subdivided. 0 is the mesh the source hands over; 4 is what Infinigen renders.
- **Mesh** has the material slots `Chair Seat`, `Chair Back` (the rail or the panel), `Chair Slats` and `Chair Legs`, each with a plain colour. Infinigen gives a chair two or three materials and deals them out by seed; the group always has a slot per part. The UV map `UVMap` is in metres.

The source stands a chair's bounding box over the origin; Chair stands the seat there, so the lean of the back does not move it.

![Infinigen's chairs on legs above; below, Chair given what Infinigen drew for each](../review/chair/oracle-top-rebuilt-below.jpg)

![Infinigen's chairs of eight seeds above, coloured as the source colours their slots; Chair's of eight seeds of its own below](../review/chair/oracle-top-seeds-below.jpg)

![A chair with a panel and one with slats: as built, rounded by Chair, and as Infinigen rounds it](../review/chair/built-rounded-oracle.jpg)

The oracle ([oracle parity](oracle-parity.md)) is Infinigen's own `chair_dining_rand`, run unchanged in the [pinned environment](#infinigen-object-generators) with a seed, which is all the **Infinigen Chair** source hands it. Infinigen stands one dining chair in four on an office chair's wheeled base. Chair builds legs only, so the comparisons are with the oracle's chairs on legs: the first 48 of 72 seeds.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/oracles/chair.test.ts` has three comparisons, on seeds the group was not looked at with. [`furniture_measure.py`](../test/blender/oracles/furniture_measure.py) takes a chair apart by what is connected, because Infinigen's material slots do not say which part is which.

- **The same chair, as built.** With the numbers the generator handed its builders as settings, Variety 0, Legs Under Seat off and Rounded off, each of 24 chairs has to be the oracle's with its bevels left out: as many triangles, and no point or UV further than a hundredth of a millimetre from it.
- **The same chair, rounded.** With Rounded on, all 48 against the oracle as it is. Infinigen rounds with Blender's Bevel modifier, which a node group cannot use; Chair uses Blender's Bevel node, which rounds like the modifier with Loop Slide off, and works out the modifier's Loop Slide itself. What is left is the modifier's evening-out of widths along a run of edges, which moves points near the seat's and a panel's corners. The limits here are the owner's two tolerances for rounded edges (below), one for a chair's points and one for its UVs. Eight of the chairs are also rebuilt with sharp edges, with twice the rounding and with their texture slid 6 cm along, which have to miss them.
- **The same seeds.** Left to its Seed, the group builds 24 chairs, measured on 30 numbers: the chair's height; the seat's height, depth, width, thickness, bows and corners; the back's height, lean, bow, width, depth and corners, how many pieces it has, and a slat's width, depth and triangles and the rail's height; the legs, the stretchers and their height, where the legs stand, and their outline cut at two heights; triangles and open edges. Each limit is the distance that 99 % of random picks of 24 of the oracle's 48 chairs keep to its other 24. A box, a chair without legs, one twice the size, Infinigen's tables and chairs at Variety 0 miss. As for the table, the group's choices are also counted over 100,000 seeds.

**Chair meets every limit** on the test's seeds (2026-12-24), with no known gaps and with the four decided differences below. ProcGen Studio's graph `garden` still uses the Infinigen source: changing it over is a separate step. As built, the 24 chairs are the oracle's within 0.0002 mm, UVs included. Left to its Seed it is inside all 30 limits; the nearest is how far the seat stops short of its corners, at 0.74 of the oracle's spread against a limit of 0.76. That is the seeds' draw and not the build: between a rebuilt chair and the oracle's the same measure differs by less than 0.001. Rounded, a chair has the oracle's triangles, its furthest point is 5.8 mm from the oracle's and its furthest UV 41.7 mm of surface, inside the tolerances of 6 mm and 45 mm below.

**Decided differences.** The owner decided on 2026-12-24 that four differences to Infinigen stay. They are not gaps, and the test names each where it applies it:

- **Legs only.** Infinigen stands one dining chair in four on an office chair's wheels. Chair builds none, on purpose. The wheeled chairs are left out of the oracle's sample, so Chair is compared with Infinigen's chairs on legs ([#1373](https://github.com/moritzbrantner/asset-tooling/issues/1373)).
- **Rounded edges within 6 mm.** Infinigen rounds a seat and a back with Blender's Bevel modifier, and a node group has only the Bevel node. A rounded piece's points may be up to 6 mm from Infinigen's: `ROUNDED_TOLERANCE` in [`furniture-parity.ts`](../test/blender/oracles/furniture-parity.ts), which Bench uses too. That limit is the owner's and not taken from the oracle's spread, so the test shows that it still tells a wrong chair: of eight chairs rebuilt with sharp edges the furthest point is 63 mm from the oracle's rounded one, and with twice the rounding 29 mm ([#1372](https://github.com/moritzbrantner/asset-tooling/issues/1372)).
- **A texture on rounded edges within 45 mm.** The Bevel node and the Bevel modifier also give the faces they make different UVs. A corner of a rounded piece is in its place within the 6 mm above, but its UV may be up to 45 mm of surface from Infinigen's: `ROUNDED_UV_TOLERANCE`, beside the other and used by Bench too. So a texture on the rounded strip of a seat or a panel, which is 3 to 100 mm wide, can sit that far off Infinigen's. Measured it is 41.7 mm on a chair and 39.1 mm on a bench. The owner accepted "up to 4 cm" on those two numbers, and the limit is them with a margin of 3 mm: it is the owner's and not taken from the oracle's spread. The UVs are judged by themselves, each corner's against the oracle's corners within 6 mm of its place, so a point out of place cannot pass as a UV. The controls say which measure tells what: with sharp edges and with twice the rounding a chair misses by its points (63 mm and 29 mm), and a chair with its texture slid 6 cm along has every point in place and misses by its UVs alone, at 94 mm ([#1388](https://github.com/moritzbrantner/asset-tooling/issues/1388)).
- **Legs under the seat.** Infinigen ends a chair's legs half the seat's thickness below the seat's corners. Thick legs reach under where a seat dips, and through a thin seat that dips far their tops show on it: on 2 of the oracle's 48 chairs in the test, by up to 10 mm, and with **Legs Under Seat** off on 2 of Chair's first 100 seeds, by 1.3 mm and 4.9 mm. The owner decided this for Bench, where it shows far more often, and Chair has the same seat and legs, so it has [Bench's setting](#bench) from the same code: on, each leg ends half the seat's thickness below the lowest of the seat's upper face over it. The comparison that rebuilds Infinigen's chairs has the setting off; the comparison of seeds has it on, as Chair ships, and a test of its own builds 200 seeds and finds no leg above its seat's upper face ([#1384](https://github.com/moritzbrantner/asset-tooling/issues/1384)).

**Not included:** the wheeled base, Infinigen's office chairs (its bench is [Bench](#bench)), its wood and fabric shaders, and levels of detail other than Rounded and Subdivision.

## Bench

[Bench](../adapters/blender/geometry_nodes/furniture.py) ([#1358](https://github.com/moritzbrantner/asset-tooling/issues/1358)) builds a bench with a back from its **Seed**: a chair's seat and back, several seats wide, on four legs, on two frames or on a grid of square legs. It takes no geometry. The middle of the seat is over the origin, the bench faces +X, and its lowest point is on the floor. All sizes are metres.

It is a port of Infinigen's bench (BSD-3-Clause, [notice](../THIRD_PARTY_NOTICES.md#world-mesh-sources)), node for node like [Table](#table) and [Chair](#chair). Infinigen builds a bench from a chair's parts, and so does the module: the seat and the back are one group that Chair and Bench both use, the four legs and the two frames are Table's, and only the grid of legs is new. Given the numbers Infinigen draws for a bench, Bench builds that bench point for point as long as the edges are left as built. What a seed decides is drawn from the same ranges and as often, on the library's seed function, so a seed here is not Infinigen's bench of that seed.

- **Scale** sizes the whole bench. **Variety** says how far a seed's bench strays from the settings below: at 1 as far as Infinigen's benches differ from one another, at 0 not at all. Every setting is the middle of what Infinigen draws.
- The seat and the back have [Chair's settings](#chair), from **Depth** to **Panel Rounding**, and do what they do there. By default a bench is 0.44 m deep, 1.7 m wide and 0.46 m high at the seat; a seed's is 0.9 to 2.5 m wide.
- **Base** says what the seat stands on: 1 four legs, 2 two frames, 3 a grid of legs. At 0 the seed picks, four legs for 9 benches in 20, frames for 3 and the grid for 8. **Base Spread** is the share of the seat's depth and of its width that the base takes. Nothing of a bench's base splays.
- Four legs stand upright at the base's corners: **Leg Thickness** (metres from corner to corner at a leg's top), **Stretchers** and **Stretcher Height** as the table's.
- Two frames stand one under the front and one under the rear, each a bar as long as the bench that is bent down at both ends. **Frame Thickness** is metres across the bar, and **Floor Rail** (1 without, 2 with; the seed closes 2 in 3) closes each frame along the floor.
- The grid's legs are square and upright. **Grid Leg Thickness** is the share of the base's shorter side that a leg has across, on top of 0.02 m. **Grid Margin** is how far in from the base's sides the legs stand, as a share of its depth and width. **Grid Spacing** is metres between legs at most: each way as many legs as fit, from 2 to 5, and at most 0.55 of the base's longer side apart. Only the legs on the grid's rim are built, so a bench has one row along its front and one along its rear, of 2 to 5 legs each.
- **Legs Under Seat**, on by default, ends whatever the seat stands on below the seat's upper face: each leg and each frame is as much shorter as it takes to end half the seat's thickness below the lowest of the face over it. Off, every base ends half the thickness below the seat's corners, as Infinigen ends it.
- **Rounded** rounds the edges as for Chair. **Subdivision** is how often the surface is subdivided: 0 is the mesh Infinigen builds and also what it renders, because it does not subdivide a bench. More rounds it as a chair is rounded.
- **Mesh** has the material slots `Bench Seat`, `Bench Back` (the rail or the panel), `Bench Slats` and `Bench Legs` (whatever stands under the seat), each with a plain colour. The UV map `UVMap` is in metres.

The source stands a bench's bounding box over the origin; Bench stands the seat there, so the lean of the back does not move it.

![Infinigen's benches in the first and third row; under each, Bench given what Infinigen drew for it](../review/bench/oracle-top-rebuilt-below.jpg)

![Infinigen's benches of eight seeds in grey above; below, Bench's of eight seeds of its own, coloured by slot](../review/bench/oracle-top-seeds-below.jpg)

Infinigen ends every base half the seat's thickness below the seat's corners. Where a seed draws a thin seat with a deep dip in its front edge, the legs of a grid or the bar of the front frame then come up through the seat's upper face in the middle. Five of the oracle's 48 benches in the test show it, two on a grid and three on frames, by up to 14 mm. Bench ends them below the face instead, with **Legs Under Seat** on (a decided difference, below). With it off Bench has Infinigen's defect: on 7 of its first 100 seeds, 5 of 45 on a grid and 2 of 10 on frames, by up to 16 mm.

![Bench at Seeds 6, 13 and 23. Above with Legs Under Seat off, as Infinigen ends a base: two legs of a grid, the bar of a frame and one leg show on the seat. Below as Bench ships](../review/bench/legs-under-seat.jpg)

The oracle ([oracle parity](oracle-parity.md)) is Infinigen's own `chair_bench_rand`, run unchanged in the [pinned environment](#infinigen-object-generators) with a seed, which is all the **Infinigen Bench** source hands it.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/oracles/bench.test.ts` has Chair's three comparisons, on seeds the group was not looked at with, and its check of the legs under the seat, and shares their code ([`furniture-parity.ts`](../test/blender/oracles/furniture-parity.ts)): the settings that rebuild a seat, what a seed draws for one, and the cases that show the seat's and the back's settings do what they name are the same for both groups.

- **The same bench, as built.** With the numbers the generator handed its builders as settings, Variety 0, Legs Under Seat off and Rounded off, each of 48 benches has to be the oracle's with its bevels left out: as many triangles, and no point or UV further than a hundredth of a millimetre from it. Every kind of bench Infinigen builds is among the 48: each base, each kind of stretcher, frames with and without a rail, a panel, round and square slats.
- **The same bench, rounded.** With Rounded on, 24 of them against the oracle as it is. This is Chair's rounding, judged with the same two tolerances and the same three controls.
- **The same seeds.** Left to its Seed, the group builds 24 benches, measured on the 30 numbers of a chair and on how many closed rings the pieces on the floor have, which tells a frame with a rail. Each limit is the distance that 99 % of random picks of 24 of the oracle's 48 benches keep to its other 24. A box, a bench without legs, one twice the size, Infinigen's dining chairs and benches at Variety 0 miss. The group's choices are also counted over 100,000 seeds against the weights in Infinigen's code.

**Bench meets every limit** on the test's seeds (2026-12-24), with no known gaps and with the decided differences below, and nothing it stands on shows on its seat. ProcGen Studio's graph `garden` still uses the Infinigen source: changing it over is a separate step. As built, the 48 benches are the oracle's within 0.0004 mm, UVs included. Left to its Seed it is inside all 31 limits; the nearest is how far the back stops short of its corners, at 0.52 of the oracle's spread against a limit of 0.72. Over 100,000 seeds its choices come within 1 % of Infinigen's weights. Rounded, a bench has the oracle's triangles, its furthest point is 2.4 mm from the oracle's and its furthest UV 39.1 mm of surface.

**Decided differences.** The owner decided on 2026-12-24 that these differences to Infinigen stay. They are not gaps, and the test names each where it applies it:

- **Rounded edges within 6 mm, and a texture on them within 45 mm.** Bench has Chair's rounding, and with it [the owner's two tolerances for rounded edges](#chair): 6 mm for a rounded bench's points ([#1372](https://github.com/moritzbrantner/asset-tooling/issues/1372)) and 45 mm for its UVs ([#1388](https://github.com/moritzbrantner/asset-tooling/issues/1388)). Neither is taken from the oracle's spread, so the test shows that each still tells a wrong bench. Of eight benches, those rebuilt with sharp edges are 78 mm off by their points and those with twice the rounding 49 mm; those with their texture slid 6 cm along have every point in place, 2.4 mm off, and miss by their UVs alone, at 92 mm.
- **Legs under the seat.** Infinigen's benches can show what they stand on through a dipped seat (above); Bench's do not ([#1384](https://github.com/moritzbrantner/asset-tooling/issues/1384)). With **Legs Under Seat** on, each connected piece of the base, a leg or a frame, is made as much shorter as it takes to end half the seat's thickness below the lowest of the seat's upper face over its top. That is the rule Infinigen has for the middle of a chair's wheeled base (`center_bottom = seat_bottom - 0.375 * front_dip`), read off the seat as built where each piece stands and not from one number for the whole base. A piece is shortened whole, as a leg is stretched to its height, so its foot stays where it is; stretchers stay as they are. What is measured is a piece's highest point, so a frame or a leg that leans, whose top is tilted, ends a little lower than an upright one even under a seat that does not dip. The legs of a grid follow the dip, each with its own height. A frame is one straight bar, so the front frame is lowered whole: under a seat that dips by more than half its thickness the bar's ends then stand a little under the seat's underside, 5.5 mm on Seed 13, the one such bench in 100 (below). The comparison that rebuilds Infinigen's benches has the setting off, where Bench is Infinigen's bench point for point. The comparison of seeds has it on, as Bench ships. A test of its own builds 200 seeds and measures how far anything a seat stands on rises above the seat's upper face, at every point of either and wherever two of their edges cross: nothing does, and the nearest ends 10 mm below it, where Seeds 6, 13 and 23 with the setting off rise above it and five of the oracle's benches do. The upper face is the seat's top with the upper half of a rounded edge. Infinigen makes the frames as deep as the seat or deeper, so their bars stand out of the seat's front side at its corners, with the setting on or off: that is beside the seat and is left as it is.

![Bench at Seed 13 from the front. Left with Legs Under Seat off: the front frame's bar runs through the seat. Right as Bench ships: the bar is lower and passes under the seat at its ends](../review/bench/frame-under-seat.jpg)

**Not included:** Infinigen's wood and fabric shaders, and levels of detail other than Rounded and Subdivision. Infinigen's bench has no wheeled base, so every one of its benches is in the sample.

## Sofa

[Sofa](../adapters/blender/geometry_nodes/furniture.py) ([#1358](https://github.com/moritzbrantner/asset-tooling/issues/1358)) builds a sofa from its **Seed**: a body that stands on the floor, of a board under the seat, a board behind it and an arm at either end, with a row of seat cushions and a row of back cushions that lean against the back. It takes no geometry. The middle of the sofa's depth and of its width is over the origin, it faces +X, and it stands on the floor. All sizes are metres.

It is a port of Infinigen's sofa (BSD-3-Clause, [notice](../THIRD_PARTY_NOTICES.md#world-mesh-sources)), node for node like the other furniture: the boxes with their loops, the cushions with their crown and their piping, the three kinds of arm with the two curves that shape the angular one, and the cube-projected UVs. Given the numbers Infinigen draws for a sofa, Sofa builds that sofa point for point, UVs included. What a seed decides is drawn from the same ranges and as often, on the library's seed function, so a seed here is not Infinigen's sofa of that seed.

- **Scale** sizes the whole sofa. **Variety** says how far a seed's sofa strays from the settings below: at 1 as far as Infinigen's sofas differ from one another, at 0 not at all. Every setting is the middle of what Infinigen draws. One of the seed's numbers says how boxy a sofa is: a boxy one has thicker arms and a thicker back, the others rounder cushions with more crown.
- **Depth** is from the back's rear face to the seat's front, **Width** takes in the arms, and **Height** is how high the back cushions reach before they lean, 0.3 m over the seat at least. **Seat Height** is the top of the seat cushions and **Seat Thickness** a cushion's; the board under the cushions takes the rest, 0.04 m at least.
- **Cushions** is how many seat cushions there are, each with a back cushion. At 0 there are as many as come nearest to **Cushion Width** between the arms. **Cushion Fit** is the share of its place a cushion takes.
- **Seat Rounding** and **Back Rounding** are metres from a cushion's sides to its next loops, which is how far its edges turn once Subdivision is 1 or more. **Seat Crown** and **Back Crown** are how far the middle of a cushion's faces stands over their rims. **Back Cushion Thickness** and **Back Lean** (degrees) are the back cushions'.
- **Piping** puts a cord along the cushions' seams: 1 none, 2 piped; at 0 the seed pipes 2 sofas in 5. **Piping Thickness** is the cord's radius; Infinigen builds it a fifth wider, and so does Sofa.
- **Back Thickness** and **Back Height** are the board's behind the back cushions.
- **Arms** says what the arms are: 1 square, 2 round on top, 3 angular. At 0 the seed picks, square for 2 sofas in 5, round for 1 and angular for 2. **Arm Thickness**, **Arm Height** and **Arm Length** (a share of the depth) size them; a square arm is half its thickness lower than Arm Height, and a round arm's roll reaches it. **Arm Lean** (degrees) leans the arms outward: their tops stay and their feet stand further in, which narrows the seat.
- An angular arm is a block that two of Infinigen's curves bend. **Arm Flare** widens it inward, at 1 by nine tenths of its thickness at the foot and three tenths at the top. **Arm Sweep** says how level its top stays: over its first 0.6 m the top falls by 1.1 of the arm's height times what the setting leaves of 1, so 1 is level and Infinigen's 0.7 to 0.9 end at 0.67 to 0.89 of the height. Its rear edge is a twelfth higher than Arm Height. **Arm Crease** is how sharp its edges stay when subdivided.
- **Body Rounding** is metres from the sides of the boards and of square and round arms to their next loops.
- **Subdivision** is how often the surface is subdivided. 0 is the mesh the source hands over, of flat faces: 1,000 triangles for one cushion between square arms to 9,700 for five piped ones between round arms, 2,900 on average. It looks like a sofa of boxes; Infinigen means it to be subdivided, and renders it at 5. 2 already has the round look, at sixteen times the triangles.
- **Mesh** has the material slots `Sofa Body` (the boards and the arms), `Sofa Seat` and `Sofa Back` (the cushions) and `Sofa Piping` (the cord, where there is one), each with a plain colour. Infinigen gives a sofa one fabric. The UV map `UVMap` is in metres: every face is mapped flat along the axis it faces most, as Blender's Cube Projection does it, with the middle of the sofa's bounds at (0.5, 0.5).

Infinigen's sofa has its rear face on X = 0; Sofa stands the middle of its depth over the origin, as the source does.

![Infinigen's sofas in the first and third row; under each, Sofa given what Infinigen drew for it](../review/sofa/oracle-top-rebuilt-below.jpg)

![Infinigen's sofas of eight seeds in grey above; below, Sofa's of eight seeds of its own, coloured by slot](../review/sofa/oracle-top-seeds-below.jpg)

![A sofa with each kind of arm after two steps of subdivision: Infinigen's above, Sofa's below](../review/sofa/subdivided-oracle-top.jpg)

The oracle ([oracle parity](oracle-parity.md)) is Infinigen's own `sofa_rand`, run unchanged in the [pinned environment](#infinigen-object-generators) with a seed, which is all the **Infinigen Sofa** source hands it.

`BLENDER_TESTS=1 ASSET_TOOLING_BLENDER=<blender> bun test test/blender/oracles/sofa.test.ts` has four comparisons, on seeds the group was not looked at with. [`furniture_measure.py`](../test/blender/oracles/furniture_measure.py) takes a sofa apart into its closed parts, because Infinigen gives all of it one material. Infinigen welds points that are in the same place, which joins a round arm's roll to its block, and on a sofa in some thousands an arm's foot to a board; the measure takes such parts apart again before it counts them.

- **The same sofa.** With the numbers the generator handed its builder as settings and Variety 0, each of 48 sofas has to be the oracle's: as many triangles, and no point or UV further than a hundredth of a millimetre from it. Every kind of sofa Infinigen builds is among them: each kind of arm, piped and not, one cushion to three and more.
- **The same sofa, subdivided.** Six of them again after two steps of subdivision, one with each kind of arm piped and one not, against the oracle with its own subdivision stopped after two steps: its five make millions of triangles. This checks the creases that the cage does not show.
- **The same draws.** Infinigen's generator draws every number of a sofa before it builds one, so [`furniture_oracle.py`](../test/blender/oracles/furniture_oracle.py) can stop it there and have what it draws for 2,000 seeds in half a minute. Each of the 25 numbers is compared with what the group draws for 2,000 seeds of its own, as distributions; a limit is the furthest that any of 400 random halves of Infinigen's 2,000 is from its other half. Seat cushions drawn from 0.1 to 0.18 m in place of 0.2 miss, and so do sizes a twentieth too large. Two dozen built sofas only sample a range; this tests it. The group's choices are also counted over 100,000 seeds against the weights in Infinigen's code.
- **The same seeds.** Left to its Seed, the group builds 24 sofas, each of which has to measure what its seed draws, and which are measured on 32 numbers: the sofa's size; the seat's height; how many seat and back cushions there are; a seat cushion's size, loops and crown and how much of the width the row takes; a back cushion's height, thickness, lean, loops and crown; the two boards' sizes and loops; the arms' height, thickness and length, how far they fall to the front, how much wider they are at the foot and how many triangles one takes; the cords and their thickness; triangles and open edges. Each limit is the distance that 99 % of random picks of 24 of the oracle's 48 sofas keep to its other 24. A box, a sofa without cushions, one twice the size, Infinigen's benches and sofas at Variety 0 miss.

**Sofa meets every limit** on the test's seeds (2026-12-24), with no known gaps and no decided difference: Infinigen rounds a sofa by subdividing it, which a node group does in the same way. All 48 rebuilt sofas are the oracle's within 0.0003 mm, UVs included, and the six subdivided ones within 0.0011 mm. Over 2,000 seeds each of the 25 numbers it draws is within its limit of Infinigen's; the nearest is which arms a sofa has, at 0.10 of the oracle's spread against a limit of 0.15. Left to its Seed it is inside all 32 limits; the nearest is a seat cushion's thickness, at 0.50 against 0.78. ProcGen Studio's graph `garden` may change over from `Infinigen Sofa`; that step is not done here.

Two things about the seeds, because they were not the first ones tried. The oracle's seeds 5000 to 5047, which the other furniture uses, are no fair sample of Infinigen's sofas: over 2,400 seeds its sofas have a board of 0.3065 m under the seat, and those 48 have 0.2905, which is 2.8 standard errors low. Two blocks of the group's seeds missed that measure against them, at 0.88 and 0.93 against a limit of 0.77. The test takes the next 48 seeds, which have 0.3066. And with 32 measures and limits that one pick in a hundred misses, any block of seeds misses a limit by chance about one time in four; the comparison of the draws over 2,000 seeds is what does not depend on that.

**Not included:** legs (Infinigen's `sofa_with_base_rand`, which the source does not use), a sofa without one of its arms, throw pillows, cloth simulation, Infinigen's fabric shaders, and levels of detail other than Subdivision.

## Application LODs

For terrain with shared vertex attributes and multiple material groups,
the baker follows [meshoptimizer’s multi-material guidance](https://github.com/zeux/meshoptimizer#simplification).
It simplifies groups together with material attributes and locks the outside
border. Internal soil and rock boundaries can move as triangles collapse.


Use [studio-lods.ts](../scripts/studio-lods.ts) on a baked Studio Geometry run or a self-contained static triangle GLB in metres. Use the same Blender setup as the geometry producer. An absolute `ASSET_TOOLING_GENERATION_CACHE_DIR` lets later builds reuse verified Blender operations. Choose a new destination on each run.

```sh
bun scripts/studio-lods.ts /path/to/geometry-run /tmp/scene-kit
bun scripts/studio-lods.ts /path/to/sculpt.glb /tmp/prop-kit baked
bun scripts/studio-lods.ts /path/to/shrub.glb /tmp/shrub-kit foliage
bun scripts/studio-lods.ts /tmp/scene-kit /tmp/compact --fixed 2
```

Open the output directory with Worldgen's native `--studio` option. The adaptive kit has a manifest, a `studio.json` descriptor with the profile and [LOD chain](levels-of-detail.md) per piece, and the meshes. For textured inputs, the kit stores glTF with content-addressed shared buffers and images so render-engine can resolve texture URIs. Other meshes remain GLBs. Copy the entire directory. Fixed packages include one mesh per key and only its resources. Level 0 is full resolution, level 3 is the coarsest, and short chains stop at their last available level. Fixed packages skip transitions and can reduce startup and memory costs.

### Picking a strategy

The optional final argument sets one profile for an input. For mixed runs, omit it and let the producer select per output.

| Profile | Applicable input | Reduction |
| --- | --- | --- |
| `solid` | Default for opaque meshes, including buildings, streets, furniture and rocks | Blender Decimate with measured triangle feedback. When welding prevents a requested budget, meshoptimizer simplifies within material boundaries. |
| `baked` | Rock Field by default, or an opaque static prop on request | Reduce the display geometry from the original, then transfer colour, normals and packed surface properties with the [existing Blender baker](levels-of-detail.md#baked-levels). |
| `terrain` | Open landforms: Terrain, Cliff, Mesa, River, Canyon and Volcano, and the Infinigen landscape groups | meshoptimizer with border locking: every level keeps each point of the sheet's border. A sheet whose every face looks up is thinned as a flat net with its heights as an attribute, so no triangle of a level turns over ([#1447](https://github.com/moritzbrantner/asset-tooling/issues/1447)). The line between two materials (a canyon's floor and wall) is not a border and thins with the sheet. Verify shared edges separately before using a patch in tiled terrain. |
| `foliage` | Masked materials, Plant and Flower, and the Infinigen plant and flower they took over from | Keep more faces and switch later to protect thin geometry. |
| `leaves` | [Tree](#tree)'s **Leaves** and [Ivy Leaves](#ivy-leaves): loose cards or small leaf meshes | Simplify every leaf, down to one triangle, then keep one leaf for each group of neighbours and enlarge it. See [Leaves and twigs](#leaves-and-twigs). |
| `twigs` | Tree's wood and [Climbing Stems](#climbing-stems) | A mesh of open tubes keeps their width and loses sides, then rings and the smallest stems. Wood that forks collapses as `foliage` does. |
| `plant` | [Join Plant](#join-plant): wood and leaves in one mesh | The slots whose loose pieces have 12 triangles or fewer on average are thinned as `leaves`, the others reduced as `twigs`. |
| `blade-canopy` | MTree's eight-corner leaf blades with a Leaves material | Simplify wood and use one triangle per blade at distance. Sample and enlarge surviving blades on dense canopies. |
| Automatic bush of cards over a core | A Leaves_Core and Leaves_Bush material pair, including suffixed names | Thin and grow cards around the retained core, then fit two coloured hulls. |

In a Studio run the profile comes from the group that built the mesh. `GROUP_PROFILES` in the script is the one table: a row per profile with the groups whose mesh gets it, an outside tool's group beside ours that took over from it, so a changeover keeps the levels. The row `by-materials` holds every group with no rule of its own (furniture, rocks, houses, and the groups and operations that pass a mesh on): its mesh is judged like a standalone GLB, solid unless a material is masked. A group with a second mesh output names it `Group/Output`. A group that passes a mesh on does not inherit the profile of the group before it: a Plant sent through Set Material is judged by its materials. Leaves and twigs are the exception: Set Material, Wind Weights, Smooth By Angle and Box Projection UV leave them their profile (`GROWN_ON`), and copies that Instance on Points, Place Part, Repeat Part and Radial Repeat set down keep it too (`COPIES_OF`). A grove in one mesh is a piece of its own, with switch distances for its own size.

For a new group, name its mesh output in a row. `studio-lods.test.ts` lists the library with the outside tools and the mesh operations, and fails for a mesh output that no row names and for a row that names none, so a group cannot be added, renamed or removed without its row. A run made by another library version may still name a group the table does not have: its mesh is then judged by its materials, and the build says so on stderr. For a standalone GLB, pass the profile to the CLI. For a genuinely different representation, add a profile and a reduction step in `buildPiece`. Keep source verification, packaging, measurement and selection shared. Do not select by the model's filename. Inspect the result in the consumer at close range and at the switches. A silhouette pass alone can miss collapsed interiors or wrong materials.

### Leaves and twigs

Collapsing edges takes loose leaves away one by one and leaves the crown bare, and flattens a stem of four sides. [`foliage-lods.ts`](../scripts/foliage-lods.ts) reduces both by the area they show ([#1426](https://github.com/moritzbrantner/asset-tooling/issues/1426)).

- **Leaves** first get simpler, down to one triangle each. Only then do some go: one leaf stays for each group of neighbours, and is enlarged round its middle until it has the area the group had. This is the stochastic simplification of [Cook and others (2007)](https://doi.org/10.1145/1276377.1276477). A material with less than a fifth of the leaves' area, such as ivy's stalks, goes at the first level. UVs stay, so a leaf texture can come later; a card of one triangle shows half of it.
- **Stems** that are open tubes come down to three corners and, where the budget asks for it, two faces seen from both sides. Then the rings that bend a stem least go, and the smallest stems. The rings that stay are fitted through the middle of the old curve.
- **Both sides.** The leaves' materials are two-sided in every level, the first included. A Geometry Nodes GLB does not say so, and a game would cull about half of a crown.
- **One plant.** The pieces of a plant (a tree's wood and leaves, a vine's stems and leaves) switch at the same distances.

![A tree of Tree's defaults, wood and leaves: the full mesh and its three levels, 8,688, 4,327, 2,152 and 1,064 triangles](../review/foliage-lods/tree.jpg)

![Ivy 3 m high, stems and leaves: the full mesh and its three levels, 10,494, 4,994, 2,496 and 1,248 triangles](../review/foliage-lods/ivy.jpg)

**How they are judged.** The kit policy's silhouette counts the pixels that are covered by half or more. Where the last level takes over, a plant is 24 pixels across and its leaves and stems are thinner than one: a vine 3 m high then has 2 such pixels in one view, its stems none, and the overlap says nothing. [`foliage_coverage.py`](../adapters/blender/foliage_coverage.py) compares the covered share of every pixel instead, at the same views, sizes and floor (0.65). For pixels covered whole or not at all it is the same number. Such a piece says `silhouettesMeasured: "by the covered share of each pixel"` in `studio.json`. By this measure another tree of the same kind has 0.24 to 0.51 and another vine 0.25 to 0.52.

Loose leaves can be so few that half of them, enlarged, are no longer where the leaves were. A piece that misses the floor by itself is judged together with the pieces of its plant that are built before it, as they are drawn, if it has at least 0.5 by itself. `silhouettesAlone` then keeps its own numbers. One of the plants below needs that: a tree with one leaf per point (0.78, 0.56 and 0.64 alone, 0.86, 0.71 and 0.76 with its wood). A standalone GLB has no other pieces and must pass by itself.

Lowest overlap over eight trees (3 to 14 m high, one with 1 leaf per point and the others with 4, leaves of 31 and 60 cm) and seven vines (1.5 to 4 m high on a wall and a trunk, leaves and cards, with and without stalks):

| Piece | `lod1` | `lod2` | `lod3` |
| --- | --- | --- | --- |
| Tree's wood | 0.98 | 0.94 | 0.87 |
| Tree's leaves | 0.85 | 0.68 | 0.73 |
| Climbing Stems | 0.86 | 0.83 | 0.66 |
| Ivy Leaves | 0.92 | 0.87 | 0.84 |

A woodland with Tree in place of MTree and ivy on its trunk bakes in ProcGen Studio with `--lods`.

**Limits.** Bare stems have the least room: their last level is close to the floor. In a Cycles render their open levels look darker than the full mesh, because one sees into the open side. No level is a hull or a picture, so a forest still draws an eighth of its triangles in the distance. The levels were looked at in Blender, not in a game.

### A sheet that faces away

A landform is an open sheet with one side, and the three [silhouette views](levels-of-detail.md#kit-lod-policy) all stand on one side of a piece: behind it, on Blender's +Y. For a closed piece that is every outline it has. A sheet whose slopes look the other way is seen from behind, where its faces are culled as a game culls them. Cliff is one: its face looks to the front. From the first view a 30 m cliff covered 0.8 % of the frame, in slivers under a pixel wide. Its `lod2` had 0.8938 on 437 pixels of which 50 differed, and its `lod3` passed with 0.9412 on 33 pixels of which 2 differed. No reduction held that view, and the face itself was never judged ([#1427](https://github.com/moritzbrantner/asset-tooling/issues/1427)).

Under `terrain` such a sheet is handed to the measure turned half round about the vertical, so the same views, sizes and floor judge the side it shows, its face included. The cliffs of Studio's `landforms` and `limestone-cliffs` then have 0.9997, 0.9967, 0.9971 and 0.9997, 0.999, 0.9963. A sheet faces away when, looked at level from where each view stands, its faces would show at least twice the area turned as they show as built (`facesAway`, `FACES_AWAY`). A sheet whose border lies level all round, such as a mesa or a volcano, shows exactly as much either way, and a canyon or a river valley nearly so: they are measured as built and their numbers do not change. Studio's cliffs show 10 to 57 times as much turned. A turned piece says so in `studio.json` (`silhouettesMeasured: "turned half round"`) and on stderr. The delivered meshes are not turned.

![What the three views cover of the landforms cliff where lod2 takes over: as built above, turned half round below. Grey is covered by the full mesh and the level, red by the full mesh only, blue by the level only](../review/cliff/coverage-lod2-behind-above-turned-below.jpg)

![The landforms cliff's four levels from the front: the solid levels that were built and refused above (7,938, 3,809, 1,824 and 793 triangles), the sheet's levels below (7,938, 3,952, 1,968 and 976)](../review/cliff/levels-before-above-after-below.jpg)

This judges a sheet from where it is seen. It does not make a sheet fit to be looked at from behind: no level of a one-sided sheet is.

### Baked surfaces

Keep relief that changes outlines, contact and traversal in the mesh. The `baked` profile targets 65% of the source triangles at the closest level, then halves the budget at each switch. If a silhouette misses the solid coverage threshold, the producer retries at 85% near detail before rejecting the piece. Each level samples the original independently. The baker unwraps it, combines the source materials into one opaque surface and stores its normal in glTF object space. Its colour, normal and packed occlusion/roughness/metallic maps use the same UVs. Consumers must honour `extras.normalMapSpace` as render-engine does. Keep the unmodified authoring mesh for edits and material selection. Use `terrain` for intact height grids and a foliage profile for cutouts.

The near map follows the shared surface area rule in local metres, capped at 512 pixels per side. Each subsequent map halves its edge down to 64, or to the smallest size on which the level's UV islands still fit: a field of many stones needs a larger one. Separate maps let a fixed or Low package omit larger images. In `studio.json`, inspect `bake` for the source hash, original triangle count, source-to-near silhouette, recipe and per-level costs. The `rgba8Bytes` estimate counts three uncompressed base images without mipmaps. The manifest measures encoded bytes. Sum unique resource paths when comparing downloads.

Before enabling another group by default, compare the same source with and without baking. Use Worldgen's `studio_load` example for both quality tiers and its `--studio` flight for the close view and switches. Check physical borders and collision separately. Normal maps cannot recover silhouettes, and image decoding can outweigh mesh savings on small assets. Run the standalone prop test with `BLENDER_TESTS=1` and the configured Blender.

### Limits and verification

For Studio inputs the source digest and length must match. The [kit policy](levels-of-detail.md) checks actual triangles, tier switches and rendered coverage before the destination is renamed. A budget or silhouette error identifies the piece and level. Inspect its topology and choose a suitable strategy. Very small meshes can be irreducible. Rigged meshes, clips, morphs and unrealized GPU instances need other workflows. The command does not create collision, streaming or gameplay data.

The same file grows a tree, a sparse tree and an ivy, builds their levels and checks that another tree is refused as a level.

Run the real integration checks with `STUDIO_HAMLET=/path/to/hamlet STUDIO_BUSH=/path/to/bush.glb bun test test/blender/recipes/studio-lods.test.ts`. Use the hamlet workflow in ProcGen Studio and a bush of leaf cards over a closed core, such as the woodland hawthorn from before [#1494](https://github.com/moritzbrantner/asset-tooling/issues/1494). The regrown bushes have stems for a core and levels of their own, so this profile refuses them. The checks cover replay, source identity, material slots, bush core and leaf cards, fixed packing and corrupt inputs. With `BLENDER_TESTS=1` and no Studio, the same file checks the profile table against the library's listing, and builds a small run that names our groups: a two-material canyon sheet keeps every border point at each level and gets the files of the same sheet under Infinigen's name, and Flower builds as foliage. A Cliff at the size of Studio's `landforms` builds its levels with its border whole, measured turned, and a test without Blender tells a cliff that faces away from the same cliff the other way round and from a canyon.

Known gaps: a mesh that another group makes from a cliff (a rock field, a simplified mesh) has another profile and is still measured as built, so Studio's `baked-cliffs` stops at `--lods` on its `simplified` piece ([#1446](https://github.com/moritzbrantner/asset-tooling/issues/1446)). The `terrain` reduction folds a few triangles of a sheet over at its far levels, 7 of 976 in the `landforms` cliff's last ([#1447](https://github.com/moritzbrantner/asset-tooling/issues/1447)).

## Stock for game props

[Stock](../adapters/blender/geometry_nodes/stock.py) supplies reusable groups for the [game assemblies](https://github.com/moritzbrantner/procgen-studio/tree/main/projects/geometry/game-parts). Cut Stock and Turned Stock use full dimensions in metres. Taper scales the upper end before rotation. The turned wall uses a whole number of texture repeats to close the seam. Repeat Part realizes the original and its copies. Fit Parts joins up to twelve meshes, including other assemblies. Part Bounds encloses just its input, so it can follow a blade while excluding the grip.

Use the Geometry project's bake command, then `bun scripts/finish-stock.ts RUN OUT`. The [finisher](../scripts/finish-stock.ts) reads the run's geometry.json. It writes the display mesh with embedded base colour and normal tiles and MikkTSpace tangents. The collision, hit and hurt outputs each have their own mesh. Part Bounds exports a box. Wheel Bounds exports an X-axis cylinder for collision. Use parts.json to select the files for this build. All share local glTF coordinates in metres, Y up. The games decide which volumes to use and when. A single axis-aligned box suits simple rigid parts. It will enclose gaps in compound shapes.

To add a finish, append a colour in FINISHES so existing numeric selections stay stable. Define any new relief in the finisher's surface function and regenerate the Studio graphs from their lists. Keep patterning in texture space and check the glTF validator result and the final silhouette. The Studio integration test exercises the finisher and checks a deliberately miswired striking surface.

[Radial Repeat and Wheel Bounds](../adapters/blender/geometry_nodes/radial.py) work on the same part meshes. Place the original off the rotation axis, then choose its axis, count and starting angle. Count includes the original. Wheel Bounds takes the centre and width of the tyre mesh and half its larger Y or Z extent as the radius. Connect the tread or rim alone to avoid widening it by the hub. Its twelve sides give the exported collision mesh 44 triangles. The local bounds and shape in parts.json also describe an analytical cylinder. A cylinder also fits a round shield’s hurt volume.

For arches, open containers and other compound contact surfaces, connect separate Part Bounds outputs to Fit Parts. Name the final node `collision`, `hit` or `hurt`. The finisher checks each direct input against the run’s Part Bounds outputs and records the local min/max of each named box in `parts.json`. Use the individual `boxes` for a `compound` shape. Its overall min/max enclose the gaps as well. The same geometry travels as one GLB for inspection. Each box contributes twelve triangles.

Chamfered Stock's **Bevel** cuts a single flat chamfer before projecting UVs. The width is in local metres and is limited to 40% of the narrowest dimension at either end. Zero preserves the original square section. Use it where a corner catches light, such as a stone sill, porch beam or stair tread. A later Place Part scale stretches the chamfer too. The [regional houses](https://github.com/moenarch-games/kit-houses/blob/main/houses/README.md) use it selectively alongside square framing, round flues and individually fitted arch stones.

### Surface Sides

Use this [mesh group](../adapters/blender/geometry_nodes/techniques.py) on a surface with known winding. Connect the outward-facing mesh to **Part**. **Lining** optionally supplies a complete interior already oriented for viewing from inside.

| Mode | Without a lining | With a lining |
| --- | --- | --- |
| 0 · Outside (default) | Part | Part |
| 1 · Inside | Part with faces reversed | Lining as authored |
| 2 · Both | Part plus a reversed copy | Part plus Lining |

For a thin awning or banner, select 2 and leave Lining empty. This doubles the triangles, preserves corner UVs and keeps shared material settings unchanged. Enable backface culling in the renderer. The two faces occupy the same plane and the reverse view mirrors lettering. Supply a separate reverse print if it needs to read from both directions. An input with no mesh faces counts as empty.

For an enclosure, reverse the plain shell with mode 1, then fit the interior trim with its usual normals. Feed that assembly to Lining on a second node set to 2, as in the [regional houses](https://github.com/moenarch-games/kit-houses/blob/main/houses/README.md#choose-the-camera-side). This avoids duplicating the exterior fittings. The node does not infer a building's inside, add thickness, cut doorways or modify collision. Recheck both camera directions after any mesh reduction.

### Varied Array

Use this stock group for a row of fence boards, a roof of individual slates or a shelf of assembled vessels. Feed **Part** a mesh with its pivot at the origin. Connect **Alternate** for a second shape or finish with the same pivot convention. **Chance** is the probability of choosing the alternate in each cell. Without it every cell uses Part. Fit Parts can combine a vessel, handle and lid before the array so they move together.

- **Count** pieces run along **Pitch**. **Rows** starts another run every **Stride**. Both steps are vectors in metres and both counts range from 1 through 64. One row, no alternate and zero variation give the placement of Repeat Part.
- **Stretch** is the maximum fractional change per local axis. **Tilt** is the maximum XYZ Euler rotation in radians. **Offset** is the maximum displacement in metres along the array axes. Each varies independently in both directions. Place Part can rotate or move the finished array.
- **Grain** shifts the entire copy's tiling `UVMap` by up to that many repeats in each direction along positive U and V. Its scale and seams stay intact. Leave it at zero on meshes without that layer, lightmaps, atlases or surfaces whose pattern must align.
- **Seed** uses Seeded Value at index `64 * row + column`, counting from zero. Slots 0–2 drive position, 3–5 rotation, 6–8 scale, 9 the alternate and 10–11 the texture shift. Changing the counts keeps the draws for existing cells. Altering the pitch still moves the cells.

Keep clearance in the pitch for the largest tilted part. The node realizes the copies and has no collision solver. For a planted row, model the feet at Z = 0 and leave vertical offset and X/Y tilt at zero. Keep structural contacts on a separate branch if the variation is decorative. Check triangle counts after realization.
