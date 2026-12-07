// The procedural-materials kit (#866, docs/procedural-materials-kit.md): thirteen opaque PBR materials from #860's seeded
// generators (src/procedural-materials.ts), each a flat swatch at 2048 and 1024 px, for render-engine#210's material
// showcase and benchmark. It reads only the shipped presets, needs no Blender, LFS or network, and encodes every map
// to KTX2 (KTX-Software's `ktx`, ASSET_TOOLING_KTX or PATH) with wrapped mips, so the smaller levels still tile.
//
//   bun scripts/build-procedural-materials.ts [--textures full|half] --out <directory>
import path from "node:path";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Document, NodeIO, TextureInfo, type Texture } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { ktx2Size, ktxArguments, type TextureEncoding } from "./pack-downloads.ts";
import { encodePng } from "./build-procedural-material.ts";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { canonicalJson } from "../src/canonical.js";
import { executeGltfProductionImportOperation } from "../src/gltf-production-operations.js";
import { sha256Bytes } from "../src/hash.js";
import { exportKitBundle, kitTextureTarget, runKitCli, single, withKtx2Cache, type Ktx2Cache } from "../src/kit-bundle.js";
import { KTX2_MAX_EDGE, TERRAIN_KTX2 } from "../src/ktx2-encodings.js";
import {
  PROCEDURAL_MATERIALS_GENERATOR, PROCEDURAL_MATERIALS_VERSION, generateMaterial, normalizeMaterialPreset,
  type MaterialMaps, type MaterialPreset, type MaterialSize,
} from "../src/procedural-materials.ts";
import type { AssetRef } from "../src/operations.js";
import {
  MEAN_SLOPE_TOLERANCE, SELF_SIMILARITY, checkMaterialDeclaration, heightAlpha, normalMeanSlope, presetDeclaration, selfSimilarity, withHeightAlpha,
  type MaterialDeclarationOverride,
} from "../src/material-sampling.ts";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const PRESET_DIRECTORY = path.join(ROOT, "examples", "procedural-materials", "presets");

export const PROCEDURAL_MATERIALS_RELEASE = "procedural-materials";
export const PROCEDURAL_MATERIALS_TAR = "procedural-materials.tar";
export const PROCEDURAL_MATERIALS_DESCRIPTOR_SCHEMA = "procedural-materials-kit-descriptor-v1";
export const PROCEDURAL_MATERIALS_DESCRIPTOR_ATTACHMENT = "procedural-materials-descriptor";
/** The descriptor also ships next to the tar, as the effect releases do, so a consumer can read it without unpacking. */
export const PROCEDURAL_MATERIALS_DESCRIPTOR_FILE = "procedural-materials.descriptor.json";
/** The fixed preset set (examples/procedural-materials/presets/<id>.json): stone, wood, cloth and, since #952, ground, all opaque. */
export const KIT_PRESETS = [
  "stone.rock", "stone.cobble", "wood.bark.oak", "wood.planks.oak", "cloth.linen", "cloth.wool",
  "ground.grass", "ground.dirt", "ground.mud", "ground.moss", "ground.sand", "ground.sand.rippled", "ground.snow",
] as const;
/**
 * Owner overrides of each material's class, sampling or layout (#951, docs/material-sampling.md). A material without
 * one takes its pattern's class (`presetMaterialClass`: rock and every ground but rippled sand stochastic; bark and
 * rippled sand directional; cobble and planks structured; linen and wool periodic weaves) with that class's defaults,
 * weighted by the height in alpha.
 */
export const KIT_SAMPLING_OVERRIDES: Partial<Record<(typeof KIT_PRESETS)[number], MaterialDeclarationOverride>> = {};
export const kitDeclaration = (preset: MaterialPreset) =>
  presetDeclaration(preset, { heightAlpha: true, override: KIT_SAMPLING_OVERRIDES[preset.id as (typeof KIT_PRESETS)[number]] });
export type KitVariant = { variant: string; size: MaterialSize; normalSize: MaterialSize };
/**
 * The texture sizes, by variant. `default` is 2048 px base colour and ORM with the 1024 px normal the repository's
 * UASTC cap allows (#681, KTX2_MAX_EDGE). `2048-normal` is the same with a 2048 px normal: a deliberate exception to
 * #681 for this kit, so render-engine#210 can measure what full-size normals cost and show (owner decision on #866).
 * `1024` is everything at 1024 px. Variants share every identical map, so the bundle stores each once.
 */
