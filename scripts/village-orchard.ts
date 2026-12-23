// The village garden's fruit trees (docs/village-garden.md#fruit-trees, #1187): apple, pear and plum, mature and young,
// grown with MTree through greyhaven_trees.py's grown form (adapters/blender/village_orchard.py). Each individual and
// level is one external.blender.script@1 run; the last level is an octahedral impostor (mesh.impostor.octahedral@1).
// The species are data: assets/recipes/village-orchard.json over the greyhaven-trees manifest's grown form.
import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { Document } from "@gltf-transform/core";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { sha256Bytes, sha256Text } from "../src/hash.js";
import { buildKitImpostor } from "../src/impostor.js";
import { buildKitPart, documentBounds, round, triangles } from "../src/kit-bundle.js";
import { KIT_LOD_POLICY } from "../src/kit-lod-policy.js";
import type { AssetRef } from "../src/operations.js";
import { buildParameters, recipePieceInput, resolveRecipePiece, validateRecipeManifest, type RecipeManifest } from "../src/recipe-manifest.js";
import { packVegetationStreams } from "../src/vegetation-streams.js";
import { pinnedWorldSource } from "../src/pinned-world-source.js";
import { TREE_FORMS, importTreeBarkSources, readTreesManifest } from "./build-greyhaven-trees.ts";
import { resolveAssetObject } from "../src/asset-store.js";
import { treeTrunkFit } from "./tree-trunk-fit.ts";

type Json = Record<string, any>;
const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
export const ORCHARD_PIECES = ["apple", "apple-young", "pear", "pear-young", "plum", "plum-young"] as const;
export type OrchardPiece = (typeof ORCHARD_PIECES)[number];
export const ORCHARD_MANIFEST = "assets/recipes/village-orchard.json";
export const ORCHARD_VARIANTS = ["default", "lod1", "lod2"] as const;
export const orchardKey = (piece: string, individual = 1) => `village-garden.kit.${piece}${individual === 1 ? "" : `-${individual}`}`;
/** Where LOD0 and lod1 end at the reference FOV (the kit standard's 60 and 180 m floors), and where lod2 hands over to the impostor. */
export const ORCHARD_LOD_DISTANCES = [60, 180] as const;
export const ORCHARD_IMPOSTOR_DISTANCE = 320;
export const ORCHARD_IMPOSTOR_MATERIAL = "Village_Garden_Impostor";
export const ORCHARD_MATERIALS = ["Village_Garden_Bark", "Village_Garden_Leaves"] as const;

/** The descriptor's top-level fields the orchard adds. */
export const ORCHARD_DESCRIPTOR_FIELDS = {
  wind: "Fruit trees: every vertex carries the custom attribute _WIND (VEC4, normalized UNSIGNED_BYTE): x the branch weight (0 on the trunk, 1 at the outermost tips), y the leaf flutter (1 on leaf and fruit cards, 0 else), z a phase in 0..1 (one per limb), w 0; all zero on the impostor. COLOR_0 keeps the tint (render-engine WindWeights::Attribute), as greyhaven-trees' trees.",
  crown: "A fruit tree carries `crown`, the axis-aligned ellipsoid round its full-detail cards: `center` and `radii` in metres in the piece's frame (render-engine#342).",
  individuals: "Every fruit tree ('kind', 'age') has individuals with their own silhouettes: individual 1 keeps the piece's key, the others are '<key>-<n>'. Mix them, turn and scale each placement.",
};

type OrchardFile = {
  recipe: string; base: string; version: number; label: string; description: string; individuals: number; leaves: string[];
  triangleBudget: Record<OrchardPiece, number>; pieces: Record<OrchardPiece, Json>;
};

/**
 * The orchard's manifest: the greyhaven-trees manifest's parameters, settings and forms with the orchard's pieces, its
 * leaf kinds among `grow.leaf`'s options, validated as a manifest of its own.
 */
