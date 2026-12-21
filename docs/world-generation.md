# Provider-neutral world generation

`world.generate@1`, published through `asset-tooling/operations/generation/world`, is the contract for generating a navigable world from image, multi-image or video conditioning. It is an ordinary asset operation: callers select a provider by data, and provider adapters plug in behind it. No vendor, model or coordinate system is part of the contract.

## Inputs

| Port | Cardinality | Meaning |
| --- | --- | --- |
| `sources` | 1..64, ordered | Conditioning media: `image/png`, `image/jpeg`, `image/webp` (kind `image`) or `video/mp4`, `video/webm`, `video/quicktime` (kind `video`). |
| `provider-assets` | optional, 1..8, ordered | Local provider model bundles in the order named by `parameters.provider.assets`. Cloud providers take none. |

## Parameters

- `provider.id`: a registered provider id.
- `provider.modelId` and `provider.modelVersion`: the requested model and version. Both are opaque provider strings, because cloud models have no commit digest. The bundle's reported version is recorded beside the requested one.
- `provider.assets`: role names for `provider-assets`. They must equal the provider's role list, in order.
- `provider.parameters`: provider-specific parameters, passed through unchanged. The provider adapter may validate them. Keys that look like credentials (token, secret, password, apiKey, authorization, credential, cookie, signature) are rejected at any depth.
- `conditioning.mode`: one of the following.
  - `image`: exactly one image.
  - `multi-image`: two or more images.
  - `video`: exactly one video.
- `conditioning.sources`: one `{ id }` per source input, in input order. Each `id` is a unique token. Provider cameras use it to refer to a source.
- `prompt`: an optional text prompt, up to 4000 characters.
- `quality`: the quality intent, `draft`, `standard` or `high`.
- `representations`: maps each of `splat`, `visual-mesh` and `collider-mesh` to `required`, `optional` or `omit`. At least one must not be `omit`.
- `seed`: an optional decimal string. Whether it is required, optional or rejected depends on the provider.

The request fails before the provider is called in any of these cases:

- The mode does not match the sources.
- The provider cannot read a source's media type, or receives too many sources.
- The provider cannot deliver a `required` representation.
- The provider does not accept a prompt or seed that was given.
- The provider assets are reordered.

## Outputs

| Port | Required | Kind / media type |
| --- | --- | --- |
| `splat` | no | `splat`: `application/x-ply` (3DGS PLY) or `application/x-spz` (gzip-compressed SPZ). |
| `visual-mesh` | no | `mesh`: `model/gltf-binary` |
| `collider-mesh` | no | `mesh`: `model/gltf-binary` |
| `provider-frame` | yes | `world-frame`: `application/json` |

Each representation is stored as its own content-addressed asset. Every asset's metadata records the following:

- the operation and build SHA-256;
- the provider id and kind;
- the model id with its requested and reported versions;
- the provider parameters and provider asset hashes;
- each conditioning source's index, id, SHA-256 and media type;
- the prompt, quality, representation request and seed;
- the reproducibility label;
- `coordinates: "provider"`.

`provider-frame` is a canonical JSON document with schema `asset-tooling.world-provider-frame` version 1 and `authority: "provider"`. It holds the following:

- The provider's declared coordinate system, `{ up, handedness, forward?, metersPerUnit?, cameraConvention }`, or `"undeclared"` if the provider did not declare one.
- The provider's cameras, each with `{ id, cameraToWorld, sourceId?, frameIndex?, intrinsics? }`. `cameraToWorld` is a column-major 4×4 matrix in provider space.
- Named provider transforms.
- A per-representation summary: hash, media type, splat point count or glTF warning count.
- Non-secret provider metadata, such as a job id.

These are provider data. They are not globally authoritative coordinates. Aligning a world to a consumer scene is the consumer's job, or a later normalization step (#185).

## Fail-closed bundle validation

The provider returns `{ modelVersion, representations, frame?, metadata? }`. The whole bundle is validated before anything is stored, so a failed generation never promotes partial outputs. Generation fails in any of these cases:

- A `required` representation is missing, or none of the requested representations was delivered.
- A claimed representation is malformed. This also applies to an `omit` representation that the provider sent anyway, even though it is then discarded. Malformed means one of:
  - the media type is wrong for its port;
  - the bytes are empty;
  - a GLB fails the Khronos validator or has no rendered geometry;
  - a PLY has no complete header or no vertices;
  - an SPZ is not gzip, has the wrong magic number, or has no points.
- A camera refers to an unknown source.
- A matrix is not 16 finite numbers.
- Intrinsics are not positive.
- An unknown field is present.
- Provider metadata contains a credential-like key.

## Reproducibility

The label is `approximate` when the provider declares `exactCapable: false`, which is the case for world models in practice, and `unverified-exact-capable` otherwise. A seed never upgrades the label. Only a replay that reproduces the bytes earns exactness, so this operation never labels a first output `exact`. The operation has no generation cache: a provider call is a fresh generation.

## Providers

`defineWorldGenerationProvider(adapter)` validates an adapter with these fields:

- `id`
- `kind`: `local` or `cloud`
- `conditioning`: the supported modes
- `sourceMediaTypes`
- `maxSources`
- `representations`: what it can deliver
- `prompt`: a boolean
- `seed`: `none`, `optional` or `required`
- `assets`: role names
- `exactCapable`
- `validateParameters`: optional
- `generate(request)`

`generate` receives the following:

- the normalized provider request;
- the conditioning sources, each with id, media type, SHA-256 and bytes;
- provider assets by role;
- the prompt, quality, representation request and seed.

It returns the bundle described above. It must not put credentials in the bundle. It must not return until the generation has finished or failed: polling and resuming belong to the adapter, not to an agent loop.

`WORLD_GENERATION_PROVIDERS` lists the registered providers' capabilities. It is currently empty, because the first concrete adapter (World Labs Marble) is #184. Callers and tests pass adapters through `createWorldGenerateOperationExecutor({ providers })`.
