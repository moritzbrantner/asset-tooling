// Greyhaven settlement props (#369, docs/settlement-props.md): the scripted Blender recipe builds a verified
// gltf-resources-v1 bundle with props from mmorpg#421's three families, each within its triangle budget,
// sharing the Outpost kit's textures, and a square composition that keeps its walkway clear. The build skips
// unless ASSET_TOOLING_BLENDER names a Blender (the hosted blender-script job).
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { Document, NodeIO } from "@gltf-transform/core";
import { resolveAssetObject, storeAssetObject } from "../../../src/asset-store.js";
import { packSettlementRelease } from "../../../src/settlement-release-packing.js";
import { kitBudget, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { verifyAsset } from "../../../src/core.js";
import { sha256Bytes } from "../../../src/hash.js";
import {
  SETTLEMENT_CLIPS, SETTLEMENT_DESCRIPTOR_ATTACHMENT, SETTLEMENT_DESCRIPTOR_SCHEMA, SETTLEMENT_FAMILY, SETTLEMENT_SELECTED_DESCRIPTOR_SCHEMA, SETTLEMENT_PROPS, SETTLEMENT_RELEASE, SETTLEMENT_TRIANGLE_BUDGET,
  buildSelectedSettlementProp, buildSettlementProps, createSettlementAssetSpec, settlementKey,
} from "../../../scripts/build-settlement-props.ts";

type Box = { min: number[]; max: number[] };
const overlaps = (a: Box, b: Box, epsilon = 1e-6) => [0, 1, 2].every((k) => a.min[k]! < b.max[k]! - epsilon && b.min[k]! < a.max[k]! - epsilon);
const schemaUrl = new URL("../../../schemas/settlement-props-descriptor-v3.schema.json", import.meta.url);
const v3Schema = JSON.parse(await readFile(schemaUrl, "utf8"));
const v1Schema = JSON.parse(await readFile(new URL("../../../schemas/settlement-props-descriptor-v1.schema.json", import.meta.url), "utf8"));
const v2Schema = JSON.parse(await readFile(new URL("../../../schemas/settlement-props-descriptor-v2.schema.json", import.meta.url), "utf8"));

function selectedCli(...args: string[]) {
  return Bun.spawnSync([process.execPath, "scripts/build-settlement-props.ts", ...args], {
    cwd: path.join(import.meta.dir, "../../.."), stdout: "pipe", stderr: "pipe",
  });
}

/** The subset of JSON Schema the descriptor schema uses: const, enum, type, required, additionalProperties, items, $ref. */
function conforms(schema: any, value: any, root: any, at = "$"): string[] {
  if (schema.$ref) return conforms(root.$defs[schema.$ref.split("/").pop()], value, root, at);
  if ("const" in schema) return value === schema.const ? [] : [`${at} is not ${schema.const}`];
  if (schema.enum) return schema.enum.includes(value) ? [] : [`${at} is not one of ${schema.enum}`];
  if (schema.type === "number" || schema.type === "integer") return typeof value === "number" && (schema.type === "number" || Number.isInteger(value)) ? [] : [`${at} is not a ${schema.type}`];
  if (schema.type === "string") return typeof value === "string" && (!schema.pattern || new RegExp(schema.pattern).test(value)) ? [] : [`${at} is not a matching string`];
  if (schema.type === "array") {
    if (!Array.isArray(value)) return [`${at} is not an array`];
    if ((schema.minItems ?? 0) > value.length || (schema.maxItems ?? Infinity) < value.length) return [`${at} has the wrong length`];
    return value.flatMap((item, i) => conforms(schema.items, item, root, `${at}[${i}]`));
  }
  if (schema.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [`${at} is not an object`];
    const errors = (schema.required ?? []).filter((key: string) => !(key in value)).map((key: string) => `${at}.${key} is missing`);
    for (const [key, child] of Object.entries(value)) {
      if (schema.properties?.[key]) errors.push(...conforms(schema.properties[key], child, root, `${at}.${key}`));
      else if (schema.additionalProperties === false) errors.push(`${at}.${key} is not allowed`);
      else if (typeof schema.additionalProperties === "object") errors.push(...conforms(schema.additionalProperties, child, root, `${at}.${key}`));
    }
    return errors;
  }
  return [];
}

/** The axis-aligned box of a prop-frame box turned by ``yaw`` degrees about +Y and moved by ``t``. */
function placedBox(box: Box, t: number[], yaw: number): Box {
  const a = (yaw * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const xs: number[] = [], zs: number[] = [];
  for (const x of [box.min[0]!, box.max[0]!]) for (const z of [box.min[2]!, box.max[2]!]) {
    xs.push(x * c + z * s + t[0]!); zs.push(-x * s + z * c + t[2]!);
  }
  return { min: [Math.min(...xs), box.min[1]! + t[1]!, Math.min(...zs)], max: [Math.max(...xs), box.max[1]! + t[1]!, Math.max(...zs)] };
}

test("the settlement spec runs the packaged recipe with the outpost kit recipe as its input", () => {
  const spec = createSettlementAssetSpec({ prop: "cart", scriptSha256: "a".repeat(64), outpostSha256: "b".repeat(64), commonSha256: "d".repeat(64), blenderVersion: "5.2.2" });
  assert.deepEqual(spec.parameters, { blenderVersion: "5.2.2", arguments: { schemaVersion: 1, prop: "cart" } });
  assert.equal(spec.assetId, "settlement.props.cart");
  assert.deepEqual(Object.keys(spec.inputs).sort(), ["common", "outpost", "script"]);
  assert.deepEqual(new Set(Object.values(SETTLEMENT_FAMILY)), new Set(["market", "street", "dressing"]));
  assert.equal(SETTLEMENT_RELEASE, "settlement-props", "what mmorpg keeps it as");
});

test("the settlement-props-descriptor-v3 schema names the descriptor and its keys", async () => {
  const schema = JSON.parse(await readFile(schemaUrl, "utf8"));
  assert.equal(schema.properties.schema.const, SETTLEMENT_DESCRIPTOR_SCHEMA);
  const key = new RegExp(schema.$defs.asset.properties.key.pattern);
  for (const prop of SETTLEMENT_PROPS) assert.ok(key.test(settlementKey(prop)), prop);
  assert.ok(conforms(schema, { schema: SETTLEMENT_DESCRIPTOR_SCHEMA }, schema).length > 0, "an incomplete descriptor is rejected");
});

test("settlement-props-descriptor-v2 adds only the furniture table's top to the unchanged v1 contract", () => {
  assert.equal(v1Schema.properties.schema.const, "settlement-props-descriptor-v1");
  assert.equal(v1Schema.$defs.asset.properties.top, undefined, "v1 stays as published");
  assert.equal(v2Schema.properties.schema.const, SETTLEMENT_SELECTED_DESCRIPTOR_SCHEMA);
  assert.equal(v2Schema.$id, v1Schema.$id.replace("-v1.", "-v2."));

  // Apart from its identity, prose and the new optional `top`, v2 is v1.
  const withoutProse = (value: any): any => Array.isArray(value) ? value.map(withoutProse) : value && typeof value === "object"
    ? Object.fromEntries(Object.entries(value).filter(([key]) => !["$id", "title", "description"].includes(key)).map(([key, child]) => [key, withoutProse(child)]))
    : value;
  const v2AsV1 = withoutProse(v2Schema);
  assert.deepEqual(v2AsV1.$defs.asset.properties.top, {
    type: "object", additionalProperties: false, required: ["height", "width", "depth"],
    properties: { height: { type: "number" }, width: { type: "number" }, depth: { type: "number" } },
  });
  assert.ok(!v2AsV1.$defs.asset.required.includes("top"), "top is optional");
  delete v2AsV1.$defs.asset.properties.top;
  v2AsV1.properties.schema.const = v1Schema.properties.schema.const;
  assert.deepEqual(v2AsV1, withoutProse(v1Schema));
  // v3 is v2 with the optional levels of detail (#970).
  const v3AsV2 = withoutProse(v3Schema);
  assert.ok(!v3AsV2.required.includes("lodSelection") && !v3AsV2.$defs.asset.required.includes("lods"));
  delete v3AsV2.properties.lodSelection;
  delete v3AsV2.$defs.asset.properties.lods;
  v3AsV2.properties.schema.const = v2Schema.properties.schema.const;
  assert.deepEqual(v3AsV2, withoutProse(v2Schema));

  const proxy = { name: "table", tag: "solid", center: [0, 0.38, 0], size: [1.4, 0.76, 0.8] };
  const entry = {
    key: "settlement.props.table", role: "table", family: "dressing", parentName: "settlement.table", triangles: 420,
    footprint: { width: 1.4, depth: 0.8, height: 0.76 }, bounds: { min: [-0.7, 0, -0.4], max: [0.7, 0.76, 0.4] }, collisionProxies: [proxy],
  };
  const top = { height: 0.76, width: 1.4, depth: 0.8 };
  const asset = (schema: any, value: unknown) => conforms(schema.$defs.asset, value, schema);
  assert.deepEqual(asset(v1Schema, entry), []);
  assert.deepEqual(asset(v2Schema, entry), [], "a v1 entry is a v2 entry");
  assert.deepEqual(asset(v2Schema, { ...entry, top }), []);
  assert.deepEqual(asset(v1Schema, { ...entry, top }), ["$.top is not allowed"]);
  assert.deepEqual(asset(v2Schema, { ...entry, top: { height: 0.76, width: 1.4 } }), ["$.top.depth is missing"]);
  assert.deepEqual(asset(v2Schema, { ...entry, top: { ...top, thickness: 0.05 } }), ["$.top.thickness is not allowed"]);

  const document = (schema: string, assets: unknown[]) => ({
    schema, units: "metre", up: "+Y", facing: "+Z", handedness: "right", origin: "footprint-base-center", assets,
    compositions: { square: { footprint: { width: 12, depth: 9 }, walkway: { min: [-1, 0, 0], max: [1, 2, 4.5] },
      items: [{ key: "settlement.props.table", variant: "default", translation: [2, 0, -2], yawDegrees: 90 }] } },
  });
  assert.deepEqual(conforms(v2Schema, document(SETTLEMENT_SELECTED_DESCRIPTOR_SCHEMA, [{ ...entry, top }]), v2Schema), []);
  assert.deepEqual(conforms(v1Schema, document(SETTLEMENT_SELECTED_DESCRIPTOR_SCHEMA, [entry]), v1Schema),
    ["$.schema is not settlement-props-descriptor-v1"]);
  assert.deepEqual(conforms(v2Schema, document("settlement-props-descriptor-v1", [entry]), v2Schema),
    ["$.schema is not settlement-props-descriptor-v2"]);
});

test("selected props reject a bad crop seed or a stale replay before Blender runs", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "settlement-replay-"));
  try {
    await assert.rejects(buildSelectedSettlementProp({ outDir, prop: "haystack", cropSeed: 42 }), /vegetable bed/);
    await assert.rejects(buildSelectedSettlementProp({ outDir, prop: "vegetable-bed", cropSeed: -1 }), /unsigned/);
    await assert.rejects(buildSelectedSettlementProp({ outDir, prop: "vegetable-bed", replay: { prop: "haystack" } }), /replay differs/);
    const invalid = selectedCli("--prop", "square", "--out", outDir);
    assert.equal(invalid.exitCode, 1);
    assert.match(invalid.stderr.toString(), /Unknown settlement prop: square/);
    assert.equal(invalid.stdout.byteLength, 0);
    assert.deepEqual(await readdir(outDir), []);
  } finally { await rm(outDir, { recursive: true, force: true }); }
});

