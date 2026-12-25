// Build the Household kit (docs/household-kit.md) from the scripted recipes adapters/blender/household_kit.py (the house, its
// furniture and the garden) and household_people.py (a woman and a man, their clothes and movements):
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-household-kit.ts [--textures full|half] --out <directory>
// Three external.blender.script@1 runs write every piece as a node of one GLB each, which this script splits into one asset
// per piece. <directory> becomes the object-store root; the bundle is exported to <directory>/bundle and packed to
// <directory>/household-kit.kit.tar.
import path from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { Logger, NodeIO, type Document } from "@gltf-transform/core";
import { prune } from "@gltf-transform/functions";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { storeAssetObject } from "../src/asset-store.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { blenderScriptSpec, type BlenderSpecInput } from "../src/blender-script-spec.js";
import { canonicalJson } from "../src/canonical.js";
import { sha256Bytes } from "../src/hash.js";
import { buildKitPart, documentBounds, exportKitBundle, ktx2Assets, runKitCli, triangles } from "../src/kit-bundle.js";
import type { AssetRef } from "../src/operations.js";

export const HOUSEHOLD_KEY_PREFIX = "household-kit.kit";
/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const HOUSEHOLD_RELEASE = "household-kit";
export const HOUSEHOLD_TAR_NAME = "household-kit.kit.tar";
export const HOUSEHOLD_DESCRIPTOR_SCHEMA = "household-kit-descriptor-v1";
export const HOUSEHOLD_DESCRIPTOR_ATTACHMENT = "household-kit-descriptor";
/** What the game's rules read of a piece of furniture: footprint, seats, slots and lamps. The pieces are modelled to it. */
const SHAPES = "household_shapes.json";
export const HOUSEHOLD_FIGURES = ["woman", "man"] as const;
export type HouseholdFigure = (typeof HOUSEHOLD_FIGURES)[number];
/** The catalogued CC0 bodies the people are made of. */
const BODIES: Record<HouseholdFigure, { slug: string; file: string }> = {
  woman: { slug: "superhero-female-fullbody", file: "Superhero_Female_FullBody" },
  man: { slug: "superhero-male-fullbody", file: "Superhero_Male_FullBody" },
};
const UBC = "quaternius.universal-base-characters-standard";
/** The most triangles of a piece, by the start of its name; the longest start counts. A room is seen from 6 to 20 m. */
export const HOUSEHOLD_TRIANGLES: Record<string, number> = {
  "": 3000, wall: 20, floor: 600, bed: 8000, sofa: 6000, armchair: 4500, bookshelf: 7500, shower: 8000, "garden.tree": 9000, "garden.hedge": 3500, prop: 900,
  person: 3000, "person.woman.skin": 4800, "person.man.skin": 4800,
};
export const householdTriangles = (piece: string) =>
  HOUSEHOLD_TRIANGLES[Object.keys(HOUSEHOLD_TRIANGLES).filter((start) => piece.startsWith(start)).sort((a, b) => b.length - a.length)[0]!]!;

export const householdKey = (piece: string) => `${HOUSEHOLD_KEY_PREFIX}.${piece}`;

type Source = { bytes: Uint8Array; sha256: string };
type Inputs = { script: BlenderSpecInput } & Record<string, BlenderSpecInput>;

export function createHouseholdSpec({ figure, inputs, blenderVersion }: { figure?: HouseholdFigure; inputs: Inputs; blenderVersion: string }) {
  return blenderScriptSpec({
    assetId: householdKey(figure ? `person.${figure}` : "house"), inputs, blenderVersion,
    arguments: { schemaVersion: 1, ...(figure ? { figure } : {}) }, output: "household.glb", reproducibility: "approximate",
  });
}

