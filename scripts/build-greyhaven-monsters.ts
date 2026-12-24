// Greyhaven's monsters (#971, docs/greyhaven-monsters.md): the Mirefin Lurker, the Hill Ogre and the summoned skeleton
// that mmorpg drew as procedural stand-ins, each sculpted, painted, baked, rigged and animated by adapters/blender/monsters.py
// with the shared skinned bake (adapters/blender/skinned_bake.py, #1324) as its declared Python input `bake`:
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-greyhaven-monsters.ts [--textures full|half] --out <directory>
// Each monster is one external.blender.script@1 run, checked through scene.import.gltf@2. Its levels of detail follow the
// kit LOD policy (#960, kit-lod-chain-v1): lod1-lod3 are index-only levels over LOD0's own vertices, simplified by
// meshoptimizer with each vertex's skinned position in sampled clip poses as attributes (scripts/skinned-lod.ts, the
// Ranger pilot's route for skinned pieces), so every level keeps the skin, the clips and the textures exactly. The
// silhouettes are measured against LOD0 at each switch. The bundle (gltf-resources-v1, KTX2 textures) is packed to
// <directory>/greyhaven.monsters.tar beside the greyhaven-monsters-descriptor-v1, lineage.json and export.ref.json.
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { type Document, NodeIO } from "@gltf-transform/core";
import { MeshoptSimplifier } from "meshoptimizer";
import { GLTF_RESOURCES_BUNDLE_ALLOWED_VALIDATOR_WARNINGS, GLTF_RESOURCES_BUNDLE_PROFILE, exportAssetBundle } from "../src/asset-bundle.js";
import { ASSET_BUNDLE_REF_FILE, readAssetBundleTar } from "../src/asset-bundle-pack.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { blenderScriptSpec, runBlenderRecipe } from "../src/blender-recipe-run.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { executeGltfProductionImportOperation } from "../src/gltf-production-operations.js";
import { documentBounds, ktx2Assets, scaledLodDistances, single, takeKitTextureMode } from "../src/kit-bundle.js";
import { checkLodChain, checkLodChainDocuments, documentTriangles, KIT_LOD_POLICY, lodChain, type LodLevelName } from "../src/kit-lod-policy.js";
import { measureLodSilhouettes } from "../src/kit-lod-silhouette.js";
import type { AssetRef } from "../src/operations.js";
import { withLightingAttributes } from "./baked-rock-kit.js";
import { readFloats, sampleClip, simplifierReady, simplifyIndexOnly, skinnedPositions, weldLossless, worldMatrices } from "./skinned-lod.js";

type Json = Record<string, any>;
const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const MONSTER_RELEASE = "greyhaven-monsters";
export const MONSTER_TAR_NAME = "greyhaven.monsters.tar";
export const MONSTER_DESCRIPTOR_SCHEMA = "greyhaven-monsters-descriptor-v1";
export const MONSTER_DESCRIPTOR_ATTACHMENT = "monsters-descriptor";
export const MONSTER_DESCRIPTOR_FILE = "greyhaven.monsters.descriptor.json";
/**
 * The three monsters, what mmorpg fights them as (content/greyhaven/creatures, its humanoid body plan) and their
 * content boxes (width x height x depth, metres), the recipe's triangle budget for LOD0 and its atlas size.
 */
export const MONSTERS = [
  { monster: "mirefin-lurker", mmorpg: { family: "Mirefin", templates: ["Mirefin Lurker", "Old Tarnjaw"], contentBox: [0.7, 1.6, 0.7] }, triangles: 6000, textureSize: 1024 },
  { monster: "hill-ogre", mmorpg: { family: "Ogre", templates: ["Hill Ogre", "Shrine Warden"], contentBox: [1.4, 2.8, 1.4] }, triangles: 9000, textureSize: 2048 },
  { monster: "skeleton", mmorpg: { family: "Necromancer minion (Raise Skeleton)", templates: ["summoned skeleton"], contentBox: [0.5, 1.6, 0.5] }, triangles: 6000, textureSize: 1024 },
] as const;
export type Monster = (typeof MONSTERS)[number]["monster"];
export const monsterKey = (monster: Monster) => `greyhaven.monster.${monster}`;
/** Cycles samples per baked texel (colour, normals and surface; the occlusion is painted per vertex by the recipe). */
export const BAKE_SAMPLES = 8;
/** Every monster's clips; the ogre also stomps (Attack_C) and the skeleton rises from its heap of bones (Raise). */
export const COMMON_CLIPS = ["Idle", "Walk", "Run", "Alert", "Attack_A", "Attack_B", "Hit", "hit_flinch_left", "hit_flinch_right", "hit_stagger",
  "hit_knockback", "Death"] as const;
