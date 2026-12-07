// Material class and sampling declarations, height alpha, normal de-biasing and self-similarity τ (#951,
// src/material-sampling.ts, docs/material-sampling.md).
import { describe, expect, test } from "bun:test";
import { MATERIAL_FAMILIES, defaultMaterialPreset, generateMaterial, normalizeMaterialPreset } from "../src/procedural-materials.ts";
import {
  MEAN_SLOPE_TOLERANCE, checkMaterialDeclaration, classSampling, debiasNormalMap, heightAlpha, normalMeanSlope, presetDeclaration, selfSimilarity, tiltNormalMap,
  withHeightAlpha, type MaterialDeclaration,
} from "../src/material-sampling.ts";
import { BIASED_SLOPE } from "../src/procedural-material-evidence.ts";

const preset = (family: (typeof MATERIAL_FAMILIES)[number], params: Record<string, string | number> = {}, size = 128) => {
  const base = defaultMaterialPreset(family);
  return normalizeMaterialPreset({ ...base, size, params: { ...base.params, ...params } });
};

describe("material sampling", () => {
  test("every family has a valid default declaration, and the pattern picks the class", () => {
    for (const family of MATERIAL_FAMILIES) expect(checkMaterialDeclaration(presetDeclaration(preset(family), { heightAlpha: true })).pass).toBe(true);
    const cls = (family: (typeof MATERIAL_FAMILIES)[number], params: Record<string, string | number>) => presetDeclaration(preset(family, params), { heightAlpha: true }).class;
    expect(cls("stone", { pattern: "rock" })).toBe("stochastic");
    expect(cls("stone", { pattern: "cobble" })).toBe("structured");
    expect(cls("stone", { pattern: "slate" })).toBe("directional");
    expect(cls("wood", { pattern: "bark" })).toBe("directional");
    expect(cls("wood", { pattern: "planks" })).toBe("structured");
    expect(cls("ground", { kind: "sand", ripples: 0.5 })).toBe("directional");
    expect(cls("ground", { kind: "grass" })).toBe("stochastic");
    expect(cls("cloth", {})).toBe("periodic-weave");
    // An owner override replaces the class's defaults field by field.
    const overridden = presetDeclaration(preset("stone", { pattern: "rock" }), { heightAlpha: true, override: { sampling: { latticeScaleRepeats: 1.5 } } });
    expect(overridden.sampling).toEqual({ ...classSampling("stochastic", { heightAlpha: true }), latticeScaleRepeats: 1.5 });
  });

  test("a declaration missing its class, or breaking its class's rules, is rejected", () => {
    const good: MaterialDeclaration = { class: "stochastic", sampling: classSampling("stochastic", { heightAlpha: true }) };
    expect(checkMaterialDeclaration(good)).toEqual({ pass: true, problems: [] });
    const problems = (value: unknown, options?: { heightAlpha?: boolean }) => checkMaterialDeclaration(value, options).problems;
    expect(problems({ ...good, class: undefined })).toEqual(["class must be one of stochastic, directional, structured, periodic-weave"]);
    expect(problems(undefined)).toContain("sampling is missing");
    expect(problems({ ...good, class: "structured" })).toEqual(["a structured material must not hex-blend (sampling.stochastic none)", "a structured material needs a layout"]);
    expect(problems({ ...good, class: "directional" })).toEqual(["a directional material must not rotate freely (rotation flip or none)"]);
    expect(problems(good, { heightAlpha: false })).toEqual(["sampling.weight is height, but the base colour carries no height alpha"]);
    expect(problems({ ...good, sampling: { ...good.sampling, latticeScaleRepeats: 0, macroStrength: 2 } })).toEqual(["sampling.latticeScaleRepeats must be > 0", "sampling.macroStrength must be in 0..1"]);
  });

  test("height alpha spans 128..255 and keeps RGB", () => {
    const maps = generateMaterial(preset("stone", { pattern: "rock" }));
    const { pixels, low, high } = withHeightAlpha(maps.baseColor, maps.height);
    expect(low).toBeLessThan(high);
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] !== maps.baseColor[i] || pixels[i + 3]! < 128) throw new Error(`texel ${i / 4}`);
    }
    expect(heightAlpha(maps.height).alpha.reduce((a, b) => Math.max(a, b), 0)).toBe(255);
  });

  test("a biased normal fixture is rejected, and de-biasing brings it back within tolerance", () => {
    const clean = generateMaterial(preset("ground")).normal;
    expect(normalMeanSlope(clean).pass).toBe(true);
    const biased = tiltNormalMap(clean, BIASED_SLOPE);
    const measured = normalMeanSlope(biased);
    expect(measured.pass).toBe(false);
    expect(measured.magnitude).toBeGreaterThan(0.1);
    const fixed = debiasNormalMap(biased);
    expect(fixed.removedSlope[0]).toBeCloseTo(BIASED_SLOPE[0], 2);
    expect(fixed.removedSlope[1]).toBeCloseTo(BIASED_SLOPE[1], 2);
    expect(fixed.after.magnitude).toBeLessThanOrEqual(MEAN_SLOPE_TOLERANCE);
    // A clean map barely moves (renormalising 8-bit vectors), and alpha is kept.
    const again = debiasNormalMap(clean).pixels;
    let worst = 0;
    for (let i = 0; i < clean.length; i += 1) worst = Math.max(worst, Math.abs(again[i]! - clean[i]!));
    expect(worst).toBeLessThanOrEqual(2);
    for (let i = 3; i < clean.length; i += 4) if (again[i] !== clean[i]) throw new Error(`alpha at ${i}`);
  });

  test("τ is deterministic, near 1 for a tile that repeats inside itself and low for noise", () => {
    const size = 128;
    const noise = new Uint8Array(size * size * 4);
    let s = 12345;
    for (let i = 0; i < noise.length; i += 1) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; noise[i] = s >>> 24; }
    const repeated = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) repeated.set(noise.subarray(((y % 64) * size + (x % 64)) * 4, ((y % 64) * size + (x % 64)) * 4 + 4), (y * size + x) * 4);
    const a = selfSimilarity(noise, size), b = selfSimilarity(noise, size);
    expect(a).toEqual(b);
    expect(a.tau).toBeLessThan(0.3);
    expect(selfSimilarity(repeated, size).tau).toBeGreaterThan(0.99);
  }, 60_000);
});
