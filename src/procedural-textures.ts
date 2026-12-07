export type TileableHeightParameters = {width:number;height:number;seed:string;gridX:number;gridY:number};
export type TileableTextureParameters = TileableHeightParameters & {mode?:"grayscale"|"rgb"};
export type NormalFromHeightParameters = {strength:number;wrap:boolean};
import { lumaRgba8 } from "./image-color.js";
import { assertRgba8Image } from "./image-geometry.js";
import { latticeByte, latticeKey, latticeStream, type LatticeStream } from "./hash-lattice.js";
import { normalFromHeightField } from "./normal-from-height.js";

const MAX_DIMENSION = 4096;
const MAX_GRID = 256;
const MAX_STRENGTH = 1024;
const SEED_PATTERN = /^(0|[1-9][0-9]*)$/;
const TEXTURE_MODES = new Set(["grayscale", "rgb"]);

function integer(value: unknown, location: string, minimum: number, maximum: number) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${location} must be an integer in ${minimum}..${maximum}`);
  }
  return value;
}

function dimension(value: unknown, location: string) {
  return integer(value, location, 1, MAX_DIMENSION);
}

function normalizedSeed(seed: unknown) {
  if (typeof seed !== "string" || !SEED_PATTERN.test(seed)) {
    throw new Error("seed must be a non-negative decimal integer string");
  }
  return seed;
}

function roundRatioSigned(numerator: number, denominator: number) {
  if (numerator >= 0) {
    return Math.floor((numerator + Math.floor(denominator / 2)) / denominator);
  }
  return -Math.floor((-numerator + Math.floor(denominator / 2)) / denominator);
}

function lerpInteger(start: number, end: number, numerator: number, denominator: number) {
  return start + roundRatioSigned((end - start) * numerator, denominator);
}

function latticeValue(stream: LatticeStream, cellX: number, cellY: number, gridX: number, gridY: number) {
  const wrappedX = ((cellX % gridX) + gridX) % gridX;
  const wrappedY = ((cellY % gridY) + gridY) % gridY;
  return latticeByte(stream, wrappedX, wrappedY);
}

function valueNoiseByte(stream: LatticeStream, x: number, y: number, width: number, height: number, gridX: number, gridY: number) {
  const phaseX = x * gridX;
  const phaseY = y * gridY;
  const cellX = Math.floor(phaseX / width);
  const cellY = Math.floor(phaseY / height);
  const fractionX = phaseX % width;
  const fractionY = phaseY % height;

  const top = lerpInteger(
    latticeValue(stream, cellX, cellY, gridX, gridY),
    latticeValue(stream, cellX + 1, cellY, gridX, gridY),
    fractionX,
    width,
  );
  const bottom = lerpInteger(
    latticeValue(stream, cellX, cellY + 1, gridX, gridY),
    latticeValue(stream, cellX + 1, cellY + 1, gridX, gridY),
    fractionX,
    width,
  );
  return lerpInteger(top, bottom, fractionY, height);
}

function normalizeGrid(value: unknown, limit: number, location: string) {
  return integer(value, location, 1, Math.min(MAX_GRID, limit));
}

export function generateTileableValueNoiseRgba8({
  width,
  height,
  seed,
  gridX,
  gridY,
  mode = "rgb",
}: TileableTextureParameters) {
  const imageWidth = dimension(width, "tileable texture width");
  const imageHeight = dimension(height, "tileable texture height");
  const normalizedGridX = normalizeGrid(gridX, imageWidth, "tileable texture gridX");
  const normalizedGridY = normalizeGrid(gridY, imageHeight, "tileable texture gridY");
  const key = latticeKey("image.procedural.tileable-noise", normalizedSeed(seed));
  const streams = [0, 1, 2].map((component) => latticeStream(key, component));
  if (!TEXTURE_MODES.has(mode)) {
    throw new Error("tileable texture mode must be 'grayscale' or 'rgb'");
  }

  const output = Buffer.alloc(imageWidth * imageHeight * 4);
  for (let y = 0; y < imageHeight; y += 1) {
    for (let x = 0; x < imageWidth; x += 1) {
      const offset = (y * imageWidth + x) * 4;
      if (mode === "grayscale") {
        const value = valueNoiseByte(streams[0]!, x, y, imageWidth, imageHeight, normalizedGridX, normalizedGridY);
        output[offset] = value;
        output[offset + 1] = value;
        output[offset + 2] = value;
      } else if (mode === "rgb") {
        for (let component = 0; component < 3; component += 1) {
          output[offset + component] = valueNoiseByte(streams[component]!, x, y, imageWidth, imageHeight, normalizedGridX, normalizedGridY);
        }
      } else {const unreachable: never = mode;throw new Error(`unsupported texture mode ${unreachable}`);}
      output[offset + 3] = 255;
    }
  }

  return { width: imageWidth, height: imageHeight, pixels: output };
}

export function generateTileableHeightMapRgba8({ width, height, seed, gridX, gridY }: TileableHeightParameters) {
  return generateTileableValueNoiseRgba8({
    width,
    height,
    seed,
    gridX,
    gridY,
    mode: "grayscale",
  });
}

/**
 * A tangent-space normal map of an RGBA8 height image (its Q8 Rec.709 luma, 0..255) in the glTF convention, +Y up the
 * image, by the one normal-from-height kernel (src/normal-from-height.ts, #955). `strength` is the slope of a height
 * step of 255 between neighbours; `wrap` takes an edge's neighbours from the opposite edge, otherwise they clamp.
 */
export function deriveNormalMapRgba8(sourceValue: unknown, { strength, wrap }: NormalFromHeightParameters) {
  const source = assertRgba8Image(sourceValue, "height source RGBA8 image");
  const normalizedStrength = integer(strength, "normal-map strength", 1, MAX_STRENGTH);
  if (typeof wrap !== "boolean") {
    throw new Error("normal-map wrap must be a boolean");
  }
  const heights = new Float64Array(source.width * source.height);
  for (let i = 0; i < heights.length; i += 1) {
    heights[i] = lumaRgba8(source.pixels[i * 4]!, source.pixels[i * 4 + 1]!, source.pixels[i * 4 + 2]!) / 255;
  }
  const pixels = normalFromHeightField(heights, source.width, source.height, normalizedStrength, wrap, Buffer.alloc(source.pixels.length));
  return { width: source.width, height: source.height, pixels };
}