test("the producer lists every stand-alone prop with only its real parameter schema", () => {
  const result = selectedCli("catalog");
  assert.equal(result.exitCode, 0, result.stderr.toString());
  const catalog = JSON.parse(result.stdout.toString());
  assert.equal(catalog.schema, "settlement-prop-catalog-v1");
  assert.deepEqual(catalog.assets.map(({ id }: { id: string }) => id), [...SETTLEMENT_PROPS]);
  for (const asset of catalog.assets) {
    assert.equal(asset.family, SETTLEMENT_FAMILY[asset.id as keyof typeof SETTLEMENT_FAMILY]);
    assert.equal(asset.key, `settlement.props.${asset.id}`);
    if (["table", "bench", "stool"].includes(asset.id)) {
      assert.equal(asset.parameterSchema["x-opt-in"], true);
      assert.equal(asset.parameterSchema.additionalProperties, false);
      assert.deepEqual(Object.keys(asset.parameterSchema.properties).sort(), [
        "beamThickness", "height", "length", "plankCount", "plankThickness", "runner", "seed", "splay", "taper", "width",
      ]);
      continue;
    }
    assert.deepEqual(asset.parameterSchema, {
      type: "object", additionalProperties: false,
      properties: asset.id === "vegetable-bed" ? { cropSeed: { type: "integer", minimum: 0, maximum: 4294967295, default: 1402 } } : {},
    });
  }
});

