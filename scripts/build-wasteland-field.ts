// Build the land round Dustline's camps (docs/wasteland-field.md), the rolling release `wasteland-field`: the layers of its ground
// from CC0 scans in the wasteland's colours, what grows and lies about, how the wasteland kit's people move, a crow and a dog.
//   git lfs pull --include="assets/canonical/poly-haven.*-1k-jpg/**"
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-wasteland-field.ts --out <directory>
// The people's limbs, the movements and the animals come from the live releases, which the build fetches and names in its lineage.
import path from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { Document, Logger, NodeIO, TextureInfo, type Node } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { dedup, prune } from "@gltf-transform/functions";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { canonicalJson } from "../src/canonical.js";
import { createAssetCatalog } from "../src/catalog.js";
import { importAssetCatalogStorageSource } from "../src/catalog-storage.js";
import { LIMB_NAMES, fitClips, openAnimationKit, type FitReport } from "../src/humanoid-animation-fit.js";
import { executeImageDecodeOperation, executeImageEncodePngOperation } from "../src/image-codec-operations.js";
import { encodeRgba8Image, parseRgba8Image, RGBA8_IMAGE_MEDIA_TYPE, type Rgba8Image } from "../src/image-rgba8.js";
import { buildKitPart, exportKitBundle, ktx2Assets, runKitCli, single } from "../src/kit-bundle.js";
import { debiasNormalMap } from "../src/material-sampling.js";
import type { AssetRef } from "../src/operations.js";
import { releasedKit } from "../src/released-kit.js";

const ROOT = path.resolve(import.meta.dirname, "..");
/** One rolling release, never numbered. */
export const WASTELAND_FIELD_RELEASE = "wasteland-field";
export const WASTELAND_FIELD_TAR_NAME = "wasteland-field.kit.tar";
export const WASTELAND_FIELD_DESCRIPTOR = "wasteland-field-descriptor";
export const wastelandFieldKey = (piece: string) => `${WASTELAND_FIELD_RELEASE}.${piece}`;

/**
 * The ground's layers. `color` is what the layer's mean becomes, in linear light: the scans were taken all over the world and here
 * lie side by side. `contrast` is how much of the scan's own light and dark stays, `hue` how much of its colours. `metres` is what one
 * repeat covers: more than the scan did where a camera 15 to 150 m up would see only noise.
 */
export const WASTELAND_GROUND = [
  { layer: "sand", scan: "aerial-beach-01", metres: 16, color: [0.52, 0.355, 0.2], contrast: 1.5, hue: 0.5 },
  { layer: "cracked", scan: "mud-cracked-dry-03", metres: 5, color: [0.45, 0.325, 0.205], contrast: 1.1, hue: 0.6 },
  { layer: "gravel", scan: "dry-ground-rocks", metres: 5, color: [0.39, 0.275, 0.17], contrast: 1.15, hue: 0.8 },
  { layer: "rock", scan: "rock-boulder-cracked", metres: 8, color: [0.33, 0.2, 0.12], contrast: 1.1, hue: 0.8 },
  { layer: "trodden", scan: "dirt-aerial-03", metres: 14, color: [0.335, 0.225, 0.135], contrast: 1.2, hue: 0.8 },
  { layer: "asphalt", scan: "asphalt-02", metres: 5, color: [0.145, 0.138, 0.128], contrast: 1.4, hue: 0.4 },
  { layer: "burnt", scan: "burned-ground-01", metres: 3, color: [0.07, 0.056, 0.046], contrast: 0.75, hue: 0.45 },
] as const;

