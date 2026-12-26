// Build Siege's tower kit (docs/siege-tower.md) from the scripted recipes adapters/blender/siege_tower.py and
// siege_tower_atlas.py, which take their people and their cloth from the garrison kit's (siege_garrison.py,
// siege_garrison_atlas.py) and the tools under those from the wasteland kit's:
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-siege-tower.ts [--textures full|half] --out <directory>
// One external.blender.script@1 run paints the shared atlas, then every piece's level is a run that takes its pages as
// declared inputs, imported through scene.import.gltf@2. <directory> becomes the object-store root; the bundle is
// exported to <directory>/bundle and packed to <directory>/siege-tower.kit.tar.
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

/** Every piece with the most triangles at its levels. The party has two, everything else, of which there is one tower, one. */
export const TOWER_PIECES: Record<string, readonly number[]> = {
  "person.stormer": [1300, 460],
  "tower.base": [900], "tower.wheel": [400],
  "tower.storey-whole": [1300], "tower.storey-holed": [1300], "tower.storey-staved": [1300], "tower.storey-burnt": [1300],
  "tower.top-whole": [900], "tower.top-burnt": [900],
  "tower.bridge": [600],
  "tower.hides-1": [400], "tower.hides-2": [400], "tower.hides-3": [600],
  "tower.curtain-1": [400], "tower.curtain-2": [400], "tower.curtain-3": [400],
  "arrow.fire": [200], "pot": [300],
};

export const TOWER_PIECE_NAMES = Object.keys(TOWER_PIECES);
export const TOWER_VARIANTS = ["default", "lod1"] as const;
/** One rolling release, never numbered. */
export const TOWER_RELEASE = "siege-tower";
export const TOWER_TAR_NAME = "siege-tower.kit.tar";
export const TOWER_MATERIAL = "siege-tower";
export const TOWER_DESCRIPTOR_SCHEMA = "siege-tower-descriptor-v1";
export const TOWER_DESCRIPTOR_ATTACHMENT = "siege-tower-descriptor";
/** Where full detail ends for a piece up to 1 m across, in metres at the reference FOV. */
export const TOWER_LOD_DISTANCES = [30] as const;
/** What a storm adds to the movements of siege-garrison, whose limbs these people have. */
export const TOWER_CLIPS = ["climb", "cross", "fight"] as const;
const LOD_REFERENCE_FOV_Y = 60;
/** Observations a piece may declare that the descriptor passes on. */
const EXTRAS = ["height", "stride", "clips", "limbs", "shownWhen"] as const;

export const towerKey = (piece: string) => `siege-tower.${piece}`;

/** Every drawn node of a piece and its origin in the piece. */
const parts = (document: Document) => document.getRoot().listNodes().filter((node) => node.getMesh()).map((node) => ({ node: node.getName(), origin: round3(node.getWorldTranslation()) }));

type Inputs = { script: BlenderSpecInput } & Record<string, BlenderSpecInput>;
export function createTowerSpec({ piece, level, inputs, blenderVersion }: { piece: string; level: number; inputs: Inputs; blenderVersion: string }) {
  return blenderScriptSpec({ assetId: `siege-tower.${piece}`, inputs, blenderVersion, arguments: { schemaVersion: 1, piece, level }, output: "siege-tower.glb" });
}

type Built = KitPart & { piece: string; variant: (typeof TOWER_VARIANTS)[number] };

/** Run `work` over `items`, `width` at a time, keeping their order. */
async function pool<T, R>(items: readonly T[], width: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    for (let index = next++; index < items.length; index = next++) results[index] = await work(items[index]!);
  }));
  return results;
}

