// Build the Greyhaven Outpost building kit bundle (#366, docs/outpost-kit.md): the hand-authored geometry
// assets/authored/outpost-kit.blend, dressed with the textures and wear of adapters/blender/outpost.py:
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-outpost-kit.ts --out <directory>
// Each module variant (roofing), each scripted footing (#992), each composition's block impostor and the wear masks
// are one external.blender.script@1 run each, imported through scene.import.gltf@2. Every module's levels of detail
// are adapters/blender/lod.py decimations of it (#960, #992), and every module and composition carries a measured
// kit-lod-chain-v1 `lodChain`. Every texture then ships as KTX2 (Basis Universal), encoded by KTX-Software's `ktx`
// CLI (ASSET_TOOLING_KTX, or `ktx` on PATH). The outpost-kit-descriptor-v2 attachment combines the observations
// stored on the authored modules (proxies, openings, hinge, roof, chimney), the recipe's compositions and footings,
// the chains and bounds measured on the imported GLBs. <directory> becomes the object-store root; the bundle is
// exported to <directory>/bundle and packed to <directory>/outpost.kit.tar.
import path from "node:path";
import { mkdir } from "node:fs/promises";
import { Document, Logger, NodeIO } from "@gltf-transform/core";
import { cloneDocument, prune, tangents, unweld, weld } from "@gltf-transform/functions";
import { generateTangents } from "mikktspace";
import type { TextureEncoding } from "./pack-downloads.ts";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import type { AssetRef } from "../src/operations.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { readAuthoredBlenderSource, readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { executeGltfProductionImportOperation } from "../src/gltf-production-operations.js";
import {
  buildKitPart, byKey, documentBounds, exportKitBundle, kitEntry, ktx2Asset, round, runKitCli, single, triangles, withKtx2Cache, type KitPart,
} from "../src/kit-bundle.js";
import {
  checkLodChain, checkLodChainDocuments, KIT_LOD_POLICY, LOD_IRREDUCIBLE_TRIANGLES, LOD_TIER_NAMES, lodChain, type LodChain, type LodLevelName,
} from "../src/kit-lod-policy.js";
import { measureLodSilhouettes } from "../src/kit-lod-silhouette.js";
import { generateLodLevel } from "../src/lod-recipe.js";

/** The hand-authored modules (assets/authored/outpost-kit.blend). */
export const OUTPOST_MODULES = [
  "wall", "wall-half", "wall-window", "wall-door", "door", "corner", "gable", "roof", "roof-half", "roof-verge", "chimney",
  // The 8 x 7 m two-room farmhouse (#685): the 7 m span's gable and roof, a hearth wall and an interior partition.
  "gable-wide", "roof-wide", "roof-wide-verge", "wall-hearth", "partition-door",
] as const;
export type OutpostModule = (typeof OUTPOST_MODULES)[number];
/**
 * The slope footings (#992), scripted by the recipe: a socle under a 2 m wall, a 1 m half, an outer corner and round the
 * chimney's foot, each in
 * 0.5 m heights down to 4 m (`<kind>-<cm>`), and door steps of 1-4 treads (`steps-<n>`).
 */
export const OUTPOST_FOUNDATION_HEIGHTS = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4] as const;
export const OUTPOST_FOUNDATION_KINDS = ["foundation", "foundation-half", "foundation-corner", "foundation-chimney"] as const;
export const OUTPOST_STEP_TREADS = [1, 2, 3, 4] as const;
export type OutpostFooting = `${(typeof OUTPOST_FOUNDATION_KINDS)[number]}-${string}` | `steps-${number}`;
const cm = (height: number) => String(Math.round(height * 100)).padStart(3, "0");
export const OUTPOST_FOOTINGS: readonly OutpostFooting[] = [
  ...OUTPOST_FOUNDATION_HEIGHTS.flatMap((height) => OUTPOST_FOUNDATION_KINDS.map((kind) => `${kind}-${cm(height)}` as OutpostFooting)),
  ...OUTPOST_STEP_TREADS.map((treads) => `steps-${treads}` as OutpostFooting),
];
export type OutpostPart = OutpostModule | OutpostFooting;
export const OUTPOST_PARTS: readonly OutpostPart[] = [...OUTPOST_MODULES, ...OUTPOST_FOOTINGS];
/** The compositions, each with a block impostor `impostor-<composition>` as the last level of its chain (#992). */
export const OUTPOST_COMPOSITIONS = ["house", "smithy", "farmhouse"] as const;
export type OutpostComposition = (typeof OUTPOST_COMPOSITIONS)[number];
export const outpostImpostor = (composition: OutpostComposition) => `impostor-${composition}` as const;
type Impostor = ReturnType<typeof outpostImpostor>;
/** Roof modules and impostors also ship a `slate` variant; their `default` is shingle. */
export const OUTPOST_ROOF_PARTS: readonly OutpostPart[] = ["roof", "roof-half", "roof-verge", "roof-wide", "roof-wide-verge"];
export const OUTPOST_ROOF_VARIANTS = { default: "shingle", slate: "slate" } as const;
/**
 * Wear ships as data, not as baked variants: the `outpost.kit.wear-masks` entry holds one mask per texture
 * (plaster, wood, stone, shingle, slate) as the base colour of material `outpost-wear-<texture>`, which a consumer's
 * shader blends over the pristine maps at any wear in [0, 1] (docs/outpost-kit.md#wear-masks). Every wear level then
 * shares one material. The recipe still bakes any `wear` for a live Blender session.
 */
