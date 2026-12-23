import path from "node:path";
import { gunzipSync } from "node:zlib";
import { resolveAssetObject, storeAssetObject, verifyAssetObject } from "./asset-store.js";
import { canonicalJson } from "./canonical.js";
import { validateGltf } from "./gltf-processing.js";
import { sha256Bytes, sha256Text } from "./hash.js";
import {
  createAssetOperationBuildIdentity,
  createAssetOperationRegistry,
  normalizeAssetOperationResult,
} from "./operations.js";

const OPERATION_ID = "world.generate";
const OPERATION_VERSION = "1";
const IMPLEMENTATION_VERSION = "1";
const MAX_SOURCES = 64;
const MAX_PROVIDER_ASSETS = 8;
const MAX_CAMERAS = 4096;
const MAX_PROMPT_LENGTH = 4000;
const TOKEN_PATTERN = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const SEED_PATTERN = /^(0|[1-9][0-9]*)$/;
const CREDENTIAL_KEY_PATTERN = /token|secret|password|passwd|api[-_]?key|authori[sz]ation|credential|cookie|signature/i;

const GLB_MEDIA_TYPE = "model/gltf-binary";
const PLY_MEDIA_TYPE = "application/x-ply";
const SPZ_MEDIA_TYPE = "application/x-spz";
const FRAME_MEDIA_TYPE = "application/json";
const IMAGE_MEDIA_TYPES = ["image/png", "image/jpeg", "image/webp"];
const VIDEO_MEDIA_TYPES = ["video/mp4", "video/webm", "video/quicktime"];

const CONDITIONING_MODES = ["image", "multi-image", "video"];
const QUALITIES = ["draft", "standard", "high"];
const REQUEST_LEVELS = ["required", "optional", "omit"];
const PROVIDER_KINDS = ["local", "cloud"];
const SEED_SUPPORT = ["none", "optional", "required"];
const AXES = ["+x", "-x", "+y", "-y", "+z", "-z"];
const HANDEDNESS = ["right", "left"];
const CAMERA_CONVENTIONS = ["opengl", "opencv", "unspecified"];

/** Each world representation is an independent, optional output port. */
const REPRESENTATIONS = Object.freeze({
  splat: { kind: "splat", mediaTypes: [PLY_MEDIA_TYPE, SPZ_MEDIA_TYPE] },
  "visual-mesh": { kind: "mesh", mediaTypes: [GLB_MEDIA_TYPE] },
  "collider-mesh": { kind: "mesh", mediaTypes: [GLB_MEDIA_TYPE] },
});
const REPRESENTATION_IDS = Object.keys(REPRESENTATIONS);

