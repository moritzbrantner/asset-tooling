// Build the crag kit (#480, docs/crag-kit.md) from the scripted Blender recipe adapters/blender/crag.py:
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-crag-kit.ts --out <directory>
// Rock-face slabs, edge corners, top caps and a macro-variation texture that dress Greyhaven's box-shaped crags and
// cliffs (mmorpg highlands::CRAGS, the Redbrand Hollow), sheer and climbable. Each part and level of detail is one
// external.blender.script@1 run, imported through scene.import.gltf@2; scene.textures.resize.gltf@1 brings the CC0
// Poly Haven rock_face_03 maps to the greyhaven-terrain sizes and every texture ships as KTX2 encoded exactly as the
// terrain's (encodeKtx2, TERRAIN_KTX2). Every module shares the same three textures, so the bundle stores them once.
// The crag-kit-descriptor-v1 attachment carries each module's climbing surface, box collision proxies and LOD chain
// (the greyhaven-nature #449 format), the layout rule and the macro texture's use.
// <directory> becomes the object-store root; the bundle is exported to <directory>/bundle and packed to
// <directory>/crag.kit.tar.
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { NodeIO, type Document, type Texture } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { blenderScriptSpec, type BlenderSpecInput } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { createAssetCatalog } from "../src/catalog.js";
import { importAssetCatalogStorageSource } from "../src/catalog-storage.js";
import { executeGltfTextureResizeOperation } from "../src/gltf-texture-resize-operations.js";
import { sha256Bytes } from "../src/hash.js";
import { buildKitPart, documentBounds, exportKitBundle, ktx2Assets, round, runKitCli, single, triangles, type KitPart } from "../src/kit-bundle.js";
import { checkLodChain, checkLodChainDocuments, KIT_LOD_POLICY, lodChain as policyLodChain } from "../src/kit-lod-policy.js";
import { measureLodSilhouettes } from "../src/kit-lod-silhouette.js";
import { HIGH_TO_LOW_REVIEW_ENV, highToLowTriptych, markHighToLow } from "../src/high-to-low.js";
import {
  bakeLodLevels, blit, decodePng, encodePng, LOD_BAKE_MARGIN, LOD_BAKE_RECIPE, LOD_BAKE_REVIEW_ENV, LOD_BAKE_RULE, LOD_BAKE_SAMPLES, lodBakedVariant,
  storeLodBaked, writeLodBakeReview, type LodBakeJob,
} from "../src/lod-bake.js";
import type { AssetRef } from "../src/operations.js";
import { GREYHAVEN_MOSS, kitSurfaceDetail, writeVertexMasks, type KitSurfaceDetailSpec } from "../src/surface-detail.ts";
import { ROCK_MOSS_MASK, ROCK_SCAN_RECIPE, scanSources, sourceFile, withLightingAttributes } from "./baked-rock-kit.ts";
import { TERRAIN_KTX2, TERRAIN_TEXTURE_POLICY, encodeKtx2 } from "./build-greyhaven-terrain.ts";
import type { TextureEncoding } from "./pack-downloads.ts";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const CRAG_RELEASE = "crag-kit";
export const CRAG_TAR_NAME = "crag.kit.tar";
export const CRAG_KEY_PREFIX = "crag.kit";
/** The terrain's texture sizes, but normal maps at 1024 px: the faces are climbed, so seen from a metre or two (#681). */
export const CRAG_TEXTURE_POLICY = { ...TERRAIN_TEXTURE_POLICY, maxEdgeBySlot: { ...TERRAIN_TEXTURE_POLICY.maxEdgeBySlot, normal: 1024 } } as const;
export const CRAG_DESCRIPTOR_SCHEMA = "crag-kit-descriptor-v1";
export const CRAG_DESCRIPTOR_ATTACHMENT = "crag-descriptor";
export const CRAG_FACES = { sheer: ["face-sheer-1", "face-sheer-2", "face-sheer-3"], climb: ["face-climb-1", "face-climb-2", "face-climb-3"] } as const;
export const CRAG_CORNERS = { sheer: ["corner-sheer-1", "corner-sheer-2"], climb: ["corner-climb-1", "corner-climb-2"] } as const;
export const CRAG_CAPS = ["cap-1", "cap-2"] as const;
export const CRAG_MODULES = [...CRAG_FACES.sheer, ...CRAG_FACES.climb, ...CRAG_CORNERS.sheer, ...CRAG_CORNERS.climb, ...CRAG_CAPS, "cap-corner"] as const;
export const CRAG_MACRO = "rock-macro";
export const CRAG_PARTS = [...CRAG_MODULES, CRAG_MACRO] as const;
export type CragModule = (typeof CRAG_MODULES)[number];
export type CragPart = (typeof CRAG_PARTS)[number];
export type CragFamily = "sheer" | "climb";
export const cragKey = (part: CragPart) => `${CRAG_KEY_PREFIX}.${part}`;
/** The cell every face, corner and cap module covers, in metres. */
export const CRAG_PITCH = 3;
/** The CC0 Poly Haven scans: rock_face_03 (Greyhaven's terrain rock layer) and the two scans that tint it. */
export const CRAG_SOURCES = {
  diff: "poly-haven.rock-face-03-diff-2k-jpg",
  normal: "poly-haven.rock-face-03-nor-gl-2k-jpg",
  arm: "poly-haven.rock-face-03-arm-2k-jpg",
  boulder: "poly-haven.rock-boulder-dry-diff-2k-jpg",
  moss: "poly-haven.mossy-rock-diff-2k-jpg",
} as const;
const INPUT_FILES = { diff: "diff.jpg", normal: "normal.jpg", arm: "arm.jpg", boulder: "boulder.jpg", moss: "moss.jpg" } as const;
/** The macro texture covers this many world metres per repeat. */
export const CRAG_MACRO_METRES = 32;

/**
 * Levels of detail, in the same frame: LOD0 is variant `default` and `lod1` comes from the recipe on a coarser grid; a
 * face, corner and cap's `lod2` and `lod3` are LOD0 collapsed by nature_lod.py's `decimate` to `CRAG_DECIMATED_LEVELS`
 * of its triangles (#1000; a coarser grid loses the outline the kit LOD policy measures); the cap-corner's `lod2` is
 * the recipe's, and its 64 triangles end its chain; the macro texture has only `default`.
 */
