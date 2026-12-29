// Build the toy people (docs/toy-people.md), the rolling release `toy-people`: cartoon people for the zoo, the farm and raid-defense.
//   ASSET_TOOLING_BLENDER=<blender> ASSET_TOOLING_KTX=<ktx> bun scripts/build-toy-people.ts --out <directory>
// Blender lays the parts of every build and the tools on one atlas (adapters/blender/toy_people.py), src/toy-people.ts puts the people of
// src/toy-people-cast.ts together from them, and src/toy-people-fit.ts puts the humanoid kit's clips (assets/authored/toy-people/motions.glb) on
// their three skeletons. Every clip is measured on the finished figure: a foot that slides or a loop that does not close fails the build.
import os from "node:os";
import path from "node:path";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Logger, NodeIO, type Document } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { meshopt, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import { ANIMATION_CATALOGUE_ATTACHMENT, ANIMATION_CATALOGUE_SCHEMA, catalogueProblems, type AnimationCatalogue, type CatalogueClip, type CatalogueEvent } from "../src/animation-catalogue.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { blenderScriptSpec, runBlenderRecipe } from "../src/blender-recipe-run.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { SLIDE_LIMIT } from "../src/foot-contacts.js";
import { sha256Bytes } from "../src/hash.js";
import { HUMANOID_HIPS, HUMANOID_LEGS } from "../src/humanoid-retarget.js";
import { HUMANOID_SOCKETS_SCHEMA, validateHumanoidSocketDescriptor, type HumanoidSocket } from "../src/humanoid-sockets.js";
import { exportKitBundle, ktx2Assets, runKitCli, triangles } from "../src/kit-bundle.js";
import type { AssetRef } from "../src/operations.js";
import { denseClip, jointIndex, lerp, qinv, qmul, qunit, restPoseOf, rigOf, rotate, sub, turnBetween, worldOf, writeClip, type DenseClip, type Q4, type Rig, type V3 } from "../src/skeletal-clip.js";
import { TOY_BUILDS, TOY_PALETTE, TOY_PEOPLE, TOY_SKELETON_OF, TOY_SLOTS, toyParts, type ToyBuild } from "../src/toy-people-cast.js";
import { CHILD_PACE, TOY_CHAINS, TOY_FAMILIES, TOY_GAITS, TOY_SKELETONS, toyClips, type ToySkeleton } from "../src/toy-people-clips.js";
import { TOY_MOTIONS, fitToyClip, readMotions, toyFigure, type FittedToyClip, type ToyFigure } from "../src/toy-people-fit.js";
import { readToyParts, toyPersonDocument, toyPropsDocument, toyRig, toySkeletonDocument, toyWardrobeDocument, type ToyJoint, type ToyPart } from "../src/toy-people.js";
import { DOWNLOAD_INDEX_SCHEMA, clipDuration, compactClips } from "./pack-downloads.ts";
import { useSharedGenerationCache } from "./generation-cache.ts";

type Json = Record<string, any>;
const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
/** One rolling release, never numbered. */
export const TOY_RELEASE = "toy-people";
export const TOY_TAR_NAME = "toy-people.kit.tar";
export const TOY_DESCRIPTOR_ATTACHMENT = "toy-people";
export const TOY_DESCRIPTOR_SCHEMA = "toy-people-v1";
export const TOY_SOCKETS_ATTACHMENT = "humanoid-sockets";
/** The clips of 1.669 MB that scripts/pick-toy-people-motions.ts took from the humanoid animation kit. */
export const TOY_MOTIONS_SHA256 = "56cf303853cc28aafb13e0d931371c3d18dd11bad5c30def2d7ef71f57e00532";
const RECIPE = { script: "toy_people.py", shapes: "toy_people_shapes.py", wardrobe: "toy_people_wardrobe.py", props: "toy_people_props.py", atlas: "toy_people_atlas.py" } as const;
export const personKey = (id: string) => `${TOY_RELEASE}.person.${id}`;
export const WARDROBE_KEY = `${TOY_RELEASE}.wardrobe`, PROPS_KEY = `${TOY_RELEASE}.props`;
export const toyClipsKey = (skeleton: ToySkeleton) => `${TOY_RELEASE}.clips.${skeleton}`;
/** The bundle variant of each level of detail. */
export const TOY_LEVELS = ["default", "lod1", "lod2"] as const;
/** The most triangles a person may have per level; the parts they wear decide how many they do have. */
export const TOY_TRIANGLES = [2800, 1250, 640] as const;
/** From how far away, in metres for a person as tall as they are here, a level is enough. */
export const TOY_LOD_METRES = [0, 9, 26] as const;
/** How near a key may lie to the line between its neighbours and be left out: a tenth of a degree, a millimetre. */
const KEY_TOLERANCE = 9e-4;
const round = (value: number, digits = 4) => Math.round(value * 10 ** digits) / 10 ** digits + 0;

type Laid = { parts: Map<string, ToyPart[]>; observations: Json; atlas: Uint8Array };
/** Run the recipe for every build and for the tools. */
async function layParts(root: string, log: (line: string) => void) {
  const modules = Object.fromEntries(await Promise.all(Object.entries(RECIPE).map(async ([input, file]) => [input, { file, ...(await readBlenderRecipeSource(file)) }] as const)));
  const jobs = Math.min(4, Math.max(1, Math.floor(os.availableParallelism() / 4))), wanted = [...TOY_BUILDS, "props"], out = new Map<string, Laid>();
  let next = 0;
  await Promise.all(Array.from({ length: jobs }, async () => {
    while (next < wanted.length) {
      const build = wanted[next++]!;
      log(`lay the parts: ${build}`);
      const { glb, observations } = await runBlenderRecipe(root, {
        workspace: path.join(root, "parts", build), files: Object.fromEntries(Object.values(modules).map(({ file, bytes }) => [file, bytes])),
        spec: blenderScriptSpec({ assetId: `${TOY_RELEASE}.parts.${build}`, blenderVersion: modules.script!.blenderVersion, output: `${build}.glb`, arguments: { schemaVersion: 1, build },
          inputs: Object.fromEntries(Object.entries(modules).map(([input, { file, sha256 }]) => [input, { path: file, sha256 }])) as Parameters<typeof blenderScriptSpec>[0]["inputs"] }),
      });
      const document = await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, glb)));
      out.set(build, { parts: readToyParts(document), observations, atlas: document.getRoot().listTextures()[0]?.getImage() ?? new Uint8Array() });
    }
  }));
  const slots = out.get("props")!.observations.slots as string[];
  if (slots.join() !== TOY_SLOTS.join()) throw new Error(`the recipe's slots ${slots} are not TOY_SLOTS`);
  return { laid: out, recipe: Object.fromEntries(Object.values(modules).map(({ file, sha256 }) => [`adapters/blender/${file}`, sha256])), blenderVersion: modules.script!.blenderVersion };
}

