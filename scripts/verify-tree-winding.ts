import { NodeIO } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";

// Signed horizontal flux through a Y-up trunk. Open horizontal end rings
// contribute zero. Winding and normals can both be inverted, so derive this
// from positions and indices alone. Exclude leaf cards and billboard shells.
export function barkFacesOut(positions: ArrayLike<number>, indices: ArrayLike<number>, normals?: ArrayLike<number>) {
  // Weld exact UV/normal splits for the edge test. A manifold edge
  // must be walked in opposite directions by its two triangles.
  const points = Array.from({ length: positions.length / 3 }, (_, i) =>
    [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]].join(","));
  const edges = new Map<string, { count: number; balance: number }>();
  let flux = 0;
  for (let i = 0; i < indices.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const first = points[indices[i + j]!]!, second = points[indices[i + (j + 1) % 3]!]!;
      if (first === second) continue;
      const key = first < second ? `${first}|${second}` : `${second}|${first}`;
      const edge = edges.get(key) ?? { count: 0, balance: 0 };
      edge.count++;
      edge.balance += first < second ? 1 : -1;
      edges.set(key, edge);
    }
    const a = 3 * indices[i]!, b = 3 * indices[i + 1]!, c = 3 * indices[i + 2]!;
    const x = positions[a]!, y = positions[a + 1]!, z = positions[a + 2]!;
    const ux = positions[b]! - x, uy = positions[b + 1]! - y, uz = positions[b + 2]! - z;
    const vx = positions[c]! - x, vy = positions[c + 1]! - y, vz = positions[c + 2]! - z;
    const nx = uy * vz - uz * vy, nz = ux * vy - uy * vx;
    flux += nx * (3 * x + ux + vx) + nz * (3 * z + uz + vz);
    if (normals) {
      // The centroid interpolates all three corners equally. Inspect
      // shading separately from topology on smoothed, reduced forks.
      const ny = uz * vx - ux * vz;
      const dot = (i: number) => normals[i]! * nx + normals[i + 1]! * ny + normals[i + 2]! * nz;
      if (dot(a) + dot(b) + dot(c) < -1e-10) return false;
    }
  }
  for (const edge of edges.values()) {
    if (edge.count === 2 && edge.balance !== 0) return false;
  }
  return flux > 0;
}

if (import.meta.main) {
  const [material, ...files] = process.argv.slice(2);
  if (!material || !files.length) throw Error("usage: verify-tree-winding.ts BARK_MATERIAL SCENE...");
  const reader = new NodeIO().registerExtensions([KHRTextureBasisu]);
  let failed = 0;
  for (const file of files) {
    const model = await reader.read(file);
    const bark = model.getRoot().listMeshes().flatMap(mesh => mesh.listPrimitives())
      .filter(part => part.getMaterial()?.getName() === material);
    if (!bark.length) throw Error(`${file}: missing ${material}`);
    for (const part of bark) {
      const positions = part.getAttribute("POSITION")?.getArray();
      const indices = part.getIndices()?.getArray();
      if (!positions || !indices || part.getMode() !== 4) throw Error(`${file}: expected indexed triangles`);
      if (!barkFacesOut(positions, indices)) {
        console.error(`${file}: inconsistent or inward bark winding`);
        failed++;
      }
    }
  }
  console.log(`${files.length} files, ${failed} failed bark primitives`);
  if (failed) process.exitCode = 1;
}
