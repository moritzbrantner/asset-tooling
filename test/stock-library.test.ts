import { expect, test } from "bun:test";
import { snap, checkBox, navigation } from "../scripts/stock-library.ts";
import { compare } from "../scripts/stock-review.ts";
import { encodeRgbaPng } from "../src/effect-flipbook-raster.ts";

test("compatible pipe and wall sockets align, mismatched fittings cannot snap", () => {
  for (const [type, normal] of [
    ["pipe", [0, 1, 0]],
    ["wall", [1, 0, 0]],
  ] as const) {
    const socket = { type, normal: [...normal], point: [2, 1, 0] };
    const other = { type, normal: normal.map((n) => -n), point: [-2, 0, 0] };
    expect(snap(socket, other)).toEqual([4, 1, 0]);
    expect(() => snap(socket, socket)).toThrow();
    expect(() => snap(socket, { ...other, type: "other" })).toThrow();
  }
});
test("reject collapsed and nonfinite proxy bounds", () => {
  for (const max of [
    [1, 0, 1],
    [1, 1, NaN],
    [1, 2],
  ])
    expect(() => checkBox({ min: [0, 0, 0], max })).toThrow();
});
test("camera comparison detects missing geometry and refuses different resolutions", () => {
  const black = encodeRgbaPng(2, 1, new Uint8Array([0, 0, 0, 255, 0, 0, 0, 255]));
  const white = encodeRgbaPng(2, 1, new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255]));
  expect(compare(black, black).fraction).toBe(0);
  expect(compare(black, white).fraction).toBe(0.5);
  expect(() => compare(black, encodeRgbaPng(1, 1, new Uint8Array(4)))).toThrow();
});

import { checkRig, sceneTriangles } from "../scripts/library-index.ts";
test("measure named levels of a packed costume and reject lost joints, sockets and motions", () => {
  const rig = { joints: 2, sockets: ["hand"], clips: ["walk"] };
  const scene = {
    scenes: [
      { name: "near", nodes: [0] },
      { name: "far", nodes: [1] },
    ],
    nodes: [
      { name: "root", mesh: 0 },
      { name: "hand", mesh: 1 },
    ],
    skins: [{ joints: [0, 1] }],
    animations: [{ name: "walk" }],
    accessors: [{ count: 12 }, { count: 3 }],
    meshes: [0, 1].map((i) => ({ primitives: [{ attributes: { POSITION: i } }] })),
  };
  expect(sceneTriangles(scene, "near")).toBe(4);
  expect(sceneTriangles(scene, "far")).toBe(1);
  expect(() => sceneTriangles(scene, "unavailable")).toThrow();
  checkRig(scene, rig);
  expect(() => checkRig({ ...scene, skins: [] }, rig)).toThrow("joints");
  expect(() => checkRig(scene, { ...rig, sockets: ["jaw"] })).toThrow("socket");
  expect(() => checkRig({ ...scene, animations: [] }, rig)).toThrow("clip");
});

