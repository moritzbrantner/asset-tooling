import test from "node:test";
import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TorusGeometry } from "three";
import { Document, NodeIO } from "@gltf-transform/core";
import { buildStudioLods, packLevel } from "../../../scripts/studio-lods.ts";
import { sha256Bytes } from "../../../src/hash.js";

test("a stale Studio digest fails before Blender and leaves no kit", async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-digest-"));
  try {
    await writeFile(join(root, "boulder.glb"), "changed");
    await writeFile(join(root, "geometry.json"), JSON.stringify({
      schema: "procgen-studio.geometry-run.v1",
      nodes: [{ id: "rock", outputs: [{
        key: "mesh", summary: { mesh: { triangles: 80 } },
        glb: { path: "boulder.glb", sha256: sha256Bytes(Buffer.from("initial")), byteLength: 7 },
      }] }],
    }));
    const kit = join(root, "kit");
    await assert.rejects(buildStudioLods(root, kit), /Changed Studio mesh: rock/);
    await assert.rejects(access(kit), /ENOENT/);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

const run = process.env.STUDIO_HAMLET;
test("real Studio hamlet keeps its source, material slots and repeatable reduced meshes", {
  skip: !run && "set STUDIO_HAMLET to the Geometry hamlet bake", timeout: 900000,
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-kit-"));
  try {
    const io = new NodeIO();
    const geometry = JSON.parse(await readFile(join(run!, "geometry.json"), "utf8"));
    const first = await buildStudioLods(run!, join(root, "first"));
    const second = await buildStudioLods(run!, join(root, "second"));
    for (const file of ["manifest.json", "studio.json"]) {
      assert.deepEqual(await readFile(join(first, file)), await readFile(join(second, file)));
    }
    const manifest = JSON.parse(await readFile(join(first, "manifest.json"), "utf8"));
    assert.equal(manifest.assets.length, 12);
    for (const node of geometry.nodes) {
      const original = await readFile(join(run!, node.outputs[0].glb.path));
      let previous = Infinity;
      let materials: string[] | undefined;
      for (const variant of ["default", "lod1", "lod2", "lod3"]) {
        const path = node.id + "." + variant + ".glb";
        const bytes = await readFile(join(first, path));
        if (variant === "default") assert.deepEqual(bytes, original);
        else assert.ok(bytes.length < original.length);
        assert.deepEqual(bytes, await readFile(join(second, path)));
        const document = await io.readBinary(bytes);
        const primitives = document.getRoot().listMeshes().flatMap(m => m.listPrimitives());
        const triangles = primitives.reduce((n, p) => n + p.getIndices()!.getCount() / 3, 0);
        const slots = primitives.map(p => p.getMaterial()?.getName() ?? "").sort();
        materials ??= slots;
        assert.deepEqual(slots, materials);
        assert.ok(triangles > 0 && triangles <= previous / 2);
        previous = triangles;
      }
    }
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

const bush = process.env.STUDIO_BUSH;
test("a standalone textured bush retains its core and masked cards before changing to hulls", {
  skip: !bush && "set STUDIO_BUSH to a Woodland hawthorn GLB", timeout: 600000,
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-bush-"));
  try {
    const source = join(root, "unrelated-name.glb");
    await writeFile(source, await readFile(bush!));
    const kit = await buildStudioLods(source, join(root, "kit"));
    const descriptor = JSON.parse(await readFile(join(kit, "studio.json"), "utf8"));
    assert.equal(descriptor.assets[0].profile, "bush-cards");
    const packed = await packLevel(kit, join(root, "fixed"), 1);
    const manifest = JSON.parse(await readFile(join(packed, "manifest.json"), "utf8"));
    assert.equal(manifest.assets.length, 1);
    const asset = manifest.assets[0];
    const mesh = await new NodeIO().read(join(packed, asset.path));
    const primitives = mesh.getRoot().listMeshes()[0]!.listPrimitives();
    assert.equal(primitives.length, 2);
    const core = primitives.find(p => p.getMaterial()?.getAlphaMode() === "OPAQUE")!;
    const cards = primitives.find(p => p.getMaterial()?.getAlphaMode() === "MASK")!;
    assert.ok(core.getIndices()!.getCount() / 3 >= 100, "a collapsed core can pass silhouette checks");
    assert.ok(cards.getAttribute("COLOR_0"));
    assert.ok(cards.getMaterial()!.getBaseColorTexture()!.getImage()!.length);
    const texture = asset.resources.find((file: { path: string }) => file.path.endsWith(".png"));
    await writeFile(join(kit, texture.path), "changed");
    await assert.rejects(packLevel(kit, join(root, "tampered"), 1), /Changed kit mesh/);
    await assert.rejects(access(join(root, "tampered")), /ENOENT/);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("baked static prop keeps a mapped surface in every package and refuses cutouts", {
  skip: !process.env.ASSET_TOOLING_BLENDER || !process.env.BLENDER_TESTS, timeout: 300000,
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-bake-"));
  try {
    const io = new NodeIO();
    const source = join(root, "ring.glb");
    const ring = new TorusGeometry(.3, .075, 24, 64);
    const doc = new Document(), buffer = doc.createBuffer();
    const material = doc.createMaterial("metal").setRoughnessFactor(.45);
    const primitive = doc.createPrimitive().setMaterial(material)
      .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint32Array(ring.index!.array)).setBuffer(buffer));
    for (const name of ["position", "normal"]) {
      primitive.setAttribute(name.toUpperCase(), doc.createAccessor().setType("VEC3")
        .setArray(new Float32Array(ring.getAttribute(name).array)).setBuffer(buffer));
    }
    doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(primitive)));
    await io.write(source, doc);
    const kit = await buildStudioLods(source, join(root, "kit"), "baked");
    const { assets } = JSON.parse(await readFile(join(kit, "studio.json"), "utf8"));
    assert.equal(assets[0].bake.originalCount, ring.index!.count / 3);
    assert.ok(assets[0].bake.silhouette.iou >= .9);
    assert.equal(assets[0].bake.maps.length, 4);
    for (const index of [0, 1, 2, 3]) {
      const packed = await packLevel(kit, join(root, "fixed-" + index), index);
      const manifest = JSON.parse(await readFile(join(packed, "manifest.json"), "utf8"));
      const item = manifest.assets[0];
      for (const resource of item.resources) assert.equal(resource.uri, resource.path);
      const mesh = await io.read(join(packed, item.path));
      const part = mesh.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
      const surface = part.getMaterial()!;
      assert.ok(part.getAttribute("TEXCOORD_0"));
      assert.equal(surface.getExtras().normalMapSpace, "object");
      assert.ok(surface.getNormalTexture()!.getImage()!.length);
      assert.ok(surface.getBaseColorTexture()!.getImage()!.length);
      assert.ok(surface.getMetallicRoughnessTexture()!.getImage()!.length);
      assert.ok(part.getIndices()!.getCount() < ring.index!.count);
    }
    material.setAlphaMode("MASK");
    await io.write(source, doc);
    await assert.rejects(buildStudioLods(source, join(root, "masked"), "baked"), /opaque static/);
    await assert.rejects(access(join(root, "masked")), /ENOENT/);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
