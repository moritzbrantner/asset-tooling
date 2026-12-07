import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { sha256Bytes } from "../src/hash.ts";
import { encodeRgba8Image } from "../src/image-rgba8.ts";
import {
  MAX_RECIPE_LAYERS, PROCEDURAL_MATERIAL_RECIPE_SCHEMA, composeMaterial, normalizeMaterialRecipe, recipeScales, type LoadedMaterialGuide, type MaterialRecipe,
} from "../src/procedural-material-layers.ts";
import { defaultMaterialPreset, generateMaterial, normalizeMaterialPreset, type MaterialPreset } from "../src/procedural-materials.ts";
import { buildPreset, loadMaterialRecipeGuides } from "../scripts/build-procedural-material.ts";

const recipeDir = path.join(import.meta.dir, "..", "examples", "procedural-materials", "recipes");
const readRecipe = async (file: string) => JSON.parse(await readFile(path.join(recipeDir, file), "utf8"));
const wood = (overrides: Partial<MaterialPreset> = {}): MaterialPreset => normalizeMaterialPreset({ ...defaultMaterialPreset("wood"), size: 128, metresPerTile: 1, ...overrides });
const dirt = (overrides: Partial<MaterialPreset> = {}): MaterialPreset => normalizeMaterialPreset({ ...defaultMaterialPreset("ground"), id: "ground.dirt.test", size: 128, metresPerTile: .5, params: { kind: "dirt" }, ...overrides });
const recipe = (layers: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ schema: PROCEDURAL_MATERIAL_RECIPE_SCHEMA, id: "test.recipe", base: wood(), layers, ...extra });
const constant = (value: number) => [{ source: "constant", value }];
const CHANNELS = ["baseColor", "normal", "roughness", "metallic", "height", "orm"] as const;
const hashes = (maps: Record<string, unknown>) => Object.fromEntries(CHANNELS.map((c) => [c, sha256Bytes(maps[c] as Uint8Array).slice(0, 16)]));

