// Greyhaven trees (docs/greyhaven-trees.md, #568, #987, #1015): the recipe builds a verified gltf-resources-v1 bundle of eight
// trees in three individuals each on one bark atlas and one leaf atlas, each rooted at its trunk foot, with LODs that at
// least halve, far switch distances, trunk collision, the wind's hierarchy on every vertex (_WIND) and both atlases' normal
// maps on exported tangents (#1023). The build skips unless ASSET_TOOLING_BLENDER names a Blender; it needs the
// hydrated Quaternius bark and its normal map (suite.json).
import { barkFacesOut } from "../../../scripts/verify-tree-winding.js";
import { barkIslands } from "../../wood-connectivity.js";
import test from "node:test";
import { NodeIO } from "@gltf-transform/core";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import {
  TREES_DESCRIPTOR_ATTACHMENT, TREES_IMPOSTOR_MATERIAL, TREES_MATERIALS, TREES_RELEASE, TREE_INDIVIDUALS, TREE_IMPOSTOR_DISTANCE, TREE_INDIVIDUAL_NUMBERS, TREE_LOD_DISTANCES, TREE_PIECES, TREE_TRIANGLES,
  applyTreeGrowthSettings, buildGreyhavenTrees, createTreeSpec, readTreesManifest, simulatedTreePieces, treeImpostorParameters, treeKey, treeSpecies, woodlandManifest, type TreePiece,
} from "../../../scripts/build-greyhaven-trees.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";
import { OCTAHEDRAL_IMPOSTOR_SCHEMA } from "../../../src/impostor.js";

