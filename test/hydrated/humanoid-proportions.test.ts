// The adult woman's proportions (#561), measured on the real Female_Ranger rig: her Head joint lands where 1.70 m needs it,
// joints keep their rotations, her feet stay on the ground and the sockets measured from the rest pose follow.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { Accessor, Document, type Node } from "@gltf-transform/core";
import { RANGER_FEMALE_HEAD, RANGER_FEMALE_PROPORTIONS, followHead, reproportionDocument, reproportionSockets } from "../../src/humanoid-proportions.js";

const repository = path.resolve(import.meta.dir, "../..");
const RIG = path.join(repository, "assets/canonical/quaternius.modular-character-outfits-fantasy-standard.female-ranger-gltf/Female_Ranger.gltf");
const skip = (await readFile(RIG, "utf8")).startsWith("version https://git-lfs") && process.env.ASSET_TOOLING_REQUIRE_HYDRATED_STORAGE !== "1"
  ? "Git LFS payloads are not hydrated; run 'git lfs pull' or set ASSET_TOOLING_REQUIRE_HYDRATED_STORAGE=1" : false;

async function rig() {
  const gltf = JSON.parse(await readFile(RIG, "utf8"));
  const document = new Document();
  const nodes: Node[] = gltf.nodes.map((source: { name: string; translation?: number[]; rotation?: number[]; scale?: number[] }) => {
    const node = document.createNode(source.name);
    if (source.translation) node.setTranslation(source.translation as [number, number, number]);
    if (source.rotation) node.setRotation(source.rotation as [number, number, number, number]);
    return node;
  });
  gltf.nodes.forEach((source: { children?: number[] }, index: number) => source.children?.forEach((child) => nodes[index]!.addChild(nodes[child]!)));
  const skin = document.createSkin();
  for (const index of gltf.skins[0].joints as number[]) skin.addJoint(nodes[index]!);
  skin.setInverseBindMatrices(document.createAccessor().setType(Accessor.Type.MAT4).setArray(new Float32Array(16 * skin.listJoints().length)));
  return { document, skin };
}

test("the woman's Head joint reaches 1.69 m's height, with her rotations and ground contact kept", { skip }, async () => {
  const { document, skin } = await rig();
  const rotations = new Map(skin.listJoints().map((joint) => [joint.getName(), [...joint.getWorldRotation()]]));
  const change = reproportionDocument(document, RANGER_FEMALE_PROPORTIONS);
  assert.ok(Math.abs(change.get("Head")!.before[1] - 1.549) < .01, "the rig is the one the constant was solved on");
  assert.ok(Math.abs(change.get("Head")!.after[1] - 1.476) < .006, `Head at ${change.get("Head")!.after[1]}`);
  assert.ok(Math.abs(change.get("ball_l")!.after[1] - change.get("ball_l")!.before[1]) < 1e-6, "feet stay on the ground");
  // #846: against the male Ranger rig (shoulder span 0.384 m, hand 0.180 m to the middle finger's last joint), her
  // shoulders are about 79% and her hand 84%, not the 71% and 70% the source-relative scaling gave. #846 owner review:
  // her collarbones are 1.08 long, so her shoulders are about 84% of his.
  const between = (a: string, b: string, when: "before" | "after") =>
    Math.hypot(...[0, 1, 2].map((axis) => change.get(a)![when][axis]! - change.get(b)![when][axis]!));
  const span = between("upperarm_l", "upperarm_r", "after");
  assert.ok(span > .315 && span < .33, `shoulder span ${span}`);
  // #846 owner review: her hips were wider than her shoulders. Her pelvis is 0.8 as wide side to side (its depth kept),
  // so her hip joints sit 0.8 as far apart as her source's, front to back where they were.
  const hips = between("thigh_l", "thigh_r", "after") / between("thigh_l", "thigh_r", "before");
  assert.ok(Math.abs(hips - .8) < .02, `hip joints ${hips} of her source's spacing`);
  const hand = Math.hypot(...[0, 1, 2].map((axis) => change.get("middle_03_l")!.after[axis]! - change.get("hand_l")!.after[axis]!));
  // #846 owner review: her hand is now about 77% of his (0.9 of her source's 86%).
  assert.ok(Math.abs(hand / .18 - .77) < .02, `hand ${hand}`);
  for (const joint of skin.listJoints()) {
    const expected = rotations.get(joint.getName())!;
    const agreement = Math.abs(joint.getWorldRotation().reduce((sum, value, index) => sum + value * expected[index]!, 0));
    assert.ok(agreement > .99999, joint.getName());
  }
  // Each inverse bind matrix undoes its joint's new rest translation.
  skin.listJoints().forEach((joint, index) => {
    const m = skin.getInverseBindMatrices()!.getElement(index, []);
    const [x, y, z] = joint.getWorldTranslation();
    assert.ok(Math.abs(m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) < 1e-3, joint.getName());
  });
});

test("rest-pose sockets and head-mounted pieces follow the change", { skip }, async () => {
  const { document } = await rig();
  const change = reproportionDocument(document, RANGER_FEMALE_PROPORTIONS);
  const original = JSON.parse(await readFile(path.join(repository, "assets/descriptors/humanoid.ranger.female.sockets.json"), "utf8"));
  const { sockets } = reproportionSockets(original, change, RANGER_FEMALE_PROPORTIONS);
  const find = (list: typeof sockets, id: string) => list.find((socket: { id: string }) => socket.id === id)!;
  const drop = change.get("Head")!.before[1] - change.get("Head")!.after[1];
  assert.ok(Math.abs((find(sockets, "head.hair").translation[1]! - find(original.sockets, "head.hair").translation[1]!) - drop) < .002, "the hair socket follows the head down");
  assert.ok(Math.abs(find(sockets, "hand_r.weapon").translation[1]! - find(original.sockets, "hand_r.weapon").translation[1]! * RANGER_FEMALE_PROPORTIONS.hand![1]) < 1e-9, "hand sockets follow the palm");
  assert.deepEqual(find(sockets, "back.stowed").translation, find(original.sockets, "back.stowed").translation, "joint-frame sockets stay");

  // A head-mounted piece moves with the Head joint and takes the head's scale about it (#846).
  const hair = new Document();
  const headBefore = change.get("Head")!.before;
  const piece = hair.createNode("hair").setTranslation([headBefore[0], headBefore[1] + .2, headBefore[2]]);
  hair.createScene().addChild(piece);
  followHead(hair, change, RANGER_FEMALE_PROPORTIONS);
  assert.ok(Math.abs(piece.getTranslation()[1] - (headBefore[1] - drop + .2 * RANGER_FEMALE_HEAD)) < 1e-6);
  assert.ok(Math.abs(piece.getScale()[0] - RANGER_FEMALE_HEAD) < 1e-9, "the piece shrinks with the head");
});
