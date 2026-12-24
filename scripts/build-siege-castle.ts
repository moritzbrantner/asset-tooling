// Build the Siege castle kit (docs/siege-castle.md) from the scripted recipe adapters/blender/siege_castle.py:
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-siege-castle.ts [--textures full|half] --out <directory>
// Two external.blender.script@1 runs, one per material (stone, carpentry). Each bakes its pieces high to low onto one
// atlas and writes them as the nodes of one GLB, which this script splits into one asset per piece. <directory> becomes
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
import { buildKitPart, documentBounds, exportKitBundle, ktx2Assets, runKitCli, triangles } from "../src/kit-bundle.js";
import type { AssetRef } from "../src/operations.js";

export const SIEGE_ATLASES = ["stone", "carpentry"] as const;
export type SiegeAtlas = (typeof SIEGE_ATLASES)[number];
export const SIEGE_KEY_PREFIX = "siege-castle.kit";
/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const SIEGE_RELEASE = "siege-castle";
export const SIEGE_TAR_NAME = "siege-castle.kit.tar";
export const SIEGE_MATERIALS: Record<SiegeAtlas, string> = { stone: "siege-castle-stone", carpentry: "siege-castle-carpentry" };
export const SIEGE_DESCRIPTOR_SCHEMA = "siege-castle-descriptor-v1";
export const SIEGE_DESCRIPTOR_ATTACHMENT = "siege-castle-descriptor";
export const SIEGE_ATLAS_EDGE = 2048;
/** Full-detail triangle ceilings: hundreds of blocks are on screen at once, one engine. */
export const SIEGE_TRIANGLE_BUDGET = { block: 400, arch: 1600, roof: 400, engine: 5000 } as const;
/** The baked normals are object space: the mesh needs no tangents, whatever the validator expects of a normal map. */
const VALIDATOR_WARNINGS = ["MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"];
const RECIPE = "siege_castle.py";
const INPUTS = { common: "kit_common.py", highlow: "high_to_low.py", lodbake: "lod_bake.py" } as const;
/** Pieces whose triptych stands for the kit in a review. */
const REVIEWED: Record<SiegeAtlas, string[]> = { stone: ["limestone.stretcher.1", "brick.stretcher.0"], carpentry: ["tile.roof-r8.0"] };

/** What the recipe says of a piece (`info` in siege_castle.py). */
type Piece = { name: string; part: string; variant: number; triangles: number; [field: string]: unknown };

export const siegeKey = (piece: string) => `${SIEGE_KEY_PREFIX}.${piece}`;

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

/** The atlas's document with only the piece's node left, and nothing that only the others used. */
async function onlyPiece(io: NodeIO, bytes: Uint8Array, piece: string): Promise<Document> {
  const document = (await io.readBinary(bytes)).setLogger(new Logger(Logger.Verbosity.WARN));
  let found = 0;
  for (const node of document.getRoot().listNodes()) {
    if (node.getName() === piece) found += 1;
    else node.dispose();
  }
  if (found !== 1) throw new Error(`the recipe wrote ${found} nodes named '${piece}'`);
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
  const pieces: { atlas: SiegeAtlas; piece: Piece; document: Document; asset: AssetRef }[] = [];
  const bakes: Record<string, unknown> = {};
  for (const atlas of SIEGE_ATLASES) {
    log(`generate and bake the ${atlas} atlas`);
    const built = await buildKitPart(root, { workspace: path.join(root, "pieces", atlas), files, spec: spec(atlas), allowedValidatorWarnings: VALIDATOR_WARNINGS });
    for (const material of built.document.getRoot().listMaterials()) markHighToLow(material);
    const bytes = await io.writeBinary(built.document);
    bakes[atlas] = built.observations.bakes;
    for (const piece of built.observations.pieces as Piece[]) {
      const document = await onlyPiece(io, bytes, piece.name);
      const { asset } = await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" });
      pieces.push({ atlas, piece, document, asset });
    }
    if (!reviewDirectory) continue;
    await mkdir(reviewDirectory, { recursive: true });
    for (const name of REVIEWED[atlas]) {
      const { glb } = await runBlenderRecipe(root, { workspace: path.join(root, "pieces", `source.${name}`), files, spec: spec(atlas, name) });
      const source = path.join(reviewDirectory, `${name}.source.glb`), game = path.join(reviewDirectory, `${name}.glb`);
      await writeFile(source, new Uint8Array(await resolveAssetObject(root, glb)));
      await writeFile(game, new Uint8Array(await resolveAssetObject(root, pieces.find((each) => each.piece.name === name)!.asset)));
      await highToLowTriptych({ out: reviewDirectory, name, source, game, log });
    }
  }

  log("measure the descriptor");
  const descriptor = {
    schema: SIEGE_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", facing: "+Z", handedness: "right", grid: 0.6,
    origin: "A part that is one box is centred on its origin; a part of several boxes, the engine's frame and the standard stand on it. The trebuchet's arm and chest are centred, the arm along Z with the counterweight's end towards -Z.",
    bodies: "A piece's `collisionProxies` are the solid boxes its rigid body is made of, in the piece's frame; `fill` is the solid share of them and `mass` the body's in kilograms. A fragment is modelled for half extents of 1, the boulder and the pouch for a stone of radius 1: scale them to the body.",
    names: "<material>.<part>.<variant> for castle pieces, trebuchet.<part>.0 and standard.<part>.0 for the rest. Variants of a part are interchangeable.",
    materials: Object.fromEntries(SIEGE_ATLASES.map((atlas) => [atlas, {
      name: SIEGE_MATERIALS[atlas], normalMapSpace: "object",
      rule: "Unique UVs on TEXCOORD_0. normalTexture is baked in object space (extras.normalMapSpace \"object\": the mesh's own normal x 0.5 + 0.5, linear, glTF's +Y-up frame; render-engine NormalMapSpace::Object), so there are no tangents.",
      bakes: bakes[atlas],
    }])),
    lods: "None: a block has about a hundred triangles, so a level of half would save less than the draw calls of a second batch cost.",
    assets: pieces.map(({ atlas, piece, document }) => {
      const { name, ...fields } = piece;
      return { key: siegeKey(name), role: name, atlas, ...fields, triangles: triangles(document), bounds: documentBounds(document) };
    }),
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: SIEGE_DESCRIPTOR_ATTACHMENT, mediaType: "application/json" })).asset;

  log("encode the atlases as KTX2 (ktx create)");
  const delivered = await ktx2Assets(root, SIEGE_RELEASE, pieces.map(({ asset }) => asset));
  const selections = pieces.map(({ piece }, index) => ({ key: siegeKey(piece.name), variant: "default", ...(index === 0 ? { attachments: [{ name: SIEGE_DESCRIPTOR_ATTACHMENT }] } : {}) }));
  const packed = await exportKitBundle(root, {
    tarName: SIEGE_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor,
    documents: Object.fromEntries(pieces.map(({ piece, document }) => [piece.name, document])) as Record<string, Document>,
    lineage: {
      recipe: { script: `adapters/blender/${RECIPE}`, sha256: script.sha256, inputs: inputSha256, blenderVersion: script.blenderVersion },
      release: SIEGE_RELEASE, descriptor: descriptorAsset,
    },
  };
}

if (import.meta.main) await runKitCli("scripts/build-siege-castle.ts", SIEGE_RELEASE, buildSiegeCastle, { descriptorFile: true });
