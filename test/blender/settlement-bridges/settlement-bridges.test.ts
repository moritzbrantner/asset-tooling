// The settlement bridges kit (docs/settlement-bridges.md, #1181): bays a consumer fits to a river crossing by the
// descriptor's span rule, abutments on the banks, built high to low with LOD chains and collision. The build skips unless
// ASSET_TOOLING_BLENDER names a Blender.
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
  BRIDGES_DESCRIPTOR_ATTACHMENT, BRIDGES_MATERIALS, BRIDGES_PIECES, BRIDGES_RELEASE, BRIDGES_TRIANGLE_BUDGET, bridgeKey, buildSettlementBridges,
  createBridgeSpec,
} from "../../../scripts/build-settlement-bridges.ts";
import { fitRunEdge } from "../../../scripts/fitted-kit.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

const near = (a: number, b: number, tolerance = 1e-3) => Math.abs(a - b) <= tolerance;

test("the span rule covers worldgen's crossings with both families", () => {
  // worldgen#263 measured water spans of about 13, 13, 20 and 31 m, and asks for 10 to 35 m.
  for (const [length, stretch] of [[8, { min: 0.75, max: 1.5 }], [5, { min: 0.7, max: 1.4 }]] as const) {
    for (let span = 10; span <= 35; span += 0.1) {
      const fit = fitRunEdge({ length, stretch }, span)!;
      assert.ok(fit && fit.stretch >= stretch.min - 1e-9 && fit.stretch <= stretch.max + 1e-9, `${length} m bays over ${span.toFixed(1)} m: ${JSON.stringify(fit)}`);
      assert.ok(near(fit.count * length * fit.stretch, span, 1e-9));
    }
  }
  assert.deepEqual(fitRunEdge({ length: 8, stretch: { min: 0.75, max: 1.5 } }, 31), { count: 3, stretch: 31 / 24 });
});

test("the bridge spec runs the recipe with the garden recipe it builds with", () => {
  const spec = createBridgeSpec({ piece: "stone-arch.arch", level: "source", scriptSha256: "a".repeat(64), gardenSha256: "f".repeat(64), commonSha256: "b".repeat(64),
    sourceSha256: { wood: "c".repeat(64), stone: "d".repeat(64), stoneHeight: "e".repeat(64) }, blenderVersion: "5.3.0" });
  assert.deepEqual(spec.parameters, { blenderVersion: "5.3.0", arguments: { schemaVersion: 1, piece: "stone-arch.arch", level: "source" } });
  assert.equal(spec.assetId, "settlement-bridges.kit.stone-arch.arch");
  assert.equal(BRIDGES_RELEASE, "settlement-bridges", "one rolling release, never numbered");
});

