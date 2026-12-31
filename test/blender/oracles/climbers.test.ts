// Climbing Stems and Ivy Leaves (asset-tooling#1563) against their oracle, the hanging plants of TreeGen Studio, by
// docs/oracle-parity.md. Its own code grows vines on the same four things (climbing-parity.ts) and one measure reads
// both; every limit comes from the oracle's own seeds (plant-parity.ts). The leaves are compared on the oracle's shoots.
// Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER; the first run fetches the pinned TreeGen Studio.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { listGeometryNodeGroups, runGeometryNodeGroup, withWarmGeometryNodes, type GeometryNodeValue } from "../../../src/geometry-nodes.ts";
import { parityProblems } from "../../oracle-parity.ts";
import { judgeAgainst, mean, type Measured } from "./plant-parity.ts";
import {
  cardLeaves, inBlender, measureLeaves, measureStems, oracleLeaves, oracleStems, oracleSurface, stemsOf, SURFACES, writeLines, writeSurface, type Leaf, type Stem, type Vec,
} from "./climbing-parity.ts";

const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const TIMEOUT = 1_800_000;
type Values = Record<string, GeometryNodeValue>;
type Input = { glb: string; sidecar?: string };
// The groups were looked at on seeds 100 to 305 against the oracle's 2000 to 3191. These are others.
const ORACLE_SEED = 5000, ORACLES = 96, SEED = 7000, SEEDS = 24;
/**
 * Round the pillar's edges only what the corners don't decide is judged. TreeGen Studio takes the first of two equally
 * near faces there, so whether a stem goes round depends on the order of the surface's triangles: with the same seeds,
 * 0.20 to 0.27 of a vine is behind this pillar for five orders of them. Ours goes round every edge, by decision.
 */
const ROUND_CORNERS = ["stems", "shoots", "twigs", "metres", "mainMetres", "shootMetres", "shootLength", "top", "mainThick", "shootThick", "twigThick", "taper"];
/** A leaf's place and turn. Its size is not judged as a distribution: see the test. */
const LEAF_TURN = ["faceOut", "faceUp", "faceUpSpread", "faceSideSpread", "tipDown", "tipDownSpread", "tipOut", "tipSideSpread"];

const once = <T>(make: () => Promise<T>) => { let made: Promise<T> | undefined; return () => (made ??= make()); };
const work = once(() => mkdtemp(path.join(os.tmpdir(), "climbers-test-")));
/** Runs a test's steps on one Blender. */
const warm = (body: (t: test.TestContext) => Promise<void>) => async (t: test.TestContext) => withWarmGeometryNodes(() => body(t), { cacheDirectory: path.join(await work(), "cache") });
let runs = 0;
async function run(group: string, values: Values, geometry: Record<string, Input>, replay = false) {
  const directory = await work();
  return (await runGeometryNodeGroup({ schemaVersion: 1, group, values, geometry }, {
    outputDirectory: path.join(directory, `run-${(runs += 1)}`), baseDirectory: directory, cacheDirectory: path.join(directory, "cache"), replay,
  })).outputs;
}
const sidecar = async (output: { sidecar: { path: string } }) => JSON.parse(await readFile(output.sidecar.path, "utf8"));
/** A vine on one of the surfaces, rooted and sized as the oracle's. */
async function climb(name: string, values: Values = {}, replay = false) {
  const { foot, height, spread, mains } = SURFACES[name]!;
  return run("Climbing Stems", { Foot: inBlender(foot), Height: height, Spread: spread, "Main Stems": mains, ...values }, { Surface: { glb: await writeSurface(await work(), name) } }, replay);
}
const vine = async (name: string, values: Values = {}) => stemsOf(await sidecar((await climb(name, values)).Stems!));
const measured = (metrics: Record<string, number>) => ({ metrics }) as unknown as Measured;
const seeds = (first: number, count: number) => Array.from({ length: count }, (_, i) => first + i);
async function primitives(file: string) {
  return (await new NodeIO().read(file)).getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives()).map((each) => {
    // The parts of a mesh share one list of vertices, so a part has only those its triangles name.
    const index = each.getIndices()!, uv = each.getAttribute("TEXCOORD_0"), own = uv ? Array.from({ length: index.getCount() }, (_, i) => uv.getElement(index.getScalar(i), [])) : [];
    const bounds = (pick: (a: number, b: number) => number, from: number) => [0, 1].map((axis) => own.reduce((most, at) => pick(most, at[axis]!), from));
    return { slot: each.getMaterial()?.getName(), triangles: index.getCount() / 3, uv: { low: bounds(Math.min, Infinity), high: bounds(Math.max, -Infinity) } };
  });
}

