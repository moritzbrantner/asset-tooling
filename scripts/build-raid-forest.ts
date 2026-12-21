// Build Raid Defense's forest tiles (#133, docs/raid-forest.md): four appearance stages of one 1 m forest cell from
// the scripted Blender recipe adapters/blender/raid_forest.py, which reuses the Zoo tree family
// (adapters/blender/zoo_scenery.py) as its declared Python input `zoo`:
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-raid-forest.ts --out <directory>
// Each stage is one external.blender.script@1 run, checked through scene.import.gltf@2, and exported as a
// gltf-resources-v1 bundle (the kit format, untextured so no KTX2 pass) with the measured
// raid-forest-descriptor-v1 attached, packed to <directory>/raid-forest.tar (+ .sha256).
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import type { Document } from "@gltf-transform/core";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { storeAssetObject } from "../src/asset-store.js";
import { buildKitPart, documentBounds, exportKitBundle, runKitCli, triangles, type KitPart } from "../src/kit-bundle.js";

/** The stable stage IDs, in the order a forest is cut and grows back. Raid Defense maps its own forest state to one. */
export const RAID_FOREST_STAGES = ["stocked", "thinned", "depleted", "regrowing"] as const;
export type RaidForestStage = (typeof RAID_FOREST_STAGES)[number];
export const RAID_FOREST_KEY = "forest.mesh";
/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const RAID_FOREST_RELEASE = "raid-forest";
export const RAID_FOREST_TAR_NAME = "raid-forest.tar";
export const RAID_FOREST_DESCRIPTOR_SCHEMA = "raid-forest-descriptor-v1";
export const RAID_FOREST_DESCRIPTOR_ATTACHMENT = "raid-forest-descriptor";
export const RAID_FOREST_TILE = { width: 1, depth: 1 };

export function createRaidForestAssetSpec({ stage, scriptSha256, zooSha256, blenderVersion }: {
  stage: RaidForestStage; scriptSha256: string; zooSha256: string; blenderVersion: string;
}) {
  return blenderScriptSpec({
    assetId: `raid.forest.${stage}`,
    inputs: { script: { path: "raid_forest.py", sha256: scriptSha256 }, zoo: { path: "zoo_scenery.py", sha256: zooSha256 } },
    blenderVersion, arguments: { schemaVersion: 1, stage }, output: `forest-${stage}.glb`,
  });
}

export async function buildRaidForest({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const source = await readBlenderRecipeSource("raid_forest.py");
  const zoo = await readBlenderRecipeSource("zoo_scenery.py");
  const parts = new Map<RaidForestStage, KitPart>();
  for (const stage of RAID_FOREST_STAGES) {
    log(`generate ${stage} (external.blender.script@1 raid-forest recipe, scene.import.gltf@2)`);
    parts.set(stage, await buildKitPart(root, {
      workspace: path.join(root, "raid-forest", stage), files: { "raid_forest.py": source.bytes, "zoo_scenery.py": zoo.bytes },
      spec: createRaidForestAssetSpec({ stage, scriptSha256: source.sha256, zooSha256: zoo.sha256, blenderVersion: source.blenderVersion }),
    }));
  }

  log("measure the raid-forest descriptor");
  const descriptor = {
    schema: RAID_FOREST_DESCRIPTOR_SCHEMA, units: "metre", tile: RAID_FOREST_TILE, up: "+Y", facing: "+Z", handedness: "right",
    origin: "tile-ground-center", collision: "none", stateAuthority: "consumer",
    stages: [...parts].map(([stage, { document, observations }]) => {
      const bounds = documentBounds(document);
      return {
        stage, key: RAID_FOREST_KEY, variant: stage, triangles: triangles(document),
        materials: document.getRoot().listMaterials().map((material) => material.getName()).sort(),
        visual: { width: +(bounds.max[0] - bounds.min[0]).toFixed(6), depth: +(bounds.max[2] - bounds.min[2]).toFixed(6), height: +(bounds.max[1] - bounds.min[1]).toFixed(6) },
        bounds, piece: (observations as { piece: unknown }).piece,
      };
    }),
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: RAID_FOREST_DESCRIPTOR_ATTACHMENT, mediaType: "application/json" })).asset;
  const descriptorPath = path.join(root, "raid-forest.descriptor.json");
  await writeFile(descriptorPath, `${canonicalJson(descriptor)}\n`);

  const packed = await exportKitBundle(root, {
    tarName: RAID_FOREST_TAR_NAME, log,
    invocation: {
      parameters: {
        profile: GLTF_RESOURCES_BUNDLE_PROFILE,
        assets: RAID_FOREST_STAGES.map((stage, index) => ({ key: RAID_FOREST_KEY, variant: stage, ...(index === 0 ? { attachments: [{ name: RAID_FOREST_DESCRIPTOR_ATTACHMENT }] } : {}) })),
      },
      inputs: { assets: RAID_FOREST_STAGES.map((stage) => parts.get(stage)!.asset), attachments: [descriptorAsset] },
    },
  });
  return {
    ...packed, descriptor, descriptorPath,
    documents: Object.fromEntries([...parts].map(([stage, part]) => [stage, part.document])) as Record<RaidForestStage, Document>,
    lineage: {
      recipe: { script: "adapters/blender/raid_forest.py", sha256: source.sha256, zoo: { script: "adapters/blender/zoo_scenery.py", sha256: zoo.sha256 }, blenderVersion: source.blenderVersion },
      provenance: "procedural: original scripted geometry reusing the zoo-scenery tree family, no imported meshes, no third-party assets, no textures",
      release: RAID_FOREST_RELEASE, descriptor: descriptorAsset, parts: Object.fromEntries([...parts].map(([stage, part]) => [stage, part.asset])),
    },
  };
}

if (import.meta.main) await runKitCli("scripts/build-raid-forest.ts", "raid-forest", buildRaidForest, { summary: (result) => ({ descriptor: result.descriptorPath }) });
