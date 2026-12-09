// The field path tile family (#143, docs/field-path-tiles.md) from the command line:
//
//   bun scripts/build-field-path-tiles.ts params
//       Every parameter's descriptor, the seed groups, the variants, the previews and the sixteen pieces of
//       assets/recipes/field-path-tiles.json, as JSON (#1041's read side).
//   bun scripts/build-field-path-tiles.ts build --out <dir> [--variants a,b]
//       Builds each variant's sixteen tiles, atlas and previews as components (src/field-path-tiles.ts) under <dir>,
//       then the edit sequence on each (the dead ends' turning circle, a repack, a smaller selection, undo, a reversed
//       build in a fresh store), each step's executed and reused components checked. Writes <dir>/<variant>/: every
//       tile and the atlas as PNG, review sheets (the sixteen pieces, and each preview at 16, 32, 64 and 96 px per tile
//       with bilinear filtering, as a game zooms), a selected bundle holding only the pieces the previews use (a
//       sprite-atlas-png-v1 bundle that loads without the producer's store), and <dir>/report.json.
//
// No Blender. Nothing here publishes a release or changes a consumer.
import path from "node:path";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { resolveAssetObject } from "../src/asset-store.js";
import { exportAssetBundle, readAssetBundleSpriteAtlas, verifyAssetBundle, SPRITE_ATLAS_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { stablePrettyJson } from "../src/canonical.js";
import { stagesWith, type ComponentBuild } from "../src/component-builds.js";
import { encodeRgbaPng } from "../src/effect-flipbook-raster.js";
import {
  FIELD_PATH_CODES, buildFieldPath, evaluateFieldPathLayout, fieldPathFamilyConnection, fieldPathAppearance, fieldPathParameters,
  readFieldPathConnection, readFieldPathManifest, resolveFieldPath, type FieldPathManifest,
} from "../src/field-path-tiles.js";
import { executeImageEncodePngOperation } from "../src/image-codec-operations.js";
import { parseRgba8Image, type Rgba8Image } from "../src/image-rgba8.js";
import { createAssetRef } from "../src/operations.js";
import { parseSpriteAtlasManifest } from "../src/sprite-atlas-operations.js";

/** `image` resampled bilinearly (texel centres, clamped at the border) to `width` x `height`: how a game draws a zoomed tile map. */
export function bilinear(image: Rgba8Image, width: number, height: number): Rgba8Image {
  const out = Buffer.alloc(width * height * 4);
  const at = (x: number, y: number, c: number) => image.pixels[(Math.max(0, Math.min(image.height - 1, y)) * image.width + Math.max(0, Math.min(image.width - 1, x))) * 4 + c]!;
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const u = ((i + 0.5) * image.width) / width - 0.5, v = ((j + 0.5) * image.height) / height - 0.5;
    const x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0;
    for (let c = 0; c < 4; c++) {
      const top = at(x0, y0, c) * (1 - fx) + at(x0 + 1, y0, c) * fx, bottom = at(x0, y0 + 1, c) * (1 - fx) + at(x0 + 1, y0 + 1, c) * fx;
      out[(j * width + i) * 4 + c] = Math.round(top * (1 - fy) + bottom * fy);
    }
  }
  return { width, height, pixels: out };
}

/** Images stacked top to bottom on a light ground, `gap` pixels apart. */
function column(images: Rgba8Image[], gap = 12): Rgba8Image {
  const width = Math.max(...images.map((i) => i.width)), height = images.reduce((sum, i) => sum + i.height, 0) + gap * (images.length - 1);
  const out = Buffer.alloc(width * height * 4, 236);
  let y = 0;
  for (const image of images) {
    for (let j = 0; j < image.height; j++) out.set(image.pixels.subarray(j * image.width * 4, (j + 1) * image.width * 4), (y + j) * width * 4);
    y += image.height + gap;
  }
  return { width, height, pixels: out };
}

/** Rows of equally sized tiles on a light ground, `gap` pixels apart. */
function gutters(rows: Rgba8Image[][], gap = 8): Rgba8Image {
  const size = rows[0]![0]!.width, columns = Math.max(...rows.map((r) => r.length));
  const width = columns * size + (columns - 1) * gap, height = rows.length * size + (rows.length - 1) * gap;
  const out = Buffer.alloc(width * height * 4, 236);
  rows.forEach((row, r) => row.forEach((tile, c) => {
    for (let j = 0; j < size; j++) out.set(tile.pixels.subarray(j * size * 4, (j + 1) * size * 4), ((r * (size + gap) + j) * width + c * (size + gap)) * 4);
  }));
  return { width, height, pixels: out };
}

