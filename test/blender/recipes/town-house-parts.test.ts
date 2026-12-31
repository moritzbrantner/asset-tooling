// The graph is the house (docs/geometry-nodes.md#between-the-parts-of-a-building). Town House's part groups run one by
// one, each reading the files of the parts before it as ProcGen Studio runs a graph, and the mesh they join into is the
// mesh the one Town House group gives for the same settings: the same triangles in every material slot. A part that is
// handed bays without one of their fields builds another house, and the comparison says so.
// Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { parseGeometrySidecar, runGeometryNodeGroup, serializeGeometrySidecar, type GeometryInput, type GeometryNodeValue } from "../../../src/geometry-nodes.ts";

const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const TIMEOUT = 1_800_000;
type Values = Record<string, GeometryNodeValue>;
/** A node of the graph: its group, the house's settings it takes by name, settings worked out from the house's, and for each geometry input the node and output it reads. */
type Part = { id: string; group: string; takes?: readonly string[]; values?: (house: Values) => Values; reads?: Record<string, readonly [part: string, output: string]> };

// Town House sizes its windows by its floor height (buildings.py: WINDOW_WIDE, WIDE, TALL, FRAME, BAR); a graph's Window
// nodes are given the same metres. The products are float32, as a Math node's are.
const WINDOW_WIDE = 0.3, WIDE = 0.67, TALL = 0.455, FRAME = 0.094, BAR = 0.034, FLOOR_HEIGHT = 2.7;
const windowOf = (width: number, across: number, down: number) => (house: Values): Values => {
  const floor = Math.fround((house["Floor Height"] as number | undefined) ?? FLOOR_HEIGHT), size = (share: number) => Math.fround(floor * Math.fround(share));
  return { Width: size(width), Height: size(TALL), "Panes Across": across, "Panes Down": down, Frame: size(FRAME), Bar: size(BAR) };
};
const GLAZING = ["Relief", "Reveal"];
/** The house as a graph: the nodes of ProcGen Studio's projects/geometry/house.workflow.json. */
const GRAPH: Part[] = [
  { id: "plan", group: "House Plan", takes: ["Seed", "Width", "Depth", "Floors", "Ground Height", "Floor Height", "Window Spacing", "Jetty", "Lean"] },
  { id: "roof", group: "Roof", takes: ["Roof Height", "Roof Variation", "Roof Flare", "Overhang", "Tile Course", "Dormers", "Chimneys"], reads: { Eaves: ["plan", "Eaves"] } },
  { id: "door", group: "Door", takes: ["Relief"], reads: { Bays: ["plan", "Bays"] } },
  { id: "window", group: "Window", takes: GLAZING, values: windowOf(WINDOW_WIDE, 2, 3) },
  { id: "wide-window", group: "Window", takes: GLAZING, values: windowOf(WIDE, 4, 3) },
  { id: "gable-window", group: "Window", takes: GLAZING, values: windowOf(WINDOW_WIDE, 2, 2) },
  {
    id: "windows", group: "Windows", takes: ["Windows", "Gable Windows", "Wide Windows"],
    reads: { Bays: ["door", "Bays"], "Gable Bays": ["roof", "Gable Bays"], Window: ["window", "Mesh"], "Wide Window": ["wide-window", "Mesh"], "Gable Window": ["gable-window", "Mesh"] },
  },
  { id: "walls", group: "Walls", reads: { Bays: ["windows", "Bays"] } },
  { id: "timber", group: "Timber Frame", takes: ["Relief"], reads: { Bays: ["windows", "Bays"] } },
  { id: "stones", group: "Wall Stones", takes: ["Stones"], reads: { Bays: ["windows", "Bays"] } },
  { id: "boxes", group: "Flower Boxes", takes: ["Flower Boxes"], reads: { Sills: ["windows", "Sills"] } },
  { id: "dormers", group: "Dormers", reads: { Places: ["roof", "Dormer Places"] } },
  { id: "chimneys", group: "Chimneys", reads: { Places: ["roof", "Chimney Places"] } },
  {
    id: "house", group: "Join Parts",
    reads: Object.fromEntries(["walls", "door", "windows", "timber", "stones", "boxes", "roof", "dormers", "chimneys"].map((part, index) => [`Part ${index + 1}`, [part, "Mesh"] as const])),
  },
];

