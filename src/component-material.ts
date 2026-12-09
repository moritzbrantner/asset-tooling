// The reference material recipe of partial regeneration (#139): height noise → normal, colour, roughness, occlusion
// and metallic → ORM → PBR material, every step an existing asset operation built as a component
// (docs/partial-regeneration.md#the-reference-material). Each component takes only what it depends on: the height
// the relief seed group and its lattice; the normal the height and its strength; the colour the height and the
// palette; and so on. A palette edit therefore runs the colour and the material again and reuses the height, the
// normal and every other map: their AssetRefs stay the same objects.
import { captureToolIdentity } from "./tool.js";
import { buildComponents, componentSeed, type ComponentBuildOptions, type ComponentStage } from "./component-builds.js";
import { SCALAR_COLOR_RAMP_OPERATION, executeScalarColorRampOperation, type RgbBytes } from "./image-color-ramp-operations.js";
import { PBR_MATERIAL_BUNDLE_OPERATION, TEXTURE_ORM_PACK_OPERATION, executePbrMaterialBundleOperation, executeTextureOrmPackOperation } from "./material-operations.js";
import { NORMAL_FROM_HEIGHT_OPERATION, PROCEDURAL_TILEABLE_HEIGHT_OPERATION, executeNormalFromHeightOperation, executeTileableHeightOperation } from "./procedural-texture-operations.js";
import type { AssetOperationResult, ReadonlyAssetOperationDescriptor } from "./operations.js";

export const REFERENCE_MATERIAL_RECIPE = "reference-material";
/** Bump when a component's generation semantics change. */
export const REFERENCE_MATERIAL_VERSION = 1;

export type ReferenceMaterial = {
  schemaVersion: 1;
  /** The one seed group: the relief's. Nothing else in this material is seeded. */
  seeds: { relief: number };
  size: number;
  /** Noise lattice cells across the tile. */
  lattice: number;
  normalStrength: number;
  /** Colour at the lowest and the highest height. */
  palette: { low: RgbBytes; high: RgbBytes };
  /** Roughness (0–255) at the lowest and the highest height. */
  roughness: [number, number];
  /** Cavity occlusion (0–255) at the lowest height; the highest is unoccluded. */
  cavity: number;
};

const byte = (value: unknown, label: string) => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 255) throw new Error(`${label} must be an integer 0..255`);
  return value;
};
const rgb = (value: unknown, label: string): RgbBytes => {
  if (!Array.isArray(value) || value.length !== 3) throw new Error(`${label} must be three bytes`);
  return [byte(value[0], label), byte(value[1], label), byte(value[2], label)];
};

export function normalizeReferenceMaterial(value: unknown): ReferenceMaterial {
  const keys = ["schemaVersion", "seeds", "size", "lattice", "normalStrength", "palette", "roughness", "cavity"];
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("reference material must be an object");
  const v = value as Record<string, any>;
  if (Object.keys(v).some((k) => !keys.includes(k)) || keys.some((k) => !Object.hasOwn(v, k))) throw new Error(`reference material requires exactly ${keys.join(", ")}`);
  if (v.schemaVersion !== 1) throw new Error("reference material schemaVersion must be 1");
  const int = (x: unknown, label: string, min: number, max: number) => {
    if (typeof x !== "number" || !Number.isInteger(x) || x < min || x > max) throw new Error(`${label} must be an integer ${min}..${max}`);
    return x;
  };
  if (!v.seeds || typeof v.seeds !== "object" || Object.keys(v.seeds).join() !== "relief") throw new Error("seeds has exactly the relief group");
  if (!Array.isArray(v.roughness) || v.roughness.length !== 2) throw new Error("roughness is [low, high]");
  return {
    schemaVersion: 1, seeds: { relief: int(v.seeds.relief, "seeds.relief", 0, 0xffffffff) }, size: int(v.size, "size", 8, 2048),
    lattice: int(v.lattice, "lattice", 1, 256), normalStrength: int(v.normalStrength, "normalStrength", 1, 1024),
    palette: { low: rgb(v.palette?.low, "palette.low"), high: rgb(v.palette?.high, "palette.high") },
    roughness: [byte(v.roughness[0], "roughness[0]"), byte(v.roughness[1], "roughness[1]")], cavity: byte(v.cavity, "cavity"),
  };
}

