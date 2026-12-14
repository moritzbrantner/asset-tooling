// Run against the fetched, published Outpost bundle: OUTPOST_PUBLIC_ROOT=<public> bun test test/outpost-recess-joins.test.ts
import { test, expect } from "bun:test";
import { NodeIO } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import path from "node:path";
import { planOutpostHouse, resolveOutpostHouse, validateOutpostHouseManifest } from "../src/outpost-house-recipe.ts";

const publicRoot = process.env.OUTPOST_PUBLIC_ROOT;
const dot = (a: number[], b: number[]) => a.reduce((n, v, i) => n + v * b[i]!, 0);
const cross = (a: number[], b: number[]) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
const sub = (a: number[], b: number[]) => a.map((v, i) => v - b[i]!);
function intersects(start: number[], end: number[], [a, b, c]: number[][]) {
  const direction = sub(end, start), e1 = sub(b!, a!), e2 = sub(c!, a!);
  const h = cross(direction, e2), determinant = dot(e1, h);
  if (Math.abs(determinant) < 1e-10) return false;
  const f = 1 / determinant, s = sub(start, a!), u = f * dot(s, h);
  const q = cross(s, e1), v = f * dot(direction, q), t = f * dot(e2, q);
  return u >= -1e-7 && v >= -1e-7 && u + v <= 1 + 1e-7 && t >= 0 && t <= 1;
}

test.skipIf(!publicRoot)("published triangles close both recessed jamb joints at walking heights", async () => {
  const manifest = validateOutpostHouseManifest(await Bun.file(new URL("../assets/recipes/outpost-house.json", import.meta.url)).json());
  const plan = planOutpostHouse(manifest, resolveOutpostHouse(manifest, { set: { entryProfile: "recessed" } }));
  const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
  const triangles: number[][][] = [];
  for (const item of plan.items.filter((part) => part.entry === "recess" && part.key.endsWith("corner"))) {
    const source = path.join(publicRoot!, "buildings/outpost.kit/scenes", item.key, "default.gltf");
    const document = await io.read(source);
    for (const node of document.getRoot().listNodes()) {
      const matrix = node.getWorldMatrix();
      for (const primitive of node.getMesh()?.listPrimitives() ?? []) {
        const positions = primitive.getAttribute("POSITION")!, indices = primitive.getIndices();
        const vertex = (index: number) => {
          const p = positions.getElement(index, []), x = matrix[0]! * p[0]! + matrix[4]! * p[1]! + matrix[8]! * p[2]! + matrix[12]!;
          const y = matrix[1]! * p[0]! + matrix[5]! * p[1]! + matrix[9]! * p[2]! + matrix[13]!;
          const z = matrix[2]! * p[0]! + matrix[6]! * p[1]! + matrix[10]! * p[2]! + matrix[14]!;
          const yaw = item.yawDegrees * Math.PI / 180;
          return [x * Math.cos(yaw) + z * Math.sin(yaw) + item.translation[0]!, y + item.translation[1]!, -x * Math.sin(yaw) + z * Math.cos(yaw) + item.translation[2]!];
        };
        const count = indices?.getCount() ?? positions.getCount();
        for (let i = 0; i < count; i += 3) triangles.push([0, 1, 2].map((j) => vertex(indices ? indices.getScalar(i + j) : i + j)));
      }
    }
  }
  const entry = plan.entry!;
  for (const [edge, sign] of [[entry.left, -1], [entry.right, 1]] as const) for (const y of [0.75, 1.2, 1.8]) {
    // Both endpoints are inside the former opening between the two uncapped
    // wall ends; actual published post triangles must block the diagonal.
    const start = [edge + sign * .08, y, entry.threshold[2]! - .16];
    const end = [edge - sign * .02, y, entry.threshold[2]! - .06];
    expect(triangles.some((triangle) => intersects(start, end, triangle))).toBe(true);
  }
});
