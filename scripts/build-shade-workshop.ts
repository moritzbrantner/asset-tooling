// Build the Shade workshop kit (docs/shade-workshop.md) from the scripted recipe adapters/blender/shade_workshop.py:
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-shade-workshop.ts [--textures full|half] --out <directory>
// One external.blender.script@1 run bakes every piece high to low onto one atlas and writes them as the nodes of one GLB,
// which this script splits into one asset per piece. <directory> becomes the object-store root; the bundle is exported to
// <directory>/bundle and packed to <directory>/shade-workshop.kit.tar.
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

export const SHADE_KEY_PREFIX = "shade-workshop.kit";
/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const SHADE_RELEASE = "shade-workshop";
export const SHADE_TAR_NAME = "shade-workshop.kit.tar";
export const SHADE_MATERIAL = "shade-workshop";
export const SHADE_DESCRIPTOR_SCHEMA = "shade-workshop-descriptor-v1";
export const SHADE_DESCRIPTOR_ATTACHMENT = "shade-workshop-descriptor";
export const SHADE_ATLAS_EDGE = 2048;
/** Full-detail triangle ceilings: a room holds a handful of things and one figure, close to the camera. */
export const SHADE_TRIANGLE_BUDGET = { cast: 4000, wood: 2600, metal: 2600, figure: 900 } as const;
/** The baked normals are object space: the mesh needs no tangents, whatever the validator expects of a normal map. */
const VALIDATOR_WARNINGS = ["MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"];
const RECIPE = "shade_workshop.py";
const INPUTS = { common: "kit_common.py", highlow: "high_to_low.py", lodbake: "lod_bake.py", castle: "siege_castle.py" } as const;
/** Pieces whose triptych stands for the kit in a review. */
const REVIEWED = ["hand", "crate", "lamp.stand"];

/** What the recipe says of a piece (`info` in shade_workshop.py). */
type Piece = { name: string; part: string; variant: number; group: keyof typeof SHADE_TRIANGLE_BUDGET; triangles: number; [field: string]: unknown };

export const shadeKey = (piece: string) => `${SHADE_KEY_PREFIX}.${piece}`;

