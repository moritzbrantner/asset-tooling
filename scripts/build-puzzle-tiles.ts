// Build the original puzzle tile set (part of #135, puzzle-game-core#15, docs/puzzle-tiles.md):
//   bun scripts/build-puzzle-tiles.ts --out <directory>
// Each tile in src/puzzle-tiles.ts is composed from procedural SVG shapes into one editable SVG (vector.compose@1),
// derived to transparent PNGs at 32, 64 and 128 px (image.vector.rasterize@1, then the in-repo deterministic PNG encoder), and the PNGs are
// exported as a static-glb-png-v1 package packed to <directory>/puzzle-tiles.tar (+ .sha256). Next to it: the editable
// <key>.svg sources, puzzle-tiles.descriptor.json, lineage.json, export.ref.json and a review board under review/.
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { STATIC_ASSET_BUNDLE_PROFILE, exportAssetBundle } from "../src/asset-bundle.js";
import { ASSET_BUNDLE_REF_FILE, packAssetBundle } from "../src/asset-bundle-pack.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { canonicalJson } from "../src/canonical.js";
import { encodeRgbaPng } from "../src/effect-flipbook-raster.ts";
import { sha256Bytes } from "../src/hash.js";
import { parseRgba8Image } from "../src/image-rgba8.js";
import { createAssetRef, type AssetRef } from "../src/operations.js";
import {
  executeProceduralCircleVectorOperation, executeProceduralRingVectorOperation,
  executeProceduralRoundedRectVectorOperation, executeProceduralStarVectorOperation,
} from "../src/procedural-shape-operations.js";
import {
  LIGHTS_OUT_REVIEW_BOARD, PUZZLE_TILE_CANVAS, PUZZLE_TILE_SIZES, PUZZLE_TILES, SOKOBAN_REVIEW_LEVEL, type PuzzleTile,
} from "../src/puzzle-tiles.ts";
import { executeVectorComposeOperation, executeVectorRasterizeOperation } from "../src/vector-rasterize-operations.js";

export const PUZZLE_TILES_DESCRIPTOR_SCHEMA = "puzzle-tiles-descriptor-v1";
export const PUZZLE_TILES_DESCRIPTOR_FILE = "puzzle-tiles.descriptor.json";
/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const PUZZLE_TILES_RELEASE = "puzzle-tiles";
export const puzzleTileVariant = (size: number) => `${size}px`;

const REPOSITORY_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const SHAPES = {
  "rounded-rect": executeProceduralRoundedRectVectorOperation,
  circle: executeProceduralCircleVectorOperation,
  ring: executeProceduralRingVectorOperation,
  star: executeProceduralStarVectorOperation,
} as const;

type Raster = { width: number; height: number; pixels: Uint8Array };
type BuiltTile = { tile: PuzzleTile; svg: AssetRef; svgBytes: Buffer; pngs: Map<number, AssetRef>; rasters: Map<number, Raster> };

async function buildTile(root: string, tile: PuzzleTile): Promise<BuiltTile> {
  const layers: AssetRef[] = [];
  for (const { shape, ...fields } of tile.layers) {
    const parameters = { width: PUZZLE_TILE_CANVAS, height: PUZZLE_TILE_CANVAS, ...fields };
    layers.push(createAssetRef((await SHAPES[shape](root, { parameters })).outputs.output));
  }
  const svg = createAssetRef((await executeVectorComposeOperation(root, { inputs: { layers } })).outputs.output);
  const pngs = new Map<number, AssetRef>(), rasters = new Map<number, Raster>();
  for (const size of PUZZLE_TILE_SIZES) {
    const raster = createAssetRef((await executeVectorRasterizeOperation(root, {
      inputs: { source: svg }, parameters: { width: size, height: size, padding: 0 },
    })).outputs.output);
    const image = parseRgba8Image(await resolveAssetObject(root, raster));
    rasters.set(size, image);
    // The in-repo deterministic encoder needs no ffmpeg, so the release builds on any runner with the same bytes.
    const png = encodeRgbaPng(image.width, image.height, image.pixels);
    pngs.set(size, (await storeAssetObject(root, {
      bytes: png, kind: "image", mediaType: "image/png",
      metadata: { width: image.width, height: image.height, sourceSha256: raster.sha256 },
    })).asset);
  }
  return { tile, svg, svgBytes: Buffer.from(await resolveAssetObject(root, svg)), pngs, rasters };
}