import { checkedLevel } from "../scripts/collect-levels.ts";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { sha256Bytes } from "../src/hash.ts";
test("stale buffers and references outside the kit never enter a new level package", async () => {
  const dir = await mkdtemp(join(tmpdir(), "stock-level-"));
  try {
    const bytes = Buffer.from(JSON.stringify({ asset: { version: "2.0" } }));
    await writeFile(join(dir, "asset.gltf"), bytes);
    const ref = {
      key: "test",
      variant: "default",
      path: "asset.gltf",
      sha256: sha256Bytes(bytes),
      byteLength: bytes.length,
    };
    expect((await checkedLevel(dir, ref)).getRoot().listMeshes()).toHaveLength(0);
    await expect(checkedLevel(dir, { ...ref, path: "../asset.gltf" })).rejects.toThrow("Invalid resource");
    await expect(checkedLevel(dir, { ...ref, sha256: "0".repeat(64) })).rejects.toThrow("Stale resource");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("return routes follow the scaled door and reach the upper landing", () => {
  const path = navigation({ door: -1, floors: 3, scale: [1.25, 1.5] })!;
  expect(path[0]).toEqual([-1, 0, 2.4 * 1.5]);
  expect(path.at(-1)).toEqual(path[0]);
  expect(Math.max(...path.map((point) => point[1]))).toBe(6);
  expect(navigation({})).toBeUndefined();
  expect(() => navigation({ door: -1, floors: 2.5 })).toThrow();
});

test("a silhouette fallback cannot hide another build failure", async () => {
  const { silhouetteFailure } = await import("../scripts/stock-build.ts");
  const error = "error: bolt: lod1: silhouette IoU 0.88 at its switch is below 0.9 (solid)";
  expect(silhouetteFailure("bolt", error)).toBe(error);
  expect(() => silhouetteFailure("bolt", error + ", invalid bounds")).toThrow();
  expect(() => silhouetteFailure("bolt", error + "\nerror: bad texture")).toThrow();
});

test("stock profiles keep the normal default and reject unrelated generators", async () => {
  const { stockProfile } = await import("../scripts/stock-build.ts");
  expect(stockProfile()).toBe("stock");
  expect(stockProfile("facade")).toBe("facade");
  expect(stockProfile("stock-fit")).toBe("stock-fit");
  expect(() => stockProfile("foliage")).toThrow();
});

test("front details survive facade reduction and an undersized budget fails", async () => {
  const { Document } = await import("@gltf-transform/core");
  const { facadeFaces, coverageScore } = await import("../scripts/stock-fit.ts");
  function panel() {
    const doc = new Document();
    const buffer = doc.createBuffer();
    const positions = doc
      .createAccessor()
      .setType("VEC3")
      .setBuffer(buffer)
      .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]));
    const indices = doc
      .createAccessor()
      .setType("SCALAR")
      .setBuffer(buffer)
      .setArray(new Uint16Array([0, 1, 2, 1, 3, 2, 2, 1, 0, 2, 3, 1]));
    const part = doc.createPrimitive().setAttribute("POSITION", positions).setIndices(indices);
    doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(part)));
    return { doc, indices };
  }
  const { doc, indices } = panel();
  const score = coverageScore(doc);
  expect(score(doc)).toBe(1);
  expect(() => facadeFaces(doc, 1)).toThrow("exceeds budget");
  facadeFaces(doc, 2);
  expect(Array.from(indices.getArray()!)).toEqual([0, 1, 2, 1, 3, 2]);
  indices.setArray(new Uint16Array([0, 1, 2]));
  expect(score(doc)).toBeLessThan(0.75);
});

import { finishLayers, stockAtlas, surfacePixels } from "../src/stock-surface.ts";
test("stock surfaces share repeatable masks across architectural and game materials", () => {
  const atlas = stockAtlas();
  expect(atlas.rgba.length).toBe(4 * atlas.tiles.length * atlas.resolution ** 2);
  expect(finishLayers({ layers: { rain: 0 } })).toBeUndefined();
  for (const layers of [{ soot: -1 }, { wear: Infinity }, { rain: 1.1 }, { trim: 0, typo: 1 }])
    expect(() => finishLayers({ layers })).toThrow();
  for (const name of ["Steel", "Gunmetal"]) {
    const original = surfacePixels(name, 0);
    const altered = surfacePixels(name, 0, finishLayers({ layers: { oxidation: 0.9, trim: 0.45 } }));
    expect(Buffer.compare(altered.normal, original.normal)).not.toBe(0);
    expect(Buffer.compare(altered.colour, original.colour)).not.toBe(0);
    expect(altered.orm).not.toBeNull();
    expect(Buffer.compare(original.normal, surfacePixels(name, 0).normal)).toBe(0);
    const rain = surfacePixels(name, 0, finishLayers({ layers: { rain: 1 } }));
    expect(Buffer.compare(rain.normal, original.normal)).toBe(0);
    expect(Buffer.compare(rain.colour, original.colour)).not.toBe(0);
  }
});

import { Document } from "@gltf-transform/core";
import { repairStockUVs } from "../scripts/stock-uv.ts";