const CROWD = {
  "stand": "Stand_Easy_Loop", "stand-shift": "Wait_Shift_Loop", "stand-hips": "Wait_Hips_Loop", "talk": "Idle_Talking_Loop", "sit-ground": "Sit_Ground_Loop",
  "walk": "Walk_Easy_Loop", "walk-brisk": "Walk_Brisk_Loop", "jog": "Jog_Easy_Loop", "run": "Run_Easy_Loop",
  "tend": "Pet_Low_Loop", "carry-box": "Carry_Box_Walk_Loop", "wave": "Emote_Wave", "cheer": "Cheer_Arms_Loop",
} as const;
/** What the people learn from the animation kit (docs/humanoid-animations.md), by the names they have here. */
export const WASTELAND_MOTIONS = {
  grown: {
    ...CROWD, "stand-arms": "Idle_FoldArms_Loop", "eat": "Eat_Standing", "drink": "Drink_Standing",
    "walk-casual": "Walk_Casual_Loop", "walk-proud": "Walk_Proud_Loop", "walk-tired": "Walk_Tired_Loop", "limp": "Walk_Limp_Loop", "panic": "Run_Panic_Loop",
    "hoe": "Farm_Hoe_Loop", "harvest": "Farm_Harvest", "plant": "Farm_PlantSeed", "mine": "Gather_Mine_Loop", "dig": "Dig_Loop", "chop": "Gather_Chop_Loop",
    "hammer": "Repair_Hammer_Loop", "nail": "Hammer_Nail_Loop", "saw": "Saw_Loop", "fix": "Fixing_Kneeling", "crank": "Crank_Loop", "lift": "Load_Box", "pick": "Gather_Herb_Loop",
    "rifle-ready": "Rifle_Ready_Loop", "rifle-aim": "Rifle_Aim_Loop", "rifle-fire": "Rifle_Fire", "rifle-reload": "Rifle_Reload",
    "pistol-aim": "Pistol_Idle_Loop", "pistol-fire": "Pistol_Shoot", "pistol-reload": "Pistol_Reload", "throw": "OverhandThrow",
    "butt": "Staff_Strike_A", "swing": "Mace_Swing_A", "punch": "Unarmed_Cross",
    "flinch-front": "Hit_Upper_Front", "flinch-back": "Hit_Upper_Back", "stagger": "Hit_Heavy_Front",
    "knocked-down": "Knockdown_Fall", "lie": "Lie_Loop", "get-up": "GetUp",
    "die-a": "Death01", "die-b": "Death_Back", "die-c": "Death_Fwd", "die-d": "Death_Spin", "ride": "Sit_Chair_Loop", "drive": "Driving_Loop",
  },
  /** Children: nobody shows one hurt or fighting. */
  young: { ...CROWD, "walk-happy": "Walk_Happy_Loop", "jump": "Cheer_Jump_Loop", "dance": "Dance_Loop", "throw": "OverhandThrow" },
} as const;
/** Whose limbs each set is fitted to. All grown people of a sex have the same, whatever they wear. */
export const WASTELAND_FIGURES = {
  man: { from: "person.soldier.man", set: "grown" }, woman: { from: "person.soldier.woman", set: "grown" },
  youth: { from: "person.youth.boy", set: "young" }, child: { from: "person.child.boy", set: "young" },
} as const;
const HELD = { hand_r: "held.r", hand_l: "held.l" } as const;

/** The animals, and which of their clips a camera above the land can tell. */
export const WASTELAND_ANIMALS = {
  crow: ["Idle", "LookAround", "Walk", "Eat", "Preen", "TakeOff", "Fly", "Glide", "Land"],
  dog: ["Idle", "LookAround", "Walk", "Trot", "Sniff", "SitDown", "Sit", "SitUp", "LieDown", "Rest", "GetUp"],
} as const;

type Manifest = { assets: { key: string; variant: string; path: string; attachments?: { name: string; path: string }[] }[] };
const manifestOf = async (directory: string) => JSON.parse(await readFile(path.join(directory, "manifest.json"), "utf8")) as Manifest;
const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
const quiet = new Logger(Logger.Verbosity.WARN);

const toLinear = Float64Array.from({ length: 256 }, (_, value) => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const toSrgb = (c: number) => Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.min(1, c) ** (1 / 2.4) - 0.055));

/** A scan in the wasteland's colours: its mean becomes `color`, its own light and dark and its hues stay as far as they are asked for. */
export function graded(pixels: Uint8Array, { color, contrast, hue }: { color: readonly number[]; contrast: number; hue: number }): Uint8Array {
  const count = pixels.length / 4, mean = [0, 0, 0], out = new Uint8Array(pixels.length);
  for (let i = 0; i < count; i += 1) for (let c = 0; c < 3; c += 1) mean[c]! += toLinear[pixels[i * 4 + c]!]! / count;
  const light = mean[0]! * 0.2126 + mean[1]! * 0.7152 + mean[2]! * 0.0722;
  for (let i = 0; i < count; i += 1) {
    const own = [0, 1, 2].map((c) => toLinear[pixels[i * 4 + c]!]!), here = (own[0]! * 0.2126 + own[1]! * 0.7152 + own[2]! * 0.0722) / light;
    for (let c = 0; c < 3; c += 1) {
      const tone = here * (1 - hue) + own[c]! / mean[c]! * hue;
      out[i * 4 + c] = toSrgb(Math.max(0.004, color[c]! * Math.max(0, 1 + (tone - 1) * contrast)));
    }
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** A map of normals at half its size: four of them averaged and made a unit long again. */
export function halved({ width, height, pixels, ...rest }: Rgba8Image): Rgba8Image {
  const w = width / 2, h = height / 2, out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const from = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([dx, dy]) => ((y * 2 + dy!) * width + x * 2 + dx!) * 4), at = (y * w + x) * 4;
    const n = [0, 1, 2].map((c) => from.reduce((sum, k) => sum + pixels[k + c]! / 127.5 - 1, 0)), long = Math.hypot(...n) || 1;
    for (let c = 0; c < 3; c += 1) out[at + c] = Math.round((n[c]! / long + 1) * 127.5);
    out[at + 3] = 255;
  }
  return { ...rest, width: w, height: h, pixels: out };
}