test("a vine is listed, holds on to what it climbs, leaves no working attribute, and has the same bytes for the same seed", { skip, timeout: TIMEOUT }, warm(async () => {
  for (const name of ["Climbing Stems", "Ivy Leaves"]) {
    const listed = (await listGeometryNodeGroups({ cacheDirectory: path.join(await work(), "cache") })).groups.find((group) => group.name === name);
    assert.deepEqual([listed?.family, listed?.supported, listed?.diagnostics], ["climbers", true, []]);
  }
  const first = await climb("pillar", { Seed: 3 }), again = await climb("pillar", { Seed: 3 }, true), other = await climb("pillar", { Seed: 4 });
  for (const name of ["Stems", "Mesh"]) assert.deepEqual([again[name]!.glb.sha256, again[name]!.sidecar.sha256], [first[name]!.glb.sha256, first[name]!.sidecar.sha256]);
  assert.notEqual(other.Mesh!.glb.sha256, first.Mesh!.glb.sha256, "another seed is another vine");

  const curves = (await sidecar(first.Stems!)).curves as { pointAttributes: { name: string }[] }, mesh = (await sidecar(first.Mesh!)).mesh as { materials: string[]; uvMaps: string[]; attributes: { name: string }[] };
  assert.deepEqual(curves.pointAttributes.map(({ name }) => name).filter((name) => name.startsWith("climb_")), []);
  for (const name of ["radius", "surface_normal", "level"]) assert.ok(curves.pointAttributes.some((each) => each.name === name), name);
  assert.deepEqual([mesh.materials, mesh.uvMaps, mesh.attributes.filter(({ name }) => name.startsWith("climb_"))], [["Climber Stem"], ["UVMap"], []]);

  for (const name of Object.keys(SURFACES)) {
    const surface = await oracleSurface(name);
    // The line through every second point of a stem cuts an edge by up to 2 cm. Nowhere is a stem further off.
    for (const { points } of await vine(name, { Seed: 11 })) for (const point of points) assert.ok(surface.nearest(...point, .05), `${name}: ${point} is off the surface`);
  }
}));

test("each setting does what it says, a vine grows from every point of Feet, and nothing grows out of reach", { skip, timeout: TIMEOUT }, warm(async () => {
  const count = (stems: Stem[], level: number) => stems.filter((stem) => stem.level === level).length, thick = (stems: Stem[]) => Math.max(...stems.flatMap(({ radii }) => radii));
  const plain = await vine("wall", { Seed: 21 }), bare = await vine("wall", { Seed: 21, Levels: 0 }), one = await vine("wall", { Seed: 21, Levels: 1 });
  assert.deepEqual([count(bare, 0), bare.length], [3, 3]);
  assert.deepEqual([count(one, 0), count(one, 2)], [3, 0]);
  assert.ok(count(one, 1) > 0 && count(plain, 2) > 0);
  assert.equal(count(await vine("wall", { Seed: 21, "Main Stems": 5, Levels: 0 }), 0), 5);
  assert.ok((await vine("wall", { Seed: 21, Branching: 2 })).length > plain.length * 1.3);
  assert.ok(Math.abs(thick(await vine("wall", { Seed: 21, Thickness: 2 })) / thick(plain) - 2) < 1e-3);
  const top = (stems: Stem[]) => Math.max(...stems.flatMap(({ points }) => points.map((p) => p[1]))), wide = (stems: Stem[]) => measureStems(stems, "wall").wide!;
  const low = top(await vine("wall", { Seed: 21, Height: 1 }));
  assert.ok(low < 1.1 && top(plain) > low * 1.5 && top(plain) < 3.1, `${low} m and ${top(plain)} m high for a Height of 1 and 3`);
  assert.ok(wide(await vine("wall", { Seed: 21, Spread: 4 })) > wide(await vine("wall", { Seed: 21, Spread: .3 })));
  // Six sides to a main stem and four to a side shoot, two triangles to a side.
  const stems = await climb("wall", { Seed: 21 }), tubes = (await primitives(stems.Mesh!.glb.path)).reduce((sum, { triangles }) => sum + triangles, 0);
  assert.equal(tubes, plain.reduce((sum, { points, level }) => sum + (points.length - 1) * (level ? 4 : 6) * 2, 0));

  // On the ground beside the wall counts as on it, and Feet stands in for Foot.
  const wall = { glb: await writeSurface(await work(), "wall") };
  const beside = stemsOf(await sidecar((await run("Climbing Stems", { Foot: inBlender([0, 0, .25]), Levels: 0 }, { Surface: wall })).Stems!));
  assert.ok(beside.every(({ points }) => Math.abs(points[0]![2]) < .02));
  const strip = await run("Scatter on Surface", { Density: 1, Seed: 2 }, { Surface: wall }), feet = (await sidecar(strip.Points!)).pointCloud.count as number;
  const many = stemsOf(await sidecar((await run("Climbing Stems", { Height: .5, Levels: 0, "Main Stems": 1 }, { Surface: wall, Feet: { glb: strip.Points!.glb.path, sidecar: strip.Points!.sidecar.path } })).Stems!));
  assert.ok(feet > 20 && many.length > feet * .4 && many.length <= feet, `${many.length} vines from ${feet} feet, some of them on the wall's top and underside`);
  await assert.rejects(async () => {
    const away = await run("Climbing Stems", { Foot: inBlender([0, 0, 3]) }, { Surface: wall }), curves = (await sidecar(away.Stems!)).curves;
    assert.ok(curves && curves.count > 0, "nothing grew");
  }, /nothing grew|empty/);
}));

