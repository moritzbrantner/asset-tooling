// Dress Leaves on a real Blender (docs/geometry-nodes.md#dress-leaves): a tree and an ivy get their pictures, a later step
// and the levels of detail keep them.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Vector3 } from "three";
import { Document, NodeIO, type Primitive } from "@gltf-transform/core";
import { runGeometryNodeGroup } from "../../../src/geometry-nodes.ts";
import { buildStudioLods } from "../../../scripts/studio-lods.ts";

const skip = (!process.env.ASSET_TOOLING_BLENDER || !process.env.BLENDER_TESTS) && "set BLENDER_TESTS and ASSET_TOOLING_BLENDER";
const io = new NodeIO();
type Input = { glb: string; sidecar?: string };
type Card = { places: Vector3[]; uvs: [number, number][] };

/** The cards of a primitive of loose quads or folded cards, in the mesh's order: the corners that hang together by place. */
function cards(part: Primitive): Card[] {
  const at = part.getAttribute("POSITION")!, uv = part.getAttribute("TEXCOORD_0")!, indices = [...part.getIndices()!.getArray()!];
  const named = new Map<string, number>(), up: number[] = [];
  const root = (place: number): number => up[place] === place ? place : root(up[place]!);
  const places = indices.map(index => {
    const key = at.getElement(index, []).join();
    if (!named.has(key)) named.set(key, up.push(up.length) - 1);
    return named.get(key)!;
  });
  for (let i = 0; i < places.length; i += 3) for (const k of [1, 2]) up[root(places[i + k]!)] = root(places[i]!);
  const found = new Map<number, Card>();
  indices.forEach((index, i) => {
    const key = root(places[i]!), card = found.get(key) ?? { places: [], uvs: [] };
    found.set(key, card);
    card.places.push(new Vector3().fromArray(at.getElement(index, [])));
    card.uvs.push(uv.getElement(index, []) as [number, number]);
  });
  return [...found.values()];
}
const parts = async (glb: string) => (await io.read(glb)).getRoot().listMeshes().flatMap(mesh => mesh.listPrimitives());
const part = async (glb: string, material: string) => (await parts(glb)).find(each => each.getMaterial()!.getName() === material)!;
/** A card's corner at a side and an end of its picture, whichever part of the texture it shows. */
const corner = ({ places, uvs }: Card, u: 0 | 1, v: 0 | 1) => {
  const end = [u, v].map((side, axis) => (side ? Math.max : Math.min)(...uvs.map(uv => uv[axis]!)));
  return places[uvs.findIndex(uv => uv.every((value, axis) => Math.abs(value - end[axis]!) < 1e-4))]!;
};
/** How wide a card is for its length: its lower edge over its side. glTF's V runs down the picture, so its foot is at 1. */
const shape = (card: Card) => corner(card, 0, 1).distanceTo(corner(card, 1, 1)) / corner(card, 0, 1).distanceTo(corner(card, 0, 0));
const foot = (card: Card) => corner(card, 0, 1).clone().add(corner(card, 1, 1)).divideScalar(2);