/** The ground's layers: each a quad of a metre whose material has the colour and the normals, as `greyhaven-terrain` ships them. */
async function ground(root: string) {
  const read = async (name: string) => JSON.parse(await readFile(path.join(ROOT, "catalog", name), "utf8"));
  const [providers, sources, storage] = await Promise.all([read("providers.json"), read("sources.json"), read("storage.json")]);
  const catalog = createAssetCatalog({ providers: providers.providers, sources: sources.sources });
  const png = async (scan: string, map: "diff" | "nor-gl", change: (image: Rgba8Image) => Rgba8Image) => {
    const imported = (await importAssetCatalogStorageSource({ catalog, storage, sourceId: `poly-haven.${scan}-${map}-1k-jpg`, storageRoot: ROOT, objectStoreRoot: root })).asset as AssetRef;
    const { asset } = await storeAssetObject(root, { bytes: await resolveAssetObject(root, imported), kind: "image", mediaType: "image/jpeg" });
    const image = parseRgba8Image(new Uint8Array(await resolveAssetObject(root, single(await executeImageDecodeOperation(root, { inputs: { source: asset } })))));
    const made = (await storeAssetObject(root, { bytes: encodeRgba8Image(change(image)), kind: "image", mediaType: RGBA8_IMAGE_MEDIA_TYPE })).asset;
    return { bytes: new Uint8Array(await resolveAssetObject(root, single(await executeImageEncodePngOperation(root, { inputs: { source: made } })))), sha256: asset.sha256 };
  };
  const made: { layer: string; asset: AssetRef; sources: Record<string, string> }[] = [];
  for (const entry of WASTELAND_GROUND) {
    const colour = await png(entry.scan, "diff", (image) => ({ ...image, pixels: graded(image.pixels, entry) })), normal = await png(entry.scan, "nor-gl", (image) => halved({ ...image, pixels: debiasNormalMap(image.pixels).pixels }));
    const document = new Document(), buffer = document.createBuffer();
    const accessor = (type: "VEC2" | "VEC3" | "VEC4" | "SCALAR", array: Float32Array | Uint16Array) => document.createAccessor().setType(type).setArray(array as Float32Array<ArrayBuffer>).setBuffer(buffer);
    const material = document.createMaterial(entry.layer).setMetallicFactor(0).setRoughnessFactor(1)
      .setBaseColorTexture(document.createTexture(`${entry.layer}-base`).setImage(colour.bytes as Uint8Array<ArrayBuffer>).setMimeType("image/png"))
      .setNormalTexture(document.createTexture(`${entry.layer}-normal`).setImage(normal.bytes as Uint8Array<ArrayBuffer>).setMimeType("image/png"));
    for (const info of [material.getBaseColorTextureInfo()!, material.getNormalTextureInfo()!]) {
      info.setWrapS(TextureInfo.WrapMode.REPEAT).setWrapT(TextureInfo.WrapMode.REPEAT).setMinFilter(TextureInfo.MinFilter.LINEAR_MIPMAP_LINEAR).setMagFilter(TextureInfo.MagFilter.LINEAR);
    }
    const quad = document.createPrimitive().setMaterial(material)
      .setAttribute("POSITION", accessor("VEC3", new Float32Array([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5])))
      .setAttribute("NORMAL", accessor("VEC3", new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0])))
      .setAttribute("TEXCOORD_0", accessor("VEC2", new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])))
      .setAttribute("TANGENT", accessor("VEC4", new Float32Array([1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1])))
      .setIndices(accessor("SCALAR", new Uint16Array([0, 3, 2, 0, 2, 1])));
    const node = document.createNode(entry.layer).setMesh(document.createMesh(entry.layer).addPrimitive(quad));
    document.getRoot().setDefaultScene(document.createScene(entry.layer).addChild(node));
    const { asset } = await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" });
    made.push({ layer: entry.layer, asset, sources: { [`poly-haven.${entry.scan}-diff-1k-jpg`]: colour.sha256, [`poly-haven.${entry.scan}-nor-gl-1k-jpg`]: normal.sha256 } });
  }
  const delivered = await ktx2Assets(root, WASTELAND_FIELD_RELEASE, made.map(({ asset }) => asset));
  return made.map((each, index) => ({ ...each, asset: delivered[index]! }));
}

