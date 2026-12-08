// The humanoid garment library (docs/humanoid-clothing.md, #846, mmorpg#1338): its three axes are independent data (the
// meshes, the textures by family, the palette), the zone rule reads the outfits' paintings, and the recipe builds a
// verified gltf-resources-v1 bundle of every garment mesh on both generic bodies' rig (untextured, one material per
// zone, UVs in metres, the bodies' morph targets) and of each family's texture layers, within the budget. The build
// skips unless ASSET_TOOLING_BLENDER names Blender 5.2.2.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { BODY_REGIONS, bodyRegionNode } from "../../../src/humanoid-body-regions.js";
import { FEMALE_VARIETY_MORPH_TARGETS, VARIETY_BODY_TARGETS } from "../../../src/male-variety.js";
import { buildHumanoidClothing, cleanZones, neutralShade } from "../../../scripts/build-humanoid-clothing.ts";
import { CLOTHING_JOINT_COUNT } from "../../../scripts/clothing-fit.ts";
import {
  CLASS_MESHES, COMMONER_MESHES, GARMENT_FAMILIES, GARMENT_MESHES, isModelled, GARMENT_PALETTE, GARMENT_SLOTS, GARMENT_TEXTURES, GARMENT_ZONES, HUMANOID_CLOTHING_DESCRIPTOR_ATTACHMENT,
  HUMANOID_CLOTHING_RELEASE, TEXTURES_VARIANT, familyTexturesKey, garmentMeshKey, zoneOf,
} from "../../../scripts/humanoid-clothing-library.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";

const examples = JSON.parse(await readFile(new URL("../../../review/humanoid-clothing/examples.json", import.meta.url), "utf8"));

test("meshes, textures and colours are three independent axes", () => {
  assert.equal(HUMANOID_CLOTHING_RELEASE, "humanoid-clothing", "one rolling release, never numbered");
  const regions = new Set<string>(BODY_REGIONS.map(({ id }) => id));
  for (const mesh of GARMENT_MESHES) {
    assert.ok((GARMENT_SLOTS as readonly string[]).includes(mesh.slot), mesh.id);
    for (const figure of ["male", "female"] as const) for (const region of mesh.hides[figure]) assert.ok(regions.has(region), `${mesh.id}: ${region}`);
  }
  const families = GARMENT_FAMILIES.map(({ id }) => id) as string[];
  // Every zone samples a texture of its family and has its own tint channel; the first three keep the Ranger and Peasant
  // meshes' channels.
  assert.deepEqual(GARMENT_ZONES.map(({ tint }) => tint), GARMENT_ZONES.map((_, index) => index + 1), "one tint channel per zone");
  assert.deepEqual(GARMENT_ZONES.slice(0, 3).map(({ id, family }) => [id, family]), [["cloth", "cloth"], ["leather", "leather"], ["metal", "metal"]]);
  for (const zone of GARMENT_ZONES) assert.ok(families.includes(zone.family), zone.id);
  // #846 owner review: commoner garments and footwear other than boots, each hiding regions of the body.
  for (const slot of ["chest", "legs", "overgarment", "helm", "boots", "belt"]) assert.ok(GARMENT_MESHES.some((mesh) => mesh.outfit === "commoner" && mesh.slot === slot), slot);
  assert.ok(GARMENT_MESHES.filter((mesh) => mesh.slot === "boots").length >= 6, "boots, turnshoes, ankle boots, wraps and sandals");
  assert.deepEqual(COMMONER_MESHES, GARMENT_MESHES.filter((mesh) => mesh.outfit === "commoner").map(({ id }) => id));
  for (const texture of GARMENT_TEXTURES) assert.ok(families.includes(texture.family) && texture.metresPerTile > 0, texture.id);
  for (const family of families) assert.ok(GARMENT_TEXTURES.some((texture) => texture.family === family), `${family} has textures`);
  for (const colour of GARMENT_PALETTE) assert.ok(colour.rgb.every((value) => value >= 0 && value <= 1), colour.id);
  // The example items are review data: each names a mesh, and per zone a texture of the zone's family and a palette colour.
  const textures = new Map<string, string>(GARMENT_TEXTURES.map(({ id, family }) => [id, family]));
  const zoneFamily = new Map<string, string>(GARMENT_ZONES.map(({ id, family }) => [id, family]));
  const palette = new Set<string>(GARMENT_PALETTE.map(({ id }) => id));
  for (const item of examples.items) {
    for (const mesh of item.meshes) assert.ok(GARMENT_MESHES.some(({ id }) => id === mesh), `${item.id}: ${mesh}`);
    const zones = [item.zones, ...Object.values(item.perMesh ?? {})] as Record<string, { texture: string; colour: string }>[];
    for (const spec of zones) for (const [zone, { texture, colour }] of Object.entries(spec)) {
      assert.equal(textures.get(texture), zoneFamily.get(zone), `${item.id}: ${texture} is a ${zone} texture`);
      assert.ok(palette.has(colour), `${item.id}: ${colour}`);
    }
  }
});