const once = <T>(make: () => Promise<T>) => { let made: Promise<T> | undefined; return () => (made ??= make()); };
const work = once(() => mkdtemp(path.join(os.tmpdir(), "town-house-parts-test-")));
let runs = 0;
async function run(group: string, values: Values, geometry: Record<string, GeometryInput> = {}) {
  return runGeometryNodeGroup({ schemaVersion: 1, group, values, geometry }, {
    outputDirectory: path.join(await work(), `run-${(runs += 1)}`), baseDirectory: await work(), cacheDirectory: path.join(await work(), "cache"),
  });
}

type Files = Record<string, Record<string, GeometryInput>>;
/**
 * Runs the graph's nodes in order, through files, and gives every node's outputs. `handed` may change what a node
 * reads; `from` gives nodes that were run before, which are then not run again.
 */
async function runGraph(house: Values, handed: (part: string, input: string, files: GeometryInput) => Promise<GeometryInput> = async (_, __, files) => files, from: Files = {}): Promise<Files> {
  const made: Files = { ...from };
  for (const { id, group, takes = [], values, reads = {} } of GRAPH) {
    if (made[id]) continue;
    const settings = { ...Object.fromEntries(takes.filter((name) => name in house).map((name) => [name, house[name]!])), ...values?.(house) };
    const geometry: Record<string, GeometryInput> = {};
    for (const [input, [part, output]] of Object.entries(reads)) geometry[input] = await handed(id, input, made[part]![output]!);
    const result = await run(group, settings, geometry);
    made[id] = Object.fromEntries(Object.entries(result.outputs).map(([output, files]) => [output, { glb: files.glb.path, sidecar: files.sidecar.path }]));
  }
  return made;
}

/** The same points without one of their named fields, as a part that ignores the field would read them. */
async function without(files: GeometryInput, field: string): Promise<GeometryInput> {
  const sidecar = parseGeometrySidecar(JSON.parse(await readFile(files.sidecar!, "utf8")));
  assert.ok(sidecar.pointCloud?.attributes.some(({ name }) => name === field), `the points carry ${field}`);
  const changed = { ...sidecar, pointCloud: { ...sidecar.pointCloud!, attributes: sidecar.pointCloud!.attributes.filter(({ name }) => name !== field) } };
  const file = path.join(await work(), `without-${field}-${(runs += 1)}.geometry.json`);
  await writeFile(file, serializeGeometrySidecar(changed));
  return { glb: files.glb, sidecar: file };
}

/** A mesh as triangles by material slot: nine numbers a triangle, its corners in one order, the triangles sorted. */
type Soup = { slots: Map<string, number[][]>; flat: number };
async function readSoup(glb: string): Promise<Soup> {
  const document = await new NodeIO().readBinary(new Uint8Array(await readFile(glb))), slots = new Map<string, number[][]>();
  const before = (a: number[], b: number[]) => { for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i]! - b[i]!; return 0; };
  let flat = 0;
  for (const primitive of document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives())) {
    const position = primitive.getAttribute("POSITION")!, index = primitive.getIndices()!.getArray()!, slot = primitive.getMaterial()?.getName() ?? "";
    const triangles = slots.get(slot) ?? slots.set(slot, []).get(slot)!;
    for (let i = 0; i < index.length; i += 3) {
      const corners = [0, 1, 2].map((k) => position.getElement(index[i + k]!, []) as number[]).sort(before);
      // A triangle with two corners at one place has no area, and a file's reader drops it: it is no part of either mesh.
      if (before(corners[0]!, corners[1]!) === 0 || before(corners[1]!, corners[2]!) === 0) flat += 1;
      else triangles.push(corners.flat());
    }
  }
  for (const triangles of slots.values()) triangles.sort(before);
  return { slots, flat };
}
/** What differs between two meshes: slots, triangles per slot, and places further apart than `tolerance` metres. `apart` is the furthest. */
function differences(a: Soup, b: Soup, tolerance: number) {
  const found: string[] = [], names = [...new Set([...a.slots.keys(), ...b.slots.keys()])].sort();
  let apart = 0;
  for (const name of names) {
    const mine = a.slots.get(name), other = b.slots.get(name);
    if (!mine?.length || !other?.length) { if (mine?.length || other?.length) found.push(`${name}: ${mine?.length ?? 0} and ${other?.length ?? 0} triangles`); continue; }
    if (mine.length !== other.length) { found.push(`${name}: ${mine.length} and ${other.length} triangles`); continue; }
    let worst = 0;
    for (let t = 0; t < mine.length; t += 1) for (let k = 0; k < 9; k += 1) worst = Math.max(worst, Math.abs(mine[t]![k]! - other[t]![k]!));
    apart = Math.max(apart, worst);
    if (worst > tolerance) found.push(`${name}: triangles up to ${worst} m apart`);
  }
  return { found, apart };
}
const count = (soup: Soup) => [...soup.slots.values()].reduce((sum, triangles) => sum + triangles.length, 0);

