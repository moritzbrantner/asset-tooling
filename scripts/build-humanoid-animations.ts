// Build the humanoid animation kit (docs/humanoid-animations.md), which `kits/humanoid-animations.ts` of moenarch-games/kit-characters releases:
//   ASSET_TOOLING_PROCESSOR_CHECKOUT_3DLAB=<3d-lab checkout> ASSET_TOOLING_BLENDER=<blender> \
//     bun scripts/build-humanoid-animations.ts --out <directory>
// The clips are the figure releases' own recipes and library clips (`buildFigureClips`), as those releases author them.
// Here every one is steadied (no arm that flips, no foot that slides, loops that close), measured, put on the woman's
// proportions and on the rigid figure, and written without a body, one entry per family. The mannequins that show them come
// from adapters/blender/humanoid_mannequin.py. <directory> gets the bundle, its tar, and a GLB per entry with an index.
import path from "node:path";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { Document, Logger, NodeIO, type Node } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { cloneDocument, meshopt } from "@gltf-transform/functions";
import { MeshoptEncoder } from "meshoptimizer";
import { ANIMATION_CATALOGUE_ATTACHMENT, ANIMATION_CATALOGUE_SCHEMA, catalogueProblems, type AnimationCatalogue, type CatalogueClip } from "../src/animation-catalogue.js";
import { steadyArms } from "../src/arm-twist.js";
import { EVERYDAY_CLIPS, STANDING_CLIP } from "../src/everyday-clips.js";
import { compose, type Composed, type Composer } from "../src/motion-composer.js";
import { readTake } from "../src/motion-capture.js";
import { motionTakes } from "./fetch-motion-takes.ts";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { runBlenderRecipe } from "../src/blender-recipe-run.js";
import { canonicalJson } from "../src/canonical.js";
import { SLIDE_LIMIT, closeLoop, fromFootfall, holdFeet, loopGap, measureFeet, type FootMeasure } from "../src/foot-contacts.js";
import { withoutTextures } from "../src/gltf-without-textures.js";
import { sha256Bytes } from "../src/hash.js";
import { KIT_CLIP_FAMILIES, KIT_FAMILIES, KIT_FIGURES, KIT_GAITS, KIT_LEFT_OUT, KIT_LIBRARY_CLIPS, KIT_LIBRARY_NOTES, KIT_RELEASE, KIT_SOURCES, catalogueClip, familyOf, sourceOf, standsOnGround, travelOf, type KitFigure } from "../src/humanoid-animation-kit.js";
import { HUMANOID_ARMS, HUMANOID_HIPS, HUMANOID_LEGS, retargetClip, rigidClip, rigidRig } from "../src/humanoid-retarget.js";
import { validateHumanoidSocketDescriptor } from "../src/humanoid-sockets.js";
import { exportKitBundle, runKitCli, triangles } from "../src/kit-bundle.js";
import type { AssetRef } from "../src/operations.js";
import { RANGER_CLIP_FAMILIES } from "../src/ranger-clips.js";
import { rigidFigureDocument } from "../src/rigid-figure.js";
import { denseClip, rigOf, writeClip, type DenseClip, type Rig } from "../src/skeletal-clip.js";
import { buildFigureClips, figureParts, figureSockets, rangerClipMotion, rangerProcessor } from "./build-ranger-character.ts";
import { DOWNLOAD_INDEX_SCHEMA, clipDuration, compactClips } from "./pack-downloads.ts";
import { rangerSourceImporter } from "./ranger-sources.ts";
import { useSharedGenerationCache } from "./generation-cache.ts";

type Json = Record<string, any>;
export const KIT_TAR_NAME = `${KIT_RELEASE}.kit.tar`;
export const MANNEQUIN_KEY = `${KIT_RELEASE}.mannequin`;
export const SOCKETS_ATTACHMENT = "humanoid-sockets";
/** The bundle key of a figure's clips; the variant is the family. */
export const clipsKey = (figure: string) => `${KIT_RELEASE}.clips.${figure}`;
/** How near a key may lie to the line between its neighbours and be left out: 0.02 degrees, 0.1 mm. */
const KEY_TOLERANCE = 1e-4;
/** The rigid figure is for crowds seen from afar: a fifth of a degree, 2 mm. */
const RIGID_KEY_TOLERANCE = 2e-3;
const FINGERS = /^(index|middle|ring|pinky|thumb)_/;

