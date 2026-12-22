// Where the ivy and moss kits fit on the tree and rock kits (#1135): the measurements on synthetic meshes.
import { describe, expect, test } from "bun:test";
import { Document } from "@gltf-transform/core";
import { MOSS_TOP_CAP, mossSitesEntry, rockMossSites } from "../scripts/rock-moss-sites.ts";
import { cleanTrunkFit, treeTrunkFit } from "../scripts/tree-trunk-fit.ts";

type V = [number, number, number];

/** One opaque mesh of the given triangles (counter-clockwise from outside). */
function mesh(triangles: V[][]): Document {
  const document = new Document();
  const buffer = document.createBuffer();
  const positions = document.createAccessor().setType("VEC3").setBuffer(buffer).setArray(new Float32Array(triangles.flat(2)));
  const indices = document.createAccessor().setType("SCALAR").setBuffer(buffer).setArray(new Uint32Array(triangles.length * 3).map((_, i) => i));
  const primitive = document.createPrimitive().setAttribute("POSITION", positions).setIndices(indices).setMaterial(document.createMaterial("stone"));
  document.createScene().addChild(document.createNode().setMesh(document.createMesh().addPrimitive(primitive)));
  return document;
}

/** A box's top, w x d metres at height h, split into a grid so the rays find triangles everywhere, facing up; and its sides. */
function box(w: number, d: number, h: number, tilt = 0): V[][] {
  const tris: V[][] = [];
  const n = 8;
  const y = (x: number) => h + tilt * x;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const [x0, x1] = [-w / 2 + (w * i) / n, -w / 2 + (w * (i + 1)) / n];
    const [z0, z1] = [-d / 2 + (d * j) / n, -d / 2 + (d * (j + 1)) / n];
    tris.push([[x0, y(x0), z0], [x0, y(x0), z1], [x1, y(x1), z1]], [[x0, y(x0), z0], [x1, y(x1), z1], [x1, y(x1), z0]]);
  }
  // A side, facing down the rays' way: left out of the surface.
  tris.push([[-w / 2, 0, d / 2], [w / 2, 0, d / 2], [w / 2, h, d / 2]]);
  return tris;
}

/** A tapering trunk from below the ground to 2.5 m: radius r0 at the foot, r1 at the top, centred on (cx, cz). */
function trunk(r0: number, r1: number, cx = 0, cz = 0): V[][] {
  const tris: V[][] = [];
  const seg = 24;
  const [y0, y1] = [-0.3, 2.5];
  const at = (k: number, y: number): V => {
    const r = r0 + ((r1 - r0) * (y - y0)) / (y1 - y0);
    return [cx + r * Math.cos((2 * Math.PI * k) / seg), y, cz + r * Math.sin((2 * Math.PI * k) / seg)];
  };
  for (let k = 0; k < seg; k++) tris.push([at(k, y0), at(k + 1, y1), at(k + 1, y0)], [at(k, y0), at(k, y1), at(k + 1, y1)]);
  return tris;
}

describe("rock moss sites", () => {
  test("a broad flat top takes three caps, each at the largest scale that fits there, apart, on the plane 2 cm under the stone", () => {
    const sites = rockMossSites(mesh(box(5, 5, 1)), "limestone-rocks");
    expect(sites.length).toBe(3);
    const scales = [2.2, 1.9, 1.6, 1.3, 1, 0.8, 0.6, 0.45, 0.35];
    // The cap's footprint corners at a scale and turn: inside the 5 x 5 m top at the site's scale, off it at the next larger.
    const inside = (s: (typeof sites)[number], scale: number, turn: number) => [[-1, -1], [-1, 1], [1, -1], [1, 1]].every(([i, j]) => {
      const [u, w] = [i! * MOSS_TOP_CAP.half[0] * scale, (j! * MOSS_TOP_CAP.half[1] + MOSS_TOP_CAP.centreZ) * scale];
      const [x, z] = [s.centre[0] + u * Math.cos(turn) + w * Math.sin(turn), s.centre[2] - u * Math.sin(turn) + w * Math.cos(turn)];
      return Math.abs(x) <= 2.5 && Math.abs(z) <= 2.5;
    });
    for (const s of sites) {
      expect(scales).toContain(s.scale);
      expect(inside(s, s.scale, s.turn)).toBe(true);
      const larger = scales[scales.indexOf(s.scale) - 1];
      if (larger) for (const turn of [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4]) expect(inside(s, larger, turn)).toBe(false);
      expect(s.centre[1]).toBeCloseTo(1 - 0.02, 5);
      expect(s.normal[1]).toBeCloseTo(1, 5);
    }
    for (let i = 0; i < sites.length; i++) for (let j = 0; j < i; j++) {
      const [a, b] = [sites[i]!, sites[j]!];
      expect(Math.hypot(a.centre[0] - b.centre[0], a.centre[2] - b.centre[2])).toBeGreaterThanOrEqual(1.4 * b.scale);
    }
  });

  test("a narrow ridge turns the cap along it; a top too low, too steep or too small takes none", () => {
    // 0.7 m wide, 4 m long: the 0.82 m cap fits only along it, at a small scale.
    const ridge = rockMossSites(mesh(box(0.7, 4, 1)), "crag-kit");
    expect(ridge.length).toBeGreaterThan(0);
    for (const s of ridge) expect(s.scale * 2 * MOSS_TOP_CAP.half[0]).toBeLessThanOrEqual(0.7 + 1e-9);
    expect(rockMossSites(mesh(box(5, 5, 0.1)), "limestone-rocks")).toEqual([]);
    expect(rockMossSites(mesh(box(5, 5, 1, 0.8)), "limestone-rocks")).toEqual([]);
    expect(rockMossSites(mesh(box(0.2, 0.2, 1)), "limestone-rocks")).toEqual([]);
  });

  test("the entry names the cap and rounds what it declares", () => {
    const { mossSites } = mossSitesEntry(mesh(box(5, 5, 1)), "limestone-rocks");
    expect(mossSites.cap).toBe("moss.kit.top-cap");
    for (const s of mossSites.sites) for (const v of [...s.centre, ...s.normal, s.turn]) expect(Number(v.toFixed(4))).toBe(v);
  });
});

describe("trunk fit", () => {
  test("a clean tapering trunk declares its radii and its axis", () => {
    const fit = cleanTrunkFit(mesh(trunk(0.4, 0.3, 0.1, -0.05)))!;
    expect(fit).toEqual(treeTrunkFit(mesh(trunk(0.4, 0.3, 0.1, -0.05))));
    expect(fit.foot).toBeGreaterThan(fit.middle);
    expect(fit.foot).toBeCloseTo(0.4 - 0.1 * 0.5 / 2.8, 1);
    expect(fit.centre[0]).toBeCloseTo(0.1, 2);
    expect(fit.centre[1]).toBeCloseTo(-0.05, 2);
  });

  test("a limb through breast height, or no trunk up to 1.6 m, declares none", () => {
    // A thick limb crossing 0.8-1.6 m beside the trunk widens and pulls those sections off the axis.
    const limb = trunk(0.25, 0.25, 0.55, 0).map((tri) => tri.map(([x, y, z]) => [x, Math.min(Math.max(y, 0.7), 1.7), z] as V));
    expect(cleanTrunkFit(mesh([...trunk(0.3, 0.25), ...limb]))).toBeUndefined();
    const stump = trunk(0.3, 0.25).map((tri) => tri.map(([x, y, z]) => [x, Math.min(y, 1), z] as V));
    expect(cleanTrunkFit(mesh(stump))).toBeUndefined();
  });
});
