import { expect, test } from "bun:test";
import { Document, NodeIO } from "@gltf-transform/core";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  bakeCollision,
  compileModels,
  compilePlans,
  appendModule,
} from "../scripts/kit-collision.ts";
import { sha256Bytes } from "../src/hash.ts";

test("kit boxes keep openings through pose and translation; invalid shapes fail closed", () => {
  const pose = { translation: [2, 0, 3] as [number, number, number], yawDegrees: 0 };
  const asset = {
    key: "gate",
    collisionProxies: [-1, 1].map((x) => ({
      name: "post",
      center: [x, 1, 0] as [number, number, number],
      size: [0.5, 2, 0.2] as [number, number, number],
      tag: "solid",
    })),
  };
  const catalog = compilePlans(
    {
      assets: [asset],
      footings: { foundationHeights: [] },
      compositions: { arch: { items: [{ ...pose, key: "gate" }], foundations: [], steps: [pose] } },
    },
    { gate: 90 },
  );
  const shell = catalog.plans.arch!.shell;
  expect(shell.triangles.length).toBe(24);
  for (const face of shell.triangles) {
    const z = face.map((i) => shell.vertices[i]![2]);
    expect(Math.max(...z) < 2.5 || Math.min(...z) > 3.5).toBe(true);
  }
  asset.collisionProxies[0]!.size[0] = 0;
  expect(() => appendModule(shell, asset, pose)).toThrow("empty collision");
});

test("static model proxies follow evaluated scene bounds and reject changed mesh bytes", async () => {
  const root = await mkdtemp(join(tmpdir(), "collision-"));
  try {
    const doc = new Document();
    const positions = doc
      .createAccessor()
      .setBuffer(doc.createBuffer())
      .setType("VEC3")
      .setArray(new Float32Array([-1, 0, -1, 1, 2, -1, 0, 1, 1]));
    const prim = doc.createPrimitive().setAttribute("POSITION", positions);
    doc
      .createScene()
      .addChild(
        doc
          .createNode()
          .setMesh(doc.createMesh().addPrimitive(prim))
          .setTranslation([2, 0, 4])
          .setScale([2, 1, 1]),
      );
    const bytes = await new NodeIO().writeBinary(doc);
    const entry = { path: "item.glb", key: "item", variant: "lod1", sha256: sha256Bytes(bytes) };
    const bake = () => compileModels(root, [entry], { item: { strategy: "box", yawDegrees: 0 } });
    await writeFile(join(root, entry.path), bytes);
    const model = (await bake()).item!;
    expect(model.body.triangles).toHaveLength(12);
    expect(model.bounds).toEqual({ min: [0, 0, 3], max: [4, 2, 5] });
    expect(model.body.vertices).toContainEqual([4, 2, 5]);
    const variants = [entry, { ...entry, variant: "default" }];
    const surface = await compileModels(root, variants, {
      item: { strategy: "trimesh", variant: "lod1", yawDegrees: 0 },
    });
    expect(surface.item!.body.vertices).toEqual([
      [0, 0, 3],
      [4, 2, 3],
      [2, 1, 5],
    ]);
    expect(surface.item!.body.triangles).toEqual([[0, 1, 2]]);
    for (const variant of [undefined, "lod3"]) {
      await expect(
        compileModels(root, variants, {
          item: { strategy: "trimesh", yawDegrees: 0, ...(variant ? { variant } : {}) },
        }),
      ).rejects.toThrow("select exactly one variant");
    }
    const recipe = join(root, "recipe.json");
    await writeFile(
      recipe,
      JSON.stringify({
        version: 1,
        poses: {},
        models: { item: { strategy: "box", yawDegrees: 0 } },
      }),
    );
    await writeFile(join(root, "manifest.json"), JSON.stringify({ assets: [entry] }));
    const out = join(root, "catalog.json");
    await bakeCollision(recipe, "-", root, out);
    const catalog = await Bun.file(out).json();
    expect(catalog.models.item).toEqual(model);
    expect(catalog.descriptorSha256).toBeNull();
    await writeFile(join(root, entry.path), "changed");
    await expect(bake()).rejects.toThrow("changed resource");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("convex collision encloses the baked vertices and drops interior detail", async () => {
  const root = await mkdtemp(join(tmpdir(), "hull-"));
  try {
    const doc = new Document();
    const points = doc
      .createAccessor()
      .setBuffer(doc.createBuffer())
      .setType("VEC3")
      .setArray(new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 2, 0.2, 0.2, 0.2]));
    const indices = doc
      .createAccessor()
      .setBuffer(points.getBuffer())
      .setType("SCALAR")
      .setArray(new Uint16Array([0, 1, 2, 0, 2, 3, 0, 3, 1, 1, 2, 4, 2, 3, 4, 3, 1, 4]));
    const primitive = doc.createPrimitive().setAttribute("POSITION", points).setIndices(indices);
    doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(primitive)));
    const bytes = await new NodeIO().writeBinary(doc);
    await writeFile(join(root, "rock.glb"), bytes);
    const models = await compileModels(
      root,
      [{ path: "rock.glb", key: "rock", variant: "mesh", sha256: sha256Bytes(bytes) }],
      { rock: { strategy: "convex", yawDegrees: 0 } },
    );
    expect(models.rock!.body.vertices).toHaveLength(4);
    expect(models.rock!.body.triangles).toHaveLength(4);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("flat mirrored terrain keeps winding and excludes collinear faces", async () => {
  const root = await mkdtemp(join(tmpdir(), "terrain-"));
  try {
    const doc = new Document();
    const points = doc
      .createAccessor()
      .setBuffer(doc.createBuffer())
      .setType("VEC3")
      .setArray(new Float32Array([0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 1, 0, 0, 2, 0, 0]));
    const primitive = doc.createPrimitive().setAttribute("POSITION", points);
    doc
      .createScene()
      .addChild(
        doc.createNode().setScale([-1, 1, 1]).setMesh(doc.createMesh().addPrimitive(primitive)),
      );
    const bytes = await new NodeIO().writeBinary(doc);
    await writeFile(join(root, "ground.glb"), bytes);
    const models = await compileModels(
      root,
      [{ path: "ground.glb", key: "ground", variant: "mesh", sha256: sha256Bytes(bytes) }],
      { ground: { strategy: "trimesh", yawDegrees: 0 } },
    );
    const { triangles, vertices } = models.ground!.body;
    expect(triangles).toHaveLength(1);
    expect(triangles[0]!.map((i) => vertices[i])).toEqual([
      [0, 0, 0],
      [-1, 0, 0],
      [0, 0, 1],
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
