// The Tree group (asset-tooling#1253) against its oracle, the pinned Modular Tree, by docs/oracle-parity.md. Both run as
// producer steps over the same sizes and seeds, and tree-skeleton.ts recovers trunk, branches and twigs from both meshes
// the same way. Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER; the oracle also needs `bun scripts/fetch-world-sources.ts`.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile } from "node:fs/promises";
import { listGeometryNodeGroups, parseGeometrySidecar, runGeometryNodeGroup, withWarmGeometryNodes, type GeometryNodesRequest, type GeometryNodeValue } from "../../../src/geometry-nodes.ts";
import { worldInputs, worldSources } from "../../../src/world-sources.ts";
import { parityProblems, type KnownGap, type ParityMetric } from "../../oracle-parity.ts";
import { measureTree, readTree, skeleton, type Skeleton, type TreeMesh } from "./tree-skeleton.ts";

const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const oracleMissing = skip || await worldInputs("MTree", {}, (await worldSources()).runtime).then(() => false as const, (error: Error) => error.message);
const TIMEOUT = 1_800_000;
/** Two trees, each with its own seeds. The group was shaped on seeds 1 to 12, so these are others. */
const SIZES = [
  { name: "8 m", Height: 8, Spread: 3, Density: 2, seeds: Array.from({ length: 12 }, (_, i) => 101 + i) },
  { name: "12 m", Height: 12, Spread: 4, Density: 1.5, seeds: Array.from({ length: 12 }, (_, i) => 201 + i) },
];
type Size = (typeof SIZES)[number];
type Values = Record<string, GeometryNodeValue>;
const STEP = 0.03, LEAST = 0.12; // metres between slices, and the shortest limb that counts

const once = <T>(make: () => Promise<T>) => { let made: Promise<T> | undefined; return () => (made ??= make()); };
const work = once(() => mkdtemp(path.join(os.tmpdir(), "tree-test-")));
let runs = 0;
async function run(group: string, values: Values, replay = false, geometry: GeometryNodesRequest["geometry"] = {}) {
  const directory = await work();
  return (await runGeometryNodeGroup({ schemaVersion: 1, group, values, geometry }, { outputDirectory: path.join(directory, `run-${(runs += 1)}`), baseDirectory: directory, cacheDirectory: path.join(directory, "cache"), replay })).outputs;
}
/** Runs a test's steps on one Blender. */
const warm = (body: () => Promise<void>) => async () => withWarmGeometryNodes(body, { cacheDirectory: path.join(await work(), "cache") });
const wood = async (group: string, values: Values) => readTree((await run(group, values)).Mesh!.glb.path);

/** MTree grows whole steps of a third of a metre, one short of the length asked for, and its trunk is one of 48 longer. */
const grown = (metres: number) => (Math.floor(metres * 3) - 1) / 3;
/** What src/world-sources.ts asks MTree for, in the group's terms. */
const same = ({ Height, Spread, Density }: Size): Values => ({
  Height: (Height * 49) / 48, "Trunk Radius": Height * 0.031, Density, "Branch Length": grown(Spread),
  "Twig Length": grown(Spread * 0.34) / grown(Spread), "Twig Density": Density * Math.min(1.7, (0.3 * Height) / Spread),
});
async function each(size: Size, group: string, values: Values) {
  const trees: TreeMesh[] = [];
  for (const Seed of size.seeds) trees.push(await wood(group, { ...values, Seed }));
  return trees;
}
const oracles = SIZES.map((size) => once(() => each(size, "MTree", { Height: size.Height, Spread: size.Spread, Density: size.Density, Leaves: 0 })));
const ours = (size: Size, values: Values = {}) => each(size, "Tree", { ...same(size), ...values });

type Measured = Record<string, number[]>;
const measured = (trees: TreeMesh[], step = STEP): Measured[] => trees.map((tree) => measureTree(tree, skeleton(tree, step, LEAST)));
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
const average = (curves: number[][]) => curves[0]!.map((_, i) => mean(curves.map((curve) => curve[i]!)));
const apart = (a: number[], b: number[]) => mean(a.map((v, i) => Math.abs(v - b[i]!)));
const variety = (curves: number[][]) => mean(curves.map((curve) => apart(curve, average(curves)))) * Math.sqrt(curves.length / (curves.length - 1));
/** Every way to split `items` into two halves. */
function halves<T>(items: T[]) {
  const splits: [T[], T[]][] = [];
  for (let bits = 0; bits < 1 << items.length; bits += 2) {
    const one = items.filter((_, i) => (bits >> i) & 1);
    if (one.length * 2 === items.length) splits.push([one, items.filter((_, i) => !((bits >> i) & 1))]);
  }
  return splits;
}
/**
 * `mine` against the oracle's seeds. `off`: how far apart the two averages are, at most what the oracle's own halves are
 * (divided by √2, since a half has half the seeds). `variety off`: how much more or less the seeds differ from one
 * another, at most what those halves do. Some measures are the same for every oracle seed. There the limit is what the
 * measurement itself is good for: how far the oracle's average moves when its trees are sliced at another distance.
 */
