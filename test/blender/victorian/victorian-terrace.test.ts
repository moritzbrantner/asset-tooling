// The Victorian Terrace group (docs/geometry-nodes.md#victorian-terrace). No outside tool builds such a house, so
// there is no oracle: the group is measured against the sizes its sources give, and a deliberately wrong house must
// miss them. Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { listGeometryNodeGroups, runGeometryNodeGroup, withWarmGeometryNodes, type GeometryNodeValue } from "../../../src/geometry-nodes.ts";

const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const TIMEOUT = 1_200_000;
const GROUP = "Victorian Terrace";
type Values = Record<string, GeometryNodeValue>;
type Vec = [number, number, number];
/** A row as the group builds it: X along the street, the front towards -Y, Z up. A triangle is three points, its slot and its UVs. */
type Terrace = { triangles: { points: [Vec, Vec, Vec]; uvs: [number[], number[], number[]] | null; slot: string }[]; slots: string[] };

const INCH = 0.0254;
const SLOTS = ["Brick", "Party Wall", "Arch Brick", "Dressings", "Slate", "Paintwork", "Sash Glass", "Interior", "Chimney Pots", "Ironwork", "Door Green", "Door Red", "Door Blue", "Door Black"];
const DOORS = SLOTS.filter((slot) => slot.startsWith("Door "));
const SETTINGS = ["Seed", "Houses", "Frontage", "Depth", "Floors", "Storey Height", "Steps", "Bay Window", "Window Width", "Window Height", "Sill Height", "Panes Across", "Panes Up",
  "Arched Heads", "Door On Right", "Ornament", "Roof Pitch", "Slate Course", "Chimney Height", "Front Area", "Left End", "Right End", "Variety"];
/** The group's own defaults that the measures below start from: 16 by 26 feet, and a step of 6 1/2 inches. */
const FRONTAGE = 16 * 12 * INCH, DEPTH = 26 * 12 * INCH, RISER = 6.5 * INCH;

const once = <T>(make: () => Promise<T>) => { let made: Promise<T> | undefined; return () => (made ??= make()); };
const work = once(() => mkdtemp(path.join(os.tmpdir(), "victorian-terrace-test-")));
let runs = 0;
async function run(values: Values, replay = false) {
  const directory = await work();
  const result = await runGeometryNodeGroup({ schemaVersion: 1, group: GROUP, values, geometry: {} }, {
    outputDirectory: path.join(directory, `run-${(runs += 1)}`), baseDirectory: directory, cacheDirectory: path.join(directory, "cache"), replay,
  });
  return result.outputs.Mesh!;
}
/** Runs a test's steps on one Blender. */
const warm = (body: () => Promise<void>) => async () => withWarmGeometryNodes(body, { cacheDirectory: path.join(await work(), "cache") });

