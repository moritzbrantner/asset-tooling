// Material playground worker (#860): runs the same generator as the headless build, off the page's main thread. A layered
// recipe (#877) composes through the same module as the CLI, so its pixels match `build-procedural-material.ts`.
import { MATERIAL_CHANNELS, generateMaterial, normalizeMaterialPreset } from "../procedural-materials.ts";
import { composeMaterial, normalizeMaterialRecipe } from "../procedural-material-layers.ts";

self.onmessage = (event: MessageEvent<{ id: number; preset?: unknown; recipe?: unknown }>) => {
  const { id, preset, recipe } = event.data;
  try {
    const started = performance.now();
    const maps = recipe ? composeMaterial(normalizeMaterialRecipe(recipe)) : { ...generateMaterial(normalizeMaterialPreset(preset)), masks: {} };
    const ms = performance.now() - started;
    const transfer = [...MATERIAL_CHANNELS.flatMap((channel) => { const value = maps[channel]; return value instanceof Uint8Array ? [value.buffer as ArrayBuffer] : []; }),
      ...Object.values(maps.masks).map((mask) => mask.buffer as ArrayBuffer)];
    (self as unknown as Worker).postMessage({ id, maps, ms }, transfer);
  } catch (error) {
    (self as unknown as Worker).postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
