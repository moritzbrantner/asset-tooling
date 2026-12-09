// The fence and wall family (#143, docs/fence-wall-kit.md) from the command line:
//
//   bun scripts/build-fence-wall.ts params
//       Every parameter's descriptor, the seed groups, the variants (styles), the preview layouts and the pieces of
//       assets/recipes/fence-wall.json, as JSON: the read side a workbench or the recipe server lists (#1041).
//   ASSET_TOOLING_BLENDER=<blender 5.2.2> bun scripts/build-fence-wall.ts build --out <dir> [--variants a,b] [--edits <variant>]
//       Builds each variant as components (scripts/fence-wall-components.ts) under <dir>. With --edits it then runs the
//       edit sequence on that variant in <dir>/edits (one piece's width, the weathering, a cope-stone reseed, undo, a
//       reversed build in a fresh store, and the piece edit again over a cleared cache with the other pieces preserved),
//       each step's executed/reused/preserved components, bytes and component hashes checked against its own claims.
//       Writes <dir>/pieces/<variant>/<entry>.glb (PNG textures, for Blender), a review kit (a gltf-resources-v1 bundle
//       with KTX2 textures and the fence-wall-descriptor-v1 attachment in <dir>/bundle, read by render-engine's
//       examples/kit_review) and <dir>/report.json.
//
// Nothing here publishes a release or changes a consumer.
import path from "node:path";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { canonicalJson, stablePrettyJson } from "../src/canonical.js";
import { stagesWith, type ComponentBuild, type ComponentEvidence } from "../src/component-builds.js";
import { fenceWallParameters, FENCE_WALL_PIECES } from "../src/fence-wall-recipe.js";
import { exportKitBundle, ktx2Asset, withKtx2Cache } from "../src/kit-bundle.js";
import { KIT_LOD_POLICY } from "../src/kit-lod-policy.js";
import type { AssetRef } from "../src/operations.js";
import { FENCE_WALL_DESCRIPTOR_SCHEMA, buildFenceWall, readFenceWallManifest } from "./fence-wall-components.ts";

export const FENCE_WALL_DESCRIPTOR_ATTACHMENT = "fence-wall-descriptor";
export const FENCE_WALL_TAR = "fence-wall.tar";

const seconds = (started: number) => Math.round((performance.now() - started) / 100) / 10;
const glbBytes = async (root: string, ref: AssetRef) => new Uint8Array(await resolveAssetObject(root, ref));

/** What a step of the report keeps of a build: the stages by status, its totals, and every component's output hash. */
function summary(build: ComponentBuild, started: number) {
  return {
    seconds: seconds(started), totals: build.totals,
    executed: stagesWith(build, "executed"), reused: stagesWith(build, "reused"), preserved: stagesWith(build, "preserved"),
    outputs: Object.fromEntries(Object.entries(build.outputs).map(([id, ref]) => [id, ref.sha256])),
  };
}

function expect(condition: boolean, message: string) {
  if (!condition) throw new Error(`edit sequence: ${message}`);
}
const same = (a: unknown, b: unknown) => canonicalJson(a as never) === canonicalJson(b as never);
const PIECES = FENCE_WALL_PIECES.map((piece) => `piece.${piece}`);

/**
 * The edit sequence on one variant, each step built over the last one's object store and cache (but the reversed
 * build, which starts from an empty store), every claim checked:
 * - one piece's edit (the end's width) reruns that piece, its assembly, the previews that use it and the descriptor;
 *   the other four pieces, their assemblies and the material are reused, and the connection description reruns over
 *   the new piece and comes out the same object: the logical connections are unchanged;
 * - a material edit (the weathering) reruns the material and everything dressed with it, never a piece or the
 *   connection;
 * - a cope-stone reseed (a stone wall) reruns every piece but keeps every port: the connection is the same object;
 * - undo builds nothing; the pieces and previews built in reverse order in a fresh store are the same objects;
 * - with the result cache gone, the piece edit keeps the accepted pieces and material by their evidence alone.
 */