async function read(glb: string): Promise<Terrace> {
  const document = await new NodeIO().readBinary(new Uint8Array(await readFile(glb))), terrace: Terrace = { triangles: [], slots: [] };
  for (const primitive of document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives())) {
    const position = primitive.getAttribute("POSITION")!, uv = primitive.getAttribute("TEXCOORD_0"), index = primitive.getIndices()!.getArray()!, slot = primitive.getMaterial()?.getName() ?? "";
    if (index.length) terrace.slots.push(slot);
    // glTF has Y up and the front towards +Z.
    const point = (i: number): Vec => { const [x, y, z] = position.getElement(i, []) as Vec; return [x, -z, y]; };
    for (let i = 0; i < index.length; i += 3) {
      const corners = [index[i]!, index[i + 1]!, index[i + 2]!];
      terrace.triangles.push({ points: corners.map(point) as [Vec, Vec, Vec], uvs: uv ? corners.map((c) => uv.getElement(c, [])) as [number[], number[], number[]] : null, slot });
    }
  }
  return terrace;
}
const built = new Map<string, Promise<{ row: Terrace; sha256: string }>>();
/** The row with these settings and its GLB's SHA-256, built once. A run takes a quarter of a minute, so the tests share theirs. */
function builtOnce(values: Values) {
  const key = JSON.stringify(Object.entries(values).sort());
  if (!built.has(key)) built.set(key, run(values).then(async (mesh) => ({ row: await read(mesh.glb.path), sha256: mesh.glb.sha256 })));
  return built.get(key)!;
}
const terrace = async (values: Values = {}) => (await builtOnce(values)).row;
const bytes = async (values: Values = {}) => (await builtOnce(values)).sha256;
/** A street of six with Variety, and the same street without. */
const STREET = { Houses: 6, Seed: 7, Variety: 0.7 }, PLAIN = { Houses: 6, Seed: 7 };
/** Rows that change several settings at once, whose parts do not overlap (see the settings test). */
const TALLER = { Frontage: 4.4, Depth: 7, Floors: 3, "Storey Height": 3.4, Steps: 4, "Window Width": 1, "Window Height": 1.5, "Sill Height": 0.9 };
const BARE = { Ornament: 0, "Chimney Height": 0, "Slate Course": 0, "Panes Across": 3, "Panes Up": 2 }, STEEP = { "Roof Pitch": 45, "Arched Heads": true };

