// `image.scalar.color-ramp@1`: colour an opaque grayscale scalar image between two RGB endpoints. It came with the
// retired surface-texture recipes and stays an image operation (#955), exported with the image filters; its contract
// and implementation are unchanged.
import path from "node:path";
import { resolveAssetObject, storeAssetObject } from "./asset-store.js";
import { encodeRgba8Image, parseRgba8Image, RGBA8_IMAGE_MEDIA_TYPE, type Rgba8Image } from "./image-rgba8.js";
import {
  createAssetOperationBuildIdentity, createAssetOperationDescriptor, createAssetOperationRegistry, createAssetRef,
  normalizeAssetOperationResult, type AssetRef,
} from "./operations.js";
import { captureToolIdentity } from "./tool.js";

export type RgbBytes = [number, number, number];
export type ScalarColorRampParameters = { low: RgbBytes; high: RgbBytes };
type Invocation = { parameters?: unknown; inputs?: unknown };

const imagePort = (id: string) => ({ id, assetKinds: ["image"], mediaTypes: [RGBA8_IMAGE_MEDIA_TYPE] });
const rgbSchema = { type: "array", minItems: 3, maxItems: 3, items: { type: "integer", minimum: 0, maximum: 255 } };
const SCALAR_COLOR_RAMP_DESCRIPTOR = createAssetOperationDescriptor({
  schemaVersion: 1, id: "image.scalar.color-ramp", version: "1",
  label: "Color an opaque scalar field", category: "texture.material",
  inputs: [imagePort("source")], outputs: [imagePort("output")],
  parameterSchema: { type: "object", additionalProperties: false, required: ["low", "high"], properties: { low: rgbSchema, high: rgbSchema } },
});
const REGISTRY = createAssetOperationRegistry([SCALAR_COLOR_RAMP_DESCRIPTOR]);
// The key is owned by the literal descriptor registered immediately above.
export const SCALAR_COLOR_RAMP_OPERATION = REGISTRY.get("image.scalar.color-ramp", "1")!;

function integer(value: unknown, key: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 255) throw new Error(`${key} must be an integer in 0..255`);
  return value;
}
function rgb(value: unknown, key: string): RgbBytes {
  if (!Array.isArray(value) || value.length !== 3) throw new Error(`${key} must contain three RGB bytes`);
  return [integer(value[0], `${key}[0]`), integer(value[1], `${key}[1]`), integer(value[2], `${key}[2]`)];
}
/** Validated ramp endpoints; unknown or missing fields fail. */
export function scalarColorRampParameters(value: unknown): ScalarColorRampParameters {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new Error("scalar color ramp parameters must be a plain object");
  }
  const p = value as Record<string, unknown>;
  for (const key of Object.keys(p)) if (key !== "low" && key !== "high") throw new Error(`scalar color ramp parameters contains unknown field '${key}'`);
  for (const key of ["low", "high"]) if (!Object.hasOwn(p, key)) throw new Error(`scalar color ramp parameters is missing '${key}'`);
  return { low: rgb(p.low, "low"), high: rgb(p.high, "high") };
}

/** Each texel's R byte `s` becomes `round((low · (255 − s) + high · s) / 255)` per channel, opaque. */
export function scalarColorRampRgba8(image: Rgba8Image, p: ScalarColorRampParameters): Rgba8Image {
  const pixels = new Uint8Array(image.pixels.length);
  for (let i = 0; i < pixels.length; i += 4) {
    for (let c = 0; c < 3; c++) pixels[i + c] = Math.round((p.low[c]! * (255 - image.pixels[i]!) + p.high[c]! * image.pixels[i]!) / 255);
    pixels[i + 3] = 255;
  }
  return { width: image.width, height: image.height, pixels };
}

function assertRoot(root: string): void {
  if (typeof root !== "string" || !path.isAbsolute(root)) throw new Error("scalar color ramp root must be an absolute path");
}
async function scalarImage(root: string, source: AssetRef): Promise<Rgba8Image> {
  const image = parseRgba8Image(await resolveAssetObject(root, source));
  for (let i = 0; i < image.pixels.length; i += 4) {
    if (image.pixels[i] !== image.pixels[i + 1] || image.pixels[i] !== image.pixels[i + 2] || image.pixels[i + 3] !== 255) throw new Error("scalar source must be opaque grayscale UNORM8");
  }
  return image;
}

export async function createScalarColorRampOperationBuildIdentity(root: string, { parameters, inputs = {} }: Invocation = {}) {
  assertRoot(root);
  const build = createAssetOperationBuildIdentity({ operation: SCALAR_COLOR_RAMP_OPERATION, parameters: scalarColorRampParameters(parameters), inputs,
    implementation: { id: "builtin.image.scalar.color-ramp", version: "1", algorithm: "unorm8-rgb-endpoint-ramp-v1", tool: await captureToolIdentity() } });
  await scalarImage(root, createAssetRef(build.inputs.source));
  return build;
}

export async function executeScalarColorRampOperation(root: string, invocation: Invocation = {}) {
  const build = await createScalarColorRampOperationBuildIdentity(root, invocation);
  const source = createAssetRef(build.inputs.source);
  const image = scalarColorRampRgba8(await scalarImage(root, source), scalarColorRampParameters(build.parameters));
  const output = (await storeAssetObject(root, {
    bytes: encodeRgba8Image(image), kind: "image", mediaType: RGBA8_IMAGE_MEDIA_TYPE,
    metadata: { width: image.width, height: image.height, generator: `${build.operation.id}@${build.operation.version}`, sourceSha256: source.sha256, colorSpace: "srgb", alphaMode: "straight" },
  })).asset;
  return normalizeAssetOperationResult(SCALAR_COLOR_RAMP_OPERATION, { outputs: { output }, observations: { parameters: build.parameters } });
}