function against(mine: Measured[], oracle: Measured[], resliced: Measured[], size: string): ParityMetric[] {
  return Object.keys(oracle[0]!).flatMap((name) => {
    const [own, theirs, again] = [mine, oracle, resliced].map((all) => all.map((tree) => tree[name]!)) as [number[][], number[][], number[][]];
    const splits = halves(theirs), blur = apart(average(theirs), average(again)), spread = variety(theirs);
    return [
      { name: `${size} ${name} off`, value: apart(average(own), average(theirs)), limit: Math.max(blur, Math.max(...splits.map(([a, b]) => apart(average(a), average(b)))) / Math.SQRT2), bound: "max" },
      { name: `${size} ${name} variety off`, value: Math.abs(variety(own) - spread), limit: Math.max(blur, ...splits.flat().map((half) => Math.abs(variety(half) - spread))), bound: "max" },
    ] as const;
  });
}
const references = SIZES.map((_, i) => once(async () => { const trees = await oracles[i]!(); return [measured(trees), measured(trees, 0.02)] as const; }));
const compared = async (index: number, trees: TreeMesh[]) => against(measured(trees), ...await references[index]!(), SIZES[index]!.name);
const report = (title: string, metrics: ParityMetric[]) => console.log([title, ...metrics.map((m) => `  ${m.value > m.limit ? "*" : " "} ${m.name}: ${m.value.toPrecision(3)}, at most ${m.limit.toPrecision(3)}`)].join("\n"));

/** Over the limit when #1253 was finished, with how far off the oracle they were, rounded up to three digits. */
const GAPS = ([
  ["8 m crown off", 0.0556],
  ["8 m branches 2 off", 2.92],
  ["8 m lengths 1 off", 0.0898],
  ["8 m trunk radius off", 0.00234],
  ["8 m branch radius 1 off", 0.00824],
  ["8 m angles 1 off", 0.486],
  ["8 m angles 2 off", 1.09],
  ["8 m turns 1 variety off", 3.07],
  ["12 m trunk radius off", 0.00324],
  ["12 m branch radius 1 off", 0.00599],
  ["12 m branch radius 2 off", 0.0139],
  ["12 m angles 1 off", 1.68],
  ["12 m angles 1 variety off", 0.426],
  ["12 m rise 1 variety off", 1.75],
  ["12 m spacing 1 variety off", 0.0131],
] as [string, number][]).map(([name, value]): KnownGap => ({ name, value, issue: "#1259" }));

test("Tree is within Modular Tree's own spread at two sizes", { skip: oracleMissing, timeout: TIMEOUT }, warm(async () => {
  const metrics: ParityMetric[] = [];
  for (const [index, size] of SIZES.entries()) metrics.push(...await compared(index, await ours(size)));
  report("Tree", metrics);
  assert.deepEqual(parityProblems(metrics, GAPS), []);
}));

test("a bare pole, right angles, no taper and half the branches miss the limits", { skip: oracleMissing, timeout: TIMEOUT }, warm(async () => {
  // Four trees each: they are wrong by far more than another eight seeds could change.
  const size = { ...SIZES[0]!, seeds: SIZES[0]!.seeds.slice(0, 4) }, like = same(size);
  const controls: [string, Values, string[]][] = [
    ["a bare pole", { Levels: 0 }, ["height", "crown", "branches 1", "branches 2", "lengths 1", "length in all", "angles 1", "area by height"]],
    ["right angles", { Angle: 90 }, ["angles 1", "angles 2"]],
    ["no taper", { Taper: 0 }, ["trunk radius", "branch radius 1", "branch radius 2", "area by height"]],
    ["half the branches", { Density: size.Density / 2, "Twig Density": Number(like["Twig Density"]) / 2 }, ["branches 1", "branches 2", "length in all", "spacing 1", "area by height"]],
    ["straight limbs without pull", { Bend: 0, "Upward Pull": 0 }, ["rise 1"]],
  ];
  for (const [name, values, missed] of controls) {
    const metrics = await compared(0, await ours(size, values));
    report(name, metrics);
    const off = (measure: string) => metrics.find((metric) => metric.name === `${size.name} ${measure} off`)!;
    // Twice the limit, so that no measure with a small known gap passes as a control.
    for (const measure of missed) assert.ok(off(measure).value > 2 * off(measure).limit, `${name} misses ${measure}: ${off(measure).value} against ${off(measure).limit}`);
  }
}));

