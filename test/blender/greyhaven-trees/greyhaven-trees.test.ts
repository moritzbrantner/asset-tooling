// Greyhaven trees (docs/greyhaven-trees.md, #568, #987, #1015): the recipe builds a verified gltf-resources-v1 bundle of eight
// trees in three individuals each on one bark atlas and one leaf atlas, each rooted at its trunk foot, with LODs that at
// least halve, far switch distances, trunk collision, the wind's hierarchy on every vertex (_WIND) and both atlases' normal
// maps on exported tangents (#1023). The build skips unless ASSET_TOOLING_BLENDER names a Blender; it needs the
// hydrated Quaternius bark and its normal map (suite.json).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import {
  TREES_DESCRIPTOR_ATTACHMENT, TREES_IMPOSTOR_MATERIAL, TREES_MATERIALS, TREES_RELEASE, TREE_INDIVIDUALS, TREE_IMPOSTOR_DISTANCE, TREE_INDIVIDUAL_NUMBERS, TREE_LOD_DISTANCES, TREE_PIECES, TREE_TRIANGLES,
  TREE_TWIG_MATERIAL, TREE_WOOD_MATERIAL, applyTreeGrowthSettings, buildGreyhavenTrees, createTreeSpec, greyhavenTreeRuns, readTreesManifest, selectTreeBuildPieces, simulatedTreePieces, treeImpostorParameters, treeKey, treeSpecies, validateTreesManifest, type TreePiece,
} from "../../../scripts/build-greyhaven-trees.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";
import { OCTAHEDRAL_IMPOSTOR_SCHEMA } from "../../../src/impostor.js";
import { resolveRecipePiece } from "../../../src/recipe-manifest.js";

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
  const foliageSha256 = "6".repeat(64);
  const bakedWood = { growthSha256: "1".repeat(64), woodSha256: "2".repeat(64), woodFullSha256: "3".repeat(64) };
  const level = createTreeSpec({ piece: "oak", level: 2, ...hashes, simulated: { ...bakedWood, foliageSha256, woodTubesSha256: "5".repeat(64) } });
  assert.deepEqual(Object.keys(level.inputs).sort(), ["bark", "barkNormal", "foliage", "growth", "lod", "script", "species", "wood", "woodFull", "woodTubes"]);
  const full = createTreeSpec({ piece: "oak", level: 0, ...hashes, simulated: { ...bakedWood, foliageSha256 } });
  assert.deepEqual(Object.keys(full.inputs).sort(), ["bark", "barkNormal", "foliage", "growth", "lod", "script", "species", "wood", "woodFull"]);
  assert.deepEqual(full.inputs.foliage, { path: "tree_author_foliage.py", sha256: foliageSha256 });
  assert.throws(() => createTreeSpec({ piece: "oak", level: 0, ...hashes, simulated: bakedWood }), /foliage recipe/);
  assert.throws(() => createTreeSpec({ piece: "oak", level: 2, ...hashes, simulated: { growthSha256: "1".repeat(64), woodSha256: "2".repeat(64), woodFullSha256: "3".repeat(64) } }), /coarse wood tube recipe/);
  assert.throws(() => createTreeSpec({ piece: "oak", level: 0, ...hashes, simulated: { growthSha256: "1".repeat(64), woodSha256: "2".repeat(64), woodFullSha256: "3".repeat(64), woodTubesSha256: "5".repeat(64) } }), /coarse wood tube recipe/);
  assert.throws(() => createTreeSpec({ piece: "oak", level: 1, ...hashes, simulated: { growthSha256: "1".repeat(64), woodSha256: "2".repeat(64) } }), /baked full-detail wood/);
  // Between the collapse and the bake, the game stage takes the collapsed wood and makes it whole again.
  const game = createTreeSpec({ piece: "oak", level: 0, ...hashes, simulated: { growthSha256: "1".repeat(64), woodSha256: "2".repeat(64), woodGameSha256: "4".repeat(64) }, stage: "game" });
  assert.deepEqual([game.parameters.arguments, game.output.path], [{ schemaVersion: 1, piece: "oak", level: 0, stage: "game" }, "game.glb"]);
  assert.equal(game.inputs.foliage, undefined);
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
  const bakedWood = { ...sharedWood, woodFullSha256: "3".repeat(64), foliageSha256: "4".repeat(64) };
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