test("repair a collapsed UV without moving a corner or changing the adjacent triangle", async () => {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const mesh = doc.createMesh();
  doc.createScene().addChild(doc.createNode().setMesh(mesh));
  const p = doc.createPrimitive().setMaterial(doc.createMaterial().setNormalTexture(doc.createTexture()));
  mesh.addPrimitive(p);
  p.setIndices(
    doc
      .createAccessor()
      .setBuffer(buffer)
      .setType("SCALAR")
      .setArray(new Uint16Array([0, 1, 2, 2, 1, 3])),
  );
  p.setAttribute(
    "POSITION",
    doc
      .createAccessor()
      .setBuffer(buffer)
      .setType("VEC3")
      .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0])),
  );
  p.setAttribute(
    "NORMAL",
    doc
      .createAccessor()
      .setBuffer(buffer)
      .setType("VEC3")
      .setArray(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1])),
  );
  p.setAttribute(
    "TEXCOORD_0",
    doc
      .createAccessor()
      .setBuffer(buffer)
      .setType("VEC2")
      .setArray(new Float32Array([0, 0, 1, 0, 0, 1, 0, 1])),
  );
  const corners = (key: string) =>
    Array.from(p.getIndices()!.getArray()!, (i) => p.getAttribute(key)!.getElement(i, []));
  const points = corners("POSITION"),
    before = corners("TEXCOORD_0");
  expect(await repairStockUVs(doc)).toBe(1);
  expect(corners("POSITION")).toEqual(points);
  expect(corners("TEXCOORD_0").slice(0, 3)).toEqual(before.slice(0, 3));
  expect(corners("TEXCOORD_0").slice(3)).not.toEqual(before.slice(3));
  // A previously reduced chain can already have valid UVs and zero tangents.
  const tangent = p.getAttribute("TANGENT")!;
  const frame = (i: number) => tangent.getElement(i, [0, 0, 0, 0] as [number, number, number, number]);
  const valid = frame(2);
  tangent.setElement(0, [0, 0, 0, -1]);
  tangent.setElement(1, [0, 0, 0, 1]);
  p.getAttribute("NORMAL")!.setElement(1, [1, 0, 0]);
  expect(await repairStockUVs(doc)).toBe(2);
  for (const i of [0, 1]) {
    const [x, y, z, sign] = frame(i);
    expect(Math.hypot(x, y, z)).toBeCloseTo(1);
    expect(i === 0 ? z : x).toBeCloseTo(0);
    expect(sign).toBe(i === 0 ? -1 : 1);
  }
  expect(frame(2)).toEqual(valid);
  expect(await repairStockUVs(doc)).toBe(0);
});

import { roomPlan } from "../scripts/stock-library.ts";
test("scaled wing and cellar route reaches both sides of each sliding portal", () => {
  for (const floors of [2, 3, 5]) {
    const input = { floors, door: -0.78, scale: [1.2, 1.1] as [number, number], wing: "loft" as const, cellar: true };
    const plan = roomPlan(input)!;
    const path = navigation(input)!;
    expect(path[0]).toEqual(path.at(-1)!);
    expect(plan.rooms.length).toBe(floors * 2 + 1);
    expect(plan.portals.length).toBe(floors * 2);
    for (const room of plan.rooms)
      expect(
        path.some(
          ([x, y, z]) =>
            x > room.min[0]! && x < room.max[0]! && y === room.min[1] && z > room.min[2]! && z < room.max[2]!,
        ),
      ).toBe(true);
    expect(path.some((p) => p[1] === -3)).toBe(true);
    expect(() => navigation({ floors, door: -0.65, cellar: true })).toThrow("Invalid connected plan");
  }
});

import { islands } from "../scripts/stock-sliders.ts";
test("door binding keeps an intersecting rail whole across split normal seams", () => {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const part = doc.createPrimitive().setIndices(
    doc
      .createAccessor()
      .setBuffer(buffer)
      .setType("SCALAR")
      .setArray(new Uint16Array([0, 1, 2, 3, 4, 5, 6, 7, 8])),
  );
  part.setAttribute(
    "POSITION",
    doc
      .createAccessor()
      .setBuffer(buffer)
      .setType("VEC3")
      .setArray(
        new Float32Array([
          0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 3, 0.1, 0.1, 0.1, 0.2, 0.1, 0.1, 0.2, 0.1, 0.2,
        ]),
      ),
  );
  const groups = islands(part);
  expect(groups.length).toBe(2);
  expect(groups[0]!.vertices.size).toBe(6);
  expect(groups[0]!.bounds.max).toEqual([1, 1, 3]);
  expect(groups[1]!.vertices.size).toBe(3);
});

import { waterfront, type Waterfront } from "../scripts/stock-waterfront.ts";
import { crossing } from "../scripts/stock-crossing.ts";

