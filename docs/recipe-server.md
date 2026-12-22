# Recipe server

The local server a workbench previews recipe edits through ([#1067](https://github.com/moritzbrantner/asset-tooling/issues/1067), slice 3 of the authoring-foundations epic [#1041](https://github.com/moritzbrantner/asset-tooling/issues/1041)). The owner decided that the workbench runs the real Blender recipes, with no TypeScript port of the generators ([#1014](https://github.com/moritzbrantner/asset-tooling/issues/1014)). This server lists the recipes that have parameter manifests and the registered operations. It runs a piece or variant of a recipe with edits, seeds and pinned components through the generation cache and the [component builds](partial-regeneration.md), saves manifest edits and cancels runs. Blender runs on a **warm Blender**: the same `external.blender.script@1` runs, byte for byte, without starting Blender for each.

The workbench page itself is slice 5 ([#1014](https://github.com/moritzbrantner/asset-tooling/issues/1014) slice 1, [#1046](https://github.com/moritzbrantner/asset-tooling/issues/1046)). Transformations as operations are slice 2.

| | |
| --- | --- |
| Server | [`scripts/recipe-server.ts`](../scripts/recipe-server.ts) (`recipeServer`, `RECIPE_FAMILIES`) |
| Warm Blender | [`src/blender-warm.ts`](../src/blender-warm.ts) (`WarmBlender`, `installWarmBlender`), [`adapters/blender/warm_runner.py`](../adapters/blender/warm_runner.py) |
| Origin check | [`src/local-server.ts`](../src/local-server.ts), shared with the Material Studio's playground ([`scripts/material-playground.ts`](../scripts/material-playground.ts)) |
| Tests | [`test/recipe-server.test.ts`](../test/recipe-server.test.ts) (no Blender), [`test/blender/recipe-server`](../test/blender/recipe-server/recipe-server.test.ts) (`BLENDER_TESTS=1`) |

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/recipe-server.ts [--port 4175] [--work <dir>] [--workers 2] \
  [--check first|always|off] [--cold] [--page <dir>]
```

It listens on 127.0.0.1 only. A request that changes anything (a run, a save, a cancel) is refused with 403 when a browser sends it from another origin, so only the server's own page (`--page`) or a script on this machine can make one. Outputs, caches and workspaces live under `--work` (default `.artifacts/recipe-server`), never in a kit build's. Every Blender step shares one generation cache there. The directory is disposable: delete it to reclaim the space, and the next runs rebuild what they need.

## Endpoints

| Request | What it does |
| --- | --- |
| `GET /api/info` | The warm Blender (processes, runs, kills) and each recipe's warm verdict this session; the runs. |
| `GET /api/recipes` | The recipes with manifests: family, manifest path, the kit build that reads it, pieces or variants, named builds. |
| `GET /api/recipes/<recipe>` | One recipe's parameter listing: `recipe-parameters-v1` for the trees and pines (what `bun scripts/recipe-params.ts` prints), the family's own listing for the house, fences and field paths; plus `server`: the builds and the lockable components. |
| `GET /api/operations` | Every registered operation (139 today), with its ports and JSON-Schema parameters: the descriptors the package's operation and recipe modules export (`mesh.high-to-low.*` among them) and the Outpost house family's. |
| `POST /api/runs` | Start a run; `202` with the run. With `?wait=1`, the finished run. |
| `GET /api/runs/<id>[?wait=<s>]` | A run: status, stages, outputs, Blender steps, error. |
| `POST /api/runs/<id>/cancel` | Cancel it: a queued run never starts, and a running one stops (a warm Blender run in flight is killed). |
| `GET /api/objects/<sha256>` | An output of a run (GLB, RGBA8 image, JSON) by its hash. |
| `PUT /api/recipes/<recipe>/manifest` | Save a whole manifest once its family's validator accepts it. |
| `POST /api/recipes/<recipe>/accept` | Write a run's edits (`set`, and `seeds` for a variant) into its piece or variant, validated, and save. |

A failed request answers `{ error, path, reason }`, where `path` is the JSON path of what is wrong (`$.request.set['grow.cards']`, `$.pieces.sapling.params['grow.cards']`, `$.variants.rail-fence.params.rails`). Recipes are `greyhaven-trees`, `greyhaven-pines`, `outpost-house`, `fence-wall` and `field-path`.

### A run

```json
{ "recipe": "greyhaven-trees", "piece": "birch", "individual": 1,
  "set": { "height": 11.5 }, "seeds": { "foliage": 7 },
  "build": "structure", "pin": { "run": "r12", "components": ["structure", "bark"] }, "channel": "drag" }
```

- `piece` (trees, pines) or `variant` (house, fences, field paths) names what to build, and `set` edits its values by the manifest's keys. Each edit is checked against its descriptor before anything runs.
- `seeds` reseeds named seed groups. Seed groups need a component build, so a piece that builds whole refuses them.
- `build` names a build:
  - `structure`: what a slider shows while it drags. For the trees it is the grown skeleton (`structure.json`). For the house it is its plan. For the fences it is their five untextured pieces.
  - `lod0`: full detail, built on release. A grown tree builds its skeleton, barks, foliage and LOD0 assembly. A simulated tree uses its baked wood to build the level.
  - `all`: everything (the default).
  - A list of stage ids builds those stages and every stage they read.
  - `structure` needs components. Simulated oak and beech, the pines and the bare dead oak build whole levels.
- `pin` keeps components from an earlier run of this server by their recorded evidence ([preservation](partial-regeneration.md)). A manifest component stands for its stages (`bark` is `bark.lod0`…`bark.lod2`). `preserve` takes the evidence itself, for instance from an earlier session's `record`. A pin the request contradicts fails the run and says why.
- `channel`: a run on a channel cancels that channel's earlier runs. While a slider drags, each new value replaces the last. On release, the full build replaces the last skeleton.

Runs execute one at a time, in order. A finished run reports:

- `stages`: each stage's status (`executed`, `reused` or `preserved`), its output, the elements it generated, the bytes it wrote and its observations;
- `outputs`: each stage's AssetRef with a URL;
- `totals` and the canonical `record` (`component-build-v1`);
- `blender`: how each Blender run was satisfied.

The grown trees, the house, the fences and the field paths build as components. The pines and the dead oak build one recipe run per level. For the simulated oak and beech, the server runs the kit's fused wood, high-to-low simplify, game wood and `keep-uv1` bake before building the requested levels. Each of `lod0`, `lod1` and `lod2` reads that same bake. For example, request `"build": ["lod2"]` to preview just the far mesh. The generation and operation caches reuse the wood and any requested levels whose build inputs match an earlier run.

## The warm Blender

Every cold step starts `blender --background --factory-startup` to probe its version and hash its executable, then starts Blender again to run the recipe. These starts cost about 1.3 s per tree stage on Blender 5.2.2. The warm server keeps a few processes of the configured Blender running ([`warm_runner.py`](../adapters/blender/warm_runner.py)), connected to the server over a localhost socket that accepts only their own random tokens.

- **The same run.** A request runs `script_runner.py`, the cold backend's own runner, as the cold launch runs it. It gets the cold launch's `sys.argv`, the spec's directory as working directory and the cold launch's environment (the search path, the temporary directory, the offline flags). The runner's bytes are checked against their SHA-256 for every request. The recipe and every input are checked against the spec by the runner itself, as for a cold run. So an edited recipe is always what runs: nothing is cached between runs but Blender and Python themselves.
- **Isolation.** Before every run, Blender is restored to its `--factory-startup` state (`wm.read_factory_settings`: a fresh startup scene, default preferences and add-ons), so no data block, name or setting of an earlier run remains. The runner runs as `__main__` in a fresh namespace. Its working directory, `sys.argv`, `sys.path`, `os.environ` and standard streams are put back after it. The runner's `os._exit` becomes the run's exit status instead of ending the process. A process is replaced after 200 runs.
- **The backend's identity.** `installWarmBlender` makes `external.blender.script@1` run on the warm Blender in the server's process. The backend keeps its id, version, cache sources and environment components (the warm probe is the runner's own probe, computed once per runner and executable). So a warm run has the cold run's generation-cache key and receipt, and goes through `generateAsset`, the generation cache and the component builds unchanged. The backend module is not edited, so no kit's cache key moves.
- **No leftovers.** `close()` resolves once the processes are gone. They also end with the server's process, on Linux even when it is killed in the middle of a run (`PR_SET_PDEATHSIG`); elsewhere a killed server's Blender ends after its run.
- **Cancelling.** A cancelled run kills the process running it, and a new one starts. With two processes (`--workers 2`, the default), the next run starts warm on the other at once.
- **Reloading.** A recipe edit is picked up by the next run, with no restart. The trees read their sources per build. The Outpost house and the fences re-read theirs once a file changes. Manifests are read per request. An edit to the server's own TypeScript needs a restart, and so does a new `warm_runner.py`, though the pool replaces its processes when it sees one.

### Warm is cold, or the recipe runs cold

A warm run's output must be the cold run's, byte for byte. With `--check first` (the default), the first run of each recipe in a session also runs cold, side by side, and the output and observations are compared. A recipe here is the SHA-256 of its script and of the Python files it declares, and the job it does: a component recipe's `component` argument (`greyhaven_trees.py#foliage`, `outpost_house.py#module`) or a geometry step's group (`mesh_operations.py#Simplify Mesh`).

- Identical: that recipe runs warm from then on.
- Different, or the warm run failed: it runs cold from then on, and every run of it says why (`"mode": "cold", "reason": "the warm output (…) differs from the cold output (…)"`).
- Either way the cold output is the one returned, since the cold run is the authority.

`--check always` checks every run, and `--check off` trusts warm. `COLD_ONLY` in [`src/blender-warm.ts`](../src/blender-warm.ts) names recipes that always run cold; it is empty, because no recipe checked so far differs. The fallback's test is a fixture recipe whose bytes depend on its process ([`process_id.py`](../test/blender/recipe-server/process_id.py)).

Checked identical (`--check always`, every run compared; [`test/blender/recipe-server`](../test/blender/recipe-server/recipe-server.test.ts)):

- `greyhaven_trees.py`: every component of the sapling (structure, three barks, foliage, three assemblies) and the bare dead oak's whole run;
- `greyhaven_pines.py`: the pine sapling;
- the Outpost houses' `outpost_house.py` modules, materials, far geometry and far bake, `lod.py` and `lod_silhouette.py` (the long house and the gable house, every level);
- `fence_wall.py`'s pieces and materials (the rail fence, the paddock fence, the stone wall).

The suite also compares warm sapling components and the simulated oak's warm LOD0 with cold builds using the same inputs.

## Preview latency

These CPU and Blender timings come from the same edit sequence sent to a cold server and then to a warm one on 2026-12-09 (16 cores, 30 GB). The oak rows measure the earlier grown form, before its switch to simulated growth. Load is the one-minute load average when each request started. Other agents share the machine.

| Edit | Cold | Warm | Load (cold / warm) |
| --- | --- | --- | --- |
| Oak skeleton after a height edit (`structure`) | 4.57–4.60 s | **3.37–3.41 s** | 1.7–2.4 / 1.1–1.2 |
| Oak full LOD0 after a height edit (`lod0`, all six stages) | 18.29–18.42 s | **11.06–11.17 s** | 1.3–1.6 / 1.2–1.3 |
| Oak LOD0 after its skeleton (`lod0`, structure reused) | 13.82–13.95 s | 7.76–7.83 s | 1.7–2.3 / 1.1–1.2 |
| Oak palette edit (`grow.sun`, `lod0`: the assembly) | 4.40–4.41 s | 3.08–3.11 s | 1.2–1.3 / 1.3 |
| Long house, first `lod0` (13 stages) | 17.32 s | 4.97 s | 1.3 / 1.3 |
| Long house palette edit (`palette.planks`, `lod0`) | 2.52–2.53 s | 1.18–1.19 s | 1.4 / 1.3 |
| Long house palette edit, every level (materials, bake, five assemblies) | 7.38–7.84 s | 6.02–6.15 s | 1.2 / 2.9–4.1 |
| Stone wall end piece (`end.width`, `lod0`) | 1.47–1.48 s | 0.25 s | 1.2 / 4.7 |
| Stone wall material (`palette.stone`, `lod0`) | 1.83–1.84 s | 0.53 s | 1.2 / 4.7 |

The gate was a tree skeleton under 5 s and a full LOD0 under 20 s after an edit. Warm, the skeleton takes 3.4 s and the full LOD0 11.1 s. What is left is the recipes' own work: growing the oak's skeleton takes about 3.1 s, its foliage about 3.8 s and an assembly about 3.0 s. The house's palette edit at every level is mostly its far bake.

## Previews and the kit

A saved manifest is what the kit build reads. `PUT …/manifest` and `POST …/accept` write it only once its family's validator accepts it, and leave a manifest with the same canonical JSON untouched. They write it as the repository writes manifests: two-space indents, with plain arrays and short objects on one line. JSON has no `1.0`, so a value written that way comes back as `1`, the same manifest canonically. The kit build's runs from a saved file are the runs of the edited manifest: the same specs, cache keys and bytes, with every other piece's runs unchanged (`test/recipe-server.test.ts`).

A simulated tree preview serves the kit's finished level GLB before KTX2 texture compression, including its baked wood maps. The recipe server test compares warm oak LOD0 after a height edit with the kit build of the saved manifest.

Grown tree previews apply edits through the component build. For structure, bark and palette edits, LOD0 is byte for byte the kit build's run of the saved manifest (checked for the sapling). For foliage edits, the component build reuses the trunk fitted to the piece's unedited crown ([Greyhaven trees: partial regeneration](greyhaven-trees.md#partial-regeneration), #139). The kit build refits the trunk to the edited crown. A preview of `grow.cards` 130 → 200 on the sapling and the kit built from the saved manifest differ by that fit.

## Not yet

- The workbench page (slice 5): it serves through `--page`, from the server's own origin.
- Component builds for the pines and the bare dead oak (#1045, slice 4 of #1041), and with them a `structure` build.
- Running a single registered operation, or a stage on its own inputs, through the server.