test("the advertised budgets admit the most detailed selected furniture", {
  skip: process.env.BLENDER_TESTS !== "1" || !process.env.ASSET_TOOLING_BLENDER, timeout: 240_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "settlement-furniture-"));
  try {
    const catalog = JSON.parse(selectedCli("catalog").stdout.toString());
    for (const prop of ["table", "bench", "stool"] as const) {
      const { triangleBudget, parameterSchema } = catalog.assets.find(({ id }: { id: string }) => id === prop);
      const { plankCount } = parameterSchema.properties;
      const result = await buildSelectedSettlementProp({
        outDir: path.join(outDir, prop), prop, furniture: { plankCount: plankCount.maximum, runner: prop === "table" },
      });
      const document = await new NodeIO().readBinary(await readFile(result.model.path));
      const triangles = document.getRoot().listMeshes().flatMap(mesh => mesh.listPrimitives())
        .reduce((sum, primitive) => sum + (primitive.getIndices() ?? primitive.getAttribute("POSITION"))!.getCount() / 3, 0);
      assert.equal(triangles, result.descriptor.triangles);
      assert.ok(triangles > 0 && triangles <= triangleBudget, `${prop} has ${triangles} triangles for a budget of ${triangleBudget}`);
      assert.deepEqual(conforms(v2Schema.$defs.asset, result.descriptor, v2Schema), [], `${prop} is a v2 descriptor entry`);
      if (prop === "table") {
        assert.ok(result.descriptor.top.height > 0 && result.descriptor.top.width > 0 && result.descriptor.top.depth > 0);
        assert.ok(conforms(v1Schema.$defs.asset, result.descriptor, v1Schema).includes("$.top is not allowed"), "top is v2-only");
      }
    }
  } finally { await rm(outDir, { recursive: true, force: true }); }
});

