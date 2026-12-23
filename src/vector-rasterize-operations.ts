// Derive transparent raster sizes from an editable SVG through one established rasterizer (resvg, WebAssembly build).
// The SVG stays the editable source; every raster is a derived canonical RGBA8 image whose build identity names the
// exact rasterizer package version and WebAssembly bytes. Unsupported SVG features are diagnosed and rejected rather
// than silently flattened. vector.compose@1 stacks same-canvas SVGs into one editable SVG, so a multi-part tile or icon
// stays vector until it is rasterized. See docs/vector-artwork.md.
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { initWasm, Resvg } from "@resvg/resvg-wasm";

import { resolveAssetObject, storeAssetObject } from "./asset-store.js";
import { sha256Bytes } from "./hash.js";
import { encodeRgba8Image, RGBA8_IMAGE_MEDIA_TYPE } from "./image-rgba8.js";
import {
  createAssetOperationBuildIdentity,
  createAssetOperationRegistry,
  createAssetRef,
  normalizeAssetOperationResult,
} from "./operations.js";
import { captureToolIdentity } from "./tool.js";

export type VectorRasterizeInvocation = { parameters?: unknown; inputs?: unknown };
export type VectorComposeInvocation = { parameters?: unknown; inputs?: unknown };
export type SvgRasterDiagnosis = { width: number; height: number; diagnostics: string[] };

const VERSION = "1";
const MAX_DIMENSION = 4096;
const MAX_PADDING = 1024;
const MAX_SVG_BYTES = 1024 * 1024;
const RASTERIZER_PACKAGE = "@resvg/resvg-wasm";
const MAX_COMPOSE_LAYERS = 64;

const OPERATION_REGISTRY = createAssetOperationRegistry([
  {
    schemaVersion: 1,
    id: "image.vector.rasterize",
    version: VERSION,
    label: "Rasterize SVG",
    description:
      "Derive one transparent straight-alpha sRGB RGBA8 raster from an editable SVG at an explicit pixel size and transparent padding through the pinned resvg WebAssembly rasterizer. Unsupported SVG features fail with diagnostics.",
    category: "image.vector",
    inputs: [{ id: "source", label: "SVG", assetKinds: ["vector-image"], mediaTypes: ["image/svg+xml"] }],
    outputs: [{ id: "output", label: "Canonical RGBA8 image", assetKinds: ["image"], mediaTypes: [RGBA8_IMAGE_MEDIA_TYPE] }],
    parameterSchema: {
      type: "object",
      additionalProperties: false,
      required: ["width", "height", "padding"],
      properties: {
        width: { type: "integer", minimum: 1, maximum: MAX_DIMENSION },
        height: { type: "integer", minimum: 1, maximum: MAX_DIMENSION },
        padding: { type: "integer", minimum: 0, maximum: MAX_PADDING },
      },
    },
  },
  {
    schemaVersion: 1,
    id: "vector.compose",
    version: VERSION,
    label: "Compose SVG layers",
    description:
      "Stack editable SVG layers that share one canvas (same width, height and viewBox) into one canonical editable SVG, first layer at the bottom. Every layer must be in the rasterizable SVG subset.",
    category: "image.vector",
    inputs: [{
      id: "layers", label: "SVG layers, bottom first", assetKinds: ["vector-image"], mediaTypes: ["image/svg+xml"],
      cardinality: { min: 1, max: MAX_COMPOSE_LAYERS },
    }],
    outputs: [{ id: "output", label: "Composed SVG", assetKinds: ["vector-image"], mediaTypes: ["image/svg+xml"] }],
    parameterSchema: { type: "object", additionalProperties: false, properties: {} },
  },
]);

export const VECTOR_RASTERIZE_OPERATION = OPERATION_REGISTRY.get("image.vector.rasterize", VERSION)!;
export const VECTOR_COMPOSE_OPERATION = OPERATION_REGISTRY.get("vector.compose", VERSION)!;
export const VECTOR_RASTERIZE_OPERATIONS = OPERATION_REGISTRY.list();

