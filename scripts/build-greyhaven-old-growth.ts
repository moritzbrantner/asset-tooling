// Build the Greyhaven old-growth kit for mmorpg (docs/greyhaven-old-growth.md, #974):
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-greyhaven-old-growth.ts [--textures full|half] --out <directory>
// Each piece and level is one external.blender.script@1 run of adapters/blender/greyhaven_old_growth.py, its wind
// weights packed into COLOR_1 (packWindWeights) and imported through scene.import.gltf@2. Each hero tree also gets
// an impostor from adapters/blender/lod_impostor.py, and every chained piece's silhouettes are measured against LOD0
// (#960). Every texture ships as KTX2. <directory> becomes the object-store root; the bundle is exported to
// <directory>/bundle and packed to <directory>/greyhaven-old-growth.kit.tar. No game places the kit yet.
import path from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Accessor, NodeIO, type Document } from "@gltf-transform/core";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { runBlenderRecipe } from "../src/blender-recipe-run.js";
import { blenderScriptSpec, type BlenderSpecInput } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { createAssetCatalog } from "../src/catalog.js";
import { importAssetCatalogStorageSource } from "../src/catalog-storage.js";
import { sha256Bytes } from "../src/hash.js";
import {
  documentBounds, exportKitBundle, ktx2Assets, round, runKitCli, SCATTER_LOD_SELECTION, scaledLodDistances, scatterLods, single, triangles,
} from "../src/kit-bundle.js";
import { checkLodChain, checkLodChainDocuments, KIT_LOD_POLICY, lodChain, type LodChain, type LodLevelName } from "../src/kit-lod-policy.js";
import { measureLodSilhouettes } from "../src/kit-lod-silhouette.js";
import { MTREE_SOURCE, readMtreeArchive } from "../src/mtree.js";
import type { AssetRef } from "../src/operations.js";
import { executeGltfProductionImportOperation } from "../src/gltf-production-operations.js";
import { NATURE_CHAIN_DISTANCES, NATURE_IMPOSTORS } from "../src/greyhaven-nature-lods.ts";
import { COLLISION_PIECES_RULE, treeCollisionPieces, type WoodAxis } from "./tree-collision.ts";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
export const OLD_GROWTH_TREES = ["ancient-oak", "ancient-beech", "ancient-yew"] as const;
/** Solid pieces with a full chain: the boulder `roots-over-stone` grips, and the stones. */
export const OLD_GROWTH_SOLIDS = ["boulder-mossy", "stones-mossy"] as const;
/**
 * Walk-through scatter (kit standard, #586): ferns, pebbles and the thin roots and branches, under a pixel wide where a
 * chain would switch. `default` to 40 m, `lod1` to 60 m, never drawn beyond.
 */
