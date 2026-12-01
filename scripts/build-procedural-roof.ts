// Pilot: procedural shingle roof on the Outpost kit (docs/procedural-materials.md#pilot-outpost-roof). Opt-in and local:
//   ASSET_TOOLING_BLENDER=<blender 5.2.2> bun scripts/build-procedural-roof.ts --out <directory>
// Builds `outpost.kit.roof` and `outpost.kit.roof-wide` and the wear masks with the unchanged Outpost recipe and spec
// (the release's own bytes), then derives procedural variants by swapping the images of the `outpost-shingle` material
// for a roof preset (src/procedural-materials.ts), and the shingle wear mask for the preset's own (its unit ids belong
// to its unit layout). Nothing else in the GLB changes: geometry, UVs (one course per quarter tile, 1 m per tile),
// samplers, factors and the other materials stay as built. Each variant goes through the kit's KTX2 pass and is exported
// as a gltf-resources-v1 bundle, measured with scripts/report-kit-costs.ts. Review GLBs (PNG textures) are also written
// for the worn recipe (wear 1) against the worn presets and for the slate variant. <directory> gets one folder per
// variant and `costs.json`. No release reads this script; the `outpost-kit` release is untouched.
import path from "node:path";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { NodeIO, PropertyType, type Document, type Texture } from "@gltf-transform/core";
import { prune } from "@gltf-transform/functions";
import { GLTF_RESOURCES_BUNDLE_PROFILE, exportAssetBundle } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { readAuthoredBlenderSource, readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { sha256Bytes } from "../src/hash.js";
import { buildKitPart, ktx2Asset, withKtx2Cache } from "../src/kit-bundle.js";
import type { AssetRef } from "../src/operations.js";
import { ROOF_UNIT_IDS, generateMaterial, type MaterialPreset } from "../src/procedural-materials.ts";
import { resolveMaterialPreset } from "../src/procedural-material-presets.ts";
import { encodePng, loadPresetLibrary } from "./build-procedural-material.ts";
import { OUTPOST_GEOMETRY, OUTPOST_KTX2, OUTPOST_VARIANT, OUTPOST_WEAR_MASKS, createOutpostAssetSpec, outpostKey, type OutpostPart } from "./build-outpost-kit.ts";
import { kitCost } from "./report-kit-costs.ts";
import { ktx2Size } from "./pack-downloads.ts";

export const PILOT_PARTS = ["roof", "roof-wide"] as const satisfies readonly OutpostPart[];
/** Bundle variants: the kit as built, the parity port and the richer look. */
export const PILOT_VARIANTS = { "procedural-shingle": "roof.shingle", "procedural-shingle-rich": "roof.shingle.rich" } as const;
/** Review-only swaps: the recipe's worn roof (wear 1) against the worn presets, and its slate variant. */
export const REVIEW_SWAPS = {
  worn: { "procedural-shingle": "roof.shingle.worn", "procedural-shingle-rich": "roof.shingle.rich.worn" },
  slate: { "procedural-slate": "roof.slate" },
} as const;
/** The Outpost roof UVs are 1 m per tile and the kit's textures 512², so a 1 m, 512² preset keeps the texel density. */
const TILE_METRES = 1, TILE_SIZE = 512;
const PRESET_DIRECTORY = path.resolve(import.meta.dir, "..", "examples", "procedural-materials", "presets");

export async function loadRoofPreset(id: string): Promise<MaterialPreset> {
  // A worn preset extends its pristine one (#878); it resolves against the shipped presets.
  const library = await loadPresetLibrary([], PRESET_DIRECTORY);
  const preset = resolveMaterialPreset(library.get(id) ?? JSON.parse(await readFile(path.join(PRESET_DIRECTORY, `${id}.json`), "utf8")), library).preset;
  if (preset.family !== "roof" || preset.metresPerTile !== TILE_METRES || preset.size !== TILE_SIZE) {
    throw new Error(`${id}: the pilot needs a roof preset of ${TILE_SIZE}² at ${TILE_METRES} m per tile`);
  }
  return preset;
}

type Images = { baseColor: Uint8Array; normal: Uint8Array; orm: Uint8Array; wearMask: Uint8Array };
const presetImages = new Map<string, Images>();
async function imagesOf(id: string): Promise<Images> {
  if (!presetImages.has(id)) {
    const maps = generateMaterial(await loadRoofPreset(id));
    presetImages.set(id, {
      baseColor: encodePng(maps.size, maps.baseColor, true), normal: encodePng(maps.size, maps.normal, false),
      orm: encodePng(maps.size, maps.orm, false), wearMask: encodePng(maps.size, maps.wearMask!, false, true),
    });
  }
  return presetImages.get(id)!;
}

/**
 * Replace the base colour, normal and metallic-roughness images of every material named `material` (or
 * `material@wear…`) with `images`, as new textures in the same slots: texture-info settings (samplers, UV sets),
 * factors and every other material stay. Returns the names of the materials swapped.
 */
export function swapRoofTextures(document: Document, material: string, id: string, images: Images): string[] {
  const made = new Map<string, Texture>();
  const texture = (name: string, bytes: Uint8Array) => {
    const key = sha256Bytes(bytes);
    if (!made.has(key)) made.set(key, document.createTexture(name).setMimeType("image/png").setImage(bytes));
    return made.get(key)!;
  };
  const swapped: string[] = [];
  for (const m of document.getRoot().listMaterials()) {
    if (m.getName() !== material && !m.getName().startsWith(`${material}@`)) continue;
    if (!m.getBaseColorTexture() || !m.getNormalTexture() || !m.getMetallicRoughnessTexture()) throw new Error(`${m.getName()} is not the kit's textured roof`);
    m.setBaseColorTexture(texture(`${id}-color`, images.baseColor)).setNormalTexture(texture(`${id}-normal`, images.normal))
      .setMetallicRoughnessTexture(texture(`${id}-orm`, images.orm));
    swapped.push(m.getName());
  }
  return swapped;
}

/** The wear-masks entry with the shingle mask (`outpost-wear-shingle`'s base colour) replaced by the preset's. */
export function swapShingleMask(document: Document, id: string, images: Images): void {
  const m = document.getRoot().listMaterials().find((x) => x.getName() === "outpost-wear-shingle");
  if (!m?.getBaseColorTexture()) throw new Error("the wear masks have no textured outpost-wear-shingle");
  m.setBaseColorTexture(document.createTexture(`${id}-wear`).setMimeType("image/png").setImage(images.wearMask));
}

async function derive(root: string, source: AssetRef, edit: (document: Document) => Promise<void> | void, metadata: Record<string, unknown>) {
  const io = new NodeIO();
  const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, source)));
  await edit(document);
  await document.transform(prune({ propertyTypes: [PropertyType.TEXTURE], keepLeaves: false }));
  const bytes = await io.writeBinary(document);
  return { bytes, asset: (await storeAssetObject(root, { bytes, kind: source.kind, mediaType: "model/gltf-binary", metadata: { pilot: "procedural-roof", sourceSha256: source.sha256, ...metadata } })).asset };
}

