# Local repository tool setup

Use mise as the primary setup entry point. Its tasks delegate to this repository's existing installers and read-only diagnostics rather than requiring ambient global ComfyUI, Blender or Python packages. This is the bounded initial profile for the ComfyUI-first operation path in [#212](https://github.com/moritzbrantner/asset-tooling/issues/212), not proof that model-backed generation works.

## Commands

Run from the repository root with mise and Git available:

```sh
mise install
mise run setup
mise run setup:previews
mise run setup:comfyui:nvidia
mise run doctor
```

Use `mise run setup:comfyui:cpu` instead of `mise run setup:comfyui:nvidia` when GPU inference is deliberately unavailable. The Python helper remains available for targeted diagnostics and scripted callers. The default `core` profile uses `bun install --frozen-lockfile` with the installed Bun (the latest stable release, from `mise install`); the lockfile keeps dependency resolution frozen. The `previews` profile reuses `scripts/install-blender.ts`, installs the managed Blender archive declared in `adapters/blender/release.json`, and verifies its SHA-256; FFmpeg/FFprobe must be on `PATH`. No privileged package-manager action is hidden in the script.

`mise run setup:blender` and the `previews` profile install the release named in `adapters/blender/release.json` under `.artifacts/toolchain/blender/<version>/`. Each version has its own directory, so setup can install a new version while keeping prior installations. `python3 scripts/blender-executable.py` prints the path that `mise` exports as `ASSET_TOOLING_BLENDER`.

### Current stable FFmpeg on Ubuntu

The distribution's `apt install ffmpeg` may supply an older release. To use the newest **stable release branch** without changing the system installation:

```sh
CODEC_BIN="$(bun scripts/install-ffmpeg.ts)"
export PATH="$CODEC_BIN:$PATH"
ffmpeg -version | head -n 1
ffprobe -version | head -n 1

# Optional, with the approved review files hydrated:
git lfs pull --include="review/warden-icons/**"
bun scripts/export-warden-icons.ts --check
```

