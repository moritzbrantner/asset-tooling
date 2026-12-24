// Bake Rock Surface against the limestone kit's own bake (docs/geometry-nodes.md#mesh-operations). Today's recipe makes
// outcrop-1 with its bake; the same sculpt goes through the interchange and the operation, onto the recipe's own reduced
// mesh, so both surfaces can be read at the same points of the same triangles. The recipe's tangent-space normals are
// turned into object space through the tangents the kit ships (withLightingAttributes).
// Runs with BLENDER_TESTS=1 and ASSET_TOOLING_BLENDER.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { Document, NodeIO } from "@gltf-transform/core";
import { createLimestoneSpec, LIMESTONE_KIT } from "../../../scripts/build-limestone-rocks.ts";
import { withLightingAttributes } from "../../../scripts/baked-rock-kit.ts";
import { readBlenderRecipeSource } from "../../../src/blender-recipe-source.js";
import { runGeometryNodeGroup, type GeometryInput, type GeometryNodeValue, type GeometryNodesRunResult } from "../../../src/geometry-nodes.ts";
import { buildKitPart, documentBounds } from "../../../src/kit-bundle.js";
import { decodePng } from "../../../src/lod-bake.js";
import { meshOperationScans } from "../../../src/mesh-operations.ts";

const skip = !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set";
const TIMEOUT = 900_000, PIECE = "outcrop-1";
type Vec3 = [number, number, number];
/** The width and depth worldgen places outcrop-1 by (test/blender/limestone-rocks), and the kit's budget for it. */
const SHIPPED = [12.06, 7.792] as const, BUDGET = 2000, STONE = 16;

let workPromise: Promise<string> | undefined;
const work = () => (workPromise ??= mkdtemp(path.join(os.tmpdir(), "rock-surface-test-")));
let runs = 0;
async function run(group: string, geometry: Record<string, GeometryInput>, values: Record<string, GeometryNodeValue>) {
  return runGeometryNodeGroup({ schemaVersion: 1, group, values, geometry }, {
    outputDirectory: path.join(await work(), `run-${(runs += 1)}`), baseDirectory: await work(), cacheDirectory: path.join(await work(), "cache"),
  });
}
const asInput = (result: GeometryNodesRunResult): GeometryInput => ({ glb: result.outputs.Mesh!.glb.path, sidecar: result.outputs.Mesh!.sidecar.path });
const read = async (input: GeometryInput) => new NodeIO().readBinary(new Uint8Array(await readFile(input.glb)));

const once = <T>(make: () => Promise<T>) => { let made: Promise<T> | undefined; return () => (made ??= make()); };
/** Today's sculpt of the piece, and a ball with a blank Mask, through the interchange. */
const sculpt = once(async () => {
  const prefix = path.join(await work(), "sculpt"), recipeFile = path.resolve(import.meta.dirname, "../../../adapters/blender/limestone_rocks.py");
  await promisify(execFile)(process.env.ASSET_TOOLING_BLENDER!, ["--background", "--factory-startup", "--python-exit-code", "1",
    "--python", path.join(import.meta.dirname, "rock-sculpt.py"), "--", recipeFile, PIECE, prefix], { maxBuffer: 1 << 26 });
  const input = (suffix: string): GeometryInput => ({ glb: `${prefix}${suffix}.glb`, sidecar: `${prefix}${suffix}.geometry.json` });
  return { rock: input(""), blank: input("-blank") };
});
/** The piece as today's recipe makes it, before the kit packs its maps into the atlas. */
const recipe = once(async () => {
  const files: Record<string, Uint8Array> = {}, sha: Record<string, string> = {}, inputSha256: Record<string, string> = {};
  let blenderVersion = "";
  for (const [name, file] of Object.entries({ script: LIMESTONE_KIT.recipe, ...LIMESTONE_KIT.recipeInputs })) {
    const source = await readBlenderRecipeSource(path.basename(file));
    [files[path.basename(file)], sha[name], blenderVersion] = [source.bytes, source.sha256, source.blenderVersion];
  }
  const hashes = { part: PIECE, scriptSha256: sha.script!, outcropSha256: sha.outcrop!, gradeSha256: sha.grade!, scanSha256: sha.scan! } as const;
  const scans = await meshOperationScans(LIMESTONE_KIT.sources);
  const paths = createLimestoneSpec({ ...hashes, inputSha256: Object.fromEntries(Object.keys(scans).map((name) => [name, "0".repeat(64)])), blenderVersion }).inputs;
  for (const [name, scan] of Object.entries(scans)) [files[paths[name]!.path], inputSha256[name]] = [scan.bytes, scan.sha256];
  const root = path.join(await work(), "recipe");
  const { document } = await buildKitPart(root, {
    workspace: path.join(root, PIECE), files, allowedValidatorWarnings: ["MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"],
    spec: createLimestoneSpec({ ...hashes, inputSha256, blenderVersion }),
  });
  const glb = path.join(await work(), "recipe.glb");
  await writeFile(glb, await new NodeIO().writeBinary(document));
  return { glb };
});

