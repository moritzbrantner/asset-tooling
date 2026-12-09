// The surface-detail release (#1007, docs/surface-detail.md): eight seamless tiling detail normal maps (stone coursed
// and rough, bark broadleaf and conifer, ground soil-litter and gravel, plaster, wood planks) generated from procedural
// height fields (src/surface-detail.ts), each a swatch entry whose normal map is the detail map, KTX2 UASTC with wrapped
// mips, and a descriptor with every map's tile size and recommended strength. It needs `ktx` (ASSET_TOOLING_KTX or
// PATH), no Blender, LFS or network.
//
//   bun scripts/build-surface-detail.ts [--textures full|half] --out <directory>
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { Document, NodeIO, TextureInfo, type Texture } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { ktxArguments } from "./pack-downloads.ts";
import { encodePng } from "./build-procedural-material.ts";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { canonicalJson } from "../src/canonical.js";
import { executeGltfProductionImportOperation } from "../src/gltf-production-operations.js";
import { sha256Bytes } from "../src/hash.js";
import { exportKitBundle, kitTextureTarget, runKitCli, single, withKtx2Cache, type Ktx2Cache } from "../src/kit-bundle.js";
import { TERRAIN_KTX2 } from "../src/ktx2-encodings.js";
import { normalMeanSlope } from "../src/material-sampling.ts";
import type { AssetRef } from "../src/operations.js";
import {
  DETAIL_FADE, DETAIL_MAPS, DETAIL_MAP_SIZE, DETAIL_MAP_TABLE, DETAIL_RMS_SLOPE, SURFACE_DETAIL_GENERATOR, SURFACE_DETAIL_RELEASE, SURFACE_DETAIL_VERSION,
  detailMapKey, generateDetailMap, type DetailMap,
} from "../src/surface-detail.ts";

export const SURFACE_DETAIL_TAR = "surface-detail.tar";
export const SURFACE_DETAIL_DESCRIPTOR_SCHEMA = "surface-detail-descriptor-v1";
export const SURFACE_DETAIL_DESCRIPTOR_ATTACHMENT = "surface-detail-descriptor";
/** The descriptor also ships next to the tar, so a consumer can read it without unpacking. */
export const SURFACE_DETAIL_DESCRIPTOR_FILE = "surface-detail.descriptor.json";
/** Repeats along each side of a swatch, so it shows the seams (there should be none). */
export const SWATCH_TILES = 2;
/** The swatch's flat material: a mid grey (inside every role's lightness band of the style check), rough, so the detail alone shows. */
const SWATCH_GREY = 0.25;

type Json = Record<string, any>;

/**
 * A flat swatch on the XZ plane facing +Y, centred on the origin, `edge` metres a side, TEXCOORD_0 0..SWATCH_TILES (u
 * along +X, v along +Z), tangent +X and a white COLOR_0 (docs/kit-standard.md#known-traps).
 */
function swatchPrimitive(document: Document, edge: number) {
  const buffer = document.getRoot().listBuffers()[0] ?? document.createBuffer();
  const accessor = (type: "VEC2" | "VEC3" | "VEC4" | "SCALAR", array: Float32Array | Uint16Array | Uint8Array) => document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const h = edge / 2, t = SWATCH_TILES;
  return document.createPrimitive()
    .setAttribute("POSITION", accessor("VEC3", new Float32Array([-h, 0, -h, h, 0, -h, h, 0, h, -h, 0, h])))
    .setAttribute("NORMAL", accessor("VEC3", new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0])))
    .setAttribute("TANGENT", accessor("VEC4", new Float32Array([1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1])))
    .setAttribute("TEXCOORD_0", accessor("VEC2", new Float32Array([0, 0, t, 0, t, t, 0, t])))
    .setAttribute("COLOR_0", accessor("VEC4", new Uint8Array(16).fill(255)).setNormalized(true))
    .setIndices(accessor("SCALAR", new Uint16Array([0, 3, 2, 0, 2, 1])));
}

