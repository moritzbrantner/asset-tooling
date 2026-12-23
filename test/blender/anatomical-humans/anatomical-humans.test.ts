// The anatomical humans (docs/anatomical-humans.md). The motion and skirt tests need a Blender and the hydrated clip
// libraries. The last test builds a person and reads the files back as a game would; it runs only where
// `bun scripts/install-anatomical-humans.ts` has installed MPFB and the MakeHuman assets, which CI does not download.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NodeIO, type Animation, type Document, type Node } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { AUTHORED, LIBRARIES, PROFILE, RECIPES, ROOT, readClips, readSources, run, takesOf } from "../../../scripts/anatomical-humans.ts";
import { clothStore } from "../../../scripts/build-anatomical-humans.ts";
import { lookShows, readDesign, readGarments } from "../../../scripts/garment-looks.ts";

const blender = process.env.ASSET_TOOLING_BLENDER;
const pointer = async (file: string) => (await readFile(file)).subarray(0, 40).toString().startsWith("version https://git-lfs");
const skip = !blender ? "set ASSET_TOOLING_BLENDER" : (await Promise.all(LIBRARIES.map(pointer))).some(Boolean) ? "requires the hydrated clip libraries (git lfs pull)" : false;

async function inBlender(body: string): Promise<any> {
  const script = `import sys, json, math\nsys.path.insert(0, ${JSON.stringify(path.dirname(RECIPES[0]!))})\nimport bpy\nfrom mathutils import Matrix, Quaternion, Vector\nimport library_motion as lm\nFILES = ${JSON.stringify(LIBRARIES)}\n${body}`;
  const output = await run(blender!, ["-b", "--factory-startup", "--python-exit-code", "1", "--python-expr", script]);
  return JSON.parse(output.split("\n").find((line) => line.startsWith("RESULT "))!.slice(7));
}

test("every take the clips play is pinned, and every clip they follow exists", async () => {
  const [clips, sources] = await Promise.all([readClips(), readSources()]);
  assert.deepEqual(takesOf(clips), Object.keys(sources.takes.files).sort());
  for (const recipe of RECIPES) assert.ok(existsSync(recipe), recipe);
  for (const [name, clip] of Object.entries(clips)) if (clip.after) assert.ok(clips[clip.after], `${name} follows ${clip.after}`);
});

test("every villager's clothes are kept for the release", async () => {
  const people = (await readdir(path.join(AUTHORED, "people"))).map((file) => path.basename(file, ".json"));
  assert.deepEqual((await readdir(path.dirname(clothStore("man")))).sort(), people.map((person) => path.basename(clothStore(person))).sort());
});

test("everyone wears a garment and a look that exist, and a look's colours are light a cloth can reflect", async () => {
  const garments = await readGarments();
  for (const file of await readdir(path.join(AUTHORED, "people"))) {
    for (const worn of (await readDesign(path.basename(file, ".json"))).garments) if ("garment" in worn) assert.ok(garments[worn.garment]?.looks[worn.look], `${file}: ${worn.garment}.${worn.look}`);
  }
  const colours = (value: unknown): number[][] => Array.isArray(value) && value.every((x) => typeof x === "number") ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(colours) : [];
  for (const [garment, { looks }] of Object.entries(garments)) {
    for (const [name, look] of Object.entries(looks)) for (const colour of colours(look)) assert.ok(colour.length === 3 && colour.every((x) => x > 0 && x < 0.7), `${garment}.${name}: ${colour}`);
  }
  assert.deepEqual(lookShows(garments.gown!.looks.madder!), []);
  assert.deepEqual(lookShows({ cut: { sleeve: 0, vee: 0.1, slit: {} } }), ["under.arms", "under.chest", "under.legs"]);
});

