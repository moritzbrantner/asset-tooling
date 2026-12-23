// Pack Atlas and Grade Stone against the limestone kit's own atlas step (docs/oracle-parity.md), on the pieces of a
// finished build: the step's images are the build's `pieces/atlas/atlas.glb`, its UVs those of the bundle the kit ships.
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { LIMESTONE_LOD_CHAIN, LIMESTONE_PARTS, limestoneKey } from "../../../scripts/build-limestone-rocks.ts";
import { runGeometryNodeGroup, type GeometryInput } from "../../../src/geometry-nodes.ts";
import { corners, KINDS, movedBy, pixelDifference, readBaked, rounded, type Baked, type Kind, type Rect } from "../../atlas-measure.ts";

type Part = (typeof LIMESTONE_PARTS)[number];
const LEVELS = ["default", "lod1", "lod2", "lod3"] as const;
type Level = (typeof LEVELS)[number];
const SIZE = 2048;
const chained = (part: Part) => (LIMESTONE_LOD_CHAIN.parts as readonly string[]).includes(part);
const bytes = async (file: string) => new Uint8Array(await readFile(file));

/** A piece as the kit hands it to its atlas step. A sculpted piece comes from its graph step in full; the kit halves its
 * roughness map and drops its metal (plainSurface in scripts/baked-rock-kit.ts), so the halved map is taken from the build. */
async function kitPiece(build: string, part: Part, level: Level) {
  if (!chained(part)) return bytes(path.join(build, "pieces", `${part}.${level}`, level === "default" ? "rock.glb" : `${level}.glb`));
  const step = level === "default" ? "bake/mesh.glb" : `levels/level-${level.at(-1)}.glb`;
  const io = new NodeIO(), document = await io.readBinary(await bytes(path.join(build, "pieces", `${part}.steps`, step)));
  for (const material of document.getRoot().listMaterials()) {
    material.setMetallicFactor(0).getMetallicRoughnessTexture()!.setImage(await bytes(path.join(build, "pieces", "atlas", `rough${LIMESTONE_PARTS.indexOf(part)}.png`)));
  }
  return io.writeBinary(document);
}

/** Every corner's UV of a piece in the shipped bundle, in triangle order. */
async function shippedUvs(build: string, part: Part, level: Level) {
  const document = await new NodeIO().registerExtensions([KHRTextureBasisu]).read(path.join(build, "bundle/scenes", limestoneKey(part), `${level}.gltf`));
  return corners(document, "TEXCOORD_0");
}

export type AtlasParity = {
  size: number; pieces: Record<string, { own: Baked; packed: Baked; rect: Rect; kitRect: Rect; uvError: number; triangles: [number, number] }>;
  images: Record<Kind, { sameBytes: boolean; largest: number; share: number }>;
  /** The packed meshes after Grade Stone, which is the kit's stone grade: its colour atlas against the kit's, whether
   * all meshes still hold one set of images, whether normal and roughness are Pack Atlas's bytes, whether the positions
   * are, and the most a UV moved, in pixels. */
  graded: { largest: number; share: number; shared: boolean; otherMaps: boolean; shape: boolean; uvMoved: number };
};

