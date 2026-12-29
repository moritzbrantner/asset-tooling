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
import type { Part } from "../scripts/kit-solids.ts";
import type { CollisionPieces } from "../scripts/tree-collision.ts";
import { sha256Bytes } from "../src/hash.ts";
import { box, model } from "./convex-pieces-shapes.ts";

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

/** The bounds of each convex solid, to a centimetre. */
const boxes = ({ vertices, pieces }: CollisionPieces) =>
  pieces.map((piece) => {
    const corners = piece.map((i) => vertices[i]!);
    const at = (pick: (...v: number[]) => number) =>
      [0, 1, 2].map((k) => Math.round(pick(...corners.map((p) => p[k]!)) * 100) / 100);
    return [at(Math.min), at(Math.max)];
  });

test("the walls of a row of modules are one solid, and an opening between them stays", () => {
  const wall = (name: string, x: number, y: number, width: number, height: number) => ({
    name,
    center: [x, y, 0] as [number, number, number],
    size: [width, height, 0.3] as [number, number, number],
    tag: "solid",
  });
  const at = (x: number, key: string) => ({
    key,
    translation: [x, 0, 0] as [number, number, number],
    yawDegrees: 0,
  });
  const { plans } = compilePlans(
    {
      assets: [
        { key: "wall", collisionProxies: [wall("wall", 0, 1.5, 2, 3)] },
        {
          key: "door",
          collisionProxies: [
            wall("left", -0.8, 1.5, 0.4, 3),
            wall("right", 0.8, 1.5, 0.4, 3),
            wall("lintel", 0, 2.6, 1.2, 0.8),
          ],
        },
        // A post inside the first wall.
        { key: "post", collisionProxies: [wall("post", 0, 1, 0.2, 2)] },
      ],
      footings: { foundationHeights: [] },
      compositions: {
        front: {
          items: [at(-4, "wall"), at(-2, "wall"), at(0, "door"), at(2, "wall"), at(-4, "post")],
          foundations: [],
          steps: [],
        },
      },
    },
    {},
  );
  // The meshes stay as they were: a closed box a proxy.
  expect(plans.front!.shell.triangles).toHaveLength(12 * 7);
  expect(boxes(plans.front!.solids).toSorted((a, b) => a[0]![0]! - b[0]![0]!)).toEqual([
    [[-5, 0, -0.15], [-0.6, 3, 0.15]],
    [[-0.6, 2.2, -0.15], [0.6, 3, 0.15]],
    [[0.6, 0, -0.15], [3, 3, 0.15]],
  ]);
});

test("a recipe's parts give a seat and its back their own solids, down to the floor", async () => {
  const root = await mkdtemp(join(tmpdir(), "parts-"));
  try {
    // A seat 40 to 50 cm up, and a back at its far side.
    const doc = model(box([0, 0.45, 0], [0.6, 0.1, 0.5]), box([-0.27, 0.8, 0], [0.06, 0.6, 0.5]));
    const bytes = await new NodeIO().writeBinary(doc);
    await writeFile(join(root, "chair.glb"), bytes);
    const entry = { path: "chair.glb", key: "chair", variant: "lod1", sha256: sha256Bytes(bytes) };
    // The back starts above the seat's top, which would else count as its own.
    const parts: Part[] = [{ y: [null, 0.5] }, { y: [0.51, null] }];
    const rule = { strategy: "box", yawDegrees: 0 } as const;
    const bake = async (more: object) =>
      (await compileModels(root, [entry], { chair: { ...rule, ...more } })).chair!;
    // The model's foot is its lowest point, the seat's underside.
    expect(boxes((await bake({ parts, fillTo: -0.4 })).solids!)).toEqual([
      [[-0.3, 0, -0.25], [0.3, 0.5, 0.25]],
      [[-0.3, 0, -0.25], [-0.24, 1.1, 0.25]],
    ]);
    // Without parts its box is the solid, and the mesh is the same either way.
    const plain = await bake({});
    expect(boxes(plain.solids!)).toEqual([[[-0.3, 0.4, -0.25], [0.3, 1.1, 0.25]]]);
    expect((await bake({ parts })).body).toEqual(plain.body);
    await expect(bake({ parts: [{ y: [2, 3] }] })).rejects.toThrow("part 0 has no volume");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a module's own parts stand for it in the solids, with the proxies the recipe keeps", async () => {
  const root = await mkdtemp(join(tmpdir(), "modules-"));
  try {
    // A chimney that is wide to 1 m and slim above, on a wall it does not draw.
    const doc = model(box([0, 0.5, 0.5], [1, 1, 1]), box([0, 2, 0.5], [0.4, 2, 0.4]));
    const bytes = await new NodeIO().writeBinary(doc);
    await writeFile(join(root, "chimney.glb"), bytes);
    const size = (x: number, z: number) => [x, 3, z] as [number, number, number];
    const descriptor = {
      assets: [
        {
          key: "chimney",
          collisionProxies: [
            { name: "stack", center: [0, 1.5, 0.5], size: size(1, 1), tag: "solid" },
            { name: "wall", center: [0, 1.5, -0.15], size: size(2, 0.3), tag: "solid" },
          ],
        },
      ],
      footings: { foundationHeights: [] },
      compositions: {
        house: {
          items: [{ key: "chimney", translation: [5, 0, 0], yawDegrees: 0 }],
          foundations: [],
          steps: [],
        },
      },
    };
    const asset = { key: "chimney", variant: "default", path: "chimney.glb" };
    const manifest = { assets: [{ ...asset, sha256: sha256Bytes(bytes) }] };
    await writeFile(join(root, "descriptor.json"), JSON.stringify(descriptor));
    await writeFile(join(root, "manifest.json"), JSON.stringify(manifest));
    const recipe = join(root, "recipe.json");
    const out = join(root, "catalog.json");
    const bake = async (modules: object) => {
      await writeFile(recipe, JSON.stringify({ version: 1, poses: {}, models: {}, modules }));
      await bakeCollision(recipe, join(root, "descriptor.json"), "-", out);
      return (await Bun.file(out).json()).plans.house;
    };
    const parts: Part[] = [{ y: [null, 1] }, { y: [1.01, null] }];
    const house = await bake({ chimney: { proxies: ["wall"], parts } });
    expect(boxes(house.solids)).toEqual([
      [[4, 0, -0.3], [6, 3, 0]],
      [[4.5, 0, 0], [5.5, 1, 1]],
      [[4.8, 1.01, 0.3], [5.2, 3, 0.7]],
    ]);
    expect(house.shell.triangles).toHaveLength(24);
    await expect(bake({ chimney: { proxies: ["door"], parts } })).rejects.toThrow("no proxy door");
    await expect(bake({ roof: { parts } })).rejects.toThrow("unknown module roof");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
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
