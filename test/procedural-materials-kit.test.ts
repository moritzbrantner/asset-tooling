// The procedural-materials kit (#866, docs/procedural-materials-kit.md): its fixed preset set, release file, swatch
// geometry, the pinned canonical maps it ships at 1024 px and its declared classes (#951). The full KTX2 build, its 2048 px pins, the bundle shape,
// the mip periodicity and the byte-identical rebuild are in test/blender/procedural-materials/ (they need `ktx`).
import { describe, expect, test } from "bun:test";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { sha256Bytes } from "../src/hash.ts";
import { MATERIAL_FAMILY_SPECS, PROCEDURAL_MATERIALS_VERSION, generateMaterial } from "../src/procedural-materials.ts";
import {
  KIT_GENERATOR, KIT_MAPS, KIT_PRESETS, KIT_SIZES, KIT_VARIANTS, PROCEDURAL_MATERIALS_RELEASE, SWATCH_TILES, kitDeclaration, kitKey, kitMaps, kitPreset, swatchGlb, variantMaps,
} from "../scripts/build-procedural-materials.ts";
import { KIT_BUDGETS } from "../scripts/report-kit-costs.ts";
import { ROLLING_RELEASES } from "../scripts/publish-release.ts";
import { checkMaterialDeclaration } from "../src/material-sampling.ts";

const root = path.resolve(import.meta.dir, "..");

/**
 * The first 16 hex digits of each shipped map's canonical RGBA8 SHA-256 at 1024 px. A change here changes the
 * released pixels: bump PROCEDURAL_MATERIALS_VERSION if a kernel changed, re-pin, and say so in the PR, since
 * render-engine pins the tar.
 */
const PINNED_1024: Record<(typeof KIT_PRESETS)[number], Record<keyof typeof KIT_MAPS, string>> = {
  "stone.rock": { baseColor: "20ade11fb120f6d8", normal: "755c13a390a553c4", orm: "96a8fdc3deb7b401" },
  "stone.cobble": { baseColor: "3ece5d58417bfb53", normal: "92adf9310678c277", orm: "839551e6c6370673" },
  "wood.bark.oak": { baseColor: "5105e4652423322f", normal: "d77b1d64cc74dda6", orm: "b09597257ca1d101" },
  "wood.planks.oak": { baseColor: "9c95158b50f984e8", normal: "7f8776b24d83937c", orm: "ff6947b42c13b50b" },
  "cloth.linen": { baseColor: "63b965e677628c7e", normal: "c7a9740dffd31fcf", orm: "0a443192cd3598f4" },
  "cloth.wool": { baseColor: "bfb566ff25a9a796", normal: "902d2aa94b5f9745", orm: "e1b4da79889b4b89" },
  "ground.grass": { baseColor: "9ea4bd5aff761b1a", normal: "d3316dd74b4c2af8", orm: "8f11ed660d156eb8" },
  "ground.dirt": { baseColor: "f43c6d8546216489", normal: "fbf4c1b4a085ddc4", orm: "92da347bb3ebeffe" },
  "ground.mud": { baseColor: "f9dff0209124094b", normal: "f86cbde0d6acd321", orm: "b1d0571ab9a414b9" },
  "ground.moss": { baseColor: "780d6f71251a0293", normal: "d058c82b75e4d062", orm: "10c464693910427c" },
  "ground.sand": { baseColor: "3d84c488903a3fb5", normal: "5c03dd10325cc241", orm: "2e8b17d753ff08eb" },
  "ground.sand.rippled": { baseColor: "fbe3b3b213c38f33", normal: "16147cd0c9e9ed03", orm: "f50956ea4218dc96" },
  "ground.snow": { baseColor: "65f9e03758eda5cf", normal: "7280d8eea7b4f23d", orm: "c4fb2a0fbcad7e64" },
};

