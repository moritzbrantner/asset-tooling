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
  test("is deterministic and pinned to generator version 2", () => {
    expect(PROCEDURAL_MATERIALS_VERSION).toBe(2);
    const hashes = Object.fromEntries(MATERIAL_FAMILIES.map((family) => [family, sha256Bytes(generateMaterial(small(family)).baseColor).slice(0, 16)]));
    expect(hashes).toEqual({
      cloth: "d537ab388461dedd", leather: "5cfa638b0229b9f2", metal: "a80ce0e91ba28645",
      wood: "0556af68df66e5f6", stone: "ec57eec5d5d6edca", ground: "65469cf6e247be34", roof: "d342548680fdb753",
      paper: "99c98a0cb43f71da",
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
  }, 300_000);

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
  }, 60_000);
  // The shipped presets are 512² and 1024², not 128² (#873): every family's default at 512², and ground's at its 1024².
  test("every family is periodic at its shipped sizes", () => {
    for (const family of MATERIAL_FAMILIES) {
      for (const size of family === "ground" ? [512, 1024] : [512]) {
        expectPeriodic(family, undefined, normalizeMaterialPreset({ ...defaultMaterialPreset(family), size }));
      }
    }
  }, 120_000);

  // #955: a turn samples the pattern at its texel's turned coordinates, so turn 1 is the plain pattern rotated a quarter
  // (texel (x, y) is the plain texel (y, s − 1 − x)); the normal follows from the turned height, and stays periodic.
  test("a turn rotates the pattern a quarter per step, and turned or tilled presets stay periodic", () => {
    const tilled = normalizeMaterialPreset({ ...small("ground", "tilled"), params: { ...small("ground", "tilled").params, ripples: .8, rippleCount: 6 } });
    const s = tilled.size, plain = generateMaterial(tilled);
    for (const turn of [1, 2, 3] as const) {
      const turned = generateMaterial({ ...tilled, turn });
      const source = (x: number, y: number) => (turn === 1 ? [y, s - 1 - x] : turn === 2 ? [s - 1 - x, s - 1 - y] : [s - 1 - y, x]);
      let differing = 0;
      for (let y = 0; y < s; y += 1) for (let x = 0; x < s; x += 1) {
        const [px, py] = source(x, y), a = (y * s + x) * 4, b = (py! * s + px!) * 4;
        for (const channel of ["baseColor", "height", "roughness"] as const) if (turned[channel][a] !== plain[channel][b]) differing += 1;
      }
      expect({ turn, differing }).toEqual({ turn, differing: 0 });
      expectPeriodic("ground", "tilled", { ...tilled, turn });
    }
    expectPeriodic("ground", "tilled", tilled);
    expect(() => normalizeMaterialPreset({ ...tilled, turn: 4 })).toThrow(/turn/);
    // No turn is no field, so a preset without one keeps its identity.
    expect("turn" in normalizeMaterialPreset({ ...tilled, turn: 0 })).toBe(false);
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
  }, 60_000);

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
  "roof.shingle": "bb3f58e70abf/84b5294d1442",
  "roof.shingle.rich": "c7ae6f0bbac4/84b5294d1442",
  "roof.shingle.rich.worn": "1f15db07a150/84b5294d1442",
  "roof.shingle.worn": "d528951fa49c/84b5294d1442",
  "roof.slate": "117865bf7e8f/057f3551b477",
};

