// Build the Ranger clothing kit (#846, docs/ranger-clothing.md): the Ranger's outfit as separate per-slot pieces fitted
// to both generic bodies (humanoid-body-male, humanoid-body-female), published as its own rolling release:
//   bun scripts/build-ranger-clothing.ts [--textures full|half] --out <directory>
// Per figure it imports the catalogued CC0 Quaternius Ranger outfit and Universal Base Characters body as the Ranger
// figure build does (scripts/ranger-sources.ts; the woman with her rest proportions), composes the outfit over the
// generic body's head and regions on the outfit's rig, authors the body's age, build and physique keys on all of it
// (adapters/blender/male_variety.py) so every piece follows the body's morphs, and splits each piece into its own scene.
// The outfit's one painted atlas becomes two shared materials: `ranger.cloth` (leather, metal and trims as painted) and
// `ranger.dyed` (the green cloth as neutral shading, tinted by its base colour factor), so loot can recolour any piece.
import path from "node:path";
import { mkdir } from "node:fs/promises";
import { Logger, NodeIO, type Document } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { prune } from "@gltf-transform/functions";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { canonicalJson } from "../src/canonical.js";
import { dyedAtlasOf, hsv, splitDyed } from "../src/dyed-atlas.js";
import { BODY_REGIONS, bodyRegionNode, type BodyRegion } from "../src/humanoid-body-regions.js";
import { encodeRgba8Image, parseRgba8Image, RGBA8_IMAGE_MEDIA_TYPE, type Rgba8Image } from "../src/image-rgba8.js";
import { exportKitBundle, ktx2Asset, runKitCli, triangles, withKtx2Cache } from "../src/kit-bundle.js";
import { slotKtx2Encoding } from "../src/ktx2-encodings.js";
import { applyVarietyKeys, authorVarietyKeys } from "../src/male-variety.js";
import type { AssetOperationResult, AssetRef } from "../src/operations.js";
import { RANGER_FIGURES, RANGER_HEAD_RECIPE, RANGER_TEXTURE_POLICY, type RangerFigure } from "../src/ranger-figure.js";
import { cachedCompose, cachedImageDecode, cachedImageEncodePng, cachedSubset, cachedTextureResize } from "./cached-operations.ts";
import { bodyRegionsAsset, rangerSourceImporter } from "./ranger-sources.ts";

type Json = Record<string, any>;

/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const RANGER_CLOTHING_RELEASE = "ranger-clothing";
export const RANGER_CLOTHING_TAR_NAME = "ranger-clothing.kit.tar";
export const RANGER_CLOTHING_DESCRIPTOR_SCHEMA = "ranger-clothing-kit-descriptor-v1";
export const RANGER_CLOTHING_DESCRIPTOR_ATTACHMENT = "ranger-clothing-descriptor";
/** The two shared materials over one atlas: `ranger.cloth` as painted, `ranger.dyed` tinted by its base colour factor. */
export const RANGER_CLOTHING_MATERIALS = { cloth: "ranger.cloth", dyed: "ranger.dyed" } as const;
export const RANGER_CLOTHING_FIGURES = { male: "humanoid.body.male", female: "humanoid.body.female" } as const satisfies Record<RangerFigure, string>;
export const RANGER_CLOTHING_JOINT_COUNT = 65;
const POLICY = { allowedValidatorWarnings: ["NODE_SKINNED_MESH_NON_ROOT", "MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"] };

/**
 * The pieces, in entry order: their equipment slot (docs/armor-recipes.md#equipment-slots-and-tints-820), the Ranger
 * outfit meshes they are made of on each figure, and the body regions they cover (`hides`), which the wearer stops
 * drawing so nothing underneath pokes through. The tunic's sleeves come without the outfit's own hands, so the body's
 * hands show in the body's skin.
 */