export const OUTPOST_WEAR_MASKS = "wear-masks";
export const OUTPOST_WEAR_TEXTURES = ["plaster", "wood", "stone", "shingle", "slate"] as const;
/**
 * The KTX2 encoding per texture slot, each with a full mip chain (`ktxArguments`, scripts/pack-downloads.ts): colour
 * ETC1S sRGB, ORM ETC1S linear, normals UASTC; the wear masks UASTC linear, since their channels are thresholds that
 * ETC1S's shared endpoints would smear into one another.
 */
export const OUTPOST_KTX2 = { wearMask: "uastc" } as const satisfies Record<string, TextureEncoding>;
/** The kit's hand-authored geometry (Git LFS): one collection per module, edited in Blender. */
export const OUTPOST_GEOMETRY = "assets/authored/outpost-kit.blend";
export const OUTPOST_KEY_PREFIX = "outpost.kit";
export const OUTPOST_VARIANT = "default";
export const OUTPOST_DESCRIPTOR_SCHEMA = "outpost-kit-descriptor-v2";
export const OUTPOST_DESCRIPTOR_ATTACHMENT = "outpost-descriptor";
/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const OUTPOST_RELEASE = "outpost-kit";
export const OUTPOST_TAR_NAME = "outpost.kit.tar";
export const OUTPOST_GRID = {
  module: 2, halfModule: 1, wallHeight: 3.6, wallThickness: 0.32, plinthHeight: 0.5,
  span: 6, pitchDegrees: 30, eaveOverhang: 0.35, vergeOverhang: 0.3,
} as const;
/** The footings' grid (#992): socle heights, the socle's face and its chamfer, and the steps' treads. */
export const OUTPOST_FOOTING_GRID = {
  foundationHeights: OUTPOST_FOUNDATION_HEIGHTS, socleProjection: 0.08, socleChamfer: 0.06,
  stepTreads: OUTPOST_STEP_TREADS, stepRise: 0.25, stepGoing: 0.3, stepWidth: 1.24,
} as const;
/** Triangle ceilings per module, for the Greyhaven camera (12 m, 0.42 rad pitch, 50 degree fov). */
export const OUTPOST_TRIANGLE_BUDGET: Record<OutpostModule, number> = {
  wall: 500, "wall-half": 400, "wall-window": 800, "wall-door": 800, door: 300, corner: 200, gable: 400,
  roof: 500, "roof-half": 450, "roof-verge": 450, chimney: 400,
  "gable-wide": 400, "roof-wide": 500, "roof-wide-verge": 500, "wall-hearth": 1000, "partition-door": 800,
};
/** Every footing is irreducible: at most this many triangles, so it needs no further level. */
export const OUTPOST_FOOTING_TRIANGLE_BUDGET = LOD_IRREDUCIBLE_TRIANGLES;
/** The block impostor's ceiling, the policy's IMPOSTOR_MAX_TRIANGLES. */
export const OUTPOST_IMPOSTOR_TRIANGLES = 32;
/**
 * Levels of detail (#960, #992): lod1 is lod.py's edge collapse of LOD0 to 45 % of its triangles. lod2 and lod3 are
 * relief cards the recipe builds from each module's frame and observations (wall slabs with their openings and, in
 * lod2, the timber frame's plinth, rails, plate and posts proud of the plaster; roof slabs, in lod2 stepped in courses
 * under a ridge cap; the chimney's stepped boxes, in lod3 tapered), all baked onto one shared page, material
 * `outpost-far` (the `far-levels` run). A collapse cannot take these timber-framed modules further and keep their
 * shape. LOD0, lod1, lod2 and lod3 end at these distances (metres, on the high tier at the 60 degree reference) for
 * every module and every composition, so a building switches as one whatever a consumer selects per; a composition's
 * block impostor follows lod3.
 */
