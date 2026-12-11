// The Geometry Nodes producer's host-side contract (asset-tooling#1101, docs/geometry-nodes.md), without Blender:
// request validation, values checked against a group's interface, unsupported sockets rejected by name, the cache key
// (every identity component moves it), and the sidecar's parser against its published JSON schema. The Blender runs
// are test/blender/recipes/geometry-nodes.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  geometryNodesCacheKey, geometryNodesIdentity, normalizeGeometryNodeValues, parseGeometryNodesRequest, parseGeometrySidecar,
  serializeGeometrySidecar, type GeometryNodeGroup, type GeometryNodeSocket, type GeometryNodesIdentity, type GeometrySidecar,
} from "../src/geometry-nodes.ts";
import { validateJsonSchema } from "./json-schema-subset.ts";

const schema = async (name: string) => JSON.parse(await readFile(new URL(`../schemas/${name}`, import.meta.url), "utf8"));

function socket(name: string, type: string, extra: Partial<GeometryNodeSocket> = {}): GeometryNodeSocket {
  return { name, identifier: `Socket_${name}`, type, description: `${name}.`, default: null, min: null, max: null, subtype: null, supported: true, ...extra };
}

/** The interface Blender reports for the library's Curve to Mesh (test/blender/recipes/geometry-nodes.test.ts checks it). */
const curveToMesh: GeometryNodeGroup = {
  name: "Curve to Mesh",
  description: "Sweep a profile.",
  inputs: [
    socket("Curve", "GEOMETRY"),
    socket("Radius", "FLOAT", { default: 0.1, min: 0.001, max: 100, subtype: "DISTANCE" }),
    socket("Resolution", "INT", { default: 8, min: 3, max: 256 }),
    socket("Fill Caps", "BOOLEAN", { default: false }),
    socket("Offset", "VECTOR", { default: [0, 0, 0], min: -10, max: 10 }),
    socket("Tint", "RGBA", { default: [1, 1, 1, 1] }),
    socket("Label", "STRING", { default: "" }),
  ],
  outputs: [socket("Mesh", "GEOMETRY")],
  supported: true,
  diagnostics: [],
};

test("a request's shape is checked before Blender runs", () => {
  const request = { schemaVersion: 1, group: "Curve to Mesh", values: { Radius: 0.2 }, geometry: { Curve: { glb: "a.glb", sidecar: "a.geometry.json" } }, blenderVersion: "5.3.0" };
  assert.deepEqual(parseGeometryNodesRequest(request), request);
  assert.deepEqual(parseGeometryNodesRequest({ schemaVersion: 1, group: "x", geometry: { A: null } }), { schemaVersion: 1, group: "x", geometry: { A: null } });
  const rejects = (value: unknown, pattern: RegExp) => assert.throws(() => parseGeometryNodesRequest(value), pattern);
  rejects(null, /request must be an object/);
  rejects({ schemaVersion: 2, group: "x" }, /schemaVersion must be 1/);
  rejects({ schemaVersion: 1 }, /request.group is required/);
  rejects({ schemaVersion: 1, group: "" }, /request.group must be a non-empty string/);
  rejects({ schemaVersion: 1, group: "x", seed: 1 }, /unknown field 'seed'/);
  rejects({ schemaVersion: 1, group: "x", values: { Radius: { value: 1 } } }, /values\['Radius'\] must be a finite number/);
  rejects({ schemaVersion: 1, group: "x", values: { Radius: Number.NaN } }, /values\['Radius'\]/);
  rejects({ schemaVersion: 1, group: "x", values: { Offset: [1, "2"] } }, /values\['Offset'\]/);
  rejects({ schemaVersion: 1, group: "x", geometry: { Curve: "a.glb" } }, /geometry\['Curve'\] must be an object/);
  rejects({ schemaVersion: 1, group: "x", geometry: { Curve: { sidecar: "a.json" } } }, /geometry\['Curve'\].glb is required/);
  rejects({ schemaVersion: 1, group: "x", geometry: { Curve: { glb: "a.glb", blend: "a.blend" } } }, /unknown field 'blend'/);
  rejects({ schemaVersion: 1, group: "x", blenderVersion: "5.3" }, /exact MAJOR.MINOR.PATCH/);
});