/**
 * Houses of one, two, three and four floors, each with another seed, and between them every kind of part: a low roof
 * without tiles, dormers or gable openings; walls that lean, a deep jetty and another floor height; more and wider
 * windows, deeper frames and reveals; several chimneys.
 */
const HOUSES: Values[] = [
  { Seed: 5, Floors: 2 },
  { Seed: 21, Floors: 4, Width: 11, Depth: 7, Lean: 0.08, Jetty: 0.4, "Floor Height": 2.4, Relief: 1.4, Reveal: 0.1, "Wide Windows": 0.6, Windows: 0.8, Dormers: 4, Chimneys: 2 },
  { Seed: 303, Floors: 1, "Roof Height": 0.9, "Tile Course": 0, Stones: 2.5 },
  { Seed: 42, Floors: 3, "Flower Boxes": 1 },
];
/** Metres. The parts run the same nodes on the same float32 numbers in a graph as in the one group. */
const TOLERANCE = 1e-6;
const graphs = HOUSES.map((house) => once(() => runGraph(house)));
const whole = HOUSES.map((house) => once(async () => readSoup((await run("Town House", house)).outputs.Mesh!.glb.path)));

for (const [index, house] of HOUSES.entries()) {
  test(`the parts, run one by one through files, give Town House's mesh: ${JSON.stringify(house)}`, { skip, timeout: TIMEOUT }, async () => {
    const one = await whole[index]!(), joined = await readSoup((await graphs[index]!()).house!.Mesh!.glb);
    const { found, apart } = differences(joined, one, TOLERANCE);
    console.log(`${JSON.stringify(house)}: ${count(one)} triangles in ${one.slots.size} slots, the graph's at most ${apart} m apart`);
    assert.deepEqual(found, []);
    assert.deepEqual([...joined.slots.keys()], [...one.slots.keys()], "the slots are the same, in the same order");
    assert.ok(count(one) > 2000, "the meshes are whole houses");
    assert.deepEqual([one.flat, joined.flat], [0, 0], "no triangle has two corners at one place");
  });
}

test("a part that is handed bays without one of their fields builds another house, and the comparison says so", { skip, timeout: TIMEOUT }, async () => {
  const house = HOUSES[1]!, one = await whole[1]!(), graph = await graphs[1]!();
  // The nodes that do not read the changed part's mesh are the graph's own, already run.
  const rerun = (part: string, field: string) => runGraph(house, (id, input, files) => (id === part && input === "Bays" ? without(files, field) : Promise.resolve(files)),
    Object.fromEntries(Object.entries(graph).filter(([id]) => id !== part && id !== "house")));
  // Walls that do not know which bays were taken close the openings: more wall.
  const closed = differences(await readSoup((await rerun("walls", "house_open")).house!.Mesh!.glb), one, TOLERANCE);
  assert.ok(closed.found.some((line) => line.startsWith("Wall: ")), `walls without house_open: ${closed.found.join("; ")}`);
  // Timbers that do not know the jetty stand on the ground floor's line: as many triangles, elsewhere.
  const sunk = differences(await readSoup((await rerun("timber", "house_jetty")).house!.Mesh!.glb), one, TOLERANCE);
  assert.deepEqual(sunk.found.map((line) => line.split(":")[0]), ["Trim"], `timbers without house_jetty: ${sunk.found.join("; ")}`);
  assert.ok(sunk.apart > 0.3, `the timbers moved by the jetty: ${sunk.apart} m`);
});

/** The graph's house with another window in place of those named, run from the nodes that do not read it. */
async function withWindow(house: Values, settings: Values, inputs: readonly string[], from: Files): Promise<Files> {
  const { Mesh } = (await run("Window", settings)).outputs, window = { glb: Mesh!.glb.path, sidecar: Mesh!.sidecar.path };
  return runGraph(house, async (id, input, files) => (id === "windows" && inputs.includes(input) ? window : files),
    Object.fromEntries(Object.entries(from).filter(([id]) => !["windows", "boxes", "walls", "timber", "stones", "house"].includes(id))));
}