export async function editSequence(root: string, variant: string, log: (line: string) => void) {
  // From an empty store, so every claim is about this run.
  await rm(root, { recursive: true, force: true });
  const manifest = await readFenceWallManifest();
  const base = manifest.variants[variant];
  if (!base) throw new Error(`no fence-wall variant '${variant}'`);
  const steps: Record<string, unknown>[] = [];
  const run = async (name: string, set: Record<string, unknown>, options: { seeds?: Record<string, number>; preserve?: Record<string, ComponentEvidence>; root?: string; order?: "reversed" } = {}) => {
    log(`edit ${name}`);
    const started = performance.now();
    const build = await buildFenceWall(options.root ?? root, { variant, set, ...(options.seeds ? { seeds: options.seeds } : {}), ...(options.order ? { order: options.order } : {}) },
      options.preserve ? { preserve: options.preserve } : {});
    steps.push({ step: name, set, seeds: options.seeds ?? {}, ...summary(build, started) });
    return build;
  };
  const cold = await run("cold", {});
  const width = base.params["end.width"] as number;
  const endEdit = { "end.width": Math.round((width >= 1.9 ? width - 0.1 : width + 0.1) * 100) / 100 };
  const piece = await run("one piece: end.width", endEdit);
  expect(same(stagesWith(piece, "executed"), ["piece.end", "connection", "assembly.end", "preview.run", "preview.yard", "descriptor"]), `the end edit ran ${stagesWith(piece, "executed")}`);
  for (const id of ["materials", ...PIECES.filter((p) => p !== "piece.end"), ...FENCE_WALL_PIECES.filter((p) => p !== "end").map((p) => `assembly.${p}`)]) {
    expect(piece.outputs[id]!.sha256 === cold.outputs[id]!.sha256 && stagesWith(piece, "reused").includes(id), `the end edit rebuilt ${id}`);
  }
  expect(piece.outputs.connection!.sha256 === cold.outputs.connection!.sha256, "the end edit changed the connection description");
  expect(piece.outputs["piece.end"]!.sha256 !== cold.outputs["piece.end"]!.sha256, "the end edit kept the end's geometry");
  const weathering = base.params.weathering as number;
  const material = await run("material: weathering", { ...endEdit, weathering: weathering >= 0.9 ? weathering - 0.1 : Math.round((weathering + 0.1) * 100) / 100 });
  expect(same(stagesWith(material, "executed"), ["materials", ...FENCE_WALL_PIECES.map((p) => `assembly.${p}`), "preview.run", "preview.yard", "descriptor"]), `the material edit ran ${stagesWith(material, "executed")}`);
  for (const id of [...PIECES, "connection"]) expect(material.outputs[id]!.sha256 === piece.outputs[id]!.sha256, `the material edit changed ${id}`);
  if (base.params.style === "stone-wall") {
    const reseed = await run("cope-stone reseed", endEdit, { seeds: { stones: (base.seeds?.stones ?? 0) + 1 } });
    for (const id of PIECES) expect(stagesWith(reseed, "executed").includes(id), `the reseed kept ${id}`);
    expect(reseed.outputs.connection!.sha256 === piece.outputs.connection!.sha256, "the reseed moved a port");
    expect(stagesWith(reseed, "reused").includes("materials"), "the reseed rebuilt the material");
  }
  const undo = await run("undo", {});
  expect(undo.totals.executed === 0 && undo.totals.bytesWritten === 0 && same(undo.outputs, cold.outputs), "undo built something");
  const fresh = path.join(root, "reversed");
  await rm(fresh, { recursive: true, force: true });
  const reversed = await run("reversed order, fresh store", {}, { root: fresh, order: "reversed" });
  expect(reversed.totals.reused === 0 && same(reversed.outputs, cold.outputs), "the reversed build in a fresh store differs from the cold build");
  await rm(path.join(root, ".asset-tooling/cache"), { recursive: true, force: true });
  const kept = ["materials", ...PIECES.filter((p) => p !== "piece.end")];
  const preserve = Object.fromEntries(kept.map((id) => [id, cold.record.components[id]!]));
  const pinned = await run("one piece, the rest preserved, cache cleared", endEdit, { preserve });
  expect(same(stagesWith(pinned, "preserved"), [...PIECES.filter((p) => p !== "piece.end"), "materials"]), `preserved ${stagesWith(pinned, "preserved")}`);
  expect(same(pinned.outputs, piece.outputs), "the preserved build differs from the cached one");
  return { variant, steps };
}

/**
 * The review kit: every variant's pieces and previews as bundle entries (`fence-wall.<variant>.<piece>`,
 * `fence-wall.<variant>.preview.<name>`, KTX2 textures as the kits ship), and the descriptor (the kit LOD policy, each
 * style's connection description, one entry per piece and preview) attached to the first entry. render-engine's
 * examples/kit_review reads it as it reads any kit.
 */