test("every hold is like a hand people were measured to have", { skip, timeout: 120_000 }, async () => {
  const found = await inBlender(`
import hand_grips as hg, human_clips as hc, measured_grips as mg
hands = mg.hands()
print("RESULT " + json.dumps({"holds": {p: [h.get("like"), "radius" in h] for p, h in hg.HOLDS.items()}, "props": [p in hc.PROPS for p in hg.HOLDS], "whole": [p in hg.HOLDS for p in hg.WHOLE],
    "hands": {k: [v["people"], [b for f in ("index", "middle", "ring", "pinky") for b in v[f]]] for k, v in hands.items()}}))
`);
  assert.ok(found.props.every(Boolean) && found.whole.every(Boolean));
  for (const [prop, [like, handle]] of Object.entries(found.holds) as [string, [string | null, boolean]][]) assert.ok(!handle || like !== null && like in found.hands, `${prop} is held like ${like}`);
  for (const [task, [people, bends]] of Object.entries(found.hands) as [string, [number, number[]]][]) {
    assert.ok(people > 20 && bends.length === 8 && bends.every((bend) => bend > -10 && bend < 110), `${task}: ${bends}`);
  }
});

test("a look cuts and dyes a pattern where it says, at true size", { skip, timeout: 300_000 }, async () => {
  const found = await inBlender(`
import numpy as np, human_clips as hc, garment_patterns as gp, garment_looks as gl, runpy, os
library = lm.Library(FILES[:1])
rig = library.clips["Consume"][0].rig
for j, n in lm.joint_names(rig).items(): rig.data.bones[n].name = j
# A skirt 0.8 m long and 1.2 m round, hanging straight.
cloth = hc.lathe("skirt", [(1.2 / math.tau, 1.0 - .1 * i) for i in range(9)], hc.wood(), 40)
uv, size, boxes = gp.lay_flat(cloth, "skirt", rig)
cloth.data.uv_layers[0].data.foreach_set("uv", uv.astype(np.float32).ravel())
chart = gl.chart(cloth, {"size": size, "boxes": boxes}, "skirt", rig, 256)
painters = runpy.run_path(os.path.join(sys.path[0], "resident_clothing.py"), run_name="painters")
plain = {"fabric": "wool", "ground": [.2, .05, .05]}
whole = gl.paint(chart, plain, painters)
cut = gl.paint(chart, {**plain, "cut": {"hem": .2, "slit": {"high": .6, "wide": .2}}, "halves": [.05, .05, .2]}, painters)
points = np.array([v.co[:] for v in cloth.data.vertices])[[l.vertex_index for l in cloth.data.loops]]
def at(image, x, y, z):
    i = np.linalg.norm(points - np.array((x, y, z)), axis=1).argmin()
    u, v = uv[i] * 256
    return image[int(np.clip(v, 1, 254)), int(np.clip(u, 1, 254))].tolist()
r = 1.2 / math.tau
print("RESULT " + json.dumps({"size": size, "sheet": [(boxes[0][2] - boxes[0][0]) * size, (boxes[0][3] - boxes[0][1]) * size], "uv": [uv.min(), uv.max()],
  "whole": whole[..., 3].min(), "slit": at(cut, 0, -r, .3), "high": at(cut, 0, -r, .9), "hem": at(cut, r, 0, .3), "left": at(cut, r, 0, .7), "right": at(cut, -r, 0, .7)}))`);
  assert.ok(Math.abs(found.sheet[0] - 1.2) < 0.03 && Math.abs(found.sheet[1] - 0.8) < 0.02, `the cloth lies ${found.sheet} m large`);
  assert.ok(found.uv[0] >= 0 && found.uv[1] <= 1);
  assert.equal(found.whole, 1, "an uncut look has holes");
  assert.ok(found.slit[3] < 0.5 && found.hem[3] < 0.5, "the slit or the hem was not cut");
  assert.ok(found.high[3] === 1 && found.left[3] === 1, "cloth is missing above the cuts");
  assert.ok(found.left[2] > found.left[0] && found.right[0] > found.right[2], "the halves are swapped");
});