/** A catalogued body's glTF and its buffer, checked against the catalog's pins. */
async function readBody(figure: HouseholdFigure): Promise<{ body: Source; bodyData: Source }> {
  const root = path.resolve(import.meta.dirname, "..");
  const { slug, file } = BODIES[figure];
  const storage = JSON.parse(await readFile(path.join(root, "catalog/storage.json"), "utf8"));
  const read = async (extension: "gltf" | "bin"): Promise<Source> => {
    const relative = `assets/canonical/${UBC}.${slug}-${extension}/${file}.${extension}`;
    if (!JSON.stringify(storage).includes(relative)) throw new Error(`${relative} is not in catalog/storage.json`);
    const bytes = await readFile(path.join(root, relative));
    if (bytes.subarray(0, 40).toString("latin1").startsWith("version https://git-lfs")) throw new Error(`${relative} is a Git LFS pointer: run git lfs pull --include="${relative}"`);
    return { bytes, sha256: sha256Bytes(bytes) };
  };
  return { body: await read("gltf"), bodyData: await read("bin") };
}

/** The run's document with only the piece's node left, with its joints, and movements only where they belong. */
async function onlyPiece(io: NodeIO, bytes: Uint8Array, piece: string): Promise<Document> {
  const document = (await io.readBinary(bytes)).setLogger(new Logger(Logger.Verbosity.WARN));
  let found = 0;
  for (const node of document.getRoot().listNodes()) {
    if (!node.getMesh()) continue;
    if (node.getName() !== piece) node.dispose();
    else {
      found += 1;
      // A skinned mesh goes where its joints are: at the root nobody takes it for moved by its parents.
      if (node.getSkin()) document.getRoot().listScenes()[0]!.addChild(node);
    }
  }
  if (found !== 1) throw new Error(`the recipe wrote ${found} nodes named '${piece}'`);
  if (!piece.endsWith(".clips")) {
    for (const animation of document.getRoot().listAnimations()) {
      for (const part of [...animation.listChannels(), ...animation.listSamplers()]) part.dispose();
      animation.dispose();
    }
  }
  await document.transform(prune({ keepAttributes: true, keepSolidTextures: true, keepLeaves: true }));
  return document;
}

