# Provider-neutral masked image edit

`image.edit@1`, published through `asset-tooling/operations/image/edit`, edits the masked region of a source image: object removal, clean plates and prompted masked edits (#182). Callers select a provider by data. The output is always classified as edited appearance, never as camera evidence, so a downstream reconstruction cannot mistake it for an observation.

## Inputs

| Port | Cardinality | Meaning |
| --- | --- | --- |
| `source` | 1 | Source image (`application/vnd.moritzbrantner.rgba8+json`; decode PNG/JPEG with `image.decode@1`). |
| `mask` | 1 | Binary edit mask, same size as `source`. Alpha 255 selects a pixel for editing, alpha 0 keeps it; RGB is ignored. |
| `references` | optional, 1..8 | Reference images for providers that use them. |

## Parameters

- `intent` — `remove`, `clean-plate` or `masked-edit`.
- `prompt` — the edit description. Required for `masked-edit`; rejected by providers without prompt support.
- `emptyMask` — `reject` (a mask selecting no pixels fails) or `passthrough` (the output repeats the source pixels, still labelled as edited appearance with `noOp: true`).
- `provider.id`, `provider.parameters` — the provider and its own validated parameters.
- `seed` — decimal string; required by seeded providers and rejected by unseeded ones.

## Masks

Masks with partial alpha (1..254), a size different from the source, or (for fill providers) every pixel selected fail closed with an explicit message. Soft masks are not part of v1; feathering belongs to a later version or to a provider parameter.

## Providers

| Provider | Kind | Intents | Prompt | References | Seed | Parameters |
| --- | --- | --- | --- | --- | --- | --- |
| `harmonic-fill` | local, deterministic | remove, clean-plate | no | 0 | no | `iterations` 0..4096, default 256 |

`IMAGE_EDIT_PROVIDERS` exports this table. A request the selected provider cannot honor fails closed instead of being silently degraded.

`harmonic-fill` (model `asset-tooling/harmonic-fill`, revision `onion-peel-gauss-seidel-v1`) fills the hole from its boundary inward, then runs a fixed number of Gauss-Seidel sweeps of the discrete Laplace equation over the masked pixels, per straight-alpha RGBA channel. It removes small objects cleanly from smooth or low-texture backgrounds (sky, plaster, gradients); it does not synthesise texture, so large holes in textured backgrounds come out blurred.

To add a model-backed provider (for example a ComfyUI inpainting workflow through the existing ComfyUI transport), add an entry to `PROVIDERS` in `src/image-edit-operation.ts` with its intents, prompt/seed/reference support, pinned model identity and an `edit` implementation. The request contract and evidence stay unchanged.

## Output and evidence

The output is one RGBA8 image of the source size. Its metadata records `evidence: "edited-appearance"`, `cameraObservation: false`, the operation id/version, the provider id/kind/model/revision, the reproducibility label, the intent, prompt, seed and provider parameters, `sourceSha256`, `maskSha256`, every reference SHA-256, `editedPixelCount` and `noOp`. Pixels outside the mask are byte-identical to the source.

The build identity binds the normalised request, the exact source, mask and reference `AssetRef`s (hashes included) and the provider identity. Outputs are labelled `unverified-exact-capable` for deterministic providers and `approximate` otherwise; exactness is earned only by a replay that reproduces the bytes.
