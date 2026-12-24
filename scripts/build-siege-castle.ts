// Build the Siege castle kit (docs/siege-castle.md) from the scripted recipe adapters/blender/siege_castle.py:
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-siege-castle.ts [--textures full|half] --out <directory>
// Three external.blender.script@1 runs, one per material (stone, stone-dark, carpentry). Each bakes its pieces high to low onto one
// atlas and writes them as the nodes of one GLB, which this script splits into one asset per part, its variants the nodes. <directory> becomes
// the object-store root; the bundle is exported to <directory>/bundle and packed to <directory>/siege-castle.kit.tar.
// With ASSET_TOOLING_HIGH_TO_LOW_REVIEW=<dir>, also renders the triptych of a few pieces against their sources.
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { Logger, NodeIO, type Document } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { prune } from "@gltf-transform/functions";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { runBlenderRecipe } from "../src/blender-recipe-run.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { canonicalJson } from "../src/canonical.js";
import { HIGH_TO_LOW_REVIEW_ENV, highToLowTriptych, markHighToLow } from "../src/high-to-low.js";
import { buildKitPart, documentBounds, exportKitBundle, ktx2Assets, runKitCli } from "../src/kit-bundle.js";
import type { AssetRef } from "../src/operations.js";

export const SIEGE_ATLASES = ["stone", "stone-dark", "carpentry"] as const;
export type SiegeAtlas = (typeof SIEGE_ATLASES)[number];
export const SIEGE_KEY_PREFIX = "siege-castle.kit";
/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const SIEGE_RELEASE = "siege-castle";
export const SIEGE_TAR_NAME = "siege-castle.kit.tar";
export const SIEGE_MATERIALS: Record<SiegeAtlas, string> = { stone: "siege-castle-stone", "stone-dark": "siege-castle-stone-dark", carpentry: "siege-castle-carpentry" };
export const SIEGE_DESCRIPTOR_SCHEMA = "siege-castle-descriptor-v1";
export const SIEGE_DESCRIPTOR_ATTACHMENT = "siege-castle-descriptor";
export const SIEGE_ATLAS_EDGE = 2048;
/** Full-detail triangle ceilings: hundreds of blocks are on screen at once, one gate and two engines. */
export const SIEGE_TRIANGLE_BUDGET = { block: 400, arch: 1600, gate: 1200, roof: 500, engine: 5000 } as const;
/** The baked normals are object space: the mesh needs no tangents, whatever the validator expects of a normal map. */
const VALIDATOR_WARNINGS = ["MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"];
const RECIPE = "siege_castle.py";
const INPUTS = { common: "kit_common.py", highlow: "high_to_low.py", lodbake: "lod_bake.py", masonry: "siege_masonry.py" } as const;
/** Pieces whose triptych stands for the kit in a review. */
const REVIEWED: Record<SiegeAtlas, string[]> = { stone: ["limestone.stretcher-string-left.0"], "stone-dark": ["granite.arch.0"], carpentry: ["tile.roof-r8.0", "ram.frame.0"] };

/** What the recipe says of a piece (`info` in siege_castle.py). */
type Piece = { name: string; part: string; variant: number; triangles: number; [field: string]: unknown };

/** The asset a piece is in: its variants share one. */
export const siegePart = (piece: string) => piece.replace(/\.\d+$/, "");
export const siegeKey = (piece: string) => `${SIEGE_KEY_PREFIX}.${siegePart(piece)}`;

