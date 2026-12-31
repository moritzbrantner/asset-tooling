// The build shared by the rock kits, one per geology (docs/limestone-rocks.md, docs/river-stones.md). Each piece is one
// external.blender.script@1 run of the kit's recipe, imported through scene.import.gltf@2; adapters/blender/nature_lod.py
// makes lod1 and lod2 from it in the same frame. A last recipe run packs the baked maps into one atlas, every level moves
// onto it, and the textures ship as KTX2. The kit's own script holds only its constants.
import path from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Logger, NodeIO, type Document } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { prune, tangents, unweld, weld } from "@gltf-transform/functions";
import { generateTangents } from "mikktspace";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { executeGltfProductionImportOperation } from "../src/gltf-production-operations.js";
import { blenderScriptSpec, type BlenderSpecInput } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { createAssetCatalog } from "../src/catalog.js";
import { importAssetCatalogStorageSource } from "../src/catalog-storage.js";
import { sha256Bytes } from "../src/hash.js";
import { CONVEX_PIECES_RULE, convexLineage, convexPieces, type ClosedMesh, type ConvexCut } from "./convex-pieces.ts";
import { MOSS_SITES_RULE, mossSitesEntry } from "./rock-moss-sites.ts";
import type { CollisionPieces } from "./tree-collision.ts";
import { buildKitPart, documentBounds, exportKitBundle, ktx2Assets, round, runKitCli, scaledLodDistances, single, triangles, type KitPart } from "../src/kit-bundle.js";
import { checkLodChain, checkLodChainDocuments, KIT_LOD_POLICY, LOD_IRREDUCIBLE_TRIANGLES, LOD_TIER_NAMES, lodChain, type LodChain } from "../src/kit-lod-policy.js";
import { measureLodSilhouettes } from "../src/kit-lod-silhouette.js";
import type { AssetRef } from "../src/operations.js";
import { bakeLodLevels, decodePng, encodePng, LOD_BAKE_EXTRAS, LOD_BAKE_RECIPE, LOD_BAKE_REVIEW_ENV, LOD_BAKE_RULE, storeLodBaked, writeLodBakeReview, type LodBakeJob } from "../src/lod-bake.js";
import { kitSurfaceDetail, writeVertexMasks, type KitSurfaceDetailSpec, type VertexMaskRule } from "../src/surface-detail.ts";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const LOD_VARIANTS = ["lod1", "lod2"] as const;
const LOD_RATIOS = [0.35, 0.1] as const;
const LOD_REFERENCE_FOV_Y = 60;
/** The recipes export no tangents: the normal map uses the generated tangent space, as the crag outcrops do. */
const VALIDATOR_WARNINGS = ["MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"];

export type BakedRockKit<Part extends string> = {
  release: string; tarName: string; keyPrefix: string; material: string; descriptorSchema: string; descriptorAttachment: string;
  /** In the order of the recipe's tables, which the atlas's numbered inputs follow. */
  parts: readonly Part[];
  /** The recipe, and the recipes it loads, by declared input name. */
  recipe: string; recipeInputs: Record<string, string>;
  /** Reads a recipe by its file name, for a kit of another repository (`readKitRecipe`, src/game-kit.ts); else those of adapters/blender. */
  readRecipe?: typeof readBlenderRecipeSource;
  /** Catalog sources by declared input name. */
  sources: Record<string, string>;
  /** Where LOD0 and lod1 end, in metres at the reference FOV, for every piece. */
  lodDistances: readonly [number, number];
  /**
   * `object`: the recipe bakes object-space normals (`lod_bake.py`), so the levels carry no tangents and the material's
   * `extras.normalMapSpace` says so (#1029). Tangent space when absent.
   */
  normalMapSpace?: "object";
  /**
   * The last parts of `parts`, which keep the maps their recipe run gives them, with tangent-space normals, as `material`
   * rather than a cell of the atlas: pieces laid from turned copies of one scan, whose maps they all share.
   */
  ownMaps?: { parts: readonly Part[]; material: string };
  /** Grow lodDistances with each piece's widest side (scaledLodDistances). */
  scaleLodDistances?: boolean;
  /**
   * The kit LOD policy (#960, src/kit-lod-policy.ts): lod1, lod2 and lod3 at `ratios` of LOD0's triangles, and each piece's measured `lodChain`,
   * whose levels end at `distances` (LOD0, lod1, lod2; scaled like lodDistances). The `lods` stay LOD0 to lod2. With
   * `parts`, only those pieces take the chain; the others keep lod1 and lod2 at 35 and 10 % of LOD0. `partRatios` gives a
   * piece its own ratios.
   */
  lodChain?: { ratios: readonly [number, number, number]; distances: readonly [number, number, number]; parts?: readonly Part[]; partRatios?: Partial<Record<Part, readonly [number, number, number]>> };
  /**
   * Pieces that a chain of steps builds instead of the recipe (asset-tooling#1239): `build` returns each level's GLB with
   * its baked maps, LOD0 first, what the recipe would have observed, and LOD0's GLB with the sculpt's `Mask` colour. The
   * recipe still packs the atlas.
   */
  steps?: { parts: readonly Part[]; build: (part: Part, options: { directory: string; cacheDirectory: string; log: (line: string) => void }) => Promise<StepsPiece> };
  /** The recipe makes the levels itself (arguments `{part: "lod", piece, level, ratio}`, inputs `source` and `gravestones`), not nature_lod.py. */
  ownLevels?: boolean;
  placement: string;
  /** The `--surface layered` trial (#567): the same meshes over a shared tileable library, blended by per-vertex masks. */
  surface?: BakedRockSurface;
  /**
   * Shader surface detail on the baked build (#1007, docs/surface-detail.md): each listed material's detail normal and
   * moss or wetness, its mask written to every level's COLOR_0 alpha, and the descriptor's `surfaceDetail` fields.
   */
  surfaceDetail?: KitSurfaceDetailSpec;
  /**
   * Full detail baked onto coarser levels (#1024, src/lod-bake.ts): each chained piece's listed levels also ship baked, as
   * `<variant>.baked`, at the given texels, all on the `material` pages. With surface detail, a baked level takes the
   * kit material's masks and fields.
   */
  lodBake?: { material: string; levels: Readonly<Partial<Record<"lod1" | "lod2" | "lod3", number>>>; /** Bake from the recipe's own sculpt (part "bake"), not LOD0. */ source?: "sculpt" };
  /**
   * The pieces that also carry `collisionPieces` (convex-pieces.ts), and how each is cut. `hollow` pieces are filled with
   * their `collisionMesh`, which runs through the hollow, so they are solid.
   */
  convexPieces?: { cuts: Readonly<Partial<Record<Part, ConvexCut>>>; hollow?: readonly Part[] };
};