test("the tree spec runs the packaged recipe for exactly one piece and level", () => {
  const spec = createTreeSpec({ piece: "birch", level: 2, scriptSha256: "a".repeat(64), lodSha256: "c".repeat(64), barkSha256: "d".repeat(64), barkNormalSha256: "e".repeat(64), speciesSha256: "f".repeat(64), blenderVersion: "5.2.2" });
  assert.deepEqual(spec.parameters, { blenderVersion: "5.2.2", arguments: { schemaVersion: 1, piece: "birch", level: 2 } });
  assert.equal(spec.assetId, "greyhaven-trees.kit.birch");
  // Other individuals (#987): their own key, the individual in the arguments; the first keeps the original's.
  const second = createTreeSpec({ piece: "oak", individual: 3, level: 0, scriptSha256: "a".repeat(64), lodSha256: "c".repeat(64), barkSha256: "d".repeat(64), barkNormalSha256: "e".repeat(64), speciesSha256: "f".repeat(64), blenderVersion: "5.3.0" });
  assert.equal(second.assetId, "greyhaven-trees.kit.oak-3");
  assert.deepEqual(second.parameters.arguments, { schemaVersion: 1, piece: "oak", level: 0, individual: 3 });
  assert.throws(() => createTreeSpec({ piece: "oak", individual: TREE_INDIVIDUALS + 1, level: 0, scriptSha256: "a".repeat(64), lodSha256: "c".repeat(64), barkSha256: "d".repeat(64), barkNormalSha256: "e".repeat(64), speciesSha256: "f".repeat(64), blenderVersion: "5.3.0" }));
  // A simulated tree (#1039): its wood stage declares the growth model and the wood but no levels' inputs; each level
  // takes its baked full-detail wood, and cannot run without it.
  const hashes = { scriptSha256: "a".repeat(64), lodSha256: "c".repeat(64), barkSha256: "d".repeat(64), barkNormalSha256: "e".repeat(64), speciesSha256: "f".repeat(64), blenderVersion: "5.2.2" };
  const wood = createTreeSpec({ piece: "oak", level: 0, ...hashes, simulated: { growthSha256: "1".repeat(64), woodSha256: "2".repeat(64) }, stage: "wood" });
  assert.deepEqual(wood.parameters.arguments, { schemaVersion: 1, piece: "oak", level: 0, stage: "wood" });
  assert.deepEqual(Object.keys(wood.inputs).sort(), ["bark", "barkNormal", "growth", "script", "species", "wood"]);
  const level = createTreeSpec({ piece: "oak", level: 2, ...hashes, simulated: { growthSha256: "1".repeat(64), woodSha256: "2".repeat(64), woodFullSha256: "3".repeat(64), woodTubesSha256: "5".repeat(64) } });
  assert.deepEqual(Object.keys(level.inputs).sort(), ["bark", "barkNormal", "growth", "lod", "script", "species", "wood", "woodFull", "woodTubes"]);
  const full = createTreeSpec({ piece: "oak", level: 0, ...hashes, simulated: { growthSha256: "1".repeat(64), woodSha256: "2".repeat(64), woodFullSha256: "3".repeat(64) } });
  assert.deepEqual(Object.keys(full.inputs).sort(), ["bark", "barkNormal", "growth", "lod", "script", "species", "wood", "woodFull"]);
  assert.throws(() => createTreeSpec({ piece: "oak", level: 2, ...hashes, simulated: { growthSha256: "1".repeat(64), woodSha256: "2".repeat(64), woodFullSha256: "3".repeat(64) } }), /coarse wood tube recipe/);
  assert.throws(() => createTreeSpec({ piece: "oak", level: 0, ...hashes, simulated: { growthSha256: "1".repeat(64), woodSha256: "2".repeat(64), woodFullSha256: "3".repeat(64), woodTubesSha256: "5".repeat(64) } }), /coarse wood tube recipe/);
  assert.throws(() => createTreeSpec({ piece: "oak", level: 1, ...hashes, simulated: { growthSha256: "1".repeat(64), woodSha256: "2".repeat(64) } }), /baked full-detail wood/);
  // Between the collapse and the bake, the game stage takes the collapsed wood and makes it whole again.
  const game = createTreeSpec({ piece: "oak", level: 0, ...hashes, simulated: { growthSha256: "1".repeat(64), woodSha256: "2".repeat(64), woodGameSha256: "4".repeat(64) }, stage: "game" });
  assert.deepEqual([game.parameters.arguments, game.output.path], [{ schemaVersion: 1, piece: "oak", level: 0, stage: "game" }, "game.glb"]);
  assert.throws(() => createTreeSpec({ piece: "oak", level: 0, ...hashes, simulated: { growthSha256: "1".repeat(64), woodSha256: "2".repeat(64) }, stage: "game" }), /game from the collapsed wood/);
  assert.equal(TREES_RELEASE, "greyhaven-trees", "one rolling release, never numbered");
  assert.ok(TREE_LOD_DISTANCES[0] >= 60 && TREE_LOD_DISTANCES[1] >= 180, "full detail to at least 60 m, the last level beyond 180 m");
});

test("only reduced simulated specs depend on the tube module", () => {
  const common = {
    piece: "oak" as const, scriptSha256: "a".repeat(64), lodSha256: "b".repeat(64), barkSha256: "c".repeat(64),
    barkNormalSha256: "d".repeat(64), speciesSha256: "e".repeat(64), blenderVersion: "5.3.0",
  };
  const sharedWood = { growthSha256: "1".repeat(64), woodSha256: "2".repeat(64) };
  const bakedWood = { ...sharedWood, woodFullSha256: "3".repeat(64) };
  const plans = (woodTubesSha256: string) => [
    createTreeSpec({ ...common, level: 0, simulated: sharedWood, stage: "wood" }),
    createTreeSpec({ ...common, level: 0, simulated: { ...sharedWood, woodGameSha256: "4".repeat(64) }, stage: "game" }),
    createTreeSpec({ ...common, level: 0, simulated: bakedWood }),
    createTreeSpec({ ...common, level: 1, simulated: { ...bakedWood, woodTubesSha256 } }),
    createTreeSpec({ ...common, level: 2, simulated: { ...bakedWood, woodTubesSha256 } }),
    createTreeSpec({ ...common, piece: "birch", level: 2 }),
  ];
  const before = plans("5".repeat(64));
  const after = plans("6".repeat(64));
  assert.deepEqual(after.flatMap((spec, i) => JSON.stringify(spec) === JSON.stringify(before[i]) ? [] : [spec.output.path]),
    ["lod1.glb", "lod2.glb"]);
  for (const spec of after.slice(3, 5)) {
    assert.deepEqual(spec.inputs.woodTubes, { path: "tree_wood_tubes.py", sha256: "6".repeat(64) });
  }
});

