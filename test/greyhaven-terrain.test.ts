import { describe, expect, test } from "bun:test";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { TERRAIN_LAYERS, TERRAIN_MAPS, linearMeanColor, parseTerrainRecipe, terrainDeclaration, terrainHeightAlpha, terrainSampling, terrainSourceId } from "../scripts/build-greyhaven-terrain.ts";
import { checkMaterialDeclaration } from "../src/material-sampling.ts";

const root = path.resolve(import.meta.dir, "..");

describe("greyhaven terrain", () => {
  test("every layer map is a pinned, CC0, LFS-stored catalog source", async () => {
    const sources: { id: string; license: { spdx: string }; tags: string[]; source: { upstreamId: string; sha256?: string } }[] =
      JSON.parse(await readFile(path.join(root, "catalog/sources.json"), "utf8")).sources;
    const storage: { sourceId: string }[] = JSON.parse(await readFile(path.join(root, "catalog/storage.json"), "utf8")).entries;
    for (const { polyHavenId } of TERRAIN_LAYERS) {
      for (const map of TERRAIN_MAPS) {
        const id = terrainSourceId(polyHavenId, map);
        const source = sources.find((item) => item.id === id);
        expect(source, id).toBeDefined();
        expect(source!.license.spdx).toBe("CC0-1.0");
        expect(source!.tags).toContain("greyhaven-terrain");
        expect(source!.source.upstreamId).toBe(polyHavenId);
        expect(source!.source.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(storage.some((entry) => entry.sourceId === id)).toBe(true);
      }
    }
  });

  test("height alpha spans 128..255 between the 1st and 99th percentile", () => {
    // Heights 0..199, one texel each: the 1st percentile is 1, the 99th is 197.
    const rgba = new Uint8Array(200 * 4);
    for (let index = 0; index < 200; index += 1) rgba[index * 4] = index;
    const { alpha, low, high } = terrainHeightAlpha(rgba);
    expect([low, high]).toEqual([1, 197]);
    expect(alpha[0]).toBe(128);
    expect(alpha[1]).toBe(128);
    expect(alpha[99]).toBe(Math.round(255 * (0.5 + 0.5 * (98 / 196))));
    expect(alpha[197]).toBe(255);
    expect(alpha[199]).toBe(255);
  });

  test("layer keys keep their order; new layers are appended (#1184)", () => {
    expect(TERRAIN_LAYERS.map(({ layer }) => layer)).toEqual(["grass", "forest", "path", "gravel", "rock", "mud", "sand", "cobble", "setts"]);
  });

  test("every layer declares a valid class and sampling, blended by its height alpha (#951)", () => {
    for (const entry of TERRAIN_LAYERS) {
      expect(checkMaterialDeclaration(terrainDeclaration(entry))).toEqual({ pass: true, problems: [] });
      const sampling = terrainSampling(entry);
      if (entry.class === "structured") expect(sampling).toMatchObject({ stochastic: "none", rotation: "none", weight: "height" });
      else expect(sampling).toMatchObject({ stochastic: "hex", rotation: "free", weight: "height", latticeScaleRepeats: 1 });
    }
  });

  test("the paved layers are structured with a layout; setts state the axis their courses run along (#1184)", () => {
    const declared = (layer: string) => terrainDeclaration(TERRAIN_LAYERS.find((entry) => entry.layer === layer)!);
    expect(declared("cobble")).toMatchObject({ class: "structured", layout: { bond: "voronoi" } });
    expect(declared("setts")).toMatchObject({ class: "structured", layout: { bond: "courses", rowAxis: "u", jointOffset: "random" } });
    for (const layer of ["cobble", "setts"]) {
      const entry = TERRAIN_LAYERS.find((candidate) => candidate.layer === layer)!;
      const { elementsPerTile, elementMetres } = declared(layer).layout!;
      // The counted elements fill one repeat at the scan's real size, within rounding.
      for (const axis of [0, 1]) expect(Math.abs(elementsPerTile[axis]! * elementMetres[axis]! - entry.tileMetres)).toBeLessThan(0.1);
    }
    expect(checkMaterialDeclaration({ ...declared("setts"), layout: undefined }).problems).toContain("a structured material needs a layout");
  });

  test("terrain recipe accepts only named layers and finite normal scales", () => {
    expect(parseTerrainRecipe({ layers: { forest: { normalScale: 0.35 }, gravel: { normalScale: 0 } } }))
      .toEqual({ forest: { normalScale: 0.35 }, gravel: { normalScale: 0 } });
    expect(() => parseTerrainRecipe({ layers: { lava: { normalScale: 0.8 } } })).toThrow("unknown terrain layer");
    for (const normalScale of [-0.1, 8.1, Infinity, "0.35"]) {
      expect(() => parseTerrainRecipe({ layers: { forest: { normalScale } } })).toThrow("normalScale");
    }
    expect(() => parseTerrainRecipe({ layers: { forest: { normalScale: 0.35, tileMetres: 5 } } })).toThrow("normalScale");
    expect(() => parseTerrainRecipe({ layers: [] })).toThrow("layers object");
  });

  test("mean colour averages in linear light", () => {
    const pixels = new Uint8Array([255, 0, 128, 255, 0, 0, 128, 255]);
    expect(linearMeanColor({ width: 2, height: 1, pixels })).toEqual([0.5, 0, 0.2159]);
  });
});