export const CRAG_LOD_VARIANTS = ["lod1", "lod2", "lod3"] as const;
export const CRAG_DECIMATED_LEVELS = { lod2: 0.075, lod3: 0.03 } as const;
/** The levels crag.py builds of a part. */
export const cragRecipeLevels = (part: CragPart) => (part === CRAG_MACRO ? [0] : part === "cap-corner" ? [0, 1, 2] : [0, 1]) as (0 | 1 | 2)[];
/** A part's bundle variants. */
export const cragVariants = (part: CragPart) => part === CRAG_MACRO ? ["default"] : part === "cap-corner" ? ["default", "lod1", "lod2"] : ["default", "lod1", "lod2", "lod3"];
export const CRAG_LOD_METRIC = "projected-bounding-sphere-height-fraction";
export const CRAG_LOD_REFERENCE_FOV_Y = 60;
/** Where LOD0 and lod1 end, in metres at the reference FOV, for every module. */
export const CRAG_LOD_DISTANCES = [60, 180] as const;
/** The kit LOD policy's chain (#960, #1000): where LOD0, lod1 and lod2 end, in metres at the reference FOV. */
export const CRAG_LOD_CHAIN_DISTANCES = [60, 180, 400] as const;
/** The outcrops' lod2 ends sooner, as the limestone rocks': their lod3 thins the rubble round the foot, and keeps 0.9 of the silhouette from 300 m. */
export const CRAG_OUTCROP_LOD_CHAIN_DISTANCES = [60, 180, 300] as const;
const LEVEL_NAMES = ["lod0", "lod1", "lod2", "lod3"] as const;
/**
 * Full detail baked onto the far levels (#1024, docs/levels-of-detail.md#baked-levels): every module's and outcrop's lod2
 * and lod3 also ship as `lod2.baked` and `lod3.baked`, all on the `crag-baked` page: the modules' from LOD0, the recipe's
 * finest, with its ambient occlusion; the outcrops' from their scans, as LOD0 is. The outcrops stand up to 14 m and
 * switch at fixed distances, so their maps are larger: where their lod2 starts they are 50 to 170 px tall.
 */
export const CRAG_LOD_BAKE = { material: "crag-baked", modules: { lod2: 128, lod3: 64 }, outcrops: { lod2: 256, lod3: 128 } } as const;

/**
 * Freestanding outcrops: CC0 Poly Haven scans stacked in courses (crag.py's `outcrop_source`, adapters/blender/rock_scan.py,
 * #1139), with maps baked as cliff_outcrop.py bakes its own, blending into the terrain's scans at the foot.
 */
export const CRAG_OUTCROPS = ["buttress-1", "buttress-2", "spire", "talus-1", "talus-2"] as const;
export type CragOutcrop = (typeof CRAG_OUTCROPS)[number];
export const cragOutcropKey = (part: CragOutcrop) => `${CRAG_KEY_PREFIX}.outcrop-${part}`;
/** The outcrops' scans, as crag.py's `OUTCROP_SCANS`: the limestone rocks' slabs and block. */
export const CRAG_OUTCROP_SCANS = { rock_moss_set_01: "rough", rock_moss_set_02: "rough", namaqualand_boulder_03: "arm" } as const;
export const CRAG_OUTCROP_SOURCES: Record<string, string> = {
  rockColour: "poly-haven.rock-face-03-diff-2k-jpg",
  rockHeight: "poly-haven.rock-face-03-disp-2k-jpg",
  grassColour: "poly-haven.forrest-ground-01-diff-2k-jpg",
  gravelColour: "poly-haven.rocks-ground-02-diff-2k-jpg",
  mossColour: "poly-haven.mossy-rock-diff-2k-jpg",
  ...scanSources(CRAG_OUTCROP_SCANS),
};
/**
 * Moss is render-engine's material moss (worldgen#212): the outcrops' materials take the rock moss mask in COLOR_0's alpha and
 * the descriptor's `surfaceDetail` fields (#1139), as the limestone rocks do. The modules keep their own COLOR_0.
 */
export const CRAG_OUTCROP_SURFACE_DETAIL: KitSurfaceDetailSpec = {
  seed: "crag-outcrops",
  materials: Object.fromEntries(["outcrop-rock", "outcrop-rock-object"].map((material) => [material, { map: "stone-rough", moss: { fields: GREYHAVEN_MOSS, mask: ROCK_MOSS_MASK } }])),
};
/**
 * High to low (#1038, docs/high-to-low.md#the-crag-outcrops): each outcrop's scans are baked again in object space onto
 * LOD0's own UVs (crag.py's outcrop bake at lod 0, channel "keep", through lod_bake.py), packed on the atlas's places.
 * LOD0 and lod1 (a collapse that keeps LOD0's UVs, which an object-space map needs no tangents for) ship beside
 * themselves as `default.baked` and `lod1.baked` on `outcrop-rock-object`: outcrop-rock's colour and roughness with that
 * normal map. mmorpg reads every normal map in tangent space, so the tangent-space levels stay as they are.
 */
export const CRAG_OUTCROP_OBJECT = { material: "outcrop-rock-object", variants: ["default", "lod1"] } as const;
/** nature_lod.py's rock levels (lod1 to lod3): the collapse keeps the baked UVs, so every level shares LOD0's maps. */
const CRAG_OUTCROP_LOD_RATIOS = [0.48, 0.235, 0.115] as const;
/** cliff_outcrop.py exports no tangents: the normal map uses the generated tangent space, as the nature rocks do. */
const OUTCROP_VALIDATOR_WARNINGS = ["MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"];

/**
 * One outcrop: crag.py stacks the CC0 scans in courses (`outcrop_source`, rock_scan.py, #1139) and bakes them as cliff_outcrop.py
 * bakes its own, with the game mesh at the rock budget (crag.py's `OUTCROP_TRIANGLES`, #1000), keeping the rubble round the foot
 * (limestone_rocks.py's `kept_stones_mesh`); the collision mesh is the scans' body, remeshed and decimated.
 */
export function createCragOutcropAssetSpec({ part, scriptSha256, outcropSha256, limestoneSha256, scanSha256, inputSha256, blenderVersion }: {
  part: CragOutcrop; scriptSha256: string; outcropSha256: string; limestoneSha256: string; scanSha256: string; inputSha256: Record<string, string>; blenderVersion: string;
}) {
  return blenderScriptSpec({
    assetId: cragOutcropKey(part), inputs: {
      script: { path: "crag.py", sha256: scriptSha256 }, outcrop: { path: "cliff_outcrop.py", sha256: outcropSha256 }, limestone: { path: "limestone_rocks.py", sha256: limestoneSha256 },
      scan: { path: "rock_scan.py", sha256: scanSha256 }, ...outcropSourceInputs(inputSha256),
    },
    blenderVersion, arguments: { schemaVersion: 1, part: `outcrop-${part}`, lod: 0 }, output: "outcrop.glb",
  });
}

/** The outcrops' catalog inputs: the terrain's maps and the scans' files, by input name, at `inputSha256`. */
function outcropSourceInputs(inputSha256: Record<string, string>): Record<string, BlenderSpecInput> {
  return Object.fromEntries(Object.entries(CRAG_OUTCROP_SOURCES).map(([name, sourceId]) => [name, { path: sourceFile(name, sourceId), sha256: inputSha256[name]! }]));
}

