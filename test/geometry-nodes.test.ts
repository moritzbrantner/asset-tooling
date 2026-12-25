// The Geometry Nodes producer's host-side contract (asset-tooling#1101, docs/geometry-nodes.md), without Blender:
// request validation, values checked against a group's interface, unsupported sockets rejected by name, the cache key
// (every identity component moves it), the sidecar's parser against its published JSON schemas (v1 and v2), and the
// geometry kinds (asset-tooling#1106): an input's content read from its GLB and sidecar, the kind check on inputs and
// outputs and the port-typing rule. The Blender runs are test/blender/recipes/geometry-nodes.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { Document, NodeIO } from "@gltf-transform/core";
import { EXTMeshGPUInstancing } from "@gltf-transform/extensions";
import {
  checkGeometryInputKind, checkGeometryMaterials, checkGeometryOutputKind, GEOMETRY_KINDS, geometryInputContent, geometryKindAccepts, geometryMaterials, geometryNodeDigests,
  geometryNodeFamilies, geometryNodesCacheKey, geometryNodesIdentity, geometryNodesSources, normalizeGeometryNodeValues, parseGeometryNodesRequest, parseGeometrySidecar, serializeGeometrySidecar,
  type GeometryKind, type GeometryNodeGroup, type GeometryNodeSocket, type GeometryNodesIdentity, type GeometrySidecar,
} from "../src/geometry-nodes.ts";
import { validateJsonSchema } from "./json-schema-subset.ts";

const schema = async (name: string) => JSON.parse(await readFile(new URL(`../schemas/${name}`, import.meta.url), "utf8"));

/** A socket as the runner lists it; geometry sockets take `mesh` unless the test says otherwise. */
function socket(name: string, type: string, extra: Partial<GeometryNodeSocket> = {}): GeometryNodeSocket {
  return {
    name, identifier: `Socket_${name}`, type, geometryKind: type === "GEOMETRY" ? "mesh" : null, description: `${name}.`,
    default: null, min: null, max: null, subtype: null, supported: true, ...extra,
  };
}

/** Where a listed group comes from (asset-tooling#1122): a starter family group. */
const member = { family: "starter", role: "group" as const, digest: "0".repeat(64) };

/** The interface Blender reports for the library's Curve to Mesh (test/blender/recipes/geometry-nodes.test.ts checks it). */
const curveToMesh: GeometryNodeGroup = {
  name: "Curve to Mesh",
  description: "Sweep a profile.",
  inputs: [
    socket("Curve", "GEOMETRY", { geometryKind: "curve" }),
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
  family: "starter",
  role: "group",
  digest: "0".repeat(64),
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
  // What the runner lists for a group with an object input: unsupported, with its diagnostic.
  const listed: GeometryNodeGroup = {
    name: "Paint", description: "", supported: false, diagnostics: ["Paint: input socket 'Target' has unsupported type OBJECT"],
    inputs: [socket("Mesh", "GEOMETRY"), socket("Target", "OBJECT", { supported: false })], outputs: [socket("Mesh", "GEOMETRY")], ...member,
  };
  assert.throws(() => normalizeGeometryNodeValues(listed, request), /the group 'Paint' cannot run: Paint: input socket 'Target' has unsupported type OBJECT/);
  // A building block (asset-tooling#1122) is listed unsupported with its reason and never runs as a step.
  const block: GeometryNodeGroup = {
    name: "Seeded Value", description: "", supported: false, diagnostics: ["Seeded Value: a building block used inside other groups; it does not run as a step"],
    inputs: [socket("Seed", "INT", { supported: false })], outputs: [socket("Value", "FLOAT", { supported: false })], family: "core", role: "block", digest: "0".repeat(64),
  };
  assert.throws(() => normalizeGeometryNodeValues(block, { schemaVersion: 1, group: "Seeded Value" }), /cannot run: Seeded Value: a building block/);
  // Even a listing that claims support is checked socket by socket, so an unsupported socket is never dropped.
  for (const [inputs, outputs, name, type] of [
    [[socket("Mesh", "GEOMETRY"), socket("Target", "OBJECT")], [socket("Mesh", "GEOMETRY")], "Target", "OBJECT"],
    [[socket("Mesh", "GEOMETRY"), socket("Turn", "ROTATION")], [socket("Mesh", "GEOMETRY")], "Turn", "ROTATION"],
    [[socket("Mesh", "GEOMETRY")], [socket("Mesh", "GEOMETRY"), socket("Area", "FLOAT", { supported: false })], "Area", "FLOAT"],
  ] as const) {
    const group: GeometryNodeGroup = { name: "Paint", description: "", supported: true, diagnostics: [], inputs: [...inputs], outputs: [...outputs], ...member };
    assert.throws(() => normalizeGeometryNodeValues(group, request), new RegExp(`socket '${name}' has unsupported type ${type}`));
  }
  // A geometry socket without a reviewed kind (a listing from before asset-tooling#1106, or a tampered one) cannot run.
  for (const kind of [null, "volume"]) {
    const group: GeometryNodeGroup = {
      name: "Paint", description: "", supported: true, diagnostics: [],
      inputs: [socket("Mesh", "GEOMETRY", { geometryKind: kind as GeometryKind })], outputs: [socket("Mesh", "GEOMETRY")], ...member,
    };
    assert.throws(() => normalizeGeometryNodeValues(group, request), /the group 'Paint' cannot run: geometry socket 'Mesh' declares no geometry kind/);
  }
});