test("growth settings preserve species differences and affect only simulated recipe inputs", async () => {
  const manifest = await readTreesManifest();
  const adjusted = applyTreeGrowthSettings(manifest, { seedOffset: 17, branchAngleMultiplier: 0.9 });
  assert.deepEqual(applyTreeGrowthSettings(manifest, {}), manifest);
  const originalInputs = treeSpecies(manifest);
  const adjustedInputs = treeSpecies(adjusted);
  for (const piece of simulatedTreePieces(manifest)) {
    const original = manifest.pieces[piece]!;
    const edited = adjusted.pieces[piece]!;
    assert.equal(edited.seed, original.seed + 17);
    assert.equal(edited.params["growth.angle"], Number(original.params["growth.angle"]) * 0.9);
    assert.notEqual(adjustedInputs[piece].sha256, originalInputs[piece].sha256);
  }
  assert.equal(adjustedInputs.birch.sha256, originalInputs.birch.sha256);
  assert.throws(() => applyTreeGrowthSettings(manifest, { seedOffset: -6000 }), /must be an integer seed/);
  assert.throws(() => applyTreeGrowthSettings(manifest, { branchAngleMultiplier: 2 }), /growth.angle/);
  assert.throws(() => applyTreeGrowthSettings(manifest, { seed: 2 }), /unknown tree growth setting/);
});

test("woodland resolves all leafy species to shared crowns without changing the saved recipe", async () => {
  const saved = await readTreesManifest();
  const resolved = woodlandManifest(saved);
  assert.deepEqual(simulatedTreePieces(saved), ["oak", "beech"]);
  for (const piece of TREE_PIECES) {
    assert.equal(resolved.pieces[piece]!.form, piece === "dead-oak" ? "bare" : "grown");
    assert.equal(resolved.pieces[piece]!.seed, saved.pieces[piece]!.seed);
  }
  assert.deepEqual(woodlandManifest(resolved), resolved);
});

test("bark connectivity crosses UV seams and rejects point contacts", () => {
  const points = ["a", "b", "c", "b", "c", "d", "e"];
  assert.equal(barkIslands(points, [0, 1, 2, 4, 3, 5]), 1);
  assert.equal(barkIslands(points, [0, 1, 2, 4, 6, 5]), 2);
});

test("bark winding rejects inside-out faces even when their shading normals agree", () => {
  const panel = [1, 0, 0, 1, 1, 0, 1, 0, 1];
  assert.ok(barkFacesOut(panel, [0, 1, 2]));
  assert.ok(!barkFacesOut(panel, [0, 2, 1]));
  assert.ok(!barkFacesOut(panel, [0, 1, 2], [-1, 0, 0, -1, 0, 0, 1, 0, 0]));
  // The smaller triangle shares a UV seam. Flipping only it keeps positive total flux.
  const seam = [...panel, 1, 1, 0, 1, 0, 1, 1, 0.6, 0.6];
  assert.ok(barkFacesOut(seam, [0, 1, 2, 4, 3, 5]));
  assert.ok(!barkFacesOut(seam, [0, 1, 2, 3, 4, 5]));
});

