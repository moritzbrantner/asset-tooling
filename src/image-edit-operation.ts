import path from "node:path";
import { resolveAssetObject, storeAssetObject } from "./asset-store.js";
import {
  createAssetOperationBuildIdentity,
  createAssetOperationRegistry,
  normalizeAssetOperationResult,
} from "./operations.js";
import { RGBA8_IMAGE_MEDIA_TYPE, encodeRgba8Image, parseRgba8Image } from "./image-rgba8.js";
import { captureToolIdentity } from "./tool.js";

const OPERATION_ID = "image.edit";
const OPERATION_VERSION = "1";
const MAX_REFERENCES = 8;
const MAX_PROMPT_LENGTH = 4000;
const SEED_PATTERN = /^(0|[1-9][0-9]*)$/;
/**
 * `remove` erases an object and fills the hole, `clean-plate` rebuilds the
 * background under a masked region, `masked-edit` changes the masked region
 * as the prompt describes.
 */
const INTENTS = ["remove", "clean-plate", "masked-edit"];
/** What a mask selecting no pixels does: fail, or return the source unchanged. */
const EMPTY_MASK_POLICIES = ["reject", "passthrough"];
/** Edited output is generated appearance, never an observation of the scene. */
const EVIDENCE_CLASS = "edited-appearance";

const OPERATION_REGISTRY = createAssetOperationRegistry([
  {
    schemaVersion: 1,
    id: OPERATION_ID,
    version: OPERATION_VERSION,
    label: "Masked image edit",
    description:
      "Edit the masked region of a source image (object removal, clean plate or prompted masked edit) through a selected provider. The output is classified as edited appearance, never as camera evidence.",
    category: "image.edit",
    inputs: [
      {
        id: "source",
        label: "Source RGBA8 image",
        assetKinds: ["image"],
        mediaTypes: [RGBA8_IMAGE_MEDIA_TYPE],
      },
      {
        id: "mask",
        label: "Binary edit mask (alpha 255 = edit, 0 = keep)",
        assetKinds: ["image"],
        mediaTypes: [RGBA8_IMAGE_MEDIA_TYPE],
      },
      {
        id: "references",
        label: "Optional reference images",
        assetKinds: ["image"],
        mediaTypes: [RGBA8_IMAGE_MEDIA_TYPE],
        cardinality: { min: 1, max: MAX_REFERENCES },
        required: false,
      },
    ],
    outputs: [
      {
        id: "output",
        label: "Edited RGBA8 image",
        assetKinds: ["image"],
        mediaTypes: [RGBA8_IMAGE_MEDIA_TYPE],
      },
    ],
    parameterSchema: {
      type: "object",
      additionalProperties: false,
      required: ["intent", "emptyMask", "provider"],
      properties: {
        intent: { type: "string", enum: INTENTS },
        prompt: { type: "string", minLength: 1, maxLength: MAX_PROMPT_LENGTH },
        emptyMask: { type: "string", enum: EMPTY_MASK_POLICIES },
        provider: {
          type: "object",
          additionalProperties: false,
          required: ["id", "parameters"],
          properties: {
            id: { type: "string", enum: ["harmonic-fill"] },
            parameters: { type: "object" },
          },
        },
        seed: { type: "string", pattern: SEED_PATTERN.source },
      },
    },
  },
]);

export const IMAGE_EDIT_OPERATION = OPERATION_REGISTRY.get(OPERATION_ID, OPERATION_VERSION);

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

function assertEnum(value, allowed, location) {
  if (!allowed.includes(value)) throw new Error(`${location} must be one of ${allowed.join(", ")}`);
  return value;
}

