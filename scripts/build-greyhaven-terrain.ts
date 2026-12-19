// Greyhaven terrain ground materials for mmorpg#525: nine CC0 Poly Haven PBR layers, each a 1 m tiling quad whose
// material carries the colour (with height in alpha), normal and AO/roughness/metal maps. See docs/greyhaven-terrain.md.
// All input bytes come from the hydrated, verified catalog; this build never downloads and needs no Blender. The textures
// ship as KTX2 (Basis Universal), encoded by KTX-Software's `ktx` CLI (ASSET_TOOLING_KTX, or `ktx` on PATH).
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Document, ImageUtils, NodeIO, TextureInfo, type Texture } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { ktxArguments, type TextureEncoding } from "./pack-downloads.ts";
import { GLTF_RESOURCES_BUNDLE_PROFILE, exportAssetBundle } from "../src/asset-bundle.js";
import { ASSET_BUNDLE_REF_FILE, readAssetBundleTar } from "../src/asset-bundle-pack.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { canonicalJson } from "../src/canonical.js";
import { createAssetCatalog } from "../src/catalog.js";
import { importAssetCatalogStorageSource } from "../src/catalog-storage.js";
import { executeGltfProductionImportOperation } from "../src/gltf-production-operations.js";
import { executeGltfTextureResizeOperation } from "../src/gltf-texture-resize-operations.js";
import { executeImageDecodeOperation, executeImageEncodePngOperation } from "../src/image-codec-operations.js";
import { encodeRgba8Image, parseRgba8Image, RGBA8_IMAGE_MEDIA_TYPE, type Rgba8Image } from "../src/image-rgba8.js";
import { kitTextureTarget, takeKitRecipePath, takeKitTextureMode } from "../src/kit-bundle.js";
import { TERRAIN_KTX2 } from "../src/ktx2-encodings.js";
import {
  HEIGHT_ALPHA_PERCENTILES, MEAN_SLOPE_TOLERANCE, SELF_SIMILARITY, checkMaterialDeclaration, classSampling, debiasNormalMap, heightAlpha, normalMeanSlope, selfSimilarity,
  type MaterialClass, type MaterialDeclaration, type MaterialLayout, type MaterialSampling,
} from "../src/material-sampling.js";
import type { AssetOperationResult, AssetRef } from "../src/operations.js";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
export const TERRAIN_DESCRIPTOR_SCHEMA = "greyhaven-terrain-descriptor-v1";
export const TERRAIN_DESCRIPTOR_ATTACHMENT = "terrain-descriptor";
export const TERRAIN_TAR_NAME = "greyhaven.terrain.tar";
/**
 * The element layout of the two paved layers (#1184), counted on the scans' colour and height maps. `cobble` is
 * irregular cobbles: rough stones of mixed size and shape set loosely in mud joints, about 7 along u and 8 along v in
 * one 2 m repeat. `setts` is squared setts laid in courses: 8 courses across v in one 2.4 m repeat, each running along
 * u (the image's horizontal axis, the quad's +X) with about 8 setts and the joints offset at random from course to
 * course. A street lays setts with u along its direction.
 */
const COBBLE_LAYOUT: MaterialLayout = { bond: "voronoi", elementsPerTile: [7, 8], elementMetres: [0.29, 0.25] };
const SETTS_LAYOUT: MaterialLayout = { bond: "courses", rowAxis: "u", jointOffset: "random", elementsPerTile: [8, 8], elementMetres: [0.3, 0.3] };
/**
 * The ground layers. tileMetres is the real-world edge Poly Haven gives for the scan (api.polyhaven.com/info/<id>
 * `dimensions`, millimetres / 1000, rounded to 0.01): one texture repeat covers that many metres of ground. Keys and
 * order are stable: consumers read layers by name, and new layers are appended.
 */