export const OUTPOST_LOD1_RATIO = 0.45;
export const OUTPOST_FAR_LEVELS = "far-levels";
export const OUTPOST_LOD_DISTANCES = [60, 150, 300, 600] as const;
const LEVELS = ["lod0", "lod1", "lod2", "lod3"] as const satisfies readonly LodLevelName[];
type MeshLevel = (typeof LEVELS)[number];
/** The bundle variant of `variant` (default or slate) at `level`: `lod2`, `slate.lod2`. */
export const outpostLevelVariant = (variant: string, level: MeshLevel) => level === "lod0" ? variant : variant === OUTPOST_VARIANT ? level : `${variant}.${level}`;
/**
 * MikkTSpace tangents on every primitive of a coarser level (#1009): lod.py's collapse and the far cards' export carry
 * none, and a consumer's lit material needs them for its normal maps. Triangles the collapse made degenerate get no
 * tangent from MikkTSpace; any unit vector across the normal is valid for them.
 */
export async function withTangents(document: Document) {
  await document.transform(unweld(), tangents({ generateTangents, overwrite: true }), weld());
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const normal = primitive.getAttribute("NORMAL"), tangent = primitive.getAttribute("TANGENT");
    if (!normal || !tangent) throw new Error(`${mesh.getName()}: a primitive without normals or UVs gets no tangents`);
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
  return document;
}

/** `document` with `withTangents`, stored and imported. */
async function storeWithTangents(root: string, document: Document) {
  const stored = (await storeAssetObject(root, { bytes: await new NodeIO().writeBinary(await withTangents(document)), kind: "mesh", mediaType: "model/gltf-binary" })).asset;
  return single(await executeGltfProductionImportOperation(root, { inputs: { source: stored }, parameters: { policy: { allowedValidatorWarnings: [] } } }));
}

const isFooting = (part: string): part is OutpostFooting => (OUTPOST_FOOTINGS as readonly string[]).includes(part);
const category = (part: OutpostPart) => {
  if (part.startsWith("steps-")) return "steps";
  if (isFooting(part)) return "foundation";
  return ({
    wall: "wall", "wall-half": "wall", "wall-window": "wall", "wall-door": "wall", door: "door", corner: "corner",
    gable: "wall", roof: "roof", "roof-half": "roof", "roof-verge": "roof", chimney: "chimney",
    "gable-wide": "wall", "roof-wide": "roof", "roof-wide-verge": "roof", "wall-hearth": "wall", "partition-door": "wall",
  } as const)[part as OutpostModule];
};
export const outpostTriangleBudget = (part: OutpostPart) => isFooting(part) ? OUTPOST_FOOTING_TRIANGLE_BUDGET : OUTPOST_TRIANGLE_BUDGET[part as OutpostModule];
/** Recipe observations copied into the descriptor when a module declares them. */
const EXTRAS = ["module", "window", "doorway", "mount", "hinge", "leafBounds", "roof", "span", "smoke", "footing", "steps", "impostor"] as const;

export const outpostKey = (part: OutpostPart | Impostor) => `${OUTPOST_KEY_PREFIX}.${part}`;

export function createOutpostAssetSpec({ part, roof, wear, scriptSha256, commonSha256, kitSha256, blenderVersion }: {
  part: OutpostPart | Impostor | typeof OUTPOST_WEAR_MASKS | typeof OUTPOST_FAR_LEVELS; roof?: "shingle" | "slate" | undefined; wear?: number | undefined; scriptSha256: string; commonSha256: string; kitSha256: string; blenderVersion: string;
}) {
  return blenderScriptSpec({
    assetId: `${OUTPOST_KEY_PREFIX}.${part}`,
    inputs: { script: { path: "outpost.py", sha256: scriptSha256 }, common: { path: "kit_common.py", sha256: commonSha256 }, kit: { path: "outpost-kit.blend", sha256: kitSha256 } },
    blenderVersion, arguments: { schemaVersion: 1, part, ...(roof ? { roof } : {}), ...(wear ? { wear } : {}) }, output: "outpost.glb",
  });
}

