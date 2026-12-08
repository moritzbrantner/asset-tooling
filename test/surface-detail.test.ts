// Shared surface detail (#1007, docs/surface-detail.md): the eight generated detail normal maps (pinned, periodic, mean
// slope ≈ 0), the per-vertex moss masks, the texel-density measure behind uvScale and the kit descriptor fields. The
// KTX2 build of the release is in test/blender/surface-detail/ (it needs `ktx`).
import { describe, expect, test } from "bun:test";
import { Document } from "@gltf-transform/core";
import { sha256Bytes } from "../src/hash.ts";
import { normalMeanSlope } from "../src/material-sampling.ts";
import {
  DETAIL_MAPS, DETAIL_MAP_SIZE, DETAIL_MAP_TABLE, GREYHAVEN_MOSS, RUIN_MOSS_MASK, SURFACE_DETAIL_FIELDS_SCHEMA, SURFACE_DETAIL_RELEASE,
  detailHeightAt, generateDetailMap, kitSurfaceDetail, metresPerUv, mossCoverage, vertexMaskValue, writeVertexMasks, type KitSurfaceDetailSpec,
} from "../src/surface-detail.ts";
import { SURFACE_DETAIL_TAR, mapRow } from "../scripts/build-surface-detail.ts";
import { KIT_BUDGETS } from "../scripts/report-kit-costs.ts";
import { ROLLING_RELEASES } from "../scripts/publish-release.ts";
import { MONUMENT_KIT, MONUMENT_MATERIALS } from "../scripts/build-monuments.ts";
import { SHRINE_MASONRY_KIT, SHRINE_SURFACE_DETAIL } from "../scripts/build-shrine-kit.ts";

/**
 * The first 16 hex digits of each map's canonical RGBA8 normal at 512 px. A change here changes the released pixels:
 * bump SURFACE_DETAIL_VERSION, re-pin and say so in the PR.
 */
const PINNED_512: Record<(typeof DETAIL_MAPS)[number], string> = {
  "stone-coursed": "6eaa66fa595d4608",
  "stone-rough": "252fe9f14faf9aea",
  "bark-broadleaf": "ca6f5eb0992a29bf",
  "bark-conifer": "8279b188bafd4b91",
  "ground-soil-litter": "1fb51ea32afdd0a6",
  "ground-gravel": "120450539bf54330",
  plaster: "04c4fc8562c8a9d7",
  "wood-planks": "ff4b588e4785013d",
};

/** A vertical quad `width` × `height` metres in the XY plane, UVs 0..1, with `material`, and optionally a VEC3 COLOR_0. */
function quad(document: Document, material: string, width: number, height: number, colour3 = false) {
  const buffer = document.getRoot().listBuffers()[0] ?? document.createBuffer();
  const accessor = (type: "VEC2" | "VEC3" | "SCALAR", array: Float32Array | Uint16Array) => document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const primitive = document.createPrimitive()
    .setAttribute("POSITION", accessor("VEC3", new Float32Array([0, 0, 0, width, 0, 0, width, height, 0, 0, height, 0])))
    .setAttribute("TEXCOORD_0", accessor("VEC2", new Float32Array([0, 1, 1, 1, 1, 0, 0, 0])))
    .setIndices(accessor("SCALAR", new Uint16Array([0, 1, 2, 0, 2, 3])))
    .setMaterial(document.createMaterial(material));
  if (colour3) primitive.setAttribute("COLOR_0", accessor("VEC3", new Float32Array([.5, .25, 1, .5, .25, 1, .5, .25, 1, .5, .25, 1])));
  document.createMesh().addPrimitive(primitive);
  return primitive;
}

const SPEC: KitSurfaceDetailSpec = { seed: "test", materials: { stone: { map: "stone-coursed", moss: { fields: GREYHAVEN_MOSS, mask: RUIN_MOSS_MASK } }, wood: { map: "wood-planks" } } };

