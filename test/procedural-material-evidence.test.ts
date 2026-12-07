// Texture validation and cost evidence (#880, src/procedural-material-evidence.ts): the shipped materials pass, every
// negative control is rejected, the report is deterministic, and the CLI writes it.
import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { sha256Bytes } from "../src/hash.ts";
import { MATERIAL_FAMILIES, defaultMaterialPreset, generateMaterial, normalizeMaterialPreset, type MaterialFamily } from "../src/procedural-materials.ts";
import { normalizeMaterialRecipe } from "../src/procedural-material-layers.ts";
import {
  PROCEDURAL_MATERIAL_EVIDENCE_SCHEMA, RENDER_ENGINE_MATERIAL_BENCH, consumerTextures, estimateResidency, materialEvidence, measureMaterial, mipChainBytes, mipSeams, mipSeamsPass,
  normalValidity, periodicity, seamSteps, type MaterialInput,
} from "../src/procedural-material-evidence.ts";
import { renderMaterialPlaygroundHtml } from "../src/material-playground-page.ts";
import { buildPreset } from "../scripts/build-procedural-material.ts";

const root = path.join(import.meta.dir, "..");
const examples = path.join(root, "examples", "procedural-materials");
const small = (family: MaterialFamily) => normalizeMaterialPreset({ ...defaultMaterialPreset(family), size: 128 });
const evidence = (input: MaterialInput) => materialEvidence(input, measureMaterial(input), { hash: sha256Bytes, environment: "test" });
const readJson = async (file: string) => JSON.parse(await readFile(file, "utf8"));
const ktx = Bun.which(process.env.ASSET_TOOLING_KTX ?? "ktx");

