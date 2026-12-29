// Build the Tidefall kit (docs/tidefall-kit.md), the rolling release `tidefall-kit`: two heroes and two lane soldiers with their
// movements, a tower and a core for each team that break and fall, the island's props, plants and ground, and shapes of light.
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-tidefall-kit.ts [--textures full|half] --out <directory>
// The movements are cut from the released humanoid animation kit, which the build fetches; ASSET_TOOLING_HUMANOID_ANIMATIONS
// names an unpacked one to use instead.
import path from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import pLimit from "p-limit";
import { Logger, NodeIO, type Document } from "@gltf-transform/core";
import { prune } from "@gltf-transform/functions";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { storeAssetObject } from "../src/asset-store.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { blenderScriptSpec, type BlenderSpecInput } from "../src/blender-script-spec.js";
import { canonicalJson } from "../src/canonical.js";
import { sha256Bytes } from "../src/hash.js";
import { openAnimationKit } from "../src/humanoid-animation-fit.js";
import { buildKitPart, documentBounds, exportKitBundle, ktx2Assets, runKitCli, triangles } from "../src/kit-bundle.js";
import type { AssetRef } from "../src/operations.js";
import { releasedKit } from "../src/released-kit.js";
import { TIDEFALL_FIGURES, tidefallClips, type TidefallClip, type TidefallFigure } from "../src/tidefall-clips.js";

export const TIDEFALL_KEY_PREFIX = "tidefall-kit";
/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const TIDEFALL_RELEASE = "tidefall-kit";
export const TIDEFALL_TAR_NAME = "tidefall-kit.kit.tar";
export const TIDEFALL_DESCRIPTOR = "tidefall-kit-descriptor";
export const TIDEFALL_TEAMS = ["tide", "ember"] as const;
export const TIDEFALL_BUILDINGS = ["tower", "core"] as const;
/** The most triangles of an entry, by the start of its name; the longest start counts. Seen from 27 m, up to 70 soldiers at once. */
export const TIDEFALL_TRIANGLES: Record<string, number> = { "": 700, "figure.vale": 3600, "figure.orin": 4300, "figure.guard": 1500, "figure.archer": 1700, "building.tower": 2300, "building.core": 3000, "nature.tree": 2900, "nature.pine": 2000, "nature.bush": 1100, "effect.dome": 1700 };
export const tidefallTriangles = (entry: string) =>
  TIDEFALL_TRIANGLES[Object.keys(TIDEFALL_TRIANGLES).filter((start) => entry.startsWith(start)).sort((a, b) => b.length - a.length)[0]!]!;
export const tidefallKey = (entry: string) => `${TIDEFALL_KEY_PREFIX}.${entry}`;

/** The catalogued CC0 plants and rocks `nature` is made of. */
const NATURE = "quaternius.stylized-nature-megakit-standard";
export const TIDEFALL_NATURE_FILES = [
  "CommonTree_1.gltf", "CommonTree_1.bin", "Pine_1.gltf", "Pine_1.bin", "Bush_Common_Flowers.gltf", "Bush_Common_Flowers.bin", "Rock_Medium_1.gltf", "Rock_Medium_1.bin", "Rock_Medium_2.gltf", "Rock_Medium_2.bin",
  "Rock_Medium_3.gltf", "Rock_Medium_3.bin", "Bark_NormalTree.png", "Bark_NormalTree_Normal.png", "Leaves_NormalTree_C.png", "Leaf_Pine_C.png", "Flowers.png", "Rocks_Diffuse.png",
] as const;

type Source = { bytes: Uint8Array; sha256: string };
type Run = { name: string; script: string; arguments: Record<string, string>; files?: Record<string, Source> };

export function createTidefallSpec({ run, inputs, blenderVersion }: { run: Pick<Run, "name" | "arguments">; inputs: { script: BlenderSpecInput } & Record<string, BlenderSpecInput>; blenderVersion: string }) {
  return blenderScriptSpec({
    assetId: tidefallKey(run.name), inputs, blenderVersion, arguments: { schemaVersion: 1, ...run.arguments }, output: "tidefall.glb", reproducibility: "approximate",
  });
}

