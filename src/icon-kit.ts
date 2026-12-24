// Build an icon set (docs/icon-kits.md): a directory with icon-set.json and editable SVG sources becomes one PNG per
// icon and size (image.vector.rasterize@1), one sprite atlas per size (image.sprite-atlas@1) in a sprite-atlas-png-v1
// package, the SVGs and a review sheet. A set is data: another set is another directory, with no code of its own.
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { SPRITE_ATLAS_BUNDLE_PROFILE, exportAssetBundle } from "./asset-bundle.js";
import { ASSET_BUNDLE_REF_FILE, packAssetBundle } from "./asset-bundle-pack.js";
import { resolveAssetObject, storeAssetObject } from "./asset-store.js";
import { canonicalJson, compareCodeUnitStrings } from "./canonical.js";
import { encodeRgbaPng } from "./effect-flipbook-raster.ts";
import { sha256Bytes } from "./hash.js";
import { parseRgba8Image } from "./image-rgba8.js";
import { createAssetRef, type AssetRef } from "./operations.js";
import { executeSpriteAtlasOperation } from "./sprite-atlas-operations.js";
import { diagnoseSvgForRasterization, executeVectorRasterizeOperation, vectorRasterizerIdentity } from "./vector-rasterize-operations.js";

export const ICON_SET_FILE = "icon-set.json";
export const ICON_SET_SCHEMA = "icon-set-v1";
export const ICON_KIT_DESCRIPTOR_SCHEMA = "icon-kit-descriptor-v1";
export const iconVariant = (size: number) => `${size}px`;

/** Transparent gutter and repeated edge texels around every atlas cell, in pixels. */
const ATLAS_PADDING = 2, ATLAS_EXTRUSION = 1;
const MAX_ATLAS_EDGE = 4096;
const MAX_ICONS = 512;
const MAX_ICON_SIZE = 1024;
export const TOKEN = /^[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
export const SOURCE = /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.svg$/;
const ACCENT = /^#[0-9a-f]{6}$/;
const CURRENT_COLOR = /(\s(?:fill|stroke|stop-color)\s*=\s*)"currentColor"/g;

export type IconSetIcon = {
  id: string;
  /** SVG path relative to the set's directory. */
  source: string;
  /** The colour that replaces `currentColor` in the source, so icons can share one drawing. */
  accent?: string;
};
export type IconSet = {
  /** The set's name: its release, tar and bundle key. */
  set: string;
  /** Who drew the sources, or where they come from and under which licence. */
  provenance: string;
  /** Edge of every source's square canvas. */
  canvas: number;
  /** Edge of each derived PNG, ascending. */
  sizes: number[];
  /** Transparent pixels inside each edge of every PNG. */
  padding: number;
  /** Sorted by id, whatever order the file lists them in. */
  icons: IconSetIcon[];
};

type Raster = { width: number; height: number; pixels: Uint8Array };
type Rasterized = { raster: AssetRef; image: Raster; png: Buffer };
type Derived = Rasterized & { size: number };
type BuiltIcon = { icon: IconSetIcon; svg: Buffer; derived: Derived[] };

export function object(value: unknown, location: string, required: string[], optional: string[] = []): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${location} must be an object`);
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) if (!required.includes(key) && !optional.includes(key)) throw new Error(`${location} contains unknown field '${key}'`);
  for (const key of required) if (!Object.hasOwn(record, key)) throw new Error(`${location} is missing '${key}'`);
  return record;
}
export function integer(value: unknown, location: string, minimum: number, maximum: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum) throw new Error(`${location} must be an integer in ${minimum}..${maximum}`);
  return value;
}
export function text(value: unknown, location: string, pattern: RegExp, expected: string): string {
  if (typeof value !== "string" || value.length > 128 || !pattern.test(value)) throw new Error(`${location} must be ${expected}`);
  return value;
}

/** How a descriptor pins a release file. */
export const filePin = (bytes: Uint8Array, file: string) => ({ file, sha256: sha256Bytes(bytes), byteLength: bytes.byteLength });

/** Validate an icon-set.json document. */
export function parseIconSet(value: unknown): IconSet {
  const document = object(value, ICON_SET_FILE, ["schema", "set", "provenance", "canvas", "sizes", "padding", "icons"]);
  if (document.schema !== ICON_SET_SCHEMA) throw new Error(`${ICON_SET_FILE} schema must be '${ICON_SET_SCHEMA}'`);
  if (typeof document.provenance !== "string" || !document.provenance.trim()) throw new Error("provenance must say where the icons come from");
  if (!Array.isArray(document.sizes) || document.sizes.length === 0) throw new Error("sizes must list at least one size");
  const sizes = document.sizes.map((size, index) => integer(size, `sizes[${index}]`, 1, MAX_ICON_SIZE));
  if (sizes.some((size, index) => index > 0 && size <= sizes[index - 1]!)) throw new Error("sizes must be ascending and unique");
  const padding = integer(document.padding, "padding", 0, MAX_ICON_SIZE);
  if (sizes[0]! <= 2 * padding) throw new Error(`padding ${padding} leaves no room in the ${sizes[0]} px icons`);
  if (!Array.isArray(document.icons) || document.icons.length === 0 || document.icons.length > MAX_ICONS) throw new Error(`icons must list 1..${MAX_ICONS} icons`);
  const icons = document.icons.map((entry, index): IconSetIcon => {
    const icon = object(entry, `icons[${index}]`, ["id", "source"], ["accent"]);
    return {
      id: text(icon.id, `icons[${index}].id`, TOKEN, "a lowercase token such as 'fire-bolt'"),
      source: text(icon.source, `icons[${index}].source`, SOURCE, "a relative .svg path inside the set's directory"),
      ...(icon.accent === undefined ? {} : { accent: text(icon.accent, `icons[${index}].accent`, ACCENT, "a lowercase #rrggbb colour") }),
    };
  }).sort((a, b) => compareCodeUnitStrings(a.id, b.id));
  const set = text(document.set, "set", TOKEN, "a lowercase token such as 'ability-icons'");
  for (const [index, icon] of icons.entries()) {
    if (icons[index - 1]?.id === icon.id) throw new Error(`icon id '${icon.id}' is listed twice`);
    if (icon.id.startsWith(`${set}.`)) throw new Error(`icon id '${icon.id}' would collide with the set's own ${set}.* files`);
  }
  return {
    set, provenance: document.provenance, canvas: integer(document.canvas, "canvas", 1, 4096), sizes, padding, icons,
  };
}