test("the request parser and its published schema accept and reject the same requests", async () => {
  const requestSchema = await schema("geometry-nodes-request-v1.schema.json");
  const valid = [
    { schemaVersion: 1, group: "Boolean Cut" },
    { schemaVersion: 1, group: "Curve to Mesh", values: { Radius: 0.2, "Fill Caps": true, Offset: [0, 1, 0], Label: "a" }, geometry: { Curve: { glb: "c.glb", sidecar: "c.json" }, Other: null }, blenderVersion: "5.3.0" },
  ];
  const invalid = [
    { schemaVersion: 2, group: "x" }, { schemaVersion: 1 }, { schemaVersion: 1, group: "x", extra: 1 },
    { schemaVersion: 1, group: "x", geometry: { A: { sidecar: "s" } } }, { schemaVersion: 1, group: "x", geometry: { A: { glb: "a", blend: "b" } } },
    { schemaVersion: 1, group: "x", values: { A: { nested: 1 } } }, { schemaVersion: 1, group: "x", blenderVersion: "latest" },
  ];
  for (const request of valid) {
    assert.deepEqual(validateJsonSchema(requestSchema, request), [], JSON.stringify(request));
    assert.doesNotThrow(() => parseGeometryNodesRequest(request));
  }
  for (const request of invalid) {
    assert.notDeepEqual(validateJsonSchema(requestSchema, request), [], `the schema accepts ${JSON.stringify(request)}`);
    assert.throws(() => parseGeometryNodesRequest(request), Error, `the parser accepts ${JSON.stringify(request)}`);
  }
});

test("values are checked against the group's interface, with every default filled", () => {
  const request = (values: Record<string, unknown>, geometry: Record<string, unknown> = {}) =>
    parseGeometryNodesRequest({ schemaVersion: 1, group: "Curve to Mesh", values, geometry });
  assert.deepEqual(normalizeGeometryNodeValues(curveToMesh, request({ Radius: 0.25 }, { Curve: { glb: "c.glb" } })), {
    values: { Radius: 0.25, Resolution: 8, "Fill Caps": false, Offset: [0, 0, 0], Tint: [1, 1, 1, 1], Label: "" },
    geometry: ["Curve"],
  });
  const rejects = (values: Record<string, unknown>, pattern: RegExp, geometry: Record<string, unknown> = {}) =>
    assert.throws(() => normalizeGeometryNodeValues(curveToMesh, request(values, geometry)), pattern);
  rejects({ Radius: 0 }, /Curve to Mesh: input 'Radius' is 0, outside 0.001..100/);
  rejects({ Radius: 101 }, /input 'Radius' is 101, outside/);
  rejects({ Resolution: 2 }, /input 'Resolution' is 2, outside 3..256/);
  rejects({ Resolution: 8.5 }, /input 'Resolution' must be an integer/);
  rejects({ "Fill Caps": 1 }, /input 'Fill Caps' must be true or false/);
  rejects({ Offset: [0, 0] }, /input 'Offset' must be 3 finite numbers/);
  rejects({ Offset: [0, 11, 0] }, /input 'Offset' is 11, outside -10..10/);
  rejects({ Tint: [1, 1, 1] }, /input 'Tint' must be 4 finite numbers/);
  rejects({ Label: 3 }, /input 'Label' must be a string/);
  rejects({ Radius: "wide" }, /input 'Radius' must be a finite number/);
  rejects({ Thickness: 1 }, /Curve to Mesh: has no input socket named 'Thickness'/);
  rejects({ Curve: 1 }, /input 'Curve' is geometry; pass it under geometry/);
  rejects({}, /input 'Radius' is FLOAT, not geometry/, { Radius: { glb: "r.glb" } });
  rejects({}, /has no input socket named 'Profile'/, { Profile: { glb: "p.glb" } });
});

test("a group with an unsupported socket is rejected with a diagnostic naming the socket, never run without it", () => {
  const request = parseGeometryNodesRequest({ schemaVersion: 1, group: "Paint" });
  // What the runner lists for a group with a material input: unsupported, with its diagnostic.
  const listed: GeometryNodeGroup = {
    name: "Paint", description: "", supported: false, diagnostics: ["Paint: input socket 'Finish' has unsupported type MATERIAL"],
    inputs: [socket("Mesh", "GEOMETRY"), socket("Finish", "MATERIAL", { supported: false })], outputs: [socket("Mesh", "GEOMETRY")],
  };
  assert.throws(() => normalizeGeometryNodeValues(listed, request), /the group 'Paint' cannot run: Paint: input socket 'Finish' has unsupported type MATERIAL/);
  // Even a listing that claims support is checked socket by socket, so an unsupported socket is never dropped.
  for (const [inputs, outputs, name, type] of [
    [[socket("Mesh", "GEOMETRY"), socket("Finish", "MATERIAL")], [socket("Mesh", "GEOMETRY")], "Finish", "MATERIAL"],
    [[socket("Mesh", "GEOMETRY"), socket("Turn", "ROTATION")], [socket("Mesh", "GEOMETRY")], "Turn", "ROTATION"],
    [[socket("Mesh", "GEOMETRY")], [socket("Mesh", "GEOMETRY"), socket("Area", "FLOAT", { supported: false })], "Area", "FLOAT"],
  ] as const) {
    const group: GeometryNodeGroup = { name: "Paint", description: "", supported: true, diagnostics: [], inputs: [...inputs], outputs: [...outputs] };
    assert.throws(() => normalizeGeometryNodeValues(group, request), new RegExp(`socket '${name}' has unsupported type ${type}`));
  }
});