// --- Reading a surface at a point ---------------------------------------------------------------------------------

const sub = (a: Vec3, b: Vec3) => a.map((v, k) => v - b[k]!) as Vec3;
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3) => a.map((v) => v / (Math.hypot(...a) || 1)) as Vec3;
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
type Corner = { p: Vec3; n: Vec3; uv: number[]; t: number[] | undefined };
type Triangle = { corners: Corner[]; centre: Vec3; area: number };

function triangles(document: Document): Triangle[] {
  return document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives()).flatMap((primitive) => {
    const get = (name: string) => primitive.getAttribute(name), indices = primitive.getIndices()!;
    return Array.from({ length: indices.getCount() / 3 }, (_, t) => {
      const corners = [0, 1, 2].map((k): Corner => {
        const i = indices.getScalar(t * 3 + k);
        return { p: get("POSITION")!.getElement(i, []) as Vec3, n: get("NORMAL")!.getElement(i, []) as Vec3, uv: get("TEXCOORD_0")?.getElement(i, []) ?? [0, 0], t: get("TANGENT")?.getElement(i, []) };
      });
      const [a, b, c] = corners.map((corner) => corner.p) as [Vec3, Vec3, Vec3];
      return { corners, centre: [0, 1, 2].map((k) => (a[k]! + b[k]! + c[k]!) / 3) as Vec3, area: Math.hypot(...cross(sub(b, a), sub(c, a))) / 2 };
    });
  });
}
type Texel = (uv: number[]) => Vec3;
type Surface = { triangles: Triangle[]; colour: Texel; normal: Texel; objectSpace: boolean };
async function surface(document: Document): Promise<Surface> {
  const material = document.getRoot().listMaterials()[0]!;
  const texel = async (image: Uint8Array): Promise<Texel> => {
    const { width, height, pixels } = await decodePng(image);
    return ([u, v]) => {
      const x = Math.min(width - 1, Math.max(0, Math.floor(u! * width))), y = Math.min(height - 1, Math.max(0, Math.floor(v! * height))), at = (y * width + x) * 4;
      return [0, 1, 2].map((k) => pixels[at + k]! / 255) as Vec3;
    };
  };
  return {
    triangles: triangles(document), colour: await texel(material.getBaseColorTexture()!.getImage()!), normal: await texel(material.getNormalTexture()!.getImage()!),
    objectSpace: material.getExtras().normalMapSpace === "object",
  };
}
/** The surface's colour (sRGB) and shading normal in object space at `p` on `triangle`. */
function at(surface: Surface, triangle: Triangle, p: Vec3) {
  const [a, b, c] = triangle.corners as [Corner, Corner, Corner];
  const [ab, ac, ap] = [sub(b.p, a.p), sub(c.p, a.p), sub(p, a.p)];
  const [d00, d01, d11, d20, d21] = [dot(ab, ab), dot(ab, ac), dot(ac, ac), dot(ap, ab), dot(ap, ac)], d = d00 * d11 - d01 * d01;
  const v = (d11 * d20 - d01 * d21) / d, w = (d00 * d21 - d01 * d20) / d, weights = [1 - v - w, v, w];
  const blend = (of: (corner: Corner) => number[], size: number) => Array.from({ length: size }, (_, k) => weights.reduce((sum, weight, i) => sum + weight * of(triangle.corners[i]!)[k]!, 0));
  const uv = blend((corner) => corner.uv, 2), n = unit(blend((corner) => corner.n, 3) as Vec3), m = surface.normal(uv).map((value) => value * 2 - 1) as Vec3;
  if (surface.objectSpace) return { colour: surface.colour(uv), normal: unit(m), smooth: n };
  const t = unit(blend((corner) => corner.t!, 3) as Vec3), bitangent = cross(n, t).map((value) => value * a.t![3]!) as Vec3;
  return { colour: surface.colour(uv), normal: unit([0, 1, 2].map((k) => t[k]! * m[0] + bitangent[k]! * m[1] + n[k]! * m[2]) as Vec3), smooth: n };
}

