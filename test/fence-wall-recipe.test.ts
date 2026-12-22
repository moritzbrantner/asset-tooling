// The fence and wall family's data and pure steps (#143, docs/fence-wall-kit.md), with no Blender: the typed manifest
// and its fail-closed validation, quarter turns against an independently authored port table, the reference
// evaluator over every piece, turn and neighbour (same and other profile), the port profile and its identity, the
// component stages' parameters (what an edit reaches), the collision proxies, and the family's operations as typed
// workflow nodes. test/blender/recipes/fence-wall.test.ts builds the pieces and checks their geometry at every joint.
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { test } from "bun:test";
import { resolveAssetObject, runAssetOperation, storeAssetObject } from "../src/asset-store.ts";
import { canonicalJson } from "../src/canonical.ts";
import {
  FENCE_WALL_DIRECTIONS, FENCE_WALL_OPERATIONS, FENCE_WALL_PIECES, evaluateFenceWallLayout, fenceWallAnchor, fenceWallConnection, fenceWallParameters,
  fenceWallPieceArguments, fenceWallPortPoints, fenceWallPorts, fenceWallProfile, fenceWallProxies, resolveFenceWall, turnDirection, turnPoint,
  validateFenceWallManifest, type FenceWallDirection, type FenceWallPiece, type FenceWallRequest,
} from "../src/fence-wall-recipe.ts";
import {
  createAssetOperationWorkflowExecutor, createAssetOperationWorkflowNodeTemplate, createAssetOperationWorkflowNodeTemplates, validateAssetOperationWorkflowConnection,
} from "../src/workflow-operations.js";
import { checkPieceAgainstConnection, fenceWallStages, fenceWallTypeScriptRegistrations } from "../scripts/fence-wall-components.ts";

const manifestValue = JSON.parse(await readFile(new URL("../assets/recipes/fence-wall.json", import.meta.url), "utf8"));
const manifest = validateFenceWallManifest(manifestValue);
const mutate = (change: (copy: any) => void) => { const copy = structuredClone(manifestValue); change(copy); return copy; };
const rejects = (change: (copy: any) => void, pattern: RegExp) => assert.throws(() => validateFenceWallManifest(mutate(change)), pattern);
const resolve = (request: FenceWallRequest) => resolveFenceWall(manifest, request);

/** Ports per piece and quarter turn, written out by hand (counter-clockwise from above: east turns to north). */
const E = "east", N = "north", W = "west", S = "south";
const PORT_TABLE: Record<FenceWallPiece, string[][]> = {
  end: [[E], [N], [W], [S]],
  straight: [[E, W], [N, S], [E, W], [N, S]],
  corner: [[E, N], [N, W], [W, S], [E, S]],
  tee: [[E, N, W], [N, W, S], [E, W, S], [E, N, S]],
  cross: [[E, N, W, S], [E, N, W, S], [E, N, W, S], [E, N, W, S]],
};
/** The neighbour cell in each direction (x east, z south) and the direction back. */
const STEP: Record<string, [number, number]> = { east: [1, 0], north: [0, -1], west: [-1, 0], south: [0, 1] };
const BACK: Record<string, string> = { east: W, west: E, north: S, south: N };

test("the manifest declares every parameter with its owner and styles, the seed group, the variants and previews", () => {
  const listing = fenceWallParameters(manifest);
  assert.equal(listing.schema, "fence-wall-parameters-v1");
  const owners = Object.fromEntries(listing.parameters.map((spec) => [spec.key, spec.component]));
  assert.deepEqual(Object.keys(owners).filter((key) => owners[key] === "ends"), ["end.width"]);
  assert.deepEqual(Object.keys(owners).filter((key) => owners[key] === "straights"), ["straight.post"]);
  assert.deepEqual(Object.keys(owners).filter((key) => owners[key] === "junctions"), ["junction.width"]);
  assert.deepEqual(Object.keys(owners).filter((key) => owners[key] === "materials").sort(), ["palette.stone", "palette.wood", "weathering"]);
  assert.deepEqual(listing.seedGroups.map((group) => [group.id, group.components, group.styles]), [["stones", ["shared"], ["stone-wall"]]]);
  assert.deepEqual(Object.keys(listing.variants).sort(), ["paddock-fence", "rail-fence", "stone-wall"]);
  assert.deepEqual(Object.keys(listing.previews).sort(), ["run", "yard"]);
  assert.deepEqual(listing.pieces.map((p) => p.piece), [...FENCE_WALL_PIECES]);
  for (const spec of listing.parameters) assert.ok(spec.help.length > 20 && spec.label.length > 2, spec.key);
});