test("every mmorpg class outfit and the drop armour are library meshes, at most one per slot", () => {
  // mmorpg#1338 c: the class outfits that were combined figures, the knight's plates and the equipped drop armour.
  assert.deepEqual(CLASS_MESHES, GARMENT_MESHES.filter((mesh) => mesh.outfit === "class").map(({ id }) => id));
  const slotOf = new Map<string, string>(GARMENT_MESHES.map(({ id, slot }) => [id, slot]));
  const items = new Map<string, { meshes: string[] }>(examples.items.map((item: { id: string; meshes: string[] }) => [item.id, item]));
  const footwear = new Set<string>();
  for (const id of ["warden", "arcanist", "necromancer", "rogue", "cleric", "druid", "ranger"]) {
    const outfit = items.get(id === "ranger" ? "ranger" : `class.${id}`);
    assert.ok(outfit, `${id} has an outfit`);
    const slots = outfit.meshes.map((mesh) => slotOf.get(mesh)!);
    assert.equal(new Set(slots).size, slots.length, `${id}: one mesh per slot`);
    footwear.add(outfit.meshes.find((mesh) => slotOf.get(mesh) === "boots")!);
  }
  assert.ok(footwear.size >= 5, "the classes' footwear is not all boots");
  // An equipped drop covers mmorpg's head, chest, legs and feet slots with the plate pieces.
  for (const drop of ["drop.steel", "drop.iron", "drop.blackened"]) {
    const slots = new Set(items.get(drop)!.meshes.map((mesh) => slotOf.get(mesh)));
    for (const slot of ["helm", "chest", "shoulders", "legs", "boots"]) assert.ok(slots.has(slot), `${drop}: ${slot}`);
  }
  // #928: the residents' headwear (straw hat, kettle hat, Ironcrest helm), each worn in a resident's outfit.
  for (const [id, helm] of [["resident.farmer", "hat.straw"], ["resident.watch", "helm.kettle"], ["resident.redbrand.brute", "helm.ironcrest"]] as const) {
    const outfit = items.get(id);
    assert.ok(outfit?.meshes.includes(helm) && slotOf.get(helm) === "helm", `${id} wears ${helm}`);
    const slots = outfit.meshes.map((mesh) => slotOf.get(mesh)!);
    assert.equal(new Set(slots).size, slots.length, `${id}: one mesh per slot`);
  }
  // #929: the tanner and the smith wear the leather work apron in the belt slot, in place of the linen half-apron.
  for (const id of ["resident.tanner", "resident.smith"]) {
    const outfit = items.get(id);
    assert.ok(outfit?.meshes.includes("leather.apron") && slotOf.get("leather.apron") === "belt" && !outfit.meshes.includes("commoner.apron"), `${id} wears leather.apron`);
    const slots = outfit.meshes.map((mesh) => slotOf.get(mesh)!);
    assert.equal(new Set(slots).size, slots.length, `${id}: one mesh per slot`);
  }
  // One mesh, many looks: the robe, the tabard and the plates are each worn by more than one outfit.
  for (const mesh of ["robe", "tabard", "plate.pauldrons", "plate.cuirass"]) {
    assert.ok(examples.items.filter((item: { meshes: string[] }) => item.meshes.includes(mesh)).length >= 2, mesh);
  }
});

test("the outfits' paintings map to material zones", () => {
  assert.equal(zoneOf(.2, .35, .12), "cloth", "the Ranger's green");
  assert.equal(zoneOf(.6, .56, .44), "cloth", "the Peasant's linen");
  assert.equal(zoneOf(.4, .22, .1), "leather", "brown leather");
  assert.equal(zoneOf(.18, .1, .05, true), "cloth", "brown wool on a mesh whose browns are cloth");
  assert.equal(zoneOf(.7, .72, .74), "metal", "a buckle");
});

