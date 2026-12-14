import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { NodeIO, type Document, type vec3 } from "@gltf-transform/core";
import { buildSelectedSettlementProp } from "../../../scripts/build-settlement-props.ts";

const axes = [0, 1, 2] as const;
const contactTolerance = 0.002;
type Box = { min: vec3; max: vec3 };

/** Weld UV and normal splits before finding the bounds of each connected component. */
function chairSolids(document: Document): Box[] {
  const points = new Map<string, { position: vec3; group: Set<vec3> }>();
  const groups = new Set<Set<vec3>>();
  for (const node of document.getRoot().listNodes()) {
    const matrix = node.getWorldMatrix();
    for (const primitive of node.getMesh()?.listPrimitives() ?? []) {
      const positions = primitive.getAttribute("POSITION");
      assert.ok(positions);
      assert.equal(primitive.getMode(), 4, "chair primitives use triangles");
      const indices = primitive.getIndices()?.getArray() ?? Array.from({ length: positions.getCount() }, (_, i) => i);
      for (let i = 0; i < indices.length; i += 3) {
        const corners = [indices[i]!, indices[i + 1]!, indices[i + 2]!].map(index => {
          const [x = 0, y = 0, z = 0] = positions.getElement(index, []);
          const position: vec3 = [
            x * matrix[0] + y * matrix[4] + z * matrix[8] + matrix[12],
            x * matrix[1] + y * matrix[5] + z * matrix[9] + matrix[13],
            x * matrix[2] + y * matrix[6] + z * matrix[10] + matrix[14],
          ];
          const key = position.map(value => Math.round(value * 100_000)).join(",");
          if (!points.has(key)) {
            points.set(key, { position, group: new Set() });
          }
          return points.get(key)!;
        });
        const group = corners[0]!.group;
        groups.add(group);
        for (const corner of corners) {
          if (corner.group !== group) {
            groups.delete(corner.group);
            for (const point of corner.group) {
              points.get(point.map(value => Math.round(value * 100_000)).join(","))!.group = group;
              group.add(point);
            }
            corner.group = group;
          }
          group.add(corner.position);
        }
      }
    }
  }
  return [...groups].map(group => {
    const bounds: Box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (const point of group) {
      for (const dimension of axes) {
        bounds.min[dimension] = Math.min(bounds.min[dimension], point[dimension]);
        bounds.max[dimension] = Math.max(bounds.max[dimension], point[dimension]);
      }
    }
    return bounds;
  });
}

function touches(a: Box, b: Box): boolean {
  return axes.every(i => a.min[i] <= b.max[i] + contactTolerance && b.min[i] <= a.max[i] + contactTolerance);
}

test("the exported chair has no isolated components above the ground", {
  skip: process.env.BLENDER_TESTS !== "1" || !process.env.ASSET_TOOLING_BLENDER,
  timeout: 60_000,
}, async () => {
  const outDir = await mkdtemp(join(tmpdir(), "settlement-furniture-grounding-"));
  try {
    const built = await buildSelectedSettlementProp({ outDir, prop: "chair" });
    const solids = chairSolids(await new NodeIO().readBinary(await readFile(built.model.path)));
    const supported = solids.filter(box => Math.abs(box.min[1]) <= contactTolerance);
    assert.ok(supported.length, "chair legs reach metre-space ground");
    // Bounds overlap catches the free-floating stretcher without pinning its exact dimensions.
    for (const box of supported) {
      for (const other of solids) {
        if (!supported.includes(other) && touches(box, other)) {
          supported.push(other);
        }
      }
    }
    assert.deepEqual(solids.filter(box => !supported.includes(box)), [], "no chair solid is separated from the grounded frame");
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});