// The SVG subset whose rendering does not depend on fonts, external resources, scripts, CSS cascade or filters.
const ELEMENTS = new Set(["svg", "g", "circle", "ellipse", "rect", "line", "polyline", "polygon", "path"]);
const GEOMETRY_ATTRIBUTES = new Set([
  "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "width", "height", "points", "d", "transform", "id",
]);
const PAINT_ATTRIBUTES = new Set(["fill", "stroke"]);
const PRESENTATION_ATTRIBUTES = new Set([
  "fill-opacity", "fill-rule", "stroke-width", "stroke-opacity", "stroke-linejoin", "stroke-linecap",
  "stroke-miterlimit", "opacity",
]);
const ROOT_ATTRIBUTES = new Set(["xmlns", "width", "height", "viewBox"]);
// Gradients live in <defs>, are painted with url(#id) and hold their own stops: no href templates, no CSS.
const GRADIENT_ATTRIBUTES = ["id", "gradientUnits", "gradientTransform", "spreadMethod"];
const GRADIENTS = new Map([
  ["linearGradient", new Set([...GRADIENT_ATTRIBUTES, "x1", "y1", "x2", "y2"])],
  ["radialGradient", new Set([...GRADIENT_ATTRIBUTES, "cx", "cy", "r", "fx", "fy"])],
]);
const GRADIENT_KEYWORDS = new Map([
  ["gradientUnits", new Set(["userSpaceOnUse", "objectBoundingBox"])],
  ["spreadMethod", new Set(["pad", "reflect", "repeat"])],
]);
const STOP_ATTRIBUTES = new Set(["offset", "stop-color", "stop-opacity"]);
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const PAINT_SERVER = /^url\(#([A-Za-z_][-\w.]*)\)$/;
const UNIT_FRACTION = /^(?:0|1|0?\.[0-9]+)$/;
const PERCENTAGE = /^(?:100|[0-9]{1,2}(?:\.[0-9]+)?)%$/;
const PIXEL_LENGTH = /^[1-9][0-9]*$/;

function integer(value: unknown, location: string, minimum: number, maximum: number) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${location} must be an integer in ${minimum}..${maximum}`);
  }
  return value;
}

/**
 * Check that an SVG uses only the rasterizable subset above. Returns every unsupported feature found (not just the
 * first) so an author can fix them together; an empty list means the SVG is accepted.
 */
export function diagnoseSvgForRasterization(bytes: Uint8Array): SvgRasterDiagnosis {
  const diagnostics: string[] = [];
  if (bytes.byteLength > MAX_SVG_BYTES) diagnostics.push(`SVG is ${bytes.byteLength} bytes; the limit is ${MAX_SVG_BYTES}`);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { width: 0, height: 0, diagnostics: [...diagnostics, "SVG is not valid UTF-8"] };
  }
  let width = 0, height = 0, cursor = 0, depth = 0, sawRoot = false;
  const stack: string[] = [];
  const idCounts = new Map<string, number>();
  const gradients: { name: string; id: string | undefined; stops: number }[] = [];
  const paintReferences: { location: string; id: string }[] = [];
  const tag = /<([^>]*)>/g;
  for (let match = tag.exec(text); match; match = tag.exec(text)) {
    const between = text.slice(cursor, match.index);
    if (between.trim().length > 0) diagnostics.push(`text content '${between.trim().slice(0, 24)}' is not supported`);
    cursor = match.index + match[0].length;
    const body = match[1]!;
    if (body.startsWith("?")) {
      if (sawRoot || !/^\?xml\s[^?]*\?$/.test(body)) diagnostics.push(`processing instruction <${body.slice(0, 24)}> is not supported`);
      continue;
    }
    if (body.startsWith("!--")) {
      if (!body.endsWith("--")) diagnostics.push("comments may not contain '>'");
      continue;
    }
    if (body.startsWith("!")) {
      diagnostics.push(`<${body.slice(0, 24)}> (DOCTYPE, entity or CDATA) is not supported`);
      continue;
    }
    if (body.startsWith("/")) {
      const name = body.slice(1).trim();
      if (stack.pop() !== name) diagnostics.push(`closing tag </${name}> does not match`);
      depth -= 1;
      continue;
    }
    const selfClosing = body.endsWith("/");
    const content = selfClosing ? body.slice(0, -1) : body;
    const nameMatch = /^([A-Za-z_][-\w.:]*)/.exec(content);
    if (!nameMatch) {
      diagnostics.push(`malformed tag <${body.slice(0, 24)}>`);
      continue;
    }
    const name = nameMatch[1]!;
    const attributes = new Map<string, string>();
    const attribute = /\s+([A-Za-z_][-\w.:]*)\s*=\s*"([^"<]*)"/y;
    attribute.lastIndex = name.length;
    let end = name.length;
    for (let found = attribute.exec(content); found; found = attribute.exec(content)) {
      if (attributes.has(found[1]!)) diagnostics.push(`<${name}> repeats attribute '${found[1]}'`);
      attributes.set(found[1]!, found[2]!);
      end = attribute.lastIndex;
    }
    if (content.slice(end).trim().length > 0) diagnostics.push(`<${name}> has malformed attributes '${content.slice(end).trim().slice(0, 24)}'`);
    const id = attributes.get("id"), parent = stack.at(-1);
    const insideDefinition = parent !== undefined && (parent === "defs" || parent === "stop" || GRADIENTS.has(parent));
    if (id !== undefined) idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
    if (depth === 0) {
      if (sawRoot || name !== "svg") diagnostics.push(`the document must have exactly one root <svg>; found <${name}>`);
      sawRoot = true;
      for (const [key, value] of attributes) {
        if (!ROOT_ATTRIBUTES.has(key)) diagnostics.push(`root <svg> attribute '${key}' is not supported`);
        else if (key === "xmlns" && value !== "http://www.w3.org/2000/svg") diagnostics.push(`root xmlns '${value}' is not the SVG namespace`);
      }
      const w = attributes.get("width"), h = attributes.get("height");
      if (!w || !h || !PIXEL_LENGTH.test(w) || !PIXEL_LENGTH.test(h)) {
        diagnostics.push("root <svg> needs unitless positive integer width and height");
      } else {
        width = Number(w);
        height = Number(h);
        if (width > MAX_DIMENSION || height > MAX_DIMENSION) diagnostics.push(`root <svg> size ${width}x${height} exceeds ${MAX_DIMENSION}`);
      }
      if (attributes.get("xmlns") === undefined) diagnostics.push("root <svg> needs xmlns=\"http://www.w3.org/2000/svg\"");
    } else if (name === "defs") {
      if (insideDefinition) diagnostics.push(`<defs> is not supported inside <${parent}>`);
      for (const key of attributes.keys()) diagnostics.push(`<defs> attribute '${key}' is not supported`);
    } else if (GRADIENTS.has(name)) {
      if (parent !== "defs") diagnostics.push(`<${name}> must be directly inside <defs>`);
      if (!id) diagnostics.push(`<${name}> needs an id`);
      gradients.push({ name, id, stops: 0 });
      for (const [key, value] of attributes) {
        if (!GRADIENTS.get(name)!.has(key)) diagnostics.push(`<${name}> attribute '${key}' is not supported`);
        const keywords = GRADIENT_KEYWORDS.get(key);
        if (keywords && !keywords.has(value)) diagnostics.push(`<${name}> ${key}='${value}' is not one of ${[...keywords].join(", ")}`);
      }
    } else if (name === "stop") {
      if (parent === undefined || !GRADIENTS.has(parent)) diagnostics.push("<stop> must be directly inside a gradient");
      else gradients.at(-1)!.stops += 1;
      const offset = attributes.get("offset") ?? "", color = attributes.get("stop-color") ?? "";
      if (!UNIT_FRACTION.test(offset) && !PERCENTAGE.test(offset)) diagnostics.push(`<stop> offset='${offset}' is not a number in 0..1 or a percentage`);
      if (!HEX_COLOR.test(color)) diagnostics.push(`<stop> stop-color='${color}' is not a hex color`);
      for (const key of attributes.keys()) if (!STOP_ATTRIBUTES.has(key)) diagnostics.push(`<stop> attribute '${key}' is not supported`);
    } else if (!ELEMENTS.has(name) || name === "svg") {
      diagnostics.push(`element <${name}> is not supported`);
    } else {
      if (insideDefinition) diagnostics.push(`<${name}> is not supported inside <${parent}>`);
      for (const [key, value] of attributes) {
        if (PAINT_ATTRIBUTES.has(key)) {
          const reference = PAINT_SERVER.exec(value);
          if (reference) paintReferences.push({ location: `<${name}> ${key}='${value}'`, id: reference[1]! });
          else if (value !== "none" && !HEX_COLOR.test(value)) diagnostics.push(`<${name}> ${key}='${value}' is not a hex color, a gradient or none`);
        } else if (!GEOMETRY_ATTRIBUTES.has(key) && !PRESENTATION_ATTRIBUTES.has(key)) {
          diagnostics.push(`<${name}> attribute '${key}' is not supported`);
        }
      }
    }
    if (!selfClosing) {
      stack.push(name);
      depth += 1;
    }
  }
  if (text.slice(cursor).trim().length > 0) diagnostics.push("trailing content after the last tag is not supported");
  if (!sawRoot) diagnostics.push("no root <svg> element");
  if (stack.length > 0) diagnostics.push(`unclosed element <${stack.at(-1)}>`);
  for (const gradient of gradients) {
    if (gradient.stops < 2) diagnostics.push(`<${gradient.name}> '${gradient.id ?? ""}' needs at least two <stop> elements`);
    // Composed layers share one id space, so a repeated gradient id would silently repaint a layer.
    if (gradient.id && idCounts.get(gradient.id)! > 1) diagnostics.push(`gradient id '${gradient.id}' is used more than once`);
  }
  const gradientIds = new Set(gradients.map((gradient) => gradient.id));
  for (const { location, id } of paintReferences) if (!gradientIds.has(id)) diagnostics.push(`${location} names no gradient in this SVG`);
  return { width, height, diagnostics };
}

let rasterizer: Promise<{ version: string; wasmSha256: string }> | undefined;

/** Load the pinned rasterizer once per process and report its identity (package version and WebAssembly hash). */
export function vectorRasterizerIdentity() {
  rasterizer ??= (async () => {
    const require = createRequire(import.meta.url);
    const packageDirectory = path.dirname(require.resolve(`${RASTERIZER_PACKAGE}/package.json`));
    const manifest = JSON.parse(await readFile(path.join(packageDirectory, "package.json"), "utf8")) as { version: string };
    const wasm = await readFile(path.join(packageDirectory, "index_bg.wasm"));
    await initWasm(wasm);
    return { version: manifest.version, wasmSha256: sha256Bytes(wasm) };
  })();
  return rasterizer;
}

function normalizeParameters(value: unknown) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("image.vector.rasterize parameters must be an object");
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!["width", "height", "padding"].includes(key)) throw new Error(`image.vector.rasterize parameters contain unknown field '${key}'`);
  }
  return {
    width: integer(record.width, "parameters.width", 1, MAX_DIMENSION),
    height: integer(record.height, "parameters.height", 1, MAX_DIMENSION),
    padding: integer(record.padding, "parameters.padding", 0, MAX_PADDING),
  };
}

function assertRoot(root: string) {
  if (typeof root !== "string" || !path.isAbsolute(root)) throw new Error("vector rasterize operation root must be an absolute path");
  return root;
}

async function prepare(root: string, { parameters, inputs = {} }: VectorRasterizeInvocation) {
  const assetRoot = assertRoot(root);
  const normalized = normalizeParameters(parameters);
  const identity = await vectorRasterizerIdentity();
  const build = createAssetOperationBuildIdentity({
    operation: VECTOR_RASTERIZE_OPERATION,
    implementation: {
      id: "builtin.image.vector.rasterize",
      version: VERSION,
      algorithm: "resvg-geometric-precision-premultiplied-to-straight-rgba8-padded-v1",
      rasterizer: { package: RASTERIZER_PACKAGE, version: identity.version, wasmSha256: identity.wasmSha256 },
      randomness: "none",
      tool: await captureToolIdentity(),
    },
    parameters: normalized,
    inputs,
  });
  const source = createAssetRef(build.inputs.source);
  const sourceBytes = await resolveAssetObject(assetRoot, source);
  const diagnosis = diagnoseSvgForRasterization(sourceBytes);
  if (diagnosis.diagnostics.length > 0) {
    throw new Error(`image.vector.rasterize: SVG uses unsupported features: ${diagnosis.diagnostics.join("; ")}`);
  }
  if (normalized.width * diagnosis.height !== normalized.height * diagnosis.width) {
    throw new Error(
      `image.vector.rasterize: ${normalized.width}x${normalized.height} does not keep the SVG's ${diagnosis.width}x${diagnosis.height} aspect ratio`,
    );
  }
  return { assetRoot, build, source, sourceBytes, parameters: normalized };
}

