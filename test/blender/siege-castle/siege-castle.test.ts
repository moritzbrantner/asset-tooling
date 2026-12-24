// The Siege castle kit (docs/siege-castle.md): three baked atlases split into one asset per part, its variants the nodes, each piece the size of the
// bodies its descriptor states. The build skips unless ASSET_TOOLING_BLENDER names a Blender.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { buildSiegeCastle, createSiegeSpec, SIEGE_DESCRIPTOR_ATTACHMENT, SIEGE_MATERIALS, SIEGE_RELEASE, SIEGE_TRIANGLE_BUDGET, siegeKey, siegePart } from "../../../scripts/build-siege-castle.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

const STONES = ["limestone", "sandstone", "brick", "granite"];
const RINGS = [8, 10, 12];
const PLAIN = ["stretcher", "header", ...RINGS.map((n) => `voussoir-${n}`)];
const DRESSED = [...["plinth", "plinth-left", "plinth-right", "quoin-left", "quoin-right", "string", "string-left", "string-right"].map((dress) => `stretcher-${dress}`),
  "header-quoin", "header-string", "half-string", ...RINGS.flatMap((n) => [`voussoir-${n}-plinth`, `voussoir-${n}-string`])];
const BLOCKS = [...PLAIN, ...DRESSED, "half", "loop", "merlon", "arch", "fragment"];
const ROOFS = ["roof-r8", "roof-r10", "roof-r12", "roof-s2", "roof-s3", "roof-bay", "fragment"];
const TIMBER = ["door", "door-split", "door-broken", "bar", "portcullis", "portcullis-broken", "deck-r8", "deck-r10", "deck-r12", "deck-s2", "deck-s3", "deck-s4", "deck-s5", "fragment"];
const REST = ["granite.boulder", "trebuchet.frame", "trebuchet.arm", "trebuchet.chest", "trebuchet.pouch", "standard.pole", "standard.cloth", "ram.frame", "ram.beam", "ram.wheel"];

test("a siege castle spec runs the recipe for one atlas with its four helper sources", () => {
  const sha = "a".repeat(64);
  const spec = createSiegeSpec({ atlas: "stone", scriptSha256: sha, inputSha256: { common: sha, highlow: sha, lodbake: sha, masonry: sha }, blenderVersion: "5.2.2" });
  assert.deepEqual(spec.parameters, { blenderVersion: "5.2.2", arguments: { schemaVersion: 1, atlas: "stone", edge: 2048, source: null } });
  assert.deepEqual(Object.keys(spec.inputs).sort(), ["common", "highlow", "lodbake", "masonry", "script"]);
  assert.equal(SIEGE_RELEASE, "siege-castle", "one rolling release, never numbered");
});