test("stems grow as TreeGen Studio's do, on a wall, a trunk, an inside corner and round a pillar", { skip, timeout: TIMEOUT }, warm(async (t) => {
  for (const name of Object.keys(SURFACES)) {
    const theirs = await oracleStems(name, seeds(ORACLE_SEED, ORACLES)), names = name === "pillar" ? ROUND_CORNERS : undefined;
    const oracle = theirs.map((stems) => measured(measureStems(stems, name))), judge = judgeAgainst(oracle, 1, SEEDS, names), mine: Stem[][] = [];
    for (const seed of seeds(SEED, SEEDS)) mine.push(await vine(name, { Seed: seed }));
    const metrics = judge(mine.map((stems) => measured(measureStems(stems, name))));
    t.diagnostic(`${name}: ${metrics.map((each) => `${each.name} ${each.value.toFixed(2)}/${each.limit.toFixed(2)}`).join(", ")}`);
    assert.deepEqual(parityProblems(metrics), [], name);

    // The measure tells a vine from other lines: the oracle's stems drawn straight, and its vines at two thirds of their size.
    const straight = theirs.slice(0, SEEDS).map((stems) => stems.map((stem) => ({ ...stem, points: stem.points.map((_, i) => stem.points[0]!.map((v, k) => v + (stem.points.at(-1)![k]! - v) * i / (stem.points.length - 1)) as Vec) })));
    const small = theirs.slice(0, SEEDS).map((stems) => stems.map((stem) => ({ ...stem, points: stem.points.map((p) => p.map((v) => v * 2 / 3) as Vec) })));
    for (const [what, wrong] of Object.entries({ straight, small })) assert.ok(parityProblems(judge(wrong.map((stems) => measured(measureStems(stems, name))))).length >= 3, `${name}: ${what} stems pass`);

    if (name !== "pillar") continue;
    const share = (test: (p: Vec) => boolean) => mine.filter((stems) => stems.some(({ points }) => points.some(test))).length / SEEDS;
    assert.ok(share((p) => p[0] > .4 && p[2] < -.1) > .9 && share((p) => p[0] < -.4 && p[2] < -.1) > .7 && share((p) => p[1] > 2.2) > .8, "vines go round both sides and over the top");
    const behind = (of: Measured[]) => mean(of.map(({ metrics: { behind: value } }) => value!));
    assert.ok(behind(mine.map((stems) => measured(measureStems(stems, name)))) > behind(oracle), "no less of a vine than of the oracle's gets round");
  }
}));