export const RANGER_CLOTHING_PIECES = [
  { id: "hood", label: "Ranger's hood", slot: "helm", meshes: { male: ["Male_Ranger_Head_Hood"], female: ["Female_Ranger_Head_Hood"] }, hides: [], hidesHair: true },
  { id: "tunic", label: "Ranger's tunic", slot: "chest", meshes: { male: ["Male_Ranger_Body", "Male_Ranger_Arms"], female: ["Female_Ranger_Body", "Female_Ranger_Arms"] }, hides: ["torso", "upperarms", "forearms"] },
  { id: "pauldron", label: "Ranger's pauldron", slot: "shoulders", meshes: { male: ["Male_Ranger_Acc_Pauldron"], female: ["Female_Ranger_Acc_Pauldrons"] }, hides: [] },
  { id: "bracers", label: "Ranger's bracers", slot: "arms", meshes: { male: ["Male_Ranger_Arms_Bracer"], female: ["Female_Ranger_Arms_Bracer"] }, hides: [] },
  { id: "belts", label: "Ranger's belts", slot: "belt", meshes: { male: ["Male_Ranger_Body_Belt_1", "Male_Ranger_Body_Belt_1.001"], female: ["Female_Ranger_Body_Belt_1", "Female_Ranger_Body_Belt_2"] }, hides: [] },
  { id: "trousers", label: "Ranger's trousers", slot: "legs", meshes: { male: ["Male_Ranger_Legs"], female: ["Female_Ranger_Legs"] }, hides: ["hips", "thighs"] },
  { id: "boots", label: "Ranger's boots", slot: "boots", meshes: { male: ["Male_Ranger_Feet_Boots"], female: ["Female_Ranger_Feet"] }, hides: ["shins", "feet"] },
] as const satisfies readonly { id: string; label: string; slot: string; meshes: Record<RangerFigure, readonly string[]>; hides: readonly BodyRegion[]; hidesHair?: boolean }[];
export const rangerClothingKey = (piece: string) => `ranger-clothing.${piece}`;
/** The outfit's skin material (its own bare hands), which the pieces leave out. */
const OUTFIT_SKIN = /^MI_Regular_(Male|Female)/;
const RANGER_ATLAS = "T_Ranger_BaseColor.png";

function single(result: AssetOperationResult, port = "output"): AssetRef {
  const output = result.outputs[port];
  if (!output || Array.isArray(output)) throw new Error(`operation output '${port}' is missing`);
  return output;
}

/**
 * The green cloth of the Ranger atlas: texels whose hue is green (75°–170°) and that are saturated (HSV saturation over
 * 0.3) and not black, as neutral shading (src/dyed-atlas.ts), with the factor that gives the painted green back.
 */
export function dyedAtlas(image: Rgba8Image) {
  return dyedAtlasOf(image, (r, g, b) => {
    const { hue, saturation, value } = hsv(r, g, b);
    return value >= .04 && saturation >= .3 && hue >= 75 && hue <= 170;
  }, "Ranger");
}