/** How far two surfaces on the same triangles are apart: points over the rock by area, colour as the mean difference per
 * channel (0 to 1) over a patch of half a metre, normals as the mean cosine. `other` may stand in another surface. */
function compare(reference: Surface, candidate: Surface, count = 6000) {
  const match = new Map(candidate.triangles.map((triangle) => [triangle.centre.map((v) => v.toFixed(3)).join(), triangle]));
  const cells = new Map<string, { a: Vec3[]; b: Vec3[] }>(), normals: number[] = [], smooth: number[] = [], texels: number[] = [];
  const total = reference.triangles.reduce((sum, t) => sum + t.area, 0);
  let next = 0, passed = 0, k = 0, unmatched = 0;
  for (const triangle of reference.triangles) {
    passed += triangle.area;
    for (; next < passed; next += total / count) {
      k += 1;
      let [u, v] = [(0.5 + 0.7548776662 * k) % 1, (0.5 + 0.569840291 * k) % 1];
      if (u + v > 1) [u, v] = [1 - u, 1 - v];
      const p = [0, 1, 2].map((axis) => triangle.corners[0]!.p[axis]! * (1 - u - v) + triangle.corners[1]!.p[axis]! * u + triangle.corners[2]!.p[axis]! * v) as Vec3;
      const other = match.get(triangle.centre.map((value) => value.toFixed(3)).join());
      if (!other) { unmatched += 1; continue; }
      const [a, b] = [at(reference, triangle, p), at(candidate, other, p)];
      const key = p.map((value) => Math.floor(value / 0.5)).join();
      if (!cells.has(key)) cells.set(key, { a: [], b: [] });
      cells.get(key)!.a.push(a.colour); cells.get(key)!.b.push(b.colour);
      texels.push(mean(a.colour.map((value, i) => Math.abs(value - b.colour[i]!))));
      normals.push(dot(a.normal, b.normal)); smooth.push(dot(a.normal, a.smooth));
    }
  }
  const patches = [...cells.values()].filter((cell) => cell.a.length >= 4)
    .map((cell) => mean([0, 1, 2].map((i) => Math.abs(mean(cell.a.map((c) => c[i]!)) - mean(cell.b.map((c) => c[i]!))))));
  return { unmatched: unmatched / count, patches: patches.length, colour: mean(patches), texel: mean(texels), normal: mean(normals), smooth: mean(smooth) };
}
/** Connected parts by position, as triangle counts, largest first. */
function parts(list: Triangle[]) {
  const parent = new Map<string, string>();
  const find = (key: string): string => { let root = key; while (parent.get(root) !== root) root = parent.get(root)!; while (parent.get(key) !== root) { const up = parent.get(key)!; parent.set(key, root); key = up; } return root; };
  const keys = list.map((t) => t.corners.map((corner) => corner.p.map((v) => v.toFixed(4)).join()));
  for (const triangle of keys) for (const key of triangle) if (!parent.has(key)) parent.set(key, key);
  for (const [a, b, c] of keys as [string, string, string][]) { parent.set(find(b), find(a)); parent.set(find(c), find(a)); }
  const counts = new Map<string, number>();
  for (const [a] of keys as [string][]) counts.set(find(a), (counts.get(find(a)) ?? 0) + 1);
  return [...counts.values()].sort((a, b) => b - a);
}

// --------------------------------------------------------------------------------------------------------------------

