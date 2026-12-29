// What the animal animation kit promises about its clips (docs/animal-animations.md), measured on the finished GLB and not
// taken from the recipe that made it: a planted foot stays on its place on the ground, the stated speed is the one the
// planted feet have, a loop closes, no leg bends the wrong way and nothing sinks into the ground. A clip that breaks a promise
// fails the build. The same measurements fill the catalogue the kit ships (`animation-catalogue-v1`, src/animation-catalogue.ts).
import type { Animation, Document, Node } from "@gltf-transform/core";
import { sampleClip, skinnedPositions, worldMatrices, type Mat4 } from "../scripts/skinned-lod.js";
import { ANIMATION_CATALOGUE_SCHEMA, catalogueProblems, type AnimationCatalogue, type CatalogueClip, type Span } from "./animation-catalogue.js";

/** One row of the root's way through a clip: seconds, metres ahead, metres to the left, degrees to the left and, off the ground, metres up. */
export type RootRow = [number, number, number, number, number?];
/** What the recipe says about a clip (adapters/blender/animal_clips.py). */
export type AnimalClipFacts = {
  family: string; loop: boolean; seconds: number; speed?: number; stride?: number; turnRate?: number; turnDegrees?: number; root?: RootRow[];
  contacts: Record<string, Span[]>; events?: { name: string; seconds: number; foot?: string }[]; entry?: string[]; exit?: string[];
  layer?: "additive"; joints?: string[]; gait?: string;
  /** A clip the animal came with: catalogued as it is, not measured. */
  given?: true; sunk: number; short: number;
};
export type AnimalObservations = {
  animal: string; profile: string; height: number; massKg?: number; hipHeight: number; joints: string[]; parents: Record<string, string | null>;
  /** Each foot's toe on the ground at rest, in the file's axes. */
  feet: Record<string, [number, number, number]>;
  /** Which way each leg's middle joint points: 1 ahead, -1 back. */
  bends: Record<string, 1 | -1>;
  /** The joints of each leg where they are not the profile's own Shoulder, Leg, Shin and Paw: Zoo's rigid legs have a hip and a knee. */
  legJoints?: Record<string, { hip: string; upper: string; middle: string; foot: string }>;
  /** Where the head points in the file; "+Z" unless said. */
  facing?: "+X";
  sockets?: Record<string, [number, number, number]>; clips: Record<string, AnimalClipFacts>; triangles: number;
};
/** The shared catalogue's clip with what only this kit has: the root's way through a clip that is not steady, the joints of a layer. */
export type AnimalCatalogueClip = CatalogueClip & { root?: RootRow[]; turnDegreesPerSecond?: number; joints?: string[]; additive?: true };
/** Zoo's rigid animals face +X in their files, which the shared schema does not know. */
export type AnimalCatalogue = Omit<AnimationCatalogue, "facing" | "clips"> & { facing: "+Z" | "+X"; clips: AnimalCatalogueClip[] };

/** What a viewer would not notice. Distances grow with the animal: a cow's hoof may be off by more than a cat's paw. */
export const ANIMAL_LIMITS = {
  slideMetres: (hip: number) => 0.003 + 0.004 * hip, liftMetres: (hip: number) => 0.003 + 0.004 * hip,
  sinkMetres: (hip: number) => 0.006 + 0.022 * hip, speedShare: 0.02, seamDegrees: 0.75, seamMetres: 0.002, wrongBendDegrees: 4,
} as const;
const LYING = new Set(["sit", "care", "lie", "rest", "sleep", "rise", "death", "brood"]);
const SAMPLES_PER_SECOND = 120;

type V3 = [number, number, number];
const point = (m: Mat4, p: readonly number[]): V3 => [0, 1, 2].map((k) => m[k]! * p[0]! + m[4 + k]! * p[1]! + m[8 + k]! * p[2]! + m[12 + k]!) as V3;
const origin = (m: Mat4): V3 => [m[12]!, m[13]!, m[14]!];
const inverseRigid = (m: Mat4, p: readonly number[]): V3 => {
  const d = [p[0]! - m[12]!, p[1]! - m[13]!, p[2]! - m[14]!];
  return [0, 1, 2].map((k) => m[k * 4]! * d[0]! + m[k * 4 + 1]! * d[1]! + m[k * 4 + 2]! * d[2]!) as V3;
};