async function exportReviewKit(root: string, builds: Record<string, ComponentBuild>, log: (line: string) => void) {
  const connections: Record<string, unknown> = {}, assets: unknown[] = [], entries: { key: string; ref: AssetRef }[] = [];
  for (const [variant, build] of Object.entries(builds)) {
    const descriptor = JSON.parse(Buffer.from(await resolveAssetObject(root, build.outputs.descriptor!)).toString("utf8")) as { connection: unknown; assets: { key: string; kind: string; piece?: string; preview?: string }[] };
    connections[variant] = descriptor.connection;
    for (const entry of descriptor.assets) {
      assets.push(entry);
      entries.push({ key: entry.key, ref: build.outputs[entry.kind === "piece" ? `assembly.${entry.piece}` : `preview.${entry.preview}`]! });
    }
  }
  const descriptor = {
    schema: FENCE_WALL_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", facing: "+Z", handedness: "right", origin: "cell-centre-on-ground",
    lodPolicy: KIT_LOD_POLICY, connections, assets,
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor as never)}\n`), kind: FENCE_WALL_DESCRIPTOR_ATTACHMENT, mediaType: "application/json" })).asset;
  log("encode every texture as KTX2 (ktx create)");
  const selections: Record<string, unknown>[] = [], refs: AssetRef[] = [];
  await withKtx2Cache("fence-wall", async (cache) => {
    for (const { key, ref } of entries) {
      refs.push(await ktx2Asset(root, ref, cache));
      selections.push({ key, variant: "default", ...(selections.length === 0 ? { attachments: [{ name: FENCE_WALL_DESCRIPTOR_ATTACHMENT }] } : {}) });
    }
  });
  const packed = await exportKitBundle(root, { tarName: FENCE_WALL_TAR, log, invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets: refs, attachments: [descriptorAsset] } } });
  await writeFile(path.join(root, "descriptor.json"), `${JSON.stringify(descriptor, null, 2)}\n`);
  return { ...packed, descriptor };
}

export async function buildFenceWalls({ outDir, variants, edits, kit = true, log = () => {} }: { outDir: string; variants?: string[]; edits?: string; kit?: boolean; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const manifest = await readFenceWallManifest();
  const ids = variants ?? Object.keys(manifest.variants);
  const builds: Record<string, ComponentBuild> = {};
  const cold: Record<string, unknown> = {};
  for (const variant of ids) {
    if (!manifest.variants[variant]) throw new Error(`no variant '${variant}' in the manifest`);
    log(`build ${variant}`);
    const started = performance.now();
    builds[variant] = await buildFenceWall(root, { variant });
    cold[variant] = summary(builds[variant]!, started);
    const dir = path.join(root, "pieces", variant);
    await mkdir(dir, { recursive: true });
    for (const piece of FENCE_WALL_PIECES) {
      await writeFile(path.join(dir, `${piece}.glb`), await glbBytes(root, builds[variant]!.outputs[`assembly.${piece}`]!));
      await writeFile(path.join(dir, `${piece}.raw.glb`), await glbBytes(root, builds[variant]!.outputs[`piece.${piece}`]!));
    }
    for (const name of Object.keys(manifest.previews)) await writeFile(path.join(dir, `preview-${name}.glb`), await glbBytes(root, builds[variant]!.outputs[`preview.${name}`]!));
    await writeFile(path.join(dir, "descriptor.json"), Buffer.from(await resolveAssetObject(root, builds[variant]!.outputs.descriptor!)));
    await writeFile(path.join(dir, "record.json"), `${canonicalJson(builds[variant]!.record as never)}\n`);
  }
  const review = kit ? await exportReviewKit(root, builds, log) : null;
  const sequence = edits ? await editSequence(path.join(root, "edits"), edits, log) : null;
  const report = { schema: "fence-wall-report-v1", builds: cold, edits: sequence, bundle: review ? { tar: path.basename(review.tar), sha256: review.tarSha256, bytes: review.tarByteLength } : null };
  await writeFile(path.join(root, "report.json"), stablePrettyJson(report));
  return { builds, review, report };
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  const option = (name: string) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
  const log = (line: string) => console.error(`[fence-wall] ${line}`);
  try {
    if (command === "params") {
      console.log(stablePrettyJson(fenceWallParameters(await readFenceWallManifest())).trimEnd());
    } else if (command === "build" && option("--out")) {
      const variants = option("--variants")?.split(",");
      const result = await buildFenceWalls({ outDir: option("--out")!, ...(variants ? { variants } : {}), ...(option("--edits") ? { edits: option("--edits")! } : {}), kit: !args.includes("--no-kit"), log });
      console.log(stablePrettyJson({ bundle: result.review?.bundleDir ?? null, tar: result.review?.tar ?? null, report: path.join(path.resolve(option("--out")!), "report.json") }).trimEnd());
    } else {
      console.error("usage: bun scripts/build-fence-wall.ts params | build --out <dir> [--variants a,b] [--edits <variant>] [--no-kit]");
      process.exit(2);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    process.exit(1);
  }
}
