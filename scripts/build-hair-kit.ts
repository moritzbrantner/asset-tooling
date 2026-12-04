// Build the hair and beard kit (#517, #856, docs/hair-kit.md): attachable skinned pieces on the Ranger head joints, as
// their own rolling release:
//   ASSET_TOOLING_BLENDER=<blender 5.2.2> bun scripts/build-hair-kit.ts --out <directory>
// The hand-modelled hairstyles and beards are authored geometry in assets/authored/hair-kit.blend; the pack hairstyles
// (Hair_Buzzed, Hair_SimpleParted, Hair_Long) stay recipe-built from the catalog, because a third-party mesh stays out
// of the .blend (Decision 3.1.3). Every piece gets the Ranger's build keys (facial hair also the age keys and, #856, the
// face option and face control keys) through the same operations as the Ranger build, is skinned to a `Head` joint at
// the head's rest pose with its accessory chain joints below it, and ships its textures as KTX2. A piece attaches to a
// figure on the Ranger rig through the existing `head.hair` and `head.armor` sockets (they are the inverse of the head's
// rest transform, so the piece's `Head` lands on the figure's `Head`), or by binding its joints to the figure's by name.
// #856: hairstyles also come fitted to the female head, as the `female` variant of the same entry; the male variants
// (`hair-1`, `hair-2`, `default`) are as before. <directory> becomes the object-store root; the bundle is exported to
// <directory>/bundle and packed to <directory>/hair.kit.tar.
import path from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { Logger, MathUtils, NodeIO, type Document } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { prune } from "@gltf-transform/functions";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { readAuthoredBlenderSource, readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { runBlenderRecipe } from "../src/blender-recipe-run.js";
import { canonicalJson } from "../src/canonical.js";
import { createAssetCatalog } from "../src/catalog.js";
import { importAssetCatalogStorageSource } from "../src/catalog-storage.js";
import { FACE_CONTROL_TARGETS, applyFaceControls, authorFaceControls } from "../src/face-controls.js";
import { FACE_MORPH_TARGETS, addFaceVariants, transferMorphTargets } from "../src/face-variants.js";
import { withoutTextures } from "../src/gltf-without-textures.js";
import { sha256Bytes } from "../src/hash.js";
import { RANGER_BEARD_CHAINS, RANGER_HAIR_CHAINS, addSecondaryChains, invert, type SecondaryChain, type SecondaryChainSpec } from "../src/humanoid-secondary.js";
import { RANGER_FEMALE_PROPORTIONS, reproportionSockets, type RestChange } from "../src/humanoid-proportions.js";
import { exportKitBundle, ktx2Asset, runKitCli, single, triangles, withKtx2Cache } from "../src/kit-bundle.js";
import {
  VARIETY_AGE_TARGETS, VARIETY_BEARDS, VARIETY_BUILD_TARGETS, VARIETY_HAIRSTYLES, VARIETY_MATCH_TOLERANCE, applyVarietyKeys, authorVarietyKeys,
} from "../src/male-variety.js";
import type { AssetRef } from "../src/operations.js";
import {
  RANGER_APPEARANCE, RANGER_FEMALE_SOCKETS_DESCRIPTOR, RANGER_FIGURES, RANGER_HAIR_TINTS, RANGER_HEAD_RECIPE, RANGER_HIPS, RANGER_PEASANT_OUTFITS,
  RANGER_SOCKETS_DESCRIPTOR, RANGER_TEXTURE_POLICY, mergeStaticGltfJson,
} from "../src/ranger-figure.js";
import { cachedCompose, cachedExtract, cachedImport, cachedSubset, cachedTextureResize } from "./cached-operations.ts";
import { rangerSourceImporter } from "./ranger-sources.ts";
import { TERRAIN_KTX2, slotKtx2Encoding } from "../src/ktx2-encodings.js";
import { useSharedGenerationCache } from "./generation-cache.ts";

type Json = Record<string, any>;
type AuthoredOutput = "hair" | "beards" | "hair-female";
export type HairFit = "male" | "female";

/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const HAIR_RELEASE = "hair-kit";
export const HAIR_TAR_NAME = "hair.kit.tar";
export const HAIR_GEOMETRY = "assets/authored/hair-kit.blend";
export const HAIR_DESCRIPTOR_SCHEMA = "hair-kit-descriptor-v1";
export const HAIR_DESCRIPTOR_ATTACHMENT = "hair-descriptor";
/** The figure whose rig and sockets the male variants share (the beards and the male hairstyles). */
export const HAIR_FIGURE = RANGER_FIGURES.male.key;
/** The joint every piece is skinned to. */
export const HAIR_HEAD_JOINT = "Head";
export const HAIR_SOCKET = "head.hair";
export const BEARD_SOCKET = "head.armor";
/** The `hair-1`/`hair-2` variants of a pack hairstyle; a hand-modelled style and a beard ship their own one variant. */
export const HAIR_PACK_VARIANTS = ["hair-1", "hair-2"] as const;
export const HAIR_AUTHORED_VARIANT = "hair-1";
export const BEARD_VARIANT = "default";
/** #856: a hairstyle fitted to the female head is the `female` variant of the same entry. */
export const HAIR_FEMALE_VARIANT = "female";
/** The two heads the pieces are fitted to: the figures with that head (the Ranger and the generic body) and its sockets. */
export const HAIR_FITS = {
  male: { figure: RANGER_FIGURES.male.key, figures: [RANGER_FIGURES.male.key, "humanoid.body.male"], sockets: RANGER_SOCKETS_DESCRIPTOR },
  female: { figure: RANGER_FIGURES.female.key, figures: [RANGER_FIGURES.female.key, "humanoid.body.female"], sockets: RANGER_FEMALE_SOCKETS_DESCRIPTOR },
} as const satisfies Record<HairFit, { figure: string; figures: readonly string[]; sockets: string }>;
/** The hairstyles' tintable material prefix (the leather tie of `hair.tied` keeps its colour). */
const TINT_PREFIX = "MI_Hair";
const POLICY = { allowedValidatorWarnings: ["NODE_SKINNED_MESH_NON_ROOT", "MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"] };
const UBC = "quaternius.universal-base-characters-standard";
const UBC_HAIR_DIR = "Universal Base Characters[Standard]/Hairstyles/Origin at 0/glTF (Godot)";
const hairKey = (style: string) => `hair.${style.replace(/^Hair_/, "").replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase()}`;

/** A pack hairstyle's entry key, as the Ranger's descriptor names it. */
export const HAIR_PACK_STYLES = RANGER_APPEARANCE.male.hair.map((style) => ({ style, key: hairKey(style) }));

/** #856: the hand-modelled hairstyles added to the four #380 ones, each fitted to both heads in the .blend. */
export const HAIR_NEW_STYLES = Object.freeze({
  "hair.bob": "Bob", "hair.flowing": "Long and loose", "hair.pixie": "Pixie cut", "hair.ponytail": "High ponytail",
  "hair.bun": "Low bun", "hair.braid": "Single braid", "hair.topknot": "Topknot", "hair.crown-braid": "Crown braid",
} as const);
/** Every hand-modelled hairstyle, in descriptor order. */
export const HAIR_AUTHORED_STYLES: readonly string[] = Object.freeze([...VARIETY_HAIRSTYLES, ...Object.keys(HAIR_NEW_STYLES)]);
/** Every hairstyle's label (the #517 styles had none in the descriptor). */
export const HAIR_LABELS: Readonly<Record<string, string>> = Object.freeze({
  "hair.buzzed": "Buzzed", "hair.simple-parted": "Parted", "hair.long": "Long", "hair.balding": "Balding", "hair.receding": "Receding",
  "hair.swept": "Swept back", "hair.tied": "Tied back", ...HAIR_NEW_STYLES,
});
/**
 * #856: the existing hairstyles with a female fit. A pack style moves its male piece onto the female head
 * (adapters/blender/hair_refit.py), except `hair.long`, which is the pack's own Hair_Long without the male crown (the
 * mesh the female figure wears). The hand-modelled `hair.swept` and `hair.tied` are refitted the same way. `hair.balding`
 * and `hair.receding` stay male-only.
 */
export const HAIR_REFIT_STYLES = Object.freeze(["hair.buzzed", "hair.simple-parted", "hair.swept", "hair.tied"] as const);
/** #856: the facial hair added to the six #380 beards (male head only). */
export const HAIR_NEW_BEARDS = Object.freeze({
  "beard.stubble": "Heavy stubble", "beard.chinstrap": "Chinstrap", "beard.mutton-chops": "Mutton chops", "beard.van-dyke": "Van Dyke",
  "beard.handlebar": "Handlebar moustache", "beard.horseshoe": "Horseshoe moustache", "beard.braided": "Braided beard", "beard.forked": "Forked beard",
} as const);
export const HAIR_BEARDS: Readonly<Record<string, string>> = Object.freeze({ ...VARIETY_BEARDS, ...HAIR_NEW_BEARDS });
/**
 * The hair tints as linear base colour factors over the grey hair textures: the Ranger's four (ids and values unchanged)
 * and, #856, more natural shades with red, white and two darker browns.
 */
export const HAIR_TINTS: Readonly<Record<string, readonly [number, number, number]>> = Object.freeze({
  ...RANGER_HAIR_TINTS,
  "dark-brown": [0.07, 0.035, 0.016], chestnut: [0.27, 0.12, 0.05], auburn: [0.34, 0.085, 0.03], red: [0.6, 0.19, 0.055],
  "strawberry-blond": [0.72, 0.42, 0.24], "ash-blond": [0.52, 0.47, 0.38], white: [1, 1, 0.97],
});
/** The face targets a beard may follow (adapters/blender/hair_face_follow.py): the #348 face options and #854 controls. */
export const HAIR_FACE_TARGETS: readonly string[] = Object.freeze([...FACE_MORPH_TARGETS, ...FACE_CONTROL_TARGETS]);

/**
 * #856: the chains of the new pieces, on the male head (the female fit's heights move with her head). A `radius`
 * chain's axis is measured on each fit's piece, round the hair below `top`.
 */
export const HAIR_KIT_CHAINS: Record<string, SecondaryChainSpec[]> = {
  "hair.flowing": [{ id: "hair.back", kind: "hair", parent: "hair_root", prefix: "hair_back", nodes: ["hair.flowing"], top: 1.68, count: 3, minSegment: 0.05,
    direction: 180, axis: [0, -0.02], select: { type: "sector", power: 2 }, rampLength: 0.05, swingLimitDegrees: 15 }],
  "hair.bob": [{ id: "hair.back", kind: "hair", parent: "hair_root", prefix: "hair_back", nodes: ["hair.bob"], top: 1.68, count: 2, minSegment: 0.04,
    direction: 180, axis: [0, -0.02], select: { type: "sector", power: 2 }, rampLength: 0.04, swingLimitDegrees: 12 }],
  "hair.ponytail": [{ id: "hair.tail", kind: "hair", parent: "hair_root", prefix: "hair_tail", nodes: ["hair.ponytail"], top: 1.74, count: 3, minSegment: 0.05,
    direction: 180, axis: [0, -0.12], select: { type: "radius", radius: 0.028 }, rampLength: 0.03, swingLimitDegrees: 25 }],
  "hair.braid": [{ id: "hair.tail", kind: "hair", parent: "hair_root", prefix: "hair_tail", nodes: ["hair.braid"], top: 1.62, count: 3, minSegment: 0.06,
    direction: 180, axis: [0, -0.1], select: { type: "radius", radius: 0.03 }, rampLength: 0.03, swingLimitDegrees: 25 }],
  "beard.braided": [{ id: "beard", kind: "beard", parent: "beard_root", prefix: "beard", nodes: ["beard.braided"], top: 1.55, count: 2, minSegment: 0.06,
    direction: 0, axis: [0, -0.02], select: { type: "all" }, rampLength: 0.04, swingLimitDegrees: 12 }],
  "beard.forked": [{ id: "beard", kind: "beard", parent: "beard_root", prefix: "beard", nodes: ["beard.forked"], top: 1.57, count: 2, minSegment: 0.08,
    direction: 0, axis: [0, -0.02], select: { type: "all" }, rampLength: 0.04, swingLimitDegrees: 12 }],
};

export function createHairKitAssetSpec({ output, scriptSha256, kitSha256, materialSha256, blenderVersion }: {
  output: AuthoredOutput; scriptSha256: string; kitSha256: string; materialSha256: string; blenderVersion: string;
}) {
  return blenderScriptSpec({
    assetId: `hair.kit.${output}`,
    inputs: {
      script: { path: "hair_kit.py", sha256: scriptSha256 }, kit: { path: "hair-kit.blend", sha256: kitSha256 },
      material: { path: "material.glb", sha256: materialSha256 },
    },
    blenderVersion, arguments: { schemaVersion: 1, output }, output: "hair.glb",
  });
}

/**
 * What the pieces are fitted against, built like the Ranger build builds it (same members, operations and parameters,
 * so the shared cache serves both builds): per fit the fit target (the Peasant outfit and the plain head on the Ranger
 * skeleton), the Ranger rig and its head part; and every pack hairstyle as the Ranger imports it, its crown merged in,
 * plus (#856) the female figure's own Hair_Long.
 */
export async function hairFitParts(root: string, log: (line: string) => void = () => {}) {
  const repository = path.resolve(import.meta.dir, "..");
  const json = async (file: string) => JSON.parse(await Bun.file(path.join(repository, file)).text());
  const [providers, sources, storage] = [await json("catalog/providers.json"), await json("catalog/sources.json"), await json("catalog/storage.json")];
  const rawSources: Json[] = sources.sources;
  const catalog = createAssetCatalog({ providers: providers.providers, sources: sources.sources });
  const memberId = ({ archive, path: memberPath }: { archive: string; path: string }) => {
    const matches = rawSources.filter((source) => source.archiveMember?.archive === archive && source.archiveMember?.path === memberPath);
    if (matches.length !== 1) throw new Error(`'${memberPath}' must be registered exactly once`);
    return matches[0]!.id as string;
  };
  const resourceId = (archive: string, gltfId: string, uri: string) => {
    const substitutes = rawSources.filter((source) => source.metadata?.substitutesFor?.some((entry: Json) => entry.member === gltfId && entry.uri === uri));
    if (substitutes.length === 1) return substitutes[0]!.id as string;
    const matches = rawSources.filter((source) => source.archiveMember?.archive === archive && path.posix.basename(source.archiveMember.path) === uri);
    if (matches.length !== 1) throw new Error(`URI '${uri}' must resolve to exactly one member`);
    return matches[0]!.id as string;
  };
  const member = async (sourceId: string) =>
    (await importAssetCatalogStorageSource({ catalog, storage, sourceId, storageRoot: repository, objectStoreRoot: root })).asset as AssetRef;
  const importGltf = async (entry: { archive: string; path: string }) => {
    const gltfId = memberId(entry);
    const source = await member(gltfId);
    const document = JSON.parse((await resolveAssetObject(root, source)).toString("utf8"));
    const uris: string[] = [...(document.buffers ?? []), ...(document.images ?? [])].map((item: Json) => item.uri);
    const resources: AssetRef[] = [];
    for (const uri of uris) resources.push(await member(resourceId(entry.archive, gltfId, uri)));
    return single(await cachedImport(root, { inputs: { source, resources }, parameters: { resourceUris: uris, policy: POLICY } }));
  };
  // The woman's sources take her rest proportions as they are imported (#561, #846: her Head joint 1.476 m up, her head
  // 0.96 of its source), as for her Ranger and generic body, so her fit lands on the head those figures have.
  const womanSources = await rangerSourceImporter(root, "female");
  const fit = async (figure: HairFit) => {
    const shape = RANGER_FIGURES[figure];
    const load = figure === "female" ? womanSources.importGltf : importGltf;
    log(`import the ${figure} Ranger outfit and body, head subset, rig and fit target`);
    const outfit = await load(shape.outfit);
    const body = await load(shape.body);
    const head = single(await cachedSubset(root, { inputs: { source: body }, parameters: { ...RANGER_HEAD_RECIPE, keepMeshes: [...shape.headMeshes] } }));
    const composed = single(await cachedCompose(root, { inputs: { skeleton: outfit, parts: [head] }, parameters: { policy: POLICY } }));
    const targetRig = single(await cachedExtract(root, { inputs: { source: composed }, parameters: { hipsJoint: RANGER_HIPS.target, policy: POLICY } }), "rig");
    const peasant = await load(RANGER_PEASANT_OUTFITS[figure]);
    const fitTarget = single(await cachedCompose(root, { inputs: { skeleton: peasant, parts: [head] }, parameters: { policy: POLICY } }));
    return { head, targetRig, fitTarget };
  };
  const male = await fit("male");
  const female = { ...await fit("female"), change: womanSources.restChange()! };

  log("import the pack hairstyles (scene.import.gltf@2)");
  const hairEntry = (style: string) => ({ archive: UBC, path: `${UBC_HAIR_DIR}/${style}.gltf` });
  const look = RANGER_APPEARANCE.male;
  const importHair = async (style: string) => {
    const crown = (look.crowns as Record<string, string>)[style];
    if (!crown) return importGltf(hairEntry(style));
    const entries = [hairEntry(style), hairEntry(crown)];
    const merged = await Promise.all(entries.map(async (entry) => {
      const gltfId = memberId(entry), first = await member(gltfId);
      const document = JSON.parse((await resolveAssetObject(root, first)).toString("utf8"));
      const buffer = new Uint8Array(await resolveAssetObject(root, await member(resourceId(UBC, gltfId, document.buffers[0].uri))));
      const images = await Promise.all(document.images.map((image: Json) => member(resourceId(UBC, gltfId, image.uri))));
      return { first, json: document, buffer, images, imageUris: document.images.map((image: Json) => image.uri as string) };
    }));
    const bufferUri = `${style}_${crown}.bin`;
    const packed = mergeStaticGltfJson(merged, bufferUri);
    const { first } = merged[0]!;
    const source = (await storeAssetObject(root, { bytes: Buffer.from(JSON.stringify(packed.json)), kind: first.kind, mediaType: first.mediaType })).asset;
    const buffer = (await storeAssetObject(root, { bytes: Buffer.from(packed.buffer), kind: "buffer", mediaType: "application/octet-stream" })).asset;
    return single(await cachedImport(root, { inputs: { source, resources: [buffer, ...merged.flatMap(({ images }) => images)] },
      parameters: { resourceUris: [bufferUri, ...merged.flatMap(({ imageUris }) => imageUris)], policy: POLICY } }));
  };
  const hair = await Promise.all(HAIR_PACK_STYLES.map(async ({ style, key }) => ({ key, style, imported: await importHair(style) })));
  // The female figure's long hair is the pack's Hair_Long on its own, as her Ranger bundle wears it (the build moves it
  // with her head, `followHerHead`).
  const femaleLong = await importGltf(hairEntry("Hair_Long"));
  return { fitTarget: male.fitTarget, targetRig: male.targetRig, head: male.head, female, hair, femaleLong };
}

/**
 * A figure's head rest transform: the inverse of its `head.hair` socket. The woman's sockets descriptor is her source's;
 * with her rest `change` (#561) it is her socket as her figures ship it, as the Ranger build writes it.
 */
export async function headRest(fit: HairFit = "male", change?: RestChange) {
  let descriptor = JSON.parse(await readFile(path.resolve(import.meta.dir, "..", HAIR_FITS[fit].sockets), "utf8"));
  if (fit === "female" && change) descriptor = reproportionSockets(descriptor, change, RANGER_FEMALE_PROPORTIONS);
  const socket = (descriptor.sockets as Json[]).find((entry) => entry.id === HAIR_SOCKET);
  if (!socket || socket.joint !== HAIR_HEAD_JOINT) throw new Error(`the ${fit} sockets descriptor has no ${HAIR_SOCKET} socket on ${HAIR_HEAD_JOINT}`);
  // To the micrometre, as the sockets descriptors write it (her reproportioned socket carries float noise).
  const at = (socket.translation as number[]).map((value) => Math.round(value * 1e6) / 1e6 + 0);
  const matrix = MathUtils.compose(at as never, socket.rotation, [1, 1, 1], new Array(16) as never) as unknown as number[];
  const translation: [number, number, number] = [0, 0, 0], rotation: [number, number, number, number] = [0, 0, 0, 1], scale: [number, number, number] = [1, 1, 1];
  MathUtils.decompose(invert(matrix) as never, translation, rotation, scale);
  return { translation, rotation, bindMatrix: matrix, socket: { id: HAIR_SOCKET, translation: at, rotation: socket.rotation as number[] } };
}

/** Skins every mesh of `document` to a new `Head` joint at the head's rest pose, every vertex fully on it. */
export function bindToHead(document: Document, head: { translation: number[]; rotation: number[]; bindMatrix: number[] }) {
  const root = document.getRoot();
  const buffer = root.listBuffers()[0] ?? document.createBuffer();
  const joint = document.createNode(HAIR_HEAD_JOINT).setTranslation(head.translation as never).setRotation(head.rotation as never);
  (root.getDefaultScene() ?? root.listScenes()[0]!).addChild(joint);
  const ibm = document.createAccessor().setType("MAT4").setArray(new Float32Array(head.bindMatrix)).setBuffer(buffer);
  const skin = document.createSkin(`${HAIR_HEAD_JOINT}-skin`).addJoint(joint).setSkeleton(joint).setInverseBindMatrices(ibm);
  for (const node of root.listNodes()) {
    if (!node.getMesh()) continue;
    if (node.getParentNode()) throw new Error(`piece node ${node.getName()} must be a scene root (it would inherit a transform once skinned)`);
    if (![...node.getTranslation(), ...node.getRotation(), ...node.getScale()].every((value, index) => Math.abs(value - [0, 0, 0, 0, 0, 0, 1, 1, 1, 1][index]!) < 1e-6)) {
      throw new Error(`piece node ${node.getName()} must sit at the origin, as the socket contract assumes`);
    }
    node.setSkin(skin);
    for (const primitive of node.getMesh()!.listPrimitives()) {
      const count = primitive.getAttribute("POSITION")!.getCount();
      const weights = new Float32Array(count * 4);
      for (let index = 0; index < count; index += 1) weights[index * 4] = 1;
      primitive.setAttribute("JOINTS_0", document.createAccessor().setType("VEC4").setArray(new Uint16Array(count * 4)).setBuffer(buffer));
      primitive.setAttribute("WEIGHTS_0", document.createAccessor().setType("VEC4").setArray(weights).setBuffer(buffer));
    }
  }
}

/** The piece named `name` alone: its mesh node and materials, everything else pruned. */
async function pieceOf(root: string, asset: AssetRef, name: string) {
  const io = new NodeIO();
  const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, asset)));
  document.setLogger(new Logger(Logger.Verbosity.ERROR));
  for (const node of document.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh || node.getName() === name) continue;
    node.dispose();
    for (const primitive of mesh.listPrimitives()) {
      for (const target of primitive.listTargets()) target.dispose();
      primitive.dispose();
    }
    mesh.dispose();
  }
  await document.transform(prune({ keepExtras: true }));
  return (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: asset.kind, mediaType: asset.mediaType, metadata: { operation: "hair-kit-piece-v1", piece: name, source: asset.sha256 } })).asset;
}