export const MONSTER_CLIPS: Record<Monster, readonly string[]> = {
  "mirefin-lurker": COMMON_CLIPS,
  "hill-ogre": [...COMMON_CLIPS, "Attack_C"],
  skeleton: [...COMMON_CLIPS, "Raise"],
};
export const MONSTER_ONE_SHOT = ["Raise", "Alert", "Attack_A", "Attack_B", "Attack_C", "Hit", "hit_flinch_left", "hit_flinch_right", "hit_stagger",
  "hit_knockback", "Death"] as const;
/** The index-only levels: about 50, 25 and 10 % of LOD0's triangles, each simplified from the level before. */
export const MONSTER_LOD_LEVELS = [{ level: "lod1", share: 0.5 }, { level: "lod2", share: 0.25 }, { level: "lod3", share: 0.1 }] as const;
/** Where LOD0, lod1 and lod2 end for a piece up to 1 m across (metres at the 60 degree reference FOV, high tier), scaled
 * by the monster's widest side (scaledLodDistances); lod3 is drawn beyond. */
export const MONSTER_LOD_DISTANCES = [60, 120, 180] as const;
/** The clip poses each vertex is weighed in when a level is simplified (deformation-aware): clip and time in seconds. */
export const MONSTER_LOD_POSES = [
  { clip: "Walk", at: 0.25 }, { clip: "Attack_A", at: "contact" }, { clip: "hit_knockback", at: 0.45 }, { clip: "Death", at: "end" },
] as const;
const LOD_WEIGHTS = { pose: 1, normal: 0.25, uv: 0.5 } as const;
const POLICY = { allowedValidatorWarnings: [...GLTF_RESOURCES_BUNDLE_ALLOWED_VALIDATOR_WARNINGS] };

/** The spec arguments of one monster's recipe run. */
export function monsterArguments(entry: (typeof MONSTERS)[number]) {
  return { schemaVersion: 1, monster: entry.monster, textureSize: entry.textureSize, bakeSamples: BAKE_SAMPLES, triangles: entry.triangles };
}

/**
 * The index-only levels of one monster's welded LOD0: each skinned primitive simplified toward each level's share of
 * LOD0, weighing every vertex's rest and posed positions, its normal and its UV, so collapses that would tear a bent
 * joint, a seam or a thrown limb cost error. Returns each level's indices per primitive and its triangle count.
 */
