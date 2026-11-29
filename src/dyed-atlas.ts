// The dyed cloth of a painted outfit atlas (#846): the clothing kits (scripts/build-ranger-clothing.ts,
// scripts/build-peasant-clothing.ts) turn one colour of cloth into neutral shading under its own material, so loot can
// recolour it through that material's base colour factor while the rest of the atlas stays as painted.
import type { Document, Material, Primitive } from "@gltf-transform/core";
import type { Rgba8Image } from "./image-rgba8.js";

const toLinear = (c: number) => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= .0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - .055);
const round4 = (value: number) => Math.round(value * 1e4) / 1e4 + 0;

/** A texel's HSV hue (degrees), saturation and value, from 0–1 sRGB channels. */
export function hsv(r: number, g: number, b: number) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const chroma = max - min;
  const hue = chroma === 0 ? 0 : max === r ? 60 * (((g - b) / chroma) % 6) : max === g ? 60 * ((b - r) / chroma + 2) : 60 * ((r - g) / chroma + 4);
  return { hue: hue < 0 ? hue + 360 : hue, saturation: max === 0 ? 0 : chroma / max, value: max };
}

/**
 * The texels of `image` that `isDyed` picks (from their 0–1 sRGB channels): returns the mask, the atlas with those
 * texels as neutral shading (their linear luminance over the cloth's 99th percentile, so the brightest fold is white)
 * and the linear base colour factor that gives the painted colour back on average.
 */
export function dyedAtlasOf(image: Rgba8Image, isDyed: (r: number, g: number, b: number) => boolean, label: string) {
  const { width, height, pixels } = image;
  const mask = new Uint8Array(width * height);
  const luminance: number[] = [];
  for (let index = 0; index < width * height; index += 1) {
    const r = pixels[index * 4]! / 255, g = pixels[index * 4 + 1]! / 255, b = pixels[index * 4 + 2]! / 255;
    if (!isDyed(r, g, b)) continue;
    mask[index] = 1;
    luminance.push(.2126 * toLinear(r) + .7152 * toLinear(g) + .0722 * toLinear(b));
  }
  if (!luminance.length) throw new Error(`the ${label} atlas has no dyed cloth`);
  const sorted = [...luminance].sort((a, b) => a - b);
  const top = sorted[Math.floor(sorted.length * .99)]!;
  const out = new Uint8Array(pixels);
  const sum = [0, 0, 0];
  let greySum = 0;
  for (let index = 0; index < width * height; index += 1) {
    if (!mask[index]) continue;
    const linear = [0, 1, 2].map((c) => toLinear(pixels[index * 4 + c]! / 255));
    const grey = Math.min(1, (.2126 * linear[0]! + .7152 * linear[1]! + .0722 * linear[2]!) / top);
    const encoded = Math.round(toSrgb(grey) * 255);
    out[index * 4] = out[index * 4 + 1] = out[index * 4 + 2] = encoded;
    for (const c of [0, 1, 2]) sum[c]! += linear[c]!;
    greySum += toLinear(encoded / 255);
  }
  const factor = sum.map((value) => round4(Math.min(1, value / greySum))) as [number, number, number];
  return { mask, atlas: { width, height, pixels: out }, factor, texels: luminance.length };
}

/**
 * Splits every primitive of `material` into its triangles on the dyed cloth (`dyed`) and the rest (`plain`): a triangle is
 * dyed when at least `votes` of its centroid and three corners sample the mask.
 */
export function splitDyed(document: Document, material: Material, plain: Material, dyed: Material, mask: Uint8Array, size: { width: number; height: number }, votes = 3) {
  const sample = (u: number, v: number) => {
    const x = Math.min(size.width - 1, Math.max(0, Math.floor((u - Math.floor(u)) * size.width)));
    const y = Math.min(size.height - 1, Math.max(0, Math.floor((v - Math.floor(v)) * size.height)));
    return mask[y * size.width + x]!;
  };
  let dyedTriangles = 0;
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of [...mesh.listPrimitives()]) {
    if (primitive.getMaterial() !== material) continue;
    const uv = primitive.getAttribute("TEXCOORD_0")!, indices = primitive.getIndices()!;
    const list = Array.from(indices.getArray()!), on: number[] = [], off: number[] = [];
    const a: number[] = [], b: number[] = [], c: number[] = [];
    for (let t = 0; t < list.length; t += 3) {
      uv.getElement(list[t]!, a); uv.getElement(list[t + 1]!, b); uv.getElement(list[t + 2]!, c);
      // The centroid and the three corners vote.
      const hits = sample((a[0]! + b[0]! + c[0]!) / 3, (a[1]! + b[1]! + c[1]!) / 3) + sample(a[0]!, a[1]!) + sample(b[0]!, b[1]!) + sample(c[0]!, c[1]!);
      (hits >= votes ? on : off).push(list[t]!, list[t + 1]!, list[t + 2]!);
    }
    dyedTriangles += on.length / 3;
    const withIndices = (target: Primitive, triangles: number[], into: Material) => target.setMaterial(into).setIndices(document.createAccessor()
      .setType("SCALAR").setArray(new Uint32Array(triangles)).setBuffer(indices.getBuffer()));
    if (!on.length) { withIndices(primitive, off, plain); continue; }
    if (!off.length) { withIndices(primitive, on, dyed); continue; }
    withIndices(primitive, off, plain);
    mesh.addPrimitive(withIndices(primitive.clone(), on, dyed));
  }
  return dyedTriangles;
}