/** An SVG source as text, or why it cannot be read. */
export async function readSvgText(file: string): Promise<{ text: string } | { problems: string[] }> {
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(await readFile(file)) };
  } catch (error) {
    if (error instanceof TypeError) return { problems: ["is not valid UTF-8"] };
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return { problems: ["does not exist"] };
    throw error;
  }
}

/** One icon's SVG with its accent applied, or every reason it cannot be built. */
async function readIcon(directory: string, icon: IconSetIcon, canvas: number): Promise<{ svg: Buffer } | { problems: string[] }> {
  const read = await readSvgText(path.join(directory, icon.source));
  if ("problems" in read) return read;
  const source = read.text;
  const problems: string[] = [];
  const usesAccent = source.search(CURRENT_COLOR) >= 0;
  if (usesAccent && !icon.accent) problems.push("uses currentColor, but the icon has no accent");
  if (!usesAccent && icon.accent) problems.push("never uses currentColor, so the icon's accent has no effect");
  // An icon without an accent keeps its source byte for byte. '#000000' only lets the other problems be found too.
  const svg = Buffer.from(source.replace(CURRENT_COLOR, `$1"${icon.accent ?? "#000000"}"`));
  const { width, height, diagnostics } = diagnoseSvgForRasterization(svg);
  problems.push(...diagnostics);
  if (diagnostics.length === 0 && (width !== canvas || height !== canvas)) problems.push(`is ${width}x${height}, but the set's canvas is ${canvas}x${canvas}`);
  return problems.length ? { problems } : { svg };
}

/** Read and check every source before anything is written, so one run reports all the icons that need work. */
async function readIcons(directory: string, set: IconSet): Promise<{ icon: IconSetIcon; svg: Buffer }[]> {
  const icons: { icon: IconSetIcon; svg: Buffer }[] = [], failures: string[] = [];
  for (const icon of set.icons) {
    const result = await readIcon(directory, icon, set.canvas);
    if ("svg" in result) icons.push({ icon, svg: result.svg });
    else failures.push(`${icon.id}: ${icon.source} ${result.problems.join("; ")}`);
  }
  if (failures.length) throw new Error(`${set.set}: ${failures.length} icon(s) cannot be built:\n  ${failures.join("\n  ")}`);
  return icons;
}

