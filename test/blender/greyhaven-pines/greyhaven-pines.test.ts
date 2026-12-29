// Greyhaven pines (docs/greyhaven-pines.md, #569, #844, #1016): the recipe builds a verified gltf-resources-v1 bundle of ten
// conifers and a needle-litter scatter on one bark atlas and one needle atlas, each tree rooted at its trunk foot, with LODs that at least halve, far
// switch distances and trunk collision, three individuals of each tree and the wind's hierarchy on every vertex (_WIND, #987), both atlases'
// normal maps on exported tangents (#1023), and the litter on the scatter LOD exception. The build skips unless ASSET_TOOLING_BLENDER
// names a Blender; it needs the hydrated Quaternius bark and its normal map and the Poly Haven fir twig maps (suite.json).
import { NodeIO } from "@gltf-transform/core";
import test from "node:test";
import assert from "node:assert/strict";
import { assertMossSites, assertTrunk } from "../../attach-site-checks.ts";
import { assertCollisionFit, assertCollisionPieces, collisionFit } from "../../tree-collision-checks.ts";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import {
  PINES_DESCRIPTOR_ATTACHMENT, PINES_IMPOSTOR_MATERIAL, PINES_MATERIALS, PINES_RELEASE, PINE_IMPOSTOR_DISTANCE, PINE_LOD_DISTANCES, PINE_PIECES, PINE_SCATTER, PINE_SCATTER_TRIANGLES, PINE_TREES, PINE_TRIANGLES,
  PINE_INDIVIDUALS, buildGreyhavenPines, createPineSpec, pineImpostorParameters, pineIndividuals, pineKey, pineVariants, readPinesManifest,
} from "../../../scripts/build-greyhaven-pines.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";
import { OCTAHEDRAL_IMPOSTOR_SCHEMA } from "../../../src/impostor.js";
const isTree = (piece: string) => (PINE_TREES as readonly string[]).includes(piece);

test("the pine spec runs the packaged recipe for exactly one piece and level", () => {
  const hashes = { script: "a", trees: "b", conifer: "c", lod: "d", mtree: "2", mtreeArchive: "3", bark: "e", barkNormal: "1", needles: "f", needleAlpha: "0", species: "9" };
  const spec = createPineSpec({ piece: "spruce", level: 2, hashes: Object.fromEntries(Object.entries(hashes).map(([k, v]) => [k, v.repeat(64)])) as typeof hashes, blenderVersion: "5.2.2" });
  assert.deepEqual(spec.parameters, { blenderVersion: "5.2.2", arguments: { schemaVersion: 1, piece: "spruce", level: 2 } });
  assert.equal(spec.assetId, "greyhaven-pines.kit.spruce");
  const third = createPineSpec({ piece: "spruce", individual: 3, level: 0, hashes: Object.fromEntries(Object.entries(hashes).map(([k, v]) => [k, v.repeat(64)])) as typeof hashes, blenderVersion: "5.3.0" });
  assert.equal(third.assetId, "greyhaven-pines.kit.spruce-3");
  assert.deepEqual(third.parameters.arguments, { schemaVersion: 1, piece: "spruce", level: 0, individual: 3 });
  assert.throws(() => createPineSpec({ piece: "needle-litter", individual: 2, level: 0, hashes: Object.fromEntries(Object.entries(hashes).map(([k, v]) => [k, v.repeat(64)])) as typeof hashes, blenderVersion: "5.3.0" }));
  assert.equal(PINES_RELEASE, "greyhaven-pines", "one rolling release, never numbered");
  assert.ok(PINE_LOD_DISTANCES[0] >= 60 && PINE_LOD_DISTANCES[1] >= 180, "full detail to at least 60 m, the last level beyond 180 m");
});