export async function createVectorRasterizeOperationBuildIdentity(root: string, invocation: VectorRasterizeInvocation = {}) {
  return (await prepare(root, invocation)).build;
}

export async function executeVectorRasterizeOperation(root: string, invocation: VectorRasterizeInvocation = {}) {
  const prepared = await prepare(root, invocation);
  const { width, height, padding } = prepared.parameters;
  const renderer = new Resvg(prepared.sourceBytes, {
    fitTo: { mode: "width", value: width },
    shapeRendering: 2,
    font: { loadSystemFonts: false },
  });
  let rendered;
  try {
    rendered = renderer.render();
  } finally {
    renderer.free();
  }
  const premultiplied = rendered.pixels;
  if (rendered.width !== width || rendered.height !== height || premultiplied.length !== width * height * 4) {
    rendered.free();
    throw new Error(`image.vector.rasterize: rasterizer produced ${rendered.width}x${rendered.height}; expected ${width}x${height}`);
  }
  rendered.free();
  const outputWidth = width + 2 * padding, outputHeight = height + 2 * padding;
  const pixels = new Uint8Array(outputWidth * outputHeight * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + x) * 4, to = ((y + padding) * outputWidth + x + padding) * 4;
      const alpha = premultiplied[from + 3]!;
      if (alpha === 0) continue; // Fully transparent texels keep zero colour: no fringe colour leaks into filtering.
      for (let channel = 0; channel < 3; channel += 1) {
        pixels[to + channel] = Math.min(255, Math.round((premultiplied[from + channel]! * 255) / alpha));
      }
      pixels[to + 3] = alpha;
    }
  }
  const stored = await storeAssetObject(prepared.assetRoot, {
    bytes: encodeRgba8Image({ width: outputWidth, height: outputHeight, pixels }),
    kind: "image",
    mediaType: RGBA8_IMAGE_MEDIA_TYPE,
    metadata: {
      width: outputWidth,
      height: outputHeight,
      pixelFormat: "rgba8",
      colorSpace: "srgb",
      alphaMode: "straight",
      sourceSha256: prepared.source.sha256,
      padding,
      generator: `${VECTOR_RASTERIZE_OPERATION.id}@${VECTOR_RASTERIZE_OPERATION.version}`,
    },
  });
  return normalizeAssetOperationResult(VECTOR_RASTERIZE_OPERATION, {
    outputs: { output: stored.asset },
    observations: {
      width: outputWidth,
      height: outputHeight,
      contentWidth: width,
      contentHeight: height,
      padding,
      algorithm: prepared.build.implementation.algorithm,
    },
  });
}