/** An SVG of `canvas` at several pixel sizes. */
export async function rasterizeSvg(root: string, svg: Buffer, canvas: { width: number; height: number }, targets: { width: number; height: number; padding: number }[]): Promise<Rasterized[]> {
  const { asset: source } = await storeAssetObject(root, { bytes: svg, kind: "vector-image", mediaType: "image/svg+xml", metadata: { ...canvas, vectorFormat: "svg" } });
  const derived: Rasterized[] = [];
  for (const parameters of targets) {
    const raster = createAssetRef((await executeVectorRasterizeOperation(root, { inputs: { source }, parameters })).outputs.output);
    const image = parseRgba8Image(await resolveAssetObject(root, raster));
    // The in-repo encoder needs no FFmpeg, so a set builds on any runner with the same bytes.
    derived.push({ raster, image, png: encodeRgbaPng(image.width, image.height, image.pixels) });
  }
  return derived;
}

async function rasterize(root: string, set: IconSet, svg: Buffer): Promise<Derived[]> {
  const targets = set.sizes.map((size) => ({ width: size - 2 * set.padding, height: size - 2 * set.padding, padding: set.padding }));
  const rasters = await rasterizeSvg(root, svg, { width: set.canvas, height: set.canvas }, targets);
  return rasters.map((raster, index) => ({ size: set.sizes[index]!, ...raster }));
}

/** Every icon at one size in a near-square grid of equal, untrimmed cells. */
async function packAtlas(root: string, icons: BuiltIcon[], sizeIndex: number) {
  const { size } = icons[0]!.derived[sizeIndex]!;
  const cell = size + 2 * (ATLAS_PADDING + ATLAS_EXTRUSION);
  const width = cell * Math.ceil(Math.sqrt(icons.length));
  if (width > MAX_ATLAS_EDGE) throw new Error(`${icons.length} icons at ${size} px do not fit a ${MAX_ATLAS_EDGE} px atlas`);
  const { outputs } = await executeSpriteAtlasOperation(root, {
    parameters: {
      width, maxHeight: MAX_ATLAS_EDGE, padding: ATLAS_PADDING, extrusion: ATLAS_EXTRUSION, trim: false,
      sprites: icons.map(({ icon }) => ({ id: icon.id, pivot: { x: size / 2, y: size / 2 } })),
    },
    inputs: { sprites: icons.map(({ derived }) => derived[sizeIndex]!.raster) },
  });
  const source = createAssetRef(outputs.image);
  const image = parseRgba8Image(await resolveAssetObject(root, source));
  const bytes = encodeRgbaPng(image.width, image.height, image.pixels);
  const { asset } = await storeAssetObject(root, {
    bytes, kind: "image", mediaType: "image/png",
    metadata: { width: image.width, height: image.height, codec: "png", sourceColorSpace: "srgb", sourceSha256: source.sha256 },
  });
  return { size, width: image.width, height: image.height, manifest: createAssetRef(outputs.manifest), png: { asset, bytes } };
}

/** Every icon at every size, in id order, on a light panel and again on a dark one. */
function reviewSheet(icons: BuiltIcon[], sizes: number[]): Raster {
  const gap = 12, tallest = sizes.at(-1)!;
  const cellWidth = sizes.reduce((sum, size) => sum + size + gap, 0) + gap, cellHeight = tallest + gap;
  const columns = Math.max(1, Math.round(Math.sqrt((icons.length * cellHeight) / (2 * cellWidth))));
  const panelWidth = columns * cellWidth + gap;
  const width = 2 * panelWidth, height = Math.ceil(icons.length / columns) * cellHeight + gap;
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    pixels.set(x < panelWidth ? [236, 236, 240, 255] : [28, 30, 38, 255], (y * width + x) * 4);
  }
  const draw = (image: Raster, left: number, top: number) => {
    for (let y = 0; y < image.height; y += 1) for (let x = 0; x < image.width; x += 1) {
      const from = (y * image.width + x) * 4, to = ((top + y) * width + left + x) * 4, alpha = image.pixels[from + 3]! / 255;
      for (let c = 0; c < 3; c += 1) pixels[to + c] = Math.round(image.pixels[from + c]! * alpha + pixels[to + c]! * (1 - alpha));
    }
  };
  for (const [index, { derived }] of icons.entries()) {
    const top = gap + Math.floor(index / columns) * cellHeight;
    for (const panel of [0, panelWidth]) {
      let left = panel + gap + (index % columns) * cellWidth;
      for (const { size, image } of derived) {
        draw(image, left, top + Math.floor((tallest - size) / 2));
        left += size + gap;
      }
    }
  }
  return { width, height, pixels };
}