describe("surface-detail maps", () => {
  test("ship eight classes, each with a tile size and a recommended strength", () => {
    expect([...DETAIL_MAPS]).toEqual(["stone-coursed", "stone-rough", "bark-broadleaf", "bark-conifer", "ground-soil-litter", "ground-gravel", "plaster", "wood-planks"]);
    for (const map of DETAIL_MAPS) {
      const row = DETAIL_MAP_TABLE[map];
      expect(row.tileMetres).toBeGreaterThan(0.2);
      expect(row.tileMetres).toBeLessThanOrEqual(1);
      expect(row.strength).toBeGreaterThan(0);
      expect(row.strength).toBeLessThanOrEqual(1);
    }
    expect(new Set(DETAIL_MAPS.map((map) => DETAIL_MAP_TABLE[map].seed)).size).toBe(DETAIL_MAPS.length);
    expect(DETAIL_MAP_SIZE).toBeLessThanOrEqual(1024);
  });

  test("are generated, not sourced: pinned bytes at 512 px, the same on a second run", () => {
    for (const map of DETAIL_MAPS) {
      const { normal, size } = generateDetailMap(map);
      expect(size).toBe(512);
      expect(sha256Bytes(normal).slice(0, 16)).toBe(PINNED_512[map]);
    }
    expect(sha256Bytes(generateDetailMap("plaster", 64).normal)).toBe(sha256Bytes(generateDetailMap("plaster", 64).normal));
  }, 30_000);

  test("tile: every height field is periodic over the unit square and its normal has no mean slope", () => {
    for (const map of DETAIL_MAPS) {
      for (const [u, v] of [[.013, .41], [.5, .999], [.77, .002]] as const) {
        expect(detailHeightAt(map, u + 1, v)).toBeCloseTo(detailHeightAt(map, u, v), 6);
        expect(detailHeightAt(map, u, v + 1)).toBeCloseTo(detailHeightAt(map, u, v), 6);
      }
      const row = mapRow(map, generateDetailMap(map, 128).normal);
      expect(normalMeanSlope(generateDetailMap(map, 128).normal).pass).toBe(true);
      expect(row.key).toBe(`surface-detail.${map}`);
    }
  }, 30_000);

  test("one rolling release with a budget, built by its own script", () => {
    const release = ROLLING_RELEASES.find((entry) => entry.name === SURFACE_DETAIL_RELEASE)!;
    expect(release.script).toBe("scripts/build-surface-detail.ts");
    expect(release.ktx).toBe(true);
    expect(release.blender ?? false).toBe(false);
    expect(KIT_BUDGETS[SURFACE_DETAIL_RELEASE]!.materials).toBe(DETAIL_MAPS.length);
    expect(SURFACE_DETAIL_TAR).toBe("surface-detail.tar");
  });
});