/** Packs the pieces of `build` at one level and measures the result against the build's own atlas. */
export async function atlasParity(build: string, work: string, level: Level = "default"): Promise<AtlasParity> {
  await mkdir(work, { recursive: true });
  const geometry: Record<string, GeometryInput> = {}, own: Partial<Record<Part, Baked>> = {};
  // A piece without this level stands in at full detail: its maps hold its place on the atlas.
  const levelOf = (part: Part) => (level === "lod3" && !chained(part) ? "default" : level);
  for (const [index, part] of LIMESTONE_PARTS.entries()) {
    const glb = await kitPiece(build, part, levelOf(part)), file = path.join(work, `${part}.${level}.glb`);
    await writeFile(file, glb);
    own[part] = await readBaked(glb);
    geometry[`Mesh ${index + 1}`] = { glb: file };
  }
  const made = await runGeometryNodeGroup({ schemaVersion: 1, group: "Pack Atlas", values: { "Atlas Size": SIZE }, geometry }, {
    outputDirectory: path.join(work, `packed.${level}`), cacheDirectory: path.join(work, "cache"),
  });
  const kit = await readBaked(await bytes(path.join(build, "pieces/atlas/atlas.glb")));
  const receipt = JSON.parse(await readFile(path.join(build, "pieces/atlas/atlas.glb.receipt.json"), "utf8")).observations.script;
  const rects = (receipt.observations ?? receipt).rects as Record<Part, Rect>;
  const pieces: AtlasParity["pieces"] = {};
  for (const [index, part] of LIMESTONE_PARTS.entries()) {
    const packed = await readBaked(await bytes(made.outputs[`Mesh ${index + 1}`]!.glb.path)), shipped = await shippedUvs(build, part, levelOf(part));
    pieces[part] = {
      own: own[part]!, packed, rect: rounded(movedBy(own[part]!.uv, packed.uv, SIZE)), kitRect: rounded(movedBy(own[part]!.uv, shipped, SIZE)),
      uvError: packed.uv.length === shipped.length ? packed.uv.reduce((worst, value, i) => Math.max(worst, Math.abs(value - shipped[i]!) * SIZE), 0) : Infinity,
      triangles: [packed.uv.length / 6, shipped.length / 6],
    };
    const { x, y, edge } = rects[part];
    if (JSON.stringify(pieces[part]!.kitRect) !== JSON.stringify({ x, y, edge })) throw new Error(`${part}: the shipped UVs moved to ${JSON.stringify(pieces[part]!.kitRect)}, the kit's step says ${JSON.stringify({ x, y, edge })}`);
  }
  const packed = pieces[LIMESTONE_PARTS[0]]!.packed;
  const images = Object.fromEntries(KINDS.map((kind) => [kind, { sameBytes: Buffer.compare(packed.images[kind], kit.images[kind]) === 0, ...pixelDifference(packed.maps[kind], kit.maps[kind]) }])) as AtlasParity["images"];
  // Grade Stone on the packed meshes (#1264) is the rest of the kit's atlas step: its colour has to be the kit's, and
  // everything else has to stay what Pack Atlas made.
  const socket = (index: number) => `Mesh ${index + 1}`;
  const finished = await runGeometryNodeGroup({
    schemaVersion: 1, group: "Grade Stone", values: {},
    geometry: Object.fromEntries(LIMESTONE_PARTS.map((_part, index) => [socket(index), { glb: made.outputs[socket(index)]!.glb.path, sidecar: made.outputs[socket(index)]!.sidecar.path }])),
  }, { outputDirectory: path.join(work, `graded.${level}`), cacheDirectory: path.join(work, "cache") });
  const graded = await Promise.all(LIMESTONE_PARTS.map(async (_part, index) => readBaked(await bytes(finished.outputs[socket(index)]!.glb.path))));
  const before = LIMESTONE_PARTS.map((part) => pieces[part]!.packed);
  return { size: SIZE, pieces, images, graded: {
    ...pixelDifference(graded[0]!.maps.colour, kit.maps.colour),
    shared: graded.every((piece) => KINDS.every((kind) => Buffer.compare(piece.images[kind], graded[0]!.images[kind]) === 0)),
    otherMaps: graded.every((piece, index) => (["normal", "rough"] as const).every((kind) => Buffer.compare(piece.images[kind], before[index]!.images[kind]) === 0)),
    shape: graded.every((piece, index) => piece.position.length === before[index]!.position.length && piece.position.every((value, i) => value === before[index]!.position[i])),
    uvMoved: Math.max(...graded.map((piece, index) => piece.uv.reduce((worst, value, i) => Math.max(worst, Math.abs(value - before[index]!.uv[i]!) * SIZE), piece.uv.length === before[index]!.uv.length ? 0 : Infinity))),
  } };
}
