// River stones (docs/river-stones.md, #538): the recipe builds a verified gltf-resources-v1 bundle of eleven pieces on one
// atlas, whose solid stones carry closed collision, whose debris declares none and whose LODs at least halve.
// The build skips unless ASSET_TOOLING_BLENDER names a Blender.
import test from "node:test";
import assert from "node:assert/strict";
import { assertMossSites, assertTrunk } from "../../attach-site-checks.ts";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import {
  RIVER_DESCRIPTOR_ATTACHMENT, RIVER_KIT, RIVER_LOD_DISTANCES, RIVER_MATERIAL, RIVER_PARTS, RIVER_RELEASE, RIVER_SCANS, buildRiverStones, createRiverSpec, riverKey,
} from "../../../scripts/build-river-stones.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

/**
 * Each piece's footprint (width, depth, height) as the kit shipped it before the scans (#1139): worldgen places the pieces
 * by these (its `RockKind::shapes`), so the scans are fitted to them.
 */
const SHIPPED_FOOTPRINTS: Record<string, [number, number, number]> = {
  "boulder-1": [1.789, 1.372, 0.821], "boulder-2": [1.33, 1.059, 0.615], "boulder-3": [0.998, 0.871, 0.497], "step-1": [0.878, 0.711, 0.295],
  "step-2": [0.719, 0.623, 0.277], "bed-1": [2.705, 1.783, 0.08], "bed-2": [1.627, 1.419, 0.077], "bank-1": [4.1, 1.235, 0.177],
  "bank-2": [2.736, 0.967, 0.142], "bar-1": [3.633, 1.433, 0.064], "bar-2": [1.834, 1.101, 0.055],
};
/**
 * The stones still sculpted (#1139: the scanned boulders are angular, not water-worn), with the triangles per level and the
 * collision triangles the kit shipped before the scans: their recipe is the one it was.
 */
const SCULPTED: Record<string, { lods: number[]; collision: number }> = {
  "boulder-1": { lods: [900, 314, 90], collision: 80 }, "boulder-2": { lods: [700, 244, 70], collision: 80 }, "boulder-3": { lods: [500, 174, 50], collision: 80 },
  "step-1": { lods: [420, 146, 42], collision: 80 }, "step-2": { lods: [380, 132, 38], collision: 80 },
};

test("the river spec runs the packaged recipe for exactly one piece, with its scans", () => {
  const spec = createRiverSpec({
    part: "bank-1", recipeSha256: { script: "a".repeat(64), outcrop: "b".repeat(64), limestone: "c".repeat(64), scan: "d".repeat(64), grade: "e".repeat(64) },
    inputSha256: Object.fromEntries(Object.keys(RIVER_KIT.sources).map((name, index) => [name, index.toString(16).padStart(64, "0")])), blenderVersion: "5.2.2",
  });
  assert.deepEqual(spec.parameters, { blenderVersion: "5.2.2", arguments: { schemaVersion: 1, part: "bank-1" } });
  assert.equal(spec.assetId, "river-stones.kit.bank-1");
  assert.equal(RIVER_RELEASE, "river-stones", "one rolling release, never numbered");
  for (const scan of Object.keys(RIVER_SCANS)) assert.equal(spec.inputs[`scan:${scan}:gltf`]!.path, `scan-${scan}-gltf.gltf`);
});

test("the recipe builds a verified kit on one atlas within its limits", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 1_500_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "river-stones-"));
  try {
    const built = await buildRiverStones({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual(manifest.assets.map((entry) => `${entry.key}#${entry.variant}`).sort(),
      RIVER_PARTS.flatMap((part) => ["default", "lod1", "lod2"].map((variant) => `${riverKey(part)}#${variant}`)).sort());

    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".png") || name.endsWith(".jpg")).length, 0);
    assert.equal(resources.filter((name) => name.endsWith(".ktx2")).length, 3);
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual(cost.materials, [RIVER_MATERIAL]);
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS[RIVER_RELEASE]!), []);

    const d = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, riverKey(RIVER_PARTS[0]), "default", RIVER_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    assert.equal(d.assets.length, RIVER_PARTS.length);
    // mmorpg's lit material needs both, or a piece renders black up close.
    for (const part of RIVER_PARTS) for (const mesh of built.documents[part].getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
      assert.ok(primitive.getAttribute("COLOR_0") && primitive.getAttribute("TANGENT"), `${part} has vertex colours and tangents`);
    }
    // The beds, banks and bars are built from the scans (#1139) and name the scan members they took; every piece keeps the
    // footprint it shipped with, and every catalogued scan serves a piece.
    const lineage = built.lineage as { scans: Record<string, { scan: string; member: string }[]>; sources: Record<string, { license: string }> };
    for (const part of RIVER_PARTS) assert.equal(lineage.scans[part]!.length > 0, !(part in SCULPTED), `${part} is ${part in SCULPTED ? "sculpted" : "built from scans"}`);
    assert.deepEqual([...new Set(Object.values(lineage.scans).flat().map((member) => member.scan))].sort(), Object.keys(RIVER_SCANS).sort());
    for (const [name, source] of Object.entries(lineage.sources)) assert.equal(source.license, "CC0-1.0", name);
    assert.equal(d.surfaceDetail.materials[RIVER_MATERIAL].moss.mask, "vertexColor.a");
    for (const entry of d.assets) {
      // Moss caps on the boulders and steps, none on the beds, banks and bars (#1135).
      if (entry.collisionMesh) assertMossSites(entry); else assert.equal(entry.mossSites, undefined, entry.key);
      const shipped = SHIPPED_FOOTPRINTS[entry.role]!;
      for (const [index, axis] of (["width", "depth", "height"] as const).entries()) {
        assert.ok(Math.abs(entry.footprint[axis] - shipped[index]!) <= Math.max(0.02 * shipped[index]!, 0.01), `${entry.role}'s ${axis} ${entry.footprint[axis]} stays ${shipped[index]}`);
      }
      const [lod0, lod1, lod2] = entry.lods.levels;
      assert.ok(lod1.triangles * 2 <= lod0.triangles && lod2.triangles * 2 <= lod1.triangles, `${entry.role}: LODs ${lod0.triangles} ${lod1.triangles} ${lod2.triangles} at least halve`);
      assert.deepEqual(entry.lods.levels.map((level: any) => level.referenceMaxDistance), [...RIVER_LOD_DISTANCES, null]);
      const sculpted = SCULPTED[entry.role];
      if (sculpted) {
        assert.deepEqual(entry.lods.levels.map((level: any) => level.triangles), sculpted.lods, `${entry.role} is the sculpt it was`);
        assert.equal(entry.collisionMesh.triangles.length, sculpted.collision, `${entry.role}'s collision is the coarse sphere it was`);
      }
      assert.ok(entry.bounds.min[1] < 0 && entry.bounds.max[1] > 0, `${entry.role} stands across y = 0`);
      if (entry.kind !== "boulder" && entry.kind !== "step") {
        assert.equal(entry.collision, "none", `${entry.role}: walk-on debris declares no collision`);
        continue;
      }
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
      assert.ok(signed > 0, `${entry.role}: the collision mesh winds outward`);
      if (entry.kind === "step") {
        // A stepping stone's top is cut nearly flat, so a character can stand on it.
        const ys = vertices.map((v) => v[1]!);
        const top = Math.max(...ys);
        assert.ok(ys.filter((y) => y > top - 0.04).length >= 3, `${entry.role} has a flat top`);
      }
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