export const TERRAIN_LAYERS = [
  { layer: "grass", polyHavenId: "forrest_ground_01", tileMetres: 2, class: "stochastic" },
  { layer: "forest", polyHavenId: "forest_leaves_02", tileMetres: 3, class: "stochastic" },
  { layer: "path", polyHavenId: "rocky_trail", tileMetres: 2, class: "stochastic" },
  { layer: "gravel", polyHavenId: "rocks_ground_02", tileMetres: 2, class: "stochastic" },
  { layer: "rock", polyHavenId: "rock_face_03", tileMetres: 2.7, class: "stochastic" },
  { layer: "mud", polyHavenId: "brown_mud_02", tileMetres: 1.3, class: "stochastic" },
  { layer: "sand", polyHavenId: "sand_01", tileMetres: 1.5, class: "stochastic" },
  { layer: "cobble", polyHavenId: "cobblestone_floor_05", tileMetres: 2, class: "structured", layout: COBBLE_LAYOUT },
  { layer: "setts", polyHavenId: "cobblestone_floor_03", tileMetres: 2.4, class: "structured", layout: SETTS_LAYOUT },
] as const satisfies readonly {
  layer: string; polyHavenId: string; tileMetres: number; class: MaterialClass; sampling?: Partial<MaterialSampling>; layout?: MaterialLayout;
}[];
/**
 * Every layer's sampling (#951, docs/material-sampling.md): its class's defaults, weighted by the height in alpha, with a
 * layer's own `sampling` on top. The natural ground is stochastic (hex tiling with free rotation); the paved layers are
 * structured (a plain repeat that never blends across stones).
 */
export const terrainSampling = (entry: (typeof TERRAIN_LAYERS)[number]): MaterialSampling =>
  ({ ...classSampling(entry.class, { heightAlpha: true }), ...(entry as { sampling?: Partial<MaterialSampling> }).sampling });
/** A layer's full declaration: class, sampling and, for a structured layer, its element layout. */
export const terrainDeclaration = (entry: (typeof TERRAIN_LAYERS)[number]): MaterialDeclaration => {
  const layout = (entry as { layout?: MaterialLayout }).layout;
  return { class: entry.class, sampling: terrainSampling(entry), ...(layout ? { layout } : {}) };
};
type TerrainLayer = (typeof TERRAIN_LAYERS)[number]["layer"];
type TerrainRecipe = Partial<Record<TerrainLayer, { normalScale: number }>>;

export function parseTerrainRecipe(value: unknown): TerrainRecipe {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 1 || !("layers" in value)
      || !value.layers || typeof value.layers !== "object" || Array.isArray(value.layers)) {
    throw new Error("terrain recipe must contain a layers object");
  }
  const recipe: TerrainRecipe = {};
  for (const [layer, settings] of Object.entries(value.layers)) {
    const entry = TERRAIN_LAYERS.find((candidate) => candidate.layer === layer);
    if (!entry) throw new Error(`unknown terrain layer: ${layer}`);
    const scale: unknown = settings?.normalScale;
    if (!settings || typeof settings !== "object" || Object.keys(settings).length !== 1
        || typeof scale !== "number" || !Number.isFinite(scale) || scale < 0 || scale > 8) {
      throw new Error(`${layer}: expected normalScale between 0 and 8`);
    }
    recipe[entry.layer] = { normalScale: scale };
  }
  return recipe;
}

/** The Poly Haven 2K JPG maps each layer reads, by catalog source-id suffix. */
export const TERRAIN_MAPS = ["diff", "nor-gl", "arm", "disp"] as const;
export const terrainKey = (layer: string) => `greyhaven.terrain.${layer}`;
export const terrainSourceId = (polyHavenId: string, map: (typeof TERRAIN_MAPS)[number]) =>
  `poly-haven.${polyHavenId.replaceAll("_", "-")}-${map}-2k-jpg`;
/** #681: the ground's normal maps at 512 px, about 4 mm a texel on a 2 m tile, finer than a screen pixel past a few metres. */
export const TERRAIN_TEXTURE_POLICY = {
  maxEdgeBySlot: { baseColor: 1024, normal: 512, metallicRoughness: 512, occlusion: 512 },
  default: 1024,
} as const;
/** Height percentiles that map to alpha 128 and 255 (src/material-sampling.ts, shared with the procedural-materials kit). */
export const TERRAIN_HEIGHT_PERCENTILES = HEIGHT_ALPHA_PERCENTILES;
const POLICY = { allowedValidatorWarnings: [] as string[] };

/** Base-colour alpha from a height map's red channel: `heightAlpha` in src/material-sampling.ts. */
export const terrainHeightAlpha = heightAlpha;

