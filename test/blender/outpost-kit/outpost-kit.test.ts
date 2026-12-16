// Greyhaven Outpost building kit (#366, docs/outpost-kit.md): the scripted Blender recipe builds a verified
// gltf-resources-v1 bundle whose wall modules sit on the 2 m grid, whose doorway stays open for the door
// leaf, whose roof modules have a slate variant, whose compositions fill mmorpg's house and smithy
// footprints and whose textures are stored once. The build skips unless ASSET_TOOLING_BLENDER names
// a Blender (the hosted blender-script job).
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import type { Document } from "@gltf-transform/core";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import {
  OUTPOST_COMPOSITIONS, OUTPOST_DESCRIPTOR_ATTACHMENT, OUTPOST_DESCRIPTOR_SCHEMA, OUTPOST_FOOTINGS, OUTPOST_FOUNDATION_HEIGHTS, OUTPOST_IMPOSTOR_TRIANGLES,
  OUTPOST_MODULES, OUTPOST_PARTS, OUTPOST_RELEASE, OUTPOST_ROOF_PARTS, OUTPOST_STEP_TREADS, outpostImpostor, outpostLevelVariant, outpostTriangleBudget,
  OUTPOST_WEAR_TEXTURES, buildOutpostKit, createOutpostAssetSpec, outpostKey, outpostRuns,
} from "../../../scripts/build-outpost-kit.ts";
import { checkLodChain, type LodChain } from "../../../src/kit-lod-policy.js";

type Box = { min: number[]; max: number[] };
const overlaps = (a: Box, b: Box, epsilon = 1e-6) => [0, 1, 2].every((k) => a.min[k]! < b.max[k]! - epsilon && b.min[k]! < a.max[k]! - epsilon);
const proxyBox = (p: { center: number[]; size: number[] }): Box => ({ min: p.center.map((c, k) => c - p.size[k]! / 2), max: p.center.map((c, k) => c + p.size[k]! / 2) });
const schemaUrl = new URL("../../../schemas/outpost-kit-descriptor-v2.schema.json", import.meta.url);