export const KIT_VARIANTS: readonly KitVariant[] = [
  { variant: "default", size: 2048, normalSize: 1024 },
  { variant: "2048-normal", size: 2048, normalSize: 2048 },
  { variant: "1024", size: 1024, normalSize: 1024 },
];
/** Every size the kit generates a preset at. */
export const KIT_SIZES: readonly MaterialSize[] = [...new Set(KIT_VARIANTS.flatMap(({ size, normalSize }) => [size, normalSize]))].sort((a, b) => a - b);
/** Texture repeats along each side of a swatch, so the swatch shows the tile's seams (there should be none). */
export const SWATCH_TILES = 2;
/** The shipped maps and their KTX2 encodings (src/ktx2-encodings.ts): colour and ORM ETC1S, the normal UASTC. */
export const KIT_MAPS = { baseColor: TERRAIN_KTX2.baseColor, normal: TERRAIN_KTX2.normal, orm: TERRAIN_KTX2.metallicRoughness } as const;
export type KitMap = keyof typeof KIT_MAPS;
export const kitKey = (presetId: string) => `procedural.${presetId}`;
/**
 * The generator the descriptor and lineage name: its name and PROCEDURAL_MATERIALS_VERSION, without a hash of
 * src/procedural-materials.ts. The descriptor already pins each shipped map's canonical RGBA8 SHA-256, so a generator
 * edit that moves no pixel of these presets, such as a new family (#870), leaves the release unchanged (#874).
 */
export const KIT_GENERATOR = { name: PROCEDURAL_MATERIALS_GENERATOR, version: PROCEDURAL_MATERIALS_VERSION } as const;

type Json = Record<string, any>;

/** A shipped preset of the kit, normalized at `size`. */
export async function kitPreset(id: string, size: MaterialSize): Promise<MaterialPreset> {
  const raw = JSON.parse(await readFile(path.join(PRESET_DIRECTORY, `${id}.json`), "utf8"));
  return normalizeMaterialPreset({ ...raw, size });
}

export type KitMaps = Record<KitMap, { size: number; rgba: Uint8Array }>;

/**
 * The shipped maps of one generated size: base colour (with height in alpha, #951), normal and ORM, all at
 * `generated.size`. Alpha is `heightAlpha` (src/material-sampling.ts), as greyhaven-terrain ships it; the material
 * stays OPAQUE, so a renderer that doesn't blend by height ignores it.
 */
export function kitMaps(generated: MaterialMaps): KitMaps {
  const size = generated.size;
  return { baseColor: { size, rgba: withHeightAlpha(generated.baseColor, generated.height).pixels }, normal: { size, rgba: generated.normal }, orm: { size, rgba: generated.orm } };
}

/**
 * The canonical RGBA8 maps a variant ships, from the preset generated at each size: base colour and ORM at the
 * variant's size, the normal at its `normalSize`. The generator takes slopes per tile, so a normal generated at 1024
 * has the same relief as at 2048, only less detail.
 */
export function variantMaps(bySize: ReadonlyMap<number, MaterialMaps>, { variant, size, normalSize }: KitVariant): KitMaps {
  const colour = bySize.get(size), normal = bySize.get(normalSize);
  if (!colour || !normal) throw new Error(`variant ${variant} needs the preset generated at ${size} and ${normalSize} px`);
  const maps = kitMaps(colour);
  return { ...maps, normal: kitMaps(normal).normal };
}

/**
 * A flat swatch on the XZ plane facing +Y, centred on the origin, `edge` metres a side, with TEXCOORD_0 0..SWATCH_TILES
 * (u along +X, v along +Z), tangent +X, a white COLOR_0 (docs/kit-standard.md#known-traps), wound counter-clockwise from +Y.
 */
export function swatchPrimitive(document: Document, edge: number) {
  const buffer = document.getRoot().listBuffers()[0] ?? document.createBuffer();
  const accessor = (type: "VEC2" | "VEC3" | "VEC4" | "SCALAR", array: Float32Array | Uint16Array | Uint8Array) =>
    document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const h = edge / 2, t = SWATCH_TILES;
  return document.createPrimitive()
    .setAttribute("POSITION", accessor("VEC3", new Float32Array([-h, 0, -h, h, 0, -h, h, 0, h, -h, 0, h])))
    .setAttribute("NORMAL", accessor("VEC3", new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0])))
    .setAttribute("TANGENT", accessor("VEC4", new Float32Array([1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1])))
    .setAttribute("TEXCOORD_0", accessor("VEC2", new Float32Array([0, 0, t, 0, t, t, 0, t])))
    .setAttribute("COLOR_0", accessor("VEC4", new Uint8Array(16).fill(255)).setNormalized(true))
    .setIndices(accessor("SCALAR", new Uint16Array([0, 3, 2, 0, 2, 1])));
}

