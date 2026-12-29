// Recorded motion for the animation kit's everyday clips (docs/humanoid-animations.md#recorded-motion): a take read off a
// small made-up BVH file, turned to the front, closed into a loop, mirrored, and with a hand brought to a bar.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { EVERYDAY_CLIPS, STANDING_CLIP } from "../src/everyday-clips.js";
import { loopGap, measureFeet } from "../src/foot-contacts.js";
import { catalogueClip, familyOf } from "../src/humanoid-animation-kit.js";
import { HUMANOID_LEGS } from "../src/humanoid-retarget.js";
import { compose, through, type Composer } from "../src/motion-composer.js";
import { bestLoop, heading, mirrored, readTake, takeOn } from "../src/motion-capture.js";
import { MOTION_TAKES, motionsOf, takesOf } from "../src/motion-takes.js";
import { angleBetween, length, rotate, sub, worldOf, type Q4, type Rig, type V3 } from "../src/skeletal-clip.js";

const UNIT = 0.0254 / 0.45, STRIDE = 1.0, FRAMES = 361;
/** Somebody who walks sideways out of the picture (towards +X, facing it) at 1 m/s, three strides, at 120 frames a second. */
function bvh(): string {
  const u = (metres: number) => (metres / UNIT).toFixed(5);
  const leg = (side: string, x: number) => `JOINT ${side}UpLeg\n{\nOFFSET ${u(x)} 0 0\nCHANNELS 3 Zrotation Yrotation Xrotation\nJOINT ${side}Leg\n{\nOFFSET 0 ${u(-0.42)} 0\nCHANNELS 3 Zrotation Yrotation Xrotation\nJOINT ${side}Foot\n{\nOFFSET 0 ${u(-0.42)} 0\nCHANNELS 3 Zrotation Yrotation Xrotation\nJOINT ${side}ToeBase\n{\nOFFSET 0 ${u(-0.06)} ${u(0.14)}\nCHANNELS 3 Zrotation Yrotation Xrotation\nEnd Site\n{\nOFFSET 0 0 ${u(0.06)}\n}\n}\n}\n}\n}\n`;
  const arm = (side: string, x: number) => `JOINT ${side}Shoulder\n{\nOFFSET 0 ${u(0.1)} 0\nCHANNELS 3 Zrotation Yrotation Xrotation\nJOINT ${side}Arm\n{\nOFFSET ${u(0.18 * x)} 0 0\nCHANNELS 3 Zrotation Yrotation Xrotation\nJOINT ${side}ForeArm\n{\nOFFSET ${u(0.27 * x)} 0 0\nCHANNELS 3 Zrotation Yrotation Xrotation\nJOINT ${side}Hand\n{\nOFFSET ${u(0.25 * x)} 0 0\nCHANNELS 3 Zrotation Yrotation Xrotation\nEnd Site\n{\nOFFSET ${u(0.1 * x)} 0 0\n}\n}\n}\n}\n}\n`;
  const spine = `JOINT LowerBack\n{\nOFFSET 0 ${u(0.1)} 0\nCHANNELS 3 Zrotation Yrotation Xrotation\nJOINT Spine\n{\nOFFSET 0 ${u(0.12)} 0\nCHANNELS 3 Zrotation Yrotation Xrotation\nJOINT Spine1\n{\nOFFSET 0 ${u(0.13)} 0\nCHANNELS 3 Zrotation Yrotation Xrotation\nJOINT Neck\n{\nOFFSET 0 ${u(0.18)} 0\nCHANNELS 3 Zrotation Yrotation Xrotation\nJOINT Head\n{\nOFFSET 0 ${u(0.1)} 0\nCHANNELS 3 Zrotation Yrotation Xrotation\nEnd Site\n{\nOFFSET 0 ${u(0.1)} 0\n}\n}\n}\n${arm("Left", 1)}${arm("Right", -1)}}\n}\n}\n`;
  const head = `HIERARCHY\nROOT Hips\n{\nOFFSET 0 0 0\nCHANNELS 6 Xposition Yposition Zposition Zrotation Yrotation Xrotation\n${leg("Left", 0.09)}${leg("Right", -0.09)}${spine}}\nMOTION\nFrames: ${FRAMES + 1}\nFrame Time: .0083333\n`;
  const joints = 22, rest = Array.from({ length: 3 + joints * 3 }, () => "0").join(" "), rows = [rest];
  for (let k = 0; k < FRAMES; k += 1) {
    const t = k / 120, values: string[] = [u(5 + STRIDE * t), u(1.02), u(-3), "0", "90", "0"];
    // Each leg swings from the hip as a stiff stick; the arms hang and swing against them.
    const swing = 25 * Math.cos(2 * Math.PI * t), still = ["0", "0", "0"];
    for (const s of [1, -1]) values.push("0", "0", (-s * swing).toFixed(4), ...still, "0", "0", (s * swing).toFixed(4), ...still);
    values.push(...still, ...still, ...still, ...still, ...still);
    for (const s of [1, -1]) values.push(...still, String(-80 * s), "0", "0", ...still, ...still);
    rows.push(values.join(" "));
  }
  return `${head}${rows.join("\n")}\n`;
}

