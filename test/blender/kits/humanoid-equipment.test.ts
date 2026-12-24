// Humanoid equipment (#517, docs/humanoid-equipment.md): the weapons, throwables, archery pieces and headwear build once
// as their own verified kit, every item with its grip frame and `humanoid-item` attachment, within the kit's limits.
// The item checks moved here from the Ranger test when the figures dropped their copies.
// The build skips unless ASSET_TOOLING_BLENDER names a Blender.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, readAssetBundleGltf, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { validateHumanoidItemDescriptor } from "../../../src/humanoid-sockets.js";
import { EQUIPMENT_RELEASE, buildHumanoidEquipment } from "../../../scripts/build-humanoid-equipment.ts";
import { EQUIPMENT_LOOKS, EQUIPMENT_MORE_ARCHERY, EQUIPMENT_MORE_ITEMS, HAND_TOOLS, ITEM_LOD_CHAIN_ATTACHMENT, ITEM_LOOKS_ATTACHMENT, ITEM_LOOKS_SCHEMA, RANGER_ARCHERY,
  RANGER_HEADWEAR, RANGER_HELD_ITEMS, RANGER_ITEM_ATTACHMENT, RANGER_THROWABLES, RANGER_TINKER_ITEMS, RANGER_WEAPONS, SOCKET_ROLES, TEXTURED_ITEMS,
  itemLooksDescriptor, rangerItemDescriptor } from "../../../scripts/humanoid-equipment.ts";
import { WEAPON_ROLES } from "../../../src/weapon-recipes.js";
import { ARCHERY_ROLES } from "../../../src/archery-recipes.js";
import { KIT_LOD_CHAIN_SCHEMA, checkLodChain } from "../../../src/kit-lod-policy.js";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

const MORE = [...EQUIPMENT_MORE_ITEMS, ...EQUIPMENT_MORE_ARCHERY];
const ITEMS = [...RANGER_WEAPONS, ...RANGER_ARCHERY, ...RANGER_HEADWEAR, ...RANGER_THROWABLES, ...RANGER_HELD_ITEMS, ...RANGER_TINKER_ITEMS, ...MORE]
  .map(({ key }) => key);
const TEXTURED = Object.keys(TEXTURED_ITEMS);
/**
 * #969, #1300: the extent (metres, min and max) along the item's long axis that each textured item keeps from the factor-only
 * piece it replaced, so hand placement, sheath poses and measured strike capsules (src/combat-clip-checks.ts) still fit.
 */
const TEXTURED_EXTENTS: Record<string, { axis: number; min: number; max: number }> = {
  "equipment.sword.great": { axis: 1, min: -0.412, max: 1.19 }, "equipment.axe.great": { axis: 1, min: -0.36, max: 1.1 },
  "equipment.hammer.great": { axis: 1, min: -0.36, max: 1.2 }, "equipment.warhammer.maul": { axis: 1, min: -0.3, max: 0.748 },
  "equipment.spear.leaf": { axis: 1, min: -0.83, max: 1.46 }, "equipment.book.tome": { axis: 1, min: -0.115, max: 0.115 },
  "equipment.arrow": { axis: 2, min: -0.008, max: 0.76 },
  "equipment.tool.basket": { axis: 0, min: 0.013, max: 0.34 }, "equipment.tool.broom": { axis: 1, min: -0.8, max: 0.65 },
  "equipment.tool.bucket": { axis: 0, min: -0.05, max: 0.38 }, "equipment.tool.fishing-rod": { axis: 1, min: -0.32, max: 2.3 },
  "equipment.tool.hammer": { axis: 1, min: -0.1, max: 0.286 }, "equipment.tool.hoe": { axis: 1, min: -0.8, max: 0.74 },
  "equipment.tool.lantern": { axis: 0, min: -0.008, max: 0.32 }, "equipment.tool.pitchfork": { axis: 1, min: -0.8, max: 1.24 },
  "equipment.tool.tankard": { axis: 1, min: -0.07, max: 0.07 }, "equipment.tool.walking-stick": { axis: 1, min: -0.88, max: 0.206 },
  "equipment.tool.wood-axe": { axis: 1, min: -0.16, max: 0.62 },
};
/** Base colour, normal and packed roughness and metal maps; the lantern (#1300) adds its glow. */
const imageCount = (key: string) => key === "equipment.tool.lantern" ? 4 : 3;

test("the equipment is one rolling release with a budget and the Ranger's item keys", () => {
  assert.equal(EQUIPMENT_RELEASE, "humanoid-equipment");
  assert.ok(KIT_BUDGETS[EQUIPMENT_RELEASE], "the release has a cost budget");
  assert.equal(new Set(ITEMS).size, ITEMS.length);
  for (const key of ITEMS) assert.match(key, /^equipment\./);
});