/** The furthest a loop's last frame is from its first: degrees and metres. */
function loopGap(clip: DenseClip) {
  const a = clip.poses[0]!, b = clip.poses.at(-1)!;
  return { degrees: Math.max(...a.r.map((q, j) => 2 * Math.acos(Math.min(1, Math.abs(q.reduce((sum, v, i) => sum + v * b.r[j]![i]!, 0)))) * 180 / Math.PI)), metres: Math.max(...a.t.map((v, j) => Math.hypot(...sub(v, b.t[j]!)))) };
}

/** Everything a viewer would notice about a fitted clip. */
export function toyClipProblems({ spec, clip, loop, feet, velocity }: FittedToyClip): string[] {
  const problems: string[] = [];
  if (feet && feet.slide > SLIDE_LIMIT) problems.push(`${spec.name}: a planted foot slides ${(feet.slide * 1000).toFixed(0)} mm`);
  const stated = Math.hypot(...velocity);
  if (feet && stated > 0 && Math.abs(feet.speed - stated) > .03 * stated) problems.push(`${spec.name}: its feet go ${feet.speed.toFixed(3)} m/s, not ${stated.toFixed(3)}`);
  if (loop) { const gap = loopGap(clip); if (gap.degrees > .5 || gap.metres > .002) problems.push(`${spec.name} does not close: ${gap.degrees.toFixed(2)} degrees, ${(gap.metres * 1000).toFixed(1)} mm`); }
  return problems;
}