describe("material evidence", () => {
  test("every family's default passes, with every negative control rejected", async () => {
    for (const family of MATERIAL_FAMILIES) {
      const e = await evidence({ preset: small(family) });
      expect({
        family, pass: e.pass, replay: e.replay.identical, tiling: e.tiling.pass, normals: e.normals.pass, y: e.normals.yAxis.fromHeight, mips: e.mips.pass,
        meanSlope: e.meanSlope.pass, declaration: e.declaration.check.pass, source: e.declaration.source,
      }).toEqual({ family, pass: true, replay: true, tiling: true, normals: true, y: "positive", mips: true, meanSlope: true, declaration: true, source: "class defaults" });
      expect(e.selfSimilarity.tau).toBeGreaterThan(0);
      expect(e.controls.controls.map((c) => c.check)).toContain("mean slope");
      expect(e.controls.controls.map((c) => c.check)).toContain("declaration");
      expect(e.controls.controls.filter((c) => !c.rejected)).toEqual([]);
      expect(e.schema).toBe(PROCEDURAL_MATERIAL_EVIDENCE_SCHEMA);
      // Literal hashes: full SHA-256 of every channel's canonical RGBA8.
      expect(e.hashes.channels.baseColor).toBe(sha256Bytes(generateMaterial(small(family)).baseColor));
      expect(Object.values(e.hashes.channels).every((h) => /^[0-9a-f]{64}$/.test(h))).toBe(true);
    }
  }, 120_000);

  // The worn crate's digest is the same in Chromium (Material Studio's evidence panel, the Pages build); a change here
  // means the report or the generator changed.
  test("a shipped recipe gives a pinned, repeatable evidence digest; timings stay outside it", async () => {
    const recipe = normalizeMaterialRecipe(await readJson(path.join(examples, "recipes", "wood.planks.crate.worn.json")));
    const first = await evidence({ recipe }), second = await evidence({ recipe });
    expect(first.pass).toBe(true);
    expect(first.evidenceSha256).toBe(second.evidenceSha256);
    expect(first.evidenceSha256).toBe("c09375cc8dcb22f56e7416a1ee7809090dce22951cb5d63c2c63fa8701229e07");
    expect(Object.keys((first.hashes as { masks?: object }).masks ?? {})).toEqual(["wear", "dirt", "moss"]);
    expect(first.timings.coldMs).toBeGreaterThan(0);
    expect(first.timings.warmMs).toHaveLength(2);
    // Another seed is another material, and another digest.
    const reseeded = normalizeMaterialRecipe({ ...recipe, base: { ...recipe.base, seed: recipe.base.seed + 1 } });
    expect((await evidence({ recipe: reseeded })).evidenceSha256).not.toBe(first.evidenceSha256);
  }, 120_000);

  test("the checks reject what they claim to: seams, flipped or short normals, a wrong replay", () => {
    const preset = small("stone"), maps = generateMaterial(preset), s = maps.size;
    // A tile cut from a larger image: a horizontal ramp steps once at the wrap edge.
    const ramp = new Uint8Array(s * s * 4);
    for (let y = 0; y < s; y += 1) for (let x = 0; x < s; x += 1) ramp.set([x * 2, x * 2, x * 2, 255], (y * s + x) * 4);
    expect(seamSteps(ramp, s).u).toMatchObject({ seam: 254, pass: false });
    expect(seamSteps(ramp, s).v.pass).toBe(true);
    expect(mipSeamsPass(mipSeams(ramp, s))).toBe(false);
    expect(seamSteps(maps.baseColor, s).u.pass).toBe(true);
    // DirectX (−Y) normals: the green channel inverted.
    const flipped = maps.normal.slice();
    for (let i = 1; i < flipped.length; i += 4) flipped[i] = 255 - flipped[i]!;
    expect(normalValidity(flipped, maps.height, s)).toMatchObject({ pass: false, yAxis: { fromHeight: "negative" } });
    // A normal map whose relief is unrelated to the height (flat height) is inconclusive, not a failure.
    const flat = new Uint8Array(s * s * 4).fill(128);
    expect(normalValidity(maps.normal, flat, s)).toMatchObject({ pass: true, yAxis: { fromHeight: "inconclusive" } });
    // Facing into the surface.
    const inward = maps.normal.slice();
    inward[2] = 0;
    expect(normalValidity(inward, maps.height, s)).toMatchObject({ pass: false, nonPositiveZ: 1 });
    // Half-tile replay: the shifted generation passes, another seed's does not.
    expect(periodicity(maps.baseColor, generateMaterial(preset, { offset: [s / 2, s / 2] }).baseColor, s).pass).toBe(true);
    expect(periodicity(maps.baseColor, generateMaterial({ ...preset, seed: preset.seed + 1 }, { offset: [s / 2, s / 2] }).baseColor, s).pass).toBe(false);
  });

  test("residency is an estimate under stated formats, in whole blocks with full mip chains", () => {
    expect(mipChainBytes(512, 8)).toEqual({ bytes: 349552, levels: 10 });
    expect(mipChainBytes(4, 32, 1).bytes).toBe(4 * 4 * 4 + 2 * 2 * 4 + 4);
    // 2² and 1² levels still take a whole 4×4 block each.
    expect(mipChainBytes(4, 8).bytes).toBe(16 * 3);
    // The crate pilot's slats (colour, normal, ORM at 512²): 1.0 MiB, as the kit cost report estimates it.
    const crate = estimateResidency(consumerTextures(normalizeMaterialPreset({ ...defaultMaterialPreset("wood"), size: 512 })));
    expect(crate).toMatchObject({ basis: "estimated", totalBytes: 3 * 349552, lowerBoundBytes: 2 * 174776 + 349552, uncompressedBytes: 3 * 1398100 });
    expect(crate.textures.map((t) => `${t.channel}:${t.encoding}:${t.assumedFormat}`)).toEqual([
      "baseColor:etc1s-srgb:BC7 / ASTC 4×4 / ETC2 RGBA8 (sRGB)", "normal:uastc:BC7 / ASTC 4×4", "orm:etc1s-linear:BC7 / ASTC 4×4 / ETC2 RGBA8"]);
    // Terrain ships its normal and ORM at half size; garments only neutral shading and the normal.
    expect(consumerTextures(normalizeMaterialPreset({ ...defaultMaterialPreset("ground"), size: 1024 })).map((t) => t.size)).toEqual([1024, 512, 512]);
    expect(consumerTextures(small("cloth")).map((t) => t.channel)).toEqual(["neutral", "normal"]);
  });

  test("resolution comparison loses detail monotonically and costs a quarter per halving", async () => {
    const e = await evidence({ preset: normalizeMaterialPreset({ ...defaultMaterialPreset("wood"), size: 512 }) });
    expect(e.resolutions.rows.map((r) => r.size)).toEqual([512, 256, 128]);
    const [full, half, quarter] = e.resolutions.rows;
    expect(full!.baseColorRmse).toBe(0);
    expect(half!.baseColorRmse).toBeGreaterThan(0);
    expect(quarter!.baseColorRmse).toBeGreaterThan(half!.baseColorRmse);
    expect(quarter!.normalRmse).toBeGreaterThan(half!.normalRmse);
    expect(full!.estimatedResidencyBytes).toBe(e.residency.totalBytes);
    expect(half!.estimatedResidencyBytes).toBeLessThan(full!.estimatedResidencyBytes / 3.9);
  }, 60_000);

  test("GPU timings are linked to render-engine, never claimed", async () => {
    const e = await evidence({ preset: small("cloth") });
    expect(e.gpu).toMatchObject({ basis: "not measured here", showcase: RENDER_ENGINE_MATERIAL_BENCH.showcase, reports: RENDER_ENGINE_MATERIAL_BENCH.reports });
    expect(e.gpu.showcase).toEndWith("render-engine/issues/210");
    expect(renderMaterialPlaygroundHtml()).toContain('<details id="evidence">');
  }, 60_000);

  test("the CLI writes evidence.json beside the build and records it in the provenance", async () => {
    const out = await mkdtemp(path.join(tmpdir(), "material-evidence-cli-"));
    try {
      const raw = { ...(await readJson(path.join(examples, "presets", "cloth.wool.json"))), size: 128 };
      const built = await buildPreset(raw, out, { evidence: true, ktx2: Boolean(ktx), generatorSha256: "test" });
      const written = await readJson(path.join(out, "cloth.wool", "evidence.json"));
      const provenance = await readJson(path.join(out, "cloth.wool", "provenance.json"));
      expect(written.evidenceSha256).toBe(built.evidence!.evidenceSha256);
      expect(provenance.evidence).toEqual({ file: "evidence.json", evidenceSha256: written.evidenceSha256, pass: true });
      // The same input measured in-process gives the same digest: the CLI adds nothing to the deterministic part.
      expect(written.evidenceSha256).toBe((await evidence({ preset: normalizeMaterialPreset(raw) })).evidenceSha256);
      if (ktx) {
        // Measured KTX2 bytes and the encoder's own mip chain, outside the digest.
        expect(Object.keys(written.ktx2.files)).toEqual(["neutral", "normal"]);
        expect(written.ktx2.totalBytes).toBeGreaterThan(0);
        expect(written.ktx2.files.normal.mips.map((l: { size: number }) => l.size)).toEqual([128, 64, 32, 16, 8]);
        expect(written.ktx2.files.normal.mipSeamsPass).toBe(true);
      }
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }, 120_000);
});