describe("material recipes", () => {
  test("every shipped recipe is valid and named after its file", async () => {
    const files = (await readdir(recipeDir)).filter((f) => f.endsWith(".json"));
    expect(files.length).toBeGreaterThanOrEqual(2);
    for (const file of files) expect(`${normalizeMaterialRecipe(await readRecipe(file)).id}.json`).toBe(file);
  });

  test("the worn crate replays to its pinned bytes, masks included", async () => {
    const r = normalizeMaterialRecipe(await readRecipe("wood.planks.crate.worn.json"));
    const a = composeMaterial(r), b = composeMaterial(normalizeMaterialRecipe(JSON.parse(JSON.stringify(r))));
    expect(hashes(a)).toEqual(hashes(b));
    expect(Object.keys(a.masks)).toEqual(["wear", "dirt", "moss"]);
    expect(sha256Bytes(a.baseColor).slice(0, 16)).toBe("6710460289028968");
    expect(Object.fromEntries(Object.entries(a.masks).map(([k, v]) => [k, sha256Bytes(v).slice(0, 16)]))).toEqual({
      wear: "39b331efc78e3cda", dirt: "629ce5cd84afcf3d", moss: "9f78f9f13c026b9b",
    });
    // Physical scale: the dirt (0.5 m) repeats twice and the moss (0.25 m) four times over the 1 m tile, at 512 texels per metre.
    expect(recipeScales(r).map((s) => [s.id, s.repeat, s.texelsPerMetre])).toEqual([["wear", undefined, undefined], ["dirt", 2, 512], ["moss", 4, 512]]);
  });

  // Half a tile further on, the composed material must be the plain one rolled by half a tile: no seam.
  test("a composed recipe and its masks are periodic over the tile", () => {
    const r = normalizeMaterialRecipe(recipe([
      { id: "wear", kind: "adjust", desaturate: .5, lighten: .3, flatten: .4, mask: [{ source: "cavity", radiusMetres: .03, range: [.3, .45], invert: true }, { source: "noise", op: "multiply", scaleMetres: .25, stretch: 4, range: [.3, .6] }] },
      { id: "dirt", kind: "material", preset: dirt(), normal: "detail", height: "add", mask: [{ source: "height", radiusMetres: .03, range: [.45, .56], invert: true }, { source: "cells", op: "max", scaleMetres: .2, range: [.8, .9] }] },
    ]));
    const s = r.base.size, half = s / 2;
    const plain = composeMaterial(r), shifted = composeMaterial(r, { offset: [half, half] });
    const images: [string, Uint8Array, Uint8Array][] = [...CHANNELS.map((c): [string, Uint8Array, Uint8Array] => [c, plain[c], shifted[c]]),
      ...Object.keys(plain.masks).map((k): [string, Uint8Array, Uint8Array] => [`mask.${k}`, plain.masks[k]!, shifted.masks[k]!])];
    for (const [name, a, b] of images) {
      let off = 0, worst = 0;
      for (let y = 0; y < s; y += 1) for (let x = 0; x < s; x += 1) for (let c = 0; c < 3; c += 1) {
        const d = Math.abs(b[(y * s + x) * 4 + c]! - a[(((y + half) % s) * s + (x + half) % s) * 4 + c]!);
        if (d) off += 1;
        worst = Math.max(worst, d);
      }
      expect({ name, worst: worst <= 1, rare: off < s * s * 3 * .002 }).toEqual({ name, worst: true, rare: true });
    }
  });

  test("a layer with an empty mask leaves every map byte for byte", () => {
    const base = generateMaterial(wood());
    for (const layer of [{ id: "a", kind: "adjust", lighten: 1, flatten: 1, mask: constant(1), opacity: 0 }, { id: "b", kind: "material", preset: dirt(), mask: constant(0) }]) {
      expect(hashes(composeMaterial(normalizeMaterialRecipe(recipe([layer]))))).toEqual(hashes(base));
    }
  });

  test("a full material layer replaces the base; channels keep their meaning", () => {
    const layer = dirt({ metresPerTile: 1 }), want = generateMaterial(layer);
    const got = composeMaterial(normalizeMaterialRecipe(recipe([{ id: "dirt", kind: "material", preset: layer, mask: constant(1) }])));
    for (const channel of ["baseColor", "roughness", "height", "orm"] as const) {
      let worst = 0;
      for (let i = 0; i < got[channel].length; i += 1) worst = Math.max(worst, Math.abs(got[channel][i]! - want[channel][i]!));
      expect({ channel, worst: worst <= 1 }).toEqual({ channel, worst: true });
    }
    for (let i = 0; i < got.normal.length; i += 4) {
      const x = got.normal[i]! / 127.5 - 1, y = got.normal[i + 1]! / 127.5 - 1, z = got.normal[i + 2]! / 127.5 - 1;
      expect(Math.abs(Math.hypot(x, y, z) - 1)).toBeLessThan(.02);
      expect(got.orm[i]).toBe(255);
      expect(got.orm[i + 1]).toBe(got.roughness[i]!);
    }
  });

  test("colour blends in linear light; a flat detail normal keeps the base's normal", () => {
    // Half black over white in linear light is linear 0.5, sRGB 188 — not the gamma-space 128.
    const white = wood({ params: { ...wood().params, colour: "#ffffff", contrast: 0, weathering: 0, knots: 0, gap: 0 } });
    const half = composeMaterial(normalizeMaterialRecipe(recipe([{ id: "dark", kind: "adjust", tint: "#000000", tintAmount: 1, mask: constant(.5) }], { base: white })));
    const plain = generateMaterial(white);
    const expected = (b: number) => Math.round(255 * (((((b / 255 + .055) / 1.055) ** 2.4) * .5) ** (1 / 2.4) * 1.055 - .055));
    expect(Math.abs(half.baseColor[0]! - expected(plain.baseColor[0]!))).toBeLessThanOrEqual(1);
    const flat = dirt({ metresPerTile: 1, params: { kind: "dirt", normalStrength: 0 } });
    const detailed = composeMaterial(normalizeMaterialRecipe(recipe([{ id: "flat", kind: "material", preset: flat, normal: "detail", colour: "mix", height: "keep", mask: constant(1) }])));
    const baseNormal = generateMaterial(wood()).normal;
    let worst = 0;
    for (let i = 0; i < baseNormal.length; i += 1) if (i % 4 !== 3) worst = Math.max(worst, Math.abs(detailed.normal[i]! - baseNormal[i]!));
    expect(worst).toBeLessThanOrEqual(1);
  });

  test("layers apply in order: a later layer's height mask sees the earlier layer", () => {
    const raise = { id: "raise", kind: "adjust", height: .5, mask: [{ source: "noise", scaleMetres: .25, range: [.5, .55] }] };
    const follow = { id: "follow", kind: "adjust", lighten: .5, mask: [{ source: "height", range: [.9, .95] }] };
    const a = composeMaterial(normalizeMaterialRecipe(recipe([raise, follow]))), b = composeMaterial(normalizeMaterialRecipe(recipe([follow, raise])));
    const mean = (m: Uint8Array) => m.reduce((s, v, i) => s + (i % 4 ? 0 : v), 0) / (m.length / 4);
    expect(mean(a.masks.follow!)).toBeGreaterThan(50);
    expect(mean(b.masks.follow!)).toBe(0);
  });
});

