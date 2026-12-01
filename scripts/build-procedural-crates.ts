// Pilot: procedural wood on settlement crates (docs/procedural-materials.md#pilot-settlement-crates). Opt-in and local:
//   ASSET_TOOLING_BLENDER=<blender 5.2.2> bun scripts/build-procedural-crates.ts --out <directory>
// Builds `crate`, `crate-stack` and `apple-crate` with the settlement recipe and spec as the release does (the release's own
// bytes), then derives a `procedural-wood` variant of each by swapping the images of the `outpost-wood` and
// `outpost-timber` materials for procedural presets (src/procedural-materials.ts). Nothing else in the GLB changes:
// geometry, UVs (the Builder's grain-aligned, 1 m per tile), samplers, factors and the other materials stay as built.
// Both variants go through the kit's KTX2 pass and are exported as two gltf-resources-v1 bundles, measured with
// scripts/report-kit-costs.ts. <directory> gets `current/` and `procedural-wood/` (bundle and PNG GLBs for review) and
// `costs.json`. No release reads this script; the `settlement-props` release is untouched.
import path from "node:path";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { NodeIO, PropertyType, type Document, type Material, type Texture } from "@gltf-transform/core";
import { prune } from "@gltf-transform/functions";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { exportAssetBundle } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { sha256Bytes } from "../src/hash.js";
import { buildKitPart, ktx2Assets } from "../src/kit-bundle.js";
import type { AssetRef } from "../src/operations.js";
import { generateMaterial, normalizeMaterialPreset, type MaterialMaps, type MaterialPreset } from "../src/procedural-materials.ts";
import { encodePng } from "./build-procedural-material.ts";
import { createSettlementAssetSpec, settlementKey, SETTLEMENT_VARIANT, type SettlementProp } from "./build-settlement-props.ts";
import { kitCost } from "./report-kit-costs.ts";
import { ktx2Size } from "./pack-downloads.ts";

export const PILOT_PROPS = ["crate", "crate-stack", "apple-crate"] as const satisfies readonly SettlementProp[];
export const PILOT_VARIANT = "procedural-wood";
/** The kit material each preset replaces: boards (`wood`) and the frame, posts, rims and braces (`timber`). */
export const PILOT_PRESETS: Record<string, string> = { "outpost-wood": "wood.planks.crate", "outpost-timber": "wood.grain.timber" };
/** The Builder lays UVs at 1 m per tile (outpost.py TILE), so a 1 m preset keeps its texel density. */
const TILE_METRES = 1;
const PRESET_DIRECTORY = path.resolve(import.meta.dir, "..", "examples", "procedural-materials", "presets");

export async function loadPilotPresets(): Promise<Record<string, MaterialPreset>> {
  const presets: Record<string, MaterialPreset> = {};
  for (const [materialName, id] of Object.entries(PILOT_PRESETS)) {
    const preset = normalizeMaterialPreset(JSON.parse(await readFile(path.join(PRESET_DIRECTORY, `${id}.json`), "utf8")));
    if (preset.family !== "wood" || preset.metresPerTile !== TILE_METRES) throw new Error(`${id}: the pilot needs a wood preset at ${TILE_METRES} m per tile`);
    presets[materialName] = preset;
  }
  return presets;
}

type Images = { baseColor: Uint8Array; normal: Uint8Array; orm: Uint8Array };
const pngs = (maps: MaterialMaps): Images => ({
  baseColor: encodePng(maps.size, maps.baseColor, true), normal: encodePng(maps.size, maps.normal, false), orm: encodePng(maps.size, maps.orm, false),
});

/**
 * `document` with each pilot material's base colour, normal and metallic-roughness images replaced by its preset's,
 * as new textures in the same slots (the kit's wood and timber share one set). Texture-info settings, factors and
 * every other material stay, including the timber's dark tint (its base colour factor), so the frame stays darker than
 * the boards as in the kit. The old images are pruned when nothing uses them any more.
 */
export function swapPilotTextures(document: Document, images: Record<string, Images>) {
  const swapped: string[] = [];
  const made = new Map<string, Texture>();
  const texture = (name: string, bytes: Uint8Array) => {
    const key = sha256Bytes(bytes);
    if (!made.has(key)) made.set(key, document.createTexture(name).setMimeType("image/png").setImage(bytes));
    return made.get(key)!;
  };
  for (const material of document.getRoot().listMaterials()) {
    const set = images[material.getName()];
    if (!set) continue;
    const id = PILOT_PRESETS[material.getName()]!;
    if (!material.getBaseColorTexture() || !material.getNormalTexture() || !material.getMetallicRoughnessTexture()) {
      throw new Error(`${material.getName()} is not the kit's textured wood`);
    }
    swap(material, texture(`${id}-color`, set.baseColor), texture(`${id}-normal`, set.normal), texture(`${id}-orm`, set.orm));
    swapped.push(material.getName());
  }
  return swapped.sort();
}

function swap(material: Material, baseColor: Texture, normal: Texture, orm: Texture) {
  material.setBaseColorTexture(baseColor).setNormalTexture(normal).setMetallicRoughnessTexture(orm);
}

type Variant = { name: string; assets: AssetRef[]; reviewGlbs: Record<string, Uint8Array> };