/** One swatch GLB: an opaque grey material named after the map, its normal texture the detail map (PNG), REPEAT. */
export async function swatchGlb(map: DetailMap, normal: Uint8Array, size: number): Promise<Uint8Array> {
  const document = new Document();
  const texture = document.createTexture(`${detailMapKey(map)}.normal`).setImage(encodePng(size, normal, false)).setMimeType("image/png");
  const material = document.createMaterial(map)
    .setBaseColorFactor([SWATCH_GREY, SWATCH_GREY, SWATCH_GREY, 1]).setMetallicFactor(0).setRoughnessFactor(0.85).setAlphaMode("OPAQUE").setDoubleSided(false)
    .setNormalTexture(texture);
  material.getNormalTextureInfo()!.setWrapS(TextureInfo.WrapMode.REPEAT).setWrapT(TextureInfo.WrapMode.REPEAT)
    .setMinFilter(TextureInfo.MinFilter.LINEAR_MIPMAP_LINEAR).setMagFilter(TextureInfo.MagFilter.LINEAR);
  const key = detailMapKey(map);
  const mesh = document.createMesh(key).addPrimitive(swatchPrimitive(document, SWATCH_TILES * DETAIL_MAP_TABLE[map].tileMetres).setMaterial(material));
  document.getRoot().setDefaultScene(document.createScene(key).addChild(document.createNode(key).setMesh(mesh)));
  return new NodeIO().writeBinary(document);
}

/** The normal as KTX2 UASTC with wrapped mips, so the smaller levels still tile under REPEAT. */
async function encodeNormal(cache: Ktx2Cache, texture: Texture) {
  const image = texture.getImage()!;
  const input = path.join(cache.scratch, `${cache.encoded.size}.png`), output = path.join(cache.scratch, `${cache.encoded.size}.ktx2`);
  await writeFile(input, image);
  const [width, height] = texture.getSize()!;
  const target = kitTextureTarget(width, height, TERRAIN_KTX2.normal);
  const resize = target.width !== width || target.height !== height ? target : undefined;
  const run = Bun.spawnSync([process.env.ASSET_TOOLING_KTX ?? "ktx", ...ktxArguments(TERRAIN_KTX2.normal, input, output, resize, { mipmapWrap: "wrap" })], { stdout: "pipe", stderr: "pipe" });
  if (run.exitCode !== 0) throw new Error(`ktx create failed for ${texture.getName()}: ${run.stderr.toString()}`);
  const ktx2 = new Uint8Array(await readFile(output));
  cache.encoded.set(sha256Bytes(image), ktx2);
  texture.setImage(ktx2).setMimeType("image/ktx2");
}

function ktxVersion() {
  const run = Bun.spawnSync([process.env.ASSET_TOOLING_KTX ?? "ktx", "--version"], { stdout: "pipe", stderr: "pipe" });
  if (run.exitCode !== 0) throw new Error("ktx --version failed; set ASSET_TOOLING_KTX or put KTX-Software's ktx on PATH");
  return run.stdout.toString().trim();
}

/** The descriptor's row of one map, from its canonical normal. */
export function mapRow(map: DetailMap, normal: Uint8Array) {
  const row = DETAIL_MAP_TABLE[map];
  const slope = normalMeanSlope(normal);
  if (!slope.pass) throw new Error(`${map}: normal mean slope ${slope.magnitude} exceeds ${slope.tolerance}`);
  return {
    key: detailMapKey(map), map, label: row.label, classes: row.classes, tileMetres: row.tileMetres, strength: row.strength,
    ...(row.grain ? { grain: row.grain } : {}), seed: row.seed, normalMeanSlope: slope.meanSlope, canonicalNormalSha256: sha256Bytes(normal),
  };
}

