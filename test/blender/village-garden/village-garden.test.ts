// The village garden kit (docs/village-garden.md, #1187): boundaries a consumer fits to a plot's edges by the
// descriptor's run rule, built high to low, with LOD chains and collision; MTree fruit trees with wind, crowns, trunk
// collision and impostors. The builds skip unless ASSET_TOOLING_BLENDER names a Blender; the fruit trees also need the
// pinned MTree wheel (bun scripts/fetch-world-sources.ts --mtree-only).
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { pinnedWorldSource } from "../../../src/pinned-world-source.js";
import { HIGH_TO_LOW_TEXEL } from "../../../src/high-to-low.js";
import {
  GARDEN_BOUNDARIES, GARDEN_DESCRIPTOR_ATTACHMENT, GARDEN_MATERIALS, GARDEN_RELEASE, GARDEN_TRIANGLE_BUDGET, GARDEN_YARD, buildVillageGarden,
  createGardenSpec, fitRunEdge, gardenKey, gardenTriangleBudget,
} from "../../../scripts/build-village-garden.ts";
import { ORCHARD_PIECES, orchardKey, readOrchardManifest } from "../../../scripts/village-orchard.ts";
import { BED_PIECES, bedKey } from "../../../scripts/village-beds.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

const near = (a: number, b: number, tolerance = 1e-3) => Math.abs(a - b) <= tolerance;

test("the run rule fits every edge at least the shortest stretched segment long", () => {
  const run = { length: 2.4, stretch: { min: 0.7, max: 1.4 } };
  assert.equal(fitRunEdge(run, 1.0), null, "shorter than a segment at its shortest: posts or an end alone");
  for (let edge = run.length * run.stretch.min; edge < 60; edge += 0.037) {
    const fit = fitRunEdge(run, edge)!;
    assert.ok(fit && fit.stretch >= run.stretch.min - 1e-9 && fit.stretch <= run.stretch.max + 1e-9, `${edge.toFixed(3)} m: ${JSON.stringify(fit)}`);
    assert.ok(near(fit.count * run.length * fit.stretch, edge, 1e-9));
  }
  assert.deepEqual(fitRunEdge(run, 4.8), { count: 2, stretch: 1 });
});

test("the garden spec runs the recipe for one piece and level, and the orchard is a manifest of its own", async () => {
  const spec = createGardenSpec({ piece: "wall-dry.corner", level: "source", scriptSha256: "a".repeat(64), commonSha256: "b".repeat(64),
    sourceSha256: { wood: "c".repeat(64), stone: "d".repeat(64), stoneHeight: "e".repeat(64) }, blenderVersion: "5.3.1" });
  assert.deepEqual(spec.parameters, { blenderVersion: "5.3.1", arguments: { schemaVersion: 1, piece: "wall-dry.corner", level: "source" } });
  assert.equal(spec.assetId, "village-garden.kit.wall-dry.corner");
  assert.equal(GARDEN_RELEASE, "village-garden", "one rolling release, never numbered");
  // A yard prop runs village_yard.py, which builds with the garden recipe as its declared `garden` input.
  const yard = createGardenSpec({ piece: "yard.handcart", level: 0, scriptSha256: "a".repeat(64), commonSha256: "b".repeat(64), yardSha256: "f".repeat(64),
    sourceSha256: { wood: "c".repeat(64), stone: "d".repeat(64), stoneHeight: "e".repeat(64) }, blenderVersion: "5.3.1" });
  assert.deepEqual(yard.parameters, { blenderVersion: "5.3.1", arguments: { schemaVersion: 1, piece: "handcart", level: 0 } });
  assert.equal(yard.assetId, "village-garden.kit.yard.handcart");
  assert.throws(() => createGardenSpec({ piece: "yard.barrel", level: 0, scriptSha256: "a".repeat(64), commonSha256: "b".repeat(64),
    sourceSha256: { wood: "c".repeat(64), stone: "d".repeat(64), stoneHeight: "e".repeat(64) }, blenderVersion: "5.3.1" }), /village_yard/);
  for (const piece of GARDEN_YARD) assert.ok(gardenTriangleBudget(piece) <= 2000, `${piece}: within the small-prop guide`);
  const { manifest, file } = await readOrchardManifest();
  assert.deepEqual(Object.keys(manifest.pieces).sort(), [...ORCHARD_PIECES].sort());
  for (const piece of ORCHARD_PIECES) {
    assert.equal(manifest.pieces[piece]!.form, "grown");
    assert.ok(file.leaves.includes(manifest.pieces[piece]!.params["grow.leaf"] as string), `${piece} grows one of the orchard's leaves`);
  }
});

