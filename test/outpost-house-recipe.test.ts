// The Outpost house family's data and pure steps (#1004, docs/outpost-house-recipe.md), with no Blender: the typed
// manifest and its fail-closed validation, the plan's compatibility with the kit's own compositions, invalid
// combinations rejected before anything runs, seed-group stability, the proxies, and the family's operations as typed
// workflow nodes. test/blender/outpost-house builds the components.
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { test } from "bun:test";
import { resolveAssetObject, runAssetOperation } from "../src/asset-store.ts";
import { canonicalJson } from "../src/canonical.ts";
import {
  OUTPOST_HOUSE_OPERATIONS, elevationCandidates, houseCollisionProxies, outpostHouseMaterials, outpostHouseParameters, planOutpostHouse, resolveOutpostHouse,
  ridgeComposition, ridgeFootings, validateOutpostHouseManifest, type OutpostHouseManifest, type OutpostHouseRequest,
} from "../src/outpost-house-recipe.ts";
import {
  createAssetOperationWorkflowExecutor, createAssetOperationWorkflowNodeTemplate, createAssetOperationWorkflowNodeTemplates, validateAssetOperationWorkflowConnection,
} from "../src/workflow-operations.js";
import { HOUSE_LEVELS, orderHouseLevelRefs, outpostHousePlanRegistration } from "../scripts/outpost-house-components.ts";
import { createAssetRef } from "../src/operations.ts";

const manifestValue = JSON.parse(await readFile(new URL("../assets/recipes/outpost-house.json", import.meta.url), "utf8"));
const manifest = validateOutpostHouseManifest(manifestValue);
const fixture = JSON.parse(await readFile(new URL("fixtures/outpost-house/kit-compositions.json", import.meta.url), "utf8")).compositions;
const plan = (request: OutpostHouseRequest) => planOutpostHouse(manifest, resolveOutpostHouse(manifest, request));
const mutate = (change: (copy: any) => void) => { const copy = structuredClone(manifestValue); change(copy); return copy; };
const withoutVariant = (items: { key: string; translation: number[]; yawDegrees: number }[]) => items.map(({ key, translation, yawDegrees }) => ({ key, translation, yawDegrees }));

/** The kit's three compositions as family parameters (docs/outpost-kit.md#compositions). */
const KIT_LAYOUTS: Record<"house" | "smithy" | "farmhouse", Record<string, unknown>> = {
  house: {
    roofline: "eaves-front", length: 8, span: 6, chimney: "right", doorway: "leaf",
    "elevations.front": ["wall-window", "wall-half", "wall-door", "wall-half", "wall-window"], "elevations.back": ["wall", "wall-window", "wall-window", "wall"],
    "elevations.left": ["wall", "wall-window", "wall"], "elevations.right": ["wall", "wall", "wall"],
  },
  smithy: {
    roofline: "gable-front", length: 7, span: 6, chimney: "back", doorway: "leaf",
    "elevations.front": ["wall", "wall-door", "wall"], "elevations.back": ["wall", "wall", "wall"],
    "elevations.left": ["wall-half", "wall-window", "wall", "wall-window"], "elevations.right": ["wall-window", "wall", "wall-window", "wall-half"],
  },
  farmhouse: {
    roofline: "eaves-front", length: 8, span: 7, chimney: "left", doorway: "open", partition: 1,
    "elevations.front": ["wall-window", "wall-half", "wall-door", "wall-window", "wall-half"], "elevations.back": ["wall-half", "wall-window", "wall", "wall-window", "wall-half"],
    "elevations.left": ["wall", "wall-hearth", "wall"], "elevations.right": ["wall", "wall-half", "wall-window", "wall"],
  },
};

function runPlanCli(json: string) {
  return Bun.spawnSync([process.execPath, "scripts/build-outpost-house.ts", "plan"], {
    cwd: path.join(import.meta.dir, ".."),
    env: { ...process.env, ASSET_TOOLING_BLENDER: "/nonexistent/blender" },
    stdin: Buffer.from(json),
    stdout: "pipe",
    stderr: "pipe",
  });
}

