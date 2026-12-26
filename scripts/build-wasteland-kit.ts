// Build Dustline's wasteland kit (docs/wasteland-kit.md) from the scripted recipes adapters/blender/wasteland_kit.py and
// wasteland_atlas.py:
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-wasteland-kit.ts [--textures full|half] --out <directory>
// One external.blender.script@1 run paints the shared atlas, then every piece's level is a run that takes its pages as
// declared inputs, imported through scene.import.gltf@2. <directory> becomes the object-store root; the bundle is
// exported to <directory>/bundle and packed to <directory>/wasteland.kit.tar.
import path from "node:path";
import { mkdir } from "node:fs/promises";
import { NodeIO, type Accessor, type Document, type Node } from "@gltf-transform/core";
import { resample } from "@gltf-transform/functions";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { storeAssetObject } from "../src/asset-store.js";
import { blenderScriptSpec, type BlenderSpecInput } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { sha256Bytes } from "../src/hash.js";
import { buildKitPart, documentBounds, exportKitBundle, ktx2Assets, round, round3, runKitCli, scaledLodDistances, triangles, type KitPart, type Vec3 } from "../src/kit-bundle.js";
import type { AssetRef } from "../src/operations.js";

const TRADES = ["hand", "soldier", "farmer", "driver", "mechanic", "medic", "scout"] as const;
const SEXES = ["woman", "man"] as const;
/** Children by age: how tall the simulation takes them to be. */
const CHILDREN = { child: 1.12, youth: 1.48 } as const;
const GOODS = ["water", "food", "fuel", "scrap"] as const;
/** Full sizes over the ground (x, y, z), as dustline-sim's `building.rs`: what the simulation collides with. */
export const WASTELAND_BUILDINGS = {
  "camp": [8, 3.8, 6.8], "shelter": [6.8, 2.6, 4.4], "greenhouse": [8.4, 2.4, 4.8], "condenser": [3, 5.2, 3], "workshop": [8.4, 4, 6.4],
  "storehouse": [6.8, 3.4, 5.2], "barracks": [8.4, 3.2, 5.2], "infirmary": [6.4, 2.8, 4.8], "guard-post": [2.6, 4.8, 2.6],
  "lantern-house": [6, 7.2, 6], "deep-well": [5.2, 4.4, 5.2], "eyrie": [3.4, 8.4, 3.4],
} as const satisfies Record<string, Vec3>;

/** The peoples of the wasteland, each with a camp, a sign and a dress of its own over the shared pieces. */
export const WASTELAND_CLANS = ["lanternfolk", "rustmarch", "saltwalkers", "thornwell", "kestrels"] as const;

type Piece = {
  /** The most triangles at the three levels. */
  ceiling: readonly [number, number, number];
  /** The box the simulation collides with; `null` stops nobody. */
  solid: Readonly<Vec3> | null;
};