test("simulated kit selections add explicit pieces once in kit order and replay from the saved recipe", async () => {
  const manifest = await readTreesManifest();
  const adjusted = applyTreeGrowthSettings(manifest, { crownShape: { oak: { "Crown width": 0.9 } } });
  assert.deepEqual(selectTreeBuildPieces(manifest, false, []), TREE_PIECES);
  assert.deepEqual(selectTreeBuildPieces(manifest, true, []), ["oak", "beech"]);
  assert.deepEqual(selectTreeBuildPieces(adjusted, true, ["alder"]), ["oak", "beech", "alder"]);
  const saved = validateTreesManifest(JSON.parse(JSON.stringify(adjusted)));
  assert.deepEqual(selectTreeBuildPieces(saved, true, ["alder", "oak-young", "alder", "oak"]), ["oak", "oak-young", "beech", "alder"]);
  assert.equal(treeSpecies(saved).alder.sha256, treeSpecies(manifest).alder.sha256);
  assert.throws(() => selectTreeBuildPieces(manifest, true, ["pine"]), /pine is not a piece of the trees kit/);
  assert.throws(() => selectTreeBuildPieces(manifest, false, ["alder"]), /--include-piece requires --simulated-only/);
});

test("saved crown controls change the resolved recipe only for their selected species", async () => {
  const manifest = await readTreesManifest();
  const adjusted = applyTreeGrowthSettings(manifest, {
    crownShape: { oak: { "Crown starts at": 0.13, "Crown shift X": 2.7, "Crown shift Y": 0.7, "Crown width": 0.9 } },
  });
  assert.notEqual(treeSpecies(adjusted).oak.sha256, treeSpecies(manifest).oak.sha256);
  assert.equal(treeSpecies(adjusted).beech.sha256, treeSpecies(manifest).beech.sha256);
  assert.equal(resolveRecipePiece(adjusted, "oak").params["crown.shiftX"], 2.7);
  assert.deepEqual(treeSpecies(validateTreesManifest(JSON.parse(JSON.stringify(adjusted)))), treeSpecies(adjusted));
  assert.throws(() => applyTreeGrowthSettings(manifest, { crownShape: { birch: {} } }), /simulated species/);
  assert.throws(() => applyTreeGrowthSettings(manifest, { crownShape: { oak: { "Twig thickness": 2 } } }), /unknown crown control/);
  assert.throws(() => applyTreeGrowthSettings(manifest, { crownShape: { oak: { "Crown width": 0 } } }), /crown.width/);
});

