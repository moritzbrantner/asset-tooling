// Build the field round Siege's castles (docs/siege-field.md), the rolling release `siege-field`: a wood, undergrowth, rocks and
// what grows at the water, taken from the released Greyhaven kits at the size a camera above the field needs.
//   bun scripts/build-siege-field.ts --out <directory>
// The pieces come from the live releases, which the build fetches and names in its lineage: their levels as they are, without
// the finest, and their textures without their finest mip levels.
import path from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { Logger, NodeIO, type Document, type Node } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { cloneDocument, prune } from "@gltf-transform/functions";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { canonicalJson } from "../src/canonical.js";
import { sha256Bytes } from "../src/hash.js";
import { LIMB_NAMES, fitClips, openAnimationKit } from "../src/humanoid-animation-fit.js";
import { buildKitPart, documentBounds, exportKitBundle, ktx2Assets, round, round3, runKitCli, triangles } from "../src/kit-bundle.js";
import { ktx2AtMost } from "../src/ktx2-levels.js";
import type { AssetRef } from "../src/operations.js";
import { releasedKit } from "../src/released-kit.js";
import { thinTree } from "../src/thinned-tree.js";
import { withLightingAttributes } from "./baked-rock-kit.ts";

/** One rolling release, never numbered. */
export const FIELD_RELEASE = "siege-field";
export const FIELD_TAR_NAME = "siege-field.kit.tar";
export const FIELD_DESCRIPTOR = "siege-field-descriptor";
export const fieldKey = (piece: string) => `${FIELD_RELEASE}.${piece}`;

type Source = { release: string; tar: string; prefix: string; edge: number; normals?: number };
const SOURCES = {
  trees: { release: "greyhaven-trees", tar: "greyhaven-trees.kit.tar", prefix: "greyhaven-trees.kit.", edge: 512, normals: 256 },
  pines: { release: "greyhaven-pines", tar: "greyhaven-pines.kit.tar", prefix: "greyhaven-pines.kit.", edge: 512, normals: 256 },
  bushes: { release: "woodland-bushes", tar: "woodland-bushes.kit.tar", prefix: "woodland-bushes.kit.", edge: 512, normals: 256 },
  rocks: { release: "limestone-rocks", tar: "limestone-rocks.kit.tar", prefix: "limestone-rocks.kit.", edge: 512, normals: 256 },
  marsh: { release: "greyhaven-marsh-plants", tar: "greyhaven-marsh-plants.kit.tar", prefix: "greyhaven-marsh-plants.kit.", edge: 512 },
  props: { release: "settlement-props", tar: "settlement.props.tar", prefix: "settlement.props.", edge: 256 },
  meadow: { release: "greyhaven-meadow", tar: "greyhaven-meadow.kit.tar", prefix: "greyhaven-meadow.kit.", edge: 512 },
  ground: { release: "greyhaven-terrain", tar: "greyhaven.terrain.tar", prefix: "greyhaven.terrain.", edge: 512 },
} as const satisfies Record<string, Source>;

