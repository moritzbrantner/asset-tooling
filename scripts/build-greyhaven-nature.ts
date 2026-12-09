// Dedicated game-resolution nature delivery for mmorpg#49 (asset-tooling#270).
// All input bytes come from the hydrated, verified catalog; this build never downloads.
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { NodeIO } from "@gltf-transform/core";
import { getBounds } from "@gltf-transform/functions";
import { GLTF_RESOURCES_BUNDLE_PROFILE, exportAssetBundle } from "../src/asset-bundle.js";
import { ASSET_BUNDLE_REF_FILE, readAssetBundleTar } from "../src/asset-bundle-pack.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { canonicalJson } from "../src/canonical.js";
import { createAssetCatalog } from "../src/catalog.js";
import { importAssetCatalogStorageSource } from "../src/catalog-storage.js";
import { executeGltfPlaceOperation } from "../src/gltf-place-operations.js";
import { executeGltfProductionImportOperation } from "../src/gltf-production-operations.js";
import { executeGltfTextureResizeOperation } from "../src/gltf-texture-resize-operations.js";
import type { AssetOperationResult, AssetRef } from "../src/operations.js";
import { blenderScriptSpec, type BlenderSpecInput } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { sha256Bytes } from "../src/hash.js";
import { runBlenderRecipe } from "../src/blender-recipe-run.js";
import { ktx2Assets, takeKitTextureMode } from "../src/kit-bundle.js";
import { checkLodChain, KIT_LOD_POLICY, lodChain } from "../src/kit-lod-policy.js";
import { measureLodSilhouettes } from "../src/kit-lod-silhouette.js";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const ARCHIVE = "quaternius.stylized-nature-megakit-standard";
export const NATURE_DESCRIPTOR_SCHEMA = "greyhaven-nature-descriptor-v1";
export const NATURE_DESCRIPTOR_ATTACHMENT = "nature-descriptor";
export const NATURE_TAR_NAME = "greyhaven.nature.tar";
/**
 * The broadleaf keeps CommonTree_1's trunk; adapters/blender/broadleaf_crown.py replaces its leaves with a clumped,
 * vertex-coloured leaf-card canopy over an opaque core (#446). The seed and card count are the reviewed defaults.
 */
export const BROADLEAF_CROWN = { schemaVersion: 1, seed: 446, cards: 1100 } as const;
/**
 * The conifer keeps Pine_1's trunk; adapters/blender/conifer_crown.py replaces its leaves with solid drooping tiers of
 * CC0 Poly Haven fir sprig cards over opaque skirts (#450, #454). The seed and card count are the reviewed defaults.
 */
export const CONIFER_CROWN = { schemaVersion: 1, seed: 454, cards: 2900 } as const;
/** Extra catalog sources a crown recipe reads, by recipe input name. */
const CONIFER_NEEDLES = { needles: "poly-haven.fir-tree-01-twig-diff-2k-jpg", needleAlpha: "poly-haven.fir-tree-01-twig-alpha-2k-jpg" } as const;
/**
 * The rocks are authored by adapters/blender/nature_rock.py (#451): a fractured, bedded and weathered sculpt whose CC0
 * Poly Haven rock and moss material is baked onto a game mesh of about ROCK_TRIANGLES triangles.
 */
export const ROCK_TRIANGLES = 2000;
const ROCK_TEXTURES = {
  rockColour: "poly-haven.rock-boulder-dry-diff-2k-jpg", rockHeight: "poly-haven.rock-boulder-dry-disp-2k-jpg",
  rockRoughness: "poly-haven.rock-boulder-dry-rough-2k-jpg", mossColour: "poly-haven.mossy-rock-diff-2k-jpg",
} as const;
/** Each rock's descriptor entry carries its convex-hull collision proxy under this field (consumed by mmorpg#577). */
export const NATURE_COLLISION_PROXY = "collisionProxy";
function rock(shape: "stratified" | "boulder" | "slab", seed: number, size: [number, number, number]) {
  return { schemaVersion: 1, shape, seed, size, triangles: ROCK_TRIANGLES };
}
/**
 * The bushes are authored by adapters/blender/nature_bush.py (#462): leaf-card clumps over a dark core, with the
 * broadleaf's leaf mask (the same Quaternius leaf cluster) and palette. Bushes are numerous, so each stays near
 * 600 triangles; the size is width x depth x height in metres, and the game scales each placement.
 */