const of = (row: Terrace, ...slots: string[]) => row.triangles.filter((triangle) => slots.includes(triangle.slot));
const points = (triangles: Terrace["triangles"]) => triangles.flatMap((triangle) => triangle.points);
const span = (values: number[]) => [Math.min(...values), Math.max(...values)] as const;
const near = (a: number, b: number, by = 1e-4) => Math.abs(a - b) <= by;
const distinct = (values: number[], by = 1e-3) => [...values].sort((a, b) => a - b).filter((v, i, all) => i === 0 || v - all[i - 1]! > by);
const middle = ({ points: [a, b, c] }: Terrace["triangles"][number]): Vec => [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
/** What a slot is made of, whatever order its triangles come in: every triangle's corners to a hundredth of a millimetre. For two runs whose numbers are the same numbers. */
function print(row: Terrace, slot: string) {
  const corner = (point: Vec) => point.map((v) => (Math.round(v * 1e5) / 1e5 || 0).toFixed(5)).join(",");
  return of(row, slot).map((triangle) => triangle.points.map(corner).sort().join(" ")).sort().join("\n");
}
/** The points of `a` that are no point of `b`, to well under a millimetre: for houses whose numbers were worked out another way round. */
function strays(a: Vec[], b: Vec[], by = 1e-4) {
  const cell = (v: number) => Math.round(v / (by * 4)), grid = new Set(b.map((p) => p.map(cell).join(",")));
  const steps = [-1, 0, 1];
  // A point within `by` of another lies in its cell or in one beside it.
  return a.filter(([x, y, z]) => !steps.some((i) => steps.some((j) => steps.some((k) => grid.has(`${cell(x) + i},${cell(y) + j},${cell(z) + k}`)))));
}
/** Whether two sets of triangles have their corners in the same places and are as many. */
const alike = (a: Terrace["triangles"], b: Terrace["triangles"]) => a.length === b.length && strays(points(a), points(b)).length + strays(points(b), points(a)).length === 0;
const moved = (triangles: Terrace["triangles"], { mirrored = false, shift = 0 } = {}) => triangles.map((triangle) => ({ ...triangle, points: triangle.points.map(([x, y, z]) => [(mirrored ? -x : x) + shift, y, z]) as [Vec, Vec, Vec] }));

/** The row's sizes, read off its parts. The end walls are the Party Wall slot while the row has no gable end. */
function measure(row: Terrace) {
  const ends = points(of(row, "Party Wall"));
  const [left, right] = span(ends.map((p) => p[0])), [front, back] = span(ends.map((p) => p[1]));
  const ridge = Math.max(...ends.map((p) => p[2])), eave = Math.max(...ends.filter((p) => near(p[1], front)).map((p) => p[2]));
  const frontDoors = of(row, ...DOORS).filter((triangle) => middle(triangle)[1] < 0);
  const ground = Math.min(...points(frontDoors).map((p) => p[2]));
  // The back wall has no bay: its panes tell the floors, and the two over one another the storey.
  const glass = of(row, "Sash Glass"), rear = glass.filter((triangle) => middle(triangle)[1] > back - 0.25), bay = glass.filter((triangle) => middle(triangle)[1] < front - 0.2);
  // A sash's pane seen flat on: upright, and taller than a fanlight. Each sash has one, so a window has two feet.
  const tall = (triangle: (typeof glass)[number]) => { const [low, high] = span(triangle.points.map((p) => p[2])); return high - low; };
  const wide = ({ points: [a, b, c] }: (typeof glass)[number]) => Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - a[0], c[1] - a[1]), Math.hypot(c[0] - b[0], c[1] - b[1]));
  const feet = (panes: typeof glass) => distinct(panes.filter((triangle) => tall(triangle) > 0.5 && wide(triangle) > 0.1).map((triangle) => Math.min(...triangle.points.map((p) => p[2]))));
  const rearFeet = feet(rear);
  // An opening's far side is one face in the Interior slot, as wide and tall as the opening in the brick.
  const openings = of(row, "Interior").filter((triangle) => middle(triangle)[1] < 0 && middle(triangle)[1] > front - 0.1 && middle(triangle)[2] > ground + 3.2)
    .map((triangle) => ({ wide: span(triangle.points.map((p) => p[0])), tall: span(triangle.points.map((p) => p[2])) }));
  const widest = openings.sort((a, b) => (b.wide[1] - b.wide[0]) - (a.wide[1] - a.wide[0]))[0];
  // The slab's rows of points come two to a course, on each side of the ridge.
  // The slab's rows of points on the front slope, under the ridge tiles: one course lies between two rows.
  const rise = (ridge - eave) / ((back - front) / 2);
  const rows = distinct(points(of(row, "Slate")).filter((p) => near(p[0], left) && p[1] < 0 && p[2] < ridge - 0.2).map((p) => p[1]));
  const steps = rows.slice(1).map((y, i) => y - rows[i]!).sort((a, b) => a - b);
  const pots = distinct(of(row, "Chimney Pots").map((triangle) => middle(triangle)[1]), 0.05);
  const before = (slot: string, out: number) => points(of(row, slot)).some((p) => near(p[1], front - out, 5e-4));
  return {
    length: right - left, depth: back - front, eave, ridge, pitch: (Math.atan(rise) * 180) / Math.PI, ground,
    storey: rearFeet.length > 2 ? rearFeet[2]! - rearFeet[0]! : NaN, sill: rearFeet[0]! - ground - 0.135, floors: rearFeet.length / 2, bayFloors: feet(bay).length / 2,
    doorSide: Math.sign(frontDoors.reduce((sum, triangle) => sum + middle(triangle)[0], 0)),
    window: widest ? { wide: widest.wide[1] - widest.wide[0], tall: widest.tall[1] - widest.tall[0] } : null,
    glassBack: Math.min(...points(glass.filter((triangle) => triangle.points.every((p) => near(p[1], triangle.points[0][1], 1e-6) && p[1] > front && p[1] < 0))).map((p) => p[1])) - front,
    course: steps.length ? steps[steps.length >> 1]! * Math.sqrt(1 + rise * rise) : NaN,
    pots: of(row, "Chimney Pots").length ? pots.length : 0, flue: pots.length > 1 ? pots[1]! - pots[0]! : NaN,
    top: Math.max(...points(of(row, "Brick")).map((p) => p[2])), area: front - Math.min(...points(of(row, "Brick")).map((p) => p[1])),
    // Keystones stand 60 mm before the wall, the corbelled course 55 mm and a door's hood 320 mm.
    ornament: Number(before("Dressings", 0.06)) + Number(before("Brick", 0.055)) + Number(before("Dressings", 0.32)),
  };
}
type Measure = ReturnType<typeof measure>;

