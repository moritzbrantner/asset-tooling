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
import {
  NATURE_CHAIN_DISTANCES, NATURE_IMPOSTORS, NATURE_LOD3_RECIPES, NATURE_LOD_CHAIN, NATURE_LOD_DISTANCES, NATURE_LOD_METRIC, NATURE_LOD_RECIPES,
  NATURE_LOD_REFERENCE_FOV_Y, NATURE_LOD_VARIANTS, NATURE_LODS, NATURE_ROCK_LEVELS, NATURE_TREE_CARDS_RECIPES, NATURE_TREE_CARDS_VARIANT,
} from "../src/greyhaven-nature-lods.ts";
import { convexHullProxy, natureRockSteps, type ConvexHullProxy, type NatureRock } from "../src/nature-rocks.ts";
import { runRockSteps } from "../src/rock-steps.ts";
import { GENERATION_CACHE_DIRECTORY_ENV } from "./generation-cache.ts";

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
 * The rocks come from the Geometry Nodes rock steps (#1305, src/nature-rocks.ts): a Bedded Rock whose painted CC0 Poly
 * Haven surface is baked onto a game mesh of ROCK_TRIANGLES triangles.
 */
export const ROCK_TRIANGLES = 2000;
/** Each rock's descriptor entry carries its convex-hull collision proxy under this field (consumed by mmorpg#577). */
export const NATURE_COLLISION_PROXY = "collisionProxy";
function rock(shape: "stratified" | "boulder" | "slab", seed: number, size: [number, number, number], settings: NatureRock["settings"]): NatureRock {
  return { shape, seed, size, triangles: ROCK_TRIANGLES, settings };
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
  { key: "greyhaven.nature.rock.1", family: "rock", shape: "stratified", rock: rock("stratified", 4513, [3.2, 3.0, 2.2], { Taper: 0.2 }) },
  { key: "greyhaven.nature.rock.2", family: "rock", shape: "boulder", rock: rock("boulder", 4519, [3.0, 2.5, 1.9], { Taper: 0.6, "Top Slope": 0.2 }) },
  { key: "greyhaven.nature.rock.3", family: "rock", shape: "slab", rock: rock("slab", 4518, [3.4, 3.4, 2.3], { Taper: 0.5, "Top Slope": 0.35, "Lean X": 0.6 }) },
  { key: "greyhaven.nature.bush.1", family: "bush", shape: "round", bush: bush("round", 4621, [1.4, 1.3, 1.0], 230) },
  { key: "greyhaven.nature.bush.2", family: "bush", shape: "spreading", bush: bush("spreading", 4622, [1.7, 1.4, 0.85], 260) },
  { key: "greyhaven.nature.bush.3", family: "bush", shape: "upright", bush: bush("upright", 4623, [1.1, 1.0, 1.3], 210) },
] as const;
export const NATURE_TEXTURE_POLICY = {
  maxEdgeBySlot: { baseColor: 1024, normal: 1024, metallicRoughness: 512, occlusion: 512, emissive: 1024 },
  default: 1024,
} as const;
const POLICY = { allowedValidatorWarnings: ["MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"] };
type Family = (typeof NATURE_MEMBERS)[number]["family"];
/** Rock levels halve LOD0's baked maps per level (512 px, 256 px, then 128 px); tree and bush levels share LOD0's images. */
function lodTexturePolicy(family: Family, level: number) {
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
  /** A rock's steps: LOD0 and its levels, still in the steps' frame, its collision hull's points, and each step's cache key. */
  const buildRock = async (key: string, rock: NatureRock) => {
    const [first, second, third] = NATURE_CHAIN_DISTANCES.rock;
    const made = await runRockSteps(key, natureRockSteps(rock, NATURE_ROCK_LEVELS, [first, second, third]), {
      // GitHub keeps only the shared cache between builds, not the build folder (#1261).
      directory: path.join(root, `rock-${rock.shape}`), cacheDirectory: process.env[GENERATION_CACHE_DIRECTORY_ENV] || path.join(root, "steps-cache"), log,
    });
    const load = async (file: string) => {
      const source = (await storeAssetObject(root, { bytes: await readFile(file), kind: "scene", mediaType: "model/gltf-binary" })).asset;
      return single(await executeGltfProductionImportOperation(root, { inputs: { source }, parameters: { policy: POLICY } }));
    };
    const [asset, ...levels] = await Promise.all([made.bake.outputs.Mesh!, ...["Level 1", "Level 2", "Level 3"].map((name) => made.levels.outputs[name]!)].map((output) => load(output.glb.path)));
    const hull = (await io.read(made.collision.outputs.Mesh!.glb.path)).getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives())
      .flatMap((primitive) => { const position = primitive.getAttribute("POSITION")!; return Array.from({ length: position.getCount() }, (_, index) => position.getElement(index, [])); });
    return { asset: asset!, levels, hull, steps: Object.fromEntries(Object.entries(made).map(([step, { group, cacheKey }]) => [step, { group, cacheKey }])) };
  };
  const built = [];
  for (const entry of NATURE_MEMBERS) {
    log(`build, place and resize ${entry.key}`);
    let shaped: AssetRef;
    let provenance: Record<string, unknown>;
    let rockMade: Awaited<ReturnType<typeof buildRock>> | undefined;
    if ("rock" in entry) {
      rockMade = await buildRock(entry.key, entry.rock);
      shaped = rockMade.asset;
      provenance = { recipe: "src/nature-rocks.ts", license: "CC0-1.0", authored: { asset: shaped, rock: entry.rock, steps: rockMade.steps } };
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
    let collisionProxy: ConvexHullProxy | undefined;
    // A rock's levels and hull follow LOD0's placement; the other levels are made from the placed LOD0 (#449).
    let shift: [number, number, number] = [0, 0, 0];
    if (rockMade) {
      const before = await boundsOf(shaped);
      shift = [0, 1, 2].map((axis) => bounds.min[axis]! - before.min[axis]!) as typeof shift;
      collisionProxy = convexHullProxy(rockMade.hull.map((point) => point.map((value, axis) => value + shift[axis]!)), bounds);
    }
    const recipes = entry.family === "rock" ? undefined
      : { near: NATURE_LOD_RECIPES[entry.family === "tree" ? entry.shape : "bush"], lod3: NATURE_LOD3_RECIPES[entry.family === "tree" ? entry.shape : "bush"] };
    /** The member's lod1, lod2 or lod3 (index 0 to 2), its textures resized for its distance. */
    const buildLevel = async (variant: string, index: number) => {
      const level = rockMade
        ? { asset: single(await executeGltfPlaceOperation(root, { inputs: { source: rockMade.levels[index]! }, parameters: { parentName: entry.key, translation: shift, policy: POLICY } })) }
        : await runRecipe(entry.key, "nature_lod.py", `${entry.shape}-${variant}`, `${variant}.glb`, { schemaVersion: 1, ...[...recipes!.near, recipes!.lod3][index] }, {}, asset);
      const resized = single(await executeGltfTextureResizeOperation(root, {
        inputs: { source: level.asset }, parameters: { ...lodTexturePolicy(entry.family, index), policy: POLICY },
      }));
      return { variant, asset: resized, triangles: await trianglesOf(resized), provenance: { recipe: rockMade ? "src/nature-rocks.ts" : "adapters/blender/nature_lod.py", lod: level } };
    };
    const lods: Awaited<ReturnType<typeof buildLevel>>[] = [];
    for (const [index, variant] of NATURE_LOD_VARIANTS.entries()) lods.push(await buildLevel(variant, index));
    // #960: lod3 as the levels before it, and an impostor for the vegetation from the placed, resized LOD0.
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
    extra.push({ level: "lod3" as const, ...await buildLevel("lod3", 2) });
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
