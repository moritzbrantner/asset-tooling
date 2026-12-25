// Build Siege's garrison kit (docs/siege-garrison.md) from the scripted recipes adapters/blender/siege_garrison.py and
// siege_garrison_atlas.py, which share the wasteland kit's figure tools (wasteland_kit.py, wasteland_atlas.py):
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-siege-garrison.ts [--textures full|half] --out <directory>
// One external.blender.script@1 run paints the shared atlas, then every piece's level is a run that takes its pages as
// declared inputs, imported through scene.import.gltf@2. <directory> becomes the object-store root; the bundle is
// exported to <directory>/bundle and packed to <directory>/siege-garrison.kit.tar.
import path from "node:path";
import { mkdir } from "node:fs/promises";
import { NodeIO, type Document } from "@gltf-transform/core";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { storeAssetObject } from "../src/asset-store.js";
import { blenderScriptSpec, type BlenderSpecInput } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { sha256Bytes } from "../src/hash.js";
import { buildKitPart, documentBounds, exportKitBundle, ktx2Assets, round, round3, runKitCli, scaledLodDistances, triangles, type KitPart } from "../src/kit-bundle.js";
import type { AssetRef } from "../src/operations.js";

/** Both sides' people. */
export const GARRISON_PEOPLE = ["archer", "guard", "gunner", "crew-1", "crew-2"] as const;

/** Every piece with the most triangles at its levels. People have two, everything else, of which a siege has a handful, one. */
export const GARRISON_PIECES: Record<string, readonly number[]> = {
  ...Object.fromEntries(GARRISON_PEOPLE.map((who) => [`person.${who}`, [1300, 460]])),
  "thrower.base": [900], "thrower.stock": [900], "thrower.wreck": [900],
  "bolt": [120], "arrow": [60], "rock": [120],
  "mantlet.whole": [600], "mantlet.pierced": [600],
  "hides.1": [400], "hides.2": [400], "hides.3": [400], "hides.4": [400],
  "barricade": [400], "prop": [200], "timber": [40],
};

export const GARRISON_PIECE_NAMES = Object.keys(GARRISON_PIECES);
export const GARRISON_VARIANTS = ["default", "lod1"] as const;
/** One rolling release, never numbered. */
export const GARRISON_RELEASE = "siege-garrison";
export const GARRISON_TAR_NAME = "siege-garrison.kit.tar";
export const GARRISON_MATERIAL = "siege-garrison";
export const GARRISON_DESCRIPTOR_SCHEMA = "siege-garrison-descriptor-v1";
export const GARRISON_DESCRIPTOR_ATTACHMENT = "siege-garrison-descriptor";
/** Where full detail ends for a piece up to 1 m across, in metres at the reference FOV. */
export const GARRISON_LOD_DISTANCES = [30] as const;
/** The clips everyone has. */
export const GARRISON_CLIPS = ["watch", "walk", "run", "carry", "draw", "loose", "duck", "work", "wind", "push", "heave", "reel", "fall", "lie", "yield"] as const;
const LOD_REFERENCE_FOV_Y = 60;
/** Observations a piece may declare that the descriptor passes on. */
const EXTRAS = ["height", "stride", "clips", "limbs", "shownWhen", "pivot", "bolt"] as const;

export const garrisonKey = (piece: string) => `siege-garrison.${piece}`;

/** Every drawn node of a piece and its origin in the piece. */
const parts = (document: Document) => document.getRoot().listNodes().filter((node) => node.getMesh()).map((node) => ({ node: node.getName(), origin: round3(node.getWorldTranslation()) }));

type Inputs = { script: BlenderSpecInput } & Record<string, BlenderSpecInput>;
export function createGarrisonSpec({ piece, level, inputs, blenderVersion }: { piece: string; level: number; inputs: Inputs; blenderVersion: string }) {
  return blenderScriptSpec({ assetId: `siege-garrison.${piece}`, inputs, blenderVersion, arguments: { schemaVersion: 1, piece, level }, output: "siege-garrison.glb" });
}

type Built = KitPart & { piece: string; variant: (typeof GARRISON_VARIANTS)[number] };

/** Run `work` over `items`, `width` at a time, keeping their order. */
async function pool<T, R>(items: readonly T[], width: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    for (let index = next++; index < items.length; index = next++) results[index] = await work(items[index]!);
  }));
  return results;
}