type Thinned = { cards: number; wood: number };
type Taken = { from: keyof typeof SOURCES; piece: string; levels: readonly string[]; thinned?: readonly Thinned[] };
const take = (from: Taken["from"], piece: string, ...levels: string[]): Taken => ({ from, piece, levels });
/** A tree at the released level a wood's edge needs, then thinner for the wood and for the hills. */
const tree = (from: Taken["from"], piece: string, ...thinned: [cards: number, wood: number][]): Taken => ({ from, piece, levels: ["lod1"], thinned: thinned.map(([cards, wood]) => ({ cards, wood })) });
/** What is taken, and which of its source's levels become `default`, `lod1`, … Siege's camera is never nearer than 9 m, and to a tree seldom than 60. */
export const FIELD_TAKEN: Readonly<Record<string, Taken>> = {
  "tree.oak-1": tree("trees", "oak", [0.62, 0.10], [0.24, 0.02]), "tree.oak-2": tree("trees", "oak-2", [0.62, 0.10], [0.24, 0.02]),
  "tree.birch": tree("trees", "birch-2", [0.55, 0.16], [0.24, 0.05]), "tree.alder": tree("trees", "alder", [0.55, 0.16], [0.24, 0.05]),
  "tree.spruce-1": tree("pines", "spruce", [0.42, 0.16], [0.15, 0]), "tree.spruce-2": tree("pines", "spruce-young-2", [0.45, 0.3], [0.18, 0]),
  "tree.pine": tree("pines", "scots-pine-2", [0.5, 0.5], [0.2, 0.25]),
  "bush.hazel": tree("bushes", "hazel-1", [0.3, 0.2]), "bush.hawthorn": tree("bushes", "hawthorn-2", [0.3, 0.2]), "bush.bramble": tree("bushes", "bramble-1", [0.3, 0.2]),
  "rock.block-1": take("rocks", "block-2", "lod1", "lod2"), "rock.block-2": take("rocks", "block-3", "lod1", "lod2"),
  "rock.outcrop": take("rocks", "outcrop-2", "lod1", "lod3"),
  "water.reeds": take("marsh", "reeds-edge", "default", "lod1"), "water.rushes": take("marsh", "rushes", "default", "lod1"),
  "water.sedge": take("marsh", "sedge-tussock", "default", "lod1"), "water.lilies": take("marsh", "water-lilies", "default", "lod1"),
  "flower.yellow": take("meadow", "flowers-yellow", "default", "lod1"), "flower.white": take("meadow", "flowers-white", "default", "lod1"),
  "flower.red": take("meadow", "flowers-red", "default", "lod1"),
  ...Object.fromEntries(["cart", "barrel-group", "crate-stack", "log-stack", "grain-sacks", "chopping-block"].map((name) => [`camp.${name}`, take("props", name, "default")])),
};
/** The ground's layers, in the order a game stacks them: turf below, then what covers it. */
export const FIELD_GROUND = ["grass", "path", "mud", "sand", "forest"] as const;
/** The finest normal map a layer of the ground keeps: metres of ground lie between the camera and the nearest of it. */
const GROUND_NORMAL_EDGE = 256;

type Entry = Record<string, unknown> & { key: string };
type Released = { directory: string; sha256: string; entries: { key: string; variant: string; path: string }[]; pieces: Map<string, Entry> };

async function released({ release, tar }: Source): Promise<Released> {
  const { directory, sha256 } = await releasedKit(release, tar);
  const manifest = JSON.parse(await readFile(path.join(directory, "manifest.json"), "utf8")) as { assets: (Released["entries"][number] & { attachments?: { path: string }[] })[] };
  const attached = manifest.assets.flatMap((entry) => entry.attachments ?? []).map(({ path: file }) => file).filter((file) => file.endsWith(".json"));
  const descriptors = await Promise.all([...new Set(attached)].map(async (file) => JSON.parse(await readFile(path.join(directory, file), "utf8")) as { assets?: Entry[] }));
  return { directory, sha256, entries: manifest.assets, pieces: new Map(descriptors.flatMap(({ assets }) => assets ?? []).map((entry) => [entry.key, entry])) };
}

const io = new NodeIO().registerExtensions([KHRTextureBasisu]);

/** A released scene with its textures no larger than `edge`. */
async function scene({ directory, entries }: Released, key: string, variant: string, edge: number, normals = edge): Promise<Document> {
  const entry = entries.find((each) => each.key === key && each.variant === variant);
  if (!entry) throw new Error(`the release has no ${key} ${variant}`);
  const document = (await io.read(path.join(directory, entry.path))).setLogger(new Logger(Logger.Verbosity.WARN));
  const bumps = new Set(document.getRoot().listMaterials().map((material) => material.getNormalTexture()));
  for (const texture of document.getRoot().listTextures()) texture.setImage(ktx2AtMost(texture.getImage()!, bumps.has(texture) ? normals : edge) as Uint8Array<ArrayBuffer>);
  return document;
}

