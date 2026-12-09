// Build the humanoid garment library (#846, mmorpg#1338, docs/humanoid-clothing.md): its meshes, textures and colour
// palette, published as one rolling release:
//   bun scripts/build-humanoid-clothing.ts [--textures full|half] --out <directory>
// - Meshes: per figure it imports the catalogued CC0 Quaternius Ranger and Peasant outfits and the Universal Base
//   Characters body (scripts/ranger-sources.ts; the woman with her rest proportions), composes them over the generic
//   body's head and regions on the one humanoid rig, models the commoner garments and footwear and the class
//   outfits, plates and drop armour over it (adapters/blender/commoner_garments.py, class_garments.py), authors the body's age, build and physique keys on all of it in one Blender
//   run and cuts every garment mesh into its own scene. A Quaternius face gets its material zone from the outfit's
//   painting under it and its UVs are rescaled island by island to metres, so any tileable texture fits; the commoner
//   meshes come with their zones (materials named after them) and UVs in metres.
// - Textures: adapters/blender/garment_textures.py paints the tileable surfaces; their colour is neutralised (colour is
//   the palette's) and each family's textures are stacked, in order, in one entry.
// - Colours: the palette in scripts/humanoid-clothing-library.ts.
// - Levels of detail (#995): every garment variant also gets a `<figure>.lods` entry, its index-only lod1-lod3 over the
//   shipped LOD0 (scripts/humanoid-lods.ts) sharing LOD0's vertex resource, and its measured kit-lod-chain-v1 chain in the
//   descriptor, over LOD0 as shipped.
// - Full-detail budgets (#1003): each garment mesh's LOD0 within its ceiling (GARMENT_LOD0_TRIANGLES), simplified and
//   compacted after the cut where the recipe or the Quaternius mesh is still over it (scripts/humanoid-lods.ts budgetPiece).
import path from "node:path";
import pLimit from "p-limit";
import { mkdir } from "node:fs/promises";
import { Document, NodeIO, type Primitive } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { cloneDocument, prune } from "@gltf-transform/functions";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { blenderScriptSpec, runBlenderRecipe } from "../src/blender-recipe-run.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { BODY_REGIONS, bodyRegionNode } from "../src/humanoid-body-regions.js";
import { encodeRgba8Image, parseRgba8Image, RGBA8_IMAGE_MEDIA_TYPE, type Rgba8Image } from "../src/image-rgba8.js";
import { exportKitBundle, ktx2Asset, runKitCli, triangles, withKtx2Cache } from "../src/kit-bundle.js";
import { slotKtx2Encoding } from "../src/ktx2-encodings.js";
import type { AssetRef } from "../src/operations.js";
import { RANGER_FIGURES, RANGER_PEASANT_OUTFITS, type RangerFigure } from "../src/ranger-figure.js";
import { cachedImageDecode, cachedImageEncodePng } from "./cached-operations.ts";
import { reshapeGarment, type GarmentReshape } from "./garment-reshape.ts";
import { bodySurface, budgetPiece, garmentLevels, HUMANOID_BUDGET_KEEP_PART_TRIANGLES, HUMANOID_LOD_POLICY, humanoidIo, humanoidLevelsVariant, pieceLodFields, type BodySurface, type PieceBudget } from "./humanoid-lods.ts";
import { CLOTHING_FIGURES, CLOTHING_JOINT_COUNT, clothingSources, garmentDocument, keyedGarments, orderedRegions, single } from "./clothing-fit.ts";
import {
  CLASS_MESHES, COMMONER_MESHES, GARMENT_FAMILIES, GARMENT_LOD0_TRIANGLES, HUMANOID_FIGURE_BUDGETS, isModelled, GARMENT_MESHES, GARMENT_PALETTE, GARMENT_TEXTURES, GARMENT_ZONES, HUMANOID_CLOTHING_DESCRIPTOR_ATTACHMENT,
  HUMANOID_CLOTHING_DESCRIPTOR_SCHEMA, HUMANOID_CLOTHING_RELEASE, HUMANOID_CLOTHING_TAR_NAME, OUTFIT_ATLASES, TEXTURE_SIZE, TEXTURES_VARIANT, familyTexturesKey,
  garmentMeshKey, zoneOf, type GarmentFamily, type GarmentZone,
} from "./humanoid-clothing-library.ts";

type Json = Record<string, any>;
type Variant = { figure: RangerFigure; asset: AssetRef; nodes: string[]; zones: Record<string, number>; budget: PieceBudget };
const toLinear = (c: number) => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= .0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - .055);
const round4 = (value: number) => Math.round(value * 1e4) / 1e4 + 0;
const FAMILY_ORDER = GARMENT_FAMILIES.map(({ id }) => id) as GarmentFamily[];

/**
 * A texture's colour turned to neutral shading: each texel's linear luminance over the texture's 99th percentile (so
 * the brightest thread is white). Returns the image and its mean shade (linear), which scales a tint on average.
 */