test("painted strays join the zone round them; modelled parts and large patches keep theirs", () => {
  // A 10 x 10 quad sheet (200 triangles) of metal, its UV seam splitting the vertices along x = 5 (welded by position),
  // and a separate quad of leather (a modelled buckle, open edges).
  const positions: number[] = [], indices: number[] = [];
  const vertex = (x: number, y: number) => (positions.push(x / 10, y / 10, 0), positions.length / 3 - 1);
  const quad = (x: number, y: number) => {
    const [a, b, c, d] = [vertex(x, y), vertex(x + 1, y), vertex(x + 1, y + 1), vertex(x, y + 1)];
    indices.push(a, b, c, a, c, d);
  };
  for (let y = 0; y < 10; y += 1) for (let x = 0; x < 10; x += 1) quad(x, y);
  quad(20, 20);
  const zones: string[] = Array(202).fill("metal");
  zones[200] = zones[201] = "leather";
  const at = (x: number, y: number) => (y * 10 + x) * 2;
  zones[at(0, 0)] = "cloth"; // a stray single face
  for (const [x, y] of [[4, 4], [5, 4], [4, 5], [5, 5]]) zones[at(x!, y!)] = zones[at(x!, y!) + 1] = "cloth"; // a painted patch, 8 faces
  const cleaned = cleanZones(positions, indices, zones);
  assert.equal(cleaned[at(0, 0)], "metal", "a stray single face takes its neighbours' zone");
  assert.equal(cleaned[at(4, 4)], "metal", "a small patch closed in by one zone takes it");
  assert.deepEqual(cleaned.slice(200), ["leather", "leather"], "separate geometry keeps its zone");
  // A patch of 5 x 5 quads (50 faces) is more than an eighth of what is round it: it stays.
  const large = [...zones];
  for (let y = 2; y < 7; y += 1) for (let x = 2; x < 7; x += 1) large[at(x, y)] = large[at(x, y) + 1] = "cloth";
  assert.equal(cleanZones(positions, indices, large)[at(4, 4)], "cloth");
});

test("a texture's colour becomes neutral shading", () => {
  const { image, meanShade } = neutralShade({ width: 2, height: 1, pixels: Uint8Array.from([200, 180, 140, 255, 100, 90, 70, 255]) });
  assert.equal(image.pixels[0], image.pixels[1]);
  assert.equal(image.pixels[1], image.pixels[2]);
  assert.ok(image.pixels[0]! > image.pixels[4]!, "keeps its relative shading");
  assert.ok(meanShade > 0 && meanShade <= 1);
});