/** The root `<svg>` viewBox and the markup inside the root, for an SVG `diagnoseSvgForRasterization` accepted. */
function svgParts(text: string) {
  const root = /<svg(\s[^>]*?)?(\/?)>/.exec(text);
  if (!root) throw new Error("vector.compose: SVG has no root <svg>");
  const viewBox = /\sviewBox="([^"]*)"/.exec(root[1] ?? "")?.[1];
  if (root[2] === "/") return { viewBox, inner: "" };
  return { viewBox, inner: text.slice(root.index + root[0].length, text.lastIndexOf("</svg>")).trim() };
}

async function prepareCompose(root: string, { parameters = {}, inputs = {} }: VectorComposeInvocation) {
  const assetRoot = assertRoot(root);
  if (typeof parameters !== "object" || parameters === null || Array.isArray(parameters)) {
    throw new Error("vector.compose parameters must be an object");
  }
  for (const key of Object.keys(parameters)) throw new Error(`vector.compose parameters contain unknown field '${key}'`);
  const build = createAssetOperationBuildIdentity({
    operation: VECTOR_COMPOSE_OPERATION,
    implementation: {
      id: "builtin.vector.compose",
      version: VERSION,
      algorithm: "canonical-svg-layer-groups-v1",
      randomness: "none",
      tool: await captureToolIdentity(),
    },
    parameters: {},
    inputs,
  });
  return { assetRoot, build, layers: (build.inputs.layers as unknown[]).map((layer) => createAssetRef(layer)) };
}