/** The chains a piece gets on the male head, moved from the Ranger's `hair_root`/`beard_root` onto the `Head` joint. */
export function chainsFor(id: string): SecondaryChainSpec[] {
  const specs = HAIR_KIT_CHAINS[id] ?? RANGER_HAIR_CHAINS[id] ?? (RANGER_BEARD_CHAINS[0]!.nodes.includes(id) ? RANGER_BEARD_CHAINS.map((spec) => ({ ...spec, nodes: [id], anchor: [id] })) : []);
  return specs.map((spec) => ({ ...spec, parent: HAIR_HEAD_JOINT }));
}

/**
 * The chains a piece's fit gets. On the female head `femaleHeight(top, own)` moves each chain's height onto her head:
 * from the male head's, or (`own`, the pack's own Hair_Long, which the pack placed for her source head) from her
 * source's. A `radius` chain's axis (and every chain of a #856 piece) is centred on the hair below `top` of that fit's
 * piece.
 */
export function chainsForFit(id: string, fit: HairFit, femaleHeight: (top: number, own: boolean) => number, document?: Document): SecondaryChainSpec[] {
  const own = id === "hair.long";
  const measured = id in HAIR_KIT_CHAINS || fit === "female";
  return chainsFor(id).map((spec) => {
    const top = fit === "female" ? Math.round(femaleHeight(spec.top, own) * 1e4) / 1e4 : spec.top;
    let axis = spec.axis;
    if (document && measured && spec.select.type === "radius") {
      const points = document.getRoot().listNodes().filter((node) => spec.nodes.includes(node.getName()) && node.getMesh())
        .flatMap((node) => node.getMesh()!.listPrimitives().flatMap((primitive) => {
          const position = primitive.getAttribute("POSITION")!, out: number[][] = [];
          for (let index = 0; index < position.getCount(); index += 1) out.push(position.getElement(index, []));
          return out;
        }));
      // The lower half of the hair below `top`: the tail or braid itself, clear of the cap on the back of the head.
      const hem = Math.min(...points.map((p) => p[1]!));
      const tail = points.filter((p) => p[1]! < (top + hem) / 2);
      if (tail.length) axis = [tail.reduce((sum, p) => sum + p[0]!, 0) / tail.length, tail.reduce((sum, p) => sum + p[2]!, 0) / tail.length];
    }
    return { ...spec, top, axis: [Math.round(axis[0] * 1e4) / 1e4, Math.round(axis[1] * 1e4) / 1e4] as [number, number] };
  });
}