/** One swatch GLB with PNG maps: an opaque metallic-roughness material named after the preset, every map REPEAT. */
export async function swatchGlb(preset: MaterialPreset, maps: Record<KitMap, { rgba: Uint8Array; size: number }>): Promise<Uint8Array> {
  const document = new Document();
  const png = (map: KitMap, srgb: boolean, alpha = false) => document.createTexture(`${preset.id}.${map}`)
    .setImage(encodePng(maps[map].size, maps[map].rgba, srgb, alpha)).setMimeType("image/png");
  const material = document.createMaterial(preset.id)
    .setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(1).setRoughnessFactor(1).setAlphaMode("OPAQUE").setDoubleSided(false)
    .setBaseColorTexture(png("baseColor", true, true))
    .setNormalTexture(png("normal", false))
    .setMetallicRoughnessTexture(png("orm", false));
  for (const info of [material.getBaseColorTextureInfo(), material.getNormalTextureInfo(), material.getMetallicRoughnessTextureInfo()]) {
    info!.setWrapS(TextureInfo.WrapMode.REPEAT).setWrapT(TextureInfo.WrapMode.REPEAT)
      .setMinFilter(TextureInfo.MinFilter.LINEAR_MIPMAP_LINEAR).setMagFilter(TextureInfo.MagFilter.LINEAR);
  }
  const key = kitKey(preset.id);
  const mesh = document.createMesh(key).addPrimitive(swatchPrimitive(document, SWATCH_TILES * preset.metresPerTile).setMaterial(material));
  document.getRoot().setDefaultScene(document.createScene(key).addChild(document.createNode(key).setMesh(mesh)));
  return new NodeIO().writeBinary(document);
}

/**
 * Encode one texture to KTX2 with wrapped mips, once per distinct image and encoding across the kit. `uncapped` skips
 * the KTX2_MAX_EDGE cap (the `2048-normal` variant's normal); `--textures half` still halves it.
 */
async function encodeKtx2(cache: Ktx2Cache, texture: Texture, encoding: TextureEncoding, uncapped = false) {
  const image = texture.getImage()!;
  const key = `${sha256Bytes(image)}:${encoding}:${uncapped}`;
  let ktx2 = cache.encoded.get(key);
  if (!ktx2) {
    const input = path.join(cache.scratch, `${cache.encoded.size}.png`), output = path.join(cache.scratch, `${cache.encoded.size}.ktx2`);
    await writeFile(input, image);
    const [width, height] = texture.getSize()!;
    const target = kitTextureTarget(width, height, uncapped ? undefined : encoding);
    const resize = target.width !== width || target.height !== height ? target : undefined;
    const run = Bun.spawnSync([process.env.ASSET_TOOLING_KTX ?? "ktx", ...ktxArguments(encoding, input, output, resize, { mipmapWrap: "wrap" })], { stdout: "pipe", stderr: "pipe" });
    if (run.exitCode !== 0) throw new Error(`ktx create failed for ${texture.getName()}: ${run.stderr.toString()}`);
    ktx2 = new Uint8Array(await readFile(output));
    cache.encoded.set(key, ktx2);
  }
  texture.setImage(ktx2).setMimeType("image/ktx2");
}

/**
 * What one variant costs on its own, across all its materials: the bytes of its entries' distinct files and the GPU
 * memory of their textures, estimated as scripts/report-kit-costs.ts does (a third more than the base level for mips,
 * one byte per texel once Basis transcodes). The whole bundle shares maps between variants, so it costs less than the sum.
 */