test("selected prop CLI exports verified models and replays one prop independently", {
  skip: !process.env.ASSET_TOOLING_BLENDER, timeout: 240_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "settlement-selected-"));
  const build = (...args: string[]) => {
    const result = selectedCli(...args);
    assert.equal(result.exitCode, 0, result.stderr.toString());
    return JSON.parse(result.stdout.toString());
  };
  try {
    for (const prop of ["crate", "bed", "bench", "footbridge", "vegetable-bed"] as const) {
      const workspace = path.join(outDir, prop);
      const selected = build("--prop", prop, "--out", workspace);
      assert.equal(selected.generation.executed, 1);
      assert.equal(selected.generation.reused, 0);
      const bytes = await readFile(selected.model.path);
      const document = await new NodeIO().readBinary(bytes);
      assert.equal(sha256Bytes(bytes), selected.model.sha256);
      assert.equal(bytes.byteLength, selected.model.byteLength);
      assert.ok(document.getRoot().listTextures().length > 0);
      assert.ok(document.getRoot().listTextures().every((texture) => texture.getMimeType() === "image/png"));
      assert.deepEqual(document.getRoot().listMaterials().map((material) => material.getName()).sort(), selected.model.materials);
      for (const file of ["recipe", "descriptor", "lineage", "receipt"] as const) {
        const content = await readFile(selected[file]);
        assert.deepEqual(selected.artifacts[file], { sha256: sha256Bytes(content), byteLength: content.byteLength });
      }
      const receipt = JSON.parse(await readFile(selected.receipt, "utf8"));
      const lineage = JSON.parse(await readFile(selected.lineage, "utf8"));
      const descriptor = JSON.parse(await readFile(selected.descriptor, "utf8"));
      assert.equal(receipt.assetId, settlementKey(prop));
      assert.equal(lineage.prop.sha256, selected.model.sha256);
      assert.equal(receipt.output.sha256, lineage.prop.metadata.sourceSha256);
      assert.equal(receipt.inputs.script.sha256, lineage.recipe.source.sha256);
      assert.equal(receipt.inputs.outpost.sha256, lineage.recipe.source.outpost.sha256);
      assert.equal(receipt.inputs.common.sha256, lineage.recipe.source.common.sha256);
      assert.equal(receipt.parameters.blenderVersion, selected.blenderVersion);
      assert.equal(descriptor.triangles, selected.model.triangles);
      assert.equal(descriptor.key, settlementKey(prop));
      assert.equal(selected.descriptorSchema, SETTLEMENT_SELECTED_DESCRIPTOR_SCHEMA);
      // Without furniture settings a selected entry has no v2-only field, so it still reads as a v1 entry.
      for (const schema of [v1Schema, v2Schema]) assert.deepEqual(conforms(schema.$defs.asset, descriptor, schema), [], schema.$id);
      const tar = await readFile(selected.tar);
      assert.equal(tar.byteLength, selected.tarByteLength);
      const { manifest } = await verifyAssetBundleTar(tar, { sha256: selected.tarSha256, ref: selected.exportRef });
      assert.equal(manifest.assets.length, 1);
      assert.equal(manifest.assets[0]!.key, settlementKey(prop));
      assert.equal(manifest.assets[0]!.observations.triangles, selected.model.triangles);
      assert.ok(manifest.assets[0]!.resources.some((resource) => resource.mediaType === "image/ktx2"));

      if (prop === "vegetable-bed") {
        const clean = build("--recipe", selected.recipe, "--out", path.join(outDir, "replay"));
        assert.equal(clean.generation.executed, 1);
        assert.deepEqual(await readFile(clean.model.path), bytes);
        assert.deepEqual(await readFile(clean.tar), tar);
        assert.deepEqual(await readFile(clean.receipt), await readFile(selected.receipt));
        const spec = path.join(path.dirname(clean.receipt), "asset.json");
        assert.equal((await verifyAsset(spec)).status, "exact");
        const rawGlb = path.join(path.dirname(clean.receipt), receipt.output.path);
        await writeFile(rawGlb, Buffer.from("corrupt"));
        const verifyCorrupt = await verifyAsset(spec);
        assert.equal(verifyCorrupt.status, "drift");
        assert.equal(verifyCorrupt.checks?.acceptedOutputMatchesReceipt, false);

        const changed = build("--prop", prop, "--crop-seed", "81", "--out", workspace);
        assert.equal(changed.generation.executed, 1);
        assert.notEqual(changed.model.sha256, selected.model.sha256);
        const repeated = build("--recipe", changed.recipe, "--out", workspace);
        assert.equal(repeated.generation.reused, 1);
        assert.equal(repeated.tarSha256, changed.tarSha256);
        const original = build("--recipe", clean.recipe, "--out", workspace);
        assert.equal(original.generation.reused, 1);
        assert.equal(original.tarSha256, selected.tarSha256);
        const corruptRecipe = { ...lineage.recipe, source: { ...lineage.recipe.source, sha256: "0".repeat(64) } };
        const corruptPath = path.join(outDir, "corrupt.json");
        await writeFile(corruptPath, JSON.stringify(corruptRecipe));
        const rejected = selectedCli("--recipe", corruptPath, "--out", workspace);
        assert.equal(rejected.exitCode, 1);
        assert.match(rejected.stderr.toString(), /replay differs/);
      }
    }
  } finally { await rm(outDir, { recursive: true, force: true }); }
});