/** A morph target position delta under this (metres) does not show; it is written as zero. */
export const HAIR_MORPH_EPSILON = 5e-5;
/** A normal delta under this length does not show either. */
const NORMAL_EPSILON = 2e-3;

/**
 * #856: every morph target keeps only the deltas that show. Position deltas under `HAIR_MORPH_EPSILON` and normal
 * deltas of vertices that do not move (or turn by less than `NORMAL_EPSILON`) become zero, and a target whose deltas
 * are mostly zero is written sparse, so the hair's many body keys (which barely touch the head) cost little to download.
 */
export function compactMorphs(document: Document) {
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    for (const target of primitive.listTargets()) {
      const position = target.getAttribute("POSITION"), normal = target.getAttribute("NORMAL");
      if (!position) continue;
      const p = new Float32Array(position.getArray()!), n = normal ? new Float32Array(normal.getArray()!) : undefined;
      let moved = 0, turned = 0;
      for (let index = 0; index < p.length; index += 3) {
        const still = Math.hypot(p[index]!, p[index + 1]!, p[index + 2]!) < HAIR_MORPH_EPSILON;
        if (still) p.fill(0, index, index + 3);
        else moved += 1;
        if (n) {
          if (still || Math.hypot(n[index]!, n[index + 1]!, n[index + 2]!) < NORMAL_EPSILON) n.fill(0, index, index + 3);
          else turned += 1;
        }
      }
      position.setArray(p).setSparse(moved * 6 < p.length);
      if (normal && n) normal.setArray(n).setSparse(turned * 6 < n.length);
    }
  }
}