test("the recipe builds a verified library of every mesh on both bodies and every texture layer", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to Blender 5.2.2 (snap Blender: TMPDIR under $HOME)", timeout: 7_000_000,
}, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "humanoid-clothing-"));
  try {
    const built = await buildHumanoidClothing({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    const families = GARMENT_FAMILIES.map(({ id }) => id);
    assert.deepEqual([...new Set(manifest.assets.map((entry) => entry.key))].sort(),
      [...GARMENT_MESHES.map(({ id }) => garmentMeshKey(id)), ...families.map((family) => familyTexturesKey(family))].sort());
    const descriptor = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, garmentMeshKey(GARMENT_MESHES[0].id), "male", HUMANOID_CLOTHING_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    assert.deepEqual(descriptor.regions, BODY_REGIONS.map(({ id }) => bodyRegionNode(id)));
    assert.equal(descriptor.looks, undefined, "no combinations in the library");
    const zoneIds = GARMENT_ZONES.map(({ id }) => id) as string[];
    assert.deepEqual(descriptor.zones.map((zone: { id: string }) => zone.id), zoneIds);
    for (const mesh of descriptor.meshes) {
      assert.deepEqual(mesh.variants.map((variant: { variant: string }) => variant.variant), ["male", "female"]);
      assert.ok(mesh.zones.length >= 1 && mesh.zones.every((zone: { id: string; family: string }) => zoneIds.includes(zone.id) && families.includes(zone.family as never)), mesh.id);
      // The modelled meshes with cloth have trim, lining or sole zones of their own.
      if (mesh.source.startsWith("adapters/") && mesh.zones.some((zone: { id: string }) => zone.id === "cloth")) assert.ok(mesh.zones.some((zone: { id: string }) => ["trim", "lining", "sole"].includes(zone.id)), mesh.id);
    }
    for (const [key, document] of built.documents) {
      const figure = key.split("/")[1]!;
      const skins = document.getRoot().listSkins();
      assert.equal(skins.length, 1, `${key}: one skin`);
      assert.equal(skins[0]!.listJoints().length, CLOTHING_JOINT_COUNT, `${key}: the one humanoid rig`);
      assert.equal(document.getRoot().listTextures().length, 0, `${key}: a mesh carries no textures`);
      for (const material of document.getRoot().listMaterials()) assert.ok(zoneIds.includes(material.getName()), `${key}: zone material ${material.getName()}`);
      for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
        // NORMAL and TEXCOORD_0 let a consumer build the tangent frame for the texture layers' normal maps.
        assert.ok(primitive.getAttribute("COLOR_0") && primitive.getAttribute("TEXCOORD_0") && primitive.getAttribute("NORMAL"), `${key}: COLOR_0, TEXCOORD_0 and NORMAL`);
        // UVs in metres: the faces' UV area matches their area at rest.
        const uv = primitive.getAttribute("TEXCOORD_0")!, position = primitive.getAttribute("POSITION")!, indices = primitive.getIndices()!.getArray()!;
        let areaUv = 0, area3 = 0;
        const p = [[], [], []] as number[][], q = [[], [], []] as number[][];
        for (let t = 0; t < indices.length; t += 3) {
          for (const k of [0, 1, 2]) { position.getElement(indices[t + k]!, p[k]!); uv.getElement(indices[t + k]!, q[k]!); }
          const e1 = [0, 1, 2].map((c) => p[1]![c]! - p[0]![c]!), e2 = [0, 1, 2].map((c) => p[2]![c]! - p[0]![c]!);
          area3 += Math.hypot(e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!) / 2;
          areaUv += Math.abs((q[1]![0]! - q[0]![0]!) * (q[2]![1]! - q[0]![1]!) - (q[2]![0]! - q[0]![0]!) * (q[1]![1]! - q[0]![1]!)) / 2;
        }
        if (indices.length >= 150) assert.ok(areaUv > area3 * .5 && areaUv < area3 * 2, `${key}: UVs in metres (${areaUv} m² of UV for ${area3} m²)`);
        const targets = mesh.getExtras().targetNames as string[] | undefined;
        const expected = figure === "female" ? FEMALE_VARIETY_MORPH_TARGETS : VARIETY_BODY_TARGETS;
        assert.ok(targets && expected.filter((name) => VARIETY_BODY_TARGETS.includes(name)).every((name) => targets.includes(name)), `${key}: the body's build and physique targets`);
      }
    }
    // No painted strays are left: every Quaternius mesh's zones are already clean (#846).
    for (const mesh of GARMENT_MESHES.filter((entry) => !isModelled(entry))) for (const figure of ["male", "female"] as const) {
      const document = built.documents.get(`${mesh.id}/${figure}`)!;
      for (const node of document.getRoot().listNodes().filter((entry) => entry.getMesh())) {
        const positions: number[] = [], indices: number[] = [], zones: string[] = [];
        for (const primitive of node.getMesh()!.listPrimitives()) {
          const base = positions.length / 3, list = primitive.getIndices()!.getArray()!;
          positions.push(...primitive.getAttribute("POSITION")!.getArray()!);
          for (let k = 0; k < list.length; k += 1) indices.push(base + list[k]!);
          for (let t = 0; t < list.length / 3; t += 1) zones.push(primitive.getMaterial()!.getName());
        }
        assert.deepEqual(cleanZones(positions, indices, zones), zones, `${mesh.id}/${figure} ${node.getName()}: no stray zone faces`);
      }
    }
    for (const [family, document] of built.textureDocuments) {
      const names = document.getRoot().listMaterials().map((material) => material.getName());
      assert.deepEqual(names, GARMENT_TEXTURES.filter((texture) => texture.family === family).map(({ id }) => id), `${family}: layers in array order`);
      for (const material of document.getRoot().listMaterials()) assert.ok(material.getBaseColorTexture() && material.getNormalTexture(), `${family}/${material.getName()}`);
    }
    assert.ok(manifest.assets.some((entry) => entry.key === familyTexturesKey("cloth") && entry.variant === TEXTURES_VARIANT));
    const budget = KIT_BUDGETS[HUMANOID_CLOTHING_RELEASE];
    assert.ok(budget, "the release declares a budget");
    assert.deepEqual(kitBudgetViolations(await kitCost(built.bundleDir), budget), []);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
