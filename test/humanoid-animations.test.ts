// The humanoid animation kit's motion tools (docs/humanoid-animations.md) on a plain made-up figure: speeds come from the
// planted feet (#1493), feet are held, loops close, arms do not flip, and clips go to other skinned and rigid figures with
// their soles on the ground. The kit itself is built and checked by scripts/build-humanoid-animations.ts.
import assert from "node:assert/strict";
import test from "node:test";
import { ANIMATION_CATALOGUE_SCHEMA, catalogueProblems, type AnimationCatalogue } from "../src/animation-catalogue.js";
import { steadyArms } from "../src/arm-twist.js";
import { EVERYDAY_CLIPS } from "../src/everyday-clips.js";
import { closeLoop, holdFeet, loopGap, measureFeet } from "../src/foot-contacts.js";
import { KIT_CHAINS, KIT_CLIP_FAMILIES, KIT_GAITS, KIT_LEFT_OUT, KIT_LIBRARY_CLIPS, catalogueClip, familyOf, tagsOf, travelOf } from "../src/humanoid-animation-kit.js";
import { LIMB_NAMES } from "../src/humanoid-animation-fit.js";
import { HUMANOID_ARMS, HUMANOID_HIPS, HUMANOID_LEGS, fitRigidFigure, retargetClip, rigidClip, rigidRig, type RigidJoint } from "../src/humanoid-retarget.js";
import { angleBetween, axisAngle, copyPose, length, qmul, restPoseOf, solveLimb, sub, worldOf, type DenseClip, type Pose, type Q4, type Rig, type V3 } from "../src/skeletal-clip.js";
import { RANGER_CLIP_FAMILIES } from "../src/ranger-clips.js";
import { changeAnimationDocument, steadyClip } from "../src/steady-clip.js";

/** A figure with the shared joint names, held in a T, `size` tall in proportion; no bone is turned at rest. */
function figure(size = 1): Rig {
  const place: Record<string, [string | null, V3]> = {
    root: [null, [0, 0, 0]], pelvis: ["root", [0, 0.95, 0]], spine_01: ["pelvis", [0, 1.05, 0]], spine_02: ["spine_01", [0, 1.17, 0]], spine_03: ["spine_02", [0, 1.3, 0]],
    neck_01: ["spine_03", [0, 1.5, 0]], Head: ["neck_01", [0, 1.6, 0]],
  };
  for (const [s, x] of [["l", 1], ["r", -1]] as const) {
    place[`clavicle_${s}`] = ["spine_03", [0.03 * x, 1.45, 0]]; place[`upperarm_${s}`] = [`clavicle_${s}`, [0.18 * x, 1.45, 0]];
    // The elbow is a little behind the line from shoulder to wrist, as an arm rests.
    place[`lowerarm_${s}`] = [`upperarm_${s}`, [0.44 * x, 1.45, -0.01]]; place[`hand_${s}`] = [`lowerarm_${s}`, [0.68 * x, 1.45, 0]];
    place[`thigh_${s}`] = ["pelvis", [0.09 * x, 0.94, 0]]; place[`calf_${s}`] = [`thigh_${s}`, [0.09 * x, 0.51, 0.005]]; place[`foot_${s}`] = [`calf_${s}`, [0.09 * x, 0.08, 0]];
    place[`ball_${s}`] = [`foot_${s}`, [0.09 * x, 0.02, 0.14]];
  }
  const names = Object.keys(place);
  return {
    names, parent: names.map((name) => (place[name]![0] === null ? -1 : names.indexOf(place[name]![0]!))),
    translation: names.map((name) => { const [above, at] = place[name]!; return sub(at, above === null ? [0, 0, 0] : place[above]![1]).map((v) => v * size) as V3; }),
    rotation: names.map(() => [0, 0, 0, 1] as Q4), index: new Map(names.map((name, k) => [name, k])),
  };
}
const J = (rig: Rig, name: string) => rig.index.get(name)!;

/** A plain walk in place at `speed`; `skate` metres of slide are added to every stand. */
function walk(rig: Rig, { speed = 1, frames = 24, skate = 0 } = {}): DenseClip {
  const rate = 30, period = frames / rate, poses: Pose[] = [], stand = 0.6;
  for (let k = 0; k <= frames; k += 1) {
    const pose = restPoseOf(rig), t = (k % frames) / frames;
    pose.t[J(rig, "pelvis")] = [0, 0.95 - 0.06, 0];
    for (const [s, offset] of [["l", 0], ["r", 0.5]] as const) {
      const u = (t + offset) % 1, down = u < stand, reach = speed * period * stand / 2;
      const z = down ? reach - speed * period * u + skate * Math.sin(u / stand * Math.PI) : -reach + 2 * reach * ((1 - Math.cos((u - stand) / (1 - stand) * Math.PI)) / 2);
      const lift = down ? 0 : 0.12 * Math.sin((u - stand) / (1 - stand) * Math.PI);
      solveLimb(rig, pose, [J(rig, `thigh_${s}`), J(rig, `calf_${s}`), J(rig, `foot_${s}`)], [0.09 * (s === "l" ? 1 : -1), 0.08 + lift, z], { facing: [0, 0, 0, 1], pole: [0, 0, 1] });
    }
    poses.push(pose);
  }
  const turns = new Set(["l", "r"].flatMap((s) => [`thigh_${s}`, `calf_${s}`, `foot_${s}`]).concat(["pelvis"]).map((name) => J(rig, name)));
  return { name: "Walk_Loop", rate, poses, turns, moves: new Set([J(rig, "pelvis")]) };
}
const loop = true, travels = true;

