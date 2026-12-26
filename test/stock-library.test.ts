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
