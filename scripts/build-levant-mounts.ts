// Build the Levant mounts (docs/levant-mounts.md), the rolling release `levant-mounts`: a riding dromedary with an archer's tack.
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-levant-mounts.ts [--textures full|half] --out <directory>
// One Blender run of adapters/blender/levant_dromedary.py with the animal animation kit's modules as declared inputs. The clips are
// measured on the finished file as that kit's are (src/animal-animations.ts): a sliding foot, a wrong speed or an open loop fails.
import path from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { NodeIO, type Document } from "@gltf-transform/core";
import { cloneDocument } from "@gltf-transform/functions";
import { ANIMAL_LIMITS, animalCatalogue, measureAnimal, type AnimalCatalogue, type AnimalObservations } from "../src/animal-animations.js";
import { ANIMATION_CATALOGUE_ATTACHMENT } from "../src/animation-catalogue.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { runBlenderRecipe } from "../src/blender-recipe-run.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { blenderScriptSpec, type BlenderSpecInput } from "../src/blender-script-spec.js";
import { canonicalJson } from "../src/canonical.js";
import { executeGltfProductionImportOperation } from "../src/gltf-production-operations.js";
import { sha256Bytes } from "../src/hash.js";
import { exportKitBundle, ktx2Assets, runKitCli, single, triangles } from "../src/kit-bundle.js";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const LEVANT_MOUNTS_RELEASE = "levant-mounts";
export const LEVANT_MOUNTS_TAR_NAME = "levant-mounts.kit.tar";
export const LEVANT_MOUNTS_DESCRIPTOR = "levant-mounts-descriptor";
export const DROMEDARY_KEY = "levant-mounts.dromedary";
/** The recipe's files by the input each is declared as. */
const RECIPE = {
  script: "levant_dromedary.py", tack: "levant_tack.py", rig: "animal_rig.py", clips: "animal_clips.py", behaviours: "animal_behaviours.py", bodies: "animal_bodies.py", birds: "animal_birds.py", skins: "animal_skins.py",
  species: "animal_species.py", bake: "skinned_bake.py",
} as const;
const GAITS = "animal-gaits.json", GAIT_FILE = "adapters/blender/animal-gaits.json";
/** Seen from beside it and from its saddle: more than the animal kit's 900, and still one low surface. */
export const DROMEDARY_TRIANGLES = { animal: 2100, tack: 3700 };

type Facts = AnimalObservations & { tackTriangles: number; socketJoints: Record<string, string> };

export function createDromedarySpec(inputs: { script: BlenderSpecInput } & Record<string, BlenderSpecInput>, blenderVersion: string) {
  return blenderScriptSpec({
    assetId: DROMEDARY_KEY, blenderVersion, inputs, output: "dromedary.glb", arguments: { schemaVersion: 1, textureSize: 1024, bakeSamples: 8 },
    reproducibility: "approximate", // a few baked texels may differ by some levels between runs (skinned_bake.py)
  });
}

/** Give a vertex whose tangents cancel out (a fold, a tip) one across its normal: Blender writes zero there. */
function mendTangents(document: Document) {
  const t = [0, 0, 0, 0], n = [0, 0, 0];
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const tangent = primitive.getAttribute("TANGENT"), normal = primitive.getAttribute("NORMAL");
    if (!tangent || !normal) continue;
    for (let i = 0; i < tangent.getCount(); i += 1) {
      tangent.getElement(i, t);
      if (Math.hypot(t[0]!, t[1]!, t[2]!) > 0.5) continue;
      normal.getElement(i, n);
      const across = Math.abs(n[1]!) < 0.9 ? [n[2]!, 0, -n[0]!] : [0, -n[2]!, n[1]!], long = Math.hypot(...across);
      tangent.setElement(i, [across[0]! / long, across[1]! / long, across[2]! / long, 1]);
    }
  }
}

const SOURCES: AnimalCatalogue["sources"] = {
  "levant-mounts": { title: "Original: the gait tables and behaviours of the animal animation kit on this animal's own legs", licence: "original", url: "https://github.com/moritzbrantner/asset-tooling/blob/main/docs/levant-mounts.md" },
};