/** Build the set in `setDir` into `outDir`; docs/icon-kits.md lists the files. */
export async function buildIconKit({ setDir, outDir, log = () => {} }: { setDir: string; outDir: string; log?: (line: string) => void }) {
  const setBytes = await readFile(path.join(setDir, ICON_SET_FILE));
  const set = parseIconSet(JSON.parse(setBytes.toString("utf8")));
  const sources = await readIcons(setDir, set);
  const root = path.resolve(outDir), review = path.join(root, "review");
  await mkdir(review, { recursive: true });

  log(`rasterize ${sources.length} icons at ${set.sizes.join("/")} px`);
  const icons: BuiltIcon[] = [];
  const listed = [];
  for (const { icon, svg } of sources) {
    const derived = await rasterize(root, set, svg);
    icons.push({ icon, svg, derived });
    await writeFile(path.join(root, `${icon.id}.svg`), svg);
    const png = [];
    for (const { size, png: bytes } of derived) {
      const file = `${icon.id}-${iconVariant(size)}.png`;
      await writeFile(path.join(root, file), bytes);
      png.push({ size, ...filePin(bytes, file) });
    }
    listed.push({ id: icon.id, ...(icon.accent ? { accent: icon.accent } : {}), svg: filePin(svg, `${icon.id}.svg`), png });
  }

  log("pack one atlas per size");
  const atlases = [];
  for (const index of set.sizes.keys()) {
    const atlas = await packAtlas(root, icons, index);
    // Beside the tar, whose profile also carries every sprite's canonical pixels, so a web client can fetch just these two.
    const name = `${set.set}.atlas-${iconVariant(atlas.size)}`, manifest = await resolveAssetObject(root, atlas.manifest);
    await writeFile(path.join(root, `${name}.png`), atlas.png.bytes);
    await writeFile(path.join(root, `${name}.json`), manifest);
    atlases.push({ ...atlas, image: filePin(atlas.png.bytes, `${name}.png`), entries: filePin(manifest, `${name}.json`) });
  }

  log(`export and pack ${set.set}.tar (${SPRITE_ATLAS_BUNDLE_PROFILE})`);
  const bundleDir = path.join(root, "bundle");
  await exportAssetBundle(root, bundleDir, {
    parameters: { profile: SPRITE_ATLAS_BUNDLE_PROFILE, assets: atlases.map(({ size }) => ({ key: set.set, variant: iconVariant(size) })) },
    inputs: { assets: atlases.map(({ manifest }) => manifest), images: atlases.map(({ png }) => png.asset) },
  });
  const packed = await packAssetBundle(bundleDir);
  const tar = path.join(root, `${set.set}.tar`);
  await writeFile(tar, packed.tar);
  await writeFile(`${tar}.sha256`, `${packed.sha256}  ${set.set}.tar\n`);
  await writeFile(path.join(root, ASSET_BUNDLE_REF_FILE), `${canonicalJson(packed.ref)}\n`);

  const descriptor = {
    schema: ICON_KIT_DESCRIPTOR_SCHEMA, set: set.set, provenance: set.provenance,
    canvas: set.canvas, sizes: set.sizes, padding: set.padding, colorSpace: "srgb", alpha: "straight",
    atlases: atlases.map(({ size, width, height, image, entries }) => ({ size, key: set.set, variant: iconVariant(size), width, height, manifest: entries, png: image })),
    icons: listed,
  };
  const descriptorPath = path.join(root, `${set.set}.descriptor.json`);
  await writeFile(descriptorPath, `${canonicalJson(descriptor)}\n`);
  const lineage = {
    release: set.set, provenance: set.provenance, iconSet: { file: ICON_SET_FILE, sha256: sha256Bytes(setBytes) },
    rasterizer: { package: "@resvg/resvg-wasm", ...(await vectorRasterizerIdentity()) },
    tar: { sha256: packed.sha256, byteLength: packed.tar.byteLength },
  };
  await writeFile(path.join(root, "lineage.json"), `${JSON.stringify(lineage, null, 2)}\n`);

  const sheet = reviewSheet(icons, set.sizes);
  const reviewPath = path.join(review, "sheet.png");
  await writeFile(reviewPath, encodeRgbaPng(sheet.width, sheet.height, sheet.pixels));
  return { bundleDir, tar, tarSha256: packed.sha256, tarByteLength: packed.tar.byteLength, exportRef: packed.ref, descriptor, descriptorPath, review: reviewPath };
}