const blender = process.env.ASSET_TOOLING_BLENDER;
test("coarse wood UVs stay on the bark chart for each face", { skip: !blender }, () => {
  const check = spawnSync(blender!, ["--background", "--factory-startup", "--threads", "1", "--python-exit-code", "1",
    "--python", path.join(import.meta.dir, "wood-tube-charts.py")], { encoding: "utf8", timeout: 30_000 });
  assert.ifError(check.error);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test("the recipe builds a verified kit on two atlases within its limits", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 4_800_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "greyhaven-trees-"));
  try {
    const built = await buildGreyhavenTrees({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual(manifest.assets.map((entry) => `${entry.key}#${entry.variant}`).sort(),
      TREE_PIECES.flatMap((piece) => TREE_INDIVIDUAL_NUMBERS.flatMap((individual) => ["default", "lod1", "lod2", "impostor"].map((variant) => `${treeKey(piece, individual)}#${variant}`))).sort());

    // Two shared atlases, their normal maps, and three textures for each impostor.
    const recipe = woodlandManifest(await readTreesManifest());
    const simulated = simulatedTreePieces(recipe);
    assert.deepEqual(simulated, []);
    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".png")).length, 0);
    // The dead oak has no leaves: its individuals' translucency maps are the same blank map, stored once.
    assert.equal(resources.filter((name) => name.endsWith(".ktx2")).length, 4 + 3 * TREE_PIECES.length * TREE_INDIVIDUALS - (TREE_INDIVIDUALS - 1));
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual(cost.materials, [...TREES_MATERIALS, TREES_IMPOSTOR_MATERIAL].sort());
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS[TREES_RELEASE]!), []);

    // The wind's hierarchy (#987): every primitive of every level carries _WIND as normalized UNSIGNED_BYTE VEC4.
    for (const entry of manifest.assets) {
      const gltf = JSON.parse(await readFile(path.join(built.bundleDir, entry.path), "utf8"));
      for (const primitive of gltf.meshes.flatMap((mesh: any) => mesh.primitives)) {
        const accessor = gltf.accessors[primitive.attributes._WIND];
        assert.ok(accessor, `${entry.key}#${entry.variant}: _WIND`);
        assert.deepEqual([accessor.componentType, accessor.type, accessor.normalized], [5121, "VEC4", true], `${entry.key}#${entry.variant}: _WIND shape`);
        assert.equal(accessor.count, gltf.accessors[primitive.attributes.POSITION].count);
        for (const [semantic, type] of [["TEXCOORD_0", 5123], ["COLOR_0", 5121]] as const) {
          const stream = gltf.accessors[primitive.attributes[semantic]];
          assert.deepEqual([stream.componentType, stream.normalized, stream.count],
            [type, true, accessor.count], entry.path + " " + semantic);
        }
        const material = gltf.materials[primitive.material];
        assert.ok(material.normalTexture, `${entry.key}#${entry.variant}: normal map`);
        if (entry.variant === "impostor") {
          // The octahedral impostor (#1060): its atlas's normals in object space, its layout in the material.
          assert.equal(material.name, TREES_IMPOSTOR_MATERIAL);
          assert.equal(material.extras.normalMapSpace, "object");
          assert.equal(material.extras.octahedralImpostor.schema, OCTAHEDRAL_IMPOSTOR_SCHEMA);
          continue;
        }
        const tangents = gltf.accessors[primitive.attributes.TANGENT];
        assert.ok(tangents, `${entry.key}#${entry.variant}: TANGENT`);
        assert.deepEqual([tangents.componentType, tangents.type, tangents.count], [5126, "VEC4", accessor.count], `${entry.key}#${entry.variant}: TANGENT shape`);
      }
    }

    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, treeKey(TREE_PIECES[0]), "default", TREES_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    assert.equal(descriptor.assets.length, TREE_PIECES.length * TREE_INDIVIDUALS);
    const io = new NodeIO();
    const crowns: string[] = [];
    const tan = Math.tan(30 * Math.PI / 180);
    for (const asset of descriptor.assets) {
      // Rooted at the trunk foot: the flare runs below the ground, and the tree stands up from it.
      assert.ok(asset.bounds.min[1] < -0.2 && asset.bounds.min[1] > -0.5, `${asset.key} roots below the ground`);
      assert.ok(asset.footprint.height > 2, `${asset.key} stands up`);
      const [lod0, lod1, lod2] = asset.lods.levels;
      assert.ok(lod0.triangles <= TREE_TRIANGLES[asset.kind as TreePiece], `${asset.key}: ${lod0.triangles} triangles, budget ${TREE_TRIANGLES[asset.kind as TreePiece]}`);
      assert.ok(lod1.triangles * 2 <= lod0.triangles, `${asset.key}: lod1 ${lod1.triangles} is at most half of ${lod0.triangles}`);
      assert.ok(lod2.triangles * 2 <= lod1.triangles, `${asset.key}: lod2 ${lod2.triangles} is at most half of ${lod1.triangles}`);
      assert.deepEqual(asset.lods.levels.map((level: any) => level.referenceMaxDistance), [...TREE_LOD_DISTANCES, TREE_IMPOSTOR_DISTANCE, null]);
      assert.ok(Math.abs(asset.lods.boundingSphere.radius / (lod1.minScreenSize * tan) - TREE_LOD_DISTANCES[1]) < 3, `${asset.key}: lod1 ends about ${TREE_LOD_DISTANCES[1]} m away`);
      // Past lod2, the octahedral impostor (#1060), its layout beside the levels.
      const impostor = asset.lods.levels[3];
      assert.deepEqual([impostor.variant, impostor.triangles, impostor.minScreenSize], ["impostor", 8, 0]);
      const wanted = treeImpostorParameters(recipe, asset.kind as TreePiece);
      assert.deepEqual([asset.impostor.schema, asset.impostor.layout, asset.impostor.frames, asset.impostor.frameSize, asset.impostor.atlasSize],
        [OCTAHEDRAL_IMPOSTOR_SCHEMA, "hemi-octahedral", wanted.frames, wanted.cell, (wanted.frames as number) * (wanted.cell as number)], `${asset.key}: the species' impostor`);
      // The crown's ellipsoid (#1023, for render-engine#342): every tree but the bare snag, inside its bounds and above the ground.
      if (asset.kind === "dead-oak") assert.equal(asset.crown, undefined, `${asset.key}: no crown`);
      else {
        assert.equal(asset.growth.generator, "MTree");
        const stem = asset.individual === 1 ? asset.kind : `${asset.kind}-${asset.individual}`;
        for (const variant of ["default", "lod1"]) {
          const file = path.join(outDir, "pieces", `${stem}.${variant}`, `${variant}.glb`);
          if (variant === "default") crowns.push(file);
          const model = await io.readBinary(new Uint8Array(await readFile(file)));
          const bark = model.getRoot().listMeshes().flatMap(mesh => mesh.listPrimitives())
            .filter(part => part.getMaterial()?.getName() === "Greyhaven_Trees_Bark");
          assert.equal(bark.length, 1);
          const position = bark[0]!.getAttribute("POSITION")!;
          const normals = bark[0]!.getAttribute("NORMAL")!.getArray()!;
          assert.ok(barkFacesOut(position.getArray()!, bark[0]!.getIndices()!.getArray()!, normals), `${stem} ${variant} has inside-out bark`);
          const points = Array.from({ length: position.getCount() }, (_, i) => position.getElement(i, []).join(","));
          const foot = new Set(points.filter(point => Number(point.split(",")[1]) < -.29));
          assert.ok(foot.size >= 8, `${stem} ${variant} lost its stem cross-section`);
          assert.equal(barkIslands(points, bark[0]!.getIndices()!.getArray()!), 1, `${stem} ${variant} has disconnected branches`);
        }
        assert.equal(asset.growth.wheel, built.lineage.recipe.mtree?.wheel);
        if (["oak", "beech", "alder"].includes(asset.kind)) {
          assert.ok(asset.trunk.foot > 0 && asset.trunk.middle > 0 && asset.trunk.centre.every(Number.isFinite));
        }
        if (asset.kind === "sapling") assert.equal(asset.trunk, undefined);
        assert.ok(asset.crown.radii.every((r: number) => r > 0.1), `${asset.key}: crown radii ${asset.crown.radii}`);
        assert.ok(asset.crown.center.every((c: number, k: number) => c > asset.bounds.min[k] && c < asset.bounds.max[k]), `${asset.key}: crown centre inside the tree`);
        assert.ok(asset.crown.center[1] - asset.crown.radii[1] > 0, `${asset.key}: crown above the ground`);
      }

      // The trunk's collision: a closed convex prism of 20 triangles around the origin, every edge shared twice.
      const mesh = asset.collisionMesh;
      assert.equal(mesh.shape, "triangle-mesh");
      assert.equal(mesh.convex, true);
      assert.equal(mesh.vertices.length, 12);
      assert.equal(mesh.triangles.length, 20);
      const edges = new Map<string, number>();
      for (const [a, b, c] of mesh.triangles) for (const [p, q] of [[a, b], [b, c], [c, a]]) edges.set(`${p}>${q}`, (edges.get(`${p}>${q}`) ?? 0) + 1);
      for (const key of edges.keys()) assert.ok(edges.has(key.split(">").reverse().join(">")), `${asset.key}: collision edge ${key} has its opposite`);
      const ys = mesh.vertices.map((v: number[]) => v[1]);
      assert.ok(Math.min(...ys) < 0 && Math.max(...ys) > 1, `${asset.key}: collision runs from below the ground up the trunk`);
      // Outward winding: the signed volume is positive.
      let volume = 0;
      for (const [a, b, c] of mesh.triangles) {
        const [p, q, r] = [mesh.vertices[a], mesh.vertices[b], mesh.vertices[c]];
        // Every vertex must lie behind every outward-facing plane.
        const u = q.map((v: number, i: number) => v - p[i]);
        const v = r.map((n: number, i: number) => n - p[i]);
        const normal = [0, 1, 2].map(i => u[(i+1)%3]*v[(i+2)%3] - u[(i+2)%3]*v[(i+1)%3]);
        assert.ok(Math.hypot(...normal) > 1e-8);
        for (const point of mesh.vertices) {
          assert.ok(normal.reduce((sum, n, k) => sum + n * (point[k] - p[k]), 0) < 1e-8, asset.key);
        }
        volume += (p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0])) / 6;
      }
      assert.ok(volume > 0, `${asset.key}: collision winds outward (${volume})`);
    }
    const attachments = spawnSync(blender!, ["--background", "--factory-startup", "--threads", "1", "--python-exit-code", "1",
      "--python", path.join(import.meta.dir, "twig-attachments.py"), "--", ...crowns], { encoding: "utf8", timeout: 120_000 });
    assert.ifError(attachments.error);
    assert.equal(attachments.status, 0, attachments.stdout + attachments.stderr);

    // Individuals (#987): every species has its own, none sharing a silhouette with another.
    for (const piece of TREE_PIECES) {
      const own = descriptor.assets.filter((asset: any) => asset.kind === piece);
      assert.deepEqual(own.map((asset: any) => asset.individual), TREE_INDIVIDUAL_NUMBERS, `${piece}: individuals`);
      const shapes = new Set(own.map((asset: any) => `${asset.footprint.width}x${asset.footprint.depth}x${asset.footprint.height}`));
      assert.equal(shapes.size, TREE_INDIVIDUALS, `${piece}: individuals differ`);
    }
    // Grown crowns (#1015, #1020): twig cards with no opaque core at full detail or lod1, the sky through every crown's
    // body (rays through its inner part that cross cards but no leaf or branch), and lod1 on fewer cards than full detail.
    const observations = built.lineage.observations as Record<string, any>;
    for (const [part, observed] of Object.entries(observations)) {
      if (observed.cards === undefined) continue;
      assert.equal(observed.coreTriangles, undefined, `${part}: no crown core`);
      if (part.endsWith("#default")) assert.ok(observed.skyThrough >= 0.03, `${part}: sky through ${observed.skyThrough}`);
      if (part.endsWith("#lod1")) assert.ok(observed.cards < observations[part.replace("#lod1", "#default")].cards / 2, `${part}: ${observed.cards} cards`);
    }
    const height = (piece: string) => descriptor.assets.find((asset: any) => asset.kind === piece).footprint.height;
    const width = (piece: string) => descriptor.assets.find((asset: any) => asset.kind === piece).footprint.width;
    assert.ok(height("beech") > height("oak") && width("oak") > width("beech"), "the beech is taller, the oak wider");
    assert.ok(width("birch") < width("oak") / 2, "the birch is slender");
    assert.ok(height("sapling") < 3, "the sapling is small");
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