const OPERATION_REGISTRY = createAssetOperationRegistry([
  {
    schemaVersion: 1,
    id: OPERATION_ID,
    version: OPERATION_VERSION,
    label: "World generation",
    description:
      "Generate a world from image, multi-image or video conditioning through a selected world-model provider, keeping splat, visual mesh and collider mesh as independently optional outputs and provider cameras/transforms as provider-space data.",
    category: "model.world",
    inputs: [
      {
        id: "sources",
        label: "Ordered conditioning images or video",
        assetKinds: ["image", "video"],
        mediaTypes: [...IMAGE_MEDIA_TYPES, ...VIDEO_MEDIA_TYPES],
        cardinality: { min: 1, max: MAX_SOURCES },
      },
      {
        id: "provider-assets",
        label: "Local provider model bundles in declared role order",
        assetKinds: ["model"],
        mediaTypes: ["application/zip"],
        cardinality: { min: 1, max: MAX_PROVIDER_ASSETS },
        required: false,
      },
    ],
    outputs: [
      ...REPRESENTATION_IDS.map((id) => ({
        id,
        label: { splat: "Gaussian splat", "visual-mesh": "Visual mesh", "collider-mesh": "Collider mesh" }[id],
        assetKinds: [REPRESENTATIONS[id].kind],
        mediaTypes: REPRESENTATIONS[id].mediaTypes,
        required: false,
      })),
      {
        id: "provider-frame",
        label: "Provider cameras, transforms and coordinate conventions",
        assetKinds: ["world-frame"],
        mediaTypes: [FRAME_MEDIA_TYPE],
      },
    ],
    parameterSchema: {
      type: "object",
      additionalProperties: false,
      required: ["provider", "conditioning", "quality", "representations"],
      properties: {
        provider: {
          type: "object",
          additionalProperties: false,
          required: ["id", "modelId", "modelVersion", "parameters"],
          properties: {
            id: { type: "string", pattern: TOKEN_PATTERN.source },
            modelId: { type: "string", minLength: 1 },
            modelVersion: { type: "string", minLength: 1 },
            assets: { type: "array", items: { type: "string", pattern: TOKEN_PATTERN.source } },
            parameters: { type: "object" },
          },
        },
        conditioning: {
          type: "object",
          additionalProperties: false,
          required: ["mode", "sources"],
          properties: {
            mode: { type: "string", enum: CONDITIONING_MODES },
            sources: {
              type: "array",
              minItems: 1,
              maxItems: MAX_SOURCES,
              items: {
                type: "object",
                additionalProperties: false,
                required: ["id"],
                properties: { id: { type: "string", pattern: TOKEN_PATTERN.source } },
              },
            },
          },
        },
        prompt: { type: "string", minLength: 1, maxLength: MAX_PROMPT_LENGTH },
        quality: { type: "string", enum: QUALITIES },
        representations: {
          type: "object",
          additionalProperties: false,
          required: REPRESENTATION_IDS,
          properties: Object.fromEntries(
            REPRESENTATION_IDS.map((id) => [id, { type: "string", enum: REQUEST_LEVELS }]),
          ),
        },
        seed: { type: "string", pattern: SEED_PATTERN.source },
      },
    },
  },
]);

export const WORLD_GENERATE_OPERATION = OPERATION_REGISTRY.get(OPERATION_ID, OPERATION_VERSION);

function isObject(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function assertObject(value, location) {
  if (!isObject(value)) throw new Error(`${location} must be a plain object`);
  return value;
}

function assertExactKeys(value, allowed, location) {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw new Error(`${location} contains unknown field '${key}'`);
  }
}

function assertNonEmptyString(value, location) {
  if (typeof value !== "string" || value.length === 0) throw new Error(`${location} must be a non-empty string`);
  return value;
}

function assertToken(value, location) {
  if (typeof value !== "string" || !TOKEN_PATTERN.test(value)) {
    throw new Error(`${location} must be a lowercase dotted token`);
  }
  return value;
}

function assertEnum(value, allowed, location) {
  if (!allowed.includes(value)) throw new Error(`${location} must be one of ${allowed.join(", ")}`);
  return value;
}

