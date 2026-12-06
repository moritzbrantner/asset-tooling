import { describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { writeMaterialPlaygroundPage } from "../src/material-playground-page.ts";
import { sha256Bytes } from "../src/hash.ts";
import {
  MATERIAL_CHANNELS, MATERIAL_FAMILIES, MATERIAL_FAMILY_SPECS, PROCEDURAL_MATERIALS_VERSION, RECESS_HOLE, ROOF_MISSING_SHARE, ROOF_UNIT_IDS, cosTurn, defaultMaterialPreset, generateMaterial, neutralShading,
  normalizeMaterialPreset, type MaterialFamily, type MaterialPreset,
} from "../src/procedural-materials.ts";
import { MATERIAL_REFERENCES } from "../src/procedural-material-references.ts";
import { MATERIAL_STYLE_REFERENCES, styleReferenceFile } from "../src/procedural-material-style-references.ts";
import { encodePng, loadPresetLibrary } from "../scripts/build-procedural-material.ts";
import { resolveMaterialPreset } from "../src/procedural-material-presets.ts";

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
    const library = await loadPresetLibrary();
    expect(files.length).toBeGreaterThanOrEqual(MATERIAL_FAMILIES.length * 3);
    const families = new Set<string>();
    for (const file of files) {
      const raw = JSON.parse(await readFile(path.join(presetDir, file), "utf8"));
      // A derived preset (#878) resolves against the shipped library.
      const preset = resolveMaterialPreset(raw, library).preset;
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
    expect(hashes).toEqual({
      cloth: "79f35981b26e0047", leather: "31e27229659fac31", metal: "14951286ad6e62a1",
      wood: "618d2ff2e8ef54bf", stone: "e58d96354dff5816", ground: "ba5f5b4061bb5bf2", roof: "94d67d5686d170e4",
    });
  });

  // Every shipped preset at its own size, as the build writes it (#873): the base colour, and one hash over every
  // channel it has. Literal pins: a change here changes released-preset pixels.
  test("every shipped preset is pinned at its shipped size, in every channel", async () => {
    const library = await loadPresetLibrary(), pins: Record<string, string> = {};
    for (const file of (await readdir(presetDir)).filter((f) => f.endsWith(".json")).sort()) {
      const preset = resolveMaterialPreset(JSON.parse(await readFile(path.join(presetDir, file), "utf8")), library).preset;
      const maps = generateMaterial(preset);
      const channels = MATERIAL_CHANNELS.flatMap((channel) => maps[channel] ? [`${channel}:${sha256Bytes(maps[channel])}\n`] : []).join("");
      pins[preset.id] = `${sha256Bytes(maps.baseColor).slice(0, 12)}/${sha256Bytes(new TextEncoder().encode(channels)).slice(0, 12)}`;
    }
    expect(pins).toEqual(PRESET_PINS);
  }, 120_000);

  // Sampling the surface half a tile further on must give the same image rolled by half a tile: the surface is
  // periodic, so the tile has no seam. Domain warps can move a sample by an ulp, so a rare byte may differ by one.
  const expectPeriodic = (family: MaterialFamily, pattern: string | undefined, preset: MaterialPreset) => {
    const s = preset.size, half = s / 2;
    const plain = generateMaterial(preset), shifted = generateMaterial(preset, { offset: [half, half] });
    for (const channel of ["baseColor", "normal", "roughness", "metallic", "height"] as const) {
      let off = 0, worst = 0;
      for (let y = 0; y < s; y += 1) for (let x = 0; x < s; x += 1) for (let c = 0; c < 3; c += 1) {
        const d = Math.abs(shifted[channel][(y * s + x) * 4 + c]! - plain[channel][(((y + half) % s) * s + (x + half) % s) * 4 + c]!);
        if (d) off += 1;
        worst = Math.max(worst, d);
      }
      expect({ family, pattern, size: s, channel, worst: worst <= 1, rare: off < s * s * 3 * .001 }).toEqual({ family, pattern, size: s, channel, worst: true, rare: true });
    }
  };
  test("every pattern is periodic over the tile, in every channel", () => {
    for (const family of MATERIAL_FAMILIES) for (const pattern of patterns(family)) expectPeriodic(family, pattern, small(family, pattern));
  });
  // The shipped presets are 512² and 1024², not 128² (#873): every family's default at 512², and ground's at its 1024².
  test("every family is periodic at its shipped sizes", () => {
    for (const family of MATERIAL_FAMILIES) {
      for (const size of family === "ground" ? [512, 1024] : [512]) {
        expectPeriodic(family, undefined, normalizeMaterialPreset({ ...defaultMaterialPreset(family), size }));
      }
    }
  }, 120_000);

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
      // Layered recipes (#877) ship beside the presets; one reads a saved guide, which only the CLI loads.
      const recipes = JSON.parse(await readFile(path.join(out, "recipes.json"), "utf8"));
      expect(recipes.map((r: { id: string }) => r.id)).toContain("wood.planks.crate.worn");
      expect(recipes.map((r: { id: string }) => r.id)).not.toContain("wood.planks.crate.branded");
      // Style references (#879) are the committed review JPEGs, copied as they are (not LFS pointers).
      for (const reference of MATERIAL_STYLE_REFERENCES) {
        const copied = await readFile(path.join(out, "style", styleReferenceFile(reference)));
        expect([...copied.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
        expect(copied.equals(await readFile(path.join(import.meta.dir, "..", reference.file)))).toBe(true);
      }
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

describe("roof family", () => {
  const load = async (id: string) => resolveMaterialPreset(JSON.parse(await readFile(path.join(presetDir, `${id}.json`), "utf8")), await loadPresetLibrary()).preset;
  const at128 = (preset: MaterialPreset, params: Record<string, number | string> = {}) => normalizeMaterialPreset({ ...preset, size: 128, params: { ...preset.params, ...params } });
  /** Per pixel the unit rank the wear mask's R channel carries. */
  const ranks = (mask: Uint8Array) => Array.from({ length: mask.length / 4 }, (_, i) => Math.floor(mask[i * 4]! / 255 * ROOF_UNIT_IDS));

  // The roof presets at full size, base colour and wear mask: a change here changes the pilot's pixels.
  test("shipped roof presets are pinned", async () => {
    const pins: Record<string, string> = {};
    for (const id of ["roof.shingle", "roof.shingle.worn", "roof.shingle.rich", "roof.shingle.rich.worn", "roof.slate"]) {
      const maps = generateMaterial(await load(id));
      pins[id] = `${sha256Bytes(maps.baseColor).slice(0, 12)}/${sha256Bytes(maps.wearMask!).slice(0, 12)}`;
    }
    expect(pins).toEqual(ROOF_PINS);
  });

  test("ports the Outpost conventions: 1 m tile, 4 courses, 0.11-0.22 m units", async () => {
    const preset = await load("roof.shingle");
    expect([preset.metresPerTile, preset.size, preset.params.courses, preset.params.widthMin, preset.params.widthMax, preset.params.gap]).toEqual([1, 512, 4, .11, .22, .012]);
    expect((await load("roof.slate")).params).toMatchObject({ pattern: "slate", widthMin: .2, widthMax: .3 });
  });

  test("the wear mask is periodic, and each unit carries one id of at most 64", async () => {
    for (const id of ["roof.shingle.rich", "roof.slate"]) {
      const preset = at128(await load(id)), s = preset.size, half = s / 2;
      const plain = generateMaterial(preset), shifted = generateMaterial(preset, { offset: [half, half] });
      let off = 0;
      for (let y = 0; y < s; y += 1) for (let x = 0; x < s; x += 1) for (let c = 0; c < 4; c += 1) {
        if (Math.abs(shifted.wearMask![(y * s + x) * 4 + c]! - plain.wearMask![(((y + half) % s) * s + (x + half) % s) * 4 + c]!) > 1) off += 1;
      }
      expect({ id, off }).toEqual({ id, off: 0 });
      const r = ranks(plain.wearMask!);
      const ids = new Set(r);
      expect(Math.max(...ids)).toBeLessThan(ROOF_UNIT_IDS);
      // Ranks are 0 … count - 1 with none skipped, and a course of 1 m holds at least 1 / widest unit of them.
      expect([...ids].sort((a, b) => a - b)).toEqual([...Array(ids.size).keys()]);
      expect(ids.size).toBeGreaterThanOrEqual((preset.params.courses as number) * Math.floor(1 / (preset.params.widthMax as number)));
      // Within a course row, ids change only at joints: far fewer changes along a row than pixels.
      let changes = 0;
      for (let x = 1; x < s; x += 1) if (r[s * 10 + x] !== r[s * 10 + x - 1]) changes += 1;
      expect(changes).toBeLessThanOrEqual(Math.ceil(1 / (preset.params.widthMin as number)));
    }
  });

  test("missing units follow the id order: 7 % at full wear, more wear only adds", async () => {
    const preset = await load("roof.shingle");
    const missingRanks = (missing: number) => {
      const maps = generateMaterial(at128(preset, { missing }));
      // A missing unit is a recess at height 0 over much of it (a broken piece may stay); a present unit reaches 0 only at
      // stray joint pixels.
      const r = ranks(maps.wearMask!), pixels = new Map<number, number>(), flat = new Map<number, number>();
      for (let i = 0; i < r.length; i += 1) {
        pixels.set(r[i]!, (pixels.get(r[i]!) ?? 0) + 1);
        if (maps.height[i * 4] === 0) flat.set(r[i]!, (flat.get(r[i]!) ?? 0) + 1);
      }
      const out = new Set([...flat].filter(([rank, n]) => n > .1 * pixels.get(rank)!).map(([rank]) => rank));
      return { out, count: pixels.size };
    };
    const full = missingRanks(1), half = missingRanks(.5), none = missingRanks(0);
    expect(none.out.size).toBe(0);
    expect(full.out.size).toBe(Math.ceil(full.count * ROOF_MISSING_SHARE));
    expect([...full.out].sort((a, b) => a - b)).toEqual([...Array(full.out.size).keys()]);
    for (const rank of half.out) expect(full.out.has(rank)).toBe(true);
    // Wear data does not depend on what is baked.
    expect(sha256Bytes(generateMaterial(at128(preset, { missing: 1, moss: 1, grime: 1 })).wearMask!)).toBe(sha256Bytes(generateMaterial(at128(preset)).wearMask!));
  });

  test("the wear mask's A channel shapes each unit's recess, and baked missing units follow it", async () => {
    const preset = await load("roof.shingle");
    const maps = generateMaterial(at128(preset, { missing: 1 }));
    const r = ranks(maps.wearMask!), hole = Math.ceil(RECESS_HOLE * 255) - 1, holes = new Set<number>(), gone = new Set<number>();
    let flatOutside = 0;
    for (let i = 0; i < r.length; i += 1) {
      const a = maps.wearMask![i * 4 + 3]!;
      if (a >= hole) holes.add(r[i]!);
      if (maps.height[i * 4] === 0 && maps.baseColor[i * 4]! < 90) { gone.add(r[i]!); if (a < hole) flatOutside += 1; }
    }
    // Every unit has a recess a shader can drop, and the baked holes lie inside the recesses of the missing units only.
    expect(holes.size).toBe(new Set(r).size);
    expect([...gone].sort((a, b) => a - b)).toEqual([...Array(Math.ceil(new Set(r).size * ROOF_MISSING_SHARE)).keys()]);
    expect(flatOutside).toBe(0);
  });

  test("other families have no wear mask; roof presets fail closed on unit counts", () => {
    expect(generateMaterial(small("stone")).wearMask).toBeUndefined();
    const base = defaultMaterialPreset("roof");
    expect(() => normalizeMaterialPreset({ ...base, params: { ...base.params, widthMin: .3, widthMax: .2 } })).toThrow("Widest unit");
    expect(() => normalizeMaterialPreset({ ...base, params: { ...base.params, courses: 8, widthMin: .1 } })).toThrow("at most 64 units");
    expect(normalizeMaterialPreset({ ...base, params: { ...base.params, courses: 8, widthMin: .13 } }).params.courses).toBe(8);
  });
});

const ROOF_PINS: Record<string, string> = {
  "roof.shingle": "6fc67b05db2b/dc27c5cea9d7",
  "roof.shingle.rich": "d06bccac2f5a/dc27c5cea9d7",
  "roof.shingle.rich.worn": "f99ce6b655a6/dc27c5cea9d7",
  "roof.shingle.worn": "2add14183688/dc27c5cea9d7",
  "roof.slate": "e523e21e7dc5/c5b1c7fc6006",
};

/** Every shipped preset at its shipped size: base colour / every channel (#873). */
const PRESET_PINS: Record<string, string> = {
  "cloth.canvas": "de0cb168cdd4/2c118565ecf0",
  "cloth.linen.coarse": "a3688b3a929b/a8ad415ffc04",
  "cloth.linen": "59dea24e515d/1177d24041ef",
  "cloth.wool": "cd1f67395185/1b1fb2900e0d",
  "cloth.wool.worn": "1b38daf66d29/a847593924b6",
  "ground.dirt": "6579a849d5c8/ae63d163749e",
  "ground.grass.dry": "36abb1045bc8/e1f77b3595da",
  "ground.grass": "3c5f4a3f56b4/1882def9c5e2",
  "ground.gravel": "3eaaa2463475/b3ca47fe8e09",
  "ground.mud": "04d30f026167/1f6fc4bd5e45",
  "ground.sand": "547d941218dc/7cb2d832872f",
  "leather.pebbled": "6ccf5934b522/e2f005632d8c",
  "leather.smooth": "fff19a709305/69a15b5aa77e",
  "leather.worn": "8863fbd34aa4/229f99049574",
  "metal.brass.cast": "ad794bf66f1a/7a96d3b3f5bb",
  "metal.iron.hammered": "55c912548537/eef208d7a9d2",
  "metal.iron.rusted": "6884b300995a/b50e31bbd2a9",
  "metal.steel.brushed": "e838301dfbb8/c46077950557",
  "roof.shingle": "6fc67b05db2b/0ca5da202c4a",
  "roof.shingle.rich": "d06bccac2f5a/e456e75300d7",
  "roof.shingle.rich.worn": "f99ce6b655a6/5e89238f0885",
  "roof.shingle.worn": "2add14183688/defcdb13d562",
  "roof.slate": "e523e21e7dc5/fff2e819da2b",
  "stone.cobble": "4409b0a57db8/c64b842c8702",
  "stone.cobble.mossy": "b3d05b723e96/5bd25777d581",
  "stone.rock.fit.rock-face-03.bounded": "864b742ab600/5f3a06e1325c",
  "stone.rock.fit.rock-face-03": "da2f9dc8fbd8/2972ff9c01eb",
  "stone.rock": "0400dd304f3c/87faf8450f09",
  "stone.rock.manual.rock-face-03": "9a4fd4613369/0b9be789cf24",
  "stone.slate": "cf59fe4cd7c8/f518a2a0971d",
  "wood.bark.oak": "f63824b53264/db2996c36d4b",
  "wood.grain.timber": "c0a569e6a8ba/452e64110d1c",
  "wood.grain.walnut": "dc71636fb3c1/a1092c65d2ad",
  "wood.planks.crate": "04029abb51f3/7ef6e074b9b0",
  "wood.planks.oak": "fbc59c64a99e/d1cb1fde2775",
  "wood.planks.weathered": "d0202a2f9f3c/5c7fabe6997f",
};
