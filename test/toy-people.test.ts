// The toy people without Blender (docs/toy-people.md): the cast wears parts the wardrobe has, plays clips the kit has, and its clips stand on the ground
// and keep the hands out of the head on every skeleton. The finished kit is tested in test/blender/toy-people.
import assert from "node:assert/strict";
import test from "node:test";
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { denseClip, jointIndex, qinv, qmul, restPoseOf, rigOf, rotate, sub, worldOf, type V3 } from "../src/skeletal-clip.js";
import { TOY_PALETTE, TOY_PEOPLE, TOY_SKELETON_OF, TOY_SLOTS, toyParts } from "../src/toy-people-cast.js";
import { TOY_GAITS, TOY_SKELETONS, toyClips, type ToySkeleton } from "../src/toy-people-clips.js";
import { TOY_MOTIONS, fitToyClip, readMotions, toyFigure } from "../src/toy-people-fit.js";
import { renderToyPeopleHtml, writeToyPeopleData } from "../src/toy-people-page.js";
import { toyRig, type ToyJoint } from "../src/toy-people.js";

const read = (file: string) => readFile(new URL(`../${file}`, import.meta.url), "utf8");

test("everybody wears parts of the wardrobe, holds a tool of the kit and moves by its clips", async () => {
  const wardrobe = await read("adapters/blender/toy_people_wardrobe.py"), tools = new Set([...(await read("adapters/blender/toy_people_props.py")).matchAll(/^@prop\("([\w-]+)"\)/gm)].map((match) => match[1]));
  const known = (part: string) => {
    const [kind, name, flat] = part.split(".");
    // Families the wardrobe makes in a loop over a table have their names in it.
    return wardrobe.includes(`"${part}"`) || wardrobe.includes(`"${kind}.${name}"`) || (["head", "brows", "hair", "beard"].includes(kind!) && wardrobe.includes(`PARTS[f"${kind}.{`) && new RegExp(`"${name}"`).test(wardrobe) && (flat === undefined || flat === "hat"));
  };
  assert.equal(new Set(TOY_PEOPLE.map(({ id }) => id)).size, TOY_PEOPLE.length);
  for (const person of TOY_PEOPLE) {
    for (const part of toyParts(person)) assert.ok(known(part), `${person.id} wears ${part}`);
    const clips = new Set(toyClips(TOY_SKELETON_OF[person.build]).map(({ name }) => name));
    for (const clip of [person.walk, person.idle]) assert.ok(clips.has(clip), `${person.id} plays ${clip}`);
    if (person.tool) assert.ok(tools.has(person.tool), `${person.id} holds ${person.tool}`);
    for (const [slot, colour] of Object.entries(person.colours)) { assert.ok((TOY_SLOTS as readonly string[]).includes(slot), slot); assert.match(colour, /^#[0-9a-f]{6}$/); }
  }
  for (const skeleton of TOY_SKELETONS) for (const { name, holds } of toyClips(skeleton)) for (const tool of Object.values(holds ?? {})) assert.ok(tools.has(tool!), `${name} holds ${tool}`);
  assert.ok(Object.values(TOY_PALETTE).flat().every((colour) => /^#[0-9a-f]{6}$/.test(colour)));
});

/** The skeletons as the recipe lays them, read from its tables. */
async function joints(skeleton: ToySkeleton): Promise<ToyJoint[]> {
  const source = await read("adapters/blender/toy_people_shapes.py"), table = new RegExp(`"${skeleton}": \\{([\\s\\S]*?)\\n    \\}`).exec(source)![1]!;
  const at = new Map<string, V3>([["root", [0, 0, 0]]]);
  for (const [, name, x, y, z] of table.matchAll(/"(\w+)": \(([-.\d]+), ([-.\d]+), ([-.\d]+)\)/g)) {
    at.set(name!, [Number(x), Number(y), Number(z)]);
    if (name!.endsWith("_l")) at.set(`${name!.slice(0, -2)}_r`, [-Number(x), Number(y), Number(z)]);
  }
  const chain: Record<string, string> = { pelvis: "root", spine_01: "pelvis", spine_02: "spine_01", spine_03: "spine_02", neck_01: "spine_03", Head: "neck_01", eyes: "Head" };
  for (const s of ["l", "r"]) for (const [a, b] of [["clavicle", "spine_03"], ["upperarm", "clavicle"], ["lowerarm", "upperarm"], ["hand", "lowerarm"], ["middle_01", "hand"], ["middle_02", "middle_01"], ["thumb_01", "hand"], ["thumb_02", "thumb_01"], ["thigh", "pelvis"], ["calf", "thigh"], ["foot", "calf"], ["ball", "foot"]] as const) chain[`${a}_${s}`] = at.has(b) ? b : `${b}_${s}`;
  return [{ name: "root", parent: null, at: [0, 0, 0] }, ...Object.entries(chain).map(([name, parent]) => ({ name, parent, at: at.get(name)! }))];
}

const motions = await readFile(new URL(`../${TOY_MOTIONS}`, import.meta.url)), pointer = motions.subarray(0, 24).toString("latin1").startsWith("version https://git-lfs");
test("the clips keep planted feet still and the hands out of the big head", { skip: pointer ? "requires the hydrated motions (git lfs pull --include=assets/authored/toy-people/**)" : false, timeout: 60_000 }, async () => {
  const document = await new NodeIO().readBinary(new Uint8Array(motions)), humanoid = rigOf(document), animations = new Map(document.getRoot().listAnimations().map((animation) => [animation.getName(), animation]));
  const recorded = readMotions(document, humanoid, (name) => denseClip(humanoid, animations.get(name)!)), chosen = ["Idle", "Walk", "Run", "Drink", "Take_Photo", "Cheer", "Sweep", "Carry_Walk", "Hoe", "Death"];
  for (const skeleton of TOY_SKELETONS) {
    const figure = toyFigure(toyRig(await joints(skeleton), humanoid), skeleton), { rig } = figure, rest = worldOf(rig, restPoseOf(rig)), head = jointIndex(rig, "Head"), skull = figure.solids[0]!, speeds: number[] = [];
    // The shared joints rest with the shared axes: the humanoid kit's clips turn them as they are.
    for (const [k, name] of rig.names.entries()) if (humanoid.index.has(name)) assert.ok(Math.abs(rest.r[k]!.reduce((sum, v, i) => sum + v * worldOf(humanoid, restPoseOf(humanoid)).r[jointIndex(humanoid, name)]![i]!, 0)) > .9999, name);
    for (const spec of toyClips(skeleton).filter(({ name }) => chosen.includes(name))) {
      const { clip, feet, velocity } = fitToyClip(recorded, figure, spec);
      if (feet) assert.ok(feet.slide < .012, `${skeleton} ${spec.name}: a planted foot slides ${feet.slide}`);
      if ((TOY_GAITS as readonly string[]).includes(spec.name)) speeds.push(Math.hypot(...velocity));
      let deepest = 1;
      for (const pose of clip.poses) {
        const world = worldOf(rig, pose), turned = qmul(world.r[head]!, qinv(rest.r[head]!));
        for (const side of ["l", "r"]) { const p = sub(rotate(qinv(turned), sub(world.p[jointIndex(rig, `hand_${side}`)]!, world.p[head]!)), skull.at); deepest = Math.min(deepest, Math.hypot(...p.map((v, i) => v / skull.half[i]!))); }
      }
      assert.ok(deepest > .93, `${skeleton} ${spec.name}: a wrist goes into the head (${deepest.toFixed(2)})`);
    }
    assert.ok(speeds[0]! > 0 && speeds.at(-1)! > 2 * speeds[0]!, `${skeleton}: a run is faster than a walk`);
  }
});

test("the page has every element its client looks up, and says so when there is no release", async () => {
  const html = renderToyPeopleHtml(), client = await read("src/browser/toy-people.ts"), wanted = [...client.matchAll(/\$(?:<\w+>)?\("([\w-]+)"\)/g)].map((match) => match[1]!);
  assert.ok(wanted.length > 10);
  for (const id of wanted) assert.ok(html.includes(`id="${id}"`), id);
  const root = await mkdtemp(path.join(os.tmpdir(), "toy-people-page-"));
  try {
    const outDir = path.join(root, "page"), from = path.join(root, "kits", "toy-people");
    assert.equal(await writeToyPeopleData({ outDir }), false);
    assert.equal(await readFile(path.join(outDir, "data.json"), "utf8"), "null\n");
    const entries = [
      { key: "toy-people.person.a", variant: "default", files: ["a.glb", "a.toy-people.json"], textures: ["t.ktx2"], bytes: 1 },
      { key: "toy-people.clips.adult", variant: "everyday", files: ["c.glb", "c.animation-catalogue.json", "c.humanoid-sockets.json"], textures: [], bytes: 1 },
      { key: "toy-people.wardrobe", variant: "man", files: ["w.glb"], textures: ["t.ktx2"], bytes: 1 },
    ];
    await mkdir(from, { recursive: true });
    for (const file of new Set(entries.flatMap(({ files, textures }) => [...files, ...textures]))) await writeFile(path.join(from, file), file);
    await writeFile(path.join(from, "toy-people.index.json"), JSON.stringify({ entries }));
    assert.equal(await writeToyPeopleData({ outDir, source: path.join(root, "kits") }), true);
    const data = JSON.parse(await readFile(path.join(outDir, "data.json"), "utf8"));
    assert.deepEqual([data.descriptor, data.catalogues, data.sockets, data.files], ["a.toy-people.json", { adult: "c.animation-catalogue.json" }, { adult: "c.humanoid-sockets.json" }, { "toy-people.person.a/default": "a.glb", "toy-people.clips.adult/everyday": "c.glb" }]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