/** A clip as it ships on the man's skeleton, with what was measured on it. */
export type KitClip = {
  name: string; clip: DenseClip; loop: boolean; full: boolean; velocity: [number, number]; path?: readonly (readonly [number, number])[]; feet?: FootMeasure; entry: Json; slideBefore: number; joins?: Composed["joins"];
};

/** The skeleton alone: the joints and the nodes above them. */
export function skeletonDocument(document: Document): Document {
  const out = cloneDocument(document).setLogger(new Logger(Logger.Verbosity.WARN)), root = out.getRoot();
  for (const animation of root.listAnimations()) { for (const channel of animation.listChannels()) channel.dispose(); for (const sampler of animation.listSamplers()) sampler.dispose(); animation.dispose(); }
  const keep = new Set<Node>();
  const visit = (node: Node): boolean => { const kept = node.listChildren().map(visit).some(Boolean) || rig.index.has(node.getName()); if (kept) keep.add(node); return kept; };
  const rig = rigOf(document);
  for (const scene of root.listScenes()) for (const node of scene.listChildren()) visit(node);
  for (const node of root.listNodes()) { node.setMesh(null).setSkin(null); if (!keep.has(node)) node.dispose(); }
  for (const list of [root.listMeshes(), root.listSkins(), root.listMaterials(), root.listTextures(), root.listAccessors()]) for (const item of list) item.dispose();
  return out;
}

/** `clips` on the skeleton of `skeleton`, without a mesh. Every joint is there, so any runtime binds them by name. */
async function clipsDocument(skeleton: Document, rig: Rig, clips: readonly DenseClip[], tolerance = KEY_TOLERANCE): Promise<Document> {
  const document = cloneDocument(skeleton).setLogger(new Logger(Logger.Verbosity.WARN));
  for (const buffer of document.getRoot().listBuffers()) buffer.dispose();
  document.createBuffer();
  for (const clip of clips) writeClip(document, rig, clip, { tolerance });
  await compactClips(document);
  return document;
}

/** Steady one recipe clip and measure it: what ships, and what its feet do. Throws where the result is not good enough. */
export function finishClip(rig: Rig, raw: DenseClip, { name, loop, stands = standsOnGround(name), path }: { name: string; loop: boolean; stands?: boolean; path?: readonly (readonly [number, number])[] }): Omit<KitClip, "entry"> {
  const joint = (part: string) => rig.index.get(part)!;
  const full = raw.turns.has(joint(HUMANOID_LEGS[0]!.hip)), direction = travelOf(name, full);
  let clip = raw;
  if (familyOf(name).family !== "grips") {
    // A recipe that left the fingers flickering between two hands ships without them; the `grips` clips hold things.
    const flicker = [...clip.turns].filter((j) => FINGERS.test(rig.names[j]!)).some((j) => {
      let flips = 0;
      for (let k = 2; k < clip.poses.length; k += 1) { const [a, b, c] = [k - 2, k - 1, k].map((i) => clip.poses[i]!.r[j]!); if (Math.abs(dot4(a!, b!)) < 0.94 && Math.abs(dot4(b!, c!)) < 0.94) flips += 1; }
      return flips > 6;
    });
    if (flicker) clip = { ...clip, turns: new Set([...clip.turns].filter((j) => !FINGERS.test(rig.names[j]!))) };
    clip = steadyArms(rig, clip, HUMANOID_ARMS, { loop });
    if (loop) { const gap = loopGap(clip); if (gap.degrees > 0.2 || gap.metres > 1e-3) clip = closeLoop(clip); }
  }
  let velocity: [number, number] = [0, 0], feet: FootMeasure | undefined, slideBefore = 0;
  if (full && stands) {
    const way = path && ((k: number) => path[Math.min(k, path.length - 1)]!), options = { loop, travels: direction !== undefined, ...(way ? { way } : {}) };
    feet = measureFeet(rig, clip, HUMANOID_LEGS, options);
    slideBefore = feet.slide;
    if (direction) {
      const off = feet.direction[0] * direction[0] + feet.direction[1] * direction[1];
      if (!(feet.speed > 0.3) || off < 0.94) throw new Error(`${name} should travel along ${direction} and its feet go ${feet.speed.toFixed(2)} m/s along ${feet.direction.map((v) => v.toFixed(2))}`);
      velocity = [direction[0] * feet.speed, direction[1] * feet.speed];
    }
    // A stand that rolls from heel to ball settles in a pass or two more.
    for (let pass = 0; pass < 4; pass += 1) {
      const held = holdFeet(rig, clip, HUMANOID_LEGS, { loop, velocity, hips: HUMANOID_HIPS, ...(way ? { way } : {}) }), now = measureFeet(rig, held, HUMANOID_LEGS, options);
      if (pass && now.slide >= feet.slide) break;
      clip = held; feet = now;
      if (feet.slide < 0.003) break;
    }
    if (direction) {
      const stated = Math.hypot(...velocity);
      if (Math.abs(feet.speed - stated) > 0.02 * stated) throw new Error(`${name}: its feet go ${feet.speed.toFixed(3)} m/s, not the ${stated.toFixed(3)} m/s it says`);
      if (feet.slide > SLIDE_LIMIT) throw new Error(`${name}: a planted foot slides ${(feet.slide * 1000).toFixed(0)} mm`);
      feet = { ...feet, speed: stated, direction };
    }
  }
  if (loop) { const gap = loopGap(clip); if (gap.degrees > 0.5 || gap.metres > 2e-3) throw new Error(`${name} does not close: ${gap.degrees.toFixed(2)} degrees, ${(gap.metres * 1000).toFixed(1)} mm`); }
  return { name, clip, loop, full, velocity, ...(path ? { path } : {}), ...(feet ? { feet } : {}), slideBefore };
}
const dot4 = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]! + a[3]! * b[3]!;