test("the release palette preserves triangle corners and effective tint while sharing shader state", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "settlement-palette-"));
  try {
    const io = new NodeIO();
    const document = new Document();
    const buffer = document.createBuffer();
    const mesh = document.createMesh();
    document.createScene().addChild(document.createNode().setMesh(mesh));
    const tints = [[0.15, 0.3, 0.4, 1], [0.35, 0.2, 0.6, 1], [0.2, 0.4, 0.1, 1]] as const;
    for (const [i, tint] of tints.entries()) {
      const offset = i * 2;
      const primitive = document.createPrimitive();
      primitive.setAttribute("POSITION", document.createAccessor().setBuffer(buffer).setType("VEC3")
        .setArray(new Float32Array([offset, 0, 0, offset + 1, 0, 0, offset, 1, 0])));
      primitive.setAttribute("TEXCOORD_0", document.createAccessor().setBuffer(buffer).setType("VEC2")
        .setArray(new Float32Array([0, 0, 1, 0, 0, 1])));
      primitive.setAttribute("COLOR_0", document.createAccessor().setBuffer(buffer).setType("VEC3")
        .setArray(new Float32Array([0.75, 0.5, 1, 0.75, 0.5, 1, 0.75, 0.5, 1])));
      primitive.setMaterial(document.createMaterial(`tint-${i}`).setBaseColorFactor([...tint])
        .setMetallicFactor(0).setRoughnessFactor(i === 2 ? 0.85 : 0.9));
      mesh.addPrimitive(primitive);
    }
    const original = await io.writeBinary(document);
    const { asset } = await storeAssetObject(outDir, { bytes: original, kind: "scene", mediaType: "model/gltf-binary" });
    const [packed] = await packSettlementRelease(outDir, [{ asset, document, observations: {} }]);
    const released = await io.readBinary(await resolveAssetObject(outDir, packed!));
    const primitives = released.getRoot().listMeshes()[0]!.listPrimitives();
    assert.equal(primitives.length, 2, "only equal shader states share a draw");
    const corners = [];
    for (const primitive of primitives) {
      assert.equal(primitive.getAttribute("TEXCOORD_0"), null);
      const material = primitive.getMaterial()!;
      const position = primitive.getAttribute("POSITION")!;
      const rgb = primitive.getAttribute("COLOR_0")!;
      for (const index of primitive.getIndices()!.getArray()!) {
        const xyz = position.getElement(index, []);
        const i = Math.floor(xyz[0]! / 2);
        corners.push(xyz);
        assert.ok(Math.abs(material.getRoughnessFactor() - (i === 2 ? 0.85 : 0.9)) < 1e-6);
        for (const [channel, value] of rgb.getElement(index, []).slice(0, 3).entries()) {
          const expected = tints[i]![channel]! * [0.75, 0.5, 1][channel]!;
          assert.ok(Math.abs(value * material.getBaseColorFactor()[channel]! - expected) < 0.002);
        }
      }
    }
    assert.deepEqual(corners.sort(), [[0, 0, 0], [0, 1, 0], [1, 0, 0], [2, 0, 0], [2, 1, 0],
      [3, 0, 0], [4, 0, 0], [4, 1, 0], [5, 0, 0]]);
    assert.deepEqual(new Uint8Array(await resolveAssetObject(outDir, asset)), original);
  } finally { await rm(outDir, { recursive: true, force: true }); }
});