export async function createVectorComposeOperationBuildIdentity(root: string, invocation: VectorComposeInvocation = {}) {
  return (await prepareCompose(root, invocation)).build;
}

/**
 * Stack SVG layers (bottom first) into one SVG: each layer's content becomes one `<g>` under a root with the shared
 * canvas. Layers must pass `diagnoseSvgForRasterization` and share width, height and viewBox.
 */
export async function executeVectorComposeOperation(root: string, invocation: VectorComposeInvocation = {}) {
  const { assetRoot, build, layers } = await prepareCompose(root, invocation);
  let canvas: { width: number; height: number; viewBox: string | undefined } | undefined;
  const groups: string[] = [];
  for (const [index, layer] of layers.entries()) {
    const bytes = await resolveAssetObject(assetRoot, layer);
    const diagnosis = diagnoseSvgForRasterization(bytes);
    if (diagnosis.diagnostics.length > 0) {
      throw new Error(`vector.compose: layer ${index} uses unsupported features: ${diagnosis.diagnostics.join("; ")}`);
    }
    const parts = svgParts(new TextDecoder().decode(bytes));
    const current = { width: diagnosis.width, height: diagnosis.height, viewBox: parts.viewBox };
    canvas ??= current;
    if (current.width !== canvas.width || current.height !== canvas.height || current.viewBox !== canvas.viewBox) {
      throw new Error(
        `vector.compose: layer ${index} canvas ${current.width}x${current.height} viewBox '${current.viewBox ?? ""}' differs from layer 0's ${canvas.width}x${canvas.height} viewBox '${canvas.viewBox ?? ""}'`,
      );
    }
    groups.push(`<g>${parts.inner}</g>`);
  }
  const { width, height, viewBox } = canvas!;
  const bytes = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"${viewBox === undefined ? "" : ` viewBox="${viewBox}"`}>${groups.join("")}</svg>\n`,
    "utf8",
  );
  const diagnosis = diagnoseSvgForRasterization(bytes);
  if (diagnosis.diagnostics.length > 0) throw new Error(`vector.compose: composed SVG is not rasterizable: ${diagnosis.diagnostics.join("; ")}`);
  const stored = await storeAssetObject(assetRoot, {
    bytes,
    kind: "vector-image",
    mediaType: "image/svg+xml",
    metadata: { width, height, vectorFormat: "svg", generator: `${VECTOR_COMPOSE_OPERATION.id}@${VECTOR_COMPOSE_OPERATION.version}` },
  });
  return normalizeAssetOperationResult(VECTOR_COMPOSE_OPERATION, {
    outputs: { output: stored.asset },
    observations: { width, height, layers: layers.length, algorithm: build.implementation.algorithm },
  });
}
