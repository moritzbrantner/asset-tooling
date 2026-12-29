// Limestone rocks (docs/limestone-rocks.md, #536): the recipe builds a verified gltf-resources-v1 bundle of eight pieces on
// one atlas, whose bodies survived decimation, whose rocks carry closed collision and whose LODs at least halve.
// The build skips unless ASSET_TOOLING_BLENDER names a Blender.
import test from "node:test";
import assert from "node:assert/strict";
import { assertMossSites, assertTrunk } from "../../attach-site-checks.ts";
import { assertConvexPieces, convexFit } from "../../convex-pieces-checks.ts";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { NodeIO, type Document } from "@gltf-transform/core";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { checkLodChain } from "../../../src/kit-lod-policy.js";
import {
  LIMESTONE_DESCRIPTOR_ATTACHMENT, LIMESTONE_KIT, LIMESTONE_LOD_CHAIN, LIMESTONE_LOD_DISTANCES, LIMESTONE_MATERIAL, LIMESTONE_PARTS, LIMESTONE_RELEASE, LIMESTONE_SCANS, buildLimestoneRocks,
  createLimestoneSpec, limestoneKey,
} from "../../../scripts/build-limestone-rocks.ts";
import { LIMESTONE_OUTCROPS } from "../../../src/limestone-outcrops.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";
import { SURFACE_MASK_ATTRIBUTE, takeRockSurface } from "../../../scripts/baked-rock-kit.ts";
import { KINDS, layoutProblems, wrongTexels } from "../../atlas-measure.ts";
import { parityProblems } from "../../oracle-parity.ts";
import { atlasParity } from "./atlas-parity.ts";

/** A piece's bundle variants: the chained pieces go down to lod3. */
const limestoneVariants = (part: string) => ["default", "lod1", "lod2", ...((LIMESTONE_LOD_CHAIN.parts as readonly string[]).includes(part) ? ["lod3"] : [])];

/** The signed volume enclosed by a document's triangles, in cubic metres. */
function enclosedVolume(document: Document): number {
  let volume = 0;
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const position = primitive.getAttribute("POSITION")!, indices = primitive.getIndices()!;
    const a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0];
    for (let i = 0; i < indices.getCount(); i += 3) {
      position.getElement(indices.getScalar(i), a);
      position.getElement(indices.getScalar(i + 1), b);
      position.getElement(indices.getScalar(i + 2), c);
      volume += (a[0]! * (b[1]! * c[2]! - b[2]! * c[1]!) - a[1]! * (b[0]! * c[2]! - b[2]! * c[0]!) + a[2]! * (b[0]! * c[1]! - b[1]! * c[0]!)) / 6;
    }
  }
  return Math.abs(volume);
}

/**
 * Each piece's footprint (width, depth, height) as the kit shipped it before the scans (#1139): worldgen places the pieces
 * by these (its `RockKind::shapes`), so the scans are fitted to them.
 */
const SHIPPED_FOOTPRINTS: Record<string, [number, number, number]> = {
  "outcrop-1": [12.06, 7.792, 4.462], "outcrop-2": [8.551, 5.91, 3.214], ledge: [11.973, 5.758, 1.836], "block-1": [5.137, 4.192, 2.255],
  "block-2": [3.126, 2.926, 1.453], "block-3": [2.572, 2.18, 0.963], "scree-1": [7.116, 4.612, 0.267], "scree-2": [4.271, 2.906, 0.195],
};
/**
 * The pieces still sculpted (#1139: scanned slabs stacked in courses read as heaps of plates), with the triangles per level.
 * Until the graph steps made them (#1239) they had 2000/960/466/212, 1800/863/423/192 and 1798/863/420/191.
 */
const SCULPTED: Record<string, number[]> = { "outcrop-1": [1999, 958, 468, 229], "outcrop-2": [1799, 862, 422, 205], ledge: [1799, 862, 421, 205] };

/** Every corner's position in triangle order: the shape, whatever happened to the maps and UVs. */
function corners(document: Document): number[] {
  return document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives()).flatMap((primitive) => {
    const position = primitive.getAttribute("POSITION")!;
    return Array.from(primitive.getIndices()!.getArray()!).flatMap((index) => position.getElement(index, []) as number[]);
  });
}

