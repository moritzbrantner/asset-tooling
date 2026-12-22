// The field path tile family (#143, docs/field-path-tiles.md): the typed manifest and its fail-closed validation;
// ports, roles and quarter turns against a hand-written table; the reference evaluator over every directed pair; the
// pixels of every directed pair against an independent world-space renderer (paths between cell centres, not pieces)
// and the seam measured on the bytes; structure that turns with a piece while the furrows and light stay fixed to the
// world; the same pattern at two raster scales; the atlas's extrusion, padding and logical identities through a repack;
// and the components: an edit to the dead ends reruns only the four end tiles, a repack only the atlas, a reversed
// build in a fresh store gives the same objects.
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { test } from "bun:test";
import { resolveAssetObject, runAssetOperation, storeAssetObject } from "../src/asset-store.ts";
import { canonicalJson } from "../src/canonical.ts";
import { stagesWith } from "../src/component-builds.ts";
import {
  FIELD_PATH_CODES, FIELD_PATH_EDGES, FIELD_PATH_OPERATIONS, assembleFieldPathTiles, buildFieldPath, canConnectFieldPaths, evaluateFieldPathLayout,
  fieldPathAppearance, fieldPathParameters, fieldPathPorts, fieldPathRegistrations, fieldPathRole, fieldPathStages, fieldPathTileArguments, fieldPathTilePixels, findFieldPathTile,
  readFieldPathConnection, renderFieldPathLayout, resolveFieldPath, turnFieldPath, validateFieldPathManifest, type FieldPathRequest,
} from "../src/field-path-tiles.ts";
import { parseRgba8Image, type Rgba8Image } from "../src/image-rgba8.ts";
import { createAssetRef } from "../src/operations.ts";
import { parseSpriteAtlasManifest } from "../src/sprite-atlas-operations.ts";
import { createAssetOperationWorkflowExecutor, createAssetOperationWorkflowNodeTemplate, createAssetOperationWorkflowNodeTemplates } from "../src/workflow-operations.js";

const manifestValue = JSON.parse(await readFile(new URL("../assets/recipes/field-path-tiles.json", import.meta.url), "utf8"));
const manifest = validateFieldPathManifest(manifestValue);
const mutate = (change: (copy: any) => void) => { const copy = structuredClone(manifestValue); change(copy); return copy; };
const rejects = (change: (copy: any) => void, pattern: RegExp) => assert.throws(() => validateFieldPathManifest(mutate(change)), pattern);
const resolve = (request: FieldPathRequest) => resolveFieldPath(manifest, request);

/** By hand: the role of every code (north, east, south, west) and its clockwise quarter turn. */
const ROLES: Record<string, string> = {
  "0000": "field", "1000": "end", "0100": "end", "0010": "end", "0001": "end", "1010": "straight", "0101": "straight",
  "1100": "bend", "0110": "bend", "0011": "bend", "1001": "bend", "1110": "tee", "0111": "tee", "1011": "tee", "1101": "tee", "1111": "cross",
};
const TURN: Record<string, string> = {
  "0000": "0000", "1000": "0100", "0100": "0010", "0010": "0001", "0001": "1000", "1010": "0101", "0101": "1010",
  "1100": "0110", "0110": "0011", "0011": "1001", "1001": "1100", "1110": "0111", "0111": "1011", "1011": "1101", "1101": "1110", "1111": "1111",
};
/** Which bit of a code faces each neighbour: the neighbour to the east sees our east bit with its west bit. */
const FACING: Record<string, [number, number, number, number]> = { north: [0, -1, 0, 2], east: [1, 0, 1, 3], south: [0, 1, 2, 0], west: [-1, 0, 3, 1] };

function pixel(image: Rgba8Image, x: number, y: number) { const at = (y * image.width + x) * 4; return [image.pixels[at]!, image.pixels[at + 1]!, image.pixels[at + 2]!]; }
function rotateClockwise(image: Rgba8Image): Rgba8Image {
  const { width: n } = image, out = Buffer.alloc(image.pixels.length);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) out.set(image.pixels.subarray((y * n + x) * 4, (y * n + x) * 4 + 4), (x * n + (n - 1 - y)) * 4);
  return { width: n, height: n, pixels: out };
}