export async function buildHouseholdKit({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const [kit, people, common] = await Promise.all(["household_kit.py", "household_people.py", "kit_common.py"].map((name) => readBlenderRecipeSource(name)));
  const blenderVersion = kit!.blenderVersion;
  const shapes = JSON.parse(await readFile(path.join(import.meta.dirname, "../adapters/blender", SHAPES), "utf8"));
  const at = (file: string, source: Source): BlenderSpecInput => ({ path: file, sha256: source.sha256 });

  const house = async () => {
    log("model the house, its furniture and the garden");
    return buildKitPart(root, {
      workspace: path.join(root, "pieces", "house"), files: { "household_kit.py": kit!.bytes, "kit_common.py": common!.bytes }, use: "source",
      spec: createHouseholdSpec({ inputs: { script: at("household_kit.py", kit!), common: at("kit_common.py", common!) }, blenderVersion }),
    });
  };
  const person = async (figure: HouseholdFigure) => {
    log(`dress the ${figure} and make the movements`);
    const { body, bodyData } = await readBody(figure);
    return buildKitPart(root, {
      workspace: path.join(root, "pieces", figure), use: "source", allowedValidatorWarnings: ["NODE_SKINNED_MESH_NON_ROOT"],
      files: { "household_people.py": people!.bytes, "household_kit.py": kit!.bytes, "kit_common.py": common!.bytes, "body.gltf": body.bytes, "body.bin": bodyData.bytes },
      spec: createHouseholdSpec({ figure, blenderVersion, inputs: {
        script: at("household_people.py", people!), kit: at("household_kit.py", kit!), common: at("kit_common.py", common!), body: at("body.gltf", body), bodyData: at("body.bin", bodyData),
      } }),
    });
  };
  const [home, ...figures] = await Promise.all([house(), ...HOUSEHOLD_FIGURES.map(person)]);

  const io = new NodeIO();
  const pieces: { name: string; document: Document; asset: AssetRef }[] = [];
  for (const run of [home!, ...figures]) {
    const bytes = await io.writeBinary(run.document);
    for (const { name } of run.observations.pieces as { name: string }[]) {
      const document = await onlyPiece(io, bytes, name), count = triangles(document);
      if (count > householdTriangles(name)) throw new Error(`${name} has ${count} triangles, more than its ${householdTriangles(name)}`);
      const { asset } = await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" });
      pieces.push({ name, document, asset });
    }
  }
  for (const name of Object.keys(shapes.objects)) if (!pieces.some((piece) => piece.name === name)) throw new Error(`no piece for the shape '${name}'`);

  log("measure the descriptor");
  const woman = figures[0]!.observations;
  const descriptor = {
    schema: HOUSEHOLD_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", facing: "+Z", handedness: "right",
    origin: "Furniture and small things stand on the origin, in the middle of their footprint. What hangs on a wall has it on the floor below, the wall's middle at z -0.25. A piece of wall, a door or a window has it on the floor in the middle of the metre of wall it stands in, whose faces are at z +-0.06; a door's leaf has it at the hinge.",
    shapes,
    tint: "The game multiplies the base colour of floors, walls, garments, hair and skin, which are near white, by the player's colour.",
    materials: "'glow' is what shines of a lamp: draw it unlit or emissive while it burns. 'picture' takes a player's picture, whose top left corner is at UV 0, 0.",
    walls: "wall.* is one face of a metre of wall, at z +0.06, reaching to x +-0.5; the game moves its outer vertices to where the next wall takes over, and closes the top with wall.cap and wall.post. '.low' is the same wall cut down towards the camera.",
    people: {
      figures: HOUSEHOLD_FIGURES, joints: woman.joints, seat: woman.seat, stride: woman.stride, movements: woman.clips,
      rule: "person.<figure>.<piece> are skinned to one skeleton a figure and drawn together: skin, face, one of each of hair, top, legs and feet, and '<garment>.skin' where a garment leaves skin bare. person.<figure>.clips holds the movements and nothing to see. They are made for a seat 0.45 m high and a bed at height 0; raise the root by the difference. The joint 'hold' carries what is in the hands, in its own frame: X to the left, Y up, Z ahead.",
      source: "Quaternius Universal Base Characters (CC0), reshaped; clothes, hair and movements are original.",
    },
    lods: "None: one home is drawn at a time, all of it within about 30 m of the camera.",
    assets: pieces.map(({ name, document }) => ({ key: householdKey(name), role: name.split(".")[0], piece: name, triangles: triangles(document), bounds: documentBounds(document) })),
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: HOUSEHOLD_DESCRIPTOR_ATTACHMENT, mediaType: "application/json" })).asset;

  log("encode the textures as KTX2 (ktx create)");
  const delivered = await ktx2Assets(root, HOUSEHOLD_RELEASE, pieces.map(({ asset }) => asset));
  const selections = pieces.map(({ name }, index) => ({ key: householdKey(name), variant: "default", ...(index === 0 ? { attachments: [{ name: HOUSEHOLD_DESCRIPTOR_ATTACHMENT }] } : {}) }));
  const packed = await exportKitBundle(root, {
    tarName: HOUSEHOLD_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor,
    documents: Object.fromEntries(pieces.map(({ name, document }) => [name, document])) as Record<string, Document>,
    lineage: {
      recipe: { script: "adapters/blender/household_kit.py", sha256: kit!.sha256, people: { script: "adapters/blender/household_people.py", sha256: people!.sha256 }, common: { script: "adapters/blender/kit_common.py", sha256: common!.sha256 }, blenderVersion },
      release: HOUSEHOLD_RELEASE, descriptor: descriptorAsset,
    },
  };
}

if (import.meta.main) await runKitCli("scripts/build-household-kit.ts", HOUSEHOLD_RELEASE, buildHouseholdKit, { descriptorFile: true });