/**
 * Where a house is outside what its sources give (docs/geometry-nodes.md#victorian-terrace): frontages from 12 feet to the
 * London rod of 16 feet 6 inches; about 26 feet deep; rooms 2.4 to 3.6 m high, under a floor; slate from its least pitch
 * of 20 degrees up; a sash about 4 feet wide and taller than wide; its glass 4 inches and more behind the wall; a course
 * of Countess slates 8 to 8 1/2 inches; a flue a brick wide with half a brick between flues, one for every fireplace.
 */
function outside(m: Measure, houses = 1) {
  const within = (name: string, value: number, low: number, high: number) => (value >= low && value <= high ? [] : [`${name} is ${value.toFixed(3)}, outside ${low} to ${high}`]);
  return [
    ...within("frontage", m.length / houses, 12 * 12 * INCH, 16.5 * 12 * INCH + 0.01), ...within("depth", m.depth, 7, 9), ...within("storey", m.storey, 2.6, 3.9),
    ...within("roof pitch", m.pitch, 20, 50), ...within("window width", m.window?.wide ?? NaN, 1, 1.4), ...within("window height to width", m.window ? m.window.tall / m.window.wide : NaN, 1.2, 2.2),
    ...within("glass behind the wall", m.glassBack, 4 * INCH, 0.3), ...within("slate course", m.course, 7.5 * INCH, 9 * INCH), ...within("flue to flue", m.flue, 13 * INCH, 14 * INCH),
    ...within("pots to a floor", m.pots / m.floors, 2, 2),
  ];
}

/**
 * How often lines through the row leave it more often than they enter it. Every face a line crosses counts one in or
 * one out by the side it is crossed from, and a closed surface gives every line as many of each. Parts may overlap and
 * may meet anywhere along an edge: only a missing or a turned face shows.
 */
function leaks(row: Terrace["triangles"], lines = 600) {
  let state = 12345;
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
  const all = points(row), low = [0, 1, 2].map((k) => Math.min(...all.map((p) => p[k]!))), high = [0, 1, 2].map((k) => Math.max(...all.map((p) => p[k]!)));
  const sub = (a: number[], b: number[]) => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!], dot = (a: number[], b: number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  const cross = (a: number[], b: number[]) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
  let open = 0;
  for (let line = 0; line < lines; line += 1) {
    const origin = [0, 1, 2].map((k) => low[k]! + random() * (high[k]! - low[k]!)), direction = [random() - 0.5, random() - 0.5, random() - 0.5];
    let sum = 0;
    for (const { points: [a, b, c] } of row) {
      // Möller and Trumbore, without a start or an end to the line.
      const e1 = sub(b, a), e2 = sub(c, a), h = cross(direction, e2), det = dot(e1, h);
      if (Math.abs(det) < 1e-12) continue;
      const s = sub(origin, a), u = dot(s, h) / det, q = cross(s, e1), v = dot(direction, q) / det;
      if (u >= 0 && v >= 0 && u + v <= 1) sum += Math.sign(det);
    }
    if (sum !== 0) open += 1;
  }
  return open;
}

/**
 * What is wrong with a row as a mesh: a line that finds it open, a triangle without area or without UVs, or UVs that are
 * not metres. A metre on a face is one unit of its UVs along every edge, and on a wall V is the height, so a brick
 * course stays level.
 */