/** The catalogue of one skeleton's clips: what was measured on it, and the source's moments at this pace. */
function toyCatalogue(figure: ToyFigure, clips: readonly FittedToyClip[], sources: AnimationCatalogue["sources"]): AnimationCatalogue {
  const names = new Set(clips.map(({ spec }) => spec.name));
  const near = (name: string, step: 1 | -1) => [...new Set(TOY_CHAINS.flatMap((chain) => chain.flatMap((other, k) => (other === name && chain[k + step] ? [chain[k + step]!] : []))))].filter((other) => names.has(other) && other !== name);
  const entries = clips.map(({ spec, clip, loop, feet, source, size, velocity }): CatalogueClip => {
    const seconds = (clip.poses.length - 1) / clip.rate, pace = source.seconds / seconds, speed = Math.hypot(...velocity);
    const contacts = feet && Object.fromEntries(Object.entries(feet.contacts).map(([foot, spans]) => [foot, spans.map(([a, b]): [number, number] => [round(a), round(b)])]));
    const events: CatalogueEvent[] = (source.events ?? []).filter(({ type }) => type !== "footfall").map((event) => ({ ...event, at: round(event.at / pace) }));
    if (contacts && speed > 0) for (const [foot, spans] of Object.entries(contacts)) for (const [at] of spans) events.push({ at, type: "footfall", joint: foot });
    const after = near(spec.name, -1), before = near(spec.name, 1), seat = source.anchors?.seatHeightMeters;
    return {
      name: spec.name, family: spec.family, tags: [...new Set([spec.family, ...spec.name.toLowerCase().split("_"), ...source.tags.filter((tag) => tag !== "loop"), ...(loop ? ["loop"] : [])])], seconds: round(seconds), loop, layer: "full",
      ...(speed > 0 ? { travel: { metresPerSecond: round(speed), direction: velocity.map((v) => round(v / speed)) as [number, number], metresPerLoop: round(speed * seconds) } } : {}),
      ...(contacts && Object.values(contacts).some((spans) => spans.length) ? { contacts, footSlideMetres: round(feet!.slide) } : {}),
      ...(events.length ? { events: events.sort((a, b) => a.at - b.at || a.type.localeCompare(b.type)) } : {}), ...(after.length ? { after } : {}), ...(before.length ? { before } : {}),
      ...(typeof seat === "number" ? { anchors: { seatHeightMeters: round(seat * size, 3) } } : {}), ...(spec.holds ? { props: Object.entries(spec.holds).map(([socket, item]) => ({ item, socket })) } : {}), source: source.source,
    };
  });
  const by = new Map(entries.map((entry) => [entry.name, entry]));
  return {
    schema: ANIMATION_CATALOGUE_SCHEMA, kit: TOY_RELEASE, units: "metre", up: "+Y", facing: "+Z", framesPerSecond: 30,
    skeleton: { joints: figure.rig.names, root: "root", body: HUMANOID_HIPS, feet: Object.fromEntries(HUMANOID_LEGS.map((leg) => [leg.id, [leg.ankle, leg.ball!]])) },
    families: TOY_FAMILIES.map(({ family, label }) => ({ family, label, clips: entries.filter((entry) => entry.family === family).length, entries: { [figure.skeleton]: `${toyClipsKey(figure.skeleton)}/${family}` } })).filter((family) => family.clips),
    gaits: [{ id: "forward", direction: [0, 1], clips: TOY_GAITS.map((name) => { const clip = by.get(name)!; return { name, metresPerSecond: clip.travel!.metresPerSecond, phaseSeconds: clip.contacts!.left![0]![0] % clip.seconds }; }).sort((a, b) => a.metresPerSecond - b.metresPerSecond) }],
    sources: Object.fromEntries(Object.entries(sources).filter(([id]) => entries.some(({ source }) => source === id))), clips: entries,
  };
}

const HAND_SCALE: Readonly<Record<ToySkeleton, number>> = { adult: 1, broad: 1.1, child: .68 };
/** The shared humanoid's sockets a toy hand has too, with their turns; the place in the fist is the mitten's own. */
const FIST_SOCKETS = ["hand_r.weapon", "hand_l.weapon", "hand_r.staff", "hand_l.staff", "hand_l.shield", "hand_l.bow"] as const;

