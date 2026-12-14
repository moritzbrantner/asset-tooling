import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { buildSelectedSettlementProp, createSettlementAssetSpec, settlementPropCatalog } from "../../../scripts/build-settlement-props.js";
import { resolveFurnitureSettings } from "../../../scripts/settlement-furniture-settings.js";

test("the catalogue offers the same furniture settings that enter the saved Blender recipe", () => {
  const catalogue = settlementPropCatalog();
  for (const prop of ["table", "bench", "stool"] as const) {
    const schema = catalogue.assets.find(asset => asset.id === prop)?.parameterSchema;
    assert.ok(schema && "x-opt-in" in schema && schema["x-opt-in"]);
    const settings = resolveFurnitureSettings(prop, { seed: 35, runner: prop === "table" });
    assert.deepEqual(Object.keys(settings).sort(), Object.keys(schema.properties).sort());
    const spec = createSettlementAssetSpec({
      prop, scriptSha256: "a".repeat(64), outpostSha256: "b".repeat(64), commonSha256: "c".repeat(64),
      blenderVersion: "5.3.0", furniture: settings,
    });
    assert.deepEqual(spec.parameters.arguments, { schemaVersion: 1, prop, furniture: settings });
  }
});

test("furniture settings reject unsupported forms, dimensions, and switches", () => {
  assert.throws(() => resolveFurnitureSettings("cart", {}), /table, bench or stool/);
  assert.throws(() => resolveFurnitureSettings("stool", { runner: true }), /requires a table/);
  assert.throws(() => resolveFurnitureSettings("bench", { plankCount: 2.5 }), /integer/);
  assert.throws(() => resolveFurnitureSettings("table", { width: 0.1 }), /Width/);
  assert.throws(() => resolveFurnitureSettings("table", { height: Number.NaN }), /Height/);
  assert.throws(() => resolveFurnitureSettings("table", { surface: "marble" }), /Unknown furniture setting/);
});

type Point3 = [number, number, number];
type MeshSample = { positions: Point3[]; triangles: number; uvLayers: number };

const tolerance = 0.000002;

// GLB can split vertices at UV seams. Compare positions in both directions without relying on index order.
function maximumNearestDistance(first: Point3[], second: Point3[]) {
  return Math.max(...first.map(([x, y, z]) => Math.sqrt(Math.min(...second.map(([a, b, c]) =>
    (x - a) ** 2 + (y - b) ** 2 + (z - c) ** 2)))));
}

function sameSurface(first: Point3[], second: Point3[]) {
  return Math.max(maximumNearestDistance(first, second), maximumNearestDistance(second, first)) < tolerance;
}

const blender = process.env.ASSET_TOOLING_BLENDER;
// node:test honours `skip`; bun:test ignores it in an options argument, which ran this test in the unit job without Blender.
test("the live Blender runner controls and exported cloth agree with the evaluated reference", {
  skip: process.env.BLENDER_TESTS !== "1" || !blender, timeout: 240_000,
}, async () => {
  const outDir = await mkdtemp(join(tmpdir(), "settlement-furniture-reference-"));
  const blend = join(outDir, "cottage-table.blend");
  const reference = join(outDir, "runner-reference.json");
  const root = join(import.meta.dir, "../../..");
  function runBlender(args: string[]) {
    assert.ok(blender);
    const result = Bun.spawnSync([blender, "--background", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
    assert.equal(result.exitCode, 0, result.stderr.toString() + result.stdout.toString());
  }
  try {
    const built = await buildSelectedSettlementProp({ outDir, prop: "table", furniture: { runner: true, length: 1.48, width: 0.72, seed: 3221 } });
    runBlender(["--factory-startup", "--python-exit-code", "1", "--python", "scripts/author-settlement-furniture.py",
      "--", "--recipe", built.recipe, "--out", blend]);
    runBlender([blend, "--python-exit-code", "1", "--python", "test/blender/kits/settlement-furniture-reference.py", "--", reference]);
    const { nominal, shallow, steep, rippled }: Record<"nominal" | "shallow" | "steep" | "rippled", MeshSample> =
      JSON.parse(await readFile(reference, "utf8"));
    assert.ok(nominal.positions.length > 0);
    assert.equal(nominal.uvLayers, 1);
    assert.equal(shallow.positions.length, steep.positions.length);
    const minZ = (mesh: MeshSample) => Math.min(...mesh.positions.map(point => point[2]));
    assert.ok(Math.abs(minZ(shallow) - minZ(steep) - 0.13) < tolerance);
    assert.ok(steep.positions.some(([x, y, z], i) => Math.abs(rippled.positions[i]![0] - x)
      + Math.abs(rippled.positions[i]![1] - y) + Math.abs(rippled.positions[i]![2] - z) > 0.01));

    const document = await new NodeIO().readBinary(await readFile(built.model.path));
    const runner = document.getRoot().listNodes().find(node => node.getMesh()?.listPrimitives()
      .some(part => part.getMaterial()?.getName().endsWith("furniture-runner-weave")));
    assert.ok(runner);
    const cloth = runner.getMesh()?.listPrimitives().find(part => part.getMaterial()?.getName().endsWith("furniture-runner-weave"));
    assert.ok(cloth?.getAttribute("TEXCOORD_0") && cloth.getMaterial()?.getNormalTexture());
    const position = cloth.getAttribute("POSITION");
    assert.ok(position);
    assert.equal((cloth.getIndices() ?? position).getCount() / 3, nominal.triangles);
    const world = runner.getWorldMatrix();
    const actual = Array.from({ length: position.getCount() }, (_, i): Point3 => {
      const [x, y, z] = position.getElement(i, [0, 0, 0]);
      return [world[0] * x! + world[4] * y! + world[8] * z! + world[12],
        world[1] * x! + world[5] * y! + world[9] * z! + world[13],
        world[2] * x! + world[6] * y! + world[10] * z! + world[14]];
    });
    const expected = nominal.positions.map(([x, y, z]): Point3 => [x, z, -y]);
    assert.ok(sameSurface(expected, actual), "exported vertices differ from Blender's evaluated runner");
    assert.ok(!sameSurface(expected, actual.map(([x, y, z]) => [x, y + 0.005, z])), "offset runner must fail parity");
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