The explicit installer selects the highest numbered `nX.Y` FFmpeg release branch available from [the FFmpeg-Builds maintained Linux builds](https://github.com/FFmpeg-Builds/FFmpeg-Builds), never `master`, and verifies the downloaded archive against the publisher's current SHA-256 before installing it in ignored `.artifacts/toolchain/ffmpeg/`. The validated archive is retained so that cache reuse checks the actual `ffmpeg` and `ffprobe` bytes against independently verified archive members, not merely an editable receipt. Every invocation resolves the publisher's current release metadata; it does not silently pin or use stale cached releases. The selected branch and archive digest are logged to stderr without changing the machine-readable path on stdout. Builds may contain additional fixes cherry-picked into their stable branch after an official point release.

The installer does not execute downloaded binaries while acquiring or validating its cache. GitHub's Ubuntu jobs use the same helper in place of distro FFmpeg. The write-authorized rolling-release job first resolves metadata with the trusted GitHub CLI, then invokes `bun scripts/install-ffmpeg.ts --release-metadata <json-file>` in a separate step without `GH_TOKEN`; a subsequent step reports the actual binary versions without release credentials. Cached archives and executable hashes are still verified against the resolved publisher identity in this mode.

This is acquisition, separate from generation or verification. The Warden export's **approved PNG byte hashes remain immutable**. Newer codec builds can encode *the same pixels* into different PNG bytes, in which case `--check` deliberately fails and requires an explicit reviewed replacement; verification of the already-approved bundle remains independent of FFmpeg.

The `comfyui` setup profile resolves the latest published stable ComfyUI release to its exact Git commit, and uses the Python package resolver to select a compatible stable `comfy-cli`/`comfy-mcp` pair. A new combination of commit, packages, Python identity and backend gets an isolated installation under `.artifacts/toolchain/comfy-installations/<identity>/`. The official CLI installs that exact commit; for `--gpu nvidia` it also installs PyTorch and ComfyUI's requirements. The current selection changes only after the installation passes its checks. Previous installs and model files are not moved or deleted. If the current stable version is incompatible with the supported backend, setup fails without replacing the prior selection. [`scripts/toolchain.json`](../scripts/toolchain.json) retains CPU wheel pins and the legacy installation identity for exact historical checks. This project does not implement its own inference runtime, updater or package resolver. An installed environment's resolved dependency snapshot is hashed and checked on subsequent runs. **The upstream Python dependency graph is not yet a cross-machine hash-locked wheel set**; its first-time resolution can vary. Do not claim byte-identical environment reproduction solely from the receipt.

`--gpu cpu` is supported on Linux x86_64 with CPython 3.10–3.15 only; any other platform fails closed before anything is installed, naming the platform. comfy-cli installs the source only (`--cpu --skip-torch-or-directml --skip-requirement`), because its resolver would otherwise pull a CUDA torch build from PyPI ([#220](https://github.com/moritzbrantner/asset-tooling/issues/220)). The wheel set is chosen by probing the runtime interpreter's platform and ABI, not the caller's, and the runtime venv must be a real directory inside `.artifacts/toolchain` (no symlinked path component). Setup then installs the `+cpu` torch and torchvision wheels pinned by URL and SHA-256 in `comfyui.cpuTorch` (`pip --require-hashes --no-deps`), then ComfyUI's `requirements.txt`, runs `pip check`, and probes that torch imports as the pinned build without CUDA. Only torch and torchvision are hash-pinned. The CPU receipt records `torch: {version, cuda: null, wheels: [{name, sha256}]}`, and `doctor` requires it to match the pins.

To launch the locally installed server after setup:

```sh
mise run comfy:launch
```

Use `mise run comfy:paths` to obtain the active workspace, models directory, CLI, MCP executable and exact setup receipt. Point a compatible local agent at `python3 scripts/setup-tools.py comfy-mcp` (from the repository root); the wrapper supplies the selected `COMFY_BIN`. This is agent-local setup, not a game dependency. Setup never starts a service or modifies global MCP configuration. Model acquisition remains explicit: select the new installation's model directory or deliberately reuse existing verified model files; upgrades do not download them automatically.

## Idempotency and scope

`doctor` is non-mutating, offline and machine-readable. Setup resolves current stable releases; when the verified resolved identity is unchanged, it reuses the environment. Setup converges managed state only through supported reconciliation steps ([Atlas Decision 5.1.3](decisions/atlas.md)); `doctor` reports mismatches until resolved.

The first convergence step is the CPU torch backend. When a managed `--gpu cpu` install is otherwise intact (receipt, source revision and origin, recorded environment hashes) but has no torch record or a CUDA torch record, `setup --profile comfyui --gpu cpu` uninstalls only the installed CUDA-only distributions (`nvidia-*`, `cuda-*`, `triton`) that the installed torch requires, directly or through other such packages (for example `cuda-toolkit[...]`), installs the pinned `+cpu` wheels, re-runs `pip check` and the torch probe, and rewrites the receipt. It does not reinstall ComfyUI. Unexplained drift still fails closed: source revision or origin, changed environment hashes, and unowned checkouts. An explicitly requested different backend resolves into a separate managed environment rather than altering the previous one.

Failed partial installations are left available for inspection; remove only the deliberately disposable managed directory after investigating, not a user-owned installation. All managed files are under the already ignored `.artifacts/` directory.

ComfyUI checkpoints, workflow JSON, custom nodes, model licenses, output selection and real generation are *not* installed or approved by the setup command. Prepare those through their declared acquisition and acceptance paths ([#212](https://github.com/moritzbrantner/asset-tooling/issues/212), [#211](https://github.com/moritzbrantner/asset-tooling/issues/211)). A successful doctor means the tools and runtime match this repository's known setup, **not** that image generation or an agent MCP connection has been accepted. No hidden model downloads, cloud inference, or paid-provider fallback.
