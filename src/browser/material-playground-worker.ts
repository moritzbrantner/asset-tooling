// Material playground worker (#860): runs the same generator as the headless build, off the page's main thread.
import { MATERIAL_CHANNELS, generateMaterial, normalizeMaterialPreset } from "../procedural-materials.ts";

self.onmessage = (event: MessageEvent<{ id: number; preset: unknown }>) => {
  const { id, preset } = event.data;
  try {
    const started = performance.now();
    const maps = generateMaterial(normalizeMaterialPreset(preset));
    const ms = performance.now() - started;
    const transfer = MATERIAL_CHANNELS.flatMap((channel) => { const value = maps[channel]; return value instanceof Uint8Array ? [value.buffer as ArrayBuffer] : []; });
    (self as unknown as Worker).postMessage({ id, maps, ms }, transfer);
  } catch (error) {
    (self as unknown as Worker).postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