test("foliage settings reach only the selected species' crown and preserve its wood inputs", async () => {
  const manifest = await readTreesManifest();
  const hashes = {
    scriptSha256: "a".repeat(64), lodSha256: "b".repeat(64), barkSha256: "c".repeat(64), barkNormalSha256: "d".repeat(64),
    growthSha256: "1".repeat(64), woodSha256: "2".repeat(64), foliageSha256: "3".repeat(64),
  };
  const settings = { foliageShape: { oak: { "Cluster spread": 1.4, "Foliage density": 0.6, "Leaf droop": -0.5 } } };
  const adjusted = applyTreeGrowthSettings(manifest, settings);
  const original = treeSpecies(manifest);
  const changed = treeSpecies(adjusted);
  assert.notEqual(changed.oak.sha256, original.oak.sha256);
  assert.equal(changed.beech.sha256, original.beech.sha256);
  assert.equal(changed.birch.sha256, original.birch.sha256);
  const foliage = (bytes: Uint8Array) => Object.fromEntries(Object.entries(JSON.parse(new TextDecoder().decode(bytes)).params)
    .filter(([name]) => name.startsWith("foliage.")));
  assert.deepEqual(foliage(changed.oak.bytes), {
    "foliage.spread": 1.4, "foliage.spreadVariation": 0, "foliage.density": 0.6, "foliage.droop": -0.5, "foliage.droopVariation": 0,
  });
  assert.deepEqual(foliage(original.oak.bytes), {});
  const explicitIdentity = applyTreeGrowthSettings(manifest, { foliageShape: { oak: { "Cluster spread": 1, "Foliage density": 1 } } });
  assert.deepEqual(treeSpecies(explicitIdentity), original);
  assert.deepEqual(treeSpecies(validateTreesManifest(JSON.parse(JSON.stringify(adjusted)))), changed);

  const start = (value: typeof manifest) => greyhavenTreeRuns(value, hashes, "5.3.0", { pieces: ["oak"], individuals: [1] })[0]!;
  assert.deepEqual(start(adjusted).spec, start(manifest).spec);
  assert.deepEqual(foliage(start(adjusted).species), {});
  const crownEdit = applyTreeGrowthSettings(adjusted, { crownShape: { oak: { "Crown width": 1.3 } } });
  assert.notDeepEqual(start(crownEdit).spec, start(adjusted).spec);

  assert.throws(() => applyTreeGrowthSettings(manifest, { foliageShape: { birch: {} } }), /simulated species/);
  assert.throws(() => applyTreeGrowthSettings(manifest, { foliageShape: { oak: null } }), /foliage controls/);
  assert.throws(() => applyTreeGrowthSettings(manifest, { foliageShape: { oak: { "Crown width": 1 } } }), /unknown foliage control/);
  assert.throws(() => applyTreeGrowthSettings(manifest, { foliageShape: { oak: { "Foliage density": 0.2 } } }), /foliage.density/);
  assert.throws(() => applyTreeGrowthSettings(manifest, { foliageShape: { oak: { "Leaf droop": Math.PI } } }), /foliage.droop/);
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

    // One opaque bark atlas and one cut-out leaf atlas, each with its normal map (#1023), KTX2 and stored once; for
    // every simulated tree (#1039), its wood's tiling bark per bark kind and its own bake (an object-space normal map and
    // occlusion per individual); and every individual's impostor atlas (#1060: albedo, normal and depth, translucency);
    // inside the kit's cost limit.
    const simulated = simulatedTreePieces(await readTreesManifest());
    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".png")).length, 0);
    // The dead oak has no leaves: its individuals' translucency maps are the same blank map, stored once.
    assert.equal(resources.filter((name) => name.endsWith(".ktx2")).length, 4 + 2 + 2 * simulated.length * TREE_INDIVIDUALS + 3 * TREE_PIECES.length * TREE_INDIVIDUALS - (TREE_INDIVIDUALS - 1));
    const cost = await kitCost(built.bundleDir);
    const woodMaterials = simulated.flatMap((piece) => TREE_INDIVIDUAL_NUMBERS.map((individual) => `${TREE_WOOD_MATERIAL}.${treeKey(piece, individual).split(".").at(-1)}`));
    const twigMaterials = [`${TREE_TWIG_MATERIAL}.beech`, `${TREE_TWIG_MATERIAL}.furrowed`];
    assert.deepEqual(cost.materials, [...TREES_MATERIALS, TREES_IMPOSTOR_MATERIAL, ...woodMaterials, ...twigMaterials].sort());
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS[TREES_RELEASE]!), []);

    // The wind's hierarchy (#987): every primitive of every level carries _WIND as normalized UNSIGNED_BYTE VEC4.
    for (const entry of manifest.assets) {
      const gltf = JSON.parse(await readFile(path.join(built.bundleDir, entry.path), "utf8"));
      for (const primitive of gltf.meshes.flatMap((mesh: any) => mesh.primitives)) {
        const accessor = gltf.accessors[primitive.attributes._WIND];
        assert.ok(accessor, `${entry.key}#${entry.variant}: _WIND`);
        assert.deepEqual([accessor.componentType, accessor.type, accessor.normalized], [5121, "VEC4", true], `${entry.key}#${entry.variant}: _WIND shape`);
        assert.equal(accessor.count, gltf.accessors[primitive.attributes.POSITION].count);
        assert.ok(primitive.attributes.COLOR_0, `${entry.key}#${entry.variant}: COLOR_0 keeps the tint`);
        // Relief (#1023): every material has its normal map, on MikkTSpace tangents for every vertex; a simulated tree's
        // wood (#1039) has its bake in object space on TEXCOORD_1 instead, which needs none.
        const material = gltf.materials[primitive.material];
        if (material.name.startsWith(TREE_TWIG_MATERIAL)) {
          // A simulated tree's thin wood: the tiling bark alone, no maps and so no tangents.
          assert.ok(!material.normalTexture && primitive.attributes.TANGENT === undefined && primitive.attributes.TEXCOORD_1 === undefined, `${entry.key}#${entry.variant}: twigs`);
          continue;
        }
        assert.ok(material.normalTexture, `${entry.key}#${entry.variant}: normal map`);
        if (entry.variant === "impostor") {
          // The octahedral impostor (#1060): its atlas's normals in object space, its layout in the material.
          assert.equal(material.name, TREES_IMPOSTOR_MATERIAL);
          assert.equal(material.extras.normalMapSpace, "object");
          assert.equal(material.extras.octahedralImpostor.schema, OCTAHEDRAL_IMPOSTOR_SCHEMA);
          continue;
        }
        if (material.extras?.normalMapSpace === "object") {
          assert.ok(material.name.startsWith(TREE_WOOD_MATERIAL), `${entry.key}#${entry.variant}: an object-space map is the wood's`);
          assert.deepEqual([material.normalTexture.texCoord, material.occlusionTexture.texCoord], [1, 1], `${entry.key}#${entry.variant}: the bake on TEXCOORD_1`);
          assert.ok(primitive.attributes.TEXCOORD_1 !== undefined && primitive.attributes.TANGENT === undefined, `${entry.key}#${entry.variant}: wood UVs`);
          continue;
        }
        const tangents = gltf.accessors[primitive.attributes.TANGENT];
        assert.ok(tangents, `${entry.key}#${entry.variant}: TANGENT`);
        assert.deepEqual([tangents.componentType, tangents.type, tangents.count], [5126, "VEC4", accessor.count], `${entry.key}#${entry.variant}: TANGENT shape`);
      }
    }

    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, treeKey(TREE_PIECES[0]), "default", TREES_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    assert.equal(descriptor.assets.length, TREE_PIECES.length * TREE_INDIVIDUALS);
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
      const wanted = treeImpostorParameters(await readTreesManifest(), asset.kind as TreePiece);
      assert.deepEqual([asset.impostor.schema, asset.impostor.layout, asset.impostor.frames, asset.impostor.frameSize, asset.impostor.atlasSize],
        [OCTAHEDRAL_IMPOSTOR_SCHEMA, "hemi-octahedral", wanted.frames, wanted.cell, (wanted.frames as number) * (wanted.cell as number)], `${asset.key}: the species' impostor`);
      // The crown's ellipsoid (#1023, for render-engine#342): every tree but the bare snag, inside its bounds and above the ground.
      if (asset.kind === "dead-oak") assert.equal(asset.crown, undefined, `${asset.key}: no crown`);
      else {
        assert.ok(asset.crown.radii.every((r: number) => r > 0.1), `${asset.key}: crown radii ${asset.crown.radii}`);
        assert.ok(asset.crown.center.every((c: number, k: number) => c > asset.bounds.min[k] && c < asset.bounds.max[k]), `${asset.key}: crown centre inside the tree`);
        assert.ok(asset.crown.center[1] - asset.crown.radii[1] > 0, `${asset.key}: crown above the ground`);
      }

      // The trunk's collision: a closed tube of at most 240 triangles around the origin, every edge shared twice.
      const mesh = asset.collisionMesh;
      assert.equal(mesh.shape, "triangle-mesh");
      assert.ok(mesh.triangles.length <= 240, `${asset.key}: ${mesh.triangles.length} collision triangles`);
      const edges = new Map<string, number>();
      for (const [a, b, c] of mesh.triangles) for (const [p, q] of [[a, b], [b, c], [c, a]]) edges.set(`${p}>${q}`, (edges.get(`${p}>${q}`) ?? 0) + 1);
      for (const key of edges.keys()) assert.ok(edges.has(key.split(">").reverse().join(">")), `${asset.key}: collision edge ${key} has its opposite`);
      const ys = mesh.vertices.map((v: number[]) => v[1]);
      assert.ok(Math.min(...ys) < 0 && Math.max(...ys) > 1, `${asset.key}: collision runs from below the ground up the trunk`);
      // Outward winding: the signed volume is positive.
      let volume = 0;
      for (const [a, b, c] of mesh.triangles) {
        const [p, q, r] = [mesh.vertices[a], mesh.vertices[b], mesh.vertices[c]];
        volume += (p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0])) / 6;
      }
      assert.ok(volume > 0, `${asset.key}: collision winds outward (${volume})`);
    }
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
    // Grown, not assembled (#1039): a simulated tree records how it grew and its wood high to low, every level reading
    // the one 256 px bake of its fused wood.
    for (const asset of descriptor.assets.filter((asset: any) => simulated.includes(asset.kind))) {
      assert.ok(asset.growth.seasons >= 10 && asset.growth.internodes > 500 && asset.growth.scars > 0, `${asset.key}: grown ${JSON.stringify(asset.growth)}`);
      const wood = asset.highToLow;
      assert.equal(wood.material, `${TREE_WOOD_MATERIAL}.${asset.key.split(".").at(-1)}`);
      assert.deepEqual([wood.maps.texCoord, wood.maps.normalMapSpace, wood.maps.normal, wood.maps.occlusion], [1, "object", 256, 256]);
      assert.ok(wood.source.triangles > 50 * wood.levels[0].woodTriangles, `${asset.key}: the source is far denser than its game wood`);
      assert.deepEqual(wood.levels.map((level: any) => level.variant), ["default", "lod1", "lod2"]);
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