export type StepsPiece = {
  levels: { variant: string; glb: Uint8Array }[]; observations: Record<string, unknown>; masks: Uint8Array;
  /** Each step with its group and cache key, which names the library, its settings and its inputs. */
  lineage: Record<string, { group: string; cacheKey: string }>;
};

/** Where a layered build differs from the baked one. Its recipe takes the kit's recipe as `rocks`, plus `recipeInputs`. */
export type BakedRockSurface = { recipe: string; release: string; tarName: string; material: string };
export const ROCK_SURFACES = ["baked", "layered"] as const;
export type RockSurface = (typeof ROCK_SURFACES)[number];
/** The vertex attribute holding a layered piece's masks: R soil, G moss, B grass, A cavity, as the sculpt's `Mask`. */
export const SURFACE_MASK_ATTRIBUTE = "_SURFACE_MASK";
/**
 * Weathering as mask thresholds rather than separate atlases: moss covers `smoothstep(moss, moss + 0.3, G) * 0.9`, and
 * cavities darken by `cavity * A`. `medium` is the closest to the baked kit.
 */
export const SURFACE_WEATHERING = {
  light: { moss: 0.6, cavity: 0.6 },
  medium: { moss: 0.25, cavity: 1 },
  heavy: { moss: 0, cavity: 1.4 },
} as const;

/**
 * Gives every primitive MikkTSpace tangents and a white COLOR_0. mmorpg's lit material needs tangents for normal maps, and
 * reads an absent COLOR_0 from WebGL's global default attribute values, which other draws overwrite: without one, a mesh
 * can render black, depending on what was drawn before it.
 */
export async function withLightingAttributes(document: Document) {
  await document.transform(unweld(), tangents({ generateTangents, overwrite: true }), weld());
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const position = primitive.getAttribute("POSITION")!;
    // Triangles the decimation made degenerate get no tangent: any unit vector across the normal is valid for them.
    const normal = primitive.getAttribute("NORMAL")!, tangent = primitive.getAttribute("TANGENT")!;
    for (let i = 0, n = [0, 0, 0], t = [0, 0, 0, 0]; i < tangent.getCount(); i += 1) {
      tangent.getElement(i, t);
      let length = Math.hypot(t[0]!, t[1]!, t[2]!);
      if (length < 1e-4) {
        normal.getElement(i, n);
        const axis = Math.abs(n[1]!) < 0.9 ? [0, 1, 0] : [1, 0, 0];
        t = [n[1]! * axis[2]! - n[2]! * axis[1]!, n[2]! * axis[0]! - n[0]! * axis[2]!, n[0]! * axis[1]! - n[1]! * axis[0]!, 1];
        length = Math.hypot(t[0]!, t[1]!, t[2]!);
      }
      tangent.setElement(i, [t[0]! / length, t[1]! / length, t[2]! / length, t[3]! < 0 ? -1 : 1]);
    }
  }
  withWhiteColour(document);
}

function withWhiteColour(document: Document) {
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const position = primitive.getAttribute("POSITION")!;
    if (!primitive.getAttribute("COLOR_0")) primitive.setAttribute("COLOR_0", document.createAccessor().setType("VEC4").setArray(new Uint8Array(position.getCount() * 4).fill(255)).setNormalized(true).setBuffer(position.getBuffer()));
  }
}

/** A map at half its edge, each texel the mean of four. */
async function halfPng(png: Uint8Array): Promise<Uint8Array> {
  const { width, height, pixels } = await decodePng(png), edge = width / 2, half = new Uint8Array(edge * edge * 4);
  if (width !== height || width % 2) throw new Error(`a step's roughness map is ${width} x ${height}, not an even square`);
  for (let y = 0; y < edge; y += 1) for (let x = 0; x < edge; x += 1) for (let k = 0; k < 4; k += 1) {
    const at = (dx: number, dy: number) => pixels[((y * 2 + dy) * width + x * 2 + dx) * 4 + k]!;
    half[(y * edge + x) * 4 + k] = Math.round((at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1)) / 4);
  }
  return encodePng(edge, half);
}

/** A step's GLB as a recipe exports a piece: positions, normals and the UVs of its maps, with the roughness map at half
 * the edge, as the atlas takes it. Its material is the recipes' own, double-sided and without metal: the pieces share one
 * atlas, and Worldgen draws them all with the first piece's material. */
async function plainSurface(glb: Uint8Array, name: string): Promise<Uint8Array> {
  const io = new NodeIO(), document = await io.readBinary(glb);
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    for (const semantic of primitive.listSemantics()) if (!["POSITION", "NORMAL", "TEXCOORD_0"].includes(semantic)) primitive.setAttribute(semantic, null);
  }
  for (const material of document.getRoot().listMaterials()) {
    const rough = material.getMetallicRoughnessTexture()!;
    rough.setImage(await halfPng(rough.getImage()!));
    material.setMetallicFactor(0).setDoubleSided(true);
  }
  for (const item of [...document.getRoot().listNodes(), ...document.getRoot().listMeshes()]) item.setName(name);
  await document.setLogger(new Logger(Logger.Verbosity.WARN)).transform(prune({ keepSolidTextures: true }));
  return io.writeBinary(document);
}

/** A step's GLB, stored and imported as `buildKitPart` does with a recipe's. */
async function importStep(root: string, glb: Uint8Array): Promise<Omit<KitPart, "observations">> {
  const { asset: source } = await storeAssetObject(root, { bytes: glb, kind: "mesh", mediaType: "model/gltf-binary" });
  const asset = single(await executeGltfProductionImportOperation(root, { inputs: { source }, parameters: { policy: { allowedValidatorWarnings: VALIDATOR_WARNINGS } } }));
  return { asset, document: await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, asset))) };
}

const fileOf = (repoPath: string) => path.posix.basename(repoPath);