function faults(row: Terrace) {
  const found: string[] = [], open = leaks(row.triangles);
  if (open) found.push(`${open} of 600 lines find it open`);
  let worst = 0, tilted = 0, flat = 0, bare = 0;
  for (const { points: corners, uvs } of row.triangles) {
    const normal = [0, 1, 2].map((k) => (corners[1][(k + 1) % 3]! - corners[0][(k + 1) % 3]!) * (corners[2][(k + 2) % 3]! - corners[0][(k + 2) % 3]!) - (corners[1][(k + 2) % 3]! - corners[0][(k + 2) % 3]!) * (corners[2][(k + 1) % 3]! - corners[0][(k + 1) % 3]!));
    if (Math.hypot(...normal) < 1e-9) flat += 1;
    if (!uvs) { bare += 1; continue; }
    const upright = Math.abs(normal[2]!) < 1e-6 * Math.hypot(...normal);
    for (const [i, j] of [[0, 1], [1, 2], [2, 0]] as const) {
      worst = Math.max(worst, Math.abs(Math.hypot(...corners[i].map((v, k) => v - corners[j][k]!)) - Math.hypot(uvs[i]![0]! - uvs[j]![0]!, uvs[i]![1]! - uvs[j]![1]!)));
      if (upright) tilted = Math.max(tilted, Math.abs(Math.abs(corners[i][2] - corners[j][2]) - Math.abs(uvs[i]![1]! - uvs[j]![1]!)));
    }
  }
  if (flat) found.push(`${flat} triangles are without area`);
  if (bare) found.push(`${bare} triangles have no UVs`);
  if (worst >= 2e-4 || tilted >= 2e-4) found.push(`an edge's UVs are ${worst} m off its length, and ${tilted} m off its height on a wall`);
  return found;
}

test("Victorian Terrace is listed in its family and builds a house from its seed", { skip, timeout: TIMEOUT }, warm(async () => {
  const listing = await listGeometryNodeGroups({ cacheDirectory: path.join(await work(), "cache") });
  const group = listing.groups.find(({ name }) => name === GROUP)!;
  assert.ok(group, "the group is listed");
  assert.deepEqual([group.family, group.role, group.supported], ["victorian", "group", true]);
  assert.deepEqual(group.inputs.map(({ name }) => name), SETTINGS);
  assert.ok(group.inputs.every(({ description }) => description.length > 20) && group.description.length > 20, "every setting says what it does");
  assert.deepEqual(group.outputs.map(({ name, geometryKind }) => [name, geometryKind]), [["Mesh", "mesh"]]);

  const house = await terrace(), m = measure(house);
  // A slot with faces is a primitive of the GLB. The mesh lists the other doors too (the sidecar has them).
  assert.deepEqual([...house.slots].sort(), ["Brick", "Party Wall", "Dressings", "Slate", "Paintwork", "Sash Glass", "Interior", "Chimney Pots", "Ironwork", "Door Black"].sort());
  assert.ok(house.triangles.length > 3000 && house.triangles.length < 3600, `one house has ${house.triangles.length} triangles`);
  assert.ok(near(m.length, FRONTAGE) && near(m.depth, DEPTH), `it is ${m.length} by ${m.depth} m`);
  assert.deepEqual([m.floors, m.bayFloors, m.doorSide, m.pots, m.ornament], [2, 1, -1, 4, 1], "two floors, a bay on the ground floor, the door on the left, four pots and Ornament 1");
  assert.ok(near(m.ground, 2 * RISER) && near(m.pitch, 30, 1e-3), "two steps up and a roof of 30 degrees");
  assert.ok(near(m.window!.wide, 48 * INCH) && near(m.window!.tall, 72 * INCH * 0.883) && near(m.sill, 30 * INCH), `windows four feet wide over sills two and a half feet up: ${JSON.stringify(m.window)}, ${m.sill}`);
  const [low] = span(points(house.triangles).map((p) => p[2]));
  assert.ok(near(low, 0), "it stands on the pavement");
}));