const hashes = (build: ComponentBuild) => Object.fromEntries(Object.entries(build.outputs).map(([id, ref]) => [id, ref.sha256]));
const step = (name: string, build: ComponentBuild) => ({ step: name, totals: build.totals, executed: stagesWith(build, "executed"), reused: stagesWith(build, "reused") });
function expect(condition: boolean, message: string) { if (!condition) throw new Error(`edit sequence: ${message}`); }

/** The edit sequence on one variant, every claim checked (test/field-path-tiles.test.ts checks the same at 32 px). */
async function editSequence(root: string, manifest: FieldPathManifest, variant: string) {
  // From an empty store, so every claim is about this run.
  await rm(root, { recursive: true, force: true });
  const steps = [];
  const cold = await buildFieldPath(root, manifest, { variant });
  steps.push(step("cold", cold));
  // A turning circle where there was none, or none where there was one: an edit the end tiles' pixels show.
  const resolved = resolveFieldPath(manifest, { variant });
  const half = (resolved.params["path.width"] as number) / 2;
  const turn = (resolved.params["end.turn"] as number) > half ? 0 : Math.round((half + 0.08) * 100) / 100;
  const ends = await buildFieldPath(root, manifest, { variant, set: { "end.turn": turn } });
  steps.push(step("dead ends: end.turn", ends));
  expect(stagesWith(ends, "executed").join() === ["tile.0001", "tile.0010", "tile.0100", "tile.1000", "atlas", "preview.lanes"].join(), `the end edit ran ${stagesWith(ends, "executed")}`);
  const repack = await buildFieldPath(root, manifest, { variant, columns: 3 });
  steps.push(step("repack: three columns", repack));
  expect(stagesWith(repack, "executed").join() === "atlas", `the repack ran ${stagesWith(repack, "executed")}`);
  const used = [...new Set(Object.values(manifest.previews).flatMap((p) => p.rows.flat()))].sort();
  const selected = await buildFieldPath(root, manifest, { variant, select: [...used].reverse() });
  steps.push(step(`selection: the ${used.length} pieces the previews use`, selected));
  expect(stagesWith(selected, "executed").join() === "atlas", `the selection ran ${stagesWith(selected, "executed")}`);
  const undo = await buildFieldPath(root, manifest, { variant });
  steps.push(step("undo", undo));
  expect(undo.totals.executed === 0 && undo.totals.bytesWritten === 0, "undo built something");
  const fresh = path.join(root, "reversed");
  await rm(fresh, { recursive: true, force: true });
  const reversed = await buildFieldPath(fresh, manifest, { variant, order: "reversed" });
  steps.push(step("reversed order, fresh store", reversed));
  expect(stablePrettyJson(hashes(reversed)) === stablePrettyJson(hashes(cold)), "the reversed build in a fresh store differs from the cold build");
  await rm(fresh, { recursive: true, force: true });
  return { variant, steps, selection: { pieces: used, build: selected } };
}