/** The recipe that reads the CC0 scans (#1139, docs/rock-scans.md), a declared input `scan` of the kits that use them. */
export const ROCK_SCAN_RECIPE = "adapters/blender/rock_scan.py";
/**
 * Moss on natural rock (#1139, worldgen#212), for the rock kits' `surfaceDetail`: clumps on the open faces render-engine's
 * `facing` already keeps to the tops, more of it in the creases between beds and stones and in the damp band at the foot.
 */
export const ROCK_MOSS_MASK: VertexMaskRule = {
  clumpMetres: .6, clumpThreshold: .5, clusterMetres: 2.4,
  open: .55, edge: .45, ground: .5, reach: 1, groundShare: .2, shortHeight: .3, tallHeight: 2,
};
/**
 * The catalog sources of Poly Haven scans by input name (`scan:<id>:<file>`, rock_scan.py's `scan_inputs`): the glTF,
 * its buffer, and the 1K colour, OpenGL normal and occlusion-roughness-metal maps (`rough` for a scan that ships a plain
 * roughness map instead).
 */
export function scanSources(scans: Readonly<Record<string, "arm" | "rough">>, edge: "1k" | "2k" = "1k"): Record<string, string> {
  return Object.fromEntries(Object.entries(scans).flatMap(([scan, third]) => {
    const id = `poly-haven.${scan.replaceAll("_", "-")}`;
    return [
      [`scan:${scan}:gltf`, `${id}-model-${edge}-gltf`], [`scan:${scan}:bin`, `${id}-model-bin`], [`scan:${scan}:diff`, `${id}-diff-${edge}-jpg`],
      [`scan:${scan}:normal`, `${id}-nor-gl-${edge}-jpg`], [`scan:${scan}:${third}`, `${id}-${third}-${edge}-jpg`],
    ];
  }));
}
/** The workspace file of a catalog input: `<name>.jpg` for a map, `scan-<id>-<file>.<ext>` for a scan's files (workspaces are flat). */
export function sourceFile(name: string, sourceId: string) {
  const scan = /^scan:([a-z0-9_]+):([a-z]+)$/.exec(name);
  if (!scan) return `${name}.jpg`;
  return `scan-${scan[1]}-${scan[2]}.${sourceId.split("-").at(-1)}`;
}
/** Whether a piece takes the kit's measured LOD chain (`lodChain`, limited to `lodChain.parts` when given). */
const chained = <Part extends string>(kit: BakedRockKit<Part>, part: Part) => !!kit.lodChain && (!kit.lodChain.parts || kit.lodChain.parts.includes(part));
export const bakedRockKey = (kit: BakedRockKit<string>, part: string) => `${kit.keyPrefix}.${part}`;
export const bakedRockKind = (part: string) => part.split("-")[0]!;

/** The spec of one piece's recipe run. `recipeSha256` has the `script` and each `recipeInputs` name. */
export function createBakedRockSpec<Part extends string>(kit: BakedRockKit<Part>, { part, recipeSha256, inputSha256, blenderVersion }: {
  part: Part; recipeSha256: Record<string, string>; inputSha256: Record<string, string>; blenderVersion: string;
}) {
  const inputs: { script: BlenderSpecInput } & Record<string, BlenderSpecInput> = { script: { path: fileOf(kit.recipe), sha256: recipeSha256.script! } };
  for (const [name, recipe] of Object.entries(kit.recipeInputs)) inputs[name] = { path: fileOf(recipe), sha256: recipeSha256[name]! };
  for (const [name, sourceId] of Object.entries(kit.sources)) inputs[name] = { path: sourceFile(name, sourceId), sha256: inputSha256[name]! };
  return blenderScriptSpec({ assetId: bakedRockKey(kit, part), inputs, blenderVersion, arguments: { schemaVersion: 1, part }, output: "rock.glb" });
}

/**
 * The kit's pieces built, levelled, atlased and encoded, without a bundle: for a kit whose bundle also holds pieces built
 * another way (the shrine kit's masonry, #981). `delivered` and `pieces` are in the same order.
 */
export async function bakeRockKitAssets<Part extends string>(kit: BakedRockKit<Part>, options: { outDir: string; log?: (line: string) => void }) {
  return (await buildBakedRockKit(kit, { ...options, bundle: false })) as unknown as BakedRockAssets<Part>;
}
export type BakedRockAssets<Part extends string> = {
  descriptor: { lodPolicy?: unknown; lodSelection: unknown; assets: Record<string, any>[] };
  delivered: AssetRef[]; pieces: (KitPart & { part: Part; variant: string })[]; lineage: Record<string, unknown>;
};