describe("saved mask guides (#140)", () => {
  const W = 4, H = 2;
  /** A 4×2 guide with one marked pixel at (1, 0). */
  const guideBytes = () => { const px = new Uint8Array(W * H * 4); for (let i = 0; i < W * H; i += 1) px[i * 4 + 3] = 255; px[4] = px[5] = px[6] = 255; return new Uint8Array(encodeRgba8Image({ width: W, height: H, pixels: px })); };
  const guided = (bytes: Uint8Array, declared: Partial<Record<string, unknown>> = {}) => normalizeMaterialRecipe(recipe(
    [{ id: "mark", kind: "adjust", lighten: 1, mask: [{ source: "guide", guide: "mark", range: [.5, .5] }] }],
    { guides: { mark: { kind: "mask", space: "material-tile", file: "guides/mark.rgba8.json", sha256: sha256Bytes(bytes), bytes: bytes.byteLength, width: W, height: H, filter: "nearest", ...declared } } },
  ));

  test("one marked pixel marks exactly its footprint of the tile, wrapping", () => {
    const bytes = guideBytes(), r = guided(bytes);
    const guides = loadMaterialRecipeGuides(r, (file) => (file === "guides/mark.rgba8.json" ? bytes : undefined));
    const mask = composeMaterial(r, { guides }).masks.mark!, s = r.base.size;
    for (let y = 0; y < s; y += 1) for (let x = 0; x < s; x += 1) {
      const inside = Math.floor((x + .5) / s * W) === 1 && Math.floor((y + .5) / s * H) === 0;
      if ((mask[(y * s + x) * 4] === 255) !== inside) throw new Error(`texel ${x},${y}: ${mask[(y * s + x) * 4]}`);
    }
  });

  test("guides fail closed: missing, tampered, wrong size or not grayscale, undeclared or unused", () => {
    const bytes = guideBytes(), r = guided(bytes);
    expect(() => loadMaterialRecipeGuides(r, () => undefined)).toThrow("missing");
    const tampered = bytes.slice(); tampered[tampered.length - 2] = 0x20;
    expect(() => loadMaterialRecipeGuides(r, () => tampered)).toThrow("does not match its declared sha256");
    expect(() => loadMaterialRecipeGuides(r, () => new Uint8Array([...bytes, 10]))).toThrow("bytes, not the declared");
    expect(() => loadMaterialRecipeGuides(guided(bytes, { width: 2, height: 4 }), () => bytes)).toThrow("2×4");
    const coloured = new Uint8Array(W * H * 4).fill(255); coloured[0] = 10;
    const colouredBytes = new Uint8Array(encodeRgba8Image({ width: W, height: H, pixels: coloured }));
    expect(() => loadMaterialRecipeGuides(guided(colouredBytes), () => colouredBytes)).toThrow("not opaque grayscale");
    expect(() => composeMaterial(r)).toThrow("not loaded");
    const wrong: Record<string, LoadedMaterialGuide> = { mark: { sha256: "0".repeat(64), width: W, height: H, values: new Uint8Array(W * H) } };
    expect(() => composeMaterial(r, { guides: wrong })).toThrow("does not match");
    expect(() => guided(bytes, { file: "../outside.json" })).toThrow("portable relative path");
    expect(() => guided(bytes, { space: "terrain-world-xz" })).toThrow("material-tile");
    expect(() => normalizeMaterialRecipe(recipe([{ id: "a", kind: "adjust", mask: [{ source: "guide", guide: "nothing" }] }]))).toThrow("declared guide");
    expect(() => normalizeMaterialRecipe(recipe([{ id: "a", kind: "adjust", mask: constant(1) }], { guides: r.guides }))).toThrow("no mask uses it");
  });

  test("the headless build reads guides beside the recipe, and a failed build keeps the last good output", async () => {
    const out = await mkdtemp(path.join(tmpdir(), "material-recipe-"));
    try {
      const raw = await readRecipe("wood.planks.crate.branded.json");
      const built = await buildPreset(raw, out, { generatorSha256: "g", layersSha256: "l", directory: recipeDir });
      const dir = path.join(out, "wood.planks.crate.branded");
      expect(existsSync(path.join(dir, "wood.planks.crate.branded.mask.brand.png"))).toBe(true);
      const provenance = JSON.parse(await readFile(path.join(dir, "provenance.json"), "utf8"));
      expect(provenance.recipe.id).toBe("wood.planks.crate.branded");
      expect(provenance.layers).toEqual({ version: 2, sourceSha256: "l" });
      expect(provenance.masks.brand.meanCoverage).toBeGreaterThan(0);
      expect(built.recipe?.id).toBe("wood.planks.crate.branded");
      const bad = structuredClone(raw); bad.guides.brand.sha256 = "0".repeat(64);
      await expect(buildPreset(bad, out, { generatorSha256: "g", layersSha256: "l", directory: recipeDir })).rejects.toThrow("sha256");
      expect(existsSync(path.join(dir, "provenance.json"))).toBe(true);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  });
});

describe("recipe validation fails closed", () => {
  const ok = (): MaterialRecipe => normalizeMaterialRecipe(recipe([{ id: "dirt", kind: "material", preset: dirt(), mask: [{ source: "noise", scaleMetres: .25, range: [.4, .6] }] }]));
  const layer = (patch: Record<string, unknown>) => ({ ...ok().layers[0], ...patch });
  const cases: [string, unknown, string][] = [
    ["not an object", [], "JSON object"],
    ["wrong schema", { ...recipe([]), schema: "procedural-material-recipe-v2" }, "schema must be"],
    ["unknown field", { ...recipe([]), extra: 1 }, "no field extra"],
    ["bad base", recipe([], { base: { ...wood(), seed: -1 } }), "base: seed"],
    ["too many layers", recipe(Array.from({ length: MAX_RECIPE_LAYERS + 1 }, (_, i) => ({ id: `l${i}`, kind: "adjust", mask: constant(1) }))), "at most 8"],
    ["duplicate ids", recipe([{ id: "a", kind: "adjust", mask: constant(1) }, { id: "a", kind: "adjust", mask: constant(1) }]), "used twice"],
    ["bad id", recipe([{ id: "A b", kind: "adjust", mask: constant(1) }]), "lowercase token"],
    ["unknown kind", recipe([{ id: "a", kind: "paint", mask: constant(1) }]), "kind is one of"],
    ["field of the other kind", recipe([layer({ lighten: 1 })]), "no field lighten"],
    ["no mask", recipe([{ id: "a", kind: "adjust", mask: [] }]), "1–6 terms"],
    ["unknown source", recipe([{ id: "a", kind: "adjust", mask: [{ source: "paint" }] }]), "source is one of"],
    ["field of another source", recipe([{ id: "a", kind: "adjust", mask: [{ source: "slope", scaleMetres: 1 }] }]), "no field scaleMetres"],
    ["inverted range", recipe([{ id: "a", kind: "adjust", mask: [{ source: "slope", range: [.6, .4] }] }]), "ends at or above"],
    ["NaN", recipe([{ id: "a", kind: "adjust", opacity: Number.NaN, mask: constant(1) }]), "opacity is a number"],
    ["out of range", recipe([{ id: "a", kind: "adjust", lighten: 2, mask: constant(1) }]), "lighten is a number"],
    ["scale above the tile", recipe([{ id: "a", kind: "adjust", mask: [{ source: "noise", scaleMetres: 2 }] }]), "at most the tile"],
    ["scale under two texels", recipe([{ id: "a", kind: "adjust", mask: [{ source: "noise", scaleMetres: .01 }] }]), "finer than two texels"],
    ["radius out of bounds", recipe([{ id: "a", kind: "adjust", mask: [{ source: "cavity", radiusMetres: .5 }] }]), "quarter tile"],
    ["layer tile not dividing the base", recipe([layer({ preset: dirt({ metresPerTile: .3 }) })]), "whole number of times"],
    ["layer tile larger than the base", recipe([layer({ preset: dirt({ metresPerTile: 2 }) })]), "whole number of times"],
    ["bad layer preset", recipe([layer({ preset: { ...dirt(), params: { kind: "lava" } } })]), "preset: Kind"],
    ["bad blend", recipe([layer({ normal: "overlay" })]), "normal is one of"],
    ["bad tint", recipe([{ id: "a", kind: "adjust", tint: "#FFF", mask: constant(1) }]), "lowercase #rrggbb"],
  ];
  for (const [name, raw, message] of cases) test(name, () => expect(() => normalizeMaterialRecipe(raw)).toThrow(message));
  test("a valid recipe is unchanged by normalizing it again", () => expect(normalizeMaterialRecipe(ok())).toEqual(ok()));
});
