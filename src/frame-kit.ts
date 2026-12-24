// Build a frame set (docs/frame-kits.md): a directory with frame-set.json and one SVG per 9-slice frame becomes the SVGs,
// one PNG per frame and pixel density, a descriptor with the slices, and the colour tokens a UI theme reads. The files go
// beside an icon kit of the same name (src/icon-kit.ts), so one release holds a whole HUD skin.
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { canonicalJson, compareCodeUnitStrings } from "./canonical.js";
import { SOURCE, TOKEN, filePin, integer, object, rasterizeSvg, readSvgText, text } from "./icon-kit.ts";
import { diagnoseSvgForRasterization } from "./vector-rasterize-operations.js";

export const FRAME_SET_FILE = "frame-set.json";
export const FRAME_SET_SCHEMA = "frame-set-v1";
export const FRAME_KIT_DESCRIPTOR_SCHEMA = "frame-kit-descriptor-v1";

/** Top, right, bottom, left in the SVG's units, the order CSS uses. */
export type Sides = [number, number, number, number];
export type Frame = {
  id: string;
  /** SVG path relative to the set's directory. */
  source: string;
  /** Where the corners end. Everything between them stretches. */
  slice: Sides;
  /** Where the content may start: the space the drawn border needs. */
  inset: Sides;
};
export type FrameSet = {
  /** The set's name: the prefix of its files, the same as the icon set it is released with. */
  set: string;
  provenance: string;
  /** Pixels per SVG unit of each PNG, ascending. */
  scales: number[];
  /** CSS custom property to colour, ready for `createUiTheme` of @moritzbrantner/ui. */
  tokens: Record<string, string>;
  /** Sorted by id. */
  frames: Frame[];
};
type Raster = { width: number; height: number; pixels: Uint8Array };