export function neutralShade(image: Rgba8Image) {
  const { width, height, pixels } = image;
  const luminance = new Float64Array(width * height);
  for (let index = 0; index < width * height; index += 1) {
    luminance[index] = .2126 * toLinear(pixels[index * 4]! / 255) + .7152 * toLinear(pixels[index * 4 + 1]! / 255) + .0722 * toLinear(pixels[index * 4 + 2]! / 255);
  }
  const top = [...luminance].sort((a, b) => a - b)[Math.floor(luminance.length * .99)]! || 1;
  const out = new Uint8Array(pixels.length);
  let sum = 0;
  for (let index = 0; index < width * height; index += 1) {
    const grey = Math.min(1, luminance[index]! / top);
    const encoded = Math.round(toSrgb(grey) * 255);
    out[index * 4] = out[index * 4 + 1] = out[index * 4 + 2] = encoded;
    out[index * 4 + 3] = 255;
    sum += toLinear(encoded / 255);
  }
  return { image: { width, height, pixels: out }, meanShade: round4(sum / (width * height)) };
}

/**
 * Rescales a primitive's UVs island by island (islands: triangles joined by shared vertices) so one unit is one metre
 * on the garment at rest: a tileable texture then has the same size on every garment. Returns the islands' count.
 */
function uvToMetres(document: Document, primitive: Primitive) {
  const position = primitive.getAttribute("POSITION")!, uv = primitive.getAttribute("TEXCOORD_0")!, indices = primitive.getIndices()!.getArray()!;
  const parent = Array.from({ length: position.getCount() }, (_, index) => index);
  const find = (a: number): number => { while (parent[a] !== a) { parent[a] = parent[parent[a]!]!; a = parent[a]!; } return a; };
  for (let t = 0; t < indices.length; t += 3) for (const k of [1, 2]) parent[find(indices[t + k]!)] = find(indices[t]!);
  const area3 = new Map<number, number>(), areaUv = new Map<number, number>();
  const p: number[][] = [[], [], []], q: number[][] = [[], [], []];
  for (let t = 0; t < indices.length; t += 3) {
    for (const k of [0, 1, 2]) { position.getElement(indices[t + k]!, p[k]!); uv.getElement(indices[t + k]!, q[k]!); }
    const e1 = [0, 1, 2].map((c) => p[1]![c]! - p[0]![c]!), e2 = [0, 1, 2].map((c) => p[2]![c]! - p[0]![c]!);
    const cross = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
    const island = find(indices[t]!);
    area3.set(island, (area3.get(island) ?? 0) + Math.hypot(...cross) / 2);
    areaUv.set(island, (areaUv.get(island) ?? 0) + Math.abs((q[1]![0]! - q[0]![0]!) * (q[2]![1]! - q[0]![1]!) - (q[2]![0]! - q[0]![0]!) * (q[1]![1]! - q[0]![1]!)) / 2);
  }
  const out = new Float32Array(uv.getCount() * 2), element: number[] = [];
  for (let vertex = 0; vertex < uv.getCount(); vertex += 1) {
    const island = find(vertex), a = areaUv.get(island) ?? 0;
    const scale = a > 1e-12 ? Math.sqrt((area3.get(island) ?? 0) / a) : 1;
    uv.getElement(vertex, element);
    out[vertex * 2] = element[0]! * scale;
    out[vertex * 2 + 1] = element[1]! * scale;
  }
  primitive.setAttribute("TEXCOORD_0", document.createAccessor().setType("VEC2").setArray(out).setBuffer(uv.getBuffer()));
  return area3.size;
}

/**
 * Each face's material zone (family) from the outfit's painting under its centroid and corners (the most votes; a tie
 * goes to the centroid). Reads the painted atlas UVs, so call it before `uvToMetres`.
 */
function faceZones(primitive: Primitive, atlas: Rgba8Image, brownIsCloth: boolean) {
  const uv = primitive.getAttribute("TEXCOORD_0")!, indices = primitive.getIndices()!;
  const zone = (u: number, v: number) => {
    const x = Math.min(atlas.width - 1, Math.max(0, Math.floor((u - Math.floor(u)) * atlas.width)));
    const y = Math.min(atlas.height - 1, Math.max(0, Math.floor((v - Math.floor(v)) * atlas.height)));
    const i = (y * atlas.width + x) * 4;
    return zoneOf(atlas.pixels[i]! / 255, atlas.pixels[i + 1]! / 255, atlas.pixels[i + 2]! / 255, brownIsCloth);
  };
  const list = indices.getArray()!;
  const zones: GarmentFamily[] = [];
  const a: number[] = [], b: number[] = [], c: number[] = [];
  for (let t = 0; t < list.length; t += 3) {
    uv.getElement(list[t]!, a); uv.getElement(list[t + 1]!, b); uv.getElement(list[t + 2]!, c);
    const centre = zone((a[0]! + b[0]! + c[0]!) / 3, (a[1]! + b[1]! + c[1]!) / 3);
    const votes = new Map<GarmentFamily, number>();
    for (const vote of [centre, zone(a[0]!, a[1]!), zone(b[0]!, b[1]!), zone(c[0]!, c[1]!)]) votes.set(vote, (votes.get(vote) ?? 0) + 1);
    const best = Math.max(...votes.values());
    zones.push(votes.get(centre) === best ? centre : [...votes.entries()].find(([, count]) => count === best)![0]);
  }
  return zones;
}

