// The settlement façades kit (docs/settlement-facades.md, #1179): wall, window, door and corner pieces per finish and a
// stone plinth, made to fill worldgen's top-down façade split; built high to low with LOD chains and collision. The
// build skips unless ASSET_TOOLING_BLENDER names a Blender.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { HIGH_TO_LOW_TEXEL } from "../../../src/high-to-low.js";
import {
  FACADES_DESCRIPTOR_ATTACHMENT, FACADES_FINISHES, FACADES_MATERIALS, FACADES_PIECES, FACADES_RELEASE, FACADES_TRIANGLE_BUDGET, buildSettlementFacades,
  createFacadeSpec, facadeKey,
} from "../../../scripts/build-settlement-facades.ts";
import { fitRunEdge } from "../../../scripts/fitted-kit.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

const near = (a: number, b: number, tolerance = 1e-3) => Math.abs(a - b) <= tolerance;
const FLOOR = 2.7;

test("the split rule fills worldgen's frontages with wall bays between corners", () => {
  // worldgen's plots are 12 to 18 m wide; a building's sides run from about 4 m. Between two corners (0.42 to 0.8 m) wall
  // bays of 1 m stretching 0.75 to 1.5 fill any run of at least 0.75 m.
  for (const corner of [0.42, 0.6, 0.8]) {
    for (let edge = 4; edge <= 24; edge += 0.05) {
      const fit = fitRunEdge({ length: 1, stretch: { min: 0.75, max: 1.5 } }, edge - 2 * corner)!;
      assert.ok(fit && fit.stretch >= 0.75 - 1e-9 && fit.stretch <= 1.5 + 1e-9, `${edge.toFixed(2)} m edge: ${JSON.stringify(fit)}`);
      assert.ok(near(fit.count * fit.stretch + 2 * corner, edge, 1e-9));
    }
  }
});

test("the façade spec runs the recipe with the garden recipe it builds with", () => {
  const spec = createFacadeSpec({ piece: "half-timber.window", level: "source", scriptSha256: "a".repeat(64), gardenSha256: "f".repeat(64), commonSha256: "b".repeat(64),
    sourceSha256: { wood: "c".repeat(64), stone: "d".repeat(64), stoneHeight: "e".repeat(64), plaster: "9".repeat(64) }, blenderVersion: "5.3.0" });
  assert.deepEqual(spec.parameters, { blenderVersion: "5.3.0", arguments: { schemaVersion: 1, piece: "half-timber.window", level: "source" } });
  assert.equal(spec.assetId, "settlement-facades.kit.half-timber.window");
  assert.equal(FACADES_RELEASE, "settlement-facades", "one rolling release, never numbered");
  assert.equal(FACADES_PIECES.length, 13);
});