export const OLD_GROWTH_SCATTER = ["roots-trunk-ring", "roots-sprawl", "roots-over-stone", "branches-mossy", "pebbles", "fern-hartstongue", "fern-hartstongue-small", "fern-polypody"] as const;
export const OLD_GROWTH_PIECES = [...OLD_GROWTH_TREES, ...OLD_GROWTH_SOLIDS, ...OLD_GROWTH_SCATTER] as const;
export type OldGrowthPiece = (typeof OLD_GROWTH_PIECES)[number];
/** Pieces with collision: each tree's trunk tube and the boulder. Everything else is walk-through. */
export const OLD_GROWTH_COLLIDERS: readonly OldGrowthPiece[] = [...OLD_GROWTH_TREES, "boulder-mossy"];
export const OLD_GROWTH_KEY_PREFIX = "greyhaven-old-growth.kit";
/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const OLD_GROWTH_RELEASE = "greyhaven-old-growth";
export const OLD_GROWTH_TAR_NAME = "greyhaven-old-growth.kit.tar";
export const OLD_GROWTH_BARK = "Greyhaven_Old_Growth_Bark";
export const OLD_GROWTH_FOLIAGE = "Greyhaven_Old_Growth_Foliage";
export const OLD_GROWTH_IMPOSTOR = NATURE_IMPOSTORS.tree.material;
export const OLD_GROWTH_DESCRIPTOR_SCHEMA = "greyhaven-old-growth-descriptor-v1";
export const OLD_GROWTH_DESCRIPTOR_ATTACHMENT = "greyhaven-old-growth-descriptor";
/** The catalogued CC0 sources: the Quaternius bark (furrowed cells), the Poly Haven moss scan and dry boulder (stones). */
export const OLD_GROWTH_SOURCES = {
  bark: ["quaternius.stylized-nature-megakit-standard.bark-normaltree-png", "bark.png"],
  mossColour: ["poly-haven.mossy-rock-diff-2k-jpg", "moss-colour.jpg"],
  stone: ["poly-haven.rock-boulder-dry-diff-2k-jpg", "stone.jpg"],
} as const;
/** The sibling recipes the kit reuses, as declared inputs (name, file). */
export const OLD_GROWTH_RECIPES = {
  trees: "greyhaven_trees.py", pines: "greyhaven_pines.py", paint: "moss_paint.py", moss: "moss.py",
  lod: "nature_lod.py", mtree: "mtree_tree.py",
} as const;
/** Hero objects: full detail stays under the kit standard's guide. */
export const OLD_GROWTH_TREE_TRIANGLES = 9000;
/**
 * Every other piece. Above the kit standard's 2,000 for small props: `roots-trunk-ring` spans 5 m with eleven roots
 * (3,092), but it is walk-through scatter, drawn only to 60 m and with a lod1 under a quarter of that.
 */
export const OLD_GROWTH_PROP_TRIANGLES = 3200;
/** Where the chained solid pieces' lod0, lod1 and lod2 end for a piece up to 1 m across; scaledLodDistances grows them. */
export const OLD_GROWTH_SOLID_DISTANCES = [60, 180, 360] as const;
/**
 * The foliage conventions render-engine Phase 1 uses (#273, #278, #276), stated in the descriptor for consumers.
 * COLOR_1, not COLOR_0, carries the wind weights, so the glTF stays correct in every viewer: a consumer feeds COLOR_1
 * to render-engine's vertex-colour wind weights (`WindWeights::VertexColor`, red branch, green flutter, blue phase).
 */
export const OLD_GROWTH_FOLIAGE_CONVENTIONS = {
  material: OLD_GROWTH_FOLIAGE,
  wind: {
    attribute: "COLOR_1", channels: { r: "branch", g: "flutter", b: "phase" },
    rule: "Feed COLOR_1 to render-engine's FoliageWind with weights VertexColor (render-engine #273); COLOR_0 stays the tint. "
      + "Bark, cores and far hulls carry no weights: use Height weights, with the same main bend from the instance origin.",
  },
  backFaceNormals: "keep",
  alpha: "MASK, cutoff 0.5; the alpha is anti-aliased and colour bleeds into transparent texels, ready for alpha-to-coverage (render-engine #276)",
} as const;

export const oldGrowthKey = (piece: OldGrowthPiece) => `${OLD_GROWTH_KEY_PREFIX}.${piece}`;
const isScatter = (piece: OldGrowthPiece) => (OLD_GROWTH_SCATTER as readonly string[]).includes(piece);
const isTree = (piece: OldGrowthPiece) => (OLD_GROWTH_TREES as readonly string[]).includes(piece);
const LEVEL_NAMES = ["lod0", "lod1", "lod2", "lod3"] as const satisfies readonly LodLevelName[];
const variantOf = (level: number) => (level ? `lod${level}` : "default");

/**
 * The recipe writes the wind weights as two extra UV maps (Blender's exporter cannot write a second colour attribute
 * next to an active one): TEXCOORD_1 = (branch, 1 - flutter) after glTF's v flip, TEXCOORD_2 = (phase, -). Pack them
 * into COLOR_1 on the foliage and drop both maps from every primitive.
 */