/** `asset` skinned to the head joint with its accessory chains; returns it and the chains that took weight. */
async function bindPiece(root: string, asset: AssetRef, id: string, head: Awaited<ReturnType<typeof headRest>>, fit: HairFit,
  femaleHeight: (top: number, own: boolean) => number) {
  const io = new NodeIO().setAllowNetwork(false);
  const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, asset)));
  const specs = chainsForFit(id, fit, femaleHeight, document);
  compactMorphs(document);
  bindToHead(document, head);
  const chains = specs.length ? addSecondaryChains(document, specs) : [];
  const glb = (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: asset.kind, mediaType: asset.mediaType,
    metadata: { operation: "hair-kit-bind-v1", source: asset.sha256, chains: sha256Bytes(Buffer.from(JSON.stringify(specs))) } })).asset;
  return { glb, chains };
}

/**
 * #856: pieces fitted to the woman's source head (the .blend's female fits), moved with her head to her proportioned rest
 * (#561, #846), as `followHead` moves her pack hair: about her Head joint, by its uniform scale.
 */
async function followHerHead(root: string, asset: AssetRef, change: RestChange) {
  const head = change.get(HAIR_HEAD_JOINT)!, scale = RANGER_FEMALE_PROPORTIONS.Head![0];
  const io = new NodeIO().setAllowNetwork(false);
  const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, asset)));
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    if (primitive.listTargets().length) throw new Error(`${mesh.getName()}: move a piece with her head before its keys`);
    const position = primitive.getAttribute("POSITION")!;
    const values = new Float32Array(position.getCount() * 3), p: number[] = [];
    for (let vertex = 0; vertex < position.getCount(); vertex += 1) {
      position.getElement(vertex, p);
      for (let axis = 0; axis < 3; axis += 1) values[vertex * 3 + axis] = head.after[axis]! + (p[axis]! - head.before[axis]!) * scale;
    }
    primitive.setAttribute("POSITION", document.createAccessor().setType("VEC3").setArray(values).setBuffer(position.getBuffer()));
  }
  await document.transform(prune({ keepExtras: true }));
  return (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: asset.kind, mediaType: asset.mediaType,
    metadata: { operation: "hair-kit-follow-head-v1", source: asset.sha256, head: { before: head.before, after: head.after, scale } } })).asset;
}

