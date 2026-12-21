// Original puzzle tile set (#135, puzzle-game-core#15): each tile is a stack of procedural SVG shapes on one 64×64
// canvas, composed into one editable SVG with vector.compose@1 and derived to transparent PNGs with
// image.vector.rasterize@1. Every tile differs from the others by silhouette or mark, not only by colour, so boards stay
// readable in greyscale and for colour-blind players. See docs/puzzle-tiles.md.

export const PUZZLE_TILE_CANVAS = 64;
/** Raster sizes derived from each SVG, in pixels per tile edge; each is one bundle variant (`<size>px`). */
export const PUZZLE_TILE_SIZES = [32, 64, 128] as const;

/** One procedural vector shape on the tile canvas; `width`/`height` are the canvas and are added by the build. */
export type PuzzleTileLayer =
  | { shape: "rounded-rect"; x: number; y: number; rectWidth: number; rectHeight: number; cornerRadius: number; fill: string }
  | { shape: "circle"; centerX: number; centerY: number; radius: number; fill: string }
  | { shape: "ring"; centerX: number; centerY: number; radius: number; strokeWidth: number; stroke: string }
  | {
    shape: "star"; centerX: number; centerY: number; points: number; outerRadius: number; innerRadius: number;
    rotationDegrees: number; fill: string; stroke: string; strokeWidth: number; strokeJoin: "miter" | "round";
  };

export type PuzzleTile = {
  /** Bundle key, `<game>.<role>`. */
  key: string;
  game: "sokoban" | "lights-out";
  role: string;
  /** `base` tiles fill their cell edge to edge; `overlay` tiles are transparent and draw over a base tile. */
  layer: "base" | "overlay";
  /** The non-colour cue that tells this tile apart from the others of its game. */
  cue: string;
  layers: PuzzleTileLayer[];
};

const full = { x: 0, y: 0, rectWidth: 64, rectHeight: 64, cornerRadius: 0 };
const crateFrame: PuzzleTileLayer = { shape: "rounded-rect", x: 6, y: 6, rectWidth: 52, rectHeight: 52, cornerRadius: 5, fill: "#4a2f10" };
const cratePanel = (fill: string): PuzzleTileLayer => ({ shape: "rounded-rect", x: 12, y: 12, rectWidth: 40, rectHeight: 40, cornerRadius: 2, fill });
const star = (fields: Omit<Extract<PuzzleTileLayer, { shape: "star" }>, "shape" | "stroke" | "strokeWidth" | "strokeJoin">): PuzzleTileLayer =>
  ({ shape: "star", stroke: "none", strokeWidth: 0, strokeJoin: "miter", ...fields });

export const PUZZLE_TILES: readonly PuzzleTile[] = [
  {
    key: "sokoban.floor", game: "sokoban", role: "floor", layer: "base", cue: "smooth slab with a grout border",
    layers: [
      { shape: "rounded-rect", ...full, fill: "#b3a585" },
      { shape: "rounded-rect", x: 2, y: 2, rectWidth: 60, rectHeight: 60, cornerRadius: 6, fill: "#d9ceb5" },
    ],
  },
  {
    key: "sokoban.wall", game: "sokoban", role: "wall", layer: "base", cue: "dark running-bond bricks",
    layers: [
      { shape: "rounded-rect", ...full, fill: "#2e2b31" },
      { shape: "rounded-rect", x: 2, y: 2, rectWidth: 60, rectHeight: 28, cornerRadius: 3, fill: "#6a6470" },
      { shape: "rounded-rect", x: 2, y: 34, rectWidth: 28, rectHeight: 28, cornerRadius: 3, fill: "#5d5763" },
      { shape: "rounded-rect", x: 34, y: 34, rectWidth: 28, rectHeight: 28, cornerRadius: 3, fill: "#5d5763" },
    ],
  },
  {
    key: "sokoban.goal", game: "sokoban", role: "goal", layer: "overlay", cue: "hollow bullseye ring with a centre dot",
    layers: [
      { shape: "ring", centerX: 32, centerY: 32, radius: 17, strokeWidth: 6, stroke: "#2f6f9f" },
      { shape: "circle", centerX: 32, centerY: 32, radius: 5, fill: "#2f6f9f" },
    ],
  },
  {
    key: "sokoban.crate", game: "sokoban", role: "crate", layer: "overlay", cue: "framed square with an X brace",
    layers: [crateFrame, cratePanel("#b47b3c"), star({ centerX: 32, centerY: 32, points: 4, outerRadius: 20, innerRadius: 4, rotationDegrees: 45, fill: "#4a2f10" })],
  },
  {
    key: "sokoban.crate-on-goal", game: "sokoban", role: "crate-on-goal", layer: "overlay",
    cue: "framed square with a five-point star instead of the X brace",
    layers: [crateFrame, cratePanel("#d9a64a"), {
      shape: "star", centerX: 32, centerY: 33, points: 5, outerRadius: 17, innerRadius: 7, rotationDegrees: 0,
      fill: "#fff1b8", stroke: "#4a2f10", strokeWidth: 3, strokeJoin: "round",
    }],
  },
  {
    key: "sokoban.player", game: "sokoban", role: "player", layer: "overlay", cue: "filled round body with two eyes",
    layers: [
      { shape: "circle", centerX: 32, centerY: 32, radius: 22, fill: "#1f2a5c" },
      { shape: "ring", centerX: 32, centerY: 32, radius: 20, strokeWidth: 3, stroke: "#5e78d6" },
      { shape: "circle", centerX: 25, centerY: 28, radius: 4, fill: "#ffffff" },
      { shape: "circle", centerX: 39, centerY: 28, radius: 4, fill: "#ffffff" },
    ],
  },
  {
    key: "lights-out.off", game: "lights-out", role: "off", layer: "base", cue: "dark button with a hollow, unlit bulb ring",
    layers: [
      { shape: "rounded-rect", ...full, fill: "#14171f" },
      { shape: "rounded-rect", x: 3, y: 3, rectWidth: 58, rectHeight: 58, cornerRadius: 10, fill: "#2b303d" },
      { shape: "ring", centerX: 32, centerY: 32, radius: 13, strokeWidth: 3, stroke: "#59617a" },
    ],
  },
  {
    key: "lights-out.on", game: "lights-out", role: "on", layer: "base", cue: "bright button with a filled many-pointed burst",
    layers: [
      { shape: "rounded-rect", ...full, fill: "#14171f" },
      { shape: "rounded-rect", x: 3, y: 3, rectWidth: 58, rectHeight: 58, cornerRadius: 10, fill: "#f2c230" },
      star({ centerX: 32, centerY: 32, points: 12, outerRadius: 22, innerRadius: 14, rotationDegrees: 0, fill: "#fff6cf" }),
    ],
  },
];

/** A sample Sokoban level for the review board: `#` wall, ` ` floor, `.` goal, `$` crate, `*` crate on goal, `@` player. */
export const SOKOBAN_REVIEW_LEVEL = [
  "#######",
  "#.  $ #",
  "# *@  #",
  "#  $ .#",
  "#######",
];
/** A sample Lights Out board for the review board: `1` on, `0` off. */
export const LIGHTS_OUT_REVIEW_BOARD = ["10110", "01001", "11010"];
