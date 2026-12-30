// Build Arcania's board (docs/arcania-board.md), the rolling release `arcania-board`: miniatures in parts, beasts and engines with their
// movements, buildings, wells, marks, the terrace and the faces of its hexes.
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-arcania-board.ts --out <directory>
// Three external.blender.script@1 runs of adapters/blender/arcania_board.py model and paint everything. The people's movements are cut
// from the released humanoid animation kit, which the build fetches (ASSET_TOOLING_HUMANOID_ANIMATIONS names an unpacked one); the
// creatures' are made in src/arcania-creatures.ts. A foot that slides fails the build. Everything is exported as a
// gltf-resources-v1 bundle, packed to <directory>/arcania-board.tar, and written once more as the small files the game downloads:
// three meshopt GLBs without materials and four WebP pictures.
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { Logger, NodeIO, type Document } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { meshopt, prune, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import { ARCANIA_MOVEMENTS, carryUpright } from "../src/arcania-clips.js";
import { ARCANIA_CREATURES, putCreatureClips, type CreatureMovement } from "../src/arcania-creatures.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { storeAssetObject } from "../src/asset-store.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { blenderScriptSpec, type BlenderSpecInput } from "../src/blender-script-spec.js";
import { canonicalJson } from "../src/canonical.js";
import { openAnimationKit } from "../src/humanoid-animation-fit.js";
import { buildKitPart, documentBounds, exportKitBundle, runKitCli, triangles } from "../src/kit-bundle.js";
import type { AssetRef } from "../src/operations.js";
import { releasedKit } from "../src/released-kit.js";
import { putMovements, type TidefallClip } from "../src/tidefall-clips.js";

/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const ARCANIA_BOARD_RELEASE = "arcania-board";
export const ARCANIA_BOARD_TAR_NAME = "arcania-board.tar";
export const ARCANIA_BOARD_DESCRIPTOR = "arcania-board-descriptor";
/** What the game downloads. */
export const ARCANIA_BOARD_FILES = {
  people: "arcania-board.people.glb", creatures: "arcania-board.creatures.glb", places: "arcania-board.places.glb",
  peopleTone: "arcania-board.people-tone.webp", creaturesTone: "arcania-board.creatures-tone.webp", placesTone: "arcania-board.places-tone.webp", ground: "arcania-board.ground.webp", descriptor: "arcania-board.descriptor.json",
} as const;
/** Triangles a piece may have: a figure is put together from three to five of them and stands 45 to 130 pixels high. */
export const arcaniaTriangles = (piece: string) => (piece.startsWith("body.") ? 1600 : piece.startsWith("head.") ? 1100 : piece.startsWith("hand.") || piece.startsWith("off.") ? 320 : piece.startsWith("back.") ? 650 : 2300);
/** How far a planted foot may slide in a creature's stride (m, between two keys). */
const SLIDE = 0.02;

const SHARED = { shapes: "tidefall_shapes.py", figures: "tidefall_figures.py" };
const RUNS = {
  people: { texture: 1536, samples: 16, inputs: { ...SHARED, people: "arcania_people.py" } },
  creatures: { texture: 1024, samples: 16, inputs: { ...SHARED, people: "arcania_people.py", creatures: "arcania_creatures.py" } },
  places: { texture: 1024, samples: 24, inputs: { ...SHARED, places: "arcania_places.py" } },
} as const;
export type ArcaniaRun = keyof typeof RUNS;

export function createArcaniaBoardSpec({ part, inputs, blenderVersion }: { part: ArcaniaRun; inputs: { script: BlenderSpecInput } & Record<string, BlenderSpecInput>; blenderVersion: string }) {
  return blenderScriptSpec({
    assetId: `${ARCANIA_BOARD_RELEASE}.${part}`, inputs, blenderVersion, output: `${part}.glb`, reproducibility: "approximate",
    arguments: { schemaVersion: 1, part, texture: RUNS[part].texture, samples: RUNS[part].samples },
  });
}

type Piece = { rig: string | null; triangles: number };
type Tone = { webp: string; edge: number; slotColour: number };
type Observations = { slots: string[]; pieces: Record<string, Piece>; tone: Tone; rigs?: Record<string, string>; ground?: { webp: string; edge: number; faces: string[]; span: number } };

// Joints no movement keys: cloth and wings swing by themselves in the game, and what is held goes with its hand.
const LOOSE = /^(cape|tail|wing)_|^(weapon|shield|off)$/;
const quiet = (document: Document) => document.setLogger(new Logger(Logger.Verbosity.WARN));

export async function buildArcaniaBoard({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const names = ["arcania_board.py", ...new Set(Object.values(RUNS).flatMap((run) => Object.values(run.inputs)))];
  const recipe = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await readBlenderRecipeSource(name)] as const)));
  const blenderVersion = recipe["arcania_board.py"]!.blenderVersion;
  const run = async (part: ArcaniaRun) => {
    log(`model and paint ${part} (external.blender.script@1 arcania_board.py)`);
    const files = { script: "arcania_board.py", ...RUNS[part].inputs };
    const made = await buildKitPart(root, {
      workspace: path.join(root, "pieces", part), use: "source", allowedValidatorWarnings: ["NODE_SKINNED_MESH_NON_ROOT"],
      files: Object.fromEntries(Object.values(files).map((file) => [file, recipe[file]!.bytes])),
      spec: createArcaniaBoardSpec({ part, blenderVersion, inputs: Object.fromEntries(Object.entries(files).map(([input, file]) => [input, { path: file, sha256: recipe[file]!.sha256 }])) as never }),
    });
    return { ...made, facts: made.observations as unknown as Observations };
  };
  const [people, creatures, places] = await Promise.all([run("people"), run("creatures"), run("places")]);
  const pieces = { ...people.facts.pieces, ...creatures.facts.pieces, ...places.facts.pieces };
  for (const [name, { triangles: count }] of Object.entries(pieces)) if (count > arcaniaTriangles(name)) throw new Error(`${name} has ${count} triangles, more than its ${arcaniaTriangles(name)}`);

  await MeshoptEncoder.ready;
  const plain = new NodeIO(), io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });

  const own = process.env.ASSET_TOOLING_HUMANOID_ANIMATIONS;
  const animations = own ? { directory: own, sha256: null } : await releasedKit("humanoid-animations", "humanoid-animations.kit.tar");
  log("put the movements on the people");
  const movements: TidefallClip[] = await putMovements(await openAnimationKit(animations.directory), people.document, ARCANIA_MOVEMENTS, carryUpright);
  for (const animation of people.document.getRoot().listAnimations()) {
    for (const channel of animation.listChannels()) if (LOOSE.test(channel.getTargetNode()!.getName())) { channel.getSampler()!.dispose(); channel.dispose(); }
    // What the game must know of a movement travels with it.
    const { metresPerSecond, at } = movements.find(({ name }) => name === animation.getName())!;
    animation.setExtras({ metresPerSecond, ...(at === undefined ? {} : { at }) });
  }

  log("move the creatures");
  const kinds = Object.keys(creatures.facts.rigs!);
  const unknown = [...kinds.filter((name) => ARCANIA_CREATURES[name]?.kind !== creatures.facts.rigs![name]), ...Object.keys(ARCANIA_CREATURES).filter((name) => !kinds.includes(name))];
  if (unknown.length) throw new Error(`the recipe and ARCANIA_CREATURES disagree about ${unknown.join(", ")}`);
  const clips: Record<string, CreatureMovement[]> = {};
  for (const name of kinds) {
    const rig = creatures.document.getRoot().listNodes().find((node) => node.getName() === `rig.${name}`)!;
    clips[name] = putCreatureClips(creatures.document, name, rig.listChildren().find((node) => node.getName().startsWith("root"))!);
    const slides = clips[name]!.filter(({ slideMetres }) => slideMetres > SLIDE);
    if (slides.length) throw new Error(`${name}: a planted foot slides ${slides.map((clip) => `${clip.slideMetres} m in ${clip.name}`).join(", ")}`);
  }

  const documents = { people: quiet(people.document), creatures: quiet(creatures.document), places: quiet(places.document) };
  const descriptor = {
    schema: `${ARCANIA_BOARD_DESCRIPTOR}-v1`, units: "metre", up: "+Y", facing: "+Z", handedness: "right", files: ARCANIA_BOARD_FILES,
    slots: people.facts.slots, slotRule: "COLOR_0's red, times 255, is the index of a face's colour slot. The colour of a point is its slot's colour times the tone picture's (linear) value there, divided by slotColour.",
    slotColour: people.facts.tone.slotColour, normals: "None shipped as pictures: folds, edges and creases are in the tone. A figure stands 45 to 130 pixels high.",
    people: { height: 1.3, pieces: Object.keys(people.facts.pieces).filter((name) => pieces[name]!.rig === "people"), movements,
      rule: "Every piece is skinned to one skeleton: put a body, a head, and what it holds and wears together. weapon is the right hand's joint, off the left hand's, shield the left arm's; cape_*, tail_* and wing_* are the game's to swing." },
    creatures: Object.fromEntries(kinds.map((name) => [name, { rig: creatures.facts.rigs![name], pieces: Object.keys(pieces).filter((piece) => pieces[piece]!.rig === name), movements: clips[name] }])),
    places: { pieces: Object.keys(places.facts.pieces), hex: "One hex is 1 from side to side, its points at +Z and -Z. Buildings keep the middle free and rise at -Z.",
      ground: { faces: places.facts.ground!.faces, columns: 2, span: places.facts.ground!.span, rule: "The faces lie two by two in the picture, from the top left; a face's square is span wide, with the hex in its middle." } },
    triangles: Object.fromEntries(Object.entries(pieces).map(([name, piece]) => [name, piece.triangles])),
    sources: { movements: "the humanoid-animations release (docs/humanoid-animations.md)", rest: "original" }, collision: "none", lods: "None: the camera keeps one distance, and everything is modelled for it.",
  };
  const entries = await Promise.all(Object.entries(documents).map(async ([name, document]) => {
    document.getRoot().getAsset().generator = "asset-tooling";
    const { asset } = await storeAssetObject(root, { bytes: await plain.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" });
    return { name, asset, bounds: documentBounds(document), triangles: triangles(document) };
  }));
  const text = Buffer.from(`${canonicalJson(descriptor as never)}\n`);
  const attachment: AssetRef = (await storeAssetObject(root, { bytes: text, kind: ARCANIA_BOARD_DESCRIPTOR, mediaType: "application/json" })).asset;
  const packed = await exportKitBundle(root, {
    tarName: ARCANIA_BOARD_TAR_NAME, log,
    invocation: {
      parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: entries.map(({ name }, index) => ({ key: `${ARCANIA_BOARD_RELEASE}.${name}`, variant: "default", ...(index === 0 ? { attachments: [{ name: ARCANIA_BOARD_DESCRIPTOR }] } : {}) })) },
      inputs: { assets: entries.map(({ asset }) => asset), attachments: [attachment] },
    },
  });

  const downloads: Record<string, number> = {};
  const save = async (name: string, bytes: Uint8Array) => { await writeFile(path.join(root, name), bytes); downloads[name] = bytes.byteLength; log(`${name}: ${(bytes.byteLength / 1e3).toFixed(0)} kB`); };
  for (const [name, document] of Object.entries(documents)) {
    // The game paints; a file needs no material.
    for (const material of document.getRoot().listMaterials()) material.dispose();
    for (const texture of document.getRoot().listTextures()) texture.dispose();
    await document.transform(prune({ keepAttributes: true, keepLeaves: true }), weld(), meshopt({ encoder: MeshoptEncoder, level: "high", quantizationVolume: "scene" }));
    await save(ARCANIA_BOARD_FILES[name as keyof typeof documents], await io.writeBinary(document));
  }
  await save(ARCANIA_BOARD_FILES.peopleTone, Buffer.from(people.facts.tone.webp, "base64"));
  await save(ARCANIA_BOARD_FILES.creaturesTone, Buffer.from(creatures.facts.tone.webp, "base64"));
  await save(ARCANIA_BOARD_FILES.placesTone, Buffer.from(places.facts.tone.webp, "base64"));
  await save(ARCANIA_BOARD_FILES.ground, Buffer.from(places.facts.ground!.webp, "base64"));
  await save(ARCANIA_BOARD_FILES.descriptor, text);
  return {
    ...packed, descriptor, downloads, documents,
    lineage: {
      release: ARCANIA_BOARD_RELEASE, descriptor: attachment, humanoidAnimations: animations.sha256, downloads, blenderVersion,
      recipes: Object.fromEntries(Object.entries(recipe).map(([name, source]) => [`adapters/blender/${name}`, source.sha256])),
      provenance: "original scripted geometry, paint and creature movements; people's movements from the humanoid-animations release",
    },
  };
}

if (import.meta.main) await runKitCli("scripts/build-arcania-board.ts", ARCANIA_BOARD_RELEASE, buildArcaniaBoard, { descriptorFile: true, summary: (result) => ({ downloads: result.downloads }) });
