// Pack Atlas against the limestone kit's own atlas step (docs/oracle-parity.md), on the pieces of a finished build: the
// step's images are the build's `pieces/atlas/atlas.glb`, its UVs those of the bundle the kit ships.
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { LIMESTONE_LOD_CHAIN, LIMESTONE_PARTS, limestoneKey } from "../../../scripts/build-limestone-rocks.ts";
import { runGeometryNodeGroup, type GeometryInput } from "../../../src/geometry-nodes.ts";
import { decodePng } from "../../../src/lod-bake.js";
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
  /** The colour atlas after the kit's stone grade, which the kit's step applies and the operation leaves out. */
  graded: { largest: number; share: number };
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
  const [plain, result] = [path.join(work, "colour.png"), path.join(work, "colour-graded.png")];
  await writeFile(plain, packed.images.colour);
  await promisify(execFile)(process.env.ASSET_TOOLING_BLENDER!, ["--background", "--factory-startup", "--python-exit-code", "1", "--python", path.join(import.meta.dirname, "stone-grade.py"), "--",
    path.resolve(import.meta.dirname, "../../../adapters/blender/stone_grade.py"), plain, result], { maxBuffer: 1 << 26 });
  return { size: SIZE, pieces, images, graded: pixelDifference(decodePng(await bytes(result)), kit.maps.colour) };
}