/** Draw `top` over `canvas` at (ox, oy), straight alpha over an opaque canvas. */
function over(canvas: Raster, top: Raster, ox: number, oy: number, grey = false) {
  for (let y = 0; y < top.height; y += 1) for (let x = 0; x < top.width; x += 1) {
    const s = (y * top.width + x) * 4, d = ((oy + y) * canvas.width + ox + x) * 4, a = top.pixels[s + 3]! / 255;
    const luma = 0.2126 * top.pixels[s]! + 0.7152 * top.pixels[s + 1]! + 0.0722 * top.pixels[s + 2]!;
    for (let c = 0; c < 3; c += 1) canvas.pixels[d + c] = Math.round((grey ? luma : top.pixels[s + c]!) * a + canvas.pixels[d + c]! * (1 - a));
  }
}

/**
 * The sample Sokoban level and Lights Out board at every size, in colour and in greyscale, so the non-colour cues can
 * be checked by eye at the smallest size a phone shows.
 */
function reviewBoard(built: Map<string, BuiltTile>): Raster {
  const gap = 16, tile = (key: string, size: number) => built.get(key)!.rasters.get(size)!;
  const sokobanStack: Record<string, string[]> = {
    "#": ["sokoban.wall"], " ": ["sokoban.floor"], ".": ["sokoban.floor", "sokoban.goal"], "$": ["sokoban.floor", "sokoban.crate"],
    "*": ["sokoban.floor", "sokoban.crate-on-goal"], "@": ["sokoban.floor", "sokoban.player"],
  };
  const boards = [
    { rows: SOKOBAN_REVIEW_LEVEL, stack: (cell: string) => sokobanStack[cell]! },
    { rows: LIGHTS_OUT_REVIEW_BOARD, stack: (cell: string) => [cell === "1" ? "lights-out.on" : "lights-out.off"] },
  ];
  const panelWidth = (size: number) => Math.max(...boards.map((b) => b.rows[0]!.length)) * size;
  const panelHeight = (size: number) => boards.reduce((sum, b) => sum + b.rows.length * size + gap, -gap);
  const width = PUZZLE_TILE_SIZES.reduce((sum, size) => sum + panelWidth(size) + gap, gap);
  const height = 2 * Math.max(...PUZZLE_TILE_SIZES.map(panelHeight)) + 3 * gap;
  const canvas: Raster = { width, height, pixels: new Uint8Array(width * height * 4) };
  for (let i = 0; i < width * height; i += 1) canvas.pixels.set([236, 236, 240, 255], i * 4);
  let ox = gap;
  for (const size of PUZZLE_TILE_SIZES) {
    for (const [row, grey] of [false, true].entries()) {
      let oy = gap + row * (Math.max(...PUZZLE_TILE_SIZES.map(panelHeight)) + gap);
      for (const board of boards) {
        board.rows.forEach((line, y) => [...line].forEach((cell, x) => {
          for (const key of board.stack(cell)) over(canvas, tile(key, size), ox + x * size, oy + y * size, grey);
        }));
        oy += board.rows.length * size + gap;
      }
    }
    ox += panelWidth(size) + gap;
  }
  return canvas;
}