/** `gradeSha256`: Greyhaven's stone grade (adapters/blender/stone_grade.py, #1000), which every crag run applies. */
export function createCragAssetSpec({ part, lod, scriptSha256, commonSha256, gradeSha256, inputSha256, blenderVersion }: {
  part: CragPart; lod: 0 | 1 | 2; scriptSha256: string; commonSha256: string; gradeSha256: string; inputSha256: Record<keyof typeof CRAG_SOURCES, string>; blenderVersion: string;
}) {
  const inputs: Record<string, BlenderSpecInput> = { common: { path: "kit_common.py", sha256: commonSha256 }, grade: { path: "stone_grade.py", sha256: gradeSha256 } };
  for (const name of Object.keys(CRAG_SOURCES) as (keyof typeof CRAG_SOURCES)[]) inputs[name] = { path: INPUT_FILES[name], sha256: inputSha256[name] };
  return blenderScriptSpec({
    assetId: cragKey(part), inputs: { script: { path: "crag.py", sha256: scriptSha256 }, ...inputs },
    blenderVersion, arguments: { schemaVersion: 1, part, lod }, output: "crag.glb",
  });
}

export type CragPlacement = { key: string; variant: "default"; translation: [number, number, number]; rotationY: number; scale: [number, number, number] };

const hash32 = (...keys: (string | number)[]) => Number.parseInt(sha256Bytes(new TextEncoder().encode(keys.join("/"))).slice(0, 8), 16);

/**
 * The layout rule (docs/crag-kit.md#layout): the module placements that dress an axis-aligned box `width` (x) by
 * `depth` (z) by `height` (y) whose base centre is the origin. Each vertical face of length L is split into
 * n = max(1, round(L / 3)) columns and m = max(1, round(H / 3)) rows of cells, each face module scaled by
 * (L / 3n, H / 3m, 1); no cell takes the variant of its left or lower neighbour, and every other cell is mirrored
 * (x scale negative). A corner column (m stacked corners, scaled H / 3m in y) stands on each vertical edge, a cap on
 * every top cell (scaled L / 3n in x) and a cap-corner on each top corner. `seed` names the crag, so two crags differ.
 * Rotation is about +Y in radians; a module's +Z (or, for corners, its +X+Z bisector) faces out of the box.
 */
export function cragLayout({ width, depth, height, family, seed }: { width: number; depth: number; height: number; family: CragFamily; seed: string }): CragPlacement[] {
  const out: CragPlacement[] = [];
  const faces = [
    { centre: [0, depth / 2], rotation: 0, length: width },
    { centre: [width / 2, 0], rotation: Math.PI / 2, length: depth },
    { centre: [0, -depth / 2], rotation: Math.PI, length: width },
    { centre: [-width / 2, 0], rotation: -Math.PI / 2, length: depth },
  ];
  const rows = Math.max(1, Math.round(height / CRAG_PITCH));
  const sy = round(height / (CRAG_PITCH * rows));
  // A point (along, up, out) in a face's frame, in the box's frame.
  const at = (face: (typeof faces)[number], along: number, up: number, out: number): [number, number, number] => {
    const c = Math.cos(face.rotation), s = Math.sin(face.rotation);
    return [round(face.centre[0]! + along * c + out * s), round(up), round(face.centre[1]! - along * s + out * c)];
  };
  const variants = CRAG_FACES[family];
  faces.forEach((face, f) => {
    const columns = Math.max(1, Math.round(face.length / CRAG_PITCH));
    const sx = round(face.length / (CRAG_PITCH * columns));
    const below: string[] = [];
    for (let j = 0; j < rows; j += 1) {
      let left = "";
      for (let i = 0; i < columns; i += 1) {
        const options = variants.filter((v) => v !== left && v !== below[i]);
        const pick = options[hash32(seed, f, i, j) % options.length]!;
        left = pick; below[i] = pick;
        const mirror = hash32(seed, "mirror", f, i, j) % 2 === 1 ? -1 : 1;
        out.push({ key: cragKey(pick), variant: "default", translation: at(face, -face.length / 2 + CRAG_PITCH * sx * (i + 0.5), CRAG_PITCH * sy * j, 0),
          rotationY: round(face.rotation), scale: [round(mirror * sx), sy, 1] });
      }
      // The corner on this face's right-hand end (looking at the face from outside).
      const corner = CRAG_CORNERS[family][hash32(seed, "corner", f, j) % 2]!;
      out.push({ key: cragKey(corner), variant: "default", translation: at(face, face.length / 2, CRAG_PITCH * sy * j, 0), rotationY: round(face.rotation), scale: [1, sy, 1] });
    }
    for (let i = 0; i < columns; i += 1) {
      const cap = CRAG_CAPS[hash32(seed, "cap", f, i) % CRAG_CAPS.length]!;
      out.push({ key: cragKey(cap), variant: "default", translation: at(face, -face.length / 2 + CRAG_PITCH * sx * (i + 0.5), height, 0), rotationY: round(face.rotation), scale: [sx, 1, 1] });
    }
    out.push({ key: cragKey("cap-corner"), variant: "default", translation: at(face, face.length / 2, height, 0), rotationY: round(face.rotation), scale: [1, 1, 1] });
  });
  return out;
}

type Built = KitPart & { part: CragPart; variant: string };

/**
 * A decimated module level on LOD0's own maps (the shared scans, so the KTX2 files stay shared), occlusion in the
 * metallic-roughness texture as on LOD0, with MikkTSpace tangents and COLOR_0 as LOD0 carries them.
 */
async function onLod0Maps(level: Document, lod0: Document) {
  const from = lod0.getRoot().listMaterials()[0]!, to = level.getRoot().listMaterials()[0]!;
  to.getBaseColorTexture()!.setImage(from.getBaseColorTexture()!.getImage()!).setMimeType(from.getBaseColorTexture()!.getMimeType());
  to.getNormalTexture()!.setImage(from.getNormalTexture()!.getImage()!).setMimeType(from.getNormalTexture()!.getMimeType());
  const orm = to.getMetallicRoughnessTexture()!.setImage(from.getMetallicRoughnessTexture()!.getImage()!).setMimeType(from.getMetallicRoughnessTexture()!.getMimeType());
  to.setOcclusionTexture(orm);
  for (const texture of level.getRoot().listTextures()) if (!texture.listParents().some((parent) => parent !== level.getRoot())) texture.dispose();
  await withLightingAttributes(level);
}

/** A level's geometry alone as a GLB, for the silhouette renders: Blender's importer reads no KTX2 textures. */
async function geometryGlb(document: Document) {
  const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
  const copy = await io.readBinary(await io.writeBinary(document));
  for (const texture of copy.getRoot().listTextures()) texture.dispose();
  for (const extension of copy.getRoot().listExtensionsUsed()) extension.dispose();
  return new NodeIO().writeBinary(copy);
}

/** Each distinct texture of the document's materials with its KTX2 encoding, in material and slot order. */
function textureSlots(document: Document): [Texture, TextureEncoding][] {
  const out: [Texture, TextureEncoding][] = [];
  for (const material of document.getRoot().listMaterials()) {
    for (const [texture, encoding] of [
      [material.getBaseColorTexture(), TERRAIN_KTX2.baseColor], [material.getNormalTexture(), TERRAIN_KTX2.normal],
      [material.getMetallicRoughnessTexture() ?? material.getOcclusionTexture(), TERRAIN_KTX2.metallicRoughness],
    ] as const) if (texture && !out.some(([seen]) => seen === texture)) out.push([texture, encoding]);
  }
  return out;
}

