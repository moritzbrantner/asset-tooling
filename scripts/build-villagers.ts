// The villagers release (docs/anatomical-humans.md#the-release): the anatomical humans packed for the games.
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-villagers.ts --out <directory> [--person man,elder] [--clips Drink,Walk_Loop] [--cloth nedo]
// Each villager is one skinned GLB with every clip, fitted to VILLAGER_TRIANGLES, and a levels entry (`default.lods`)
// whose index-only levels read the same vertices, clips and KTX2 textures (scripts/humanoid-lods.ts, the generic bodies'
// route). The things they hold and stand at are entries of their own, and so is every look of their garments, which
// any villager who wears that garment can put on. The bundle (gltf-resources-v1) is packed to
// <directory>/villagers.tar beside its descriptor, lineage.json and export.ref.json.
// The clothes come from the kept simulations (Git LFS), so no graphics card is needed: `--cloth nedo` simulates them
// again and keeps the result. The build acquires its pinned sources first (scripts/install-anatomical-humans.ts).
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import type { Document } from "@gltf-transform/core";
import { cloneDocument, dedup, prune, resample } from "@gltf-transform/functions";
import { GLTF_RESOURCES_BUNDLE_PROFILE, exportAssetBundle } from "../src/asset-bundle.ts";
import { ASSET_BUNDLE_REF_FILE, readAssetBundleTar } from "../src/asset-bundle-pack.ts";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.ts";
import { canonicalJson } from "../src/canonical.ts";
import { indexOnlyLevelsGlb, packGlb, unpackGlb } from "../src/gltf-index-levels.ts";
import { sha256Bytes } from "../src/hash.ts";
import type { AssetRef } from "../src/operations.ts";
import { AUTHORED, ROOT, readClips, readSources, run } from "./anatomical-humans.ts";
import { buildPerson, clothStore } from "./build-anatomical-humans.ts";
import { buildWardrobe, encodeDressed, lookScene, lookShows, readGarments } from "./garment-looks.ts";
import { HUMANOID_LOD_POLICY, budgetPiece, humanoidIo, humanoidLevelsVariant, humanoidPieceLevels, measureHumanoidPiece, pieceLodFields, restBounds } from "./humanoid-lods.ts";
import { simplifierReady, weldLossless } from "./skinned-lod.ts";

type Json = Record<string, any>;

/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const VILLAGERS_RELEASE = "villagers";
export const VILLAGERS_TAR_NAME = "villagers.tar";
export const VILLAGERS_DESCRIPTOR_SCHEMA = "villagers-descriptor-v1";
export const VILLAGERS_DESCRIPTOR_FILE = "villagers.descriptor.json";
/**
 * A villager's triangles at full detail: the most a portrait needs. 10,000 already closes the eyelids over the eyes.
 * The first level is half of it, which is the owner's budget for townsfolk (about 8,000, 2026-12-08), so a crowd
 * draws at or under that from lod1 on.
 */
/** Of them the hands take 6,300 whole: at 16,000 for everything, a hand kept a fifth of its triangles and lost its knuckles and nails. */
export const VILLAGER_TRIANGLES = 20_000;
export const HANDS = /^(hand|(thumb|index|middle|ring|pinky)_(0\d|metacarpal))_[lr]$/;
export const villagerKey = (person: string) => `villager.${person}`;
export const lookKey = (garment: string, look: string) => `villager.look.${garment}.${look}`;
export const propKey = (prop: string) => `villager.prop.${prop}`;

/**
 * What a figure's meshes are made of, for when they cannot be simplified: an edge where two faces share a place but not a
 * vertex is a border, which stays, so each mesh says which of its attributes tells vertices at one place apart.
 */