// --- Geometry kinds (asset-tooling#1106) -------------------------------------------------------------------------

/** A GLB with `plain` triangles on a mesh node, and `instances` copies of a one-triangle mesh through EXT_mesh_gpu_instancing. */
async function glb({ plain = 0, instances = 0 }: { plain?: number; instances?: number }) {
  const document = new Document(), buffer = document.createBuffer(), scene = document.createScene();
  const triangleMesh = (triangles: number) => {
    const positions = new Float32Array(Array.from({ length: triangles * 9 }, (_, i) => (i % 3 === 0 ? i : (i * 7) % 5)));
    return document.createMesh().addPrimitive(document.createPrimitive().setAttribute("POSITION", document.createAccessor().setType("VEC3").setArray(positions).setBuffer(buffer)));
  };
  if (plain) scene.addChild(document.createNode("plain").setMesh(triangleMesh(plain)));
  if (instances) {
    const extension = document.createExtension(EXTMeshGPUInstancing).setRequired(true);
    const translation = document.createAccessor().setType("VEC3").setArray(new Float32Array(instances * 3)).setBuffer(buffer);
    // Nested under a parent, as the interchange reads any node hierarchy.
    const parent = document.createNode("parent");
    parent.addChild(document.createNode("instanced").setMesh(triangleMesh(1)).setExtension("EXT_mesh_gpu_instancing", extension.createInstancedMesh().setAttribute("TRANSLATION", translation)));
    scene.addChild(parent);
  }
  return new NodeIO().registerExtensions([EXTMeshGPUInstancing]).writeBinary(document);
}

function sidecarWith(parts: { points?: number; curves?: number }): GeometrySidecar {
  const full = fullSidecar();
  return {
    ...full, mesh: null, instances: null,
    pointCloud: parts.points ? { count: parts.points, positions: Array(parts.points * 3).fill(0), attributes: [] } : null,
    curves: parts.curves ? full.curves : null,
  };
}

test("an input's content is read from its GLB (instances realized) and its sidecar", async () => {
  assert.deepEqual(geometryInputContent(await glb({}), null), { material: null, mesh: null, points: null, curve: null }, "an empty scene");
  assert.deepEqual(geometryInputContent(await glb({ plain: 12 }), null).mesh, { triangles: 12, instances: 0 });
  assert.deepEqual(geometryInputContent(await glb({ instances: 5 }), null).mesh, { triangles: 5, instances: 5 }, "five instances of one triangle realize five");
  assert.deepEqual(geometryInputContent(await glb({ plain: 2, instances: 3 }), sidecarWith({ points: 4, curves: 3 })), {
    material: null, mesh: { triangles: 5, instances: 3 }, points: { count: 4 }, curve: { count: 3, points: 7 },
  });
  assert.throws(() => geometryInputContent(new TextEncoder().encode("not a glb at all"), null, "geometry 'Curve'"), /geometry 'Curve' is not a GLB/);
});