/** Runs one of the kit's own Blender recipes (`hair_refit.py`, `hair_face_follow.py`) on GLB inputs. */
async function runKitRecipe(root: string, script: string, label: string, inputs: Record<string, Uint8Array>, parameters: Json) {
  const source = await readBlenderRecipeSource(script);
  const declared: Record<string, { path: string; sha256: string }> = { script: { path: script, sha256: source.sha256 } };
  const files: Record<string, Uint8Array> = { [script]: source.bytes };
  for (const [name, bytes] of Object.entries(inputs)) {
    files[`${name}.glb`] = bytes;
    declared[name] = { path: `${name}.glb`, sha256: sha256Bytes(bytes) };
  }
  const spec = blenderScriptSpec({ assetId: `hair.kit.${label}`, inputs: declared as never, blenderVersion: source.blenderVersion, arguments: parameters, output: "out.glb" });
  return runBlenderRecipe(root, { workspace: path.join(root, "hair-kit", label), files, spec });
}

/**
 * #856: `asset` (pieces fitted to the male head, unkeyed) moved onto the female head: hair_refit.py authors the
 * `fit.female` shape key, and its deltas are baked into the shipped piece's positions and normals.
 */
async function refitFemale(root: string, asset: AssetRef, label: string, parts: Awaited<ReturnType<typeof hairFitParts>>) {
  const geometry = async (ref: AssetRef) => withoutTextures(new Uint8Array(await resolveAssetObject(root, ref)));
  const { glb: authored, observations } = await runKitRecipe(root, "hair_refit.py", `refit.${label}`,
    { source: await geometry(asset), male: await geometry(parts.fitTarget), female: await geometry(parts.female.fitTarget) }, { schemaVersion: 1 });
  const { glb } = await transferMorphTargets(new Uint8Array(await resolveAssetObject(root, asset)), new Uint8Array(await resolveAssetObject(root, authored)),
    ["fit.female"], { label, tolerance: 1e-4 });
  const io = new NodeIO().setAllowNetwork(false);
  const document = await io.readBinary(glb);
  for (const mesh of document.getRoot().listMeshes()) {
    const names: string[] = (mesh.getExtras() as Json).targetNames ?? [];
    const index = names.indexOf("fit.female");
    if (index < 0) continue;
    if (names.length !== 1) throw new Error(`${mesh.getName()}: a refitted piece carries no other morph targets`);
    for (const primitive of mesh.listPrimitives()) {
      const target = primitive.listTargets()[index]!;
      for (const semantic of ["POSITION", "NORMAL"] as const) {
        const base = primitive.getAttribute(semantic), delta = target.getAttribute(semantic);
        if (!base || !delta) continue;
        const values = new Float32Array(base.getCount() * 3), a: number[] = [], d: number[] = [];
        for (let vertex = 0; vertex < base.getCount(); vertex += 1) {
          base.getElement(vertex, a);
          delta.getElement(vertex, d);
          let v = [a[0]! + d[0]!, a[1]! + d[1]!, a[2]! + d[2]!];
          if (semantic === "NORMAL") {
            const length = Math.hypot(...v) || 1;
            v = v.map((value) => value / length);
          }
          values.set(v, vertex * 3);
        }
        primitive.setAttribute(semantic, document.createAccessor().setType("VEC3").setArray(values).setBuffer(base.getBuffer()));
      }
      primitive.removeTarget(target);
      target.dispose();
    }
    const extras = { ...(mesh.getExtras() as Json) };
    delete extras.targetNames;
    mesh.setExtras(extras);
  }
  await document.transform(prune({ keepExtras: true }));
  const baked = (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: asset.kind, mediaType: asset.mediaType,
    metadata: { operation: "hair-kit-refit-v1", source: asset.sha256, authored: authored.sha256 } })).asset;
  return { glb: baked, observations };
}