/** Every piece, its triangle ceilings and its collision. */
export const WASTELAND_PIECES: Record<string, Piece> = {};
for (const trade of TRADES) for (const sex of SEXES) WASTELAND_PIECES[`person.${trade}.${sex}`] = { ceiling: [1500, 480, 240], solid: [0.68, 1.8, 0.68] };
for (const [age, height] of Object.entries(CHILDREN)) for (const sex of ["girl", "boy"]) WASTELAND_PIECES[`person.${age}.${sex}`] = { ceiling: [1100, 420, 210], solid: [0.68, height, 0.68] };
WASTELAND_PIECES["vehicle.truck"] = { ceiling: [3600, 1300, 420], solid: [2.7, 2.8, 2.7] };
WASTELAND_PIECES["vehicle.buggy"] = { ceiling: [4000, 1400, 420], solid: [2.7, 2.8, 2.7] };
WASTELAND_PIECES["vehicle.ram"] = { ceiling: [3600, 1300, 460], solid: [2.7, 2.8, 2.7] };
WASTELAND_PIECES["vehicle.wain"] = { ceiling: [3600, 1300, 460], solid: [2.7, 2.8, 2.7] };
for (const vehicle of ["truck", "buggy", "ram", "wain"]) WASTELAND_PIECES[`wreck.${vehicle}`] = { ceiling: [900, 400, 160], solid: null };
for (const good of GOODS) {
  WASTELAND_PIECES[`load.${good}`] = { ceiling: [2400, 700, 260], solid: null };
  WASTELAND_PIECES[`pack.${good}`] = { ceiling: [320, 150, 70], solid: null };
  for (const state of ["full", "half", "low"]) WASTELAND_PIECES[`deposit.${good}.${state}`] = { ceiling: [3700, 900, 320], solid: null };
}
for (const [name, solid] of Object.entries(WASTELAND_BUILDINGS)) {
  WASTELAND_PIECES[`building.${name}`] = { ceiling: [6000, 2400, 700], solid };
  WASTELAND_PIECES[`frame.${name}`] = { ceiling: [2600, 1200, 500], solid };
  WASTELAND_PIECES[`ruin.${name}`] = { ceiling: [2600, 1200, 500], solid: null };
}
for (const clan of WASTELAND_CLANS) {
  WASTELAND_PIECES[`camp.${clan}`] = { ceiling: [3600, 1300, 480], solid: null };
  WASTELAND_PIECES[`banner.${clan}`] = { ceiling: [420, 200, 90], solid: null };
  for (const sex of SEXES) WASTELAND_PIECES[`garb.${clan}.${sex}`] = { ceiling: [220, 100, 48], solid: null };
}
for (const which of [1, 2, 3]) {
  WASTELAND_PIECES[`scenery.rock-${which}`] = { ceiling: [500, 180, 60], solid: [2, 2, 2] };
  WASTELAND_PIECES[`scenery.wall-${which}`] = { ceiling: [900, 300, 100], solid: [6, 3, 0.7] };
}
WASTELAND_PIECES["scenery.hulk"] = { ceiling: [1200, 500, 160], solid: [6.8, 2.6, 3] };
for (const which of [1, 2]) WASTELAND_PIECES[`scenery.scrub-${which}`] = { ceiling: [400, 200, 80], solid: null };
WASTELAND_PIECES["scenery.road"] = { ceiling: [320, 80, 60], solid: null };

export const WASTELAND_PIECE_NAMES = Object.keys(WASTELAND_PIECES);
export const WASTELAND_VARIANTS = ["default", "lod1", "lod2"] as const;
/** One rolling release, never numbered. */
export const WASTELAND_RELEASE = "wasteland-kit";
export const WASTELAND_TAR_NAME = "wasteland.kit.tar";
export const WASTELAND_MATERIAL = "wasteland";
export const WASTELAND_DESCRIPTOR_SCHEMA = "wasteland-kit-descriptor-v1";
export const WASTELAND_DESCRIPTOR_ATTACHMENT = "wasteland-kit-descriptor";
/** Where full detail and lod1 end for a piece up to 1 m across, in metres at the reference FOV; larger pieces keep them longer. */
export const WASTELAND_LOD_DISTANCES = [60, 180] as const;
/** The clips every grown survivor has; a scout also looks out over the land. */
export const WASTELAND_CLIPS = ["idle", "walk", "run", "carry", "strike", "tend", "aim", "shoot", "ready", "patrol", "sit", "sleep", "wounded", "die"] as const;
/** What a child does. It neither fights nor is hurt. */
export const WASTELAND_CHILD_CLIPS = ["idle", "walk", "run", "carry", "tend", "sit", "sleep"] as const;
export const wastelandClips = (piece: string): readonly string[] =>
  /^person\.(child|youth)\./.test(piece) ? WASTELAND_CHILD_CLIPS : piece.startsWith("person.scout.") ? [...WASTELAND_CLIPS, "look"] : WASTELAND_CLIPS;
/** Triangles a level of detail spares at least; a garb of 90 is drawn as it is at any distance. */
export const WASTELAND_LEAST_SPARED = 120;
const LOD_REFERENCE_FOV_Y = 60;
/** Observations a piece may declare that the descriptor passes on. */
const EXTRAS = ["height", "stride", "clips", "expecting", "wheels", "seats", "bed", "exhaust", "gun", "doors", "work", "smoke", "sparks", "stand", "muzzle", "reach"] as const;

export const wastelandKey = (piece: string) => `wasteland.${piece}`;

/** Every drawn node of a piece, its origin in the piece, and its layer. */
const parts = (document: Document) => document.getRoot().listNodes().filter((node) => node.getMesh()).map((node) => {
  const name = node.getName(), layer = /\.(tribe|glow)$/.exec(name)?.[1];
  return { node: name, ...(layer ? { layer } : {}), origin: round3(node.getWorldTranslation()) };
});

