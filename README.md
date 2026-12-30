# asset-tooling

Reproducible, traceable tooling for generating and processing game and application assets.

Visual authoring starts from the existing [style reference index](docs/style-references/README.md) and the consuming game's actual camera, with technical validity and owner visual approval kept separate.

The repository treats generated and processed assets as build artifacts. Generation intent, generator/model identity, declared dependency bytes, execution environment, outputs, processing observations, and replay evidence are recorded so reproducibility can be tested instead of assumed.

Browse the [asset gallery](https://moritzbrantner.github.io/asset-tooling/), [kit and recipe documentation](docs/), [rolling release definitions](releases/), and [source catalog](catalog/) for the current assets and their provenance.

## Review current assets

Start with the [asset gallery](https://moritzbrantner.github.io/asset-tooling/). It links directly to the [Ranger animation comparison](https://moritzbrantner.github.io/asset-tooling/compare/ranger/) and the [Warden icon review](https://moritzbrantner.github.io/asset-tooling/review/warden-icons/). Compare at the intended camera, animation frame and action-bar size before requesting a new generator or foundation capability.

During experimentation, generated outputs are replaceable **current** work, not a series of required release versions. Each experimental bundle has one rolling release named after it (for example `humanoid-ranger-male`) whose assets are replaced in place (Decision 7.1.5). The public Ranger comparison shows that release at Pages build time and identifies it in the caption by its tar hash; a local build can supply any working Ranger tar. It does not automatically inspect uncommitted local candidates. Once a consumer accepts an artifact, that consumer deliberately updates its input. Source licenses and the checks needed to load compatible assets remain separate from disposable-output history. See [Decision 7.1.4](docs/decisions/atlas.md).

## Publishing a rolling release

Rolling releases publish themselves from CI (#397). Merging a change starts the [`Publish rolling releases`](.github/workflows/publish-releases.yml) workflow on `main`. It rebuilds every release whose sources the push changed and replaces that release's assets in place with `gh release upload --clobber`, under the release's one name, then deletes any asset of that release the build did not produce, so a rolling release always matches its latest build. It creates numbered `<release>-v<N>` releases only for a consumer that follows the release with Renovate (below). Workers do not hand the owner upload commands for these releases.

- **Which releases.** Each release has its own [`releases/<release>.json`](releases/), which [`scripts/publish-release.ts`](scripts/publish-release.ts) reads into `ROLLING_RELEASES`: its build script, what its job needs (Blender, LFS, a pinned 3d-lab processor, KTX-Software and a longer timeout for the two Ranger figures, #399). A release's sources are its own `releases/<release>.json`, its build script and that script's local imports, the repository files they name (for example `adapters/blender/outpost.py` or `catalog/storage.json`), the repository paths in its `args` (for example an [icon set](docs/icon-kits.md)'s directory), the Blender runtime and LFS payloads when the build needs them, and `scripts/pack-asset-bundle.ts`. For dependency changes the planner compares both package/lock snapshots, follows changed transitive package families and matches their imports against release sources, including shared acceptance dependencies; unknown impact conservatively rebuilds all affected releases. The workflow installs the managed Blender release in `adapters/blender/release.json`, verifies the archive SHA-256 and caches it by manifest hash, keeps each Blender release's generation cache between runs so unchanged Blender steps are reused ([docs/cache.md](docs/cache.md#shared-cache-directory)), and hydrates `assets/canonical/` for the builds that read catalog payloads.
- **What it uploads.** Every top-level file of the build output: the tar, its `.sha256`, `export.ref.json`, `lineage.json`, descriptors and the flipbook PNGs. `export.ref.json` goes last, so a consumer keyed on it never sees a new ref beside the old tar. Beside an unchanged tar it uploads only the files whose bytes changed, and keeps the live `lineage.json` when the new one differs only in values: that would only record that another source revision built the same bytes (#874). A `lineage.json` with other fields or entries is uploaded (#1312).
- **Gallery refresh.** The workflow dispatches `pages.yml` once after the publication matrix finishes, including partial failures. Push-triggered Pages validation runs independently.
- **AMD runners.** A Blender build has other bytes on Intel than on AMD, so a Blender release is built for publishing on AMD runners only; a job on another processor hands the release to a new run ([what a publish compares](docs/blender-script.md#the-same-bytes-on-every-runner), #1282).
- **Checks first.** It verifies the tar against its `export.ref.json`. When the live release already holds the same tar, it uploads only the files whose bytes differ from the live ones (by GitHub's asset digest), such as re-encoded download textures or clips; with none, it uploads nothing. A consumer that pins the release (below) must already pin the new build, on its default branch or on its open `agent/repin-<release>` branch. Otherwise the job fails and publishes nothing, so a known consumer is never handed content it cannot load.
- **The game's loaders.** Before any upload, [`scripts/check-game-loaders.ts`](scripts/check-game-loaders.ts) loads every entry whose files differ from the live release (#691): through three's `GLTFLoader` with the meshopt decoder and a `KTX2Loader` in real Chromium, as moenarch-games/mmorpg's web client configures them, and through mmorpg's native path ([`consumers/mmorpg-native`](consumers/mmorpg-native), the game's meshopt/quantization decoder, `basisu` transcoder and `gltf` crate at its versions). An entry the game could not decode fails the job and nothing is published. A pull request that changes a release's own sources (not only the shared lockfile or packer) runs the same build and check as `release-consumer` in Validate. Run it locally with `bun scripts/check-game-loaders.ts <out> [--live <release>]` (needs Cargo and `bunx playwright install chromium`).
- **Production Studio review.** After the publish, the workflow's `review` job submits every new or changed entry of the published release to the owner's hosted Production Studio as a new task or a revision of the asset's task, with the release's processing-profile facets; unchanged bytes are a no-op, unsupported releases are listed in the job summary, and nothing is approved automatically ([docs/production-studio-submission.md](docs/production-studio-submission.md), #906). A manual dispatch takes `-f review_entries='*'` to submit every entry of the release.
- **Manual rebuild.** Run `gh workflow run publish-releases.yml -f release=<release>`, or use **Run workflow** in the Actions tab. Use it to retry a release or to publish a build that merged but was never uploaded. Dispatches publish only from `main`.
- **Not yet in CI.** `MANUAL_RELEASES` names the releases CI cannot build, and why: `greyhaven-starter` and `farm-crops`. Their publishing still ends with the owner's upload commands, which `prepare-release.ts` prints.

Inspect the latest commit's plan from its checkout with Bash and Bun.

```bash
base=$(git rev-parse HEAD^1)
bun scripts/publish-release.ts plan --changed <(git diff --name-only "$base" HEAD) --base "$base" --explain | jq .
```

`--explain` adds `reasons` to each selected release. A path match names the changed path and the release source that matched it. For transitive sources, `from` identifies the referring file. For dependency changes, `chain` starts with a changed package and ends with the package used by the build or a shared publish step, with `from` identifying its use. A fallback names the rule that required a conservative rebuild. The command only reads the checkout and emits JSON. With `--explain` omitted, it prints the matrix used by CI.

Some consumers pin a rolling release, either by their own copy of its `export.ref.json` or by its tar sha256. A pinned consumer fails as soon as the release assets are replaced. [`consumers.json`](consumers.json) lists the consumers of each release: the repo, the pinned files, and how each file pins the release. A `tar-sha256` pin replaces the first sha256 after its `after` anchor, and a `manifest-sha256` pin does the same with the bundle manifest's sha256, which `export.ref.json` names. An `export-ref` or `file` pin is a copy of that release file. An optional `format` command runs in the consumer checkout after the rewrite. An entry with `"pinned": false` reads the live release and needs no re-pin. Update the list when a consumer adds or drops a pin.

When the publish job refuses a release because of a pinned consumer, it keeps the exact build as a workflow artifact named after the release. Download it with `gh run download <run id> -n <release> -D <dir>` and prepare the re-pins:

```sh
bun scripts/prepare-release.ts <release> <artifactsDir> [--downloads <dir>] [--dry-run]
```

`<artifactsDir>` holds the build: one `<name>.tar` with its `.sha256`, `export.ref.json`, and any other top-level release JSON such as `lineage.json` or `<name>.descriptor.json`. `--downloads` defaults to `<artifactsDir>/downloads`. The script:

1. verifies the tar against its `export.ref.json` with `pack-asset-bundle.ts --verify`;
2. finds the release's pinned consumers in `consumers.json`;
3. clones each one to `~/.cache/agent-work/<repo>-repin-<release>`, rewrites its pins on `agent/repin-<release>`, pushes, and opens (or updates) a **draft** PR titled `Re-pin <release>`;
4. prints how to publish, then one line that marks the re-pin PRs ready and lands them. For a release CI builds, that is a re-run of the refused job or `gh workflow run publish-releases.yml -f release=<release>`. The re-run rebuilds the same commit and now finds the re-pin branch pinning it. For a release in `MANUAL_RELEASES`, it prints the owner's `gh release upload … --clobber` commands for the bundle files and the downloads, and `gh workflow run pages.yml`.

It never uploads. Once the release is replaced, the coordinator runs the land line, so a consumer is red only between the publish and its re-pin landing. `--dry-run` verifies the build and prints the commands without cloning or opening PRs.

### Following a release with Renovate

A consumer can avoid re-pins entirely (Atlas Decision 7.1.8). Its `consumers.json` entry says `"updates": "renovate"` and names its `pinFile`, and nothing else. For such a release, every publish whose tar, or any other file by the rule above, differs from the newest version also creates an immutable `<release>-v<N>` release with the same files (`--latest=false`). A dispatch whose build is already live creates the first version if none exists. Publishing never waits for these consumers. Retention deletes versions this workflow made past the newest five unless a consumer's pin file on its default branch still downloads them; when a pin file cannot be read, nothing is deleted.

The consumer pins one version in its `<release>.pin.json`, with these three keys in this order:

```json
{
  "release": "zoo-scenery",
  "tarUrl": "https://github.com/moritzbrantner/asset-tooling/releases/download/zoo-scenery-v1/zoo-scenery.tar",
  "tarSha256": "<sha256 of the tar>"
}
```

It reads any other release file it needs (`lineage.json`, descriptors) from the same versioned release and checks it against the tar, so it commits no copies.

A consumer that downloads a release file by file, because it needs files the tar does not hold or only some of them, pins the version's `SHA256SUMS` instead: `filesUrl` and `filesSha256` in place of `tarUrl` and `tarSha256`, in the same order.

```json
{
  "release": "humanoid-equipment",
  "filesUrl": "https://github.com/moritzbrantner/asset-tooling/releases/download/humanoid-equipment-v1/SHA256SUMS",
  "filesSha256": "<sha256 of SHA256SUMS>"
}
```

`SHA256SUMS` lists the sha256 of every other file of its version, so one changed file changes the pin. The consumer checks the list against the pin and each file it downloads against the list. The publisher adds the list and its own `SHA256SUMS.sha256` after every other file, so Renovate cannot move a pin to a version that is still being filled. Only `<release>-v<N>` versions have the list, not the rolling releases. A version made before the lists gets one at the next publish that finds it current.

The consumer's Renovate config extends `github>moritzbrantner/asset-tooling//renovate/asset-releases`. Renovate then finds the newer `<release>-v<N>`, reads the new sha256 from its `<release>.tar.sha256` or `SHA256SUMS.sha256`, rewrites the URL and hash, and merges the PR when the consumer's CI is green.

### Releases no active consumer fetches

`bun scripts/report-unconsumed-releases.ts` compares `consumers.json` with `ROLLING_RELEASES` and lists the releases no active consumer fetches. It only reports: a new kit starts without a consumer, and deleting a release stays an owner action. moenarch-games/arpg is paused, so its entries stay in the register but do not count as active (`PAUSED_CONSUMERS` in the script).

As of 2026-12-24, 16 of 79 rolling releases have no active consumer:

- `combat-effects` (paused: moenarch-games/arpg)
- `farm-structures`
- `feedback-kits`
- `gravestones`
- `greyhaven-marsh-plants`
- `puzzle-tiles`
- `raid-effects`
- `resident-clothing`
- `reward-effects`
- `settlement-bridges`
- `settlement-facades`
- `spike-traps`
- `village-garden`
- `villagers`
- `young-residents`
- `zoo-hud`

Before removing anything, check the uses the register leaves out. These are not games, so a publish does not wait for them:

- render-engine's showcases pin releases by tar sha256 in its `scripts/fetch-kits.sh`, including `combat-effects`.
- The settings playground pins `greyhaven-nature` and the old `humanoid-ranger-male-v9` in its `scene-kit.lock.json`.
- my-farm builds `farm-structures` and `feedback-kits` from a checkout of this repository instead of fetching the releases.

## Stability

The reusable core has completed its first stabilization milestone. Published schema versions are immutable compatibility contracts, CLI exit semantics and the deliberately small root programmatic API are protected by deterministic tests, generation cache reuse is fail-closed and content-addressed, and the package shape is validated without publishing it.

The same public CLI/spec boundary is proven by merged Zoo and Medieval consumers. `bun run stability:check` exercises the local compatibility/package/reproducibility gate, while the hosted `Stability` workflow reruns the current `asset-tooling` head against exact accepted consumer commits, external processor revisions, and the pinned workflow-editor/workflow-runner conformance pair recorded under `stability/`.

The package remains `0.1.0` until a stable release is intentionally cut; stabilization readiness does not publish or tag a release by itself. See `docs/stability.md`.

## Local tool setup

[`mise.toml`](mise.toml) lists the tools at their latest stable releases (Bun, Python with uv, Git LFS, gh, jq, ripgrep): `mise install && mise run setup` installs them, the Bun and Python dependencies into the repository's `.venv`, and the managed Blender release named in `adapters/blender/release.json`, which it exports as `ASSET_TOOLING_BLENDER`; `mise run setup:ffmpeg` adds FFmpeg. Run `mise run doctor` to inspect readiness, `mise run setup:previews` for the preview profile, and `mise run setup:comfyui:cpu` or `mise run setup:comfyui:nvidia` for optional ComfyUI setup. See [local tool setup](docs/local-tool-setup.md) for pinned versions, host prerequisites and model-acquisition boundaries.

## Generation

The generation architecture supports the same provenance model across:

- deterministic/seeded procedural generators;
- consumer-owned Blender scripts declare the exact version of the configured Blender (`external.blender.script`, see `docs/blender-script.md`);
- groups from the reviewed Geometry Nodes library run as pinned, replayable producer steps: list the groups' interfaces with each geometry socket's kind (mesh, curve, points, instances, any, or a material), run one group on input values and geometry of the right kind, and receive each output as a GLB (meshes, instances) and a JSON sidecar (point clouds, curves with their evaluated polylines) with a receipt (`asset-tooling/operations/geometry-nodes`, `bun scripts/geometry-nodes.ts`, see `docs/geometry-nodes.md`);
- one reusable finishing recipe that inspects an editable source (a catalog glTF or an authored `.blend`), applies only declared Blender repairs, records them with the source lineage and promotes the finished GLB only when every step passes (`asset-tooling/recipes/finishing`, see `docs/finishing-recipe.md`);
- local model-backed generators such as Stable Diffusion (images) and Kokoro (speech);
- utility backends used to prove contracts.

`builtin.procedural.svg-scatter` is the deterministic procedural reference backend. `model.stable-diffusion.diffusers` consumes a hash-pinned local Diffusers pipeline bundle. `image.edit@1` is the provider-neutral masked image edit (object removal, clean plates) with a deterministic local fill provider. `world.generate@1` is the provider-neutral world-generation operation (image, multi-image or video conditioning to optional splat, visual mesh and collider mesh outputs).

Model generation is offline and fail-closed: model acquisition is separate from generation, and undeclared cache/network dependencies are not accepted as reproducibility evidence. A seed is an input, not proof of deterministic output.

There is no image-to-3D generation: models are authored in Blender, adapting a CC0 source first ([Decision 1.1.i1345](docs/decisions/atlas.md)).

For acquisition, `scripts/acquire-huggingface-model.py` resolves a requested Hugging Face revision to an immutable commit, downloads that exact complete snapshot, records license and per-file evidence, and emits a deterministic hash-pinned ZIP plus an independently verifiable receipt. The manually dispatched `Hugging Face model acquisition evidence` workflow provides the same boundary in hosted CI without promoting model bytes automatically.

The [GitHub Pages asset gallery](https://moritzbrantner.github.io/asset-tooling/) contains real previews of the built-in recipes, including rotating generated GLBs, surface/2D PNGs, effect-frame galleries, and playable feedback-kit WAV cues. These files are **presentation-only generated samples**, not canonical catalog sources, license evidence, or output-replay receipts. Pages CI uses the managed Blender release for 3D, and the existing procedural operations plus FFmpeg PNG codec for 2D. The static gallery consumes `dist/pages/previews/index.json`; missing media or missing recipes fail the Pages build rather than silently reverting to generic icons.

For a local preview build, use Bun, a configured Blender, such as the managed release from `bun scripts/install-blender.ts <directory>`, the latest stable FFmpeg/FFprobe via and `export PATH="$(bun scripts/install-ffmpeg.ts):$PATH"`. Set `ASSET_TOOLING_BLENDER`, then run `bun run pages:previews && bun run pages:build`. Ordinary `bun run check` does not require these optional native tools and can build the catalog-only fallback. Tests that spawn Blender run only with `BLENDER_TESTS=1` (as well as `ASSET_TOOLING_BLENDER`); iterate with `bun test <file>`. See [local tool setup](docs/local-tool-setup.md) for the idempotent FFmpeg installer and its approved-byte constraints.

`bun run pages:dev` builds the Pages site and serves it on `http://127.0.0.1:4173/`.

See `docs/generation.md`, `docs/model-acquisition.md`, `docs/stable-diffusion.md`, `docs/kokoro.md`, `docs/image-edit.md`, `docs/world-generation.md`, and `docs/cache.md`.

## Processing

`asset-tooling/operations/processing/scene` exposes `scene.normalize@1` and `scene.export.glb@1` for renderer-neutral scene documents. The pinned `3d-lab` processors own canonical hierarchy/geometry normalization and GLB serialization; asset-tooling verifies their identity, validates transport and observations, and stores outputs with source lineage. This is the static scene/export foundation for the broader production GLB profile tracked in #104.

`asset-tooling/operations/processing/gltf` adds `scene.import.gltf@1` for static glTF 2.0 with PBR materials and resources. `asset-tooling/operations/processing/gltf-production` adds `scene.import.gltf@2` for supported skins/animations and non-mutating `scene.analyze.gltf@1` with explicit production policy. These use glTF Transform and the Khronos validator over hash-verified inputs. See [the import contract](docs/gltf-import.md) for supported features, resource bindings and pinned Avocado/Rigged Figure proofs. Approved-character, visual and consumer acceptance remain tracked in #104/#109.

The versioned 3D processing receipt contracts cover mesh simplification, source-based LOD chains, animation resampling, animation reduction, and production humanoid rig validation while keeping the authoritative algorithms and semantics in their domain repositories. Cross-field validators check request/result consistency and replay evidence without copying those algorithms into `asset-tooling`.

Rigged-character preparation now follows the same boundary: `mesh.rigged-collision.fit@1` consumes a content-addressed bind-pose position/skeleton/skin document, invokes the exact accepted `three-d-rigged-assets` processor from `3d-lab`, and stores the resulting joint-local primitive collision proxies as a content-addressed collision asset. `asset-tooling` owns invocation and provenance; fitting and physics semantics remain outside this repository.

Generated artifacts feed processing through a content-addressed handoff: the processing receipt input SHA-256 is exactly the generation receipt output SHA-256. The supplemental handoff lineage records which generation receipt supplied those bytes without modifying the published processing receipt v1/v2 schemas.

See `docs/3d-processing.md` and `docs/generation-processing-handoff.md`.

Production review candidates (#895) compose processing profiles from capability facets (static scenery, movable rigid, articulated, skinned, vegetation, modular equipment, deformable) and bind one submitted revision to its exact bytes in a versioned `candidate.json` for the Production Studio review service. See [production candidates](docs/production-candidates.md). The first real candidates are the [Ranger LOD pilot](docs/ranger-lod-pilot.md) (#896, #907): deformation-aware, index-only levels of the male body and each Ranger garment, one candidate per part. Published releases submit their new and changed entries to the hosted studio automatically ([automatic submission](docs/production-studio-submission.md), #906).

The [published LOD audit](docs/lod-audit.md) (#858) records which consumed entries ship levels, their ratios, switch distances and look at the game camera, and ranks the gaps; `bun scripts/audit-lods.ts <bundle>...` re-measures any built or fetched bundle.

The [style conformance check](docs/style-conformance.md) (#994) scores every shipped kit entry against Greyhaven's art direction (palette and values, albedo speckle, triangle budgets, texture limits, the #960 LOD chain, normal maps) and ranks the worst; `bun scripts/style-conformance.ts --cache <dir> --fetch` reruns it into `review/style-conformance/`, with every threshold in `src/style-conformance-greyhaven.json`.

The [high-to-low audit](docs/high-to-low.md) (#1030, epic #1029) records how every static kit gets its detail: its source, triangles, normal maps and their space, tangents and budgets. It estimates what an object-space bake from a detailed source would buy and orders the kits for the migration. The [kit standard](docs/kit-standard.md#high-to-low) makes high to low the rule for new and rebuilt static kits. `scripts/review-triptych.py` and `scripts/review-triptych-sheet.py` render a piece's source, its game mesh and its game mesh with its maps side by side, at the game camera and at eye level. The [high-to-low module](docs/high-to-low.md#the-module) (#1038, `asset-tooling/operations/mesh/high-to-low`) makes detailed sources, budget meshes and object-space bakes on `TEXCOORD_1` as registered operations (`mesh.high-to-low.source@1`, `.simplify@1`, `.bake@1`) on the managed Blender.

[Octahedral impostors](docs/impostors.md) (#1060, `asset-tooling/operations/mesh/impostor`) end the `greyhaven-trees`, `greyhaven-pines` and `woodland-bushes` chains: `mesh.impostor.octahedral@1` bakes a piece from a grid of directions (16 × 16 by default) over the upper hemisphere (or the whole sphere, for rocks) into one atlas of albedo and coverage, object-space normals with depth, and translucency, and `scripts/review-impostor.py` scores it against the mesh at its switch distance from 8 views with FLIP.

## Canonical asset catalog and durable storage

The focused catalog boundary manages reusable third-party assets without conflating source discovery with trusted bytes. Provider policy, source identity, per-asset license evidence, exact byte pinning, durable storage, and downstream processing remain explicit stages.

Catalog/provider/storage manifests and provenance stay in normal Git. Approved payload bytes live under `assets/canonical/`, which is reserved for Git LFS through `.gitattributes`; this tree is intentionally outside the published npm package. `catalog/storage.json` is the closed-world mapping from a pinned catalog source to its one canonical LFS path.

A Git LFS pointer is not accepted as content evidence. `Validate / canonical-storage` checks out with LFS hydration, runs `git lfs fsck`, verifies that the payload tree exactly matches `catalog/storage.json`, and compares every hydrated payload's SHA-256 and byte length with the corresponding source pin. The ordinary cross-platform `bun run check` validates storage-manifest structure without downloading the full media corpus.

The `asset-tooling/catalog/storage` subpath is the consumer boundary for durable payloads. `readAssetCatalogStorageSource(...)` resolves only manifest-declared sources, rejects missing, drifted, symbolic-link, or pointer-only payloads, and verifies hydrated bytes against the catalog pin. `importAssetCatalogStorageSource(...)` then feeds those exact bytes through the existing canonical import into the consumer's disposable `.asset-tooling/objects` store, preserving the same provenance-bearing `AssetRef` and remaining idempotent on repeated imports. Network acquisition is never part of this consumer path.

The manually dispatched `Catalog Git LFS promotion` workflow acquires a registered shared source, measures or re-verifies its bytes, updates the source pin and storage manifest, places the payload under its deterministic `assets/canonical/<source-id>/...` path, stages it through Git LFS, and pushes a review branch. It never pushes canonical bytes directly to `main`; the resulting branch must still pass normal PR-triggered exact-head validation before integration.

CC0 is preferred; non-CC0 shared sources must retain explicit attribution, and providers such as Mixamo that should not be raw-redistributed remain project-local.

See `docs/catalog.md`.

## Unified asset operations

A runtime-neutral operation contract lets generation, processing, analysis, composition, and export capabilities share one small typed workflow vocabulary without replacing their authoritative algorithms or existing receipt contracts.

The focused `asset-tooling/operations` package subpath provides runtime `AssetRef` values, versioned operation descriptors, a deterministic operation registry, typed input/result validation, and canonical build/cache identities. `asset-tooling/operations/store` provides verified content-addressed intermediate objects. The root package API remains deliberately small.

The generator proof lives under `asset-tooling/operations/generation`: `procedural.svg.scatter@1` reuses the existing `builtin.procedural.svg-scatter@1` backend, maps its seed into operation build identity, writes through the object store, and is tested for byte/hash/observation parity with `generateAsset(...)`.

The processor proof lives under `asset-tooling/operations/processing`: `mesh.simplify@1` consumes a verified mesh `AssetRef`, invokes the exact accepted `three-d-lod` implementation from `moritzbrantner/3d-lab` through the shared process-adapter protocol, validates receipt-compatible observations, and stores the derived mesh as another content-addressed `AssetRef`. The processor algorithm and mesh semantics remain owned by `3d-lab`; `stability/processors.json` pins the accepted external revision.

The workflow bridge lives under `asset-tooling/operations/workflow`. It derives workflow-editor node templates from the same operation descriptors and provides one generic `asset.operation` workflow-runner executor. Asset-tooling owns this projection; workflow-editor and workflow-runner remain asset-agnostic. Operation observations are delivered through an external evidence callback instead of becoming workflow graph outputs.

See `docs/operations.md` and `ROADMAP.md`.

## CLI

```text
asset-tooling validate <asset-spec.json>
asset-tooling generate <asset-spec.json> [--receipt <relative-path>]
asset-tooling verify <asset-spec.json> [--receipt <relative-path>]
asset-tooling processing-input <asset-spec.json> --media-type <media-type> [--receipt <relative-path>]
asset-tooling fingerprint
```

Repository maintenance helpers include:

```text
bun run catalog:pin -- <catalog-source-id> <local-file>
bun run catalog:acquire -- <catalog-source-id> [destination-root]
bun run catalog:storage:check
bun run catalog:storage:verify
bun run catalog:lfs:promote -- <catalog-source-id>
python scripts/acquire-huggingface-model.py acquire --repo-id <owner/model> --revision <ref> --expected-license <license> --destination <dir>
python scripts/acquire-huggingface-model.py verify --bundle <model.zip> --receipt <receipt.json>
```

Exact reproducibility is established by replayed output bytes. Backend kind, absence or presence of a seed, deterministic runtime switches, cache presence, Git LFS pointer identity, or a familiar model family are never accepted as proof on their own.

## Programmatic API

Consumers importing the package root receive only the high-level operations `validateSpec`, `generateAsset`, `verifyAsset`, and `prepareProcessingHandoff`. Versioned schemas are separately available through the `./schemas/*` package export. Backend, cache, hashing, environment, acquisition/promotion maintenance, and receipt-construction internals are deliberately not part of the public package API.

The additive `asset-tooling/operations`, `asset-tooling/operations/store`, `asset-tooling/operations/generation`, `asset-tooling/operations/processing`, `asset-tooling/operations/workflow`, `asset-tooling/catalog`, and `asset-tooling/catalog/storage` subpaths contain focused operation/catalog surfaces; they do not widen the root export.

Seeded [procedural materials](docs/procedural-materials.md) (woven cloth, leather, metal, wood, stone, ground, roof and paper) build tileable PBR maps from JSON presets, including the soil, ploughed, rock, grain, bark, grass, sand and paper presets that replaced the surface-texture recipes in #955 and that the operation pipeline takes as [asset objects](docs/procedural-materials.md#as-asset-objects), and [layered recipes](docs/procedural-materials.md#layered-recipes) stack dirt, moss and wear over them through procedural masks (`bun scripts/build-procedural-material.ts`); `bun scripts/material-playground.ts --from <bundle root>` opens the local Material Studio that compares them, lit, on the body and on the settlement crates, with the current textures and exports presets and recipes; split and wipe layouts draw baseline and candidate through one camera and light (exposure, tone mapping, review light setups), a tiled field shows them to 100 m, flat maps show each mip level, and *Capture matched pair* saves both frames ([compare](docs/procedural-materials.md#real-asset-comparison)). `--evidence` and the Studio's Evidence panel report texture validation and cost: literal hashes, tiling, normals, mip seams, estimated GPU residency, KTX2 size and timings ([evidence](docs/procedural-materials.md#evidence)). Presets can [extend another](docs/procedural-materials.md#inherited-presets) with pinned parents and explicit overrides, per-tile parameters read in metres with the texel density beside them ([physical scale](docs/procedural-materials.md#physical-scale)), and `--seeds` and the Studio draw the same [seed contact sheet](docs/procedural-materials.md#seed-variants). An experiment fits a preset to a licensed scan with a bounded search and explicit metrics (`bun scripts/fit-procedural-material.ts`), compared with manual tuning on a held-out half and in the Studio ([reference-guided fitting](docs/procedural-materials.md#reference-guided-fitting)).

See [deterministic sprite atlases](docs/sprite-atlases.md) for selected-image packing, trim/pivot metadata and the actual PNG puzzle-art fixture.

[Editable vector artwork](docs/vector-artwork.md) authors tiles, rings, stars/bursts and tokens as SVG and derives transparent rasters at explicit sizes through the pinned resvg rasterizer. Run `bun examples/vector-artwork/build.ts`. [Icon kits](docs/icon-kits.md) build a directory of SVG icons into per-icon PNGs, atlases and one rolling release per set. [Frame kits](docs/frame-kits.md) add 9-slice HUD frames and colour tokens to one.

[Static GLB material finishing](docs/gltf-materials.md) applies generated PNG colors to existing named slots without regenerating geometry.

[Static GLB render derivatives](docs/render-derivatives.md) declare transparent icons and thumbnails through the pinned Blender backend, preserving source identity and camera/framing evidence.

[Saved terrain masks](docs/terrain-masks.md) flatten a verified height field with explicit same-grid guide weights. Run `bun examples/terrain-mask/build.ts` for height bytes, unchanged-topology meshes and before/after renders.

[Terrain patches](docs/terrain-patches.md) sample heights, slope/exclusion/paint masks, meshes and cosmetic detail from one world-space recipe, so adjacent patches share their edges and rebuild in any order. Run `bun examples/terrain-patches/build.ts` for a 2×2 grid. [Material transitions](docs/terrain-patches.md#material-transitions) weight grass, dirt and rock from Material Studio presets by slope and by authored road and settlement masks (`bun examples/terrain-patches/build-materials.ts`); the [terrain workbench](docs/terrain-workbench.md) edits both and previews them from the game camera.

[Trees](docs/trees.md) have one path per use: the tree kits grow with [MTree](docs/mtree.md), and Studio graphs use the [Tree](docs/geometry-nodes.md#tree) node.

[Partial regeneration](docs/partial-regeneration.md) (`./recipes/components`) builds an asset as components through the existing operation identities and object store, so an edit reruns only what depends on it: a palette edit keeps a material's relief, and a new crown or palette keeps a Greyhaven tree's accepted trunk and branches. Run `bun examples/partial-regeneration/build.ts` for the reuse evidence.

[Recipe parameter manifests](docs/recipe-manifests.md) (`./recipes/manifests`, #1042) hold a Blender recipe's species as data: typed descriptors with ranges and help, each piece's own parameter list, seed groups and the components a workbench locks, validated with JSON paths before Blender starts. The Greyhaven trees and pines are built from theirs (`assets/recipes/greyhaven-trees.json`, `greyhaven-pines.json`), each run declaring only its piece, so an edit to one species reruns that species' runs and reuses every other's; `bun scripts/recipe-params.ts <recipe>` lists the parameters as JSON.

The [recipe server](docs/recipe-server.md) (`bun scripts/recipe-server.ts`, #1067) is what a workbench previews edits through: on localhost, it lists the recipes with manifests (trees, pines, the Outpost house, fences and walls, field paths) and the registered operations, runs a piece or variant with edits, seeds and pinned components through the component builds (a tree's skeleton while a slider drags, its full LOD0 on release), saves validated manifest edits and cancels runs. The server keeps the configured Blender running and restores its factory startup before every run, using the cold backend's cache keys and receipts. The server checks each recipe's first run in a session byte for byte against a cold run and reports why it switches to cold execution if the results differ. On Blender 5.2.2, a tree skeleton preview took 3.4 s warm and 4.6 s cold. A full LOD0 preview after an edit took 11.1 s warm and 18.3 s cold.

Static puff/ring ingredients with explicit alpha, geometry and intensity controls are available through [`./recipes/effect-artwork`](docs/effect-artwork.md).

See [leaf alpha artwork](docs/leaf-artwork.md) for independently generated masks, preserved recoloring and standalone PNG packaging.

Selected static GLB/PNG and sprite-atlas/PNG handoff with original frame metadata, content-addressed resource closure, source lineage and recoverable export is available through [`./operations/bundle`](docs/asset-bundles.md). `bun examples/atlas-bundle/build.ts` proves package-only loading after deleting an independent source store.

See [complete static GLB PBR finishing](docs/gltf-pbr-materials.md) for applying existing normal/ORM material sets.

For ploughed soil rows and directional wood grain on a PBR review quad, see the [tilled-soil](examples/tilled-soil/build.ts) and [wood-surface](examples/wood-surfaces/build.ts) examples, with independent pixel inspection and optional native renders.

[Guided decals](docs/guided-decals.md) (`./recipes/guided-decals`) shape a 2D decal's opacity with a saved, hash-pinned mask or polyline guide through existing image and vector operations. Run `bun examples/guided-decals/build.ts` for a mud stain, a chalk arrow and a grass overlay with a path cut out.

[Saved instance exclusion masks](docs/instance-exclusion.md) remove cosmetic detail from an accepted candidate set while preserving retained IDs, order and XYZ positions.

[Authored effect frame sequences](docs/authored-effect-sequences.md) compose explicit puff/ring poses and millisecond schedules into the existing atlas format, with preserved frame IDs/pivots, transparent one-shot endings and cancellation between stages.

[Feedback kits](docs/feedback-kits.md) pair an authored effect sequence with a synthesized, clip-free WAV cue per strong/subtle intensity, a reduced-motion still and declared onsets/concurrency in one content-addressed manifest.

[Vegetation motion](docs/vegetation-motion.md) turns explicit sway, bend, flutter, seed and phase controls into render-engine's foliage-wind preset and `_WIND` weights, with seeded per-plant phases and conservative motion bounds; render-engine evaluates the motion.

The [selected-bundle adoption example](examples/selected-bundle/README.md) consumes the installed public package, verifies real recipe pixels and distribution provenance, and documents a clean consumer setup using the existing native generator.
[Material appearance families](docs/material-appearances.md) derive dry/damp/wet-style states from one procedural material. Height and normal stay shared and verified, and only each state's color and roughness are rebuilt.

[Authored Wheat appearances](examples/wheat/README.md) provide bounded early/mature/harvested-looking static meshes, isolated leaf palettes and derived icons through the existing Blender, material and bundle contracts. [Corn appearances](examples/corn/README.md) reuse the same native authoring and selected-package path in the same bright-toy style (asset-tooling#355): a golden Wheat sheaf and a tall green Corn stalk with a big yellow cob and an orange tassel.

[Grass/soil corner tiles](docs/transition-tiles.md) provide a complete sixteen-piece 2D transition family, ordered edge ports, selected atlas bundles and independently checked pixel seams. [Field path tiles](docs/field-path-tiles.md) (#143) add the edge family a path network needs: ends, straights, bends, tees and a crossroads. They are textured, with patterns that repeat once per tile in world space, so tiles that agree on an edge continue each other's pixels. Turned pieces are redrawn with the world's furrows and light, mirroring is refused, and a typed manifest and component builds go with them.

[Modular fence pieces](docs/fence-kit.md) supply native end/straight/corner/tee GLBs, declared edge ports with quarter-turn rotation, and a reference layout evaluator for connection checks. The [fence and wall kit](docs/fence-wall-kit.md) (#143) builds rail fences and a stone wall in end, straight, corner, tee and cross pieces. Their ports share one cross-section with an identity, so every joint meets in the same edge loop with matching normals and UVs at any quarter turn. It has a typed manifest, component builds that keep the other pieces when one changes, and a review kit that render-engine draws.

The [household kit](docs/household-kit.md) is a house, its furniture and garden, and a woman and a man with everyday clothes and movements, for Household.

The [Tidefall kit](docs/tidefall-kit.md) is two heroes, two lane soldiers, towers and cores that break and fall, an island and spell effects, each in the colours of two teams, for Tidefall.

The [Arcania board](docs/arcania-board.md) is a tabletop for Arcania: painted miniatures in parts, eighteen beasts and engines with their movements, buildings, wells and a terrace over a gorge, all in colour slots the game paints itself.

The [Levant mounts](docs/levant-mounts.md) are a riding dromedary with an archer's tack and sockets for its rider, for Crusader.

The [undead of the crypt](docs/crypt-undead.md) are three skeletons, an executioner and a hulk with their movements, put together from the figure, garment and arms releases, for ARPG.

The [halls of the crypt](docs/crypt-halls.md) are the stones, slabs, gate, fires and things ARPG lays its dungeon from, for a camera above walls without a roof.

The [field round a siege](docs/siege-field.md) is Siege's country in one small download: Greyhaven's trees, bushes, rocks, reeds and ground at the size a camera above them needs, a camp, a causeway of brushwood and planks, and 32 movements for its people.

The [workings of Greyhaven](docs/greyhaven-workings.md) are what moves, breaks, hurts or is raised by magic in mmorpg's Greyhaven, and its camps, quarry, stockade and watchtowers.

The [battle army](docs/battle-army.md) is a levy, a spearman, an archer and a mounted knight with their movements, light enough for battles of thousands, for Medieval.

The [wasteland field](docs/wasteland-field.md) is the land round the wasteland kit's camps: the layers of its ground, what grows and lies about, how its people move, a crow and a dog, for Dustline.

The [country round a railway](docs/railway-country.md) is the land of Railhead: Greyhaven's trees, bushes, reeds and ground thinned for a camera 70 m and farther away, hedges, crops and what stands on a farm.

The [people of a railway](docs/railway-people.md) are sixteen people of 1838 with 21 movements, the animals of a pasture, a cart, barrows and luggage, for Railhead.

[Weapon recipes](docs/weapon-recipes.md) author an original arming sword and heater shield in the [humanlike style](docs/style-humanlike.md), each with a `grip` node at its origin. The [humanoid-sockets-v1](docs/humanoid-sockets.md) descriptor attaches them to the Ranger's hands, back and hip.

For Maps' bounded, licensed real-world MVT/PMTiles candidates, see
[the Shortbread recipe](docs/maps-shortbread.md). Generation uses pinned local
inputs and the existing asset receipts; ordinary tests use a tiny owned fixture.