export const BUSH_TRIANGLES = 700;
const BUSH_LEAVES = { leaves: "quaternius.stylized-nature-megakit-standard.leaves-normaltree-c-png" } as const;
function bush(shape: "round" | "spreading" | "upright", seed: number, size: [number, number, number], cards: number) {
  return { schemaVersion: 1, shape, seed, size, cards };
}
export const NATURE_MEMBERS = [
  { key: "greyhaven.nature.tree.broadleaf", family: "tree", shape: "broadleaf", source: "CommonTree_1", crown: BROADLEAF_CROWN },
  { key: "greyhaven.nature.tree.conifer", family: "tree", shape: "conifer", source: "Pine_1", crown: CONIFER_CROWN, crownInputs: CONIFER_NEEDLES },
  { key: "greyhaven.nature.rock.1", family: "rock", shape: "stratified", rock: rock("stratified", 4511, [3.2, 3.0, 2.2]) },
  { key: "greyhaven.nature.rock.2", family: "rock", shape: "boulder", rock: rock("boulder", 4512, [3.0, 2.5, 1.9]) },
  { key: "greyhaven.nature.rock.3", family: "rock", shape: "slab", rock: rock("slab", 4513, [3.4, 3.4, 2.3]) },
  { key: "greyhaven.nature.bush.1", family: "bush", shape: "round", bush: bush("round", 4621, [1.4, 1.3, 1.0], 230) },
  { key: "greyhaven.nature.bush.2", family: "bush", shape: "spreading", bush: bush("spreading", 4622, [1.7, 1.4, 0.85], 260) },
  { key: "greyhaven.nature.bush.3", family: "bush", shape: "upright", bush: bush("upright", 4623, [1.1, 1.0, 1.3], 210) },
] as const;
export type ConvexHullProxy = { shape: "convex-hull"; vertices: [number, number, number][]; triangles: [number, number, number][] };
export const NATURE_TEXTURE_POLICY = {
  maxEdgeBySlot: { baseColor: 1024, normal: 1024, metallicRoughness: 512, occlusion: 512, emissive: 1024 },
  default: 1024,
} as const;
const POLICY = { allowedValidatorWarnings: ["MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"] };
/**
 * Levels of detail (#449). LOD0 is the member itself (variant `default`); `lod1` and `lod2` are built from the placed
 * LOD0 by adapters/blender/nature_lod.py and keep its frame, so a consumer swaps them in place.
 */
export const NATURE_LOD_VARIANTS = ["lod1", "lod2"] as const;
/**
 * Where LOD0 and lod1 end per family, in metres at the reference FOV (#534). Each level's minScreenSize follows from the
 * member's own bounding sphere: fixed ratios would turn small members into hulls right by the camera.
 */
export const NATURE_LOD_DISTANCES = { tree: [90, 300], rock: [60, 180], bush: [60, 180] } as const;
/** Each descriptor entry carries its level-of-detail chain under this field. */
export const NATURE_LODS = "lods";
/** ... and its kit-lod-chain-v1 chain, every level with its tiers and silhouette, under this one (#960). */
export const NATURE_LOD_CHAIN = "lodChain";
export const NATURE_LOD_METRIC = "projected-bounding-sphere-height-fraction";
/** The vertical field of view (degrees) the descriptor's convenience switch distances are computed for. */
export const NATURE_LOD_REFERENCE_FOV_Y = 60;
const TREE_LOD1 = { method: "thin", seed: 449, keep: 0.32 } as const;
const TREE_LOD2 = { neighbours: 8, coreShare: 0.4 } as const;
/** nature_lod.py arguments for lod1 and lod2, by tree shape or by family for the rocks. */
export const NATURE_LOD_RECIPES = {
  broadleaf: [{ ...TREE_LOD1, grow: 0.9, barkRatio: 0.3 },
    { ...TREE_LOD2, method: "hull", inflate: 1, fit: 0.9, hullTriangles: 800, gain: 0.85, underside: 0.6, barkRatio: 0.08 }],
  conifer: [{ ...TREE_LOD1, grow: 0.85, barkRatio: 0.4 },
    { ...TREE_LOD2, method: "envelope", bands: 28, sectors: 12, fit: 0.5, gain: 0.62, underside: 0.5, barkRatio: 0.15 }],
  rock: [{ method: "decimate", ratio: 0.35 }, { method: "decimate", ratio: 0.1 }],
  // Bushes have no bark, so no barkRatio.
  bush: [{ method: "thin", seed: 449, keep: 0.3, grow: 0.7 },
    { method: "hull", inflate: 2.2, fit: 0.95, hullTriangles: 120, neighbours: 8, coreShare: 0.3, gain: 1.1, underside: 0.75 }],
} as const;
/**
 * The kit-lod-chain-v1 chain (#960, src/kit-lod-policy.ts): the descriptor's `lods` keep LOD0, lod1 and lod2 for
 * existing consumers; each entry's `lodChain` adds `lod3` for every member and an `impostor` for the trees and bushes.
 */