async function measure(root: string, variant: Variant, dir: string) {
  const delivered = await ktx2Assets(root, `pilot-${variant.name}`, variant.assets);
  const bundleDir = path.join(dir, "bundle");
  await rm(bundleDir, { recursive: true, force: true });
  await exportAssetBundle(root, bundleDir, {
    parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: PILOT_PROPS.map((prop) => ({ key: settlementKey(prop), variant: variant.name })) },
    inputs: { assets: delivered },
  });
  const cost = await kitCost(bundleDir);
  const manifest = JSON.parse(await readFile(path.join(bundleDir, "manifest.json"), "utf8"));
  const textures = new Map<string, { width: number; height: number; bytes: number }>();
  for (const asset of manifest.assets) for (const resource of asset.resources ?? []) {
    if (resource.mediaType !== "image/ktx2") continue;
    const bytes = new Uint8Array(await readFile(path.join(bundleDir, resource.path)));
    textures.set(resource.path, { ...ktx2Size(bytes), bytes: bytes.length });
  }
  const textureBytes = [...textures.values()].reduce((sum, t) => sum + t.bytes, 0);
  for (const [prop, bytes] of Object.entries(variant.reviewGlbs)) await writeFile(path.join(dir, `${prop}.glb`), bytes);
  return {
    variant: variant.name, downloadBytes: cost.downloadBytes, textureBytes, textures: cost.textures,
    resolutions: [...new Set([...textures.values()].map((t) => `${t.width}x${t.height}`))].sort(),
    textureMemoryBytes: cost.textureMemoryBytes, materials: cost.materials,
    props: Object.fromEntries(cost.entries.map((e) => [e.key.split(".").pop(), { triangles: e.triangles, drawCalls: e.drawCalls, materials: e.materials }])),
    glbSha256: Object.fromEntries(Object.entries(variant.reviewGlbs).map(([prop, bytes]) => [prop, sha256Bytes(bytes)])),
  };
}

export async function buildProceduralCrates({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const source = await readBlenderRecipeSource("settlement_props.py");
  const outpost = await readBlenderRecipeSource("outpost.py");
  const common = await readBlenderRecipeSource("kit_common.py");
  const presets = await loadPilotPresets();
  log(`generate ${Object.values(presets).map((p) => p.id).join(", ")}`);
  const images = Object.fromEntries(Object.entries(presets).map(([name, preset]) => [name, pngs(generateMaterial(preset))]));
  const io = new NodeIO();
  const current: Variant = { name: SETTLEMENT_VARIANT, assets: [], reviewGlbs: {} };
  const procedural: Variant = { name: PILOT_VARIANT, assets: [], reviewGlbs: {} };
  const swappedMaterials: Record<string, string[]> = {};
  for (const prop of PILOT_PROPS) {
    log(`generate ${prop} (the settlement-props recipe and spec, as released)`);
    const built = await buildKitPart(root, {
      workspace: path.join(root, "settlement", prop),
      files: { "settlement_props.py": source.bytes, "outpost.py": outpost.bytes, "kit_common.py": common.bytes },
      spec: createSettlementAssetSpec({ prop, scriptSha256: source.sha256, outpostSha256: outpost.sha256, commonSha256: common.sha256, blenderVersion: source.blenderVersion }),
    });
    const currentBytes = new Uint8Array(await resolveAssetObject(root, built.asset));
    current.assets.push(built.asset);
    current.reviewGlbs[prop] = currentBytes;
    const document = await io.readBinary(currentBytes);
    swappedMaterials[prop] = swapPilotTextures(document, images);
    await document.transform(prune({ propertyTypes: [PropertyType.TEXTURE], keepLeaves: false }));
    const bytes = await io.writeBinary(document);
    procedural.reviewGlbs[prop] = bytes;
    procedural.assets.push((await storeAssetObject(root, { bytes, kind: built.asset.kind, mediaType: "model/gltf-binary",
      metadata: { pilot: PILOT_VARIANT, sourceSha256: built.asset.sha256, presets: PILOT_PRESETS } })).asset);
  }
  const variants = [];
  for (const variant of [current, procedural]) {
    log(`KTX2, bundle and cost of ${variant.name}`);
    const dir = path.join(root, variant.name === SETTLEMENT_VARIANT ? "current" : PILOT_VARIANT);
    await mkdir(dir, { recursive: true });
    variants.push(await measure(root, variant, dir));
  }
  const costs = {
    schema: "procedural-crates-pilot-v1", props: PILOT_PROPS, presets: Object.fromEntries(Object.entries(presets).map(([name, p]) => [name, p])),
    swappedMaterials, variants,
  };
  await writeFile(path.join(root, "costs.json"), `${JSON.stringify(costs, null, 2)}\n`);
  return costs;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== "--out") {
    console.error("Usage: ASSET_TOOLING_BLENDER=<blender 5.2.2> bun scripts/build-procedural-crates.ts --out <directory>");
    process.exit(2);
  }
  const costs = await buildProceduralCrates({ outDir: args[1]!, log: (line) => console.error(`[procedural-crates] ${line}`) });
  console.log(JSON.stringify(costs.variants.map(({ glbSha256: _, ...rest }) => rest), null, 2));
}
