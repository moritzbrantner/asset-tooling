// Level-of-detail coverage of built or fetched bundles (#858): per entry, which levels ship, their triangle ratios
// against LOD0, the descriptor's switch distances, skinning, morph targets and cut-out materials, and the processing-
// profile LOD strategy (asset-tooling/3d/processing-profiles) the entry's kind calls for. Per level it also counts the
// normal-mapped materials and the primitives that carry tangents (the high-to-low audit, #1030, docs/high-to-low.md).
//   bun scripts/audit-lods.ts <dir>... [--markdown]
// Each <dir> is either a gltf-resources-v1 bundle (manifest.json + scenes/) or a release directory of flat
// `<key>.<variant>.gltf` files (the humanoid releases). Read-only: only glTF JSON and descriptors are read, never the
// binary buffers, so meshopt-compressed bundles need no decoder. docs/lod-audit.md records the findings.
import path from "node:path";
import { readdir, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { processingFacet, type LodStrategy, type ProcessingFacet } from "../src/processing-profiles.ts";

export const LOD_AUDIT_SCHEMA = "lod-audit-v1";

type Gltf = {
  materials?: { name?: string; alphaMode?: string; normalTexture?: unknown }[];
  meshes?: { primitives: { indices?: number; mode?: number; attributes: Record<string, number>; targets?: unknown[] }[] }[];
  nodes?: { mesh?: number; skin?: number }[];
  skins?: { joints: number[] }[];
  accessors?: { count: number }[];
  animations?: unknown[];
};

export type LevelMeasure = {
  variant: string; triangles: number; vertices: number; materials: number; cutoutMaterials: number;
  /** Materials with a normal map; drawn primitives, and those of them carrying `TANGENT`. */
  normalMaps: number; primitives: number; tangentPrimitives: number;
  skins: number; joints: number; morphTargets: number; animations: number;
};
export type LevelEntry = LevelMeasure & { ratio: number; minScreenSize?: number; referenceMaxDistance?: number | null };
export type EntryAudit = {
  bundle: string; key: string; facets: ProcessingFacet[]; strategy: LodStrategy;
  levels: LevelEntry[]; skinVariants: number; finding: string;
};

/** Triangles, vertices and rig facts of one glTF, counting every node instance of a mesh. */
export function measureGltf(gltf: Gltf, variant: string): LevelMeasure {
  let triangles = 0, vertices = 0, morphTargets = 0, primitives = 0, tangentPrimitives = 0;
  for (const node of gltf.nodes ?? []) {
    for (const primitive of node.mesh === undefined ? [] : gltf.meshes?.[node.mesh]?.primitives ?? []) {
      const index = primitive.indices ?? primitive.attributes.POSITION;
      if ((primitive.mode ?? 4) === 4 && index !== undefined) triangles += gltf.accessors![index]!.count / 3;
      if (primitive.attributes.POSITION !== undefined) vertices += gltf.accessors![primitive.attributes.POSITION]!.count;
      morphTargets = Math.max(morphTargets, primitive.targets?.length ?? 0);
      primitives += 1;
      if (primitive.attributes.TANGENT !== undefined) tangentPrimitives += 1;
    }
  }
  return {
    variant, triangles, vertices, materials: gltf.materials?.length ?? 0,
    cutoutMaterials: (gltf.materials ?? []).filter((material) => material.alphaMode === "MASK" || material.alphaMode === "BLEND").length,
    normalMaps: (gltf.materials ?? []).filter((material) => material.normalTexture !== undefined).length, primitives, tangentPrimitives,
    skins: gltf.skins?.length ?? 0, joints: Math.max(0, ...(gltf.skins ?? []).map((skin) => skin.joints.length)),
    morphTargets, animations: gltf.animations?.length ?? 0,
  };
}

/**
 * The processing-profile facets an entry's kind selects (docs/production-candidates.md): skinned bodies and worn
 * items are `skinned` (+ `modular-equipment` for items), held items `attached-rigid + modular-equipment`, clips
 * without a skin `articulated`, cut-out foliage `static-scenery + vegetation`, everything else `static-scenery`. The
 * audit only reads the bundles, so the kind comes from the release and the measured rig.
 */
export function auditFacets(bundle: string, key: string, measure: LevelMeasure): ProcessingFacet[] {
  const wornOrHeld = /humanoid\.(equipment|clothing)|hair\.kit|^armor\.|^skin\.|^equipment\./.test(`${bundle}/${key}`.replace(/^.*\//, "")) ||
    /humanoid\.(equipment|clothing)|hair\.kit/.test(bundle);
  if (measure.skins > 0) return wornOrHeld ? ["skinned", "modular-equipment"] : ["skinned"];
  if (wornOrHeld) return ["attached-rigid", "modular-equipment"];
  if (measure.animations > 0) return ["articulated"];
  if (/effects/.test(bundle)) return ["static-scenery"];
  if (measure.cutoutMaterials > 0 && /nature|meadow|forest|marsh|ivy|moss|bush|pines|trees|climbing/.test(bundle)) return ["static-scenery", "vegetation"];
  return ["static-scenery"];
}

const STRICTNESS: LodStrategy[] = ["edge-collapse", "card-thinning", "deformation-aware", "none"];
function strategyOf(facets: ProcessingFacet[]): LodStrategy {
  const strategies = facets.map((facet) => processingFacet(facet).lod.strategy).filter((value): value is LodStrategy => value !== null);
  return strategies.reduce<LodStrategy>((best, next) => STRICTNESS.indexOf(next) > STRICTNESS.indexOf(best) ? next : best, "edge-collapse");
}

type DescriptorLevel = { variant: string; minScreenSize?: number; referenceMaxDistance?: number | null };
/** `key -> levels` from every descriptor in the bundle that has per-asset `lods` (kit and humanoid-item formats). */
async function descriptorLevels(dir: string): Promise<Map<string, DescriptorLevel[]>> {
  const out = new Map<string, DescriptorLevel[]>();
  const files: string[] = [];
  for (const sub of ["attachments", "."]) {
    if (!existsSync(path.join(dir, sub))) continue;
    for (const name of await readdir(path.join(dir, sub))) if (name.endsWith(".json") && name !== "manifest.json") files.push(path.join(dir, sub, name));
  }
  for (const file of files) {
    let descriptor: { assets?: unknown; lods?: { levels?: DescriptorLevel[] } };
    try { descriptor = JSON.parse(await readFile(file, "utf8")); } catch { continue; }
    if (descriptor.lods?.levels) out.set(path.basename(file).replace(/\.default\.humanoid-item\.json$/, ""), descriptor.lods.levels);
    // Kit descriptors list `{key, lods}` under `assets` or a nested section (the crag kit's `outcrops.entries`).
    const visit = (value: unknown): void => {
      if (Array.isArray(value)) return value.forEach(visit);
      if (!value || typeof value !== "object") return;
      const entry = value as { key?: unknown; lods?: { levels?: DescriptorLevel[] } };
      if (typeof entry.key === "string" && entry.lods?.levels) out.set(entry.key, entry.lods.levels);
      Object.values(value).forEach(visit);
    };
    visit(descriptor);
  }
  return out;
}

/** The JSON of a `.gltf` file, or the JSON chunk of a `.glb`. */
export async function readGltfJson(file: string): Promise<Gltf> {
  const bytes = await readFile(file);
  if (!file.endsWith(".glb")) return JSON.parse(bytes.toString("utf8")) as Gltf;
  const length = bytes.readUInt32LE(12);
  return JSON.parse(bytes.subarray(20, 20 + length).toString("utf8")) as Gltf;
}

const LEVEL = /^lod\d+$/;
/** `(key, variant)` of a flat release file name: `<key>.lodN`, `<key>.default`, or the whole stem as a default. */
function flatName(stem: string): [string, string] {
  const parts = stem.split(".");
  const last = parts.at(-1)!;
  if (LEVEL.test(last) || last === "default") return [parts.slice(0, -1).join("."), last];
  return [stem, "default"];
}

/** Every entry of one bundle or release directory. Skin/outfit variants of one figure count as one entry's variants. */
export async function auditBundle(dir: string): Promise<EntryAudit[]> {
  const bundle = path.basename(dir);
  const files: { key: string; variant: string; file: string }[] = [];
  if (existsSync(path.join(dir, "manifest.json"))) {
    const manifest = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8")) as { assets?: { key: string; variant: string; path: string }[] };
    for (const asset of manifest.assets ?? []) if (/\.gl(tf|b)$/.test(asset.path)) files.push({ key: asset.key, variant: asset.variant, file: path.join(dir, asset.path) });
  } else {
    for (const name of (await readdir(dir)).sort()) {
      if (!name.endsWith(".gltf")) continue;
      const [key, variant] = flatName(name.slice(0, -".gltf".length));
      files.push({ key, variant, file: path.join(dir, name) });
    }
  }
  const descriptors = await descriptorLevels(dir);
  const byKey = new Map<string, LevelMeasure[]>();
  for (const { key, variant, file } of files) {
    const measure = measureGltf(await readGltfJson(file), variant);
    byKey.set(key, [...byKey.get(key) ?? [], measure]);
  }
  const entries: EntryAudit[] = [];
  for (const [key, measures] of [...byKey].sort(([a], [b]) => a.localeCompare(b))) {
    // A variant `<family>.lodN` (or `lodN` of `default`) is a level of its family; other families are look variants.
    const family = (variant: string) => LEVEL.test(variant) ? "default" : variant.replace(/\.lod\d+$/, "");
    const baseFamily = measures.some((measure) => family(measure.variant) === "default") ? "default" : family(measures[0]!.variant);
    const own = measures.filter((measure) => family(measure.variant) === baseFamily);
    const base = own.find((measure) => measure.variant === baseFamily) ?? own[0]!;
    const facets = auditFacets(bundle, key, base);
    const levels = own.sort((a, b) => b.triangles - a.triangles).map((measure) => {
      const declared = descriptors.get(key)?.find((level) => level.variant === measure.variant);
      return { ...measure, ratio: base.triangles ? Math.round((measure.triangles / base.triangles) * 1000) / 1000 : 0,
        ...(declared?.minScreenSize !== undefined ? { minScreenSize: declared.minScreenSize } : {}),
        ...(declared?.referenceMaxDistance !== undefined ? { referenceMaxDistance: declared.referenceMaxDistance } : {}) };
    });
    const strategy = strategyOf(facets);
    entries.push({ bundle, key, facets, strategy, levels, skinVariants: measures.length - levels.length, finding: finding(levels, strategy) });
  }
  return entries;
}

/** One short classification an entry's levels earn under the kit standard's "a level halves the one before" rule. */
export function finding(levels: LevelEntry[], strategy: LodStrategy): string {
  if (strategy === "none") return "single level by profile (deformable)";
  if (levels.length === 1) return levels[0]!.triangles <= 300 ? "single level, trivially small" : "no LODs";
  const weak = levels.slice(1).filter((level, index) => level.triangles > levels[index]!.triangles * 0.5 + 0.5);
  return weak.length ? `levels that do not halve: ${weak.map((level) => level.variant).join(", ")}` : "levels halve";
}

function markdown(entries: EntryAudit[]): string {
  const rows = ["| Bundle | Entries | With LODs | Skinned | LOD0 triangles (max) | Typical lod1 / lod2 ratio | Switch distances (m) | Strategy | Normal-mapped / with tangents |",
    "| --- | ---: | ---: | ---: | ---: | --- | --- | --- | --- |"];
  const bundles = [...new Set(entries.map((entry) => entry.bundle))];
  for (const bundle of bundles) {
    const group = entries.filter((entry) => entry.bundle === bundle);
    const withLods = group.filter((entry) => entry.levels.length > 1);
    const median = (values: number[]) => values.length ? values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!.toFixed(2) : "—";
    const ratio = (variant: string) => median(withLods.flatMap((entry) => entry.levels.filter((level) => level.variant === variant).map((level) => level.ratio)));
    const distances = [...new Set(withLods.flatMap((entry) => entry.levels.map((level) => level.referenceMaxDistance).filter((value): value is number => typeof value === "number")))].sort((a, b) => a - b);
    const strategies = [...new Set(group.map((entry) => entry.strategy))].join(", ");
    const mapped = group.filter((entry) => entry.levels[0]!.normalMaps > 0);
    const tangents = mapped.filter((entry) => entry.levels[0]!.primitives > 0 && entry.levels[0]!.tangentPrimitives === entry.levels[0]!.primitives);
    rows.push(`| ${bundle} | ${group.length} | ${withLods.length} | ${group.filter((entry) => entry.levels[0]!.skins > 0).length} | ${Math.max(...group.map((entry) => entry.levels[0]!.triangles))} | ${withLods.length ? `${ratio("lod1")} / ${ratio("lod2")}` : "—"} | ${distances.length ? `${distances[0]}–${distances.at(-1)}` : "—"} | ${strategies} | ${mapped.length} / ${tangents.length} |`);
  }
  return rows.join("\n");
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const dirs = args.filter((arg) => !arg.startsWith("--"));
  if (dirs.length === 0) {
    console.error("Usage: bun scripts/audit-lods.ts <bundle-or-release-dir>... [--markdown]");
    process.exit(2);
  }
  const entries = (await Promise.all(dirs.map((dir) => auditBundle(path.resolve(dir))))).flat();
  console.log(args.includes("--markdown") ? markdown(entries) : JSON.stringify({ schema: LOD_AUDIT_SCHEMA, entries }, null, 2));
}