/** Where things sit on a toy figure. Those the arms' poses decide are read off the clips that use them. */
async function toySockets(figure: ToyFigure, clips: readonly FittedToyClip[]): Promise<HumanoidSocket[]> {
  const shared = (JSON.parse(await readFile(path.join(ROOT, "assets/descriptors/humanoid.ranger.male.sockets.json"), "utf8")) as { sockets: HumanoidSocket[] }).sockets;
  const { rig } = figure, big = HAND_SCALE[figure.skeleton], rest = worldOf(rig, restPoseOf(rig)), J = (name: string) => jointIndex(rig, name);
  const fist = (side: "l" | "r"): V3 => [(side === "l" ? 1 : -1) * .042 * big, .070 * big, 0];
  const sockets: HumanoidSocket[] = FIST_SOCKETS.map((id) => {
    const { mirror: _mirror, ...socket } = shared.find((candidate) => candidate.id === id)!;
    const side = id.startsWith("hand_l") ? "l" : "r", half = Math.SQRT1_2;
    // A tool strikes along its own +Z here; the shared weapon sockets strike along +X on the right and -X on the left.
    return { ...socket, translation: fist(side), ...(id.endsWith(".weapon") ? { rotation: qunit(qmul(socket.rotation, [0, side === "r" ? half : -half, 0, half])) } : {}) };
  });
  /** A socket on `joint` that puts a thing upright, facing ahead, at `place` of the pose `f` of the way through `name`. */
  const upright = (id: string, joint: string, name: string, f: number, place: (at: (name: string, local?: V3) => V3) => V3, role: string) => {
    const clip = clips.find(({ spec }) => spec.name === name)?.clip;
    if (!clip) return;
    const world = worldOf(rig, clip.poses[Math.round(f * (clip.poses.length - 1))]!), at = (joint: string, local: V3 = [0, 0, 0]): V3 => { const p = rotate(world.r[J(joint)]!, local); return [world.p[J(joint)]![0] + p[0], world.p[J(joint)]![1] + p[1], world.p[J(joint)]![2] + p[2]]; };
    const p = place(at), r = world.r[J(joint)]!;
    sockets.push({ id, joint, translation: rotate(qinv(r), sub(p, world.p[J(joint)]!)).map((v) => round(v, 6)) as V3, rotation: qunit(qinv(r)), attachFrame: "grip", accepts: [role] });
  };
  const palms = (at: (name: string, local?: V3) => V3) => lerp(at("hand_l", fist("l")), at("hand_r", fist("r")), .5);
  for (const side of ["l", "r"] as const) {
    // A pail hangs from a fist that hangs: up is back along the arm, ahead is where the thumb points.
    const hand = rest.r[J(`hand_${side}`)]!, back: V3 = [side === "l" ? -1 : 1, 0, 0], up = turnBetween([0, 1, 0], back), ahead = rotate(up, [0, 0, 1]);
    const turn = qmul(turnBetween(ahead, [0, 0, 1]), up);
    sockets.push({ id: `hand_${side}.hang`, joint: `hand_${side}`, translation: fist(side), rotation: qunit(qmul(qinv(hand), turn)), attachFrame: "grip", accepts: ["pail"] });
  }
  upright("chest.load", "spine_03", "Carry", 0, (at) => { const p = palms(at); return [0, p[1] - .075 * big, p[2] + .02 * big]; }, "load");
  upright("hand_l.bowl", "hand_l", "Feed", 0, (at) => { const p = at("hand_l", fist("l")); return [p[0], p[1] + .036 * big, p[2]]; }, "bowl");
  upright("hand_l.map", "hand_l", "Read_Map", 0, (at) => { const p = at("hand_l", fist("l")); return [p[0] - .10 * big, p[1] + .02 * big, p[2] + .01]; }, "map");
  upright("hand_r.camera", "hand_r", "Take_Photo", .5, (at) => { const p = palms(at); return [p[0], p[1], p[2] + .01]; }, "camera");
  upright("pelvis.bag", "pelvis", "Sow", 0, (at) => { const p = at("hand_l", fist("l")); return [p[0], p[1] - .02, p[2]]; }, "bag");
  const aim = clips.find(({ spec }) => spec.name === "Bow_Aim")?.clip;
  if (aim) {
    const world = worldOf(rig, aim.poses[0]!), at = (side: "l" | "r") => { const j = J(`hand_${side}`), p = rotate(world.r[j]!, fist(side)); return [world.p[j]![0] + p[0], world.p[j]![1] + p[1], world.p[j]![2] + p[2]] as V3; };
    sockets.push({ id: "hand_r.arrow", joint: "hand_r", translation: fist("r"), rotation: qunit(qmul(qinv(world.r[J("hand_r")]!), turnBetween([0, 0, 1], sub(at("l"), at("r"))))), attachFrame: "grip", accepts: ["arrow"] });
  }
  return sockets.map((socket) => ({ ...socket, ...(figure.skeleton === "child" ? { scale: [.68, .68, .68] as V3 } : {}), translation: socket.translation.map((v) => round(v, 6)) as V3, rotation: qunit(socket.rotation.map((v) => round(v, 7))) as Q4 }));
}