test("the recipe builds a verified kit on two atlases within its limits", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 3_000_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "greyhaven-pines-"));
  try {
    const built = await buildGreyhavenPines({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual(manifest.assets.map((entry) => `${entry.key}#${entry.variant}`).sort(),
      PINE_PIECES.flatMap((piece) => pineIndividuals(piece).flatMap((individual) => [...pineVariants(piece), ...(isTree(piece) ? ["impostor"] : [])]
        .map((variant) => `${pineKey(piece, individual)}#${variant}`))).sort());

    // The wind's hierarchy (#987): every primitive of every level carries _WIND as normalized UNSIGNED_BYTE VEC4.
    for (const entry of manifest.assets) {
      const gltf = JSON.parse(await readFile(path.join(built.bundleDir, entry.path), "utf8"));
      for (const primitive of gltf.meshes.flatMap((mesh: any) => mesh.primitives)) {
        const accessor = gltf.accessors[primitive.attributes._WIND];
        assert.ok(accessor, `${entry.key}#${entry.variant}: _WIND`);
        assert.deepEqual([accessor.componentType, accessor.type, accessor.normalized], [5121, "VEC4", true], `${entry.key}#${entry.variant}: _WIND shape`);
        assert.equal(accessor.count, gltf.accessors[primitive.attributes.POSITION].count);
        assert.ok(primitive.attributes.COLOR_0, `${entry.key}#${entry.variant}: COLOR_0 keeps the tint`);
        // Relief (#1023): every material has its normal map, on MikkTSpace tangents for every vertex; the impostor's
        // (#1060) is in object space and needs none.
        const material = gltf.materials[primitive.material];
        assert.ok(material.normalTexture, `${entry.key}#${entry.variant}: normal map`);
        if (entry.variant === "impostor") {
          assert.deepEqual([material.name, material.extras.normalMapSpace, material.extras.octahedralImpostor.schema], [PINES_IMPOSTOR_MATERIAL, "object", OCTAHEDRAL_IMPOSTOR_SCHEMA]);
          continue;
        }
        const tangents = gltf.accessors[primitive.attributes.TANGENT];
        assert.ok(tangents, `${entry.key}#${entry.variant}: TANGENT`);
        assert.deepEqual([tangents.componentType, tangents.type, tangents.count], [5126, "VEC4", accessor.count], `${entry.key}#${entry.variant}: TANGENT shape`);
      }
    }

    // One opaque bark atlas and one cut-out needle atlas, each with its normal map (#1023), KTX2 and stored once, and every
    // tree's impostor atlas (#1060: albedo, normal and depth, translucency), inside the kit's cost limit.
    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".png")).length, 0);
    // The snag has no needles: its individuals' translucency maps are the same blank map, stored once.
    assert.equal(resources.filter((name) => name.endsWith(".ktx2")).length, 4 + 3 * PINE_TREES.length * PINE_INDIVIDUALS - (PINE_INDIVIDUALS - 1));
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual(cost.materials, [...PINES_MATERIALS, PINES_IMPOSTOR_MATERIAL].sort());
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS[PINES_RELEASE]!), []);

    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, pineKey(PINE_PIECES[0]), "default", PINES_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    assert.equal(descriptor.assets.length, PINE_TREES.length * PINE_INDIVIDUALS + PINE_SCATTER.length);
    // Individuals (#987): every tree has its own, none sharing a silhouette with another.
    for (const tree of PINE_TREES) {
      const own = descriptor.assets.filter((asset: any) => asset.kind === tree);
      assert.deepEqual(own.map((asset: any) => asset.individual), pineIndividuals(tree), `${tree}: individuals`);
      const shapes = new Set(own.map((asset: any) => `${asset.footprint.width}x${asset.footprint.depth}x${asset.footprint.height}`));
      assert.equal(shapes.size, PINE_INDIVIDUALS, `${tree}: individuals differ`);
    }
    // Crowns without a core (#1016): spruce sprigs and Scots pine tufts on branches, no opaque core or shell at full
    // detail or lod1, and the sky through every crown's body at full detail. The sapling keeps its clump crown.
    for (const [part, observed] of Object.entries(built.lineage.observations as Record<string, any>)) {
      if (observed.cardsBefore === undefined || part.startsWith(`${pineKey("pine-sapling")}`)) continue;
      assert.equal(observed.coreTriangles, undefined, `${part}: no crown core`);
      if (part.endsWith("#default")) assert.ok(observed.skyThrough >= 0.03, `${part}: sky through ${observed.skyThrough}`);
    }
    const tan = Math.tan(30 * Math.PI / 180);
    for (const asset of descriptor.assets.filter((entry: any) => (PINE_TREES as readonly string[]).includes(entry.kind))) {
      // Ivy and moss fit (#1135): the Scots pines and the poles always declare their clean trunk.
      assertTrunk(asset, /^(scots-pine|spruce-pole)/.test(asset.kind));
      // Rooted at the trunk foot: the flare runs below the ground, and the tree stands up from it.
      assert.ok(asset.bounds.min[1] < -0.2 && asset.bounds.min[1] > -0.5, `${asset.key} roots below the ground`);
      // The smallest, the saplings' individuals (#987), stand about 2 m.
      assert.ok(asset.footprint.height > 1.5, `${asset.key} stands up`);
      const [lod0, lod1, lod2] = asset.lods.levels;
      assert.ok(lod0.triangles <= PINE_TRIANGLES[asset.kind as keyof typeof PINE_TRIANGLES], `${asset.key}: ${lod0.triangles} triangles, budget ${PINE_TRIANGLES[asset.kind as keyof typeof PINE_TRIANGLES]}`);
      assert.ok(lod1.triangles * 2 <= lod0.triangles, `${asset.key}: lod1 ${lod1.triangles} is at most half of ${lod0.triangles}`);
      assert.ok(lod2.triangles * 2 <= lod1.triangles, `${asset.key}: lod2 ${lod2.triangles} is at most half of ${lod1.triangles}`);
      assert.deepEqual(asset.lods.levels.map((level: any) => level.referenceMaxDistance), [...PINE_LOD_DISTANCES, PINE_IMPOSTOR_DISTANCE, null]);
      assert.ok(Math.abs(asset.lods.boundingSphere.radius / (lod1.minScreenSize * tan) - PINE_LOD_DISTANCES[1]) < 3, `${asset.key}: lod1 ends about ${PINE_LOD_DISTANCES[1]} m away`);
      // Past lod2, the octahedral impostor (#1060), its layout beside the levels.
      const impostor = asset.lods.levels[3];
      assert.deepEqual([impostor.variant, impostor.triangles, impostor.minScreenSize], ["impostor", 8, 0]);
      const wanted = pineImpostorParameters(await readPinesManifest(), asset.kind);
      assert.deepEqual([asset.impostor.schema, asset.impostor.layout, asset.impostor.frames, asset.impostor.frameSize, asset.impostor.atlasSize],
        [OCTAHEDRAL_IMPOSTOR_SCHEMA, "hemi-octahedral", wanted.frames, wanted.cell, (wanted.frames as number) * (wanted.cell as number)], `${asset.key}: the species' impostor`);
      // The crown's ellipsoid (#1023, for render-engine#342): every tree but the snag, inside its bounds and above the ground.
      if (asset.kind === "pine-dead") assert.equal(asset.crown, undefined, `${asset.key}: no crown`);
      else {
        assert.ok(asset.crown.radii.every((r: number) => r > 0.1), `${asset.key}: crown radii ${asset.crown.radii}`);
        assert.ok(asset.crown.center.every((c: number, k: number) => c > asset.bounds.min[k] && c < asset.bounds.max[k]), `${asset.key}: crown centre inside the tree`);
        assert.ok(asset.crown.center[1] - asset.crown.radii[1] > 0, `${asset.key}: crown above the ground`);
      }

      // The pieces a body walks and jumps against: on the bark, along the trunk and the thick limbs.
      assertCollisionPieces(asset.key, asset.collisionPieces);
      // The spruces' thinner whorls leave the trunk every few decimetres: their stubs count as bark that stands out.
      const fit = collisionFit(await new NodeIO().read(path.join(outDir, "pieces", `${asset.kind}${asset.individual === 1 ? "" : `-${asset.individual}`}.default`, "default.glb")), built.lineage.observations[`${asset.key}#default`].wood, asset.collisionPieces);
      assertCollisionFit(asset.key, fit, 0.1);

      // The trunk's collision: a closed tube of at most 240 triangles around the origin, every edge shared twice.
      const mesh = asset.collisionMesh;
      assert.equal(mesh.shape, "triangle-mesh");
      assert.ok(mesh.triangles.length <= 240, `${asset.key}: ${mesh.triangles.length} collision triangles`);
      const edges = new Map<string, number>();
      for (const [a, b, c] of mesh.triangles) for (const [p, q] of [[a, b], [b, c], [c, a]]) edges.set(`${p}>${q}`, (edges.get(`${p}>${q}`) ?? 0) + 1);
      for (const key of edges.keys()) assert.ok(edges.has(key.split(">").reverse().join(">")), `${asset.key}: collision edge ${key} has its opposite`);
      const ys = mesh.vertices.map((v: number[]) => v[1]);
      assert.ok(Math.min(...ys) < 0 && Math.max(...ys) > 1, `${asset.key}: collision runs from below the ground up the trunk`);
      let volume = 0;
      for (const [a, b, c] of mesh.triangles) {
        const [p, q, r] = [mesh.vertices[a], mesh.vertices[b], mesh.vertices[c]];
        volume += (p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0])) / 6;
      }
      assert.ok(volume > 0, `${asset.key}: collision winds outward (${volume})`);
    }
    const piece = (kind: string) => descriptor.assets.find((asset: any) => asset.kind === kind);
    assert.ok(piece("scots-pine").footprint.height > piece("spruce").footprint.height, "the Scots pine is taller than the spruce");
    // The old growth (#844) towers over the upland pines, and its crowns start high on a clean bole.
    for (const kind of ["spruce-giant", "silver-fir-giant", "scots-pine-giant"]) {
      assert.ok(piece(kind).footprint.height > 28, `${kind} towers (${piece(kind).footprint.height} m)`);
    }
    assert.ok(piece("spruce-pole").footprint.height > 20 && piece("spruce-pole").footprint.height < piece("spruce-giant").footprint.height, "the pole spruce is the middle layer");

    // The needle litter: walk-through, flat, cheap, two levels on the scatter exception.
    for (const kind of PINE_SCATTER) {
      const litter = piece(kind);
      assert.equal(litter.collision, "none");
      assert.equal(litter.collisionMesh, undefined);
      assert.equal(litter.maxDistance, 60);
      assert.ok(litter.bounds.min[1] >= 0 && litter.footprint.height < 0.05, `${kind} lies flat just above the ground`);
      const [lod0, lod1] = litter.lods.levels;
      assert.equal(litter.lods.levels.length, 2);
      assert.ok(lod0.triangles <= PINE_SCATTER_TRIANGLES, `${kind}: ${lod0.triangles} triangles`);
      assert.ok(lod1.triangles * 2 <= lod0.triangles, `${kind}: lod1 ${lod1.triangles} is at most half of ${lod0.triangles}`);
      assert.equal(lod1.minScreenSize, 0);
    }
    assert.ok(piece("scots-pine").footprint.width > piece("scots-pine").footprint.height / 4, "the Scots pine's crown spreads wide");
    assert.ok(piece("spruce-young").footprint.height < piece("spruce").footprint.height / 2, "the young spruce is small");
    assert.ok(piece("pine-sapling").footprint.height < 3, "the sapling is small");
    const windswept = piece("scots-pine-windswept");
    assert.ok(windswept.bounds.max[0] > -windswept.bounds.min[0] + 1, "the windswept pine leans towards +X");
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