export async function buildSurfaceDetail({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
  const tool = ktxVersion();
  const assets: { key: string; asset: AssetRef }[] = [];
  const maps: Json[] = [];
  await withKtx2Cache(SURFACE_DETAIL_RELEASE, async (cache) => {
    for (const map of DETAIL_MAPS) {
      const started = performance.now();
      const { normal, size } = generateDetailMap(map);
      log(`${map} ${size}²: generated in ${Math.round(performance.now() - started)} ms`);
      maps.push(mapRow(map, normal));
      const source = (await storeAssetObject(root, { bytes: await swatchGlb(map, normal, size), kind: "scene", mediaType: "model/gltf-binary" })).asset;
      const imported = single(await executeGltfProductionImportOperation(root, { inputs: { source }, parameters: { policy: { allowedValidatorWarnings: [] } } }));
      const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, imported)));
      await encodeNormal(cache, document.getRoot().listMaterials()[0]!.getNormalTexture()!);
      document.createExtension(KHRTextureBasisu).setRequired(true);
      assets.push({ key: detailMapKey(map), asset: (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" })).asset });
    }
  });
  const descriptor = {
    schema: SURFACE_DETAIL_DESCRIPTOR_SCHEMA, release: SURFACE_DETAIL_RELEASE, units: "metre", up: "+Y",
    generator: { name: SURFACE_DETAIL_GENERATOR, version: SURFACE_DETAIL_VERSION },
    size: DETAIL_MAP_SIZE, rmsSlope: DETAIL_RMS_SLOPE, fade: { start: DETAIL_FADE.start, end: DETAIL_FADE.end },
    swatch: { plane: "XZ, facing +Y, centred on the origin", tiles: SWATCH_TILES, uv: "TEXCOORD_0 runs 0..tiles across the swatch; one repeat covers tileMetres metres" },
    usage: {
      texture: "each entry's material normalTexture is the detail map: render-engine DetailNormal::texture, three-lighting detailNormal.texture",
      uvScale: "repeats per unit of the material's TEXCOORD_0 = the material's metres per UV unit / tileMetres; kits that use a map give it in their descriptor's surfaceDetail",
      strength: "recommended for the map's material classes (render-engine DetailNormal::strength); 1 is the map as authored, rmsSlope",
      fade: "render-engine DetailNormal fade_start / fade_end in metres",
    },
    encoding: {
      normal: `KTX2 UASTC (linear), OpenGL (+Y) tangent-space normal, ${DETAIL_MAP_SIZE} px, wrapped mips`, tool,
      canonicalNormalSha256: "SHA-256 of the generator's RGBA8 normal before encoding, independent of the machine and the ktx version",
    },
    maps,
  };
  const attachment = (await storeAssetObject(root, {
    bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: "descriptor", mediaType: "application/json", metadata: { schema: SURFACE_DETAIL_DESCRIPTOR_SCHEMA },
  })).asset;
  const exported = await exportKitBundle(root, {
    tarName: SURFACE_DETAIL_TAR, log,
    invocation: {
      parameters: {
        profile: GLTF_RESOURCES_BUNDLE_PROFILE,
        assets: assets.map(({ key }, index) => ({ key, variant: "default", ...(index === 0 ? { attachments: [{ name: SURFACE_DETAIL_DESCRIPTOR_ATTACHMENT }] } : {}) })),
      },
      inputs: { assets: assets.map(({ asset }) => asset), attachments: [attachment] },
    },
  });
  await writeFile(path.join(root, SURFACE_DETAIL_DESCRIPTOR_FILE), `${JSON.stringify(descriptor, null, 2)}\n`);
  log(`${SURFACE_DETAIL_TAR}: ${(exported.tarByteLength / 1e6).toFixed(2)} MB`);
  return { ...exported, descriptor, lineage: { release: SURFACE_DETAIL_RELEASE, generator: descriptor.generator, ktx: tool, maps: [...DETAIL_MAPS] } };
}

if (import.meta.main) {
  await runKitCli("scripts/build-surface-detail.ts", SURFACE_DETAIL_RELEASE, buildSurfaceDetail, { summary: (result) => ({ maps: result.descriptor.maps.length }) });
}