test("a travelling loop's speed, direction and stands are read off its planted feet", () => {
  const rig = figure(), feet = measureFeet(rig, walk(rig, { speed: 1 }), HUMANOID_LEGS, { loop, travels });
  assert.ok(Math.abs(feet.speed - 1) < 0.02, `${feet.speed} m/s`);
  assert.ok(feet.direction[1] > 0.999, "it goes ahead");
  assert.equal(feet.contacts.left!.length, 1);
  const [from, to] = feet.contacts.left![0]!;
  assert.ok(Math.abs(to - from - 0.6 * 24 / 30) < 0.08, `the left foot stands from ${from} to ${to}`);
  assert.ok(feet.slide < 0.002);
  assert.equal(measureFeet(rig, walk(rig), HUMANOID_LEGS, { loop, travels: false }).speed, 0, "a clip that goes nowhere has no speed");
});

test("a foot that skates while it stands is held to the ground", () => {
  const rig = figure(), clip = walk(rig, { speed: 1, skate: 0.05 });
  const before = measureFeet(rig, clip, HUMANOID_LEGS, { loop, travels });
  assert.ok(before.slide > 0.02, `${before.slide}`);
  const after = measureFeet(rig, holdFeet(rig, clip, HUMANOID_LEGS, { loop, velocity: [0, 1], hips: HUMANOID_HIPS }), HUMANOID_LEGS, { loop, travels });
  assert.ok(after.slide < 0.003, `${after.slide}`);
  assert.ok(Math.abs(after.speed - 1) < 0.01);
});

test("a loop whose ends miss each other is closed", () => {
  const rig = figure(), clip = walk(rig), poses = clip.poses.map(copyPose), last = poses.at(-1)!, spine = J(rig, "spine_01");
  last.r[spine] = axisAngle([0, 1, 0], 0.3);
  const open = { ...clip, poses, turns: new Set([...clip.turns, spine]) };
  assert.ok(loopGap(open).degrees > 15);
  assert.ok(loopGap(closeLoop(open)).degrees < 1e-3);
});

test("an arm that flips in one frame swings over, and the wrist stays where it was", () => {
  const rig = figure(), poses: Pose[] = [];
  for (let k = 0; k <= 30; k += 1) {
    const pose = restPoseOf(rig);
    solveLimb(rig, pose, [J(rig, "upperarm_r"), J(rig, "lowerarm_r"), J(rig, "hand_r")], [-0.3, 1.2 + 0.1 * Math.sin(k / 5), 0.3], { pole: [0, -1, 0] });
    // From the middle on the elbow and the forearm are told the other way round.
    if (k > 15) pose.r[J(rig, "lowerarm_r")] = qmul(pose.r[J(rig, "lowerarm_r")]!, axisAngle([-1, 0, 0], 2.6));
    poses.push(pose);
  }
  const clip: DenseClip = { name: "Emote_Wave", rate: 30, poses, turns: new Set(["upperarm_r", "lowerarm_r", "hand_r"].map((name) => J(rig, name))), moves: new Set() };
  const steady = steadyArms(rig, clip, HUMANOID_ARMS, { loop: false });
  const worst = (of: DenseClip) => Math.max(...["upperarm_r", "lowerarm_r", "hand_r"].flatMap((name) => {
    const turned = of.poses.map((pose) => worldOf(rig, pose).r[J(rig, name)]!);
    return turned.slice(1).map((q, k) => angleBetween(turned[k]!, q));
  }));
  assert.ok(worst(clip) > 120 && worst(steady) < 60, `${worst(clip)} then ${worst(steady)} degrees in a frame`);
  clip.poses.forEach((pose, k) => assert.ok(length(sub(worldOf(rig, pose).p[J(rig, "hand_r")]!, worldOf(rig, steady.poses[k]!).p[J(rig, "hand_r")]!)) < 1e-6));
});