function assertFiniteNumber(value, location) {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${location} must be a finite number`);
  return value;
}

/** Provider metadata is recorded verbatim, so credential-like keys fail closed anywhere in it. */
function assertNoCredentials(value, location) {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertNoCredentials(entry, `${location}[${index}]`));
  } else if (isObject(value)) {
    for (const [key, entry] of Object.entries(value)) {
      if (CREDENTIAL_KEY_PATTERN.test(key)) {
        throw new Error(`${location}.${key} looks like a credential; credentials never enter world provenance`);
      }
      assertNoCredentials(entry, `${location}.${key}`);
    }
  }
}

/**
 * Validate a world-generation provider adapter. Built-in providers and
 * caller-supplied ones go through the same checks.
 */
export function defineWorldGenerationProvider(value) {
  const location = "world-generation provider";
  const adapter = assertObject(value, location);
  assertExactKeys(
    adapter,
    ["id", "kind", "conditioning", "sourceMediaTypes", "maxSources", "representations", "prompt", "seed", "assets", "exactCapable", "validateParameters", "generate"],
    location,
  );
  const id = assertToken(adapter.id, `${location}.id`);
  const at = `${location} '${id}'`;
  const list = (entries, allowed, field) => {
    if (!Array.isArray(entries) || entries.length === 0) throw new Error(`${at}.${field} must be a non-empty array`);
    return Object.freeze(entries.map((entry, index) => assertEnum(entry, allowed, `${at}.${field}[${index}]`)));
  };
  if (!Number.isInteger(adapter.maxSources) || adapter.maxSources < 1 || adapter.maxSources > MAX_SOURCES) {
    throw new Error(`${at}.maxSources must be an integer 1..${MAX_SOURCES}`);
  }
  if (typeof adapter.prompt !== "boolean") throw new Error(`${at}.prompt must be a boolean`);
  if (typeof adapter.exactCapable !== "boolean") throw new Error(`${at}.exactCapable must be a boolean`);
  if (typeof adapter.generate !== "function") throw new Error(`${at}.generate must be a function`);
  if (adapter.validateParameters !== undefined && typeof adapter.validateParameters !== "function") {
    throw new Error(`${at}.validateParameters must be a function`);
  }
  const assets = adapter.assets ?? [];
  if (!Array.isArray(assets) || assets.length > MAX_PROVIDER_ASSETS) {
    throw new Error(`${at}.assets must be an array of at most ${MAX_PROVIDER_ASSETS} role names`);
  }
  return Object.freeze({
    id,
    kind: assertEnum(adapter.kind, PROVIDER_KINDS, `${at}.kind`),
    conditioning: list(adapter.conditioning, CONDITIONING_MODES, "conditioning"),
    sourceMediaTypes: list(adapter.sourceMediaTypes, [...IMAGE_MEDIA_TYPES, ...VIDEO_MEDIA_TYPES], "sourceMediaTypes"),
    maxSources: adapter.maxSources,
    representations: list(adapter.representations, REPRESENTATION_IDS, "representations"),
    prompt: adapter.prompt,
    seed: assertEnum(adapter.seed ?? "none", SEED_SUPPORT, `${at}.seed`),
    assets: Object.freeze(assets.map((role, index) => assertToken(role, `${at}.assets[${index}]`))),
    exactCapable: adapter.exactCapable,
    validateParameters: adapter.validateParameters,
    generate: adapter.generate,
  });
}

/**
 * Registered providers. Concrete adapters (World Labs Marble, #184) register
 * here; callers may also pass their own through `createWorldGenerateOperationExecutor`.
 */
const BUILT_IN_PROVIDERS = [];

/** Provider capabilities, for callers choosing a provider before building a request. */
export const WORLD_GENERATION_PROVIDERS = Object.freeze(
  BUILT_IN_PROVIDERS.map((provider) => {
    const { generate: _generate, validateParameters: _validate, ...capabilities } = provider;
    return Object.freeze(capabilities);
  }),
);

function normalizeParameters(value) {
  const location = `${OPERATION_ID} parameters`;
  const parameters = assertObject(value, location);
  assertExactKeys(parameters, ["provider", "conditioning", "prompt", "quality", "representations", "seed"], location);

  const providerValue = assertObject(parameters.provider, `${location}.provider`);
  assertExactKeys(providerValue, ["id", "modelId", "modelVersion", "assets", "parameters"], `${location}.provider`);
  const providerAssets = providerValue.assets ?? [];
  if (!Array.isArray(providerAssets)) throw new Error(`${location}.provider.assets must be an array of role names`);
  const providerParameters = JSON.parse(canonicalJson(assertObject(providerValue.parameters, `${location}.provider.parameters`)));
  assertNoCredentials(providerParameters, `${location}.provider.parameters`);
  const provider = {
    id: assertToken(providerValue.id, `${location}.provider.id`),
    modelId: assertNonEmptyString(providerValue.modelId, `${location}.provider.modelId`),
    modelVersion: assertNonEmptyString(providerValue.modelVersion, `${location}.provider.modelVersion`),
    assets: providerAssets.map((role, index) => assertToken(role, `${location}.provider.assets[${index}]`)),
    parameters: providerParameters,
  };

  const conditioningValue = assertObject(parameters.conditioning, `${location}.conditioning`);
  assertExactKeys(conditioningValue, ["mode", "sources"], `${location}.conditioning`);
  if (!Array.isArray(conditioningValue.sources) || conditioningValue.sources.length === 0) {
    throw new Error(`${location}.conditioning.sources must be a non-empty array`);
  }
  const ids = new Set();
  const sources = conditioningValue.sources.map((entry, index) => {
    const at = `${location}.conditioning.sources[${index}]`;
    const source = assertObject(entry, at);
    assertExactKeys(source, ["id"], at);
    const id = assertToken(source.id, `${at}.id`);
    if (ids.has(id)) throw new Error(`${at}.id '${id}' is not unique`);
    ids.add(id);
    return { id };
  });

  const representationsValue = assertObject(parameters.representations, `${location}.representations`);
  assertExactKeys(representationsValue, REPRESENTATION_IDS, `${location}.representations`);
  const representations = Object.fromEntries(
    REPRESENTATION_IDS.map((id) => [id, assertEnum(representationsValue[id], REQUEST_LEVELS, `${location}.representations.${id}`)]),
  );
  if (REPRESENTATION_IDS.every((id) => representations[id] === "omit")) {
    throw new Error(`${location}.representations must request at least one representation`);
  }

  const result = {
    provider,
    conditioning: { mode: assertEnum(conditioningValue.mode, CONDITIONING_MODES, `${location}.conditioning.mode`), sources },
    quality: assertEnum(parameters.quality, QUALITIES, `${location}.quality`),
    representations,
  };
  if (parameters.prompt !== undefined) {
    assertNonEmptyString(parameters.prompt, `${location}.prompt`);
    if (parameters.prompt.length > MAX_PROMPT_LENGTH) throw new Error(`${location}.prompt exceeds ${MAX_PROMPT_LENGTH} characters`);
    result.prompt = parameters.prompt;
  }
  if (parameters.seed !== undefined) {
    if (typeof parameters.seed !== "string" || !SEED_PATTERN.test(parameters.seed)) {
      throw new Error(`${location}.seed must be a non-negative decimal integer string`);
    }
    result.seed = parameters.seed;
  }
  return result;
}

const isVideo = (mediaType) => VIDEO_MEDIA_TYPES.includes(mediaType);

/** Fail closed on any request the conditioning mode or selected provider cannot honor as stated. */
function assertRequestHonorable(provider, parameters, inputs) {
  const sources = inputs.sources;
  const { mode } = parameters.conditioning;
  if (parameters.conditioning.sources.length !== sources.length) {
    throw new Error(`${OPERATION_ID} conditioning.sources must describe each of the ${sources.length} source inputs in order`);
  }
  const videos = sources.filter((source) => isVideo(source.mediaType)).length;
  if (mode === "image" && (sources.length !== 1 || videos !== 0)) {
    throw new Error(`${OPERATION_ID} image conditioning takes exactly one image source`);
  }
  if (mode === "multi-image" && (sources.length < 2 || videos !== 0)) {
    throw new Error(`${OPERATION_ID} multi-image conditioning takes two or more image sources`);
  }
  if (mode === "video" && (sources.length !== 1 || videos !== 1)) {
    throw new Error(`${OPERATION_ID} video conditioning takes exactly one video source`);
  }
  for (const [index, source] of sources.entries()) {
    if (source.kind !== (isVideo(source.mediaType) ? "video" : "image")) {
      throw new Error(`${OPERATION_ID} source ${index} kind '${source.kind}' does not match ${source.mediaType}`);
    }
  }

  const at = `${OPERATION_ID} provider '${provider.id}'`;
  if (!provider.conditioning.includes(mode)) throw new Error(`${at} does not accept ${mode} conditioning`);
  if (sources.length > provider.maxSources) {
    throw new Error(`${at} accepts at most ${provider.maxSources} source(s); got ${sources.length}`);
  }
  for (const [index, source] of sources.entries()) {
    if (!provider.sourceMediaTypes.includes(source.mediaType)) {
      throw new Error(`${at} cannot read source ${index} as ${source.mediaType}; it accepts ${provider.sourceMediaTypes.join(", ")}`);
    }
  }
  for (const id of REPRESENTATION_IDS) {
    if (parameters.representations[id] === "required" && !provider.representations.includes(id)) {
      throw new Error(`${at} does not deliver the required ${id}`);
    }
  }
  if (!REPRESENTATION_IDS.some((id) => parameters.representations[id] !== "omit" && provider.representations.includes(id))) {
    throw new Error(`${at} delivers none of the requested representations`);
  }
  if (parameters.prompt !== undefined && !provider.prompt) throw new Error(`${at} does not accept a prompt`);
  if (provider.seed === "none" && parameters.seed !== undefined) throw new Error(`${at} has no user-controlled seed`);
  if (provider.seed === "required" && parameters.seed === undefined) throw new Error(`${at} requires parameters.seed`);
  if (canonicalJson(parameters.provider.assets) !== canonicalJson(provider.assets)) {
    throw new Error(`${at} requires provider.assets to be [${provider.assets.join(", ")}] in that order`);
  }
  const delivered = inputs["provider-assets"]?.length ?? 0;
  if (delivered !== provider.assets.length) {
    throw new Error(`${at} requires ${provider.assets.length} provider-assets in provider.assets order; got ${delivered}`);
  }
  provider.validateParameters?.(parameters.provider.parameters);
}

function assertAssetRoot(root) {
  if (typeof root !== "string" || !path.isAbsolute(root)) throw new Error(`${OPERATION_ID} root must be an absolute path`);
  return root;
}

function providerMap(providers) {
  const map = new Map();
  for (const entry of [...BUILT_IN_PROVIDERS, ...(providers ?? []).map(defineWorldGenerationProvider)]) map.set(entry.id, entry);
  return map;
}

function prepare(root, { parameters = {}, inputs = {} } = {}, providers) {
  assertAssetRoot(root);
  const normalized = normalizeParameters(parameters);
  const provider = providers.get(normalized.provider.id);
  if (provider === undefined) {
    throw new Error(`${OPERATION_ID} provider '${normalized.provider.id}' is not registered; known: ${[...providers.keys()].join(", ") || "none"}`);
  }
  // Exactness is earned by replay, never by capability or by a seed.
  const reproducibility = provider.exactCapable ? "unverified-exact-capable" : "approximate";
  const identity = createAssetOperationBuildIdentity({
    operation: WORLD_GENERATE_OPERATION,
    implementation: {
      id: `world-generate.${provider.id}`,
      version: IMPLEMENTATION_VERSION,
      reproducibility,
      provider: { id: provider.id, kind: provider.kind },
    },
    parameters: normalized,
    inputs,
  });
  assertRequestHonorable(provider, normalized, identity.inputs);
  return { identity, provider, parameters: normalized, reproducibility };
}

export function createWorldGenerateOperationBuildIdentity(root, invocation = {}, { providers } = {}) {
  return prepare(root, invocation, providerMap(providers)).identity;
}

function plyVertexCount(bytes, location) {
  const head = Buffer.from(bytes.subarray(0, Math.min(bytes.length, 64 * 1024))).toString("latin1");
  const end = head.indexOf("end_header");
  if (!head.startsWith("ply\n") || end < 0) throw new Error(`${location} is not a PLY file with a complete header`);
  const match = /^element vertex (\d+)$/m.exec(head.slice(0, end));
  const count = match ? Number(match[1]) : 0;
  if (count < 1) throw new Error(`${location} declares no splat vertices`);
  return count;
}

function spzPointCount(bytes, location) {
  let header;
  try {
    header = gunzipSync(bytes).subarray(0, 16);
  } catch {
    throw new Error(`${location} is not a gzip-compressed SPZ file`);
  }
  // SPZ header: magic "NGSP" (0x5053474e LE), version, numPoints.
  if (header.length < 16 || header.readUInt32LE(0) !== 0x5053474e) throw new Error(`${location} lacks the SPZ magic`);
  const count = header.readUInt32LE(8);
  if (count < 1) throw new Error(`${location} declares no splat points`);
  return count;
}

/** Whether a scene of an already validated GLB reaches a node whose mesh has positions. */
function rendersGeometry(glb: Buffer) {
  // A GLB starts with a 12-byte header, then the length and type of its JSON chunk.
  const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString("utf8"));
  const scenes = json.scenes ?? [];
  const pending = (json.scene === undefined ? scenes : [scenes[json.scene]]).flatMap((scene) => scene.nodes ?? []);
  while (pending.length > 0) {
    const node = json.nodes[pending.pop()];
    const primitives = node.mesh === undefined ? [] : json.meshes[node.mesh].primitives;
    if (primitives.some((primitive) => primitive.attributes.POSITION !== undefined)) return true;
    pending.push(...(node.children ?? []));
  }
  return false;
}

async function validateRepresentation(id, entry, location) {
  const at = `${location}.${id}`;
  const value = assertObject(entry, at);
  assertExactKeys(value, ["mediaType", "bytes"], at);
  const mediaType = assertEnum(value.mediaType, REPRESENTATIONS[id].mediaTypes, `${at}.mediaType`);
  if (!(value.bytes instanceof Uint8Array) || value.bytes.length === 0) throw new Error(`${at}.bytes must be non-empty bytes`);
  const bytes = Buffer.from(value.bytes);
  if (mediaType === GLB_MEDIA_TYPE) {
    const warnings = await validateGltf(new Uint8Array(bytes), "glb", {}, at);
    if (!rendersGeometry(bytes)) throw new Error(`${at} contains no rendered geometry`);
    return { mediaType, bytes, summary: { validationWarnings: warnings.length } };
  }
  const points = mediaType === PLY_MEDIA_TYPE ? plyVertexCount(bytes, at) : spzPointCount(bytes, at);
  return { mediaType, bytes, summary: { points } };
}

function normalizeMatrix(value, location) {
  if (!Array.isArray(value) || value.length !== 16) throw new Error(`${location} must be 16 numbers (column-major 4x4)`);
  return value.map((entry, index) => assertFiniteNumber(entry, `${location}[${index}]`));
}

/** Provider cameras and transforms stay in the provider's own frame; nothing here is globally authoritative. */
function normalizeFrame(value, sourceIds, location) {
  const frame = assertObject(value, location);
  assertExactKeys(frame, ["coordinateSystem", "cameras", "transforms"], location);
  let coordinateSystem = "undeclared";
  if (frame.coordinateSystem !== undefined) {
    const at = `${location}.coordinateSystem`;
    const system = assertObject(frame.coordinateSystem, at);
    assertExactKeys(system, ["up", "forward", "handedness", "metersPerUnit", "cameraConvention"], at);
    coordinateSystem = {
      up: assertEnum(system.up, AXES, `${at}.up`),
      handedness: assertEnum(system.handedness, HANDEDNESS, `${at}.handedness`),
      ...(system.forward === undefined ? {} : { forward: assertEnum(system.forward, AXES, `${at}.forward`) }),
      ...(system.metersPerUnit === undefined ? {} : { metersPerUnit: assertFiniteNumber(system.metersPerUnit, `${at}.metersPerUnit`) }),
      cameraConvention: assertEnum(system.cameraConvention ?? "unspecified", CAMERA_CONVENTIONS, `${at}.cameraConvention`),
    };
    if (coordinateSystem.metersPerUnit !== undefined && coordinateSystem.metersPerUnit <= 0) {
      throw new Error(`${at}.metersPerUnit must be positive`);
    }
  }
  const camerasValue = frame.cameras ?? [];
  if (!Array.isArray(camerasValue) || camerasValue.length > MAX_CAMERAS) {
    throw new Error(`${location}.cameras must be an array of at most ${MAX_CAMERAS} cameras`);
  }
  const cameraIds = new Set();
  const cameras = camerasValue.map((entry, index) => {
    const at = `${location}.cameras[${index}]`;
    const camera = assertObject(entry, at);
    assertExactKeys(camera, ["id", "sourceId", "frameIndex", "cameraToWorld", "intrinsics"], at);
    const id = assertToken(camera.id, `${at}.id`);
    if (cameraIds.has(id)) throw new Error(`${at}.id '${id}' is not unique`);
    cameraIds.add(id);
    const result = { id, cameraToWorld: normalizeMatrix(camera.cameraToWorld, `${at}.cameraToWorld`) };
    if (camera.sourceId !== undefined) {
      if (!sourceIds.includes(camera.sourceId)) throw new Error(`${at}.sourceId '${camera.sourceId}' names no conditioning source`);
      result.sourceId = camera.sourceId;
    }
    if (camera.frameIndex !== undefined) {
      if (!Number.isInteger(camera.frameIndex) || camera.frameIndex < 0) throw new Error(`${at}.frameIndex must be a non-negative integer`);
      result.frameIndex = camera.frameIndex;
    }
    if (camera.intrinsics !== undefined) {
      const intrinsics = assertObject(camera.intrinsics, `${at}.intrinsics`);
      assertExactKeys(intrinsics, ["fx", "fy", "cx", "cy", "width", "height"], `${at}.intrinsics`);
      result.intrinsics = Object.fromEntries(
        ["fx", "fy", "cx", "cy", "width", "height"].map((key) => {
          const number = assertFiniteNumber(intrinsics[key], `${at}.intrinsics.${key}`);
          if (key !== "cx" && key !== "cy" && number <= 0) throw new Error(`${at}.intrinsics.${key} must be positive`);
          return [key, number];
        }),
      );
    }
    return result;
  });
  const transformsValue = frame.transforms ?? {};
  const transforms = Object.fromEntries(
    Object.entries(assertObject(transformsValue, `${location}.transforms`)).map(([name, matrix]) => [
      assertToken(name, `${location}.transforms key`),
      normalizeMatrix(matrix, `${location}.transforms.${name}`),
    ]),
  );
  return { coordinateSystem, cameras, transforms };
}

/**
 * Validate the whole provider bundle before anything is stored, so an invalid
 * or incomplete generation never promotes partial outputs.
 */
async function validateBundle(value, provider, parameters) {
  const location = `${OPERATION_ID} provider '${provider.id}' bundle`;
  const bundle = assertObject(value, location);
  assertExactKeys(bundle, ["modelVersion", "representations", "frame", "metadata"], location);
  const reportedModelVersion = assertNonEmptyString(bundle.modelVersion, `${location}.modelVersion`);
  const delivered = assertObject(bundle.representations, `${location}.representations`);
  assertExactKeys(delivered, REPRESENTATION_IDS, `${location}.representations`);
  const representations = {};
  const discarded = [];
  for (const id of REPRESENTATION_IDS) {
    const level = parameters.representations[id];
    if (delivered[id] === undefined) {
      if (level === "required") throw new Error(`${location} is missing the required ${id}`);
      continue;
    }
    // A claimed representation must be valid even when it will be discarded.
    const validated = await validateRepresentation(id, delivered[id], `${location}.representations`);
    if (level === "omit") discarded.push(id);
    else representations[id] = validated;
  }
  if (Object.keys(representations).length === 0) throw new Error(`${location} delivered none of the requested representations`);
  const frame = normalizeFrame(bundle.frame ?? {}, parameters.conditioning.sources.map((source) => source.id), `${location}.frame`);
  const metadata = JSON.parse(canonicalJson(assertObject(bundle.metadata ?? {}, `${location}.metadata`)));
  assertNoCredentials(metadata, `${location}.metadata`);
  return { reportedModelVersion, representations, discarded, frame, metadata };
}

function provenance(identity, provider, parameters, reproducibility, reportedModelVersion) {
  return {
    operation: identity.operation,
    buildSha256: sha256Text(canonicalJson(identity)),
    provider: {
      id: provider.id,
      kind: provider.kind,
      modelId: parameters.provider.modelId,
      requestedModelVersion: parameters.provider.modelVersion,
      reportedModelVersion,
      parameters: parameters.provider.parameters,
      assets: provider.assets.map((role, index) => ({ role, sha256: identity.inputs["provider-assets"][index].sha256 })),
    },
    conditioning: {
      mode: parameters.conditioning.mode,
      sources: parameters.conditioning.sources.map((source, index) => ({
        index,
        id: source.id,
        sha256: identity.inputs.sources[index].sha256,
        mediaType: identity.inputs.sources[index].mediaType,
      })),
    },
    ...(parameters.prompt === undefined ? {} : { prompt: parameters.prompt }),
    quality: parameters.quality,
    representations: parameters.representations,
    ...(parameters.seed === undefined ? {} : { seed: parameters.seed }),
    reproducibility,
    coordinates: "provider",
  };
}

/**
 * Create the executor. `providers` adds or overrides provider adapters by id
 * (see `defineWorldGenerationProvider`).
 */
export function createWorldGenerateOperationExecutor({ providers } = {}) {
  const registered = providerMap(providers);
  return async function executeWorldGenerateOperation(root, invocation = {}) {
    const { identity, provider, parameters, reproducibility } = prepare(root, invocation, registered);
    for (const value of Object.values(identity.inputs)) {
      for (const asset of Array.isArray(value) ? value : [value]) await verifyAssetObject(root, asset);
    }
    const sources = await Promise.all(
      identity.inputs.sources.map(async (asset, index) => ({
        id: parameters.conditioning.sources[index].id,
        mediaType: asset.mediaType,
        sha256: asset.sha256,
        bytes: await resolveAssetObject(root, asset),
      })),
    );
    const assets = Object.fromEntries(
      provider.assets.map((role, index) => [role, identity.inputs["provider-assets"][index]]),
    );
    const generated = await provider.generate({
      root,
      provider: parameters.provider,
      conditioning: { mode: parameters.conditioning.mode, sources },
      assets,
      ...(parameters.prompt === undefined ? {} : { prompt: parameters.prompt }),
      quality: parameters.quality,
      representations: parameters.representations,
      ...(parameters.seed === undefined ? {} : { seed: parameters.seed }),
    });
    const bundle = await validateBundle(generated, provider, parameters);

    const metadata = provenance(identity, provider, parameters, reproducibility, bundle.reportedModelVersion);
    const outputs = {};
    const summaries = {};
    for (const [id, representation] of Object.entries(bundle.representations)) {
      const stored = await storeAssetObject(root, {
        bytes: representation.bytes,
        kind: REPRESENTATIONS[id].kind,
        mediaType: representation.mediaType,
        metadata: { ...metadata, representation: id },
      });
      outputs[id] = stored.asset;
      summaries[id] = { sha256: sha256Bytes(representation.bytes), mediaType: representation.mediaType, ...representation.summary };
    }
    const frameDocument = {
      schema: "asset-tooling.world-provider-frame",
      schemaVersion: 1,
      authority: "provider",
      provider: metadata.provider,
      conditioning: metadata.conditioning,
      reproducibility,
      coordinateSystem: bundle.frame.coordinateSystem,
      cameras: bundle.frame.cameras,
      transforms: bundle.frame.transforms,
      representations: summaries,
      providerMetadata: bundle.metadata,
    };
    const frame = await storeAssetObject(root, {
      bytes: Buffer.from(canonicalJson(frameDocument)),
      kind: "world-frame",
      mediaType: FRAME_MEDIA_TYPE,
      metadata: { ...metadata, representation: "provider-frame" },
    });
    outputs["provider-frame"] = frame.asset;

    return normalizeAssetOperationResult(WORLD_GENERATE_OPERATION, {
      outputs,
      observations: {
        buildSha256: metadata.buildSha256,
        reproducibility,
        delivered: Object.keys(bundle.representations),
        discarded: bundle.discarded,
        reportedModelVersion: bundle.reportedModelVersion,
      },
    });
  };
}

export const executeWorldGenerateOperation = createWorldGenerateOperationExecutor();