/** The first limb with a ring wider than the one before it, by more than a hundredth of a millimetre of rounding. */
function widening({ rings }: Skeleton): string | undefined {
  for (const radii of rings) for (let i = 1; i < radii.length; i += 1) if (radii[i]! > radii[i - 1]! + 1e-5) return `a limb widens from ${radii[i - 1]} to ${radii[i]} at ring ${i} of ${radii.length}`;
  return undefined;
}

test("every limb is closed, starts inside its parent and never thickens outwards", { skip, timeout: TIMEOUT }, warm(async () => {
  const cases: Values[] = [
    {}, { ...same(SIZES[1]!), Seed: 3, Forks: 1 }, { Seed: 4, Levels: 3, "Twig Density": 1, "Twig Length": 0.5 }, { Seed: 5, Base: 0.6, Angle: 90, "Upward Pull": -0.3 },
    { Seed: 6, Height: 3, "Trunk Radius": 0.2, Base: 0, "Branch Length": 1, Density: 4 }, { Seed: 7, Levels: 0 }, { Seed: 8, Bend: 1, Breaks: 0.5, Detail: 0.15 },
  ];
  for (const values of cases) {
    const name = JSON.stringify(values), tree = await wood("Tree", values), made = skeleton(tree, STEP, LEAST);
    assert.equal(made.openEdges, 0, `${name}: closed`);
    assert.equal(made.floating, 0, `${name}: of ${made.parts} limbs some start outside`);
    assert.ok(Math.abs(Math.min(...tree.points.map((p) => p[1]))) < 1e-3, `${name}: stands on the ground`);
    assert.ok(made.rings.length === made.parts && made.rings.every((radii) => radii.length > 1), `${name}: every limb has rings`);
    assert.equal(widening(made), undefined, name);
    if (values.Levels !== 0) assert.ok(made.parts > 10, name);
  }
  // The checks see a branch that is moved off its parent, a hole, and limbs that widen by a tenth per metre of height.
  const tree = await wood("Tree", { Seed: 9, Levels: 1, Forks: 0 }), plain = skeleton(tree, STEP, LEAST), out = Math.max(...tree.points.map((p) => p[0]));
  const last = tree.points.findIndex((p) => p[0] === out), part = new Set([last]);
  for (let grew = true; grew;) { grew = false; for (const face of tree.faces) if (face.some((v) => part.has(v)) && face.some((v) => !part.has(v))) { for (const v of face) part.add(v); grew = true; } }
  const moved = skeleton({ ...tree, points: tree.points.map((p, i) => (part.has(i) ? [p[0] + 0.5, p[1], p[2]] : p)) }, STEP, LEAST);
  assert.deepEqual([plain.floating, moved.floating], [0, 1]);
  assert.ok(skeleton({ ...tree, faces: tree.faces.slice(1) }, STEP, LEAST).openEdges > 0);
  const pole = await wood("Tree", { Seed: 9, Levels: 0, Taper: 0, Bend: 0 }), wider = (by: number) => widening(skeleton({ ...pole, points: pole.points.map(([x, y, z]) => [x * (1 + by * y), y, z * (1 + by * y)]) }, STEP, LEAST));
  assert.equal(wider(0), undefined);
  assert.match(wider(0.1)!, /widens/);
}));

test("the same seed gives the same bytes, another seed another tree", { skip, timeout: TIMEOUT }, warm(async () => {
  const first = await run("Tree", { Seed: 7 }), again = await run("Tree", { Seed: 7 }, true), other = await run("Tree", { Seed: 8 });
  for (const output of ["Mesh", "Foliage"]) for (const file of ["glb", "sidecar"] as const) assert.equal(again[output]![file].sha256, first[output]![file].sha256, `${output} ${file}`);
  const [a, b] = [await readTree(first.Mesh!.glb.path), await readTree(other.Mesh!.glb.path)].map((tree) => measureTree(tree, skeleton(tree, STEP, LEAST)));
  assert.ok(apart(a!["rise 1"]!, b!["rise 1"]!) > 0.5 && apart(a!.crown!, b!.crown!) > 0.005, "other limbs");
}));