export function packWindWeights(document: Document): number {
  let packed = 0;
  for (const mesh of document.getRoot().listMeshes()) {
    for (const primitive of mesh.listPrimitives()) {
      const a = primitive.getAttribute("TEXCOORD_1"), b = primitive.getAttribute("TEXCOORD_2");
      if (!a || !b) throw new Error(`${mesh.getName()}: the recipe's wind maps TEXCOORD_1 and TEXCOORD_2 are missing`);
      if (primitive.getMaterial()?.getName() === OLD_GROWTH_FOLIAGE) {
        const count = a.getCount();
        const out = new Float32Array(count * 4);
        const ua = [0, 0], ub = [0, 0];
        for (let i = 0; i < count; i++) {
          a.getElement(i, ua);
          b.getElement(i, ub);
          out.set([ua[0]!, 1 - ua[1]!, ub[0]!, 1].map((value) => Math.round(Math.min(1, Math.max(0, value)) * 1e4) / 1e4), i * 4);
        }
        const buffer = document.getRoot().listBuffers()[0]!;
        primitive.setAttribute("COLOR_1", document.createAccessor().setType(Accessor.Type.VEC4).setArray(out).setBuffer(buffer));
        packed++;
      }
      primitive.setAttribute("TEXCOORD_1", null).setAttribute("TEXCOORD_2", null);
      for (const accessor of [a, b]) if (!accessor.listParents().some((parent) => parent !== document.getRoot())) accessor.dispose();
    }
  }
  return packed;
}

type Part = { asset: AssetRef; document: Document; observations: Record<string, unknown> };
type Built = Part & { piece: OldGrowthPiece; level: number; variant: string };