test("the operation paints and shades outcrop-1 as the kit's recipe does", { skip, timeout: TIMEOUT }, async () => {
  const [detailed, mesh] = await Promise.all([sculpt(), recipe()]);
  const bake = (values: Record<string, GeometryNodeValue>) => run("Bake Rock Surface", { Detailed: detailed.rock, Mesh: mesh }, { "Texture Size": 1024, ...values });
  const [result, short, tangent] = await Promise.all([bake({}), bake({ Reach: 0.081 }), bake({ "Tangent Space": true, Border: 0.02 })]);
  const shipped = await read(mesh);
  await withLightingAttributes(shipped);
  const reference = await surface(shipped), candidate = await surface(await read(asInput(result)));
  assert.equal(candidate.objectSpace, true);
  const same = compare(reference, candidate);
  assert.equal(same.unmatched, 0, "both surfaces lie on the same triangles");
  assert.ok(same.patches > 400, `${same.patches} patches compared`);
  assert.ok(same.colour < 0.02, `the colour of a patch differs by ${same.colour}`);
  assert.ok(same.normal > 0.95, `the shading normals' mean cosine is ${same.normal}`);
  // The same surface as a tangent-space map with a border, which is how the kit takes it.
  const document = await read(asInput(tangent)), border = await (async () => { await withLightingAttributes(document); return surface(document); })();
  assert.equal(border.objectSpace, false);
  const kit = compare(reference, border);
  assert.ok(kit.colour < 0.02 && kit.normal > 0.95, `in tangent space: colour ${kit.colour}, normals ${kit.normal}`);
  assert.ok(border.triangles.every(({ corners }) => corners.every(({ uv }) => uv.every((v) => v > 0.0199 && v < 0.9801))), "the border is empty");
  // The same measure tells apart one flat colour, the reduced mesh without its map, and a bake whose rays start 8 cm out,
  // beneath the layers that stand prouder.
  const flat = compare(reference, { ...candidate, colour: () => [0.4, 0.38, 0.33] });
  assert.ok(flat.colour > 0.05, `a flat colour differs by ${flat.colour}`);
  assert.ok(same.smooth < 0.88, `without the map the mean cosine is ${same.smooth}`);
  const shallow = compare(reference, await surface(await read(asInput(short))));
  assert.ok(shallow.normal < 0.93, `with a short reach the mean cosine is ${shallow.normal}`);
});

test("the material has an occlusionTexture when Occlusion is on, and none by default", { skip, timeout: TIMEOUT }, async () => {
  const [detailed, mesh] = await Promise.all([sculpt(), recipe()]);
  const bake = async (values: Record<string, GeometryNodeValue>) => {
    const result = await run("Bake Rock Surface", { Detailed: detailed.rock, Mesh: mesh }, { "Texture Size": 64, Samples: 1, Margin: 1, "Tangent Space": true, ...values });
    return (await read(asInput(result))).getRoot().listMaterials()[0]!;
  };
  const [on, off] = await Promise.all([bake({ Occlusion: true }), bake({})]);
  assert.ok(on.getOcclusionTexture(), "the material has an occlusionTexture");
  assert.equal(on.getOcclusionTexture(), on.getMetallicRoughnessTexture(), "occlusion is packed with roughness and metallic");
  assert.equal(off.getOcclusionTexture(), null);
});

test("Part Triangles keeps the stones at the foot through the kit's budget", { skip, timeout: TIMEOUT }, async () => {
  const { rock } = await sculpt(), source = parts(triangles(await read(rock)));
  assert.ok(source.length > 10, `the sculpt has loose stones: ${source.length} parts`);
  const simplified = async (each: number) => {
    const document = await read(asInput(await run("Simplify Mesh", { Mesh: rock }, { Triangles: BUDGET, "Part Triangles": each })));
    return { counts: parts(triangles(document)), bounds: documentBounds(document) };
  };
  const [kept, plain] = await Promise.all([simplified(STONE), simplified(0)]);
  assert.ok(kept.counts.reduce((a, b) => a + b) <= BUDGET, `${kept.counts} triangles for a budget of ${BUDGET}`);
  assert.equal(kept.counts.length, source.length, "no part is lost");
  assert.ok(kept.counts.at(-1)! >= STONE * 0.9, `the smallest stone keeps ${kept.counts.at(-1)} triangles`);
  for (const [axis, shipped] of [[0, SHIPPED[0]], [2, SHIPPED[1]]] as [number, number][]) {
    const size = kept.bounds.max[axis]! - kept.bounds.min[axis]!;
    assert.ok(Math.abs(size - shipped) < shipped * 0.02, `the footprint is ${size} m for ${shipped} m on axis ${axis}`);
  }
  // One collapse over all parts takes stones down to splinters, which the recipe would delete.
  assert.ok(plain.counts.at(-1)! < 8, `without it the smallest stone has ${plain.counts.at(-1)} triangles`);
});

test("a blank or missing Mask is refused", { skip, timeout: TIMEOUT }, async () => {
  const { blank } = await sculpt();
  await assert.rejects(run("Bake Rock Surface", { Detailed: blank, Mesh: blank }, { "Texture Size": 64 }), /'Mask' is blank/);
  await assert.rejects(run("Bake Rock Surface", { Detailed: await recipe(), Mesh: blank }, { "Texture Size": 64 }), /no point colour named 'Mask'/);
});