function assertInteger(value, minimum, maximum, location) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${location} must be an integer in ${minimum}..${maximum}`);
  }
  return value;
}

/**
 * Deterministic local fill: an onion-peel initialisation from the known
 * boundary inward, then a fixed number of Gauss-Seidel sweeps of the discrete
 * Laplace equation over the masked pixels. It suits removing small objects
 * from smooth or low-texture backgrounds; it does not synthesise texture.
 */
function harmonicFill(source, selected, { iterations }) {
  const { width, height } = source;
  const count = width * height;
  const values = new Float64Array(count * 4);
  for (let index = 0; index < count * 4; index += 1) values[index] = source.pixels[index];
  const known = new Uint8Array(count);
  const holes = [];
  for (let index = 0; index < count; index += 1) {
    if (selected[index]) holes.push(index);
    else known[index] = 1;
  }
  if (holes.length === count) {
    throw new Error("harmonic-fill needs unmasked pixels to fill from; the mask selects every pixel");
  }

  const neighbors = (index) => {
    const x = index % width;
    const y = (index - x) / width;
    const result = [];
    if (x > 0) result.push(index - 1);
    if (x < width - 1) result.push(index + 1);
    if (y > 0) result.push(index - width);
    if (y < height - 1) result.push(index + width);
    return result;
  };

  let remaining = holes;
  let layers = 0;
  while (remaining.length > 0) {
    const frontier = [];
    const rest = [];
    for (const index of remaining) {
      (neighbors(index).some((neighbor) => known[neighbor]) ? frontier : rest).push(index);
    }
    // Every hole is 4-connected to a known pixel through other holes, so each
    // layer is non-empty while holes remain.
    for (const index of frontier) {
      const from = neighbors(index).filter((neighbor) => known[neighbor]);
      for (let channel = 0; channel < 4; channel += 1) {
        let sum = 0;
        for (const neighbor of from) sum += values[neighbor * 4 + channel];
        values[index * 4 + channel] = sum / from.length;
      }
    }
    for (const index of frontier) known[index] = 1;
    remaining = rest;
    layers += 1;
  }

  for (let sweep = 0; sweep < iterations; sweep += 1) {
    for (const index of holes) {
      const around = neighbors(index);
      for (let channel = 0; channel < 4; channel += 1) {
        let sum = 0;
        for (const neighbor of around) sum += values[neighbor * 4 + channel];
        values[index * 4 + channel] = sum / around.length;
      }
    }
  }

  const pixels = Uint8Array.from(source.pixels);
  for (const index of holes) {
    for (let channel = 0; channel < 4; channel += 1) {
      pixels[index * 4 + channel] = Math.min(255, Math.max(0, Math.round(values[index * 4 + channel])));
    }
  }
  return { pixels, observations: { onionLayers: layers, iterations } };
}

/**
 * Providers declare what they can honor; a request beyond that fails closed
 * instead of being silently degraded. A model-backed provider (for example a
 * ComfyUI inpainting workflow) adds an entry with its pinned model identity.
 */
const PROVIDERS = Object.freeze({
  "harmonic-fill": Object.freeze({
    id: "harmonic-fill",
    kind: "local",
    model: Object.freeze({ id: "asset-tooling/harmonic-fill", revision: "onion-peel-gauss-seidel-v1" }),
    intents: Object.freeze(["remove", "clean-plate"]),
    prompt: false,
    maxReferences: 0,
    seeded: false,
    exactCapable: true,
    normalizeParameters(value, location) {
      const parameters = assertObject(value ?? {}, location);
      assertExactKeys(parameters, ["iterations"], location);
      return {
        iterations:
          parameters.iterations === undefined
            ? 256
            : assertInteger(parameters.iterations, 0, 4096, `${location}.iterations`),
      };
    },
    edit: harmonicFill,
  }),
});

export const IMAGE_EDIT_PROVIDERS = Object.freeze(
  Object.values(PROVIDERS).map((provider) =>
    Object.freeze({
      id: provider.id,
      kind: provider.kind,
      model: provider.model,
      intents: provider.intents,
      prompt: provider.prompt,
      maxReferences: provider.maxReferences,
      seeded: provider.seeded,
      exactCapable: provider.exactCapable,
    }),
  ),
);

function normalizeParameters(value) {
  const location = `${OPERATION_ID} parameters`;
  const parameters = assertObject(value, location);
  assertExactKeys(parameters, ["intent", "prompt", "emptyMask", "provider", "seed"], location);
  const intent = assertEnum(parameters.intent, INTENTS, `${location}.intent`);
  const emptyMask = assertEnum(parameters.emptyMask, EMPTY_MASK_POLICIES, `${location}.emptyMask`);
  const providerValue = assertObject(parameters.provider, `${location}.provider`);
  assertExactKeys(providerValue, ["id", "parameters"], `${location}.provider`);
  const provider = PROVIDERS[assertEnum(providerValue.id, Object.keys(PROVIDERS), `${location}.provider.id`)];

  if (!provider.intents.includes(intent)) {
    throw new Error(`${location}.intent '${intent}' is not supported by provider '${provider.id}' (${provider.intents.join(", ")})`);
  }
  const normalized = { intent, emptyMask };
  if (parameters.prompt !== undefined) {
    if (typeof parameters.prompt !== "string" || parameters.prompt.trim().length === 0 || parameters.prompt.length > MAX_PROMPT_LENGTH) {
      throw new Error(`${location}.prompt must be a non-empty string of at most ${MAX_PROMPT_LENGTH} characters`);
    }
    if (!provider.prompt) throw new Error(`${location}.prompt is not supported by provider '${provider.id}'`);
    normalized.prompt = parameters.prompt;
  } else if (intent === "masked-edit") {
    throw new Error(`${location}.prompt is required for intent 'masked-edit'`);
  }
  if (parameters.seed !== undefined) {
    if (typeof parameters.seed !== "string" || !SEED_PATTERN.test(parameters.seed)) {
      throw new Error(`${location}.seed must be a decimal string`);
    }
    if (!provider.seeded) throw new Error(`${location}.seed is not accepted by unseeded provider '${provider.id}'`);
    normalized.seed = parameters.seed;
  } else if (provider.seeded) {
    throw new Error(`${location}.seed is required by provider '${provider.id}'`);
  }
  normalized.provider = {
    id: provider.id,
    parameters: provider.normalizeParameters(providerValue.parameters, `${location}.provider.parameters`),
  };
  return { parameters: normalized, provider };
}

/** Alpha 255 selects a pixel for editing, alpha 0 keeps it; anything else is rejected. */
export function readImageEditMask(mask, { width, height }) {
  if (mask.width !== width || mask.height !== height) {
    throw new Error(`${OPERATION_ID} mask is ${mask.width}x${mask.height} but the source is ${width}x${height}`);
  }
  const count = width * height;
  const selected = new Uint8Array(count);
  let selectedCount = 0;
  let softCount = 0;
  for (let index = 0; index < count; index += 1) {
    const alpha = mask.pixels[index * 4 + 3];
    if (alpha === 255) {
      selected[index] = 1;
      selectedCount += 1;
    } else if (alpha !== 0) {
      softCount += 1;
    }
  }
  if (softCount > 0) {
    throw new Error(`${OPERATION_ID} mask must be binary (alpha 0 or 255); ${softCount} pixels have partial alpha`);
  }
  return { selected, selectedCount };
}

function assertRoot(root) {
  if (typeof root !== "string" || !path.isAbsolute(root)) {
    throw new Error(`${OPERATION_ID} root must be an absolute path`);
  }
  return root;
}

async function prepare(root, { parameters = {}, inputs = {} } = {}) {
  const assetRoot = assertRoot(root);
  const { parameters: normalized, provider } = normalizeParameters(parameters);
  const identity = createAssetOperationBuildIdentity({
    operation: IMAGE_EDIT_OPERATION,
    implementation: {
      id: `image-edit.${provider.id}`,
      version: OPERATION_VERSION,
      provider: { id: provider.id, kind: provider.kind, model: provider.model },
      // Exactness is earned by replay, never by capability.
      reproducibility: provider.exactCapable ? "unverified-exact-capable" : "approximate",
      pixelFormat: "rgba8",
      colorSpace: "srgb",
      alphaMode: "straight",
      tool: await captureToolIdentity(),
    },
    parameters: normalized,
    inputs,
  });
  const references = identity.inputs.references ?? [];
  if (references.length > provider.maxReferences) {
    throw new Error(
      `${OPERATION_ID} provider '${provider.id}' accepts at most ${provider.maxReferences} reference images, got ${references.length}`,
    );
  }
  const source = parseRgba8Image(await resolveAssetObject(assetRoot, identity.inputs.source));
  const mask = readImageEditMask(parseRgba8Image(await resolveAssetObject(assetRoot, identity.inputs.mask)), source);
  for (const reference of references) parseRgba8Image(await resolveAssetObject(assetRoot, reference));
  if (mask.selectedCount === 0 && normalized.emptyMask === "reject") {
    throw new Error(`${OPERATION_ID} mask selects no pixels (emptyMask: 'reject')`);
  }
  return { assetRoot, identity, provider, source, mask, references };
}

export async function createImageEditOperationBuildIdentity(root, invocation = {}) {
  return (await prepare(root, invocation)).identity;
}

export async function executeImageEditOperation(root, invocation = {}) {
  const { assetRoot, identity, provider, source, mask, references } = await prepare(root, invocation);
  const { parameters, implementation } = identity;
  const noOp = mask.selectedCount === 0;
  const edited = noOp
    ? { pixels: Uint8Array.from(source.pixels), observations: {} }
    : provider.edit(source, mask.selected, parameters.provider.parameters);

  const stored = await storeAssetObject(assetRoot, {
    bytes: encodeRgba8Image({ width: source.width, height: source.height, pixels: edited.pixels }),
    kind: "image",
    mediaType: RGBA8_IMAGE_MEDIA_TYPE,
    metadata: {
      width: source.width,
      height: source.height,
      pixelFormat: "rgba8",
      colorSpace: "srgb",
      alphaMode: "straight",
      evidence: EVIDENCE_CLASS,
      cameraObservation: false,
      operation: { id: IMAGE_EDIT_OPERATION.id, version: IMAGE_EDIT_OPERATION.version },
      provider: implementation.provider,
      reproducibility: implementation.reproducibility,
      intent: parameters.intent,
      ...(parameters.prompt === undefined ? {} : { prompt: parameters.prompt }),
      ...(parameters.seed === undefined ? {} : { seed: parameters.seed }),
      providerParameters: parameters.provider.parameters,
      sourceSha256: identity.inputs.source.sha256,
      maskSha256: identity.inputs.mask.sha256,
      referenceSha256s: references.map((reference) => reference.sha256),
      editedPixelCount: mask.selectedCount,
      noOp,
    },
  });

  return normalizeAssetOperationResult(IMAGE_EDIT_OPERATION, {
    outputs: { output: stored.asset },
    observations: {
      provider: implementation.provider.id,
      evidence: EVIDENCE_CLASS,
      editedPixelCount: mask.selectedCount,
      noOp,
      ...edited.observations,
    },
  });
}
