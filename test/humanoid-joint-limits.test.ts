// #914: the humanoid rig's joint limits table, its decomposition, the limb solve, the clamp and the check.
import test from "node:test";
import assert from "node:assert/strict";
import { Document } from "@gltf-transform/core";
import {
  clampJointRotation,
  clipPose,
  formatViolation,
  jointAngles,
  jointLimitViolations,
  limitAnimationDocument,
  limitClip,
  limitDocumentClips,
  parseJointLimits,
  readJointLimits,
  reposeLimb,
  rotationFromAngles,
  type JointLimitsTable,
  type Quat,
  type RestPose,
  type Track,
} from "../src/humanoid-joint-limits.ts";

const DEG = Math.PI / 180;
const about = (axis: [number, number, number], degrees: number): Quat => {
  const s = Math.sin((degrees * DEG) / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos((degrees * DEG) / 2)];
};
const mul = (a: readonly number[], b: readonly number[]): Quat => [
  a[3]! * b[0]! + a[0]! * b[3]! + a[1]! * b[2]! - a[2]! * b[1]!,
  a[3]! * b[1]! - a[0]! * b[2]! + a[1]! * b[3]! + a[2]! * b[0]!,
  a[3]! * b[2]! + a[0]! * b[1]! - a[1]! * b[0]! + a[2]! * b[3]!,
  a[3]! * b[3]! - a[0]! * b[0]! - a[1]! * b[1]! - a[2]! * b[2]!,
];
const rotate = (q: readonly number[], v: readonly number[]) => mul(mul(q, [...v, 0]), [-q[0]!, -q[1]!, -q[2]!, q[3]!]).slice(0, 3);
/** The angle (degrees) between two orientations. */
const between = (a: readonly number[], b: readonly number[]) =>
  (2 * Math.acos(Math.min(1, Math.abs(a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]! + a[3]! * b[3]!)))) / DEG;
