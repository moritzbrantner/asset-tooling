// The Greyhaven Outpost house family (#1004, docs/outpost-house-recipe.md) from the command line:
//
//   bun scripts/build-outpost-house.ts params
//       Every parameter's descriptor, the seed groups and the variants of assets/recipes/outpost-house.json, as JSON: the
//       read side a workbench or the recipe server lists (#1041).
//   bun scripts/build-outpost-house.ts plan
//       Reads a batch of house requests as JSON on stdin and prints their structural plans and roofing selections.
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-outpost-house.ts model --out <dir>
//       Reads one house request as JSON on stdin and returns the assembled LOD0 GLB and build evidence.
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-outpost-house.ts build --out <dir> [--variants a,b] [--edits <variant>]
//       Builds each variant as components (scripts/outpost-house-components.ts) under <dir>, timing each cold build. With
//       --edits it then runs the edit sequence on that variant (a roofing edit, a paint edit, a layout reseed, an open
//       doorway, undo, and the paint edit again over a cleared cache with the accepted modules preserved), each step's
//       executed/reused/preserved components, bytes, seconds and component hashes checked against its own expectations.
//       Writes <dir>/houses/<variant>/<level>.glb (PNG textures, for Blender), a review kit (gltf-resources-v1 bundle
//       with KTX2 textures, <dir>/bundle, read by render-engine's examples/kit_review) and <dir>/report.json.
//   bun scripts/build-outpost-house.ts candidates --out <dir> --to <review dir>
//       Writes one production-candidate-v1 directory per variant (docs/production-candidates.md) from <dir>'s review kit.
//
// Nothing here publishes a release or changes a consumer.
import path from "node:path";
import { spawnSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { NodeIO, type Document } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { assetObjectPortablePath, resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { canonicalJson, stablePrettyJson } from "../src/canonical.js";
import { stagesWith, type ComponentBuild, type ComponentEvidence } from "../src/component-builds.js";
import { exportKitBundle, ktx2Asset, withKtx2Cache } from "../src/kit-bundle.js";
import { KIT_LOD_POLICY } from "../src/kit-lod-policy.js";
import { hashRepositoryFiles, verifyProductionCandidate, writeProductionCandidate, type ProductionCandidateInput } from "../src/production-candidate.js";
import type { AssetRef } from "../src/operations.js";
import { outpostHouseMaterials, outpostHouseParameters, planOutpostHouse, resolveOutpostHouse, type OutpostHouseRequest } from "../src/outpost-house-recipe.js";
import { OUTPOST_KEY_PREFIX, OUTPOST_ROOF_PARTS } from "./build-outpost-kit.ts";
import { HOUSE_LEVELS, buildOutpostHouse, readOutpostHouseManifest } from "./outpost-house-components.ts";
import { NOT_MET } from "./production-studio-submit.ts";

const ROOT = path.resolve(import.meta.dir, "..");
export const HOUSE_DESCRIPTOR_SCHEMA = "outpost-house-descriptor-v1";
export const HOUSE_DESCRIPTOR_ATTACHMENT = "outpost-house-descriptor";
export const HOUSE_TAR = "outpost.house.tar";
/**
 * The owner's deliberate waivers (2026-12-09, after reviewing #1053's variants): the family draws the Outpost kit's
 * modules as the kit builds them, each with its own opaque material, and its far levels draw the kit's baked page
 * (the impostor its own). Any other failing check stays NOT MET for the reviewer.
 */
const OWNER_WAIVERS: Readonly<Record<string, string>> = {
  "material-limits": "Owner decision 2026-12-09: a house keeps the Outpost kit's per-module materials",
  "material-names-stable": "Owner decision 2026-12-09: the far levels draw the kit's baked page, the impostor its own",
};
/** Where a level ends on the high tier at the 60° reference (the kit's OUTPOST_LOD_DISTANCES): the studio's switch hints. */
const SWITCH_M = [null, 60, 150, 300, 600] as const;
/** The repository files a house's bytes depend on, hashed into every candidate. */
export const HOUSE_RECIPES = [
  "assets/recipes/outpost-house.json", "src/outpost-house-recipe.ts", "scripts/outpost-house-components.ts", "adapters/blender/outpost_house.py",
  // The authored .blend is LFS (the candidates workflow fetches only the candidates): its SHA-256 is in every module's
  // component record instead.
  "adapters/blender/outpost.py", "adapters/blender/kit_common.py", "adapters/blender/lod.py", "adapters/blender/lod_silhouette.py",
] as const;

const houseKey = (variant: string) => `outpost.house.${variant}`;
const glbBytes = async (root: string, ref: AssetRef) => new Uint8Array(await resolveAssetObject(root, ref));
const seconds = (started: number) => Math.round((performance.now() - started) / 100) / 10;

function producerRevision(): string | null {
  const git = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" });
  return git.status === 0 ? git.stdout.trim() || null : null;
}

/** What a step of the report keeps of a build: the stages by status, its totals, and every component's output hash. */
function summary(build: ComponentBuild, started: number) {
  return {
    seconds: seconds(started), totals: build.totals,
    executed: stagesWith(build, "executed"), reused: stagesWith(build, "reused"), preserved: stagesWith(build, "preserved"),
    outputs: Object.fromEntries(Object.entries(build.outputs).map(([id, ref]) => [id, ref.sha256])),
  };
}

/** Every primitive's geometry (indices and attributes) of a level, by node path: what a material edit must keep. */
async function geometry(root: string, ref: AssetRef) {
  const document = await new NodeIO().registerExtensions(ALL_EXTENSIONS).readBinary(await glbBytes(root, ref));
  const out: Record<string, string> = {};
  for (const node of document.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const name = [node.getName(), ...node.getTranslation(), ...node.getRotation()].join("|");
    mesh.listPrimitives().forEach((primitive, index) => {
      const arrays = [primitive.getIndices(), ...primitive.listSemantics().sort().map((s) => primitive.getAttribute(s))].map((a) => Array.from(a?.getArray() ?? []).join(","));
      out[`${name}#${index}`] = canonicalJson(arrays);
    });
  }
  return out;
}

const sameGeometry = async (root: string, a: AssetRef, b: AssetRef) => canonicalJson(await geometry(root, a)) === canonicalJson(await geometry(root, b));
const STRUCTURE = (build: ComponentBuild) => Object.keys(build.outputs).filter((id) => id.startsWith("module.") || id.startsWith("lod1."));

function expect(condition: boolean, message: string) {
  if (!condition) throw new Error(`edit sequence: ${message}`);
}

/**
 * The edit sequence on one variant, each step built over the last one's object store and cache, every claim checked:
 * a roofing edit and a paint edit (material only) keep the plan, every module and level, the far geometry, the proxies
 * and the chain as the same objects and the assembled geometry identical; a layout reseed and an open doorway
 * (structural) rerun the plan, the proxies and the chain but reuse every module still used and the materials; undo
 * builds nothing; with the result cache gone, the paint edit keeps the accepted modules by their evidence alone.
 */
export async function editSequence(root: string, variant: string, log: (line: string) => void) {
  const manifest = await readOutpostHouseManifest();
  const base = manifest.variants[variant]!;
  const key = houseKey(variant);
  const steps: Record<string, unknown>[] = [];
  const run = async (name: string, edit: Record<string, unknown>, seeds: Record<string, number> = {}, preserve?: Record<string, ComponentEvidence>) => {
    log(`edit ${name}`);
    const started = performance.now();
    const build = await buildOutpostHouse(root, { variant, key, set: edit, seeds }, preserve ? { preserve } : {});
    steps.push({ step: name, edit, seeds, ...summary(build, started) });
    return build;
  };
  const cold = await run("cold", {});
  const roofing = await run("roofing", { roof: base.params.roof === "slate" ? "shingle" : "slate" });
  const paint = await run("paint", { "palette.planks": "#5b6b7a" });
  for (const [name, build] of [["roofing", roofing], ["paint", paint]] as const) {
    expect(stagesWith(build, "executed").join() === ["materials", "far-bake", ...HOUSE_LEVELS.map((l) => `assembly.${l}`), "descriptor"].join(), `${name} ran ${stagesWith(build, "executed")}`);
    for (const id of ["plan", "proxies", "far-geometry", "chain", ...STRUCTURE(cold)]) expect(build.outputs[id]!.sha256 === cold.outputs[id]!.sha256, `${name} changed ${id}`);
    for (const level of HOUSE_LEVELS) expect(await sameGeometry(root, cold.outputs[`assembly.${level}`]!, build.outputs[`assembly.${level}`]!), `${name} moved ${level}'s geometry`);
  }
  const reseeded = await run("layout reseed", {}, { layout: (base.seeds?.layout ?? 0) + 1 });
  const opened = await run("open doorway", { doorway: base.params.doorway === "open" ? "leaf" : "open" });
  for (const [name, build] of [["layout reseed", reseeded], ["open doorway", opened]] as const) {
    // The plan's real dependants run again; the far geometry (cards per module, the block impostor) may come out the same
    // bytes when only windows moved, and the assemblies after it then reuse nothing they did not need.
    for (const id of ["plan", "proxies", "far-geometry", "chain"]) expect(stagesWith(build, "executed").includes(id), `${name} did not rerun ${id}`);
    for (const id of ["plan", "assembly.lod0", "descriptor"]) expect(build.outputs[id]!.sha256 !== cold.outputs[id]!.sha256, `${name} kept ${id}`);
    expect(build.outputs.materials!.sha256 === cold.outputs.materials!.sha256 && stagesWith(build, "reused").includes("materials"), `${name} rebuilt the materials`);
    for (const id of STRUCTURE(build)) expect(stagesWith(build, "reused").includes(id), `${name} rebuilt ${id}`);
  }
  const undo = await run("undo", {});
  expect(undo.totals.executed === 0 && undo.totals.bytesWritten === 0 && canonicalJson(undo.outputs) === canonicalJson(cold.outputs), "undo built something");
  await rm(path.join(root, ".asset-tooling/cache"), { recursive: true, force: true });
  const preserve = Object.fromEntries(STRUCTURE(cold).map((id) => [id, cold.record.components[id]!]));
  const pinned = await run("paint, modules preserved, cache cleared", { "palette.planks": "#5b6b7a" }, {}, preserve);
  expect(stagesWith(pinned, "preserved").join() === STRUCTURE(cold).join(), "the accepted modules were not preserved");
  expect(canonicalJson(pinned.outputs) === canonicalJson(paint.outputs), "the preserved build differs from the cached one");
  return { variant, steps };
}

/** A house's levels as the kit's bundle variants: lod0 is `default`. */
const levelVariant = (level: string) => (level === "lod0" ? "default" : level);

/**
 * The review kit: every variant's five levels as one bundle entry `outpost.house.<variant>` (KTX2 textures, as the kits
 * ship), and the descriptor (`outpost-house-descriptor-v1`, the kit LOD policy and one entry per house) attached to the
 * first entry. render-engine's examples/kit_review reads it as it reads any kit.
 */
async function exportReviewKit(root: string, builds: Record<string, ComponentBuild>, log: (line: string) => void) {
  const entries: unknown[] = [];
  for (const build of Object.values(builds)) entries.push(JSON.parse(Buffer.from(await resolveAssetObject(root, build.outputs.descriptor!)).toString("utf8")));
  const descriptor = { schema: HOUSE_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", facing: "+Z", handedness: "right", origin: "footprint-base-center", lodPolicy: KIT_LOD_POLICY, assets: entries };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: HOUSE_DESCRIPTOR_ATTACHMENT, mediaType: "application/json" })).asset;
  log("encode every texture as KTX2 (ktx create)");
  const selections: Record<string, unknown>[] = [], assets: AssetRef[] = [];
  await withKtx2Cache("outpost-house", async (cache) => {
    for (const [variant, build] of Object.entries(builds)) for (const level of HOUSE_LEVELS) {
      assets.push(await ktx2Asset(root, build.outputs[`assembly.${level}`]!, cache));
      selections.push({ key: houseKey(variant), variant: levelVariant(level), ...(selections.length === 0 ? { attachments: [{ name: HOUSE_DESCRIPTOR_ATTACHMENT }] } : {}) });
    }
  });
  const packed = await exportKitBundle(root, { tarName: HOUSE_TAR, log, invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets, attachments: [descriptorAsset] } } });
  await writeFile(path.join(root, "descriptor.json"), `${JSON.stringify(descriptor, null, 2)}\n`);
  return { ...packed, descriptor };
}

export async function buildHouses({ outDir, variants, edits, log = () => {} }: { outDir: string; variants?: string[]; edits?: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const manifest = await readOutpostHouseManifest();
  const ids = variants ?? Object.keys(manifest.variants);
  const builds: Record<string, ComponentBuild> = {};
  const cold: Record<string, unknown> = {};
  for (const variant of ids) {
    if (!manifest.variants[variant]) throw new Error(`no variant '${variant}' in the manifest`);
    log(`build ${variant}`);
    const started = performance.now();
    builds[variant] = await buildOutpostHouse(root, { variant, key: houseKey(variant) });
    cold[variant] = summary(builds[variant]!, started);
    const dir = path.join(root, "houses", variant);
    await mkdir(dir, { recursive: true });
    for (const level of HOUSE_LEVELS) await writeFile(path.join(dir, `${level}.glb`), await glbBytes(root, builds[variant]!.outputs[`assembly.${level}`]!));
    await writeFile(path.join(dir, "descriptor.json"), Buffer.from(await resolveAssetObject(root, builds[variant]!.outputs.descriptor!)));
    await writeFile(path.join(dir, "record.json"), `${canonicalJson(builds[variant]!.record)}\n`);
  }
  const kit = await exportReviewKit(root, builds, log);
  const sequence = edits ? await editSequence(path.join(root, "edits"), edits, log) : null;
  const report = { schema: "outpost-house-report-v1", builds: cold, edits: sequence, bundle: { tar: path.basename(kit.tar), sha256: kit.tarSha256, bytes: kit.tarByteLength } };
  await writeFile(path.join(root, "report.json"), stablePrettyJson(report));
  return { builds, kit, report };
}

/**
 * One production-candidate-v1 per variant (docs/production-candidates.md): its five levels as self-contained GLBs
 * from the review kit (KTX2 embedded), static-scenery, the house's box proxies, the switch distances of its chain, the
 * recipe files hashed. The house's eight opaque materials and its far levels' baked pages miss the static-scenery
 * profile's limits (one opaque material, every level's materials LOD0's); they are recorded as not met, never waived,
 * as the kit's own automatic submissions record them, so the reviewer decides.
 */
export async function writeHouseCandidates(outDir: string, to: string) {
  const root = path.resolve(outDir);
  const descriptor = JSON.parse(await readFile(path.join(root, "descriptor.json"), "utf8")) as { assets: { key: string; collisionProxies: { name: string; center: number[]; size: number[] }[]; lodChain: { levels: { level: string }[] } }[] };
  const manifest = JSON.parse(await readFile(path.join(root, "bundle", "manifest.json"), "utf8")) as { assets: { key: string; variant: string; path: string; sha256: string }[] };
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const revision = producerRevision();
  if (!revision) throw new Error("cannot determine the Outpost house candidate's producer revision");
  const recipes = await hashRepositoryFiles(ROOT, [...HOUSE_RECIPES]);
  const written: string[] = [];
  for (const house of descriptor.assets) {
    const variant = house.key.slice("outpost.house.".length);
    const dir = path.join(path.resolve(to), variant);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    const lods: ProductionCandidateInput["lods"] = [];
    const sources: ProductionCandidateInput["sources"] = [];
    for (const [index, level] of HOUSE_LEVELS.entries()) {
      const entry = manifest.assets.find((a) => a.key === house.key && a.variant === levelVariant(level))!;
      const document: Document = await io.read(path.join(root, "bundle", entry.path));
      for (const buffer of document.getRoot().listBuffers()) buffer.setURI("");
      await writeFile(path.join(dir, `lod${index}.glb`), await io.writeBinary(document));
      lods.push({ path: `lod${index}.glb`, switchDistanceM: SWITCH_M[index]! });
      sources.push({ role: index ? "review-kit-level" : "review-kit-entry", sha256: entry.sha256, mediaType: "model/gltf+json" });
    }
    const waivers: Record<string, string> = {};
    const input = (): ProductionCandidateInput => ({
      logicalAssetId: house.key, facets: ["static-scenery"],
      config: { recipe: "outpost-house", issue: "asset-tooling#1004", variant, levels: [...HOUSE_LEVELS], switchDistancesM: [...SWITCH_M], waivers },
      producer: { repository: "moritzbrantner/asset-tooling", revision, processors: [{ id: "external.blender.script", version: "1" }], receipts: [] },
      recipes, sources, baseline: null, lods, sockets: [],
      collision: { declaration: "proxies", path: null, proxies: house.collisionProxies.map((box, index) => ({
        id: `box-${index}-${box.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, shape: "box", space: "asset-local", target: house.key, geometry: { center: box.center, size: box.size },
      })) },
      evidence: {},
      review: {
        instructions: [
          `Outpost house family (asset-tooling#1004), variant ${variant}: a whole house assembled from the Outpost kit's modules by the family's recipe.`,
          "Judge it at the Greyhaven game camera (12 m, pitched 0.42 rad, 50° field of view) beside the kit's houses: coherent timber framing, legible openings, roofline and chimney.",
          "Each level is drawn from its switch distance on the high tier. The kit's per-module materials and the far levels' baked page are waived by the owner's decision of 2026-12-09; any other failed check is recorded as not met.",
        ],
        views: lods.map((lod, level) => ({ lod: level, distanceM: lod.switchDistanceM ?? 12 })),
        poses: [],
      },
    });
    for (let attempt = 0; ; attempt += 1) {
      try {
        await writeProductionCandidate(dir, input());
        break;
      } catch (error) {
        const failed = /technical check '([a-z-]+)' failed: (.+)$/.exec((error as Error).message);
        if (!failed || attempt > 8) throw error;
        const owner = OWNER_WAIVERS[failed[1]!];
        waivers[failed[1]!] = owner === undefined ? `${NOT_MET}${failed[2]}` : `${owner} (${failed[2]})`;
      }
    }
    await verifyProductionCandidate(dir, { repositoryRoot: ROOT });
    written.push(dir);
  }
  return written;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseHouseRequest(value: unknown): OutpostHouseRequest {
  if (!isRecord(value) || Object.keys(value).some((key) => key !== "variant" && key !== "set" && key !== "seeds")) {
    throw new Error("expected a house request with optional variant, set and seeds fields");
  }
  const { variant, set, seeds } = value;
  if (variant !== undefined && typeof variant !== "string") throw new Error("variant must be a string");
  if (set !== undefined && !isRecord(set)) throw new Error("set must be an object");
  if (seeds !== undefined && (!isRecord(seeds) || Object.keys(seeds).some((key) => key !== "layout"))) {
    throw new Error("seeds must be an object with an optional layout seed");
  }
  const layout = seeds?.layout;
  if (layout !== undefined && typeof layout !== "number") throw new Error("the layout seed must be a number");
  const request: OutpostHouseRequest = {};
  if (variant !== undefined) request.variant = variant;
  if (set !== undefined) request.set = set;
  if (layout !== undefined) request.seeds = { layout };
  return request;
}

async function planHouseRequests(value: unknown) {
  if (!isRecord(value) || Object.keys(value).length !== 1 || !Array.isArray(value.requests)) {
    throw new Error("expected a JSON object with a requests array");
  }
  const manifest = await readOutpostHouseManifest();
  const requests: unknown[] = value.requests;
  return { plans: requests.map((input, index) => {
    try {
      const request = parseHouseRequest(input);
      if (request.variant !== undefined && !Object.hasOwn(manifest.variants, request.variant)) {
        throw new Error(`no outpost house variant '${request.variant}'`);
      }
      const resolved = resolveOutpostHouse(manifest, request);
      const plan = planOutpostHouse(manifest, resolved);
      const roofParts = OUTPOST_ROOF_PARTS.filter((part) => plan.parts.includes(part)).map((part) => `${OUTPOST_KEY_PREFIX}.${part}`);
      return { plan, roof: outpostHouseMaterials(manifest, resolved).roof, roofParts };
    } catch (error) {
      throw new Error(`requests[${index}]: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  }) };
}

async function buildHouseModel(outDir: string, request: OutpostHouseRequest) {
  const root = path.resolve(outDir);
  const started = performance.now();
  const build = await buildOutpostHouse(root, request);
  const assembly = build.stages.find(({ id }) => id === "assembly.lod0")!;
  const { triangles, materials } = assembly.observations;
  const { blenderVersion } = build.record.components.materials!.implementation;
  const output = assembly.output;
  const plan: unknown = JSON.parse((await resolveAssetObject(root, build.outputs.plan!)).toString("utf8"));
  return {
    path: path.join(root, assetObjectPortablePath(output)),
    sha256: output.sha256, byteLength: output.byteLength, triangles, materials, plan,
    blenderVersion, producerRevision: producerRevision(),
    ...summary(build, started),
  };
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  const option = (name: string) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
  const log = (line: string) => console.error(`[outpost-house] ${line}`);
  try {
    if (command === "params") {
      console.log(stablePrettyJson(outpostHouseParameters(await readOutpostHouseManifest())).trimEnd());
    } else if (command === "plan" && args.length === 0) {
      const input: unknown = JSON.parse(await Bun.stdin.text());
      console.log(stablePrettyJson(await planHouseRequests(input)).trimEnd());
    } else if (command === "model" && args.length === 2 && args[0] === "--out" && args[1] && !args[1].startsWith("--")) {
      const input: unknown = JSON.parse(await Bun.stdin.text());
      console.log(stablePrettyJson(await buildHouseModel(args[1], parseHouseRequest(input))).trimEnd());
    } else if (command === "build" && option("--out")) {
      const variants = option("--variants")?.split(",");
      const result = await buildHouses({ outDir: option("--out")!, ...(variants ? { variants } : {}), ...(option("--edits") ? { edits: option("--edits")! } : {}), log });
      console.log(stablePrettyJson({ bundle: result.kit.bundleDir, tar: result.kit.tar, tarSha256: result.kit.tarSha256, report: path.join(path.resolve(option("--out")!), "report.json") }).trimEnd());
    } else if (command === "candidates" && option("--out") && option("--to")) {
      console.log((await writeHouseCandidates(option("--out")!, option("--to")!)).join("\n"));
    } else {
      console.error("usage: bun scripts/build-outpost-house.ts params | plan | model --out <dir> | build --out <dir> [--variants a,b] [--edits <variant>] | candidates --out <dir> --to <review dir>");
      process.exit(2);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    process.exit(1);
  }
}
