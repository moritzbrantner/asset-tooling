// The village garden's kitchen gardens (docs/village-garden.md#kitchen-gardens, #1187): vegetable beds that worldgen
// stretches to a plot's bed, and crop rows that scatter on their soil and sway in the wind
// (adapters/blender/village_beds.py). Each piece and level is one external.blender.script@1 run; beds take a reduced
// level by the general rule, crops are walk-through card scatter (the kit standard's scatter exception).
import path from "node:path";
import type { Document } from "@gltf-transform/core";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { sha256Bytes } from "../src/hash.js";
import { buildKitPart, documentBounds, round, scatterLods, triangles } from "../src/kit-bundle.js";
import { KIT_LOD_POLICY } from "../src/kit-lod-policy.js";
import type { AssetRef } from "../src/operations.js";
import { importCatalogSources } from "./fitted-kit.ts";

type Json = Record<string, any>;

/** The recipe's pieces, in its order (`PIECES` in village_beds.py). */
export const BED_PIECES = ["bed.dug", "bed.raised", "crop.cabbage", "crop.leek", "crop.beans", "crop.herbs"] as const;
export type BedPiece = (typeof BED_PIECES)[number];
export const bedKey = (piece: string) => `village-garden.kit.${piece}`;
/** The recipe's own materials: the dug soil (tiling photograph) and the crops' cut-out atlas. */
export const BED_MATERIALS = ["village-garden-soil", "village-garden-crops"] as const;
/** Where a bed's full detail and its reduced level end; past the last, the reduced level stays (a bed is solid ground). */
export const BED_LOD_DISTANCES = [60, null] as const;
export const BED_SOURCES = { soil: "poly-haven.brown-mud-02-diff-2k-jpg" } as const;

/**
 * Store every `_WIND` attribute as normalized UNSIGNED_BYTE VEC4, the attribute's contract (render-engine
 * `WindWeights::Attribute`, docs/greyhaven-trees.md#wind), a quarter of the float VEC4 Blender exports. Values outside
 * 0..1 are clamped.
 */
export function packWind(document: Document) {
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const accessor = primitive.getAttribute("_WIND");
    if (!accessor || accessor.getComponentType() !== 5126) continue;
    const floats = accessor.getArray()!;
    const bytes = new Uint8Array(floats.length);
    for (let i = 0; i < floats.length; i += 1) bytes[i] = Math.max(0, Math.min(255, Math.round(floats[i]! * 255)));
    accessor.setArray(bytes).setNormalized(true);
  }
}

export async function buildVillageBeds(root: string, { log = () => {}, only = BED_PIECES, garden, common, wood }: {
  log?: (line: string) => void; only?: readonly BedPiece[];
  garden: { bytes: Uint8Array; sha256: string }; common: { bytes: Uint8Array; sha256: string }; wood: { bytes: Uint8Array; sha256: string };
}) {
  const recipe = await readBlenderRecipeSource("village_beds.py");
  const sources = await importCatalogSources(root, BED_SOURCES);
  const soil = sources.soil.bytes;
  const files = { "village_beds.py": recipe.bytes, "village_garden.py": garden.bytes, "kit_common.py": common.bytes, "wood.jpg": wood.bytes, "soil.jpg": soil };
  const inputs = {
    script: { path: "village_beds.py", sha256: recipe.sha256 }, garden: { path: "village_garden.py", sha256: garden.sha256 },
    common: { path: "kit_common.py", sha256: common.sha256 }, wood: { path: "wood.jpg", sha256: wood.sha256 }, soil: { path: "soil.jpg", sha256: sha256Bytes(soil) },
  };
  const tan = Math.tan((KIT_LOD_POLICY.referenceFovYDegrees / 2) * Math.PI / 180);
  const entries: Json[] = [];
  const parts: { key: string; variant: string; asset: AssetRef }[] = [];
  for (const piece of only) {
    const key = bedKey(piece);
    const levels: { variant: string; asset: AssetRef; document: Document; observations: Json }[] = [];
    for (const [level, variant] of (["default", "lod1"] as const).entries()) {
      log(`generate ${piece} ${variant}`);
      const part = await buildKitPart(root, {
        workspace: path.join(root, "pieces", `${piece}.${variant}`), files,
        spec: blenderScriptSpec({ assetId: key, blenderVersion: recipe.blenderVersion, output: `${variant}.glb`, inputs, arguments: { schemaVersion: 1, piece, level } }),
      });
      levels.push({ variant, asset: part.asset, document: part.document, observations: part.observations as Json });
    }
    const [lod0, lod1] = levels as [typeof levels[0], typeof levels[0]];
    if (triangles(lod1.document) * 2 > triangles(lod0.document)) throw new Error(`${key}: lod1 keeps more than half of full detail's ${triangles(lod0.document)} triangles`);
    const observations = lod0.observations;
    const bounds = documentBounds(lod0.document);
    const crop = piece.startsWith("crop.");
    const counts = levels.map((level) => ({ variant: level.variant, triangles: triangles(level.document) }));
    const radius = round(Math.hypot(...[0, 1, 2].map((k) => bounds.max[k]! - bounds.min[k]!)) / 2);
    entries.push({
      key, family: crop ? "crop" : "bed", role: piece.slice(piece.indexOf(".") + 1), placement: observations.placement,
      triangles: triangles(lod0.document), bounds,
      footprint: { width: round(bounds.max[0] - bounds.min[0]), depth: round(bounds.max[2] - bounds.min[2]), height: round(bounds.max[1]) },
      ...(observations.collisionProxies ? { collisionProxies: observations.collisionProxies } : { collision: "none" }),
      ...(observations.stretch ? { stretch: observations.stretch } : {}),
      ...(observations.soil ? { soil: observations.soil } : {}),
      ...(observations.row ? { row: observations.row } : {}),
      ...(observations.wind ? { wind: observations.wind } : {}),
      ...(crop ? scatterLods(bounds, counts) : {
        lods: {
          boundingSphere: { center: [0, 1, 2].map((k) => round((bounds.min[k]! + bounds.max[k]!) / 2)), radius },
          levels: counts.map((level, index) => {
            const distance = BED_LOD_DISTANCES[index];
            return { ...level, minScreenSize: distance ? Number((radius / (distance * tan)).toFixed(4)) : 0, referenceMaxDistance: distance ?? null };
          }),
        },
      }),
    });
    for (const level of levels) parts.push({ key, variant: level.variant, asset: level.asset });
  }
  return {
    entries, parts,
    sources: Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, { id: source.id, license: source.license, url: source.url }])),
    lineage: { script: "adapters/blender/village_beds.py", sha256: recipe.sha256, sources: Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, { id: source.id, license: source.license, asset: source.asset }])) },
  };
}