/** A turn needs no more than sixteen bits a number. */
function shortTurns(document: Document) {
  for (const animation of document.getRoot().listAnimations()) for (const channel of animation.listChannels()) {
    if (channel.getTargetPath() !== "rotation") continue;
    const output = channel.getSampler()!.getOutput()!, array = output.getArray()!;
    if (array instanceof Float32Array) output.setArray(Int16Array.from(array, (value) => Math.round(Math.max(-1, Math.min(1, value)) * 32767))).setNormalized(true);
  }
}

/** The limbs of one figure of the wasteland kit without a mesh, with a place in each hand, and the clips fitted to them. */
async function motions(kit: Awaited<ReturnType<typeof openAnimationKit>>, people: string, name: keyof typeof WASTELAND_FIGURES) {
  const { from, set } = WASTELAND_FIGURES[name];
  const figure = (await manifestOf(people)).assets.find(({ key, variant }) => key === `wasteland.${from}` && variant === "default")!;
  const document = (await io.read(path.join(people, figure.path))).setLogger(quiet), root = document.getRoot();
  for (const part of [...root.listAnimations(), ...root.listMeshes(), ...root.listAccessors()]) part.dispose();
  const limbs = new Set(Object.values(LIMB_NAMES));
  for (const node of root.listNodes()) if (node.listParents().some((parent) => limbs.has((parent as Node).getName())) && !limbs.has(node.getName())) node.dispose();
  // What is held hangs from the fist: at the end of a forearm as long as the kit draws it.
  const nodes = new Map(root.listNodes().map((node) => [node.getName(), node])), reach = Math.abs(nodes.get("hand.l")!.getTranslation()[1]) * 1.14;
  for (const side of ["l", "r"] as const) nodes.get(`hand.${side}`)!.addChild(document.createNode(`held.${side}`).setTranslation([0.028, -reach, 0]));
  const report = await fitClips(kit, document, { clips: WASTELAND_MOTIONS[set], names: { ...LIMB_NAMES, ...HELD }, facing: 90 });
  shortTurns(document);
  await document.transform(dedup(), prune({ keepLeaves: true }));
  return { document, report };
}

/** An animal of the animation kit with the clips it needs here, and what its catalogue says of them. */
async function animal(directory: string, name: keyof typeof WASTELAND_ANIMALS) {
  const entry = (await manifestOf(directory)).assets.find(({ key, variant }) => key === `animal.${name}` && variant === "default")!;
  const document = (await io.read(path.join(directory, entry.path))).setLogger(quiet), root = document.getRoot(), wanted = new Set<string>(WASTELAND_ANIMALS[name]);
  for (const animation of root.listAnimations()) if (!wanted.has(animation.getName())) {
    for (const channel of animation.listChannels()) channel.dispose();
    for (const sampler of animation.listSamplers()) sampler.dispose();
    animation.dispose();
  }
  // The colour is all that is seen of a crow from there.
  for (const material of root.listMaterials()) {
    for (const unread of new Set([material.getNormalTexture(), material.getMetallicRoughnessTexture(), material.getOcclusionTexture()])) unread?.dispose();
    material.setRoughnessFactor(0.85).setMetallicFactor(0);
  }
  for (const mesh of root.listMeshes()) for (const primitive of mesh.listPrimitives()) primitive.getAttribute("TANGENT")?.dispose();
  shortTurns(document);
  await document.transform(prune());
  const catalogue = JSON.parse(await readFile(path.join(directory, entry.attachments!.find((each) => each.name === "animation-catalogue")!.path), "utf8")) as { clips: { name: string; seconds: number; loop: boolean; travel?: unknown; root?: unknown }[] };
  const clips = Object.fromEntries(catalogue.clips.filter((clip) => wanted.has(clip.name)).map(({ name: clip, seconds, loop, travel, root: way }) => [clip, { seconds, loop, ...(travel ? { travel } : {}), ...(way ? { root: way } : {}) }]));
  for (const clip of wanted) if (!clips[clip]) throw new Error(`the ${name} has no clip ${clip}`);
  return { document, clips };
}

export type FieldPiece = { triangles: number; bounds: { min: number[]; max: number[] }; grows?: true; rolls?: number };