test("Victorian Terrace: every setting changes what it names and leaves the rest", { skip, timeout: TIMEOUT }, warm(async () => {
  const house = await terrace(), was = measure(house);
  const count = (row: Terrace, slot: string) => of(row, slot).length;
  /**
   * New values, the slots they may change (all of which they must), and what must then be true of the house. Settings
   * share a row where no two of them may change the same slot, or where each has a measure of its own: a house is
   * 16 seconds of Blender, so 14 settings take nine rows and not twenty.
   */
  const cases: [Values, string[], (now: Measure, row: Terrace) => boolean][] = [
    // The house's and its windows' sizes move every part. Each has its own measure, and what none of them names stays: pitch, bay, door side, ornament, flues.
    [TALLER, SLOTS.filter((slot) => !["Arch Brick", "Door Red", "Door Green", "Door Blue"].includes(slot)), (now) => near(now.length, 4.4) && near(now.depth, 7) && now.floors === 3 && near(now.storey, 3.4) && near(now.ground, 4 * RISER)
      && near(now.window!.wide, 1) && near(now.window!.tall, 1.5 * 0.883) && near(now.sill, 0.9)
      && now.pots === 6 && near(now.pitch, was.pitch, 1e-3) && now.bayFloors === was.bayFloors && now.doorSide === was.doorSide && now.ornament === was.ornament && near(now.flue, was.flue)],
    // Front area: brick and stone. One pane across: paintwork, a bar of twelve triangles less in each sash of six windows. Slate course: slate.
    [{ "Front Area": 0, "Panes Across": 1, "Slate Course": 0.4 }, ["Brick", "Dressings", "Paintwork", "Slate"], (now, row) => now.area < 0.7 && count(row, "Paintwork") === count(house, "Paintwork") - 144
      && near(now.course, 0.4, 0.03) && near(now.ridge, was.ridge) && now.ornament === was.ornament && now.pots === was.pots],
    // Ornament 0: stone. No chimney: brick and pots, and the ridge tiles run on where the stack stood. A plain slab: slate.
    // Three panes across and two up: paintwork, two bars more in each sash of the six wide windows and one in each of the bay's two narrow ones.
    [BARE, ["Dressings", "Brick", "Chimney Pots", "Slate", "Paintwork"], (now, row) => now.ornament === 0 && now.pots === 0 && now.top < was.top - 0.8 && !(now.course < 1) && near(now.area, was.area)
      && count(row, "Paintwork") === count(house, "Paintwork") + (6 * 2 * 2 + 2 * 2 * 1) * 12],
    [{ Ornament: 3 }, ["Brick", "Dressings"], (now) => now.ornament === 3],
    // The pitch: both end walls, the roof, the stack and the gutters. Arched heads: an arch of 68 triangles for each of seven lintels of twelve, and nothing of the wall.
    [STEEP, ["Brick", "Party Wall", "Slate", "Chimney Pots", "Ironwork", "Dressings", "Arch Brick"], (now, row) => near(now.pitch, 45, 1e-3) && near(now.eave, was.eave) && now.ridge > was.ridge + 0.5
      && count(row, "Arch Brick") === 7 * 68 && count(row, "Dressings") === count(house, "Dressings") - 7 * 12 && now.ornament === was.ornament],
    [{ "Left End": true }, ["Brick", "Party Wall", "Slate"], (_, row) => Math.min(...points(of(row, "Party Wall")).map((p) => p[0])) > 0],
    [{ "Right End": true }, ["Brick", "Party Wall", "Slate"], (_, row) => Math.max(...points(of(row, "Party Wall")).map((p) => p[0])) < 0],
    [{ "Bay Window": 0 }, ["Brick", "Dressings", "Slate", "Paintwork", "Sash Glass", "Interior"], (now) => now.bayFloors === 0 && now.floors === 2],
    [{ "Bay Window": 2 }, ["Brick", "Dressings", "Slate", "Paintwork", "Sash Glass", "Interior"], (now) => now.bayFloors === 2 && now.floors === 2],
  ];
  const problems: string[] = [];
  for (const [values, may, holds] of cases) {
    const row = await terrace(values), name = JSON.stringify(values);
    for (const slot of SLOTS) {
      const same = print(row, slot) === print(house, slot);
      if (same === may.includes(slot)) problems.push(`${name} ${same ? "left" : "changed"} ${slot}`);
    }
    if (!holds(measure(row), row)) problems.push(`${name} did not do what it names: ${JSON.stringify(measure(row))}`);
  }
  // The door on the right is the same house seen in a mirror, slot by slot.
  const turned = await terrace({ "Door On Right": true });
  if (measure(turned).doorSide !== 1) problems.push("Door On Right left the door on the left");
  // A face is cut into triangles from its first corner, which the mirror image has elsewhere: the corners are compared.
  // The downpipe stands on every second party line, on the door's side of a house with its door on the left.
  for (const slot of SLOTS) {
    const mirror = moved(of(house, slot), { mirrored: true }), now = of(turned, slot);
    const same = slot === "Ironwork" ? now.length === mirror.length - 12 && strays(points(now), points(mirror)).length === 0 : alike(now, mirror);
    if (!same) problems.push(`Door On Right does not mirror ${slot}`);
  }
  assert.deepEqual(problems, [], JSON.stringify(was));
}));