/** The clip that closes the eyes now and then: the `eyes` joint goes flat. It keys nothing else, so it runs beside every other clip. */
function addBlink(document: Document, rig: Rig) {
  const buffer = document.getRoot().listBuffers()[0]!, node = document.getRoot().listNodes().find((candidate) => candidate.getName() === "eyes")!;
  const blinks = [1.3, 3.55, 3.85], times = [0], open = [1];
  for (const at of blinks) { times.push(at, at + .06, at + .10, at + .18); open.push(1, .07, .07, 1); }
  times.push(5); open.push(1);
  const track = (name: string, at: number[], values: number[]) => {
    const sampler = document.createAnimationSampler().setInput(document.createAccessor().setType("SCALAR").setArray(new Float32Array(at)).setBuffer(buffer)).setOutput(document.createAccessor().setType("VEC3").setArray(new Float32Array(values.flatMap((v) => [1, v, 1]))).setBuffer(buffer)).setInterpolation("LINEAR");
    document.createAnimation(name).addSampler(sampler).addChannel(document.createAnimationChannel().setSampler(sampler).setTargetPath("scale").setTargetNode(node));
  };
  jointIndex(rig, "eyes");
  track("Blink", times, open);
}

/** Shut the eyes of the last animation from `from` on. */
function shutEyes(document: Document, name: string, from: number, seconds: number) {
  const buffer = document.getRoot().listBuffers()[0]!, node = document.getRoot().listNodes().find((candidate) => candidate.getName() === "eyes")!, animation = document.getRoot().listAnimations().find((candidate) => candidate.getName() === name)!;
  const at = [0, from, from + .12, seconds], values = [1, 1, .07, .07];
  const sampler = document.createAnimationSampler().setInput(document.createAccessor().setType("SCALAR").setArray(new Float32Array(at)).setBuffer(buffer)).setOutput(document.createAccessor().setType("VEC3").setArray(new Float32Array(values.flatMap((v) => [1, v, 1]))).setBuffer(buffer)).setInterpolation("LINEAR");
  animation.addSampler(sampler).addChannel(document.createAnimationChannel().setSampler(sampler).setTargetPath("scale").setTargetNode(node));
}