/** The catalogued files, checked against the catalog's pins. */
async function natureFiles(): Promise<Record<string, Source>> {
  const root = path.resolve(import.meta.dirname, ".."), storage = await readFile(path.join(root, "catalog/storage.json"), "utf8");
  return Object.fromEntries(await Promise.all(TIDEFALL_NATURE_FILES.map(async (file) => {
    const relative = `assets/canonical/${NATURE}.${file.toLowerCase().replaceAll(/[_.]/g, "-")}/${file}`;
    if (!storage.includes(relative)) throw new Error(`${relative} is not in catalog/storage.json`);
    const bytes = await readFile(path.join(root, relative));
    if (bytes.subarray(0, 40).toString("latin1").startsWith("version https://git-lfs")) throw new Error(`${relative} is a Git LFS pointer: run git lfs pull --include="${relative}"`);
    return [file, { bytes, sha256: sha256Bytes(bytes) }] as const;
  })));
}

/** `document` with only the nodes `keep` names left of those that show something. */
async function onlyNodes(io: NodeIO, bytes: Uint8Array, keep: (name: string) => boolean): Promise<Document> {
  const document = (await io.readBinary(bytes)).setLogger(new Logger(Logger.Verbosity.WARN));
  for (const node of document.getRoot().listNodes()) if (node.getMesh() && !keep(node.getName())) node.dispose();
  await document.transform(prune({ keepAttributes: true, keepSolidTextures: true, keepLeaves: true }));
  return document;
}