/** Every shipped preset at its shipped size: base colour / every channel (#873). */
const PRESET_PINS: Record<string, string> = {
  "cloth.canvas": "b455cc09a6e9/c2f9db4bbb15",
  "cloth.linen.coarse": "db5d16ae25cb/6532c52a5111",
  "cloth.linen": "6039abae1c25/50ee1efa4775",
  "cloth.wool.worn": "aa88b886cf03/4ee96ae9506a",
  "cloth.wool": "1341e926c54d/0022dd057d1f",
  "ground.dirt": "ba85e24ad6a5/993b22f00003",
  "ground.grass.dense": "43360727a7c4/761f9ae3eb2a",
  "ground.grass.dry": "5248f829aa52/931f2094e903",
  "ground.grass.short": "c52927bf2837/4a9dd23fbea0",
  "ground.grass.windswept": "ace5c5637494/03ec038b65f4",
  "ground.grass": "25e9a4371550/9df4ad9acac7",
  "ground.gravel": "b96042c1904c/50fa9a42aa1c",
  "ground.moss": "1d0a8f4768fb/c6ea09ab2842",
  "ground.mud": "aaed8f72bba3/bac2af4d0158",
  "ground.sand.coarse": "ebd73234d06e/ace6b099a6b9",
  "ground.sand.fine": "c341f56dca73/e739d0642817",
  "ground.sand.rippled.fine": "2c7b1078ec55/69fbd1e51c49",
  "ground.sand.rippled": "48e622522ca9/289c0d0915d3",
  "ground.sand": "008c1d6520ab/885b0fb61957",
  "ground.snow": "6753b6bc6af0/9b501402f3c9",
  "ground.soil.coarse": "d06bb25b2816/cee0554dbd72",
  "ground.soil.fine": "96a9049fff7b/79ab373df501",
  "ground.soil.raked": "6ba7fbf8ea13/a6c16a4a172e",
  "ground.soil.tilled.crosswise": "126501c2473b/61f66ac59738",
  "ground.soil.tilled.deep": "47d1b664d619/7a0b37ee2369",
  "ground.soil.tilled.shallow": "981577d84d4e/dbb1d949edac",
  "leather.pebbled": "1f7c01e4e688/7a4b8039e6cf",
  "leather.smooth": "3954d9001607/498dd22a5ac6",
  "leather.worn": "705fc3689f8b/d6cc3d3d69d0",
  "metal.brass.cast": "2fbb6134fe08/608e29c91b35",
  "metal.iron.hammered": "edbd398fd0be/a99cfb7ef585",
  "metal.iron.rusted": "b40fdddd37c7/2018eb8f55dc",
  "metal.steel.brushed": "d9eca94222d2/73108fa6d94b",
  "paper.coarse": "b7cf1a2bc7b4/b83b241522b6",
  "paper.fibres": "3a4fad278dbe/834984ff8980",
  "paper.fine": "03555eaff46c/cb3ec7f85bee",
  "roof.shingle.rich.worn": "1f15db07a150/40adb9d3ee71",
  "roof.shingle.rich": "c7ae6f0bbac4/7c6bedd67bf1",
  "roof.shingle.worn": "d528951fa49c/e043ff773702",
  "roof.shingle": "bb3f58e70abf/2e7777422cee",
  "roof.slate": "117865bf7e8f/2add54b9f0bf",
  "stone.cobble.mossy": "0db04cb92a6e/f888fea6a519",
  "stone.cobble": "93a35608a2b4/75fa3e405868",
  "stone.rock.fit.rock-face-03.bounded": "7524f8ba9d50/e828322d4908",
  "stone.rock.fit.rock-face-03": "beb987280de4/2fd0806a972d",
  "stone.rock.grainy": "4b47af21be6e/cac5c31d177d",
  "stone.rock.manual.rock-face-03": "4b3197c0a9ca/f41aec4ec8a5",
  "stone.rock.smooth": "629a7f6b0090/8707d5d5cce1",
  "stone.rock": "45fcae4376be/6959b9fca760",
  "stone.slate.layered": "4f1bf354ff45/ef045efab76c",
  "stone.slate": "ec5cbdac9c5a/0bc473e8d04a",
  "wood.bark.deep": "f4082de5ac96/c4e4427d3eda",
  "wood.bark.fine": "94abe01f621c/eecab45d70e7",
  "wood.bark.oak": "208d2097de70/a13ee226b0fc",
  "wood.bark.ridged": "26ad76353f09/5eb1f7c4e617",
  "wood.grain.cross": "32fa056f9ac4/fe52425ea617",
  "wood.grain.long": "7a5d06327d87/4e4a4f988d30",
  "wood.grain.short": "35bb52713732/d6b1f56888c9",
  "wood.grain.timber": "c66df31f6f96/b4b1a61b9670",
  "wood.grain.walnut": "9d0b3e281bfa/cebb34664dda",
  "wood.planks.crate": "ec69c40c50dd/d74ca882a7bc",
  "wood.planks.oak": "cf5c58a33d8a/9a92a5b080ba",
  "wood.planks.weathered": "0b4f0a3a9863/45dbb0804bca",
};