const srgbToLinear = (value: number) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
/** Mean RGB of an sRGB RGBA8 image in linear light, to 4 decimals. */
export function linearMeanColor({ pixels }: Rgba8Image): [number, number, number] {
  const table = Float64Array.from({ length: 256 }, (_, value) => srgbToLinear(value));
  const sum = [0, 0, 0];
  const count = pixels.length / 4;
  for (let index = 0; index < count; index += 1) for (let c = 0; c < 3; c += 1) sum[c] += table[pixels[index * 4 + c]!]!;
  return sum.map((value) => Number((value / count).toFixed(4))) as [number, number, number];
}

/** The KTX2 encoding per slot (src/ktx2-encodings.ts). */
export { TERRAIN_KTX2 };
export async function encodeKtx2(scratch: string, texture: Texture, encoding: TextureEncoding) {
  const input = path.join(scratch, `${texture.getName()}.png`), output = path.join(scratch, `${texture.getName()}.ktx2`);
  await writeFile(input, texture.getImage()!);
  const [width, height] = ImageUtils.getSize(texture.getImage()!, texture.getMimeType())!;
  const target = kitTextureTarget(width, height, encoding);
  const resize = target.width !== width || target.height !== height ? target : undefined;
  const run = Bun.spawnSync([process.env.ASSET_TOOLING_KTX ?? "ktx", ...ktxArguments(encoding, input, output, resize)], { stdout: "pipe", stderr: "pipe" });
  if (run.exitCode !== 0) throw new Error(`ktx create failed for ${texture.getName()}: ${run.stderr.toString()}`);
  texture.setImage(new Uint8Array(await readFile(output))).setMimeType("image/ktx2");
}

function single(result: AssetOperationResult): AssetRef {
  const ref = result.outputs.output;
  if (!ref || Array.isArray(ref)) throw new Error("asset operation returned no single output");
  return ref;
}

/** A 1 m x 1 m quad on the XZ plane facing +Y, UV 0..1 (u along +X, v along +Z), tangent +X. */
function quad(document: Document) {
  const buffer = document.createBuffer();
  const accessor = (type: "VEC2" | "VEC3" | "VEC4" | "SCALAR", array: Float32Array | Uint16Array) =>
    document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  return document.createPrimitive()
    .setAttribute("POSITION", accessor("VEC3", new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5])))
    .setAttribute("NORMAL", accessor("VEC3", new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0])))
    .setAttribute("TEXCOORD_0", accessor("VEC2", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])))
    .setAttribute("TANGENT", accessor("VEC4", new Float32Array([1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1])))
    .setIndices(accessor("SCALAR", new Uint16Array([0, 3, 2, 0, 2, 1])));
}