export async function buildMannequin(root: string, figure: KitFigure, body: Uint8Array, rig: Rig) {
  const source = await readBlenderRecipeSource("humanoid_mannequin.py"), target = await withoutTextures(body);
  const spec = blenderScriptSpec({
    assetId: `${KIT_RELEASE}.mannequin.${figure}`, inputs: { script: { path: "humanoid_mannequin.py", sha256: source.sha256 }, target: { path: "target.glb", sha256: sha256Bytes(target) } },
    blenderVersion: source.blenderVersion, arguments: { schemaVersion: 1, figure }, output: "mannequin.glb",
  });
  const { glb, observations } = await runBlenderRecipe(root, { workspace: path.join(root, "mannequin", figure), spec, files: { "humanoid_mannequin.py": source.bytes, "target.glb": target } });
  const document = await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, glb)));
  // The skeleton is the shared one to the last bit, not Blender's reading of it.
  for (const node of document.getRoot().listNodes()) {
    const at = rig.index.get(node.getName());
    if (at !== undefined) node.setTranslation(rig.translation[at]!).setRotation(rig.rotation[at]!);
  }
  return { document, observations, sha256: source.sha256 };
}

const along = (path: readonly (readonly [number, number])[]) => (k: number) => path[Math.max(0, Math.min(path.length - 1, k))]!;

/**
 * Compose the everyday clips (src/everyday-clips.ts) after the recipes' `clips` and add them, each finished like those. A clip
 * may be made from any before it, so the standing pose and the plain gaits come first in the table.
 */