function simplifyLevels(document: Document, observations: Json) {
  const clips = new Map(document.getRoot().listAnimations().map((animation) => [animation.getName(), animation]));
  const poses = MONSTER_LOD_POSES.map(({ clip, at }) => {
    const animation = clips.get(clip);
    if (!animation) throw new Error(`no clip '${clip}' to weigh the levels in`);
    const seconds = at === "contact" ? observations.clips[clip].contactSeconds : at === "end"
      ? Math.max(...animation.listSamplers().map((s) => s.getInput()!.getMax([])[0]!)) : at;
    return worldMatrices(document, sampleClip(animation, seconds));
  });
  const rest = worldMatrices(document);
  const prims = document.getRoot().listNodes().filter((node) => node.getMesh() && node.getSkin()).flatMap((node) =>
    node.getMesh()!.listPrimitives().map((primitive) => {
      const positions = skinnedPositions(node, primitive, rest);
      const posed = poses.map((world) => skinnedPositions(node, primitive, world));
      const normals = readFloats(primitive.getAttribute("NORMAL")!);
      const uvs = readFloats(primitive.getAttribute("TEXCOORD_0")!);
      const streams = [...posed.map((data) => ({ data, size: 3, weight: LOD_WEIGHTS.pose })), { data: normals, size: 3, weight: LOD_WEIGHTS.normal },
        { data: uvs, size: 2, weight: LOD_WEIGHTS.uv }];
      const stride = streams.reduce((sum, stream) => sum + stream.size, 0);
      const count = positions.length / 3, attributes = new Float32Array(count * stride);
      for (let v = 0; v < count; v += 1) {
        let offset = v * stride;
        for (const stream of streams) for (let k = 0; k < stream.size; k += 1) attributes[offset++] = stream.data[v * stream.size + k]!;
      }
      return { primitive, lod0: Uint32Array.from(primitive.getIndices()!.getArray()!), positions, attributes,
        weights: streams.flatMap((stream) => new Array(stream.size).fill(stream.weight)) };
    }));
  const lod0 = prims.reduce((sum, prim) => sum + prim.lod0.length / 3, 0);
  const levels: { level: LodLevelName; indices: Uint32Array[]; triangles: number; errorM: number }[] = [];
  for (const [l, { level, share }] of MONSTER_LOD_LEVELS.entries()) {
    const previous = l ? levels[l - 1]! : { indices: prims.map((prim) => prim.lod0), triangles: lod0 };
    const results = prims.map((prim, i) => {
      const target = Math.min((prim.lod0.length / 3) * share, previous.indices[i]!.length / 3 / 2);
      const input = { positions: prim.positions, attributes: prim.attributes, weights: prim.weights, lock: null, lockBorder: false, prune: false };
      const result = simplifyIndexOnly(previous.indices[i]!, input, target, 0.5);
      if (result.triangles <= target * 1.05) return result;
      // The UV seams of a many-island atlas stop the topology-preserving pass short of the far levels' share; let it
      // collapse across them there (the texture smears a little at a seam, far away), still over LOD0's vertices.
      // Small loose pieces (teeth, claws, finger bones) may go only when that is what it takes.
      for (const flags of [["ErrorAbsolute", "Permissive"], ["ErrorAbsolute", "Permissive", "Prune"]] as const) {
        const [indices, error] = MeshoptSimplifier.simplifyWithAttributes(previous.indices[i]!, input.positions, 3, input.attributes,
          input.weights.length, input.weights, null, Math.max(1, Math.floor(target)) * 3, 0.5, [...flags]);
        if (indices.length / 3 <= target * 1.05 || flags.length === 3) return { indices, triangles: indices.length / 3, errorM: error, limitedBy: "ratio" as const };
      }
      throw new Error("unreachable");
    });
    const triangles = results.reduce((sum, result) => sum + result.triangles, 0);
    levels.push({ level, indices: results.map((result) => result.indices), triangles, errorM: Math.max(...results.map((result) => result.errorM)) });
  }
  return { prims, levels };
}