export async function buildSiegeGarrison({ outDir, log = () => {}, pieces = GARRISON_PIECE_NAMES }: { outDir: string; log?: (line: string) => void; pieces?: readonly string[] }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const names = { script: "siege_garrison.py", atlas: "siege_garrison_atlas.py", figures: "wasteland_kit.py", painting: "wasteland_atlas.py", common: "kit_common.py" };
  const recipes = await Promise.all(Object.entries(names).map(async ([input, name]) => ({ input, name, ...await readBlenderRecipeSource(name) })));
  const { blenderVersion } = recipes[0]!;
  const files = Object.fromEntries(recipes.map(({ name, bytes }) => [name, bytes]));
  const sources = Object.fromEntries(recipes.map(({ input, name, sha256 }) => [input, { path: name, sha256 }])) as Inputs;

  log("paint the atlas");
  const card = await buildKitPart(root, { workspace: path.join(root, "pieces", "atlas"), files, spec: createGarrisonSpec({ piece: "atlas", level: 0, inputs: sources, blenderVersion }) });
  const pages: Record<string, Uint8Array> = {};
  for (const texture of card.document.getRoot().listTextures()) pages[texture.getName().replace(/^siege-garrison-/, "")] = texture.getImage()!;
  if (!pages.colour || !pages.packed) throw new Error(`the atlas run gave the pages ${Object.keys(pages).join(", ")}`);
  const inputs: Inputs = { ...sources, colour: { path: "colour.png", sha256: sha256Bytes(pages.colour) }, packed: { path: "packed.png", sha256: sha256Bytes(pages.packed) } };

  const runs = pieces.flatMap((piece) => GARRISON_VARIANTS.slice(0, GARRISON_PIECES[piece]!.length).map((variant, level) => ({ piece, variant, level })));
  const all: Built[] = await pool(runs, 3, async ({ piece, variant, level }) => {
    log(`generate ${piece} ${variant}`);
    return { piece, variant, ...await buildKitPart(root, {
      workspace: path.join(root, "pieces", `${piece}.${variant}`), files: { ...files, "colour.png": pages.colour!, "packed.png": pages.packed! },
      spec: createGarrisonSpec({ piece, level, inputs, blenderVersion }),
    }) };
  });

  // A level exists only if it has at most half the triangles of the one before (docs/kit-standard.md).
  const built: Built[] = [];
  for (const piece of pieces) {
    let last = Infinity;
    for (const part of all.filter((each) => each.piece === piece)) {
      const count = triangles(part.document);
      if (part.variant !== "default" && count > last / 2) continue;
      const ceiling = GARRISON_PIECES[piece]![GARRISON_VARIANTS.indexOf(part.variant)]!;
      if (count > ceiling) throw new Error(`${piece} ${part.variant} has ${count} triangles, more than its ${ceiling}`);
      for (const texture of part.document.getRoot().listTextures()) {
        const page = pages[texture.getName().replace(/^siege-garrison-/, "")];
        if (!page || sha256Bytes(texture.getImage()!) !== sha256Bytes(page)) throw new Error(`${piece} ${part.variant}: '${texture.getName()}' is not the shared atlas`);
      }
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
    const distances = scaledLodDistances(GARRISON_LOD_DISTANCES, bounds);
    const entry: Record<string, unknown> = {
      key: garrisonKey(piece), role: piece.split(".")[0], triangles: triangles(document), bounds,
      footprint: { width: round(bounds.max[0] - bounds.min[0]), depth: round(bounds.max[2] - bounds.min[2]), height: round(bounds.max[1]) },
      // The game's rules say what stands in whose way; nothing here is a body.
      collision: "none", collisionProxies: [],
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
    schema: GARRISON_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", handedness: "right", material: GARRISON_MATERIAL,
    facing: "+X is ahead: where a person looks, the engine shoots and the ram drives. A mantlet's outside, a barricade's and a prop's gate look towards +X.",
    origin: "On the ground in the middle; a mantlet, a rock and thrower.wreck in their own middle. The hides hang from the eaves of the ram whose wheels stand on the ground.",
    movement: "A person's limbs are nodes that turn about their joints; the clips are glTF animations of those nodes in the default variant and fit lod1, whose limbs are the same. hips also moves. stride is the metres one loop of a gait covers. shownWhen names nodes that are left out unless their case holds. thrower.stock turns about Y and tips about Z at its pivot, on thrower.base.",
    placement: "bolt is where a loaded bolt's middle lies in thrower.stock. hides.<n> hang n times 0.4 m down from the eaves.",
    lodSelection: {
      metric: "projected-bounding-sphere-height-fraction", referenceFovYDegrees: LOD_REFERENCE_FOV_Y,
      rule: "Use the first level whose minScreenSize is at most the asset's projected bounding-sphere diameter divided by the viewport height (radius / (distance * tan(fovY / 2)), scaled by the instance scale). referenceMaxDistance is the distance in metres at which that level ends for an unscaled instance at referenceFovYDegrees.",
    },
    assets,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: GARRISON_DESCRIPTOR_ATTACHMENT, mediaType: "application/json" })).asset;

  log("encode the atlas as KTX2 (ktx create)");
  const io = new NodeIO();
  const plain: AssetRef[] = [];
  for (const part of built) plain.push((await storeAssetObject(root, { bytes: await io.writeBinary(part.document), kind: "scene", mediaType: "model/gltf-binary" })).asset);
  const delivered = await ktx2Assets(root, GARRISON_RELEASE, plain);
  const selections = built.map((part, index) => ({ key: garrisonKey(part.piece), variant: part.variant, ...(index === 0 ? { attachments: [{ name: GARRISON_DESCRIPTOR_ATTACHMENT }] } : {}) }));
  const packed = await exportKitBundle(root, {
    tarName: GARRISON_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor,
    documents: Object.fromEntries(built.map((part) => [`${part.piece}/${part.variant}`, part.document])) as Record<string, Document>,
    lineage: {
      recipe: { ...Object.fromEntries(recipes.map(({ input, name, sha256 }) => [input, { script: `adapters/blender/${name}`, sha256 }])), blenderVersion },
      release: GARRISON_RELEASE, descriptor: descriptorAsset,
    },
  };
}

if (import.meta.main) await runKitCli("scripts/build-siege-garrison.ts", GARRISON_RELEASE, buildSiegeGarrison, { descriptorFile: true });
