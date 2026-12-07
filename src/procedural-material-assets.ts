// Procedural materials as asset objects (#955): a preset's colour, height, normal and roughness maps stored in a
// content-addressed object store as canonical RGBA8 images, each AssetRef carrying its channel's sampling semantics.
// This is how the operation pipeline (PNG encoding, ORM packing, `material.pbr.bundle`, glTF finishing, bundle export)
// takes a procedural material; it replaced the retired `asset-tooling/recipes/surface-textures`.
// Contract: docs/procedural-materials.md#as-asset-objects.
import path from "node:path";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { storeAssetObject } from "./asset-store.js";
import { encodeRgba8Image, RGBA8_IMAGE_MEDIA_TYPE } from "./image-rgba8.js";
import type { AssetRef, CanonicalJsonObject } from "./operations.js";
import { PROCEDURAL_MATERIALS_GENERATOR, PROCEDURAL_MATERIALS_VERSION, generateMaterial, normalizeMaterialPreset, type MaterialMaps, type MaterialPreset } from "./procedural-materials.js";
import { presetLibrary, presetSha256, resolveMaterialPreset } from "./procedural-material-presets.js";

export type MaterialAssetChannel = "color" | "height" | "normal" | "roughness";
export const MATERIAL_ASSET_CHANNELS: readonly MaterialAssetChannel[] = ["color", "height", "normal", "roughness"];

/** Each channel's map and the semantics its AssetRef declares: colour is sRGB, the rest linear data. */
const CHANNELS: Record<MaterialAssetChannel, { map: "baseColor" | "height" | "normal" | "roughness"; semantics: CanonicalJsonObject }> = {
  color: { map: "baseColor", semantics: { field: "base-color", sampling: "color", channelColorSpace: "srgb" } },
  height: { map: "height", semantics: { field: "height", scalarEncoding: "unorm8", sampling: "data", channelColorSpace: "linear", tileable: true } },
  normal: { map: "normal", semantics: { field: "normal", sampling: "data", channelColorSpace: "linear", normalYAxis: "positive" } },
  roughness: { map: "roughness", semantics: { field: "roughness", scalarEncoding: "unorm8", sampling: "data", channelColorSpace: "linear" } },
};

export interface StoredProceduralMaterial {
  /** The normalized preset the maps come from, and the SHA-256 of its canonical JSON. */
  preset: MaterialPreset;
  presetSha256: string;
  generator: { name: string; version: number };
  outputs: Partial<Record<MaterialAssetChannel, AssetRef>>;
}

/**
 * Generates `preset` and stores the selected channels (all four by default) as canonical RGBA8 images. Storing is
 * idempotent: an unchanged preset gives the same AssetRefs, and existing objects are reconciled, not rewritten.
 */
export async function storeProceduralMaterial(
  root: string, rawPreset: unknown, { channels = MATERIAL_ASSET_CHANNELS, maps }: { channels?: readonly MaterialAssetChannel[]; maps?: MaterialMaps } = {},
): Promise<StoredProceduralMaterial> {
  if (typeof root !== "string" || !path.isAbsolute(root)) throw new Error("procedural material root must be an absolute path");
  const preset = normalizeMaterialPreset(rawPreset);
  if (!channels.length || new Set(channels).size !== channels.length || channels.some((c) => !(c in CHANNELS))) {
    throw new Error(`channels is a non-empty list of distinct ${MATERIAL_ASSET_CHANNELS.join(", ")}`);
  }
  const generated = maps ?? generateMaterial(preset);
  const sha = presetSha256(preset), generator = { name: PROCEDURAL_MATERIALS_GENERATOR, version: PROCEDURAL_MATERIALS_VERSION };
  const outputs: Partial<Record<MaterialAssetChannel, AssetRef>> = {};
  for (const channel of MATERIAL_ASSET_CHANNELS.filter((c) => channels.includes(c))) {
    const { map, semantics } = CHANNELS[channel];
    const image = { width: preset.size, height: preset.size, pixels: generated[map] };
    outputs[channel] = (await storeAssetObject(root, {
      bytes: encodeRgba8Image(image), kind: "image", mediaType: RGBA8_IMAGE_MEDIA_TYPE,
      metadata: { width: preset.size, height: preset.size, generator: `${generator.name}@${generator.version}`, presetId: preset.id, presetSha256: sha, ...semantics },
    })).asset;
  }
  return { preset, presetSha256: sha, generator, outputs };
}

const PRESET_DIRECTORY = fileURLToPath(new URL("../examples/procedural-materials/presets/", import.meta.url));

/** A shipped preset (examples/procedural-materials/presets/<id>.json), resolved against the shipped library. */
export async function shippedMaterialPreset(id: string): Promise<MaterialPreset> {
  const documents = [];
  for (const file of (await readdir(PRESET_DIRECTORY)).filter((f) => f.endsWith(".json")).sort()) documents.push(JSON.parse(await readFile(path.join(PRESET_DIRECTORY, file), "utf8")));
  const library = presetLibrary(documents);
  if (!library.has(id)) throw new Error(`no shipped procedural material preset ${id}`);
  return resolveMaterialPreset(library.get(id), library).preset;
}