test("Victorian Terrace: the same seed gives the same bytes, and another seed another street", { skip, timeout: TIMEOUT }, warm(async () => {
  // Built twice, once past the cache: one seed, one street.
  assert.equal((await run(STREET, true)).glb.sha256, await bytes(STREET), "one seed, one street");
  assert.notEqual(await bytes(PLAIN), await bytes({ ...PLAIN, Seed: 8 }), "another seed, another street");
  // Without Variety the seed paints the doors and nothing else.
  const one = await terrace(PLAIN), two = await terrace({ ...PLAIN, Seed: 8 });
  for (const slot of SLOTS) assert.equal(print(one, slot) === print(two, slot), !DOORS.includes(slot) || of(one, slot).length + of(two, slot).length === 0, `the seed and ${slot}`);
  assert.ok(DOORS.filter((slot) => of(one, slot).length).length > 1, "a street has doors of more than one colour");
}));

test("Victorian Terrace is closed all round, with UVs in metres", { skip, timeout: TIMEOUT }, warm(async () => {
  // One house; a street far from the middle; three floors up four steps; rich ornament; a gable end; a plain slab without stacks; arched heads.
  for (const values of [{}, STREET, TALLER, { Ornament: 3 }, { "Left End": true }, BARE, STEEP]) assert.deepEqual(faults(await terrace(values)), [], JSON.stringify(values));
  // Without one triangle of an end wall, or with the wall turned inside out, lines do find the house open.
  const house = await terrace(), wall = of(house, "Party Wall"), rest = house.triangles.filter((triangle) => triangle.slot !== "Party Wall");
  assert.ok(leaks([...rest, ...wall.slice(1)]) > 0, "a missing face shows");
  assert.ok(leaks([...rest, ...wall.map((triangle) => ({ ...triangle, points: [triangle.points[0], triangle.points[2], triangle.points[1]] as [Vec, Vec, Vec] }))]) > 0, "a turned face shows");
}));