type Variant = { name: string; modules: AssetRef[]; masks: AssetRef; glbs: Record<string, Uint8Array> };

async function measure(root: string, variant: Variant, dir: string) {
  const delivered = await withKtx2Cache(`roof-${variant.name}`, async (cache) => {
    const out: AssetRef[] = [];
    for (const asset of variant.modules) out.push(await ktx2Asset(root, asset, cache));
    out.push(await ktx2Asset(root, variant.masks, cache, { slotEncoding: () => OUTPOST_KTX2.wearMask }));
    return out;
  });
  const bundleDir = path.join(dir, "bundle");
  await rm(bundleDir, { recursive: true, force: true });
  await exportAssetBundle(root, bundleDir, {
    parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: [...PILOT_PARTS.map((part) => ({ key: outpostKey(part), variant: variant.name })), { key: outpostKey(OUTPOST_WEAR_MASKS as OutpostPart), variant: variant.name }] },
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
  for (const [name, bytes] of Object.entries(variant.glbs)) await writeFile(path.join(dir, `${name}.glb`), bytes);
  return {
    variant: variant.name, downloadBytes: cost.downloadBytes, textures: cost.textures,
    textureBytes: [...textures.values()].reduce((sum, t) => sum + t.bytes, 0),
    resolutions: [...new Set([...textures.values()].map((t) => `${t.width}x${t.height}`))].sort(),
    textureMemoryBytes: cost.textureMemoryBytes, materials: cost.materials,
    entries: Object.fromEntries(cost.entries.map((e) => [e.key.replace("outpost.kit.", ""), { triangles: e.triangles, drawCalls: e.drawCalls, materials: e.materials }])),
    glbSha256: Object.fromEntries(Object.entries(variant.glbs).map(([name, bytes]) => [name, sha256Bytes(bytes)])),
  };
}

export async function buildProceduralRoof({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const source = await readBlenderRecipeSource("outpost.py");
  const common = await readBlenderRecipeSource("kit_common.py");
  const kit = await readAuthoredBlenderSource(OUTPOST_GEOMETRY);
  const files = { "outpost.py": source.bytes, "kit_common.py": common.bytes, "outpost-kit.blend": kit.bytes };
  const run = async (part: OutpostPart | typeof OUTPOST_WEAR_MASKS, name: string, extra: { roof?: "slate"; wear?: number } = {}) => {
    log(`generate ${name} (the outpost-kit recipe and spec, unchanged)`);
    const built = await buildKitPart(root, {
      workspace: path.join(root, "outpost", name), files,
      spec: createOutpostAssetSpec({ part, ...extra, scriptSha256: source.sha256, commonSha256: common.sha256, kitSha256: kit.sha256, blenderVersion: source.blenderVersion }),
    });
    return { asset: built.asset, bytes: new Uint8Array(await resolveAssetObject(root, built.asset)) };
  };
  const kitModules = [];
  for (const part of PILOT_PARTS) kitModules.push(await run(part, `${part}.${OUTPOST_VARIANT}`));
  const kitMasks = await run(OUTPOST_WEAR_MASKS, OUTPOST_WEAR_MASKS);
  const kitWorn = await run("roof", "roof.worn", { wear: 1 });
  const kitSlate = await run("roof", "roof.slate", { roof: "slate" });

  const variants: Variant[] = [{ name: OUTPOST_VARIANT, modules: kitModules.map((m) => m.asset), masks: kitMasks.asset,
    glbs: { ...Object.fromEntries(PILOT_PARTS.map((part, i) => [part, kitModules[i]!.bytes])), "roof.worn": kitWorn.bytes, "roof.slate": kitSlate.bytes } }];
  const swappedMaterials: Record<string, string[]> = {};
  for (const [name, id] of Object.entries(PILOT_VARIANTS)) {
    log(`swap ${id} into ${name}`);
    const images = await imagesOf(id);
    const variant: Variant = { name, modules: [], masks: kitMasks.asset, glbs: {} };
    for (const [i, part] of PILOT_PARTS.entries()) {
      const derived = await derive(root, kitModules[i]!.asset, (doc) => { swappedMaterials[`${name}/${part}`] = swapRoofTextures(doc, "outpost-shingle", id, images); }, { preset: id });
      variant.modules.push(derived.asset);
      variant.glbs[part] = derived.bytes;
    }
    const masks = await derive(root, kitMasks.asset, (doc) => swapShingleMask(doc, id, images), { preset: id });
    variant.masks = masks.asset;
    const wornId = REVIEW_SWAPS.worn[name as keyof typeof REVIEW_SWAPS.worn];
    const worn = await imagesOf(wornId);
    variant.glbs["roof.worn"] = (await derive(root, kitWorn.asset, (doc) => { swapRoofTextures(doc, "outpost-shingle", wornId, worn); }, { preset: wornId })).bytes;
    variants.push(variant);
  }
  const slate = await imagesOf(REVIEW_SWAPS.slate["procedural-slate"]);
  const slateGlb = (await derive(root, kitSlate.asset, (doc) => { swapRoofTextures(doc, "outpost-slate", "roof.slate", slate); }, { preset: "roof.slate" })).bytes;

  const measured = [];
  for (const variant of variants) {
    log(`KTX2, bundle and cost of ${variant.name}`);
    const dir = path.join(root, variant.name === OUTPOST_VARIANT ? "current" : variant.name);
    await mkdir(dir, { recursive: true });
    measured.push(await measure(root, variant, dir));
    // The preset's wear mask as PNG, for the review's shader-dropped units (scripts/review-procedural-roof.py).
    const preset = PILOT_VARIANTS[variant.name as keyof typeof PILOT_VARIANTS];
    if (preset) await writeFile(path.join(dir, "wear-mask.png"), (await imagesOf(preset)).wearMask);
  }
  await mkdir(path.join(root, "procedural-slate"), { recursive: true });
  await writeFile(path.join(root, "procedural-slate", "roof.slate.glb"), slateGlb);
  const costs = {
    schema: "procedural-roof-pilot-v1", parts: PILOT_PARTS, unitIds: ROOF_UNIT_IDS,
    presets: Object.fromEntries(await Promise.all([...Object.values(PILOT_VARIANTS), ...Object.values(REVIEW_SWAPS.worn), "roof.slate"].map(async (id) => [id, await loadRoofPreset(id)] as const))),
    swappedMaterials, variants: measured, slateGlbSha256: sha256Bytes(slateGlb),
  };
  await writeFile(path.join(root, "costs.json"), `${JSON.stringify(costs, null, 2)}\n`);
  return costs;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== "--out") {
    console.error("Usage: ASSET_TOOLING_BLENDER=<blender 5.2.2> bun scripts/build-procedural-roof.ts --out <directory>");
    process.exit(2);
  }
  const costs = await buildProceduralRoof({ outDir: args[1]!, log: (line) => console.error(`[procedural-roof] ${line}`) });
  console.log(JSON.stringify(costs.variants.map(({ glbSha256: _, ...rest }) => rest), null, 2));
}