/** The people, the wardrobe, the tools and the clips as documents, before they are packed. */
export async function layToyPeople(root: string, log: (line: string) => void = () => {}) {
  const { laid, recipe, blenderVersion } = await layParts(root, log);
  const bytes = await readFile(path.join(ROOT, TOY_MOTIONS));
  if (bytes.subarray(0, 24).toString("latin1").startsWith("version https://git-lfs")) throw new Error(`${TOY_MOTIONS} is a Git LFS pointer: run git lfs pull --include="assets/authored/**"`);
  if (sha256Bytes(bytes) !== TOY_MOTIONS_SHA256) throw new Error(`${TOY_MOTIONS} is not the file this build was made for`);
  const recorded = await new NodeIO().readBinary(new Uint8Array(bytes)), humanoid = rigOf(recorded), animations = new Map(recorded.getRoot().listAnimations().map((animation) => [animation.getName(), animation]));
  const dense = new Map<string, DenseClip>();
  const motions = readMotions(recorded, humanoid, (name) => { if (!dense.has(name)) dense.set(name, denseClip(humanoid, animations.get(name)!)); return dense.get(name)!; });
  const sources = (recorded.getRoot().getAsset().extras as Json).sources as AnimationCatalogue["sources"];
  const atlas = laid.get("props")!.atlas;

  const figures = {} as Record<ToySkeleton, { figure: ToyFigure; clips: FittedToyClip[]; catalogue: AnimationCatalogue; sockets: HumanoidSocket[] }>;
  const problems: string[] = [];
  for (const skeleton of TOY_SKELETONS) {
    const build = TOY_BUILDS.find((candidate) => TOY_SKELETON_OF[candidate] === skeleton)!, rig = toyRig(laid.get(build)!.observations.joints as ToyJoint[], humanoid), figure = toyFigure(rig, skeleton);
    log(`fit the clips: ${skeleton}`);
    const clips = toyClips(skeleton).map((spec) => fitToyClip(motions, figure, spec, skeleton === "child" && motions.entry(spec.over ?? spec.from).travel ? CHILD_PACE : 1));
    problems.push(...clips.flatMap(toyClipProblems).map((problem) => `${skeleton}: ${problem}`));
    const catalogue = toyCatalogue(figure, clips, sources);
    problems.push(...catalogueProblems(catalogue).map((problem) => `${skeleton}: ${problem}`));
    const sockets = await toySockets(figure, clips), places = new Set([...sockets.map(({ id }) => id), "ground.cart"]), tools = laid.get("props")!.parts;
    for (const { spec } of clips) for (const [socket, item] of Object.entries(spec.holds ?? {})) if (!places.has(socket) || !tools.has(item!)) problems.push(`${skeleton}: ${spec.name} holds ${item} at ${socket}, which the kit does not have`);
    figures[skeleton] = { figure, clips, catalogue, sockets };
  }
  if (problems.length) throw new Error(`a viewer would notice:\n${problems.join("\n")}`);

  const documents: { key: string; variant: string; document: Document; attachments: { name: string; value: unknown }[] }[] = [];
  const people: Json[] = [], rigFor = (build: ToyBuild) => figures[TOY_SKELETON_OF[build]].figure.rig;
  for (const person of TOY_PEOPLE) {
    const counts: number[] = [];
    for (const [level, variant] of TOY_LEVELS.entries()) {
      const document = toyPersonDocument(person, laid.get(person.build)!.parts, rigFor(person.build), atlas, level);
      counts.push(triangles(document));
      if (counts[level]! > TOY_TRIANGLES[level]!) throw new Error(`${person.id} has ${counts[level]} triangles at ${variant}`);
      documents.push({ key: personKey(person.id), variant, document, attachments: [] });
    }
    people.push({ id: person.id, label: person.label, role: person.role, key: personKey(person.id), build: person.build, skeleton: TOY_SKELETON_OF[person.build], ...(person.scale ? { scale: person.scale } : {}), walk: person.walk, idle: person.idle, ...(person.tool ? { tool: person.tool } : {}), parts: toyParts(person), colours: person.colours, triangles: counts });
  }
  for (const build of TOY_BUILDS) for (const [level, suffix] of ["", "-lod1", "-lod2"].entries()) documents.push({ key: WARDROBE_KEY, variant: `${build}${suffix}`, document: toyWardrobeDocument(laid.get(build)!.parts, rigFor(build), atlas, level), attachments: [] });
  for (const [level, variant] of TOY_LEVELS.entries()) documents.push({ key: PROPS_KEY, variant, document: toyPropsDocument(laid.get("props")!.parts, atlas, level), attachments: [] });
  for (const skeleton of TOY_SKELETONS) {
    const { figure, clips, catalogue, sockets } = figures[skeleton];
    const descriptor = { schema: HUMANOID_SOCKETS_SCHEMA, character: `${TOY_RELEASE}.${skeleton}`, unit: "meter", axes: "right-handed-y-up", sockets };
    validateHumanoidSocketDescriptor(descriptor, { joints: figure.rig.names });
    for (const [index, { family }] of catalogue.families.entries()) {
      const document = toySkeletonDocument(figure.rig).setLogger(new Logger(Logger.Verbosity.WARN));
      for (const { spec, clip } of clips) if (spec.family === family) {
        writeClip(document, figure.rig, clip, { tolerance: KEY_TOLERANCE });
        if (spec.shut !== undefined) shutEyes(document, spec.name, spec.shut, (clip.poses.length - 1) / clip.rate);
      }
      if (family === "everyday") addBlink(document, figure.rig);
      await compactClips(document);
      documents.push({ key: toyClipsKey(skeleton), variant: family, document, attachments: index ? [] : [{ name: ANIMATION_CATALOGUE_ATTACHMENT, value: catalogue }, { name: TOY_SOCKETS_ATTACHMENT, value: descriptor }] });
    }
  }
  const descriptor = {
    schema: TOY_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", facing: "+Z", origin: "footprint-ground-center",
    rootMotion: "in place: travel.metresPerSecond of a clip says how fast the consumer moves the figure, times the person's scale",
    slots: TOY_SLOTS, palette: TOY_PALETTE, people,
    skeletons: Object.fromEntries(TOY_SKELETONS.map((skeleton) => [skeleton, { clips: toyClipsKey(skeleton), builds: TOY_BUILDS.filter((build) => TOY_SKELETON_OF[build] === skeleton) }])),
    wardrobe: { key: WARDROBE_KEY, variants: TOY_BUILDS, parts: [...laid.get("man")!.parts.keys()] },
    props: { key: PROPS_KEY, names: Object.fromEntries(Object.entries(laid.get("props")!.observations.triangles as Record<string, number[]>)) },
    lods: { variants: TOY_LEVELS, fromMetres: TOY_LOD_METRES, note: "distances for a figure drawn at its own size with a 60 degree field of view; divide by the scale it is drawn at" },
    recipe,
  };
  documents[0]!.attachments.push({ name: TOY_DESCRIPTOR_ATTACHMENT, value: descriptor });
  for (const { document } of documents) {
    document.setLogger(new Logger(Logger.Verbosity.WARN));
    if (document.getRoot().listMeshes().length) await document.transform(weld());
  }
  return { documents, descriptor, figures, laid, blenderVersion };
}