test("the limestone spec runs the packaged recipe for exactly one piece, with its scans", () => {
  const inputSha256 = Object.fromEntries(Object.keys(LIMESTONE_KIT.sources).map((name, index) => [name, index.toString(16).padStart(64, "0")]));
  const spec = createLimestoneSpec({ part: "ledge", scriptSha256: "a".repeat(64), outcropSha256: "b".repeat(64), gradeSha256: "c".repeat(64), scanSha256: "d".repeat(64), inputSha256, blenderVersion: "5.2.2" });
  assert.deepEqual(spec.parameters, { blenderVersion: "5.2.2", arguments: { schemaVersion: 1, part: "ledge" } });
  assert.equal(spec.assetId, "limestone-rocks.kit.ledge");
  assert.equal(LIMESTONE_RELEASE, "limestone-rocks", "one rolling release, never numbered");
  // Every scan arrives as its glTF, buffer and maps, each a catalogued CC0 source.
  for (const scan of Object.keys(LIMESTONE_SCANS)) {
    assert.equal(spec.inputs[`scan:${scan}:gltf`]!.path, `scan-${scan}-gltf.gltf`);
    assert.equal(spec.inputs[`scan:${scan}:bin`]!.path, `scan-${scan}-bin.bin`);
    assert.equal(spec.inputs[`scan:${scan}:diff`]!.path, `scan-${scan}-diff.jpg`);
  }
  assert.equal(spec.inputs.scan!.path, "rock_scan.py");
});

test("--surface picks the baked or layered build and defaults to baked", () => {
  const argv = ["bun", "build", "--surface", "layered", "--out", "x"];
  assert.equal(takeRockSurface(argv), "layered");
  assert.deepEqual(argv, ["bun", "build", "--out", "x"]);
  assert.equal(takeRockSurface(argv), "baked");
  assert.throws(() => takeRockSurface(["--surface", "painted"]), /--surface must be one of baked, layered/);
});