/** The subset of JSON Schema the descriptor schema uses: const, enum, type, required, additionalProperties, items, $ref. */
function conforms(schema: any, value: any, root: any, at = "$"): string[] {
  if (schema.$ref) return conforms(root.$defs[schema.$ref.split("/").pop()], value, root, at);
  if ("const" in schema) return value === schema.const ? [] : [`${at} is not ${schema.const}`];
  if (schema.enum) return schema.enum.includes(value) ? [] : [`${at} is not one of ${schema.enum}`];
  if (schema.type === "boolean") return typeof value === "boolean" ? [] : [`${at} is not a boolean`];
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

/** Every vertex of a document in its module frame; with `material`, of the primitives whose material name starts with it. */
function vertices(document: Document, material = ""): number[][] {
  const out: number[][] = [];
  for (const node of document.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const m = node.getWorldMatrix();
    for (const primitive of mesh.listPrimitives()) {
      if (!(primitive.getMaterial()?.getName() ?? "").startsWith(material)) continue;
      const position = primitive.getAttribute("POSITION")!, p: number[] = [0, 0, 0];
      for (let i = 0; i < position.getCount(); i += 1) {
        position.getElement(i, p);
        out.push([0, 1, 2].map((k) => m[k]! * p[0]! + m[4 + k]! * p[1]! + m[8 + k]! * p[2]! + m[12 + k]!));
      }
    }
  }
  return out;
}

/** A module-frame point turned by ``yaw`` degrees about +Y and moved by ``t``. */
const place = (p: number[], t: number[], yaw: number) => {
  const a = (yaw * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [p[0]! * c + p[2]! * s + t[0]!, p[1]! + t[1]!, -p[0]! * s + p[2]! * c + t[2]!];
};

test("the outpost spec runs the packaged recipe with exactly one module and an optional roof material", () => {
  const spec = createOutpostAssetSpec({ part: "roof", roof: "slate", scriptSha256: "a".repeat(64), commonSha256: "d".repeat(64), kitSha256: "e".repeat(64), blenderVersion: "5.2.2" });
  assert.deepEqual(spec.parameters, { blenderVersion: "5.2.2", arguments: { schemaVersion: 1, part: "roof", roof: "slate" } });
  assert.equal(spec.assetId, "outpost.kit.roof");
  assert.deepEqual(createOutpostAssetSpec({ part: "wall", scriptSha256: "a".repeat(64), commonSha256: "d".repeat(64), kitSha256: "e".repeat(64), blenderVersion: "5.2.2" }).parameters.arguments, { schemaVersion: 1, part: "wall" });
  assert.deepEqual(createOutpostAssetSpec({ part: "wall", wear: 0.5, scriptSha256: "a".repeat(64), commonSha256: "d".repeat(64), kitSha256: "e".repeat(64), blenderVersion: "5.2.2" }).parameters.arguments, { schemaVersion: 1, part: "wall", wear: 0.5 });
  assert.deepEqual(outpostRuns("wall").map((run) => run.variant), ["default"]);
  assert.deepEqual(outpostRuns("roof").map((run) => run.variant), ["default", "slate"]);
  assert.deepEqual(outpostRuns(outpostImpostor("house")).map((run) => run.variant), ["default", "slate"]);
  assert.equal(OUTPOST_MODULES.length, 16);
  // Socles (2 m, 1 m, corner, chimney) in eight heights and steps of one to four treads (#992).
  assert.equal(OUTPOST_FOOTINGS.length, 4 * 8 + 4);
  assert.deepEqual(OUTPOST_FOUNDATION_HEIGHTS, [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4]);
  assert.ok(OUTPOST_FOOTINGS.includes("foundation-corner-350") && OUTPOST_FOOTINGS.includes("steps-4"));
  assert.equal(OUTPOST_PARTS.length, 16 + 36);
  assert.deepEqual([outpostLevelVariant("default", "lod2"), outpostLevelVariant("slate", "lod2"), outpostLevelVariant("slate", "lod0")], ["lod2", "slate.lod2", "slate"]);
  assert.equal(OUTPOST_RELEASE, "outpost-kit", "one rolling release, never numbered");
});

test("the outpost-kit-descriptor-v2 schema names the descriptor and its keys", async () => {
  const schema = JSON.parse(await readFile(schemaUrl, "utf8"));
  assert.equal(schema.properties.schema.const, OUTPOST_DESCRIPTOR_SCHEMA);
  const key = new RegExp(schema.$defs.asset.properties.key.pattern);
  for (const part of [...OUTPOST_PARTS, ...OUTPOST_COMPOSITIONS.map(outpostImpostor)]) assert.ok(key.test(outpostKey(part)), part);
  assert.ok(conforms(schema, { schema: "outpost-kit-descriptor-v2" }, schema).length > 0, "an incomplete descriptor is rejected");
});

test("the outpost recipe builds a verified kit whose modules snap to the grid, keep the doorway open and fill the house and smithy footprints", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 1_200_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "outpost-kit-"));
  try {
    const built = await buildOutpostKit({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    const entries = manifest.assets.map((entry) => `${entry.key}#${entry.variant}`).sort();
    // Every module variant with its levels, both variants of each impostor, and the wear masks.
    const expected = [
      ...OUTPOST_PARTS.flatMap((part) => outpostRuns(part).flatMap((run) => Object.keys(built.levels[`${part}#${run.variant}`]!).map((variant) => `${outpostKey(part)}#${variant}`))),
      ...OUTPOST_COMPOSITIONS.flatMap((name) => ["default", "slate"].map((variant) => `${outpostKey(outpostImpostor(name))}#${variant}`)),
      "outpost.kit.wear-masks#default",
    ].sort();
    assert.ok(expected.length > 44 + 5 + 6 + 1 + 16 * 2);
    assert.deepEqual(entries, expected);
    const d = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, "outpost.kit.wall", "default", OUTPOST_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    const schema = JSON.parse(await readFile(schemaUrl, "utf8"));
    assert.deepEqual(conforms(schema, d, schema), []);
    const asset = Object.fromEntries(d.assets.map((a: any) => [a.role, a]));

    // Plaster, stone, wood, shingle and slate: colour, normal and ORM each, plus one wear mask each and one baked page
    // per impostor (both roof variants share it) and the far levels' page, all KTX2 and stored once, whatever level uses them; no PNG ships.
    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".png")).length, 0);
    assert.equal(resources.filter((name) => name.endsWith(".ktx2")).length, 15 + 5 + 3 + 1);
    const masks = JSON.parse(await readFile(path.join(built.bundleDir, manifest.assets.find((entry) => entry.key === "outpost.kit.wear-masks")!.path), "utf8"));
    assert.deepEqual(masks.materials.map((m: { name: string }) => m.name).sort(), OUTPOST_WEAR_TEXTURES.map((name) => `outpost-wear-${name}`).sort());
    assert.deepEqual(masks.extensionsRequired, ["KHR_texture_basisu"]);
    // Roof masks carry A, each unit's recess for shader-dropped units (UASTC RGBA); the others are RGB.
    const maskDir = path.dirname(path.join(built.bundleDir, manifest.assets.find((entry) => entry.key === "outpost.kit.wear-masks")!.path));
    for (const m of masks.materials as { name: string; pbrMetallicRoughness: { baseColorTexture: { index: number } } }[]) {
      const source = masks.textures[m.pbrMetallicRoughness.baseColorTexture.index].extensions.KHR_texture_basisu.source;
      const ktx2 = await readFile(path.join(maskDir, masks.images[source].uri));
      const dfd = ktx2.readUInt32LE(48), channel = ktx2[dfd + 4 + 24 + 3]! & 15;   // first sample's channel type
      assert.equal(channel, /-(shingle|slate)$/.test(m.name) ? 3 : 0, `${m.name}: UASTC ${channel === 3 ? "RGBA" : "RGB"}`);
    }

    // Budgets for the Greyhaven camera.
    for (const part of OUTPOST_PARTS) assert.ok(asset[part].triangles <= outpostTriangleBudget(part), `${part}: ${asset[part].triangles} triangles`);

    // Wall modules fill their grid width, stand 3.6 m high and lie behind the outer face (plinth and trim
    // stand a little proud of it).
    for (const [part, width] of [["wall", 2], ["wall-half", 1], ["wall-window", 2], ["wall-door", 2], ["wall-hearth", 3]] as const) {
      const a = asset[part];
      assert.ok(Math.abs(a.bounds.min[0] + width / 2) < 1e-6 && Math.abs(a.bounds.max[0] - width / 2) < 1e-6, `${part} spans its module`);
      assert.ok(Math.abs(a.bounds.max[1] - 3.6) < 1e-6 || part === "wall-door", `${part} is 3.6 m high`);
      // The hearth wall's fireplace stands in the room, in front of its inner face.
      assert.ok(a.bounds.min[2] >= (part === "wall-hearth" ? -1.2 : -0.32) - 1e-6, `${part} stays inside the wall thickness`);
      // A perpendicular wall has its outside plaster 40 mm behind the timber.
      // Neither the panel nor its inner skin may emerge through that surface.
      const plaster = vertices(built.documents[part]!, "outpost-plaster");
      assert.ok(plaster.length > 0);
      for (const sign of [-1, 1]) {
        const extent = Math.max(...plaster.map(point => sign * point[0]!));
        assert.ok(extent < width / 2 - .04 && extent > width / 2 - .09, `${part} plaster must end behind the post`);
      }
      // #1009: neighbours meet flush on one shared post. At each joint the outer face (z 0) runs right to the end from
      // the sill beam to the top plate, and the plinth's face (z 0.02) too, with no bevel to leave a groove between them.
      const points = vertices(built.documents[part]);
      for (const end of [-width / 2, width / 2]) {
        const at = (z: number) => points.filter((p) => Math.abs(p[0]! - end) < 1e-5 && Math.abs(p[2]! - z) < 1e-5).map((p) => p[1]!);
        const face = at(0), plinth = at(0.02);
        assert.ok(face.length && Math.min(...face) <= 0.52 && Math.max(...face) >= 3.58, `${part}: the frame's face reaches its joint at x = ${end}`);
        assert.ok(plinth.length && Math.min(...plinth) <= 0.04 && Math.max(...plinth) >= 0.46, `${part}: the plinth's face reaches its joint at x = ${end}`);
      }
    }

    // Nothing reaches into the doorway, and the closed leaf fits it.
    const doorway = asset["wall-door"].doorway;
    assert.deepEqual([doorway.width, doorway.height], [1.2, 2.2]);
    const clear: Box = { min: [doorway.min[0] + 1e-3, 1e-3, doorway.min[2] + 1e-3], max: [doorway.max[0] - 1e-3, doorway.max[1] - 1e-3, doorway.max[2] - 1e-3] };
    for (const v of vertices(built.documents["wall-door"])) assert.ok(!overlaps({ min: v, max: v }, clear, -1e-9), `wall-door vertex ${v} is inside the doorway`);
    for (const p of asset["wall-door"].collisionProxies) assert.ok(!overlaps(proxyBox(p), clear), `${p.name} stays out of the doorway`);
    const mount = asset["wall-door"].mount.translation, leaf = asset.door.leafBounds;
    assert.ok(mount[0] + leaf.min[0] >= doorway.min[0] && mount[0] + leaf.max[0] <= doorway.max[0], "the closed leaf fits the doorway's width");
    assert.ok(mount[1] + leaf.max[1] <= doorway.max[1] && mount[1] >= 0, "the closed leaf fits the doorway's height");
    assert.ok(mount[2] + leaf.min[2] >= doorway.min[2] && mount[2] + leaf.max[2] <= doorway.max[2], "the closed leaf stays inside the wall");
    assert.equal(asset.door.hinge.node, "hinge");

    // Roof UVs: V runs on down the slope, a 1 m tile per four courses, so floor(uv) tells a roof's tiles apart.
    for (const part of OUTPOST_ROOF_PARTS) {
      let top = -Infinity;
      for (const mesh of built.documents[part]!.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
        if (!/^outpost-(shingle|slate)/.test(p.getMaterial()?.getName() ?? "")) continue;
        const uv = p.getAttribute("TEXCOORD_0")!, t = [0, 0];
        for (let i = 0; i < uv.getCount(); i += 1) top = Math.max(top, uv.getElement(i, t)[1]!);
      }
      assert.ok(top > 3, `${part}: V reaches ${top}, not one tile per four courses down the slope`);
    }

    // #1009: the eave fascias' faces run right to every roof joint, square, so neighbouring roof sections meet flush.
    for (const [part, ends] of [["roof", [-1, 1]], ["roof-half", [-0.5, 0.5]], ["roof-wide", [-1, 1]], ["roof-verge", [0]], ["roof-wide-verge", [0]]] as const) {
      const fascia = vertices(built.documents[part]!, "outpost-timber").filter((p) => p[1]! > 3.3 && p[1]! < 3.5);
      const face = Math.max(...fascia.map((p) => Math.abs(p[2]!)));
      for (const end of ends) {
        const atEnd = fascia.filter((p) => Math.abs(p[0]! - end) < 1e-5).map((p) => Math.abs(p[2]!));
        assert.ok(atEnd.length && Math.abs(Math.max(...atEnd) - face) < 1e-5, `${part}: the fascia's face reaches its joint at x = ${end}`);
      }
    }

    // Roof variants share the geometry; the ridge clears the wall top.
    for (const part of OUTPOST_ROOF_PARTS) {
      assert.deepEqual(asset[part].variants.map((v: any) => v.material), ["shingle", "slate"]);
      assert.equal(new Set(asset[part].variants.map((v: any) => v.triangles)).size, 1);
    }
    assert.ok(asset.roof.roof.ridgeTop > 5.4 && asset.roof.roof.ridgeTop < 5.7);
    assert.ok(asset.chimney.bounds.max[1] > asset.roof.roof.ridgeTop + 0.5, "the chimney clears the ridge");

    // A solid wall behind the house chimney replaces the window without changing its collision proxy (#1052).
    assert.deepEqual(asset.wall.collisionProxies, asset["wall-window"].collisionProxies);

    // Compositions: every item is a kit entry; the walls of each side lie on the footprint's edge and fill it.
    for (const [name, { footprint, items }] of Object.entries<any>(d.compositions)) {
      const hx = footprint.width / 2, hz = footprint.depth / 2;
      for (const item of items) assert.ok(entries.includes(`${item.key}#${item.variant}`), `${name}: ${item.key}#${item.variant}`);
      const walls = items.filter((item: any) => ["wall", "wall-half", "wall-window", "wall-door", "wall-hearth"].some((p) => item.key === outpostKey(p as any)));
      for (const [axis, half, other] of [[2, hz, hx], [2, -hz, hx], [0, hx, hz], [0, -hx, hz]] as const) {
        const side = walls.filter((item: any) => Math.abs(item.translation[axis] - half) < 1e-6);
        const width = side.reduce((sum: number, item: any) => sum + asset[item.key.split(".").pop()].module.width, 0);
        assert.ok(Math.abs(width - other * 2) < 1e-6, `${name}: the side at ${axis === 2 ? "z" : "x"} = ${half} is filled (${width} m)`);
        for (const item of side) {
          const outward = place([0, 0, 1], [0, 0, 0], item.yawDegrees);
          assert.ok(Math.abs(outward[axis]! - Math.sign(half)) < 1e-6, `${name}: ${item.key} at ${item.translation} faces outwards`);
        }
      }
      // The door hangs in its doorway (the farmhouse's stays open), and the doorway is on the front (+Z).
      const door = items.find((item: any) => item.key === "outpost.kit.door");
      const wallDoor = items.find((item: any) => item.key === "outpost.kit.wall-door");
      if (name === "farmhouse") assert.equal(door, undefined, "the farmhouse's front doorway is open");
      else {
        const hinge = place(mount, wallDoor.translation, wallDoor.yawDegrees);
        assert.ok(hinge.every((c, k) => Math.abs(c - door.translation[k]) < 1e-6) && door.yawDegrees === wallDoor.yawDegrees, `${name}: the door is mounted`);
      }
      assert.ok(Math.abs(wallDoor.translation[2] - hz) < 1e-6, `${name}: the doorway faces +Z`);
    }

    // The farmhouse (#685): 8 x 7 m under the wide roof, the hearth on a gable under the chimney, and a partition
    // with a doorway that spans the 7 m depth between the eave walls and keeps its doorway clear.
    const farmhouse = d.compositions.farmhouse;
    assert.deepEqual(farmhouse.footprint, { width: 8, depth: 7 });
    const keys = farmhouse.items.map((item: any) => item.key.split(".").pop());
    assert.ok(!keys.includes("gable") && !keys.includes("roof") && keys.filter((k: string) => k === "gable-wide").length === 2);
    const hearth = farmhouse.items.find((item: any) => item.key === "outpost.kit.wall-hearth");
    const chimney = farmhouse.items.find((item: any) => item.key === "outpost.kit.chimney");
    assert.ok(Math.abs(hearth.translation[2] - chimney.translation[2]) < 1e-6 && Math.abs(hearth.translation[0] - chimney.translation[0]) < 1e-6, "the hearth stands in front of the chimney");
    const partition = farmhouse.items.find((item: any) => item.key === "outpost.kit.partition-door");
    assert.ok(Math.abs(partition.translation[0]) < 4 - 1 && Math.abs(Math.abs(partition.yawDegrees) - 90) < 1e-6, "the partition crosses the depth inside");
    assert.ok(Math.abs(asset["partition-door"].bounds.max[0] - asset["partition-door"].bounds.min[0] - (7 - 2 * 0.32)) < 0.05, "the partition spans between the eave walls");
    assert.ok(asset["partition-door"].doorway.width >= 0.9 && asset["partition-door"].doorway.height >= 2, "the partition's doorway admits a figure");
    assert.ok(asset["roof-wide"].roof.span === 7 && asset["gable-wide"].span === 7);
    assert.ok(asset.chimney.bounds.max[1] > asset["roof-wide"].roof.ridgeTop + 0.3, "the chimney clears the wide ridge");

    // Levels of detail (#960, #992): every module lists its levels, each at most half the one before; every authored
    // module has a lod1 and the larger ones the lod2 and lod3 cards on the shared outpost-far page; footings are
    // irreducible; the slate levels match the default's.
    for (const part of OUTPOST_PARTS) {
      const own = asset[part].levels as { level: "lod0" | "lod1" | "lod2" | "lod3"; variant: string; triangles: number }[];
      assert.equal(own[0]!.triangles, asset[part].triangles, part);
      own.forEach((level, index) => { if (index) assert.ok(level.triangles <= own[index - 1]!.triangles / 2, `${part} ${level.level}`); });
      if (OUTPOST_ROOF_PARTS.includes(part)) assert.deepEqual(Object.keys(built.levels[`${part}#slate`]!), own.map((level) => outpostLevelVariant("slate", level.level)));
      // Every coarser level carries tangents for the normal maps (#1009).
      for (const variant of outpostRuns(part).map((run) => run.variant)) for (const [name, levelled] of Object.entries(built.levels[`${part}#${variant}`]!)) {
        for (const p of levelled.getRoot().listMeshes().flatMap((m) => m.listPrimitives())) assert.ok(p.getAttribute("TANGENT"), `${part} ${name} has tangents`);
      }
      for (const level of own.filter((entry) => entry.level === "lod2" || entry.level === "lod3")) {
        assert.deepEqual(built.levels[`${part}#default`]![level.variant]!.getRoot().listMaterials().map((m) => m.getName()), ["outpost-far"], `${part} ${level.level}`);
      }
      if (OUTPOST_FOOTINGS.includes(part as never)) assert.deepEqual(own.map((level) => level.level), ["lod0"]);
    }
    for (const part of OUTPOST_MODULES) assert.ok(asset[part].levels.length >= 3, `${part} has levels`);
    for (const part of ["wall", "wall-window", "wall-door", "roof", "roof-wide", "gable", "chimney"]) assert.equal(asset[part].levels.length, 4, `${part} reaches lod3`);
    // Compositions: a chain down to a block impostor of at most 32 triangles, each level drawing its items' levels.
    for (const name of OUTPOST_COMPOSITIONS) {
      const composition = d.compositions[name], chain = composition.lodChain as LodChain;
      assert.deepEqual(checkLodChain(chain, { impostor: "required" }), [], name);
      assert.deepEqual(chain.levels.map((level) => level.level), ["lod0", "lod1", "lod2", "lod3", "impostor"]);
      assert.ok(!chain.levels[0]!.tiers.includes("low"), `${name}: the low tier draws lod0`);
      assert.ok(chain.levels.at(-1)!.triangles <= OUTPOST_IMPOSTOR_TRIANGLES);
      assert.equal(composition.impostor.key, outpostKey(outpostImpostor(name)));
      for (const level of ["lod1", "lod2", "lod3"] as const) {
        assert.equal(composition.itemLevels[level].length, composition.items.length);
        const sum = composition.items.reduce((total: number, item: any, at: number) => {
          const levelled = built.levels[`${item.key.split(".").pop()}#${item.variant}`]![outpostLevelVariant(item.variant, composition.itemLevels[level][at])]!;
          return total + levelled.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).reduce((n, p) => n + p.getIndices()!.getCount() / 3, 0);
        }, 0);
        assert.equal(sum, chain.levels.find((entry) => entry.level === level)!.triangles, `${name} ${level}`);
      }
      const impostor = asset[outpostImpostor(name)];
      assert.equal(impostor.category, "impostor");
      assert.deepEqual(impostor.variants.map((v: any) => v.material), ["shingle", "slate"]);
      assert.equal(impostor.collisionProxies.length, 0);
      // The block stands on the footprint and reaches the ridge.
      assert.ok(Math.abs(impostor.bounds.min[1]) < 1e-6 && impostor.bounds.max[1] > asset.roof.roof.ridgeTop);
    }

    // Footings (#992): socles under a wall module's frame, down to their height, in front of the plinth; corners; steps
    // a course per tread in front of the threshold. All of the kit's stone, with box collision.
    for (const height of OUTPOST_FOUNDATION_HEIGHTS) {
      const cm = String(Math.round(height * 100)).padStart(3, "0");
      for (const [kind, width] of [["foundation", 2], ["foundation-half", 1]] as const) {
        const a = asset[`${kind}-${cm}`];
        assert.equal(a.category, "foundation");
        assert.ok(Math.abs(a.bounds.min[0] + width / 2) < 1e-6 && Math.abs(a.bounds.max[0] - width / 2) < 1e-6, `${kind}-${cm} spans its module`);
        assert.ok(Math.abs(a.bounds.min[1] + height) < 1e-6 && Math.abs(a.bounds.max[1]) < 1e-6, `${kind}-${cm} reaches ${height} m down`);
        assert.equal(a.collisionProxies.length, 1);
      }
      const corner = asset[`foundation-corner-${cm}`];
      assert.ok(Math.abs(corner.bounds.min[1] + height) < 1e-6 && corner.bounds.min[0] >= -1e-6 && corner.bounds.min[2] >= -1e-6, "the corner fills the outer corner");
      const round = asset[`foundation-chimney-${cm}`];
      assert.ok(Math.abs(round.bounds.min[1] + height) < 1e-6 && round.bounds.min[0] <= asset.chimney.bounds.min[0] && round.bounds.max[2] >= asset.chimney.bounds.max[2] - 0.02, "the socle goes round the chimney's foot");
    }
    for (const treads of OUTPOST_STEP_TREADS) {
      const steps = asset[`steps-${treads}`];
      assert.equal(steps.category, "steps");
      assert.equal(steps.steps.treads, treads);
      assert.ok(Math.abs(steps.bounds.min[1] + 0.25 * treads) < 1e-6 && Math.abs(steps.bounds.max[1]) < 1e-6, `steps-${treads} drop ${0.25 * treads} m from the threshold`);
      assert.equal(steps.collisionProxies.length, treads + 1);
      assert.ok(steps.bounds.min[0] >= doorway.min[0] - 0.05 && steps.bounds.max[0] <= doorway.max[0] + 0.05, "the steps are as wide as the threshold");
    }
    for (const part of OUTPOST_FOOTINGS) {
      const materials = built.documents[part]!.getRoot().listMaterials().map((m) => m.getName());
      assert.deepEqual(materials, ["outpost-stone"], `${part} is the kit's stone`);
    }
    for (const name of OUTPOST_COMPOSITIONS) {
      const { footprint, foundations, steps, items } = d.compositions[name];
      const along = foundations.filter((f: any) => f.module === "foundation" || f.module === "foundation-half");
      const width = along.reduce((sum: number, f: any) => sum + (f.module === "foundation" ? 2 : 1), 0);
      assert.equal(width, 2 * (footprint.width + footprint.depth), `${name}: the socles fill every edge`);
      assert.equal(foundations.filter((f: any) => f.module === "foundation-corner").length, 4);
      const chimney = items.find((item: any) => item.key === "outpost.kit.chimney");
      assert.deepEqual(foundations.filter((f: any) => f.module === "foundation-chimney").map((f: any) => [f.translation, f.yawDegrees]), [[chimney.translation, chimney.yawDegrees]], `${name}: a socle under the chimney`);
      const wallDoor = items.find((item: any) => item.key === "outpost.kit.wall-door");
      assert.deepEqual(steps, [{ translation: wallDoor.translation, yawDegrees: wallDoor.yawDegrees }], `${name}: the steps stand at the doorway`);
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
