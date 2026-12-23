// Pack Atlas (asset-tooling#1263) and Grade Stone (#1264, docs/geometry-nodes.md#mesh-operations) on a real Blender:
// patches whose maps are noise, so that no texel can be taken for another, packed together and read back from the GLBs
// alone, and patches of speckled stone graded. Against the limestone kit's own atlas step both are measured in
// test/blender/limestone-rocks. Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { Document, NodeIO } from "@gltf-transform/core";
import { runGeometryNodeGroup, type GeometryInput, type GeometryNodeValue, type GeometryNodesRunResult } from "../../../src/geometry-nodes.ts";
import { decodePng, encodePng } from "../../../src/lod-bake.js";
import { KINDS, layoutProblems, movedBy, pixelDifference, readBaked, rounded, STONE_CHROMA, STONE_HUE, stoneColour, uvError, wrongTexels, type Baked, type Rect } from "../../atlas-measure.ts";

const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const TIMEOUT = 600_000, SIZE = 256, MARGIN = 2, BORDER = 3;

const once = <T>(make: () => Promise<T>) => { let made: Promise<T> | undefined; return () => (made ??= make()); };
const work = once(() => mkdtemp(path.join(os.tmpdir(), "pack-atlas-test-")));
let runs = 0;
async function run(group: string, geometry: Record<string, GeometryInput>, values: Record<string, GeometryNodeValue> = {}, replay = false) {
  return runGeometryNodeGroup({ schemaVersion: 1, group, values, geometry }, {
    outputDirectory: path.join(await work(), `run-${(runs += 1)}`), baseDirectory: await work(), cacheDirectory: path.join(await work(), "cache"), replay,
  });
}
const pack = (meshes: GeometryInput[], values: Record<string, GeometryNodeValue> = {}, replay = false) =>
  run("Pack Atlas", Object.fromEntries(meshes.map((mesh, index) => [`Mesh ${index + 1}`, mesh])), { "Atlas Size": SIZE, Margin: MARGIN, ...values }, replay);
const output = (result: GeometryNodesRunResult, socket = "Mesh"): GeometryInput => ({ glb: result.outputs[socket]!.glb.path, sidecar: result.outputs[socket]!.sidecar.path });
const read = async (input: GeometryInput) => readBaked(new Uint8Array(await readFile(input.glb)));

// --- Inputs --------------------------------------------------------------------------------------------------------

function noise(edge: number, seed: number) {
  let state = seed * 7919 + 1;
  const pixels = new Uint8Array(edge * edge * 4).map(() => (state = (state * 48271) % 2147483647) >> 8 & 255);
  return encodePng(edge, pixels);
}
type Patch = { edge: number; border?: number; rough?: number; without?: "colour" | "normal" | "rough" | "material"; space?: "object"; second?: "same maps" | "other maps"; plain?: boolean; colour?: Uint8Array };
let patches = 0;
/** A bumpy sheet of 10 x 10 cells over one island of UVs, `border` of its maps' width, or three pixels, from their edges. */
async function patch({ edge, border = BORDER / edge, rough = edge / 2, without, space, second, plain, colour }: Patch): Promise<GeometryInput> {
  const seed = (patches += 1), document = new Document(), buffer = document.createBuffer(), cells = 10;
  const grid = Array.from({ length: (cells + 1) ** 2 }, (_, index) => [index % (cells + 1), Math.floor(index / (cells + 1))] as const);
  const accessor = (type: "VEC2" | "VEC3", values: number[]) => document.createAccessor().setType(type).setArray(new Float32Array(values)).setBuffer(buffer);
  const position = accessor("VEC3", grid.flatMap(([i, j]) => [i / 5, Math.sin(i * 1.7 + seed) * Math.cos(j * 1.3) * 0.2, j / 5]));
  const normal = accessor("VEC3", grid.flatMap(() => [0, 1, 0])), uv = accessor("VEC2", grid.flatMap(([i, j]) => [i, j].map((at) => border + (at / cells) * (1 - 2 * border))));
  const material = (maps: number) => {
    const made = document.createMaterial(`patch-${seed}-${maps}`).setMetallicFactor(0);
    if (plain) return made.setBaseColorFactor([0.4, 0.3, 0.2, 1]).setRoughnessFactor(0.8);
    const texture = (kind: string, size: number, k: number) => document.createTexture(kind).setMimeType("image/png").setImage(noise(size, maps * 3 + k));
    if (without !== "colour") made.setBaseColorTexture(colour ? document.createTexture("colour").setMimeType("image/png").setImage(colour) : texture("colour", edge, 0));
    if (without !== "normal") made.setNormalTexture(texture("normal", edge, 1));
    if (without !== "rough") made.setMetallicRoughnessTexture(texture("rough", rough, 2));
    return space ? made.setExtras({ normalMapSpace: space }) : made;
  };
  const mesh = document.createMesh("patch"), faces = grid.filter(([i, j]) => i < cells && j < cells).map(([i, j]) => j * (cells + 1) + i).map((a) => [a, a + cells + 1, a + 1, a + 1, a + cells + 1, a + cells + 2]);
  const parts = second ? [faces.slice(0, 50), faces.slice(50)] : [faces];
  for (const [index, part] of parts.entries()) {
    const primitive = document.createPrimitive().setAttribute("POSITION", position).setAttribute("NORMAL", normal).setAttribute("TEXCOORD_0", uv)
      .setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint16Array(part.flat())).setBuffer(buffer));
    if (without !== "material") primitive.setMaterial(material(seed * 100 + (second === "other maps" ? index : 0)));
    mesh.addPrimitive(primitive);
  }
  document.createScene().addChild(document.createNode("patch").setMesh(mesh));
  const file = path.join(await work(), `patch-${seed}.glb`);
  await writeFile(file, await new NodeIO().writeBinary(document));
  return { glb: file };
}