export async function buildHairKit({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const script = await readBlenderRecipeSource("hair_kit.py");
  const kit = await readAuthoredBlenderSource(HAIR_GEOMETRY);
  const parts = await hairFitParts(root, log);
  const heads = { male: await headRest("male"), female: await headRest("female", parts.female.change) };
  // A height on the male head (or, `own`, on her source head) as the same place on her proportioned head.
  const her = parts.female.change.get(HAIR_HEAD_JOINT)!, scale = RANGER_FEMALE_PROPORTIONS.Head![0];
  const femaleHeight = (top: number, own: boolean) => her.after[1] + (top - (own ? her.before[1] : heads.male.translation[1])) * scale;
  const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
  const resize = (asset: AssetRef) => cachedTextureResize(root, { inputs: { source: asset }, parameters: { ...RANGER_TEXTURE_POLICY, policy: POLICY } }).then((result) => single(result));

  type Variant = { id: string; asset: AssetRef; fit: HairFit; chains: SecondaryChain[]; nodes: string[]; materials: string[] };
  type Piece = {
    id: string; kind: "hair" | "beard"; label: string; source: string; socket: string; variants: Variant[];
    tintMaterials: string[]; fixedMaterials: string[]; nodes: string[]; ages: boolean; face: string[];
  };
  const pieces = new Map<string, Piece>();
  const materials = async (asset: AssetRef) => (await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, asset)))).getRoot().listMaterials().map((material) => material.getName());
  const meshNodes = async (asset: AssetRef) => (await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, asset)))).getRoot().listNodes().filter((node) => node.getMesh()).map((node) => node.getName()).sort();
  const tint = (names: string[]) => names.filter((name) => name.startsWith(TINT_PREFIX));
  const fixed = (names: string[]) => names.filter((name) => !name.startsWith(TINT_PREFIX)).sort();
  const variety: Json = {};
  const refits: Json = {};
  const keys = async (label: string, asset: AssetRef, fit: HairFit, age = false) => {
    const authored = await authorVarietyKeys(root, label, { mode: "item", source: asset, body: fit === "male" ? parts.fitTarget : parts.female.fitTarget, age,
      ...(fit === "female" ? { figure: "female" as const } : {}) });
    variety[label] = authored.observations;
    return authored.bytes;
  };
  const add = async (piece: Omit<Piece, "variants" | "tintMaterials" | "fixedMaterials" | "nodes">, variant: { id: string; asset: AssetRef; fit: HairFit }) => {
    const { glb, chains } = await bindPiece(root, variant.asset, piece.id, heads[variant.fit], variant.fit, femaleHeight);
    let entry = pieces.get(piece.id);
    if (!entry) {
      const names = await materials(glb);
      entry = { ...piece, variants: [], tintMaterials: tint(names), fixedMaterials: fixed(names), nodes: await meshNodes(glb) };
      pieces.set(piece.id, entry);
    }
    entry.variants.push({ id: variant.id, asset: glb, fit: variant.fit, chains, nodes: await meshNodes(glb), materials: await materials(glb) });
  };

  // The pack hairstyles: the Ranger's import, resize and build keys, then the head skin; #856 adds their female fits.
  for (const { key, style, imported } of parts.hair) {
    log(`build keys on ${key} (adapters/blender/male_variety.py, #380)`);
    const resized = await resize(imported);
    const authored = await authorVarietyKeys(root, key, { mode: "item", source: resized, body: parts.fitTarget });
    variety[key] = authored.observations;
    const keyed = await applyVarietyKeys(root, resized, authored.bytes, key);
    const base = { id: key, kind: "hair" as const, label: HAIR_LABELS[key]!, source: style, socket: HAIR_SOCKET, ages: false, face: [] };
    for (const id of HAIR_PACK_VARIANTS) await add(base, { id, asset: keyed.glb, fit: "male" });
    // A pack style's two variant names carry one asset; bind it once.
    const entry = pieces.get(key)!;
    entry.variants[1] = { ...entry.variants[1]!, asset: entry.variants[0]!.asset, chains: entry.variants[0]!.chains };
    log(`fit ${key} to the female head (adapters/blender/hair_refit.py, #856)`);
    let female: AssetRef;
    if (key === "hair.long") {
      female = await followHerHead(root, await resize(parts.femaleLong), parts.female.change);
    } else {
      const refit = await refitFemale(root, resized, key, parts);
      refits[key] = refit.observations;
      female = refit.glb;
    }
    const femaleKeys = await keys(`${key}.female`, female, "female");
    await add(base, { id: HAIR_FEMALE_VARIANT, asset: (await applyVarietyKeys(root, female, femaleKeys, `${key}.female`)).glb, fit: "female" });
  }

  // The hand-modelled pieces: the authored geometry wearing the pack's MI_Hair_1, keyed, resized and split per piece.
  const material = parts.hair.find(({ key }) => key === "hair.buzzed")!.imported;
  const materialBytes = new Uint8Array(await resolveAssetObject(root, material));
  const authored = async (output: AuthoredOutput) => {
    log(`build the authored ${output} (external.blender.script@1 hair kit recipe)`);
    const { glb, observations } = await runBlenderRecipe(root, {
      workspace: path.join(root, "hair-kit", output),
      files: { "hair_kit.py": script.bytes, "hair-kit.blend": kit.bytes, "material.glb": materialBytes },
      spec: createHairKitAssetSpec({ output, scriptSha256: script.sha256, kitSha256: kit.sha256, materialSha256: sha256Bytes(materialBytes), blenderVersion: script.blenderVersion }),
    });
    const fit: HairFit = output === "hair-female" ? "female" : "male";
    const cached = single(await cachedImport(root, { inputs: { source: glb }, parameters: { policy: POLICY } }));
    // #856: the female fits were grown on her source head; they follow it to her proportioned head.
    const imported = fit === "female" ? await followHerHead(root, cached, parts.female.change) : cached;
    log(`build${output === "beards" ? " and age" : ""} keys on the authored ${output} (adapters/blender/male_variety.py, #380)`);
    const label = `hair.kit.${output}`;
    const bytes = await keys(label, imported, fit, output === "beards");
    const resized = await resize(imported);
    let keyed = (await applyVarietyKeys(root, resized, bytes, label)).glb;
    let follows: Json = {};
    if (output === "beards") {
      // #856: the beards follow the face options and controls of the head they are fitted to.
      log("beards follow the face options and controls (adapters/blender/hair_face_follow.py, #856)");
      const face = await addFaceVariants(root, parts.head, "hair-kit.male");
      const controls = await authorFaceControls(root, parts.head, "hair-kit.male");
      const head = (await applyFaceControls(root, face.glb, controls.authored)).glb;
      const followed = await runKitRecipe(root, "hair_face_follow.py", "face-follow",
        { head: await withoutTextures(new Uint8Array(await resolveAssetObject(root, head))), source: await withoutTextures(new Uint8Array(await resolveAssetObject(root, imported))) },
        { schemaVersion: 1, targets: [...HAIR_FACE_TARGETS] });
      follows = followed.observations.beards;
      const transferred = await transferMorphTargets(new Uint8Array(await resolveAssetObject(root, keyed)), new Uint8Array(await resolveAssetObject(root, followed.glb)),
        HAIR_FACE_TARGETS, { label, tolerance: VARIETY_MATCH_TOLERANCE });
      keyed = (await storeAssetObject(root, { bytes: transferred.glb, kind: keyed.kind, mediaType: keyed.mediaType,
        metadata: { operation: "hair-kit-face-follow-v1", source: keyed.sha256, authored: followed.glb.sha256 } })).asset;
    }
    return { imported: resized, keyed, pieces: observations.pieces as Json[], follows };
  };
  const addAuthored = async (built: Awaited<ReturnType<typeof authored>>, kind: "hair" | "beard", socket: string, variant: string, fit: HairFit, ids: readonly string[]) => {
    const records = new Map(built.pieces.map((piece) => [piece.node as string, piece]));
    for (const id of ids) {
      if (!records.has(id)) throw new Error(`the authored geometry has no piece ${id}${fit === "female" ? " (female fit)" : ""}`);
      const label = kind === "beard" ? HAIR_BEARDS[id]! : HAIR_LABELS[id]!;
      const face = kind === "beard" ? HAIR_FACE_TARGETS.filter((name) => name in (built.follows[id] ?? {})) : [];
      await add({ id, kind, label, source: "authored", socket, ages: kind === "beard", face }, { id: variant, asset: await pieceOf(root, built.keyed, id), fit });
    }
  };
  const hair = await authored("hair");
  await addAuthored(hair, "hair", HAIR_SOCKET, HAIR_AUTHORED_VARIANT, "male", HAIR_AUTHORED_STYLES);
  // #856: the refitted female fits of the hand-modelled #380 styles, then the new styles' own female fits.
  for (const id of HAIR_REFIT_STYLES.filter((style) => (VARIETY_HAIRSTYLES as readonly string[]).includes(style))) {
    log(`fit ${id} to the female head (adapters/blender/hair_refit.py, #856)`);
    const refit = await refitFemale(root, await pieceOf(root, hair.imported, id), id, parts);
    refits[id] = refit.observations;
    const bytes = await keys(`${id}.female`, refit.glb, "female");
    await add({ id, kind: "hair", label: HAIR_LABELS[id]!, source: "authored", socket: HAIR_SOCKET, ages: false, face: [] },
      { id: HAIR_FEMALE_VARIANT, asset: (await applyVarietyKeys(root, refit.glb, bytes, `${id}.female`)).glb, fit: "female" });
  }
  const femaleHair = await authored("hair-female");
  await addAuthored(femaleHair, "hair", HAIR_SOCKET, HAIR_FEMALE_VARIANT, "female", Object.keys(HAIR_NEW_STYLES));
  await addAuthored(await authored("beards"), "beard", BEARD_SOCKET, BEARD_VARIANT, "male", Object.keys(HAIR_BEARDS));

  // Descriptor order: the pack styles, the hand-modelled styles, then the beards.
  const ordered = [...HAIR_PACK_STYLES.map(({ key }) => key), ...HAIR_AUTHORED_STYLES, ...Object.keys(HAIR_BEARDS)].map((id) => pieces.get(id)!);

  log("encode every texture as KTX2 (ktx create, TERRAIN_KTX2)");
  const delivered = await withKtx2Cache("hair-kit", async (cache) => {
    const out = new Map<string, AssetRef>();
    for (const piece of ordered) for (const { asset } of piece.variants) {
      if (!out.has(asset.sha256)) out.set(asset.sha256, await ktx2Asset(root, asset, cache, { slotEncoding: slotKtx2Encoding }));
    }
    return out;
  });
  const shipped = (asset: AssetRef) => delivered.get(asset.sha256)!;
  const documents = new Map<string, Document>();
  for (const asset of delivered.values()) documents.set(asset.sha256, await io.readBinary(new Uint8Array(await resolveAssetObject(root, asset))));

  log("write the hair-kit descriptor");
  const fitRecord = (piece: Piece, fit: HairFit) => {
    const variants = piece.variants.filter((variant) => variant.fit === fit);
    if (!variants.length) return undefined;
    const chains = variants[0]!.chains;
    return {
      variants: variants.map(({ id }) => id), nodes: variants[0]!.nodes, tintMaterials: tint(variants[0]!.materials),
      joints: [HAIR_HEAD_JOINT, ...chains.flatMap((chain) => chain.joints)],
      ...(chains.length ? { secondary: chains } : {}),
      triangles: triangles(documents.get(shipped(variants[0]!.asset).sha256)!),
    };
  };
  const record = (piece: Piece) => {
    const male = fitRecord(piece, "male")!, female = fitRecord(piece, "female");
    return {
      id: piece.id, entry: piece.id, kind: piece.kind, label: piece.label, source: piece.source, nodes: piece.nodes,
      socket: piece.socket, joint: HAIR_HEAD_JOINT,
      // The top-level fields describe the male fit, as before #856; `fits` has each fit's variants, joints and chains.
      joints: male.joints,
      variants: male.variants,
      tintMaterials: piece.tintMaterials, fixedMaterials: piece.fixedMaterials,
      // No piece covers head geometry: the head mesh, eyes and eyebrows stay as they are.
      hides: [] as string[],
      ...(piece.kind === "hair" ? { requires: { "outfit.hood": false } } : {}),
      ...(male.secondary ? { secondary: male.secondary } : {}),
      morphs: { build: VARIETY_BUILD_TARGETS, ...(piece.ages ? { age: VARIETY_AGE_TARGETS } : {}), ...(piece.face.length ? { face: piece.face } : {}) },
      triangles: male.triangles,
      fits: { male, ...(female ? { female } : {}) },
    };
  };
  const tints = Object.entries(HAIR_TINTS).map(([id, color]) => ({ id: `tint.${id}`, baseColorFactor: [...color, 1] }));
  const rigOf = async (rig: AssetRef) => ({ jointCount: (JSON.parse((await resolveAssetObject(root, rig)).toString("utf8")).jointNames as string[]).length, sha256: rig.sha256 });
  const maleRig = await rigOf(parts.targetRig);
  const descriptor = {
    schema: HAIR_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", facing: "+Z", handedness: "right",
    figure: HAIR_FIGURE,
    rig: {
      ...maleRig, joint: HAIR_HEAD_JOINT, sockets: [HAIR_SOCKET, BEARD_SOCKET],
      rule: `Every piece is skinned to a ${HAIR_HEAD_JOINT} joint at its fit's rig rest pose, plus its own chain joints below it. Use the variant of the figure's fit (\`fits\`: ${HAIR_PACK_VARIANTS.join(", ")} or ${BEARD_VARIANT} on the ${HAIR_FIGURE} head, ${HAIR_FEMALE_VARIANT} on the ${HAIR_FITS.female.figure} head). Attach the piece's scene to the figure's socket (the piece's ${HAIR_HEAD_JOINT} then lands on the figure's ${HAIR_HEAD_JOINT}), or bind its joints to a figure on the rig by name.`,
    },
    fits: {
      male: { figure: HAIR_FITS.male.figure, figures: [...HAIR_FITS.male.figures], socket: heads.male.socket, rig: maleRig, variants: [...HAIR_PACK_VARIANTS, BEARD_VARIANT] },
      female: { figure: HAIR_FITS.female.figure, figures: [...HAIR_FITS.female.figures], socket: heads.female.socket, rig: await rigOf(parts.female.targetRig), variants: [HAIR_FEMALE_VARIANT] },
    },
    tints,
    hair: ordered.filter((piece) => piece.kind === "hair").map(record),
    facialHair: { followsHairTint: true, tints, options: ordered.filter((piece) => piece.kind === "beard").map(record) },
    morphs: { build: VARIETY_BUILD_TARGETS, age: VARIETY_AGE_TARGETS, face: HAIR_FACE_TARGETS },
    textures: { ktx2: TERRAIN_KTX2, texturePolicy: RANGER_TEXTURE_POLICY },
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: "hair-kit-descriptor", mediaType: "application/json" })).asset;

  // A pack hairstyle's two variant names carry the same asset, so the bundle stores it once.
  const selections: Json[] = [], assets: AssetRef[] = [];
  for (const [pieceIndex, piece] of ordered.entries()) for (const [variantIndex, { id, asset }] of piece.variants.entries()) {
    selections.push({ key: piece.id, variant: id, ...(pieceIndex === 0 && variantIndex === 0 ? { attachments: [{ name: HAIR_DESCRIPTOR_ATTACHMENT }] } : {}) });
    assets.push(shipped(asset));
  }
  const packed = await exportKitBundle(root, {
    tarName: HAIR_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor, documents, pieces: ordered,
    lineage: {
      recipe: { script: "adapters/blender/hair_kit.py", sha256: script.sha256, geometry: { file: HAIR_GEOMETRY, sha256: kit.sha256 }, blenderVersion: script.blenderVersion },
      release: HAIR_RELEASE, figure: HAIR_FIGURE, fitTarget: parts.fitTarget, femaleFitTarget: parts.female.fitTarget, rig: parts.targetRig,
      femaleRig: parts.female.targetRig, variety, refits, descriptor: descriptorAsset,
      parts: Object.fromEntries(ordered.flatMap((piece) => piece.variants.map(({ id, asset }) => [`${piece.id}/${id}`, shipped(asset)]))),
    },
  };
}

if (import.meta.main) {
  // #516: the generation and operation caches outlive --out (ASSET_TOOLING_GENERATION_CACHE_DIR, default .asset-tooling/cache).
  useSharedGenerationCache();
  await runKitCli("scripts/build-hair-kit.ts", "hair-kit", buildHairKit, { descriptorFile: true });
}