test("motion moves onto a rig of other proportions with its feet planted", { skip, timeout: 300_000 }, async () => {
  const found = await inBlender(`
library = lm.Library(FILES)
# The second library's rig, a fifth taller with shorter arms, stands in for a person of other proportions.
rig = library.clips["Consume"][0].rig
person = rig.copy(); person.data = rig.data.copy(); person.animation_data_clear(); bpy.context.scene.collection.objects.link(person)
person.scale = (1.2, 1.2, 1.2); bpy.context.view_layer.update()
rest = lm.Rest(person)
def poses(name, mirror=False, stance=1.0):
    source, frames = library.sample(name)
    return lm.transfer(rest, source, lm.mirror(source, frames) if mirror else frames, stance)
idle, narrow = poses("Idle_Loop"), poses("Idle_Loop", stance=.5)
torch, mirrored = poses("Idle_Torch_Loop"), poses("Idle_Torch_Loop", True)
held = lm.layer(narrow, mirrored, ["arm.r"], hold=0)
def feet(ps): return [[list(p.solve()[f"foot_{s}"]) for s in "lr"] for p in ps]
def turned(a, b):
    angle = a.rotation_difference(b).angle
    return math.degrees(min(angle, math.tau - angle))
action = lm.bake(person, "held", held)
bpy.context.scene.frame_set(7); bpy.context.view_layer.update()
baked = {j: (person.matrix_world @ person.pose.bones[n].matrix).to_translation() for j, n in rest.names.items()}
wanted = held[7].solve()
print("RESULT " + json.dumps({
  "idle": feet(idle), "narrow": feet(narrow),
  "torch": {s: torch[0].solve()[f"hand_{s}"].z for s in "lr"}, "mirrored": {s: mirrored[0].solve()[f"hand_{s}"].z for s in "lr"},
  "held": {s: held[0].solve()[f"hand_{s}"].z for s in "lr"},
  "seam": max(turned(narrow[0].turns[j], narrow[-1].turns[j]) for j in lm.JOINTS),
  "ankle": rest.at["foot_l"].z, "baked": max((baked[j] - wanted[j]).length for j in lm.JOINTS)}))`);
  const distance = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
  for (const frames of [found.idle, found.narrow] as number[][][][]) {
    for (const side of [0, 1]) assert.ok(Math.max(...frames.map((frame) => distance(frame[side]!, frames[0]![side]!))) < 0.001, "a standing foot slides");
  }
  assert.ok(Math.abs(found.idle[0][0][2] - found.ankle) < 0.03, "the feet do not stand on the ground");
  const apart = (frames: number[][][]) => distance(frames[0]![0]!, frames[0]![1]!);
  assert.ok(apart(found.narrow) < 0.6 * apart(found.idle), "the stance is not narrower");
  assert.ok(found.torch.l > found.torch.r + 0.2 && found.mirrored.r > found.mirrored.l + 0.2, "mirroring does not change hands");
  assert.ok(Math.abs(found.held.r - found.mirrored.r) < 0.12 && found.held.l < found.held.r - 0.2, "the layer does not raise the right hand alone");
  assert.ok(found.seam < 1, `the library loop itself jumps by ${found.seam} degrees`);
  assert.ok(found.baked < 0.0005, `the keys are ${found.baked} m off the solved pose`);
});

test("work loops with both feet still and both fists on the tool", { skip, timeout: 300_000 }, async () => {
  const found = await inBlender(`
import human_clips as hc
library = lm.Library(FILES[:1])
rig = library.clips["Consume"][0].rig
rig["mouth"] = [0, -.1, 1.6]; rig["leg_radii"] = [.08, .06, .04]
part = {"base": {"clip": "TreeChopping_Loop", "loop": .4}, "seconds": 2, "grip": {}}
clips = {"broom": {**part, "props": [{"prop": "broom", "haft": {"lead": "r", "ground": True, "length": 1.75}}]},
         "axe": {**part, "props": [{"prop": "axe", "haft": {"lead": "r", "lift": 20, "apart": .16}}, {"prop": "block", "struck": {"edge": [0, .115, .5], "top": .69}}]}}
studio, out = hc.Studio(rig, library, clips), {}
for name, spec in clips.items():
    poses, props, _ = studio.build(spec)
    _, joint, seat = props[0]
    off, feet, heads = 0, 0, []
    for p in poses:
        tool = hc.hand_matrix(p, joint[-1]) @ seat
        along = (tool.to_quaternion() @ Vector((0, 0, 1))).normalized()
        for s in "lr":
            to = studio.fist(p, s) - tool.to_translation()
            off = max(off, (to - along * to.dot(along)).length)
        heads.append((tool @ Vector((0, 0, 1.75 if name == "broom" else .5))).z)
        feet = max(feet, *((p.at[f"foot_{s}"] - poses[0].solve()[f"foot_{s}"]).length for s in "lr"))
    last = max((poses[0].turns[j].rotation_difference(poses[-1].turns[j]).angle % math.tau) for j in lm.JOINTS)
    out[name] = {"off": off, "feet": feet, "low": min(heads), "high": max(heads), "seam": min(last, math.tau - last)}
    out[name]["world"] = props[-1][1] is None
print("RESULT " + json.dumps(out))`);
  for (const name of ["broom", "axe"]) {
    assert.ok(found[name].off < 0.012, `${name}: a fist is ${found[name].off} m off the shaft`);
    assert.ok(found[name].feet < 0.001, `${name}: a foot moves ${found[name].feet} m`);
    assert.ok(found[name].seam < 1e-3, `${name}: the loop does not close`);
  }
  assert.ok(Math.abs(found.broom.low - 0.02) < 0.03 && found.broom.high < 0.08, `the broom leaves the ground: ${found.broom.low} to ${found.broom.high}`);
  assert.ok(found.axe.world && !found.broom.world, "a struck block stands in the world, a broom in the hand");
});