type Thing = { triangles: number; bounds: { min: number[]; max: number[] }; [extra: string]: unknown };

/** The planks the made pieces are painted from, a catalogued CC0 scan. */
export const FIELD_WOOD = "assets/canonical/poly-haven.old-planks-02-diff-2k-jpg/old_planks_02_diff_2k.jpg";

/** What a siege leaves lying about, made in one Blender run on one atlas, its textures as KTX2. */
async function authored(root: string): Promise<{ asset: AssetRef; pieces: Record<string, Thing>; recipe: Record<string, string>; blenderVersion: string }> {
  const names = { script: "siege_field.py", halls: "crypt_halls.py", nodes: "crypt_undead.py" };
  const recipes = await Promise.all(Object.entries(names).map(async ([input, name]) => ({ input, name, ...await readBlenderRecipeSource(name) })));
  const wood = new Uint8Array(await readFile(path.join(import.meta.dirname, "..", FIELD_WOOD)));
  if (Buffer.from(wood.subarray(0, 40)).toString("latin1").startsWith("version https://git-lfs")) throw new Error(`${FIELD_WOOD} is a Git LFS pointer: run git lfs pull --include="${FIELD_WOOD}"`);
  const { blenderVersion } = recipes[0]!, inputs = Object.fromEntries(recipes.map(({ input, name, sha256 }) => [input, { path: name, sha256 }]));
  const part = await buildKitPart(root, {
    workspace: path.join(root, "things"), use: "source", allowedValidatorWarnings: ["MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"],
    files: { ...Object.fromEntries(recipes.map(({ name, bytes }) => [name, bytes])), [path.basename(FIELD_WOOD)]: wood },
    spec: blenderScriptSpec({
      assetId: fieldKey("things"), blenderVersion, arguments: { schemaVersion: 1 }, output: "siege-field.glb", reproducibility: "approximate",
      inputs: { ...inputs, script: inputs.script!, woodColour: { path: path.basename(FIELD_WOOD), sha256: sha256Bytes(wood) } },
    }),
  });
  await withLightingAttributes(part.document.setLogger(new Logger(Logger.Verbosity.WARN)));
  const { asset } = await storeAssetObject(root, { bytes: await new NodeIO().writeBinary(part.document), kind: "scene", mediaType: "model/gltf-binary" });
  const [delivered] = await ktx2Assets(root, FIELD_RELEASE, [asset]);
  return { asset: delivered!, pieces: (part.observations as { pieces: Record<string, Thing> }).pieces, recipe: Object.fromEntries(recipes.map(({ name, sha256 }) => [`adapters/blender/${name}`, sha256])), blenderVersion };
}

/** What the siege's people learn from the animation kit (docs/humanoid-animations.md), by the names they have here. */
export const FIELD_MOTIONS: Readonly<Record<string, string>> = {
  "stand": "Stand_Easy_Loop", "stand-shift": "Wait_Shift_Loop", "stand-arms": "Idle_FoldArms_Loop", "talk": "Idle_Talking_Loop", "drink": "Drink_Standing", "sit": "Sit_Ground_Loop",
  "walk": "Walk_Easy_Loop", "walk-brisk": "Walk_Brisk_Loop", "limp": "Walk_Limp_Loop", "jog": "Jog_Easy_Loop", "climb": "Ladder_Up_Loop",
  "push": "Push_Loop", "push-heavy": "Push_Heavy_Loop", "crank": "Crank_Loop", "haul": "Pull_Rope_Loop", "chop": "Gather_Chop_Loop", "lift": "Load_Box", "hammer": "Repair_Hammer_Loop",
  "swing-a": "Mace_Swing_A", "swing-b": "Mace_Swing_B", "slash": "Sword_Regular_Combo", "guard": "Mace_Guard_Loop",
  "flinch": "Hit_Heavy_Front", "knocked-down": "Knockdown_Fall", "get-up": "GetUp_Back", "die-a": "Death01", "die-b": "Death_Back", "die-c": "Death_Fwd", "die-d": "Death_Spin",
  "crouch": "Crouch_Idle_Loop", "cheer": "Cheer_Arms_Loop", "cheer-jump": "Cheer_Jump_Loop",
};