/** One meshopt GLB per entry beside the tar and the one atlas they share, with the index a browser game picks from. */
async function writeDownloads(root: string, entries: readonly { key: string; variant: string; asset: AssetRef; attachments: { name: string; asset: AssetRef }[] }[], log: (line: string) => void) {
  await MeshoptEncoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder }), out = path.join(root, "downloads"), listed: Json[] = [], sizes = new Map<string, number>();
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  const put = async (file: string, bytes: Uint8Array) => { await writeFile(path.join(out, file), bytes); sizes.set(file, bytes.byteLength); return file; };
  for (const { key, variant, asset, attachments } of entries) {
    const document = (await io.readBinary(new Uint8Array(await resolveAssetObject(root, asset)))).setLogger(new Logger(Logger.Verbosity.WARN)), animations = document.getRoot().listAnimations(), base = `${key}.${variant}`;
    const clips = animations.map((animation) => ({ name: animation.getName(), durationSeconds: round(clipDuration(animation)) })), textures: string[] = [];
    // One grid for the whole file: a grid per mesh would give each of the wardrobe's parts a skin of its own.
    await document.transform(meshopt({ encoder: MeshoptEncoder, level: animations.length ? "high" : "medium", ...(document.getRoot().listMeshes().length ? { quantizationVolume: "scene" as const } : {}) }));
    for (const texture of document.getRoot().listTextures()) {
      const image = texture.getImage()!, file = `tex-${sha256Bytes(image).slice(0, 16)}.ktx2`;
      if (!sizes.has(file)) await put(file, image);
      texture.setURI(file);
      textures.push(file);
    }
    const files = [await put(`${base}.glb`, textures.length ? externalTextures(await io.writeBinary(document), textures) : await io.writeBinary(document))];
    for (const { name, asset: attached } of attachments) files.push(await put(`${base}.${name}.json`, await resolveAssetObject(root, attached)));
    listed.push({ key, variant, files, textures, bytes: [...files, ...textures].reduce((sum, file) => sum + sizes.get(file)!, 0), ...(clips.length ? { animations: clips } : {}) });
  }
  log(`${listed.length} downloads, ${([...sizes.values()].reduce((a, b) => a + b, 0) / 1e6).toFixed(2)} MB`);
  await put(`${TOY_RELEASE}.index.json`, Buffer.from(`${canonicalJson({
    schema: DOWNLOAD_INDEX_SCHEMA, release: TOY_RELEASE,
    decoders: { mesh: "EXT_meshopt_compression and KHR_mesh_quantization (three.js: GLTFLoader.setMeshoptDecoder(MeshoptDecoder))", textures: "KHR_texture_basisu (three.js: GLTFLoader.setKTX2Loader(...)); every GLB names the same file beside it" }, entries: listed,
  } as never)}\n`));
  return { out, listed, sizes };
}