test("the manifest's shape follows its published schema", async () => {
  const schema = JSON.parse(await readFile(new URL("../schemas/fence-wall-recipe-v1.schema.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.keys(manifestValue).sort(), [...schema.required].sort());
  assert.deepEqual(Object.keys(schema.properties).sort(), [...schema.required].sort());
  assert.deepEqual(schema.$defs.parameter.properties.kind.enum, ["number", "choice", "colour"]);
  assert.deepEqual(schema.$defs.component.enum, ["shared", "ends", "straights", "junctions", "materials"]);
  for (const spec of manifestValue.parameters) assert.ok(schema.$defs.parameter.properties.kind.enum.includes(spec.kind), spec.key);
});

test("a request's bad seed is named by the request's path, not its variant's (#1108)", () => {
  assert.throws(() => resolve({ variant: "stone-wall", seeds: { stones: -1 } }), /: \$\.request\.seeds\.stones: must be an integer seed/);
});

test("an invalid manifest fails with the offending path before anything runs", () => {
  rejects((m) => { m.schema = "fence-wall-recipe-v2"; }, /\$\.schema: must be fence-wall-recipe-v1/);
  rejects((m) => { m.extra = 1; }, /\$\.extra: is not a known field/);
  rejects((m) => { m.variants["rail-fence"].params.cell = 2.5; }, /\$\.variants\.rail-fence\.params\.cell: 2\.5 is not on the 1 step from 1/);
  rejects((m) => { m.variants["rail-fence"].params.height = 2.5; }, /\$\.variants\.rail-fence\.params\.height: 2\.5 is above the maximum 2/);
  rejects((m) => { m.variants["rail-fence"].params.gate = true; }, /\$\.variants\.rail-fence\.params\.gate: is not a parameter of the family/);
  rejects((m) => { m.variants["stone-wall"].params.rails = 2; }, /\$\.variants\.stone-wall\.params\.rails: is not read by the stone-wall style/);
  rejects((m) => { m.variants["rail-fence"].params["palette.wood"] = "#ABCDEF"; }, /palette\.wood: must be a #rrggbb sRGB colour/);
  rejects((m) => { m.variants["stone-wall"].seeds.stones = -1; }, /\$\.variants\.stone-wall\.seeds\.stones: must be an integer seed/);
  rejects((m) => { m.variants["rail-fence"].seeds = { stones: 3 }; }, /\$\.variants\.rail-fence\.seeds\.stones: is not read by the rail-fence style/);
  rejects((m) => { m.variants["stone-wall"].params["coping.width"] = 0.3; }, /\$\.variants\.stone-wall: the coping must be at least as wide as the wall's top/);
  rejects((m) => { m.variants["rail-fence"].params.cell = 1; m.variants["rail-fence"].params["post.width"] = 0.3; m.variants["rail-fence"].params["end.width"] = 2; }, /the widest post and its cap \(0\.7 m\) must fit half the 1 m cell/);
  rejects((m) => { m.variants["rail-fence"].params["rail.depth"] = 0.2; }, /a rail must not be deeper than the post/);
  rejects((m) => { m.variants["stone-wall"].params.cell = 1; m.variants["stone-wall"].params["coping.stones"] = 12; m.variants["stone-wall"].params["wall.base"] = 0.3; m.variants["stone-wall"].params["wall.top"] = 0.3; m.variants["stone-wall"].params["coping.width"] = 0.3; }, /cope stones must be at least 8 cm long/);
  rejects((m) => { m.parameters = m.parameters.filter((p: any) => p.key !== "end.width"); }, /\$\.parameters: must declare 'end\.width'/);
  rejects((m) => { m.parameters[1].component = "gates"; }, /\$\.parameters\[1\]\.component: must be one of shared, ends, straights, junctions, materials/);
  rejects((m) => { m.parameters[1].styles = ["hedge"]; }, /\$\.parameters\[1\]\.styles: must list styles of rail-fence, stone-wall/);
  // Preview layouts are evaluated: a mismatched port, an open end, a doubled cell, a fractional cell or a bad turn fail.
  rejects((m) => { m.previews.run.placements[2].turns = 0; }, /\$\.previews\.run\.placements: do not connect: .*"reason":"no-port"/);
  rejects((m) => { m.previews.run.placements.pop(); }, /\$\.previews\.run\.placements: do not connect: .*"openEnds":\[\{"direction":"east","id":"g"\}\]/);
  rejects((m) => { m.previews.run.placements[1].cell = [0, 0]; }, /cell 0,0 is occupied twice/);
  rejects((m) => { m.previews.run.placements[1].cell = [0.5, 0]; }, /a cell is two integers/);
  rejects((m) => { m.previews.run.placements[1].turns = 4; }, /turns must be 0\.\.3/);
  rejects((m) => { m.previews.run.placements[1].id = "a"; }, /duplicate fence-wall placement id 'a'/);
  rejects((m) => { m.previews.run.placements[1].piece = "gate"; }, /unknown fence-wall piece 'gate'/);
});

test("quarter turns follow the hand-written port table, compose, and turn anchors with their ports", () => {
  for (const piece of FENCE_WALL_PIECES) {
    for (let turns = 0; turns < 4; turns++) {
      assert.deepEqual(fenceWallPorts(piece, turns), PORT_TABLE[piece][turns], `${piece} turned ${turns}`);
      for (let more = 0; more < 4; more++) {
        const twice = fenceWallPorts(piece, turns).map((d) => turnDirection(d, more)).sort((a, b) => FENCE_WALL_DIRECTIONS.indexOf(a) - FENCE_WALL_DIRECTIONS.indexOf(b));
        assert.deepEqual(twice, fenceWallPorts(piece, (turns + more) % 4), `${piece}: ${turns} then ${more} turns`);
      }
    }
  }
  for (const direction of FENCE_WALL_DIRECTIONS) {
    for (let turns = 0; turns < 4; turns++) {
      for (const cell of [1, 2, 3]) assert.deepEqual(turnPoint(fenceWallAnchor(direction, cell), turns), fenceWallAnchor(turnDirection(direction, turns), cell));
      assert.equal(turnDirection(turnDirection(direction, turns), (4 - turns) % 4), direction);
    }
  }
  assert.throws(() => fenceWallPorts("corner", 4), /turns must be 0\.\.3/);
  assert.throws(() => fenceWallPorts("corner", -1), /turns must be 0\.\.3/);
  assert.throws(() => fenceWallPorts("corner", 1.5), /turns must be 0\.\.3/);
  assert.throws(() => fenceWallPorts("gate" as FenceWallPiece, 0), /unknown fence-wall piece/);
});

test("mirroring is never needed: every piece's mirror image is one of its own quarter turns", () => {
  const mirror: Record<string, string> = { east: W, west: E, north: N, south: S };
  for (const piece of FENCE_WALL_PIECES) {
    for (let turns = 0; turns < 4; turns++) {
      const mirrored = PORT_TABLE[piece][turns]!.map((d) => mirror[d]!).sort((a, b) => FENCE_WALL_DIRECTIONS.indexOf(a as FenceWallDirection) - FENCE_WALL_DIRECTIONS.indexOf(b as FenceWallDirection));
      assert.ok(PORT_TABLE[piece].some((ports) => canonicalJson(ports) === canonicalJson(mirrored)), `${piece} turned ${turns}, mirrored`);
    }
  }
  const connection = fenceWallConnection(resolve({ variant: "rail-fence" }));
  assert.equal(connection.mirroring.supported, false);
});

test("the reference evaluator agrees with the port table over every piece, turn, neighbour and profile", () => {
  let cases = 0;
  for (const a of FENCE_WALL_PIECES) for (let ta = 0; ta < 4; ta++) for (const direction of FENCE_WALL_DIRECTIONS) {
    // A port facing an empty cell is an open end; nothing else is reported.
    const alone = evaluateFenceWallLayout([{ id: "a", piece: a, cell: [0, 0], turns: ta, profile: "p" }]);
    assert.deepEqual(alone.openEnds.map((o) => o.direction), PORT_TABLE[a][ta]);
    for (const b of FENCE_WALL_PIECES) for (let tb = 0; tb < 4; tb++) for (const sameProfile of [true, false]) {
      // Negative cells too: the grid has no origin of its own.
      const cell: [number, number] = [-7 + STEP[direction]![0], 3 + STEP[direction]![1]];
      const report = evaluateFenceWallLayout([
        { id: "a", piece: a, cell: [-7, 3], turns: ta, profile: "rail-fence.1" },
        { id: "b", piece: b, cell, turns: tb, profile: sameProfile ? "rail-fence.1" : "stone-wall.2" },
      ]);
      const aFaces = PORT_TABLE[a][ta]!.includes(direction), bFaces = PORT_TABLE[b][tb]!.includes(BACK[direction]!);
      const linked = aFaces && bFaces && sameProfile;
      assert.equal(report.connections.length, linked ? 1 : 0, `${a}${ta} ${direction} ${b}${tb} ${sameProfile}`);
      if (linked) assert.deepEqual(report.connections[0], { from: "a", to: "b", direction });
      const expectedMismatches = [
        ...(aFaces && !bFaces ? [{ id: "a", direction, neighbor: "b", reason: "no-port" }] : []),
        ...(aFaces && bFaces && !sameProfile ? [{ id: "a", direction, neighbor: "b", reason: "profile" }] : []),
        ...(bFaces && !aFaces ? [{ id: "b", direction: BACK[direction], neighbor: "a", reason: "no-port" }] : []),
        ...(aFaces && bFaces && !sameProfile ? [{ id: "b", direction: BACK[direction], neighbor: "a", reason: "profile" }] : []),
      ];
      assert.deepEqual(report.mismatches, expectedMismatches, `${a}${ta} ${direction} ${b}${tb} ${sameProfile}`);
      const open = [...PORT_TABLE[a][ta]!.filter((d) => d !== direction).map((d) => ({ id: "a", direction: d })),
        ...PORT_TABLE[b][tb]!.filter((d) => d !== BACK[direction]).map((d) => ({ id: "b", direction: d }))];
      assert.deepEqual(report.openEnds, open);
      cases++;
    }
  }
  assert.equal(cases, 5 * 4 * 4 * 5 * 4 * 2);
  assert.throws(() => evaluateFenceWallLayout([{ id: "a", piece: "end", cell: [0, 0], turns: 0, profile: "" }]), /a profile id is required/);
  assert.throws(() => evaluateFenceWallLayout([{ id: "A", piece: "end", cell: [0, 0], turns: 0, profile: "p" }]), /invalid or duplicate/);
});

test("each style's port profile is symmetric, names its points, and only the profile's own parameters change it", () => {
  const fence = resolve({ variant: "rail-fence" }), wall = resolve({ variant: "stone-wall" });
  for (const resolved of [fence, wall, resolve({ variant: "paddock-fence" })]) {
    const profile = fenceWallProfile(resolved);
    const key = (p: number[]) => p.join(",");
    assert.deepEqual(new Set(profile.points.map((p) => key([-p[0]! + 0, p[1]!]))), new Set(profile.points.map(key)), `${resolved.style} is symmetric across`);
    // A port's points lie on its plane and turn with it.
    for (const direction of FENCE_WALL_DIRECTIONS) {
      const cell = resolved.params.cell as number;
      const points = fenceWallPortPoints(profile, direction, cell);
      const [dx, dz] = STEP[direction]!;
      for (const p of points) assert.ok(Math.abs(p[0] * dx + p[2] * dz - cell / 2) < 1e-9, `${direction} on its plane`);
      for (let turns = 0; turns < 4; turns++) {
        const turned = new Set(points.map((p) => key(turnPoint(p, turns))));
        assert.deepEqual(turned, new Set(fenceWallPortPoints(profile, turnDirection(direction, turns), cell).map(key)));
      }
    }
  }
  // Two rails: six points each (both edges and the top and bottom faces' centre line); the wall: body, coping, centre line.
  assert.equal(fenceWallProfile(fence).points.length, 12);
  assert.deepEqual(fenceWallProfile(wall).points, [[-0.3, -0.1], [0.3, -0.1], [-0.25, 0.8], [-0.21, 0.8], [0, 0.8], [0.21, 0.8], [0.25, 0.8], [-0.25, 1], [0, 1], [0.25, 1]]);
  assert.notEqual(fenceWallProfile(fence).id, fenceWallProfile(resolve({ variant: "paddock-fence" })).id);
  assert.ok(fenceWallProfile(fence).id.startsWith("rail-fence.") && fenceWallProfile(wall).id.startsWith("stone-wall."));
  // What a piece, the caps or the material change keeps the profile, so every logical connection survives the edit.
  const id = (request: FenceWallRequest) => fenceWallProfile(resolve(request)).id;
  for (const set of [{ "end.width": 1.5 }, { "junction.width": 1.3 }, { "straight.post": "none" }, { cap: "flat" }, { weathering: 0.9 }, { "palette.wood": "#808080" }]) {
    assert.equal(id({ variant: "rail-fence", set }), fenceWallProfile(fence).id, canonicalJson(set as never));
  }
  assert.equal(id({ variant: "stone-wall", seeds: { stones: 99 } }), fenceWallProfile(wall).id);
  for (const set of [{ rails: 3 }, { "rail.height": 0.12 }, { height: 1.2 }, { cell: 3 }]) assert.notEqual(id({ variant: "rail-fence", set }), fenceWallProfile(fence).id);
});

test("an edit to one kind of piece reaches only that piece's stage; a material edit reaches only the material", async () => {
  const params = async (request: FenceWallRequest & { variant: string; order?: "reversed" }) =>
    Object.fromEntries((await fenceWallStages(request, manifest)).map((stage) => [stage.id, canonicalJson(stage.parameters)]));
  const ids = (await fenceWallStages({ variant: "stone-wall" }, manifest)).map((stage) => stage.id);
  assert.deepEqual(ids, [
    "piece.end", "piece.straight", "piece.corner", "piece.tee", "piece.cross", "materials", "connection",
    "assembly.end", "assembly.straight", "assembly.corner", "assembly.tee", "assembly.cross", "preview.run", "preview.yard", "descriptor",
  ]);
  const changed = (a: Record<string, string>, b: Record<string, string>) => Object.keys(a).filter((id) => a[id] !== b[id]);
  for (const variant of ["rail-fence", "stone-wall"]) {
    const base = await params({ variant });
    const width = manifest.variants[variant]!.params["end.width"] as number;
    assert.deepEqual(changed(base, await params({ variant, set: { "end.width": width + 0.1 } })), ["piece.end", "descriptor"]);
    assert.deepEqual(changed(base, await params({ variant, set: { "straight.post": manifest.variants[variant]!.params["straight.post"] === "post" ? "none" : "post" } })), ["piece.straight", "descriptor"]);
    assert.deepEqual(changed(base, await params({ variant, set: { "junction.width": 1.3 } })), ["piece.corner", "piece.tee", "piece.cross", "descriptor"]);
    assert.deepEqual(changed(base, await params({ variant, set: { weathering: 0.8 } })), ["materials"]);
    // A reversed build lists the same stages with the same parameters.
    const reversed = await params({ variant, order: "reversed" });
    assert.deepEqual(Object.keys(reversed).sort(), Object.keys(base).sort());
    for (const id of Object.keys(base)) assert.equal(reversed[id], base[id], id);
  }
  // A reseed reaches every stone wall piece (each its own sub-seed), never the material or the connection description.
  const base = await params({ variant: "stone-wall" });
  assert.deepEqual(changed(base, await params({ variant: "stone-wall", seeds: { stones: 8 } })), FENCE_WALL_PIECES.map((p) => `piece.${p}`));
  const seeds = FENCE_WALL_PIECES.map((piece) => (fenceWallPieceArguments(manifest, resolve({ variant: "stone-wall" }), piece) as { seed: number }).seed);
  assert.equal(new Set(seeds).size, 5);
  // The shared values reach every piece and the connection.
  assert.deepEqual(changed(base, await params({ variant: "stone-wall", set: { "coping.height": 0.24 } })), [...FENCE_WALL_PIECES.map((p) => `piece.${p}`), "connection", "descriptor"]);
});

test("collision proxies stay in the cell and reach every port", () => {
  for (const variant of Object.keys(manifest.variants)) {
    const resolved = resolve({ variant });
    const half = (resolved.params.cell as number) / 2;
    for (const piece of FENCE_WALL_PIECES) {
      const boxes = fenceWallProxies(resolved, piece);
      for (const box of boxes) for (const axis of [0, 2]) assert.ok(Math.abs(box.center[axis]!) + box.size[axis]! / 2 <= half + 1e-9, `${variant} ${piece} ${box.name}`);
      for (const direction of PORT_TABLE[piece][0]!) {
        const [dx, dz] = STEP[direction]!;
        assert.ok(boxes.some((box) => Math.abs((dx ? box.center[0] + (dx * box.size[0]) / 2 : box.center[2] + (dz * box.size[2]) / 2) - (dx || dz) * half) < 1e-9), `${variant} ${piece} reaches ${direction}`);
      }
    }
  }
});

test("a piece whose port points leave the profile fails the connection check", () => {
  const connection = fenceWallConnection(resolve({ variant: "stone-wall" }));
  const ports = (piece: FenceWallPiece) => Object.fromEntries(PORT_TABLE[piece][0]!.map((d) => [d, fenceWallPortPoints(connection.profile, d as FenceWallDirection, 2)]));
  for (const piece of FENCE_WALL_PIECES) assert.deepEqual(checkPieceAgainstConnection(connection, piece, ports(piece)), []);
  const short = ports("tee");
  short.west = short.west!.slice(1);
  assert.match(checkPieceAgainstConnection(connection, "tee", short).join(), /tee's west port has 9 points on its plane, not the profile's 10/);
  const moved = ports("end");
  moved.east = moved.east!.map(([x, y, z]) => [x, y === 1 ? 1.004 : y, z] as [number, number, number]);
  assert.match(checkPieceAgainstConnection(connection, "end", moved).join(), /end's east port/);
  // Within the tolerance (1 mm) a point still meets its neighbour's.
  const nudged = ports("end");
  nudged.east = nudged.east!.map(([x, y, z]) => [x, y + 0.0002, z] as [number, number, number]);
  assert.deepEqual(checkPieceAgainstConnection(connection, "end", nudged), []);
  assert.match(checkPieceAgainstConnection(connection, "end", { ...ports("end"), south: [[0, 1, 1]] }).join(), /end has geometry on its south edge, where it has no port/);
});

test("the family's operations are typed workflow nodes, and the connection check runs through the workflow executor", async () => {
  const templates = createAssetOperationWorkflowNodeTemplates(Object.values(FENCE_WALL_OPERATIONS));
  assert.deepEqual(templates.map((t) => t.id).sort(), Object.values(FENCE_WALL_OPERATIONS).map((o) => `asset-operation:${o.id}@${o.version}`).sort());
  const node = (id: string, operation: (typeof FENCE_WALL_OPERATIONS)[keyof typeof FENCE_WALL_OPERATIONS]) => {
    const template = createAssetOperationWorkflowNodeTemplate(operation);
    return { id, kind: template.kind, inputs: template.inputs, outputs: template.outputs };
  };
  const document = {
    nodes: [node("piece", FENCE_WALL_OPERATIONS.piece), node("materials", FENCE_WALL_OPERATIONS.materials), node("connection", FENCE_WALL_OPERATIONS.connection),
      node("assembly", FENCE_WALL_OPERATIONS.assembly), node("descriptor", FENCE_WALL_OPERATIONS.descriptor)],
    edges: [],
  };
  const connect = (sourceNodeId: string, targetNodeId: string, targetPortId: string) => validateAssetOperationWorkflowConnection(document, { sourceNodeId, sourcePortId: "output", targetNodeId, targetPortId });
  assert.deepEqual(connect("piece", "connection", "pieces"), { valid: true });
  assert.deepEqual(connect("piece", "assembly", "pieces"), { valid: true });
  assert.deepEqual(connect("materials", "assembly", "materials"), { valid: true });
  assert.deepEqual(connect("assembly", "descriptor", "assemblies"), { valid: true });
  assert.deepEqual(connect("connection", "descriptor", "connection"), { valid: true });
  assert.deepEqual(connect("materials", "assembly", "pieces"), { valid: false, reason: "type-mismatch" });
  assert.deepEqual(connect("piece", "descriptor", "connection"), { valid: false, reason: "type-mismatch" });

  const root = await mkdtemp(path.join(os.tmpdir(), "fence-wall-workflow-"));
  try {
    const { connection: registration } = await fenceWallTypeScriptRegistrations();
    const resolved = resolve({ variant: "rail-fence" });
    const connection = fenceWallConnection(resolved);
    // Pieces as the Blender component records them: their port points in their metadata.
    const piece = async (name: FenceWallPiece, nudge = 0) => (await storeAssetObject(root, {
      bytes: Buffer.from(`piece ${name} ${nudge}`), kind: "fence-wall-piece", mediaType: "model/gltf-binary",
      metadata: { piece: name, style: "rail-fence", ports: Object.fromEntries(PORT_TABLE[name][0]!.map((d) => [d, fenceWallPortPoints(connection.profile, d as FenceWallDirection, 2).map(([x, y, z]) => [x, y + nudge, z])])) },
    })).asset;
    const pieces = await Promise.all(FENCE_WALL_PIECES.map((p) => piece(p)));
    const parameters = { connection } as never;
    const executor = createAssetOperationWorkflowExecutor({ root, registrations: [{ operation: registration.descriptor, execute: registration.execute as never }], onOperationResult: undefined });
    const template = createAssetOperationWorkflowNodeTemplate(FENCE_WALL_OPERATIONS.connection, { parameters });
    const executed = await executor({ runId: "run-1", node: { id: "connection", label: template.label, kind: template.kind, data: template.data }, inputs: { pieces }, workflowInput: {}, context: {} });
    const run = await runAssetOperation(root, registration, { parameters, inputs: { pieces } });
    const output = executed.outputs.output as { kind: string; sha256: string };
    assert.equal(output.kind, "fence-wall-connection");
    assert.equal(output.sha256, (run.result.outputs.output as { sha256: string }).sha256);
    assert.equal(canonicalJson(JSON.parse((await resolveAssetObject(root, output as never)).toString("utf8"))), canonicalJson(connection as never));
    await assert.rejects(runAssetOperation(root, registration, { parameters, inputs: { pieces: [await piece("tee", 0.01)] } }), /tee's east port has 12 points on its plane/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the assembly operation rejects incompatible pieces and invalid placements before reading their geometry", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "fence-wall-assembly-"));
  try {
    const { assembly: registration } = await fenceWallTypeScriptRegistrations();
    const resolved = resolve({ variant: "rail-fence" });
    const connection = fenceWallConnection(resolved);
    const piece = async (name: FenceWallPiece, options: { offset?: number; style?: string } = {}) => (await storeAssetObject(root, {
      bytes: Buffer.from(`piece ${name} ${options.offset ?? 0} ${options.style ?? "rail-fence"}`),
      kind: "fence-wall-piece", mediaType: "model/gltf-binary",
      metadata: { piece: name, style: options.style ?? "rail-fence", ports: Object.fromEntries(PORT_TABLE[name][0]!.map((d) =>
        [d, fenceWallPortPoints(connection.profile, d as FenceWallDirection, 2).map(([x, y, z]) => [x, y + (options.offset ?? 0), z])])) },
    })).asset;
    const [end, straight, wrongHeight, wrongStyle] = await Promise.all([
      piece("end"), piece("straight"), piece("straight", { offset: 0.1 }), piece("straight", { style: "stone-wall" }),
    ]);
    const materials = (await storeAssetObject(root, {
      bytes: Buffer.from("material library"), kind: "fence-wall-material-library", mediaType: "model/gltf-binary", metadata: { style: "rail-fence" },
    })).asset;
    const a = { id: "a", piece: "end", cell: [0, 0], turns: 0 };
    const b = { id: "b", piece: "straight", cell: [1, 0], turns: 0 };
    const parameters = { key: "test", cell: 2, placements: [a, b] };
    const run = (pieces: typeof end[], params = parameters) => runAssetOperation(root, registration, {
      parameters: params, inputs: { pieces, materials },
    });
    await assert.rejects(run([end, end]), /duplicate piece/);
    await assert.rejects(run([end, wrongStyle]), /different style/);
    await assert.rejects(run([end, wrongHeight]), /incompatible profile/);
    await assert.rejects(run([end, straight], { ...parameters, cell: 3 }), /wrong cell/);
    await assert.rejects(run([end, straight], { ...parameters, placements: [a, { ...b, cell: [0, 0] }] }), /occupied twice/);
    await assert.rejects(run([end], { ...parameters, placements: [a, { ...b, piece: "end" }] }), /mismatched neighbouring ports/);
    await assert.rejects(run([end]), /needs the straight piece/);

    const executor = createAssetOperationWorkflowExecutor({
      root, registrations: [{ operation: registration.descriptor, execute: registration.execute as never }], onOperationResult: undefined,
    });
    const template = createAssetOperationWorkflowNodeTemplate(FENCE_WALL_OPERATIONS.assembly, { parameters });
    await assert.rejects(executor({
      runId: "assembly-test", node: { id: "assembly", label: template.label, kind: template.kind, data: template.data },
      inputs: { pieces: [end, wrongHeight], materials }, workflowInput: {}, context: {},
    }), /incompatible profile/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