test("skirt joints follow the sheet they are given", { skip, timeout: 300_000 }, async () => {
  const found = await inBlender(`
import numpy as np, skirt_motion, human_clips as hc
library = lm.Library(FILES[:1])
rig = library.clips["Consume"][0].rig
rest = lm.Rest(rig)
cloth = hc.lathe("skirt", [(.17, 1.0), (.2, .8), (.24, .6), (.28, .4), (.32, .2)], hc.wood(), 40)
cloth.parent = rig; cloth.modifiers.new("Armature", "ARMATURE").object = rig
skirt_motion.rig_skirt(rig, cloth, "skirt", 12, 4)
source, frames = library.sample("Consume")
poses = lm.transfer(rest, source, frames)[:3]
lm.bake(rig, "swing", poses)
_, columns, rows, nodes = skirt_motion.spec(rig)
# The whole skirt swung sideways about its waist by ten degrees a frame.
swung = []
for i in range(3):
    turn = np.array(Matrix.Rotation(math.radians(10 * i), 3, "Y")); top = nodes[:, 0].mean(0)
    moved = (nodes - top) @ turn.T + top
    moved[:, 0] = nodes[:, 0]
    for r in range(rows): moved[:, r + 1] = moved[:, r] + (nodes[:, r + 1] - nodes[:, r]) @ turn.T
    swung.append(moved)
skirt_motion.bake(rig, poses, np.array(swung))
errors = []
for i in range(3):
    bpy.context.scene.frame_set(i); bpy.context.view_layer.update()
    hips = rig.matrix_world @ rig.pose.bones[rest.names["pelvis"]].matrix @ rest.matrix["pelvis"].inverted()
    for c in range(columns):
        for r in range(rows):
            bone = rig.pose.bones[skirt_motion.joint("skirt", c, r)]
            along = (rig.matrix_world @ bone.tail - rig.matrix_world @ bone.head).normalized()
            wanted = Vector(swung[i][c, r + 1] - swung[i][c, r]).normalized()
            errors.append(math.degrees(along.angle(wanted)))
weights = [sum(g.weight for g in v.groups) for v in cloth.data.vertices]
print("RESULT " + json.dumps({"worst": max(errors), "weights": [min(weights), max(weights)], "influences": max(len(v.groups) for v in cloth.data.vertices)}))`);
  assert.ok(found.worst < 0.1, `a skirt joint points ${found.worst} degrees off the sheet`);
  assert.ok(found.weights[0] > 0.999 && found.weights[1] < 1.001);
  assert.ok(found.influences <= 4);
});