describe("surface-detail masks and fields", () => {
  test("measure metres per UV unit by area", () => {
    const document = new Document();
    quad(document, "stone", 2, 2);
    expect(metresPerUv(document).stone).toBeCloseTo(2, 9);
  });

  test("write a moss mask into COLOR_0's alpha of the masked material only, keeping its colour", () => {
    const document = new Document();
    const stone = quad(document, "stone", 3, 3, true);
    const wood = quad(document, "wood", 1, 1);
    expect(writeVertexMasks(document, SPEC)).toBe(4);
    const colour = stone.getAttribute("COLOR_0")!;
    expect(colour.getType()).toBe("VEC4");
    const at = (i: number) => colour.getElement(i, [0, 0, 0, 0]);
    expect(at(0)[0]).toBeCloseTo(.5, 2);
    expect(at(0)[2]).toBeCloseTo(1, 2);
    for (const i of [0, 1, 2, 3]) {
      expect(at(i)[3]).toBeGreaterThanOrEqual(0);
      expect(at(i)[3]).toBeLessThanOrEqual(1);
    }
    expect(wood.getAttribute("COLOR_0")).toBeNull();
    // Deterministic: a second document gives the same mask.
    const again = new Document();
    quad(again, "stone", 3, 3, true);
    writeVertexMasks(again, SPEC);
    const other = again.getRoot().listMeshes()[0]!.listPrimitives()[0]!.getAttribute("COLOR_0")!;
    for (const i of [0, 1, 2, 3]) expect(other.getElement(i, [0, 0, 0, 0])[3]).toBe(at(i)[3]!);
  });

  test("moss grows in clumps, never as a sheet: a large flat top is partly mossed, a short piece's top barely", () => {
    // A 4 m × 4 m horizontal top at y = 3, 0.1 m triangles, on a block `height` metres tall (the same noise for both).
    const top = (height: number) => {
      const document = new Document();
      const buffer = document.createBuffer();
      const n = 41, positions: number[] = [], indices: number[] = [];
      for (let z = 0; z < n; z += 1) for (let x = 0; x < n; x += 1) positions.push(x * .1, 3, z * .1);
      for (let z = 0; z + 1 < n; z += 1) for (let x = 0; x + 1 < n; x += 1) {
        const i = z * n + x;
        indices.push(i, i + n, i + 1, i + 1, i + n, i + n + 1);
      }
      positions.push(0, 3 - height, 0); // the block's foot, so the piece is `height` tall
      const accessor = (type: "VEC3" | "SCALAR", array: Float32Array | Uint16Array) => document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
      document.createMesh().addPrimitive(document.createPrimitive().setMaterial(document.createMaterial("stone"))
        .setAttribute("POSITION", accessor("VEC3", new Float32Array(positions))).setIndices(accessor("SCALAR", new Uint16Array(indices))));
      writeVertexMasks(document, SPEC);
      return mossCoverage(document, SPEC);
    };
    const tall = top(3), short = top(0.5);
    // An open top only takes faint clumps (the open term stays under half strength); creases and the foot take full moss.
    expect(tall.surface).toBeGreaterThan(0.01);
    expect(tall.tops).toBeLessThan(0.4);
    expect(short.surface).toBeLessThan(tall.surface);
    // A short piece's open face never passes half the moss, so it shows no full-strength clumps away from edges.
    expect(vertexMaskValue(RUIN_MOSS_MASK, [0.3, 0.5, 0.7], 0, { floor: 0, height: 0.5 }, 1)).toBeLessThanOrEqual(RUIN_MOSS_MASK.open * 0.5 + 1e-9);
    // Creases (edges, corners, joints) carry more than open faces.
    let open = 0, crease = 0;
    for (let i = 0; i < 400; i += 1) {
      const p = [i * 0.137, 1.5, i * 0.071];
      open += vertexMaskValue(RUIN_MOSS_MASK, p, 0, { floor: 0, height: 3 }, 7);
      crease += vertexMaskValue(RUIN_MOSS_MASK, p, 1, { floor: 0, height: 3 }, 7);
    }
    expect(crease).toBeGreaterThan(open * 2);
  });

  test("give each material its map, uvScale, strength and moss, and each entry its own uvScale", () => {
    const small = new Document(), large = new Document();
    quad(small, "stone", 1, 1);
    quad(large, "stone", 3, 3);
    quad(large, "wood", 0.8, 0.8);
    const { fields, entries } = kitSurfaceDetail(SPEC, { "kit.small": small, "kit.large": large });
    expect(fields.schema).toBe(SURFACE_DETAIL_FIELDS_SCHEMA);
    expect(fields.release).toBe(SURFACE_DETAIL_RELEASE);
    const stone = (fields.materials as any).stone;
    expect(stone.detailNormal).toMatchObject({ map: "stone-coursed", key: "surface-detail.stone-coursed", tileMetres: 0.6, strength: 0.7, fadeStart: 8, fadeEnd: 24 });
    expect(stone.moss.mask).toBe("vertexColor.a");
    expect((fields.materials as any).wood.moss).toBeUndefined();
    expect((fields.materials as any).wood.detailNormal.uvScale).toBeCloseTo(0.8 / 0.4, 2);
    expect(entries["kit.small"]).toEqual({ stone: { uvScale: Math.round((1 / 0.6) * 100) / 100 } });
    expect(entries["kit.large"]!.stone!.uvScale).toBeCloseTo(3 / 0.6, 2);
    // The kit-wide scale weights the entries by area: between the two, near the large one.
    expect(stone.detailNormal.uvScale).toBeGreaterThan(entries["kit.small"]!.stone!.uvScale);
    expect(stone.detailNormal.uvScale).toBeLessThan(entries["kit.large"]!.stone!.uvScale);
  });

  test("the ruins (monuments) and the shrine declare their stone's detail and moss", () => {
    expect(Object.keys(MONUMENT_KIT.surfaceDetail!.materials).sort()).toEqual([...MONUMENT_MATERIALS].sort());
    expect(SHRINE_MASONRY_KIT.surfaceDetail).toBe(SHRINE_SURFACE_DETAIL);
    expect(SHRINE_SURFACE_DETAIL.materials["shrine-rock"]!.moss).toBeUndefined();
    for (const spec of [MONUMENT_KIT.surfaceDetail!, SHRINE_SURFACE_DETAIL]) for (const detail of Object.values(spec.materials)) expect(DETAIL_MAPS).toContain(detail.map);
  });
});