test("the settlement recipe builds verified props within budget that share the kit textures and keep the square's walkway clear", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 1_200_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "settlement-props-"));
  try {
    const built = await buildSettlementProps({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    assert.deepEqual(kitBudgetViolations(await kitCost(built.bundleDir), kitBudget({ materials: 20, textureMemoryMB: 4, downloadMB: 6.5 })), []);
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    const entries = manifest.assets.map((entry) => `${entry.key}#${entry.variant}`).sort();
    const fenceLevels = ["lod1"].map((variant) => `${settlementKey("fence")}#${variant}`);
    assert.deepEqual(entries, [...SETTLEMENT_PROPS.map((prop) => `${settlementKey(prop)}#default`), ...fenceLevels].sort());
    const d = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, "settlement.props.stall", "default", SETTLEMENT_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    const schema = JSON.parse(await readFile(schemaUrl, "utf8"));
    assert.deepEqual(conforms(schema, d, schema), []);
    const asset = Object.fromEntries(d.assets.map((a: any) => [a.role, a]));

    // Wood, stone and shingle from the Outpost kit (colour, normal and ORM each), as KTX2 and stored once.
    const textures = (await readdir(path.join(built.bundleDir, "resources"))).filter((name) => /\.(ktx2|png|jpe?g)$/.test(name));
    assert.deepEqual([...new Set(textures.map((name) => path.extname(name)))], [".ktx2"]);
    const resourcesOf = (entry: typeof manifest.assets[number]) =>
      entry.resources.filter(file => file.mediaType === "image/ktx2").map(file => file.path);
    const ownTextures = new Set([settlementKey("vegetable-bed"), settlementKey("haystack"), settlementKey("fence")]);
    const shared = new Set(manifest.assets.filter(entry => !ownTextures.has(entry.key)).flatMap(resourcesOf));
    assert.equal(shared.size, 9, "ordinary props still share the nine Outpost textures");
    // The fence (#970) draws one material with its own baked maps, the same three at every level.
    const fences = manifest.assets.filter(entry => entry.key === settlementKey("fence"));
    const fenceMaps = new Set(fences.flatMap(resourcesOf));
    assert.equal(fenceMaps.size, 3, "every fence level reads the one bake");
    assert.ok([...fenceMaps].every(file => !shared.has(file)));
    for (const entry of fences) {
      const { materials, meshes } = JSON.parse(await readFile(path.join(built.bundleDir, entry.path), "utf8"));
      assert.deepEqual(materials.map((material: any) => [material.name, material.extras?.normalMapSpace]), [["settlement-fence", "object"]], entry.variant);
      assert.ok(materials[0].occlusionTexture && materials[0].normalTexture && !materials[0].doubleSided, entry.variant);
      // mmorpg's native client reads only TEXCOORD_0, so colour and bake share it.
      assert.deepEqual(meshes.flatMap((mesh: any) => mesh.primitives.map((primitive: any) => Object.keys(primitive.attributes).sort())), [["NORMAL", "POSITION", "TEXCOORD_0"]], entry.variant);
    }
    const hay = manifest.assets.find(entry => entry.key === settlementKey("haystack"))!;
    assert.ok(resourcesOf(hay).some(file => !shared.has(file)), "the haystack carries its own directional fibre texture");
    assert.equal(textures.length, new Set(manifest.assets.flatMap(resourcesOf)).size);

    for (const prop of SETTLEMENT_PROPS) {
      const a = asset[prop];
      assert.ok(a.triangles <= SETTLEMENT_TRIANGLE_BUDGET[prop], `${prop}: ${a.triangles} triangles`);
      assert.equal(a.family, SETTLEMENT_FAMILY[prop]);
      // The footbridge's ends rest on the ground; its trestles reach 1.6 m down into a stream bed (#651). The jetty's
      // piles reach 1.2 m below the water line into the bed (#675). The fence's posts stand 0.3 m in the ground (#970).
      const below = prop === "footbridge" ? 1.6 : prop === "jetty" ? 1.2 : prop === "fence" ? 0.3 : 0;
      assert.ok(Math.abs(a.bounds.min[1] + below) < 1e-3, `${prop} stands on the ground`);
    }
    // The scarecrow, the weather vane (#695), the village machinery (#699), the spit, the potter's wheel and the shop signs (#703)
    // ship their loops as named node-animation clips, no skin; nothing else animates.
    for (const prop of SETTLEMENT_PROPS) {
      const clips = Object.fromEntries(built.documents[prop].getRoot().listAnimations().map((a) => {
        const end = Math.max(...a.listSamplers().map((s) => s.getInput()!.getMaxNormalized([])[0]!));
        return [a.getName(), Math.round(end * 1000) / 1000];
      }));
      assert.deepEqual(clips, SETTLEMENT_CLIPS[prop] ?? {}, prop);
      const entry = manifest.assets.find((e) => e.key === settlementKey(prop))!;
      assert.deepEqual(entry.observations.animations, Object.keys(SETTLEMENT_CLIPS[prop] ?? {}), `${prop} keeps its clips in the bundle`);
      assert.equal(entry.observations.skins, 0);
    }
    // The forge's and the spit roast's coal beds glow (#699, #703).
    for (const prop of ["forge", "spit-roast"] as const) {
      const ember = built.documents[prop].getRoot().listMaterials().find((m) => m.getName() === "outpost-ember");
      assert.ok(ember && ember.getEmissiveFactor()[0]! > 0.5, `the ${prop}'s ember is emissive`);
    }
    // The footbridge's deck is level 0.55 m up between its sloped ends, and its rails run its length.
    const deck = asset.footbridge.collisionProxies.find((p: any) => p.name === "deck");
    assert.ok(Math.abs(deck.center[1] + deck.size[1] / 2 - 0.55) < 1e-6 && deck.size[2] === 6.6);
    assert.deepEqual(asset.footbridge.collisionProxies.map((p: any) => p.name), ["deck", "ramp-back", "ramp-front", "rail-left", "rail-right"]);
    // The fence fills its 2 m module exactly, so segments chain; crates stack.
    assert.deepEqual([asset.fence.bounds.min[0], asset.fence.bounds.max[0]], [-1, 1]);
    // Its collision box and module are the ones mmorpg's zone already collides with, and the model stays inside them.
    assert.deepEqual(asset.fence.module, { width: 2, height: 1.14 });
    assert.deepEqual(asset.fence.collisionProxies, [{ name: "fence", tag: "solid", center: [0, 0.57, 0], size: [2, 1.14, 0.16] }]);
    assert.ok(asset.fence.bounds.min[2] >= -0.08 && asset.fence.bounds.max[2] <= 0.08 && asset.fence.bounds.max[1] <= 1.14 + 1e-6);
    assert.deepEqual(asset.fence.lods.levels.map((level: any) => level.variant), ["default", "lod1"]);
    assert.deepEqual(d.assets.filter((a: any) => a.lods).map((a: any) => a.role), ["fence"]);
    assert.ok(Math.abs(asset.crate.stackTop - asset.crate.bounds.max[1]) < 1e-6);
    assert.ok(asset["lantern-post"].light.position[1] > 2 && asset.signpost.sign.board.min[1] > 1.6, "lantern and sign hang above head height");

    // The square: every item is a bundle entry, every family is placed, items stay in the footprint and out of the walkway.
    const square = d.compositions.square;
    const families = new Set<string>();
    for (const item of square.items) {
      assert.ok(entries.includes(`${item.key}#${item.variant}`), item.key);
      const a = asset[item.key.split(".").pop()];
      families.add(a.family);
      for (const p of a.collisionProxies) {
        const box = placedBox({ min: p.center.map((c: number, k: number) => c - p.size[k] / 2), max: p.center.map((c: number, k: number) => c + p.size[k] / 2) }, item.translation, item.yawDegrees);
        assert.ok(!overlaps(box, square.walkway), `${item.key} at ${item.translation} blocks the walkway`);
        assert.ok(box.min[0] >= -square.footprint.width / 2 - 1e-6 && box.max[0] <= square.footprint.width / 2 + 1e-6
          && box.min[2] >= -square.footprint.depth / 2 - 1e-6 && box.max[2] <= square.footprint.depth / 2 + 1e-6, `${item.key} at ${item.translation} leaves the footprint`);
      }
    }
    assert.deepEqual([...families].sort(), ["dressing", "market", "street"]);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