test("the kit builds a verified bundle: fitted bridge pieces high to low", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 5_400_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "settlement-bridges-"));
  try {
    const built = await buildSettlementBridges({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".png")).length, 0, "every texture ships as KTX2");
    const carrier = manifest.assets.find((entry) => entry.attachments?.some((attachment) => attachment.name === BRIDGES_DESCRIPTOR_ATTACHMENT));
    assert.ok(carrier, "one entry carries the descriptor");
    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, carrier.key, carrier.variant, BRIDGES_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    assert.ok(descriptor.spans.includes("ceil(W / (length * stretch.max))"), "the descriptor states the span rule");
    for (const source of Object.values(descriptor.sources) as { license: string }[]) assert.equal(source.license, "CC0-1.0");

    const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
    const byKey = Object.fromEntries(descriptor.assets.map((asset: any) => [asset.key, asset]));
    for (const piece of BRIDGES_PIECES) {
      const asset = byKey[bridgeKey(piece)];
      assert.ok(asset, `${piece} is in the descriptor`);
      const { run } = asset;
      // What a consumer needs to fit the piece to a crossing.
      assert.equal(`${run.family}.${run.role}`, piece);
      assert.ok(run.length >= 0 && run.pivot === "start" && run.axis === "+X" && run.era === "medieval", `${piece}: ${JSON.stringify(run)}`);
      assert.ok(run.stretch.min <= 1 && run.stretch.max >= 1, `${piece}: its own length is inside its stretch range`);
      if (["arch", "bay"].includes(run.role)) assert.ok(run.stretch.max / run.stretch.min >= 2 - 1e-9, `${piece}: a bay's stretch spans 2 : 1, so every span fits`);
      else assert.equal(run.stretch.max, 1, `${piece}: only bays stretch`);
      assert.equal(run.deck.top, 0);
      assert.ok(run.deck.width >= 4 && run.deck.overall > run.deck.width, `${piece}: a 4 m road between parapets or railings`);
      if (run.role === "abutment") assert.deepEqual(run.snaps[0].at, [0, 0, 0], `${piece}: the road meets it at its pivot`);
      // The piece stands where its run says: along +X from its pivot, the deck at y = 0, its foot below.
      const { min, max } = asset.bounds;
      // A bent's cap reaches half its width behind a bay's pivot; a battered abutment's river face leans out at its foot.
      if (run.length > 0) assert.ok(min[0] > -0.2 && min[0] < 0.1 && near(max[0], run.length, 0.3), `${piece}: x ${min[0]}..${max[0]} for a ${run.length} m run`);
      assert.ok(near(min[1], run.foot, 0.1), `${piece} reaches its foot ${run.foot}: ${min[1]}`);
      assert.ok(max[1] > 0.9 && max[1] < 1.6, `${piece}: parapets or railings above the deck, ${max[1]}`);
      // Collision: a walkable deck box with its top at the deck, and solid boxes only.
      assert.ok(asset.collisionProxies.every((proxy: any) => proxy.tag === "solid"), `${piece} declares solid collision`);
      if (run.role !== "bent") {
        const deck = asset.collisionProxies.find((proxy: any) => ["deck", "body"].includes(proxy.name));
        assert.ok(deck && near(deck.center[1] + deck.size[1] / 2, 0, 1e-6), `${piece}: the deck's box top is the walking surface`);
      }
      assert.ok(asset.triangles <= BRIDGES_TRIANGLE_BUDGET[piece], `${piece}: ${asset.triangles} triangles`);
      // A passing LOD chain (#960), or, for thin members under a pixel at the far switch, the measured exemption.
      assert.ok(Boolean(asset.lodChain) !== Boolean(asset.lodChainExemption), `${piece}: a chain or its exemption`);
      if (asset.lodChainExemption) {
        assert.ok(run.family === "timber-beam", `${piece}: only the trestle's thin members are exempt`);
        assert.ok(asset.lodChainExemption.silhouettes.slice(0, -1).every((each: any) => each.iou >= 0.9), `${piece}: every level but the last keeps its silhouette`);
      }
      const levels = (asset.lodChain ?? asset.lods).levels;
      for (let i = 1; i < levels.length; i += 1) assert.ok(levels[i].triangles * 2 <= levels[i - 1].triangles, `${piece}: ${levels[i].variant} halves`);
      assert.ok(levels[0].referenceMaxDistance >= 60 && levels.at(-1).minScreenSize === 0, `${piece}: its switch distances`);
      // High to low: every baked level reads one object-space bake on TEXCOORD_1 under `<atlas>.<piece>`.
      assert.ok(asset.highToLow.source.triangles > 20 * asset.triangles, `${piece}: source ${asset.highToLow.source.triangles}`);
      assert.ok(asset.highToLow.maps.texelMetres <= 2 * HIGH_TO_LOW_TEXEL, `${piece}: ${asset.highToLow.maps.texelMetres} m per texel`);
      for (const level of levels) {
        const entry = manifest.assets.find((each) => each.key === asset.key && each.variant === level.variant)!;
        const document = await io.read(path.join(built.bundleDir, entry.path));
        for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
          const material = primitive.getMaterial()!;
          if (!asset.highToLow.levels.includes(level.variant)) {
            assert.ok((BRIDGES_MATERIALS as readonly string[]).includes(material.getName()) && !primitive.getAttribute("TEXCOORD_1"), `${piece} ${level.variant}: ${material.getName()}`);
            continue;
          }
          assert.ok(BRIDGES_MATERIALS.some((name) => material.getName() === `${name}.${piece}`), `${piece} ${level.variant}: ${material.getName()}`);
          assert.deepEqual(material.getExtras(), { normalMapSpace: "object" });
          assert.equal(material.getNormalTextureInfo()!.getTexCoord(), 1);
          assert.ok(primitive.getAttribute("COLOR_0") && primitive.getAttribute("TEXCOORD_1") && !primitive.getAttribute("TANGENT"));
        }
      }
    }
    // Bays meet: an arch bay's opening sits between its half piers, under the deck.
    const arch = byKey[bridgeKey("stone-arch.arch")].run.arch;
    assert.ok(arch.opening[0] > 0 && arch.opening[1] < 8 && arch.crown < 0 && arch.springing < arch.crown, JSON.stringify(arch));
    assert.deepEqual(kitBudgetViolations(await kitCost(built.bundleDir), KIT_BUDGETS[BRIDGES_RELEASE]!), []);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