test("the model CLI rejects batch envelopes and invalid recipe edits before building", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "outpost-house-model-invalid-"));
  try {
    for (const [request, message] of [
      [{ requests: [{}] }, /expected a house request/],
      [{ set: { length: 11, span: 7 } }, /wide roof/],
    ] as const) {
      const result = Bun.spawnSync([process.execPath, "scripts/build-outpost-house.ts", "model", "--out", root], {
        cwd: path.join(import.meta.dir, ".."),
        env: { ...process.env, ASSET_TOOLING_BLENDER: "/nonexistent/blender" },
        stdin: Buffer.from(JSON.stringify(request)), stdout: "pipe", stderr: "pipe",
      });
      assert.equal(result.exitCode, 1);
      assert.equal(result.stdout.toString(), "");
      assert.match(result.stderr.toString(), message);
    }
    assert.deepEqual(await readdir(root), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the plan CLI returns ordered canonical layouts and roof selections without Blender", () => {
  const requests = [
    { variant: "gable-house", set: { length: 8, doorway: "leaf", roof: "slate" }, seeds: { layout: 1402 } },
    { variant: "gable-house", set: { length: 8, doorway: "open" }, seeds: { layout: 1402 } },
    { variant: "gable-house" },
    { variant: "hall-house" },
  ] satisfies OutpostHouseRequest[];
  const json = JSON.stringify({ requests });
  const result = runPlanCli(json);
  assert.equal(result.exitCode, 0, result.stderr.toString());
  const output = JSON.parse(result.stdout.toString());
  const narrowRoof = ["outpost.kit.roof", "outpost.kit.roof-verge"];
  assert.deepEqual(output, { plans: [
    { plan: plan(requests[0]!), roof: "slate", roofParts: narrowRoof },
    { plan: plan(requests[1]!), roof: "shingle", roofParts: narrowRoof },
    { plan: plan(requests[2]!), roof: "shingle", roofParts: ["outpost.kit.roof", "outpost.kit.roof-half", "outpost.kit.roof-verge"] },
    { plan: plan(requests[3]!), roof: "slate", roofParts: ["outpost.kit.roof-wide", "outpost.kit.roof-wide-verge"] },
  ] });
  const [closed, open] = output.plans.map((item: { plan: ReturnType<typeof plan> }) => item.plan);
  assert.deepEqual(closed.frame, { length: 8, span: 6, yaw: -90 });
  assert.deepEqual(closed.steps, [{ translation: [0, 0, 4], yawDegrees: 0 }]);
  assert.deepEqual(closed.items.find((item: { key: string }) => item.key === "outpost.kit.door"), {
    key: "outpost.kit.door", translation: [-0.58, 0.01, 3.88], yawDegrees: 0,
  });
  assert.deepEqual(open.items, closed.items.filter((item: { key: string }) => item.key !== "outpost.kit.door"));
  assert.equal(runPlanCli(json).stdout.toString(), result.stdout.toString());
});

test("the plan CLI rejects malformed requests without emitting a partial batch", () => {
  const inputs = [
    ["{", /JSON Parse error|Unexpected/],
    [JSON.stringify({ requests: [], extra: true }), /expected a JSON object with a requests array/],
    [JSON.stringify({ requests: {} }), /expected a JSON object with a requests array/],
    [JSON.stringify({ requests: [{}, null] }), /requests\[1\]: expected a house request/],
    [JSON.stringify({ requests: [{ variant: "__proto__" }] }), /requests\[0\]: no outpost house variant/],
    [JSON.stringify({ requests: [{ set: [] }] }), /requests\[0\]: set must be an object/],
    [JSON.stringify({ requests: [{ seeds: { layout: -1 } }] }), /requests\[0\]: .*must be an integer seed/],
    [JSON.stringify({ requests: [{ set: { length: 11, span: 7 } }] }), /requests\[0\]: .*wide roof/],
  ] as const;
  for (const [input, message] of inputs) {
    const result = runPlanCli(input);
    assert.equal(result.exitCode, 1, input);
    assert.equal(result.stdout.toString(), "", input);
    assert.match(result.stderr.toString(), message, input);
  }
});

test("the manifest declares every parameter with its owner, the seed groups and the variants", () => {
  const listing = outpostHouseParameters(manifest);
  assert.equal(listing.schema, "outpost-house-parameters-v1");
  const owners = Object.fromEntries(listing.parameters.map((spec) => [spec.key, spec.component]));
  assert.deepEqual(Object.keys(owners).filter((key) => owners[key] === "materials").sort(), ["palette.planks", "palette.plaster", "palette.timber", "roof", "wear"]);
  assert.deepEqual(Object.keys(owners).filter((key) => owners[key] === "plan").sort(),
    ["attachment", "chimney", "doorway", "elevations.back", "elevations.front", "elevations.left", "elevations.right", "entryProfile", "flooring", "length", "partition", "roofline", "span"]);
  assert.deepEqual(listing.seedGroups.map((group) => [group.id, group.components]), [["layout", ["plan"]]]);
  assert.deepEqual(Object.keys(listing.variants).sort(), ["gable-house", "hall-house", "long-house"]);
  for (const spec of listing.parameters) assert.ok(spec.help.length > 20 && spec.label.length > 2, spec.key);
});