export const NATURE_CHAIN_VARIANTS = ["lod3", "impostor"] as const;
/** nature_lod.py arguments for lod3: coarser versions of each family's lod2. */
export const NATURE_LOD3_RECIPES = {
  broadleaf: { ...NATURE_LOD_RECIPES.broadleaf[1], hullTriangles: 260, barkRatio: 0.04 },
  conifer: { ...NATURE_LOD_RECIPES.conifer[1], bands: 16, sectors: 8, barkRatio: 0.06 },
  rock: { method: "decimate", ratio: 0.04 },
  bush: { ...NATURE_LOD_RECIPES.bush[1], hullTriangles: 48 },
} as const;
/**
 * The trees' leaf-card level between lod1 and the far shells (#999): nature_lod.py's `cards`, about 1,000 triangles of
 * fewer, larger cards (a subset of lod1's, by the same seed) over a reduced core. It is the chain's `lod2` for the
 * trees; the card-free shell stays variant `lod2` in the descriptor's `lods` for consumers that read those.
 */
export const NATURE_TREE_CARDS_VARIANT = "cards";
export const NATURE_TREE_CARDS_RECIPES = {
  broadleaf: { ...TREE_LOD1, method: "cards", keep: 0.25, grow: 0.9, coreTriangles: 200, barkRatio: 0.08 },
  conifer: { ...TREE_LOD1, method: "cards", keep: 0.11, grow: 0.8, coreTriangles: 250, barkRatio: 0.15 },
} as const;
/** adapters/blender/lod_impostor.py arguments: four crossed planes, a 2 x 2 atlas of `cell` px views. */
export const NATURE_IMPOSTORS = {
  tree: { planes: 4, cell: 256, samples: 16, dilate: 8, crown: 0.6, material: "Impostor" },
  bush: { planes: 4, cell: 128, samples: 16, dilate: 8, crown: 0.4, material: "Impostor" },
} as const;
/** Where each chain level ends, in metres at the reference FOV on the high tier; the last level has none. */
export const NATURE_CHAIN_DISTANCES = { tree: [90, 300, 450, 650], rock: [60, 180, 360], bush: [60, 180, 240, 320] } as const;
/** Rock levels halve LOD0's baked maps per level (512 px, 256 px, then 128 px); tree and bush levels share LOD0's images. */
function lodTexturePolicy(family: "tree" | "rock" | "bush", level: number) {
  if (family !== "rock") return NATURE_TEXTURE_POLICY;
  const scale = 2 ** (level + 1);
  return {
    maxEdgeBySlot: Object.fromEntries(Object.entries(NATURE_TEXTURE_POLICY.maxEdgeBySlot).map(([slot, edge]) => [slot, edge / scale])),
    default: NATURE_TEXTURE_POLICY.default / scale,
  };
}

type Source = { id: string; source?: { path?: string }; archiveMember?: { archive: string; path: string } };
type GltfResources = { buffers?: { uri: string }[]; images?: { uri: string }[] };
function single(result: AssetOperationResult): AssetRef {
  const ref = result.outputs.output;
  if (!ref || Array.isArray(ref)) throw new Error("asset operation returned no single output");
  return ref;
}