export async function buildBakedRockKit<Part extends string>(kit: BakedRockKit<Part>, { outDir, surface = "baked", bundle = true, log = () => {} }: {
  outDir: string; surface?: RockSurface; bundle?: boolean; log?: (line: string) => void;
}) {
  if (surface === "layered" && !kit.surface) throw new Error(`${kit.release} has no layered surface`);
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const readRecipe = kit.readRecipe ?? readBlenderRecipeSource;
  const source = await readRecipe(fileOf(kit.recipe));
  const lodSource = await readRecipe("nature_lod.py");
  const recipeFiles: Record<string, Uint8Array> = { [fileOf(kit.recipe)]: source.bytes };
  const recipeSha256: Record<string, string> = { script: source.sha256 };
  const recipeLineage: Record<string, { script: string; sha256: string }> = {};
  for (const [name, recipe] of Object.entries(kit.recipeInputs)) {
    const loaded = await readRecipe(fileOf(recipe));
    recipeFiles[fileOf(recipe)] = loaded.bytes;
    recipeSha256[name] = loaded.sha256;
    recipeLineage[name] = { script: recipe, sha256: loaded.sha256 };
  }
  const sources = JSON.parse(await readFile(path.join(ROOT, "catalog/sources.json"), "utf8"));
  const providers = JSON.parse(await readFile(path.join(ROOT, "catalog/providers.json"), "utf8"));
  const storage = JSON.parse(await readFile(path.join(ROOT, "catalog/storage.json"), "utf8"));
  const catalog = createAssetCatalog({ providers: providers.providers, sources: sources.sources });
  const files: Record<string, Uint8Array> = { ...recipeFiles };
  const inputSha256: Record<string, string> = {};
  const inputAssets: Record<string, AssetRef> = {};
  for (const [name, sourceId] of Object.entries(kit.sources)) {
    const asset = (await importAssetCatalogStorageSource({ catalog, storage, sourceId, storageRoot: ROOT, objectStoreRoot: root })).asset as AssetRef;
    const bytes = new Uint8Array(await resolveAssetObject(root, asset));
    files[sourceFile(name, sourceId)] = bytes;
    inputSha256[name] = sha256Bytes(bytes);
    inputAssets[name] = asset;
  }

  const pieces: (KitPart & { part: Part; variant: string })[] = [];
  const stepMasks: Partial<Record<Part, Document>> = {}, stepLineage: Partial<Record<Part, StepsPiece["lineage"]>> = {};
  for (const part of kit.parts) {
    log(`generate ${part}`);
    if (kit.steps?.parts.includes(part)) {
      const made = await kit.steps.build(part, { directory: path.join(root, "pieces", `${part}.steps`), cacheDirectory: path.join(root, "pieces", "steps-cache"), log });
      for (const { variant, glb } of made.levels) pieces.push({ ...await importStep(root, await plainSurface(glb, part)), observations: made.observations, part, variant });
      [stepMasks[part], stepLineage[part]] = [await new NodeIO().readBinary(made.masks), made.lineage];
      continue;
    }
    const main = await buildKitPart(root, {
      workspace: path.join(root, "pieces", `${part}.default`), files, allowedValidatorWarnings: VALIDATOR_WARNINGS,
      spec: createBakedRockSpec(kit, { part, recipeSha256, inputSha256, blenderVersion: source.blenderVersion }),
    });
    pieces.push({ ...main, part, variant: "default" });
    const sourceBytes = new Uint8Array(await resolveAssetObject(root, main.asset));
    const levels: [string, number][] = chained(kit, part)
      ?(["lod1", "lod2", "lod3"] as const).map((variant, index) => [variant, (kit.lodChain!.partRatios?.[part] ?? kit.lodChain!.ratios)[index]!] as [string, number])
      : LOD_VARIANTS.map((variant, index) => [variant, LOD_RATIOS[index]!] as [string, number]);
    for (const [variant, ratio] of levels) {
      // The policy's chain may stop once a level is irreducibly small (a floor tile may be so at LOD0); a smaller one only collapses.
      if ((variant === "lod3" || chained(kit, part)) && triangles(pieces[pieces.length - 1]!.document) <= LOD_IRREDUCIBLE_TRIANGLES) break;
      // A kit whose recipe makes its own levels (`ownLevels`) runs it with part "lod"; the others use nature_lod.py's decimate.
      // An own level takes the recipe, every recipe it loads and the source.
      const ownInputs: Record<string, BlenderSpecInput> = Object.fromEntries(Object.entries(kit.recipeInputs).map(([name, recipe]) => [name, { path: fileOf(recipe), sha256: recipeSha256[name]! }]));
      const level = await buildKitPart(root, {
        workspace: path.join(root, "pieces", `${part}.${variant}`), allowedValidatorWarnings: VALIDATOR_WARNINGS,
        files: kit.ownLevels ? { ...recipeFiles, "source.glb": sourceBytes } : { "nature_lod.py": lodSource.bytes, "source.glb": sourceBytes },
        spec: blenderScriptSpec({
          assetId: bakedRockKey(kit, part), blenderVersion: lodSource.blenderVersion, output: `${variant}.glb`,
          inputs: kit.ownLevels
            ? { script: { path: fileOf(kit.recipe), sha256: source.sha256 }, ...ownInputs, source: { path: "source.glb", sha256: sha256Bytes(sourceBytes) } }
            : { script: { path: "nature_lod.py", sha256: lodSource.sha256 }, source: { path: "source.glb", sha256: sha256Bytes(sourceBytes) } },
          arguments: kit.ownLevels ? { schemaVersion: 1, part: "lod", piece: part, level: variant, ratio } : { schemaVersion: 1, method: "decimate", ratio },
        }),
      });
      pieces.push({ ...level, part, variant });
    }
  }

  const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
  const atlased: AssetRef[] = [];
  const layered = surface === "layered" ? await layerRockSurface(kit, { root, pieces, stepMasks, files, recipeFiles, recipeSha256, source, log }) : undefined;
  if (layered) atlased.push(...layered.pieces);
  else {
    log("pack the baked maps into the atlas");
    const atlasFiles: Record<string, Uint8Array> = { ...recipeFiles };
    const atlasInputs: { script: BlenderSpecInput } & Record<string, BlenderSpecInput> = { script: { path: fileOf(kit.recipe), sha256: source.sha256 } };
    for (const [name, recipe] of Object.entries(kit.recipeInputs)) atlasInputs[name] = { path: fileOf(recipe), sha256: recipeSha256[name]! };
    kit.parts.forEach((part, index) => {
      if (kit.ownMaps?.parts.includes(part)) return;
      const material = pieces.find((piece) => piece.part === part && piece.variant === "default")!.document.getRoot().listMaterials()[0]!;
      for (const [kind, texture] of [["colour", material.getBaseColorTexture()], ["normal", material.getNormalTexture()], ["rough", material.getMetallicRoughnessTexture()]] as const) {
        const bytes = texture!.getImage()!;
        atlasFiles[`${kind}${index}.png`] = bytes;
        atlasInputs[`${kind}${index}`] = { path: `${kind}${index}.png`, sha256: sha256Bytes(bytes) };
      }
    });
    const atlas = await buildKitPart(root, {
      workspace: path.join(root, "pieces", "atlas"), files: atlasFiles, allowedValidatorWarnings: VALIDATOR_WARNINGS,
      spec: blenderScriptSpec({ assetId: `${kit.keyPrefix}.atlas`, inputs: atlasInputs, blenderVersion: source.blenderVersion, arguments: { schemaVersion: 1, part: "atlas" }, output: "atlas.glb" }),
    });
    // A recipe may pack several atlas pages (`pages`, and a `page` per rectangle), each its own material named after it.
    const { edge: atlasEdge, rects, pages } = atlas.observations as { edge: number; pages?: string[]; rects: Record<string, { x: number; y: number; edge: number; page?: number }> };
    const atlasMaterials = atlas.document.getRoot().listMaterials();
    for (const piece of pieces) {
      if (kit.ownMaps?.parts.includes(piece.part)) {
        for (const material of piece.document.getRoot().listMaterials()) material.setName(kit.ownMaps.material);
        await withLightingAttributes(piece.document);
        atlased.push((await storeAssetObject(root, { bytes: await io.writeBinary(piece.document), kind: "scene", mediaType: "model/gltf-binary" })).asset);
        continue;
      }
      // Every level moves onto its piece's rectangle of the shared maps and takes its page's material name.
      const rect = rects[piece.part]!;
      const name = pages ? pages[rect.page ?? 0]! : kit.material;
      const atlasMaterial = pages ? atlasMaterials.find((material) => material.getName() === name)! : atlasMaterials[0]!;
      const point = [0, 0];
      for (const mesh of piece.document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
        const uv = primitive.getAttribute("TEXCOORD_0")!;
        for (let i = 0; i < uv.getCount(); i += 1) {
          uv.getElement(i, point);
          uv.setElement(i, [(rect.x + point[0]! * rect.edge) / atlasEdge, (rect.y + point[1]! * rect.edge) / atlasEdge]);
        }
      }
      for (const material of piece.document.getRoot().listMaterials()) {
        if (!material.getBaseColorTexture()) continue; // a plain material beside the bake (the shrine altar's emissive inlay) keeps its own
        material.setName(name);
        material.getBaseColorTexture()!.setImage(atlasMaterial.getBaseColorTexture()!.getImage()!);
        material.getNormalTexture()!.setImage(atlasMaterial.getNormalTexture()!.getImage()!);
        material.getMetallicRoughnessTexture()!.setImage(atlasMaterial.getMetallicRoughnessTexture()!.getImage()!);
      }
      if (kit.normalMapSpace === "object") {
        for (const material of piece.document.getRoot().listMaterials()) material.setExtras({ ...material.getExtras(), ...LOD_BAKE_EXTRAS });
        withWhiteColour(piece.document);
      } else await withLightingAttributes(piece.document);
      if (kit.surfaceDetail) writeVertexMasks(piece.document, kit.surfaceDetail);
      atlased.push((await storeAssetObject(root, { bytes: await io.writeBinary(piece.document), kind: "scene", mediaType: "model/gltf-binary" })).asset);
    }
  }

  // Full detail baked onto the listed levels (#1024): their own `.baked` variants, from LOD0 as the recipe built it or,
  // with `source: "sculpt"`, from the recipe's own sculpt (part "bake"), all on the kit's baked pages. They take the kit material's surface detail (its moss mask in COLOR_0's alpha).
  const lodBake = kit.lodBake && !layered ? kit.lodBake : undefined;
  const baked = lodBake ? await bakeLodLevels(root, {
    material: lodBake.material, workspace: path.join(root, "pieces"), log,
    jobs: kit.parts.filter((part) => chained(kit, part)).flatMap((part) => {
      const own = pieces.filter((piece) => piece.part === part);
      return own.flatMap((piece): LodBakeJob[] => {
        const size = lodBake.levels[piece.variant as keyof typeof lodBake.levels];
        if (!size) return [];
        const job = { key: bakedRockKey(kit, part), level: piece.variant, variant: piece.variant, size, low: piece.asset };
        if (lodBake.source !== "sculpt") return [{ ...job, high: own[0]!.asset }];
        const inputs: Record<string, BlenderSpecInput> = Object.fromEntries([
          ...Object.entries(kit.recipeInputs).map(([name, recipe]) => [name, { path: fileOf(recipe), sha256: recipeSha256[name]! }]),
          ...Object.entries(kit.sources).map(([name, sourceId]) => [name, { path: sourceFile(name, sourceId), sha256: inputSha256[name]! }]),
        ]);
        return [{ ...job, recipe: { script: fileOf(kit.recipe), files, inputs, arguments: (settings) => ({ schemaVersion: 1, part: "bake", piece: part, ...settings }) } }];
      });
    }),
  }) : undefined;
  const bakedDetail = baked && kit.surfaceDetail?.materials[kit.material]
    ? { ...kit.surfaceDetail, materials: { ...kit.surfaceDetail.materials, ...Object.fromEntries(baked.pages.map((page) => [page.material, kit.surfaceDetail!.materials[kit.material]!])) } }
    : undefined;
  const bakedAssets: AssetRef[] = [];
  for (const level of baked?.levels ?? []) {
    if (bakedDetail) writeVertexMasks(level.document, bakedDetail);
    bakedAssets.push(await storeLodBaked(root, level));
  }


  log("measure the descriptor");
  const tan = Math.tan((LOD_REFERENCE_FOV_Y / 2) * Math.PI / 180);
  const chains: Record<string, LodChain> = {};
  const chainProblems: string[] = [];
  if (kit.lodChain) for (const part of kit.parts.filter((each) => chained(kit, each))) {
    const levels = pieces.filter((piece) => piece.part === part);
    const bounds = documentBounds(levels[0]!.document);
    const distances = kit.scaleLodDistances ? scaledLodDistances(kit.lodChain.distances, bounds) : kit.lodChain.distances;
    const unmeasured = lodChain({
      bounds, coverage: "solid",
      levels: levels.map((level, index) => ({ level: (["lod0", "lod1", "lod2", "lod3"] as const)[index]!, variant: level.variant, triangles: triangles(level.document), distance: index === levels.length - 1 ? null : distances[index]!,
        // A chain of LOD0 alone (a piece irreducibly small) is the one level every tier draws.
        ...(levels.length === 1 ? { tiers: [...LOD_TIER_NAMES] } : {}) })),
    });
    const glbs = Object.fromEntries(await Promise.all(levels.map(async (level) => [level.variant, new Uint8Array(await io.writeBinary(level.document))] as const)));
    // A piece irreducibly small at LOD0 has no level to measure against it.
    const measured = levels.length > 1 ? await measureLodSilhouettes(unmeasured, glbs, { workspace: path.join(root, "pieces", `${part}.silhouette`), assetId: bakedRockKey(kit, part) }) : { chain: unmeasured };
    const problems = [...checkLodChain(measured.chain, { impostor: "forbidden" }), ...checkLodChainDocuments(measured.chain, Object.fromEntries(levels.map((level) => [level.variant, level.document])))];
    chainProblems.push(...problems.map((problem) => `${bakedRockKey(kit, part)}: ${problem}`));
    chains[part] = measured.chain;
  }
  if (chainProblems.length) throw new Error(`the LOD chains miss the policy (docs/levels-of-detail.md#kit-lod-policy):\n${chainProblems.join("\n")}`);
  const reviewDirectory = process.env[LOD_BAKE_REVIEW_ENV];
  if (baked && reviewDirectory) {
    log(`write the baked levels' review set to ${reviewDirectory}`);
    await writeLodBakeReview(reviewDirectory, kit.parts.filter((part) => baked.levels.some((level) => level.key === bakedRockKey(kit, part))).map((part) => {
      const chain = chains[part]!, own = pieces.filter((piece) => piece.part === part);
      return {
        key: bakedRockKey(kit, part), lod0: own[0]!.document, center: chain.boundingSphere.center, radius: chain.boundingSphere.radius,
        levels: baked.levels.filter((level) => level.key === bakedRockKey(kit, part)).map((level) => {
          const index = chain.levels.findIndex((each) => each.variant === level.variant);
          return { level: level.level, distance: chain.levels[index - 1]!.referenceMaxDistance!, plain: own.find((piece) => piece.variant === level.variant)!.document, baked: level.document };
        }),
      };
    }));
  }
  const detail = kit.surfaceDetail && !layered
    ? kitSurfaceDetail(kit.surfaceDetail, Object.fromEntries(pieces.filter((piece) => piece.variant === "default").map((piece) => [bakedRockKey(kit, piece.part), piece.document])))
    : undefined;
  // The baked pages read the kit material's fields: the detail normal has faded out where they are drawn; the moss shows.
  if (detail && baked) for (const page of baked.pages) if (detail.fields.materials[kit.material]) detail.fields.materials[page.material] = detail.fields.materials[kit.material]!;
  const pageOf = (level: { cell: { page: number } }) => baked!.pages[level.cell.page]!.material;
  const convex: Partial<Record<Part, CollisionPieces>> = {};
  for (const [part, cut] of Object.entries(kit.convexPieces?.cuts ?? {}) as [Part, ConvexCut][]) {
    log(`fit ${part}'s convex collision pieces`);
    const { document, observations } = pieces.find((piece) => piece.part === part && piece.variant === "default")!;
    const cores = kit.convexPieces!.hollow?.includes(part) ? [observations.collisionMesh as ClosedMesh] : [];
    convex[part] = await convexPieces(root, { workspace: path.join(root, "pieces", `${part}.collision`), key: bakedRockKey(kit, part), document, cores, cut });
  }
  const assets = kit.parts.map((part) => {
    const levels = pieces.filter((piece) => piece.part === part && piece.variant !== "lod3");
    const bounds = documentBounds(levels[0]!.document);
    const radius = round(Math.hypot(...[0, 1, 2].map((k) => bounds.max[k]! - bounds.min[k]!)) / 2);
    const { fit, bury, collisionMesh, collisionProxies, interior } = levels[0]!.observations;
    const distances = kit.scaleLodDistances ? scaledLodDistances(kit.lodDistances, bounds) : kit.lodDistances;
    return {
      ...(chains[part] ? { lodChain: chains[part] } : {}),
      key: bakedRockKey(kit, part), role: part, kind: bakedRockKind(part), triangles: triangles(levels[0]!.document), bounds, fit, bury,
      footprint: { width: round(bounds.max[0] - bounds.min[0]), depth: round(bounds.max[2] - bounds.min[2]), height: round(bounds.max[1]) },
      ...(collisionProxies ? { collisionProxies } : collisionMesh ? { collisionMesh } : { collision: "none" }),
      ...(convex[part] ? { collisionPieces: convex[part] } : {}),
      ...(interior ? { interior } : {}),
      // Where the moss kit's top-cap lies (#1135): on the solid pieces, not on walk-on debris.
      ...(collisionMesh || collisionProxies ? mossSitesEntry(levels[0]!.document, kit.release) : {}),
      lods: {
        boundingSphere: { center: [0, 1, 2].map((k) => round((bounds.min[k]! + bounds.max[k]!) / 2)), radius },
        levels: levels.map((level, index) => {
          const distance = distances[index];
          return { variant: level.variant, triangles: triangles(level.document), minScreenSize: distance ? round(Number((radius / (distance * tan)).toFixed(4))) : 0, referenceMaxDistance: distance ?? null };
        }),
      },
      ...(detail?.entries[bakedRockKey(kit, part)] ? { surfaceDetail: detail.entries[bakedRockKey(kit, part)] } : {}),
      ...(baked?.levels.some((level) => level.key === bakedRockKey(kit, part)) ? { lodBake: { levels: baked.levels.filter((level) => level.key === bakedRockKey(kit, part)).map((level) => ({
        level: level.level, variant: level.bakedVariant, triangles: triangles(level.document), texels: level.size, material: pageOf(level),
      })) } } : {}),
    };
  });
  const descriptor = {
    schema: kit.descriptorSchema, units: "metre", up: "+Y", handedness: "right", origin: "footprint-base-center", placement: kit.placement, mossSites: MOSS_SITES_RULE,
    ...(kit.convexPieces ? { collisionPieces: CONVEX_PIECES_RULE } : {}),
    lodSelection: {
      metric: "projected-bounding-sphere-height-fraction", referenceFovYDegrees: LOD_REFERENCE_FOV_Y,
      rule: "Use the first level whose minScreenSize is at most the asset's projected bounding-sphere diameter divided by the viewport height (radius / (distance * tan(fovY / 2)), scaled by the instance scale). referenceMaxDistance is the distance in metres at which that level ends for an unscaled instance at referenceFovYDegrees.",
    },
    ...(kit.lodChain ? { lodPolicy: KIT_LOD_POLICY } : {}),
    ...(kit.normalMapSpace ? { materials: { [kit.material]: { normalMapSpace: kit.normalMapSpace }, ...(kit.ownMaps ? { [kit.ownMaps.material]: { normalMapSpace: "tangent" } } : {}) } } : {}),
    assets,
    ...(layered ? { surface: layered.descriptor } : {}),
    ...(detail ? { surfaceDetail: detail.fields } : {}),
    ...(baked ? { lodBake: { recipe: LOD_BAKE_RECIPE, rule: LOD_BAKE_RULE, pages: baked.pages } } : {}),
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: kit.descriptorAttachment, mediaType: "application/json" })).asset;

  log("encode every texture as KTX2 (ktx create)");
  const release = layered ? kit.surface!.release : kit.release;
  const delivered = await ktx2Assets(root, release, layered ? [...atlased, layered.library] : [...atlased, ...bakedAssets]);
  const lineage = {
    recipe: { script: kit.recipe, sha256: source.sha256, ...recipeLineage, lod: kit.ownLevels ? { script: kit.recipe, sha256: source.sha256 } : { script: "adapters/blender/nature_lod.py", sha256: lodSource.sha256 }, blenderVersion: source.blenderVersion },
    ...(baked ? { lodBake: baked.recipe } : {}),
    sources: Object.fromEntries(Object.entries(kit.sources).map(([name, sourceId]) => {
      const catalogued = catalog.getSource(sourceId)!;
      return [name, { sourceId, license: catalogued.license.spdx, asset: inputAssets[name] }];
    })),
    ...(kit.steps ? { steps: stepLineage } : {}),
    ...(kit.convexPieces ? { collisionPieces: await convexLineage() } : {}),
    // Which scans and scan members each piece is built from (#1139).
    ...(pieces.some((piece) => piece.observations.scans) ? {
      scans: Object.fromEntries(pieces.filter((piece) => piece.variant === "default").map((piece) => [piece.part, piece.observations.scans ?? []])),
    } : {}),
  };
  if (!bundle) return { descriptor, delivered: delivered.slice(0, pieces.length), pieces, lineage };
  const selections = pieces.map((piece, index) => ({ key: bakedRockKey(kit, piece.part), variant: piece.variant, ...(index === 0 ? { attachments: [{ name: kit.descriptorAttachment }] } : {}) }));
  for (const level of baked?.levels ?? []) selections.push({ key: level.key, variant: level.bakedVariant });
  if (layered) selections.push({ key: layered.descriptor.library.key, variant: "default" });
  const packed = await exportKitBundle(root, {
    tarName: layered ? kit.surface!.tarName : kit.tarName, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor,
    documents: Object.fromEntries(pieces.filter((piece) => piece.variant === "default").map((piece) => [piece.part, piece.document])) as Record<Part, Document>,
    lineage: { recipe: lineage.recipe, ...(baked ? { lodBake: baked.recipe } : {}), release, descriptor: descriptorAsset, ...(layered ? { surface: layered.lineage } : {}), sources: lineage.sources, ...(lineage.steps ? { steps: lineage.steps } : {}), ...(lineage.collisionPieces ? { collisionPieces: lineage.collisionPieces } : {}),...(lineage.scans ? { scans: lineage.scans } : {}) },
  };
}

