// Cut-out cards for the alpha-coverage tests (scripts/alpha-coverage.ts): upright quads on one KTX2 texture whose left
// half is opaque (half-alpha.ktx2, 16 x 16 UASTC, made with `ktx create --format R8G8B8A8_SRGB --encode uastc`).
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Document } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";

export const HALF_ALPHA = fileURLToPath(new URL("half-alpha.ktx2", import.meta.url));

export async function halfAlpha() {
  return { bytes: new Uint8Array(await readFile(HALF_ALPHA)), mimeType: "image/ktx2" };
}

/** Upright cards in the XY plane, each `width` wide from `x`, 1 m tall, on one cut-out material with `image`. */
export function cards(spans: [x: number, width: number][], image: { bytes: Uint8Array; mimeType: string }) {
  const document = new Document();
  document.createExtension(KHRTextureBasisu).setRequired(true);
  const buffer = document.createBuffer();
  const texture = document.createTexture("cards").setImage(image.bytes).setMimeType(image.mimeType);
  const material = document.createMaterial("Leaves").setAlphaMode("MASK").setAlphaCutoff(0.5).setDoubleSided(true).setBaseColorTexture(texture);
  const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
  for (const [x, width] of spans) {
    const base = positions.length / 3;
    positions.push(x, 0, 0, x + width, 0, 0, x + width, 1, 0, x, 1, 0);
    uvs.push(0, 1, 1, 1, 1, 0, 0, 0);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const accessor = (type: "VEC2" | "VEC3", array: Float32Array) => document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const primitive = document.createPrimitive().setMaterial(material)
    .setAttribute("POSITION", accessor("VEC3", new Float32Array(positions))).setAttribute("TEXCOORD_0", accessor("VEC2", new Float32Array(uvs)))
    .setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint32Array(indices)).setBuffer(buffer));
  document.createScene().addChild(document.createNode("cards").setMesh(document.createMesh("cards").addPrimitive(primitive)));
  return document;
}