/** Ten patches of three sizes: more than nine, since "Mesh 10" sorts before "Mesh 2". The fourth has two materials with the same maps. */
const EDGES = [32, 128, 64, 64, 32, 64, 32, 32, 64, 16];
/** Largest first, then in socket order, row by row. */
const PLACES = [[0, 128], [0, 0], [128, 0], [192, 0], [32, 128], [128, 64], [64, 128], [96, 128], [192, 64], [128, 128]];
const packed = once(async () => {
  const inputs = await Promise.all(EDGES.map((edge, index) => patch({ edge, ...(index === 3 ? { second: "same maps" as const } : {}) })));
  const result = await pack(inputs);
  const own = await Promise.all(inputs.map(read)), made = await Promise.all(inputs.map((_, index) => read(output(result, `Mesh ${index + 1}`))));
  return { inputs, result, own, made, rects: own.map((piece, index) => movedBy(piece.uv, made[index]!.uv, SIZE)) };
});
const named = (made: Baked[], rects: Rect[]) => Object.fromEntries(made.map(({ uv }, index) => [`Mesh ${index + 1}`, { rect: rects[index]!, uv }]));

// -------------------------------------------------------------------------------------------------------------------

test("every mesh moves onto a rectangle of its own and reads its own texels there", { skip, timeout: TIMEOUT }, async () => {
  const { own, made, rects, result } = await packed();
  assert.deepEqual(rects.map(rounded), EDGES.map((edge, index) => ({ x: PLACES[index]![0], y: PLACES[index]![1], edge })));
  assert.deepEqual(layoutProblems(named(made, rects.map(rounded)), SIZE, MARGIN), []);
  for (const [index, piece] of own.entries()) {
    const after = made[index]!, name = `Mesh ${index + 1}`;
    assert.ok(uvError(piece.uv, after.uv, rounded(rects[index]!), SIZE) < 1e-3, `${name}: the UVs only moved`);
    const { read: count, ...wrong } = wrongTexels(piece, after);
    assert.ok(count > 2000, `${name}: ${count} texels read`);
    assert.deepEqual(wrong, { colour: 0, normal: 0, rough: 0 }, name);
    assert.deepEqual(after.position, piece.position, `${name} keeps its triangles`);
  }
});

test("all meshes share one material and the same images, and an unconnected mesh stays empty", { skip, timeout: TIMEOUT }, async () => {
  const { made, result } = await packed();
  assert.deepEqual(made[0]!.maps.colour.width, SIZE);
  assert.deepEqual(made[0]!.maps.rough.width, SIZE / 2, "the maps keep their proportions");
  const material = async (index: number) => {
    const { json, resources } = await new NodeIO().writeJSON(made[index]!.document);
    return { materials: json.materials, textures: json.textures, images: json.images!.map(({ name }) => name), count: Object.keys(resources).length };
  };
  for (const [index, piece] of made.entries()) {
    assert.deepEqual(await material(index), await material(0));
    assert.equal(piece.document.getRoot().listMaterials().length, 1);
    for (const kind of KINDS) assert.equal(Buffer.compare(piece.images[kind], made[0]!.images[kind]), 0, `Mesh ${index + 1} has the same ${kind} atlas`);
  }
  assert.equal(result.outputs["Mesh 11"]!.summary.mesh, null);
  assert.equal(result.outputs["Mesh 12"]!.summary.mesh, null);
});