const digest = (character: string) => character.repeat(64);
const baseIdentity: Omit<GeometryNodesIdentity, "schema"> = {
  library: { id: "asset-tooling.geometry-nodes", version: 1, sha256: digest("a") },
  runner: { sha256: digest("b") },
  interchange: { sha256: digest("c") },
  group: "Curve to Mesh",
  values: { Radius: 0.1, Resolution: 8, "Fill Caps": false },
  geometry: { Curve: { glb: { sha256: digest("d"), byteLength: 100 }, sidecar: { sha256: digest("e"), byteLength: 50 } } },
  blenderVersion: "5.3.0",
};

test("the cache key changes with every identity component and only with them", () => {
  const key = (identity: Omit<GeometryNodesIdentity, "schema">) => geometryNodesCacheKey(geometryNodesIdentity(identity));
  const base = key(baseIdentity);
  assert.match(base, /^[0-9a-f]{64}$/);
  assert.equal(key(structuredClone(baseIdentity)), base, "the same identity has the same key");
  // Key order does not matter: the identity is hashed as canonical JSON.
  assert.equal(key({ ...baseIdentity, values: { "Fill Caps": false, Resolution: 8, Radius: 0.1 } }), base);
  const curve = baseIdentity.geometry.Curve!;
  const variants: Record<string, Omit<GeometryNodesIdentity, "schema">> = {
    "library digest": { ...baseIdentity, library: { ...baseIdentity.library, sha256: digest("f") } },
    "library version": { ...baseIdentity, library: { ...baseIdentity.library, version: 2 } },
    "runner digest": { ...baseIdentity, runner: { sha256: digest("f") } },
    "interchange digest": { ...baseIdentity, interchange: { sha256: digest("f") } },
    "group name": { ...baseIdentity, group: "Boolean Cut" },
    "a value": { ...baseIdentity, values: { ...baseIdentity.values, Radius: 0.2 } },
    "a boolean value": { ...baseIdentity, values: { ...baseIdentity.values, "Fill Caps": true } },
    "input GLB digest": { ...baseIdentity, geometry: { Curve: { ...curve, glb: { sha256: digest("f"), byteLength: 100 } } } },
    "input GLB length": { ...baseIdentity, geometry: { Curve: { ...curve, glb: { sha256: digest("d"), byteLength: 101 } } } },
    "input sidecar digest": { ...baseIdentity, geometry: { Curve: { ...curve, sidecar: { sha256: digest("f"), byteLength: 50 } } } },
    "no input sidecar": { ...baseIdentity, geometry: { Curve: { ...curve, sidecar: null } } },
    "no input geometry": { ...baseIdentity, geometry: { Curve: null } },
    "Blender version": { ...baseIdentity, blenderVersion: "5.3.1" },
  };
  const keys = new Map<string, string>([[base, "base"]]);
  for (const [component, identity] of Object.entries(variants)) {
    const changed = key(identity);
    assert.notEqual(changed, base, `${component} must change the key`);
    assert.ok(!keys.has(changed), `${component} collides with ${keys.get(changed)}`);
    keys.set(changed, component);
  }
  assert.throws(() => key({ ...baseIdentity, blenderVersion: "5.3" }), /exact MAJOR.MINOR.PATCH/);
  assert.throws(() => key({ ...baseIdentity, library: { ...baseIdentity.library, sha256: "abc" } }), /must be SHA-256/);
});