/**
 * Occlusion in a byte and atlas places in two, both normalized as core glTF allows: 32 bytes a corner instead of 44.
 * A byte steps the light by 0.4 %, two bytes the 2048 texels of the atlas by a thirty-second of one.
 */
function pack(document: Document) {
  for (const accessor of document.getRoot().listAccessors()) {
    const semantics = new Set(document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives()).flatMap((primitive) => primitive.listSemantics().filter((semantic) => primitive.getAttribute(semantic) === accessor)));
    const colour = semantics.has("COLOR_0");
    if (!colour && !semantics.has("TEXCOORD_0")) continue;
    const [from, to] = [accessor.getElementSize(), colour ? 4 : 2], most = colour ? 255 : 65_535;
    const packed = colour ? new Uint8Array(accessor.getCount() * to) : new Uint16Array(accessor.getCount() * to);
    const element: number[] = [];
    for (let index = 0; index < accessor.getCount(); index += 1) {
      accessor.getElement(index, element);
      for (let part = 0; part < to; part += 1) packed[index * to + part] = Math.round(Math.min(Math.max(part < from ? element[part]! : 1, 0), 1) * most);
    }
    accessor.setNormalized(true).setType(colour ? "VEC4" : "VEC2").setArray(packed);
  }
}

/**
 * The clips without what does not move: Blender writes every joint's place and size into every clip, though only a few
 * joints shift and none grows. A track goes when it holds the joint's rest in all clips, so no clip keeps a pose of
 * another. Keys on the line between their neighbours go too, turns take two bytes a part as core glTF allows, and equal
 * keys and times are stored once.
 */
async function still(document: Document) {
  await document.transform(resample({ tolerance: 5e-4, cleanup: false }));
  const animations = document.getRoot().listAnimations();
  const rests = (node: Node, path: string) => animations.flatMap((animation) => animation.listChannels()).filter((channel) => channel.getTargetNode() === node && channel.getTargetPath() === path).every((channel) => {
    const keys = channel.getSampler()!.getOutput()!, rest = path === "scale" ? node.getScale() : node.getTranslation(), key: number[] = [];
    for (let index = 0; index < keys.getCount(); index += 1) if (keys.getElement(index, key).some((value, axis) => Math.abs(value - rest[axis]!) > 1e-4)) return false;
    return true;
  });
  const channels = animations.flatMap((animation) => animation.listChannels().map((channel) => ({ animation, channel })));
  const idle = channels.filter(({ channel }) => channel.getTargetPath() !== "rotation" && rests(channel.getTargetNode()!, channel.getTargetPath()!));
  const orphans = new Set<Accessor>();
  for (const { channel } of idle) {
    const sampler = channel.getSampler()!;
    orphans.add(sampler.getInput()!).add(sampler.getOutput()!);
    channel.dispose();
    sampler.dispose();
  }
  const known = new Map<string, Accessor>();
  const once = (accessor: Accessor) => {
    const name = `${accessor.getType()} ${accessor.getArray()!.join()}`, same = known.get(name);
    if (!same) known.set(name, accessor);
    else if (same !== accessor) orphans.add(accessor);
    return same ?? accessor;
  };
  const kept = new Set<Accessor>();
  for (const sampler of animations.flatMap((animation) => animation.listSamplers())) {
    const keys = sampler.getOutput()!;
    if (keys.getType() === "VEC4" && !keys.getNormalized()) keys.setArray(Int16Array.from(keys.getArray()!, (part) => Math.round(Math.min(Math.max(part, -1), 1) * 32_767))).setNormalized(true);
    sampler.setInput(once(sampler.getInput()!)).setOutput(once(sampler.getOutput()!));
    kept.add(sampler.getInput()!).add(sampler.getOutput()!);
  }
  for (const accessor of orphans) if (!kept.has(accessor)) accessor.dispose();
}

type Inputs = { script: BlenderSpecInput } & Record<string, BlenderSpecInput>;
export function createWastelandSpec({ piece, level, inputs, blenderVersion }: { piece: string; level: number; inputs: Inputs; blenderVersion: string }) {
  return blenderScriptSpec({ assetId: `wasteland.${piece}`, inputs, blenderVersion, arguments: { schemaVersion: 1, piece, level }, output: "wasteland.glb" });
}

type Built = KitPart & { piece: string; variant: (typeof WASTELAND_VARIANTS)[number] };

