// The Tree group (asset-tooling#1253) against its oracle, the pinned Modular Tree, by docs/oracle-parity.md. Both run as
// producer steps over the same sizes and seeds, and tree-skeleton.ts recovers trunk, branches and twigs from both meshes
// the same way. Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER; the oracle also needs `bun scripts/fetch-world-sources.ts`.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { NodeIO } from "@gltf-transform/core";
import { listGeometryNodeGroups, parseGeometrySidecar, runGeometryNodeGroup, withWarmGeometryNodes, type GeometryNodesRequest, type GeometryNodeValue } from "../../../src/geometry-nodes.ts";
import { worldInputs, worldSources } from "../../../src/world-sources.ts";
import { parityProblems, type KnownGap, type ParityMetric } from "../../oracle-parity.ts";
import { measureLimbs, measureTree, readTree, skeleton, tubes, type Rings, type Skeleton, type TreeMesh } from "./tree-skeleton.ts";
import { oracleBark, readBark, stretched, type Bark, type OracleBark } from "./tree-bark.ts";
import { measureLeaves, readLeaves, type Leaf } from "./tree-leaves.ts";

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

/**
 * Over the limit with the limbs joined, which is what the group makes when nothing is set, with how far off the oracle
 * they were, rounded up to three digits. As plain tubes (Joints 0), which is how the group was shaped (#1253), 15 were
 * over: docs/geometry-nodes.md lists them. That comparison is not run here, since it grows another 24 trees.
 *
 * Until the forks were Modular Tree's own (#1338) there were 24. A fork on a limb's first stretch started inside the
 * trunk then, and the skeleton lost limbs on about three trees of each size. Eleven entries are gone, seven of them
 * since such a fork starts from the bark on. The lost limbs had also flattered three numbers, which are higher or new since: read
 * whole, the 12 m tree has 7.2 triangles a metre fewer than the oracle's and not 6.2, the 8 m tree 1.1, and the 8 m
 * trees' turns from branch to branch vary as little as they did as plain tubes (#1259 lists that one). Two more grew
 * a little: the branch radius at 8 m, where a broken limb's blunt end is no longer followed out along a twig, and
 * the radius of the second level at 8 m, where the forks count and are thicker at their foot than they were.
 */