test("an input is rejected unless its content is its socket's kind; any takes everything, empty geometry passes", async () => {
  const contents = {
    empty: geometryInputContent(await glb({}), null),
    mesh: geometryInputContent(await glb({ plain: 12 }), null),
    instances: geometryInputContent(await glb({ instances: 3 }), null),
    points: geometryInputContent(await glb({}), sidecarWith({ points: 4 })),
    curve: geometryInputContent(await glb({}), sidecarWith({ curves: 3 })),
    "curve and mesh": geometryInputContent(await glb({ plain: 2 }), sidecarWith({ curves: 3 })),
  };
  // What each declared input kind accepts, from the contract (docs/geometry-nodes.md#geometry-kinds).
  const accepts: Record<string, string[]> = {
    mesh: ["empty", "mesh", "instances"],
    curve: ["empty", "curve"],
    points: ["empty", "points"],
    any: Object.keys(contents),
  };
  for (const [kind, accepted] of Object.entries(accepts)) {
    for (const [name, content] of Object.entries(contents)) {
      const check = () => checkGeometryInputKind("Group", { name: "Input", geometryKind: kind as GeometryKind }, content);
      if (accepted.includes(name)) assert.doesNotThrow(check, `${kind} accepts ${name}`);
      else assert.throws(check, new RegExp(`^Error: Group: geometry 'Input' expects ${kind} geometry, but received `), `${kind} rejects ${name}`);
    }
  }
  assert.throws(() => checkGeometryInputKind("Curve to Mesh", { name: "Curve", geometryKind: "curve" }, contents.mesh),
    /^Error: Curve to Mesh: geometry 'Curve' expects curve geometry, but received a mesh \(12 triangles\)$/);
  assert.throws(() => checkGeometryInputKind("Boolean Cut", { name: "Mesh", geometryKind: "mesh" }, contents["curve and mesh"]),
    /expects mesh geometry, but received a mesh \(2 triangles\) and curves \(3 curves, 7 points\)$/, "mixed content names every component");
  assert.throws(() => checkGeometryInputKind("Curve to Mesh", { name: "Curve", geometryKind: "curve" }, contents.instances),
    /received a mesh \(3 triangles, from 3 instances realized\)$/);
  assert.throws(() => checkGeometryInputKind("Group", { name: "Input", geometryKind: null }, contents.empty), /geometry 'Input' declares no geometry kind/);
});

test("an output must hold only its declared kind", () => {
  const full = fullSidecar();
  const only = (component: "mesh" | "instances" | "pointCloud" | "curves"): GeometrySidecar => ({ ...full, mesh: null, instances: null, pointCloud: null, curves: null, [component]: full[component] });
  const components = { mesh: only("mesh"), instances: only("instances"), points: only("pointCloud"), curve: only("curves") };
  const empty = { ...full, mesh: null, instances: null, pointCloud: null, curves: null };
  for (const kind of GEOMETRY_KINDS) {
    assert.doesNotThrow(() => checkGeometryOutputKind("Group", { name: "Out", geometryKind: kind }, empty), `${kind}: empty output`);
    for (const [component, sidecar] of Object.entries(components)) {
      const check = () => checkGeometryOutputKind("Group", { name: "Out", geometryKind: kind }, sidecar);
      if (kind === "any" || kind === component) assert.doesNotThrow(check, `${kind} holds ${component}`);
      else assert.throws(check, new RegExp(`Group: output 'Out' declares ${kind} geometry but holds ${component}$`));
    }
  }
  assert.throws(() => checkGeometryOutputKind("Group", { name: "Out", geometryKind: "mesh" }, full), /declares mesh geometry but holds instances and points and curve/);
  assert.doesNotThrow(() => checkGeometryOutputKind("Group", { name: "Out", geometryKind: "any" }, full));
});

test("port typing: which output kinds may feed which input kinds", () => {
  const allowed = new Set(["mesh<mesh", "mesh<instances", "curve<curve", "points<points", "instances<instances", "material<material"]);
  for (const input of GEOMETRY_KINDS) {
    for (const output of GEOMETRY_KINDS) {
      const geometry = input !== "material" && output !== "material";
      const expected = (geometry && (input === "any" || output === "any")) || allowed.has(`${input}<${output}`);
      assert.equal(geometryKindAccepts(input, output), expected, `${output} → ${input}`);
    }
  }
  assert.equal(geometryKindAccepts("curve", "mesh"), false, "a mesh output never feeds a curve input");
  assert.equal(geometryKindAccepts("instances", "mesh"), false);
});

// --- Materials (asset-tooling#1309) --------------------------------------------------------------------------------