/** Removes `--surface baked|layered` from `argv`; `baked` when absent. */
export function takeRockSurface(argv: string[]): RockSurface {
  const at = argv.indexOf("--surface");
  if (at < 0) return "baked";
  const surface = argv.splice(at, 2)[1] as RockSurface;
  if (!ROCK_SURFACES.includes(surface)) throw new Error(`--surface must be one of ${ROCK_SURFACES.join(", ")}`);
  return surface;
}

export function runBakedRockKitCli<Part extends string>(script: string, kit: BakedRockKit<Part>) {
  const surface = takeRockSurface(process.argv);
  return runKitCli(script, surface === "layered" ? kit.surface!.release : kit.release, (options) => buildBakedRockKit(kit, { ...options, surface }), { descriptorFile: true });
}

/** Nearest-point lookup over a cloud of points, bucketed in cubes of `cell` metres. */
function nearestPoint(points: ArrayLike<number>, cell = 0.25) {
  const buckets = new Map<string, number[]>();
  const keyOf = (x: number, y: number, z: number) => `${x},${y},${z}`;
  const at = (v: number) => Math.floor(v / cell);
  for (let i = 0; i < points.length / 3; i += 1) {
    const key = keyOf(at(points[i * 3]!), at(points[i * 3 + 1]!), at(points[i * 3 + 2]!));
    const bucket = buckets.get(key);
    if (bucket) bucket.push(i); else buckets.set(key, [i]);
  }
  return (p: readonly number[]) => {
    const [cx, cy, cz] = [at(p[0]!), at(p[1]!), at(p[2]!)];
    let best = -1, distance = Infinity;
    // Search one ring past the first hit, so a closer point in the next cube is not missed.
    for (let reach = 0, stop = Infinity; reach <= stop; reach += 1) {
      if (reach > 64) throw new Error("no mask point within 16 m of a vertex");
      for (let x = cx - reach; x <= cx + reach; x += 1) for (let y = cy - reach; y <= cy + reach; y += 1) for (let z = cz - reach; z <= cz + reach; z += 1) {
        if (Math.max(Math.abs(x - cx), Math.abs(y - cy), Math.abs(z - cz)) !== reach) continue;
        for (const i of buckets.get(keyOf(x, y, z)) ?? []) {
          const d = (points[i * 3]! - p[0]!) ** 2 + (points[i * 3 + 1]! - p[1]!) ** 2 + (points[i * 3 + 2]! - p[2]!) ** 2;
          if (d < distance) { distance = d; best = i; }
        }
      }
      if (best >= 0 && stop === Infinity) stop = reach + 1;
    }
    return { index: best, distance: Math.sqrt(distance) };
  };
}