type Executor = (root: string, invocation: { parameters?: unknown; inputs?: unknown }) => Promise<AssetOperationResult>;
let tool: Promise<unknown> | undefined;
/** The executors, exported so tests can count calls: a reused component must not reach its executor. */
export const REFERENCE_MATERIAL_EXECUTORS = {
  height: executeTileableHeightOperation as Executor, normal: executeNormalFromHeightOperation as Executor, ramp: executeScalarColorRampOperation as Executor,
  orm: executeTextureOrmPackOperation as Executor, material: executePbrMaterialBundleOperation as Executor,
};

/** The material's stages: height, normal, color, roughness, occlusion, metallic, orm and material. */
export async function referenceMaterialStages(value: unknown): Promise<ComponentStage[]> {
  const m = normalizeReferenceMaterial(value);
  tool ??= captureToolIdentity();
  const implementation = { id: "asset-tooling.reference-material", version: String(REFERENCE_MATERIAL_VERSION), tool: (await tool) as never };
  const stage = (id: string, descriptor: ReadonlyAssetOperationDescriptor, kind: keyof typeof REFERENCE_MATERIAL_EXECUTORS, parameters: Record<string, any>,
    inputs: Record<string, string> = {}): ComponentStage => ({
    id, parameters, inputs, elements: (result) => Number(result.observations.width ?? m.size) * Number(result.observations.height ?? m.size),
    registration: { descriptor, implementation, execute: (root, invocation) => REFERENCE_MATERIAL_EXECUTORS[kind](root, invocation) },
  });
  const ramp = (low: number | RgbBytes, high: number | RgbBytes) => ({
    low: typeof low === "number" ? [low, low, low] : low, high: typeof high === "number" ? [high, high, high] : high,
  });
  const seed = componentSeed({ recipe: REFERENCE_MATERIAL_RECIPE, version: REFERENCE_MATERIAL_VERSION, group: "relief", seed: m.seeds.relief, component: "height" });
  return [
    stage("height", PROCEDURAL_TILEABLE_HEIGHT_OPERATION, "height", { seed: String(seed), width: m.size, height: m.size, gridX: m.lattice, gridY: m.lattice }),
    stage("normal", NORMAL_FROM_HEIGHT_OPERATION, "normal", { strength: m.normalStrength, wrap: true }, { source: "height" }),
    stage("color", SCALAR_COLOR_RAMP_OPERATION, "ramp", ramp(m.palette.low, m.palette.high), { source: "height" }),
    stage("roughness", SCALAR_COLOR_RAMP_OPERATION, "ramp", ramp(m.roughness[0], m.roughness[1]), { source: "height" }),
    stage("occlusion", SCALAR_COLOR_RAMP_OPERATION, "ramp", ramp(m.cavity, 255), { source: "height" }),
    stage("metallic", SCALAR_COLOR_RAMP_OPERATION, "ramp", ramp(0, 0), { source: "height" }),
    stage("orm", TEXTURE_ORM_PACK_OPERATION, "orm", {}, { "ambient-occlusion": "occlusion", roughness: "roughness", metallic: "metallic" }),
    { ...stage("material", PBR_MATERIAL_BUNDLE_OPERATION, "material", { normalYAxis: "positive" }, { "base-color": "color", normal: "normal", orm: "orm" }), elements: () => 0 },
  ];
}

/** Build the material under `root`, reusing unchanged components (and keeping `preserve`d ones). */
export const buildReferenceMaterial = async (root: string, value: unknown, options?: ComponentBuildOptions) =>
  buildComponents(root, REFERENCE_MATERIAL_RECIPE, await referenceMaterialStages(value), options);

/** A small weathered stone: the material this example and its tests start from. */
export const REFERENCE_MATERIAL: ReferenceMaterial = {
  schemaVersion: 1, seeds: { relief: 42 }, size: 64, lattice: 8, normalStrength: 6,
  palette: { low: [72, 66, 58], high: [168, 160, 146] }, roughness: [235, 190], cavity: 150,
};