export function createSiegeSpec({ atlas, edge = SIEGE_ATLAS_EDGE, source = null, scriptSha256, inputSha256, blenderVersion }: {
  atlas: SiegeAtlas; edge?: number; source?: string | null; scriptSha256: string; inputSha256: Record<keyof typeof INPUTS, string>; blenderVersion: string;
}) {
  return blenderScriptSpec({
    assetId: `${SIEGE_KEY_PREFIX}.${source ? `source.${source}` : atlas}`,
    inputs: {
      script: { path: RECIPE, sha256: scriptSha256 },
      ...Object.fromEntries(Object.entries(INPUTS).map(([name, file]) => [name, { path: file, sha256: inputSha256[name as keyof typeof INPUTS] }])),
    },
    blenderVersion, arguments: { schemaVersion: 1, atlas, edge, source }, output: "castle.glb", reproducibility: "approximate",
  });
}

/** The atlas's document with only these pieces' nodes left, and nothing that only the others used. */
async function onlyPieces(io: NodeIO, bytes: Uint8Array, pieces: string[]): Promise<Document> {
  const document = (await io.readBinary(bytes)).setLogger(new Logger(Logger.Verbosity.WARN));
  for (const node of document.getRoot().listNodes()) if (!pieces.includes(node.getName())) node.dispose();
  const found = document.getRoot().listNodes().map((node) => node.getName()).sort();
  if (found.join() !== [...pieces].sort().join()) throw new Error(`the recipe wrote the nodes ${found.join(", ")} for ${pieces.join(", ")}`);
  // White COLOR_0 and every texture stay: a consumer reads both from every piece alike.
  await document.transform(prune({ keepAttributes: true, keepSolidTextures: true }));
  return document;
}