/** A sidecar with every part: a mesh and instances summarised, a point cloud and three curves of different types. */
function fullSidecar(): GeometrySidecar {
  return {
    schema: "geometry-nodes-sidecar-v1", socket: "Geometry", frame: "gltf", glb: { sha256: digest("a"), byteLength: 1024 },
    mesh: { points: 8, faces: 6, triangles: 12, materials: ["stone", null], uvMaps: ["UVMap"], attributes: [{ name: "wear", semantic: "_wear", domain: "FACE", type: "FLOAT" }] },
    instances: { count: 3, references: [{ reference: 0, count: 3 }], attributes: [{ name: "id", semantic: "_id", domain: "INSTANCE", type: "INT" }] },
    pointCloud: {
      count: 2, positions: [0, 0, 0, 1, 2, 3],
      attributes: [
        { name: "radius", domain: "POINT", type: "FLOAT", data: [0.05, 0.1] },
        { name: "id", domain: "POINT", type: "INT", data: [-2147483648, 2147483647] },
        { name: "keep", domain: "POINT", type: "BOOLEAN", data: [true, false] },
        { name: "surface_normal", domain: "POINT", type: "FLOAT_VECTOR", data: [0, 0, 1, 0, 1, 0] },
      ],
    },
    curves: {
      count: 3, pointCount: 7, offsets: [0, 2, 5, 7], types: ["POLY", "BEZIER", "NURBS"], cyclic: [false, true, false], resolution: [12, 4, 8],
      positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 2, 1, 0, 0, 2, 0, 1, 2, 0],
      pointAttributes: [{ name: "tilt", domain: "POINT", type: "FLOAT", data: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6] }],
      curveAttributes: [{ name: "nurbs_order", domain: "CURVE", type: "INT8", data: [4, 4, 3] }],
    },
  };
}

test("a sidecar round-trips through its parser and serialization and matches its published schema", async () => {
  const sidecarSchema = await schema("geometry-nodes-sidecar-v1.schema.json");
  const sidecar = fullSidecar();
  assert.deepEqual(validateJsonSchema(sidecarSchema, sidecar), []);
  const text = serializeGeometrySidecar(sidecar);
  const reparsed = parseGeometrySidecar(JSON.parse(text));
  assert.deepEqual(reparsed, sidecar, "parse(serialize(sidecar)) is the sidecar");
  assert.equal(serializeGeometrySidecar(reparsed), text, "serialization is canonical");
  assert.ok(text.endsWith("}\n") && text.indexOf("\"curves\"") < text.indexOf("\"schema\""), "sorted keys, final newline");
  const empty = { ...sidecar, mesh: null, instances: null, pointCloud: null, curves: null };
  assert.deepEqual(validateJsonSchema(sidecarSchema, empty), []);
  assert.deepEqual(parseGeometrySidecar(empty), empty);

  // Each break is rejected by the parser; the shape breaks are rejected by the schema too.
  const breaks: Array<[string, (s: any) => void, boolean]> = [
    ["another schema", (s) => { s.schema = "geometry-nodes-sidecar-v2"; }, true],
    ["another frame", (s) => { s.frame = "blender"; }, true],
    ["an unknown field", (s) => { s.colour = 1; }, true],
    ["a GLB without its digest", (s) => { s.glb = { byteLength: 3 }; }, true],
    ["an unknown curve type", (s) => { s.curves.types[0] = "SPLINE"; }, true],
    ["an attribute of an unknown type", (s) => { s.pointCloud.attributes[0].type = "STRING"; }, true],
    ["a point attribute on the curve domain", (s) => { s.curves.pointAttributes[0].domain = "EDGE"; }, true],
    ["a negative count", (s) => { s.pointCloud.count = -1; }, true],
    ["positions short of the point count", (s) => { s.pointCloud.positions.pop(); }, false],
    ["attribute data short of its elements", (s) => { s.pointCloud.attributes[3].data.pop(); }, false],
    ["a fractional integer attribute", (s) => { s.pointCloud.attributes[1].data[0] = 0.5; }, false],
    ["a number in a boolean attribute", (s) => { s.pointCloud.attributes[2].data[0] = 1; }, false],
    ["offsets that do not start at 0", (s) => { s.curves.offsets[0] = 1; }, false],
    ["a curve without points", (s) => { s.curves.offsets = [0, 2, 2, 7]; }, false],
    ["offsets that end before the points", (s) => { s.curves.offsets[3] = 6; }, false],
    ["a cyclic flag per point", (s) => { s.curves.cyclic.push(true); }, false],
    ["a zero resolution", (s) => { s.curves.resolution[0] = 0; }, true],
    ["a repeated attribute name", (s) => { s.pointCloud.attributes.push(structuredClone(s.pointCloud.attributes[0])); }, false],
    ["a semantic that is not _name", (s) => { s.mesh.attributes[0].semantic = "_WEAR"; }, false],
  ];
  for (const [name, mutate, schemaRejects] of breaks) {
    const broken = structuredClone(sidecar) as any;
    mutate(broken);
    assert.throws(() => parseGeometrySidecar(broken), Error, `the parser accepts ${name}`);
    if (schemaRejects) assert.notDeepEqual(validateJsonSchema(sidecarSchema, broken), [], `the schema accepts ${name}`);
  }
});