test("the manifest declares every parameter with its owner, the seed groups, variants and previews", async () => {
  const listing = fieldPathParameters(manifest);
  assert.equal(listing.schema, "field-path-parameters-v1");
  assert.deepEqual(listing.parameters.filter((s) => s.component === "ends").map((s) => s.key), ["end.turn"]);
  assert.deepEqual(listing.seedGroups.map((g) => g.id).sort(), ["edge", "ground"]);
  assert.deepEqual(Object.keys(listing.variants).sort(), ["farm-track", "meadow-path"]);
  assert.deepEqual(listing.pieces.map((p) => [p.code, p.role]), FIELD_PATH_CODES.map((code) => [code, ROLES[code]]));
  for (const spec of listing.parameters) assert.ok(spec.help.length > 20, spec.key);
  const schema = JSON.parse(await readFile(new URL("../schemas/field-path-tiles-recipe-v1.schema.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.keys(manifestValue).sort(), [...schema.required].sort());
  assert.deepEqual(Object.keys(schema.properties).sort(), [...schema.required].sort());
  assert.deepEqual(schema.$defs.component.enum, ["tiles", "ends"]);
});

test("a request's bad seed is named by the request's path, not its variant's (#1108)", () => {
  assert.throws(() => resolve({ variant: "farm-track", seeds: { ground: -1 } }), /: \$\.request\.seeds\.ground: must be an integer seed/);
});

test("an invalid manifest fails with the offending path before anything runs", () => {
  rejects((m) => { m.version = 0; }, /\$\.version: must be a positive integer/);
  rejects((m) => { m.variants["farm-track"].params.size = 200; }, /\$\.variants\.farm-track\.params\.size: 200 is above the maximum 128/);
  rejects((m) => { m.variants["farm-track"].params["path.width"] = 0.425; }, /path\.width: 0\.425 is not on the 0\.01 step/);
  rejects((m) => { m.variants["farm-track"].params.light = "west"; }, /light: must be one of north-west, north-east, south-east, south-west/);
  rejects((m) => { m.variants["farm-track"].params["end.turn"] = 0.38; m.variants["farm-track"].params["path.wobble"] = 0.08; }, /\$\.variants\.farm-track: the path reaches 0\.49 of a tile/);
  rejects((m) => { m.variants["farm-track"].seeds.ground = 1.5; }, /\$\.variants\.farm-track\.seeds\.ground: must be an integer seed/);
  rejects((m) => { m.variants["farm-track"].seeds.furrows = 1; }, /seeds\.furrows: is not a seed group/);
  rejects((m) => { m.previews.lanes.rows[1][5] = "0000"; }, /\$\.previews\.lanes\.rows: do not connect: .*"edge":"east","neighbor":\[5,1\],"ours":"1","theirs":"0"/);
  rejects((m) => { m.previews.lanes.rows[1][5] = "0101"; }, /"openEdges":\[\{"cell":\[5,1\],"edge":"east"\}\]/);
  rejects((m) => { m.previews.lanes.rows[2].pop(); }, /rows are equally long lists of codes/);
  rejects((m) => { m.previews.lanes.rows[0][0] = "0002"; }, /four bits in north, east, south, west order/);
});

test("ports, roles and quarter turns follow the hand-written table; turns compose and mirroring is refused", () => {
  for (const code of FIELD_PATH_CODES) {
    assert.equal(fieldPathRole(code), ROLES[code], code);
    assert.equal(turnFieldPath(code, { quarterTurns: 1, mirror: false }), TURN[code], code);
    assert.deepEqual(fieldPathPorts(code), FIELD_PATH_EDGES.filter((_, i) => code[i] === "1"));
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) {
      const twice = turnFieldPath(turnFieldPath(code, { quarterTurns: a, mirror: false }), { quarterTurns: b, mirror: false });
      assert.equal(twice, turnFieldPath(code, { quarterTurns: (a + b) % 4, mirror: false }));
    }
    assert.equal(ROLES[turnFieldPath(code, { quarterTurns: 3, mirror: false })], ROLES[code]);
    assert.throws(() => turnFieldPath(code, { quarterTurns: 0, mirror: true }), /cannot be mirrored/);
  }
  assert.throws(() => turnFieldPath("0101", { quarterTurns: 4, mirror: false }), /quarterTurns must be 0\.\.3/);
});

test("the evaluator agrees with the bits over every directed pair, at negative cells too", () => {
  let cases = 0;
  for (const a of FIELD_PATH_CODES) for (const b of FIELD_PATH_CODES) for (const [edge, [dx, dy, ours, theirs]] of Object.entries(FACING)) {
    const rows = dx === 1 ? [[a, b]] : dx === -1 ? [[b, a]] : dy === 1 ? [[a], [b]] : [[b], [a]];
    const report = evaluateFieldPathLayout(rows);
    const agree = a[ours] === b[theirs];
    assert.equal(report.mismatches.length, agree ? 0 : 2, `${a} ${edge} ${b}`);
    assert.equal(report.connections, agree && a[ours] === "1" ? 1 : 0);
    cases++;
  }
  assert.equal(cases, 16 * 16 * 4);
});

test("every directed pair's pixels match the world renderer where the ports agree, and break at the seam where not", () => {
  const appearance = fieldPathAppearance(resolve({ variant: "farm-track", set: { size: 32 } }));
  const turn = resolve({ variant: "farm-track" }).params["end.turn"] as number;
  const tiles = new Map(FIELD_PATH_CODES.map((code) => [code, fieldPathTilePixels({ appearance, code, turn: ROLES[code] === "end" ? turn : 0 })]));
  const size = appearance.size;
  const seams = { agree: [] as number[], disagree: [] as number[] };
  let compared = 0;
  for (const a of FIELD_PATH_CODES) for (const b of FIELD_PATH_CODES) for (const [edge, [dx, dy, ours, theirs]] of Object.entries(FACING)) {
    const rows = dx === 1 ? [[a, b]] : dx === -1 ? [[b, a]] : dy === 1 ? [[a], [b]] : [[b], [a]];
    const assembled = assembleFieldPathTiles(tiles, rows);
    // The seam on the bytes: the mean difference between the two pixel lines either side of the shared edge.
    const vertical = rows[0]!.length === 2;
    let seam = 0;
    for (let k = 0; k < size; k++) {
      const left = vertical ? pixel(assembled, size - 1, k) : pixel(assembled, k, size - 1), right = vertical ? pixel(assembled, size, k) : pixel(assembled, k, size);
      seam += Math.abs(left[0]! - right[0]!) + Math.abs(left[1]! - right[1]!) + Math.abs(left[2]! - right[2]!);
    }
    const agree = a[ours] === b[theirs];
    (agree ? seams.agree : seams.disagree).push(seam / size);
    if (!agree) continue;
    // An independent drawing of the same two cells, placed at negative cells: paths between cell centres, not pieces.
    const world = renderFieldPathLayout(appearance, rows, { turn, origin: [-11, -6] });
    let max = 0;
    for (let i = 0; i < world.pixels.length; i++) max = Math.max(max, Math.abs(world.pixels[i]! - assembled.pixels[i]!));
    assert.ok(max <= 1, `${a} ${edge} ${b}: ${max}`);
    compared++;
  }
  assert.equal(compared, 16 * 8 * 4);
  // Every agreeing seam is smoother than every disagreeing one: the path's edge across a seam is the break.
  assert.ok(Math.max(...seams.agree) < Math.min(...seams.disagree), `${Math.max(...seams.agree)} vs ${Math.min(...seams.disagree)}`);
});

test("a turned piece is drawn again: its path turns with it, its furrows and light stay with the world", () => {
  // Black field, white path, no furrows, ruts or wobble: the binary path is the structure alone.
  const plain = fieldPathAppearance(resolve({ variant: "farm-track", set: { size: 48, "field.rows": 0, "path.ruts": 0, "path.wobble": 0,
    "palette.field": "#000000", "palette.furrow": "#000000", "palette.path": "#ffffff", "palette.rut": "#ffffff" } }));
  const binary = (image: Rgba8Image) => Array.from({ length: image.width * image.height }, (_, i) => image.pixels[i * 4]! > 127);
  for (const code of FIELD_PATH_CODES) {
    const turned = turnFieldPath(code, { quarterTurns: 1, mirror: false });
    const drawn = binary(fieldPathTilePixels({ appearance: plain, code: turned, turn: 0 }));
    const rotated = binary(rotateClockwise(fieldPathTilePixels({ appearance: plain, code, turn: 0 })));
    const differ = drawn.filter((v, i) => v !== rotated[i]).length;
    assert.ok(differ <= drawn.length * 0.01, `${code}: ${differ} pixels`);
  }
  // With furrows and light, the field away from both paths is the same bytes in a piece and its turn, and not in the
  // piece's rotated pixels: the furrows run north-south in every tile.
  const appearance = fieldPathAppearance(resolve({ variant: "farm-track" }));
  const end = fieldPathTilePixels({ appearance, code: "1000", turn: 0 }), turnedEnd = fieldPathTilePixels({ appearance, code: "0100", turn: 0 });
  const rotatedEnd = rotateClockwise(end);
  const corner = [2, 3];
  assert.deepEqual(pixel(turnedEnd, corner[0]!, corner[1]!), pixel(end, corner[0]!, corner[1]!));
  let same = 0, rotatedSame = 0, field = 0;
  for (let y = 0; y < end.height; y++) for (let x = 0; x < end.width; x++) {
    // Away from both paths (the north arm and the east arm), by more than their reach.
    const u = (x + 0.5) / end.width, v = (y + 0.5) / end.height;
    if ((Math.abs(u - 0.5) < 0.3 && v < 0.8) || (Math.abs(v - 0.5) < 0.3 && u > 0.2)) continue;
    field++;
    if (canonicalJson(pixel(end, x, y)) === canonicalJson(pixel(turnedEnd, x, y))) same++;
    if (canonicalJson(pixel(rotatedEnd, x, y)) === canonicalJson(pixel(turnedEnd, x, y))) rotatedSame++;
  }
  assert.ok(same === field && rotatedSame / field < 0.2, `same ${same / field}, rotated ${rotatedSame / field}`);
});

test("the pattern's scale is the tile's: the family at 32 px is the family at 64 px, averaged down", () => {
  const at = (size: number) => fieldPathTilePixels(fieldPathTileArguments(resolve({ variant: "farm-track", set: { size } }), "0111"));
  const small = at(32), large = at(64);
  let total = 0;
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) for (let c = 0; c < 3; c++) {
    let sum = 0;
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) sum += large.pixels[((2 * y + dy!) * 64 + 2 * x + dx!) * 4 + c]!;
    total += Math.abs(sum / 4 - small.pixels[(y * 32 + x) * 4 + c]!);
  }
  assert.ok(total / (32 * 32 * 3) < 4, `mean ${total / (32 * 32 * 3)}`);
});