/** Where the root stands on the ground at `t`: metres to the left and ahead, and the turn to the left in radians. */
export function rootAt(clip: Pick<AnimalClipFacts, "speed" | "turnRate" | "root">, t: number): { x: number; z: number; yaw: number; up?: number } {
  if (clip.root) {
    const rows = clip.root;
    let i = 0;
    while (i < rows.length - 2 && rows[i + 1]![0] <= t) i += 1;
    const [a, b] = [rows[i]!, rows[i + 1]!], u = Math.max(0, Math.min(1, (t - a[0]) / (b[0] - a[0])));
    const at = (k: 1 | 2 | 3) => a[k] + (b[k] - a[k]) * u;
    return { z: at(1), x: at(2), yaw: at(3) * Math.PI / 180, ...(a[4] === undefined ? {} : { up: a[4] + ((b[4] ?? 0) - a[4]) * u }) };
  }
  const speed = clip.speed ?? 0, rate = (clip.turnRate ?? 0) * Math.PI / 180;
  return rate ? { z: speed / rate * Math.sin(rate * t), x: speed / rate * (1 - Math.cos(rate * t)), yaw: rate * t } : { z: speed * t, x: 0, yaw: 0 };
}

const onGround = (root: ReturnType<typeof rootAt>, p: V3): V3 => {
  const c = Math.cos(root.yaw), s = Math.sin(root.yaw);
  return [root.x + p[0] * c + p[2] * s, p[1] + (root.up ?? 0), root.z - p[0] * s + p[2] * c];
};

export type ClipMeasure = { slideMetres: number; liftMetres: number; sinkMetres: number; speed: number | null; seamDegrees: number; seamMetres: number; leastBendDegrees: number; problems: string[] };