test("every setting does what it names", { skip, timeout: TIMEOUT }, warm(async () => {
  const base = { Seed: 11, Forks: 0, Breaks: 0 };
  const made = async (values: Values = {}) => { const tree = await wood("Tree", { ...base, ...values }), limbs = skeleton(tree, STEP, LEAST); return { ...measureTree(tree, limbs), limbs: limbs.limbs, faces: tree.faces.length }; };
  const plain = await made(), first = (tree: Awaited<ReturnType<typeof made>>, name: string) => mean((tree as unknown as Measured)[name]!);
  // Every 0.5 m of trunk from 2.32 m up to the last ring at 7.85 m, and every 0.625 m of branch from 0.48 m up to its end at 2.7 m.
  assert.deepEqual([first(plain, "branches 1"), first(plain, "branches 2")], [12, 48]);
  assert.ok(Math.abs(first(plain, "angles 1") - 45) < 1.5, `${first(plain, "angles 1")} degrees`);
  const pole = (await wood("Tree", { ...base, Levels: 0, Bend: 0 })).points;
  assert.ok(Math.abs(Math.max(...pole.map((p) => p[1])) - 8) < 1e-3 && Math.abs(Math.max(...pole.filter((p) => p[1] < 1e-3).map((p) => Math.hypot(p[0], p[2]))) - 0.25) < 1e-3, "Height and Trunk Radius");
  assert.ok(Math.abs(first(await made({ Angle: 70 }), "angles 1") - 70) < 1.5);
  assert.ok(first(await made({ "Upward Pull": 0.4 }), "rise 1") > first(plain, "rise 1") + 10, "pulled upwards");
  assert.ok(first(await made({ "Upward Pull": -0.4 }), "rise 1") < first(plain, "rise 1") - 10, "hangs");
  assert.equal(first(await made({ Levels: 1 }), "branches 2"), 0);
  assert.equal(first(await made({ Density: 1 }), "branches 1"), 6);
  assert.ok(Math.abs(first(await made({ "Branch Length": 1.35 }), "lengths 1") / first(plain, "lengths 1") - 0.5) < 0.05);
  assert.ok((await made({ Forks: 1 })).limbs.length > plain.limbs.length + 10, "forks");
  assert.ok((await made({ Detail: 0.1 })).faces > plain.faces * 2, "Detail");
}));

test("the points for leaves survive the interchange and take instances", { skip, timeout: TIMEOUT }, warm(async () => {
  const listed = (await listGeometryNodeGroups({ cacheDirectory: path.join(await work(), "cache") })).groups.find(({ name }) => name === "Tree");
  assert.deepEqual([listed?.family, listed?.supported, listed?.diagnostics, listed?.outputs.map(({ name, geometryKind }) => [name, geometryKind])], ["trees", true, [], [["Mesh", "mesh"], ["Foliage", "points"]]]);
  const { Mesh, Foliage } = await run("Tree", { Seed: 12 }), cloud = parseGeometrySidecar(JSON.parse(await readFile(Foliage!.sidecar.path, "utf8"))).pointCloud!;
  const attribute = (name: string) => cloud.attributes.find((made) => made.name === name)!.data as number[], [out, along, radius] = ["surface_normal", "direction", "radius"].map(attribute) as [number[], number[], number[]];
  assert.ok(cloud.count > 300 && cloud.count === Foliage!.summary.pointCloud!.count, `${cloud.count} points`);
  const limbs = skeleton(await readTree(Mesh!.glb.path), STEP, LEAST).limbs.filter(({ level }) => level > 1);
  for (let i = 0; i < cloud.count; i += 1) {
    const [n, d] = [out, along].map((v) => v.slice(3 * i, 3 * i + 3)) as [number[], number[]];
    assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-4 && Math.abs(Math.hypot(...d) - 1) < 1e-4 && radius[i]! > 0);
    assert.ok(Math.abs(n[0]! * d[0]! + n[1]! * d[1]! + n[2]! * d[2]! - Math.cos((50 * Math.PI) / 180)) < 1e-3, "50 degrees off the limb");
  }
  // They sit on the bark: as far from a twig's axis as the twig is thick.
  const onBark = Array.from({ length: cloud.count }, (_, i) => {
    const point = cloud.positions.slice(3 * i, 3 * i + 3);
    return limbs.some(({ axis }) => axis.some((a, j) => {
      const b = axis[j + 1];
      if (!b) return false;
      const way = b.map((v, k) => v - a[k]!), to = point.map((v, k) => v - a[k]!), t = Math.max(0, Math.min(1, (way[0]! * to[0]! + way[1]! * to[1]! + way[2]! * to[2]!) / Math.hypot(...way) ** 2));
      return Math.abs(Math.hypot(...to.map((v, k) => v - t * way[k]!)) - radius[i]!) < 0.005;
    }));
  }).filter(Boolean).length;
  assert.ok(limbs.length > 40 && onBark > 0.95 * cloud.count, `${onBark} of ${cloud.count} points on ${limbs.length} twigs`);
  const leaf = await run("Terrain", { Width: 0.5, Depth: 0.5, Height: 0.1, Detail: 0.25 }), files = ({ glb, sidecar }: typeof leaf.Mesh & object) => ({ glb: glb.path, sidecar: sidecar.path });
  const leaves = await run("Instance on Points", { Scale: 0.2, "Align to Normal": true }, false, { Points: files(Foliage!), Instance: files(leaf.Mesh!) });
  assert.equal(leaves.Instances!.summary.instances!.count, cloud.count);
}));