/** The people's movements: the limbs of `siege-garrison`, whose figures all have the same, without a mesh, and the clips fitted to them. */
async function motions() {
  const [garrison, animations] = await Promise.all([releasedKit("siege-garrison", "siege-garrison.kit.tar"), releasedKit("humanoid-animations", "humanoid-animations.kit.tar")]);
  const manifest = JSON.parse(await readFile(path.join(garrison.directory, "manifest.json"), "utf8")) as { assets: { key: string; variant: string; path: string }[] };
  const figure = manifest.assets.find(({ key, variant }) => key === "siege-garrison.person.archer" && variant === "default")!;
  const document = (await io.read(path.join(garrison.directory, figure.path))).setLogger(new Logger(Logger.Verbosity.WARN)), root = document.getRoot();
  // Only the limbs stay.
  for (const part of [...root.listAnimations(), ...root.listMeshes(), ...root.listAccessors()]) part.dispose();
  const limbs = new Set(Object.values(LIMB_NAMES));
  for (const node of root.listNodes()) if (node.listParents().some((parent) => limbs.has((parent as Node).getName())) && !limbs.has(node.getName())) node.dispose();
  const report = await fitClips(await openAnimationKit(animations.directory), document, { clips: FIELD_MOTIONS, names: LIMB_NAMES as Record<string, string>, facing: 90 });
  // A turn needs no more than sixteen bits a number.
  for (const animation of root.listAnimations()) for (const channel of animation.listChannels()) {
    if (channel.getTargetPath() !== "rotation") continue;
    const output = channel.getSampler()!.getOutput()!;
    output.setArray(Int16Array.from(output.getArray()!, (value) => Math.round(Math.max(-1, Math.min(1, value)) * 32767))).setNormalized(true);
  }
  await document.transform(prune());
  return { document, report, releases: { "siege-garrison": garrison.sha256, "humanoid-animations": animations.sha256 } };
}