export async function buildGreyhavenOldGrowth({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const io = new NodeIO();
  const source = await readBlenderRecipeSource("greyhaven_old_growth.py");
  const siblings = Object.fromEntries(await Promise.all(Object.entries(OLD_GROWTH_RECIPES).map(async ([name, file]) => [name, { file, ...await readBlenderRecipeSource(file) }] as const)));
  const impostorRecipe = await readBlenderRecipeSource("lod_impostor.py");
  const sources = JSON.parse(await readFile(path.join(ROOT, "catalog/sources.json"), "utf8"));
  const providers = JSON.parse(await readFile(path.join(ROOT, "catalog/providers.json"), "utf8"));
  const storage = JSON.parse(await readFile(path.join(ROOT, "catalog/storage.json"), "utf8"));
  const catalog = createAssetCatalog({ providers: providers.providers, sources: sources.sources });
  const files: Record<string, Uint8Array> = { "greyhaven_old_growth.py": source.bytes };
  const inputs: { script: BlenderSpecInput } & Record<string, BlenderSpecInput> = { script: { path: "greyhaven_old_growth.py", sha256: source.sha256 } };
  for (const [name, sibling] of Object.entries(siblings)) {
    files[sibling.file] = sibling.bytes;
    inputs[name] = { path: sibling.file, sha256: sibling.sha256 };
  }
  // The trees grow with MTree (docs/trees.md): the pinned release archive, hash-checked.
  files["modular_tree.zip"] = await readMtreeArchive();
  inputs.mtreeArchive = { path: "modular_tree.zip", sha256: MTREE_SOURCE.sha256 };
  const catalogued: Record<string, AssetRef> = {};
  for (const [name, [sourceId, file]] of Object.entries(OLD_GROWTH_SOURCES)) {
    const asset = (await importAssetCatalogStorageSource({ catalog, storage, sourceId, storageRoot: ROOT, objectStoreRoot: root })).asset as AssetRef;
    const bytes = new Uint8Array(await resolveAssetObject(root, asset));
    files[file] = bytes;
    inputs[name] = { path: file, sha256: sha256Bytes(bytes) };
    catalogued[name] = asset;
  }

  /** One recipe run: the GLB, its wind weights packed, imported through scene.import.gltf@2. */
  const part = async (assetId: string, workspace: string, spec: ReturnType<typeof blenderScriptSpec>, runFiles: Record<string, Uint8Array>, pack: boolean): Promise<Part> => {
    const { glb, observations } = await runBlenderRecipe(root, { workspace: path.join(root, "pieces", workspace), spec, files: runFiles });
    let source = glb;
    if (pack) {
      const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, glb)));
      packWindWeights(document);
      source = (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "mesh", mediaType: "model/gltf-binary" })).asset;
    }
    const asset = single(await executeGltfProductionImportOperation(root, { inputs: { source }, parameters: { policy: {} } }));
    return { asset, document: await io.readBinary(new Uint8Array(await resolveAssetObject(root, asset))), observations: observations as Record<string, unknown> };
  };

  const built: Built[] = [];
  const chains = new Map<OldGrowthPiece, { chain: LodChain; provenance: unknown }>();
  for (const piece of OLD_GROWTH_PIECES) {
    const levels = isScatter(piece) ? [0, 1] : [0, 1, 2, 3];
    const own: Built[] = [];
    for (const level of levels) {
      const variant = variantOf(level);
      log(`generate ${piece} ${variant}`);
      const spec = blenderScriptSpec({
        assetId: oldGrowthKey(piece), inputs, blenderVersion: source.blenderVersion,
        arguments: { schemaVersion: 1, piece, level }, output: `${variant}.glb`,
      });
      own.push({ piece, level, variant, ...await part(oldGrowthKey(piece), `${piece}.${variant}`, spec, files, true) });
    }
    if (isTree(piece)) {
      log(`impostor ${piece}`);
      const lod0 = new Uint8Array(await resolveAssetObject(root, own[0]!.asset));
      const spec = blenderScriptSpec({
        assetId: oldGrowthKey(piece), blenderVersion: impostorRecipe.blenderVersion, output: "impostor.glb",
        inputs: { script: { path: "lod_impostor.py", sha256: impostorRecipe.sha256 }, source: { path: "source.glb", sha256: sha256Bytes(lod0) } },
        arguments: { schemaVersion: 1, ...NATURE_IMPOSTORS.tree },
      });
      own.push({ piece, level: 4, variant: "impostor", ...await part(oldGrowthKey(piece), `${piece}.impostor`, spec, { "lod_impostor.py": impostorRecipe.bytes, "source.glb": lod0 }, false) });
    }
    if (!isScatter(piece)) {
      log(`measure ${piece}'s LOD chain`);
      const bounds = documentBounds(own[0]!.document);
      const distances: readonly (number | null)[] = isTree(piece) ? NATURE_CHAIN_DISTANCES.tree : scaledLodDistances(OLD_GROWTH_SOLID_DISTANCES, bounds);
      const unmeasured = lodChain({
        bounds, coverage: isTree(piece) ? "cutout" : "solid",
        levels: own.map((item, index) => ({
          level: item.variant === "impostor" ? "impostor" as const : LEVEL_NAMES[item.level]!, variant: item.variant,
          triangles: triangles(item.document), distance: distances[index] ?? null,
        })),
      });
      const glbs = Object.fromEntries(await Promise.all(own.map(async (item) => [item.variant, new Uint8Array(await resolveAssetObject(root, item.asset))] as const)));
      const measured = await measureLodSilhouettes(unmeasured, glbs, { workspace: path.join(root, "silhouettes", piece), assetId: oldGrowthKey(piece) });
      const problems = [
        ...checkLodChain(measured.chain, { impostor: isTree(piece) ? "required" : "forbidden" }),
        ...checkLodChainDocuments(measured.chain, Object.fromEntries(own.map((item) => [item.variant, item.document]))),
      ];
      if (problems.length) throw new Error(`${oldGrowthKey(piece)}: the LOD chain misses the policy (docs/levels-of-detail.md#kit-lod-policy):\n${problems.join("\n")}`);
      chains.set(piece, { chain: measured.chain, provenance: { script: measured.script, observations: measured.observations } });
    }
    built.push(...own);
  }

  log("measure the descriptor");
  const assets = OLD_GROWTH_PIECES.map((piece) => {
    const levels = built.filter((item) => item.piece === piece);
    const { document, observations } = levels[0]!;
    const bounds = documentBounds(document);
    const chained = chains.get(piece);
    return {
      key: oldGrowthKey(piece), kind: piece, triangles: triangles(document), bounds,
      footprint: { width: round(bounds.max[0] - bounds.min[0]), depth: round(bounds.max[2] - bounds.min[2]), height: round(bounds.max[1]) },
      ...(OLD_GROWTH_COLLIDERS.includes(piece) ? { collisionMesh: observations.collisionMesh } : { collision: "none" }),
      ...(isTree(piece) ? { collisionPieces: treeCollisionPieces(document, observations.wood as WoodAxis[]) } : {}),
      ...(chained ? { lodChain: chained.chain } : scatterLods(bounds, levels.map((item) => ({ variant: item.variant, triangles: triangles(item.document) })))),
    };
  });
  const descriptor = {
    schema: OLD_GROWTH_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", handedness: "right",
    origin: "Trees: the trunk's foot on the ground (the flare and buttresses run 0.3 m below it). Every other piece: its patch centre on the ground.",
    placement: "Turn each placement about +Y and scale it about 0.85 to 1.2; the game owns where pieces stand. `roots-trunk-ring` leaves a 0.5 m "
      + "circle free for a trunk, so place it at a tree's foot; `roots-over-stone` grips `boulder-mossy` from -X: place both with the same transform, -X towards the tree.",
    collision: "Trees carry `collisionMesh`, a closed, outward-wound tube round the trunk to its first fork (at most 3 m); `boulder-mossy` "
      + "its convex hull. Crowns, buttresses, roots, stones, pebbles, branches and ferns are walk-through (`collision: \"none\"`).",
    collisionPieces: COLLISION_PIECES_RULE,
    lodPolicy: KIT_LOD_POLICY,
    lodSelection: SCATTER_LOD_SELECTION,
    foliage: OLD_GROWTH_FOLIAGE_CONVENTIONS,
    assets,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: "greyhaven-old-growth-descriptor", mediaType: "application/json" })).asset;

  log("encode every texture as KTX2 (ktx create)");
  const delivered = await ktx2Assets(root, OLD_GROWTH_RELEASE, built.map((item) => item.asset));
  const selections = built.map((item, index) => ({
    key: oldGrowthKey(item.piece), variant: item.variant, ...(index === 0 ? { attachments: [{ name: OLD_GROWTH_DESCRIPTOR_ATTACHMENT }] } : {}),
  }));
  const packed = await exportKitBundle(root, {
    tarName: OLD_GROWTH_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor,
    lineage: {
      recipe: {
        script: "adapters/blender/greyhaven_old_growth.py", sha256: source.sha256, blenderVersion: source.blenderVersion,
        siblings: Object.fromEntries(Object.entries(siblings).map(([name, sibling]) => [name, { script: `adapters/blender/${sibling.file}`, sha256: sibling.sha256 }])),
        impostor: { script: "adapters/blender/lod_impostor.py", sha256: impostorRecipe.sha256 }, mtree: MTREE_SOURCE,
      },
      sources: Object.fromEntries(Object.entries(OLD_GROWTH_SOURCES).map(([name, [id]]) => [name, { id, license: "CC0-1.0", asset: catalogued[name] }])),
      release: OLD_GROWTH_RELEASE, descriptor: descriptorAsset,
      silhouettes: Object.fromEntries([...chains].map(([piece, { provenance }]) => [oldGrowthKey(piece), provenance])),
      observations: Object.fromEntries(built.map((item) => {
        const { collisionMesh: _collision, ...rest } = item.observations;
        return [`${oldGrowthKey(item.piece)}#${item.variant}`, rest];
      })),
    },
  };
}

if (import.meta.main) {
  await runKitCli("scripts/build-greyhaven-old-growth.ts", "greyhaven-old-growth", buildGreyhavenOldGrowth, { descriptorFile: true });
}