/** Run `work` over `items`, `width` at a time, keeping their order. */
async function pool<T, R>(items: readonly T[], width: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    for (let index = next++; index < items.length; index = next++) results[index] = await work(items[index]!);
  }));
  return results;
}

export async function buildWastelandKit({ outDir, log = () => {}, pieces = WASTELAND_PIECE_NAMES }: { outDir: string; log?: (line: string) => void; pieces?: readonly string[] }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const [script, atlas, common] = await Promise.all(["wasteland_kit.py", "wasteland_atlas.py", "kit_common.py"].map((name) => readBlenderRecipeSource(name)));
  const blenderVersion = script!.blenderVersion;
  const files = { "wasteland_kit.py": script!.bytes, "wasteland_atlas.py": atlas!.bytes, "kit_common.py": common!.bytes };
  const sources: Inputs = {
    script: { path: "wasteland_kit.py", sha256: script!.sha256 }, atlas: { path: "wasteland_atlas.py", sha256: atlas!.sha256 }, common: { path: "kit_common.py", sha256: common!.sha256 },
  };

  log("paint the atlas");
  const card = await buildKitPart(root, { workspace: path.join(root, "pieces", "atlas"), files, spec: createWastelandSpec({ piece: "atlas", level: 0, inputs: sources, blenderVersion }) });
  const pages: Record<string, Uint8Array> = {};
  for (const texture of card.document.getRoot().listTextures()) pages[texture.getName().replace(/^wasteland-/, "")] = texture.getImage()!;
  if (!pages.colour || !pages.packed) throw new Error(`the atlas run gave the pages ${Object.keys(pages).join(", ")}`);
  const inputs: Inputs = { ...sources, colour: { path: "colour.png", sha256: sha256Bytes(pages.colour) }, packed: { path: "packed.png", sha256: sha256Bytes(pages.packed) } };

  const runs = pieces.flatMap((piece) => WASTELAND_VARIANTS.map((variant, level) => ({ piece, variant, level })));
  const all: Built[] = await pool(runs, 3, async ({ piece, variant, level }) => {
    log(`generate ${piece} ${variant}`);
    return { piece, variant, ...await buildKitPart(root, {
      workspace: path.join(root, "pieces", `${piece}.${variant}`), files: { ...files, "colour.png": pages.colour!, "packed.png": pages.packed! },
      spec: createWastelandSpec({ piece, level, inputs, blenderVersion }),
    }) };
  });

  // A level exists only if it has at most half the triangles of the one before (docs/kit-standard.md), and if it
  // spares enough of them to be worth an asset: a bundle holds 256.
  const built: Built[] = [];
  for (const piece of pieces) {
    let last = Infinity;
    for (const part of all.filter((each) => each.piece === piece)) {
      const count = triangles(part.document);
      if (part.variant !== "default" && (count > last / 2 || last - count < WASTELAND_LEAST_SPARED)) continue;
      const ceiling = WASTELAND_PIECES[piece]!.ceiling[WASTELAND_VARIANTS.indexOf(part.variant)]!;
      if (count > ceiling) throw new Error(`${piece} ${part.variant} has ${count} triangles, more than its ${ceiling}`);
      for (const texture of part.document.getRoot().listTextures()) {
        const page = pages[texture.getName().replace(/^wasteland-/, "")];
        if (!page || sha256Bytes(texture.getImage()!) !== sha256Bytes(page)) throw new Error(`${piece} ${part.variant}: '${texture.getName()}' is not the shared atlas`);
      }
      pack(part.document);
      await still(part.document);
      built.push(part);
      last = count;
    }
  }

  log("measure the descriptor");
  const tan = Math.tan((LOD_REFERENCE_FOV_Y / 2) * Math.PI / 180);
  const assets = pieces.map((piece) => {
    const levels = built.filter((part) => part.piece === piece);
    const { document, observations } = levels[0]!;
    const bounds = documentBounds(document);
    const radius = round(Math.hypot(...[0, 1, 2].map((k) => bounds.max[k]! - bounds.min[k]!)) / 2);
    const distances = scaledLodDistances(WASTELAND_LOD_DISTANCES, bounds);
    const { solid } = WASTELAND_PIECES[piece]!;
    // Everything solid stands on the ground, but a rock is scaled about its middle.
    const middle = solid && !piece.startsWith("scenery.rock") ? solid[1] / 2 : 0;
    const entry: Record<string, unknown> = {
      key: wastelandKey(piece), role: piece.split(".")[0], triangles: triangles(document), bounds,
      footprint: { width: round(bounds.max[0] - bounds.min[0]), depth: round(bounds.max[2] - bounds.min[2]), height: round(bounds.max[1]) },
      ...(solid ? {} : { collision: "none" }),
      collisionProxies: solid ? [{ name: piece, tag: "solid", center: [0, middle, 0], size: [...solid] }] : [],
      parts: parts(document),
      lods: {
        boundingSphere: { center: round3([0, 1, 2].map((k) => (bounds.min[k]! + bounds.max[k]!) / 2)), radius },
        levels: levels.map((level, index) => {
          const distance = index < levels.length - 1 ? distances[index] : undefined;
          return { variant: level.variant, triangles: triangles(level.document), minScreenSize: distance ? round(Number((radius / (distance * tan)).toFixed(4))) : 0, referenceMaxDistance: distance ?? null };
        }),
      },
    };
    for (const extra of EXTRAS) if (observations[extra] !== undefined) entry[extra] = observations[extra];
    return entry;
  });
  const descriptor = {
    schema: WASTELAND_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", handedness: "right", material: WASTELAND_MATERIAL,
    facing: "+X is ahead: where a survivor looks, a vehicle drives and a gun points",
    origin: "On the ground in the middle; foundations reach 0.8 m below it. A load has the origin of the truck it lies on, a pack its own middle, a rock the middle of the 2 m cube it is scaled from.",
    layers: "A node may have the children '<node>.tribe' and '<node>.glow'. Multiply the base colour of a tribe layer, which is near white, by the tribe's colour. A glow layer is a lamp: draw it unlit or emissive while it burns. parts lists every drawn node with its origin in the piece.",
    movement: "A survivor's limbs are nodes that turn about their joints; the clips are glTF animations of those nodes in the default variant and fit lod1 and lod2, whose nodes are the same. stride is the metres one loop of a gait covers. Leave out the nodes that expecting names, with their layers, unless the woman expects a child. Wheels turn about Z, a gun about Y.",
    placement: "load.* is drawn over an empty truck or wain. camp.<clan> is drawn over building.camp, banner.<clan> stands beside a building, and what garb.<clan>.<sex> hangs on a node goes on the limb of that name of any person of that sex. frame.* and ruin.* take the place of the building of that name. Doors, seats, work and stand places are in the piece's frame.",
    lodSelection: {
      metric: "projected-bounding-sphere-height-fraction", referenceFovYDegrees: LOD_REFERENCE_FOV_Y,
      rule: "Use the first level whose minScreenSize is at most the asset's projected bounding-sphere diameter divided by the viewport height (radius / (distance * tan(fovY / 2)), scaled by the instance scale). referenceMaxDistance is the distance in metres at which that level ends for an unscaled instance at referenceFovYDegrees.",
    },
    assets,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: WASTELAND_DESCRIPTOR_ATTACHMENT, mediaType: "application/json" })).asset;

  log("encode the atlas as KTX2 (ktx create)");
  const io = new NodeIO();
  const plain: AssetRef[] = [];
  for (const part of built) plain.push((await storeAssetObject(root, { bytes: await io.writeBinary(part.document), kind: "scene", mediaType: "model/gltf-binary" })).asset);
  const delivered = await ktx2Assets(root, WASTELAND_RELEASE, plain);
  const selections = built.map((part, index) => ({ key: wastelandKey(part.piece), variant: part.variant, ...(index === 0 ? { attachments: [{ name: WASTELAND_DESCRIPTOR_ATTACHMENT }] } : {}) }));
  const packed = await exportKitBundle(root, {
    tarName: WASTELAND_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor,
    documents: Object.fromEntries(built.map((part) => [`${part.piece}/${part.variant}`, part.document])) as Record<string, Document>,
    lineage: {
      recipe: { script: "adapters/blender/wasteland_kit.py", sha256: script!.sha256, atlas: { script: "adapters/blender/wasteland_atlas.py", sha256: atlas!.sha256 }, common: { script: "adapters/blender/kit_common.py", sha256: common!.sha256 }, blenderVersion },
      release: WASTELAND_RELEASE, descriptor: descriptorAsset,
    },
  };
}

if (import.meta.main) await runKitCli("scripts/build-wasteland-kit.ts", WASTELAND_RELEASE, buildWastelandKit, { descriptorFile: true });
