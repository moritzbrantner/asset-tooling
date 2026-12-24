# Blender script backend

`external.blender.script@1` runs a consumer-owned, hash-pinned Python script inside the configured Blender, whose exact version the spec declares, and records the result with the ordinary receipt/verify contract. asset-tooling owns the runner, the version check, and provenance; the consumer owns the script and therefore the art and game semantics it encodes.

The public `asset-tooling/recipes/corn` recipe shows a script with a second executable source: it runs the Wheat native leaf authoring as a declared hash-pinned dependency. Both executable sources are recorded, and `inputs.load_source("authoring")` executes the verified snapshot bytes.

## Spec

```json
{
  "schemaVersion": 1,
  "assetId": "zoo.animal.zebra",
  "generator": { "id": "external.blender.script", "version": "1" },
  "randomness": { "mode": "none" },
  "inputs": {
    "script": { "path": "build_assets.py", "sha256": "<sha256 of the script>" }
  },
  "models": {},
  "parameters": {
    "blenderVersion": "5.3.0",
    "arguments": { "asset": "zebra" }
  },
  "output": { "path": "production/zebra.glb" },
  "reproducibility": { "expected": "exact" }
}
```

- `inputs.script` is required and must be a `.py` file. Every other declared input is passed to the script by name as its portable `/`-separated path relative to the spec directory, which is the runner's working directory. The runner rechecks all declared files into a disposable snapshot before executing the primary script. For a declared Python dependency, use `inputs.load_source(name)` to compile and execute the verified snapshot bytes, returning its module namespace. The path map and original working directory remain compatible; changing that map does not redeclare loader inputs. Each declared input retains its own verified copy even when paths alias. The loader ignores ambient bytecode and does not reopen mutable source files.
- `parameters.blenderVersion` must be an exact `MAJOR.MINOR.PATCH` release: the version of the Blender the recipe runs with (`ASSET_TOOLING_BLENDER`, read from its `--version`; without one, the managed release below). No particular Blender is required (owner decision on #993, 2026-12-08), but the probe fails closed when the executable's version differs from the declared one, so a receipt always names the Blender that produced it and a spec made with another Blender is rebuilt, never replayed on this one.
- `parameters.arguments` is an arbitrary JSON object handed to the script. Seed any randomness through it; `randomness.mode` must be `none`.
- `models` must be empty; Blender itself is identified by version, and the receipt's environment records its build hash, executable SHA-256, and Python runner SHA-256.

## Script contract

The script must define:

```python
def generate(output_path: str, arguments: dict, inputs: dict[str, str]) -> dict:
    ...
```

It runs in a `--factory-startup` background session, writes exactly one file at `output_path`, and returns JSON-serializable observations. It must not read undeclared files or the network. Receipt observations wrap the script's observations as `{"runner": "blender-script-runner-v1", "blenderVersion": ..., "script": {...}}`.

The runner reads the declared script once, verifies that byte snapshot against the source pin, and compiles/executes the same bytes. It ignores source-adjacent Python bytecode caches and does not create them when loading the declared script. Normal module metadata and the source's own compiler/future semantics are preserved. The runner's existing SHA-256 environment component records this implementation change; receipts from an older runner report environment drift rather than silently claiming the same execution.

## Determinism

The backend declares exact capability, and `verify` replays the script and compares output bytes. With one Blender binary, Blender's glTF exporter produces byte-identical output across processes for scripts that avoid nondeterministic data. One known exception: bevel-derived UV coordinates can differ in their final float bits between runs, so untextured assets should export with `export_texcoords=False`.

### The same bytes on every runner

One recipe with one Blender gives other bytes on another machine for three reasons (measured on hosted runners on 2026-12-24, [#1282](https://github.com/moritzbrantner/asset-tooling/issues/1282)):

| Difference | Where it comes from | What removes it |
| --- | --- | --- |
| Processors with and without AVX-512 | numpy has other code for AVX-512, which rounds differently: single texels of packed atlases | the launcher |
| The number of processor threads | Blender's Decimate gives other triangles | the launcher |
| Intel and AMD | Blender's mesh raycast (selected-to-active bakes, raycast nodes) uses Embree, which divides through the processor's approximate reciprocal. The makers' tables differ, so hits differ in their last bits, and a ray at an edge can hit another face | nothing in a released Blender; the publish job builds on AMD only |

`bun scripts/repeatable-blender.ts <blender> <launcher>` writes the launcher: it starts that Blender with four threads, as a hosted runner has, and with numpy and OpenBLAS held to AVX2. The `build-release` action runs every release build through it. To compare a local build with a published one, point `ASSET_TOOLING_BLENDER` at a launcher on an AMD machine.

**What a publish compares.** The `Publish rolling releases` workflow compares the built tar's sha256 with the live one, and both come from AMD runners through the launcher. So a different tar is a change of content, or the first publish after a change to the launcher or Blender. A job cannot ask for a processor, so a Blender release whose publish job lands on another one builds nothing, says so in a notice and starts the workflow again for that release; after ten handovers without an AMD runner it fails. `release-consumer` on a pull request builds on whatever runner it gets and names the processor in its log: on Intel it reports changed entries for a kit whose AMD build is unchanged.

With empty caches and the launcher, `limestone-rocks`, `greyhaven-trees` and `greyhaven-pines` each gave one tar on EPYC 7763, 9V74 and 9V45 (Zen 3 to 5) and one other tar on the Intel runners. Other kits were not compared.

## Installing Blender

Generation never downloads Blender. `adapters/blender/release.json` names the managed release that CI and `mise run setup:blender` install (version, official archive URL, and SHA-256; 5.3.0), and

```sh
bun scripts/install-blender.ts <install-directory>
```

downloads that archive, verifies its SHA-256, extracts it, and prints the executable path. Point `ASSET_TOOLING_BLENDER` at it (otherwise `blender` on `PATH` is used). The `Validate / blender-script` job does exactly this before running the round-trip tests.

Repeated installation verifies the cached archive again and compares the complete installed tree with a fresh extraction, including file hashes, executable permissions, and symbolic links. An identical installation is reused without rewriting it; drift is reconciled from the verified archive. Corrupt archive cache entries fail closed. Archive cache bytes live in OS temporary storage.

## Updating Blender

To move to a newer Blender release, update `adapters/blender/release.json` (version, URL, and the official SHA-256 from `download.blender.org`), run the round-trip tests with the new executable, and update consumers' `parameters.blenderVersion`. Consumers then regenerate: their receipts change because the environment changed, and `verify` must report `exact` against the new receipts.