/** The kit's joint names on a plain figure in a T, fingers and all. */
function figure(): Rig {
  const names: string[] = [], parent: number[] = [], translation: V3[] = [], add = (name: string, above: string | null, at: V3) => { names.push(name); parent.push(above === null ? -1 : names.indexOf(above)); translation.push(at); };
  add("root", null, [0, 0, 0]); add("pelvis", "root", [0, 0.95, 0]); add("spine_01", "pelvis", [0, 0.1, 0]); add("spine_02", "spine_01", [0, 0.12, 0]); add("spine_03", "spine_02", [0, 0.13, 0]); add("neck_01", "spine_03", [0, 0.2, 0]); add("Head", "neck_01", [0, 0.1, 0]);
  for (const [s, x] of [["l", 1], ["r", -1]] as const) {
    add(`clavicle_${s}`, "spine_03", [0.03 * x, 0.14, 0]); add(`upperarm_${s}`, `clavicle_${s}`, [0.15 * x, 0, 0]); add(`lowerarm_${s}`, `upperarm_${s}`, [0.26 * x, 0, -0.01]); add(`hand_${s}`, `lowerarm_${s}`, [0.24 * x, 0, 0.01]);
    for (const finger of ["index", "middle", "ring", "pinky", "thumb"]) for (const k of ["01", "02", "03"]) add(`${finger}_${k}_${s}`, k === "01" ? `hand_${s}` : `${finger}_0${Number(k) - 1}_${s}`, [0.03 * x, 0, 0]);
    add(`thigh_${s}`, "pelvis", [0.09 * x, -0.01, 0]); add(`calf_${s}`, `thigh_${s}`, [0, -0.43, 0.005]); add(`foot_${s}`, `calf_${s}`, [0, -0.43, -0.005]); add(`ball_${s}`, `foot_${s}`, [0, -0.06, 0.14]);
  }
  return { names, parent, translation, rotation: names.map(() => [0, 0, 0, 1] as Q4), index: new Map(names.map((name, k) => [name, k])) };
}
const J = (rig: Rig, name: string) => rig.index.get(name)!;

test("a take comes out facing +Z at 30 frames a second, with the way it went beside it", () => {
  const rig = figure(), take = readTake("1_01", bvh()), { clip, path } = takeOn(rig, take);
  assert.equal(clip.poses.length, 91);
  for (const pose of clip.poses) assert.ok(Math.abs(heading(rig, pose)) < 0.02);
  const [x, z] = path.at(-1)!, size = 0.86 / 0.84;
  assert.ok(Math.abs(z - 3 * size) < 0.03 && Math.abs(x) < 0.03, `it went ${x}, ${z}`);
  for (const pose of clip.poses) { const at = worldOf(rig, pose).p[J(rig, "pelvis")]!; assert.ok(Math.hypot(at[0], at[2]) < 0.08, "it walks on the spot"); }
});