const setMaterial: GeometryNodeGroup = {
  name: "Set Material", description: "", inputs: [socket("Mesh", "GEOMETRY"), socket("Material", "MATERIAL", { geometryKind: "material" })],
  outputs: [socket("Mesh", "GEOMETRY")], supported: true, diagnostics: [], ...member, family: "shading",
};
const stone: GeometryNodeGroup = {
  name: "Stone", description: "", inputs: [socket("Color", "RGBA", { default: [1, 1, 1, 1] }), socket("Roughness", "FLOAT", { default: 0.9, min: 0, max: 1 })],
  outputs: [socket("Material", "MATERIAL", { geometryKind: "material" })], supported: true, diagnostics: [], ...member, family: "materials",
};
const record = { group: "Stone", family: "materials", digest: stone.digest, values: { Color: [0.3, 0.2, 0.1, 1], Roughness: 0.8 } };

/** A GLB with one shader-node material: alone, as a material group writes it, or on a triangle. */
async function materialGlb(shaderGroup: unknown, onMesh = false) {
  const document = new Document(), material = document.createMaterial("Stone").setExtras({ assetTooling: { shaderGroup } }), scene = document.createScene();
  if (onMesh) {
    const position = document.createAccessor().setType("VEC3").setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])).setBuffer(document.createBuffer());
    scene.addChild(document.createNode("mesh").setMesh(document.createMesh().addPrimitive(document.createPrimitive().setAttribute("POSITION", position).setMaterial(material))));
  }
  return new NodeIO().writeBinary(document);
}

test("a material socket must be bound, and takes a material alone", async () => {
  const request = (geometry: Record<string, unknown>, values = {}) => parseGeometryNodesRequest({ schemaVersion: 1, group: "Set Material", geometry, values });
  const Mesh = { glb: "mesh.glb" }, Material = { glb: "material.glb" };
  assert.deepEqual(normalizeGeometryNodeValues(setMaterial, request({ Mesh, Material })), { values: {}, geometry: ["Mesh", "Material"] });
  const unbound = /^Error: Set Material: material 'Material' is not bound; connect the output of a material group, such as Stone Material, to it$/;
  assert.throws(() => normalizeGeometryNodeValues(setMaterial, request({ Mesh })), unbound);
  assert.throws(() => normalizeGeometryNodeValues(setMaterial, request({ Mesh, Material: null })), unbound);
  assert.throws(() => normalizeGeometryNodeValues(setMaterial, request({ Mesh }, { Material: "stone" })), /input 'Material' is a material; pass it under geometry/);

  const alone = geometryInputContent(await materialGlb(record), null), worn = geometryInputContent(await materialGlb(record, true), null);
  assert.deepEqual([alone.material, alone.mesh], [{ group: "Stone" }, null]);
  assert.deepEqual([worn.material, worn.mesh], [null, { triangles: 1, instances: 0 }], "a mesh's own material is part of the mesh");
  const input = (geometryKind: GeometryKind) => ({ name: "Input", geometryKind });
  assert.doesNotThrow(() => checkGeometryInputKind("Group", input("material"), alone));
  for (const kind of ["mesh", "curve", "points", "any"] as const) {
    assert.throws(() => checkGeometryInputKind("Group", input(kind), alone), new RegExp(`geometry 'Input' expects ${kind} geometry, but received a material \\(Stone\\)$`));
  }
  assert.throws(() => checkGeometryInputKind("Group", input("material"), worn), /input 'Input' expects a material, but received a mesh \(1 triangle\)$/);
  const empty = geometryInputContent(await glb({}), null);
  assert.throws(() => checkGeometryInputKind("Group", input("material"), empty), /but received empty geometry$/);
});

test("a shader-node material is read back from its GLB and refused when this library would bake another", async () => {
  const read = geometryMaterials(await materialGlb(record, true));
  assert.deepEqual(read, [record]);
  assert.deepEqual(geometryMaterials(await glb({ plain: 1 })), []);
  assert.throws(() => geometryMaterials(new TextEncoder().encode("not a glb at all")), /not a GLB/);
  const broken = await materialGlb({ group: "Stone" });
  assert.throws(() => geometryMaterials(broken), /material 'Stone'\.family is required/);
  const check = (change: object, groups = [setMaterial, stone]) => () => checkGeometryMaterials("Mesh", [{ ...record, ...change }], groups);
  assert.doesNotThrow(check({}));
  assert.throws(check({}, [setMaterial]), /geometry 'Mesh': the material Stone is not a material group of this library/);
  assert.throws(check({ group: "Set Material" }), /Set Material is not a material group/);
  assert.throws(check({ digest: "1".repeat(64) }), /the material Stone was made by another version of the library/);
  assert.throws(check({ values: { ...record.values, Roughness: 2 } }), /input 'Roughness' is 2, outside 0..1/);
});