describe("procedural-materials kit", () => {
  test("ships two stone, two wood, two cloth and seven ground presets in three texture-size variants", async () => {
    expect(KIT_PRESETS.map((id) => id.split(".")[0])).toEqual(["stone", "stone", "wood", "wood", "cloth", "cloth", ...Array(7).fill("ground")]);
    for (const id of KIT_PRESETS) {
      const preset = await kitPreset(id, 1024);
      expect(preset.id).toBe(id);
      expect(MATERIAL_FAMILY_SPECS[preset.family].id).toBe(id.split(".")[0]);
    }
    // `default` keeps #681's 1024 px UASTC cap on the normal; `2048-normal` is this kit's documented exception (#866).
    expect(KIT_VARIANTS).toEqual([
      { variant: "default", size: 2048, normalSize: 1024 }, { variant: "2048-normal", size: 2048, normalSize: 2048 }, { variant: "1024", size: 1024, normalSize: 1024 },
    ]);
    expect(KIT_SIZES).toEqual([1024, 2048]);
    expect(new Set(KIT_PRESETS.map(kitKey)).size).toBe(KIT_PRESETS.length);
  });

  test("names its generator by version, not by its source's hash, so an edit that moves no shipped pixel keeps the release (#874)", async () => {
    expect(KIT_GENERATOR).toEqual({ name: "asset-tooling/procedural-materials", version: PROCEDURAL_MATERIALS_VERSION });
    const builder = await readFile(path.join(root, "scripts", "build-procedural-materials.ts"), "utf8");
    expect(builder).not.toContain("sourceSha256");
    expect(builder).toContain("generator: KIT_GENERATOR");
  });

  test("is one rolling release with KTX2 and a budget of one material per preset", async () => {
    const data = JSON.parse(await readFile(path.join(root, "releases", `${PROCEDURAL_MATERIALS_RELEASE}.json`), "utf8"));
    expect(data.script).toBe("scripts/build-procedural-materials.ts");
    expect(data.ktx).toBe(true);
    expect(data.blender).toBeUndefined();
    expect(data.lfs).toBeUndefined();
    expect(ROLLING_RELEASES.some((release) => release.name === PROCEDURAL_MATERIALS_RELEASE)).toBe(true);
    expect(KIT_BUDGETS[PROCEDURAL_MATERIALS_RELEASE]!.materials).toBe(KIT_PRESETS.length);
  });

  test("its 1024 px maps are pinned and opaque, and each variant takes its normal from its normalSize", async () => {
    expect(PROCEDURAL_MATERIALS_VERSION).toBe(2);
    const hashes: Record<string, Record<string, string>> = {};
    for (const id of KIT_PRESETS) {
      const generated = generateMaterial(await kitPreset(id, 1024));
      const maps = kitMaps(generated);
      hashes[id] = Object.fromEntries((Object.keys(KIT_MAPS) as (keyof typeof KIT_MAPS)[]).map((map) => [map, sha256Bytes(maps[map].rgba).slice(0, 16)]));
      // #951: base-colour alpha carries height in 128..255 (greyhaven-terrain's encoding), spanning the whole range; RGB is the generator's.
      const alphas = new Set<number>();
      for (let i = 0; i < maps.baseColor.rgba.length; i += 4) {
        const a = maps.baseColor.rgba[i + 3]!;
        if (a < 128 || maps.baseColor.rgba[i] !== generated.baseColor[i]) throw new Error(`${id}: base colour texel ${i / 4}`);
        alphas.add(a);
      }
      expect([Math.min(...alphas), Math.max(...alphas)]).toEqual([128, 255]);
      // ORM: R is 1 (no occlusion baked), G roughness, B metallic; stone, wood, cloth and ground are dielectric.
      for (let i = 0; i < maps.orm.rgba.length; i += 4) if (maps.orm.rgba[i] !== 255 || maps.orm.rgba[i + 2] !== 0) throw new Error(`${id}: ORM texel ${i / 4}`);
      // Without the 2048 px generation, only the 1024 variant can be assembled.
      const bySize = new Map([[1024, generated]]);
      expect(variantMaps(bySize, KIT_VARIANTS[2]!).normal.rgba).toBe(generated.normal);
      expect(() => variantMaps(bySize, KIT_VARIANTS[0]!)).toThrow("variant default needs the preset generated at 2048 and 1024 px");
    }
    expect(hashes).toEqual(PINNED_1024);
  }, 240_000);

  test("declares each material's class and sampling (#951)", async () => {
    const declared: Record<string, unknown> = {};
    for (const id of KIT_PRESETS) {
      const declaration = kitDeclaration(await kitPreset(id, 1024));
      expect(checkMaterialDeclaration(declaration)).toEqual({ pass: true, problems: [] });
      declared[id] = `${declaration.class} ${declaration.sampling.stochastic} ${declaration.sampling.rotation} ${declaration.sampling.weight}`;
    }
    expect(declared).toEqual({
      "stone.rock": "stochastic hex free height", "stone.cobble": "structured none none height", "wood.bark.oak": "directional hex flip height",
      "wood.planks.oak": "structured none none height", "cloth.linen": "periodic-weave none none height", "cloth.wool": "periodic-weave none none height",
      "ground.grass": "stochastic hex free height", "ground.dirt": "stochastic hex free height", "ground.mud": "stochastic hex free height",
      "ground.moss": "stochastic hex free height", "ground.sand": "stochastic hex free height", "ground.sand.rippled": "directional hex flip height",
      "ground.snow": "stochastic hex free height",
    });
    // Structured materials carry the layout a cell sampler needs: 8 × 8 cobbles of 0.25 m, 4 rows of 2 m boards.
    expect(kitDeclaration(await kitPreset("stone.cobble", 1024)).layout).toEqual({ bond: "voronoi", elementsPerTile: [8, 8], elementMetres: [0.25, 0.25] });
    expect(kitDeclaration(await kitPreset("wood.planks.oak", 1024)).layout)
      .toEqual({ bond: "courses", rowAxis: "u", jointOffset: "random", elementsPerTile: [1, 4], elementMetres: [2, 0.5] });
  });

  test("a swatch is an opaque, tiling, upward-facing quad with tangents and vertex colours", async () => {
    const preset = await kitPreset("cloth.linen", 128);
    const maps = kitMaps(generateMaterial(preset));
    const document = await new NodeIO().readBinary(await swatchGlb(preset, maps));
    const [material] = document.getRoot().listMaterials();
    expect(material!.getName()).toBe("cloth.linen");
    expect(material!.getAlphaMode()).toBe("OPAQUE");
    expect(material!.getDoubleSided()).toBe(false);
    expect([material!.getMetallicFactor(), material!.getRoughnessFactor()]).toEqual([1, 1]);
    for (const info of [material!.getBaseColorTextureInfo(), material!.getNormalTextureInfo(), material!.getMetallicRoughnessTextureInfo()]) {
      expect([info!.getWrapS(), info!.getWrapT()]).toEqual([10497, 10497]);
    }
    const primitive = document.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
    for (const attribute of ["POSITION", "NORMAL", "TANGENT", "TEXCOORD_0", "COLOR_0"]) expect(primitive.getAttribute(attribute)).not.toBeNull();
    const position = primitive.getAttribute("POSITION")!, uv = primitive.getAttribute("TEXCOORD_0")!;
    const edge = SWATCH_TILES * preset.metresPerTile;
    expect(position.getMax([])).toEqual([edge / 2, 0, edge / 2]);
    expect(uv.getMax([])).toEqual([SWATCH_TILES, SWATCH_TILES]);
    // Counter-clockwise seen from +Y: the first triangle's face normal points up.
    const index = primitive.getIndices()!;
    const [a, b, c] = [0, 1, 2].map((k) => position.getElement(index.getScalar(k), []));
    const u = [b![0]! - a![0]!, b![1]! - a![1]!, b![2]! - a![2]!], v = [c![0]! - a![0]!, c![1]! - a![1]!, c![2]! - a![2]!];
    expect(u[2]! * v[0]! - u[0]! * v[2]!).toBeGreaterThan(0);
    // Tangent +X along +u and bitangent (N × T) = -Z towards -v: the OpenGL (+Y up the image) normal convention.
    expect(primitive.getAttribute("TANGENT")!.getElement(0, [])).toEqual([1, 0, 0, 1]);
  });
});