export async function buildGreyhavenMonsters({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  await simplifierReady();
  const [recipe, bake] = await Promise.all([readBlenderRecipeSource("monsters.py"), readBlenderRecipeSource("skinned_bake.py")]);
  const io = new NodeIO();
  const recipeRef = { script: "adapters/blender/monsters.py", sha256: recipe.sha256, bake: { script: "adapters/blender/skinned_bake.py", sha256: bake.sha256 },
    blenderVersion: recipe.blenderVersion };
  const built = [];
  for (const entry of MONSTERS) {
    const key = monsterKey(entry.monster);
    log(`${key}: external.blender.script@1 monsters.py (sculpt, paint, bake, rig and clips)`);
    const { glb, observations } = await runBlenderRecipe(root, {
      workspace: path.join(root, "monsters", entry.monster), files: { "monsters.py": recipe.bytes, "skinned_bake.py": bake.bytes },
      spec: blenderScriptSpec({ assetId: key, inputs: { script: { path: "monsters.py", sha256: recipe.sha256 }, bake: { path: "skinned_bake.py", sha256: bake.sha256 } },
        blenderVersion: recipe.blenderVersion,
        // approximate: geometry, rig, clips and atlas layout rebuild byte-identically, but Cycles resolves a few rays that
        // graze an edge differently between runs, leaving a handful of baked texels one level apart (docs/greyhaven-monsters.md#build)
        arguments: monsterArguments(entry), output: `${entry.monster}.glb`, reproducibility: "approximate" }),
    });
    const generated = single(await executeGltfProductionImportOperation(root, { inputs: { source: glb }, parameters: { policy: POLICY } }));
    // LOD0: the recipe's GLB with MikkTSpace tangents for its normal map and COLOR_0 (docs/kit-standard.md#known-traps),
    // welded losslessly so the levels can collapse across glTF's split vertices.
    const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, generated)));
    await withLightingAttributes(document);
    await weldLossless(document);
    const lod0Bytes = await io.writeBinary(document);
    log(`${key}: index-only levels over LOD0 (${documentTriangles(document)} triangles)`);
    const { prims, levels } = simplifyLevels(document, observations);
    const variants: { level: LodLevelName; variant: string; bytes: Uint8Array; triangles: number; errorM?: number }[] = [
      { level: "lod0", variant: "default", bytes: lod0Bytes, triangles: documentTriangles(document) }];
    for (const level of levels) {
      const copy = await io.readBinary(lod0Bytes);
      const copyPrims = copy.getRoot().listNodes().filter((node) => node.getMesh() && node.getSkin()).flatMap((node) => node.getMesh()!.listPrimitives());
      if (copyPrims.length !== prims.length) throw new Error(`${key}: level document lost a primitive`);
      copyPrims.forEach((primitive, i) => primitive.getIndices()!.setArray(level.indices[i]!));
      variants.push({ level: level.level, variant: level.level, bytes: await io.writeBinary(copy), triangles: level.triangles, errorM: level.errorM });
    }
    const assets: AssetRef[] = [];
    const documents: Record<string, Document> = {};
    for (const variant of variants) {
      const stored = (await storeAssetObject(root, { bytes: variant.bytes, kind: "mesh", mediaType: "model/gltf-binary" })).asset;
      const imported = single(await executeGltfProductionImportOperation(root, { inputs: { source: stored }, parameters: { policy: POLICY } }));
      assets.push(imported);
      documents[variant.variant] = await io.readBinary(new Uint8Array(await resolveAssetObject(root, imported)));
    }
    const bounds = documentBounds(documents.default!);
    const distances = scaledLodDistances(MONSTER_LOD_DISTANCES, bounds);
    const clipNames = document.getRoot().listAnimations().map((animation) => animation.getName()).sort();
    const unmeasured = lodChain({
      bounds, coverage: "solid",
      levels: variants.map(({ level, variant, triangles }, index) => ({ level, variant, triangles, distance: distances[index] ?? null })),
      rig: { joints: observations.joints, sockets: [], clips: clipNames },
    });
    const measured = await measureLodSilhouettes(unmeasured, Object.fromEntries(variants.map(({ variant, bytes }) => [variant, bytes])),
      { workspace: path.join(root, "silhouettes", entry.monster), assetId: key });
    const problems = [...checkLodChain(measured.chain, { impostor: "forbidden" }), ...checkLodChainDocuments(measured.chain, documents)];
    if (problems.length) throw new Error(`${key}: the LOD chain misses the policy (docs/levels-of-detail.md#kit-lod-policy):\n${problems.join("\n")}`);
    built.push({ entry, key, glb, generated, observations, variants, assets, lodChain: measured.chain, silhouette: measured.observations, bounds });
  }

  log("measure the monsters descriptor");
  const descriptor = {
    schema: MONSTER_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", facing: "+Z", handedness: "right", origin: "footprint-ground-center",
    placement: "The monsters' presentation for mmorpg's procedural stand-ins. The consumer owns placement, movement, collision, hit volumes, "
      + "combat timing and everything else about behaviour; the clips, contact times and boxes here are what it measures them against.",
    rig: "one humanoid skeleton per monster: Hips, Spine, Chest, Neck, Head, Jaw, Shoulder/UpperArm/Forearm/Hand/Fingers and Thigh/Shin/Foot/Toe "
      + "per side (.L/.R), the Mirefin also Tail and Tail2, the ogre and skeleton a Weapon joint in the right hand with WeaponTip at the striking end",
    clips: {
      names: [...new Set(Object.values(MONSTER_CLIPS).flat())], common: [...COMMON_CLIPS], oneShot: [...MONSTER_ONE_SHOT],
      reactions: { clips: ["hit_flinch_left", "hit_flinch_right", "hit_stagger", "hit_knockback"], ends: "the stance Idle starts from", rootMotion: "in-place" },
      rootMotion: "in-place; travelSpeed (m/s) on Walk and Run says how fast the consumer moves the root", loop: "Idle, Walk and Run",
      contact: "contactSeconds on each attack: when the blow lands; strike names the joint that lands it (WeaponTip for the club and the sword) "
        + "and strikeAtContact where its tip is then (glTF axes, metres from the origin, the monster facing +Z)",
    },
    lodPolicy: KIT_LOD_POLICY,
    assets: built.map(({ entry, key, observations, variants, lodChain: chain, glb, generated, silhouette }) => ({
      key, variant: "default", monster: entry.monster, mmorpg: entry.mmorpg,
      idleBounds: observations.idleBounds, idleBoundsWithWeapon: observations.idleBoundsWithWeapon,
      size: Object.fromEntries((["width", "height", "depth"] as const).map((name, axis) => [name, +(observations.idleBounds.max[axis] - observations.idleBounds.min[axis]).toFixed(5)])),
      triangles: variants[0]!.triangles, joints: observations.joints, jointNames: observations.jointNames, textureSize: observations.textureSize,
      clips: Object.fromEntries(Object.entries(observations.clips as Record<string, Json>).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, clip]) => [name, {
        seconds: +(clip.frames / clip.fps).toFixed(5), loop: clip.loop,
        ...(clip.contactSeconds === undefined ? {} : { contactSeconds: clip.contactSeconds, strike: clip.strike }),
        ...(clip.travelSpeed === undefined ? {} : { travelSpeed: clip.travelSpeed }),
        ...(clip.strikeAtContact === undefined ? {} : { strikeAtContact: clip.strikeAtContact }),
        sinkMetres: clip.sinkMetres,
      }])),
      walkTravel: observations.walkTravel, restClip: "Idle", moveClip: "Walk",
      collisionProxy: {
        shape: "box", pose: "Idle",
        center: (observations.idleBounds.min as number[]).map((low, axis) => +((low + observations.idleBounds.max[axis]) / 2).toFixed(5)),
        size: (observations.idleBounds.min as number[]).map((low, axis) => +(observations.idleBounds.max[axis] - low).toFixed(5)),
      },
      lods: variants.slice(1).map(({ variant, triangles, errorM }) => ({ variant, triangles, errorM: +(errorM ?? 0).toFixed(5) })),
      lodChain: chain,
      provenance: { authored: "original sculpt, paint, rig and clips by the recipe; no source model", license: "original", recipe: recipeRef,
        generated: glb, imported: generated, silhouette: { recipe: silhouette.recipe } },
    })),
  };
  const descriptorBytes = Buffer.from(`${canonicalJson(descriptor)}\n`);
  await writeFile(path.join(root, MONSTER_DESCRIPTOR_FILE), descriptorBytes);
  const attachment = (await storeAssetObject(root, { bytes: descriptorBytes, kind: "descriptor", mediaType: "application/json", metadata: { schema: MONSTER_DESCRIPTOR_SCHEMA } })).asset;

  log("export gltf-resources-v1 bundle with KTX2 textures and pack the release tar");
  const bundleDir = path.join(root, "bundle");
  const exported = await exportAssetBundle(root, bundleDir, {
    parameters: {
      profile: GLTF_RESOURCES_BUNDLE_PROFILE,
      assets: built.flatMap(({ key, variants }, index) => variants.map(({ variant }, v) => ({
        key, variant, ...(index === 0 && v === 0 ? { attachments: [{ name: MONSTER_DESCRIPTOR_ATTACHMENT }] } : {}),
      }))),
    },
    inputs: { assets: await ktx2Assets(root, MONSTER_RELEASE, built.flatMap(({ assets }) => assets)), attachments: [attachment] },
  });
  const tar = path.join(root, MONSTER_TAR_NAME);
  const pack = Bun.spawnSync(["bun", path.join(ROOT, "scripts/pack-asset-bundle.ts"), bundleDir, tar], { stdout: "pipe", stderr: "pipe" });
  if (pack.exitCode !== 0) throw new Error(`bundle packing failed: ${pack.stderr.toString()}`);
  const packed = JSON.parse(pack.stdout.toString());
  const ref = readAssetBundleTar(await readFile(tar)).find((item) => item.path === ASSET_BUNDLE_REF_FILE);
  if (!ref) throw new Error("packed monsters bundle has no export ref");
  await writeFile(path.join(root, ASSET_BUNDLE_REF_FILE), ref.bytes);
  const lineage = {
    release: MONSTER_RELEASE, recipe: recipeRef,
    monsters: Object.fromEntries(built.map(({ entry, key, glb, generated, observations }) => [entry.monster, { key, license: "original", generated: glb, imported: generated, observations }])),
  };
  await writeFile(path.join(root, "lineage.json"), `${JSON.stringify(lineage, null, 2)}\n`);
  return {
    bundleDir, tar, tarSha256: packed.sha256 as string, tarByteLength: packed.byteLength as number, descriptor, manifest: exported.manifest,
    exportRef: JSON.parse(ref.bytes.toString("utf8")) as Json, lineage,
  };
}

if (import.meta.main) {
  takeKitTextureMode(process.argv);
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== "--out") {
    console.error("Usage: ASSET_TOOLING_BLENDER=<blender> bun scripts/build-greyhaven-monsters.ts [--textures full|half] --out <directory>");
    process.exit(2);
  }
  try {
    const result = await buildGreyhavenMonsters({ outDir: args[1]!, log: (line) => console.error(`[monsters] ${line}`) });
    console.log(JSON.stringify({ tar: result.tar, tarSha256: result.tarSha256, tarByteLength: result.tarByteLength, exportRef: result.exportRef }, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    process.exit(1);
  }
}
