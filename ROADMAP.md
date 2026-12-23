# Roadmap

`asset-tooling` is a reproducible asset build system. It owns asset-operation contracts, provenance, validation, hashing, caching, and adapters around authoritative generators/processors. It does not own workflow authoring/execution infrastructure or reimplement domain algorithms merely to centralize them.

The pipeline is:

```text
inputs -> generation -> transformation -> analysis -> composition -> optimization -> export
```

Larger pipelines are expressed through the shared workflow stack rather than through a second asset-specific DAG implementation. For generative media, ComfyUI is the external reference behind asset operations, not a runtime to copy ([Decision 5.1.1](docs/decisions/atlas.md), [architecture boundary](docs/comfyui-first.md)).

This page follows the owner-approved landscape plan, [#1290](https://github.com/moritzbrantner/asset-tooling/issues/1290) (2026-12-23), as far as it applies to this repository. The plan also covers procgen-studio, worldgen, render-engine, game-audio and the games; #1290 lists their items. The linked issues hold scope and progress. A ticked box was done when this page was last edited, on 2026-12-23.

## Rules for the plan

- Zoo is the breadth target: a second art style, animal animation, fences and buildings, icons and sound. mmorpg is the depth target. No new game repositories until both look finished.
- Adapt CC0 sources before authoring, and start from recorded motion before hand-keyed poses.
- One generator per job. A replacement deletes what it replaces once parity is shown.
- Free and CC0 sources only, no raw Mixamo files, one rolling release name per asset. Check every consumer before republishing a rolling release.

## Phase 1: consolidate

- **L1.1 One humanoid base.** The MPFB anatomical body with recorded motion becomes the single base (taken on the recommendation; the owner may override).
  - [ ] [#1297](https://github.com/moritzbrantner/asset-tooling/issues/1297): bring the six villagers inside a game budget for materials and textures.
  - [ ] [#259](https://github.com/moritzbrantner/asset-tooling/issues/259): compare a villager with the generic body at the gameplay camera. The generic bodies are retired only after the owner has seen it.
- **L1.2 Cache invalidation.**
  - [x] [#1280](https://github.com/moritzbrantner/asset-tooling/issues/1280): a new mesh operation leaves the other operations' cache alone.
  - [x] [#1275](https://github.com/moritzbrantner/asset-tooling/issues/1275): an Infinigen pin update rebuilds no kit that never runs Infinigen.
- **L1.3 One tree path and one rock path.**
  - [ ] [#1304](https://github.com/moritzbrantner/asset-tooling/issues/1304): keep MTree and the Tree node, delete TreeGen and the older tree recipes.
  - [ ] [#1305](https://github.com/moritzbrantner/asset-tooling/issues/1305): build greyhaven-nature's rocks with the Geometry Nodes rock steps, delete `nature_rock.py`.
- **L1.4 This roadmap.**
  - [x] [#1306](https://github.com/moritzbrantner/asset-tooling/issues/1306): rewrite this page and re-scope the 2026-09-30 epics.
- **L1.6 Consumer register.**
  - [ ] [#1303](https://github.com/moritzbrantner/asset-tooling/issues/1303): add shooter, crusader and worldgen to `consumers.json`, and list the rolling releases no active game uses.

## Phase 2: close the content gaps

- **L2.1 Replace provisional creatures and held items**, worst and most seen first. The campaign is [#966](https://github.com/moritzbrantner/asset-tooling/issues/966); the inventory is [`docs/provisional-models.md`](docs/provisional-models.md).
  - [ ] [#1324](https://github.com/moritzbrantner/asset-tooling/issues/1324): the modelling rule the creature issues follow (skeleton first, simple mesh, detail in textures).
  - [ ] [#961](https://github.com/moritzbrantner/asset-tooling/issues/961): bear and boar, again, after the owner rejected the first redesign.
  - [ ] [#968](https://github.com/moritzbrantner/asset-tooling/issues/968): marsh lurker, spider and river crayfish.
  - [ ] [#1298](https://github.com/moritzbrantner/asset-tooling/issues/1298): badger, lynx and highland ram.
  - [ ] [#1299](https://github.com/moritzbrantner/asset-tooling/issues/1299): bog toad, cave bat and marsh adder.
  - [ ] [#970](https://github.com/moritzbrantner/asset-tooling/issues/970): the settlement fence, then the starter inn's shell and furniture.
  - [ ] [#1300](https://github.com/moritzbrantner/asset-tooling/issues/1300): the residents' eleven hand tools.
- **L2.2 Audio lane.** CC0 sound bundles under the kit standard, with licence records.
  - [x] [#1229](https://github.com/moritzbrantner/asset-tooling/issues/1229): `zoo-sounds` and the shared [sound-bundle builder](docs/sound-bundles.md).
  - [ ] [#1291](https://github.com/moritzbrantner/asset-tooling/issues/1291): `shooter-sounds`.
  - [ ] [#1292](https://github.com/moritzbrantner/asset-tooling/issues/1292): `zoo-ambience`, looping ambience beds and music.
- **L2.3 Icon and HUD lane.** The icon style is an owner choice, so candidates come before a full set.
  - [x] [#1293](https://github.com/moritzbrantner/asset-tooling/issues/1293): the SVG [icon-kit builder](docs/icon-kits.md).
  - [ ] [#1294](https://github.com/moritzbrantner/asset-tooling/issues/1294): three ability-icon styles for the owner to choose from.
  - [ ] [#1295](https://github.com/moritzbrantner/asset-tooling/issues/1295): `ability-icons`, the full mmorpg set in the chosen style.
  - [ ] [#1296](https://github.com/moritzbrantner/asset-tooling/issues/1296): `zoo-hud`, one HUD skin and its tool icons, candidates first.
- **Pieces for L2.4**, where Zoo adopts the kits.
  - [x] [#1301](https://github.com/moritzbrantner/asset-tooling/issues/1301): fence corner, tee and cross pieces.
  - [ ] [#1302](https://github.com/moritzbrantner/asset-tooling/issues/1302): visitor plaza pieces.

## Phase 3: shared character runtime

The runtime itself (skins, animation, decals, indirect light) belongs to render-engine.

- **L3.2 Skinned levels of detail and crowd figures.**
  - [ ] [#1307](https://github.com/moritzbrantner/asset-tooling/issues/1307): levels for the villagers that keep the skin and the face morph targets, with a crowd level.
  - The wider epics are [#960](https://github.com/moritzbrantner/asset-tooling/issues/960) (levels for every kit) and [#1029](https://github.com/moritzbrantner/asset-tooling/issues/1029) (detailed sources, budget meshes, baked normal maps).

## Phase 4: procgen as the front door

- **L4.1 One definition per kit.**
  - [ ] [#1308](https://github.com/moritzbrantner/asset-tooling/issues/1308): `limestone-rocks` builds from the saved Studio graph, and a graph run publishes as its rolling release.
- **L4.3 Material graph.**
  - [ ] [#1309](https://github.com/moritzbrantner/asset-tooling/issues/1309): material sockets and a first shader-node family baked through the Bake Maps step.

## Not getting worker time

- **Image-to-3D adapters.** TRELLIS.2 does not fit the 8 GB card, and Stable Fast 3D waits for a Hugging Face token. The owner question on #1290 is open: supply the token, or drop the three adapters and the weekend queues. Until then [#122](https://github.com/moritzbrantner/asset-tooling/issues/122) (the comparison) and [#181](https://github.com/moritzbrantner/asset-tooling/issues/181) (a cloud provider, deferred by the owner on 2026-11-17) stay parked.
- **Generated worlds.** video-to-3d narrows to one exit, its [three-clip acceptance](https://github.com/moritzbrantner/video-to-3d/issues/77) on COLMAP plus learned depth. The Marble adapter ([#184](https://github.com/moritzbrantner/asset-tooling/issues/184)) and world-bundle normalization ([#185](https://github.com/moritzbrantner/asset-tooling/issues/185)) serve its later milestones and wait with them.
- **Flat Stories exports** ([#137](https://github.com/moritzbrantner/asset-tooling/issues/137)). flat-stories is parked until the icon lane shows whether it needs a vector editor.
- **arpg** is paused, so nothing here waits for its adoption.

## Epics from 2026-09-30 that stay open

The humanoid, environment and procedural epics of late September are mostly delivered. #1290 replaces their two roadmaps, [#107](https://github.com/moritzbrantner/asset-tooling/issues/107) and [#130](https://github.com/moritzbrantner/asset-tooling/issues/130). These children keep the scope listed here; the parked ones are above.

| Epic | What is left |
| --- | --- |
| [#105](https://github.com/moritzbrantner/asset-tooling/issues/105) humanoid bundle | A collision-proxy asset for the humanoid, on the L1.1 base |
| [#120](https://github.com/moritzbrantner/asset-tooling/issues/120) finishing recipe | The owner's look at the before/after of the barrel and the door |
| [#126](https://github.com/moritzbrantner/asset-tooling/issues/126) reuse and crowd costs | The medieval and arpg measurements, then the cross-consumer summary |
| [#129](https://github.com/moritzbrantner/asset-tooling/issues/129) production readiness | One independent content addition carried into a game, and the evidence page |
| [#131](https://github.com/moritzbrantner/asset-tooling/issues/131) surface materials | Shallow and deep water for Zoo, and the game-camera acceptance |
| [#133](https://github.com/moritzbrantner/asset-tooling/issues/133) vegetation | Raid Defense's game-camera capture of the `raid-forest` stages |
| [#136](https://github.com/moritzbrantner/asset-tooling/issues/136) effect artwork | Adoption in ui and Raid Defense, and one source-versus-baked comparison |
| [#140](https://github.com/moritzbrantner/asset-tooling/issues/140) guides | A trunk that follows a guide, guide editing for materials and decals, game-camera acceptance |
| [#141](https://github.com/moritzbrantner/asset-tooling/issues/141) state families | A seasonal tree family on the current tree path, and acceptance in My Farm |
| [#142](https://github.com/moritzbrantner/asset-tooling/issues/142) derived icons and sprites | One derived image used in a product, a directional prop or tree, cancellation, face variants in portraits |
| [#144](https://github.com/moritzbrantner/asset-tooling/issues/144) feedback kits | Sound in ui and Raid Defense or a puzzle game, and the owner's listening review |
| [#145](https://github.com/moritzbrantner/asset-tooling/issues/145) ambient motion | A vegetation patch in a game, a per-plant phase in render-engine, a water or smoke example, Flat Stories loops |

## Other open epics

These are not #1290 items: procedural nature ([#1013](https://github.com/moritzbrantner/asset-tooling/issues/1013), with its workbench [#1014](https://github.com/moritzbrantner/asset-tooling/issues/1014)), the authoring foundations of parameter manifests, registered transformations and a warm recipe server ([#1041](https://github.com/moritzbrantner/asset-tooling/issues/1041)), and the durable asset store with an offsite mirror ([#613](https://github.com/moritzbrantner/asset-tooling/issues/613)).

## Completed foundation

### Reproducibility core

- [x] Versioned asset specification and receipt contracts.
- [x] Canonical spec hashing and SHA-256 artifact identities.
- [x] Execution-environment fingerprints without timestamps, host names, user names, or absolute checkout paths.
- [x] Explicit randomness contracts (`none` or `seeded`).
- [x] Fail-closed declared input/model verification.
- [x] Idempotent mutation results (`changed` / `unchanged`).
- [x] Non-mutating exact rebuild verification.
- [x] Content-addressed generation cache that never substitutes for provenance evidence.

### Generation foundation

Procedural and local model generation share one provenance architecture rather than model-specific pipelines.

- [x] Shared versioned generation-receipt contract for `procedural`, `model`, and `utility` backends.
- [x] Deterministic seeded procedural reference generator.
- [x] Generic adapter result/evidence and replay contract.
- [x] Local Stable Diffusion adapter with a hash-pinned Diffusers pipeline bundle and no hidden downloads.
- [x] Local TripoSR image-to-3D adapter with explicit source input, hash-pinned dependencies, and no hidden downloads.
- [x] Verified Hugging Face model acquisition that resolves requested refs to immutable commit SHAs, validates declared license metadata, hashes every model file, emits a deterministic offline-verifiable bundle/receipt, and remains outside generation.
- [x] Generation-to-processing handoff with content-hash and generation-receipt lineage.

Exact reproducibility is established by replayed output bytes, never inferred from a seed, backend kind, or model family.

### Operations and workflows

- [x] One runtime-neutral [operation contract](docs/operations.md) for generation, processing, analysis, composition and export, with content-addressed intermediate results.
- [x] workflow-editor node templates and a workflow-runner executor derived from the same operation registrations.
- [x] The deterministic image toolkit: geometry, colour, filters, masks, channels, dithering, analysis and codecs.
- [x] One ComfyUI generation through the provider boundary ([#212](https://github.com/moritzbrantner/asset-tooling/issues/212)) and the approved Warden icon set ([#211](https://github.com/moritzbrantner/asset-tooling/issues/211)).

### Stabilization and consumer proof

- [x] Published schemas are immutable; new semantics require new schema versions.
- [x] Stable CLI exit semantics and a deliberately small root programmatic API.
- [x] Deterministic package/coding-tooling capabilities.
- [x] Clean-room/fault-injection coverage for corruption, missing dependencies, environment drift, and repeated/idempotent operation.
- [x] Zoo and Medieval consumers exercise the public CLI/spec contract.
- [x] `stability:check` and the accepted-consumer manifest make release readiness mechanical.

The capability milestones A–L that used to stand here are retired. Lines left unticked there are not pending work; a consumer that needs one opens an issue.

## Continuous consumer, processor, and workflow-contract proof

Keep consumer-specific runtime semantics, processor algorithms, and generic workflow infrastructure outside this repository. `stability/consumers.json` records exact merged consumer evidence; `stability/processors.json` records exact external processor implementations used to prove operation adapters; `stability/workflow-stack.json` records the exact workflow-editor/workflow-runner revisions used to prove the projection and execution bridge. The Stability workflow reruns the current tool head against all three boundaries. Add future entries only when they provide meaningful additional contract coverage rather than simply increasing a count.