/** World matrices of a skeleton at a time, from the file alone. */
function posed(document: Document, animation: Animation, seconds: number): Map<Node, number[]> {
  const saved = new Map(document.getRoot().listNodes().map((node) => [node, { t: node.getTranslation(), r: node.getRotation(), s: node.getScale() }]));
  for (const channel of animation.listChannels()) {
    const node = channel.getTargetNode(), sampler = channel.getSampler()!, times = sampler.getInput()!.getArray()!;
    const property = channel.getTargetPath();
    if (!node || property === "weights") continue;
    let key = 0;
    while (key < times.length - 1 && times[key + 1]! <= seconds + 1e-4) key++;
    const value: number[] = [];
    sampler.getOutput()!.getElement(key, value);
    if (property === "translation") node.setTranslation(value as [number, number, number]);
    else if (property === "rotation") node.setRotation(value as [number, number, number, number]);
    else if (property === "scale") node.setScale(value as [number, number, number]);
  }
  const world = new Map([...saved.keys()].map((node) => [node, [...node.getWorldMatrix()]]));
  for (const [node, { t, r, s }] of saved) node.setTranslation(t).setRotation(r).setScale(s);
  return world;
}

const apply = (m: number[], p: number[]) => [0, 1, 2].map((i) => m[i]! * p[0]! + m[4 + i]! * p[1]! + m[8 + i]! * p[2]! + m[12 + i]!);
const rows = (m: number[][], p: number[]) => [0, 1, 2].map((i) => m[i]![0]! * p[0]! + m[i]![1]! * p[1]! + m[i]![2]! * p[2]! + m[i]![3]!);

const uninstalled = skip || (existsSync(path.join(PROFILE, "installed")) ? false : "run `bun scripts/install-anatomical-humans.ts`");
test("a built person drinks: read from the exported files, the tankard's rim is at the mouth", { skip: uninstalled, timeout: 600_000 }, async () => {
  const out = await mkdtemp(path.join(os.homedir(), ".anatomical-humans-"));
  try {
    await run("bun", [path.join(ROOT, "scripts/build-anatomical-humans.ts"), "--out", out, "--person", "man,woman", "--clips", "Drink", "--cloth", "none"]);
    for (const id of ["human.man", "human.woman"]) {
      const record = JSON.parse(await readFile(path.join(out, `${id}.clips.json`), "utf8"));
      const document = await new NodeIO().registerExtensions([KHRTextureBasisu]).read(path.join(out, `${id}.glb`));
      const drink = record.clips.Drink, held = drink.props[0];
      assert.ok(drink.fingersOn["tankard.r"] >= 4 && drink.skinInPropMm < 1.5 && drink.reachMm < 20, `${id} does not hold the tankard: ${JSON.stringify(drink)}`);
      const seeThrough = document.getRoot().listMaterials().filter((material) => material.getAlphaMode() === "BLEND").map((material) => material.getName());
      const garment = id === "human.man" ? "tunic" : "gown", mesh = (name: string) => document.getRoot().listNodes().find((item) => item.getName() === name)?.getMesh();
      assert.equal(record.wears[garment], id === "human.man" ? "forester" : "madder");
      for (const region of ["under.arms", "under.chest", ...(id === "human.man" ? [] : ["under.legs"])]) assert.ok(mesh(region), `${id} has no ${region}`);
      for (const piece of [garment, `${garment}.skirt`]) {
        const [primitive] = mesh(piece)!.listPrimitives();
        assert.ok(primitive!.getAttribute("COLOR_0"), `${id}: ${piece} has no shade`);
        assert.equal(primitive!.getMaterial()!.getName(), piece);
        assert.ok(primitive!.getMaterial()!.getDoubleSided());
      }
      assert.equal(seeThrough.length, 2, `only brows and lashes are blended, not ${seeThrough.join(", ")}`);
      const animation = document.getRoot().listAnimations().find((item) => item.getName() === "Drink")!;
      const node = (name: string) => document.getRoot().listNodes().find((item) => item.getName() === name)!;
      const at = (seconds: number) => {
        const world = posed(document, animation, seconds);
        const mouth = apply(world.get(node(record.mouth.joint))!, record.mouth.position);
        const rim = apply(world.get(node(held.joint))!, rows(held.matrix, drink.lip));
        return Math.hypot(...mouth.map((x, i) => x - rim[i]!));
      };
      assert.ok(at(drink.contactSeconds[0] + 0.3) < 0.006, `${id}: the rim is ${at(drink.contactSeconds[0] + 0.3)} m from the mouth`);
      assert.ok(at(0) > 0.3, `${id}: the tankard starts at the mouth`);
    }
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
