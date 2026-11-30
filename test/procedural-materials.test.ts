import { describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { writeMaterialPlaygroundPage } from "../src/material-playground-page.ts";
import { sha256Bytes } from "../src/hash.ts";
import {
  MATERIAL_FAMILIES, MATERIAL_FAMILY_SPECS, PROCEDURAL_MATERIALS_VERSION, cosTurn, defaultMaterialPreset, generateMaterial, neutralShading,
  normalizeMaterialPreset, type MaterialFamily, type MaterialPreset,
} from "../src/procedural-materials.ts";
import { MATERIAL_REFERENCES } from "../src/procedural-material-references.ts";
import { encodePng } from "../scripts/build-procedural-material.ts";

const presetDir = path.join(import.meta.dir, "..", "examples", "procedural-materials", "presets");
const small = (family: MaterialFamily, pattern?: string): MaterialPreset => {
  const preset = defaultMaterialPreset(family);
  preset.size = 128;
  const spec = MATERIAL_FAMILY_SPECS[family];
  if (pattern && spec.pattern) preset.params[spec.pattern] = pattern;
  return normalizeMaterialPreset(preset);
};
const patterns = (family: MaterialFamily) => {
  const spec = MATERIAL_FAMILY_SPECS[family];
  const p = spec.params.find((x) => x.key === spec.pattern);
  return p?.kind === "choice" ? p.options : [undefined];
};

describe("procedural material presets", () => {
  test("every shipped preset is valid, named after its file and complete", async () => {
    const files = (await readdir(presetDir)).filter((f) => f.endsWith(".json"));
    expect(files.length).toBeGreaterThanOrEqual(MATERIAL_FAMILIES.length * 3);
    const families = new Set<string>();
    for (const file of files) {
      const raw = JSON.parse(await readFile(path.join(presetDir, file), "utf8"));
      const preset = normalizeMaterialPreset(raw);
      expect(`${preset.id}.json`).toBe(file);
      families.add(preset.family);
    }
    expect([...families].sort()).toEqual([...MATERIAL_FAMILIES].sort());
  });

  test("fails closed on unknown fields and values out of their range or step", () => {
    const base = defaultMaterialPreset("cloth");
    expect(() => normalizeMaterialPreset({ ...base, extra: 1 })).toThrow("unknown preset field extra");
    expect(() => normalizeMaterialPreset({ ...base, params: { ...base.params, threads: 98 } })).toThrow("steps of 4");
    expect(() => normalizeMaterialPreset({ ...base, params: { ...base.params, yarn: 1.2 } })).toThrow("Yarn width");
    expect(() => normalizeMaterialPreset({ ...base, params: { ...base.params, colour: "#ABCDEF" } })).toThrow("lowercase");
    expect(() => normalizeMaterialPreset({ ...base, params: { ...base.params, sheen: 1 } })).toThrow("no parameter sheen");
    expect(() => normalizeMaterialPreset({ ...base, size: 300 })).toThrow("size");
    expect(() => normalizeMaterialPreset({ ...base, seed: -1 })).toThrow("seed");
    // Omitted parameters take the family defaults.
    const { params: _params, ...rest } = base;
    expect(normalizeMaterialPreset(rest).params).toEqual(base.params);
  });
});

describe("procedural material generator", () => {
  test("cosTurn matches cos(2πt) closely", () => {
    for (let t = -2; t <= 2; t += .0137) expect(Math.abs(cosTurn(t) - Math.cos(2 * Math.PI * t))).toBeLessThan(1e-5);
  });

  // Pinned canonical base-colour hashes at 128² per family default. A change here changes released-preset pixels:
  // bump PROCEDURAL_MATERIALS_VERSION and re-pin.
  test("is deterministic and pinned to generator version 1", () => {
    expect(PROCEDURAL_MATERIALS_VERSION).toBe(1);
    const hashes = Object.fromEntries(MATERIAL_FAMILIES.map((family) => [family, sha256Bytes(generateMaterial(small(family)).baseColor).slice(0, 16)]));
    for (const family of MATERIAL_FAMILIES) expect(sha256Bytes(generateMaterial(small(family)).baseColor).slice(0, 16)).toBe(hashes[family]!);
    expect(hashes).toEqual({
      cloth: "79f35981b26e0047", leather: "31e27229659fac31", metal: "14951286ad6e62a1",
      wood: "618d2ff2e8ef54bf", stone: "e58d96354dff5816", ground: "ba5f5b4061bb5bf2",
    });
  });

  // Sampling the surface half a tile further on must give the same image rolled by half a tile: the surface is
  // periodic, so the tile has no seam. Domain warps can move a sample by an ulp, so a rare byte may differ by one.
  test("every pattern is periodic over the tile, in every channel", () => {
    for (const family of MATERIAL_FAMILIES) {
      for (const pattern of patterns(family)) {
        const preset = small(family, pattern), s = preset.size, half = s / 2;
        const plain = generateMaterial(preset), shifted = generateMaterial(preset, { offset: [half, half] });
        for (const channel of ["baseColor", "normal", "roughness", "metallic", "height"] as const) {
          let off = 0, worst = 0;
          for (let y = 0; y < s; y += 1) for (let x = 0; x < s; x += 1) for (let c = 0; c < 3; c += 1) {
            const d = Math.abs(shifted[channel][(y * s + x) * 4 + c]! - plain[channel][(((y + half) % s) * s + (x + half) % s) * 4 + c]!);
            if (d) off += 1;
            worst = Math.max(worst, d);
          }
          expect({ family, pattern, channel, worst: worst <= 1, rare: off < s * s * 3 * .001 }).toEqual({ family, pattern, channel, worst: true, rare: true });
        }
      }
    }
  });

  test("garment families also give the library's neutral shading; others do not", () => {
    for (const family of MATERIAL_FAMILIES) {
      const maps = generateMaterial(small(family));
      expect(maps.neutral !== undefined).toBe(Boolean(MATERIAL_FAMILY_SPECS[family].garmentFamily));
      if (!maps.neutral) continue;
      expect(maps.meanShade!).toBeGreaterThan(0);
      expect(maps.meanShade!).toBeLessThanOrEqual(1);
      for (let i = 0; i < maps.neutral.length; i += 4) expect(maps.neutral[i]).toBe(maps.neutral[i + 2]!);
    }
    // A uniform colour is all white once neutralised.
    const flat = new Uint8Array(16 * 4).fill(120);
    const { neutral, meanShade } = neutralShading(flat, 16);
    expect([...neutral.filter((_, i) => i % 4 === 0)]).toEqual(Array(16).fill(255));
    expect(meanShade).toBe(1);
  });

  test("normals are unit OpenGL tangent-space vectors and metal is metallic", () => {
    const maps = generateMaterial(small("metal"));
    for (let i = 0; i < maps.normal.length; i += 4) {
      const x = maps.normal[i]! / 127.5 - 1, y = maps.normal[i + 1]! / 127.5 - 1, z = maps.normal[i + 2]! / 127.5 - 1;
      expect(Math.abs(Math.hypot(x, y, z) - 1)).toBeLessThan(.02);
      expect(z).toBeGreaterThan(0);
    }
    expect(maps.metallic[0]).toBe(255);
    expect(generateMaterial(small("stone")).metallic.every((v, i) => i % 4 === 3 || v === 0)).toBe(true);
  });

  test("references name a family and a kit path", () => {
    for (const r of MATERIAL_REFERENCES) {
      expect(MATERIAL_FAMILIES).toContain(r.family);
      expect(r.kit).toMatch(/^(characters|scenery)\//);
    }
  });

  test("the playground page bundles with every shipped preset", async () => {
    const out = await mkdtemp(path.join(tmpdir(), "material-playground-"));
    try {
      await writeMaterialPlaygroundPage({ repositoryRoot: path.join(import.meta.dir, ".."), outDir: out });
      for (const file of ["index.html", "app.js", "worker.js", "basis/basis_transcoder.wasm"]) expect((await stat(path.join(out, file))).size).toBeGreaterThan(0);
      const presets = JSON.parse(await readFile(path.join(out, "presets.json"), "utf8"));
      expect(presets.length).toBe((await readdir(presetDir)).filter((f) => f.endsWith(".json")).length);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 60_000);

  test("PNG encoding is a valid opaque RGB PNG", () => {
    const png = encodePng(2, new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 255]), false);
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(png[25]).toBe(2);
  });
});