export async function readOrchardManifest(): Promise<{ manifest: RecipeManifest; file: OrchardFile }> {
  const file: OrchardFile = JSON.parse(await readFile(path.join(ROOT, ORCHARD_MANIFEST), "utf8"));
  const base = structuredClone(await readTreesManifest()) as RecipeManifest & Json;
  if (file.base !== base.recipe) throw new Error(`${ORCHARD_MANIFEST}: base must be ${base.recipe}`);
  const leaf = base.parameters.find((parameter: Json) => parameter.key === "grow.leaf") as Json;
  leaf.options = [...new Set([...leaf.options, ...file.leaves])];
  const manifest = validateRecipeManifest({
    ...base, recipe: file.recipe, label: file.label, description: file.description, version: file.version,
    script: "adapters/blender/village_orchard.py", individuals: file.individuals, pieces: file.pieces,
  }, { recipe: file.recipe, version: file.version, forms: TREE_FORMS, pieces: ORCHARD_PIECES });
  for (const piece of ORCHARD_PIECES) if (manifest.pieces[piece]!.form !== "grown") throw new Error(`${ORCHARD_MANIFEST}: ${piece} must be grown`);
  return { manifest, file };
}

export async function buildVillageOrchard(root: string, { log = () => {}, only = ORCHARD_PIECES }: { log?: (line: string) => void; only?: readonly OrchardPiece[] }) {
  const { manifest, file } = await readOrchardManifest();
  const recipe = await readBlenderRecipeSource("village_orchard.py");
  const trees = await readBlenderRecipeSource("greyhaven_trees.py");
  const lod = await readBlenderRecipeSource("nature_lod.py");
  const worldSources = await readBlenderRecipeSource("world_sources.py");
  const wheel = await pinnedWorldSource("mtree.whl");
  const barks = await importTreeBarkSources(root);
  const bark = new Uint8Array(await resolveAssetObject(root, barks.bark));
  const barkNormal = new Uint8Array(await resolveAssetObject(root, barks.barkNormal));
  const mtree = { wheel: sha256Bytes(wheel), adapter: worldSources.sha256 };
  const shared = {
    "village_orchard.py": recipe.bytes, "greyhaven_trees.py": trees.bytes, "nature_lod.py": lod.bytes,
    "bark.png": bark, "bark-normal.png": barkNormal, "mtree.whl": wheel, "world_sources.py": worldSources.bytes,
  };
  const entries: Json[] = [];
  const parts: { key: string; variant: string; asset: AssetRef }[] = [];
  const observations: Record<string, Json> = {};
  const tan = Math.tan((KIT_LOD_POLICY.referenceFovYDegrees / 2) * Math.PI / 180);
  for (const piece of only) {
    const resolved = resolveRecipePiece(manifest, piece);
    const species = recipePieceInput(resolved);
    for (let individual = 1; individual <= manifest.individuals; individual += 1) {
      const key = orchardKey(piece, individual);
      const levels: { variant: string; asset: AssetRef; document: Document; observations: Json }[] = [];
      for (const [level, variant] of ORCHARD_VARIANTS.entries()) {
        log(`generate ${key} ${variant}`);
        const part = await buildKitPart(root, {
          workspace: path.join(root, "pieces", `${key}.${variant}`), files: { ...shared, "species.json": species },
          spec: blenderScriptSpec({
            assetId: key, blenderVersion: recipe.blenderVersion, output: `${variant}.glb`,
            arguments: { schemaVersion: 1, piece, level, triangleBudget: file.triangleBudget[piece], ...(individual === 1 ? {} : { individual }) },
            inputs: {
              script: { path: "village_orchard.py", sha256: recipe.sha256 }, trees: { path: "greyhaven_trees.py", sha256: trees.sha256 },
              lod: { path: "nature_lod.py", sha256: lod.sha256 }, bark: { path: "bark.png", sha256: sha256Bytes(bark) },
              barkNormal: { path: "bark-normal.png", sha256: sha256Bytes(barkNormal) }, species: { path: "species.json", sha256: sha256Bytes(species) },
              mtree: { path: "mtree.whl", sha256: mtree.wheel }, worldSources: { path: "world_sources.py", sha256: mtree.adapter },
            },
          }),
        });
        levels.push({ variant, asset: part.asset, document: part.document, observations: part.observations as Json });
        observations[`${key}#${variant}`] = Object.fromEntries(Object.entries(part.observations as Json).filter(([name]) => name !== "collisionMesh"));
      }
      const lod0 = levels[0]!;
      if (triangles(lod0.document) > file.triangleBudget[piece]) throw new Error(`${key}: ${triangles(lod0.document)} triangles at full detail, over its budget of ${file.triangleBudget[piece]}`);
      const impostor = await buildKitImpostor(root, {
        key, lod0: lod0.asset, baseline: levels.at(-1)!.asset, distance: ORCHARD_IMPOSTOR_DISTANCE, wind: true, log,
        parameters: { ...buildParameters(resolved, "impostor"), layout: "hemi-octahedral", material: ORCHARD_IMPOSTOR_MATERIAL },
      });
      levels.push({ variant: "impostor", asset: impostor.asset, document: impostor.document, observations: impostor.observations as Json });
      const bounds = documentBounds(lod0.document);
      const radius = round(Math.hypot(...[0, 1, 2].map((k) => bounds.max[k]! - bounds.min[k]!)) / 2);
      const distances = [...ORCHARD_LOD_DISTANCES, ORCHARD_IMPOSTOR_DISTANCE];
      const crown = lod0.observations.crown;
      entries.push({
        key, kind: resolved.params["grow.leaf"], age: piece.endsWith("-young") ? "young" : "mature", piece, individual,
        triangles: triangles(lod0.document), bounds,
        footprint: { width: round(bounds.max[0] - bounds.min[0]), depth: round(bounds.max[2] - bounds.min[2]), height: round(bounds.max[1]) },
        collisionMesh: lod0.observations.collisionMesh,
        growth: { generator: "MTree", ...mtree, seed: lod0.observations.seed },
        ...(crown && crown.center[1] - crown.radii[1] > 1.6 ? { trunk: treeTrunkFit(lod0.document) } : {}),
        ...(crown ? { crown } : {}),
        fruit: lod0.observations.fruit,
        impostor: impostor.descriptor,
        lods: {
          boundingSphere: { center: [0, 1, 2].map((k) => round((bounds.min[k]! + bounds.max[k]!) / 2)), radius },
          levels: levels.map((level, index) => {
            const distance = distances[index];
            return { variant: level.variant, triangles: triangles(level.document), minScreenSize: distance ? Number((radius / (distance * tan)).toFixed(4)) : 0, referenceMaxDistance: distance ?? null };
          }),
        },
      });
      for (const level of levels) parts.push({ key, variant: level.variant, asset: level.asset });
    }
  }
  return {
    entries, parts,
    prepare: (document: Document) => packVegetationStreams(document),
    sources: { bark: { id: "quaternius.stylized-nature-megakit-standard.bark-normaltree-png", license: "CC0-1.0" }, barkNormal: { id: "quaternius.stylized-nature-megakit-standard.bark-normaltree-normal-png", license: "CC0-1.0" } },
    lineage: {
      script: "adapters/blender/village_orchard.py", sha256: recipe.sha256, trees: { script: "adapters/blender/greyhaven_trees.py", sha256: trees.sha256 },
      lod: { script: "adapters/blender/nature_lod.py", sha256: lod.sha256 }, mtree,
      manifest: { path: ORCHARD_MANIFEST, canonicalSha256: sha256Text(canonicalJson(manifest as never)) },
      bark: barks, observations,
    },
  };
}