export function createShadeSpec({ edge = SHADE_ATLAS_EDGE, source = null, scriptSha256, inputSha256, blenderVersion }: {
  edge?: number; source?: string | null; scriptSha256: string; inputSha256: Record<keyof typeof INPUTS, string>; blenderVersion: string;
}) {
  return blenderScriptSpec({
    assetId: `${SHADE_KEY_PREFIX}.${source ? `source.${source}` : "atlas"}`,
    inputs: {
      script: { path: RECIPE, sha256: scriptSha256 },
      ...Object.fromEntries(Object.entries(INPUTS).map(([name, file]) => [name, { path: file, sha256: inputSha256[name as keyof typeof INPUTS] }])),
    },
    blenderVersion, arguments: { schemaVersion: 1, edge, source }, output: "workshop.glb", reproducibility: "approximate",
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

export async function buildShadeWorkshop({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const script = await readBlenderRecipeSource(RECIPE);
  const inputs = await Promise.all(Object.entries(INPUTS).map(async ([name, file]) => [name, file, await readBlenderRecipeSource(file)] as const));
  const files = { [RECIPE]: script.bytes, ...Object.fromEntries(inputs.map(([, file, source]) => [file, source.bytes])) };
  const inputSha256 = Object.fromEntries(inputs.map(([name, , source]) => [name, source.sha256])) as Record<keyof typeof INPUTS, string>;
  const spec = (source: string | null = null) => createShadeSpec({ source, scriptSha256: script.sha256, inputSha256, blenderVersion: script.blenderVersion });

  const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
  log("generate and bake the atlas");
  const built = await buildKitPart(root, { workspace: path.join(root, "pieces", "atlas"), files, spec: spec(), allowedValidatorWarnings: VALIDATOR_WARNINGS });
  for (const material of built.document.getRoot().listMaterials()) markHighToLow(material);
  const bytes = await io.writeBinary(built.document);
  const pieces: { piece: Piece; document: Document; asset: AssetRef }[] = [];
  for (const piece of built.observations.pieces as Piece[]) {
    const document = await onlyPiece(io, bytes, piece.name);
    const { asset } = await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "scene", mediaType: "model/gltf-binary" });
    pieces.push({ piece, document, asset });
  }
  const reviewDirectory = process.env[HIGH_TO_LOW_REVIEW_ENV];
  if (reviewDirectory) {
    await mkdir(reviewDirectory, { recursive: true });
    for (const name of REVIEWED) {
      const { glb } = await runBlenderRecipe(root, { workspace: path.join(root, "pieces", `source.${name}`), files, spec: spec(name) });
      const source = path.join(reviewDirectory, `${name}.source.glb`), game = path.join(reviewDirectory, `${name}.glb`);
      await writeFile(source, new Uint8Array(await resolveAssetObject(root, glb)));
      await writeFile(game, new Uint8Array(await resolveAssetObject(root, pieces.find((each) => each.piece.name === name)!.asset)));
      await highToLowTriptych({ out: reviewDirectory, name, source, game, log });
    }
  }

  log("measure the descriptor");
  const descriptor = {
    schema: SHADE_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", facing: "+Z", handedness: "right",
    origin: "A thing or a lamp stands on its origin. A part of the figure hangs from its joint. Every other piece says in `placement` where its origin is.",
    bodies: "`collisionProxies` are the solid boxes of a thing, `shadowHull` the convex pieces (corner lists) its shadow is projected from, `light` where its lamp burns; all in the piece's frame, in metres. A lamp has no shadowHull pieces: it is slim and casts nothing in the game. The kit draws no flame: the game adds what glows.",
    names: "<piece>, or <piece>.<variant> where there are several; variants are interchangeable.",
    joints: built.observations.joints,
    figure: "Rigid parts, posed by the game: hips at joints.hip; chest, head, scarf, tail and arms on the chest, a forearm at joints.elbow below the shoulder; thighs aside by joints.hipAside, a shin at joints.knee above the sole. The same parts, flattened and black, are the figure's shadow.",
    materials: { workshop: {
      name: SHADE_MATERIAL, normalMapSpace: "object",
      rule: "Unique UVs on TEXCOORD_0. normalTexture is baked in object space (extras.normalMapSpace \"object\": the mesh's own normal x 0.5 + 0.5, linear, glTF's +Y-up frame; render-engine NormalMapSpace::Object), so there are no tangents.",
      bakes: built.observations.bakes,
    } },
    lods: "None: a room holds a handful of pieces, all of them within about 15 m of the camera.",
    assets: pieces.map(({ piece, document }) => {
      const { name, ...fields } = piece;
      return { key: shadeKey(name), role: name, ...fields, triangles: triangles(document), bounds: documentBounds(document) };
    }),
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: SHADE_DESCRIPTOR_ATTACHMENT, mediaType: "application/json" })).asset;

  log("encode the atlases as KTX2 (ktx create)");
  const delivered = await ktx2Assets(root, SHADE_RELEASE, pieces.map(({ asset }) => asset));
  const selections = pieces.map(({ piece }, index) => ({ key: shadeKey(piece.name), variant: "default", ...(index === 0 ? { attachments: [{ name: SHADE_DESCRIPTOR_ATTACHMENT }] } : {}) }));
  const packed = await exportKitBundle(root, {
    tarName: SHADE_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor,
    documents: Object.fromEntries(pieces.map(({ piece, document }) => [piece.name, document])) as Record<string, Document>,
    lineage: {
      recipe: { script: `adapters/blender/${RECIPE}`, sha256: script.sha256, inputs: inputSha256, blenderVersion: script.blenderVersion },
      release: SHADE_RELEASE, descriptor: descriptorAsset,
    },
  };
}

if (import.meta.main) await runKitCli("scripts/build-shade-workshop.ts", SHADE_RELEASE, buildShadeWorkshop, { descriptorFile: true });