const GAPS = ([
  ["8 m branches 2 off", 2.34],
  ["8 m lengths 1 off", 0.104],
  ["8 m trunk radius off", 0.00169],
  // Was 0.000421: the same trunk, read by slices that lie a hair elsewhere. Its seventh digit moved.
  ["8 m trunk radius variety off", 0.000422],
  // Larger than the 0.00844 it had before the forks were ported (#1396). A broken branch ends bluntly, and its last
  // stretch has no twig any more, as Modular Tree's has none, so the skeleton no longer follows a twig out from that
  // end and reads the blunt end as the branch's tip. These twelve seeds have nine broken branches, the oracle's two.
  ["8 m branch radius 1 off", 0.00871],
  // Larger than the 0.0308 it had before the forks were ported (#1396). The second level counts the forks of
  // branches, which start 0.9 times as thick as the ring they leave, as Modular Tree's do, and started thinner before.
  ["8 m branch radius 2 off", 0.0311],
  ["8 m angles 1 off", 0.698],
  ["8 m angles 1 variety off", 0.339],
  // New with #1396, and the 3.06 that #1259 lists for plain tubes. Before, the skeleton read a thirteenth branch on
  // one of the twelve trees and lost limbs on others, which most likely made the turns seem to vary more than they do.
  ["8 m turns 1 variety off", 3.06],
  // New with #1396. Before, the skeleton lost limbs on three of the twelve trees, where a fork started inside the
  // trunk, and those read 79 to 80 triangles a metre for the 75 to 77 of the other nine: the same triangles over
  // fewer metres. Read whole, the tree has one triangle a metre fewer than the oracle's.
  ["8 m triangles per metre off", 1.1],
  ["12 m trunk radius off", 0.00296],
  ["12 m trunk radius variety off", 0.000748],
  ["12 m branch radius 2 off", 0.0188],
  ["12 m rise 1 variety off", 2.16],
  // Larger than the 6.21 it had before the forks were ported (#1396), for the reason given at 8 m: three trees
  // read 61 to 64 triangles a metre for the 56 to 58 of the others, and read whole they have what the others have.
  ["12 m triangles per metre off", 7.2],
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

/** Metres of radius below which the MTree source puts leaves on a limb, and Tree when nothing is set. */
const THIN = 0.012;
/**
 * Modular Tree's limbs as it grew them, before its mesher joins and smooths them: tree_limbs_oracle.py grows the
 * source's trees through the source's own code and writes each limb's rings.
 */
async function oracleLimbs(size: Size) {
  const file = path.join(await work(), `oracle-limbs-${size.Height}.json`), root = path.resolve(import.meta.dirname, "../../..");
  await promisify(execFile)(process.env.ASSET_TOOLING_BLENDER!, ["-b", "--factory-startup", "--python-exit-code", "1", "--python", fileURLToPath(new URL("./tree_limbs_oracle.py", import.meta.url)), "--", root, file, ...[size.Height, size.Spread, size.Density, ...size.seeds].map(String)], { maxBuffer: 1 << 26 });
  return JSON.parse(await readFile(file, "utf8")) as Rings[][];
}

test("Tree grows as many limbs as Modular Tree, as many metres of them and as much thin limb", { skip: oracleMissing, timeout: TIMEOUT }, warm(async () => {
  // Not read from the surface: both tools' own rings, limb by limb. Tree's are those of its plain tubes, where every
  // limb is a part. The rings are as they were set, so measuring again changes nothing and every limit is the
  // oracle's own spread. This is the wood the leaves sit on: a limb thinner than 12 mm has them (#1338).
  const metrics: ParityMetric[] = [], references: Measured[][] = [];
  for (const size of SIZES) {
    const theirs = (await oracleLimbs(size)).map((limbs) => measureLimbs(limbs, THIN, LEAST));
    references.push(theirs);
    metrics.push(...against((await ours(size, { Joints: 0 })).map((tree) => measureLimbs(tubes(tree), THIN, LEAST)), theirs, theirs, size.name));
  }
  report("Tree's limbs", metrics);
  assert.deepEqual(parityProblems(metrics), []);
  // A tree that never forks has too few limbs and too few metres of them, on four trees as the controls above.
  const size = { ...SIZES[0]!, seeds: SIZES[0]!.seeds.slice(0, 4) };
  const wrong = against((await ours(size, { Forks: 0, Joints: 0 })).map((tree) => measureLimbs(tubes(tree), THIN, LEAST)), references[0]!, references[0]!, size.name);
  report("no forks", wrong);
  const off = (measure: string) => wrong.find((metric) => metric.name === `${size.name} ${measure} off`)!;
  for (const measure of ["limbs", "metres of limb"]) assert.ok(off(measure).value > 2 * off(measure).limit, `no forks misses ${measure}: ${off(measure).value} against ${off(measure).limit}`);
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
    // As plain tubes every limb is a part of its own, with its own rings.
    const name = JSON.stringify(values), tree = await wood("Tree", { ...values, Joints: 0 }), made = skeleton(tree, STEP, LEAST);
    assert.equal(made.openEdges, 0, `${name}: closed`);
    assert.equal(made.floating, 0, `${name}: of ${made.parts} limbs some start outside`);
    assert.ok(Math.abs(Math.min(...tree.points.map((p) => p[1]))) < 1e-3, `${name}: stands on the ground`);
    assert.ok(made.rings.length === made.parts && made.rings.every((radii) => radii.length > 1), `${name}: every limb has rings`);
    assert.equal(widening(made), undefined, name);
    if (values.Levels !== 0) assert.ok(made.parts > 10, name);
    // Joined, which is what the group makes when nothing is set, it is closed and on the ground as well. Whether
    // every part starts inside another is not asked: the skeleton does not place every plain tube that stands on a joint.
    const joined = await wood("Tree", values), whole = skeleton(joined, STEP, LEAST);
    assert.equal(whole.openEdges, 0, `${name}: joined, closed`);
    assert.ok(Math.abs(Math.min(...joined.points.map((p) => p[1]))) < 1e-3, `${name}: joined, stands on the ground`);
    assert.ok(whole.parts <= made.parts, `${name}: ${whole.parts} parts joined, ${made.parts} as tubes`);
  }
  // The checks see a branch that is moved off its parent, a hole, and limbs that widen by a tenth per metre of height.
  const tree = await wood("Tree", { Seed: 9, Levels: 1, Forks: 0, Joints: 0 }), plain = skeleton(tree, STEP, LEAST), out = Math.max(...tree.points.map((p) => p[0]));
  const last = tree.points.findIndex((p) => p[0] === out), part = new Set([last]);
  for (let grew = true; grew;) { grew = false; for (const face of tree.faces) if (face.some((v) => part.has(v)) && face.some((v) => !part.has(v))) { for (const v of face) part.add(v); grew = true; } }
  const moved = skeleton({ ...tree, points: tree.points.map((p, i) => (part.has(i) ? [p[0] + 0.5, p[1], p[2]] : p)) }, STEP, LEAST);
  assert.deepEqual([plain.floating, moved.floating], [0, 1]);
  assert.ok(skeleton({ ...tree, faces: tree.faces.slice(1) }, STEP, LEAST).openEdges > 0);
  const pole = await wood("Tree", { Seed: 9, Levels: 0, Taper: 0, Bend: 0, Joints: 0 }), wider = (by: number) => widening(skeleton({ ...pole, points: pole.points.map(([x, y, z]) => [x * (1 + by * y), y, z * (1 + by * y)]) }, STEP, LEAST));
  assert.equal(wider(0), undefined);
  assert.match(wider(0.1)!, /widens/);
}));

type Vec3 = [number, number, number];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** A tree's triangles' areas, how many of its edges longer than a centimetre bend by more than 60 degrees, and its trunk's radius every 0.75 m of height. */
async function surface(values: Values) {
  const primitive = (await new NodeIO().readBinary(new Uint8Array(await readFile((await run("Tree", values)).Mesh!.glb.path)))).getRoot().listMeshes()[0]!.listPrimitives()[0]!;
  const [position, level] = ["POSITION", "_level"].map((name) => primitive.getAttribute(name)!), index = Array.from(primitive.getIndices()!.getArray()!);
  const at = (i: number) => position!.getElement(i, []) as Vec3, key = (i: number) => at(i).map((v) => Math.round(v * 1e5)).join();
  const areas: number[] = [], normals: Vec3[] = [], seen = new Map<string, number>(), bends: number[] = [];
  for (let i = 0; i < index.length; i += 3) {
    const corners = [index[i]!, index[i + 1]!, index[i + 2]!], normal = cross(sub(at(corners[1]!), at(corners[0]!)), sub(at(corners[2]!), at(corners[0]!))), size = Math.hypot(...normal);
    areas.push(size / 2);
    normals.push(normal.map((v) => v / (size || 1)) as Vec3);
    corners.forEach((a, k) => {
      const b = corners[(k + 1) % 3]!, edge = [key(a), key(b)].sort().join("|"), other = seen.get(edge);
      if (other === undefined) { seen.set(edge, i / 3); return; }
      if (Math.hypot(...sub(at(a), at(b))) < 0.01) return;
      const [one, two] = [normals[i / 3]!, normals[other]!];
      bends.push((Math.acos(Math.max(-1, Math.min(1, one[0] * two[0] + one[1] * two[1] + one[2] * two[2]))) * 180) / Math.PI);
    });
  }
  const slices = new Map<number, Vec3[]>();
  for (let i = 0; i < position!.getCount(); i += 1) if (level!.getScalar(i) === 0) { const slice = Math.floor(at(i)[1] / 0.75); slices.set(slice, [...(slices.get(slice) ?? []), at(i)]); }
  const trunk = [...slices.keys()].sort((a, b) => a - b).map((slice) => {
    const points = slices.get(slice)!, [x, z] = [0, 2].map((axis) => mean(points.map((p) => p[axis]!)));
    return mean(points.map((p) => Math.hypot(p[0] - x!, p[2] - z!)));
  });
  return { areas, sharp: bends.filter((bend) => bend > 60).length, trunk };
}

test("joined limbs are one closed surface that the smoothing rounds, as thick as plain tubes and for as many triangles", { skip, timeout: TIMEOUT }, warm(async () => {
  // Branches alone, so that every parent is the trunk. At a thousandth of the smoothing the limbs are stitched and little else.
  const settings = { Seed: 12, Levels: 1, Forks: 0, Breaks: 0 }, kinds = { plain: { Joints: 0 }, stitched: { Joints: 0.001 }, joined: {} };
  const made = Object.fromEntries(await Promise.all(Object.entries(kinds).map(async ([name, values]) => {
    const tree = await wood("Tree", { ...settings, ...values });
    return [name, { ...await surface({ ...settings, ...values }), limbs: skeleton(tree, STEP, LEAST) }] as const;
  }))) as Record<keyof typeof kinds, Awaited<ReturnType<typeof surface>> & { limbs: Skeleton }>;
  const branches = made.plain.limbs.parts - 1;
  assert.ok(branches > 8, `${branches} branches`);
  // Plain tubes are a part each. Stitched, the trunk and all its branches are one, with no edge open and no face
  // folded to nothing, which is what a first ring laid beside its hole would leave.
  for (const kind of ["stitched", "joined"] as const) {
    assert.deepEqual([made[kind].limbs.parts, made[kind].limbs.openEdges, made[kind].limbs.floating], [1, 0, 0], kind);
    assert.equal(made[kind].areas.filter((area) => area < 1e-9).length, made.plain.areas.filter((area) => area < 1e-9).length, `${kind}: faces without area`);
  }
  // Stitching alone leaves creases round every hole. The passes take a good part of them out.
  const creases = (kind: keyof typeof kinds) => made[kind].sharp - made.plain.sharp;
  assert.ok(creases("stitched") > branches * 2, `stitching adds ${creases("stitched")} sharp edges for ${branches} branches`);
  assert.ok(creases("joined") < creases("stitched") * 0.75, `joined has ${creases("joined")} sharp edges more than plain tubes, stitched ${creases("stitched")}`);
  // Smoothing draws every ring in, and the rings start wider by as much: the trunk ends as thick as a plain one.
  made.plain.trunk.forEach((radius, slice) => assert.ok(Math.abs(made.joined.trunk[slice]! / radius - 1) < 0.04, `the trunk is ${made.joined.trunk[slice]} thick at ${slice * 0.75} m, plain ${radius}`));
  const [triangles, plain] = [made.joined.areas.length, made.plain.areas.length];
  assert.ok(triangles > plain * 0.9 && triangles < plain * 1.1, `${triangles} triangles against ${plain}`);
  // A whole tree, twigs and forks and a third level included, is closed too, and has far fewer parts than limbs. The
  // last level, which is never a parent, and the thinnest wood stay tubes.
  for (const values of [{ Seed: 12 }, { Seed: 4, Levels: 3, "Twig Density": 1, "Twig Length": 0.5 }, { Seed: 9, Sides: 8, Density: 6, "Twig Density": 5 }] as Values[]) {
    const [whole, tubes] = [skeleton(await wood("Tree", values), STEP, LEAST), skeleton(await wood("Tree", { ...values, Joints: 0 }), STEP, LEAST)];
    assert.equal(whole.openEdges, 0, JSON.stringify(values));
    assert.ok(whole.parts < tubes.parts * 0.75, `${JSON.stringify(values)}: ${whole.parts} parts against ${tubes.parts} tubes`);
  }
}));

const share = (values: number[]) => `${values.map((v) => (v * 100).toFixed(1)).join(", ")} %`;

test("the bark has one material, UVs on every vertex that no face turns over, and seams only round a joined limb's foot and a tube's ends", { skip, timeout: TIMEOUT }, warm(async () => {
  const cases: Values[] = [
    { Seed: 101 }, { Seed: 4, Levels: 3, "Twig Density": 1, "Twig Length": 0.5 }, { Seed: 9, Sides: 8, Density: 6, "Twig Density": 5, Forks: 1 },
    { Seed: 8, Bend: 1, Breaks: 0.5, Detail: 0.15 }, { Seed: 7, Levels: 0 }, { Seed: 12, Levels: 1, Forks: 0, Breaks: 0 },
  ];
  let counted = 0;
  for (const values of cases) {
    const made = async (Joints: number) => {
      const { Mesh } = await run("Tree", { ...values, Joints }), sidecar = parseGeometrySidecar(JSON.parse(await readFile(Mesh!.sidecar.path, "utf8"))).mesh!;
      return { sidecar, bark: await readBark(Mesh!.glb.path), limbs: skeleton(await readTree(Mesh!.glb.path), STEP, LEAST), glb: Mesh!.glb.path };
    };
    const name = JSON.stringify(values), [joined, plain] = [await made(1), await made(0)];
    for (const [kind, { sidecar, bark }] of [["joined", joined], ["plain", plain]] as const) {
      assert.deepEqual([sidecar.materials, sidecar.uvMaps], [["Bark"], ["UVMap"]], `${name}, ${kind}`);
      assert.ok(bark.vertices > 100 && bark.texels.length > 100, `${name}, ${kind}: ${bark.vertices} vertices`);
      assert.deepEqual({ withoutUv: bark.withoutUv, mirrored: bark.mirrored, flipped: bark.flipped, folded: bark.folded, loose: bark.seams.loose }, { withoutUv: 0, mirrored: false, flipped: 0, folded: 0, loose: 0 }, `${name}, ${kind}`);
    }
    // As plain tubes every limb is a part, with a seam round each of its two flat ends and none elsewhere. U jumps
    // back by one along one line of each tube: at one edge between every two of its rings. That is counted where the
    // skeleton has read every tube's rings, which it has not on the tree with 2,000 limbs.
    const tubes = plain.limbs.parts;
    assert.deepEqual([plain.bark.seams.feet, plain.bark.seams.ends], [0, 2 * tubes], `${name}: plain tubes' seams`);
    if (plain.limbs.rings.length === tubes && plain.limbs.rings.every((rings) => rings.length > 1)) {
      counted += 1;
      assert.equal(plain.bark.wraps.edges, plain.limbs.rings.reduce((sum, rings) => sum + rings.length - 1, 0), `${name}: one line along each tube where U starts again`);
    }
    // A limb that is joined is no part of its own any more. It has lost the end inside its parent, and has a seam round
    // its foot on the bark instead, which is where Modular Tree has one.
    const feet = tubes - joined.limbs.parts;
    assert.deepEqual([joined.bark.seams.feet, joined.bark.seams.ends], [feet, 2 * tubes - feet], `${name}: joined limbs' seams`);
    if (values.Levels !== 0) assert.ok(feet > 5, `${name}: ${feet} joined limbs`);
  }
  assert.ok(counted >= 4, `the lines where U starts again were counted on ${counted} of ${cases.length} trees`);
  // The colour is the MTree source's bark.
  const materials = (await new NodeIO().readBinary(new Uint8Array(await readFile((await run("Tree", { Seed: 101 })).Mesh!.glb.path)))).getRoot().listMaterials();
  assert.deepEqual(materials.map((made) => [made.getName(), made.getBaseColorFactor().map((v) => Math.round(v * 1000) / 1000)]), [["Bark", [0.135, 0.071, 0.036, 1]]]);
}));

/** How much of each tree's bark is stretched by more than a tenth, a quarter and twice. */
const STRETCHES = [1.1, 1.25, 2];
const stretches = (barks: Bark[]) => STRETCHES.map((times) => barks.map((bark) => stretched(bark, times).share));
/**
 * Modular Tree's trees of a size with the UVs its mesher gives their bark. The MTree source leaves the UVs out of its
 * mesh, and it is a source of released kits, so it is not changed for a test: tree_bark_oracle.py grows the same trees
 * through the source's own code and writes them.
 */
async function oracleBarks(size: Size, seeds: number[]) {
  const file = path.join(await work(), `oracle-bark-${size.Height}.json`), root = path.resolve(import.meta.dirname, "../../..");
  await promisify(execFile)(process.env.ASSET_TOOLING_BLENDER!, ["-b", "--factory-startup", "--python-exit-code", "1", "--python", fileURLToPath(new URL("./tree_bark_oracle.py", import.meta.url)), "--", root, file, ...[size.Height, size.Spread, size.Density, ...seeds].map(String)], { maxBuffer: 1 << 26 });
  return JSON.parse(await readFile(file, "utf8")) as OracleBark[];
}

test("a texture is as long on the bark as it is wide, more nearly than on Modular Tree's own", { skip: oracleMissing, timeout: TIMEOUT }, warm(async () => {
  // Four seeds of each size, with the settings of the comparison above.
  const worst: number[][] = [];
  for (const size of SIZES) {
    const seeds = size.seeds.slice(0, 4), like = same(size);
    const barks = async (values: Values) => { const made: Bark[] = []; for (const Seed of seeds) made.push(await readBark((await run("Tree", { ...values, Seed })).Mesh!.glb.path)); return made; };
    const grown = await oracleBarks(size, seeds), theirs = grown.map(oracleBark), joined = await barks(like), plain = await barks({ ...like, Joints: 0 });
    const [oracle, mine, tubes] = [theirs, joined, plain].map(stretches) as [number[][], number[][], number[][]];
    worst.push(oracle.map((shares) => Math.max(...shares)));
    console.log([`${size.name}: bark stretched by more than ${STRETCHES.join(", ")} times`, ...STRETCHES.flatMap((_, i) => [`  Modular Tree ${share(oracle[i]!)}`, `  Tree joined  ${share(mine[i]!)}`, `  Tree plain   ${share(tubes[i]!)}`])].join("\n"));
    STRETCHES.forEach((times, i) => {
      // The limit is the oracle's best tree: every tree of ours has less of its bark stretched than that.
      const limit = Math.min(...oracle[i]!);
      for (const [kind, shares] of [["joined", mine[i]!], ["plain", tubes[i]!]] as const) assert.ok(Math.max(...shares) < limit, `${size.name}, ${kind}: ${share(shares)} of the bark stretched by more than ${times}, Modular Tree ${share(oracle[i]!)}`);
    });
    // In numbers of its own: as plain tubes 79 % of the bark is within a tenth of square and 92 % within a quarter. What
    // is left is where a limb narrows fast, since U goes once round it however thin it gets. Joined, the smoothing moves
    // the points round every joint after the UVs are laid, as Modular Tree's does: 55 % and 68 %. The 79 % was 80 %
    // until a fork narrowed as Modular Tree's does, by two rings' worth over its first ring's distance (#1338): the
    // four 8 m trees have 15.3 to 20.1 % of their bark stretched by more than a tenth, and had 14 to 18 %.
    for (const [kind, shares, limits] of [["plain", tubes, [0.21, 0.08, 0.01]], ["joined", mine, [0.45, 0.32, 0.1]]] as const) shares.forEach((trees, i) => assert.ok(Math.max(...trees) < limits[i]!, `${size.name}, ${kind}: ${share(trees)} stretched by more than ${STRETCHES[i]}, at most ${limits[i]! * 100} %`));
    // Modular Tree has a seam round the foot of each limb but the trunk, as the joined tree has in the test above, and
    // none round an end, since its tubes are open there. Its joints can be counted without its skeleton: the patch
    // of each has one triangle without area in the texture, where its mesher gives the circle's last point the UV of
    // the first. The skeleton, read from one merged surface with limbs from 2 cm on, finds up to a tenth fewer limbs.
    // Some of the seams are no closed rings, where a patch's faces are turned over.
    for (const [index, bark] of theirs.entries()) {
      const name = `${size.name}, seed ${seeds[index]}`, source = (await run("MTree", { Height: size.Height, Spread: size.Spread, Density: size.Density, Leaves: 0, Seed: seeds[index]! })).Mesh!, tree = await readTree(source.glb.path);
      // The tree whose UVs were read is the tree the MTree source makes: as many points and faces, and as tall.
      const tall = (heights: number[]) => Math.max(...heights) - Math.min(...heights), mesh = grown[index]!;
      assert.deepEqual([mesh.points.length, mesh.faces.length], [source.summary.mesh!.points, source.summary.mesh!.faces], `${name}: the MTree source's tree`);
      assert.ok(Math.abs(tall(mesh.points.map((p) => p[2])) - tall(tree.points.map((p) => p[1]))) < 1e-4, `${name}: as tall as the MTree source's tree`);
      const limbs = skeleton(tree, STEP, 0.02).limbs.length - 1, rings = bark.seams.feet + bark.seams.loose;
      assert.ok(bark.seams.ends === 0 && Math.abs(rings - bark.folded) <= 1 && rings > limbs * 0.95 && rings < limbs * 1.15, `${name}: Modular Tree has ${rings} seams for ${bark.folded} joints and ${limbs} limbs, and ${bark.seams.ends} round an end`);
    }
  }
  // Wrong UVs are seen. A texture twice as long along the limb is stretched on more of the bark than Modular Tree's.
  const size = SIZES[0]!, glb = (await run("Tree", { ...same(size), Seed: size.seeds[0]! })).Mesh!.glb.path, right = await readBark(glb);
  const long = stretches([await readBark(glb, "Bark", ([u, v]) => [u, v * 2])]).map(([v]) => v!);
  assert.ok(long[0]! > worst[0]![0]! && long[1]! > worst[0]![1]!, `twice as long: ${share(long)}, Modular Tree at worst ${share(worst[0]!)}`);
  // Mirrored, it reads backwards. Laid on one point, it has no area. Stretched round the limbs by a third, U does not
  // come back to a whole number: the line where it starts again is a seam all along every limb, and no ring.
  assert.equal((await readBark(glb, "Bark", ([u, v]) => [1 - u, v])).mirrored, true);
  assert.equal((await readBark(glb, "Bark", () => [0.5, 0.5])).folded, right.texels.length);
  const open = await readBark(glb, "Bark", ([u, v]) => [u * 1.37, v]);
  assert.ok(right.wraps.edges > 100 && open.wraps.edges === 0 && open.seams.loose > 20 && open.seams.metres > right.seams.metres + right.wraps.metres * 0.9, `${open.seams.loose} seams that are no rings, ${open.seams.metres} m of seam, ${right.seams.metres} m before and ${right.wraps.metres} m where U starts again`);
}));

// --- Leaves -------------------------------------------------------------------------------------------------------

/** The MTree source puts this many leaves on each ring of a thin limb when nothing is set, and Tree as many on each point. */
const LEAVES = 4;
/** The height the slices of leaf area reach to: the trunk's, and a quarter more for what grows above its tip. */
const top = (size: Size) => size.Height * 1.25;
const leavesOf = async (group: string, values: Values, output: "Mesh" | "Leaves", nudge = 0) => readLeaves((await run(group, values))[output]!.glb.path, undefined, nudge);
/** Metres: about one step of a coordinate as a GLB stores it, 2^-20 m from 8 m up. */
const STORED = 1e-6;
/** Tree's leaves over a size's seeds, as measures. With nothing set they come from the runs the wood was compared on. */
async function leafy(size: Size, values: Values = {}) {
  const made: Measured[] = [];
  for (const Seed of size.seeds) made.push(measureLeaves(await leavesOf("Tree", { ...same(size), ...values, Seed }, "Leaves"), top(size)));
  return made;
}
/**
 * The oracle's leaves, measured, and measured again in slices a twentieth taller with every coordinate moved by what a
 * GLB rounds it to: what the measuring alone changes. Every leaf of the oracle is the same, so that is the limit for
 * a leaf's size.
 */
const leafReferences = SIZES.map((size) => once(async () => {
  const trees: Leaf[][] = [], again: Leaf[][] = [];
  for (const Seed of size.seeds) for (const [into, nudge] of [[trees, 0], [again, STORED]] as const) into.push(await leavesOf("MTree", { Height: size.Height, Spread: size.Spread, Density: size.Density, Leaves: LEAVES, Seed }, "Mesh", nudge));
  return [trees.map((leaves) => measureLeaves(leaves, top(size))), again.map((leaves) => measureLeaves(leaves, top(size) * 1.05))] as const;
}));
const leavesCompared = async (index: number, mine: Measured[]) => against(mine, ...await leafReferences[index]!(), SIZES[index]!.name);

// No measure of the leaves is over its limit. The 8 m tree was 319 leaves short of the oracle's (#1338): 56 of them were
// on forks it did not have, and the rest were the oracle's first leaves of every twig, at the twig's foot.

test("Tree's leaves are within the MTree source's own spread at two sizes", { skip: oracleMissing, timeout: TIMEOUT }, warm(async () => {
  const metrics: ParityMetric[] = [];
  for (const [index, size] of SIZES.entries()) metrics.push(...await leavesCompared(index, await leafy(size)));
  report("Tree's leaves", metrics);
  assert.deepEqual(parityProblems(metrics), []);
}));

test("no leaves, leaves that all face up and twice as many miss the limits", { skip: oracleMissing, timeout: TIMEOUT }, warm(async () => {
  const size = { ...SIZES[0]!, seeds: SIZES[0]!.seeds.slice(0, 4) };
  const controls: [string, Values, string[]][] = [
    ["no leaves", { "Leaves per Point": 0 }, ["leaves", "leaf area in all", "leaf area by height", "leaf tilt"]],
    ["leaves that all face up", { "Leaf Tilt": 0 }, ["leaf tilt", "leaves facing"]],
    ["twice as many", { "Leaves per Point": LEAVES * 2 }, ["leaves", "leaf area in all", "leaf area by height"]],
  ];
  for (const [name, values, missed] of controls) {
    const metrics = await leavesCompared(0, await leafy(size, values));
    report(name, metrics);
    const off = (measure: string) => metrics.find((metric) => metric.name === `${size.name} ${measure} off`)!;
    for (const measure of missed) assert.ok(off(measure).value > 2 * off(measure).limit, `${name} misses ${measure}: ${off(measure).value} against ${off(measure).limit}`);
  }
}));

/** A place as a key, to a tenth of a millimetre. */
const key = (point: number[]) => point.map((value) => Math.round(value * 1e4)).join();
/**
 * What was kept under the key of a place a rounding step or less from `point`. A leaf's stalk is worked out from its
 * corners as a GLB stores them, which is its point's place but for the last digit, and that digit can decide a key.
 */
function kept<T>(byPlace: Map<string, readonly T[]>, point: number[]): T[] {
  const cells = point.map((value) => [...new Set([Math.floor(value * 1e4), Math.ceil(value * 1e4)])]);
  return cells[0]!.flatMap((x) => cells[1]!.flatMap((y) => cells[2]!.flatMap((z) => byPlace.get([x, y, z].join()) ?? [])));
}

test("a leaf is a flat card with UVs that starts on its point, and its settings do what they name", { skip, timeout: TIMEOUT }, warm(async () => {
  const base = { Seed: 11, Forks: 0, Breaks: 0 };
  const made = async (values: Values = {}) => {
    const { Foliage, Leaves } = await run("Tree", { ...base, ...values }), cloud = parseGeometrySidecar(JSON.parse(await readFile(Foliage!.sidecar.path, "utf8"))).pointCloud!;
    return { cloud, leaves: await readLeaves(Leaves!.glb.path), sidecar: parseGeometrySidecar(JSON.parse(await readFile(Leaves!.sidecar.path, "utf8"))).mesh! };
  };
  const tilt = ({ normal }: Leaf) => (Math.acos(Math.min(1, normal[1])) * 180) / Math.PI, close = (a: number, b: number, within: number) => Math.abs(a - b) <= within;
  /** A card's corners by their UV: where its stalk and its tip are, and the way it points, seen from above. */
  const card = (leaf: Leaf, points: [number, number, number][]) => {
    const at = (u: number, v: number) => points[leaf.uvs!.findIndex(([x, y]) => close(x, u, 1e-5) && close(y, v, 1e-5))]!, between = (a: number[], b: number[]) => a.map((value, i) => (value + b[i]!) / 2);
    const [stalk, tip] = [between(at(0, 0), at(1, 0)), between(at(0, 1), at(1, 1))], way = [tip[0]! - stalk[0]!, tip[2]! - stalk[2]!];
    return { stalk, long: Math.hypot(...tip.map((value, i) => value - stalk[i]!)), wide: Math.hypot(...at(1, 0).map((value, i) => value - at(0, 0)[i]!)), heading: Math.atan2(way[1]!, way[0]!) };
  };
  const turned = (a: number, b: number) => Math.abs(((((a - b) * 180) / Math.PI + 540) % 360) - 180);
  const plain = await made(), points = plain.cloud.count;
  assert.ok(points > 200, `${points} points for leaves`);
  // Four cards on every point, of the one slot Leaf, each two triangles with the corners of the texture at its own.
  assert.deepEqual([plain.sidecar.materials, plain.sidecar.uvMaps, plain.leaves.length], [["Leaf"], ["UVMap"], LEAVES * points]);
  for (const leaf of plain.leaves) {
    assert.ok(leaf.triangles === 2 && leaf.bent < 1e-5 && leaf.uvs?.length === 4, `a card: ${leaf.triangles} triangles, ${leaf.bent} from flat`);
    assert.deepEqual(leaf.uvs!.map(([u, v]) => `${Math.round(u)}${Math.round(v)}`).sort(), ["00", "01", "10", "11"]);
    // As long as the MTree source's leaf, 31.4 cm, and as wide as gives it that leaf's area, 311 cm².
    assert.ok(close(leaf.area, 0.031119, 2e-6) && close(leaf.length, 0.314289, 1e-5), `a leaf of ${leaf.area} m², ${leaf.length} m long`);
  }
  // A leaf's tip is raised or lowered by up to 69 degrees, evenly, and its face never looks down.
  const tilts = plain.leaves.map(tilt);
  assert.ok(Math.max(...tilts) <= 69.01 && close(mean(tilts), 34.5, 3) && tilts.filter((degrees) => degrees > 60).length > plain.leaves.length * 0.08, `tilts of ${mean(tilts)} on average, ${Math.max(...tilts)} at most`);
  // They point any way round: a quarter of them into each quarter, within a third of that.
  const quarters = [0, 0, 0, 0];
  for (const leaf of plain.leaves) quarters[Math.floor(((Math.atan2(leaf.normal[2], leaf.normal[0]) + Math.PI) / (2 * Math.PI)) * 4) % 4]! += 1;
  for (const count of quarters) assert.ok(close(count / plain.leaves.length, 0.25, 0.08), `leaves by quarter: ${quarters}`);

  // Foliage Radius: the points are on the last level's limbs and where another limb is thinner than that. At 0 that
  // is the twigs alone, at a metre every limb all along, the trunk too. Foliage Density: twice the points per metre.
  const counts: number[] = [];
  for (const radius of [0, 0.006, 1]) counts.push((await made({ "Foliage Radius": radius, "Leaves per Point": 1 })).cloud.count);
  assert.ok(counts[0]! > 100 && counts[0]! < counts[1]! && counts[1]! < points && points < counts[2]! * 0.8, `points for leaves by Foliage Radius 0, 6 mm, 12 mm and 1 m: ${counts[0]}, ${counts[1]}, ${points}, ${counts[2]}`);
  // A twig of 0.675 m has four points, as Modular Tree's has four rings with leaves: at its foot and 20, 40 and 60 cm
  // along it. This tree has 12 branches with 4 twigs each.
  assert.equal(counts[0], 48 * 4, "four points on each of 48 twigs");
  const thick = plain.cloud.attributes.find(({ name }) => name === "radius")!.data as number[], twigs = (await made({ "Foliage Radius": 0, "Leaves per Point": 1 })).cloud.attributes.find(({ name }) => name === "radius")!.data as number[];
  assert.ok(thick.filter((radius) => radius >= 0.012).length <= twigs.filter((radius) => radius >= 0.012).length, "no point on a limb thicker than 12 mm but on the last level");
  const dense = (await made({ "Foliage Density": 10, "Leaves per Point": 1 })).cloud.count;
  assert.ok(close(dense / points, 2, 0.3), `${dense} points at twice the density, ${points} before`);

  // Leaves per Point, Leaf Size, Leaf Width and Leaf Tilt.
  assert.equal((await made({ "Leaves per Point": 0 })).leaves.length, 0);
  const other = await made({ "Leaves per Point": 1, "Leaf Size": 0.5, "Leaf Width": 0.6, "Leaf Tilt": 30 }), sizes = other.leaves.map((leaf) => card(leaf, leaf.points));
  assert.equal(other.leaves.length, points);
  for (const [index, { long, wide }] of sizes.entries()) assert.ok(close(long, 0.5, 1e-4) && close(wide, 0.3, 1e-4) && close(other.leaves[index]!.area, 0.15, 1e-4), `a leaf ${long} m long and ${wide} m wide`);
  assert.ok(Math.max(...other.leaves.map(tilt)) <= 30.01 && close(mean(other.leaves.map(tilt)), 15, 2.5), `tilted by ${mean(other.leaves.map(tilt))} on average`);

  // Leaf Tilt 0 lays every leaf flat. Leaf Turn 0 points the first leaf of a point the way the point's surface_normal
  // looks, seen from above, and each further one the golden angle on. A leaf starts on its point.
  // At a limb's foot it is otherwise: there `away` says which way the parent's bark looks, and no leaf points into it.
  const flat = await made({ "Leaves per Point": 2, "Leaf Tilt": 0, "Leaf Turn": 0 }), normals = flat.cloud.attributes.find(({ name }) => name === "surface_normal")!.data as number[];
  const attribute = (cloud: typeof flat.cloud, name: string) => cloud.attributes.find((made) => made.name === name)!.data as number[], atFoot = (aways: number[], i: number) => Math.hypot(aways[3 * i]!, aways[3 * i + 1]!, aways[3 * i + 2]!) > 0.5;
  const aways = attribute(flat.cloud, "away");
  let feet = 0;
  assert.ok(Math.max(...flat.leaves.map(tilt)) < 0.05, `flat leaves are tilted by up to ${Math.max(...flat.leaves.map(tilt))} degrees`);
  const byPoint = new Map<string, number[]>();
  for (const leaf of flat.leaves) { const { stalk, heading } = card(leaf, leaf.points); byPoint.set(key(stalk), [...(byPoint.get(key(stalk)) ?? []), heading]); }
  let paired = 0;
  for (let i = 0; i < flat.cloud.count; i += 1) {
    const headings = kept(byPoint, flat.cloud.positions.slice(3 * i, 3 * i + 3));
    assert.equal(headings.length, 2, `two leaves start on point ${i}`);
    // The attribute keeps Blender's axes, (x, y, z) for glTF's (x, z, -y). A point that looks straight up or down points no way.
    const [x, y] = [normals[3 * i]!, normals[3 * i + 1]!];
    if (atFoot(aways, i)) {
      feet += 1;
      for (const heading of headings) assert.ok(Math.cos(heading) * aways[3 * i]! - Math.sin(heading) * aways[3 * i + 1]! > -1e-3, `point ${i}, at a limb's foot: a leaf points into the parent`);
      continue;
    }
    if (Math.hypot(x, y) < 0.05) continue;
    const away = Math.atan2(-y, x), [near, far] = headings.map((heading) => turned(heading, away)).sort((a, b) => a - b) as [number, number];
    assert.ok(near < 0.2 && close(far, 137.5, 0.2), `point ${i}: its leaves are turned ${near} and ${far} degrees from where it looks`);
    paired += 1;
  }
  assert.ok(paired > (flat.cloud.count - feet) * 0.9 && feet >= 48, `${paired} of ${flat.cloud.count} points look some way, ${feet} are at a limb's foot`);
  // With Leaf Turn as it is when nothing is set, 180, the first leaves point any way from there: a quarter turn off on average.
  const free = await made({ "Leaves per Point": 1, "Leaf Tilt": 0 }), freeNormals = free.cloud.attributes.find(({ name }) => name === "surface_normal")!.data as number[], freeAways = attribute(free.cloud, "away"), offs: number[] = [];
  const where = new Map(free.leaves.map((leaf) => { const { stalk, heading } = card(leaf, leaf.points); return [key(stalk), [heading]] as const; }));
  for (let i = 0; i < free.cloud.count; i += 1) { const heading = kept(where, free.cloud.positions.slice(3 * i, 3 * i + 3))[0]; if (heading !== undefined && !atFoot(freeAways, i) && Math.hypot(freeNormals[3 * i]!, freeNormals[3 * i + 1]!) > 0.05) offs.push(turned(heading, Math.atan2(-freeNormals[3 * i + 1]!, freeNormals[3 * i]!))); }
  assert.ok(offs.length > free.cloud.count * 0.65 && close(mean(offs), 90, 15) && Math.max(...offs) > 160, `turned ${mean(offs)} degrees on average`);
}));

/**
 * Where a point is against a limb: `depth` is how far outside its wood, in metres, below 0 inside; `out` is the way the
 * limb's bark looks there, from its axis to the point. The limb narrows evenly between two rings.
 */
function against_limb({ points, radii }: Rings, [x, y, z]: number[]) {
  let depth = Infinity, out = [0, 0, 0];
  for (let i = 0; i + 1 < points.length; i += 1) {
    const a = points[i]!, b = points[i + 1]!, way = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], to = [x! - a[0], y! - a[1], z! - a[2]];
    const t = Math.max(0, Math.min(1, (way[0]! * to[0]! + way[1]! * to[1]! + way[2]! * to[2]!) / (way[0]! ** 2 + way[1]! ** 2 + way[2]! ** 2 || 1)));
    const off = [to[0]! - t * way[0]!, to[1]! - t * way[1]!, to[2]! - t * way[2]!], far = Math.hypot(...off), here = far - (radii[i]! + (radii[i + 1]! - radii[i]!) * t);
    if (here < depth) [depth, out] = [here, off.map((value) => value / (far || 1))];
  }
  return { depth, out };
}

