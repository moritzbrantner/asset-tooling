// Web Worker of the terrain workbench (#127): runs the terrain recipe's own component build off the main thread and
// keeps the previous build, so an edit executes only the components it reaches. It also weights the grass/dirt/rock
// materials (#881) and generates each Material Studio preset's preview texture once. The page bundle maps `node:zlib`
// to node-zlib-shim.ts.
import "./node-buffer-shim.js";
import { generateMaterial, type MaterialPreset } from "../procedural-materials.js";
import { presetSha256 } from "../procedural-material-presets.js";
import { TerrainWorkbenchSession, type TerrainWorkbenchPatch } from "./terrain-workbench-compute.js";
import { terrainWorkbenchRecipe } from "./terrain-workbench-state.js";

/** Preview textures are generated at this size: the preset's own pattern and scale, at a quarter of the pixels. */
export const TERRAIN_PREVIEW_TEXTURE_SIZE = 256;
export type TerrainPreviewTexture = { sha256: string; size: number; metresPerTile: number; baseColor: Uint8Array };
export type TerrainWorkbenchJob = {
  id: number; recipe: unknown; preserve: string[];
  guideFiles?: Record<string, Uint8Array>; materials?: unknown;
  /** Effective presets by slot; textures are sent back only for those the page does not have yet. */
  presets?: Record<string, MaterialPreset>; haveTextures?: string[];
};
export type TerrainWorkbenchResult =
  | { id: number; ok: true; patches: TerrainWorkbenchPatch[]; milliseconds: number; textures: Record<string, TerrainPreviewTexture> }
  | { id: number; ok: false; error: string };

const session = new TerrainWorkbenchSession();
const textures = new Map<string, TerrainPreviewTexture>();

function previewTexture(preset: MaterialPreset): TerrainPreviewTexture {
  const sha256 = presetSha256(preset);
  let texture = textures.get(sha256);
  if (!texture) {
    const maps = generateMaterial({ ...preset, size: TERRAIN_PREVIEW_TEXTURE_SIZE as MaterialPreset["size"] });
    texture = { sha256, size: maps.size, metresPerTile: preset.metresPerTile, baseColor: maps.baseColor };
    textures.set(sha256, texture);
  }
  return texture;
}

self.onmessage = async (event: MessageEvent<TerrainWorkbenchJob>) => {
  const { id } = event.data;
  try {
    const started = performance.now();
    const patches = await session.run(terrainWorkbenchRecipe(event.data.recipe), event.data.preserve,
      { guideFiles: event.data.guideFiles, materials: event.data.materials });
    const have = new Set(event.data.haveTextures ?? []), sent: Record<string, TerrainPreviewTexture> = {};
    for (const [slot, preset] of Object.entries(event.data.presets ?? {})) {
      const texture = previewTexture(preset);
      if (!have.has(texture.sha256)) sent[slot] = { ...texture, baseColor: texture.baseColor.slice() };
    }
    const result: TerrainWorkbenchResult = { id, ok: true, patches, milliseconds: Math.round(performance.now() - started), textures: sent };
    const transfer = patches.flatMap((p) => [p.heights.buffer, p.slope.buffer, p.exclusion.buffer, ...Object.values(p.paint).map((m) => m.buffer),
      ...(p.materials ? [p.materials.weights.buffer] : [])]).concat(Object.values(sent).map((t) => t.baseColor.buffer));
    (self as unknown as Worker).postMessage(result, transfer as ArrayBuffer[]);
  } catch (error) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) } satisfies TerrainWorkbenchResult);
  }
};