test("the kit builds a verified bundle: façade pieces high to low", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 5_400_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "settlement-facades-"));
  try {
    const built = await buildSettlementFacades({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".png")).length, 0, "every texture ships as KTX2");
    const carrier = manifest.assets.find((entry) => entry.attachments?.some((attachment) => attachment.name === FACADES_DESCRIPTOR_ATTACHMENT));
    assert.ok(carrier, "one entry carries the descriptor");
    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, carrier.key, carrier.variant, FACADES_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    assert.ok(descriptor.split.includes("E - 2 * corner length"), "the descriptor states the split rule");
    assert.deepEqual(descriptor.finishes, FACADES_FINISHES);
    for (const source of Object.values(descriptor.sources) as { license: string }[]) assert.equal(source.license, "CC0-1.0");

    const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
    const byKey = Object.fromEntries(descriptor.assets.map((asset: any) => [asset.key, asset]));
    for (const piece of FACADES_PIECES) {
      const asset = byKey[facadeKey(piece)];
      assert.ok(asset, `${piece} is in the descriptor`);
      const { facade } = asset;
      // What worldgen needs to fill a split with it.
      assert.equal(`${facade.finish}.${facade.role}`, piece);
      assert.equal(facade.era, "medieval");
      assert.ok(facade.thickness >= 0.2 && facade.thickness <= 0.6, `${piece}: ${facade.thickness} m thick`);
      const { min, max } = asset.bounds;
      if (facade.role === "corner") {
        // Its +X face ends at the pivot and its second face runs back along -Z on x = 0.
        assert.equal(facade.stretch, null, `${piece}: corners keep their size`);
        assert.ok(near(min[0], -facade.length, 0.05) && max[0] < 0.08 && near(min[2], -facade.length, 0.05), `${piece}: ${JSON.stringify(asset.bounds)}`);
        assert.deepEqual(asset.snaps.end, [0, 0, -facade.length]);
      } else {
        assert.ok(facade.stretch.axis === "x" && facade.stretch.min <= 1 && facade.stretch.max >= 1, `${piece}: its own length is inside its stretch range`);
        assert.ok(min[0] > -0.4 && near(max[0], facade.length, 0.4), `${piece}: x ${min[0]}..${max[0]} for a ${facade.length} m bay`);
        assert.deepEqual(asset.snaps.end, [facade.length, 0, 0]);
        // Only the face and what stands proud of it: shutters, sills, a threshold.
        assert.ok(max[2] < 0.2 && min[2] > -0.25, `${piece}: z ${min[2]}..${max[2]}`);
      }
      if (facade.role === "plinth") {
        assert.ok(near(max[1], facade.top, 0.01) && near(min[1], facade.foot, 0.06), `${piece}: y ${min[1]}..${max[1]}`);
      } else {
        // A floor high, standing on its floor; scaled along +Y within its range for other floor heights.
        assert.ok(near(min[1], 0, 0.06) && near(max[1], FLOOR, 0.05), `${piece}: y ${min[1]}..${max[1]}`);
        assert.ok(facade.floorStretch.min < 1 && facade.floorStretch.max > 1);
      }
      if (facade.role === "window" || facade.role === "door") {
        const [x0, x1] = facade.opening.x, [y0, y1] = facade.opening.y;
        assert.ok(facade.stretch.mode === "piers" && facade.stretch.rigid[0] < x0 && facade.stretch.rigid[1] > x1, `${piece}: ${JSON.stringify(facade.stretch)}`);
        assert.ok(y1 > y0 && y1 < FLOOR - 0.3, `${piece}: the opening ${y0}..${y1} under a head`);
        if (facade.role === "door") {
          assert.ok(y0 === 0 && x1 - x0 >= 0.9 && y1 >= 2, `${piece}: a doorway to walk through`);
          assert.deepEqual(asset.entrance.point, [(x0 + x1) / 2, 0, 0]);
        }
        // Collision keeps the opening clear: no box overlaps it.
        for (const proxy of asset.collisionProxies) {
          const lo = proxy.center.map((c: number, i: number) => c - proxy.size[i] / 2), hi = proxy.center.map((c: number, i: number) => c + proxy.size[i] / 2);
          assert.ok(hi[0] <= x0 + 1e-6 || lo[0] >= x1 - 1e-6 || hi[1] <= y0 + 1e-6 || lo[1] >= y1 - 1e-6, `${piece}: ${proxy.name} blocks the opening`);
        }
      }
      // Collision: solid boxes behind the face, as thick as the wall.
      assert.ok(asset.collisionProxies.length > 0 && asset.collisionProxies.every((proxy: any) => proxy.tag === "solid"), `${piece} declares solid collision`);
      assert.ok(asset.triangles <= FACADES_TRIANGLE_BUDGET[facade.role]!, `${piece}: ${asset.triangles} triangles`);
      // A passing LOD chain (#960), or the measured exemption for thin frame members.
      assert.ok(Boolean(asset.lodChain) !== Boolean(asset.lodChainExemption), `${piece}: a chain or its exemption`);
      const levels = (asset.lodChain ?? asset.lods).levels;
      for (let i = 1; i < levels.length; i += 1) assert.ok(levels[i].triangles * 2 <= levels[i - 1].triangles, `${piece}: ${levels[i].variant} halves`);
      assert.ok(levels.at(-1).minScreenSize === 0, `${piece}: its last level draws to the horizon`);
      // High to low: every baked level reads one object-space bake on TEXCOORD_1 under `<atlas>.<piece>`.
      assert.ok(asset.highToLow.source.triangles > 20 * asset.triangles, `${piece}: source ${asset.highToLow.source.triangles}`);
      assert.ok(asset.highToLow.maps.texelMetres <= 2 * HIGH_TO_LOW_TEXEL, `${piece}: ${asset.highToLow.maps.texelMetres} m per texel`);
      for (const level of levels) {
        const entry = manifest.assets.find((each) => each.key === asset.key && each.variant === level.variant)!;
        const document = await io.read(path.join(built.bundleDir, entry.path));
        for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
          const material = primitive.getMaterial()!;
          if (!asset.highToLow.levels.includes(level.variant)) {
            assert.ok((FACADES_MATERIALS as readonly string[]).includes(material.getName()) && !primitive.getAttribute("TEXCOORD_1"), `${piece} ${level.variant}: ${material.getName()}`);
            continue;
          }
          assert.ok(FACADES_MATERIALS.some((name) => material.getName() === `${name}.${piece}`), `${piece} ${level.variant}: ${material.getName()}`);
          assert.deepEqual(material.getExtras(), { normalMapSpace: "object" });
          assert.equal(material.getNormalTextureInfo()!.getTexCoord(), 1);
          assert.ok(primitive.getAttribute("COLOR_0") && primitive.getAttribute("TEXCOORD_1") && !primitive.getAttribute("TANGENT"));
        }
      }
    }
    assert.deepEqual(kitBudgetViolations(await kitCost(built.bundleDir), KIT_BUDGETS[FACADES_RELEASE]!), []);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