export async function buildGreyhavenTerrain(outDir: string, log: (message: string) => void = () => {}, recipe: TerrainRecipe = {}) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const providers = JSON.parse(await readFile(path.join(ROOT, "catalog/providers.json"), "utf8"));
  const sources = JSON.parse(await readFile(path.join(ROOT, "catalog/sources.json"), "utf8"));
  const storage = JSON.parse(await readFile(path.join(ROOT, "catalog/storage.json"), "utf8"));
  const catalog = createAssetCatalog({ providers: providers.providers, sources: sources.sources });
  const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
  const decode = async (asset: AssetRef) => {
    const image = single(await executeImageDecodeOperation(root, { inputs: { source: asset } }));
    return parseRgba8Image(new Uint8Array(await resolveAssetObject(root, image)));
  };
  const built = [];
  for (const entry of TERRAIN_LAYERS) {
    const key = terrainKey(entry.layer);
    log(`${key}: ${entry.polyHavenId}`);
    const maps = {} as Record<(typeof TERRAIN_MAPS)[number], { sourceId: string; asset: AssetRef }>;
    for (const map of TERRAIN_MAPS) {
      const sourceId = terrainSourceId(entry.polyHavenId, map);
      const imported = (await importAssetCatalogStorageSource({ catalog, storage, sourceId, storageRoot: ROOT, objectStoreRoot: root })).asset as AssetRef;
      // Decoding takes image assets, so the verified bytes are re-stored under that kind.
      const bytes = await resolveAssetObject(root, imported);
      maps[map] = { sourceId, asset: (await storeAssetObject(root, { bytes, kind: "image", mediaType: "image/jpeg" })).asset };
    }
    const colour = await decode(maps.diff.asset);
    const height = await decode(maps.disp.asset);
    if (colour.width !== height.width || colour.height !== height.height) throw new Error(`${key}: colour and height sizes differ`);
    const { alpha, low, high } = terrainHeightAlpha(height.pixels);
    const pixels = new Uint8Array(colour.pixels);
    for (let index = 0; index < alpha.length; index += 1) pixels[index * 4 + 3] = alpha[index]!;
    const rgba = (await storeAssetObject(root, {
      bytes: encodeRgba8Image({ width: colour.width, height: colour.height, pixels }), kind: "image", mediaType: RGBA8_IMAGE_MEDIA_TYPE,
    })).asset;
    const basePng = await resolveAssetObject(root, single(await executeImageEncodePngOperation(root, { inputs: { source: rgba } })));
    // #951: a scan's normal map carries the mean tilt of the scanned patch, which no tiling height field has. Remove
    // the mean tangent-space slope at import, renormalise, and record what was removed.
    const scannedNormal = await decode(maps["nor-gl"].asset);
    const debiased = debiasNormalMap(scannedNormal.pixels);
    const normalRgba = (await storeAssetObject(root, {
      bytes: encodeRgba8Image({ width: scannedNormal.width, height: scannedNormal.height, pixels: debiased.pixels }), kind: "image", mediaType: RGBA8_IMAGE_MEDIA_TYPE,
    })).asset;
    const normalPng = await resolveAssetObject(root, single(await executeImageEncodePngOperation(root, { inputs: { source: normalRgba } })));

    // The full-resolution source GLB; scene.textures.resize.gltf@1 then brings every map to the policy edge as PNG.
    const document = new Document();
    const texture = (name: string, image: Uint8Array, mimeType: string) => document.createTexture(name).setImage(image).setMimeType(mimeType);
    const arm = texture(`${entry.layer}-arm`, new Uint8Array(await resolveAssetObject(root, maps.arm.asset)), "image/jpeg");
    const material = document.createMaterial(entry.layer)
      .setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(0).setRoughnessFactor(1)
      .setAlphaMode("MASK").setAlphaCutoff(0.5)
      .setBaseColorTexture(texture(`${entry.layer}-base`, new Uint8Array(basePng), "image/png"))
      .setNormalTexture(texture(`${entry.layer}-normal`, new Uint8Array(normalPng), "image/png"))
      .setMetallicRoughnessTexture(arm)
      .setOcclusionTexture(arm);
    for (const info of [material.getBaseColorTextureInfo(), material.getNormalTextureInfo(), material.getMetallicRoughnessTextureInfo(), material.getOcclusionTextureInfo()]) {
      info!.setWrapS(TextureInfo.WrapMode.REPEAT).setWrapT(TextureInfo.WrapMode.REPEAT)
        .setMinFilter(TextureInfo.MinFilter.LINEAR_MIPMAP_LINEAR).setMagFilter(TextureInfo.MagFilter.LINEAR);
    }
    const mesh = document.createMesh(key).addPrimitive(quad(document).setMaterial(material));
    const node = document.createNode(key).setMesh(mesh);
    document.getRoot().setDefaultScene(document.createScene(key).addChild(node));
    const source = (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" })).asset;
    const imported = single(await executeGltfProductionImportOperation(root, { inputs: { source }, parameters: { policy: POLICY } }));
    const asset = single(await executeGltfTextureResizeOperation(root, { inputs: { source: imported }, parameters: { ...TERRAIN_TEXTURE_POLICY, policy: POLICY } }));

    // The shipped base-colour texture: its linear mean lets clients re-centre the detail on the game's palette.
    const resized = await io.readBinary(new Uint8Array(await resolveAssetObject(root, asset)));
    const shipped = resized.getRoot().listMaterials()[0]!;
    const shippedBase = shipped.getBaseColorTexture()!;
    const { baseColor, normal, metallicRoughness } = TERRAIN_TEXTURE_POLICY.maxEdgeBySlot;
    const expected = [[shippedBase, baseColor], [shipped.getNormalTexture()!, normal], [shipped.getMetallicRoughnessTexture()!, metallicRoughness]] as const;
    for (const [shippedTexture, edge] of expected) {
      const size = shippedTexture.getSize();
      if (shippedTexture.getMimeType() !== "image/png" || size?.[0] !== edge || size[1] !== edge) throw new Error(`${key}: expected a ${edge}px PNG, got ${shippedTexture.getMimeType()} ${size}`);
    }
    const basePacked = (await storeAssetObject(root, { bytes: shippedBase.getImage()!, kind: "image", mediaType: "image/png" })).asset;
    const shippedColour = await decode(basePacked);
    const meanColor = linearMeanColor(shippedColour);
    // Pack: resizing renormalises averaged normals, which brings a little slope back on rough scans, so the 512² map is
    // de-biased again before Basis; it must then be within tolerance, and the declaration must hold.
    const resizedNormal = await decode((await storeAssetObject(root, { bytes: shipped.getNormalTexture()!.getImage()!, kind: "image", mediaType: "image/png" })).asset);
    const packed = debiasNormalMap(resizedNormal.pixels);
    const packedRgba = (await storeAssetObject(root, {
      bytes: encodeRgba8Image({ width: resizedNormal.width, height: resizedNormal.height, pixels: packed.pixels }), kind: "image", mediaType: RGBA8_IMAGE_MEDIA_TYPE,
    })).asset;
    shipped.getNormalTexture()!.setImage(new Uint8Array(await resolveAssetObject(root, single(await executeImageEncodePngOperation(root, { inputs: { source: packedRgba } })))));
    const shippedNormal = packed.after;
    if (!shippedNormal.pass) throw new Error(`${key}: shipped normal mean slope ${shippedNormal.magnitude} exceeds ${MEAN_SLOPE_TOLERANCE}`);
    const settings = recipe[entry.layer];
    if (settings) shipped.setNormalScale(settings.normalScale);
    const declaration = terrainDeclaration(entry);
    const { sampling } = declaration;
    const declared = checkMaterialDeclaration(declaration);
    if (!declared.pass) throw new Error(`${key}: ${declared.problems.join("; ")}`);
    const tau = selfSimilarity(shippedColour.pixels, shippedColour.width).tau;
    log(`${key}: mean normal ${debiased.before.meanNormal} → ${shippedNormal.meanNormal}, removed slope ${debiased.removedSlope} + ${packed.removedSlope}, τ ${tau}`);
    // Every map ships as KTX2; the AO/roughness/metal texture is also the occlusion texture, so it is encoded once.
    const scratch = await mkdtemp(path.join(os.tmpdir(), "greyhaven-terrain-"));
    try {
      await encodeKtx2(scratch, shippedBase, TERRAIN_KTX2.baseColor);
      await encodeKtx2(scratch, shipped.getNormalTexture()!, TERRAIN_KTX2.normal);
      await encodeKtx2(scratch, shipped.getMetallicRoughnessTexture()!, TERRAIN_KTX2.metallicRoughness);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
    resized.createExtension(KHRTextureBasisu).setRequired(true);
    const delivered = (await storeAssetObject(root, { bytes: await io.writeBinary(resized), kind: "scene", mediaType: "model/gltf-binary" })).asset;
    built.push({
      entry, key, asset: delivered, meanColor, sampling, layout: declaration.layout, selfSimilarityTau: tau,
      normal: {
        meanNormalScanned: debiased.before.meanNormal, removedSlope: { import: debiased.removedSlope, pack: packed.removedSlope },
        meanNormal: shippedNormal.meanNormal, meanSlope: shippedNormal.meanSlope,
      },
      provenance: {
        license: "CC0-1.0", authors: sources.sources.find((item: { id: string }) => item.id === maps.diff.sourceId)?.metadata?.author,
        evidenceUrl: `https://polyhaven.com/a/${entry.polyHavenId}`,
        sources: Object.fromEntries(TERRAIN_MAPS.map((map) => [map, { id: maps[map].sourceId, sha256: maps[map].asset.sha256 }])),
        heightPercentiles: { low, high },
      },
    });
  }
  const descriptor = {
    schema: TERRAIN_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y",
    encoding: {
      baseColor: "KTX2; RGB = Poly Haven colour (sRGB); A = round(255 * (0.5 + 0.5 * h)), h = height normalised from its 1st (0) to 99th (1) percentile, clamped",
      metallicRoughness: "KTX2; R = ambient occlusion, G = roughness, B = metal (Poly Haven arm); also the occlusion texture",
      normal: "KTX2; OpenGL (+Y) tangent-space normal; the scan's mean slope removed at import (#951)",
      ktx2: TERRAIN_KTX2,
      meanColor: "mean RGB of the 1024² base-colour texture in linear light, before Basis encoding",
      heightAlpha: "h = 2 × alpha − 1 (alpha 0..1); the sampling weight `height` blends by it",
      normalDebias: `every normal rotated so the mean normal points along +Z, then renormalised: on the 2K scan at import and again on the resized 512² map at pack (removedSlope, the mean normal's slope x / z, y / z before each); the shipped map's mean slope is within ${MEAN_SLOPE_TOLERANCE}`,
      selfSimilarityTau: { ...SELF_SIMILARITY, of: "the 1024² base colour before Basis encoding", doc: "docs/material-sampling.md#self-similarity" },
      layout: "structured layers only: bond voronoi (irregular cobbles) or courses (rows of elements running along rowAxis, u = the image's horizontal axis and the quad's +X, with jointOffset per row); elementsPerTile counts elements along u and v in one repeat and elementMetres is their mean size in metres; lay a courses layer along a street by mapping its rowAxis onto the street's direction",
    },
    sampling: { doc: "docs/material-sampling.md", reader: "render-engine#263" },
    texturePolicy: TERRAIN_TEXTURE_POLICY,
    layers: built.map(({ entry, key, meanColor, sampling, layout, selfSimilarityTau, normal, provenance }) => ({
      key, variant: "default", layer: entry.layer, polyHavenId: entry.polyHavenId, tileMetres: entry.tileMetres, meanColor,
      class: entry.class, sampling, ...(layout ? { layout } : {}), selfSimilarityTau, normal, provenance, ...recipe[entry.layer],
    })),
  };
  const attachment = (await storeAssetObject(root, {
    bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: "descriptor", mediaType: "application/json", metadata: { schema: TERRAIN_DESCRIPTOR_SCHEMA },
  })).asset;
  const bundleDir = path.join(root, "bundle");
  const exported = await exportAssetBundle(root, bundleDir, {
    parameters: {
      profile: GLTF_RESOURCES_BUNDLE_PROFILE,
      assets: built.map(({ key }, index) => ({ key, variant: "default", ...(index === 0 ? { attachments: [{ name: TERRAIN_DESCRIPTOR_ATTACHMENT }] } : {}) })),
    },
    inputs: { assets: built.map(({ asset }) => asset), attachments: [attachment] },
  });
  const tar = path.join(root, TERRAIN_TAR_NAME);
  const pack = Bun.spawnSync(["bun", path.join(ROOT, "scripts/pack-asset-bundle.ts"), bundleDir, tar], { stdout: "pipe", stderr: "pipe" });
  if (pack.exitCode !== 0) throw new Error(`bundle packing failed: ${pack.stderr.toString()}`);
  const tarBytes = await readFile(tar);
  const ref = readAssetBundleTar(tarBytes).find((item) => item.path === ASSET_BUNDLE_REF_FILE);
  if (!ref) throw new Error("packed terrain bundle has no export ref");
  await writeFile(path.join(root, ASSET_BUNDLE_REF_FILE), ref.bytes);
  await writeFile(path.join(root, "lineage.json"), `${JSON.stringify(descriptor, null, 2)}\n`);
  log(`${TERRAIN_TAR_NAME}: ${(tarBytes.byteLength / 1e6).toFixed(1)} MB`);
  return { bundleDir, tar, byteLength: tarBytes.byteLength, descriptor, manifest: exported.manifest, exportRef: JSON.parse(ref.bytes.toString("utf8")) };
}

if (import.meta.main) {
  takeKitTextureMode(process.argv);
  const recipePath = takeKitRecipePath(process.argv);
  const [flag, out, ...extra] = process.argv.slice(2);
  if (flag !== "--out" || !out || extra.length) {
    throw new Error("Usage: bun scripts/build-greyhaven-terrain.ts [--textures full|half] --out <directory> [--recipe <JSON>]");
  }
  const recipe = recipePath ? parseTerrainRecipe(JSON.parse(await readFile(recipePath, "utf8"))) : undefined;
  const built = await buildGreyhavenTerrain(out, console.error, recipe);
  console.log(JSON.stringify({ tar: built.tar, byteLength: built.byteLength, exportRef: built.exportRef }, null, 2));
}