test("the measurement catches swapped rectangles, a missing margin and a rectangle one pixel off", { skip, timeout: TIMEOUT }, async () => {
  const { own, made, rects } = await packed(), sharp = rects.map(rounded);
  const at = (piece: Baked, rect: Rect) => piece.uv.map((value, i) => ((i % 2 ? rect.y : rect.x) + value * rect.edge) / SIZE);
  const wrong = (index: number, rect: Rect) => wrongTexels(own[index]!, { uv: at(own[index]!, rect), maps: made[index]!.maps });
  assert.deepEqual({ ...wrong(2, sharp[2]!), read: 0 }, { colour: 0, normal: 0, rough: 0, read: 0 }, "the right rectangle passes");
  // Meshes 3 and 6 are the same size: swapped, no rectangle overlaps, only the texels tell.
  const swapped = wrong(2, sharp[5]!);
  for (const kind of KINDS) assert.ok(swapped[kind] > 0.9, `swapped: ${kind} ${swapped[kind]}`);
  for (const [name, rect] of Object.entries({ right: { ...sharp[2]!, x: sharp[2]!.x + 1 }, down: { ...sharp[2]!, y: sharp[2]!.y + 1 }, larger: { ...sharp[2]!, edge: sharp[2]!.edge + 1 } })) {
    const off = wrong(2, rect);
    assert.ok(off.colour > 0.4 && off.normal > 0.4 && off.rough > 0.2, `one pixel ${name}: ${JSON.stringify(off)}`);
  }
  const tight = at({ ...own[2]!, uv: own[2]!.uv.map((value) => (value - BORDER / 64) / (1 - BORDER / 32)) }, sharp[2]!);
  assert.match(layoutProblems({ "Mesh 3": { rect: sharp[2]!, uv: tight } }, SIZE, MARGIN).join(), /Mesh 3 comes within -?0\.00 pixels/);
  assert.match(layoutProblems(named(made, sharp.map((rect, index) => (index === 4 ? sharp[0]! : rect))), SIZE, MARGIN).join(), /Mesh 1 overlaps Mesh 5/);
});

test("levels of detail share their mesh's rectangle, and packed in its place give the same atlas", { skip, timeout: TIMEOUT }, async () => {
  const [mesh, other] = await Promise.all([patch({ edge: 128 }), patch({ edge: 64 })]);
  const made = await run("Levels of Detail", { Mesh: mesh }), levels = [1, 2, 3].map((level) => output(made, `Level ${level}`));
  const [together, apart] = [await pack([mesh, other, ...levels]), await pack([levels[0]!, other])];
  const lod0 = await read(output(together, "Mesh 1")), rects = new Set<string>();
  for (const [index, level] of levels.entries()) {
    const before = await read(level), after = await read(output(together, `Mesh ${index + 3}`));
    rects.add(JSON.stringify(rounded(movedBy(before.uv, after.uv, SIZE))));
    assert.deepEqual({ ...wrongTexels(before, after), read: 0 }, { colour: 0, normal: 0, rough: 0, read: 0 });
    assert.deepEqual([after.position, after.normal], [before.position, before.normal], `Level ${index + 1} keeps its shape and normals`);
  }
  assert.deepEqual([...rects], [JSON.stringify({ x: 0, y: 0, edge: 128 })]);
  const alone = await read(output(apart, "Mesh 1"));
  assert.deepEqual(alone.uv, (await read(output(together, "Mesh 3"))).uv);
  for (const kind of KINDS) assert.equal(Buffer.compare(alone.images[kind], lod0.images[kind]), 0, `the same ${kind} atlas`);
});

test("Bake Maps leads into Pack Atlas, and its object-space normals stay marked", { skip, timeout: TIMEOUT }, async () => {
  const bake = async () => { const plain = await patch({ edge: 64, plain: true }); return output(await run("Bake Maps", { Detailed: plain, Mesh: plain }, { "Texture Size": 64, Samples: 1, Occlusion: false })); };
  const meshes = [await bake(), await bake()], result = await pack(meshes);
  for (const [index, mesh] of meshes.entries()) {
    const before = await read(mesh), after = await read(output(result, `Mesh ${index + 1}`));
    assert.deepEqual(after.document.getRoot().listMaterials()[0]!.getExtras(), { normalMapSpace: "object" });
    assert.deepEqual({ ...wrongTexels(before, after), read: 0 }, { colour: 0, normal: 0, rough: 0, read: 0 });
  }
});