const TOKEN_NAME = /^--[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COLOR = /^#[0-9a-f]{6}$/;

function sides(value: unknown, location: string): Sides {
  if (!Array.isArray(value) || value.length !== 4) throw new Error(`${location} must list top, right, bottom and left`);
  return value.map((side, index) => integer(side, `${location}[${index}]`, 0, 1024)) as Sides;
}

/** Validate a frame-set.json document. */
export function parseFrameSet(value: unknown): FrameSet {
  const document = object(value, FRAME_SET_FILE, ["schema", "set", "provenance", "scales", "tokens", "frames"]);
  if (document.schema !== FRAME_SET_SCHEMA) throw new Error(`${FRAME_SET_FILE} schema must be '${FRAME_SET_SCHEMA}'`);
  if (typeof document.provenance !== "string" || !document.provenance.trim()) throw new Error("provenance must say where the frames come from");
  if (!Array.isArray(document.scales) || document.scales.length === 0) throw new Error("scales must list at least one scale");
  const scales = document.scales.map((scale, index) => integer(scale, `scales[${index}]`, 1, 4));
  if (scales.some((scale, index) => index > 0 && scale <= scales[index - 1]!)) throw new Error("scales must be ascending and unique");
  if (typeof document.tokens !== "object" || document.tokens === null || Array.isArray(document.tokens)) throw new Error("tokens must be an object");
  const tokens = Object.fromEntries(Object.entries(document.tokens).map(([name, color]) => [
    text(name, `tokens key '${name}'`, TOKEN_NAME, "a CSS custom property such as '--primary'"), text(color, `tokens['${name}']`, COLOR, "a lowercase #rrggbb colour"),
  ]));
  if (!Array.isArray(document.frames) || document.frames.length === 0) throw new Error("frames must list at least one frame");
  const frames = document.frames.map((entry, index): Frame => {
    const frame = object(entry, `frames[${index}]`, ["id", "source", "slice", "inset"]);
    return {
      id: text(frame.id, `frames[${index}].id`, TOKEN, "a lowercase token such as 'button'"),
      source: text(frame.source, `frames[${index}].source`, SOURCE, "a relative .svg path inside the set's directory"),
      slice: sides(frame.slice, `frames[${index}].slice`), inset: sides(frame.inset, `frames[${index}].inset`),
    };
  }).sort((a, b) => compareCodeUnitStrings(a.id, b.id));
  for (const [index, frame] of frames.entries()) if (frames[index - 1]?.id === frame.id) throw new Error(`frame id '${frame.id}' is listed twice`);
  return { set: text(document.set, "set", TOKEN, "a lowercase token such as 'zoo-hud'"), provenance: document.provenance, scales, tokens, frames };
}

/**
 * Whether every size of the frame looks like the drawing: the stretched middle may not change along the direction it is
 * stretched in, so each row must be one colour between the left and right slice, and each column between the top and bottom one.
 */
function stretches({ width, height, pixels }: Raster, slice: Sides): boolean {
  const [top, right, bottom, left] = slice;
  const color = new Uint32Array(pixels.buffer.slice(pixels.byteOffset, pixels.byteOffset + pixels.byteLength));
  for (let y = 0; y < height; y += 1) for (let x = left + 1; x < width - right; x += 1) if (color[y * width + x] !== color[y * width + left]) return false;
  for (let y = top + 1; y < height - bottom; y += 1) for (let x = 0; x < width; x += 1) if (color[y * width + x] !== color[top * width + x]) return false;
  return true;
}

/** Build the set in `setDir` into `outDir`, after the icon kit of the same name. */
export async function buildFrameKit({ setDir, outDir, log = () => {} }: { setDir: string; outDir: string; log?: (line: string) => void }) {
  const set = parseFrameSet(JSON.parse(await readFile(path.join(setDir, FRAME_SET_FILE), "utf8")));
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });

  log(`rasterize ${set.frames.length} frames at ${set.scales.join("/")}x`);
  const built = [], failures: string[] = [];
  for (const frame of set.frames) {
    const read = await readSvgText(path.join(setDir, frame.source));
    if ("problems" in read) {
      failures.push(`${frame.id}: ${frame.source} ${read.problems.join("; ")}`);
      continue;
    }
    const svg = Buffer.from(read.text), { width, height, diagnostics } = diagnoseSvgForRasterization(svg);
    if (diagnostics.length) {
      failures.push(`${frame.id}: ${frame.source} ${diagnostics.join("; ")}`);
      continue;
    }
    const [top, right, bottom, left] = frame.slice;
    if (left + right >= width || top + bottom >= height) {
      failures.push(`${frame.id}: the slice leaves no middle to stretch in ${width}x${height}`);
      continue;
    }
    const rasters = await rasterizeSvg(root, svg, { width, height }, set.scales.map((scale) => ({ width: width * scale, height: height * scale, padding: 0 })));
    const uneven = set.scales.filter((scale, index) => !stretches(rasters[index]!.image, frame.slice.map((side) => side * scale) as Sides));
    if (uneven.length) {
      failures.push(`${frame.id}: ${frame.source} changes inside the stretched middle at ${uneven.map((scale) => `${scale}x`).join(", ")}; keep ornaments inside the slice`);
      continue;
    }
    built.push({ frame, svg, width, height, pngs: rasters.map(({ png }) => png) });
  }
  if (failures.length) throw new Error(`${set.set}: ${failures.length} frame(s) cannot be built:\n  ${failures.join("\n  ")}`);

  const frames = [];
  for (const { frame, svg, width, height, pngs } of built) {
    const name = `${set.set}.frame-${frame.id}`;
    await writeFile(path.join(root, `${name}.svg`), svg);
    const png = [];
    for (const [index, scale] of set.scales.entries()) {
      const file = `${name}-${scale}x.png`;
      await writeFile(path.join(root, file), pngs[index]!);
      png.push({ scale, ...filePin(pngs[index]!, file) });
    }
    frames.push({ id: frame.id, width, height, slice: frame.slice, inset: frame.inset, svg: filePin(svg, `${name}.svg`), png });
  }
  const tokens = Buffer.from(`${JSON.stringify(set.tokens, null, 2)}\n`), tokensFile = `${set.set}.tokens.json`;
  await writeFile(path.join(root, tokensFile), tokens);
  const descriptor = { schema: FRAME_KIT_DESCRIPTOR_SCHEMA, set: set.set, provenance: set.provenance, scales: set.scales, colorSpace: "srgb", alpha: "straight", tokens: filePin(tokens, tokensFile), frames };
  const descriptorPath = path.join(root, `${set.set}.frames.json`);
  await writeFile(descriptorPath, `${canonicalJson(descriptor)}\n`);
  return { descriptor, descriptorPath, tokens: set.tokens };
}
