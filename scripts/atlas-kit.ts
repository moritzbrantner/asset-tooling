// What the road-vehicles and street-kit builds share: one Blender run paints a kit's atlas, every piece's level is a run
// that takes its pages as declared inputs, and the descriptor says which level to draw at which distance.
import path from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { NodeIO, type Document } from "@gltf-transform/core";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { storeAssetObject } from "../src/asset-store.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { blenderScriptSpec, type BlenderSpecInput } from "../src/blender-script-spec.js";
import { canonicalJson } from "../src/canonical.js";
import { sha256Bytes } from "../src/hash.js";
import { buildKitPart, documentBounds, exportKitBundle, KIT_LOD_REFERENCE_FOV_Y, ktx2Assets, round, round3, scaledLodDistances, triangles, type KitPart } from "../src/kit-bundle.js";
import type { AssetRef } from "../src/operations.js";

export const VARIANTS = ["default", "lod1", "lod2"] as const;
type Variant = (typeof VARIANTS)[number];
export type AtlasPiece = {
  /** The most triangles of each level; a level a piece has no ceiling for is not built. */
  ceiling: readonly number[];
  /** Whether players can walk or drive into it. */
  solid?: boolean;
};
export type AtlasKit = {
  /** The rolling release and the file it carries, never numbered. */
  release: string; tar: string;
  /** What the keys begin with: `<prefix>.<piece>`. */
  prefix: string;
  /** The recipe and the Python files it loads, by the input's name. */
  script: string; sources: Record<string, string>;
  /** Files a piece needs beside the atlas, by the input's name. */
  extra?: (piece: string) => Promise<Record<string, { name: string; bytes: Uint8Array }>>;
  /** Pieces that paint pages of their own instead of using the atlas. */
  paintsItself?: (piece: string) => boolean;
  pieces: Record<string, AtlasPiece>;
  /** Where the first and the second level end for a piece a metre across, in metres. */
  distances: readonly [number, number];
  descriptor: { schema: string; name: string; [key: string]: unknown };
  /** Observations of a piece the descriptor passes on. */
  extras: readonly string[];
};

/** A catalogued archive's bytes, checked against the catalog's pin. */
export async function catalogArchive(id: string): Promise<Buffer> {
  const root = path.resolve(import.meta.dirname, "..");
  const read = async (name: string) => JSON.parse(await readFile(path.join(root, "catalog", name), "utf8"));
  const entry = (await read("storage.json")).entries.find((each: { sourceId: string }) => each.sourceId === id);
  const source = (await read("sources.json")).sources.find((each: { id: string }) => each.id === id);
  if (!entry || !source) throw new Error(`${id} is not in the catalog`);
  const bytes = await readFile(path.join(root, entry.path));
  if (sha256Bytes(bytes) !== source.source.sha256) throw new Error(`${entry.path} is not the catalogued file: run git lfs pull --include="${entry.path}"`);
  return bytes;
}

/** Run `work` over `items`, `width` at a time, keeping their order. */
async function pool<T, R>(items: readonly T[], width: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    for (let index = next++; index < items.length; index = next++) results[index] = await work(items[index]!);
  }));
  return results;
}

type Built = KitPart & { piece: string; variant: Variant };