test("another window, fed into the same Windows node, changes the windows and nothing else", { skip, timeout: TIMEOUT }, async () => {
  const house = HOUSES[0]!, graph = await graphs[0]!(), before = await readSoup(graph.house!.Mesh!.glb);
  const changed = await withWindow(house, { ...windowOf(WINDOW_WIDE, 3, 2)(house), Sill: 0.06 }, ["Window"], graph);
  const { found } = differences(await readSoup(changed.house!.Mesh!.glb), before, TOLERANCE);
  // The frame, the bars and the sill board are the window's; the opening in the wall and the pane are the size they were.
  assert.deepEqual(found.map((line) => line.split(":")[0]), ["Frame"], found.join("; "));
});

/** Houses whose upper walls stand upright, so a wall is a plane: wide bays, and narrow ones with wide windows only. */
const SHUTTERED: Values[] = [
  { Seed: 5, Floors: 2, Width: 9, Depth: 7, Jetty: 0.3, Lean: 0, Windows: 1, "Gable Windows": 1 },
  { Seed: 21, Floors: 3, Width: 8, Depth: 6, Jetty: 0.2, Lean: 0, Windows: 1, "Gable Windows": 1, "Wide Windows": 1, "Window Spacing": 1.6 },
];
for (const house of SHUTTERED) {
  test(`shutters stay on their wall and clear of the timbers: ${JSON.stringify(house)}`, { skip, timeout: TIMEOUT }, async () => {
    const graph = await withWindow(house, { ...windowOf(WINDOW_WIDE, 2, 3)(house), Shutters: true }, ["Window", "Wide Window", "Gable Window"], {});
    const { slots } = await readSoup(graph.house!.Mesh!.glb);
    const halves = [house.Width as number, house.Depth as number].map((size) => size / 2 + (house.Jetty as number));
    // What stands before a wall, as each triangle's rectangle on that wall: from and to along it, and up. glTF's X and Z are level.
    const before = (slot: string, wall: number, sign: number) => slots.get(slot)!
      .filter((t) => [0, 1, 2].every((k) => t[k * 3 + (wall ? 0 : 2)]! * sign > halves[wall ? 0 : 1]! - 0.001))
      .map((t) => [wall ? 2 : 0, 1].flatMap((axis) => { const at = [0, 1, 2].map((k) => t[k * 3 + axis]!); return [Math.min(...at), Math.max(...at)]; }) as [number, number, number, number]);
    let hung = 0;
    for (const wall of [0, 1]) for (const sign of [1, -1]) {
      const timbers = before("Trim", wall, sign), shutters = before("Shutter", wall, sign), half = halves[wall]!;
      hung += shutters.length;
      for (const [left, right, low, high] of shutters) {
        assert.ok(left > -half && right < half, `a shutter from ${left} to ${right} on a wall that ends at ${half}`);
        const met = timbers.find(([a, b, c, d]) => Math.min(right, b) - Math.max(left, a) > 0.001 && Math.min(high, d) - Math.max(low, c) > 0.001);
        assert.equal(met, undefined, `a shutter at ${[left, right, low, high]} lies through a timber at ${met}`);
      }
    }
    assert.ok(hung > 100, `the upper walls have shutters: ${hung} triangles`);
    const eaves = 2.7 * (house.Floors as number) + 0.5, top = Math.max(...slots.get("Shutter")!.flatMap((t) => [t[1]!, t[4]!, t[7]!]));
    assert.ok(top < eaves, `no shutter hangs in a gable: the highest reaches ${top} m`);
  });
}

test("two inputs' materials share a slot where name and look are the same, and stay two where the look differs", { skip, timeout: TIMEOUT }, async () => {
  const { door, windows } = await graphs[0]!();
  const slots = async (second: GeometryInput) => {
    const { outputs } = await run("Join Parts", {}, { "Part 1": door!.Mesh!, "Part 2": second });
    const { slots: found } = await readSoup(outputs.Mesh!.glb.path);
    return [...found.keys()].filter((name) => name.startsWith("Frame"));
  };
  assert.deepEqual(await slots(windows!.Mesh!), ["Frame"]);
  const io = new NodeIO(), document = await io.readBinary(new Uint8Array(await readFile(windows!.Mesh!.glb)));
  document.getRoot().listMaterials().find((material) => material.getName() === "Frame")!.setBaseColorFactor([0.9, 0.9, 0.9, 1]);
  const painted = path.join(await work(), "painted-windows.glb");
  await writeFile(painted, await io.writeBinary(document));
  assert.deepEqual(await slots({ glb: painted }), ["Frame", "Frame.001"]);
});
