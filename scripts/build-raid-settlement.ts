// Build Raid Defense's settlement (docs/raid-settlement.md): its buildings, towers with the parts that aim and fire, building
// sites, damage, ruins, roads, shots and stock, from the scripted Blender recipe adapters/blender/raid_settlement.py:
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-raid-settlement.ts --out <directory>
// One external.blender.script@1 run writes every piece as a node of one GLB, checked through scene.import.gltf@2. It is exported
// as a gltf-resources-v1 bundle with the raid-settlement-descriptor attached, packed to <directory>/raid-settlement.tar, and
// written once more as the single meshopt file a browser game downloads.
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { Logger, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { meshopt, weld } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { canonicalJson } from "../src/canonical.js";
import { buildKitPart, exportKitBundle, runKitCli } from "../src/kit-bundle.js";

/** One rolling release, never numbered. */
export const RAID_SETTLEMENT_RELEASE = "raid-settlement";
export const RAID_SETTLEMENT_KEY = "raid-settlement.pieces";
export const RAID_SETTLEMENT_TAR_NAME = "raid-settlement.tar";
/** The one file with every piece that a browser game loads. */
export const RAID_SETTLEMENT_GLB_NAME = "raid-settlement.pieces.glb";
export const RAID_SETTLEMENT_DESCRIPTOR_NAME = "raid-settlement.descriptor.json";
export const RAID_SETTLEMENT_DESCRIPTOR_SCHEMA = "raid-settlement-descriptor-v1";
export const RAID_SETTLEMENT_DESCRIPTOR_ATTACHMENT = "raid-settlement-descriptor";
const RECIPE = { script: "raid_settlement.py", shapes: "raid_settlement_shapes.py" } as const;

/** What the recipe says of a piece: its size, and the numbers a game needs, such as where a turret turns. */
export type SettlementPiece = { triangles: number; bounds: { min: number[]; max: number[] } } & Record<string, unknown>;

export async function buildRaidSettlement({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const script = await readBlenderRecipeSource(RECIPE.script), shapes = await readBlenderRecipeSource(RECIPE.shapes);
  log("lay the pieces (external.blender.script@1 raid_settlement.py, scene.import.gltf@2)");
  const part = await buildKitPart(root, {
    workspace: path.join(root, "raid-settlement"), files: { [RECIPE.script]: script.bytes, [RECIPE.shapes]: shapes.bytes },
    spec: blenderScriptSpec({
      assetId: RAID_SETTLEMENT_KEY, inputs: { script: { path: RECIPE.script, sha256: script.sha256 }, shapes: { path: RECIPE.shapes, sha256: shapes.sha256 } },
      blenderVersion: script.blenderVersion, arguments: { schemaVersion: 1 }, output: "raid-settlement.glb",
    }),
  });
  const pieces = (part.observations as { pieces: Record<string, SettlementPiece> }).pieces;
  const descriptor = {
    schema: RAID_SETTLEMENT_DESCRIPTOR_SCHEMA, units: "metre", tile: { width: 1, depth: 1 }, up: "+Y", facing: "+Z", handedness: "right",
    origin: "tile-ground-center, or where a moving part turns", glow: "1 - alpha of COLOR_0", collision: "none", stateAuthority: "consumer", pieces,
  };
  const bytes = Buffer.from(`${canonicalJson(descriptor as never)}\n`);
  const descriptorAsset = (await storeAssetObject(root, { bytes, kind: RAID_SETTLEMENT_DESCRIPTOR_ATTACHMENT, mediaType: "application/json" })).asset;
  await writeFile(path.join(root, RAID_SETTLEMENT_DESCRIPTOR_NAME), bytes);

  const packed = await exportKitBundle(root, {
    tarName: RAID_SETTLEMENT_TAR_NAME, log,
    invocation: {
      parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: [{ key: RAID_SETTLEMENT_KEY, variant: "default", attachments: [{ name: RAID_SETTLEMENT_DESCRIPTOR_ATTACHMENT }] }] },
      inputs: { assets: [part.asset], attachments: [descriptorAsset] },
    },
  });

  await MeshoptEncoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });
  const document = (await io.readBinary(new Uint8Array(await resolveAssetObject(root, part.asset)))).setLogger(new Logger(Logger.Verbosity.WARN));
  // One grid for the whole file, so that neighbouring pieces still meet.
  await document.transform(weld(), meshopt({ encoder: MeshoptEncoder, level: "medium", quantizationVolume: "scene" }));
  const glb = await io.writeBinary(document);
  await writeFile(path.join(root, RAID_SETTLEMENT_GLB_NAME), glb);
  const triangles = Object.values(pieces).reduce((sum, piece) => sum + piece.triangles, 0);
  log(`${Object.keys(pieces).length} pieces, ${triangles} triangles, ${(glb.byteLength / 1e3).toFixed(0)} kB as ${RAID_SETTLEMENT_GLB_NAME}`);
  return {
    ...packed, descriptor, glb, document: part.document,
    lineage: {
      release: RAID_SETTLEMENT_RELEASE, descriptor: descriptorAsset, part: part.asset,
      recipe: { script: `adapters/blender/${RECIPE.script}`, sha256: script.sha256, shapes: { script: `adapters/blender/${RECIPE.shapes}`, sha256: shapes.sha256 }, blenderVersion: script.blenderVersion },
      provenance: "procedural: original scripted geometry, no imported meshes, no third-party assets, no textures",
    },
  };
}

if (import.meta.main) await runKitCli("scripts/build-raid-settlement.ts", RAID_SETTLEMENT_RELEASE, buildRaidSettlement, { summary: (result) => ({ glbBytes: result.glb.byteLength }) });