/** Measure one animal's clips on its document. */
export function measureAnimal(document: Document, facts: AnimalObservations): Record<string, ClipMeasure> {
  const nodes = new Map(document.getRoot().listNodes().map((node) => [node.getName(), node]));
  const joint = (name: string): Node => { const node = nodes.get(name); if (!node) throw new Error(`${facts.animal} has no joint ${name}`); return node; };
  const rest = worldMatrices(document);
  const legs = Object.keys(facts.feet);
  const parts = (leg: string) => facts.legJoints?.[leg] ?? { hip: `Shoulder${leg}`, upper: `Leg${leg}`, middle: `Shin${leg}`, foot: `Paw${leg}` };
  // Everything below is said in the kit's frame: ahead +Z, the left +X.
  const ahead = ([x, y, z]: V3): V3 => facts.facing === "+X" ? [-z, y, x] : [x, y, z];
  const left = facts.facing === "+X" ? [0, 0, -1] : [1, 0, 0];
  const toe = Object.fromEntries(legs.map((leg) => [leg, inverseRigid(rest.get(joint(parts(leg).foot))!, facts.feet[leg]!)]));
  const shoes = Object.fromEntries(legs.map((leg) => [leg, facts.legJoints ? lowVertices(joint(parts(leg).foot)) : undefined]));
  // The leg's own sideways axis, to tell ahead from back however the leg is turned.
  const aside = Object.fromEntries(legs.map((leg) => { const m = rest.get(joint(parts(leg).hip))!; const o = origin(m); return [leg, inverseRigid(m, [o[0] + left[0]!, o[1] + left[1]!, o[2] + left[2]!])]; }));
  const hip = facts.hipHeight, skins = document.getRoot().listNodes().filter((node) => node.getMesh() && node.getSkin());
  const animations = new Map(document.getRoot().listAnimations().map((animation) => [animation.getName(), animation]));
  const out: Record<string, ClipMeasure> = {};
  for (const [name, clip] of Object.entries(facts.clips)) {
    const animation = animations.get(name);
    if (!animation) throw new Error(`${facts.animal} has no clip ${name}`);
    const problems: string[] = [], say = (what: string) => problems.push(`${facts.animal} ${name}: ${what}`);
    const length = clipLength(animation);
    if (Math.abs(length - clip.seconds) > 1.5 / 60) say(`lasts ${length.toFixed(3)} s and says ${clip.seconds.toFixed(3)} s`);
    if (clip.layer || clip.given) {
      out[name] = { slideMetres: 0, liftMetres: 0, sinkMetres: 0, speed: null, seamDegrees: 0, seamMetres: 0, leastBendDegrees: 0, problems };
      continue;
    }
    const count = Math.round(clip.seconds * SAMPLES_PER_SECOND);
    const frames = Array.from({ length: count + 1 }, (_, i) => {
      const t = i * clip.seconds / count, world = worldMatrices(document, sampleClip(animation, t));
      return { t, world, toes: Object.fromEntries(legs.map((leg) => [leg, ahead(point(world.get(joint(parts(leg).foot))!, toe[leg]!))])) };
    });
    let slide = 0, lift = 0, slid = "", travelled = 0, stood = 0;
    const quick = (from: number, to: number) => to - from < 0.2 ? 0.5 : 1; // a gallop's contact is over in a few frames: half as strict
    for (const leg of legs) for (const [from, to] of clip.contacts[leg] ?? []) {
      const inside = frames.filter(({ t }) => t >= from - 1e-6 && t <= to + 1e-6);
      if (inside.length < 2) continue;
      const places = inside.map(({ t, toes }) => onGround(rootAt(clip, t), toes[leg]!));
      const middle = places.reduce((sum, p) => [sum[0] + p[0] / places.length, 0, sum[2] + p[2] / places.length] as V3, [0, 0, 0] as V3);
      places.forEach((p, i) => {
        const off = Math.hypot(p[0] - middle[0], p[2] - middle[2]);
        if (off * quick(from, to) > slide) { slide = off * quick(from, to); slid = `${leg} at ${inside[i]!.t.toFixed(2)} s`; }
        // A rigid leg has no ankle: its wide foot rolls over its edge, so its lowest point is what stands on the ground.
        const height = shoes[leg] ? Math.min(...shoes[leg]!.map((v) => point(inside[i]!.world.get(joint(parts(leg).foot))!, v)[1])) : p[1];
        lift = Math.max(lift, Math.abs(height) * quick(from, to));
      });
      if (clip.speed !== undefined && !clip.turnRate) { travelled += inside[0]!.toes[leg]![2] - inside.at(-1)!.toes[leg]![2]; stood += inside.at(-1)!.t - inside[0]!.t; }
    }
    const speed = clip.speed !== undefined && !clip.turnRate && stood ? travelled / stood : null; // in the air no foot says
    if (slide > ANIMAL_LIMITS.slideMetres(hip)) say(`a planted foot slides ${(slide * 1000).toFixed(1)} mm (${slid})`);
    if (lift > ANIMAL_LIMITS.liftMetres(hip)) say(`a planted foot is ${(lift * 1000).toFixed(1)} mm off the ground`);
    if (speed !== null && Math.abs(speed - clip.speed!) > Math.max(0.005, ANIMAL_LIMITS.speedShare * Math.abs(clip.speed!))) say(`says ${clip.speed} m/s, its feet say ${speed.toFixed(3)}`);
    let seam = 0, step = 0;
    if (clip.loop) {
      const [first, last] = [sampleClip(animation, 0), sampleClip(animation, clip.seconds)];
      for (const [key, pose] of first) {
        const other = last.get(key)!;
        if (pose.r) seam = Math.max(seam, 2 * Math.acos(Math.min(1, Math.abs([0, 1, 2, 3].reduce((sum, k) => sum + (pose.r as number[])[k]! * (other.r as number[])[k]!, 0)))) * 180 / Math.PI);
        if (pose.t) step = Math.max(step, Math.hypot(...[0, 1, 2].map((k) => (pose.t as number[])[k]! - (other.t as number[])[k]!)));
      }
      if (seam > ANIMAL_LIMITS.seamDegrees || step > ANIMAL_LIMITS.seamMetres) say(`does not close: ${seam.toFixed(2)} degrees, ${(step * 1000).toFixed(1)} mm`);
    }
    // Which way the middle joint of each leg bends, about the leg's own sideways axis.
    let least = 180, bent = "";
    for (const { t, world } of frames) for (const leg of legs) {
      const at = parts(leg), [upper, middle] = [at.upper, at.middle].map((key) => origin(world.get(joint(key))!));
      const lower = at.foot === at.middle ? point(world.get(joint(at.foot))!, toe[leg]!) : origin(world.get(joint(at.foot))!);
      const a = sub(middle!, upper!), b = sub(lower!, middle!), across = cross(a, b), m = world.get(joint(at.hip))!;
      const axis = sub(point(m, aside[leg]!), origin(m));
      // The knee ahead of the leg turns the lower half back: a positive turn about the axis to the left.
      const angle = Math.atan2(dot(across, axis), dot(a, b)) * 180 / Math.PI * facts.bends[leg]!;
      if (angle < least) { least = angle; bent = `${leg} at ${t.toFixed(2)} s`; }
    }
    if (least < -ANIMAL_LIMITS.wrongBendDegrees) say(`a leg bends the wrong way by ${(-least).toFixed(1)} degrees (${bent})`);
    let sink = 0;
    const airborne = clip.family === "fly" || clip.family === "perch"; // wings and tail may hang below the ground of a clip that is not on it
    for (let i = 0; i < 24 && !airborne; i += 1) {
      const { world } = frames[Math.round(i * count / 24)]!;
      for (const node of skins) for (const primitive of node.getMesh()!.listPrimitives()) {
        const positions = skinnedPositions(node, primitive, world);
        for (let v = 1; v < positions.length; v += 3) sink = Math.max(sink, -positions[v]!);
      }
    }
    const lying = LYING.has(clip.family) ? 3 : 1; // a lying body presses into the grass, and an udder with it
    if (sink > lying * ANIMAL_LIMITS.sinkMetres(hip)) say(`sinks ${(sink * 1000).toFixed(0)} mm into the ground`);
    out[name] = { slideMetres: slide, liftMetres: lift, sinkMetres: sink, speed, seamDegrees: seam, seamMetres: step, leastBendDegrees: least, problems };
  }
  return out;
}