export async function buildLevantMounts({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const modules = Object.fromEntries(await Promise.all(Object.entries(RECIPE).map(async ([input, file]) => [input, { file, ...(await readBlenderRecipeSource(file)) }] as const)));
  const gaits = await readFile(path.join(ROOT, GAIT_FILE)), blenderVersion = modules.script!.blenderVersion;
  log("make the dromedary");
  const { glb, observations } = await runBlenderRecipe(root, {
    workspace: path.join(root, "dromedary"), files: { ...Object.fromEntries(Object.values(modules).map(({ file, bytes }) => [file, bytes])), [GAITS]: gaits },
    spec: createDromedarySpec({ ...Object.fromEntries(Object.entries(modules).map(([input, { file, sha256 }]) => [input, { path: file, sha256 }])), gaits: { path: GAITS, sha256: sha256Bytes(gaits) } } as Parameters<typeof createDromedarySpec>[0], blenderVersion),
  });
  const io = new NodeIO(), document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, glb))), facts = observations as unknown as Facts;
  if (facts.triangles > DROMEDARY_TRIANGLES.animal || facts.tackTriangles > DROMEDARY_TRIANGLES.tack) throw new Error(`the dromedary has ${facts.triangles} triangles and its tack ${facts.tackTriangles}, more than ${canonicalJson(DROMEDARY_TRIANGLES)}`);
  mendTangents(document);
  log("measure its clips");
  // The animal alone: what hangs from its saddle may press into the ground when it lies.
  const bare = cloneDocument(document);
  bare.getRoot().listNodes().find((node) => node.getName() === "tack")!.dispose();
  const measured = measureAnimal(bare, facts);
  const problems = Object.values(measured).flatMap((clip) => clip.problems);
  if (problems.length) throw new Error(`a viewer would notice:\n${problems.join("\n")}`);
  const mended = (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: glb.kind, mediaType: "model/gltf-binary" })).asset;
  const asset = single(await executeGltfProductionImportOperation(root, { inputs: { source: mended }, parameters: { policy: { allowedValidatorWarnings: ["NODE_SKINNED_MESH_NON_ROOT"] } } }));
  const catalogue = animalCatalogue({ entry: `${DROMEDARY_KEY}/default`, facts, measured, kit: LEVANT_MOUNTS_RELEASE, sources: SOURCES });

  const descriptor = {
    schema: `${LEVANT_MOUNTS_DESCRIPTOR}-v1`, units: "metre", up: "+Y", facing: "+Z", handedness: "right", origin: "on the ground at the middle of the standing animal",
    placement: "The consumer moves the root at a gait's speed, seats the rider and owns collision; nothing here implies them.",
    mounts: [{
      key: DROMEDARY_KEY, animal: "dromedary", profile: facts.profile, heightMetres: facts.height, hipHeightMetres: facts.hipHeight, massKg: facts.massKg,
      // Draw either node or both: they share one skeleton.
      nodes: { animal: { name: "dromedary", triangles: facts.triangles }, tack: { name: "tack", triangles: facts.tackTriangles } },
      sockets: Object.fromEntries(Object.entries(facts.sockets!).map(([name, at]) => [name, { joint: facts.socketJoints[name], at }])),
      gaits: catalogue.gaits[0]!.clips, clips: Object.keys(facts.clips),
      worstSlideMetres: +Math.max(...Object.values(measured).map((clip) => clip.slideMetres)).toFixed(4),
    }],
    socketRule: "`at` is in the mount's frame at rest. A rider's place in a clip is the joint's matrix times its inverse at rest times `at`; `seat` is where the hips' underside rests.",
    limits: { slideMetres: "0.003 + 0.004 x hip height", speedShare: ANIMAL_LIMITS.speedShare }, sources: { rest: "original" },
    lods: "None: a consumer simplifies the two nodes for its own distances.",
  };
  const attach = async (value: unknown, kind: string) => (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(value as never)}\n`), kind, mediaType: "application/json" })).asset;
  const attachments = [await attach(descriptor, LEVANT_MOUNTS_DESCRIPTOR), await attach(catalogue, ANIMATION_CATALOGUE_ATTACHMENT)];
  log("encode the textures as KTX2 (ktx create)");
  const delivered = await ktx2Assets(root, LEVANT_MOUNTS_RELEASE, [asset]);
  const packed = await exportKitBundle(root, { tarName: LEVANT_MOUNTS_TAR_NAME, log, invocation: {
    parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: [{ key: DROMEDARY_KEY, variant: "default", attachments: [{ name: LEVANT_MOUNTS_DESCRIPTOR }, { name: ANIMATION_CATALOGUE_ATTACHMENT }] }] },
    inputs: { assets: delivered, attachments },
  } });
  return {
    ...packed, descriptor, catalogue, document, measured, triangles: triangles(document),
    lineage: { release: LEVANT_MOUNTS_RELEASE, blenderVersion, recipe: { ...Object.fromEntries(Object.values(modules).map(({ file, sha256 }) => [`adapters/blender/${file}`, sha256])), [GAIT_FILE]: sha256Bytes(gaits) } },
  };
}

if (import.meta.main) await runKitCli("scripts/build-levant-mounts.ts", LEVANT_MOUNTS_RELEASE, buildLevantMounts, { descriptorFile: true });