async function everydayClips(rig: Rig, clips: KitClip[], failures: string[], stand: Composer["stand"], sockets: { id: string; translation: number[]; rotation: number[] }[]) {
  const recordings = await motionTakes(), takes = new Map([...recordings].map(([name, text]) => [name, readTake(name, text)])), done = new Map(clips.map((clip) => [clip.name, clip]));
  const grip = (id: string) => { const { translation, rotation } = sockets.find((socket) => socket.id === id)!; return { translation, rotation } as unknown as Composer["grips"]["l"]; };
  const known = (name: string) => { const clip = done.get(name); if (!clip) throw new Error(`${name} is no clip made before it`); return clip; };
  const composer: Composer = { rig, takes, stand, clip: (name) => known(name).clip, speed: (name) => Math.hypot(...known(name).velocity), grips: { l: grip("hand_l.weapon"), r: grip("hand_r.weapon") } };
  for (const [name, spec] of Object.entries(EVERYDAY_CLIPS)) {
    try {
      const { clip, loop, path: gone, joins } = compose(composer, name, spec);
      let finished = finishClip(rig, clip, { name, loop, ...(gone ? { path: gone } : {}) });
      if (finished.feet?.speed) finished = { ...finishClip(rig, fromFootfall(rig, finished.clip, HUMANOID_LEGS), { name, loop }), slideBefore: finished.slideBefore };
      const recorded = "take" in spec.base || spec.layers?.some(({ of }) => "take" in of), base = "clip" in spec.base ? known(spec.base.clip).entry : undefined;
      const made: KitClip = { ...finished, ...(joins ? { joins } : {}), entry: { name, loop, ...spec.notes, source: recorded ? "cmu-mocap" : sourceOf(base!) } };
      clips.push(made); done.set(name, made);
      if (name === STANDING_CLIP) composer.stand = made.clip.poses[0]!;
    } catch (error) { failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`); }
  }
}

export async function buildHumanoidAnimations({ outDir, processorCheckout = process.env.ASSET_TOOLING_PROCESSOR_CHECKOUT_3DLAB ?? "", log = () => {} }: { outDir: string; processorCheckout?: string; log?: (line: string) => void }) {
  if (!processorCheckout) throw new Error("ASSET_TOOLING_PROCESSOR_CHECKOUT_3DLAB must name the pinned 3d-lab checkout");
  const root = path.resolve(outDir), io = new NodeIO();
  await mkdir(root, { recursive: true });
  useSharedGenerationCache();
  const processor = await rangerProcessor(path.resolve(processorCheckout));
  const read = async (asset: AssetRef) => io.readBinary(new Uint8Array(await resolveAssetObject(root, asset)));

  const figures = {} as Record<KitFigure, { composed: AssetRef; body: Uint8Array; rig: Rig; skeleton: Document; sources: Awaited<ReturnType<typeof rangerSourceImporter>> }>;
  for (const figure of KIT_FIGURES) {
    const sources = await rangerSourceImporter(root, figure);
    const { outfit, body, head, onRig } = await figureParts(root, { figure, product: "body", sources, log: (line) => log(`[${figure}] ${line}`) });
    const composed = await onRig(outfit, head, body), bytes = new Uint8Array(await resolveAssetObject(root, composed)), document = await io.readBinary(bytes);
    figures[figure] = { composed, body: bytes, rig: rigOf(document), skeleton: skeletonDocument(document), sources };
  }
  const { rig, composed, sources } = figures.male;

  log("author the clips with the figure releases' recipes");
  const built = await buildFigureClips(root, {
    composed, figure: "male", processor, sources, limited: false, log: (line) => log(`[clips] ${line}`),
    more: KIT_LIBRARY_CLIPS, families: [...RANGER_CLIP_FAMILIES, ...KIT_CLIP_FAMILIES],
  });
  const motion = JSON.parse((await resolveAssetObject(root, await rangerClipMotion(root, { character: built.animated, targetRig: built.targetRig, clips: built.clips, roles: true }))).toString("utf8"));
  const animated = await read(built.animated), animations = new Map(animated.getRoot().listAnimations().map((animation) => [animation.getName(), animation]));
  const stand = denseClip(rig, animations.get("Idle_Loop")!).poses[0]!;

  log(`steady and measure ${motion.clips.length} clips`);
  const clips: KitClip[] = [], failures: string[] = [];
  for (const entry of motion.clips as Json[]) {
    if (KIT_LEFT_OUT[entry.name]) continue;
    try {
      clips.push({ ...finishClip(rig, denseClip(rig, animations.get(entry.name)!, 30, stand), { name: entry.name, loop: entry.loop }), entry: { ...entry, ...KIT_LIBRARY_NOTES[entry.name] } });
    } catch (error) { failures.push(error instanceof Error ? error.message : String(error)); }
  }
  log(`compose ${Object.keys(EVERYDAY_CLIPS).length} everyday clips from recorded motion`);
  await everydayClips(rig, clips, failures, stand, JSON.parse((await figureSockets("male", sources)).toString("utf8")).sockets);
  if (failures.length) throw new Error(`${failures.length} clips are not good enough to ship:\n${failures.join("\n")}`);

  const names = new Set(clips.map(({ name }) => name));
  const entries: CatalogueClip[] = clips.map(({ name, clip, loop, full, feet, entry, path: gone, joins }) => catalogueClip({
    ...(gone ? { path: gone } : {}), ...(joins ? { joins } : {}),
    name, entry, loop, names, seconds: (clip.poses.length - 1) / clip.rate, ...(feet ? { feet } : {}), source: sourceOf(entry),
    layer: full ? { layer: "full" } : { layer: "part", from: name.startsWith("Grip_") ? `hand_${/_L$/.test(name) ? "l" : "r"}` : "spine_01" },
  }));
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  const families = KIT_FAMILIES.map(({ family, label }) => ({ family, label, clips: clips.filter(({ name }) => familyOf(name).family === family) })).filter((family) => family.clips.length);
  const catalogue: AnimationCatalogue = {
    schema: ANIMATION_CATALOGUE_SCHEMA, kit: KIT_RELEASE, units: "metre", up: "+Y", facing: "+Z", framesPerSecond: 30,
    skeleton: { joints: rig.names, root: "root", body: HUMANOID_HIPS, feet: Object.fromEntries(HUMANOID_LEGS.map((leg) => [leg.id, [leg.ankle, leg.ball!]])) },
    families: families.map(({ family, label, clips: list }) => ({ family, label, clips: list.length, entries: Object.fromEntries([...KIT_FIGURES, ...(family === "grips" ? [] : ["rigid"])].map((figure) => [figure, `${clipsKey(figure)}/${family}`])) })),
    gaits: KIT_GAITS.map(({ id, direction, clips: list }) => ({
      id, direction, clips: list.map((name) => {
        const clip = byName.get(name);
        if (!clip?.travel) throw new Error(`the ${id} gaits need ${name}, which does not travel`);
        return { name, metresPerSecond: clip.travel.metresPerSecond, phaseSeconds: clip.contacts!.left![0]![0] % clip.seconds };
      }).sort((a, b) => a.metresPerSecond - b.metresPerSecond),
    })),
    sources: KIT_SOURCES, clips: entries,
  };
  const problems = catalogueProblems(catalogue);
  if (problems.length) throw new Error(`the catalogue contradicts itself:\n${problems.join("\n")}`);

  log("put every clip on the woman's proportions");
  const women = new Map(clips.map(({ name, clip, loop, full, velocity, path: gone }) => {
    const seated = byName.get(name)!.anchors?.seatHeightMeters !== undefined || /^Ride_|^Mount_|^Dismount_|^Sleep_/.test(name);
    return [name, retargetClip(rig, figures.female.rig, clip, { loop, velocity, keepHeight: seated, feet: full && standsOnGround(name), ...(gone ? { way: along(gone) } : {}) }).clip] as const;
  }));

  log("reduce every clip to the rigid figure");
  const limbs = rigidRig(rig), stiff = new Map(clips.filter(({ name }) => familyOf(name).family !== "grips").map(({ name, clip, loop, velocity, feet, path: gone }) =>
    [name, rigidClip(rig, limbs, clip, { loop, velocity, feet: feet !== undefined, ...(gone ? { way: along(gone) } : {}) })] as const));

  const documents: { key: string; variant: string; document: Document; attachments: { name: string; asset: AssetRef }[] }[] = [];
  const attach = async (name: string, value: unknown) => ({ name, asset: (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(value as never)}\n`), kind: name, mediaType: "application/json" })).asset });
  const mannequins: Json = {};
  for (const figure of KIT_FIGURES) {
    log(`the ${figure} mannequin`);
    const { document, observations } = await buildMannequin(root, figure, figures[figure].body, figures[figure].rig);
    mannequins[figure] = observations;
    if (triangles(document) > 3000) throw new Error(`the ${figure} mannequin has ${triangles(document)} triangles`);
    const sockets = { ...JSON.parse((await figureSockets(figure, figures[figure].sources)).toString("utf8")), character: MANNEQUIN_KEY };
    validateHumanoidSocketDescriptor(sockets, { joints: rig.names });
    documents.push({ key: MANNEQUIN_KEY, variant: figure, document, attachments: [...(figure === "male" ? [await attach(ANIMATION_CATALOGUE_ATTACHMENT, catalogue)] : []), await attach(SOCKETS_ATTACHMENT, sockets)] });
  }
  for (const figure of KIT_FIGURES) for (const { family, clips: list } of families) {
    const { rig: own, skeleton } = figures[figure];
    documents.push({ key: clipsKey(figure), variant: family, attachments: [], document: await clipsDocument(skeleton, own, list.map(({ name, clip }) => (figure === "male" ? clip : women.get(name)!))) });
  }

  documents.push({ key: MANNEQUIN_KEY, variant: "rigid", attachments: [], document: rigidFigureDocument(limbs, { limbs: true }) });
  for (const { family, clips: list } of families) if (family !== "grips") {
    documents.push({ key: clipsKey("rigid"), variant: family, attachments: [], document: await clipsDocument(rigidFigureDocument(limbs, { limbs: false }), limbs, list.map(({ name }) => stiff.get(name)!), RIGID_KEY_TOLERANCE) });
  }

  const assets: AssetRef[] = [];
  for (const { document } of documents) assets.push((await storeAssetObject(root, { bytes: Buffer.from(await io.writeBinary(document)), kind: "scene", mediaType: "model/gltf-binary" })).asset);
  const packed = await exportKitBundle(root, {
    tarName: KIT_TAR_NAME, log,
    invocation: {
      parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: documents.map(({ key, variant, attachments }) => ({ key, variant, ...(attachments.length ? { attachments: attachments.map(({ name }) => ({ name })) } : {}) })) },
      inputs: { assets, attachments: documents.flatMap(({ attachments }) => attachments.map(({ asset }) => asset)) },
    },
  });
  const index = await writeDownloads(root, documents, log);
  return {
    ...packed, descriptor: catalogue as unknown as Json, index,
    lineage: {
      release: KIT_RELEASE, processor: { repository: processor.repository, revision: processor.revision }, mannequins,
      clips: clips.map(({ name, entry, slideBefore, feet }) => ({ name, source: entry.source, slideMetres: { recipe: round4(slideBefore), shipped: round4(feet?.slide ?? 0) } })),
    } as Json,
  };
}
const round4 = (value: number) => Math.round(value * 1e4) / 1e4;