export async function buildGreyhavenNature(outDir: string, log: (message: string) => void = () => {}) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const providers = JSON.parse(await readFile(path.join(ROOT, "catalog/providers.json"), "utf8"));
  const sources = JSON.parse(await readFile(path.join(ROOT, "catalog/sources.json"), "utf8"));
  const storage = JSON.parse(await readFile(path.join(ROOT, "catalog/storage.json"), "utf8"));
  const catalog = createAssetCatalog({ providers: providers.providers, sources: sources.sources });
  const rawSources: Source[] = sources.sources;
  const member = async (basename: string) => {
    const matches = rawSources.filter((item) => item.archiveMember?.archive === ARCHIVE && path.posix.basename(item.archiveMember.path) === basename);
    if (matches.length !== 1) throw new Error(`nature resource '${basename}' must have exactly one catalog source`);
    return (await importAssetCatalogStorageSource({ catalog, storage, sourceId: matches[0]!.id, storageRoot: ROOT, objectStoreRoot: root })).asset as AssetRef;
  };
  const io = new NodeIO();
  const boundsOf = async (asset: AssetRef) => {
    const scene = (await io.readBinary(new Uint8Array(await resolveAssetObject(root, asset)))).getRoot().getDefaultScene();
    if (!scene) throw new Error(`${asset.sha256} has no default scene`);
    return getBounds(scene);
  };
  /** Triangles drawn by the shipped asset (every indexed or non-indexed triangle-list primitive). */
  const trianglesOf = async (asset: AssetRef) => {
    const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, asset)));
    return document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives())
      .reduce((sum, primitive) => sum + (primitive.getIndices() ?? primitive.getAttribute("POSITION")!).getCount() / 3, 0);
  };
  /** One external.blender.script@1 recipe run with the given catalog sources as named inputs (plus an optional source GLB). */
  const runRecipe = async (key: string, script: string, workspace: string, output: string, args: unknown, catalogInputs: Record<string, string>, source?: AssetRef) => {
    log(`${key}: external.blender.script@1 ${script}`);
    const recipe = await readBlenderRecipeSource(script);
    const files: Record<string, Uint8Array> = { [script]: recipe.bytes };
    const inputs: { script: BlenderSpecInput } & Record<string, BlenderSpecInput> = { script: { path: script, sha256: recipe.sha256 } };
    if (source) {
      files["source.glb"] = new Uint8Array(await resolveAssetObject(root, source));
      inputs.source = { path: "source.glb", sha256: sha256Bytes(files["source.glb"]) };
    }
    const extra: Record<string, AssetRef> = {};
    for (const [name, sourceId] of Object.entries(catalogInputs)) {
      const asset = (await importAssetCatalogStorageSource({ catalog, storage, sourceId, storageRoot: ROOT, objectStoreRoot: root })).asset as AssetRef;
      const bytes = new Uint8Array(await resolveAssetObject(root, asset));
      const declared = rawSources.find((item) => item.id === sourceId);
      const file = `${name}${path.posix.extname(declared?.source?.path ?? declared?.archiveMember?.path ?? "")}`;
      files[file] = bytes;
      inputs[name] = { path: file, sha256: sha256Bytes(bytes) };
      extra[name] = asset;
    }
    const { glb, observations } = await runBlenderRecipe(root, {
      workspace: path.join(root, workspace), files,
      spec: blenderScriptSpec({ assetId: key, inputs, blenderVersion: recipe.blenderVersion, arguments: args, output }),
    });
    // Normal maps ship without tangents, so the same validator allowance applies.
    const asset = single(await executeGltfProductionImportOperation(root, { inputs: { source: glb }, parameters: { policy: POLICY } }));
    return { asset, observations: observations as Record<string, unknown>, ...(Object.keys(extra).length ? { inputs: extra } : {}) };
  };
  const built = [];
  for (const entry of NATURE_MEMBERS) {
    log(`build, place and resize ${entry.key}`);
    let shaped: AssetRef;
    let provenance: Record<string, unknown>;
    let collisionProxy: ConvexHullProxy | undefined;
    if ("rock" in entry) {
      const authored = await runRecipe(entry.key, "nature_rock.py", `rock-${entry.shape}`, `${entry.shape}.glb`, entry.rock, ROCK_TEXTURES);
      shaped = authored.asset;
      const { collisionProxy: hull, ...observations } = authored.observations as { collisionProxy: ConvexHullProxy };
      collisionProxy = hull;
      provenance = { recipe: "adapters/blender/nature_rock.py", license: "CC0-1.0", authored: { ...authored, observations } };
    } else if ("bush" in entry) {
      const authored = await runRecipe(entry.key, "nature_bush.py", `bush-${entry.shape}`, `${entry.shape}.glb`, entry.bush, BUSH_LEAVES);
      shaped = authored.asset;
      provenance = { recipe: "adapters/blender/nature_bush.py", license: "CC0-1.0", authored };
    } else {
      const source = await member(`${entry.source}.gltf`);
      const gltf: GltfResources = JSON.parse((await resolveAssetObject(root, source)).toString("utf8"));
      const uris = [...(gltf.buffers ?? []), ...(gltf.images ?? [])].map((resource) => resource.uri);
      const resources = await Promise.all(uris.map((uri) => member(path.posix.basename(decodeURIComponent(uri)))));
      const imported = single(await executeGltfProductionImportOperation(root, {
        inputs: { source, resources }, parameters: { resourceUris: uris, policy: { ...POLICY, repairs: ["gltf-color-clamp-v1"] } },
      }));
      // broadleaf_crown.py (#446) or conifer_crown.py (#450), in a workspace named after the shape.
      const crown = await runRecipe(entry.key, `${entry.shape}_crown.py`, `${entry.shape}-crown`, `${entry.shape}.glb`, entry.crown,
        "crownInputs" in entry ? entry.crownInputs : {}, imported);
      shaped = crown.asset;
      provenance = { archive: ARCHIVE, member: `glTF/${entry.source}.gltf`, license: "CC0-1.0", source, resources, imported, crown };
    }
    const placed = single(await executeGltfPlaceOperation(root, {
      inputs: { source: shaped }, parameters: { parentName: entry.key, anchor: "footprint-base-center", policy: POLICY },
    }));
    const asset = single(await executeGltfTextureResizeOperation(root, {
      inputs: { source: placed }, parameters: { ...NATURE_TEXTURE_POLICY, policy: POLICY },
    }));
    const bounds = await boundsOf(asset);
    if (collisionProxy) {
      // The recipe grounds and centres the rock already; follow any residual placement shift exactly.
      const before = await boundsOf(shaped);
      const shift = [0, 1, 2].map((axis) => bounds.min[axis]! - before.min[axis]!);
      collisionProxy.vertices = collisionProxy.vertices.map((v) => v.map((value, axis) => Number((value + shift[axis]!).toFixed(4))) as [number, number, number]);
    }
    // #449: lod1 and lod2 from the placed, resized LOD0, in its frame.
    const recipes = NATURE_LOD_RECIPES[entry.family === "tree" ? entry.shape as "broadleaf" | "conifer" : entry.family];
    const lods = [];
    for (const [index, variant] of NATURE_LOD_VARIANTS.entries()) {
      const level = await runRecipe(entry.key, "nature_lod.py", `${entry.shape}-${variant}`, `${variant}.glb`, { schemaVersion: 1, ...recipes[index] }, {}, asset);
      const resized = single(await executeGltfTextureResizeOperation(root, {
        inputs: { source: level.asset }, parameters: { ...lodTexturePolicy(entry.family, index), policy: POLICY },
      }));
      lods.push({ variant, asset: resized, triangles: await trianglesOf(resized), provenance: { recipe: "adapters/blender/nature_lod.py", lod: level } });
    }
    // #960: lod3 from the same recipe, and an impostor for the vegetation, both from the placed, resized LOD0.
    const extra = [];
    // #999: the trees' leaf-card level takes the chain's lod2 place from the card-free shell.
    const chainLods = lods.map((lod, index) => ({ level: (["lod1", "lod2"] as const)[index]!, ...lod }));
    if (entry.family === "tree") {
      const variant = NATURE_TREE_CARDS_VARIANT;
      const cards = await runRecipe(entry.key, "nature_lod.py", `${entry.shape}-${variant}`, `${variant}.glb`,
        { schemaVersion: 1, ...NATURE_TREE_CARDS_RECIPES[entry.shape as "broadleaf" | "conifer"] }, {}, asset);
      const resized = single(await executeGltfTextureResizeOperation(root, {
        inputs: { source: cards.asset }, parameters: { ...lodTexturePolicy(entry.family, 1), policy: POLICY },
      }));
      const level = { level: "lod2" as const, variant, asset: resized, triangles: await trianglesOf(resized), provenance: { recipe: "adapters/blender/nature_lod.py", lod: cards } };
      extra.push(level);
      chainLods[1] = level;
    }
    const lod3 = await runRecipe(entry.key, "nature_lod.py", `${entry.shape}-lod3`, "lod3.glb",
      { schemaVersion: 1, ...NATURE_LOD3_RECIPES[entry.family === "tree" ? entry.shape as "broadleaf" | "conifer" : entry.family] }, {}, asset);
    const lod3Resized = single(await executeGltfTextureResizeOperation(root, {
      inputs: { source: lod3.asset }, parameters: { ...lodTexturePolicy(entry.family, 2), policy: POLICY },
    }));
    extra.push({ level: "lod3" as const, variant: "lod3", asset: lod3Resized, triangles: await trianglesOf(lod3Resized), provenance: { recipe: "adapters/blender/nature_lod.py", lod: lod3 } });
    if (entry.family !== "rock") {
      const impostor = await runRecipe(entry.key, "lod_impostor.py", `${entry.shape}-impostor`, "impostor.glb",
        { schemaVersion: 1, ...NATURE_IMPOSTORS[entry.family] }, {}, asset);
      extra.push({ level: "impostor" as const, variant: "impostor", asset: impostor.asset, triangles: await trianglesOf(impostor.asset), provenance: { recipe: "adapters/blender/lod_impostor.py", lod: impostor } });
    }
    const levels = [{ level: "lod0" as const, variant: "default", asset, triangles: await trianglesOf(asset) },
      ...chainLods, ...extra.filter((level) => level.level !== "lod2")];
    const distances: readonly number[] = NATURE_CHAIN_DISTANCES[entry.family];
    const unmeasured = lodChain({
      bounds, coverage: entry.family === "rock" ? "solid" : "cutout",
      levels: levels.map(({ level, variant, triangles }, index) => ({ level, variant, triangles, distance: distances[index] ?? null })),
    });
    const glbs = Object.fromEntries(await Promise.all(levels.map(async ({ variant, asset: level }) => [variant, new Uint8Array(await resolveAssetObject(root, level))] as const)));
    const measured = await measureLodSilhouettes(unmeasured, glbs, { workspace: path.join(root, `${entry.shape}-silhouette`), assetId: entry.key });
    const problems = checkLodChain(measured.chain, { impostor: entry.family === "rock" ? "forbidden" : "required" });
    if (problems.length) throw new Error(`${entry.key}: the LOD chain misses the policy (docs/levels-of-detail.md#kit-lod-policy):\n${problems.join("\n")}`);
    built.push({
      entry, asset, bounds, triangles: levels[0]!.triangles, lods, extra, lodChain: measured.chain, collisionProxy,
      provenance: { ...provenance, placed, silhouette: { script: measured.script, observations: measured.observations } },
    });
  }
  const tan = Math.tan((NATURE_LOD_REFERENCE_FOV_Y / 2) * Math.PI / 180);
  const levelsOfDetail = ({ entry, bounds, triangles, lods }: (typeof built)[number]) => {
    const radius = Math.hypot(...[0, 1, 2].map((axis) => bounds.max[axis]! - bounds.min[axis]!)) / 2;
    const distances = NATURE_LOD_DISTANCES[entry.family];
    const levels =[{ variant: "default", triangles }, ...lods.map(({ variant, triangles: count }) => ({ variant, triangles: count }))];
    return {
      boundingSphere: { center: [0, 1, 2].map((axis) => (bounds.min[axis]! + bounds.max[axis]!) / 2), radius },
      levels: levels.map((level, index) => {
        const distance = distances[index];
        return { ...level, minScreenSize: distance ? Number((radius / (distance * tan)).toFixed(4)) : 0, referenceMaxDistance: distance ?? null };
      }),
    };
  };
  const descriptor = {
    schema: NATURE_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", handedness: "right", origin: "footprint-base-center",
    placement: "The consumer owns world placement and colliders. These meshes are presentation only; each rock also "
      + `carries a convex-hull ${NATURE_COLLISION_PROXY} (vertices in its own glTF frame, triangles wound outward).`,
    texturePolicy: NATURE_TEXTURE_POLICY,
    lodSelection: {
      metric: NATURE_LOD_METRIC,
      rule: "Use the first level whose minScreenSize is at most the asset's projected bounding-sphere diameter divided by the "
        + "viewport height (radius / (distance * tan(fovY / 2)), scaled by the instance scale). referenceMaxDistance is "
        + "the distance in metres at which that level ends for an unscaled instance at referenceFovYDegrees.",
      referenceFovYDegrees: NATURE_LOD_REFERENCE_FOV_Y,
    },
    lodPolicy: KIT_LOD_POLICY,
    assets: built.map((item) => ({
      key: item.entry.key, variant: "default", family: item.entry.family, shape: item.entry.shape,
      bounds: item.bounds,
      footprint: { width: item.bounds.max[0] - item.bounds.min[0], height: item.bounds.max[1] - item.bounds.min[1], depth: item.bounds.max[2] - item.bounds.min[2] },
      [NATURE_LODS]: levelsOfDetail(item),
      [NATURE_LOD_CHAIN]: item.lodChain,
      ...(item.collisionProxy ? { [NATURE_COLLISION_PROXY]: item.collisionProxy } : {}),
      provenance: { ...item.provenance, lods: Object.fromEntries([...item.lods, ...item.extra].map(({ variant, provenance }) => [variant, provenance])) },
    })),
  };
  const attachment = (await storeAssetObject(root, {
    bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: "descriptor", mediaType: "application/json", metadata: { schema: NATURE_DESCRIPTOR_SCHEMA },
  })).asset;
  const bundleDir = path.join(root, "bundle");
  const exported = await exportAssetBundle(root, bundleDir, {
    parameters: {
      profile: GLTF_RESOURCES_BUNDLE_PROFILE,
      assets: built.flatMap(({ entry, lods, extra }, index) => [
        { key: entry.key, variant: "default", ...(index === 0 ? { attachments: [{ name: NATURE_DESCRIPTOR_ATTACHMENT }] } : {}) },
        ...[...lods, ...extra].map(({ variant }) => ({ key: entry.key, variant })),
      ]),
    },
    inputs: {
      assets: await ktx2Assets(root, "greyhaven-nature", built.flatMap(({ asset, lods, extra }) => [asset, ...[...lods, ...extra].map((lod) => lod.asset)])),
      attachments: [attachment],
    },
  });
  const tar = path.join(root, NATURE_TAR_NAME);
  const pack = Bun.spawnSync(["bun", path.join(ROOT, "scripts/pack-asset-bundle.ts"), bundleDir, tar], { stdout: "pipe", stderr: "pipe" });
  if (pack.exitCode !== 0) throw new Error(`bundle packing failed: ${pack.stderr.toString()}`);
  const ref = readAssetBundleTar(await readFile(tar)).find((item) => item.path === ASSET_BUNDLE_REF_FILE);
  if (!ref) throw new Error("packed nature bundle has no export ref");
  await writeFile(path.join(root, ASSET_BUNDLE_REF_FILE), ref.bytes);
  await writeFile(path.join(root, "lineage.json"), `${JSON.stringify(descriptor, null, 2)}\n`);
  return { bundleDir, tar, descriptor, manifest: exported.manifest, exportRef: JSON.parse(ref.bytes.toString("utf8")) };
}

if (import.meta.main) {
  takeKitTextureMode(process.argv);
  const [flag, out, ...extra] = process.argv.slice(2);
  if (flag !== "--out" || !out || extra.length) throw new Error("Usage: bun scripts/build-greyhaven-nature.ts [--textures full|half] --out <directory>");
  const built = await buildGreyhavenNature(out, console.error);
  console.log(JSON.stringify({ tar: built.tar, exportRef: built.exportRef }, null, 2));
}