const plots: Parameters<typeof waterfront>[0] = [
  {
    key: "wing",
    footprint: [-2, -2, 6, 2],
    options: { door: -1 },
    plan: { rooms: [{ min: [2, -3, -2], max: [6, 0, 2] }] },
  },
  { key: "mill", footprint: [-3, -3, 3, 3], options: {} },
  { key: "bridge", footprint: [-3, -1, 3, 1], options: {} },
  { key: "post", footprint: [-0.2, -0.25, 0.2, 0.25], options: {} },
];
const quay: Waterfront = {
  width: 5.8,
  walk: 3,
  gap: 0.3,
  bridge: "bridge",
  banks: [
    [["wing"], ["mill", "wing"]],
    [["mill", "wing"], ["wing"]],
  ],
  furniture: ["post"],
};

test("a waterfront leaves both reflected approaches, bridge ends and basement stairs clear", () => {
  const plan = waterfront(plots, 71, quay);
  expect(plan).toEqual(waterfront(plots, 71, quay));
  expect(plan).not.toEqual(waterfront(plots, 9042, quay));
  for (const p of plan.placements) {
    const [x, , z] = p.position;
    if (p.role === "fitting") {
      expect(Math.abs(x)).toBeGreaterThanOrEqual(1.59);
      for (const door of plan.approaches.filter((d) => d.row === p.row))
        expect(Math.abs(x - door.x)).toBeGreaterThanOrEqual(0.899);
    }
    if (p.key === "wing") {
      const centre = x + (p.row ? -4 : 4);
      expect(
        plan.slabs.some(
          (s) => Math.abs(s.position[0] - centre) < s.size[0] / 2 && Math.abs(s.position[2] - z) < s.size[2] / 2,
        ),
      ).toBe(false);
    }
  }
  expect(plan.placements.filter((p) => p.role === "building")).toHaveLength(4);
  const scene = crossing(
    plots.map((p) => ({
      key: p.key,
      contacts: p.key === "bridge" ? [{ role: "collision", shape: "box", min: [-3, -0.2, -1], max: [3, 0, 1] }] : [],
    })),
    plan,
  );
  expect(scene.boxes).toContainEqual({ min: [-1, -0.2, -3], max: [1, 0, 3] });
  expect(scene.path.at(-1)).toEqual(scene.path[0]);
});

test("reject a narrow lane, short bridge, missing option or invalid cellar", () => {
  expect(() => waterfront(plots, 71, { ...quay, width: 7 })).toThrow("Bridge");
  expect(() => waterfront(plots, 71, { ...quay, walk: 1.8 })).toThrow("waterfront");
  expect(() => waterfront(plots, 71, { ...quay, furniture: ["unknown"] })).toThrow("stock");
  const broken = structuredClone(plots);
  broken[0]!.plan!.rooms[0]!.min[0] = -8;
  expect(() => waterfront(broken, 71, quay)).toThrow("basement");
});

import { stockLayerOverrides } from "../scripts/finish-stock.ts";

test("stock nodes resolve only the referenced faces and keep explicit zero distinct from inheritance", () => {
  const doc = new Document();
  const face = (name: string, values: number[], index: number[]) => doc.createPrimitive()
    .setMaterial(doc.createMaterial(name))
    .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint16Array(index)))
    .setAttribute("_stock_rain", doc.createAccessor().setType("SCALAR").setArray(new Float32Array(values)));
  const buffer = [1.73, 1, 0];
  const primitives = ["Copper", "Teal", "Iron"].map((name, i) => face(name, buffer, [i, i, i]));
  expect([...stockLayerOverrides(primitives)]).toEqual([
    ["Copper", {rain: .73}], ["Teal", {rain: 0}], ["Iron", {}],
  ]);
  for (const primitive of primitives) expect(primitive.getAttribute("_stock_rain")).toBeNull();
  expect(() => stockLayerOverrides([face("Teal", buffer, [0, 0, 2])])).toThrow("Conflicting rain");
  expect(() => stockLayerOverrides([face("Teal", buffer, [1]), face("Teal.001", buffer, [0])]))
    .toThrow("Conflicting stock layers");
  expect(() => stockLayerOverrides([face("Iron", [.88], [0])])).toThrow("Invalid stock layer");
});