test("leaves sit and hang as TreeGen Studio's do on the same shoots", { skip, timeout: TIMEOUT }, warm(async (t) => {
  const theirs = await oracleLeaves("wall", seeds(ORACLE_SEED, 48)), count = 8, mine: Leaf[][] = [];
  const judge = judgeAgainst(theirs.map(({ leaves }) => measured(measureLeaves(leaves))), 1, count, LEAF_TURN);
  for (const [i, { shoots }] of theirs.slice(0, count).entries()) {
    const made = await run("Ivy Leaves", { Seed: SEED + i, Cards: true, Stalks: false }, { Stems: await writeLines(await work(), `shoots-${i}`, shoots) });
    mine.push(await cardLeaves(made.Mesh!.glb.path));
  }
  const metrics = judge(mine.map((leaves) => measured(measureLeaves(leaves))));
  t.diagnostic(metrics.map((each) => `${each.name} ${each.value.toFixed(2)}/${each.limit.toFixed(2)}`).join(", "));
  assert.deepEqual(parityProblems(metrics), []);
  // TreeGen Studio makes a leaf young by how far its shoot was meant to grow, this by how far it did: every stem here ends
  // in young leaves. That makes a leaf 1 to 2 % smaller on average, and brings it as much nearer to the wall.
  for (const name of ["size", "off"]) {
    const [ours, oracle] = [mine, theirs.slice(0, count).map(({ leaves }) => leaves)].map((some) => mean(some.map((leaves) => measureLeaves(leaves)[name]!))) as [number, number];
    assert.ok(Math.abs(ours / oracle - 1) < .03, `${name}: ${ours} against ${oracle}`);
  }
  const flat = theirs.slice(0, count).map(({ leaves }) => leaves.map((leaf) => ({ ...leaf, face: [0, 0, 1] as Vec, tip: [0, -1, 0] as Vec })));
  assert.equal(parityProblems(judge(flat.map((leaves) => measured(measureLeaves(leaves))))).length, LEAF_TURN.length, "leaves pressed flat on the wall pass");
}));

test("Ivy Leaves builds lobed leaves, cards or a leaf of one's own, with and without stalks", { skip, timeout: TIMEOUT }, warm(async () => {
  const stems = (await climb("wall", { Seed: 31 })).Stems!, on = { Stems: { glb: stems.glb.path, sidecar: stems.sidecar.path } };
  const made = async (values: Values, extra: Record<string, Input> = {}) => {
    const outputs = await run("Ivy Leaves", { Seed: 5, ...values }, { ...on, ...extra }), parts = await primitives(outputs.Mesh!.glb.path), of = (slot: string) => parts.find((part) => part.slot === slot);
    return { leaf: of("Ivy Leaf"), stalk: of("Climber Stem"), parts, points: (await sidecar(outputs.Foliage!)).pointCloud as { count: number; attributes: { name: string }[] }, mesh: (await sidecar(outputs.Mesh!)).mesh as { attributes: { name: string }[] } };
  };
  const plain = await made({}), n = plain.points.count;
  assert.ok(n > 200);
  assert.deepEqual([plain.leaf!.triangles, plain.stalk!.triangles], [n * 11, n * 6]);
  assert.deepEqual(plain.mesh.attributes, [], "a leaf keeps nothing of its point");
  assert.deepEqual(plain.points.attributes.map(({ name }) => name).filter((name) => name.startsWith("ivy_")), []);
  for (const name of ["surface_normal", "direction", "size"]) assert.ok(plain.points.attributes.some((each) => each.name === name), name);
  const { low, high } = plain.leaf!.uv, along = plain.stalk!.uv;
  assert.ok([...low, ...high].every((v) => v > -1e-6 && v < 1 + 1e-6) && high[1]! - low[1]! > .9, `a leaf fills its texture: ${low} to ${high}`);
  assert.ok(along.high[1]! - along.low[1]! < 1, `the bark repeats along a stalk: ${along.low} to ${along.high}`);

  const cards = await made({ Cards: true, Stalks: false });
  assert.deepEqual([cards.points.count, cards.leaf!.triangles, cards.stalk], [n, n * 4, undefined]);
  const own = await made({ Stalks: false }, { Leaf: { glb: await writeSurface(await work(), "blade", [[[0, 0, 0], [.2, 0, -1], [-.2, 0, -1]]]) } });
  assert.equal(own.parts.reduce((sum, { triangles }) => sum + triangles, 0), n);
  assert.ok((await made({ Spacing: .072 })).points.count < n * .6);
  assert.ok((await made({ "Bare Foot": 1 })).points.count < n);
}));