/**
 * Painted detail read as zones, cleaned up (#846): a face's zone follows the painting under it, so a painted feature
 * (the leaf on the Ranger's pauldron, studs painted on a bodice) or a face straddling a painted line becomes a blotch
 * of another zone on one surface. Faces are joined across edges by welded position (UV seams split vertices) into
 * islands of one zone. An island of one or two faces takes the zone most of its neighbours across an edge have; an
 * island of up to eight faces next to only one other zone takes that zone (grey painted inside the Peasant bodice's
 * hem); a small cloth island (at most 64 faces, an eighth of the island round it) whose every edge is shared with
 * faces of one other zone is cloth-coloured painting on a plate or strap (the leaf on the Ranger's pauldron) and takes
 * that zone. Metal painted on leather keeps its zone (the bracers' wrist bands, rivets), and so do modelled parts: a
 * buckle or strap is its own geometry, joined to no other zone's faces. Returns the zones, one per triangle.
 */
export function cleanZones<Zone extends string>(positions: ArrayLike<number>, indices: ArrayLike<number>, zones: readonly Zone[]): Zone[] {
  const out = [...zones];
  const key = (vertex: number) => [0, 1, 2].map((c) => Math.round(positions[vertex * 3 + c]! * 2e4)).join(",");
  const corners = out.map((_, t) => [0, 1, 2].map((k) => key(indices[t * 3 + k]!)));
  const edges = new Map<string, number[]>();
  const edgeKeys = corners.map((v) => [[0, 1], [1, 2], [2, 0]].map(([a, b]) => [v[a]!, v[b]!].sort().join("|")));
  edgeKeys.forEach((list, t) => { for (const edge of list) { const faces = edges.get(edge); if (faces) faces.push(t); else edges.set(edge, [t]); } });
  for (let pass = 0; pass < 4; pass += 1) {
    const parent = out.map((_, t) => t);
    const find = (a: number): number => (parent[a] === a ? a : (parent[a] = find(parent[a]!)));
    for (const faces of edges.values()) for (const t of faces.slice(1)) if (out[t] === out[faces[0]!]) parent[find(t)] = find(faces[0]!);
    const islands = new Map<number, number[]>();
    out.forEach((_, t) => { const root = find(t); const list = islands.get(root); if (list) list.push(t); else islands.set(root, [t]); });
    let changed = false;
    for (const island of islands.values()) {
      const zone = out[island[0]!]!;
      const around = new Map<Zone, number>(), roots = new Map<Zone, Set<number>>();
      let open = 0;
      for (const t of island) for (const edge of edgeKeys[t]!) {
        const faces = edges.get(edge)!;
        if (faces.length === 1) open += 1;
        for (const other of faces) if (out[other] !== zone) {
          around.set(out[other]!, (around.get(out[other]!) ?? 0) + 1);
          (roots.get(out[other]!) ?? roots.set(out[other]!, new Set()).get(out[other]!)!).add(find(other));
        }
      }
      if (!around.size) continue;
      const [best] = [...around].sort((a, b) => b[1] - a[1])[0]!;
      const enclosing = Math.max(...[...roots.get(best)!].map((root) => islands.get(root)!.length));
      if (island.length <= 2 || (around.size === 1 && (island.length <= 8 || (zone === "cloth" && !open && island.length <= 64 && island.length * 8 <= enclosing)))) {
        for (const t of island) out[t] = best;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return out;
}

/**
 * Whether every mesh node's zones are clean as shipped: `cleanZones` over its faces (each primitive's material is its
 * zone) changes nothing, as the library's check of a cut mesh asks.
 */
export function zonesClean(document: Document) {
  return document.getRoot().listNodes().filter((node) => node.getMesh()).every((node) => {
    const positions: number[] = [], indices: number[] = [], zones: string[] = [];
    for (const primitive of node.getMesh()!.listPrimitives()) {
      const base = positions.length / 3, list = primitive.getIndices()!.getArray()!;
      positions.push(...primitive.getAttribute("POSITION")!.getArray()!);
      for (let k = 0; k < list.length; k += 1) indices.push(base + list[k]!);
      for (let t = 0; t < list.length / 3; t += 1) zones.push(primitive.getMaterial()!.getName());
    }
    return cleanZones(positions, indices, zones).every((zone, t) => zone === zones[t]);
  });
}

/** Splits a primitive into one primitive per zone of its faces (`zones`, one per triangle), each with its zone's material. */
function splitZones(document: Document, primitive: Primitive, zones: readonly GarmentFamily[], materials: ReadonlyMap<GarmentFamily, ReturnType<Document["createMaterial"]>>) {
  const indices = primitive.getIndices()!, list = indices.getArray()!;
  const faces = new Map<GarmentFamily, number[]>();
  for (const [t, zone] of zones.entries()) {
    const own = faces.get(zone) ?? [];
    own.push(list[t * 3]!, list[t * 3 + 1]!, list[t * 3 + 2]!);
    faces.set(zone, own);
  }
  const counts: Record<string, number> = {};
  const mesh = primitive.listParents().find((parent) => parent.propertyType === "Mesh") as unknown as { addPrimitive(primitive: Primitive): void };
  let first = true;
  for (const family of FAMILY_ORDER) {
    const triangles = faces.get(family);
    if (!triangles) continue;
    counts[family] = triangles.length / 3;
    const target = first ? primitive : primitive.clone();
    if (!first) mesh.addPrimitive(target);
    target.setMaterial(materials.get(family)!).setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint32Array(triangles)).setBuffer(indices.getBuffer()));
    first = false;
  }
  return counts;
}

export async function buildHumanoidClothing({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const io = new NodeIO();
  const variants = new Map<string, Variant[]>(GARMENT_MESHES.map(({ id }) => [id, []]));
  const fits: Json = {};
  // #1002: each figure's body regions at rest, as composed under the garments, for the pieces dropped from lod4 on.
  const bodies = {} as Record<RangerFigure, BodySurface>;
  let sceneKind = "";
  const commonerRecipe = await readBlenderRecipeSource("commoner_garments.py"), residentRecipe = await readBlenderRecipeSource("resident_clothing.py");
  const classRecipe = await readBlenderRecipeSource("class_garments.py");
  for (const figure of ["male", "female"] as const) {
    log(`${figure}: import the Ranger and Peasant outfits and the body (scene.import.gltf@2${figure === "female" ? ", her rest proportions" : ""})`);
    const fit = await clothingSources(root, figure);
    log(`${figure}: model the commoner garments and footwear and the class outfits, plates and drop armour over the body (adapters/blender/commoner_garments.py, class_garments.py), then the age, build and physique keys on the body and every garment, in one run (adapters/blender/male_variety.py)`);
    const keyed = await keyedGarments(root, fit, async (dressed) => {
      const modelled = await runBlenderRecipe(root, {
        workspace: path.join(root, "commoner-garments", figure), kind: dressed.kind,
        files: { "commoner_garments.py": commonerRecipe.bytes, "resident_clothing.py": residentRecipe.bytes, "dressed.glb": new Uint8Array(await resolveAssetObject(root, dressed)) },
        spec: blenderScriptSpec({
          assetId: `humanoid-clothing.commoner.${figure}`, blenderVersion: commonerRecipe.blenderVersion, output: "commoner.glb",
          inputs: { script: { path: "commoner_garments.py", sha256: commonerRecipe.sha256 }, resident: { path: "resident_clothing.py", sha256: residentRecipe.sha256 },
            dressed: { path: "dressed.glb", sha256: dressed.sha256 } },
          arguments: { schemaVersion: 1, figure },
        }),
      });
      const built = (modelled.observations.pieces as { node: string }[]).map(({ node }) => node);
      if (built.join() !== COMMONER_MESHES.join()) throw new Error(`the commoner recipe built ${built.join(", ")}, not ${COMMONER_MESHES.join(", ")}`);
      // The class outfits, the knight's plates and the drop armour (mmorpg#1338 c), over the same composition.
      const classes = await runBlenderRecipe(root, {
        workspace: path.join(root, "class-garments", figure), kind: dressed.kind,
        files: { "class_garments.py": classRecipe.bytes, "commoner_garments.py": commonerRecipe.bytes, "resident_clothing.py": residentRecipe.bytes,
          "dressed.glb": new Uint8Array(await resolveAssetObject(root, dressed)) },
        spec: blenderScriptSpec({
          assetId: `humanoid-clothing.class.${figure}`, blenderVersion: classRecipe.blenderVersion, output: "class.glb",
          inputs: { script: { path: "class_garments.py", sha256: classRecipe.sha256 }, commoner: { path: "commoner_garments.py", sha256: commonerRecipe.sha256 },
            resident: { path: "resident_clothing.py", sha256: residentRecipe.sha256 }, dressed: { path: "dressed.glb", sha256: dressed.sha256 } },
          arguments: { schemaVersion: 1, figure },
        }),
      });
      const classBuilt = (classes.observations.pieces as { node: string }[]).map(({ node }) => node);
      if (classBuilt.join() !== CLASS_MESHES.join()) throw new Error(`the class recipe built ${classBuilt.join(", ")}, not ${CLASS_MESHES.join(", ")}`);
      return [modelled.glb, classes.glb];
    });
    sceneKind = keyed.kind;
    bodies[figure] = bodySurface(await humanoidIo().readBinary(new Uint8Array(await resolveAssetObject(root, keyed))));
    const atlases = new Map<string, Rgba8Image>();
    for (const [outfitId, uri] of Object.entries(OUTFIT_ATLASES)) {
      const outfit = outfitId === "ranger" ? RANGER_FIGURES[figure].outfit : RANGER_PEASANT_OUTFITS[figure];
      const member = await fit.sources.member(fit.sources.resourceId(outfit.archive, fit.sources.memberId(outfit), uri));
      const image = (await storeAssetObject(root, { bytes: await resolveAssetObject(root, member), kind: "image", mediaType: "image/png" })).asset;
      atlases.set(outfitId, parseRgba8Image(await resolveAssetObject(root, single(await cachedImageDecode(root, { inputs: { source: image }, parameters: {} })))));
    }
    for (const mesh of GARMENT_MESHES) {
      log(`${figure}: cut ${mesh.id}`);
      const cut = await garmentDocument(root, keyed, mesh.meshes[figure], { keepAttributes: isModelled(mesh) });
      let document = cut.document;
      const nodes = cut.nodes;
      // A garment mesh carries no textures: each zone is one material named after it, whose texture is the item's.
      const materials = new Map(GARMENT_ZONES.map(({ id, family }) => [id, document.createMaterial(id).setBaseColorFactor([1, 1, 1, 1])
        .setMetallicFactor(family === "metal" ? 1 : 0).setRoughnessFactor(family === "metal" ? .45 : .85)] as const));
      const zones: Record<string, number> = {};
      const brownIsCloth = "brownIsCloth" in mesh && mesh.brownIsCloth;
      for (const primitive of document.getRoot().listMeshes().flatMap((entry) => entry.listPrimitives())) {
        if (!primitive.getAttribute("TEXCOORD_0")) throw new Error(`${mesh.id} (${figure}): no TEXCOORD_0`);
        if (isModelled(mesh)) {
          // Modelled zones: the recipe named each primitive's material after its zone, and its UVs are in metres.
          const zone = materials.get(primitive.getMaterial()?.getName() as GarmentZone);
          if (!zone) throw new Error(`${mesh.id} (${figure}): no zone ${primitive.getMaterial()?.getName()}`);
          primitive.setMaterial(zone);
          zones[zone.getName()] = (zones[zone.getName()] ?? 0) + primitive.getIndices()!.getCount() / 3;
          continue;
        }
        // Zones from the painting under the original UVs; then the UVs in metres; then one primitive per zone.
        const faces = cleanZones(primitive.getAttribute("POSITION")!.getArray()!, primitive.getIndices()!.getArray()!, faceZones(primitive, atlases.get(mesh.outfit)!, brownIsCloth));
        uvToMetres(document, primitive);
        for (const [zone, count] of Object.entries(splitZones(document, primitive, faces, materials))) zones[zone] = (zones[zone] ?? 0) + count;
      }
      // Owner review edits on a cut outfit mesh (#913), on its zoned faces; the zones are counted again after them.
      const reshape = "reshape" in mesh ? (mesh.reshape as Partial<Record<RangerFigure, readonly GarmentReshape[]>>)[figure] : undefined;
      const recount = () => {
        for (const zone of Object.keys(zones)) delete zones[zone];
        for (const primitive of document.getRoot().listMeshes().flatMap((entry) => entry.listPrimitives())) {
          const count = primitive.getIndices()!.getCount() / 3;
          if (!count) { primitive.dispose(); continue; }
          const zone = primitive.getMaterial()!.getName();
          zones[zone] = (zones[zone] ?? 0) + count;
        }
      };
      if (reshape) {
        for (const row of reshapeGarment(document, reshape)) log(`${figure}: ${mesh.id}: ${row.note}: ${row.parts} parts, -${row.removed} +${row.added} triangles, ${row.moved} vertices moved`);
        recount();
      }
      // #1003: the full-detail budget. What the recipe or the cut leaves over the mesh's ceiling is simplified. A cut
      // mesh's zones come from its painting, cleaned (`cleanZones`); simplifying can shrink a zone island under what that
      // cleaning keeps, so a cut mesh is simplified again with larger loose parts (its zone islands) kept whole until its
      // zones stay clean, and left as cut if they never do.
      const pristine = cloneDocument(document), ceiling = GARMENT_LOD0_TRIANGLES[mesh.id];
      let budget: PieceBudget | undefined;
      for (const keepPartTriangles of isModelled(mesh) ? [HUMANOID_BUDGET_KEEP_PART_TRIANGLES] : [HUMANOID_BUDGET_KEEP_PART_TRIANGLES, 96, 384]) {
        const trial = cloneDocument(pristine);
        const result = await budgetPiece(trial, ceiling, { keepPartTriangles });
        if (isModelled(mesh) || zonesClean(trial)) { document = trial; budget = result; break; }
        log(`${figure}: ${mesh.id}: zone islands under ${keepPartTriangles + 1} triangles would not stay clean; kept whole up to more`);
      }
      if (!budget) {
        document = pristine;
        const authored = document.getRoot().listMeshes().flatMap((entry) => entry.listPrimitives()).reduce((sum, primitive) => sum + primitive.getIndices()!.getCount() / 3, 0);
        budget = { budget: ceiling, authored, triangles: authored, errorM: 0 };
      }
      log(`${figure}: ${mesh.id}: ${budget.authored} triangles authored, ${budget.triangles} kept (budget ${budget.budget}${budget.triangles > budget.budget ? ", over: the recipe must give up more" : ""}, error ${(budget.errorM * 1000).toFixed(1)} mm)`);
      if (budget.triangles !== budget.authored) recount();
      for (const material of document.getRoot().listMaterials()) if (!material.listParents().some((parent) => parent.propertyType === "Primitive")) material.dispose();
      // Keep the UVs, which no texture in the mesh itself uses: the zones' textures are the item's.
      await document.transform(prune({ keepLeaves: true, keepAttributes: true }));
      const asset = (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: keyed.kind, mediaType: keyed.mediaType,
        metadata: { operation: "humanoid-garment-mesh-v1", mesh: mesh.id, figure, source: keyed.sha256 } })).asset;
      variants.get(mesh.id)!.push({ figure, asset, nodes, zones, budget });
    }
    fits[figure] = { figure: CLOTHING_FIGURES[figure], body: RANGER_FIGURES[figure].body.path.split("/").pop(),
      outfits: [RANGER_FIGURES[figure].outfit.path.split("/").pop(), RANGER_PEASANT_OUTFITS[figure].path.split("/").pop()] };
  }

  log("paint the textures (adapters/blender/garment_textures.py)");
  const recipe = await readBlenderRecipeSource("garment_textures.py"), resident = await readBlenderRecipeSource("resident_clothing.py");
  const painted = await runBlenderRecipe(root, {
    workspace: path.join(root, "garment-textures"), kind: sceneKind, files: { "garment_textures.py": recipe.bytes, "resident_clothing.py": resident.bytes },
    spec: blenderScriptSpec({
      assetId: "humanoid-clothing.textures", blenderVersion: recipe.blenderVersion, output: "textures.glb",
      inputs: { script: { path: "garment_textures.py", sha256: recipe.sha256 }, resident: { path: "resident_clothing.py", sha256: resident.sha256 } },
      arguments: { schemaVersion: 1, size: TEXTURE_SIZE, textures: GARMENT_TEXTURES.map(({ id }) => id) },
    }),
  });
  const paintedDocument = await io.readBinary(new Uint8Array(await resolveAssetObject(root, painted.glb)));
  const shades = new Map<string, number>();
  const textureAssets = new Map<GarmentFamily, AssetRef>();
  for (const family of FAMILY_ORDER) {
    const own = GARMENT_TEXTURES.filter((texture) => texture.family === family);
    if (!own.length) continue;
    const document = new Document();
    const buffer = document.createBuffer();
    const scene = document.createScene(familyTexturesKey(family));
    for (const [index, texture] of own.entries()) {
      const source = paintedDocument.getRoot().listMaterials().find((material) => material.getName() === texture.id);
      const base = source?.getBaseColorTexture(), normal = source?.getNormalTexture();
      if (!base || !normal) throw new Error(`the texture recipe painted no ${texture.id}`);
      const raw = (await storeAssetObject(root, { bytes: Buffer.from(base.getImage()!), kind: "image", mediaType: "image/png" })).asset;
      const neutral = neutralShade(parseRgba8Image(await resolveAssetObject(root, single(await cachedImageDecode(root, { inputs: { source: raw }, parameters: {} })))));
      shades.set(texture.id, neutral.meanShade);
      const rgba = (await storeAssetObject(root, { bytes: encodeRgba8Image(neutral.image), kind: "image", mediaType: RGBA8_IMAGE_MEDIA_TYPE })).asset;
      const png = new Uint8Array(await resolveAssetObject(root, single(await cachedImageEncodePng(root, { inputs: { source: rgba }, parameters: { compressionLevel: 9 } }))));
      const material = document.createMaterial(texture.id).setMetallicFactor(texture.metallic).setRoughnessFactor(texture.roughness)
        .setBaseColorTexture(document.createTexture(`${texture.id}.baseColor`).setImage(png).setMimeType("image/png").setURI(`${texture.id}.baseColor.png`))
        .setNormalTexture(document.createTexture(`${texture.id}.normal`).setImage(normal.getImage()!).setMimeType("image/png").setURI(`${texture.id}.normal.png`));
      // One small quad per texture, in array order, so the entry is an ordinary scene.
      const x = index * 1.1;
      const primitive = document.createPrimitive().setMaterial(material)
        .setAttribute("POSITION", document.createAccessor().setType("VEC3").setBuffer(buffer).setArray(new Float32Array([x, 0, 0, x + 1, 0, 0, x + 1, 1, 0, x, 1, 0])))
        .setAttribute("NORMAL", document.createAccessor().setType("VEC3").setBuffer(buffer).setArray(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1])))
        .setAttribute("TEXCOORD_0", document.createAccessor().setType("VEC2").setBuffer(buffer).setArray(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0])))
        .setIndices(document.createAccessor().setType("SCALAR").setBuffer(buffer).setArray(new Uint16Array([0, 1, 2, 0, 2, 3])));
      scene.addChild(document.createNode(texture.id).setMesh(document.createMesh(texture.id).addPrimitive(primitive)));
    }
    textureAssets.set(family, (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: sceneKind, mediaType: "model/gltf-binary",
      metadata: { operation: "humanoid-garment-textures-v1", family, painted: painted.glb.sha256 } })).asset);
  }

  log("encode every texture as KTX2");
  const delivered = await withKtx2Cache(HUMANOID_CLOTHING_RELEASE, async (cache) => {
    const out = new Map<string, AssetRef>();
    for (const asset of [...[...variants.values()].flatMap((list) => list.map(({ asset: entry }) => entry)), ...textureAssets.values()]) {
      if (!out.has(asset.sha256)) out.set(asset.sha256, await ktx2Asset(root, asset, cache, { slotEncoding: slotKtx2Encoding }));
    }
    return out;
  });
  const shipped = (asset: AssetRef) => delivered.get(asset.sha256)!;
  const reader = new NodeIO().registerExtensions([KHRTextureBasisu]);
  const documents = new Map<string, Document>();
  for (const asset of delivered.values()) documents.set(asset.sha256, await reader.readBinary(new Uint8Array(await resolveAssetObject(root, asset))));

  // #995: every garment variant's index-only levels over its shipped LOD0, as a `<figure>.lods` entry sharing LOD0's
  // vertex resource, and its measured chain (scripts/humanoid-lods.ts); the levels leave LOD0 as it is. Each variant's
  // silhouettes are one single-threaded Cycles run at its switches' pixel sizes (up to 919 px since #1002), so they run
  // ASSET_TOOLING_JOBS at a time (default 3), as the masonry kit's recipes do; the results do not depend on the order.
  const levels = new Map<string, { asset: AssetRef; fields: Json }>();
  const pool = pLimit(process.env.ASSET_TOOLING_JOBS ? Number(process.env.ASSET_TOOLING_JOBS) : 3);
  await Promise.all(GARMENT_MESHES.flatMap((mesh) => variants.get(mesh.id)!.map(({ figure, asset }) => pool(async () => {
    const lod0 = shipped(asset), assetId = `${garmentMeshKey(mesh.id)}.${figure}`;
    log(`${assetId}: levels of detail`);
    const { piece, glb } = await garmentLevels(new Uint8Array(await resolveAssetObject(root, lod0)), documents.get(lod0.sha256)!,
      { figure, assetId, workspace: path.join(root, "lod-silhouettes", assetId), hides: orderedRegions(mesh.hides[figure]), body: bodies[figure] });
    const stored = (await storeAssetObject(root, { bytes: glb, kind: lod0.kind, mediaType: "model/gltf-binary",
      metadata: { operation: "humanoid-garment-levels-v1", lod0: lod0.sha256 } })).asset;
    levels.set(`${mesh.id}/${figure}`, { asset: stored, fields: pieceLodFields(piece) });
  }))));

  log("write the humanoid-clothing descriptor");
  const morphs = (document: Document) => [...new Set(document.getRoot().listMeshes().flatMap((mesh) => (mesh.getExtras().targetNames as string[] | undefined) ?? []))].sort();
  const families = FAMILY_ORDER.filter((family) => textureAssets.has(family));
  const descriptor = {
    schema: HUMANOID_CLOTHING_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", facing: "+Z", handedness: "right",
    rule: "Three independent axes: a garment mesh, a texture for each of its material zones (any texture of the zone's family) and a colour per zone from the palette. What a character wears names one of each; the library holds no combinations.",
    rig: {
      joints: CLOTHING_JOINT_COUNT, bodies: CLOTHING_FIGURES,
      rule: "Every garment mesh variant is one skinned glTF scene on the one humanoid rig at rest, the generic bodies' 65 joints. Bind its joints to the worn body's by name and let the body's clips drive them; garments carry no clips. Stop drawing the body regions the variant `hides` and the parts it `forcesOff`.",
      morphs: "Every mesh carries the body's age, build and physique morph targets under the body's names; set them to the body's weights.",
    },
    fits,
    regions: BODY_REGIONS.map(({ id }) => bodyRegionNode(id)),
    uv: "TEXCOORD_0 is in metres on the garment at rest, island by island; a texture repeats every `metresPerTile`, so sample it at TEXCOORD_0 / metresPerTile.",
    tint: {
      channels: GARMENT_ZONES.length,
      rule: "A zone's colour is its texture layer's base colour (neutral shading) times its tint (a palette colour, linear RGB). Each zone has its own tint channel (`zones[].tint`), so an item gives each zone of a mesh its own colour.",
    },
    zones: GARMENT_ZONES.map(({ id, family, tint, label }) => ({ id, family, tint, material: id, label })),
    families: families.map((family) => ({
      id: family, entry: familyTexturesKey(family), variant: TEXTURES_VARIANT,
      textures: GARMENT_TEXTURES.filter((texture) => texture.family === family).map(({ id }) => id),
      rule: "The family's texture arrays, layer by layer in `textures` order: layer i is the material named after texture i (its base colour and normal images). A character's zones of one family merge into one draw.",
    })),
    textures: GARMENT_TEXTURES.map((texture) => ({
      id: texture.id, label: texture.label, family: texture.family, index: GARMENT_TEXTURES.filter((other) => other.family === texture.family).findIndex((other) => other.id === texture.id),
      metresPerTile: texture.metresPerTile, roughness: texture.roughness, metallic: texture.metallic, meanShade: shades.get(texture.id),
      size: TEXTURE_SIZE, source: "adapters/blender/garment_textures.py",
    })),
    palette: GARMENT_PALETTE.map(({ id, label, rgb }) => ({ id, label, rgb: [...rgb] })),
    meshes: GARMENT_MESHES.map((mesh) => {
      const list = variants.get(mesh.id)!;
      const zones = GARMENT_ZONES.filter(({ id }) => list.some(({ zones: counts }) => counts[id]));
      return {
        id: mesh.id, entry: garmentMeshKey(mesh.id), label: mesh.label, slot: mesh.slot, forcesOff: "forcesOff" in mesh ? [...mesh.forcesOff] : [],
        source: mesh.outfit === "commoner" ? "adapters/blender/commoner_garments.py" : mesh.outfit === "class" ? "adapters/blender/class_garments.py" : `Quaternius ${mesh.outfit === "ranger" ? "Ranger" : "Peasant"} outfit`,
        zones: zones.map(({ id, family, tint }) => ({ id, family, tint, material: id })),
        triangleBudget: GARMENT_LOD0_TRIANGLES[mesh.id],
        variants: list.map(({ figure, asset, nodes, zones: counts, budget }) => {
          const document = documents.get(shipped(asset).sha256)!;
          return { variant: figure, figure: CLOTHING_FIGURES[figure], nodes, hides: orderedRegions(mesh.hides[figure]), triangles: triangles(document), authoredTriangles: budget.authored, zoneTriangles: counts, morphs: morphs(document),
            ...levels.get(`${mesh.id}/${figure}`)!.fields };
        }),
      };
    }),
    budgets: { figures: HUMANOID_FIGURE_BUDGETS, rule: "Full detail (#1003): a dressed figure at LOD0, its body without the regions its garments hide plus every garment, is about `figures.player` triangles for a player and `figures.townsfolk` for townsfolk and NPCs. Each mesh's `triangleBudget` caps its variants' LOD0 (`triangles`); `authoredTriangles` is what its recipe or cut made before the build simplified the rest." },
    collision: "None: garments ride the figure's character capsule.",
    lodPolicy: HUMANOID_LOD_POLICY,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: "humanoid-clothing-library-descriptor", mediaType: "application/json" })).asset;

  const selections: Json[] = [], assets: AssetRef[] = [];
  for (const [index, mesh] of GARMENT_MESHES.entries()) for (const [variantIndex, { figure, asset }] of variants.get(mesh.id)!.entries()) {
    selections.push({ key: garmentMeshKey(mesh.id), variant: figure, ...(index === 0 && variantIndex === 0 ? { attachments: [{ name: HUMANOID_CLOTHING_DESCRIPTOR_ATTACHMENT }] } : {}) });
    assets.push(shipped(asset));
  }
  for (const mesh of GARMENT_MESHES) for (const { figure } of variants.get(mesh.id)!) {
    selections.push({ key: garmentMeshKey(mesh.id), variant: humanoidLevelsVariant(figure), levelsOf: figure });
    assets.push(levels.get(`${mesh.id}/${figure}`)!.asset);
  }
  for (const [family, asset] of textureAssets) {
    selections.push({ key: familyTexturesKey(family), variant: TEXTURES_VARIANT });
    assets.push(shipped(asset));
  }
  const packed = await exportKitBundle(root, {
    tarName: HUMANOID_CLOTHING_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets, attachments: [descriptorAsset] } },
  });
  const variantDocuments = new Map([...variants.entries()].flatMap(([id, list]) => list.map(({ figure, asset }) => [`${id}/${figure}`, documents.get(shipped(asset).sha256)!] as const)));
  const textureDocuments = new Map([...textureAssets.entries()].map(([family, asset]) => [family, documents.get(shipped(asset).sha256)!]));
  return {
    ...packed, descriptor, documents: variantDocuments, textureDocuments, variants, textureAssets,
    lineage: {
      release: HUMANOID_CLOTHING_RELEASE, descriptor: descriptorAsset, textures: painted.glb,
      parts: Object.fromEntries([
        ...[...variants.entries()].flatMap(([id, list]) => list.map(({ figure, asset }) => [`${id}/${figure}`, shipped(asset)])),
        ...[...textureAssets.entries()].map(([family, asset]) => [`textures.${family}`, shipped(asset)]),
      ]),
    },
  };
}

if (import.meta.main) await runKitCli("scripts/build-humanoid-clothing.ts", HUMANOID_CLOTHING_RELEASE, buildHumanoidClothing, { descriptorFile: true });