export async function buildSiegeField({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  log("fetch the released kits");
  const kits = Object.fromEntries(await Promise.all(Object.entries(SOURCES).map(async ([name, source]) => [name, await released(source)]))) as Record<keyof typeof SOURCES, Released>;
  const built: { key: string; variant: string; asset: AssetRef; document: Document }[] = [];
  const add = async (key: string, variant: string, document: Document) => {
    const { asset } = await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" });
    built.push({ key: fieldKey(key), variant, asset, document });
  };

  const assets: Record<string, unknown>[] = [];
  for (const [piece, { from, piece: name, levels, thinned = [] }] of Object.entries(FIELD_TAKEN)) {
    log(`take ${piece} from ${from}`);
    const { prefix, edge, normals }: Source = SOURCES[from], key = `${prefix}${name}`, source = kits[from].pieces.get(key);
    const documents = await Promise.all(levels.map((level) => scene(kits[from], key, level, edge, normals)));
    for (const share of thinned) {
      const document = await scene(kits[from], key, levels[0]!, edge, normals);
      await thinTree(document, share);
      documents.push(document);
    }
    for (const [index, document] of documents.entries()) await add(piece, index === 0 ? "default" : `lod${index}`, document);
    const bounds = documentBounds(documents[0]!);
    const listed = ((source?.lods as { levels?: { variant: string; minScreenSize: number; referenceMaxDistance: number | null }[] })?.levels ?? []);
    assets.push({
      key: fieldKey(piece), source: key, bounds, ...(source?.kind ? { kind: source.kind } : {}), ...(source?.crown ? { crown: source.crown } : {}), collision: "none",
      lods: {
        boundingSphere: { center: round3([0, 1, 2].map((k) => (bounds.min[k]! + bounds.max[k]!) / 2)), radius: round(Math.hypot(...[0, 1, 2].map((k) => bounds.max[k]! - bounds.min[k]!)) / 2) },
        levels: documents.map((document, index) => {
          const level = levels[index], last = index === documents.length - 1, known = listed.find(({ variant }) => variant === level);
          return { variant: index === 0 ? "default" : `lod${index}`, triangles: triangles(document), minScreenSize: last ? 0 : known?.minScreenSize ?? 0.05, referenceMaxDistance: last ? null : known?.referenceMaxDistance ?? 60 };
        }),
      },
    });
  }
  for (const layer of FIELD_GROUND) {
    log(`take the ground's ${layer}`);
    const document = await scene(kits.ground, `${SOURCES.ground.prefix}${layer}`, "default", SOURCES.ground.edge, GROUND_NORMAL_EDGE);
    // A layered surface reads a colour and a normal map only.
    for (const material of document.getRoot().listMaterials()) {
      for (const unread of new Set([material.getMetallicRoughnessTexture(), material.getOcclusionTexture()])) unread?.dispose();
    }
    await add(`ground.${layer}`, "default", document);
  }

  log("make the things of a siege");
  const things = await authored(root);
  const whole = await io.readBinary(new Uint8Array(await resolveAssetObject(root, things.asset)));
  for (const name of Object.keys(things.pieces)) {
    const document = cloneDocument(whole).setLogger(new Logger(Logger.Verbosity.WARN));
    for (const node of document.getRoot().listNodes()) if (node.getName() !== name) node.dispose();
    await document.transform(prune());
    await add(`thing.${name}`, "default", document);
    const { bounds, triangles: count, ...extras } = things.pieces[name]!;
    assets.push({ key: fieldKey(`thing.${name}`), bounds, collision: "none", triangles: count, ...extras });
  }

  log("teach the people to move");
  const moved = await motions();
  await add("motion.people", "default", moved.document);

  const descriptor = {
    schema: `${FIELD_DESCRIPTOR}-v1`, units: "metre", up: "+Y", handedness: "right", origin: "on the ground in the middle",
    ground: FIELD_GROUND.map(fieldGround), motions: { key: fieldKey("motion.people"), figure: "siege-garrison.person.*, siege-tower.person.stormer", clips: moved.report }, assets,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor as never)}\n`), kind: FIELD_DESCRIPTOR, mediaType: "application/json" })).asset;
  const packed = await exportKitBundle(root, {
    tarName: FIELD_TAR_NAME, log,
    invocation: {
      parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: built.map(({ key, variant }, index) => ({ key, variant, ...(index === 0 ? { attachments: [{ name: FIELD_DESCRIPTOR }] } : {}) })) },
      inputs: { assets: built.map(({ asset }) => asset), attachments: [descriptorAsset] },
    },
  });
  return {
    ...packed, descriptor, documents: Object.fromEntries(built.map(({ key, variant, document }) => [`${key}/${variant}`, document])) as Record<string, Document>,
    lineage: {
      release: FIELD_RELEASE, descriptor: descriptorAsset, recipe: things.recipe, blenderVersion: things.blenderVersion,
      releases: { ...moved.releases, ...Object.fromEntries(Object.entries(SOURCES).map(([name, { release }]) => [release, kits[name as keyof typeof SOURCES].sha256])) },
    },
  };
}
const fieldGround = (layer: string) => fieldKey(`ground.${layer}`);

if (import.meta.main) await runKitCli("scripts/build-siege-field.ts", FIELD_RELEASE, buildSiegeField, { descriptorFile: true });