export async function buildRangerClothing({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  type Variant = { figure: RangerFigure; asset: AssetRef; nodes: string[]; dyedTriangles: number };
  const variants = new Map<string, Variant[]>(RANGER_CLOTHING_PIECES.map(({ id }) => [id, []]));
  const fits: Json = {};
  let dyeFactor: [number, number, number] | undefined;
  for (const figure of ["male", "female"] as const) {
    const shape = RANGER_FIGURES[figure];
    const sources = await rangerSourceImporter(root, figure);
    log(`${figure}: import the Ranger outfit and the body (scene.import.gltf@2${figure === "female" ? ", her rest proportions" : ""})`);
    const outfit = await sources.importGltf(shape.outfit);
    const body = await sources.importGltf(shape.body);
    const head = single(await cachedSubset(root, { inputs: { source: body }, parameters: { ...RANGER_HEAD_RECIPE, keepMeshes: [...shape.headMeshes] } }));
    const regions = await bodyRegionsAsset(root, body, shape.headMeshes, outfit);
    const dressed = single(await cachedCompose(root, { inputs: { skeleton: outfit, parts: [head, regions] }, parameters: { policy: POLICY } }));
    log(`${figure}: age, build and physique keys on the body and the outfit (adapters/blender/male_variety.py)`);
    const authored = await authorVarietyKeys(root, `ranger-clothing.${figure}`, { mode: "character", source: dressed, figure });
    const keyed = (await applyVarietyKeys(root, dressed, authored.bytes, `ranger-clothing.${figure}`)).glb;

    // The atlas is the same file on both figures; its dyed copy and mask are made once per figure from its own import.
    const atlasRef = await sources.member(sources.resourceId(shape.outfit.archive, sources.memberId(shape.outfit), RANGER_ATLAS));
    const atlasImage = (await storeAssetObject(root, { bytes: await resolveAssetObject(root, atlasRef), kind: "image", mediaType: "image/png" })).asset;
    const decoded = parseRgba8Image(await resolveAssetObject(root, single(await cachedImageDecode(root, { inputs: { source: atlasImage }, parameters: {} }))));
    const dyed = dyedAtlas(decoded);
    dyeFactor ??= dyed.factor;
    const rgba = (await storeAssetObject(root, { bytes: encodeRgba8Image(dyed.atlas), kind: "image", mediaType: RGBA8_IMAGE_MEDIA_TYPE })).asset;
    const atlasPng = await resolveAssetObject(root, single(await cachedImageEncodePng(root, { inputs: { source: rgba }, parameters: { compressionLevel: 9 } })));

    for (const piece of RANGER_CLOTHING_PIECES) {
      const meshes = piece.meshes[figure] as readonly string[];
      // The piece's mesh nodes, with their skin and morph targets; every other mesh node goes.
      const io = new NodeIO().setAllowNetwork(false);
      const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, keyed)));
      document.setLogger(new Logger(Logger.Verbosity.ERROR));
      for (const node of document.getRoot().listNodes()) {
        const mesh = node.getMesh();
        if (mesh && !meshes.includes(mesh.getName())) node.dispose();
      }
      await document.transform(prune({ keepLeaves: true }));
      const nodes = document.getRoot().listNodes().filter((node) => node.getMesh()).map((node) => node.getName());
      if (nodes.length !== meshes.length) throw new Error(`${piece.id} (${figure}): expected the meshes ${meshes.join(", ")}, got ${nodes.join(", ")}`);
      // The tunic's sleeves keep their cloth and leave the outfit's bare hands to the body.
      for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
        if (OUTFIT_SKIN.test(primitive.getMaterial()?.getName() ?? "")) primitive.dispose();
      }
      const ranger = document.getRoot().listMaterials().find((material) => material.getName().startsWith("MI_Ranger"));
      if (!ranger) throw new Error(`${piece.id} (${figure}): no MI_Ranger material`);
      const texture = ranger.getBaseColorTexture();
      if (!texture) throw new Error(`${piece.id} (${figure}): MI_Ranger has no base colour texture`);
      texture.setImage(atlasPng).setMimeType("image/png").setURI(RANGER_ATLAS);
      ranger.setName(RANGER_CLOTHING_MATERIALS.cloth);
      const dyedMaterial = ranger.clone().setName(RANGER_CLOTHING_MATERIALS.dyed).setBaseColorFactor([...dyed.factor, 1]);
      const dyedTriangles = splitDyed(document, ranger, ranger, dyedMaterial, dyed.mask, decoded);
      await document.transform(prune({ keepLeaves: true }));
      // Like the Ranger figures: a white COLOR_0 (mmorpg's lit material reads it, docs/kit-standard.md#known-traps), and no
      // generated tangents, which would unweld the sparse morph targets.
      for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
        const position = primitive.getAttribute("POSITION")!;
        if (!primitive.getAttribute("COLOR_0")) primitive.setAttribute("COLOR_0", document.createAccessor().setType("VEC4")
          .setArray(new Uint8Array(position.getCount() * 4).fill(255)).setNormalized(true).setBuffer(position.getBuffer()));
      }
      const glb = (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: keyed.kind, mediaType: keyed.mediaType,
        metadata: { operation: "ranger-clothing-piece-v1", piece: piece.id, figure, source: keyed.sha256 } })).asset;
      const resized = single(await cachedTextureResize(root, { inputs: { source: glb }, parameters: { ...RANGER_TEXTURE_POLICY, policy: POLICY } }));
      variants.get(piece.id)!.push({ figure, asset: resized, nodes, dyedTriangles });
    }
    fits[figure] = { figure: RANGER_CLOTHING_FIGURES[figure], outfit: shape.outfit.path.split("/").pop(), body: shape.body.path.split("/").pop(), dyedTexels: dyed.texels };
  }

  log("encode every texture as KTX2");
  const delivered = await withKtx2Cache(RANGER_CLOTHING_RELEASE, async (cache) => {
    const out = new Map<string, AssetRef>();
    for (const list of variants.values()) for (const { asset } of list) {
      if (!out.has(asset.sha256)) out.set(asset.sha256, await ktx2Asset(root, asset, cache, { slotEncoding: slotKtx2Encoding }));
    }
    return out;
  });
  const shipped = (asset: AssetRef) => delivered.get(asset.sha256)!;
  const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
  const documents = new Map<string, Document>();
  for (const asset of delivered.values()) documents.set(asset.sha256, await io.readBinary(new Uint8Array(await resolveAssetObject(root, asset))));

  log("write the ranger-clothing descriptor");
  const pieces = RANGER_CLOTHING_PIECES.map((piece) => ({
    id: piece.id, entry: rangerClothingKey(piece.id), label: piece.label, slot: piece.slot,
    hides: piece.hides.map((region) => bodyRegionNode(region)),
    ...("hidesHair" in piece && piece.hidesHair ? { hidesAppearance: ["hair"] } : {}),
    variants: variants.get(piece.id)!.map(({ figure, asset, nodes, dyedTriangles }) => {
      const document = documents.get(shipped(asset).sha256)!;
      return { variant: figure, figure: RANGER_CLOTHING_FIGURES[figure], nodes, triangles: triangles(document), dyedTriangles,
        materials: document.getRoot().listMaterials().map((material) => material.getName()).sort() };
    }),
  }));
  const descriptor = {
    schema: RANGER_CLOTHING_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", facing: "+Z", handedness: "right",
    rig: {
      joints: RANGER_CLOTHING_JOINT_COUNT,
      rule: "Each variant is one skinned glTF scene on its figure's 65-joint rig at rest (the generic body's, which is the Ranger's). Bind its joints to the worn body's by name and play the body's clips. Stop drawing the body nodes the piece lists in `hides`; a piece with `hidesAppearance: [\"hair\"]` hides the hair. Any combination of pieces can be worn.",
      morphs: "Every piece carries the body's age, build and physique morph targets under the same names; set them to the body's weights.",
    },
    fits,
    regions: BODY_REGIONS.map(({ id }) => bodyRegionNode(id)),
    materials: {
      names: Object.values(RANGER_CLOTHING_MATERIALS), tinted: RANGER_CLOTHING_MATERIALS.dyed,
      defaultBaseColorFactor: [...dyeFactor!, 1],
      rule: "Both materials share one atlas, normal map and ORM map. `ranger.cloth` shows the leather, metal and trims as painted; `ranger.dyed` (the green cloth) is neutral shading tinted by multiplying its base colour factor, linear RGB; its default factor gives the Ranger's green. To recolour one character's piece, give its meshes their own copy of `ranger.dyed` and set the copy's factor.",
    },
    pieces,
    looks: [{ id: "ranger", label: "Ranger", pieces: RANGER_CLOTHING_PIECES.map(({ id }) => id) }],
    collision: "None: garments ride the figure's character capsule.",
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: "ranger-clothing-kit-descriptor", mediaType: "application/json" })).asset;

  const selections: Json[] = [], assets: AssetRef[] = [];
  for (const [index, { id }] of RANGER_CLOTHING_PIECES.entries()) for (const [variantIndex, { figure, asset }] of variants.get(id)!.entries()) {
    selections.push({ key: rangerClothingKey(id), variant: figure, ...(index === 0 && variantIndex === 0 ? { attachments: [{ name: RANGER_CLOTHING_DESCRIPTOR_ATTACHMENT }] } : {}) });
    assets.push(shipped(asset));
  }
  const packed = await exportKitBundle(root, {
    tarName: RANGER_CLOTHING_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets, attachments: [descriptorAsset] } },
  });
  const variantDocuments = new Map([...variants.entries()].flatMap(([id, list]) => list.map(({ figure, asset }) => [`${id}/${figure}`, documents.get(shipped(asset).sha256)!] as const)));
  return {
    ...packed, descriptor, documents: variantDocuments, variants,
    lineage: {
      release: RANGER_CLOTHING_RELEASE, descriptor: descriptorAsset,
      parts: Object.fromEntries([...variants.entries()].flatMap(([id, list]) => list.map(({ figure, asset }) => [`${id}/${figure}`, shipped(asset)]))),
    },
  };
}

if (import.meta.main) await runKitCli("scripts/build-ranger-clothing.ts", RANGER_CLOTHING_RELEASE, buildRangerClothing, { descriptorFile: true });