test("Dress Leaves puts sprigs on a tree's cards and leaves on ivy's, and later steps and levels keep them", { skip, timeout: 1200000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "dress-leaves-"));
  try {
    const nodes: object[] = [];
    const run = async (id: string, group: string, values: Record<string, number | boolean | number[]>, geometry: Record<string, Input> = {}) => {
      const { outputs } = await runGeometryNodeGroup({ schemaVersion: 1, group, values, geometry }, { outputDirectory: join(root, id), baseDirectory: root, cacheDirectory: join(root, "cache") });
      nodes.push({ id, group, request: { geometry }, outputs: Object.entries(outputs).map(([socket, { glb, summary }]) => ({ socket, key: socket.toLowerCase(), glb, summary })) });
      return Object.fromEntries(Object.entries(outputs).map(([socket, { glb, sidecar }]) => [socket, { glb: glb.path, sidecar: sidecar.path }]));
    };
    const tree = await run("tree", "Tree", { Seed: 37, Height: 3.5, "Branch Length": 1.8 });
    const oak = await run("oak", "Dress Leaves", { Leaf: 1, Seed: 4 }, { Mesh: tree.Leaves! });

    // The picture: cut out, seen from both sides, with its own relief.
    const dressed = await part(oak.Mesh!.glb, "Oak Sprig"), look = dressed.getMaterial()!;
    assert.deepEqual([look.getAlphaMode(), look.getAlphaCutoff(), look.getDoubleSided(), look.getBaseColorFactor()], ["MASK", .5, true, [1, 1, 1, 1]]);
    // render-engine reads PNG and KTX2, and no JPEG.
    assert.deepEqual([look.getBaseColorTexture()!.getMimeType(), look.getNormalTexture()!.getMimeType()], ["image/png", "image/png"]);
    const pictures = new URL("../../../adapters/blender/mesh_operations/leaf_pictures/", import.meta.url);
    assert.deepEqual(Buffer.from(look.getBaseColorTexture()!.getImage()!), await readFile(new URL("oak-sprig.png", pictures)));
    assert.deepEqual(Buffer.from(look.getNormalTexture()!.getImage()!), await readFile(new URL("oak-sprig-normal.png", pictures)));

    // The cards: as many, on the same feet, now as wide for their length as the picture, each on one of its four cells.
    const before = cards(await part(tree.Leaves!.glb, "Leaf")), after = cards(dressed);
    const { "oak-sprig": { aspect } } = JSON.parse(await readFile(new URL("leaf-pictures.json", pictures), "utf8"));
    assert.equal(after.length, before.length);
    assert.ok(Math.abs(shape(before[0]!) - .315) < .001, `a card of Tree's: ${shape(before[0]!)}`);
    for (const card of after) assert.ok(Math.abs(shape(card) - aspect) < .002, `a dressed card: ${shape(card)}`);
    const feet = before.map(foot);
    for (const card of after) assert.ok(Math.min(...feet.map(each => each.distanceTo(foot(card)))) < 1e-4, "a card has left its twig");
    const cells = after.map(({ uvs }) => new Set(uvs.map(([u, v]) => Math.floor(u * 2) + 2 * Math.floor(v * 2))));
    assert.ok(cells.every(cell => cell.size === 1), "a card shows two pictures");
    assert.equal(new Set(cells.flatMap(cell => [...cell])).size, 4);

    // Another seed deals other pictures to the same cards, and without Fit Cards they keep their shape.
    const again = cards(await part((await run("again", "Dress Leaves", { Leaf: 1, Seed: 5 }, { Mesh: tree.Leaves! })).Mesh!.glb, "Oak Sprig"));
    assert.deepEqual(again.map(({ places }) => places.length), after.map(({ places }) => places.length));
    assert.notDeepEqual(again.map(({ uvs }) => uvs), after.map(({ uvs }) => uvs));
    const squeezed = cards(await part((await run("squeezed", "Dress Leaves", { Leaf: 0, "Fit Cards": false }, { Mesh: tree.Leaves! })).Mesh!.glb, "Hornbeam Sprig"));
    assert.ok(Math.abs(shape(squeezed[0]!) - .315) < .001);

    // A step after it reads the picture back and writes it again.
    const swaying = (await part((await run("swaying", "Wind Weights", {}, { Part: oak.Mesh! })).Mesh!.glb, "Oak Sprig")).getMaterial()!;
    assert.deepEqual([swaying.getAlphaMode(), swaying.getDoubleSided()], ["MASK", true]);
    assert.deepEqual(swaying.getBaseColorTexture()!.getImage(), look.getBaseColorTexture()!.getImage());

    // Ivy: its cards fit their picture already, and its stalks stay stalks.
    const wall = new Document(), buffer = wall.createBuffer();
    wall.createScene().addChild(wall.createNode().setMesh(wall.createMesh().addPrimitive(wall.createPrimitive()
      .setAttribute("POSITION", wall.createAccessor().setType("VEC3").setArray(new Float32Array([-2, 0, 0, 2, 0, 0, 2, 3, 0, -2, 3, 0])).setBuffer(buffer))
      .setIndices(wall.createAccessor().setType("SCALAR").setArray(new Uint32Array([0, 1, 2, 0, 2, 3])).setBuffer(buffer)))));
    await io.write(join(root, "wall.glb"), wall);
    const stems = await run("stems", "Climbing Stems", { Seed: 3, Foot: [0, 0, 0], Height: 2 }, { Surface: { glb: join(root, "wall.glb") } });
    const bare = await run("ivy", "Ivy Leaves", { Seed: 3, Cards: true }, { Stems: stems.Stems! });
    const ivy = await run("green", "Dress Leaves", { Leaf: 2 }, { Mesh: bare.Mesh! });
    assert.deepEqual((await parts(ivy.Mesh!.glb)).map(each => [each.getMaterial()!.getName(), each.getMaterial()!.getAlphaMode()]).sort(), [["Climber Stem", "OPAQUE"], ["Ivy Leaf", "MASK"]]);
    const corners = async (glb: string, name: string) => [...new Set(cards(await part(glb, name)).flatMap(({ places }) => places.map(place => place.toArray().map(value => value.toFixed(5)).join())))].sort();
    assert.deepEqual(await corners(ivy.Mesh!.glb, "Ivy Leaf"), await corners(bare.Mesh!.glb, "Ivy Leaf"), "an ivy card was reshaped");

    // The levels of detail thin dressed leaves as they thin bare ones, and every level keeps the picture.
    await writeFile(join(root, "geometry.json"), JSON.stringify({ schema: "procgen-studio.geometry-run.v1", nodes: nodes.filter(node => ["tree", "oak"].includes((node as { id: string }).id)) }));
    const kit = await buildStudioLods(root, join(root, "lods"));
    const { assets } = JSON.parse(await readFile(join(kit, "studio.json"), "utf8"));
    const piece = assets.find((asset: { key: string }) => asset.key === "oak");
    assert.deepEqual([piece.profile, piece.lodChain.levels.length], ["leaves", 4]);
    for (const level of ["default", "lod1", "lod2", "lod3"]) {
      const material = (await parts(join(kit, `oak.${level}.gltf`)))[0]!.getMaterial()!;
      assert.deepEqual([material.getAlphaMode(), material.getDoubleSided(), !!material.getNormalTexture()], ["MASK", true, true], level);
    }

    // Without the plain leaves under them: they live on in the dressed ones.
    assert.deepEqual(assets.map((asset: { key: string }) => asset.key).sort(), ["oak", "tree"]);

    // Join Plant makes one piece of wood and leaves, with every triangle of both and their materials, and its levels too.
    const triangles = async (glb: string) => (await parts(glb)).reduce((sum, each) => sum + each.getIndices()!.getCount() / 3, 0);
    const names = async (glb: string) => (await parts(glb)).map(each => each.getMaterial()!.getName());
    for (const [id, wood, leaves, slots] of [["whole", tree.Mesh!, oak.Mesh!, ["Bark", "Oak Sprig"]], ["vine", stems.Mesh!, ivy.Mesh!, ["Climber Stem", "Ivy Leaf", "Climber Stem (leaves)"]]] as const) {
      const joined = (await run(id, "Join Plant", {}, { Wood: wood, Leaves: leaves })).Mesh!.glb;
      assert.equal(await triangles(joined), await triangles(wood.glb) + await triangles(leaves.glb));
      assert.deepEqual((await names(joined)).sort(), [...slots].sort());
      assert.deepEqual(cards(await part(joined, slots[1]!)).map(card => card.uvs), cards(await part(leaves.glb, slots[1]!)).map(card => card.uvs), "a leaf shows another picture");
    }
    await writeFile(join(root, "geometry.json"), JSON.stringify({ schema: "procgen-studio.geometry-run.v1", nodes: nodes.filter(node => !["again", "squeezed", "swaying"].includes((node as { id: string }).id)) }));
    const grove = await buildStudioLods(root, join(root, "whole-lods"));
    const { assets: plants } = JSON.parse(await readFile(join(grove, "studio.json"), "utf8"));
    assert.deepEqual(plants.map((asset: { key: string; profile: string; lodChain: { levels: unknown[] } }) => [asset.key, asset.profile, asset.lodChain.levels.length]), [["whole", "plant", 4], ["vine", "plant", 4]]);
    for (const level of ["default", "lod1", "lod2", "lod3"]) {
      const looks = (await parts(join(grove, `whole.${level}.gltf`))).map(each => [each.getMaterial()!.getName(), each.getMaterial()!.getAlphaMode()]).sort();
      assert.deepEqual(looks, [["Bark", "OPAQUE"], ["Oak Sprig", "MASK"]], level);
    }

    // What it cannot dress it names.
    await assert.rejects(run("wrong", "Dress Leaves", {}, { Mesh: { glb: join(root, "wall.glb") } }), /Dress Leaves: 'Mesh' has no (material slot|UV map)/);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
