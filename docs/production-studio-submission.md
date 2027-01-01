# Automatic Production Studio submission

[#906](https://github.com/moritzbrantner/asset-tooling/issues/906): after a rolling release publishes, every new or changed game-facing entry lands in the owner's hosted [Production Studio](https://moenarch.com/production-studio/) inbox (moenarch-games/mmorpg `docs/PRODUCTION_STUDIO.md`) as a [production candidate](production-candidates.md). Nothing is approved here: approval stays the reviewer's decision, and integration stays a separate producer step.

Code: [`scripts/production-studio-submit.ts`](../scripts/production-studio-submit.ts). Profiles: [`review/production-studio/releases.json`](../review/production-studio/releases.json). Tests: [`test/production-studio-submit.test.ts`](../test/production-studio-submit.test.ts).

## When it runs

The [`Publish rolling releases`](../.github/workflows/publish-releases.yml) workflow, for each release it rebuilds on `main`:

1. Before publishing, the publish job keeps the live release's bundle `manifest.json` (`previous`), the entries and their hashes as they were.
2. After the publish, the `review` job reads the **published** release, so a refused publish submits nothing, and compares its entries with the kept ones.
3. Each new or changed logical asset gets a candidate and a submission; the job summary lists every asset with its result and its failed checks.

A manual dispatch (`gh workflow run publish-releases.yml -f release=<release>`, optionally `-f review_github_ref=owner/repo#n`) does the same; `-f review_entries='*'` submits every entry of the release, or `-f review_entries=<id>,<id>` named ones, whether changed or not. Unchanged bytes stay a no-op in the studio, so a repeat is safe.

**A shared kit** is published from its own repository. [`scripts/publish-kit.sh`](../scripts/publish-kit.sh) starts the [`Submit a shared kit`](../.github/workflows/production-studio-kit.yml) workflow here for every new build, which compares the kit's release there with the numbered build before it and goes on as above (#1572). The kit's profile stays in `releases.json` here; a kit without one is published and not submitted. By hand: `gh workflow run production-studio-kit.yml -f repository=moenarch-games/kit-nature -f release=river-stones -f against=river-stones-v1`, with `-f entries='*'` for every entry and `-f dry_run=true` to send nothing.

## What is submitted

- **Logical asset:** one bundle key and base variant, with its levels (`lod1`, `<variant>.lod1`, `<variant>-lod1`): ID `<key>` for `default`, else `<key>.<variant>`. A change to any level's entry, resource (a texture) or attachment is a change.
- **Candidate:** each level as a self-contained GLB (external buffers and KTX2 textures embedded, meshopt compression decoded), the release's facets from `releases.json`, the release descriptor's box `collisionProxies` for the key (asset-local, where the profile allows them) or an explicit `none`, its sockets, and `baseline` = the previous release entry (`<release>:<key>:<variant>`) when there was one. `writeProductionCandidate` writes it and `verifyProductionCandidate` re-derives it before anything is sent.
- **Sockets** are the `socket.*` nodes of LOD0, unless the release declares an `attachment` in `releases.json` (#911): pieces that hang from a socket on the figure that wears them carry no `socket.*` nodes, so the release names the nodes the figure socket binds them by, with one sentence saying how. The hair kits declare `Head` (the figure's `head.hair` or `head.armor` socket lands on it), `humanoid-equipment` its items' `grip` frame, headwear included. `sockets-present` then checks those nodes in every level, and `socket-alignment` records their frames and the rule.
- **Reference model** (moenarch-games/mmorpg#1622): a release may name, per variant, the model its pieces are worn on (`reference` in `releases.json`): `humanoid-clothing`'s `male` garments name the male body's LOD 0 (`review/ranger-lod-parts/humanoid.body.male/lod0.glb`). It joins the studio manifest's artifacts as `reference/humanoid.body.male.glb` and `review_config.reference` names it; the studio draws it as a translucent ghost under the piece, posed by the piece's skeleton and clip (its `ghost` layer). The hair kits name the body of the head each fit was made for: `hair-kit`'s male fits (`default` beards, `hair-1`, `hair-2`) and `textured-hair-kit`'s `male` the male body, their `female` fits the female body's LOD 0 in `review/reference-models/humanoid.body.female/lod0.glb`. That file is the `humanoid-body-female` release's LOD 0 as this script builds it (byte for byte the `lod0.glb` of its studio candidate): `bun scripts/production-studio-submit.ts submit humanoid-body-female --entries humanoid.body.female --work <dir> --dry-run`, then copy `<dir>/candidates/humanoid.body.female/lod0.glb`. A socket-attached piece shares only its attach nodes with the body (`Head`), so the studio places the ghost so that its joint of that name coincides with the piece's, as the figure's socket puts it in the game. It is context only: `candidate.json`, its hash and its checks do not change, though the studio manifest does, so adding it makes a revision once. A committed candidate takes the reference of the release entry its `baseline` replaces. An LFS pointer is hydrated with `git lfs pull --include` first.
- **Evidence** the profile requires is measured where the bytes allow it: LOD0 alone has no simplified level to compare (`pose-deformation`, `alpha-coverage`, `deformation-range`); `socket-alignment` and `pivot-frames` record the socket (or attach) or animated nodes' frames in every level. `pose-deformation` of a skinned entry with levels and clips is measured from the levels themselves ([`scripts/pose-deformation.ts`](../scripts/pose-deformation.ts), #961): in the rest pose and each of LOD0's clips at its middle, every LOD0 vertex to the nearest triangle of each level skinned into the same pose, in metres and in pixels at the level's switch distance on the 50° camera; a level missing one of LOD0's clips is not captured. `alpha-coverage` of a vegetation entry with levels is measured from the levels too ([`scripts/alpha-coverage.ts`](../scripts/alpha-coverage.ts)): each level rasterised orthographically from the kit LOD policy's three silhouette views in LOD0's frame (its bounding sphere filling 256 px), cut-out materials alpha-tested at their own cutoff against the base colour texture's full-resolution alpha (KTX2 transcoded with three's Basis transcoder) times the factor and vertex alpha. It records each level's covered share of the frame, that share against LOD0's, and its overlap (intersection over union) with LOD0's coverage per view; a cut-out texture that isn't KTX2 is not captured. Thinned cards that lose coverage, or a far shell that bulges past the crown, show up here before a reviewer opens the levels. Otherwise it says `Not captured: <reason>`.
- **Facets** come from the release's line in `releases.json`, the kit's declaration: humanoids and garments declare `skinned` (sockets required), kits of creatures that carry no equipment `creature` (no sockets), held and worn rigid equipment `attached-rigid` (no collision proxies: the wearer owns collision; [production candidates](production-candidates.md)).
- **Studio task:** `PUT` every blob (retried on network errors, 429 and 5xx), then `GET …/tasks?asset=<id>`:
  - no task (or only a rejected one): `POST …/tasks`, a **new task**;
  - the newest task's latest revision holds the same artifact bytes (the reference model included) and the same technical checks: **nothing** (the candidate manifest names the commit, so its own bytes are not compared). The same bytes with other checks (a corrected profile, #911) are a revision;
  - otherwise `POST …/tasks/{t}/revisions` with `based_on` = its latest revision, a **revision** that keeps the task's history and invalidates an earlier approval.
- **GitHub link** (moenarch-games/mmorpg#1669): `--github-ref owner/repo#number` on `submit` or `submit-candidates` names the issue or pull request the studio posts each reviewer decision and comment on. It is set as `github_ref` on every manifest submitted or revised (the studio keeps it on the task, outside the review identity); when a submission is a no-op and the task's stored link differs, `PUT …/tasks/{t}/github` relinks it. Without the flag nothing is sent; a studio that predates the field (`unknown field` on submit, no link route) is answered without it and the summary says the task was not linked. The publish workflow passes the pull request that merged the pushed commit (`gh api repos/<repo>/commits/<sha>/pulls`, hence the job's `pull-requests: read`), or the `review_github_ref` input on a manual dispatch; *Submit review candidates* takes an optional `github_ref` input. Both reach the script through the environment, never interpolated into it.
- A candidate that carries clip libraries (`clips`, #914) names them in `review_config.clip_libraries`, so the studio plays its own clips (kept inside the [humanoid joint limits](humanoid-joint-limits.md)) rather than the catalogue's; its `joint-limits` check is among the technical checks.
- `game_revision` is the constant `unbound: no game geometry export`: these candidates carry no game export, so the review identity depends on the candidate's bytes alone. `review_config` names the orbit camera, the 50° field of view and the level switch hints.

## Checks the bytes do not meet

The automation never hides a failure and never waives one on the owner's behalf. A profile check the published bytes fail (say, five opaque materials on `static-scenery`'s limit of one) is recorded in `candidate.json` as `waived` with a reason starting `NOT MET (automatic submission #906, not a deliberate waiver)`, so the candidate can be built and looked at, and the studio check **fails**, which blocks approval. Evidence that could not be captured is a failing `evidence:<key>` check. A deliberate waiver is a person's decision: a `config.waivers` entry made by a producer, which the studio shows as passing with `waived: <reason>`.

## Not submitted

Releases `releases.json` marks `unsupported` (effects, audio, materials, map tiles, terrain) and non-model entries (audio, descriptors) are listed in the job summary with their reason, as is a release missing from the file. A new kit adds its line there; the file is no build source, so editing it rebuilds nothing.

## Configuration

| Name | Kind | Value |
| --- | --- | --- |
| `PRODUCTION_STUDIO_URL` | repository variable | `https://moenarch.com/production-studio`; unset turns the submission off |
| `PRODUCTION_STUDIO_TOKEN` | repository secret | the studio's `asset-tooling` producer token; the host keeps only its SHA-256 in `/etc/moenarch/production-studio.toml` (`producers`) |
| `PRODUCTION_STUDIO_PROJECT` | environment, optional | studio project, default `mmorpg` |

The token is sent only as a bearer header and never printed. To rotate it, generate a new one, replace its digest on the host (back up the file, restart only `production-studio`) and the secret.

## By hand

```sh
# What a run would do, reading the studio when a token is set; uploads nothing:
bun scripts/production-studio-submit.ts submit settlement-props --entries settlement.props.barrel --dry-run --work /tmp/studio
# The same path for real (PRODUCTION_STUDIO_URL and PRODUCTION_STUDIO_TOKEN set):
bun scripts/production-studio-submit.ts submit settlement-props --entries settlement.props.barrel
# Only what changed since a kept manifest, from a local build output instead of the live release:
bun scripts/production-studio-submit.ts submit settlement-props --previous previous.json --bundle release-out
```

## Candidates a producer built

`submit-candidates` sends candidate directories that are already built and committed, such as the [Ranger LOD parts](ranger-lod-pilot.md) ([#907](https://github.com/moritzbrantner/asset-tooling/issues/907)), through the same decision and upload: each is verified against its files and recipes first (a changed byte or recipe refuses it), its studio baseline is its manifest's own `baseline`, and a repeat with the same bytes is a no-op.

```sh
bun scripts/production-studio-submit.ts submit-candidates review/ranger-lod-parts/*/candidate.json --dry-run
bun scripts/production-studio-submit.ts submit-candidates review/ranger-lod-parts/*/candidate.json   # PRODUCTION_STUDIO_URL and PRODUCTION_STUDIO_TOKEN set
```

The producer token lives only in the `PRODUCTION_STUDIO_TOKEN` secret, so the real submission runs on `main` through the *Submit review candidates* workflow (`production-studio-candidates.yml`): `gh workflow run production-studio-candidates.yml -f candidates='review/ranger-lod-parts/*/candidate.json'` (add `-f dry_run=true` to only build and verify the plan). It fetches just those candidates' LFS payloads.

These candidates share their logical asset IDs with the release entries they replace, so they land in the same tasks. A later publish that changes one of those entries submits its LOD0-only candidate as a newer revision of that task; the part's levels then need rebuilding from the new bytes anyway.