const close = (actual: number, expected: number, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

/** A test arm: shoulder, elbow (a hinge on X), wrist; bones 0.25 m along +Y. */
const ARM: JointLimitsTable = parseJointLimits({
  schema: "humanoid-joint-limits-v1", rig: "test arm", unit: "degree",
  joints: {
    upper: { x: [-135, 135], y: [-100, 100], z: [-135, 135] },
    fore: { x: [-5, 150], y: [-90, 90], z: [-15, 15] },
    hand: { x: [-30, 30], y: [-30, 30], z: [-70, 70] },
  },
  chains: [{ root: "upper", middle: "fore", end: "hand" }],
});
const REST: Quat = about([1, 0, 0], 10);
const BONE = [0, 0.25, 0];
const RIG: RestPose = new Map(["upper", "fore", "hand"].map((joint) => [joint, { rotation: REST, translation: BONE }]));
/** The hand's orientation and the wrist's position in the shoulder's parent frame. */
const handPose = (u: Quat, l: Quat, h: Quat) => ({ orientation: mul(mul(u, l), h), wrist: rotate(u, BONE.map((value, k) => value + rotate(l, BONE)[k]!)) });

test("the shared rig's table parses and limits the wrists, forearms, elbows and shoulders on both sides", () => {
  const table = readJointLimits();
  for (const joint of ["hand", "lowerarm", "upperarm", "clavicle", "thigh", "calf", "foot"]) {
    for (const side of ["l", "r"]) assert.ok(table.joints[`${joint}_${side}`], `${joint}_${side} is limited`);
  }
  for (const joint of ["spine_01", "spine_02", "spine_03", "neck_01", "Head"]) assert.ok(table.joints[joint]);
  assert.deepEqual(table.chains.map((chain) => chain.end).sort(), ["foot_l", "foot_r", "hand_l", "hand_r"]);
  assert.throws(() => parseJointLimits({ ...table, joints: { hand_l: { x: [5, 10], y: [-1, 1], z: [-1, 1] } } }), /includes the rest pose/);
  assert.throws(() => parseJointLimits({ ...table, chains: [{ root: "upperarm_l", middle: "lowerarm_l", end: "nowhere" }] }), /three limited joints/);
});

test("angles are measured from the rest pose: swing about X and Z, twist about the bone", () => {
  for (const angles of [{ x: 40, y: -25, z: 12 }, { x: -70, y: 120, z: 0 }, { x: 0, y: 0, z: -95 }]) {
    const measured = jointAngles(REST, rotationFromAngles(REST, angles));
    for (const axis of ["x", "y", "z"] as const) close(measured[axis], angles[axis], 1e-6);
  }
  for (const axis of ["x", "y", "z"] as const) close(jointAngles(REST, REST)[axis], 0);
  // A pure twist about the bone reads only on y; a pure bend about X only on x.
  close(jointAngles(REST, mul(REST, about([0, 1, 0], 60))).y, 60);
  close(jointAngles(REST, mul(REST, about([1, 0, 0], -35))).x, -35);
});

test("a rotation inside its limits is left alone; one outside is clamped axis by axis", () => {
  const limit = ARM.joints.hand!;
  assert.equal(clampJointRotation(REST, rotationFromAngles(REST, { x: 10, y: -20, z: 60 }), limit), null);
  const angles = jointAngles(REST, clampJointRotation(REST, rotationFromAngles(REST, { x: 50, y: -20, z: 150 }), limit)!);
  close(angles.x, 30, 1e-6);
  close(angles.y, -20, 1e-6);
  close(angles.z, 70, 1e-6);
});

test("re-posing a limb without a roll keeps the hand's orientation and the wrist's position exactly", () => {
  const q: [Quat, Quat, Quat] = [rotationFromAngles(REST, { x: 30, y: 10, z: -40 }), rotationFromAngles(REST, { x: 70, y: 20, z: 5 }), rotationFromAngles(REST, { x: 10, y: 5, z: 30 })];
  const limb = { middleTranslation: BONE, end: { rest: REST, limit: ARM.joints.hand!, translation: BONE } };
  const before = handPose(...q);
  const after = handPose(...reposeLimb(limb, q, [55, -40, 70, 0]));
  close(between(before.orientation, after.orientation), 0, 1e-4);
  before.wrist.forEach((value, k) => close(after.wrist[k]!, value, 1e-9));
});

test("a hand twisted past its wrist and an elbow bent sideways are re-posed without moving the hand", () => {
  const u = REST, l = rotationFromAngles(REST, { x: 60, y: 0, z: 40 }), h = rotationFromAngles(REST, { x: 0, y: 70, z: 20 });
  const tracks = new Map<string, Track>([["upper", { times: [0], values: [u] }], ["fore", { times: [0], values: [l] }], ["hand", { times: [0], values: [h] }]]);
  const reports = limitClip("Twist", tracks, RIG, ARM);
  const [u1, l1, h1] = ["upper", "fore", "hand"].map((joint) => tracks.get(joint)!.values[0]!) as [Quat, Quat, Quat];
  // Every joint inside (to the solve's tolerance), and the hand exactly where it was.
  for (const [joint, q] of [["upper", u1], ["fore", l1], ["hand", h1]] as const) {
    const angles = jointAngles(REST, q), limit = ARM.joints[joint]!;
    for (const axis of ["x", "y", "z"] as const) assert.ok(angles[axis] >= limit[axis][0] - 1e-2 && angles[axis] <= limit[axis][1] + 1e-2, `${joint}.${axis} ${angles[axis]}`);
  }
  const before = handPose(u, l, h), after = handPose(u1, l1, h1);
  close(between(before.orientation, after.orientation), 0, 1e-3);
  before.wrist.forEach((value, k) => close(after.wrist[k]!, value, 1e-6));
  assert.ok(reports.every((report) => report.resolved === 1 && report.clamped === 0));
});

test("#988: an arm inside its limits whose elbow is in the trunk swings clear with the hand where it was", () => {
  const u = REST, l = rotationFromAngles(REST, { x: 60, y: 0, z: 0 }), h = REST;
  // The shoulder at the root's rest offset from the body, the elbow and the wrist as the clip has them.
  const shoulder = BONE, elbow = shoulder.map((value, k) => value + rotate(u, BONE)[k]!), wrist = elbow.map((value, k) => value + rotate(mul(u, l), BONE)[k]!);
  // A trunk capsule across the elbow, along the way the elbow stands out from the shoulder-wrist line.
  const line = wrist.map((value, k) => value - shoulder[k]!), length = Math.hypot(...line);
  const along = line.map((value) => value / length), offset = elbow.map((value, k) => value - shoulder[k]!);
  const projection = offset.reduce((sum, value, k) => sum + value * along[k]!, 0);
  const out = offset.map((value, k) => value - along[k]! * projection), outLength = Math.hypot(...out);
  const ends = [-.05, .05].map((step) => elbow.map((value, k) => value + out[k]! / outLength * step));
  const joints = new Map([
    ["body", { parent: null, rotation: [0, 0, 0, 1], translation: [0, 0, 0] }],
    ...["upper", "fore", "hand"].map((joint, index) => [joint, { parent: ["body", "upper", "fore"][index]!, rotation: REST, translation: BONE }] as const),
    ["low", { parent: "body", rotation: [0, 0, 0, 1], translation: ends[0]! }],
    ["high", { parent: "body", rotation: [0, 0, 0, 1], translation: ends[1]! }],
  ]);
  const tracksOf = () => new Map<string, Track>([["upper", { times: [0], values: [u] }], ["fore", { times: [0], values: [l] }], ["hand", { times: [0], values: [h] }]]);
  const pose = clipPose(joints, [...tracksOf()].map(([joint, track]) => ({ joint, kind: "rotation", times: track.times, values: track.values })));
  const trunk = { roots: ["upper"], capsules: [{ from: "low", to: "high", radius: .03 }], margin: .01, degreesPerCentimetre: 10 };
  // Inside its limits the arm is left alone without the trunk.
  assert.deepEqual(limitClip("Arm", tracksOf(), RIG, ARM), []);
  const tracks = tracksOf();
  assert.ok(limitClip("Arm", tracks, RIG, ARM, { trunk, pose }).length > 0);
  const [u1, l1, h1] = ["upper", "fore", "hand"].map((joint) => tracks.get(joint)!.values[0]!) as [Quat, Quat, Quat];
  const moved = shoulder.map((value, k) => value + rotate(u1, BONE)[k]!);
  const apart = (p: readonly number[]) => {
    const ab = ends[1]!.map((value, k) => value - ends[0]![k]!), t = Math.max(0, Math.min(1, ab.reduce((sum, value, k) => sum + value * (p[k]! - ends[0]![k]!), 0) / ab.reduce((sum, value) => sum + value * value, 0)));
    return Math.hypot(...p.map((value, k) => value - ends[0]![k]! - ab[k]! * t));
  };
  assert.ok(apart(moved) >= .03, `the elbow is ${apart(moved)} m from the trunk's axis`);
  const before = handPose(u, l, h), after = handPose(u1, l1, h1);
  close(between(before.orientation, after.orientation), 0, 1e-3);
  before.wrist.forEach((value, k) => close(after.wrist[k]!, value, 1e-6));
});

test("what no limb pose can fix is clamped, and the check then finds nothing", () => {
  const document = new Document();
  const buffer = document.createBuffer();
  const scene = document.createScene();
  const [upper, fore, hand] = ["upper", "fore", "hand"].map((name) => document.createNode(name).setRotation(REST).setTranslation(BONE as [number, number, number]));
  upper!.addChild(fore!);
  fore!.addChild(hand!);
  scene.addChild(upper!);
  const animation = document.createAnimation("Bad_Wrist");
  const times = document.createAccessor().setType("SCALAR").setArray(new Float32Array([0, 1 / 30, 2 / 30])).setBuffer(buffer);
  for (const [node, values] of [
    [upper, [REST, REST, REST]],
    [fore, [REST, rotationFromAngles(REST, { x: 40, y: 0, z: 0 }), REST]],
    [hand, [REST, rotationFromAngles(REST, { x: 0, y: 0, z: -150 }), REST]],
  ] as const) {
    const output = document.createAccessor().setType("VEC4").setArray(new Float32Array(values.flat())).setBuffer(buffer);
    const sampler = document.createAnimationSampler().setInput(times).setOutput(output).setInterpolation("LINEAR");
    animation.addSampler(sampler).addChannel(document.createAnimationChannel().setTargetNode(node!).setTargetPath("rotation").setSampler(sampler));
  }
  const before = jointLimitViolations(document, ARM);
  assert.equal(before.length, 1);
  assert.equal(formatViolation(before[0]!), "Bad_Wrist frame 1 (0.0333 s): hand z -150° outside [-70, 70]");
  assert.ok(limitDocumentClips(document, ARM).length > 0);
  assert.deepEqual(jointLimitViolations(document, ARM), []);
  // Limiting again changes nothing.
  assert.deepEqual(limitDocumentClips(document, ARM), []);
});

test("a retargeted clip document is limited by rig node index and left otherwise as it was", () => {
  const rig = { jointNames: ["fore", "hand", "pinky"], nodes: [{ rotation: REST, translation: BONE }, { rotation: REST, translation: BONE }, { rotation: [0, 0, 0, 1], translation: BONE }] };
  const document = {
    schemaVersion: 1,
    channels: [
      { kind: "rotation", node: 1, keyframes: [{ time: 0, value: rotationFromAngles(REST, { x: 0, y: 0, z: 100 }) }] },
      { kind: "rotation", node: 2, keyframes: [{ time: 0, value: about([1, 0, 0], 170) }] },
      { kind: "translation", node: 0, keyframes: [{ time: 0, value: [0, 1, 0] }] },
    ],
  };
  const { document: limited, reports } = limitAnimationDocument("Doc", document, rig, ARM);
  close(jointAngles(REST, limited.channels[0]!.keyframes[0]!.value).z, 70, 1e-6);
  assert.deepEqual(limited.channels.slice(1), document.channels.slice(1));
  assert.notDeepEqual(document.channels[0], limited.channels[0]);
  assert.deepEqual(reports.map((report) => report.joint), ["hand"]);
});

test("#1501: a loop's arm turning past its limits is re-posed without a jump, closed, and the hand stays", () => {
  // The wrist turns to one side and back, further than it may: each key alone has several equally good arms.
  const frames = 24, times = Array.from({ length: frames + 1 }, (_, key) => key / 30);
  const swing = (key: number) => Math.sin((key % frames) / frames * 2 * Math.PI);
  const joints = {
    upper: times.map((_, key) => rotationFromAngles(REST, { x: 20 + 10 * swing(key), y: 0, z: 0 })),
    fore: times.map((_, key) => rotationFromAngles(REST, { x: 60, y: 0, z: 35 * swing(key) })),
    hand: times.map((_, key) => rotationFromAngles(REST, { x: 0, y: 75 * swing(key), z: 10 })),
  };
  const tracks = new Map<string, Track>(Object.entries(joints).map(([joint, values]) => [joint, { times, values: [...values] }]));
  const reports = limitClip("Turn_Loop", tracks, RIG, ARM);
  assert.ok(reports.every((report) => report.clamped === 0), JSON.stringify(reports));
  for (const [joint, { values }] of tracks) {
    for (const [key, q] of values.entries()) {
      const angles = jointAngles(REST, q), limit = ARM.joints[joint]!;
      for (const axis of ["x", "y", "z"] as const) assert.ok(angles[axis] >= limit[axis][0] - 1e-2 && angles[axis] <= limit[axis][1] + 1e-2, `${joint}.${axis} ${angles[axis]} at ${key}`);
      if (key) assert.ok(between(values[key - 1]!, q) < 30, `${joint} turns ${between(values[key - 1]!, q)} degrees into key ${key}`);
    }
    close(between(values[0]!, values.at(-1)!), 0, 1e-3);
  }
  const at = (key: number) => [...tracks.values()].map(({ values }) => values[key]!) as [Quat, Quat, Quat];
  times.forEach((_, key) => {
    const before = handPose(joints.upper[key]!, joints.fore[key]!, joints.hand[key]!), after = handPose(...at(key));
    close(between(before.orientation, after.orientation), 0, 1e-3);
    before.wrist.forEach((value, k) => close(after.wrist[k]!, value, 1e-6));
  });
});