type Run = { part: OutpostPart | Impostor; variant: string; roof?: "slate" };
type Built = KitPart & Run;
type Level = { level: MeshLevel; variant: string; asset: AssetRef; document: Document };

/** Every bundle variant of one module or impostor: the default, and for roof modules and impostors also slate. */
export function outpostRuns(part: OutpostPart | Impostor): Run[] {
  const slate = OUTPOST_ROOF_PARTS.includes(part as OutpostPart) || part.startsWith("impostor-");
  return [{ part, variant: OUTPOST_VARIANT }, ...(slate ? [{ part, variant: "slate", roof: "slate" as const }] : [])];
}

type Item = { key: string; variant: string; translation: number[]; yawDegrees: number };

/**
 * One single-sided, untextured document of `placed` documents, each moved by its item's yaw about +Y and translation:
 * what a composition covers at one level, for its silhouette.
 */
export function composeDocument(placed: { document: Document; translation: readonly number[]; yawDegrees: number; scale?: readonly number[] | undefined }[]): Document {
  const composed = new Document();
  const buffer = composed.createBuffer();
  const material = composed.createMaterial("composition").setDoubleSided(false);
  const mesh = composed.createMesh("composition");
  for (const { document, translation, yawDegrees, scale = [1, 1, 1] } of placed) {
    const a = (yawDegrees * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    for (const node of document.getRoot().listNodes()) {
      const source = node.getMesh();
      if (!source) continue;
      const m = node.getWorldMatrix();
      for (const primitive of source.listPrimitives()) {
        const position = primitive.getAttribute("POSITION")!, p: number[] = [0, 0, 0];
        const out = new Float32Array(position.getCount() * 3);
        for (let i = 0; i < position.getCount(); i += 1) {
          position.getElement(i, p);
          const w = [0, 1, 2].map((k) => m[k]! * p[0]! + m[4 + k]! * p[1]! + m[8 + k]! * p[2]! + m[12 + k]!);
          out.set([w[0]! * scale[0]! * c + w[2]! * scale[2]! * s + translation[0]!, w[1]! * scale[1]! + translation[1]!, -w[0]! * scale[0]! * s + w[2]! * scale[2]! * c + translation[2]!], i * 3);
        }
        const indices = primitive.getIndices();
        const index = indices ? Uint32Array.from(indices.getArray()!) : Uint32Array.from({ length: position.getCount() }, (_, i) => i);
        mesh.addPrimitive(composed.createPrimitive().setMaterial(material)
          .setAttribute("POSITION", composed.createAccessor().setType("VEC3").setArray(out).setBuffer(buffer))
          .setIndices(composed.createAccessor().setType("SCALAR").setArray(index).setBuffer(buffer)));
      }
    }
  }
  composed.createScene("composition").addChild(composed.createNode("composition").setMesh(mesh));
  return composed;
}

/** `lodChain` of levels ending at OUTPOST_LOD_DISTANCES; a chain of one level is drawn by every tier. */
function outpostChain(bounds: { min: readonly number[]; max: readonly number[] }, levels: { level: LodLevelName; variant: string; triangles: number }[]): LodChain {
  return lodChain({
    bounds, coverage: "solid",
    levels: levels.map((level, index) => ({
      ...level, distance: index === levels.length - 1 ? null : OUTPOST_LOD_DISTANCES[index]!,
      ...(levels.length === 1 ? { tiers: [...LOD_TIER_NAMES] } : {}),
    })),
  });
}

const roundChain = (chain: LodChain): LodChain => ({
  ...chain, boundingSphere: { center: chain.boundingSphere.center.map(round), radius: round(chain.boundingSphere.radius) },
});

export async function buildOutpostKit({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const source = await readBlenderRecipeSource("outpost.py");
  const common = await readBlenderRecipeSource("kit_common.py");
  const kit = await readAuthoredBlenderSource(OUTPOST_GEOMETRY);
  const files = { "outpost.py": source.bytes, "kit_common.py": common.bytes, "outpost-kit.blend": kit.bytes };
  const shas = { scriptSha256: source.sha256, commonSha256: common.sha256, kitSha256: kit.sha256, blenderVersion: source.blenderVersion };
  const runs = [...OUTPOST_PARTS.flatMap(outpostRuns), ...OUTPOST_COMPOSITIONS.flatMap((composition) => outpostRuns(outpostImpostor(composition)))];
  const built: Built[] = [];
  for (const run of runs) {
    log(`generate ${run.part} ${run.variant} (external.blender.script@1 outpost recipe, scene.import.gltf@2)`);
    built.push({ ...run, ...await buildKitPart(root, {
      workspace: path.join(root, "outpost", `${run.part}.${run.variant}`), files, spec: createOutpostAssetSpec({ part: run.part, roof: run.roof, ...shas }),
    }) });
  }
  log(`generate ${OUTPOST_WEAR_MASKS} (external.blender.script@1 outpost recipe, scene.import.gltf@2)`);
  const masks = await buildKitPart(root, {
    workspace: path.join(root, "outpost", OUTPOST_WEAR_MASKS), files, spec: createOutpostAssetSpec({ part: OUTPOST_WEAR_MASKS, ...shas }),
  });
  const find = (part: string, variant = OUTPOST_VARIANT) => built.find((b) => b.part === part && b.variant === variant)!;

  // Far levels: one run lays every authored module variant's lod2 and lod3 relief card on the shared outpost-far page;
  // each card becomes its own entry, the page stored once.
  log(`generate ${OUTPOST_FAR_LEVELS} (external.blender.script@1 outpost recipe, scene.import.gltf@2)`);
  const far = await buildKitPart(root, {
    workspace: path.join(root, "outpost", OUTPOST_FAR_LEVELS), files, spec: createOutpostAssetSpec({ part: OUTPOST_FAR_LEVELS, ...shas }),
  });
  const cards = new Map<string, { asset: AssetRef; document: Document }>();
  for (const card of far.observations.cards as { part: string; variant: string; level: MeshLevel }[]) {
    const name = `far|${card.part}|${card.variant}|${card.level}`;
    const own = cloneDocument(far.document).setLogger(new Logger(Logger.Verbosity.WARN));
    for (const scene of own.getRoot().listScenes()) for (const node of scene.listChildren()) if (node.getName() !== name) node.dispose();
    await own.transform(prune());
    const kept = own.getRoot().listScenes()[0]!.listChildren();
    if (kept.length !== 1) throw new Error(`${name}: the far-levels GLB has ${kept.length} roots of that name`);
    kept[0]!.setName(`outpost.${card.part}`);
    const asset = await storeWithTangents(root, own);
    cards.set(`${card.part}#${card.variant}#${card.level}`, { asset, document: await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, asset))) });
  }

  // Levels: lod1 is lod.py's collapse of LOD0 (OUTPOST_LOD1_RATIO), lod2 and lod3 the module's cards where it has them.
  const levels = new Map<string, Level[]>();   // `${part}#${variant}` -> lod0 and its levels
  for (const b of built.filter((item) => !item.part.startsWith("impostor-"))) {
    const own: Level[] = [{ level: "lod0", variant: b.variant, asset: b.asset, document: b.document }];
    if (triangles(b.document) > LOD_IRREDUCIBLE_TRIANGLES) {
      const variant = outpostLevelVariant(b.variant, "lod1");
      log(`lod1 of ${b.part} ${b.variant} (lod.py, ratio ${OUTPOST_LOD1_RATIO})`);
      const lod = await generateLodLevel(root, b.asset, OUTPOST_LOD1_RATIO, `${b.part}.${variant}`);
      const decimated = await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, lod.glb)));
      const asset = await storeWithTangents(root, decimated.setLogger(new Logger(Logger.Verbosity.WARN)));
      own.push({ level: "lod1", variant, asset, document: await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, asset))) });
      for (const level of ["lod2", "lod3"] as const) {
        const card = cards.get(`${b.part}#${b.variant}#${level}`);
        if (card) own.push({ level, variant: outpostLevelVariant(b.variant, level), ...card });
      }
    }
    levels.set(`${b.part}#${b.variant}`, own);
  }
  const glb = async (asset: AssetRef) => new Uint8Array(await resolveAssetObject(root, asset));

  // Every module's levels. A module is a part of a layout, its ends open against its neighbours, so the policy's
  // chain (silhouettes, switches, tiers) belongs to the layouts below; a module lists its levels, each at most half
  // the one before, and the slate roofs' match the shingle ones.
  const moduleLevels = new Map<OutpostPart, { level: MeshLevel; variant: string; triangles: number }[]>();
  for (const part of OUTPOST_PARTS) {
    const own = levels.get(`${part}#${OUTPOST_VARIANT}`)!.map(({ level, variant, document }) => ({ level, variant, triangles: triangles(document) }));
    for (const variant of outpostRuns(part).slice(1)) {
      const counts = levels.get(`${part}#${variant.variant}`)!.map((level) => triangles(level.document));
      if (canonicalJson(counts) !== canonicalJson(own.map((level) => level.triangles))) throw new Error(`${part}: the ${variant.variant} levels (${counts}) differ from the default's`);
    }
    own.forEach((level, index) => {
      if (index && level.triangles > own[index - 1]!.triangles / 2) throw new Error(`${outpostKey(part)}: ${level.level} has ${level.triangles} triangles, more than half of ${own[index - 1]!.level}'s`);
    });
    moduleLevels.set(part, own);
  }
  const silhouettes: Record<string, unknown> = {};

  // Compositions: each level draws every item at that level (or its last, if its chain stops sooner), then the block.
  log("measure every composition's levels and block impostor against LOD0 (lod_silhouette.py)");
  const compositions = structuredClone(find("wall").observations.compositions) as Record<OutpostComposition, Record<string, any>>;
  const compositeDocuments = {} as Record<OutpostComposition, Record<string, Document>>;
  for (const name of OUTPOST_COMPOSITIONS) {
    const composition = compositions[name]!;
    const items = composition.items as Item[];
    const own = (item: Item) => levels.get(`${item.key.slice(OUTPOST_KEY_PREFIX.length + 1)}#${item.variant}`)!;
    const itemLevels = Object.fromEntries(LEVELS.map((level, index) => [level, items.map((item) => own(item)[Math.min(index, own(item).length - 1)]!.level)]));
    const documents: Record<string, Document> = {};
    const bytes: Record<string, Uint8Array> = {};
    const chainLevels: { level: LodLevelName; variant: string; triangles: number }[] = [];
    for (const [index, level] of LEVELS.entries()) {
      const variant = level === "lod0" ? OUTPOST_VARIANT : level;
      documents[variant] = composeDocument(items.map((item, at) => ({
        document: own(item).find((entry) => entry.level === itemLevels[level]![at])!.document, translation: item.translation, yawDegrees: item.yawDegrees,
      })));
      bytes[variant] = await new NodeIO().writeBinary(documents[variant]!);
      chainLevels.push({ level: index ? level : "lod0", variant, triangles: triangles(documents[variant]!) });
    }
    const roofVariant = items.find((item) => OUTPOST_ROOF_PARTS.includes(item.key.slice(OUTPOST_KEY_PREFIX.length + 1) as OutpostPart))!.variant;
    const impostor = find(outpostImpostor(name), roofVariant);
    documents.impostor = impostor.document;
    bytes.impostor = await glb(impostor.asset);
    chainLevels.push({ level: "impostor", variant: "impostor", triangles: triangles(impostor.document) });
    const measured = await measureLodSilhouettes(outpostChain(documentBounds(documents[OUTPOST_VARIANT]!), chainLevels), bytes, {
      workspace: path.join(root, "silhouettes", name), assetId: `${OUTPOST_KEY_PREFIX}.${name}`,
    });
    const problems = [...checkLodChain(measured.chain, { impostor: "required" }), ...checkLodChainDocuments(measured.chain, documents)];
    if (problems.length) throw new Error(`${OUTPOST_KEY_PREFIX}.${name}: the composition's LOD chain misses the policy:\n${problems.join("\n")}`);
    silhouettes[`${OUTPOST_KEY_PREFIX}.${name}`] = { script: measured.script, observations: measured.observations };
    composition.lodChain = roundChain(measured.chain);
    composition.itemLevels = Object.fromEntries(LEVELS.slice(1).map((level) => [level, itemLevels[level]]));
    composition.impostor = { key: outpostKey(outpostImpostor(name)) };
    compositeDocuments[name] = documents;
  }

  log("encode every texture as KTX2 (ktx create)");
  const allLevels = [...levels.values()].flat();
  const impostors = built.filter((b) => b.part.startsWith("impostor-"));
  const { delivered, maskAsset } = await withKtx2Cache("outpost-kit", async (cache) => {
    const delivered = new Map<AssetRef, AssetRef>();
    for (const asset of [...allLevels.map((level) => level.asset), ...impostors.map((b) => b.asset)]) delivered.set(asset, await ktx2Asset(root, asset, cache));
    // The wear masks' base colour is data.
    return { delivered, maskAsset: await ktx2Asset(root, masks.asset, cache, { slotEncoding: () => OUTPOST_KTX2.wearMask }) };
  });

  log("measure the outpost-kit descriptor");
  const assets = [
    ...OUTPOST_PARTS.map((part) => {
      const main = find(part);
      const entry = kitEntry({ key: outpostKey(part), role: part, fields: { category: category(part), parentName: `outpost.${part}` }, extras: EXTRAS, ...main });
      if (OUTPOST_ROOF_PARTS.includes(part)) {
        entry.variants = built.filter((b) => b.part === part).map((b) => ({ variant: b.variant, material: b.observations.roofMaterial, triangles: triangles(b.document) }));
      }
      entry.levels = moduleLevels.get(part);
      return entry;
    }),
    ...OUTPOST_COMPOSITIONS.map((name) => {
      const part = outpostImpostor(name);
      const entry = kitEntry({ key: outpostKey(part), role: part, fields: { category: "impostor", parentName: `outpost.${part}` }, extras: EXTRAS, ...find(part) });
      entry.variants = built.filter((b) => b.part === part).map((b) => ({ variant: b.variant, material: b.observations.roofMaterial, triangles: triangles(b.document) }));
      return entry;
    }),
  ].sort(byKey);
  const descriptor = {
    schema: OUTPOST_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", facing: "+Z", handedness: "right", origin: "module-anchor",
    grid: OUTPOST_GRID, footings: OUTPOST_FOOTING_GRID, lodPolicy: KIT_LOD_POLICY, assets, compositions,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: "outpost-descriptor", mediaType: "application/json" })).asset;

  const bundled = [
    ...[...levels.entries()].flatMap(([id, own]) => own.map((level) => ({ part: id.split("#")[0]!, variant: level.variant, asset: level.asset }))),
    ...impostors.map((b) => ({ part: b.part, variant: b.variant, asset: b.asset })),
  ];
  const selections = [...bundled.map((b) => ({
    key: `${OUTPOST_KEY_PREFIX}.${b.part}`, variant: b.variant,
    ...(b.part === "wall" && b.variant === OUTPOST_VARIANT ? { attachments: [{ name: OUTPOST_DESCRIPTOR_ATTACHMENT }] } : {}),
  })), { key: `${OUTPOST_KEY_PREFIX}.${OUTPOST_WEAR_MASKS}`, variant: OUTPOST_VARIANT }];
  const packed = await exportKitBundle(root, {
    tarName: OUTPOST_TAR_NAME, log,
    invocation: {
      parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections },
      inputs: { assets: [...bundled.map((b) => delivered.get(b.asset)!), maskAsset], attachments: [descriptorAsset] },
    },
  });
  return {
    ...packed, descriptor, compositeDocuments,
    documents: Object.fromEntries(OUTPOST_PARTS.map((part) => [part, find(part).document])) as Record<OutpostPart, Document>,
    levels: Object.fromEntries([...levels.entries()].map(([id, own]) => [id, Object.fromEntries(own.map((level) => [level.variant, level.document]))])) as Record<string, Record<string, Document>>,
    impostors: Object.fromEntries(impostors.map((b) => [`${b.part}#${b.variant}`, b.document])) as Record<string, Document>,
    lineage: {
      recipe: {
        script: "adapters/blender/outpost.py", sha256: source.sha256, common: { script: "adapters/blender/kit_common.py", sha256: common.sha256 },
        geometry: { file: OUTPOST_GEOMETRY, sha256: kit.sha256 }, blenderVersion: source.blenderVersion,
      },
      release: OUTPOST_RELEASE,
      parts: Object.fromEntries([...bundled.map((b) => [`${b.part}.${b.variant}`, delivered.get(b.asset)!] as const), [OUTPOST_WEAR_MASKS, maskAsset] as const]),
      silhouettes, farLevels: far.asset,
      descriptor: descriptorAsset,
    },
  };
}

if (import.meta.main) await runKitCli("scripts/build-outpost-kit.ts", "outpost", buildOutpostKit, { descriptorFile: true });