export async function variantCosts(bundleDir: string): Promise<Record<string, { downloadBytes: number; textureMemoryBytes: number; textures: number }>> {
  const manifest = JSON.parse(await readFile(path.join(bundleDir, "manifest.json"), "utf8")) as { assets: { variant: string; path: string; resources?: { path: string; mediaType?: string }[] }[] };
  const out: Record<string, { downloadBytes: number; textureMemoryBytes: number; textures: number }> = {};
  for (const { variant } of KIT_VARIANTS) {
    const files = new Set<string>(), textures = new Set<string>();
    for (const asset of manifest.assets.filter((entry) => entry.variant === variant)) {
      files.add(asset.path);
      for (const resource of asset.resources ?? []) { files.add(resource.path); if (resource.mediaType === "image/ktx2") textures.add(resource.path); }
    }
    let downloadBytes = 0, textureMemoryBytes = 0;
    for (const file of files) downloadBytes += (await stat(path.join(bundleDir, file))).size;
    for (const file of textures) {
      const { width, height } = ktx2Size(new Uint8Array(await readFile(path.join(bundleDir, file))));
      textureMemoryBytes += Math.round((width * height * 4) / 3);
    }
    out[variant] = { downloadBytes, textureMemoryBytes, textures: textures.size };
  }
  return out;
}

function ktxVersion() {
  const run = Bun.spawnSync([process.env.ASSET_TOOLING_KTX ?? "ktx", "--version"], { stdout: "pipe", stderr: "pipe" });
  if (run.exitCode !== 0) throw new Error("ktx --version failed; set ASSET_TOOLING_KTX or put KTX-Software's ktx on PATH");
  return run.stdout.toString().trim();
}