function seams(document: Document): string {
  return document.getRoot().listNodes().filter((node) => node.getMesh()).map((node) => node.getName() + " " + node.getMesh()!.listPrimitives().map((primitive) => {
    const places = primitive.getAttribute("POSITION")!, count = places.getCount();
    const row = (accessor: typeof places, v: number) => (accessor.getElement(v, []) as number[]).map((x) => Math.round(x * 1e5)).join();
    const distinct = (accessors: (typeof places)[]) => new Set(Array.from({ length: count }, (_, v) => accessors.map((accessor) => row(accessor, v)).join("|"))).size;
    const alone = distinct([places]);
    const splits = primitive.listSemantics().filter((name) => name !== "POSITION").map((name) => [name, distinct([places, primitive.getAttribute(name)!]) - alone] as const).filter(([, more]) => more > 0);
    return `${primitive.getIndices()!.getCount() / 3} triangles, ${count} vertices at ${alone} places (${splits.map(([name, more]) => `${name} +${more}`).join(", ")})`;
  }).join("; ")).join("\n  ");
}

/** `source` fitted to the budget, with keys only where a joint changes course. */
async function fitted(source: string): Promise<{ glb: Uint8Array; authored: number; drawn: number; errorM: number }> {
  const io = humanoidIo();
  const whole = await io.read(source);
  await whole.transform(resample({ tolerance: 1e-4 }), dedup(), prune());
  await weldLossless(whole);
  const count = (document: Document) => {
    const triangles = { all: 0, drawn: 0 };
    for (const node of document.getRoot().listNodes()) {
      const own = (node.getMesh()?.listPrimitives() ?? []).reduce((sum, primitive) => sum + primitive.getIndices()!.getCount() / 3, 0);
      triangles.all += own;
      if (!node.getName().startsWith("under.")) triangles.drawn += own;
    }
    return triangles;
  };
  // The budget is for what is drawn: what only a cut look lays bare comes on top. The simplifier shares it out by detail, not
  // evenly, so the first fit says how much to ask for.
  const { all, drawn } = count(whole);
  let budget = VILLAGER_TRIANGLES * all / drawn;
  const tried: string[] = [];
  for (let attempt = 0; attempt < 5; attempt++) {
    const document = cloneDocument(whole), { authored, errorM } = await budgetPiece(document, Math.round(budget), { keepJoints: HANDS }), fit = count(document).drawn;
    if (fit <= VILLAGER_TRIANGLES) {
      await document.transform(prune());
      return { glb: await io.writeBinary(document), authored, drawn: fit, errorM };
    }
    tried.push(`${Math.round(budget)} gave ${fit} (error ${errorM.toFixed(4)} m)`);
    budget *= 0.995 * VILLAGER_TRIANGLES / fit;
  }
  throw new Error(`${path.basename(source)} does not fit ${VILLAGER_TRIANGLES} triangles: ${tried.join(", ")}\n  ${seams(whole)}`);
}

/**
 * `lod0` without its morph animations: the levels start about 5 m away, where no blink or bite shows, and their channels
 * would point at LOD0's own mesh nodes. The buffer stays as it is, so the levels entry still shares it.
 */
function withoutFaceClips(lod0: Uint8Array): Buffer {
  const { json, bin } = unpackGlb(lod0);
  for (const animation of (json.animations ?? []) as Json[]) {
    const kept = (animation.channels as Json[]).filter((channel) => channel.target.path !== "weights");
    const used = [...new Set(kept.map((channel) => channel.sampler as number))].sort((a, b) => a - b);
    animation.samplers = used.map((index) => animation.samplers[index]);
    animation.channels = kept.map((channel) => ({ ...channel, sampler: used.indexOf(channel.sampler) }));
  }
  return packGlb(json, bin);
}

/** A prop in core glTF: a flame's strength beyond 1 needs an extension the production profile leaves out. */
async function coreProp(file: string): Promise<Uint8Array> {
  const io = humanoidIo(), document = await io.read(file);
  for (const extension of document.getRoot().listExtensionsUsed()) {
    if (extension.extensionName !== "KHR_materials_emissive_strength") throw new Error(`${path.basename(file)} uses ${extension.extensionName}`);
    extension.dispose();
  }
  return io.writeBinary(document);
}