/**
 * The layered surface: one run of the surface recipe per piece rebuilds its game mesh without the bake and carries the
 * sculpt's masks, which move onto every level of the piece by nearest vertex. The levels drop their baked maps and UVs
 * and take one untextured material; the shared library of tileable materials is one more bundle entry.
 */
async function layerRockSurface<Part extends string>(kit: BakedRockKit<Part>, { root, pieces, stepMasks, files, recipeFiles, recipeSha256, source, log }: {
  root: string; pieces: (KitPart & { part: Part; variant: string })[]; stepMasks: Partial<Record<Part, Document>>; files: Record<string, Uint8Array>; recipeFiles: Record<string, Uint8Array>;
  recipeSha256: Record<string, string>; source: { sha256: string; blenderVersion: string }; log: (line: string) => void;
}) {
  const surface = kit.surface!;
  const recipe = await (kit.readRecipe ?? readBlenderRecipeSource)(fileOf(surface.recipe));
  // A scanned piece's game mesh is cut from its scans, so the surface runs take them too.
  const scanInputs: Record<string, BlenderSpecInput> = Object.fromEntries(Object.entries(kit.sources).filter(([name]) => name.startsWith("scan:"))
    .map(([name, sourceId]) => [name, { path: sourceFile(name, sourceId), sha256: sha256Bytes(files[sourceFile(name, sourceId)]!) }]));
  const surfaceFiles: Record<string, Uint8Array> = {
    ...recipeFiles, [fileOf(surface.recipe)]: recipe.bytes, ...Object.fromEntries(Object.values(scanInputs).map((input) => [input.path, files[input.path]!])),
  };
  const script: BlenderSpecInput = { path: fileOf(surface.recipe), sha256: recipe.sha256 };
  const recipeInputs: Record<string, BlenderSpecInput> = {
    ...Object.fromEntries(Object.entries(kit.recipeInputs).map(([name, file]) => [name, { path: fileOf(file), sha256: recipeSha256[name]! }])), ...scanInputs,
  };
  const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
  const stored: AssetRef[] = [];
  let farthest = 0;
  for (const part of kit.parts) {
    log(`masks of ${part}`);
    const masks = stepMasks[part] ? { document: stepMasks[part] } : await buildKitPart(root, {
      workspace: path.join(root, "pieces", `${part}.surface`), files: surfaceFiles, use: "source", allowedValidatorWarnings: VALIDATOR_WARNINGS,
      spec: blenderScriptSpec({
        assetId: `${bakedRockKey(kit, part)}.surface`, inputs: { script, ...recipeInputs, rocks: { path: fileOf(kit.recipe), sha256: source.sha256 } },
        blenderVersion: recipe.blenderVersion, arguments: { schemaVersion: 1, part }, output: "surface.glb",
      }),
    });
    const primitive = masks.document.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
    const colour = (primitive.getAttribute("COLOR_0") ?? primitive.getAttribute("_Mask"))!;
    const nearest = nearestPoint(primitive.getAttribute("POSITION")!.getArray()!);
    for (const piece of pieces.filter((candidate) => candidate.part === part)) {
      const document = piece.document;
      for (const material of document.getRoot().listMaterials()) {
        material.setName(surface.material).setBaseColorTexture(null).setNormalTexture(null).setMetallicRoughnessTexture(null)
          .setBaseColorFactor([1, 1, 1, 1]).setRoughnessFactor(0.95).setMetallicFactor(0);
      }
      for (const texture of document.getRoot().listTextures()) texture.dispose();
      for (const mesh of document.getRoot().listMeshes()) for (const each of mesh.listPrimitives()) {
        for (const semantic of each.listSemantics()) if (semantic !== "POSITION" && semantic !== "NORMAL") each.setAttribute(semantic, null);
      }
      // Without UVs, the vertices split along UV seams join up again.
      await document.setLogger(new Logger(Logger.Verbosity.WARN)).transform(weld(), prune());
      for (const mesh of document.getRoot().listMeshes()) for (const each of mesh.listPrimitives()) {
        const position = each.getAttribute("POSITION")!;
        const count = position.getCount();
        const mask = new Uint8Array(count * 4);
        for (let i = 0, p = [0, 0, 0], c = [0, 0, 0, 0]; i < count; i += 1) {
          position.getElement(i, p);
          const found = nearest(p);
          if (piece.variant === "default") farthest = Math.max(farthest, found.distance);
          colour.getElement(found.index, c);
          for (let k = 0; k < 4; k += 1) mask[i * 4 + k] = Math.round(Math.min(1, Math.max(0, c[k]!)) * 255);
        }
        // A white COLOR_0, for the reason withLightingAttributes gives.
        each.setAttribute("COLOR_0", document.createAccessor().setType("VEC4").setArray(new Uint8Array(count * 4).fill(255)).setNormalized(true).setBuffer(position.getBuffer()));
        each.setAttribute(SURFACE_MASK_ATTRIBUTE, document.createAccessor().setType("VEC4").setArray(mask).setNormalized(true).setBuffer(position.getBuffer()));
      }
      stored.push((await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" })).asset);
    }
  }
  // The masks come from the same game mesh, so every full-detail vertex finds itself.
  if (farthest > 1e-3) throw new Error(`a full-detail vertex lies ${farthest.toFixed(4)} m from its mask: the surface recipe no longer rebuilds the game mesh`);

  log("build the shared surface library");
  const outcrop = recipeInputs.outcrop!;
  const libraryInputs: { script: BlenderSpecInput } & Record<string, BlenderSpecInput> = { script, outcrop };
  const libraryFiles: Record<string, Uint8Array> = { [script.path]: recipe.bytes, [outcrop.path]: surfaceFiles[outcrop.path]! };
  for (const name of ["rockColour", "rockHeight", "mossColour", "gravelColour"]) {
    libraryInputs[name] = { path: `${name}.jpg`, sha256: sha256Bytes(files[`${name}.jpg`]!) };
    libraryFiles[`${name}.jpg`] = files[`${name}.jpg`]!;
  }
  const library = await buildKitPart(root, {
    workspace: path.join(root, "pieces", "surface-library"), files: libraryFiles, allowedValidatorWarnings: VALIDATOR_WARNINGS,
    spec: blenderScriptSpec({ assetId: `${kit.keyPrefix}.surface-library`, inputs: libraryInputs, blenderVersion: recipe.blenderVersion, arguments: { schemaVersion: 1, part: "library" }, output: "library.glb" }),
  });
  const { tiles, edge } = library.observations as { tiles: Record<string, number>; edge: number };
  return {
    pieces: stored, library: library.asset,
    lineage: { script: surface.recipe, sha256: recipe.sha256 },
    descriptor: {
      mode: "layered", material: surface.material, maskAttribute: SURFACE_MASK_ATTRIBUTE,
      channels: { r: "soil", g: "moss", b: "grass", a: "cavity" },
      library: {
        key: `${kit.keyPrefix}.surface-library`, edge, projection: "triplanar in object space, metres per repeat as tileMetres",
        layers: Object.fromEntries(Object.entries(tiles).map(([layer, tile]) => [layer, { material: `surface.${layer}`, tileMetres: tile }])),
      },
      blend: "Start from limestone; mix in moss by the weathering's moss factor of G, soil by R and moss by B (grass), then darken toward (0.18, 0.17, 0.16) by the weathering's cavity factor times A, the order of the baked kit's bake source.",
      weathering: SURFACE_WEATHERING,
    },
  };
}