export async function buildProceduralMaterials({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
  const tool = ktxVersion();
  const assets: { key: string; variant: string; asset: AssetRef }[] = [];
  const materials: Json[] = [];
  await withKtx2Cache(PROCEDURAL_MATERIALS_RELEASE, async (cache) => {
    for (const id of KIT_PRESETS) {
      const variants: Json = {};
      const bySize = new Map<number, MaterialMaps>();
      const presets = new Map<number, MaterialPreset>();
      for (const size of KIT_SIZES) {
        const started = performance.now();
        presets.set(size, await kitPreset(id, size));
        bySize.set(size, generateMaterial(presets.get(size)!));
        log(`${id} ${size}²: generated in ${Math.round(performance.now() - started)} ms`);
      }
      const preset = presets.get(KIT_SIZES[0]!)!;
      // #951: generated normals are periodic, so their mean slope must already be ≈0; the declaration must hold; τ is
      // measured on the smallest base colour (its analysis size is 128 px per repeat either way).
      const meanSlope: Json = {}, heightPercentiles: Json = {};
      for (const size of KIT_SIZES) {
        const slope = normalMeanSlope(bySize.get(size)!.normal);
        if (!slope.pass) throw new Error(`${id} ${size}²: normal mean slope ${slope.magnitude} exceeds ${MEAN_SLOPE_TOLERANCE}`);
        meanSlope[size] = slope.meanSlope;
        const { low, high } = heightAlpha(bySize.get(size)!.height);
        heightPercentiles[size] = { low, high };
      }
      const declaration = kitDeclaration(preset);
      const declared = checkMaterialDeclaration(declaration);
      if (!declared.pass) throw new Error(`${id}: ${declared.problems.join("; ")}`);
      const selfSimilarityTau = selfSimilarity(bySize.get(KIT_SIZES[0]!)!.baseColor, KIT_SIZES[0]!).tau;
      for (const kitVariant of KIT_VARIANTS) {
        const { variant, size, normalSize } = kitVariant;
        const maps = variantMaps(bySize, kitVariant);
        const source = (await storeAssetObject(root, { bytes: await swatchGlb(preset, maps), kind: "scene", mediaType: "model/gltf-binary" })).asset;
        const imported = single(await executeGltfProductionImportOperation(root, { inputs: { source }, parameters: { policy: { allowedValidatorWarnings: [] } } }));
        const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, imported)));
        const material = document.getRoot().listMaterials()[0]!;
        await encodeKtx2(cache, material.getBaseColorTexture()!, KIT_MAPS.baseColor);
        await encodeKtx2(cache, material.getNormalTexture()!, KIT_MAPS.normal, normalSize > KTX2_MAX_EDGE.uastc);
        await encodeKtx2(cache, material.getMetallicRoughnessTexture()!, KIT_MAPS.orm);
        document.createExtension(KHRTextureBasisu).setRequired(true);
        const delivered = (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" })).asset;
        assets.push({ key: kitKey(id), variant, asset: delivered });
        variants[variant] = {
          size, normalSize,
          canonicalRgba8Sha256: Object.fromEntries((Object.keys(KIT_MAPS) as KitMap[]).map((map) => [map, sha256Bytes(maps[map].rgba)])),
        };
      }
      const { size: _size, ...identity } = preset;
      materials.push({
        key: kitKey(id), material: id, family: preset.family, label: preset.label, metresPerTile: preset.metresPerTile,
        swatchMetres: SWATCH_TILES * preset.metresPerTile, preset: identity, presetSha256: sha256Bytes(canonicalJson(identity)),
        ...declaration, selfSimilarityTau, normalMeanSlope: meanSlope, heightPercentiles,
        variants: Object.fromEntries(KIT_VARIANTS.map(({ variant }) => [variant, variants[variant]])),
      });
    }
  });
  const descriptor = {
    schema: PROCEDURAL_MATERIALS_DESCRIPTOR_SCHEMA, release: PROCEDURAL_MATERIALS_RELEASE, units: "metre", up: "+Y",
    generator: KIT_GENERATOR,
    swatch: {
      plane: "XZ, facing +Y, centred on the origin", tiles: SWATCH_TILES,
      uv: "TEXCOORD_0 runs 0..tiles across the swatch; one texture repeat covers metresPerTile metres",
    },
    variants: KIT_VARIANTS,
    sampling: { doc: "docs/material-sampling.md", reader: "render-engine#263" },
    encoding: {
      baseColor: "KTX2; RGB = sRGB colour; A = round(255 * (0.5 + 0.5 * h)), h = the generator's height normalised from its 1st (0) to 99th (1) percentile (heightPercentiles, per size), clamped, as greyhaven-terrain; the material is OPAQUE",
      heightAlpha: "h = 2 × alpha − 1 (alpha 0..1); the sampling weight `height` blends by it",
      normalMeanSlope: `mean tangent-space slope (x / z, y / z) of the generated normal per size; periodic, so within ${MEAN_SLOPE_TOLERANCE} (the build fails otherwise)`,
      selfSimilarityTau: { ...SELF_SIMILARITY, of: `the ${KIT_SIZES[0]}² base colour`, doc: "docs/material-sampling.md#self-similarity" },
      normal: "KTX2; OpenGL (+Y) tangent-space normal, at the variant's normalSize (1024 px except in 2048-normal, an exception to #681)",
      metallicRoughness: "KTX2; glTF ORM layout: R = 1 (no occlusion), G = roughness, B = metallic; metallicFactor and roughnessFactor are 1",
      ktx2: KIT_MAPS, mipmapWrap: "wrap", tool,
      canonicalRgba8Sha256: "SHA-256 of the generator's RGBA8 map before encoding, independent of the machine and the ktx version",
    },
    materials,
  };
  const attachment = (await storeAssetObject(root, {
    bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: "descriptor", mediaType: "application/json", metadata: { schema: PROCEDURAL_MATERIALS_DESCRIPTOR_SCHEMA },
  })).asset;
  const exported = await exportKitBundle(root, {
    tarName: PROCEDURAL_MATERIALS_TAR, log,
    invocation: {
      parameters: {
        profile: GLTF_RESOURCES_BUNDLE_PROFILE,
        // The descriptor rides on the first material's default entry, where a consumer reading `default.gltf` finds it.
        assets: assets.map(({ key, variant }) => ({
          key, variant, ...(key === kitKey(KIT_PRESETS[0]) && variant === "default" ? { attachments: [{ name: PROCEDURAL_MATERIALS_DESCRIPTOR_ATTACHMENT }] } : {}),
        })),
      },
      inputs: { assets: assets.map(({ asset }) => asset), attachments: [attachment] },
    },
  });
  await writeFile(path.join(root, PROCEDURAL_MATERIALS_DESCRIPTOR_FILE), `${JSON.stringify(descriptor, null, 2)}\n`);
  log(`${PROCEDURAL_MATERIALS_TAR}: ${(exported.tarByteLength / 1e6).toFixed(1)} MB`);
  return { ...exported, descriptor, variantCosts: await variantCosts(exported.bundleDir), lineage: { release: PROCEDURAL_MATERIALS_RELEASE, generator: descriptor.generator, ktx: tool, presets: [...KIT_PRESETS] } };
}

if (import.meta.main) {
  await runKitCli("scripts/build-procedural-materials.ts", PROCEDURAL_MATERIALS_RELEASE, buildProceduralMaterials, {
    summary: (result) => ({ materials: result.descriptor.materials.length, variantCosts: result.variantCosts }),
  });
}