export async function buildSiegeCastle({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const script = await readBlenderRecipeSource(RECIPE);
  const inputs = await Promise.all(Object.entries(INPUTS).map(async ([name, file]) => [name, file, await readBlenderRecipeSource(file)] as const));
  const files = { [RECIPE]: script.bytes, ...Object.fromEntries(inputs.map(([, file, source]) => [file, source.bytes])) };
  const inputSha256 = Object.fromEntries(inputs.map(([name, , source]) => [name, source.sha256])) as Record<keyof typeof INPUTS, string>;
  const spec = (atlas: SiegeAtlas, source: string | null = null) => createSiegeSpec({ atlas, source, scriptSha256: script.sha256, inputSha256, blenderVersion: script.blenderVersion });

  const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
  const reviewDirectory = process.env[HIGH_TO_LOW_REVIEW_ENV];
  const parts: { atlas: SiegeAtlas; name: string; pieces: Piece[]; document: Document; asset: AssetRef }[] = [];
  const bakes: Record<string, unknown> = {};
  for (const atlas of SIEGE_ATLASES) {
    log(`generate and bake the ${atlas} atlas`);
    const built = await buildKitPart(root, { workspace: path.join(root, "pieces", atlas), files, spec: spec(atlas), allowedValidatorWarnings: VALIDATOR_WARNINGS });
    // Every piece wears the atlas's material; the recipe gives it to one only (siege_castle.py, build_atlas).
    const material = built.document.getRoot().listMaterials().find((each) => each.getName() === SIEGE_MATERIALS[atlas]);
    if (!material) throw new Error(`the recipe wrote no material '${SIEGE_MATERIALS[atlas]}'`);
    markHighToLow(material);
    for (const mesh of built.document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) primitive.setMaterial(material);
    const bytes = await io.writeBinary(built.document);
    bakes[atlas] = built.observations.bakes;
    for (const [name, pieces] of Map.groupBy(built.observations.pieces as Piece[], (piece) => siegePart(piece.name))) {
      const document = await onlyPieces(io, bytes, pieces.map((piece) => piece.name));
      const { asset } = await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" });
      parts.push({ atlas, name, pieces, document, asset });
    }
    if (!reviewDirectory) continue;
    await mkdir(reviewDirectory, { recursive: true });
    for (const name of REVIEWED[atlas]) {
      const { glb } = await runBlenderRecipe(root, { workspace: path.join(root, "pieces", `source.${name}`), files, spec: spec(atlas, name) });
      const source = path.join(reviewDirectory, `${name}.source.glb`), game = path.join(reviewDirectory, `${name}.glb`);
      await writeFile(source, new Uint8Array(await resolveAssetObject(root, glb)));
      await writeFile(game, await io.writeBinary(await onlyPieces(io, bytes, [name])));
      await highToLowTriptych({ out: reviewDirectory, name, source, game, log });
    }
  }

  log("measure the descriptor");
  const descriptor = {
    schema: SIEGE_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", facing: "+Z", handedness: "right", grid: 0.6,
    origin: "A part that is one box is centred on its origin; a part of several boxes, the engine's frame and the standard stand on it. The trebuchet's arm and chest are centred, the arm along Z with the counterweight's end towards -Z. The ram's house stands on its wheels with the gate towards +Z; its beam is centred with the head towards +Z, a wheel is centred about X.",
    bodies: "A piece's `collisionProxies` are the solid boxes its rigid body is made of, in the piece's frame; `fill` is the solid share of them and `mass` the body's in kilograms. A fragment is modelled for half extents of 1, the boulder and the pouch for a stone of radius 1: scale them to the body.",
    assetsHold: "One asset per part, `<material>.<part>`; its variants are the scene's nodes, named by `role`. Draw one node of it, not the scene.",
    names: "<material>.<part>.<variant> for castle pieces, trebuchet.<part>.0, ram.<part>.0 and standard.<part>.0 for the rest. `part` is the body; a role's part may add a `dress`: the same body dressed for its place (plinth, string, quoin; left and right are the end that shows, seen from outside) or battered (split, broken).",
    windows: "The faces of plain stretchers, headers and voussoirs are windows of one repeating masonry, so their variants are places and not interchangeable: stretcher (course % 4) * 4 + floor(along / 2) % 4, header (odd courses) floor((course % 4) / 2) * 8 + along % 8, voussoir (course % 4) * 2 + along % 2, `along` counted in grid units (blocks, in a ring) from the left end seen from outside. Variants of every other part are interchangeable.",
    materials: Object.fromEntries(SIEGE_ATLASES.map((atlas) => [atlas, {
      name: SIEGE_MATERIALS[atlas], normalMapSpace: "object",
      rule: "Unique UVs on TEXCOORD_0. normalTexture is baked in object space (extras.normalMapSpace \"object\": the mesh's own normal x 0.5 + 0.5, linear, glTF's +Y-up frame; render-engine NormalMapSpace::Object), so there are no tangents.",
      bakes: bakes[atlas],
    }])),
    lods: "None: a block has about a hundred triangles, so a level of half would save less than the draw calls of a second batch cost.",
    assets: parts.flatMap(({ atlas, pieces, document }) => pieces.map(({ name, ...fields }) => ({ key: siegeKey(name), role: name, atlas, ...fields, bounds: documentBounds(document, name) }))),
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: SIEGE_DESCRIPTOR_ATTACHMENT, mediaType: "application/json" })).asset;

  log("encode the atlases as KTX2 (ktx create)");
  const delivered = await ktx2Assets(root, SIEGE_RELEASE, parts.map(({ asset }) => asset));
  const selections = parts.map(({ name }, index) => ({ key: siegeKey(name), variant: "default", ...(index === 0 ? { attachments: [{ name: SIEGE_DESCRIPTOR_ATTACHMENT }] } : {}) }));
  const packed = await exportKitBundle(root, {
    tarName: SIEGE_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor,
    documents: Object.fromEntries(parts.map(({ name, document }) => [name, document])) as Record<string, Document>,
    lineage: {
      recipe: { script: `adapters/blender/${RECIPE}`, sha256: script.sha256, inputs: inputSha256, blenderVersion: script.blenderVersion },
      release: SIEGE_RELEASE, descriptor: descriptorAsset,
    },
  };
}

if (import.meta.main) await runKitCli("scripts/build-siege-castle.ts", SIEGE_RELEASE, buildSiegeCastle, { descriptorFile: true });