export async function buildSiegeTower({ outDir, log = () => {}, pieces = TOWER_PIECE_NAMES }: { outDir: string; log?: (line: string) => void; pieces?: readonly string[] }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const names = { script: "siege_tower.py", atlas: "siege_tower_atlas.py", people: "siege_garrison.py", garrison: "siege_garrison_atlas.py", figures: "wasteland_kit.py", painting: "wasteland_atlas.py", common: "kit_common.py" };
  const recipes = await Promise.all(Object.entries(names).map(async ([input, name]) => ({ input, name, ...await readBlenderRecipeSource(name) })));
  const { blenderVersion } = recipes[0]!;
  const files = Object.fromEntries(recipes.map(({ name, bytes }) => [name, bytes]));
  const sources = Object.fromEntries(recipes.map(({ input, name, sha256 }) => [input, { path: name, sha256 }])) as Inputs;

  log("paint the atlas");
  const card = await buildKitPart(root, { workspace: path.join(root, "pieces", "atlas"), files, spec: createTowerSpec({ piece: "atlas", level: 0, inputs: sources, blenderVersion }) });
  const pages: Record<string, Uint8Array> = {};
  for (const texture of card.document.getRoot().listTextures()) pages[texture.getName().replace(/^siege-tower-/, "")] = texture.getImage()!;
  if (!pages.colour || !pages.packed) throw new Error(`the atlas run gave the pages ${Object.keys(pages).join(", ")}`);
  const inputs: Inputs = { ...sources, colour: { path: "colour.png", sha256: sha256Bytes(pages.colour) }, packed: { path: "packed.png", sha256: sha256Bytes(pages.packed) } };

  const runs = pieces.flatMap((piece) => TOWER_VARIANTS.slice(0, TOWER_PIECES[piece]!.length).map((variant, level) => ({ piece, variant, level })));
  const all: Built[] = await pool(runs, 3, async ({ piece, variant, level }) => {
    log(`generate ${piece} ${variant}`);
    return { piece, variant, ...await buildKitPart(root, {
      workspace: path.join(root, "pieces", `${piece}.${variant}`), files: { ...files, "colour.png": pages.colour!, "packed.png": pages.packed! },
      spec: createTowerSpec({ piece, level, inputs, blenderVersion }),
    }) };
  });

  // A level exists only if it has at most half the triangles of the one before (docs/kit-standard.md).
  const built: Built[] = [];
  for (const piece of pieces) {
    let last = Infinity;
    for (const part of all.filter((each) => each.piece === piece)) {
      const count = triangles(part.document);
      if (part.variant !== "default" && count > last / 2) continue;
      const ceiling = TOWER_PIECES[piece]![TOWER_VARIANTS.indexOf(part.variant)]!;
      if (count > ceiling) throw new Error(`${piece} ${part.variant} has ${count} triangles, more than its ${ceiling}`);
      for (const texture of part.document.getRoot().listTextures()) {
        const page = pages[texture.getName().replace(/^siege-tower-/, "")];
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
    const distances = scaledLodDistances(TOWER_LOD_DISTANCES, bounds);
    const entry: Record<string, unknown> = {
      key: towerKey(piece), role: piece.split(".")[0], triangles: triangles(document), bounds,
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
    schema: TOWER_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", handedness: "right", material: TOWER_MATERIAL,
    facing: "+X is ahead: where the tower rolls, its bridge falls and a person looks.",
    origin: "On the ground in the middle of the tower, for tower.base and tower.curtain too. A wheel, a pot and an arrow in their own middle; a storey, its hides and the top on the floor they stand on; the bridge at its hinge, along +X, its upper face at y = 0.",
    movement: "A person's limbs are the nodes of siege-garrison's people and turn about the same joints, so either kit's clips fit both. The clips are glTF animations of the default variant and fit lod1. stride is the metres one loop of a gait covers. shownWhen names nodes that are left out unless their case holds. A wheel turns about Z.",
    placement: "The deck of tower.base is 1.05 m up; wheels stand at x = +-1.6, y = 0.5, z = +-1.55. Storeys and hides are 1 m high and are stretched to a tower's height, one over the other; tower.top stands on the last. The bridge is hinged 2.2 m ahead of the middle at the top's floor. hides.<n> and curtain.<n> are n layers.",
    lodSelection: {
      metric: "projected-bounding-sphere-height-fraction", referenceFovYDegrees: LOD_REFERENCE_FOV_Y,
      rule: "Use the first level whose minScreenSize is at most the asset's projected bounding-sphere diameter divided by the viewport height (radius / (distance * tan(fovY / 2)), scaled by the instance scale). referenceMaxDistance is the distance in metres at which that level ends for an unscaled instance at referenceFovYDegrees.",
    },
    assets,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: TOWER_DESCRIPTOR_ATTACHMENT, mediaType: "application/json" })).asset;

  log("encode the atlas as KTX2 (ktx create)");
  const io = new NodeIO();
  const plain: AssetRef[] = [];
  for (const part of built) plain.push((await storeAssetObject(root, { bytes: await io.writeBinary(part.document), kind: "scene", mediaType: "model/gltf-binary" })).asset);
  const delivered = await ktx2Assets(root, TOWER_RELEASE, plain);
  const selections = built.map((part, index) => ({ key: towerKey(part.piece), variant: part.variant, ...(index === 0 ? { attachments: [{ name: TOWER_DESCRIPTOR_ATTACHMENT }] } : {}) }));
  const packed = await exportKitBundle(root, {
    tarName: TOWER_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor,
    documents: Object.fromEntries(built.map((part) => [`${part.piece}/${part.variant}`, part.document])) as Record<string, Document>,
    lineage: {
      recipe: { ...Object.fromEntries(recipes.map(({ input, name, sha256 }) => [input, { script: `adapters/blender/${name}`, sha256 }])), blenderVersion },
      release: TOWER_RELEASE, descriptor: descriptorAsset,
    },
  };
}

if (import.meta.main) await runKitCli("scripts/build-siege-tower.ts", TOWER_RELEASE, buildSiegeTower, { descriptorFile: true });