export async function buildTidefallKit({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const recipe = Object.fromEntries(await Promise.all(["figures", "structures", "scenery", "shapes"].map(async (name) => [name, await readBlenderRecipeSource(`tidefall_${name}.py`)] as const)));
  const shapes = recipe.shapes!, blenderVersion = recipe.figures!.blenderVersion;
  const runs: Run[] = [
    ...TIDEFALL_FIGURES.flatMap((figure) => TIDEFALL_TEAMS.map((team) => ({ name: `figure.${figure}.${team}`, script: "figures", arguments: { figure, team } }))),
    ...TIDEFALL_BUILDINGS.flatMap((building) => TIDEFALL_TEAMS.map((team) => ({ name: `building.${building}.${team}`, script: "structures", arguments: { building, team } }))),
    ...["props", "ground", "effects"].map((part) => ({ name: part, script: "scenery", arguments: { part } })),
    { name: "nature", script: "scenery", arguments: { part: "nature" }, files: await natureFiles() },
  ];
  const limit = pLimit(3);
  const parts = Object.fromEntries(await Promise.all(runs.map((run) => limit(async () => {
    log(`model ${run.name}`);
    const file = `tidefall_${run.script}.py`, script = recipe[run.script]!, extra = run.files ?? {};
    return [run.name, await buildKitPart(root, {
      workspace: path.join(root, "pieces", run.name), use: "source", allowedValidatorWarnings: ["NODE_SKINNED_MESH_NON_ROOT"],
      files: { [file]: script.bytes, "tidefall_shapes.py": shapes.bytes, ...Object.fromEntries(Object.entries(extra).map(([name, source]) => [name, source.bytes])) },
      spec: createTidefallSpec({ run, blenderVersion, inputs: {
        script: { path: file, sha256: script.sha256 }, shapes: { path: "tidefall_shapes.py", sha256: shapes.sha256 },
        ...Object.fromEntries(Object.entries(extra).map(([name, source]) => [name, { path: name, sha256: source.sha256 }])),
      } }),
    })] as const;
  }))));

  const io = new NodeIO(), entries: { name: string; document: Document; asset: AssetRef }[] = [];
  const add = async (name: string, document: Document) => {
    const count = triangles(document);
    if (count > tidefallTriangles(name)) throw new Error(`${name} has ${count} triangles, more than its ${tidefallTriangles(name)}`);
    const { asset } = await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" });
    entries.push({ name, document, asset });
  };
  const own = process.env.ASSET_TOOLING_HUMANOID_ANIMATIONS;
  const animations = own ? { directory: own, sha256: null } : await releasedKit("humanoid-animations", "humanoid-animations.kit.tar");
  const kit = await openAnimationKit(animations.directory), movements = {} as Record<TidefallFigure, TidefallClip[]>;
  for (const figure of TIDEFALL_FIGURES) {
    log(`put the movements on ${figure}`);
    for (const team of TIDEFALL_TEAMS) await add(`figure.${figure}.${team}`, parts[`figure.${figure}.${team}`]!.document);
    // Both teams' figures have the same joints, so one set of movements serves them: a scene of joints and nothing to see.
    const document = (await io.readBinary(await io.writeBinary(parts[`figure.${figure}.tide`]!.document))).setLogger(new Logger(Logger.Verbosity.WARN));
    movements[figure] = await tidefallClips(kit, document, figure);
    for (const node of document.getRoot().listNodes()) if (node.getMesh()) node.dispose();
    for (const skin of document.getRoot().listSkins()) skin.dispose();
    await document.transform(prune({ keepLeaves: true }));
    await add(`clips.${figure}`, document);
  }
  for (const building of TIDEFALL_BUILDINGS) for (const team of TIDEFALL_TEAMS) await add(`building.${building}.${team}`, parts[`building.${building}.${team}`]!.document);
  for (const [part, prefix] of [["props", "prop."], ["nature", "nature."], ["ground", ""], ["effects", "effect."]] as const) {
    const run = parts[part]!, bytes = await io.writeBinary(run.document), pieces = (run.observations.pieces as { name: string }[]).map(({ name }) => name);
    for (const name of new Set(pieces.map((piece) => piece.replace(/\.glow$/, "")))) await add(`${prefix}${name}`, await onlyNodes(io, bytes, (node) => node === name || node === `${name}.glow`));
  }

  log("measure the descriptor");
  const observed = (name: string) => parts[name]!.observations;
  const descriptor = {
    schema: `${TIDEFALL_DESCRIPTOR}-v1`, units: "metre", up: "+Y", facing: "+Z", handedness: "right", teams: TIDEFALL_TEAMS,
    figures: Object.fromEntries(TIDEFALL_FIGURES.map((figure) => [figure, { height: observed(`figure.${figure}.tide`).height, joints: observed(`figure.${figure}.tide`).joints, movements: movements[figure] }])),
    figureRule: "figure.<who>.<team> are skinned to the same joints, and clips.<who> holds the movements for both, in place. cape_*, scarf_*, tail_* and beard_* hang and are the game's to swing; string, limb_up, limb_low and arrow are the bow's.",
    buildings: Object.fromEntries(TIDEFALL_BUILDINGS.flatMap((building) => TIDEFALL_TEAMS.map((team) => {
      const { clips, light, radius } = observed(`building.${building}.${team}`);
      return [`${building}.${team}`, { clips, light, radius }];
    }))),
    buildingRule: "idle moves only what floats or burns. wound is played once when the building is half destroyed and collapse when it falls; collapse begins where wound ends, and both leave the rubble lying.",
    ground: { tileMeters: 4 },
    effects: "Opacity is per vertex in COLOR_0, white for the game to tint. wave, area, sweep and crack lie on the ground with radius 1; sweep begins at +Z and runs back over 200 degrees towards +X; column stands 1 high; lane is 1 long along +Z and reaches 1 to each side; tail trails 1 behind +Z; dome has radius 1. sprite.* are textures for particles.",
    sources: { nature: "Quaternius Stylized Nature MegaKit (CC0), thinned and with smaller textures", movements: "the humanoid-animations release (docs/humanoid-animations.md)", rest: "original" },
    lods: "None: the camera keeps one distance, and everything is modelled for it.",
    assets: entries.map(({ name, document }) => ({ key: tidefallKey(name), role: name.split(".")[0], piece: name, triangles: triangles(document), ...(name.startsWith("clips.") ? {} : { bounds: documentBounds(document) }) })),
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: TIDEFALL_DESCRIPTOR, mediaType: "application/json" })).asset;

  log("encode the textures as KTX2 (ktx create)");
  const delivered = await ktx2Assets(root, TIDEFALL_RELEASE, entries.map(({ asset }) => asset));
  const selections = entries.map(({ name }, index) => ({ key: tidefallKey(name), variant: "default", ...(index === 0 ? { attachments: [{ name: TIDEFALL_DESCRIPTOR }] } : {}) }));
  const packed = await exportKitBundle(root, {
    tarName: TIDEFALL_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor, documents: Object.fromEntries(entries.map(({ name, document }) => [name, document])) as Record<string, Document>,
    lineage: {
      recipes: Object.fromEntries(Object.entries(recipe).map(([name, source]) => [`adapters/blender/tidefall_${name}.py`, source.sha256])), blenderVersion,
      release: TIDEFALL_RELEASE, descriptor: descriptorAsset, humanoidAnimations: animations.sha256,
    },
  };
}

if (import.meta.main) await runKitCli("scripts/build-tidefall-kit.ts", TIDEFALL_RELEASE, buildTidefallKit, { descriptorFile: true });
