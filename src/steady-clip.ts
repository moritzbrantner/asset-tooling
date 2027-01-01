// The step every recipe's clip goes through before it ships, in the figure releases (scripts/build-ranger-character.ts)
// and in the animation kit (scripts/build-humanoid-animations.ts): fingers that flicker are left out, arms that flip swing
// over (arm-twist.ts) and a loop ends where it begins (docs/humanoid-animations.md#arms).
import { steadyArms } from "./arm-twist.js";
import { closeLoop, loopGap } from "./foot-contacts.js";
import { HUMANOID_ARMS } from "./humanoid-retarget.js";
import { angleBetween, denseChannels, length, sub, type DenseClip, type Q4, type Rig, type V3 } from "./skeletal-clip.js";

const FINGERS = /^(index|middle|ring|pinky|thumb)_/;
/** A finger that turns further than this between two frames flips, in degrees. */
const FLIP_DEGREES = 40;
/** How far apart a shipped loop's ends may be. */
export const LOOP_LIMIT = { degrees: 0.5, metres: 2e-3 } as const;

/** A recipe's fingers that flip there and back for more than a few frames: two hands were keyed on top of each other. */
const flickers = (rig: Rig, clip: DenseClip) => [...clip.turns].some((joint) => {
  if (!FINGERS.test(rig.names[joint]!)) return false;
  const flips = clip.poses.map((pose, k) => k > 0 && angleBetween(clip.poses[k - 1]!.r[joint]!, pose.r[joint]!) > FLIP_DEGREES);
  return flips.filter((flip, k) => flip && flips[k - 1]).length > 6;
});

export type SteadyOptions = {
  loop: boolean;
  /** A strike: its arms are left alone, as they turn that fast on purpose and the weapon has to keep its path. */
  strike?: boolean;
};

export function steadyClip(rig: Rig, raw: DenseClip, { loop, strike = false }: SteadyOptions): DenseClip {
  const still = flickers(rig, raw) ? { ...raw, turns: new Set([...raw.turns].filter((joint) => !FINGERS.test(rig.names[joint]!))) } : raw, clip = strike ? still : steadyArms(rig, still, HUMANOID_ARMS, { loop });
  const gap = loopGap(clip);
  return loop && (gap.degrees > 0.2 || gap.metres > 1e-3) ? closeLoop(clip) : clip;
}

/** Throws where a loop's ends are further apart than `LOOP_LIMIT`. */
export function assertLoopCloses(clip: DenseClip): void {
  const gap = loopGap(clip);
  if (gap.degrees > LOOP_LIMIT.degrees || gap.metres > LOOP_LIMIT.metres) throw new Error(`${clip.name} does not close: ${gap.degrees.toFixed(2)} degrees, ${(gap.metres * 1000).toFixed(1)} mm`);
}

type RigDocument = { jointNames: string[]; nodes: { parent?: number | null; rotation: number[]; translation: number[] }[] };
type Channel = { kind: string; node: number; keyframes: { time: number; value: number[] }[] };

/**
 * `steadyClip` on a clip document of the asset operations (channels by the rig document's node index), at `rate` keys a
 * second. A channel the step leaves as it was keeps its keys.
 */
export function steadyAnimationDocument<T extends { channels: Channel[] }>(name: string, document: T, { jointNames, nodes }: RigDocument, { rate, ...options }: SteadyOptions & { rate: number }): T {
  const rig: Rig = {
    names: jointNames, parent: nodes.map(({ parent }) => parent ?? -1), index: new Map(jointNames.map((joint, k) => [joint, k])),
    translation: nodes.map(({ translation }) => translation as V3), rotation: nodes.map(({ rotation }) => rotation as Q4),
  };
  if (rig.parent.some((parent, k) => parent >= k)) throw new Error("the rig document lists a joint before its parent");
  const keyed = document.channels.flatMap(({ kind, node, keyframes }) => (kind === "rotation" || kind === "translation"
    ? [{ joint: node, kind, times: keyframes.map(({ time }) => time), values: keyframes.map(({ value }) => value), step: false } as const] : []));
  const start = Math.min(...keyed.map(({ times }) => times[0]!)), seconds = Math.max(...keyed.map(({ times }) => times.at(-1)!)) - start;
  if (!(seconds > 0)) return document;
  // Whole frames, a little shorter or longer than asked, so the clip keeps its length.
  const frames = Math.max(1, Math.round(seconds * rate)), raw = denseChannels(rig, name, keyed, frames / seconds), clip = steadyClip(rig, raw, options);
  const arms = new Set(HUMANOID_ARMS.flatMap(({ upper, lower, hand }) => [upper, lower, hand]).map((joint) => rig.index.get(joint)!));
  const values = (of: DenseClip, { kind, node }: Channel) => of.poses.map((pose) => (kind === "rotation" ? pose.r[node]! : pose.t[node]!));
  // Neighbouring turns on one hemisphere, so each segment goes the short way round.
  const keys = (of: readonly (readonly number[])[], kind: string) => {
    let sign = 1;
    return of.map((value, k) => {
      if (kind === "rotation" && k > 0 && value.reduce((sum, v, i) => sum + v * of[k - 1]![i]!, 0) < 0) sign = -sign;
      return { time: start + k * seconds / frames, value: value.map((v) => sign * v) };
    });
  };
  const channels = document.channels.flatMap((channel): Channel[] => {
    if (channel.kind !== "rotation" && channel.kind !== "translation") return [channel];
    if (channel.kind === "rotation" && !clip.turns.has(channel.node)) return [];
    const before = values(raw, channel), after = values(clip, channel);
    // The joints of an arm are keyed together: the joint limits solve a limb per key.
    const moved = channel.kind === "rotation" ? arms.has(channel.node) || after.some((q, k) => angleBetween(before[k]!, q) > 1e-2) : after.some((v, k) => length(sub(before[k]!, v)) > 1e-6);
    return [moved ? { ...channel, keyframes: keys(after, channel.kind) } : channel];
  });
  const has = new Set(channels.filter(({ kind }) => kind === "rotation").map(({ node }) => node));
  for (const joint of clip.turns) if (!has.has(joint)) channels.push({ kind: "rotation", node: joint, keyframes: keys(clip.poses.map((pose) => pose.r[joint]!), "rotation") });
  const order = ["translation", "rotation", "scale"];
  return { ...document, channels: channels.sort((a, b) => a.node - b.node || order.indexOf(a.kind) - order.indexOf(b.kind)) };
}