test("a figure release's clip document is steadied and closed, and keeps its length and the channels nothing was wrong with", () => {
  const rig = figure(), [upper, lower, hand, spine, head] = ["upperarm_r", "lowerarm_r", "hand_r", "spine_01", "Head"].map((name) => J(rig, name)) as [number, number, number, number, number];
  const poses: Pose[] = Array.from({ length: 31 }, (_, k) => {
    const pose = restPoseOf(rig);
    solveLimb(rig, pose, [upper, lower, hand], [-0.3, 1.2 + 0.1 * Math.sin(k / 15 * Math.PI), 0.3], { pole: [0, -1, 0] });
    if (k > 15) pose.r[lower] = qmul(pose.r[lower]!, axisAngle([-1, 0, 0], 2.6));
    pose.r[spine] = axisAngle([0, 1, 0], 0.01 * k);
    return pose;
  });
  const keys = (joint: number) => ({ kind: "rotation", node: joint, keyframes: poses.map((pose, k) => ({ time: k * 1.01 / 30, value: pose.r[joint]! as number[] })) });
  const still = { kind: "rotation", node: head, keyframes: [{ time: 0, value: [0, 0, 0, 1] }, { time: 1.01, value: [0, 0, 0, 1] }] };
  const document = { schemaVersion: 1, channels: [upper, lower, hand, spine].map(keys).concat(still) };
  const nodes = rig.names.map((_, k) => ({ parent: rig.parent[k]! < 0 ? null : rig.parent[k]!, rotation: rig.rotation[k]! as number[], translation: rig.translation[k]! as number[] }));
  const steady = changeAnimationDocument("Emote_Wave_Loop", document, { jointNames: rig.names, nodes }, 30, (of, clip) => steadyClip(of, clip, { loop: true }));
  const of = (joint: number) => steady.channels.find(({ node }) => node === joint)!.keyframes;
  for (const joint of [upper, lower, hand, spine]) {
    assert.ok(angleBetween(of(joint)[0]!.value, of(joint).at(-1)!.value) < 0.01, rig.names[joint]);
    assert.ok(Math.abs(of(joint).at(-1)!.time - 1.01) < 1e-9 && of(joint).length === 31);
    assert.ok(of(joint).slice(1).every(({ value }, k) => angleBetween(of(joint)[k]!.value, value) < 60), rig.names[joint]);
  }
  assert.deepEqual(of(head), still.keyframes);
});

test("a clip goes to a smaller body with its own joint names, at its own speed and with its feet down", () => {
  const from = figure(), to = figure(0.8), joints = Object.fromEntries(from.names.map((name) => [name, `mine:${name}`]));
  const named: Rig = { ...to, names: to.names.map((name) => `mine:${name}`), index: new Map(to.names.map((name, k) => [`mine:${name}`, k])) };
  const { clip, velocity, scale } = retargetClip(from, named, walk(from), { loop, velocity: [0, 1], joints });
  assert.ok(Math.abs(scale - 0.8) < 1e-6 && Math.abs(velocity[1] - 0.8) < 1e-6);
  const feet = measureFeet(named, clip, HUMANOID_LEGS.map((leg) => ({ id: leg.id, hip: joints[leg.hip]!, knee: joints[leg.knee]!, ankle: joints[leg.ankle]!, ball: joints[leg.ball!]! })), { loop, travels });
  assert.ok(Math.abs(feet.speed - 0.8) < 0.02 && feet.slide < 0.003 && Math.abs(feet.floor) < 0.005, JSON.stringify(feet));
});