export async function buildPuzzleTiles({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(path.join(root, "review"), { recursive: true });
  const built = new Map<string, BuiltTile>();
  for (const tile of PUZZLE_TILES) {
    log(`compose ${tile.key} (${tile.layers.length} layers) and derive ${PUZZLE_TILE_SIZES.join("/")} px`);
    const result = await buildTile(root, tile);
    built.set(tile.key, result);
    await writeFile(path.join(root, `${tile.key}.svg`), result.svgBytes);
  }

  log(`write ${PUZZLE_TILES_DESCRIPTOR_FILE}`);
  const tiles = [];
  for (const { tile, svgBytes, pngs } of built.values()) {
    const png = [];
    for (const [size, ref] of pngs) png.push({ variant: puzzleTileVariant(size), size, sha256: ref.sha256, byteLength: ref.byteLength });
    tiles.push({
      key: tile.key, game: tile.game, role: tile.role, layer: tile.layer, cue: tile.cue,
      svg: { file: `${tile.key}.svg`, sha256: sha256Bytes(svgBytes), byteLength: svgBytes.length, width: PUZZLE_TILE_CANVAS, height: PUZZLE_TILE_CANVAS },
      png,
    });
  }
  const descriptor = {
    schema: PUZZLE_TILES_DESCRIPTOR_SCHEMA, consumer: "puzzle-game-core apps/web tile boards",
    canvas: PUZZLE_TILE_CANVAS, colorSpace: "srgb", alpha: "straight", layering: "draw the cell's base tile, then its overlay", tiles,
  };
  const descriptorPath = path.join(root, PUZZLE_TILES_DESCRIPTOR_FILE);
  await writeFile(descriptorPath, `${canonicalJson(descriptor)}\n`);

  log("export static-glb-png-v1 package (asset.bundle@1)");
  const bundleDir = path.join(root, "bundle");
  const selected = [...built.values()].flatMap(({ tile, pngs }) => [...pngs].map(([size, ref]) => ({ key: tile.key, variant: puzzleTileVariant(size), ref })))
    .sort((a, b) => a.key.localeCompare(b.key) || a.variant.localeCompare(b.variant));
  await exportAssetBundle(root, bundleDir, {
    parameters: { profile: STATIC_ASSET_BUNDLE_PROFILE, assets: selected.map(({ key, variant }) => ({ key, variant })) },
    inputs: { assets: selected.map(({ ref }) => ref) },
  });
  log(`pack ${PUZZLE_TILES_RELEASE}.tar`);
  const packed = await packAssetBundle(bundleDir);
  const tarPath = path.join(root, `${PUZZLE_TILES_RELEASE}.tar`);
  await writeFile(tarPath, packed.tar);
  await writeFile(`${tarPath}.sha256`, `${packed.sha256}  ${path.basename(tarPath)}\n`);
  const exportRefPath = path.join(root, ASSET_BUNDLE_REF_FILE);
  await writeFile(exportRefPath, `${canonicalJson(packed.ref)}\n`);
  const exportRef = JSON.parse(canonicalJson(packed.ref)) as AssetRef;
  const recipeSource = "src/puzzle-tiles.ts";
  const lineage = {
    recipe: { source: recipeSource, sha256: sha256Bytes(await readFile(path.join(REPOSITORY_ROOT, recipeSource))) },
    provenance: "procedural: original flat-colour SVG shapes composed with vector.compose@1 and rasterized by resvg; no third-party art, no models, no Blender",
    release: PUZZLE_TILES_RELEASE, tar: { sha256: packed.sha256, byteLength: packed.tar.byteLength },
    tiles: Object.fromEntries([...built].map(([key, { svg, pngs }]) => [key, { svg, png: Object.fromEntries([...pngs].map(([size, ref]) => [puzzleTileVariant(size), ref])) }])),
  };
  await writeFile(path.join(root, "lineage.json"), `${JSON.stringify(lineage, null, 2)}\n`);

  log("write review/board.png");
  const board = reviewBoard(built);
  const review = path.join(root, "review", "board.png");
  await writeFile(review, encodeRgbaPng(board.width, board.height, board.pixels));
  return {
    bundleDir, tar: tarPath, tarSha256: packed.sha256, tarByteLength: packed.tar.byteLength, descriptor, descriptorPath,
    exportRef, exportRefPath, lineage, review, svgs: [...built.keys()].map((key) => path.join(root, `${key}.svg`)),
  };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== "--out") {
    console.error("Usage: bun scripts/build-puzzle-tiles.ts --out <directory>");
    process.exit(2);
  }
  try {
    const result = await buildPuzzleTiles({ outDir: args[1]!, log: (line) => console.error(`[puzzle-tiles] ${line}`) });
    console.log(JSON.stringify({ bundle: result.bundleDir, tar: result.tar, tarSha256: result.tarSha256, tarByteLength: result.tarByteLength, descriptor: result.descriptorPath, review: result.review, exportRef: result.exportRef }, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    process.exit(1);
  }
}