test("one stride is found and closed, and the mirrored walk starts with the other foot", () => {
  const rig = figure(), { clip } = takeOn(rig, readTake("1_01", bvh())), { clip: stride } = bestLoop(rig, clip, [0.8, 1.3]);
  assert.equal(stride.poses.length, 31);
  assert.ok(loopGap(stride).degrees < 0.05, `${loopGap(stride).degrees}`);
  const other = mirrored(rig, stride), knee = (of: typeof stride, name: string) => worldOf(rig, of.poses[5]!).p[J(rig, name)]!;
  assert.ok(Math.abs(knee(stride, "calf_l")[2] - knee(other, "calf_r")[2]) < 1e-6 && Math.abs(knee(stride, "calf_l")[0] + knee(other, "calf_r")[0]) < 1e-6);
});

test("a hand is brought to a bar and stays on it while the figure walks", () => {
  const rig = figure(), stand = { r: rig.rotation.map((q) => [...q] as Q4), t: rig.translation.map((v) => [...v] as V3) };
  const composer: Composer = { rig, stand, takes: new Map([["1_01", readTake("1_01", bvh())]]), clip: () => { throw new Error("no clip"); }, speed: () => 1, grips: { l: { translation: [0.08, -0.03, 0], rotation: [0, 0, 0, 1] }, r: { translation: [-0.08, -0.03, 0], rotation: [0, 0, 0, 1] } } };
  const at: V3 = [0.2, 1.12, 0.3];
  const { clip, loop } = compose(composer, "Push_Bar_Loop", { what: "", base: { take: "1_01" }, loop: [0.8, 1.3], hands: { l: { on: "world", keys: [[0, { at, shaft: [-1, 0, 0], back: [0, 1, 0] }]] } } });
  assert.ok(loop);
  for (const pose of clip.poses) {
    const world = worldOf(rig, pose), hand = J(rig, "hand_l"), palm = rotate(world.r[hand]!, [0.08, -0.03, 0]);
    assert.ok(length(sub([world.p[hand]![0] + palm[0], world.p[hand]![1] + palm[1], world.p[hand]![2] + palm[2]], at)) < 0.002, "the palm is on the bar");
    assert.ok(angleBetween(world.r[hand]!, worldOf(rig, clip.poses[0]!).r[hand]!) < 0.1, "and does not turn");
  }
  assert.ok(measureFeet(rig, clip, HUMANOID_LEGS, { loop, travels: true }).speed > 0.5);
});

test("a curve through keys passes them, holds what is held and closes in a loop", () => {
  const keys = [[0, [0, 0, 0]], [0.25, [1, 0, 0]], [0.5, [1, 0, 0]], [0.75, [0, 0, 0]]] as const;
  for (const [u, [x]] of keys) assert.ok(Math.abs(through(keys, u, true)[0] - x) < 1e-9);
  assert.equal(through(keys, 0.4, true)[0], 1);
  assert.ok(Math.abs(through(keys, 0.999, true)[0]) < 0.01);
});

test("the everyday clips name pinned takes and clips made before them, and each has a family", async () => {
  const pins = JSON.parse(await readFile(new URL(`../${MOTION_TAKES}`, import.meta.url), "utf8"));
  assert.deepEqual(takesOf(EVERYDAY_CLIPS), Object.keys(pins.files).sort(), "bun scripts/fetch-motion-takes.ts --pin");
  const names = Object.keys(EVERYDAY_CLIPS);
  assert.equal(names[0], STANDING_CLIP);
  names.forEach((name, k) => {
    const spec = EVERYDAY_CLIPS[name]!;
    assert.ok(familyOf(name).family && spec.what);
    for (const motion of motionsOf(spec)) if ("clip" in motion && names.includes(motion.clip)) assert.ok(names.indexOf(motion.clip) < k, `${name} is made from ${motion.clip}, which comes later`);
  });
  const entry = catalogueClip({ name: "Walk_Easy_Start", entry: {}, seconds: 1, loop: false, layer: { layer: "full" }, source: "cmu-mocap", names: new Set(["Walk_Easy_Loop"]), path: [[0, 0], [0, 0.5]], joins: { to: { clip: "Walk_Easy_Loop", at: 0.7 } } });
  assert.deepEqual([entry.removedPath, entry.removedTravel, entry.before], [[0, 0.5], [0, 0, 0.5], ["Walk_Easy_Loop"]]);
});