const mtree = await pinnedWorldSource("mtree.whl").then(() => true, () => false);

test("the kit builds a verified bundle: fitted boundaries high to low, fruit trees with wind", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 5_400_000,
}, async (t) => {
  if (!mtree) t.diagnostic("the pinned MTree wheel is missing (bun scripts/fetch-world-sources.ts --mtree-only): the fruit trees are skipped");
  const outDir = await mkdtemp(path.join(os.tmpdir(), "village-garden-"));
  try {
    const trees = mtree ? (["plum-young"] as const) : [];
    const only = [...GARDEN_BOUNDARIES.map(gardenKey), ...GARDEN_YARD.map(gardenKey), ...BED_PIECES.map(bedKey), ...trees.map((piece) => orchardKey(piece))];
    const built = await buildVillageGarden({ outDir, only });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".png")).length, 0, "every texture ships as KTX2");
    const carrier = manifest.assets.find((entry) => entry.attachments?.some((attachment) => attachment.name === GARDEN_DESCRIPTOR_ATTACHMENT));
    assert.ok(carrier, "one entry carries the descriptor");
    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, carrier.key, carrier.variant, GARDEN_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    assert.ok(descriptor.runs.includes("ceil(E / (length * stretch.max))"), "the descriptor states the run rule");
    for (const source of Object.values(descriptor.sources) as { license: string }[]) assert.equal(source.license, "CC0-1.0");

    const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
    const byKey = Object.fromEntries(descriptor.assets.map((asset: any) => [asset.key, asset]));
    for (const piece of GARDEN_BOUNDARIES) {
      const asset = byKey[gardenKey(piece)];
      assert.ok(asset, `${piece} is in the descriptor`);
      const { run } = asset;
      // What a consumer needs to fit the piece to a plot: its length from its pivot, stretch, slope and joints.
      assert.equal(`${run.family}.${run.role}`, piece);
      assert.ok(run.length >= 0 && ["start", "centre"].includes(run.pivot) && run.axis === "+X", `${piece}: ${JSON.stringify(run)}`);
      assert.ok(run.stretch.min <= 1 && run.stretch.max >= 1, `${piece}: its own length is inside its stretch range`);
      if (run.role === "segment") assert.ok(run.stretch.max / run.stretch.min >= 2 - 1e-9, `${piece}: a segment's stretch spans 2 : 1, so every edge fits`);
      assert.ok(["shear", "none"].includes(run.slope.mode) && run.slope.bury > 0 && run.slope.maxGrade > 0);
      if (run.role === "gate") assert.ok(run.gate.opening > 0.8 && run.gate.swing === "-Z" && run.stretch.max === 1, `${piece}: a gate does not stretch`);
      // The piece stands where its run says: from its pivot along +X (fences own the post round x = 0).
      const { min, max } = asset.bounds;
      if (run.pivot === "centre") assert.ok(near(min[0], -max[0], 0.08), `${piece} is centred on its pivot: ${min[0]}..${max[0]}`);
      // A wall's battered pier or head reaches out at its foot, into the neighbour it closes.
      else if (run.length > 0) {
        const reach = run.family === "wall-dry" ? 0.2 : 0.12;
        assert.ok(min[0] > -reach - 0.03 && min[0] < 0.05 && near(max[0], run.length, reach + 0.01), `${piece}: x ${min[0]}..${max[0]} for a ${run.length} m run`);
      }
      assert.ok(min[1] <= -run.slope.bury + 0.02, `${piece} reaches ${run.slope.bury} m below the ground`);
      // Solid boundaries carry boxes; fences and walls by the thousand stay inside their budgets, each level at most half.
      assert.ok(asset.collisionProxies.length >= 1 && asset.collisionProxies.every((proxy: any) => proxy.tag === "solid"), `${piece} declares solid collision`);
      assert.ok(asset.triangles <= GARDEN_TRIANGLE_BUDGET[run.family]!, `${piece}: ${asset.triangles} triangles`);
      // A passing LOD chain (#960), or, for thin members under a pixel at the far switch, the measured exemption.
      assert.ok(Boolean(asset.lodChain) !== Boolean(asset.lodChainExemption), `${piece}: a chain or its exemption`);
      if (asset.lodChainExemption) {
        assert.ok(["gate", "segment"].includes(run.role) && run.family.startsWith("fence-"), `${piece}: only thin fence pieces are exempt`);
        assert.ok(asset.lodChainExemption.silhouettes.slice(0, -1).every((each: any) => each.iou >= 0.9), `${piece}: every level but the last keeps its silhouette`);
      }
      const levels = (asset.lodChain ?? asset.lods).levels;
      for (let i = 1; i < levels.length; i += 1) assert.ok(levels[i].triangles * 2 <= levels[i - 1].triangles, `${piece}: ${levels[i].variant} halves`);
      assert.ok(levels.at(-1).triangles <= 64 || levels.length === 4, `${piece}: the chain ends at lod3 or under 64 triangles`);
      // Full detail to at least 60 m, unless a post is irreducibly small and its one level is drawn at every distance.
      assert.ok((levels.length === 1 ? levels[0].triangles <= 64 : levels[0].referenceMaxDistance >= 60) && levels.at(-1).minScreenSize === 0, `${piece}: its switch distances`);
      // High to low: every level reads one object-space bake on TEXCOORD_1 under `<atlas>.<piece>`, the atlas on TEXCOORD_0.
      assert.ok(asset.highToLow.source.triangles > 20 * asset.triangles, `${piece}: source ${asset.highToLow.source.triangles}`);
      // About the game camera's 1 cm a texel: a power-of-two map may land up to twice that (the 64 px floor on a stake).
      assert.ok(asset.highToLow.maps.texelMetres <= 2 * HIGH_TO_LOW_TEXEL, `${piece}: ${asset.highToLow.maps.texelMetres} m per texel`);
      assert.deepEqual(asset.highToLow.levels, levels.map((level: any) => level.variant).slice(0, asset.highToLow.levels.length), `${piece}: the baked levels come first`);
      for (const level of levels) {
        const entry = manifest.assets.find((each) => each.key === asset.key && each.variant === level.variant)!;
        const document = await io.read(path.join(built.bundleDir, entry.path));
        for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
          const material = primitive.getMaterial()!;
          if (!asset.highToLow.levels.includes(level.variant)) {
            // The recipe's coarse level ends the chain on the plain atlas material.
            assert.ok((GARDEN_MATERIALS as readonly string[]).includes(material.getName()) && !primitive.getAttribute("TEXCOORD_1"), `${piece} ${level.variant}: ${material.getName()}`);
            continue;
          }
          assert.ok(GARDEN_MATERIALS.some((name) => material.getName() === `${name}.${piece}`), `${piece} ${level.variant}: ${material.getName()}`);
          assert.deepEqual(material.getExtras(), { normalMapSpace: "object" });
          assert.equal(material.getNormalTextureInfo()!.getTexCoord(), 1);
          assert.equal(material.getBaseColorTextureInfo()!.getTexCoord(), 0);
          assert.ok(primitive.getAttribute("COLOR_0") && primitive.getAttribute("TEXCOORD_1") && !primitive.getAttribute("TANGENT"));
        }
      }
    }
    for (const piece of GARDEN_YARD) {
      const asset = byKey[gardenKey(piece)];
      assert.ok(asset && asset.family === "yard" && `yard.${asset.role}` === piece, `${piece} is in the descriptor`);
      // Placement by rule: an origin on the ground, a front, a rule; the woodpile also runs and stretches along a wall.
      assert.ok(asset.placement.rule && asset.placement.front === "+Z", `${piece}: ${JSON.stringify(asset.placement)}`);
      const { min, max } = asset.bounds;
      // Knee- to head-high props; the haystack stands taller, its stack pole about 2.7 m up.
      const tallest = piece === "yard.haystack" ? 3.0 : 1.6;
      assert.ok(min[1] < 0 && min[1] > -0.3 && max[1] > 0.3 && max[1] < tallest, `${piece}: seated on the ground, ${min[1]}..${max[1]}`);
      if (piece === "yard.woodpile") {
        assert.ok(asset.run.stretch.max / asset.run.stretch.min >= 2 - 1e-9 && near(max[0], asset.run.length, 0.08) && min[0] > -0.08, `${piece}: ${JSON.stringify(asset.run)}`);
      } else {
        assert.ok(!asset.run && Math.abs(min[2] + max[2]) < 0.2, `${piece}: centred on its origin`);
      }
      assert.ok(asset.collisionProxies.length >= 1 && asset.collisionProxies.every((proxy: any) => proxy.tag === "solid"), `${piece} declares solid collision`);
      assert.ok(asset.triangles <= gardenTriangleBudget(piece), `${piece}: ${asset.triangles} triangles`);
      assert.ok(Boolean(asset.lodChain) !== Boolean(asset.lodChainExemption), `${piece}: a chain or its exemption`);
      const levels = (asset.lodChain ?? asset.lods).levels;
      for (let i = 1; i < levels.length; i += 1) assert.ok(levels[i].triangles * 2 <= levels[i - 1].triangles, `${piece}: ${levels[i].variant} halves`);
      assert.ok(asset.highToLow.source.triangles > 5 * asset.triangles, `${piece}: source ${asset.highToLow.source.triangles}`);
      const entry = manifest.assets.find((each) => each.key === asset.key && each.variant === "default")!;
      const document = await io.read(path.join(built.bundleDir, entry.path));
      for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
        assert.equal(primitive.getMaterial()!.getName(), `village-garden-timber.${piece}`);
        assert.equal(primitive.getMaterial()!.getNormalTextureInfo()!.getTexCoord(), 1);
      }
    }
    // Kitchen gardens: beds stretch and name their soil; crops are walk-through scatter that sways.
    for (const piece of BED_PIECES) {
      const asset = byKey[bedKey(piece)];
      assert.ok(asset && `${asset.family}.${asset.role}` === piece && asset.placement.rule, `${piece} is in the descriptor`);
      const levels = asset.lods.levels;
      assert.deepEqual(levels.map((level: any) => level.variant), ["default", "lod1"], `${piece}: two levels`);
      assert.ok(levels[1].triangles * 2 <= levels[0].triangles, `${piece}: lod1 halves`);
      assert.ok(Math.abs(asset.bounds.min[2] + asset.bounds.max[2]) < 0.2 && asset.bounds.min[1] < 0, `${piece}: centred, its foot below the ground`);
      if (asset.family === "bed") {
        assert.ok(asset.stretch.x.max / asset.stretch.x.min >= 2 && asset.soil.top > 0 && asset.soil.top < asset.bounds.max[1] + 1e-6, `${piece}: ${JSON.stringify(asset.stretch)}`);
        assert.ok(piece === "bed.dug" ? asset.collision === "none" : asset.collisionProxies.length === 4 && asset.collisionProxies.every((proxy: any) => proxy.tag === "solid"), `${piece}: collision`);
      } else {
        assert.ok(asset.collision === "none" && asset.maxDistance === 60 && asset.row.length > 0, `${piece}: walk-through scatter`);
        for (const level of levels) {
          const entry = manifest.assets.find((each) => each.key === asset.key && each.variant === level.variant)!;
          const document = await io.read(path.join(built.bundleDir, entry.path));
          for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
            const wind = primitive.getAttribute("_WIND");
            assert.ok(wind && wind.getType() === "VEC4" && wind.getComponentType() === 5121 && wind.getNormalized(), `${piece} ${level.variant}: _WIND as normalized bytes`);
            const feet = [...Array(wind.getCount()).keys()].filter((i) => primitive.getAttribute("POSITION")!.getElement(i, [])[1]! < 0.01);
            assert.ok(feet.every((i) => wind.getElement(i, [])[0]! < 0.2), `${piece} ${level.variant}: still at the foot`);
          }
          const crops = document.getRoot().listMaterials().find((material) => material.getName() === "village-garden-crops")!;
          assert.ok(crops.getAlphaMode() === "MASK" && crops.getDoubleSided(), `${piece}: cut-out, double-sided cards`);
        }
      }
    }

    // Walls meet: a corner pier covers both segments' open ends, a segment the end that closes it.
    const corner = byKey[gardenKey("wall-dry.corner")], segment = byKey[gardenKey("wall-dry.segment")];
    assert.ok(corner.run.setback < corner.bounds.max[0] && corner.bounds.max[2] >= segment.bounds.max[2] - 0.02, "the pier covers a segment's end");

    for (const piece of trees) {
      for (const key of [orchardKey(piece), orchardKey(piece, 2)]) {
        const asset = byKey[key];
        assert.ok(asset && asset.growth.generator === "MTree" && asset.crown && asset.collisionMesh.triangles.length <= 240, `${key}: MTree, crown, collision`);
        assert.equal(asset.lods.levels.at(-1).variant, "impostor");
        for (const level of asset.lods.levels.slice(0, -1)) {
          const entry = manifest.assets.find((each) => each.key === key && each.variant === level.variant)!;
          const document = await io.read(path.join(built.bundleDir, entry.path));
          const materials = new Set(document.getRoot().listMaterials().map((material) => material.getName()));
          // lod2 is greyhaven-trees' hull on the bark material; the levels before it draw bark and leaves.
          assert.ok(materials.has("Village_Garden_Bark") && (level.variant === "lod2" || materials.has("Village_Garden_Leaves")), `${key} ${level.variant}: ${[...materials]}`);
          for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
            const wind = primitive.getAttribute("_WIND");
            assert.ok(wind && wind.getComponentType() === 5121 && wind.getNormalized(), `${key} ${level.variant}: _WIND as normalized bytes`);
          }
        }
      }
    }
    assert.deepEqual(kitBudgetViolations(await kitCost(built.bundleDir), KIT_BUDGETS[GARDEN_RELEASE]!), []);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