/** One meshopt-compressed GLB per entry beside the tar, and the index a consumer picks from (`asset-downloads-v1`). */
async function writeDownloads(root: string, documents: readonly { key: string; variant: string; document: Document; attachments: { name: string; asset: AssetRef }[] }[], log: (line: string) => void) {
  await MeshoptEncoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder });
  const entries: Json[] = [];
  for (const { key, variant, document, attachments } of documents) {
    const small = cloneDocument(document).setLogger(new Logger(Logger.Verbosity.WARN)), base = `${key}.${variant}`, list = small.getRoot().listAnimations();
    const clips = list.map((animation) => ({ name: animation.getName(), durationSeconds: round4(clipDuration(animation)) }));
    // Quantizing moves and scales the nodes of an unskinned mesh, and the rigid clips turn exactly those: that figure stays as it is.
    const limbs = small.getRoot().listMeshes().length > 0 && !small.getRoot().listSkins().length;
    if (!limbs) await small.transform(meshopt({ encoder: MeshoptEncoder, level: list.length ? "high" : "medium" }));
    const files = [`${base}.glb`];
    await writeFile(path.join(root, files[0]!), await io.writeBinary(small));
    for (const { name, asset } of attachments) { files.push(`${base}.${name}.json`); await writeFile(path.join(root, files.at(-1)!), await resolveAssetObject(root, asset)); }
    const bytes = (await Promise.all(files.map(async (file) => (await stat(path.join(root, file))).size))).reduce((a, b) => a + b, 0);
    entries.push({ key, variant, files, textures: [], bytes, ...(clips.length ? { animations: clips } : {}) });
  }
  log(`${entries.length} downloads, ${(entries.reduce((sum, { bytes }) => sum + bytes, 0) / 1e6).toFixed(1)} MB`);
  const index = {
    schema: DOWNLOAD_INDEX_SCHEMA, release: KIT_RELEASE,
    decoders: { mesh: "EXT_meshopt_compression and KHR_mesh_quantization (three.js: GLTFLoader.setMeshoptDecoder(MeshoptDecoder)); the tar holds the same entries uncompressed" },
    binding: "play a clip on any humanoid with the shared joint names, by joint name", entries,
  };
  await writeFile(path.join(root, `${KIT_RELEASE}.index.json`), `${canonicalJson(index as never)}\n`);
  return index;
}

if (import.meta.main) {
  await runKitCli("scripts/build-humanoid-animations.ts", KIT_RELEASE, buildHumanoidAnimations, { descriptorFile: true, summary: async (result) => ({ clips: (result.descriptor as Json).clips.length, index: JSON.parse(await readFile(path.join(path.dirname(result.tar), `${KIT_RELEASE}.index.json`), "utf8")).entries.length }) });
}