test("the recipe builds a verified kit on one atlas within its limits", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 2_400_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "limestone-rocks-"));
  try {
    const built = await buildLimestoneRocks({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual(manifest.assets.map((entry) => `${entry.key}#${entry.variant}`).sort(),
      LIMESTONE_PARTS.flatMap((part) => limestoneVariants(part).map((variant) => `${limestoneKey(part)}#${variant}`)).sort());

    // One material on one atlas: colour, normal and roughness, KTX2 and stored once, inside the kit's cost limit.
    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".png") || name.endsWith(".jpg")).length, 0);
    assert.equal(resources.filter((name) => name.endsWith(".ktx2")).length, 3);
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual(cost.materials, [LIMESTONE_MATERIAL]);
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS[LIMESTONE_RELEASE]!), []);

    const d = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, limestoneKey(LIMESTONE_PARTS[0]), "default", LIMESTONE_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    assert.equal(d.assets.length, LIMESTONE_PARTS.length);
    // mmorpg's lit material needs both, or a piece renders black up close.
    for (const part of LIMESTONE_PARTS) for (const mesh of built.documents[part].getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
      assert.ok(primitive.getAttribute("COLOR_0") && primitive.getAttribute("TANGENT"), `${part} has vertex colours and tangents`);
    }
    // Every level of every piece wears the same material: Worldgen draws the whole kit with the first piece's.
    const materials = new Set<string>();
    for (const file of await readdir(path.join(built.bundleDir, "scenes"), { recursive: true })) {
      if (file.endsWith(".gltf")) for (const material of JSON.parse(await readFile(path.join(built.bundleDir, "scenes", file), "utf8")).materials) materials.add(JSON.stringify(material));
    }
    assert.equal(materials.size, 1, [...materials].join("\n"));
    // The blocks and the scree are built from the scans (#1139) and name the scan members they took; every piece keeps the
    // footprint it shipped with, and every catalogued scan serves a piece.
    // The sculpted pieces are what their steps made (#1239), which a Studio graph with the same settings gives byte for byte.
    const steps = (built.lineage as { steps: Record<string, Record<string, { group: string; cacheKey: string }>> }).steps;
    assert.deepEqual(Object.keys(steps).sort(), Object.keys(SCULPTED).sort());
    const baked = Object.fromEntries(await Promise.all(Object.keys(SCULPTED).map(async (part) => [part, corners(await new NodeIO().read(path.join(outDir, "pieces", `${part}.steps`, "bake", "mesh.glb")))])));
    for (const part of LIMESTONE_OUTCROPS) {
      assert.deepEqual(Object.values(steps[part]!).map((step) => step.group), ["Bedded Rock", "Simplify Mesh", "Bake Rock Surface", "Levels of Detail", "Check Levels", "Collision Mesh"]);
      assert.deepEqual(corners(built.documents[part]), baked[part], `${part} is its baked step`);
    }
    assert.notDeepEqual(corners(built.documents["outcrop-1"]), baked["outcrop-2"]);
    const lineage = built.lineage as { scans: Record<string, { scan: string; member: string }[]>; sources: Record<string, { license: string }> };
    for (const part of LIMESTONE_PARTS) assert.equal(lineage.scans[part]!.length > 0, !(part in SCULPTED), `${part} is ${part in SCULPTED ? "sculpted" : "built from scans"}`);
    assert.deepEqual([...new Set(Object.values(lineage.scans).flat().map((member) => member.scan))].sort(), Object.keys(LIMESTONE_SCANS).sort());
    for (const [name, source] of Object.entries(lineage.sources)) assert.equal(source.license, "CC0-1.0", name);
    // Moss is the renderer's (worldgen#212): a mask in COLOR_0's alpha and the descriptor's surfaceDetail fields.
    assert.deepEqual(Object.keys(d.surfaceDetail.materials), [LIMESTONE_MATERIAL]);
    assert.equal(d.surfaceDetail.materials[LIMESTONE_MATERIAL].moss.mask, "vertexColor.a");
    for (const entry of d.assets) {
      // Moss caps on the solid pieces, none on the scree (#1135).
      if (entry.collisionMesh) assertMossSites(entry); else assert.equal(entry.mossSites, undefined, entry.key);
      const shipped = SHIPPED_FOOTPRINTS[entry.role]!;
      for (const [index, axis] of (["width", "depth", "height"] as const).entries()) {
        assert.ok(Math.abs(entry.footprint[axis] - shipped[index]!) <= 0.02 * shipped[index]!, `${entry.role}'s ${axis} ${entry.footprint[axis]} stays ${shipped[index]}`);
      }
      const [lod0, lod1, lod2] = entry.lods.levels;
      assert.ok(lod1.triangles * 2 <= lod0.triangles && lod2.triangles * 2 <= lod1.triangles, `${entry.role}: LODs ${lod0.triangles} ${lod1.triangles} ${lod2.triangles} at least halve`);
      assert.deepEqual(entry.lods.levels.map((level: any) => level.referenceMaxDistance), [...LIMESTONE_LOD_DISTANCES, null]);
      if (SCULPTED[entry.role]) assert.deepEqual(entry.lodChain.levels.map((level: any) => level.triangles), SCULPTED[entry.role], `${entry.role} is the sculpt of its steps`);
      // The outcrops and the ledge within the art direction's rock budget (#1000), with the policy's measured chain (#960).
      if ((LIMESTONE_LOD_CHAIN.parts as readonly string[]).includes(entry.role)) {
        assert.ok(lod0.triangles <= 2000, `${entry.role}: ${lod0.triangles} LOD0 triangles`);
        assert.deepEqual(entry.lodChain.levels.map((level: any) => level.level), ["lod0", "lod1", "lod2", "lod3"]);
        assert.deepEqual(checkLodChain(entry.lodChain, { impostor: "forbidden" }), []);
      } else assert.equal(entry.lodChain, undefined, entry.role);
      assert.ok(entry.bounds.min[1] < 0, `${entry.role} reaches below the ground`);
      if (entry.kind === "scree") {
        assert.equal(entry.collision, "none", `${entry.role}: walk-on debris declares no collision`);
        continue;
      }
      assert.ok(entry.bounds.max[1] > entry.fit.height * 0.75, `${entry.role} reaches its height`);
      // A decimation that collapses the body keeps the bounds but loses the volume, so a blocky rock must fill more than a cone.
      const enclosed = enclosedVolume(built.documents[entry.role as (typeof LIMESTONE_PARTS)[number]]);
      const cone = (Math.PI * entry.fit.radii[0] * entry.fit.radii[1] * entry.fit.height) / 3;
      assert.ok(enclosed > cone, `${entry.role} encloses ${enclosed.toFixed(1)} m³ of a ${cone.toFixed(1)} m³ cone`);
      const { vertices, triangles: faces } = entry.collisionMesh as { vertices: number[][]; triangles: [number, number, number][] };
      const edges = new Map<string, number>();
      let signed = 0;
      for (const [a, b, c] of faces) {
        for (const [from, to] of [[a, b], [b, c], [c, a]] as const) edges.set(`${from}>${to}`, (edges.get(`${from}>${to}`) ?? 0) + 1);
        const [p, q, r] = [vertices[a]!, vertices[b]!, vertices[c]!];
        signed += (p[0]! * (q[1]! * r[2]! - q[2]! * r[1]!) - p[1]! * (q[0]! * r[2]! - q[2]! * r[0]!) + p[2]! * (q[0]! * r[1]! - q[1]! * r[0]!)) / 6;
      }
      for (const [edge, count] of edges) {
        const [from, to] = edge.split(">");
        assert.equal(count, 1, `${entry.role}: directed edge ${edge} repeats`);
        assert.equal(edges.get(`${to}>${from}`), 1, `${entry.role}: edge ${edge} has no partner, so the mesh is open`);
      }
      assert.ok(faces.length <= 240, `${entry.role}: ${faces.length} collision triangles`);
      assert.ok(signed > enclosed * 0.5 && signed < enclosed * 1.3, `${entry.role}: collision encloses ${signed.toFixed(1)} m³ of the rock's ${enclosed.toFixed(1)} m³`);
      assertConvexPieces(entry.key, entry.collisionPieces, convexFit(built.documents[entry.role as (typeof LIMESTONE_PARTS)[number]], entry.collisionPieces), 120);
    }

    // Pack Atlas in a graph gives the kit's own atlas (#1263): the same rectangles, UVs and normal and roughness images.
    // The kit also puts its stone grade on the packed colour. Grade Stone after Pack Atlas (#1264) does the same: its
    // colour atlas is the kit's pixel for pixel, and it changes nothing else.
    for (const level of ["default", "lod3"] as const) {
      const parity = await atlasParity(outDir, path.join(outDir, "pack-atlas"), level), pieces = Object.entries(parity.pieces);
      assert.deepEqual(parityProblems([
        ...pieces.flatMap(([part, { own, packed, uvError, triangles }]) => [
          { name: `${part}: pixels between its UVs and the shipped ones`, value: uvError, limit: 1e-3, bound: "max" as const },
          { name: `${part}: triangles gained or lost`, value: Math.abs(triangles[0] - triangles[1]), limit: 0, bound: "max" as const },
          ...KINDS.map((kind) => ({ name: `${part}: ${kind} texels that are not its own`, value: wrongTexels(own, packed)[kind], limit: 0, bound: "max" as const })),
        ]),
        { name: "normal atlas: largest difference", value: parity.images.normal.largest, limit: 0, bound: "max" },
        { name: "roughness atlas: largest difference", value: parity.images.rough.largest, limit: 0, bound: "max" },
        { name: "graded colour atlas: largest difference", value: parity.graded.largest, limit: 0, bound: "max" },
        { name: "graded meshes: pixels a UV moved", value: parity.graded.uvMoved, limit: 1e-3, bound: "max" },
        { name: "ungraded colour atlas: share that differs, so the comparison sees a difference", value: parity.images.colour.share, limit: 0.5, bound: "min" },
      ]), [], level);
      assert.deepEqual([parity.graded.shared, parity.graded.otherMaps, parity.graded.shape], [true, true, true], `${level}: graded, the meshes share one atlas, with Pack Atlas's normal and roughness and their own shape`);
      for (const [part, { own, packed, rect, kitRect }] of pieces) {
        assert.deepEqual(rect, kitRect, part);
        assert.deepEqual(packed.position, own.position, `${part} keeps its shape`);
        if (part in SCULPTED) assert.deepEqual(packed.normal, own.normal, `${part}, a step's mesh, keeps its normals`);
      }
      assert.deepEqual(layoutProblems(Object.fromEntries(pieces.map(([part, { rect, packed }]) => [part, { rect, uv: packed.uv }])), parity.size, 10), []);
    }

    // The --surface layered trial (#567): the same pieces, no per-piece maps, masks per vertex and one shared library.
    const bakedCost = cost;
    const layered = await buildLimestoneRocks({ outDir, surface: "layered" });
    assert.ok(layered.tar.endsWith("limestone-rocks-layered.kit.tar"));
    const layeredManifest = (await verifyAssetBundle(layered.bundleDir, layered.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE })).manifest;
    const library = layered.descriptor.surface!.library.key;
    assert.deepEqual(layeredManifest.assets.map((entry) => `${entry.key}#${entry.variant}`).sort(),
      [...LIMESTONE_PARTS.flatMap((part) => limestoneVariants(part).map((variant) => `${limestoneKey(part)}#${variant}`)), `${library}#default`].sort());
    const layeredCost = await kitCost(layered.bundleDir);
    assert.deepEqual(layeredCost.materials, ["limestone-rock-layered", "surface.limestone", "surface.moss", "surface.soil"]);
    // Since #681 caps the baked normal map at 1024 px, one baked kit takes about 8 MB, so one layered kit is no longer half.
    assert.ok(layeredCost.textureMemoryBytes < bakedCost.textureMemoryBytes, `the shared library takes ${layeredCost.textureMemoryBytes} bytes, the baked kit ${bakedCost.textureMemoryBytes}`);
    assert.deepEqual(Object.keys(layered.descriptor.surface!.weathering), ["light", "medium", "heavy"]);
    for (const part of LIMESTONE_PARTS) for (const mesh of layered.documents[part].getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
      assert.ok(primitive.getAttribute(SURFACE_MASK_ATTRIBUTE) && primitive.getAttribute("COLOR_0"), `${part} carries its masks`);
      assert.equal(primitive.getAttribute("TEXCOORD_0"), null, `${part} needs no UVs`);
      assert.equal(primitive.getMaterial()!.getBaseColorTexture(), null, `${part} has no texture of its own`);
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