test("the manifest's shape follows its published schema", async () => {
  const schema = JSON.parse(await readFile(new URL("../schemas/outpost-house-recipe-v1.schema.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.keys(manifestValue).sort(), [...schema.required].sort());
  assert.deepEqual(Object.keys(schema.properties).sort(), [...schema.required].sort());
  const kinds = schema.$defs.parameter.properties.kind.enum;
  for (const spec of manifest.parameters) assert.ok(kinds.includes(spec.kind), spec.key);
});

test("an invalid manifest fails with the offending path before anything runs", () => {
  const rejects = (change: (copy: any) => void, message: RegExp) => assert.throws(() => validateOutpostHouseManifest(mutate(change)), message);
  rejects((m) => { m.colour = "red"; }, /^OutpostHouseManifestError: \$\.colour: is not a known field/);
  rejects((m) => { m.schema = "outpost-house-recipe-v2"; }, /\$\.schema: must be outpost-house-recipe-v1/);
  rejects((m) => { m.variants["long-house"].params.length = 13; }, /\$\.variants\.long-house\.params\.length: 13 is above the maximum 12/);
  rejects((m) => { m.variants["long-house"].params.wear = 0.33; }, /\$\.variants\.long-house\.params\.wear: 0\.33 is not on the 0\.05 step from 0/);
  rejects((m) => { m.variants["long-house"].params.storeys = 2; }, /\$\.variants\.long-house\.params\.storeys: is not a parameter of the family/);
  rejects((m) => { m.variants["long-house"].params["elevations.back"] = ["wall", "tower"]; }, /\$\.variants\.long-house\.params\.elevations\.back\[1\]: must be one of/);
  rejects((m) => { m.variants["long-house"].params["palette.planks"] = "green"; }, /palette\.planks: must be a #rrggbb sRGB colour/);
  rejects((m) => { m.variants["long-house"].seeds.layout = -1; }, /\$\.variants\.long-house\.seeds\.layout: must be an integer seed/);
  rejects((m) => { m.parameters[1].max = 7; }, /\$\.parameters\[1\]\.default: 8 is above the maximum 7/);
  rejects((m) => { m.parameters.splice(0, 1); }, /\$\.parameters: must declare 'roofline'/);
  rejects((m) => { m.seedGroups[0].components = ["roof"]; }, /\$\.seedGroups\[0\]\.components: must list components of plan, materials/);
  // A variant whose values are each valid but which the kit cannot build fails with its path and the reason.
  rejects((m) => { m.variants["long-house"].params.chimney = "left"; }, /\$\.variants\.long-house: the chimney would stand before an opening of the left wall/);
});

test("the ported composer reproduces the kit's three compositions exactly", () => {
  const ridge: Record<string, Parameters<typeof ridgeComposition>[0]> = {
    house: { length: 8, sides: { front: ["wall-window", "wall-half", "wall-door", "wall-half", "wall-window"], back: ["wall", "wall-window", "wall-window", "wall"], left: ["wall", "wall-window", "wall"], right: ["wall", "wall", "wall"] }, doorSide: "front", chimneySide: "right", buildingYaw: 0, wide: false, hangDoor: true },
    smithy: { length: 7, sides: { front: ["wall-half", "wall-window", "wall", "wall-window"], back: ["wall-window", "wall", "wall-window", "wall-half"], left: ["wall", "wall", "wall"], right: ["wall", "wall-door", "wall"] }, doorSide: "right", chimneySide: "left", buildingYaw: -90, wide: false, hangDoor: true },
    farmhouse: { length: 8, sides: { front: ["wall-window", "wall-half", "wall-door", "wall-window", "wall-half"], back: ["wall-half", "wall-window", "wall", "wall-window", "wall-half"], left: ["wall", "wall-hearth", "wall"], right: ["wall", "wall-half", "wall-window", "wall"] }, doorSide: "front", chimneySide: "left", buildingYaw: 0, wide: true, hangDoor: false, inside: [{ part: "partition-door", translation: [1, 0, 0], yaw: 90 }] },
  };
  for (const [name, args] of Object.entries(ridge)) {
    const items = ridgeComposition(args);
    assert.equal(canonicalJson(items), canonicalJson(withoutVariant(fixture[name].items)), name);
    const footings = ridgeFootings({ length: args.length, span: args.wide ? 7 : 6, yaw: args.buildingYaw }, items);
    assert.equal(canonicalJson(footings.foundations), canonicalJson(fixture[name].foundations), `${name} foundations`);
    assert.equal(canonicalJson(footings.steps), canonicalJson(fixture[name].steps), `${name} steps`);
  }
});

test("the house planner accepts and reproduces all three kit layouts", () => {
  for (const [name, set] of Object.entries(KIT_LAYOUTS)) {
    const built = plan({ set });
    const composition = fixture[name];
    assert.deepEqual(built.footprint, composition.footprint, `${name} footprint`);
    assert.equal(canonicalJson(built.items), canonicalJson(withoutVariant(composition.items)), `${name} placements`);
    assert.equal(canonicalJson(built.foundations), canonicalJson(composition.foundations), `${name} foundations`);
    assert.equal(canonicalJson(built.steps), canonicalJson(composition.steps), `${name} steps`);
  }
});

test("unsupported combinations fail closed, naming what is wrong", () => {
  const fails = (set: Record<string, unknown>, message: RegExp) => assert.throws(() => plan({ variant: "long-house", set }), message);
  fails({ "elevations.front": ["wall-window", "wall-door", "wall-window"] }, /the front wall: wall-window, wall-door, wall-window make 6 m, not the wall's 10 m/);
  fails({ span: 7 }, /the left wall: .* make 6 m, not the wall's 7 m/);
  fails({ length: 11, span: 7 }, /a 7 m span takes the wide roof, which has no half section: its length must be even, not 11 m/);
  fails({ "elevations.front": ["wall-window", "wall-half", "wall-window", "wall", "wall-half", "wall-window"] }, /a house has one wall-door, on its front; this one has none/);
  // The descriptors keep a door off the other walls; the plan checks it again for a request made without them.
  fails({ "elevations.left": ["wall", "wall-door", "wall"] }, /elevations\.left\[1\]: must be one of wall, wall-half, wall-window, wall-hearth/);
  const resolved = resolveOutpostHouse(manifest, { variant: "long-house" });
  assert.throws(() => planOutpostHouse(manifest, { ...resolved, params: { ...resolved.params, "elevations.left": ["wall", "wall-door", "wall"] } }), /a house has one wall-door, on its front; this one has front, left/);
  fails({ "elevations.back": { windows: 2, door: true } }, /only the front has the door, not the back/);
  fails({ roofline: "gable-front", length: 6, "elevations.front": ["wall", "wall-door", "wall"], "elevations.left": ["wall", "wall", "wall"], "elevations.right": ["wall", "wall", "wall"], "elevations.back": ["wall", "wall", "wall"] },
    /the chimney stands against a gable wall: a gable-front house's gables are its front and back, not its right/);
  assert.throws(() => plan({ set: { ...KIT_LAYOUTS.house, "elevations.right": ["wall", "wall-window", "wall"] } }),
    /the chimney would stand before an opening of the right wall \(wall, wall-window, wall\)/);
  fails({ "elevations.left": ["wall", "wall-hearth", "wall-half"] }, /a wall-hearth stands inside the chimney's wall \(right\), once; the left wall has 1/);
  fails({ "elevations.right": ["wall-hearth", "wall", "wall-half"] }, /the wall-hearth stands centred before the chimney on the right wall/);
  fails({ partition: 1 }, /the partition-door spans the 7 m wide house only/);
  fails({ "elevations.back": { windows: 6 } }, /the back wall \(10 m\) cannot hold 6 windows/);
  assert.throws(() => plan({ variant: "hall-house", set: { partition: 1 } }), /the partition stands on a module joint of both eave walls; 1 m is not one/);
  assert.throws(() => plan({ variant: "hall-house", set: { partition: 3 } }), /a partition at 3 m leaves a room under 3 m deep/);
});

test("the layout seed moves only counted walls' windows, each wall on its own stream, and replays exactly", () => {
  const base = plan({ variant: "gable-house" });
  assert.equal(canonicalJson(plan({ variant: "gable-house" })), canonicalJson(base), "the same request plans the same house");
  const seen = new Set<string>();
  for (let seed = 0; seed < 12; seed += 1) {
    const reseeded = plan({ variant: "gable-house", seeds: { layout: seed } });
    assert.deepEqual(reseeded.elevations.front, base.elevations.front, "an explicit wall never moves");
    assert.deepEqual(reseeded.elevations.back, base.elevations.back);
    seen.add(canonicalJson(reseeded.elevations.left));
    for (const side of ["left", "right"] as const) assert.equal(reseeded.elevations[side].filter((m) => m === "wall-window").length, 2, side);
  }
  assert.ok(seen.size > 1, "reseeding reaches another arrangement");
  // A wall's arrangement depends only on its own count: another wall's count never moves it.
  const other = plan({ variant: "gable-house", set: { "elevations.right": { windows: 1 } } });
  assert.deepEqual(other.elevations.left, base.elevations.left);
  // Balanced arrangements come first: 2 windows in a 9 m wall are mirror-symmetric round its half module.
  for (const modules of elevationCandidates(9, 2, false, false)) assert.deepEqual(modules.map((m) => m === "wall-window" ? "o" : m === "wall-half" ? "h" : "w"), [...modules.map((m) => m === "wall-window" ? "o" : m === "wall-half" ? "h" : "w")].reverse());
  // A chimney's wall keeps its middle clear.
  assert.ok(elevationCandidates(6, 1, false, true).every((modules) => modules[1] !== "wall-window"));
});

test("structure and materials are separate: a material edit leaves the plan's request unchanged", () => {
  const base = resolveOutpostHouse(manifest, { variant: "long-house" });
  const recoloured = resolveOutpostHouse(manifest, { variant: "long-house", set: { roof: "shingle", "palette.planks": "#5b6b7a", wear: 0.5 } });
  assert.equal(canonicalJson(planOutpostHouse(manifest, recoloured)), canonicalJson(planOutpostHouse(manifest, base)));
  assert.deepEqual(outpostHouseMaterials(manifest, recoloured), { roof: "shingle", wear: 0.5, palette: { plaster: "#f4eddf", timber: "#8a786b", planks: "#5b6b7a" } });
  assert.throws(() => resolveOutpostHouse(manifest, { variant: "long-house", seeds: { foliage: 1 } as never }), /\$\.request\.seeds\.foliage: is not a seed group/);
  // A bad seed is named by the source that supplied it: the request's, even over a variant (#1108).
  for (const layout of [-1, 0.5, 2147483648]) {
    assert.throws(() => resolveOutpostHouse(manifest, { variant: "long-house", seeds: { layout } }), /: \$\.request\.seeds\.layout: must be an integer seed/);
  }
});

test("each module's box proxies move into the house's frame with its item", () => {
  const house = plan({ variant: "long-house" });
  const proxies = Object.fromEntries(house.parts.map((part) => [part, [{ name: part, tag: "solid", center: [0.5, 1, -0.2], size: [2, 3.6, 0.32] }]]));
  const placed = houseCollisionProxies(house, proxies);
  assert.equal(placed.length, house.items.length);
  const rightWall = house.items.findIndex((item) => item.yawDegrees === 90 && item.key === "outpost.kit.wall");
  const item = house.items[rightWall]!, box = placed[rightWall]!;
  // A quarter turn: +X goes to -Z, -Z to -X, and the box's X and Z sizes swap.
  assert.deepEqual(box.center, [item.translation[0]! - 0.2, 1, item.translation[2]! - 0.5]);
  assert.deepEqual(box.size, [0.32, 3.6, 2]);
  assert.throws(() => houseCollisionProxies(house, {}), /no collision proxies for/);
});

test("the family's operations are typed workflow nodes: plan feeds what reads a plan, nothing else", async () => {
  const templates = createAssetOperationWorkflowNodeTemplates(Object.values(OUTPOST_HOUSE_OPERATIONS));
  assert.deepEqual(templates.map((t) => t.id).sort(), Object.values(OUTPOST_HOUSE_OPERATIONS).map((o) => `asset-operation:${o.id}@${o.version}`).sort());
  const node = (id: string, operation: (typeof OUTPOST_HOUSE_OPERATIONS)[keyof typeof OUTPOST_HOUSE_OPERATIONS]) => {
    const template = createAssetOperationWorkflowNodeTemplate(operation);
    return { id, kind: template.kind, inputs: template.inputs, outputs: template.outputs };
  };
  const document = {
    nodes: [node("plan", OUTPOST_HOUSE_OPERATIONS.plan), node("materials", OUTPOST_HOUSE_OPERATIONS.materials), node("far", OUTPOST_HOUSE_OPERATIONS.farGeometry),
      node("bake", OUTPOST_HOUSE_OPERATIONS.farBake), node("module", OUTPOST_HOUSE_OPERATIONS.module), node("chain", OUTPOST_HOUSE_OPERATIONS.chain)],
    edges: [],
  };
  const connect = (sourceNodeId: string, targetNodeId: string, targetPortId: string) => validateAssetOperationWorkflowConnection(document, { sourceNodeId, sourcePortId: "output", targetNodeId, targetPortId });
  assert.deepEqual(connect("plan", "far", "plan"), { valid: true });
  assert.deepEqual(connect("far", "bake", "far"), { valid: true });
  assert.deepEqual(connect("materials", "bake", "materials"), { valid: true });
  assert.deepEqual(connect("module", "chain", "modules"), { valid: true });
  assert.deepEqual(connect("materials", "far", "plan"), { valid: false, reason: "type-mismatch" });
  assert.deepEqual(connect("plan", "bake", "materials"), { valid: false, reason: "type-mismatch" });
  assert.deepEqual(connect("bake", "bake", "far"), { valid: false, reason: "type-mismatch" });

  // The plan node runs through the workflow executor and gives runAssetOperation's object.
  const root = await mkdtemp(path.join(os.tmpdir(), "outpost-house-workflow-"));
  try {
    const registration = await outpostHousePlanRegistration();
    const resolved = resolveOutpostHouse(manifest, { variant: "gable-house" });
    const params = Object.fromEntries(manifest.parameters.filter((s) => s.component === "plan").map((s) => [s.key, resolved.params[s.key]]));
    const parameters = { version: manifest.version, params, seeds: resolved.seeds } as never;
    const executor = createAssetOperationWorkflowExecutor({ root, registrations: [{ operation: registration.descriptor, execute: registration.execute as never }], onOperationResult: undefined });
    const template = createAssetOperationWorkflowNodeTemplate(OUTPOST_HOUSE_OPERATIONS.plan, { parameters });
    const executed = await executor({ runId: "run-1", node: { id: "plan", label: template.label, kind: template.kind, data: template.data }, inputs: {}, workflowInput: {}, context: {} });
    const run = await runAssetOperation(root, registration, { parameters, inputs: {} });
    const output = executed.outputs.output as { kind: string; sha256: string };
    assert.equal(output.kind, "outpost-house-plan");
    assert.equal(output.sha256, (run.result.outputs.output as { sha256: string }).sha256);
    const stored = JSON.parse((await resolveAssetObject(root, output as never)).toString("utf8"));
    assert.equal(canonicalJson(stored), canonicalJson(plan({ variant: "gable-house" })));
    await assert.rejects(runAssetOperation(root, registration, { parameters: { version: 1, params: { roof: "slate" }, seeds: { layout: 0 } } as never, inputs: {} }), /the plan does not read 'roof'/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the house plan node defaults to its captured manifest and invalidates only on plan-contract edits", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "outpost-plan-contract-"));
  try {
    const registration = await outpostHousePlanRegistration(manifest);
    const invocation = { parameters: { params: {}, seeds: {} } };
    const original = await runAssetOperation(root, registration, invocation);
    const read = async (run: typeof original) => JSON.parse((await resolveAssetObject(root, run.result.outputs.output as never)).toString("utf8"));
    assert.equal((await read(original)).version, manifest.version);
    assert.equal((await read(original)).doorway, "leaf");
    const executor = createAssetOperationWorkflowExecutor({
      root, registrations: [{ operation: registration.descriptor, execute: registration.execute as never }], onOperationResult: undefined,
    });
    const template = createAssetOperationWorkflowNodeTemplate(OUTPOST_HOUSE_OPERATIONS.plan, invocation);
    const executed = await executor({ runId: "defaults-test", node: { id: "plan", label: template.label, kind: template.kind, data: template.data }, inputs: {}, workflowInput: {}, context: {} });
    assert.deepEqual(executed.outputs.output, original.result.outputs.output);
    const schema = registration.descriptor.parameterSchema as { properties: Record<string, unknown>; required: string[] };
    assert.ok(Object.hasOwn(schema.properties, "version"));
    assert.ok(!schema.required.includes("version"));
    await assert.rejects(runAssetOperation(root, registration, { parameters: { ...invocation.parameters, version: manifest.version + 1 } }), /version must match/);

    const changed = validateOutpostHouseManifest(mutate((m) => { m.parameters.find((spec: { key: string }) => spec.key === "doorway").default = "open"; }));
    const revised = await runAssetOperation(root, await outpostHousePlanRegistration(changed), invocation);
    assert.equal(revised.status, "miss");
    assert.notEqual(revised.cacheKey, original.cacheKey);
    assert.equal((await read(revised)).doorway, "open");
    assert.equal((await runAssetOperation(root, registration, invocation)).status, "hit");
    const paint = validateOutpostHouseManifest(mutate((m) => { m.parameters.find((spec: { key: string }) => spec.key === "wear").default = 0.1; }));
    const unchanged = await runAssetOperation(root, await outpostHousePlanRegistration(paint), invocation);
    assert.equal(unchanged.status, "hit");
    assert.equal(unchanged.cacheKey, original.cacheKey);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("every variant is meaningfully different: footprint, roofline and openings, not only paint", () => {
  const plans = Object.keys(manifest.variants).map((id) => plan({ variant: id }));
  const shape = (p: ReturnType<typeof plan>) => canonicalJson({ footprint: p.footprint, roofline: p.roofline, span: p.frame.span, chimney: p.chimney, doorway: p.doorway, elevations: p.elevations });
  assert.equal(new Set(plans.map(shape)).size, plans.length);
  assert.equal(new Set(plans.map((p) => canonicalJson(p.footprint))).size, plans.length, "three footprints");
  assert.deepEqual(new Set(plans.map((p) => p.roofline)), new Set(["eaves-front", "gable-front"]));
  const _unused: OutpostHouseManifest = manifest;
  void _unused;
});

test("house descriptor levels are identified by their assembly metadata, not array order", () => {
  const planRef = createAssetRef({ kind: "outpost-house-plan", mediaType: "application/json", sha256: "a".repeat(64), byteLength: 1 });
  const levels = HOUSE_LEVELS.map((level, index) => createAssetRef({
    kind: "scene", mediaType: "model/gltf-binary", sha256: "bcdef"[index]!.repeat(64), byteLength: 1,
    metadata: { outpostHouseLevel: level, outpostHousePlanSha256: planRef.sha256, outpostHouseMaterialsSha256: "9".repeat(64) },
  }));
  assert.deepEqual(orderHouseLevelRefs(planRef, [...levels].reverse()).map(({ ref }) => ref), levels);
  assert.throws(() => orderHouseLevelRefs(planRef, [levels[0]!, ...levels.slice(0, 4)]), /duplicate level 'lod0'/);
  assert.throws(() => orderHouseLevelRefs(planRef, levels.slice(0, 4)), /missing level 'impostor'/);
  const changed = (metadata: Record<string, string>) => createAssetRef({ ...levels[0]!, metadata: { ...levels[0]!.metadata, ...metadata } });
  assert.throws(() => orderHouseLevelRefs(planRef, [changed({ outpostHouseLevel: "unknown" }), ...levels.slice(1)]), /no valid assembled LOD identity/);
  assert.throws(() => orderHouseLevelRefs(planRef, [changed({ outpostHousePlanSha256: "0".repeat(64) }), ...levels.slice(1)]), /another plan/);
  assert.throws(() => orderHouseLevelRefs(planRef, [changed({ outpostHouseMaterialsSha256: "0".repeat(64) }), ...levels.slice(1)]), /another material set/);
});

test("side porch is a supported lower 2 m projection with an open approach", () => {
  for (const variant of ["long-house", "gable-house", "hall-house"]) {
    const base = plan({ variant });
    const request = { variant, set: { attachment: "side-porch" } };
    const attached = plan(request);
    assert.deepEqual(attached, plan(request));
    assert.deepEqual(attached.steps, base.steps);
    assert.deepEqual(attached.items.filter((item) => !item.attachment), base.items);
    const { porch } = attached;
    assert.ok(porch);
    assert.equal(porch.bounds[2] - porch.bounds[0], 2);
    assert.ok(Math.abs(porch.bounds[3] - porch.bounds[1] - 3.365) < 1e-9);
    assert.ok(porch.bounds[3] < base.footprint.depth / 2);
    const [roof, ...posts] = attached.items.filter((item) => item.attachment === "side-porch");
    assert.equal(roof!.key, "outpost.kit.roof");
    assert.deepEqual(roof!.scale, [1, 0.25, 0.5]);
    // Published narrow roof's eave/ridge heights are 3.6 m and 5.52 m.
    const eave = 3.6 * roof!.scale![1] + roof!.translation[1]!;
    const ridge = 5.52 * roof!.scale![1] + roof!.translation[1]!;
    assert.ok(Math.abs(eave - 3.1) < 1e-9);
    assert.ok(ridge < 3.6 && ridge > 3.5, "ridge meets solid wall below eaves");
    assert.equal(posts.length, 2);
    assert.deepEqual(posts.map((post) => post.translation), porch.supports);
    for (const post of posts) {
      assert.equal(post.translation[1], 0);
      assert.ok(Math.abs(3.6 * post.scale![1] - eave) < 1e-9);
    }
    const pads = attached.foundations.filter((footing) => footing.attachment === "side-porch");
    assert.equal(pads.length, 2);
    for (const pad of pads) {
      assert.equal(pad.module, "foundation-chimney");
      assert.deepEqual(pad.scale, [0.36, 1, 0.52]);
      assert.equal(pad.translation[1], 0);
    }
    assert.equal(attached.footprint.outline!.length, 6);
    assert.equal(porch.side, base.chimney === "right" ? "left" : "right");
    const proxies = Object.fromEntries(attached.parts.map((part) => [part, [{ name: "box", tag: "solid", center: [0, 0, 0], size: [2, 4, 6] }]]));
    const roofIndex = attached.items.indexOf(roof!);
    const projected = houseCollisionProxies(attached, proxies).find((proxy) => proxy.item === roofIndex)!;
    assert.deepEqual(projected.size, [2, 1, 3]);
  }
});

test("recessed doorway shifts the leaf and adds supported return walls, including corner bays", () => {
  for (const variant of ["long-house", "gable-house", "hall-house"]) {
    for (const withPorch of [false, true]) {
      const set = { doorway: "leaf", ...(withPorch ? { attachment: "side-porch" } : {}) };
      const flush = plan({ variant, set });
      const recessed = plan({ variant, set: { ...set, entryProfile: "recessed" } });
      assert.deepEqual(recessed, plan({ variant, set: { ...set, entryProfile: "recessed" } }));
      const entry = recessed.entry!;
      assert.equal(entry.depth, 1);
      assert.equal(entry.threshold[2], entry.facadeZ - 1);
      assert.deepEqual(recessed.steps[0]!.translation, entry.threshold);
      for (const key of ["outpost.kit.wall-door", "outpost.kit.door"]) {
        const before = flush.items.find((item) => item.key === key)!;
        const after = recessed.items.find((item) => item.key === key)!;
        assert.equal(after.translation[2], before.translation[2]! - 1);
      }
      const half = recessed.footprint.width / 2;
      const count = Number(Math.abs(entry.left) < half) + Number(Math.abs(entry.right) < half);
      const returns = recessed.items.filter((item) => item.entry === "recess" && item.key.endsWith("wall-half"));
      assert.equal(returns.length, count);
      for (const wall of returns) {
        const sign = wall.yawDegrees > 0 ? -1 : 1;
        // Published half-wall interior face is 0.04m behind its anchor.
        assert.ok(Math.abs((wall.translation[0]! + sign * .04) - (sign < 0 ? entry.left : entry.right)) < 1e-6);
        assert.ok(Math.abs(wall.translation[2]! - .5 - (entry.threshold[2]! - .04)) < 1e-6);
        assert.ok(Math.abs(wall.translation[2]! + .5 - (entry.facadeZ - .04)) < 1e-6);
      }
      assert.equal(recessed.foundations.filter((item) => item.entry === "recess" && Math.abs(item.translation[2]! - (entry.facadeZ - .54)) < 1e-6).length, count);
      assert.ok(recessed.footprint.outline!.some(([x, z]) => x === entry.left && z === entry.facadeZ - 1));
      const ring = recessed.footprint.enclosedOutline!;
      const twiceArea = ring.reduce((sum, point, index) => {
        const next = ring[(index + 1) % ring.length]!;
        return sum + point[0]! * next[1]! - next[0]! * point[1]!;
      }, 0);
      assert.equal(twiceArea / 2, recessed.footprint.width * recessed.footprint.depth - 2);
      assert.equal(new Set(ring.map((point) => point.join(","))).size, ring.length);
      assert.deepEqual(recessed.items.filter((item) => item.key.includes("roof")), flush.items.filter((item) => item.key.includes("roof")));
    }
  }
  const corner = plan({ set: { entryProfile: "recessed", "elevations.front": ["wall-door", "wall", "wall", "wall"] } });
  assert.equal(corner.entry!.left, -corner.footprint.width / 2);
  assert.equal(corner.footprint.enclosedOutline!.length, 6);
  assert.equal(corner.items.filter((item) => item.entry === "recess" && item.key.endsWith("wall-half")).length, 1);
});

test("recess preserves distant footings and rejects side openings or partitions at the inset", () => {
  const front = ["wall-door", "wall", "wall", "wall"];
  const solidSide = ["wall-window", "wall", "wall"];
  const set = { "elevations.front": front, "elevations.left": solidSide, chimney: "right" };
  const flush = plan({ set });
  const inset = plan({ set: { ...set, entryProfile: "recessed" } });
  for (const footing of flush.foundations) {
    if (footing.translation[2] === inset.entry!.facadeZ && footing.yawDegrees === 0
        && footing.translation[0]! - 1 >= inset.entry!.right) {
      assert.ok(inset.foundations.some((actual) => canonicalJson(actual) === canonicalJson(footing)));
    }
  }
  assert.throws(() => plan({ set: { ...set, entryProfile: "recessed", "elevations.left": ["wall", "wall", "wall-window"] } }), /side window or hearth/);
  assert.throws(() => plan({ variant: "hall-house", set: { entryProfile: "recessed", partition: 1,
    "elevations.front": ["wall", "wall", "wall-door", "wall", "wall"],
    "elevations.back": ["wall", "wall", "wall", "wall", "wall"] } }), /partition intersects/);
  for (let seed = 0; seed < 30; seed++) {
    const item = plan({ seeds: { layout: seed }, set: { entryProfile: "recessed" } });
    assert.ok(item.entry!.left > -item.footprint.width / 2 && item.entry!.right < item.footprint.width / 2);
  }
});

test("corner recess outlines trace the house and optional porch without spurs", () => {
  for (const doorIndex of [0, 3]) for (const chimney of ["left", "right"]) for (const attachment of ["none", "side-porch"]) {
    const front = ["wall", "wall", "wall", "wall"];
    front[doorIndex] = "wall-door";
    const result = plan({ set: { entryProfile: "recessed", attachment, chimney,
      "elevations.front": front, "elevations.left": ["wall", "wall", "wall"], "elevations.right": ["wall", "wall", "wall"] } });
    const ring = result.footprint.outline!;
    let twiceArea = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!, c = ring[(i + 2) % ring.length]!;
      twiceArea += a[0]! * b[1]! - b[0]! * a[1]!;
      assert.notEqual((b[0]! - a[0]!) * (c[1]! - b[1]!) - (b[1]! - a[1]!) * (c[0]! - b[0]!), 0);
    }
    const porchArea = result.porch ? 2 * 3.365 : 0;
    assert.ok(Math.abs(twiceArea / 2 - (result.footprint.width * result.footprint.depth - 2 + porchArea)) < 1e-8);
    assert.equal(new Set(ring.map((point) => point.join(","))).size, ring.length);
  }
});

test("plank panels fit the interior and cut out the recessed entry", () => {
  for (const variant of ["long-house", "gable-house", "hall-house"]) for (const entryProfile of ["flush", "recessed"]) {
    const base = { variant, set: { entryProfile, partition: null } };
    assert.equal(plan(base).floor, undefined);
    const built = plan({ ...base, set: { ...base.set, flooring: "planks" } });
    const floor = built.floor!;
    assert.equal(floor.top, 0.02);
    assert.equal(floor.wallInset, 0.32);
    assert.equal(floor.grain, "+X");
    let area = 0;
    for (const tile of floor.tiles) {
      assert.equal(tile.translation[1], 0);
      assert.ok(tile.scale[0] > 0 && tile.scale[0] <= 1 && tile.scale[2] > 0 && tile.scale[2] <= 1);
      area += tile.scale[0] * tile.scale[2];
    }
    let twiceArea = 0;
    floor.outline.forEach((point, index) => {
      const next = floor.outline[(index + 1) % floor.outline.length]!;
      twiceArea += point[0]! * next[1]! - next[0]! * point[1]!;
    });
    assert.ok(Math.abs(area - twiceArea / 2) < 1e-5);
  }
});

test("plank outline has no retraced edges for either corner entry", () => {
  for (const index of [0, 3]) {
    const front = ["wall", "wall", "wall", "wall"];
    front[index] = "wall-door";
    const floor = plan({ set: { entryProfile: "recessed", flooring: "planks", chimney: "right",
      "elevations.front": front, "elevations.left": ["wall", "wall", "wall"], "elevations.right": ["wall", "wall", "wall"] } }).floor!;
    const ring = floor.outline;
    assert.equal(new Set(ring.map((point) => point.join(","))).size, ring.length);
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!, c = ring[(i + 2) % ring.length]!;
      assert.notEqual((b[0]! - a[0]!) * (c[1]! - b[1]!) - (b[1]! - a[1]!) * (c[0]! - b[0]!), 0);
    }
  }
});