test("a replay writes the same bytes", { skip, timeout: TIMEOUT }, async () => {
  const { inputs, result } = await packed(), again = await pack(inputs, {}, true);
  for (const [socket, { glb }] of Object.entries(result.outputs)) assert.equal(again.outputs[socket]!.glb.sha256, glb.sha256, socket);
});

test("meshes that cannot share an atlas are refused by name", { skip, timeout: TIMEOUT }, async () => {
  const good = await patch({ edge: 64 });
  const refused = async (meshes: GeometryInput[], message: RegExp, values: Record<string, GeometryNodeValue> = {}) => assert.rejects(pack(meshes, values), message);
  await refused([good, await patch({ edge: 64, without: "normal" })], /'Mesh 2' has no normal map on material 'patch-/);
  await refused([good, await patch({ edge: 64, without: "colour" })], /'Mesh 2' has no base colour map/);
  await refused([await patch({ edge: 64, without: "rough" })], /'Mesh 1' has no metallic-roughness map/);
  await refused([good, await patch({ edge: 64, without: "material" })], /'Mesh 2' has no base colour and no normal and no metallic-roughness map/);
  await refused([good, await patch({ edge: 64, second: "other maps" })], /'Mesh 2' has 2 materials with different maps/);
  await refused([await patch({ edge: 128 }), await patch({ edge: 128 }), good], /an atlas of 128 pixels has no room for 'Mesh 2' \(128 pixels\), 'Mesh 3' \(64 pixels\)/, { "Atlas Size": 128 });
  await refused([good, await patch({ edge: 512 })], /no room for 'Mesh 2' \(512 pixels\)/);
  await refused([good, await patch({ edge: 64, border: 0.01 })], /'Mesh 2' comes within 0\.64 pixels of its maps' edges, Margin asks for 2/);
  await refused([await patch({ edge: 64, border: -0.5 })], /'Mesh 1' has UVs up to 32\.00 pixels outside its maps/, { Margin: 0 });
  await refused([good, await patch({ edge: 64, space: "object" })], /'Mesh 2' has normal map space object, 'Mesh 1' has tangent/);
  await refused([good, await patch({ edge: 64, rough: 64 })], /'Mesh 2' has maps at .*; bake them alike/);
  await refused([good, await patch({ edge: 48 })], /'Mesh 2' has a colour map of 48 x 48/);
  await refused([good], /Atlas Size must be a power of two, not 300/, { "Atlas Size": 300 });
  await assert.rejects(run("Pack Atlas", { "Mesh 2": good }), /geometry 'Mesh 1' is not connected/);
});

// --- Grade Stone ---------------------------------------------------------------------------------------------------

/** Speckled stone: a grey that brightens across the image, every texel pushed towards a colour of its own. */
function stone(edge: number, seed: number) {
  let state = seed * 104729 + 7;
  const random = () => ((state = (state * 48271) % 2147483647) / 2147483647), pixels = new Uint8Array(edge * edge * 4).fill(255);
  for (let i = 0; i < edge * edge; i += 1) for (let k = 0; k < 3; k += 1) pixels[i * 4 + k] = Math.round(90 + (80 * (i % edge)) / edge + (random() - 0.5) * 70);
  return encodePng(edge, pixels);
}
const graded = (meshes: GeometryInput[], replay = false) => run("Grade Stone", Object.fromEntries(meshes.map((mesh, index) => [`Mesh ${index + 1}`, mesh])), {}, replay);
/** The rock kits' own grade of one image, as their atlas step runs it. */
async function kitGrade(png: Uint8Array) {
  const [plain, result] = ["plain", "graded"].map((name) => path.join(workDirectory, `${name}-${(runs += 1)}.png`));
  await writeFile(plain!, png);
  await promisify(execFile)(process.env.ASSET_TOOLING_BLENDER!, ["--background", "--factory-startup", "--python-exit-code", "1", "--python", path.join(import.meta.dirname, "stone-grade.py"), "--",
    path.resolve(import.meta.dirname, "../../../adapters/blender/stone_grade.py"), plain!, result!], { maxBuffer: 1 << 26 });
  return decodePng(new Uint8Array(await readFile(result!)));
}
let workDirectory = "";

test("Grade Stone keeps lightness, takes the colour under the stone limit and leaves the other maps alone", { skip, timeout: TIMEOUT }, async () => {
  const piece = await patch({ edge: 64, colour: stone(64, 1) }), result = await graded([piece]);
  const before = await read(piece), after = await read(output(result, "Mesh 1"));
  const was = stoneColour(before.maps.colour), is = stoneColour(after.maps.colour);
  // The control: the same measures on the ungraded map miss every limit the graded one meets.
  assert.ok(was.chroma > 2 * STONE_CHROMA && is.chroma <= STONE_CHROMA, `chroma ${was.chroma} before, ${is.chroma} after`);
  assert.ok(is.speckle < was.speckle * 0.3, `speckle ${was.speckle} before, ${is.speckle} after`);
  assert.ok(Math.abs(is.hue - STONE_HUE) < 15 && Math.abs(was.hue - STONE_HUE) > 15, `hue ${was.hue} before, ${is.hue} after`);
  const moved = is.lightness.reduce((most, value, i) => Math.max(most, Math.abs(value - was.lightness[i]!)), 0);
  assert.ok(moved < 0.01, `lightness moved by ${moved} at most`);
  assert.ok(Math.max(...was.lightness) - Math.min(...was.lightness) > 0.2, "there is lightness to keep");
  for (const kind of ["normal", "rough"] as const) assert.equal(Buffer.compare(after.images[kind], before.images[kind]), 0, `the ${kind} map is untouched`);
  assert.deepEqual(after.position, before.position, "the mesh is untouched");
  // A UV goes through glTF's flipped V and back, which costs float32 its last bit.
  assert.ok(after.uv.length === before.uv.length && after.uv.every((value, i) => Math.abs(value - before.uv[i]!) < 1e-6), "the UVs are untouched");
  assert.equal(after.document.getRoot().listMaterials().length, 1);
  assert.equal(result.outputs["Mesh 2"]!.summary.mesh, null);
  const again = await graded([piece], true);
  assert.equal(again.outputs["Mesh 1"]!.glb.sha256, result.outputs["Mesh 1"]!.glb.sha256, "a replay writes the same bytes");
});

test("meshes on one atlas keep one graded image: the rock kits' grade of the whole atlas", { skip, timeout: TIMEOUT }, async () => {
  workDirectory = await work();
  const pieces = [await patch({ edge: 64, colour: stone(64, 2) }), await patch({ edge: 64, colour: stone(64, 3) })];
  const atlas = await pack(pieces), meshes = [output(atlas, "Mesh 1"), output(atlas, "Mesh 2")], result = await graded(meshes);
  const [plain, first, second] = [await read(meshes[0]!), await read(output(result, "Mesh 1")), await read(output(result, "Mesh 2"))];
  for (const kind of KINDS) assert.equal(Buffer.compare(first.images[kind], second.images[kind]), 0, `one ${kind} image for both`);
  assert.deepEqual(pixelDifference(first.maps.colour, await kitGrade(plain.images.colour)), { largest: 0, share: 0 });
  assert.ok(pixelDifference(first.maps.colour, plain.maps.colour).share > 0.5, "the comparison sees the grade");
  assert.deepEqual({ ...wrongTexels({ ...plain, maps: first.maps }, first), read: 0 }, { colour: 0, normal: 0, rough: 0, read: 0 }, "the UVs still read the atlas");
  // Why it comes after Pack Atlas: the grade softens colour over a share of the whole image, so pieces graded one by
  // one and packed afterwards give another atlas.
  const early = await pack(await Promise.all(pieces.map(async (piece) => output(await graded([piece]), "Mesh 1"))));
  assert.ok(pixelDifference((await read(output(early, "Mesh 1"))).maps.colour, first.maps.colour).share > 0.05, "graded before packing differs");
});

test("a mesh without a colour map to grade is refused by name", { skip, timeout: TIMEOUT }, async () => {
  const good = await patch({ edge: 64 });
  await assert.rejects(graded([good, await patch({ edge: 64, plain: true })]), /Grade Stone: 'Mesh 2' has no base colour map on material 'patch-.*bake it first/);
  await assert.rejects(graded([good, await patch({ edge: 64, without: "colour" })]), /Grade Stone: 'Mesh 2' has no base colour map/);
  await assert.rejects(graded([await patch({ edge: 64, without: "material" })]), /Grade Stone: 'Mesh 1' has no material/);
  await assert.rejects(run("Grade Stone", { "Mesh 2": good }), /geometry 'Mesh 1' is not connected/);
});
