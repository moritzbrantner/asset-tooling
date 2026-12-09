# Production candidates and processing profiles

[#895](https://github.com/moritzbrantner/asset-tooling/issues/895) gives the Production Studio ([moenarch-games/mmorpg#1431](https://github.com/moenarch-games/mmorpg/issues/1431)) what it needs from asset-tooling: a processing profile that says which constraints apply to an asset, and a candidate manifest that binds one submitted revision to its exact bytes. The review service ([mmorpg#1432](https://github.com/moenarch-games/mmorpg/issues/1432)) consumes the manifest; approval, comments and integration live there and in the consuming game, never here. A manifest and its technical checks are **evidence, not approval** (Atlas Decision 7.1.9).

Code: [`src/processing-profiles.ts`](../src/processing-profiles.ts) (`asset-tooling/3d/processing-profiles`) and [`src/production-candidate.ts`](../src/production-candidate.ts) (`asset-tooling/3d/production-candidate`). Schema: [`schemas/production-candidate-v1.schema.json`](../schemas/production-candidate-v1.schema.json).

## Profiles are compositions

An asset selects the **facets** it has; there is no profile hierarchy. `composeProcessingProfile(facets)` merges them, taking the strictest requirement in every dimension, and rejects contradictions.

| Facet | LOD strategy | Animation | Origin | Sockets | Candidate collision | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| `static-scenery` | edge-collapse 0.5 / 0.2 | none | ground-center | none | declared: box, convex hull, triangle mesh | — |
| `movable-rigid` | edge-collapse 0.5 / 0.2 | none | center-of-mass | optional | required: box, sphere, capsule, convex hull | — |
| `attached-rigid` | edge-collapse 0.5 / 0.2 | none | socket grip | required | none (the wearer's body owns it) | — |
| `articulated` | edge-collapse 0.5 / 0.2 | node transforms | named pivots | optional | declared, part-local | `pivot-frames` |
| `skinned` | deformation-aware 0.5 / 0.2 | skinned | root joint | required | declared, joint-local sphere/capsule/box | `pose-deformation` |
| `creature` | deformation-aware 0.5 / 0.2 | skinned | root joint | none | declared, joint-local sphere/capsule/box | `pose-deformation` |
| `vegetation` | card thinning (nature_lod) | none | trunk base | none | declared: capsule, box, convex hull | `alpha-coverage` |
| `modular-equipment` | follows its companion facet | follows companion | socket grip | required | no opinion, socket-local | `socket-alignment` |
| `deformable` | **none** (explicitly unsupported) | morph | rest origin | optional | declared | `deformation-range` |

The constraints restate the existing contracts rather than invent new ones: the [kit standard](kit-standard.md) (one opaque plus one cut-out material for scenery and vegetation, a level only when it halves the triangles, collision declared or explicitly absent), [levels of detail](levels-of-detail.md) (`LOD_RATIOS`, the nature card recipe) and the [humanoid sockets](humanoid-sockets.md).

Composition rules:

- **LOD strategy**: the most restrictive of edge-collapse < card-thinning < deformation-aware < none. `deformable` makes the strategy `none` and records why in `lod.unsupported`; such a candidate ships only LOD0.
- **Materials**: the smallest declared material limit; level names must stay those of LOD0.
- **Collision**: the strictest requirement (none < declared < required), the shapes every facet allows, and every facet's frame. An empty shape set rejects the combination. `authority` is always `game`: proxies are candidates for comparison with the game's own shapes, never colliders.
- **Joint limits** (`skinned`, #914): the `joint-limits` check fails a candidate whose clips (its levels' animations and the clip libraries it carries) turn a joint of the shared humanoid rig past [its limits table](humanoid-joint-limits.md), naming the clip, frame and joint. A rig without every limited joint is not the humanoid's and passes.
- **Exclusions**: `static-scenery` excludes movable, articulated, skinned, creature and deformable; `movable-rigid` excludes skinned, creature and deformable; `attached-rigid` excludes static-scenery, movable-rigid, skinned, creature and deformable and needs `modular-equipment`; `modular-equipment` needs one of movable-rigid, attached-rigid, articulated or skinned.
- **Creatures** (#961): `skinned` is the facet of beings that carry equipment on figure sockets (humanoids), so it requires sockets and the humanoid joint limits. A kit of skinned beings that carry no equipment (animals, monsters) declares `creature` instead: the same deformation-aware levels, skin check and pose evidence, but no `sockets-present` and no `joint-limits`. It excludes `skinned` and `modular-equipment`; a creature that comes to carry equipment becomes `skinned`. The kit declares it in [`review/production-studio/releases.json`](../review/production-studio/releases.json) (`greyhaven-wildlife` is `creature`).
- **Held and worn rigid pieces** ([#969](https://github.com/moritzbrantner/asset-tooling/issues/969)): `movable-rigid` is the facet of loose bodies that move on their own (crates, thrown props), so it requires candidate collision proxies. A rigid piece that only ever moves on a character socket (a held weapon or tool, a worn helmet) declares `attached-rigid` instead: the same edge-collapse levels, but no collision requirement and no `collision-declared` or `collision-shapes` check, since the wearer's body owns its collision. It needs `modular-equipment` and excludes `movable-rigid`. Placed props and buildings keep `static-scenery` or `movable-rigid` and their collision checks. `humanoid-equipment` declares it in [`review/production-studio/releases.json`](../review/production-studio/releases.json).

Examples: worn clothing is `skinned + modular-equipment`, a held sword `attached-rigid + modular-equipment`, a tree `static-scenery + vegetation`, a banner `deformable + modular-equipment + skinned`. The composed profile's SHA-256 (`processingProfileSha256`) is its identity.

## Candidate directory and manifest

A candidate is one directory: the level GLBs, optional collision/evidence/receipt files, and `candidate.json`. `writeProductionCandidate(directory, input)` measures the bytes and writes the manifest; an identical existing file is left untouched.

| Field | Meaning |
| --- | --- |
| `logicalAssetId` | The existing asset ID (release entry, catalog or descriptor key); no new registry |
| `candidateSha256` | SHA-256 of the canonical `{logicalAssetId, artifacts}`: the same bytes give the same candidate |
| `producer` | Repository, git revision, processor identities and the existing generation/processing receipts or build observations shipped with the candidate (hash-checked) |
| `recipes` | Repository-relative recipe/config files with their SHA-256 |
| `sources` | Input bytes by role, SHA-256 and media type |
| `profile` | Selected facets, the composed constraints, their SHA-256, the free-form `config` and its SHA-256 |
| `baseline` | The accepted release entry (`release`, `<release>:<entry>:<variant>`) or earlier candidate (`candidate`) this one replaces; `null` for a new asset |
| `artifacts` | Every submitted file: path, role (`lod`, `collision`, `evidence`, `receipt`, `clip-library`), media type, SHA-256, byte length |
| `lods` | Per level, measured from the GLB: triangles, vertices, material names, bounds (a skinned mesh's bind pose as drawn, through its joints and inverse binds), switch distance. GLBs may use any glTF-Transform extension except meshopt compression (quantised attributes and KTX2 textures are fine) |
| `rig` | Skins, joints and clip names of LOD0, and the declared socket nodes every level must contain |
| `clips` | Only when the candidate carries clip libraries (#914): their paths (`clip-library` artifacts, uncompressed GLBs). The studio plays them on the candidate (`review_config.clip_libraries`) and the `joint-limits` check measures them |
| `frames` | Right-handed Y-up metres and the profile's origins |
| `collision` | Candidate proxies (shape, frame, target node/joint, geometry) or an explicit `none` with a reason |
| `evidence` | The files supplying each evidence key the profile requires |
| `technicalChecks` | Each of the profile's checks as `pass` or `waived` (with its reason from `config.waivers`) |
| `review` | Instructions, LOD/distance views and clip/time poses for the game-camera review |

The review binds to the **SHA-256 of the `candidate.json` bytes** (`productionCandidateManifestSha256`), which covers every field above, plus each artifact's SHA-256. The file is always canonical: sorted keys, two-space indentation, LF, trailing newline.

## Verification fails closed

`verifyProductionCandidate(directory, {repositoryRoot?})` checks that `candidate.json` is canonical, that every artifact exists as a regular file with its recorded length and SHA-256, and then re-derives the whole manifest from the files and the manifest's declared inputs; any difference names the first mismatching field (for example `$.lods.1.triangles`). With `repositoryRoot`, it also re-hashes the recipes. Changed bytes, edited counts, a different profile, a missing file or a failing check all reject the candidate.

A technical check failure stops the write. A deliberate exception is a `config.waivers` entry naming one of the profile's checks and a reason; the manifest then records it as `waived`, visible to the reviewer.

## Retention

Previews, sweeps and other generations stay disposable (Decision 7.1.4) and are not part of a candidate. Only a submitted candidate's directory is kept, under the existing review storage policy: the `review/` Git LFS namespace or the release pipeline, with roughly the newest three to five revisions per asset (Decision 9.1.1). The review service fails closed when the bytes a manifest names are missing.

## Fixtures

[`scripts/build-production-candidate-fixtures.ts`](../scripts/build-production-candidate-fixtures.ts) builds two example candidates into `test/fixtures/production-candidates/`: `static-crate` (a 48-triangle crate, a 12-triangle LOD1 and a box proxy) and `skinned-limb` (a two-joint limb with a `bend` clip, a `socket.hand` node, capsule proxies and pose evidence). `test/production-candidate.test.ts` rebuilds them byte for byte and covers profile combinations, schema conformance, tampering and checks. The Ranger LOD pilot ([#896](https://github.com/moritzbrantner/asset-tooling/issues/896), decomposed per part in [#907](https://github.com/moritzbrantner/asset-tooling/issues/907)) is the first real set of candidates: one per part (the male body and each Ranger garment) in [`review/ranger-lod-parts/`](../review/ranger-lod-parts/), described in [the pilot](ranger-lod-pilot.md).

## Automatic submission

The `Publish rolling releases` workflow builds a candidate for every new or changed entry of a published release and submits it to the hosted studio ([#906](https://github.com/moritzbrantner/asset-tooling/issues/906)): [automatic submission](production-studio-submission.md).
