import test from "node:test";
import assert from "node:assert/strict";
import { limitExcess, readJointLimits } from "../src/humanoid-joint-limits.js";
import { holdOffHand, offHandGaps, type OffHandHold } from "../src/off-hand.js";
import { offHandHold } from "../src/ranger-clips.js";
import { angleBetween, axisAngle, type DenseClip, type Pose, type Q4, type Rig, type V3 } from "../src/skeletal-clip.js";

// An arm whose bones lie along +Y, 7, 28, 26 and 9 cm long, from a shoulder girdle at the origin; the weapon is on a hand of its own.
const ARM = ["clavicle_l", "upperarm_l", "lowerarm_l", "hand_l"];
const names = ["root", ...ARM, "hand_r"], none: Q4 = [0, 0, 0, 1];
const rig: Rig = {
  names, parent: [-1, 0, 1, 2, 3, 0], index: new Map(names.map((name, k) => [name, k])),
  translation: [[0, 0, 0], [0, 0, 0], [0, .07, 0], [0, .28, 0], [0, .26, 0], [0, 0, 0]], rotation: names.map(() => none),
};
const table = readJointLimits();
// The shaft runs across the arm, along X.
const hold: OffHandHold = {
  weapon: { joint: "hand_r", translation: [0, 0, 0], rotation: axisAngle([0, 0, 1], -Math.PI / 2) },
  hand: { joint: "hand_l", translation: [0, .09, 0], rotation: axisAngle([0, 0, 1], -Math.PI / 2) }, range: [.1, .6],
};
/** The elbow bent by `elbow` degrees, and the weapon's grip at `at(key)`. */
const clipOf = (keys: number, elbow: number, at: (key: number) => V3): DenseClip => ({
  name: "Spear_Test", rate: 30, turns: new Set([3]), moves: new Set([5]),
  poses: Array.from({ length: keys }, (_, key): Pose => ({
    r: names.map((name) => (name === "lowerarm_l" ? axisAngle([1, 0, 0], elbow * Math.PI / 180) : [...none] as Q4)), t: rig.translation.map((v, k) => (k === 5 ? at(key) : [...v] as V3)),
  })),
});
const largest = (values: number[]) => Math.max(...values);

test("#988: a hand off the shaft is put back on it, inside the limits and without a jump, and the weapon stays", () => {
  const clip = clipOf(21, 60, (key) => [-.3, .5 + .05 * Math.sin(key / 3), .2]), held = holdOffHand(rig, clip, hold, table, { arm: ARM, loop: false });
  assert.ok(largest(offHandGaps(rig, clip.poses, hold)) > .05);
  assert.ok(largest(offHandGaps(rig, held.poses, hold)) < .005, `${largest(offHandGaps(rig, held.poses, hold))}`);
  held.poses.forEach((pose, key) => {
    for (const joint of ARM) {
      const k = rig.index.get(joint)!, { x, y, z } = limitExcess(rig.rotation[k]!, pose.r[k]!, table.joints[joint]!);
      assert.ok(largest([x, y, z]) < 1e-6, `${joint} at ${key}`);
      if (key) assert.ok(angleBetween(held.poses[key - 1]!.r[k]!, pose.r[k]!) < 12, `${joint} jumps at ${key}`);
    }
    assert.deepEqual([pose.t[5], pose.r[5]], [clip.poses[key]!.t[5], clip.poses[key]!.r[5]]);
  });
});

test("#988: a loop stays closed, and a hand that holds already is left alone", () => {
  const clip = clipOf(21, 60, (key) => [-.3, .5 + .05 * Math.sin(key / 10 * Math.PI), .2]), held = holdOffHand(rig, clip, hold, table, { arm: ARM, loop: true });
  assert.deepEqual(held.poses[0]!.r, held.poses.at(-1)!.r);
  assert.equal(holdOffHand(rig, held, hold, table, { arm: ARM, loop: true }), held);
});

test("#988: out of reach, the arm stretches as far as it goes towards the shaft", () => {
  const clip = clipOf(5, 60, () => [-.3, .9, 0]), held = holdOffHand(rig, clip, hold, table, { arm: ARM, loop: false });
  // 70 cm of arm, and the shaft 90 cm away.
  const gap = largest(offHandGaps(rig, held.poses, hold));
  assert.ok(gap > .195 && gap < .23, `${gap}`);
});

test("#988: staffs, spears and great weapons are held with two hands, but not while they are drawn or put away", () => {
  assert.deepEqual([offHandHold("Staff_Parry")?.socket, offHandHold("Spear_Thrust_A")?.socket, offHandHold("TwoHand_Run_Loop")?.socket], ["hand_r.staff", "hand_r.staff", "hand_r.weapon"]);
  for (const name of ["Spear_Draw", "TwoHand_Sheathe", "Sword_Regular_A", "Grip_Staff_L"]) assert.equal(offHandHold(name), undefined, name);
});