export async function buildCragKit({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const source = await readBlenderRecipeSource("crag.py");
  const common = await readBlenderRecipeSource("kit_common.py");
  const grade = await readBlenderRecipeSource("stone_grade.py");
  const sources = JSON.parse(await readFile(path.join(ROOT, "catalog/sources.json"), "utf8"));
  const providers = JSON.parse(await readFile(path.join(ROOT, "catalog/providers.json"), "utf8"));
  const storage = JSON.parse(await readFile(path.join(ROOT, "catalog/storage.json"), "utf8"));
  const catalog = createAssetCatalog({ providers: providers.providers, sources: sources.sources });
  const files: Record<string, Uint8Array> = { "crag.py": source.bytes, "kit_common.py": common.bytes, "stone_grade.py": grade.bytes };
  const inputSha256 = {} as Record<keyof typeof CRAG_SOURCES, string>;
  const inputAssets = {} as Record<keyof typeof CRAG_SOURCES, AssetRef>;
  for (const name of Object.keys(CRAG_SOURCES) as (keyof typeof CRAG_SOURCES)[]) {
    const asset = (await importAssetCatalogStorageSource({ catalog, storage, sourceId: CRAG_SOURCES[name], storageRoot: ROOT, objectStoreRoot: root })).asset as AssetRef;
    const bytes = new Uint8Array(await resolveAssetObject(root, asset));
    files[INPUT_FILES[name]] = bytes;
    inputSha256[name] = sha256Bytes(bytes);
    inputAssets[name] = asset;
  }

  const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
  const lodSource = await readBlenderRecipeSource("nature_lod.py");
  const scratch = await mkdtemp(path.join(os.tmpdir(), "crag-kit-"));
  // One KTX2 encoding per distinct PNG and encoding: every module shares the rock textures.
  const encoded = new Map<string, Uint8Array>();
  const built: Built[] = [];
  // Each module level as the recipe built it, before delivery resizes and encodes its maps: the bake reads these.
  const asBuilt = new Map<string, AssetRef>();
  // The terrain's texture sizes (scene.textures.resize.gltf@1), then KTX2 exactly as the terrain encodes them. Every
  // module embeds the same scan bytes, so a texture is resized and encoded the first time its source bytes appear and
  // later modules take the same KTX2 bytes.
  const deliver = async (part: CragPart, variant: string, kit: KitPart) => {
    const sourceKeys = textureSlots(kit.document).map(([texture, encoding]) => `${sha256Bytes(texture.getImage()!)}:${encoding}`);
    let document = kit.document;
    if (sourceKeys.some((id) => !encoded.has(id))) {
      const resized = single(await executeGltfTextureResizeOperation(root, { inputs: { source: kit.asset }, parameters: { ...CRAG_TEXTURE_POLICY, policy: { allowedValidatorWarnings: [] } } }));
      document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, resized)));
      const slots = textureSlots(document);
      if (slots.length !== sourceKeys.length) throw new Error(`${part} ${variant}: texture resize changed the material's slots`);
      for (const [index, [texture, encoding]] of slots.entries()) {
        if (encoded.has(sourceKeys[index]!)) continue;
        await encodeKtx2(scratch, texture, encoding);
        encoded.set(sourceKeys[index]!, texture.getImage()!);
      }
    }
    for (const [index, [texture]] of textureSlots(document).entries()) texture.setImage(encoded.get(sourceKeys[index]!)!).setMimeType("image/ktx2");
    for (const material of document.getRoot().listMaterials()) {
      const occlusion = material.getOcclusionTexture();
      if (occlusion && occlusion !== material.getMetallicRoughnessTexture()) throw new Error(`${part} ${variant}: occlusion is not the metallic-roughness texture`);
    }
    document.createExtension(KHRTextureBasisu).setRequired(true);
    const asset = (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" })).asset;
    built.push({ part, variant, asset, document, observations: kit.observations });
  };
  try {
    for (const part of CRAG_PARTS) {
      let lod0: KitPart | undefined;
      for (const lod of cragRecipeLevels(part)) {
        const variant = lod ? `lod${lod}` : "default";
        log(`generate ${part} ${variant} (external.blender.script@1 crag recipe, scene.import.gltf@2)`);
        const kit = await buildKitPart(root, {
          workspace: path.join(root, "crag", `${part}.${variant}`), files,
          spec: createCragAssetSpec({ part, lod, scriptSha256: source.sha256, commonSha256: common.sha256, gradeSha256: grade.sha256, inputSha256, blenderVersion: source.blenderVersion }),
        });
        lod0 ??= kit;
        asBuilt.set(`${part}#${variant}`, kit.asset);
        await deliver(part, variant, kit);
      }
      if (part === CRAG_MACRO || part === "cap-corner") continue;
      const sourceBytes = new Uint8Array(await resolveAssetObject(root, lod0!.asset));
      for (const [variant, ratio] of Object.entries(CRAG_DECIMATED_LEVELS)) {
        log(`generate ${part} ${variant} (nature_lod.py decimate of LOD0)`);
        const level = await buildKitPart(root, {
          workspace: path.join(root, "crag", `${part}.${variant}`), files: { "nature_lod.py": lodSource.bytes, "source.glb": sourceBytes }, allowedValidatorWarnings: OUTCROP_VALIDATOR_WARNINGS,
          spec: blenderScriptSpec({
            assetId: cragKey(part), inputs: { script: { path: "nature_lod.py", sha256: lodSource.sha256 }, source: { path: "source.glb", sha256: sha256Bytes(sourceBytes) } },
            blenderVersion: lodSource.blenderVersion, arguments: { schemaVersion: 1, method: "decimate", ratio }, output: `${variant}.glb`,
          }),
        });
        await onLod0Maps(level.document, await io.readBinary(sourceBytes)); // LOD0 as built: delivery swaps its maps for KTX2 in place
        asBuilt.set(`${part}#${variant}`, level.asset);
        await deliver(part, variant, level);
      }
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }

  const outcropSource = await readBlenderRecipeSource("cliff_outcrop.py");
  const limestoneSource = await readBlenderRecipeSource("limestone_rocks.py");
  const scanSource = await readBlenderRecipeSource(path.posix.basename(ROCK_SCAN_RECIPE));
  const outcropFiles: Record<string, Uint8Array> = { "crag.py": source.bytes, "cliff_outcrop.py": outcropSource.bytes, "limestone_rocks.py": limestoneSource.bytes, "rock_scan.py": scanSource.bytes };
  const outcropInputSha256: Record<string, string> = {};
  const outcropInputs: Record<string, AssetRef> = {};
  for (const [name, sourceId] of Object.entries(CRAG_OUTCROP_SOURCES)) {
    const asset = (await importAssetCatalogStorageSource({ catalog, storage, sourceId, storageRoot: ROOT, objectStoreRoot: root })).asset as AssetRef;
    const bytes = new Uint8Array(await resolveAssetObject(root, asset));
    outcropFiles[sourceFile(name, sourceId)] = bytes;
    outcropInputSha256[name] = sha256Bytes(bytes);
    outcropInputs[name] = asset;
  }
  const outcrops: (KitPart & { part: CragOutcrop; variant: string })[] = [];
  for (const part of CRAG_OUTCROPS) {
    log(`generate outcrop ${part} (external.blender.script@1 crag recipe over cliff_outcrop's, scene.import.gltf@2)`);
    const main = await buildKitPart(root, {
      workspace: path.join(root, "crag", `outcrop-${part}.default`), files: outcropFiles, allowedValidatorWarnings: OUTCROP_VALIDATOR_WARNINGS,
      spec: createCragOutcropAssetSpec({
        part, scriptSha256: source.sha256, outcropSha256: outcropSource.sha256, limestoneSha256: limestoneSource.sha256, scanSha256: scanSource.sha256, inputSha256: outcropInputSha256, blenderVersion: source.blenderVersion,
      }),
    });
    outcrops.push({ ...main, part, variant: "default" });
    const sourceBytes = new Uint8Array(await resolveAssetObject(root, main.asset));
    for (const [index, variant] of CRAG_LOD_VARIANTS.entries()) {
      log(`generate outcrop ${part} ${variant} (nature_lod.py decimate)`);
      const level = await buildKitPart(root, {
        workspace: path.join(root, "crag", `outcrop-${part}.${variant}`), files: { "nature_lod.py": lodSource.bytes, "source.glb": sourceBytes }, allowedValidatorWarnings: OUTCROP_VALIDATOR_WARNINGS,
        spec: blenderScriptSpec({
          assetId: cragOutcropKey(part), inputs: { script: { path: "nature_lod.py", sha256: lodSource.sha256 }, source: { path: "source.glb", sha256: sha256Bytes(sourceBytes) } },
          blenderVersion: lodSource.blenderVersion, arguments: { schemaVersion: 1, method: "decimate", ratio: CRAG_OUTCROP_LOD_RATIOS[index]! }, output: `${variant}.glb`,
        }),
      });
      outcrops.push({ ...level, part, variant });
    }
  }
  log("pack the outcrops' baked maps into one atlas (crag recipe over cliff_outcrop's, colour through the stone grade)");
  const atlasFiles: Record<string, Uint8Array> = { "crag.py": source.bytes, "cliff_outcrop.py": outcropSource.bytes, "stone_grade.py": grade.bytes };
  const atlasInputs: Record<string, BlenderSpecInput> = {
    outcrop: { path: "cliff_outcrop.py", sha256: outcropSource.sha256 }, grade: { path: "stone_grade.py", sha256: grade.sha256 },
  };
  CRAG_OUTCROPS.forEach((part, index) => {
    const material = outcrops.find((o) => o.part === part && o.variant === "default")!.document.getRoot().listMaterials()[0]!;
    for (const [kind, texture] of [["colour", material.getBaseColorTexture()], ["normal", material.getNormalTexture()], ["rough", material.getMetallicRoughnessTexture()]] as const) {
      const bytes = texture!.getImage()!;
      atlasFiles[`${kind}${index}.png`] = bytes;
      atlasInputs[`${kind}${index}`] = { path: `${kind}${index}.png`, sha256: sha256Bytes(bytes) };
    }
  });
  const atlas = await buildKitPart(root, {
    workspace: path.join(root, "crag", "outcrop-atlas"), files: atlasFiles, allowedValidatorWarnings: OUTCROP_VALIDATOR_WARNINGS,
    spec: blenderScriptSpec({
      assetId: `${CRAG_KEY_PREFIX}.outcrop-atlas`, inputs: { script: { path: "crag.py", sha256: source.sha256 }, ...atlasInputs },
      blenderVersion: source.blenderVersion, arguments: { schemaVersion: 1, part: "outcrop-atlas", lod: 0 }, output: "atlas.glb",
    }),
  });
  const atlasMaterial = atlas.document.getRoot().listMaterials()[0]!;
  const { edge: atlasEdge, rects } = atlas.observations as { edge: number; rects: Record<CragOutcrop, { x: number; y: number; edge: number }> };

  // High to low (#1038): every outcrop's scans baked in object space onto LOD0's own UVs, each at its place on the atlas.
  const lodBakeSource = await readBlenderRecipeSource("lod_bake.py");
  const objectPage = new Uint8Array(atlasEdge * atlasEdge * 4);
  for (let i = 0; i < atlasEdge * atlasEdge; i += 1) objectPage.set([128, 255, 128, 255], i * 4); // unused texels face +Y
  const objectBakes = new Map<CragOutcrop, KitPart>();
  for (const part of CRAG_OUTCROPS) {
    const level = new Uint8Array(await resolveAssetObject(root, outcrops.find((o) => o.part === part && o.variant === "default")!.asset));
    const rect = rects[part];
    log(`bake outcrop ${part}'s scans in object space onto LOD0's UVs (crag recipe over lod_bake.py, ${rect.edge} px)`);
    const bake = await buildKitPart(root, {
      workspace: path.join(root, "crag", `outcrop-${part}.default.object`), allowedValidatorWarnings: OUTCROP_VALIDATOR_WARNINGS,
      files: { ...outcropFiles, "stone_grade.py": grade.bytes, "lod_bake.py": lodBakeSource.bytes, "level.glb": level },
      spec: blenderScriptSpec({
        assetId: cragOutcropKey(part), blenderVersion: source.blenderVersion, output: "outcrop-object.glb",
        arguments: { schemaVersion: 1, part: `outcrop-${part}`, lod: 0, bake: { size: rect.edge, samples: LOD_BAKE_SAMPLES, margin: LOD_BAKE_MARGIN } },
        inputs: {
          script: { path: "crag.py", sha256: source.sha256 }, outcrop: { path: "cliff_outcrop.py", sha256: outcropSource.sha256 },
          limestone: { path: "limestone_rocks.py", sha256: limestoneSource.sha256 }, grade: { path: "stone_grade.py", sha256: grade.sha256 },
          lodbake: { path: "lod_bake.py", sha256: lodBakeSource.sha256 }, level: { path: "level.glb", sha256: sha256Bytes(level) },
          scan: { path: "rock_scan.py", sha256: scanSource.sha256 }, ...outcropSourceInputs(outcropInputSha256),
        },
      }),
    });
    const normal = decodePng(bake.document.getRoot().listMaterials()[0]!.getNormalTexture()!.getImage()!);
    if (normal.width !== rect.edge || normal.height !== rect.edge) throw new Error(`outcrop ${part}: its object-space normal map is ${normal.width} x ${normal.height}, not ${rect.edge}`);
    blit(objectPage, atlasEdge, normal.pixels, rect);
    objectBakes.set(part, bake);
  }
  const objectNormal = encodePng(atlasEdge, objectPage);

  const outcropIo = new NodeIO().registerExtensions([KHRTextureBasisu]);
  const atlased: AssetRef[] = [];
  const objectLevels: { part: CragOutcrop; variant: string; bakedVariant: string; document: Document }[] = [];
  const objectAtlased: AssetRef[] = [];
  for (const outcrop of outcrops) {
    // Every level moves onto the rock's rectangle of the shared maps and takes the one material name, so a consumer shares it.
    const rect = rects[outcrop.part];
    const document = outcrop.document;
    const point = [0, 0];
    for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
      const uv = primitive.getAttribute("TEXCOORD_0")!;
      for (let i = 0; i < uv.getCount(); i += 1) {
        uv.getElement(i, point);
        uv.setElement(i, [(rect.x + point[0]! * rect.edge) / atlasEdge, (rect.y + point[1]! * rect.edge) / atlasEdge]);
      }
    }
    for (const material of document.getRoot().listMaterials()) {
      material.setName("outcrop-rock");
      material.getBaseColorTexture()!.setImage(atlasMaterial.getBaseColorTexture()!.getImage()!);
      material.getNormalTexture()!.setImage(atlasMaterial.getNormalTexture()!.getImage()!);
      material.getMetallicRoughnessTexture()!.setImage(atlasMaterial.getMetallicRoughnessTexture()!.getImage()!);
    }
    // The moss mask in COLOR_0's alpha (#1139), on a white COLOR_0 the outcrops had none of.
    writeVertexMasks(document, CRAG_OUTCROP_SURFACE_DETAIL);
    atlased.push((await storeAssetObject(root, { bytes: await outcropIo.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" })).asset);
    if ((CRAG_OUTCROP_OBJECT.variants as readonly string[]).includes(outcrop.variant)) {
      // The same level beside itself, its normal map the object-space page.
      const copy = await outcropIo.readBinary(await outcropIo.writeBinary(document));
      for (const material of copy.getRoot().listMaterials()) {
        markHighToLow(material.setName(CRAG_OUTCROP_OBJECT.material)).getNormalTexture()!.setImage(objectNormal).setMimeType("image/png");
      }
      objectLevels.push({ part: outcrop.part, variant: outcrop.variant, bakedVariant: lodBakedVariant(outcrop.variant), document: copy });
      objectAtlased.push((await storeAssetObject(root, { bytes: await outcropIo.writeBinary(copy), kind: "scene", mediaType: "model/gltf-binary" })).asset);
    }
  }
  log("encode the outcrops' atlas and its object-space normal page as KTX2 (ktx create)");
  const outcropAll = await ktx2Assets(root, "crag-outcrops", [...atlased, ...objectAtlased]);
  const outcropDelivered = outcropAll.slice(0, atlased.length), objectDelivered = outcropAll.slice(atlased.length);
  const reviewHighToLow = process.env[HIGH_TO_LOW_REVIEW_ENV];
  if (reviewHighToLow) {
    for (const part of CRAG_OUTCROPS) {
      const game = path.join(reviewHighToLow, `${cragOutcropKey(part)}.object.glb`);
      await mkdir(reviewHighToLow, { recursive: true });
      await writeFile(game, new Uint8Array(await resolveAssetObject(root, objectBakes.get(part)!.asset)));
      await highToLowTriptych({ out: reviewHighToLow, name: cragOutcropKey(part), game, mode: ["crag-outcrop", "--rock", part], log });
    }
  }

  // Full detail baked onto every module's and outcrop's lod2 and lod3 (#1024): a module's from its LOD0 as the recipe built
  // it, with the occlusion of its relief; an outcrop's from its scans.
  const jobs: LodBakeJob[] = [];
  for (const part of CRAG_PARTS) {
    if (part === CRAG_MACRO) continue;
    for (const [level, size] of Object.entries(CRAG_LOD_BAKE.modules)) {
      const low = asBuilt.get(`${part}#${level}`);
      if (low) jobs.push({ key: cragKey(part), level, variant: level, size, occlusion: true, high: asBuilt.get(`${part}#default`)!, low });
    }
  }
  for (const part of CRAG_OUTCROPS) {
    const own = outcrops.filter((o) => o.part === part);
    for (const [level, size] of Object.entries(CRAG_LOD_BAKE.outcrops)) {
      // From the rock's scans, as LOD0 is baked, its colour through the stone grade as the outcrop atlas's.
      jobs.push({ key: cragOutcropKey(part), level, variant: level, size, low: own.find((o) => o.variant === level)!.asset, recipe: {
        script: "crag.py", files: { ...outcropFiles, "stone_grade.py": grade.bytes },
        inputs: {
          outcrop: { path: "cliff_outcrop.py", sha256: outcropSource.sha256 }, limestone: { path: "limestone_rocks.py", sha256: limestoneSource.sha256 },
          grade: { path: "stone_grade.py", sha256: grade.sha256 }, scan: { path: "rock_scan.py", sha256: scanSource.sha256 }, ...outcropSourceInputs(outcropInputSha256),
        },
        arguments: (bake) => ({ schemaVersion: 1, part: `outcrop-${part}`, lod: Number(level.slice(3)), bake }),
      } });
    }
  }
  const baked = await bakeLodLevels(root, { jobs, material: CRAG_LOD_BAKE.material, workspace: path.join(root, "crag"), log });
  const bakedAssets: AssetRef[] = [];
  for (const level of baked.levels) bakedAssets.push(await storeLodBaked(root, level));
  log("encode the baked levels' pages as KTX2 (ktx create)");
  const bakedDelivered = await ktx2Assets(root, "crag-baked", bakedAssets);
  const bakedOf = (key: string) => baked.levels.filter((level) => level.key === key);
  const objectOf = (key: string) => objectLevels.filter((level) => cragOutcropKey(level.part) === key).map((level) => ({
    level: LEVEL_NAMES[CRAG_OUTCROP_OBJECT.variants.indexOf(level.variant as never)]!, variant: level.bakedVariant, triangles: triangles(level.document),
    texels: rects[level.part].edge, material: CRAG_OUTCROP_OBJECT.material,
  }));
  const lodBakeEntry = (key: string) => bakedOf(key).length || objectOf(key).length ? { lodBake: { levels: [...objectOf(key), ...bakedOf(key).map((level) => ({
    level: level.level, variant: level.bakedVariant, triangles: triangles(level.document), texels: level.size, material: baked.pages[level.cell.page]!.material,
  }))] } } : {};

  log("measure the crag-kit descriptor");
  const tan = Math.tan((CRAG_LOD_REFERENCE_FOV_Y / 2) * Math.PI / 180);
  const selectionLods = (levels: { variant: string; document: Document }[], bounds: { min: number[]; max: number[] }) => {
    const radius = round(Math.hypot(...[0, 1, 2].map((k) => bounds.max[k]! - bounds.min[k]!)) / 2);
    return {
      boundingSphere: { center: [0, 1, 2].map((k) => round((bounds.min[k]! + bounds.max[k]!) / 2)), radius },
      levels: levels.map((level, index) => {
        const distance = CRAG_LOD_DISTANCES[index];
        return { variant: level.variant, triangles: triangles(level.document),
          minScreenSize: distance ? round(Number((radius / (distance * tan)).toFixed(4))) : 0, referenceMaxDistance: distance ?? null };
      }),
    };
  };
  // The kit LOD policy's measured chain (#960, #1000): every level with its silhouette against LOD0. The `lods` keep
  // LOD0 to lod2, read by `lodSelection` as before.
  const chainProblems: string[] = [];
  const measuredChain = async (key: string, levels: { variant: string; document: Document }[], bounds: { min: number[]; max: number[] }, distances: readonly number[]) => {
    const unmeasured = policyLodChain({
      bounds, coverage: "solid",
      levels: levels.map((level, index) => ({ level: LEVEL_NAMES[index]!, variant: level.variant, triangles: triangles(level.document), distance: index === levels.length - 1 ? null : distances[index]! })),
    });
    const glbs = Object.fromEntries(await Promise.all(levels.map(async (level) => [level.variant, await geometryGlb(level.document)] as const)));
    const { chain } = await measureLodSilhouettes(unmeasured, glbs, { workspace: path.join(root, "crag", `${key}.silhouette`), assetId: key });
    const problems = [...checkLodChain(chain, { impostor: "forbidden" }), ...checkLodChainDocuments(chain, Object.fromEntries(levels.map((level) => [level.variant, level.document])))];
    chainProblems.push(...problems.map((problem) => `${key}: ${problem}`));
    return chain;
  };
  const assets: Record<string, unknown>[] = [];
  for (const part of CRAG_PARTS) {
    const [main, ...lods] = built.filter((b) => b.part === part);
    const bounds = documentBounds(main!.document);
    const o = main!.observations;
    const entry: Record<string, unknown> = { key: cragKey(part), role: part, family: o.family, kind: o.kind, triangles: triangles(main!.document), cell: o.cell, bounds };
    if (part === CRAG_MACRO) { assets.push({ ...entry, macro: o.macro }); continue; }
    log(`measure ${part}'s LOD silhouettes`);
    const lodChain = await measuredChain(cragKey(part), [main!, ...lods], bounds, CRAG_LOD_CHAIN_DISTANCES);
    assets.push({ ...entry, collisionProxies: o.collisionProxies, climb: o.climb, lods: selectionLods([main!, ...lods].slice(0, 3), bounds), lodChain, ...lodBakeEntry(cragKey(part)) });
  }
  const outcropEntries: Record<string, unknown>[] = [];
  // The outcrops' surface detail fields (#1139): outcrop-rock's from LOD0's texel density, outcrop-rock-object the same maps.
  const outcropDetail = kitSurfaceDetail(CRAG_OUTCROP_SURFACE_DETAIL, Object.fromEntries(outcrops.filter((o) => o.variant === "default").map((o) => [cragOutcropKey(o.part), o.document])));
  outcropDetail.fields.materials[CRAG_OUTCROP_OBJECT.material] = outcropDetail.fields.materials["outcrop-rock"]!;
  for (const part of CRAG_OUTCROPS) {
    const levels = outcrops.filter((o) => o.part === part);
    const bounds = documentBounds(levels[0]!.document);
    const { fit, bury, collisionMesh } = levels[0]!.observations;
    log(`measure outcrop ${part}'s LOD silhouettes`);
    const lodChain = await measuredChain(cragOutcropKey(part), levels, bounds, CRAG_OUTCROP_LOD_CHAIN_DISTANCES);
    const own = outcropDetail.entries[cragOutcropKey(part)];
    outcropEntries.push({
      key: cragOutcropKey(part), role: part, kind: "outcrop", triangles: triangles(levels[0]!.document), bounds, fit, bury, collisionMesh, lods: selectionLods(levels.slice(0, 3), bounds), lodChain,
      ...lodBakeEntry(cragOutcropKey(part)), ...(own ? { surfaceDetail: { ...own, [CRAG_OUTCROP_OBJECT.material]: own["outcrop-rock"]! } } : {}),
    });
  }
  if (chainProblems.length) throw new Error(`the LOD chains miss the policy (docs/levels-of-detail.md#kit-lod-policy):\n${chainProblems.join("\n")}`);
  const reviewDirectory = process.env[LOD_BAKE_REVIEW_ENV];
  if (reviewDirectory) {
    log(`write the baked levels' review set to ${reviewDirectory}`);
    const read = async (asset: AssetRef) => new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, asset)));
    const pieces = [];
    for (const entry of [...assets, ...outcropEntries] as { key: string; lodChain?: { boundingSphere: { center: number[]; radius: number }; levels: { variant: string; referenceMaxDistance: number | null }[] } }[]) {
      const chain = entry.lodChain, own = bakedOf(entry.key);
      if (!chain || !own.length) continue;
      const outcrop = outcrops.filter((o) => cragOutcropKey(o.part) === entry.key);
      const document = async (variant: string) => outcrop.length ? outcrop.find((o) => o.variant === variant)!.document : read(asBuilt.get(`${entry.key.slice(CRAG_KEY_PREFIX.length + 1)}#${variant}`)!);
      const levels = [];
      for (const level of own) {
        const index = chain.levels.findIndex((each) => each.variant === level.variant);
        levels.push({ level: level.level, distance: chain.levels[index - 1]!.referenceMaxDistance!, plain: await document(level.variant), baked: level.document });
      }
      pieces.push({ key: entry.key, lod0: await document("default"), center: chain.boundingSphere.center, radius: chain.boundingSphere.radius, levels });
    }
    await writeLodBakeReview(reviewDirectory, pieces);
  }
  const descriptor = {
    schema: CRAG_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", handedness: "right", pitch: CRAG_PITCH,
    frames: {
      face: "The cell's back (z = 0) lies on the box face, its origin at the bottom centre of the 3 x 3 m cell; the relief stands proud towards +Z. The slab overhangs its cell by climb.tile.overlap on every side and sinks into the face along its ragged border.",
      corner: "The vertical box edge runs along +Y through the origin; the box fills x < 0, z < 0. The arms lie along the faces z = 0 and x = 0.",
      cap: "The top edge runs along +X through the origin; the box fills y < 0, z < 0. The cap curls down the face (z = 0) and back over the top (y = 0).",
      "cap-corner": "The top corner of the box is the origin; the box fills x < 0, y < 0, z < 0.",
      macro: "A 1 m quad on the XZ plane facing +Y, u along +X, v along +Z, as the greyhaven-terrain layers.",
    },
    layout: {
      rule: "For an axis-aligned box W (x) by D (z) by H (y): split each vertical face of length L into n = max(1, round(L / 3)) columns "
        + "and m = max(1, round(H / 3)) rows; place a face module of the crag's family (sheer or climb) on every cell, scaled "
        + "(L / 3n, H / 3m, 1), never the variant of its left or lower neighbour, mirrored (x scale -1) on about half the cells; "
        + "stack m corners of the same family on every vertical edge, scaled H / 3m in y; put a cap on every top cell, scaled "
        + "L / 3n in x, and a cap-corner on every top corner. The slabs overlap their neighbours by design: their borders sink "
        + "into the box, so the overlaps read as the joints of the rock. scripts/build-crag-kit.ts cragLayout() is the reference.",
      scaleRange: { min: 0.75, max: 1.25, note: "L / 3n and H / 3m for 6-16 m boxes" },
      families: { sheer: { faces: [...CRAG_FACES.sheer], corners: [...CRAG_CORNERS.sheer] }, climb: { faces: [...CRAG_FACES.climb], corners: [...CRAG_CORNERS.climb] }, caps: [...CRAG_CAPS, "cap-corner"] },
    },
    climbing: "climb follows the climbing kit (climbing-kit-descriptor-v1): grip is \"rock\" on climbable faces and corners and null on sheer ones "
      + "and on caps; approach is the side the climber faces the rock from; standOff is the Climb_* clips' distance from the grip "
      + "plane to the pelvis; face (or faces) is that plane: its normal and offset (the mean relief over the cell); relief gives how "
      + "far the rock stands proud of the box face (min, mean, max over the cell). Gameplay owns the collision: the modules are "
      + "presentation over the box collider, and collisionProxies are boxes for consumers without one.",
    textures: {
      material: "One material, crag-rock, on every module: base colour, normal and occlusion/roughness/metal maps of the CC0 Poly Haven rock_face_03 (Greyhaven's terrain rock layer), one repeat per 3 m, offset and mirrored per module; COLOR_0 multiplies the base colour (cavities, moss, streaks, drift).",
      ktx2: TERRAIN_KTX2, texturePolicy: CRAG_TEXTURE_POLICY,
    },
    macro: {
      key: cragKey(CRAG_MACRO), worldMetres: CRAG_MACRO_METRES,
      rule: "Sample the macro texture's base colour (sRGB-decoded, so linear) at world position / worldMetres (xz for the terrain, "
        + "the face-plane axes or triplanar for the crag modules) and multiply the linear base colour by 2 x its RGB: 0.5 leaves "
        + "the colour unchanged. It tiles, and breaks the 2.7-3 m repeat of the rock texture on the crags and on the terrain's rock layer alike.",
    },
    lodSelection: {
      metric: CRAG_LOD_METRIC,
      rule: "Use the first level whose minScreenSize is at most the part's projected bounding-sphere diameter divided by the "
        + "viewport height (radius / (distance * tan(fovY / 2)), scaled by the instance scale). referenceMaxDistance is the "
        + "distance in metres at which that level ends for an unscaled instance at referenceFovYDegrees.",
      referenceFovYDegrees: CRAG_LOD_REFERENCE_FOV_Y,
    },
    lodPolicy: KIT_LOD_POLICY,
    lodBake: { recipe: LOD_BAKE_RECIPE, rule: LOD_BAKE_RULE, pages: baked.pages, note: "The baked crag modules take the macro texture by the same rule as crag-rock." },
    surfaceDetail: outcropDetail.fields,
    assets,
    outcrops: {
      frame: "Freestanding rock with its origin on the ground at the footprint centre, +Y up. The foot runs `bury` metres below y = 0, so it meets uneven ground. Scale to the rock's own footprint and height; `fit` gives the unscaled radii, height and lean (x, z metres at the top).",
      use: "Each outcrop's maps are baked with its foot and crown blending into the terrain's grass, gravel and moss, in mmorpg's ground palette. `collisionMesh` is a closed triangle mesh (metres, this frame, +Y up, wound outward) that follows the rock: a consumer's content build scales it with the placement to generate the rock's collision, which the consumer owns and reviews.",
      objectSpace: {
        material: CRAG_OUTCROP_OBJECT.material, levels: ["lod0", "lod1"],
        rule: "LOD0 and lod1 also ship as `default.baked` and `lod1.baked` (each outcrop's lodBake.levels): the same mesh and UVs on outcrop-rock-object, outcrop-rock's colour and roughness with a normal map baked from the rock's scans in object space (extras.normalMapSpace \"object\": the mesh's local normal x 0.5 + 0.5, linear, glTF's +Y-up frame; no tangents). The tangent-space outcrop-rock levels stay for consumers that read every normal map in tangent space; a consumer that reads object-space maps draws the baked variants instead.",
      },
      entries: outcropEntries,
    },
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: "crag-descriptor", mediaType: "application/json" })).asset;
  const selections = [...built.map((b) => ({
    key: cragKey(b.part), variant: b.variant,
    ...(b.part === CRAG_PARTS[0] && b.variant === "default" ? { attachments: [{ name: CRAG_DESCRIPTOR_ATTACHMENT }] } : {}),
  })), ...outcrops.map((o) => ({ key: cragOutcropKey(o.part), variant: o.variant })), ...baked.levels.map((level) => ({ key: level.key, variant: level.bakedVariant })),
  ...objectLevels.map((level) => ({ key: cragOutcropKey(level.part), variant: level.bakedVariant }))];
  const packed = await exportKitBundle(root, {
    tarName: CRAG_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: [...built.map((b) => b.asset), ...outcropDelivered, ...bakedDelivered, ...objectDelivered], attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor,
    documents: Object.fromEntries([...built.map((b) => [`${b.part}.${b.variant}`, b.document]), ...outcrops.map((o) => [`outcrop-${o.part}.${o.variant}`, o.document])]) as Record<string, Document>,
    lineage: {
      recipe: { script: "adapters/blender/crag.py", sha256: source.sha256, common: { script: "adapters/blender/kit_common.py", sha256: common.sha256 }, blenderVersion: source.blenderVersion },
      outcrops: {
        script: "adapters/blender/cliff_outcrop.py", sha256: outcropSource.sha256, limestone: { script: "adapters/blender/limestone_rocks.py", sha256: limestoneSource.sha256 }, scan: { script: ROCK_SCAN_RECIPE, sha256: scanSource.sha256 },
        lod: { script: "adapters/blender/nature_lod.py", sha256: lodSource.sha256 },
      },
      lodBake: baked.recipe,
      objectSpace: { script: "adapters/blender/lod_bake.py", sha256: lodBakeSource.sha256, material: CRAG_OUTCROP_OBJECT.material },
      release: CRAG_RELEASE,
      sources: Object.fromEntries((Object.keys(CRAG_SOURCES) as (keyof typeof CRAG_SOURCES)[]).map((name) => [name, { sourceId: CRAG_SOURCES[name], license: "CC0-1.0", asset: inputAssets[name] }])),
      outcropSources: Object.fromEntries(Object.entries(CRAG_OUTCROP_SOURCES).map(([name, sourceId]) => {
        const catalogued = catalog.getSource(sourceId)!;
        return [name, { sourceId, license: catalogued.license.spdx, asset: outcropInputs[name] }];
      })),
      // Which scans and scan members each outcrop is built from (#1139).
      outcropScans: Object.fromEntries(outcrops.filter((o) => o.variant === "default").map((o) => [o.part, o.observations.scans])),
      parts: Object.fromEntries([...built.map((b) => [`${b.part}.${b.variant}`, b.asset]), ...outcrops.map((o, i) => [`outcrop-${o.part}.${o.variant}`, outcropDelivered[i]!])]), descriptor: descriptorAsset,
    },
  };
}

if (import.meta.main) await runKitCli("scripts/build-crag-kit.ts", "crag", buildCragKit, { descriptorFile: true });