export async function buildAtlasKit(kit: AtlasKit, { outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const names = Object.keys(kit.pieces);
  const recipe = await readBlenderRecipeSource(kit.script);
  const files: Record<string, Uint8Array> = { [kit.script]: recipe.bytes };
  const sources: Record<string, BlenderSpecInput> & { script: BlenderSpecInput } = { script: { path: kit.script, sha256: recipe.sha256 } };
  for (const [name, file] of Object.entries(kit.sources)) {
    const { bytes, sha256 } = await readBlenderRecipeSource(file);
    files[file] = bytes;
    sources[name] = { path: file, sha256 };
  }
  const spec = (piece: string, level: number, inputs: typeof sources) => blenderScriptSpec({
    assetId: `${kit.prefix}.${piece}`, inputs, blenderVersion: recipe.blenderVersion, arguments: { schemaVersion: 1, piece, level }, output: "piece.glb",
  });

  log("paint the atlas");
  const card = await buildKitPart(root, { workspace: path.join(root, "pieces", "atlas"), files, spec: spec("atlas", 0, sources) });
  const pages: Record<string, Uint8Array> = {};
  for (const texture of card.document.getRoot().listTextures()) pages[texture.getName().split("-").at(-1)!] = texture.getImage()!;
  if (!pages.colour || !pages.packed) throw new Error(`the atlas run gave the pages ${Object.keys(pages).join(", ")}`);

  const runs = names.flatMap((piece) => kit.pieces[piece]!.ceiling.map((_, level) => ({ piece, level, variant: VARIANTS[level]! })));
  const all: Built[] = await pool(runs, 3, async ({ piece, level, variant }) => {
    log(`generate ${piece} ${variant}`);
    const inputs = { ...sources }, own = { ...files };
    if (!kit.paintsItself?.(piece)) {
      for (const page of ["colour", "packed"] as const) {
        own[`${page}.png`] = pages[page]!;
        inputs[page] = { path: `${page}.png`, sha256: sha256Bytes(pages[page]!) };
      }
    }
    for (const [name, file] of Object.entries(await kit.extra?.(piece) ?? {})) {
      own[file.name] = file.bytes;
      inputs[name] = { path: file.name, sha256: sha256Bytes(file.bytes) };
    }
    return { piece, variant, ...await buildKitPart(root, { workspace: path.join(root, "pieces", `${piece}.${variant}`), files: own, spec: spec(piece, level, inputs) }) };
  });

  // A level exists only if it has at most half the triangles of the one before (docs/kit-standard.md).
  const built: Built[] = [];
  for (const piece of names) {
    let last = Infinity;
    for (const part of all.filter((each) => each.piece === piece)) {
      const count = triangles(part.document);
      if (part.variant !== "default" && count > last / 2) continue;
      const ceiling = kit.pieces[piece]!.ceiling[VARIANTS.indexOf(part.variant)]!;
      if (count > ceiling) throw new Error(`${piece} ${part.variant} has ${count} triangles, more than its ${ceiling}`);
      built.push(part);
      last = count;
    }
  }

  log("measure the descriptor");
  const tan = Math.tan((KIT_LOD_REFERENCE_FOV_Y / 2) * Math.PI / 180);
  const assets = names.map((piece) => {
    const levels = built.filter((part) => part.piece === piece);
    const { document, observations } = levels[0]!;
    const bounds = documentBounds(document);
    const size = [0, 1, 2].map((k) => bounds.max[k]! - bounds.min[k]!), center = round3([0, 1, 2].map((k) => (bounds.min[k]! + bounds.max[k]!) / 2));
    const radius = round(Math.hypot(...size) / 2);
    const distances = scaledLodDistances(kit.distances, bounds);
    const entry: Record<string, unknown> = {
      key: `${kit.prefix}.${piece}`, role: piece.split(".")[0], triangles: triangles(document), bounds,
      footprint: { width: round(size[0]!), depth: round(size[2]!), height: round(bounds.max[1]) },
      collisionProxies: kit.pieces[piece]!.solid ? [{ name: piece, tag: "solid", center, size: round3(size) }] : [],
      lods: {
        boundingSphere: { center, radius },
        levels: levels.map((level, index) => {
          const distance = index < levels.length - 1 ? distances[index] : undefined;
          return { variant: level.variant, triangles: triangles(level.document), minScreenSize: distance ? round(Number((radius / (distance * tan)).toFixed(4))) : 0, referenceMaxDistance: distance ?? null };
        }),
      },
    };
    for (const extra of kit.extras) if (observations[extra] !== undefined) entry[extra] = observations[extra];
    return entry;
  });
  const { name: attachment, ...said } = kit.descriptor;
  const descriptor = {
    units: "metre", up: "+Y", handedness: "right", ...said,
    lodSelection: {
      metric: "projected-bounding-sphere-height-fraction", referenceFovYDegrees: KIT_LOD_REFERENCE_FOV_Y,
      rule: "Use the first level whose minScreenSize is at most the asset's projected bounding-sphere diameter divided by the viewport height (radius / (distance * tan(fovY / 2)), scaled by the instance scale). referenceMaxDistance is the distance in metres at which that level ends for an unscaled instance at referenceFovYDegrees.",
    },
    assets,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: attachment, mediaType: "application/json" })).asset;

  log("encode the pages as KTX2 (ktx create)");
  const io = new NodeIO();
  const plain: AssetRef[] = [];
  for (const part of built) plain.push((await storeAssetObject(root, { bytes: await io.writeBinary(part.document), kind: "scene", mediaType: "model/gltf-binary" })).asset);
  const delivered = await ktx2Assets(root, kit.release, plain);
  const selections = built.map((part, index) => ({ key: `${kit.prefix}.${part.piece}`, variant: part.variant, ...(index === 0 ? { attachments: [{ name: attachment }] } : {}) }));
  const packed = await exportKitBundle(root, {
    tarName: kit.tar, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: delivered, attachments: [descriptorAsset] } },
  });
  return {
    ...packed, descriptor,
    documents: Object.fromEntries(built.map((part) => [`${part.piece}/${part.variant}`, part.document])) as Record<string, Document>,
    lineage: {
      recipe: { script: `adapters/blender/${kit.script}`, sha256: recipe.sha256, blenderVersion: recipe.blenderVersion, sources: Object.fromEntries(Object.entries(kit.sources).map(([name, file]) => [name, { script: `adapters/blender/${file}`, sha256: sources[name]!.sha256 }])) },
      release: kit.release, descriptor: descriptorAsset,
    },
  };
}
