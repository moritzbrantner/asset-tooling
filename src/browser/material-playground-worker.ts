// Material playground worker (#860): runs the same generator as the headless build, off the page's main thread. A layered
// recipe (#877) composes through the same module as the CLI, so its pixels match `build-procedural-material.ts`. With
// `evidence` (#880) it measures the material instead, as `build-procedural-material.ts --evidence` does, and returns
// the evidence report; the page starts a fresh worker for each report, so its cold timing is a cold worker's.
import { MATERIAL_CHANNELS, generateMaterial, normalizeMaterialPreset } from "../procedural-materials.ts";
import { composeMaterial, normalizeMaterialRecipe } from "../procedural-material-layers.ts";
import { materialEvidence, measureMaterial, type MaterialInput } from "../procedural-material-evidence.ts";

const hex = (digest: ArrayBuffer) => Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (bytes: Uint8Array) => hex(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>));
/** The browser and its version from the user agent, for the timings' environment. */
const browser = () => /(Firefox|Edg|Chrome|Safari)\/(\d+)/.exec(navigator.userAgent)?.slice(1, 3).join(" ") ?? "browser";

self.onmessage = async (event: MessageEvent<{ id: number; preset?: unknown; recipe?: unknown; evidence?: boolean }>) => {
  const { id, preset, recipe, evidence } = event.data;
  try {
    if (evidence) {
      const input: MaterialInput = recipe ? { recipe: normalizeMaterialRecipe(recipe) } : { preset: normalizeMaterialPreset(preset) };
      const report = await materialEvidence(input, measureMaterial(input), { hash: sha256, environment: `${browser()} worker (${navigator.platform || "unknown platform"})` });
      (self as unknown as Worker).postMessage({ id, evidence: report });
      return;
    }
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
