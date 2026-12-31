# asset-tooling agent contract

## Purpose

The owner-controlled product intent is in `docs/decisions/atlas.md`. Read the relevant Decisions and Questions before changing product capabilities; stable IDs and unanswered Questions are not implementation status or GitHub issue substitutes.

Before authoring or refining visual content, consult [`docs/style-references/README.md`](docs/style-references/README.md) for the matching consumer family's actual game-camera captures and provenance. Missing reference categories are explicitly listed there; never treat the existence of a screenshot as owner approval.

`asset-tooling` owns reproducible asset-generation and processing contracts. It does not own game-specific runtime semantics.

**No new models here (Decision 9.1.3).** This repository is the tool that builds models, not their home:

- A model that one game uses goes into that game's repository, with its recipe. [railhead's `kits/`](https://github.com/moenarch-games/railhead/tree/main/kits) is the example: its build scripts run the Blender of a checkout of this repository. How a kit is set up, moved, published, pinned, fetched, read, looked at and edited is in [`docs/kits-in-games.md`](docs/kits-in-games.md).
- A model that several games share goes into [kit-characters](https://github.com/moenarch-games/kit-characters), [kit-nature](https://github.com/moenarch-games/kit-nature), [kit-places](https://github.com/moenarch-games/kit-places) or [kit-effects](https://github.com/moenarch-games/kit-effects), with its recipe; houses one can walk into are in [kit-houses](https://github.com/moenarch-games/kit-houses).
- The kits that are already here stay until they are moved, and can be fixed here. Build steps that any kit can use, processing, checks and their tests belong here.

## Experimental asset iteration (Decision 7.1.4)

- For disposable generated output, use **current → inspect → adjust → replace**, with optional side-by-side candidates. Do not add output release tags, archive histories, per-file consumer pins or byte-identical historical rebuild requirements solely for each visual revision. Existing published consumer bundles remain unchanged until the consumer intentionally adopts a replacement.
- Open the current output in the existing Pages gallery/review surfaces and in a real consumer at gameplay scale. Do not mistake a passing import/receipt test for good-looking art, and do not claim a fixed published comparison shows a newer local output.
- The exact-replay rules below remain for operations that explicitly promise deterministic bytes, not for every provisional preview. Keep source licensing, safe model/source acquisition, format validity, declared dependencies and public API compatibility; do not use disposable-output policy to bypass those boundaries.
- Before developing a broader internal foundation, check an established Blender/ComfyUI/three.js reference and identify the specific missing quality, control or cost. A scoped internal improvement may come first, but must not hold unrelated consumers hostage.
- Asset kits follow [`docs/kit-standard.md`](docs/kit-standard.md), wherever they live. Keep each kit independently buildable and publishable; related kits may share an issue or PR. Game integration stays with the consumer repository.
- Author fast (Decision 5.1.7): adapt a fitting free/CC0 model before authoring from scratch, rebuild incrementally into the same output directory, shape interactively in a live Blender through its MCP add-on, and iterate on quick single renders; run full suites and review sheets only before merge.
- Rolling releases publish from CI when the PR merges (#397, README "Publishing a rolling release"). Do not hand the owner `gh release upload` commands for a release in `ROLLING_RELEASES` (one `releases/<release>.json` each, read by `scripts/publish-release.ts`). Use `gh workflow run publish-releases.yml -f release=<name>` to republish one. Owner upload commands remain only for `MANUAL_RELEASES`. Each rolling release has its own `releases/<release>.json` (runner needs and cost `budget`), and each Blender suite its own `test/blender/<suite>/suite.json`; never edit the shared registries in `scripts/publish-release.ts`, `scripts/report-kit-costs.ts` or `scripts/ci-plan.ts` for one kit, since that reruns every kit (#574).
- Flag cross-repository ownership changes: Blender and ComfyUI author; `asset-tooling` prepares/reviews/exports; `workflow-editor` authors workflows, `workflow-runner` executes, `workflow-engine` orchestrates; games own gameplay/world placement and use established renderers. Do not duplicate those owners.

## Boundaries

- Asset intent is declared in versioned specs. Generators consume validated specs instead of ad-hoc prompts or ambient state.
- For supported generative-media operations, treat ComfyUI as the external reference behind asset operations, not a graph/queue/model runtime to clone. Any internal replacement must have an explicit provider selection, consumer evidence and a reversible rollout. See `docs/comfyui-first.md`.
- Generation receipts are evidence. They record the declared spec hash, generator/model identity, input hashes, execution fingerprint, and output hash.
- Exact reproducibility is earned by rebuilding and comparing output bytes; it is never inferred from the presence of a seed alone.
- Verification is non-mutating and cache-independent. Generation may reuse a verified local cache entry, but `verify` must replay the authoritative backend.
- Generation-cache entries are disposable acceleration state, not provenance evidence. Verify declared dependencies before lookup and verify cached blobs by their content hash before reuse.
- The `.asset-tooling/cache` and `.asset-tooling/objects` namespaces are tool-owned disposable state. Durable canonical third-party payloads do not live there.
- `assets/canonical/` is the durable Git LFS-backed payload namespace. Every file there must have exactly one `catalog/storage.json` entry whose source is shared, license-accepted, and content-pinned.
- Catalog/provider/storage manifests, license evidence, hashes, operation descriptors, receipts, and other reviewable metadata stay in normal Git; canonical payload bytes under `assets/canonical/` stay behind Git LFS pointers.
- A Git LFS pointer is not sufficient provenance evidence. Storage verification must hydrate the object and compare its actual SHA-256 and byte length with the catalog source pin.
- Consumers resolve durable payloads through `asset-tooling/catalog/storage`; they must not infer LFS paths or trust pointer metadata directly.
- Importing a durable payload re-verifies hydrated bytes and copies them into the consumer's disposable content-addressed object store as the existing provenance-bearing `AssetRef`. It does not create a second identity or trigger network acquisition.
- Canonical LFS promotion is an explicit reviewed mutation. Acquisition may measure a candidate and prepare a review branch, but it must not silently redefine `main` or bypass exact-head PR validation.
- Generation and receipt creation are explicit mutations and must reconcile existing output instead of rewriting identical files.
- Stable machine-visible paths are portable `/`-separated paths relative to the asset spec directory. Do not make behavior depend on the caller's working directory.
- Generator backends must fail closed when a declared model, input, runtime requirement, or hash does not match.
- Network acquisition is separate from generation. Once declared model/input dependencies are present, deterministic generation and verification must not require hidden downloads.
- Model acquisition may accept a convenient provider branch or tag only as a request: resolve it first to an immutable provider revision, download using that revision, and record provider identity, revision, license evidence, every accepted file hash/length, acquisition implementation identity, and the final bundle hash. Authentication tokens and provider cache metadata are never provenance. Generation consumes only the resulting local hash-pinned artifact and must not invoke acquisition.
- Generated artifacts and provisional review screenshots/logs are disposable by default (Decision 7.1.11). Keep committed review material only while needed for active review, provenance/approval, regression fixtures or style references; verify acceptance and references before removal. Commit an output or receipt only when a consumer/distribution contract intentionally requires it.
- `review/` is the review namespace, separate from the canonical catalog and `assets/canonical/`. Keep candidate manifests and provenance in normal Git and review payloads under the existing Git LFS rules. For Warden/image exports, approval is the exact SHA-256 selected in an `approved-png-v1` bundle export (Decision 4.1.3); the approved Warden export and replay command are documented in [`docs/local-tool-setup.md`](docs/local-tool-setup.md). Pages hydrates `review/**` and the required Ranger canonical source members, verifying the applicable pins (see [`docs/animation-viewer.md`](docs/animation-viewer.md#ranger-comparison)).
- For Production Studio submissions, [`docs/production-candidates.md`](docs/production-candidates.md) and Decision 7.1.9 define hash-bound candidates as technical evidence, not approval. Human approval and audit history belong to the review service; game integration and authoritative collision remain consumer-owned. Review submissions are not canonical catalog assets.

## Local tool setup

`mise install && mise run setup` installs the tools `mise.toml` lists at their latest stable releases (no exact Bun pin; the lockfiles stay frozen), the Python requirements into `.venv` and the managed Blender named in `adapters/blender/release.json` (`ASSET_TOOLING_BLENDER`). Use `mise run doctor` for read-only local tooling diagnostics and `mise run setup:comfyui:cpu` or `mise run setup:comfyui:nvidia` for explicit ComfyUI setup; mise delegates to the existing helpers. Runtime/model acquisition and visual approval are separate from setup; see `docs/local-tool-setup.md`.

## Validation

Run `bun install --frozen-lockfile` during setup, then `bun run check` for the ordinary deterministic gate. It validates catalog and storage-manifest structure without hydrating the whole LFS corpus.

While iterating, run the affected files with `bun test <file>` rather than the whole suite. Tests that spawn Blender run only with `BLENDER_TESTS=1` and `ASSET_TOOLING_BLENDER` set (any Blender: recipes declare the exact version they run with, #993; snap Blender needs `TMPDIR` under `$HOME`); otherwise they skip. The hosted `blender-script` job sets both. Put a test that spawns Blender under `test/blender/kits` (bundle builders), `test/blender/oracles` (a comparison against an outside tool, [`docs/oracle-parity.md`](docs/oracle-parity.md); its job fetches the tools) or `test/blender/recipes` (everything else), and a test that needs `ASSET_TOOLING_REQUIRE_HYDRATED_STORAGE=1` under `test/hydrated`. CI runs each directory as one job, so no workflow edit is needed; a suite whose `suite.json` has `"split": true` (the oracles) runs one job per test file instead, so keep such a file able to run on its own.

Hosted jobs skip work that already passed on the same content (on trial since 2026-12-23, [reusable-workflows `passed-before`](https://github.com/moritzbrantner/reusable-workflows#validation-reuse)). `scripts/ci-plan.ts` gives each Blender job a digest of every file that could pick it, the Linux `bun run check` job a digest of the whole repository, and the macOS and Windows ones a digest of the package's own code, tests and runtime. A check job whose digest passed within the last seven days reports success in seconds, with a notice linking the run that passed. A Blender job whose digest passed is left out of the run altogether, so it does not wait for a runner (since 2026-12-24): the summary of `Classify PR changes` lists the jobs left out and the runs that passed, and `merge-ready` accepts a run in which none is left. The run after a merge and a second push that leaves a job's files alone are the usual cases. A pull request's `release-consumer` build also skips when its sources, its job's steps and the live release are those of a build that passed (since 2026-12-26); the publish job after the merge always builds. The nightly run and a manual dispatch never skip, and neither does "Re-run jobs". A new file that a Blender job's steps read outside its tests' closures goes into `BLENDER_JOB` in `scripts/ci-plan.ts`.

A Geometry Nodes family (`adapters/blender/geometry_nodes/<family>.py`) runs the Blender tests whose sources name one of its groups as a string, since a run loads only the core and its group's family; `core.py` runs all of them. A test that lists or reads the whole library counts for every family (`narrowNodeLibrary` in `scripts/ci-plan.ts`). So name a group literally: a test that puts its name together at run time is not seen.

A script under `adapters/blender/` that no test reaches runs every Blender job, because the planner cannot tell who loads it. A review script that no test reaches is the exception: `<kit>_review.py` runs only the suite `test/blender/<kit>` or `<kit>-kit`, or none. So give a script that only renders pictures for people that name, and no script a build loads. A tool a person runs by hand, whose output is committed, runs no Blender job once `HAND_TOOLS` in `scripts/ci-plan.ts` lists it (`hair_kit_author.py`); a test fails if a build or a test loads a listed one.

A canonical payload counts for a Blender suite only through the suite's `lfs` globs in `suite.json` and through payload paths a source names one by one; a catalog entry counts through its payload path (#1340). So adding an asset runs the suites that hydrate it and no others. A Blender test that reads a payload must have it in its suite's `lfs` globs: without that the job neither hydrates the payload nor runs when it changes.

Run `bun run catalog:storage:verify` from a Git LFS-hydrated checkout when changing canonical payload storage. Hosted `Validate / canonical-storage` additionally runs `git lfs fsck` and verifies every hydrated payload against its catalog SHA-256 and byte length.

The test suite covers canonical hashing, published-contract immutability, package shape, fail-closed dependency checks, content-addressed cache integrity, idempotent generation, exact rebuild verification, output/cache tampering, catalog acquisition/promotion boundaries, canonical-storage identity and consumer materialization, model-acquisition deterministic packaging/offline verification/tamper rejection, and environment drift reporting.

## GPU timing on the shared machine

Several agents in different repositories share the development machine's GPU, and timings taken while another session renders are not comparable (runs swung by up to 60 % on 2026-12-08). Every GPU timing (frame times, route timings, benchmark A/B runs) takes the machine-wide lease that render-engine's `scripts/gpu-timing.sh` takes (moritzbrantner/render-engine#349): wrap the measured command in `flock "$HOME/.cache/gpu-timing.lock" <command>`, after building. Renders, builds and tests take no lease. Before and after, list the GPU's other compute apps (`nvidia-smi --query-compute-apps=pid,process_name --format=csv,noheader`). If any besides the desktop's ran, report the numbers as contaminated. Alternate before and after runs, and quote the fastest of each side with the spread.

## Design for reuse from the start

Build reusable solutions by default, even when the request names only one example. Before implementing, identify the underlying problem and a materially different next use case. Design the first implementation so both use the same entry point, core logic and validation. Reuse existing tools and contracts. Keep case-specific choices in data, configuration or small, replaceable strategies. Adding a related case should not require copying the workflow or rebuilding its foundations.

Exercise the shared path on both cases where feasible, document how to extend it and state any unverified limits. Avoid speculative frameworks. Only deliver a one-off, proof of concept or minimal prototype when the owner explicitly requests that scope.
