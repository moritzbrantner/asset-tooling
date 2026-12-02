// Terrain workbench session (#127, docs/terrain-workbench.md): builds the 2×2 patch grid with the recipe's own
// `buildTerrainPatchFiles`, passing the previous successful build of each patch so only components whose inputs
// changed execute (#139), and `preserve` for the components the user keeps. A refused or failed build changes
// nothing: the previous build stays the basis of the next one. A schema-3 recipe's saved guides (#140) arrive as
// bytes by declared path and are verified before anything builds. With a material transition recipe (#881), each
// patch also gets its grass/dirt/rock weights, recomputed only when their key changes.
import {
  buildTerrainPatchFiles, decodeGrayPng, loadTerrainPatchGuides, type TerrainDetailInstance, type TerrainPatchBuild, type TerrainPatchBuildRecord,
  type TerrainPatchRecipe, type Vec2,
} from "../terrain-patch-recipes.js";
import { normalizeTerrainMaterialRecipe, terrainMaterialComponentKey, terrainMaterialWeights } from "../terrain-material-transitions.js";
import { TERRAIN_WORKBENCH_GRID } from "./terrain-workbench-state.js";

export type TerrainWorkbenchPatch = {
  patch: Vec2;
  width: number;
  depth: number;
  /** Decoded from the build's own height.png, slope.png, exclusion.png and paint-<name>.png. */
  heights: Uint16Array;
  slope: Uint8Array;
  exclusion: Uint8Array;
  paint: Record<string, Uint8Array>;
  detail: TerrainDetailInstance[];
  record: TerrainPatchBuildRecord;
  stages: TerrainPatchBuild["stages"];
  heightSamplesEvaluated: number;
  files: Record<string, { sha256: string; byteLength: number }>;
  /** With a material recipe: RGBA8 weights (R grass, G dirt, B rock), their component key and whether they were recomputed. */
  materials?: { key: string; weights: Uint8Array; executed: boolean };
};

export type TerrainWorkbenchRunOptions = {
  /** Bytes of the recipe's declared guide files, by declared path. */
  guideFiles?: Readonly<Record<string, Uint8Array>> | undefined;
  /** A `terrain-material-transitions-v1` recipe whose dirt masks are paint layers of the terrain recipe. */
  materials?: unknown;
};

export class TerrainWorkbenchSession {
  #previous = new Map<string, { record: TerrainPatchBuildRecord; files: Record<string, Uint8Array> }>();
  #materials = new Map<string, { key: string; weights: Uint8Array }>();

  /** Builds every grid patch; reuses verified components of the last successful run and refuses to change `preserve`. */
  async run(recipe: TerrainPatchRecipe, preserve: readonly string[] = [], options: TerrainWorkbenchRunOptions = {}): Promise<TerrainWorkbenchPatch[]> {
    const guides = recipe.guides ? loadTerrainPatchGuides(recipe, (file) => options.guideFiles?.[file]) : undefined;
    const materials = options.materials === undefined ? undefined : normalizeTerrainMaterialRecipe(options.materials, recipe);
    const builds: TerrainPatchBuild[] = [];
    for (const patch of TERRAIN_WORKBENCH_GRID) {
      const previous = this.#previous.get(patch.join(","));
      builds.push(await buildTerrainPatchFiles(recipe, patch, {
        preserve, ...(guides ? { guides } : {}),
        ...(previous ? { previous: { record: previous.record, read: (file: string) => previous.files[file] } } : {}),
      }));
    }
    // Every patch built: only now does this run become the basis of the next one.
    for (const build of builds) this.#previous.set(build.record.patch.join(","), { record: build.record, files: build.files });
    const [width, depth] = recipe.samples;
    return builds.map((build) => {
      const slope = decodeGrayPng(build.files["slope.png"]!, width, depth, 8) as Uint8Array;
      const paint = Object.fromEntries(Object.keys(recipe.paint).map((name) =>
        [name, decodeGrayPng(build.files[`paint-${name}.png`]!, width, depth, 8) as Uint8Array]));
      const out: TerrainWorkbenchPatch = {
        patch: build.record.patch, width, depth,
        heights: decodeGrayPng(build.files["height.png"]!, width, depth, 16) as Uint16Array,
        slope, exclusion: decodeGrayPng(build.files["exclusion.png"]!, width, depth, 8) as Uint8Array, paint,
        detail: build.detail, record: build.record, stages: build.stages, heightSamplesEvaluated: build.heightSamplesEvaluated,
        files: Object.fromEntries(Object.entries(build.files).map(([name, bytes]) =>
          [name, { sha256: build.record.components[componentOf(name, build.record)]!.files[name]!, byteLength: bytes.byteLength }])),
      };
      if (materials) {
        const id = build.record.patch.join(","), cached = this.#materials.get(id);
        const key = terrainMaterialComponentKey(materials, Object.fromEntries(Object.entries(build.record.components).map(([name, c]) => [name, c.key])));
        const executed = cached?.key !== key;
        const weights = executed
          ? terrainMaterialWeights(recipe, materials, { firstSample: [build.record.patch[0] * (width - 1), build.record.patch[1] * (depth - 1)], width, depth, slope, paint })
          : cached!.weights;
        this.#materials.set(id, { key, weights });
        // A copy, so transferring it to the page keeps the cached weights.
        out.materials = { key, weights: weights.slice(), executed };
      }
      return out;
    });
  }
}

function componentOf(file: string, record: TerrainPatchBuildRecord): string {
  return Object.keys(record.components).find((name) => Object.hasOwn(record.components[name]!.files, file))!;
}