test("#857's looks are named kit looks, reduced to each item's own materials", () => {
  for (const { key, looks } of MORE) {
    assert.equal(new Set(looks).size, looks.length, key);
    for (const id of looks) assert.ok(EQUIPMENT_LOOKS[id], `${key}: ${id}`);
  }
  const descriptor = itemLooksDescriptor("equipment.sword.short", ["steel", "iron", "leather"], ["bronze", "wood.dark"]);
  assert.equal(descriptor.schema, ITEM_LOOKS_SCHEMA);
  // `default` first; `wood.dark` changes none of the sword's materials, so it is left out.
  assert.deepEqual(descriptor.looks.map((look) => look.id), ["default", "bronze"]);
  assert.deepEqual(Object.keys(descriptor.looks[1]!.materials).sort(), ["iron", "steel"]);
  assert.throws(() => itemLooksDescriptor("equipment.sword.short", ["steel"], ["gilt"]), /unknown equipment look/);
});

test("the recipe builds a verified equipment kit within its limits", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to a Blender (snap Blender: TMPDIR under $HOME)", timeout: 900_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "humanoid-equipment-"));
  try {
    const built = await buildHumanoidEquipment({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    const throwables = RANGER_THROWABLES.map(({ key }) => key);
    const texturedLevels = Object.fromEntries(await Promise.all(TEXTURED.map(async (key) => [key,
      JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, key, "default", RANGER_ITEM_ATTACHMENT)).toString("utf8")).lods.levels
        .map((level: any) => level.variant) as string[]] as const)));
    assert.deepEqual(manifest.assets.map((entry) => `${entry.key}#${entry.variant}`).sort(),
      [...ITEMS.map((key) => `${key}#default`), ...throwables.flatMap((key) => [`${key}#lod1`, `${key}#lod2`]),
        ...RANGER_TINKER_ITEMS.flatMap(({ key, variants }) => variants.slice(1).map(({ variant }) => `${key}#${variant}`)),
        ...TEXTURED.flatMap((key) => texturedLevels[key]!.slice(1).map((variant) => `${key}#${variant}`))].sort());
    assert.deepEqual(kitBudgetViolations(await kitCost(built.bundleDir), KIT_BUDGETS[EQUIPMENT_RELEASE]!), []);
    for (const key of ITEMS) {
      const item = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, key, "default", RANGER_ITEM_ATTACHMENT)).toString("utf8"));
      validateHumanoidItemDescriptor(item);
      assert.equal(item.item, key);
      // Every item's origin is its grip frame; only #969's and #1300's textured items ship textures.
      const gltf = JSON.parse((await readAssetBundleGltf(built.bundleDir, manifest, key, "default")).gltf.toString("utf8"));
      if (TEXTURED.includes(key)) assert.equal(gltf.images?.length, imageCount(key), `${key} has its maps`);
      else assert.equal(gltf.images, undefined, `${key} has no textures`);
      if (throwables.includes(key)) assert.deepEqual(item.lods.levels.map((level: any) => level.variant), ["default", "lod1", "lod2"]);
    }
    // #969, #1300: each textured item keeps its extent, ships its levels as variants with the same atlas, and carries a kit LOD
    // chain that meets the policy.
    for (const key of TEXTURED) {
      const item = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, key, "default", RANGER_ITEM_ATTACHMENT)).toString("utf8"));
      const { lodPolicy, assets } = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, key, "default", ITEM_LOD_CHAIN_ATTACHMENT)).toString("utf8"));
      assert.equal(lodPolicy.schema, KIT_LOD_CHAIN_SCHEMA, key);
      assert.equal(assets[0].key, key);
      assert.deepEqual(checkLodChain(assets[0].lodChain, { impostor: "forbidden" }), [], key);
      assert.deepEqual(assets[0].lodChain.levels.map((level: any) => [level.variant, level.triangles]),
        item.lods.levels.map((level: any) => [level.variant, level.triangles]), key);
      // The chain is the policy's; a hand tool may be irreducible (at most 64 triangles) after one level.
      assert.ok(item.lods.levels.length >= (HAND_TOOLS[key] ? 2 : 3), key);
      const images = new Set<string>();
      for (const variant of texturedLevels[key]!) {
        const json = JSON.parse((await readAssetBundleGltf(built.bundleDir, manifest, key, variant)).gltf.toString("utf8"));
        for (const image of json.images) images.add(image.uri);
      }
      assert.equal(images.size, imageCount(key), `${key}: every level samples the same images`);
      const json = JSON.parse((await readAssetBundleGltf(built.bundleDir, manifest, key, "default")).gltf.toString("utf8"));
      const positions = json.meshes.flatMap((mesh: any) => mesh.primitives.map((primitive: any) => json.accessors[primitive.attributes.POSITION]));
      if (HAND_TOOLS[key]) {
        // #1300: one draw, a simple mesh, and the tangents its baked normal map was made in.
        assert.equal(json.materials.length, 1, key);
        assert.ok(item.lods.levels[0].triangles <= 400, `${key} has ${item.lods.levels[0].triangles} triangles`);
        for (const mesh of json.meshes) for (const primitive of mesh.primitives) assert.ok(primitive.attributes.TANGENT !== undefined, key);
      }
      const { axis, min, max } = TEXTURED_EXTENTS[key]!;
      const lo = Math.min(...positions.map((accessor: any) => accessor.min[axis])), hi = Math.max(...positions.map((accessor: any) => accessor.max[axis]));
      assert.ok(Math.abs(lo - min) <= 0.006 && Math.abs(hi - max) <= 0.006, `${key} spans ${lo}..${hi} along axis ${axis}, not ${min}..${max}`);
    }
    // Weapons are separate, unskinned, unanimated entries; the consumer parents them via the sockets.
    for (const { key, piece } of RANGER_WEAPONS) {
      const weapon = manifest.assets.find((candidate) => candidate.key === key)!;
      assert.equal(weapon.observations.skins, 0, key);
      assert.deepEqual(weapon.observations.animations, [], key);
      assert.ok(weapon.observations.triangles > 0, key);
      // Each item ships its humanoid-item-v2 descriptor (#264): its role and its identity `grip` frame (a textured item
      // also its levels and its LOD chain, #969).
      const item = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, key, "default", RANGER_ITEM_ATTACHMENT)).toString("utf8"));
      if (TEXTURED.includes(key)) {
        assert.deepEqual(weapon.attachments.map((attachment: any) => attachment.name), [RANGER_ITEM_ATTACHMENT, ITEM_LOD_CHAIN_ATTACHMENT], key);
        const { lodSelection: _selection, lods: _lods, ...rest } = item;
        assert.deepEqual(rest, rangerItemDescriptor(key, WEAPON_ROLES[piece]), key);
      } else {
        assert.deepEqual(weapon.attachments.map((attachment: any) => attachment.name), [RANGER_ITEM_ATTACHMENT], key);
        assert.deepEqual(item, rangerItemDescriptor(key, WEAPON_ROLES[piece]), key);
      }
      const scene = await readAssetBundleGltf(built.bundleDir, manifest, key, "default");
      const json = JSON.parse(scene.gltf.toString("utf8"));
      assert.deepEqual(json.nodes.map((node: any) => node.name).sort(), ["grip", piece].sort(), key);
    }
    // #467: each throwable ships default, lod1 and lod2, and its descriptor lists them nearest first.
    for (const { key, piece } of RANGER_THROWABLES) {
      const variants = manifest.assets.filter((candidate) => candidate.key === key);
      assert.deepEqual(variants.map((variant) => variant.variant), ["default", "lod1", "lod2"], key);
      const item = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, key, "default", RANGER_ITEM_ATTACHMENT)).toString("utf8"));
      assert.deepEqual(item.roles, [WEAPON_ROLES[piece]], key);
      assert.deepEqual(item.lods.levels.map((level: any) => [level.variant, level.triangles]),
        variants.map((variant) => [variant.variant, variant.observations.triangles]), key);
      assert.ok(item.lods.levels[0].triangles > item.lods.levels[1].triangles && item.lods.levels[1].triangles > item.lods.levels[2].triangles, key);
    }
    // v7 archery: the arrow and quiver are static like the weapons; the bows are skinned to grip and nock.
    for (const { key, piece } of RANGER_ARCHERY) {
      const item = manifest.assets.find((candidate) => candidate.key === key)!;
      assert.deepEqual(item.observations.animations, [], key);
      const json = JSON.parse((await readAssetBundleGltf(built.bundleDir, manifest, key, "default")).gltf.toString("utf8"));
      const names = json.nodes.map((node: any) => node.name);
      if (ARCHERY_ROLES[piece] === "bow") {
        assert.equal(item.observations.skins, 1, key);
        assert.deepEqual(json.skins[0].joints.map((index: number) => json.nodes[index].name), ["grip", "nock"]);
        assert.ok(names.includes(piece), key);
      } else {
        assert.equal(item.observations.skins, 0, key);
        assert.deepEqual(names.sort(), ["grip", piece].sort(), key);
      }
    }
    // #661: the held items are static, held by an identity grip, and fill a role an existing socket accepts.
    for (const { key, item } of RANGER_HELD_ITEMS) {
      const entry = manifest.assets.find((candidate) => candidate.key === key)!;
      assert.equal(entry.observations.skins, 0, key);
      assert.deepEqual(entry.observations.animations, [], key);
      const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, key, "default", RANGER_ITEM_ATTACHMENT)).toString("utf8"));
      assert.ok((SOCKET_ROLES as readonly string[]).includes(descriptor.roles[0]), key);
      assert.deepEqual(descriptor.frames[0], { name: "grip", translation: [0, 0, 0], rotation: [0, 0, 0, 1] }, key);
      const json = JSON.parse((await readAssetBundleGltf(built.bundleDir, manifest, key, "default")).gltf.toString("utf8"));
      assert.deepEqual(json.nodes.map((node: any) => node.name).sort(), ["grip", item].sort(), key);
    }
    // #775: the Tinker's devices: one entry per device, a variant per state, held on `hand_r.weapon`; the trap turns
    // its ground, trigger and collision frames up to +Z and records the trigger radius and the collider's half extents.
    for (const { key, variants } of RANGER_TINKER_ITEMS) {
      assert.deepEqual(manifest.assets.filter((candidate) => candidate.key === key).map((entry) => entry.variant).sort(), variants.map(({ variant }) => variant).sort(), key);
      const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, key, "default", RANGER_ITEM_ATTACHMENT)).toString("utf8"));
      assert.equal(descriptor.roles[0], "one-hand-weapon", key);
    }
    const trap = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, "equipment.tinker.trap", "default", RANGER_ITEM_ATTACHMENT)).toString("utf8"));
    assert.deepEqual(trap.roles, ["one-hand-weapon", "trap"]);
    assert.deepEqual(trap.frames.map((frame: any) => frame.name), ["grip", "collision", "ground", "trigger"]);
    const byName = Object.fromEntries(trap.frames.map((frame: any) => [frame.name, frame]));
    assert.deepEqual(byName.trigger.scale, [.25, .25, .25]);
    assert.deepEqual(byName.collision.scale, [.17, .045, .15]);
    for (const name of ["ground", "trigger", "collision"]) assert.deepEqual(byName[name].rotation, [.707107, 0, 0, .707107], name);
    // #857: the further silhouettes fill a socket role, carry their looks, and their strike segment lies on the item.
    for (const { key, looks } of MORE) {
      const entry = manifest.assets.find((candidate) => candidate.key === key)!;
      assert.deepEqual(entry.attachments.map((attachment: any) => attachment.name), [RANGER_ITEM_ATTACHMENT, ITEM_LOOKS_ATTACHMENT], key);
      const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, key, "default", RANGER_ITEM_ATTACHMENT)).toString("utf8"));
      validateHumanoidItemDescriptor(descriptor);
      assert.ok([...SOCKET_ROLES, "bow", "crossbow"].includes(descriptor.roles[0]), key);
      const itemLooks = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, key, "default", ITEM_LOOKS_ATTACHMENT)).toString("utf8"));
      assert.equal(itemLooks.schema, ITEM_LOOKS_SCHEMA, key);
      assert.equal(itemLooks.looks[0].id, "default", key);
      assert.ok(itemLooks.looks.length >= 3 && itemLooks.looks.every((look: any) => looks.includes(look.id) || look.id === "default"), key);
      const json = JSON.parse((await readAssetBundleGltf(built.bundleDir, manifest, key, "default")).gltf.toString("utf8"));
      const materials = json.materials.map((material: any) => material.name);
      for (const look of itemLooks.looks) for (const name of Object.keys(look.materials)) assert.ok(materials.includes(name), `${key} ${look.id} ${name}`);
      const frames = Object.fromEntries(descriptor.frames.map((frame: any) => [frame.name, frame.translation]));
      if (frames["strike.tip"]) {
        // The segment has a length (a pick's point curves back toward the hand, so the tip need not be farther than the
        // base), and the tip is inside the item's bounds (1 cm slack).
        const [tx, ty, tz] = frames["strike.tip"], [bx, by, bz] = frames["strike.base"];
        assert.ok(Math.hypot(tx - bx, ty - by, tz - bz) >= .05, key);
        const positions = json.meshes.flatMap((mesh: any) => mesh.primitives.map((primitive: any) => json.accessors[primitive.attributes.POSITION]));
        for (let axis = 0; axis < 3; axis++) {
          const lo = Math.min(...positions.map((accessor: any) => accessor.min[axis])), hi = Math.max(...positions.map((accessor: any) => accessor.max[axis]));
          assert.ok(frames["strike.tip"][axis] >= lo - .01 && frames["strike.tip"][axis] <= hi + .01, `${key} strike.tip axis ${axis}`);
        }
      }
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