test("selected tiles find, connect and refuse by their own connection, never by the atlas", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "field-path-find-"));
  try {
    const build = await buildFieldPath(root, manifest, { variant: "meadow-path", set: { size: 24 } });
    const refs = FIELD_PATH_CODES.map((code) => build.outputs[`tile.${code}`]!);
    assert.equal(readFieldPathConnection(findFieldPathTile(refs, "0110")).id, "path.0110");
    assert.equal(canConnectFieldPaths(findFieldPathTile(refs, "0110"), findFieldPathTile(refs, "0101"), "east"), true);
    assert.equal(canConnectFieldPaths(findFieldPathTile(refs, "0110"), findFieldPathTile(refs, "1010"), "east"), false);
    assert.throws(() => findFieldPathTile(refs.filter((r) => readFieldPathConnection(r).code !== "1011"), "1011"), /has no piece 'path\.1011'/);
    assert.throws(() => findFieldPathTile([refs[3]!, refs[3]!], "0011"), /duplicate field-path piece 'path\.0011'/);
    const other = await buildFieldPath(root, manifest, { variant: "farm-track", set: { size: 24 }, select: ["0101", "0110", "1010", "0000", "1000", "0001", "0100", "1111", "0111", "1001", "0010"] });
    assert.throws(() => findFieldPathTile([refs[0]!, other.outputs["tile.0101"]!], "0000"), /mixes appearances or sizes/);
    assert.equal(canConnectFieldPaths(refs[5]!, other.outputs["tile.0101"]!, "east"), false);
    const forged = createAssetRef({ ...refs[6]!, metadata: { ...refs[6]!.metadata, connection: { ...(refs[6]!.metadata.connection as object), ports: { north: "path", east: "path", south: "path", west: "path" } } } });
    assert.throws(() => readFieldPathConnection(forged), /invalid ports/);
    const store = await storeAssetObject(root, { bytes: Buffer.from("x"), kind: "image", mediaType: "application/octet-stream" });
    assert.throws(() => readFieldPathConnection(store.asset), /original RGBA8 tile ref/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the composition operation rejects invalid connections even outside the manifest", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "field-path-composition-"));
  try {
    const registrations = await fieldPathRegistrations();
    const tile = async (variant: string, code: string) => {
      const parameters = fieldPathTileArguments(resolve({ variant, set: { size: 24 } }), code);
      const run = await runAssetOperation(root, registrations.tile, { parameters: parameters as never });
      return createAssetRef(run.result.outputs.output);
    };
    const [left, right, field, other] = await Promise.all([
      tile("farm-track", "0100"), tile("farm-track", "0001"),
      tile("farm-track", "0000"), tile("meadow-path", "0001"),
    ]);
    const compose = (rows: string[][], tiles: typeof left[]) => runAssetOperation(root, registrations.composition, { parameters: { rows }, inputs: { tiles } });
    const good = await compose([["0100", "0001"]], [left, right]);
    assert.deepEqual(good.result.observations.evaluation, { connections: 1, mismatches: [], openEdges: [] });
    assert.equal((await compose([["0100", "0001"]], [left, right])).status, "hit");
    await assert.rejects(compose([["0100", "0001"]], [left, other]), /mixes appearances or sizes/);
    await assert.rejects(compose([["0100", "0001"]], [left, right, right]), /duplicate field-path piece/);
    await assert.rejects(compose([["0100", "0000"]], [left, field]), /mismatched neighbouring ports/);
    await assert.rejects(compose([["0100", "0001"], ["0000"]], [left, right, field]), /equally long/);
    await assert.rejects(compose([["0100", "0001"]], [left]), /not selected/);
    // A standalone layout may be a chunk of a larger world: report, but do not forbid, boundary ports.
    assert.deepEqual((await compose([["0100"]], [left])).result.observations.evaluation, {
      connections: 0, mismatches: [], openEdges: [{ cell: [0, 0], edge: "east" }],
    });

    const executor = createAssetOperationWorkflowExecutor({
      root, registrations: [{ operation: registrations.composition.descriptor, execute: registrations.composition.execute as never }], onOperationResult: undefined,
    });
    const template = createAssetOperationWorkflowNodeTemplate(FIELD_PATH_OPERATIONS.composition, { parameters: { rows: [["0100", "0001"]] } });
    const execute = (tiles: typeof left[]) => executor({
      runId: "composition-test", node: { id: "composition", label: template.label, kind: template.kind, data: template.data },
      inputs: { tiles }, workflowInput: {}, context: {},
    });
    assert.deepEqual((await execute([left, right])).outputs.output, good.result.outputs.output);
    await assert.rejects(execute([left, other]), /mixes appearances or sizes/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("components: the dead ends' edit reruns four tiles, a repack only the atlas, and every order gives the same objects", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "field-path-components-"));
  const fresh = await mkdtemp(path.join(os.tmpdir(), "field-path-fresh-"));
  try {
    const request = { variant: "farm-track", set: { size: 32 } } as const;
    const cold = await buildFieldPath(root, manifest, request);
    assert.equal(cold.totals.executed, 18);
    const ends = await buildFieldPath(root, manifest, { ...request, set: { ...request.set, "end.turn": 0.25 } });
    assert.deepEqual(stagesWith(ends, "executed"), ["tile.0001", "tile.0010", "tile.0100", "tile.1000", "atlas", "preview.lanes"]);
    assert.equal(stagesWith(ends, "reused").length, 12);
    for (const code of FIELD_PATH_CODES.filter((c) => ROLES[c] !== "end")) assert.equal(ends.outputs[`tile.${code}`]!.sha256, cold.outputs[`tile.${code}`]!.sha256);
    // A repack (three columns) and a smaller selection run only the atlas: every tile, its pixels and its connection stay.
    const repacked = await buildFieldPath(root, manifest, { ...request, columns: 3 });
    assert.deepEqual(stagesWith(repacked, "executed"), ["atlas"]);
    const subset = ["0000", "0001", "0100", "0101", "0110", "0111", "1000", "1001", "1010", "1111"];
    const selected = await buildFieldPath(root, manifest, { ...request, select: [...subset].reverse(), columns: 3 });
    assert.deepEqual(stagesWith(selected, "executed"), ["atlas"]);
    for (const build of [repacked, selected]) {
      const atlas = parseSpriteAtlasManifest(await resolveAssetObject(root, build.outputs.atlas!));
      for (const sprite of atlas.sprites) {
        assert.deepEqual(sprite.source, cold.outputs[`tile.${readFieldPathConnection(sprite.source).code}`]);
        assert.equal(sprite.id, readFieldPathConnection(sprite.source).id);
        assert.deepEqual(sprite.pivot, { x: 0, y: 0 });
        assert.deepEqual(sprite.trimOffset, { x: 0, y: 0 });
      }
      assert.equal(atlas.sprites.length, build === selected ? subset.length : 16);
    }
    // The extrusion repeats each tile's edge pixels and the padding stays transparent: bilinear sampling at a tile's
    // border never reads a neighbour.
    const atlas = parseSpriteAtlasManifest(await resolveAssetObject(root, repacked.outputs.atlas!));
    const sheet = parseRgba8Image(await resolveAssetObject(root, atlas.image));
    for (const sprite of atlas.sprites) {
      const tile = parseRgba8Image(await resolveAssetObject(root, sprite.source));
      const { x, y, width, height } = sprite.rect;
      for (let k = -1; k <= width; k++) for (const [ax, ay, tx, ty] of [[x + k, y - 1, k, 0], [x + k, y + height, k, height - 1], [x - 1, y + k, 0, k], [x + width, y + k, width - 1, k]] as const) {
        if (k < -1 || k > Math.max(width, height)) continue;
        const clampX = Math.max(0, Math.min(width - 1, tx)), clampY = Math.max(0, Math.min(height - 1, ty));
        assert.deepEqual([...pixel(sheet, ax, ay), sheet.pixels[(ay * sheet.width + ax) * 4 + 3]], [...pixel(tile, clampX, clampY), 255], `${sprite.id} extrusion`);
      }
      assert.equal(sheet.pixels[((y - 2) * sheet.width + x) * 4 + 3], 0, `${sprite.id} padding`);
    }
    // Cold in a fresh store, the tiles in reverse order: the same objects as the cached build.
    const reversed = await buildFieldPath(fresh, manifest, { ...request, order: "reversed" });
    assert.equal(reversed.totals.reused, 0);
    assert.deepEqual(Object.fromEntries(Object.entries(reversed.outputs).map(([id, ref]) => [id, ref.sha256])), Object.fromEntries(Object.entries(cold.outputs).map(([id, ref]) => [id, ref.sha256])));
    const undo = await buildFieldPath(root, manifest, request);
    assert.equal(undo.totals.executed, 0);
    assert.equal(undo.totals.bytesWritten, 0);
    // The preview is the assembled selected tiles, and they agree with the world renderer.
    const preview = parseRgba8Image(await resolveAssetObject(root, cold.outputs["preview.lanes"]!));
    const world = renderFieldPathLayout(fieldPathAppearance(resolve(request)), manifest.previews.lanes!.rows, { turn: resolve(request).params["end.turn"] as number });
    let max = 0;
    for (let i = 0; i < world.pixels.length; i++) max = Math.max(max, Math.abs(world.pixels[i]! - preview.pixels[i]!));
    assert.ok(max <= 1, `preview ${max}`);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(fresh, { recursive: true, force: true });
  }
});

test("stage parameters: what an edit reaches, and the operations are workflow nodes", async () => {
  const params = async (request: Parameters<typeof fieldPathStages>[1]) => Object.fromEntries((await fieldPathStages(manifest, request)).map((s) => [s.id, canonicalJson(s.parameters)]));
  const base = await params({ variant: "farm-track" });
  const changed = (other: Record<string, string>) => Object.keys(other).filter((id) => other[id] !== base[id]);
  assert.deepEqual(changed(await params({ variant: "farm-track", set: { "end.turn": 0.2 } })), ["tile.0001", "tile.0010", "tile.0100", "tile.1000"]);
  assert.equal(changed(await params({ variant: "farm-track", set: { "palette.rut": "#000000" } })).length, 16);
  assert.deepEqual(changed(await params({ variant: "farm-track", columns: 5 })), ["atlas"]);
  assert.throws(() => resolve({ variant: "farm-track", set: { "end.turn": 0.38, "path.wobble": 0.05 } }), /the path reaches 0\.46 of a tile/);
  await assert.rejects(fieldPathStages(manifest, { variant: "farm-track", select: ["0000"] }), /preview lanes needs path\.0110, which is not selected/);
  const templates = createAssetOperationWorkflowNodeTemplates(Object.values(FIELD_PATH_OPERATIONS));
  assert.deepEqual(templates.map((t) => t.id).sort(), ["asset-operation:recipe.field-path.composition@1", "asset-operation:recipe.field-path.tile@1"]);
});