/** The lower half of a rigid foot's vertices, in its own frame. */
function lowVertices(node: Node): V3[] {
  const all = (node.getMesh()?.listPrimitives() ?? []).flatMap((primitive) => { const p = primitive.getAttribute("POSITION")!; return Array.from({ length: p.getCount() }, (_, i) => p.getElement(i, [0, 0, 0]) as V3); });
  const low = Math.min(...all.map((v) => v[1])), high = Math.max(...all.map((v) => v[1]));
  return all.filter((v) => v[1] < low + 0.5 * (high - low));
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const round = (v: number, digits = 4) => { const r = Number(v.toFixed(digits)); return r === 0 ? 0 : r; };
export const clipLength = (animation: Animation) => Math.max(...animation.listSamplers().map((sampler) => sampler.getInput()!.getMax([])[0]!));

/** What each family is for, in the order the catalogue lists them. */
export const ANIMAL_FAMILIES: Record<string, { label: string; tags: string[] }> = {
  idle: { label: "Standing", tags: ["stand", "idle", "breathe"] }, look: { label: "Looking around", tags: ["stand", "look", "alert"] },
  walk: { label: "Walking", tags: ["move", "walk"] }, pace: { label: "Pacing", tags: ["move", "pace"] }, trot: { label: "Trotting", tags: ["move", "trot"] }, canter: { label: "Cantering", tags: ["move", "canter", "run"] },
  gallop: { label: "Galloping", tags: ["move", "gallop", "run"] }, run: { label: "Running", tags: ["move", "run"] }, "walk-back": { label: "Stepping back", tags: ["move", "back"] },
  start: { label: "Setting off", tags: ["move", "start"] }, stop: { label: "Coming to a stand", tags: ["move", "stop"] }, turn: { label: "Turning on the spot", tags: ["turn"] },
  eat: { label: "Eating", tags: ["eat", "graze", "peck"] }, drink: { label: "Drinking", tags: ["drink", "water"] }, sniff: { label: "Nosing about", tags: ["sniff", "search"] },
  sit: { label: "Sitting", tags: ["sit"] }, lie: { label: "Lying down", tags: ["lie", "down"] }, rest: { label: "Resting", tags: ["lie", "rest"] }, sleep: { label: "Sleeping", tags: ["sleep"] },
  rise: { label: "Getting up", tags: ["rise", "up"] }, brood: { label: "Brooding", tags: ["sit", "nest", "brood"] }, perch: { label: "Perching", tags: ["perch"] }, fly: { label: "Flying", tags: ["fly"] },
  care: { label: "Grooming", tags: ["groom", "shake", "scratch"] }, petted: { label: "Being petted", tags: ["pet", "friendly"] }, play: { label: "Playing", tags: ["play"] }, call: { label: "Calling", tags: ["call", "voice"] },
  startle: { label: "Alarm", tags: ["alarm", "startle"] }, jump: { label: "Jumping", tags: ["jump", "leap"] }, attack: { label: "Attacking", tags: ["attack", "strike"] },
  hit: { label: "Being hit", tags: ["hit", "hurt"] }, death: { label: "Dying", tags: ["death"] }, layer: { label: "Layers", tags: ["layer", "add"] },
};
/** The gaits a speed slider runs through, slowest first. */
const GAIT_ORDER = ["Walk", "Trot", "Canter", "Gallop", "Run", "walk", "trot", "gallop"];

/** The catalogue one animal ships, from its facts and what was measured. */
export function animalCatalogue({ entry, facts, measured, sources, kit }: {
  /** The bundle entry, `key/variant`. */
  entry: string; facts: AnimalObservations; measured: Record<string, ClipMeasure>; kit: string; sources: AnimationCatalogue["sources"];
}): AnimalCatalogue {
  const source = Object.keys(sources)[0]!;
  const clips = Object.entries(facts.clips).map(([name, clip]): AnimalCatalogueClip => {
    const seconds = round(clip.seconds), measure = measured[name]!, family = ANIMAL_FAMILIES[clip.family];
    if (!family) throw new Error(`${facts.animal} ${name}: the family ${clip.family} has no label`);
    return {
      name, family: clip.family, tags: family.tags, seconds, loop: clip.loop, layer: clip.layer ? "part" : "full",
      ...(clip.layer ? { from: commonParent(facts, clip.joints!), joints: clip.joints, additive: true as const } : {}),
      ...(clip.speed === undefined ? {} : { travel: { metresPerSecond: round(Math.abs(clip.speed)), direction: [0, Math.sign(clip.speed)] as [number, number], metresPerLoop: round(Math.abs(clip.speed) * clip.seconds) } }),
      ...(clip.turnRate ? { turnDegreesPerSecond: round(clip.turnRate, 3) } : {}),
      ...(clip.root ? { root: clip.root, removedTravel: [clip.root.at(-1)![2], clip.root.at(-1)![4] ?? 0, clip.root.at(-1)![1]] as [number, number, number] } : {}),
      ...(clip.layer || clip.given ? {} : { contacts: Object.fromEntries(Object.entries(clip.contacts).map(([leg, spans]) => [leg, clip.loop ? overSeam(spans, seconds) : spans.map(([a, b]): Span => [a, Math.min(b, seconds)])])),
        footSlideMetres: round(measure.slideMetres) }),
      ...(clip.events?.length ? { events: clip.events.map((event) => ({ at: round(event.seconds), type: event.name, ...(event.foot ? { joint: facts.legJoints?.[event.foot]?.foot ?? `Paw${event.foot}` } : {}) })).sort((a, b) => a.at - b.at) } : {}),
      ...(clip.entry ? { after: clip.entry } : {}), ...(clip.exit ? { before: clip.exit } : {}), source,
    };
  });
  const families = [...new Set(clips.map((clip) => clip.family))].sort((a, b) => Object.keys(ANIMAL_FAMILIES).indexOf(a) - Object.keys(ANIMAL_FAMILIES).indexOf(b));
  const paces = GAIT_ORDER.flatMap((name) => clips.filter((clip) => clip.name === name && clip.travel));
  const phases = gaitPhases(paces.map(({ name }) => Object.fromEntries((facts.clips[name]!.events ?? []).flatMap(({ name: type, foot, seconds }) => (type === "footfall" && foot ? [[foot, seconds / facts.clips[name]!.seconds]] : [])))));
  const gaits = paces.map((clip, k) => ({ name: clip.name, metresPerSecond: clip.travel!.metresPerSecond, phaseSeconds: round(phases[k]! * clip.seconds) }));
  const catalogue: AnimalCatalogue = {
    schema: ANIMATION_CATALOGUE_SCHEMA, kit, units: "metre", up: "+Y", facing: facts.facing ?? "+Z", framesPerSecond: 60,
    skeleton: { joints: facts.joints, root: facts.joints[0]!, body: facts.joints[0]!, feet: Object.fromEntries(Object.keys(facts.feet).map((leg) => [leg, [facts.legJoints?.[leg]?.foot ?? `Paw${leg}`]])) },
    families: families.map((family) => ({ family, label: ANIMAL_FAMILIES[family]!.label, clips: clips.filter((clip) => clip.family === family).length, entries: { [facts.animal]: entry } })),
    gaits: gaits.length ? [{ id: "forward", direction: [0, 1], clips: gaits }] : [], sources, clips,
  };
  const problems = catalogueProblems(catalogue as AnimationCatalogue);
  if (problems.length) throw new Error(`the catalogue of ${facts.animal} contradicts itself:\n${problems.join("\n")}`);
  return catalogue;
}

/** Where in its loop each gait stands when the first is at its beginning, as shares of the loop, from the share at which each foot comes
 * down: every gait is turned until its feet land as close as they can to those of the one before it. A trot blended into a canter
 * would otherwise swing a hind leg against itself, since each table starts its stride with another foot. */
export function gaitPhases(footfalls: readonly Record<string, number>[]): number[] {
  const turn = 2 * Math.PI, out: number[] = [];
  for (const [k, now] of footfalls.entries()) {
    const before = footfalls[k - 1];
    if (!before) { out.push(0); continue; }
    let x = 0, y = 0;
    for (const [foot, at] of Object.entries(now)) if (before[foot] !== undefined) { const apart = turn * (at - before[foot] + out[k - 1]!); x += Math.cos(apart); y += Math.sin(apart); }
    const share = Math.hypot(x, y) < 1e-6 ? 0 : Math.atan2(y, x) / turn;
    out.push(Math.abs(share) < 1e-3 ? 0 : (share + 1) % 1);
  }
  return out;
}

/** The joint a layer hangs from: its first joint where one holds the rest, the parent they share otherwise. */
function commonParent(facts: AnimalObservations, joints: readonly string[]) {
  const parent = facts.parents[joints[0]!];
  return joints.length > 1 && facts.parents[joints[1]!] === parent && parent ? parent : joints[0]!;
}

/** A loop's contacts with the two halves of one that runs over the seam joined into a span past the end. */
export function overSeam(spans: readonly Span[], seconds: number): Span[] {
  const out = spans.map(([a, b]): Span => [a, Math.min(b, seconds)]);
  const first = out[0], last = out.at(-1);
  if (first && last && first !== last && first[0] <= 1e-3 && last[1] >= seconds - 1e-3) return [...out.slice(1, -1), [last[0], round(seconds + first[1])]];
  return out;
}