const digest = (character: string) => character.repeat(64);
const baseIdentity: Omit<GeometryNodesIdentity, "schema"> = {
  library: { id: "asset-tooling.geometry-nodes", version: 1, family: "starter", sha256: digest("a") },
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
    "group family": { ...baseIdentity, library: { ...baseIdentity.library, family: "rocks" } },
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

test("a group's digest covers the core and its own family, not the other families (asset-tooling#1122)", async () => {
  const families = { starter: digest("1"), rocks: digest("2"), trees: digest("3") };
  const base = geometryNodeDigests(digest("0"), families);
  const treesEdited = geometryNodeDigests(digest("0"), { ...families, trees: digest("4") });
  assert.equal(treesEdited.families.starter, base.families.starter, "editing the trees keeps the starter groups' identity");
  assert.equal(treesEdited.families.rocks, base.families.rocks, "and the rocks'");
  assert.equal(treesEdited.core, base.core, "and the building blocks'");
  assert.notEqual(treesEdited.families.trees, base.families.trees);
  assert.notEqual(treesEdited.library, base.library, "the whole library's digest moves");
  const coreEdited = geometryNodeDigests(digest("5"), families);
  for (const name of [...Object.keys(families)] as Array<keyof typeof families>) {
    assert.notEqual(coreEdited.families[name], base.families[name], `editing the core moves ${name}`);
  }
  assert.notEqual(coreEdited.core, base.core);
  assert.equal(geometryNodeDigests(digest("0"), { trees: digest("3"), rocks: digest("2"), starter: digest("1") }).library, base.library,
    "family order does not matter");
  assert.equal(new Set([base.core, ...Object.values(base.families)]).size, 4, "every family has its own digest");
  assert.throws(() => geometryNodeDigests("abc", families), /must be SHA-256/);
  // The checkout's library: its families by file stem, the core excluded.
  const sources = await geometryNodesSources();
  assert.deepEqual(await geometryNodeFamilies(), Object.keys(sources.families));
  assert.ok(Object.keys(sources.families).includes("starter"));
  assert.deepEqual(sources.digests, geometryNodeDigests(sources.core.sha256,
    Object.fromEntries(Object.entries(sources.families).map(([name, module]) => [name, module.sha256]))));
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
    ["another schema", (s) => { s.schema = "geometry-nodes-sidecar-v3"; }, true],
    ["a v1 sidecar with evaluated curves", (s) => { s.curves.evaluated = { pointCount: 7, offsets: [0, 2, 5, 7], positions: s.curves.positions }; }, true],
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

/** The v2 sidecar every output is written in: v1's fields plus each curve's evaluated polyline (asset-tooling#1106). */
function fullSidecarV2(): GeometrySidecar {
  const sidecar = fullSidecar();
  return {
    ...sidecar, schema: "geometry-nodes-sidecar-v2",
    curves: { ...sidecar.curves!, evaluated: { pointCount: 5, offsets: [0, 2, 4, 5], positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0.5, 1.5, 0, 0.5, 2, 0] } },
  };
}

test("a v2 sidecar carries every curve's evaluated polyline; its parser and its published schema agree", async () => {
  const sidecarSchema = await schema("geometry-nodes-sidecar-v2.schema.json");
  const v1Schema = await schema("geometry-nodes-sidecar-v1.schema.json");
  const sidecar = fullSidecarV2();
  assert.deepEqual(validateJsonSchema(sidecarSchema, sidecar), []);
  assert.notDeepEqual(validateJsonSchema(v1Schema, sidecar), [], "the published v1 schema stays v1");
  const text = serializeGeometrySidecar(sidecar);
  assert.deepEqual(parseGeometrySidecar(JSON.parse(text)), sidecar, "parse(serialize(sidecar)) is the sidecar");
  const empty = { ...sidecar, mesh: null, instances: null, pointCloud: null, curves: null };
  assert.deepEqual(validateJsonSchema(sidecarSchema, empty), []);
  assert.deepEqual(parseGeometrySidecar(empty), empty);
  // A NURBS curve may evaluate to no points; the evaluated offsets rise, not strictly.
  const unevaluated = structuredClone(sidecar);
  unevaluated.curves!.evaluated = { pointCount: 4, offsets: [0, 2, 4, 4], positions: sidecar.curves!.evaluated!.positions.slice(0, 12) };
  assert.doesNotThrow(() => parseGeometrySidecar(unevaluated));

  const breaks: Array<[string, (s: any) => void, boolean]> = [
    ["v2 curves without evaluated", (s) => { delete s.curves.evaluated; }, true],
    ["evaluated without positions", (s) => { delete s.curves.evaluated.positions; }, true],
    ["an unknown evaluated field", (s) => { s.curves.evaluated.types = []; }, true],
    ["evaluated offsets of another curve count", (s) => { s.curves.evaluated.offsets.pop(); }, false],
    ["evaluated offsets that fall", (s) => { s.curves.evaluated.offsets = [0, 3, 2, 5]; }, false],
    ["evaluated offsets that end before the points", (s) => { s.curves.evaluated.offsets[3] = 4; }, false],
    ["evaluated positions short of the count", (s) => { s.curves.evaluated.positions.pop(); }, false],
    ["a negative evaluated count", (s) => { s.curves.evaluated.pointCount = -1; }, true],
  ];
  for (const [name, mutate, schemaRejects] of breaks) {
    const broken = structuredClone(sidecar) as any;
    mutate(broken);
    assert.throws(() => parseGeometrySidecar(broken), Error, `the parser accepts ${name}`);
    if (schemaRejects) assert.notDeepEqual(validateJsonSchema(sidecarSchema, broken), [], `the schema accepts ${name}`);
  }
});

test("world sources declare typed mesh outputs and reject unsafe or irrelevant controls before acquisition", async () => {
  const { worldSources } = await import("../src/world-sources.ts");
  const { groups } = await worldSources();
  assert.equal(new Set(groups.map(group => group.digest)).size, 15);
  for (const group of groups) {
    assert.equal(group.outputs[0]?.geometryKind, "mesh");
    const request = { schemaVersion: 1 as const, group: group.name };
    assert.equal(normalizeGeometryNodeValues(group, request).values.Seed, 42);
    assert.throws(() => normalizeGeometryNodeValues(group, { ...request, values: { Seed: -1 } }));
    assert.throws(() => normalizeGeometryNodeValues(group, { ...request, values: { File: "local.blend" } }));
  }
});

test("a run loads the Infinigen sources only for an Infinigen object generator (#1275)", async () => {
  const { worldSourceNames, worldSources } = await import("../src/world-sources.ts");
  const all = await worldSources();
  assert.deepEqual(all.groups.map(({ name }) => name), [...worldSourceNames]);
  assert.deepEqual((await worldSources("Infinigen Table")).groups, all.groups);
  for (const name of ["MTree", "Infinigen Boulder", "Simplify Mesh"]) {
    const { groups, runtime } = await worldSources(name);
    assert.equal(runtime, undefined);
    assert.deepEqual(groups, all.groups.slice(6), "the other groups are the same, digests included");
  }
});

/**
 * The names a Python module binds at its top level, each as often as it binds it: by `def`, by `class`, or as a target
 * of an assignment, which may be several names and run over lines inside brackets. Text inside docstrings is no code.
 */
function topLevelNames(source: string): string[] {
  const code = source.replace(/("""|''')[\s\S]*?\1/g, "");
  const defined = [...code.matchAll(/^(?:def|class)\s+(\w+)/gm)].map((found) => found[1]!);
  // A target starts in the first column, where an indented line is inside a function.
  const assigned = [...code.matchAll(/^((?:\(\s*)?[A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*\s*,?\s*\)?)[ \t]*=(?!=)/gm)].flatMap((found) => found[1]!.match(/[A-Za-z_]\w*/g)!);
  return [...defined, ...assigned];
}

test("no module of the library binds a name twice at its top level", async () => {
  // Python lets a later constant take an earlier one's name, and everything that read the first one then reads the
  // second: the sofa's SEAT_ROUND once became the chair's, and only a comparison against the oracle showed it (#1398).
  assert.deepEqual(topLevelNames("A, B = 1, 2\n(C,\n D) = 3, 4\ndef made(): pass\nB = 5\n\"\"\"\nA = 0\n\"\"\"\nif A == B: pass\n"), ["made", "A", "B", "C", "D", "B"], "the reading of names");
  const directory = new URL("../adapters/blender/geometry_nodes/", import.meta.url);
  const modules = (await readdir(directory)).filter((name) => name.endsWith(".py")).sort();
  assert.ok(modules.includes("core.py") && modules.includes("furniture.py"), `the library's modules are read: ${modules}`);
  for (const name of modules) {
    const names = topLevelNames(await readFile(new URL(name, directory), "utf8"));
    assert.deepEqual([...new Set(names.filter((one, index) => names.indexOf(one) !== index))], [], `${name} binds a name twice`);
  }
});
