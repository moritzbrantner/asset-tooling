// #907: surface queries behind the per-part LOD evidence (scripts/lod-layering.ts): signed distances, open borders and
// the layering check that finds an inner layer poking through an outer layer's level.
import test from "node:test";
import assert from "node:assert/strict";
import { closestOnTriangle, layering, openBorders, positionRemap, SurfaceGrid } from "../scripts/lod-layering.ts";

/** A 10 cm square tent: its LOD0 rises to a 2 cm apex; its level is the flat square (the apex collapsed away). */
const tent = {
  positions: new Float32Array([-0.05, -0.05, 0, 0.05, -0.05, 0, 0.05, 0.05, 0, -0.05, 0.05, 0, 0, 0, 0.02]),
  lod0: new Uint32Array([0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4]),
  level: new Uint32Array([0, 1, 2, 0, 2, 3]),
};
/** A small triangle 1 cm up under the apex: hidden by the tent, above the flat level. */
const inner = {
  positions: new Float32Array([-0.005, -0.005, 0.01, 0.005, -0.005, 0.01, 0, 0.005, 0.01]),
  lod0: new Uint32Array([0, 1, 2]),
};

test("closest points name the triangle feature they lie on", () => {
  const v = [0, 0, 0, 1, 0, 0, 0, 1, 0], q = [0, 0, 0];
  assert.equal(closestOnTriangle([0.2, 0.2, 1], v, 0, 1, 2, q), 0);
  assert.ok(Math.abs(q[0]! - 0.2) < 1e-12 && Math.abs(q[1]! - 0.2) < 1e-12 && q[2] === 0);
  assert.equal(closestOnTriangle([-1, -1, 0], v, 0, 1, 2, q), 1);
  assert.equal(closestOnTriangle([0.5, -1, 0], v, 0, 1, 2, q), 4);
  assert.equal(closestOnTriangle([1, 1, 0], v, 0, 1, 2, q), 6);
});

test("signed distances follow the face and know the open border", () => {
  const grid = new SurfaceGrid(tent.positions, tent.level, 0.05);
  const above = grid.nearest([0.01, 0.01, 0.01])!, below = grid.nearest([0.01, 0.01, -0.01])!;
  assert.ok(Math.abs(above.signed - 0.01) < 1e-7 && !above.onBorder);
  assert.ok(Math.abs(below.signed + 0.01) < 1e-7);
  assert.equal(grid.nearest([0.06, 0, 0])!.onBorder, true);
  assert.equal(grid.nearest([0, 0, 1]), null);
  const crossings = grid.crossings([0.02, 0.01, 0.01], [0, 0, 1], -0.05, 0.05);
  assert.equal(crossings.length, 1);
  assert.ok(Math.abs(crossings[0]!.t + 0.01) < 1e-7);
});

test("open borders are those of the position-welded surface", () => {
  // Two triangles of a quad whose diagonal is split at a UV seam: the duplicated corners are one position each.
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0]);
  const remap = positionRemap(positions);
  assert.deepEqual(Array.from(remap), [0, 1, 2, 0, 2, 5]);
  const { edges, vertices } = openBorders(new Uint32Array([0, 1, 2, 3, 4, 5]), remap);
  assert.equal(edges.length, 4);
  assert.deepEqual([...vertices].sort(), [0, 1, 2, 5]);
});

test("layering finds an inner layer coming out through a collapsed outer level", () => {
  const outer = { positions: tent.positions, lod0: tent.lod0, level: tent.lod0 };
  const same = layering({ ...inner, level: inner.lod0 }, outer, 0.05, 0.0005);
  assert.equal(same.coveredVertices, 3);
  assert.equal(same.poked, 0);
  const flat = layering({ ...inner, level: inner.lod0 }, { ...outer, level: tent.level }, 0.05, 0.0005, same.coverage, 0.005);
  assert.equal(flat.poked, flat.samples);
  assert.ok(flat.maxPokeM > 0.009 && flat.maxPokeM < 0.012, `poke ${flat.maxPokeM}`);
  assert.equal(flat.pokes.length, flat.samples);
  assert.equal(flat.pokes[0]!.outerCorners.length, 3);
});