test("a rigid figure takes the clip in its own names, front and limb lengths, with a sole on the ground in every frame", () => {
  const rig = figure(), limbs = rigidRig(rig), walked = rigidClip(rig, limbs, walk(rig), { loop, velocity: [0, 1] });
  // The siege kit's guard: it faces +X, its left is at -Z and it has no hands or feet of its own.
  const joints: Partial<Record<RigidJoint, V3>> = {
    pelvis: [0, 0.94, 0], chest: [0, 0.98, 0], head: [0, 1.5, 0], upperarm_l: [0.255, 1.42, 0], lowerarm_l: [0.255, 1.13, 0], upperarm_r: [-0.255, 1.42, 0], lowerarm_r: [-0.255, 1.13, 0],
    thigh_l: [0.105, 0.94, 0], calf_l: [0.105, 0.5, 0], thigh_r: [-0.105, 0.94, 0], calf_r: [-0.105, 0.5, 0],
  };
  const fitted = fitRigidFigure(limbs, walked, { joints, names: LIMB_NAMES, facing: 90 }, { loop, velocity: [0, 1] });
  assert.deepEqual(Object.keys(fitted.nodes).sort(), ["hips", "shin.l", "shin.r", "thigh.l", "thigh.r"].sort(), "only what the clip turns");
  assert.ok(fitted.speed > 0.95 && fitted.speed < 1.1 && Math.abs(fitted.stride - fitted.speed * fitted.seconds) < 1e-9);
  // Pose it by hand in its own axes and look for the lowest point of each shin's sole.
  const turned = (q: Q4, v: V3): V3 => { const p = qmul(qmul(q, [...v, 0]), [-q[0], -q[1], -q[2], q[3]]); return [p[0], p[1], p[2]]; };
  const plus = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const ahead: number[] = [];
  for (let k = 0; k < fitted.nodes.hips!.rotation.length; k += 1) {
    const hips = fitted.nodes.hips!, at = hips.translation![k]!, soles = (["l", "r"] as const).flatMap((s) => {
      const side = s === "l" ? -0.105 : 0.105, thigh = qmul(hips.rotation[k]!, fitted.nodes[`thigh.${s}`]!.rotation[k]!), shin = qmul(thigh, fitted.nodes[`shin.${s}`]!.rotation[k]!);
      const knee = plus(plus(at, turned(hips.rotation[k]!, [0, 0, side])), turned(thigh, [0, -0.44, 0]));
      return [-0.05, 0.14].map((x) => plus(knee, turned(shin, [x, -0.5, 0])));
    });
    assert.ok(Math.abs(Math.min(...soles.map((p) => p[1]))) < 0.004, `frame ${k}: the lowest sole is at ${Math.min(...soles.map((p) => p[1]))}`);
    ahead.push(Math.max(...soles.map((p) => p[0])));
  }
  assert.ok(Math.max(...ahead) > 0.25, "it strides along its own front, +X");
});

test("every clip of the figure releases has one family, words and, if it travels, a way", () => {
  const names = [...RANGER_CLIP_FAMILIES, ...KIT_CLIP_FAMILIES].flatMap(({ clips }) => [...clips]).concat(KIT_LIBRARY_CLIPS.map(({ name }) => name), Object.keys(EVERYDAY_CLIPS)).filter((name) => !KIT_LEFT_OUT[name]);
  assert.equal(new Set(names).size, names.length, "no clip is made twice");
  for (const name of names) { assert.ok(familyOf(name).family); assert.ok(tagsOf(name).length); }
  assert.deepEqual(travelOf("Walk_Bwd_Loop", true), [0, -1]);
  assert.deepEqual(travelOf("Run_Strafe_Left_Loop", true), [1, 0]);
  assert.equal(travelOf("Carry_Walk_Loop", false), undefined, "an upper body goes nowhere");
  assert.equal(travelOf("Swim_Fwd_Loop", true), undefined, "a swimmer has no foot on the ground");
  const known = new Set([...names, "Idle_Loop", "Walk_Loop", "Jog_Fwd_Loop", "Sprint_Loop", "Jump_Start", "Jump_Loop", "Jump_Land", "Slide_Start", "Slide_Loop", "Slide_Exit", "Spell_Simple_Enter", "Spell_Simple_Idle_Loop", "Spell_Simple_Exit"]);
  for (const name of [...KIT_CHAINS.flat(), ...KIT_GAITS.flatMap(({ clips }) => clips)]) assert.ok(known.has(name), `${name} is a clip`);
});

test("the catalogue keeps the recipe's moments and refuses a contradiction", () => {
  const rig = figure(), feet = measureFeet(rig, walk(rig), HUMANOID_LEGS, { loop, travels }), names = new Set(["Walk_Loop", "Walk_Start"]);
  const clip = catalogueClip({ name: "Walk_Loop", entry: { name: "Walk_Loop", tool: { item: "cane", socket: "hand_r.staff" }, tapSeconds: [0.5] }, seconds: 24 / 30, loop, layer: { layer: "full" }, feet, source: "x", names });
  assert.deepEqual(clip.after, ["Walk_Start"]);
  assert.ok(clip.events!.some(({ at, type }) => at === 0.5 && type === "tap") && clip.events!.filter(({ type }) => type === "footfall").length === 2);
  assert.equal(clip.props![0]!.item, "cane");
  const catalogue: AnimationCatalogue = {
    schema: ANIMATION_CATALOGUE_SCHEMA, kit: "k", units: "metre", up: "+Y", facing: "+Z", framesPerSecond: 30, skeleton: { joints: rig.names, root: "root", body: "pelvis", feet: {} },
    families: [{ family: "locomotion", label: "Walking", clips: 1, entries: {} }], gaits: [], sources: { x: { title: "x", licence: "x", url: "x" } }, clips: [{ ...clip, after: [] }],
  };
  assert.deepEqual(catalogueProblems(catalogue), []);
  assert.match(catalogueProblems({ ...catalogue, clips: [{ ...clip, travel: { ...clip.travel!, metresPerSecond: 9 } }] }).join(), /covers another way/);
  assert.match(catalogueProblems({ ...catalogue, clips: [{ ...clip, after: ["Nope"] }] }).join(), /no clip/);
});