test("the recipe builds a verified kit whose pieces are the bodies they stand for", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 2_400_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "siege-castle-"));
  try {
    const built = await buildSiegeCastle({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    const parts = new Set(manifest.assets.map((entry) => entry.key.slice(siegeKey("").length)));
    const expected = [...STONES.flatMap((s) => BLOCKS.map((b) => `${s}.${b}`)), ...["tile", "slate"].flatMap((c) => ROOFS.map((r) => `${c}.${r}`)), ...TIMBER.map((t) => `timber.${t}`), ...REST];
    assert.deepEqual([...parts].sort(), expected.sort());

    // Three materials of three maps each, stored once as KTX2, one draw a piece (an asset is its variants), inside the cost limit.
    const resources = await readdir(path.join(built.bundleDir, "resources"));
    assert.equal(resources.filter((name) => name.endsWith(".png")).length, 0);
    assert.equal(resources.filter((name) => name.endsWith(".ktx2")).length, 9);
    const cost = await kitCost(built.bundleDir);
    assert.deepEqual([...cost.materials].sort(), Object.values(SIEGE_MATERIALS).sort());
    assert.equal(cost.maxima.drawCalls, 16);
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS[SIEGE_RELEASE]!), []);

    for (const [piece, document] of Object.entries(built.documents)) {
      const [material, ...others] = document.getRoot().listMaterials();
      assert.equal(others.length, 0, `${piece} has one material`);
      assert.equal(material!.getExtras().normalMapSpace, "object", `${piece} declares its object-space normals`);
      for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
        assert.ok(primitive.getAttribute("COLOR_0"), `${piece} has COLOR_0`);
        assert.ok(primitive.getAttribute("TEXCOORD_0"), `${piece} has UVs`);
        assert.equal(primitive.getAttribute("TANGENT"), null, `${piece} needs no tangents`);
      }
    }

    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, manifest.assets[0]!.key, "default", SIEGE_DESCRIPTOR_ATTACHMENT).catch(() =>
      readAssetBundleAttachment(built.bundleDir, manifest, siegeKey(built.descriptor.assets[0]!.role), "default", SIEGE_DESCRIPTOR_ATTACHMENT))).toString("utf8"));
    assert.deepEqual([...new Set(descriptor.assets.map((asset: any) => asset.key))].sort(), manifest.assets.map((entry) => entry.key).sort());
    for (const asset of descriptor.assets) {
      const node = built.documents[siegePart(asset.role)]!.getRoot().listNodes().find((each) => each.getName() === asset.role);
      assert.equal(node?.getMesh()?.listPrimitives().length, 1, `${asset.role} is one node of one draw`);
    }
    for (const asset of descriptor.assets) {
      const budget = asset.part === "arch" ? SIEGE_TRIANGLE_BUDGET.arch : /^(trebuchet|standard|ram)/.test(asset.part) ? SIEGE_TRIANGLE_BUDGET.engine
        : ["door", "bar", "portcullis"].includes(asset.part) ? SIEGE_TRIANGLE_BUDGET.gate : asset.class === "roof" ? SIEGE_TRIANGLE_BUDGET.roof : SIEGE_TRIANGLE_BUDGET.block;
      assert.ok(asset.triangles <= budget, `${asset.key}: ${asset.triangles} triangles`);
      assert.ok(asset.collisionProxies?.length || asset.collisionSphere || asset.collision === "none", `${asset.key} declares its collision`);
      if (!["stone", "timber"].includes(asset.class) || asset.part.startsWith("standard")) continue;
      // A block fills its body and does not stick out of it, or it would show through its neighbours. Only the outer face of
      // a dressed foot or string course stands proud, a round tower's stones bulge to its circle, and a battered door has holes
      // and planks that sprang a little out of line.
      const proud = asset.dress && asset.class === "stone" ? 0.21 : asset.part.startsWith("voussoir") ? 0.13 : 0;
      const holes = asset.part !== asset.role.split(".")[1] && asset.class === "timber";
      for (const k of [0, 1, 2]) {
        const lo = Math.min(...asset.collisionProxies.map((box: any) => box.center[k] - box.size[k] / 2)), hi = Math.max(...asset.collisionProxies.map((box: any) => box.center[k] + box.size[k] / 2));
        const tapers = asset.part.startsWith("voussoir") && k === 0 ? 0.26 : 0;
        const out = 0.012 + tapers + (k === 1 ? 0 : proud) + (holes ? 0.03 : 0);
        assert.ok(asset.bounds.min[k] > lo - out && asset.bounds.max[k] < hi + out, `${asset.key} stays inside its body along ${"xyz"[k]}: ${asset.bounds.min[k]} to ${asset.bounds.max[k]}`);
        assert.ok(holes || (asset.bounds.min[k] < lo + 0.05 && asset.bounds.max[k] > hi - 0.05), `${asset.key} fills its body along ${"xyz"[k]}`);
      }
    }
    const mass = (role: string) => descriptor.assets.find((asset: any) => asset.role === role).mass;
    assert.equal(mass("granite.stretcher.0"), 1123.2);
    assert.ok(mass("brick.stretcher.0") < mass("sandstone.stretcher.0") && mass("sandstone.stretcher.0") < mass("limestone.stretcher.0"));

    // Plain blocks come one for each place in the wall's masonry.
    const variants = (role: string) => descriptor.assets.filter((asset: any) => asset.role.replace(/\.\d+$/, "") === role).length;
    for (const stone of STONES) assert.deepEqual(PLAIN.map((part) => variants(`${stone}.${part}`)), [16, 16, 8, 8, 8]);

    // Every bake met its source nearly everywhere; a wall's masonry sheet is computed and has none.
    for (const atlas of Object.values(descriptor.materials) as any[]) for (const bake of atlas.bakes) {
      if (bake.computed) continue;
      const texels = bake.size ** 2 * bake.coverage;
      assert.ok(bake.misses.normal < 0.02 * texels, `${bake.group}: ${bake.misses.normal} of ${Math.round(texels)} texels missed the source`);
      assert.ok(bake.source > 20 * bake.triangles, `${bake.group}: the source is many times the game mesh`);
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
