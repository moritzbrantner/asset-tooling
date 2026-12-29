// The catalogue an animation kit ships beside its clips (`animation-catalogue-v1`, docs/humanoid-animations.md#the-catalogue):
// what each clip is for, how it moves over the ground and when its feet and hands do something. The humanoid and the animal
// kit share it, so nothing here names a humanoid; what only one kind of figure has goes into `anchors` or `props`.

export const ANIMATION_CATALOGUE_SCHEMA = "animation-catalogue-v1";
/** The bundle attachment that holds it. */
export const ANIMATION_CATALOGUE_ATTACHMENT = "animation-catalogue";

/** A stretch of time in seconds. In a loop it may run past the clip's length, over the seam. */
export type Span = [number, number];
export type CatalogueEvent = { at: number; type: string; joint?: string };
export type CatalogueClip = {
  name: string;
  /** The download that holds it. */
  family: string;
  /** Words to find it by. */
  tags: string[];
  seconds: number;
  loop: boolean;
  /** `full` moves the whole figure; `part` keys only `from` and what hangs from it, over whatever the rest is doing. */
  layer: "full" | "part"; from?: string;
  /** How the figure goes over the ground: measured from its planted feet, never typed in. Absent for a clip that stays put. */
  travel?: { metresPerSecond: number; direction: [number, number]; metresPerLoop: number };
  /** A clip made in place that stands for a way gone (a start, a dodge, a climb): the whole way in metres. */
  removedTravel?: [number, number, number];
  /** The same way frame by frame, metres gone since the start, for a game that moves the figure along with a start or a stop. */
  removedPath?: number[];
  /** Per foot, the spans it stands planted. */
  contacts?: Record<string, Span[]>;
  /** The furthest a planted foot moves over the ground, in metres. */
  footSlideMetres?: number;
  /** What happens when: `footfall`, `strike`, `release`, `swap` and the like. Sorted by time. */
  events?: CatalogueEvent[];
  /** Clips this one follows on from and leads to without a visible blend. */
  after?: string[]; before?: string[];
  /** The gait it runs into at its end, or out of at its start, and where in that gait, in seconds. */
  joins?: { from?: { clip: string; at: number }; to?: { clip: string; at: number } };
  /** Measures the surroundings must have (a seat's height, a rung's spacing), in metres unless the name says otherwise. */
  anchors?: Record<string, unknown>;
  /** What is held or worked with, and the socket it sits on. */
  props?: Record<string, unknown>[];
  /** Where the motion comes from. */
  source: string;
};
export type AnimationCatalogue = {
  schema: typeof ANIMATION_CATALOGUE_SCHEMA; kit: string;
  units: "metre"; up: "+Y"; facing: "+Z"; framesPerSecond: number;
  skeleton: { joints: string[]; root: string; body: string; feet: Record<string, string[]> };
  /** Each family's clips are one bundle entry per figure: `key/variant`. */
  families: { family: string; label: string; clips: number; entries: Record<string, string> }[];
  /** Loops to blend by speed, slowest first. They share a phase: the first foot's footfall. */
  gaits: { id: string; direction: [number, number]; clips: { name: string; metresPerSecond: number; phaseSeconds: number }[] }[];
  sources: Record<string, { title: string; licence: string; url: string }>;
  clips: CatalogueClip[];
};

/** Every way `catalogue` contradicts itself. */
export function catalogueProblems(catalogue: AnimationCatalogue): string[] {
  const problems: string[] = [], names = new Set<string>(), families = new Map(catalogue.families.map((family) => [family.family, family]));
  if (catalogue.schema !== ANIMATION_CATALOGUE_SCHEMA) problems.push(`schema is ${catalogue.schema}`);
  const joints = new Set(catalogue.skeleton.joints);
  for (const clip of catalogue.clips) {
    const say = (what: string) => problems.push(`${clip.name}: ${what}`);
    if (names.has(clip.name)) say("is listed twice");
    names.add(clip.name);
    if (!families.has(clip.family)) say(`has the unknown family ${clip.family}`);
    if (!(clip.seconds > 0)) say("has no length");
    if (!clip.tags.length) say("has no tags");
    if (!catalogue.sources[clip.source]) say(`has the unknown source ${clip.source}`);
    if (clip.layer === "part" ? !clip.from || !joints.has(clip.from) : clip.from !== undefined) say("says the wrong joint it starts from");
    for (const [foot, spans] of Object.entries(clip.contacts ?? {})) for (const [from, to] of spans) {
      if (!(from >= 0 && to > from && from <= clip.seconds && to <= clip.seconds * (clip.loop ? 2 : 1) + 1e-3)) say(`has an impossible contact of ${foot}: ${from} to ${to}`);
    }
    let last = 0;
    for (const { at } of clip.events ?? []) { if (at < last || at > clip.seconds + 1e-3) say(`has an event at ${at} out of order or out of the clip`); last = at; }
    if (clip.travel) {
      if (!clip.loop) say("travels but is no loop");
      if (Math.abs(Math.hypot(...clip.travel.direction) - 1) > 1e-3) say("travels in no direction");
      if (Math.abs(clip.travel.metresPerSecond * clip.seconds - clip.travel.metresPerLoop) > 0.01) say("covers another way than its speed says");
    }
  }
  for (const clip of catalogue.clips) for (const other of [...clip.after ?? [], ...clip.before ?? [], ...Object.values(clip.joins ?? {}).map((join) => join.clip)]) if (!names.has(other)) problems.push(`${clip.name}: names ${other}, which is no clip`);
  for (const family of catalogue.families) {
    const count = catalogue.clips.filter((clip) => clip.family === family.family).length;
    if (count !== family.clips || !count) problems.push(`family ${family.family} says ${family.clips} clips and has ${count}`);
  }
  for (const gait of catalogue.gaits) {
    let last = -1;
    for (const { name, metresPerSecond } of gait.clips) {
      if (!names.has(name)) problems.push(`gait ${gait.id} names ${name}, which is no clip`);
      if (metresPerSecond <= last) problems.push(`gait ${gait.id} is not in order of speed at ${name}`);
      last = metresPerSecond;
    }
  }
  return problems;
}