export async function buildWastelandField({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const built: { key: string; asset: AssetRef }[] = [];
  const add = async (key: string, document: Document) => {
    built.push({ key: wastelandFieldKey(key), asset: (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" })).asset });
  };

  log("make what grows and lies about");
  const [script, shapes] = await Promise.all(["wasteland_field.py", "raid_settlement_shapes.py"].map((name) => readBlenderRecipeSource(name)));
  const part = await buildKitPart(root, {
    workspace: path.join(root, "pieces"), files: { "wasteland_field.py": script!.bytes, "raid_settlement_shapes.py": shapes!.bytes },
    spec: blenderScriptSpec({
      assetId: wastelandFieldKey("pieces"), blenderVersion: script!.blenderVersion, arguments: { schemaVersion: 1 }, output: "wasteland-field.glb",
      inputs: { script: { path: "wasteland_field.py", sha256: script!.sha256 }, shapes: { path: "raid_settlement_shapes.py", sha256: shapes!.sha256 } },
    }),
  });
  const pieces = (part.observations as { pieces: Record<string, FieldPiece> }).pieces;
  built.push({ key: wastelandFieldKey("pieces"), asset: part.asset });

  log("give the ground's scans the wasteland's colours");
  const layers = await ground(root);
  for (const { layer, asset } of layers) built.push({ key: wastelandFieldKey(`ground.${layer}`), asset });

  log("fetch the released kits");
  const [people, animations, animals] = await Promise.all([
    releasedKit("wasteland-kit", "wasteland.kit.tar"), releasedKit("humanoid-animations", "humanoid-animations.kit.tar"), releasedKit("animal-animations", "animal-animations.tar"),
  ]);
  const kit = await openAnimationKit(animations.directory), reports: Record<string, FitReport> = {}, beasts: Record<string, unknown> = {};
  for (const name of Object.keys(WASTELAND_FIGURES) as (keyof typeof WASTELAND_FIGURES)[]) {
    log(`teach the ${name} to move`);
    const { document, report } = await motions(kit, people.directory, name);
    reports[name] = report;
    await add(`motion.${name}`, document);
  }
  for (const name of Object.keys(WASTELAND_ANIMALS) as (keyof typeof WASTELAND_ANIMALS)[]) {
    const { document, clips } = await animal(animals.directory, name);
    beasts[name] = { key: wastelandFieldKey(`animal.${name}`), facing: "+Z", clips };
    await add(`animal.${name}`, document);
  }

  const descriptor = {
    schema: `${WASTELAND_FIELD_DESCRIPTOR}-v1`, units: "metre", up: "+Y", handedness: "right", origin: "on the ground in the middle; the tumbleweed's own middle",
    ground: WASTELAND_GROUND.map(({ layer, metres, color }) => ({ key: wastelandFieldKey(`ground.${layer}`), layer, metresPerTile: metres, meanColor: [...color] })),
    pieces: { key: wastelandFieldKey("pieces"), rule: "every piece is a node of one file, at the origin, its colour in the vertices; nothing collides", nodes: pieces },
    motions: Object.fromEntries(Object.entries(WASTELAND_FIGURES).map(([name, { from, set }]) => [name, {
      key: wastelandFieldKey(`motion.${name}`), figures: set === "grown" ? `wasteland.person.*.${name}` : `${from.replace(/boy$/, "*")}`, facing: "+X", held: ["held.l", "held.r"], clips: reports[name]!,
    }])),
    animals: beasts,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor as never)}\n`), kind: WASTELAND_FIELD_DESCRIPTOR, mediaType: "application/json" })).asset;
  const packed = await exportKitBundle(root, {
    tarName: WASTELAND_FIELD_TAR_NAME, log,
    invocation: {
      parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: built.map(({ key }, index) => ({ key, variant: "default", ...(index === 0 ? { attachments: [{ name: WASTELAND_FIELD_DESCRIPTOR }] } : {}) })) },
      inputs: { assets: built.map(({ asset }) => asset), attachments: [descriptorAsset] },
    },
  });
  return {
    ...packed, descriptor,
    lineage: {
      release: WASTELAND_FIELD_RELEASE, descriptor: descriptorAsset, blenderVersion: script!.blenderVersion,
      recipe: { "adapters/blender/wasteland_field.py": script!.sha256, "adapters/blender/raid_settlement_shapes.py": shapes!.sha256 },
      sources: Object.assign({}, ...layers.map(({ sources }) => sources)) as Record<string, string>,
      releases: { "wasteland-kit": people.sha256, "humanoid-animations": animations.sha256, "animal-animations": animals.sha256 },
    },
  };
}

if (import.meta.main) await runKitCli("scripts/build-wasteland-field.ts", WASTELAND_FIELD_RELEASE, buildWastelandField, { descriptorFile: true });