test("a limb's first leaves start on its parent's bark and point away from it", { skip, timeout: TIMEOUT }, warm(async () => {
  // On plain tubes, where every limb's rings can be read: its axis and how thick it is. A leaf's corners are found by
  // their UVs: the stalk is the middle of the edge V is 0 on, the tip that of the edge V is 1 on.
  const middle = (leaf: Leaf, v: number) => { const ends = leaf.points.filter((_, i) => Math.abs(leaf.uvs![i]![1] - v) < 1e-5); return ends[0]!.map((value, k) => (value + ends[1]![k]!) / 2); };
  const dot = (a: number[], b: number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  for (const values of [{ Seed: 11 }, { ...same(SIZES[0]!), Seed: 101 }] as Values[]) {
    const name = JSON.stringify(values), { Mesh, Foliage, Leaves } = await run("Tree", { ...values, Joints: 0 });
    const limbs = tubes(await readTree(Mesh!.glb.path)), cloud = parseGeometrySidecar(JSON.parse(await readFile(Foliage!.sidecar.path, "utf8"))).pointCloud!, leaves = await readLeaves(Leaves!.glb.path);
    const aways = cloud.attributes.find((made) => made.name === "away")!.data as number[];
    const byStalk = new Map<string, Leaf[]>();
    for (const leaf of leaves) { const at = key(middle(leaf, 0)); byStalk.set(at, [...(byStalk.get(at) ?? []), leaf]); }
    let feet = 0, cards = 0, turnedIn = 0, buried = 0, crowded = 0;
    for (let i = 0; i < cloud.count; i += 1) {
      // The attribute keeps Blender's axes, (x, y, z) for glTF's (x, z, -y).
      const away = [aways[3 * i]!, aways[3 * i + 2]!, -aways[3 * i + 1]!], point = cloud.positions.slice(3 * i, 3 * i + 3);
      if (Math.hypot(...away) < 0.5) continue;
      feet += 1;
      assert.ok(Math.abs(Math.hypot(...away) - 1) < 1e-4, `${name}, point ${i}: away is of length 1`);
      // Of the limbs it touches from outside, its parent is the one whose bark looks the way `away` says. The point is
      // not in the parent's wood. It is on its own limb's bark there, which is at most that limb's radius outside the
      // parent's: 12 mm for a limb that has leaves, and what the parent narrows by from one ring to the next.
      const near = limbs.map((limb) => ({ limb, ...against_limb(limb, point) }));
      const parent = near.filter(({ depth }) => depth > -0.002 && depth < 0.02).sort((a, b) => dot(b.out, away) - dot(a.out, away))[0];
      assert.ok(parent && dot(parent.out, away) > 0.9 && parent.depth < 0.016, `${name}, point ${i}: on the bark that away looks from, ${parent?.depth} m off it`);
      // Another limb's wood it may be in: a twig that starts where a fork leaves the same limb has its foot in the fork.
      if (near.some(({ depth }) => depth <= -0.002)) crowded += 1;
      // A point 3 mm under that bark would be seen as buried, where the parent is thick enough to have one.
      if (against_limb(parent.limb, point.map((value, k) => value - away[k]! * (parent.depth + 0.003))).depth < -0.002) buried += 1;
      const own = kept(byStalk, point);
      assert.equal(own.length, LEAVES, `${name}, point ${i}: four leaves start on it`);
      for (const leaf of own) {
        const [stalk, tip] = [middle(leaf, 0), middle(leaf, 1)], along = (share: number) => stalk.map((value, k) => value + (tip[k]! - value) * share);
        cards += 1;
        assert.ok(dot(tip.map((value, k) => value - stalk[k]!), away) > -1e-3, `${name}, point ${i}: a leaf points into its parent`);
        // From stalk to tip a leaf's middle line stays out of the parent's wood, but for the few millimetres a limb
        // thickens towards its base under a leaf that lies along it. Turned round in its stalk, it would run through.
        for (let share = 0.05; share < 1.01; share += 0.05) assert.ok(against_limb(parent.limb, along(share)).depth > -0.004, `${name}, point ${i}: a leaf runs ${-against_limb(parent.limb, along(share)).depth} m deep through its parent`);
        if ([0.01, 0.02, 0.04, 0.08].some((share) => against_limb(parent.limb, along(-share)).depth < -0.004)) turnedIn += 1;
      }
    }
    console.log(`${name}: ${feet} points at a limb's foot of ${cloud.count}, ${cards} leaves on them, ${crowded} in another limb's wood; the check sees ${buried} points moved under the bark and ${turnedIn} leaves turned round`);
    assert.ok(feet > 40 && cards === feet * LEAVES && crowded <= feet * 0.04, `${name}: ${feet} points at a limb's foot with ${cards} leaves, ${crowded} of them in another limb's wood`);
    assert.ok(buried > feet * 0.5 && turnedIn > cards * 0.2, `${name}: the check sees ${buried} of ${feet} points moved under the bark and ${turnedIn} of ${cards} leaves turned round`);
  }
}));

test("the same seed gives the same bytes, another seed another tree", { skip, timeout: TIMEOUT }, warm(async () => {
  const first = await run("Tree", { Seed: 7 }), again = await run("Tree", { Seed: 7 }, true), other = await run("Tree", { Seed: 8 });
  for (const output of ["Mesh", "Foliage", "Leaves"]) for (const file of ["glb", "sidecar"] as const) assert.equal(again[output]![file].sha256, first[output]![file].sha256, `${output} ${file}`);
  const [a, b] = [await readTree(first.Mesh!.glb.path), await readTree(other.Mesh!.glb.path)].map((tree) => measureTree(tree, skeleton(tree, STEP, LEAST)));
  assert.ok(apart(a!["rise 1"]!, b!["rise 1"]!) > 0.5 && apart(a!.crown!, b!.crown!) > 0.005, "other limbs");
}));

test("every setting does what it names", { skip, timeout: TIMEOUT }, warm(async () => {
  // Counted on plain tubes, which the skeleton reads limb by limb.
  const base = { Seed: 11, Forks: 0, Breaks: 0, Joints: 0 };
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
  assert.deepEqual([listed?.family, listed?.supported, listed?.diagnostics, listed?.outputs.map(({ name, geometryKind }) => [name, geometryKind])], ["trees", true, [], [["Mesh", "mesh"], ["Foliage", "points"], ["Leaves", "mesh"]]]);
  const { Mesh, Foliage } = await run("Tree", { Seed: 12 }), cloud = parseGeometrySidecar(JSON.parse(await readFile(Foliage!.sidecar.path, "utf8"))).pointCloud!;
  const attribute = (name: string) => cloud.attributes.find((made) => made.name === name)!.data as number[], [out, along, radius] = ["surface_normal", "direction", "radius"].map(attribute) as [number[], number[], number[]];
  assert.ok(cloud.count > 200 && cloud.count === Foliage!.summary.pointCloud!.count, `${cloud.count} points`);
  // The limbs are read from plain tubes, limb by limb. Joined or not, they are in the same places within a millimetre.
  // The points are on the twigs and on the thin ends of the branches.
  const limbs = skeleton(await readTree((await run("Tree", { Seed: 12, Joints: 0 })).Mesh!.glb.path), STEP, LEAST).limbs.filter(({ level }) => level > 0);
  for (let i = 0; i < cloud.count; i += 1) {
    const [n, d] = [out, along].map((v) => v.slice(3 * i, 3 * i + 3)) as [number[], number[]];
    assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-4 && Math.abs(Math.hypot(...d) - 1) < 1e-4 && radius[i]! > 0);
    assert.ok(Math.abs(n[0]! * d[0]! + n[1]! * d[1]! + n[2]! * d[2]! - Math.cos((50 * Math.PI) / 180)) < 1e-3, "50 degrees off the limb");
  }
  // They sit on the bark: as far from a twig's axis as the twig is thick. The axis is taken with its start inside the
  // parent, since a twig's first point is at its foot, where it comes out of the parent's bark.
  const onBark = Array.from({ length: cloud.count }, (_, i) => {
    const point = cloud.positions.slice(3 * i, 3 * i + 3);
    return limbs.some(({ core: { axis } }) => axis.some((a, j) => {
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
