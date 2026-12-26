import type { Document, Scene } from "@gltf-transform/core";
import { encodeRgbaPng } from "../src/effect-flipbook-raster.ts";
import { surfacePixels } from "../src/stock-surface.ts";
import type { Slab } from "./stock-waterfront.ts";

// Two triangles per face. Keep the texture scale in metres when lots change size.
export function addQuay(doc: Document, scene: Scene, slabs: Slab[]) {
  const buffer = doc.createBuffer();
  const mesh = doc.createMesh("Canal");
  scene.addChild(doc.createNode("Canal").setMesh(mesh));
  for (const surface of ["water", "quay", "coping"] as const) {
    const water = surface === "water";
    const pixels = surfacePixels(water ? "Glass" : surface === "quay" ? "Slate" : "Granite", 0.34);
    const texture = (bytes: Uint8Array) =>
      doc
        .createTexture()
        .setMimeType("image/png")
        .setImage(encodeRgbaPng(pixels.edge, pixels.edge, bytes));
    const orm = texture(pixels.orm!);
    const material = doc
      .createMaterial(surface)
      .setBaseColorTexture(texture(pixels.colour))
      .setBaseColorFactor(water ? [0.023, 0.112, 0.12, 1] : [0.21, 0.19, 0.175, 1])
      .setNormalTexture(texture(pixels.normal))
      .setNormalScale(water ? 0.6 : 1)
      .setOcclusionTexture(orm)
      .setMetallicRoughnessTexture(orm)
      .setMetallicFactor(0)
      .setRoughnessFactor(water ? 0.31 : 0.72);
    const positions: number[] = [],
      normals: number[] = [],
      tangents: number[] = [],
      uv: number[] = [],
      indices: number[] = [];
    for (const slab of slabs.filter((s) => s.surface === surface)) {
      for (const axis of [0, 1, 2])
        for (const sign of [-1, 1]) {
          const u = (axis + 1) % 3,
            v = (axis + 2) % 3;
          const base = positions.length / 3;
          for (const [a, b] of [
            [-1, -1],
            [1, -1],
            [1, 1],
            [-1, 1],
          ] as const) {
            const pos = [...slab.position];
            pos[axis] = pos[axis]! + (sign * slab.size[axis]!) / 2;
            pos[u] = pos[u]! + (a * slab.size[u]!) / 2;
            pos[v] = pos[v]! + (b * sign * slab.size[v]!) / 2;
            positions.push(...pos);
            normals.push(...[0, 1, 2].map((i) => (i === axis ? sign : 0)));
            tangents.push(...[0, 1, 2].map((i) => (i === u ? 1 : 0)), 1);
            uv.push(pos[u]! / 3, (pos[v]! * sign) / 3);
          }
          indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
    }
    const attribute = (values: number[], type: "VEC2" | "VEC3" | "VEC4") =>
      doc.createAccessor().setBuffer(buffer).setType(type).setArray(new Float32Array(values));
    mesh.addPrimitive(
      doc
        .createPrimitive()
        .setMaterial(material)
        .setAttribute("POSITION", attribute(positions, "VEC3"))
        .setAttribute("NORMAL", attribute(normals, "VEC3"))
        .setAttribute("TANGENT", attribute(tangents, "VEC4"))
        .setAttribute("TEXCOORD_0", attribute(uv, "VEC2"))
        .setIndices(doc.createAccessor().setBuffer(buffer).setType("SCALAR").setArray(new Uint16Array(indices))),
    );
  }
}