/** `glb` with its images named as files beside it instead of held inside. */
export function externalTextures(glb: Uint8Array, names: readonly string[]): Uint8Array {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength), jsonLength = view.getUint32(12, true), json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength))) as Json, binary = glb.subarray(28 + jsonLength);
  const dropped = new Set<number>(json.images.map((image: Json) => image.bufferView));
  json.images = json.images.map(({ bufferView: _view, ...image }: Json, k: number) => ({ ...image, uri: names[k] }));
  // The other views keep their bytes, moved together; the numbers in the file follow.
  const kept: Json[] = [], place = new Map<number, number>(), chunks: Uint8Array[] = [];
  let end = 0;
  json.bufferViews.forEach((bufferView: Json, k: number) => {
    if (dropped.has(k)) return;
    const packed = bufferView.extensions?.EXT_meshopt_compression as Json | undefined, held = packed && packed.buffer === 0 ? packed : bufferView.buffer === 0 ? bufferView : undefined;
    if (held) {
      const bytes = binary.subarray(held.byteOffset ?? 0, (held.byteOffset ?? 0) + held.byteLength), pad = (4 - (bytes.byteLength % 4)) % 4;
      held.byteOffset = end; chunks.push(bytes, new Uint8Array(pad)); end += bytes.byteLength + pad;
    }
    place.set(k, kept.length); kept.push(bufferView);
  });
  json.bufferViews = kept; json.buffers[0].byteLength = end;
  const move = (value: unknown): void => { if (value && typeof value === "object") for (const [name, inner] of Object.entries(value as Json)) { if (name === "bufferView" && typeof inner === "number") (value as Json).bufferView = place.get(inner)!; else move(inner); } };
  move(json.accessors); move(json.meshes);
  const text = new TextEncoder().encode(JSON.stringify(json)), long = Math.ceil(text.byteLength / 4) * 4, out = new Uint8Array(12 + 8 + long + 8 + end), write = new DataView(out.buffer);
  write.setUint32(0, 0x46546c67, true); write.setUint32(4, 2, true); write.setUint32(8, out.byteLength, true); write.setUint32(12, long, true); write.setUint32(16, 0x4e4f534a, true);
  out.fill(0x20, 20, 20 + long); out.set(text, 20);
  write.setUint32(20 + long, end, true); write.setUint32(24 + long, 0x004e4942, true);
  let at = 28 + long;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.byteLength; }
  return out;
}

export async function buildToyPeople({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir), io = new NodeIO();
  await mkdir(root, { recursive: true });
  useSharedGenerationCache();
  const { documents, descriptor, figures, blenderVersion } = await layToyPeople(root, log);
  const assets: AssetRef[] = [], attachments: { name: string; asset: AssetRef }[][] = [];
  for (const { document, attachments: wanted } of documents) {
    assets.push((await storeAssetObject(root, { bytes: Buffer.from(await io.writeBinary(document)), kind: "scene", mediaType: "model/gltf-binary" })).asset);
    attachments.push(await Promise.all(wanted.map(async ({ name, value }) => ({ name, asset: (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(value as never)}\n`), kind: "descriptor", mediaType: "application/json" })).asset }))));
  }
  log("encode the atlas");
  const delivered = await ktx2Assets(root, TOY_RELEASE, assets);
  const packed = await exportKitBundle(root, { tarName: TOY_TAR_NAME, log, invocation: {
    parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: documents.map(({ key, variant }, k) => ({ key, variant, ...(attachments[k]!.length ? { attachments: attachments[k]!.map(({ name }) => ({ name })) } : {}) })) },
    inputs: { assets: delivered, attachments: attachments.flatMap((list) => list.map(({ asset }) => asset)) },
  } });
  const downloads = await writeDownloads(root, documents.map(({ key, variant }, k) => ({ key, variant, asset: delivered[k]!, attachments: attachments[k]! })), log);
  const lineage: Json = { release: TOY_RELEASE, recipe: { ...descriptor.recipe, blenderVersion }, motions: { path: TOY_MOTIONS, sha256: TOY_MOTIONS_SHA256 }, people: descriptor.people.map(({ id, triangles: count }) => ({ id, triangles: count })),
    clips: Object.fromEntries(TOY_SKELETONS.map((skeleton) => [skeleton, { count: figures[skeleton].clips.length, worstSlideMetres: round(Math.max(...figures[skeleton].clips.map(({ feet }) => feet?.slide ?? 0))) }])) };
  return { ...packed, descriptor: descriptor as unknown as Json, lineage, figures, downloads };
}

if (import.meta.main) await runKitCli("scripts/build-toy-people.ts", "toy-people", buildToyPeople);