test("Victorian Terrace: houses meet on their party walls and a row keeps its lines", { skip, timeout: TIMEOUT }, warm(async () => {
  // Two houses placed side by side, the second the mirror image of the first, as the group's own row has them.
  const first = await terrace(), second = await terrace({ "Door On Right": true }), pair = await terrace({ Houses: 2 });
  const wall = (row: Terrace, side: number) => distinct(points(of(row, "Party Wall")).filter((p) => Math.sign(p[0]) === side).map((p) => p[0]), 1e-7);
  assert.deepEqual([wall(first, 1), wall(second, -1)], [[FRONTAGE / 2].map(Math.fround), [-FRONTAGE / 2].map(Math.fround)], "each party wall is one plane, half a frontage from the middle");
  const outline = (row: Terrace, side: number) => distinct(points(of(row, "Party Wall")).filter((p) => Math.sign(p[0]) === side).map((p) => p[1] * 100 + p[2]), 1e-5);
  assert.deepEqual(outline(first, 1), outline(second, -1), "the two walls have one outline");
  // Nothing of a house reaches past its party walls: gutters and string course stop on them.
  for (const row of [first, second]) assert.ok(points(row.triangles).every((p) => Math.abs(p[0]) <= FRONTAGE / 2 + 1e-5), "a house keeps to its frontage");
  // Their halves of the shared stack meet on the party line: the first's reaches it from the left, the second's from the right.
  const stack = (row: Terrace) => span(points(of(row, "Brick")).filter((p) => p[2] > measure(row).ridge + 0.3).map((p) => p[0]));
  assert.ok(near(stack(first)[1], FRONTAGE / 2, 1e-6) && near(stack(second)[0], -FRONTAGE / 2, 1e-6), "both halves of the stack stand on the party line");
  // The group's own row of two is those two houses: the same glass, paintwork, stone, pots and ironwork in the same places.
  for (const slot of ["Sash Glass", "Paintwork", "Dressings", "Chimney Pots", "Ironwork", "Interior"]) {
    assert.ok(alike(of(pair, slot), [...moved(of(first, slot), { shift: -FRONTAGE / 2 }), ...moved(of(second, slot), { shift: FRONTAGE / 2 })]), `a row of two has the two houses' ${slot}`);
  }

  // A street of six with Variety keeps what a street keeps, and varies what it varies.
  const plain = await terrace(PLAIN), varied = await terrace(STREET);
  const m = measure(varied);
  assert.ok(near(m.length, 6 * FRONTAGE, 1e-4) && near(m.eave, measure(plain).eave) && near(m.ridge, measure(plain).ridge), "one eaves line and one ridge");
  for (const slot of ["Party Wall", "Chimney Pots", "Ironwork", ...DOORS]) assert.equal(print(varied, slot), print(plain, slot), `Variety leaves ${slot}`);
  assert.notEqual(print(varied, "Sash Glass"), print(plain, "Sash Glass"), "some pairs have another bay");
  // Doors stand in pairs: the gaps between them take turns, and every second gap is the same.
  const doors = distinct(of(varied, ...DOORS).filter((triangle) => middle(triangle)[1] < 0).map((triangle) => Math.round(middle(triangle)[0] * 20) / 20), 0.5);
  const centres = Array.from({ length: 6 }, (_, i) => doors.filter((x) => Math.floor(x / FRONTAGE + 3) === i)).map((xs) => (Math.min(...xs) + Math.max(...xs)) / 2);
  const gaps = centres.slice(1).map((x, i) => x - centres[i]!);
  assert.ok(gaps.every((gap, i) => near(gap, gaps[i % 2]!, 0.11)) && gaps[0]! > gaps[1]! + 2, `the doors' gaps are ${gaps.map((gap) => gap.toFixed(2))}`);
  assert.ok(of(varied, "Chimney Pots").length === of(plain, "Chimney Pots").length && distinct(of(varied, "Chimney Pots").map((triangle) => Math.round(middle(triangle)[0] * 10) / 10), 1).length === 3, "a stack stands on every second party wall");
}));

test("Victorian Terrace has the sizes its sources give, and a wrong house has not", { skip, timeout: TIMEOUT }, warm(async () => {
  assert.deepEqual(outside(measure(await terrace())), []);
  assert.deepEqual(outside(measure(await terrace(STREET)), 6), []);
  // A house too wide and too shallow, under a roof too steep, in courses twice as long, with windows six feet wide, misses each of those.
  const wrong = outside(measure(await terrace({ Frontage: 7.5, Depth: 5.5, "Roof Pitch": 55, "Slate Course": 0.45, "Window Width": 1.8 })));
  for (const name of ["frontage", "depth", "roof pitch", "slate course", "window width"]) assert.ok(wrong.some((problem) => problem.startsWith(name)), `the wrong house misses ${name}: ${wrong.join("; ")}`);
}));