export async function buildVillagers({ outDir, people, clips: only, cloth = "stored", log = () => {} }: {
  outDir: string; people?: string[]; clips?: string[]; cloth?: "stored" | "nedo"; log?: (line: string) => void;
}) {
  const root = path.resolve(outDir), work = path.join(root, "work");
  await mkdir(work, { recursive: true });
  await run("bun", [path.join(ROOT, "scripts/install-anatomical-humans.ts"), ...(cloth === "nedo" ? ["--cloth"] : [])]);
  await simplifierReady();
  const io = humanoidIo(), clips = await readClips(), names = only ?? Object.keys(clips);
  const cast = people ?? (await readdir(path.join(AUTHORED, "people"))).map((file) => path.basename(file, ".json")).sort();
  const store = async (bytes: Uint8Array) => (await storeAssetObject(root, { bytes, kind: "scene", mediaType: "model/gltf-binary" })).asset;

  const selections: Json[] = [], assets: AssetRef[] = [], villagers: Json[] = [], props = new Map<string, Uint8Array>(), lineage: Json = {};
  log("draw the sewing patterns and paint every look");
  const garments = await readGarments(), wardrobe = await buildWardrobe(work, cast, true);
  for (const person of cast) {
    const key = villagerKey(person), exported = path.join(work, `${person}.export`);
    log(`${key}: dress, move and check`);
    await buildPerson({ person, names, wardrobe, cloth, keep: cloth === "nedo", work, out: exported, log });
    const record = JSON.parse(await readFile(path.join(exported, `human.${person}.clips.json`), "utf8")) as Json;
    for (const file of await readdir(exported)) if (file.startsWith("prop.")) props.set(file.slice(5, -4), await coreProp(path.join(exported, file)));

    log(`${key}: fit to ${VILLAGER_TRIANGLES} triangles, KTX2, levels`);
    const { glb, authored, drawn, errorM } = await fitted(path.join(exported, `human.${person}.glb`));
    const [encoded] = await encodeDressed(root, VILLAGERS_RELEASE, [await store(glb)]);
    const lod0 = new Uint8Array(await resolveAssetObject(root, encoded!));
    const document = await io.readBinary(lod0);
    const bounds = restBounds(document);
    const sphere = { center: bounds.min.map((low, k) => +((low + bounds.max[k]!) / 2).toFixed(4)), radius: +(Math.hypot(...bounds.min.map((low, k) => bounds.max[k]! - low)) / 2).toFixed(4) };
    const built = humanoidPieceLevels(document);
    const piece = await measureHumanoidPiece(document, built, { variant: "default", figureSphere: sphere, sockets: [], workspace: path.join(work, "silhouettes", person), assetId: key });
    log(`${key}: ${[piece.lod0, ...piece.levels.map((level) => level.triangles)].join(" / ")} triangles${piece.floorMisses.length ? `; ${piece.floorMisses.join("; ")}` : ""}`);
    assets.push(encoded!, await store(indexOnlyLevelsGlb(withoutFaceClips(lod0), built.levels)));
    selections.push({ key, variant: "default" }, { key, variant: humanoidLevelsVariant("default"), levelsOf: "default" });

    const design = await readFile(path.join(AUTHORED, "people", `${person}.json`));
    villagers.push({
      key, variant: "default", person, triangles: piece.lod0, drawnTriangles: drawn, authoredTriangles: authored, budgetErrorM: +errorM.toFixed(5), joints: record.joints,
      restHeight: +(bounds.max[1]! - bounds.min[1]!).toFixed(4), mouth: record.mouth, wears: record.wears, clips: record.clips, ...pieceLodFields(piece),
    });
    lineage[key] = { design: sha256Bytes(design), cloth: sha256Bytes(await readFile(clothStore(person))), exported: sha256Bytes(glb) };
    await rm(path.join(work, `${person}.cloth`), { recursive: true, force: true });
  }
  for (const [prop, bytes] of [...props].sort(([a], [b]) => (a < b ? -1 : 1))) {
    assets.push(await store(bytes));
    selections.push({ key: propKey(prop), variant: "default" });
  }

  log("encode the looks");
  const looks: Json[] = [], pictures: AssetRef[] = [];
  for (const [garment, data] of Object.entries(garments)) {
    for (const [look, given] of Object.entries(data.looks)) {
      looks.push({ key: lookKey(garment, look), garment, look, materials: data.pieces.map((piece) => piece.name), cut: Boolean(given.cut), shows: lookShows(given) });
      pictures.push(await store(await lookScene(wardrobe, garment, look, data)));
      selections.push({ key: lookKey(garment, look), variant: "default" });
    }
  }
  assets.push(...await encodeDressed(root, VILLAGERS_RELEASE, pictures));

  const descriptor = {
    schema: VILLAGERS_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", facing: "+Z", handedness: "right", origin: "footprint-ground-center",
    rig: "one humanoid skeleton per villager with the joint names of the generic bodies, at each person's own proportions, and skirt_<column>_<row> chains for a hanging garment. "
      + "Play a villager's own clips: another's would move its feet and miss its mouth.",
    clips: {
      names, rootMotion: "in-place", loop: "names ending in _Loop",
      blending: "every standing action starts and ends in the idle pose; crossfade joint by joint, about 0.35 s",
      props: "props[].matrix is row by row: world = joint * matrix * prop. A null joint stands in the world, beside the villager's origin. The key is villager.prop.<prop>",
      seat: "a sitting clip expects a seat of this radius with its top at this height, at x and y (forward is -y)",
      contact: "contactSeconds: when food or drink reaches the mouth", strike: "Chop_Wood_Loop's axe lands on the block's log",
    },
    looks: {
      entries: looks,
      use: "A garment has one texture layout on every villager. To dress one in another look of a garment it wears, give the material of each name in materials the base colour texture, "
        + "alpha mode and cutoff of the same-named material in the look's entry, and keep the villager's own normal map and vertex colour (the folds and the shade between them).",
      shows: "a look's cuts are alpha-tested. Draw the villager's under.<region> nodes that the looks it wears list here, and hide the others: skin and hose lie there that whole cloth covers.",
    },
    morphs: ["mouth.open", "blink", "smile"],
    lodPolicy: HUMANOID_LOD_POLICY, props: [...props.keys()].sort().map(propKey), villagers,
  };
  const descriptorBytes = Buffer.from(`${canonicalJson(descriptor)}\n`);
  await writeFile(path.join(root, VILLAGERS_DESCRIPTOR_FILE), descriptorBytes);
  const attachment = (await storeAssetObject(root, { bytes: descriptorBytes, kind: "descriptor", mediaType: "application/json", metadata: { schema: VILLAGERS_DESCRIPTOR_SCHEMA } })).asset;
  selections[0]!.attachments = [{ name: "villagers-descriptor" }];

  log("export the bundle and pack the release tar");
  const bundleDir = path.join(root, "bundle");
  await rm(bundleDir, { recursive: true, force: true });
  await exportAssetBundle(root, bundleDir, { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets, attachments: [attachment] } });
  const tar = path.join(root, VILLAGERS_TAR_NAME);
  const packed = JSON.parse((await run("bun", [path.join(ROOT, "scripts/pack-asset-bundle.ts"), bundleDir, tar])).trim()) as Json;
  const ref = readAssetBundleTar(await readFile(tar)).find((item) => item.path === ASSET_BUNDLE_REF_FILE);
  if (!ref) throw new Error("the packed bundle has no export ref");
  await writeFile(path.join(root, ASSET_BUNDLE_REF_FILE), ref.bytes);
  await writeFile(path.join(root, "lineage.json"), `${JSON.stringify({ release: VILLAGERS_RELEASE, sources: await readSources(), villagers: lineage }, null, 2)}\n`);
  return { tar, bundleDir, tarSha256: packed.sha256 as string, tarByteLength: packed.byteLength as number, descriptor };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { out: { type: "string" }, person: { type: "string" }, clips: { type: "string" }, cloth: { type: "string", default: "stored" } } });
  if (!values.out || (values.cloth !== "stored" && values.cloth !== "nedo")) {
    console.error("Usage: ASSET_TOOLING_BLENDER=<blender> bun scripts/build-villagers.ts --out <directory> [--person man,elder] [--clips Drink,Walk_Loop] [--cloth stored|nedo]");
    process.exit(2);
  }
  const result = await buildVillagers({ outDir: values.out, cloth: values.cloth, ...(values.person ? { people: values.person.split(",") } : {}), ...(values.clips ? { clips: values.clips.split(",") } : {}), log: (line) => console.error(`[villagers] ${line}`) });
  console.log(JSON.stringify({ tar: result.tar, tarSha256: result.tarSha256, tarByteLength: result.tarByteLength }, null, 2));
}