export async function buildFieldPaths({ outDir, variants, log = () => {} }: { outDir: string; variants?: string[]; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const manifest = await readFieldPathManifest();
  const report: Record<string, unknown> = {};
  for (const variant of variants ?? Object.keys(manifest.variants)) {
    if (!manifest.variants[variant]) throw new Error(`no variant '${variant}' in the manifest`);
    log(`build ${variant}`);
    const store = path.join(root, "store", variant);
    const { steps, selection } = await editSequence(store, manifest, variant);
    const build = await buildFieldPath(store, manifest, { variant });
    const dir = path.join(root, variant);
    await mkdir(path.join(dir, "tiles"), { recursive: true });
    const tiles = new Map<string, Rgba8Image>();
    for (const code of FIELD_PATH_CODES) {
      const tile = parseRgba8Image(await resolveAssetObject(store, build.outputs[`tile.${code}`]!));
      tiles.set(code, tile);
      await writeFile(path.join(dir, "tiles", `path.${code}.png`), encodeRgbaPng(tile.width, tile.height, tile.pixels));
    }
    const atlas = parseSpriteAtlasManifest(await resolveAssetObject(store, build.outputs.atlas!));
    const sheet = parseRgba8Image(await resolveAssetObject(store, atlas.image));
    await writeFile(path.join(dir, "atlas.png"), encodeRgbaPng(sheet.width, sheet.height, sheet.pixels));
    // Review: the sixteen pieces (rows by role), and every preview at four zooms.
    // A catalogue, not a layout: each piece on its own, a gutter between them.
    const pieces = gutters([["0000", "1000", "0100", "0010", "0001", "1111"], ["1010", "0101", "1100", "0110", "0011", "1001"], ["1110", "0111", "1011", "1101"]].map((row) => row.map((code) => tiles.get(code)!)));
    await writeFile(path.join(dir, "pieces.png"), encodeRgbaPng(pieces.width, pieces.height, pieces.pixels));
    for (const name of Object.keys(manifest.previews)) {
      const assembled = parseRgba8Image(await resolveAssetObject(store, build.outputs[`preview.${name}`]!));
      const zooms = [16, 32, 64, 96].map((px) => bilinear(assembled, (assembled.width / tiles.get("0000")!.width) * px, (assembled.height / tiles.get("0000")!.height) * px));
      const sheetImage = column(zooms);
      await writeFile(path.join(dir, `preview-${name}.png`), encodeRgbaPng(assembled.width, assembled.height, assembled.pixels));
      await writeFile(path.join(dir, `preview-${name}.zooms.png`), encodeRgbaPng(sheetImage.width, sheetImage.height, sheetImage.pixels));
    }
    // The selected bundle: only the pieces the previews use, packed in their own atlas, loaded back without the store.
    const selectedAtlas = createAssetRef(selection.build.outputs.atlas!);
    const selectedManifest = parseSpriteAtlasManifest(await resolveAssetObject(store, selectedAtlas));
    const png = createAssetRef((await executeImageEncodePngOperation(store, { inputs: { source: selectedManifest.image }, parameters: { compressionLevel: 9 } })).outputs.output);
    const invocation = { parameters: { profile: SPRITE_ATLAS_BUNDLE_PROFILE, assets: [{ key: `field-path.${variant}`, variant: "selected" }] }, inputs: { assets: [selectedAtlas], images: [png] } };
    // A bundle is exported below its store; the review copy names it.
    const bundleDir = path.join(store, "bundle");
    const packaged = await exportAssetBundle(store, bundleDir, invocation);
    const verified = await verifyAssetBundle(bundleDir, packaged.manifest, { profile: SPRITE_ATLAS_BUNDLE_PROFILE });
    const loaded = await readAssetBundleSpriteAtlas(bundleDir, verified.manifest as never, `field-path.${variant}`, "selected");
    const loadedCodes = loaded.atlas.sprites.map((s) => readFieldPathConnection(s.source).code);
    expect(stablePrettyJson(loadedCodes) === stablePrettyJson(selection.pieces), `the bundle holds ${loadedCodes}`);
    const resolved = resolveFieldPath(manifest, { variant });
    report[variant] = {
      steps, connection: fieldPathFamilyConnection(fieldPathAppearance(resolved)),
      previews: Object.fromEntries(Object.entries(manifest.previews).map(([name, p]) => [name, evaluateFieldPathLayout(p.rows)])),
      bundle: { directory: bundleDir, pieces: loadedCodes, files: packaged.files.length, resources: verified.manifest.resources.length },
    };
  }
  await writeFile(path.join(root, "report.json"), stablePrettyJson({ schema: "field-path-report-v1", variants: report }));
  return report;
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2);
  const option = (name: string) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
  try {
    if (command === "params") {
      console.log(stablePrettyJson(fieldPathParameters(await readFieldPathManifest())).trimEnd());
    } else if (command === "build" && option("--out")) {
      const variants = option("--variants")?.split(",");
      await buildFieldPaths({ outDir: option("--out")!, ...(variants ? { variants } : {}), log: (line) => console.error(`[field-path] ${line}`) });
      console.log(path.join(path.resolve(option("--out")!), "report.json"));
    } else {
      console.error("usage: bun scripts/build-field-path-tiles.ts params | build --out <dir> [--variants a,b]");
      process.exit(2);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    process.exit(1);
  }
}
