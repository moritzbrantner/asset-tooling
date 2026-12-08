// Levels of detail for the humanoid body and every garment of the library (#995, docs/levels-of-detail.md#characters):
// one chain per piece, so a character assembles its levels from whatever it wears (one rig, shared clips, garments as
// data; no outfit is prebuilt).
//
// Each level is index-only over the piece's LOD0 vertices (the Ranger pilot's route, scripts/skinned-lod.ts): skin
// weights, normals, UVs, colours and every morph target stay LOD0's, so the rig, the sockets, the clips and a body's
// build, age and face keep working on every level, and nothing of LOD0 is rebuilt or moved. Detail a level drops keeps
// LOD0's vertex normals at the corners it keeps, so its shading reads as before; the garments' metre UVs tile shared
// textures, so a level has no map of its own to bake detail into. No level changes gameplay geometry: the game's
// capsules and hit volumes follow the rig, which every level shares.
//
// The simplifier weighs each vertex's rest position, its positions in four bent poses (shoulders, elbows, wrists, hips,
// knees, ankles, spine and neck about two axes; the garment build has no clips) and under the primitive's two strongest
// morph targets, its normal and its UV, so a collapse that would hold at rest but tear at a bent joint or a heavy build
// costs error. Open borders (body-region cuts, hems) stay locked where the level's share allows it.
import path from "node:path";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { Document, NodeIO, type Node } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { cloneDocument } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier, type SimplifierFlags } from "meshoptimizer";
import { indexOnlyLevelsGlb, indexOnlyLevelsGltf, type IndexOnlyLevel } from "../src/gltf-index-levels.js";
import { checkLodChain, checkLodChainDocuments, KIT_LOD_POLICY, lodChain, type LodChain, type LodLevelName } from "../src/kit-lod-policy.js";
import { measureLodSilhouettes } from "../src/kit-lod-silhouette.js";
import { readFloats, simplifierReady, skinnedPositions, worldMatrices } from "./skinned-lod.ts";

type Json = Record<string, any>;
type Vec3 = [number, number, number];

/** The mesh levels and each one's aimed share of LOD0's triangles, a little under the policy's 50, 25 and 10 %. */
export const HUMANOID_LOD_LEVELS = [{ level: "lod1", share: 0.49 }, { level: "lod2", share: 0.24 }, { level: "lod3", share: 0.095 }] as const;
/**
 * Where lod0, lod1 and lod2 end, in metres at the policy's 60 degree reference FOV on the high tier: the Ranger pilot's 15
 * and 35 m on the browser's 50 degree camera, and twice that for lod3. Every piece of a figure declares the figure's
 * bounding sphere (the body's at rest), so a dressed figure switches as a whole.
 */
export const HUMANOID_LOD_DISTANCES = [12, 28, 56] as const;
/** The variant suffix of a piece's levels entry or download (`male.lods`, `default.lods`). */
export const HUMANOID_LOD_SUFFIX = "lods";
export const humanoidLevelsVariant = (variant: string) => `${variant}.${HUMANOID_LOD_SUFFIX}`;
/** The policy rule for consumers, beside KIT_LOD_POLICY: how a chain's levels map onto the levels file. */
export const HUMANOID_LOD_RULE = "Every level after lod0 is in the piece's levels entry (`<variant>.lods`): one glTF scene per level, named after it "
  + "(the default scene is lod1), holding the rig and that level's mesh nodes (`<LOD0 node>.<level>`). A level reads LOD0's vertex "
  + "buffer, skin, morph targets and materials and has only its own indices, so bind and pose it exactly as LOD0. Every piece of one "
  + "figure declares that figure's bounding sphere, so switch a dressed figure as a whole: pick the level from the body's chain and "
  + "draw every worn piece at the same level. A region a garment hides stays hidden at every level. A level mesh lists in "
  + "`extras.lod0Primitives` which LOD0 primitive each of its primitives draws; one a level leaves no triangle of (a small loose "
  + "part) is left out, and a mesh with none left has no node at that level.";

/** Local axes the poses bend each joint about, and how far (degrees). */
const BENDS: readonly [string, number][] = [
  ["upperarm", 55], ["lowerarm", 85], ["hand", 40], ["thigh", 55], ["calf", 85], ["foot", 30], ["spine_02", 20], ["neck_01", 25],
];
const POSE_AXES: readonly Vec3[] = [[1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1]];
const WEIGHTS = { pose: 1, morph: 1, normal: 0.25, uv: 0.5 } as const;

function quaternion(axis: Vec3, degrees: number): number[] {
  const half = (degrees * Math.PI) / 360, s = Math.sin(half);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(half)];
}
function multiplyQuaternions(a: number[], b: number[]): number[] {
  const [ax, ay, az, aw] = a as [number, number, number, number], [bx, by, bz, bw] = b as [number, number, number, number];
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
}

/** The four bent poses' world matrices: every joint named in BENDS (both sides) turned about one local axis. */
export function bentPoses(document: Document) {
  const nodes = document.getRoot().listNodes();
  return POSE_AXES.map((axis) => {
    const pose = new Map<string, { r: number[] }>();
    for (const node of nodes) {
      const bend = BENDS.find(([joint]) => node.getName() === joint || node.getName() === `${joint}_l` || node.getName() === `${joint}_r`);
      if (bend) pose.set(node.getName(), { r: multiplyQuaternions(node.getRotation(), quaternion(axis, bend[1])) });
    }
    return worldMatrices(document, pose);
  });
}

/** The skinned mesh nodes of a document in glTF node order, as src/gltf-index-levels.ts copies them. */
export function skinnedMeshNodes(document: Document): Node[] {
  return document.getRoot().listNodes().filter((node) => node.getMesh() && node.getSkin());
}

type Prim = { mesh: number; primitive: number; lod0: Uint32Array; positions: Float32Array; attributes: Float32Array; weights: number[] };
export type LevelReport = { level: LodLevelName; triangles: number; errorM: number; borders: "locked" | "free" };
export type PieceLevels = { lod0: number; levels: (IndexOnlyLevel & LevelReport)[]; meshTriangles: Record<string, number[]> };

/** What the simplifier weighs for each primitive of every skinned mesh node. */
function primitives(document: Document): Prim[] {
  const rest = worldMatrices(document), poses = bentPoses(document);
  const meshes = document.getRoot().listMeshes();
  const seen = new Set<number>();
  return skinnedMeshNodes(document).flatMap((node) => {
    const mesh = meshes.indexOf(node.getMesh()!);
    if (seen.has(mesh)) return [];
    seen.add(mesh);
    return node.getMesh()!.listPrimitives().map((primitive, index) => {
      const positions = skinnedPositions(node, primitive, rest);
      const count = positions.length / 3;
      // The two morph targets that move the primitive most, each at full weight.
      const targets = primitive.listTargets().map((target, t) => {
        const delta = target.getAttribute("POSITION");
        let largest = 0;
        if (delta) for (let v = 0; v < count; v += 1) largest = Math.max(largest, Math.hypot(...delta.getElement(v, [0, 0, 0])));
        return { t, largest };
      }).sort((a, b) => b.largest - a.largest || a.t - b.t).slice(0, 2).filter(({ largest }) => largest > 0);
      const morphed = targets.map(({ t }) => skinnedPositions(node, primitive, rest, { weights: primitive.listTargets().map((_x, i) => (i === t ? 1 : 0)) }));
      const posed = poses.map((world) => skinnedPositions(node, primitive, world));
      const normal = primitive.getAttribute("NORMAL"), uv = primitive.getAttribute("TEXCOORD_0");
      const streams = [
        ...posed.map((data) => ({ data, size: 3, weight: WEIGHTS.pose })),
        ...morphed.map((data) => ({ data, size: 3, weight: WEIGHTS.morph })),
        ...(normal ? [{ data: readFloats(normal), size: 3, weight: WEIGHTS.normal }] : []),
        ...(uv ? [{ data: readFloats(uv), size: 2, weight: WEIGHTS.uv }] : []),
      ];
      const stride = streams.reduce((sum, stream) => sum + stream.size, 0), attributes = new Float32Array(count * stride);
      for (let v = 0; v < count; v += 1) {
        let offset = v * stride;
        for (const stream of streams) for (let k = 0; k < stream.size; k += 1) attributes[offset++] = stream.data[v * stream.size + k]!;
      }
      const indices = primitive.getIndices();
      const lod0 = indices ? Uint32Array.from(indices.getArray()!) : Uint32Array.from({ length: count }, (_x, i) => i);
      return { mesh, primitive: index, lod0, positions, attributes, weights: streams.flatMap((stream) => new Array(stream.size).fill(stream.weight)) };
    });
  });
}

/**
 * How far a level may go to reach its share, in order: open borders locked, then free, then permissive across attribute
 * seams, then letting small loose parts (studs, rivets, eyelets) go.
 */
const SIMPLIFY_MODES: readonly { flags: SimplifierFlags[]; borders: "locked" | "free" }[] = [
  { flags: ["LockBorder"], borders: "locked" }, { flags: [], borders: "free" }, { flags: ["Permissive"], borders: "free" },
  { flags: ["Permissive", "Prune"], borders: "free" },
];

function simplify(prim: Prim, source: Uint32Array, target: number, flags: readonly SimplifierFlags[]) {
  const [indices, error] = MeshoptSimplifier.simplifyWithAttributes(source, prim.positions, 3, prim.attributes, prim.weights.length, prim.weights, null,
    Math.max(1, Math.floor(target)) * 3, 0.5, ["ErrorAbsolute", ...flags]);
  return { indices, errorM: error };
}

/**
 * The index-only levels of one piece (a body or a garment variant, LOD0 as shipped): lod1 to lod3 at about 50, 25 and
 * 10 % of LOD0, each at most half the level before. A primitive that cannot shrink as far (a region cut, a hem, a small
 * strap) leaves the rest of the piece to give up more; only when the piece cannot reach its share that way does the
 * level take the next mode (SIMPLIFY_MODES).
 */
export function humanoidPieceLevels(document: Document): PieceLevels {
  const prims = primitives(document);
  const lod0 = prims.reduce((sum, prim) => sum + prim.lod0.length / 3, 0);
  const levels: PieceLevels["levels"] = [];
  let previous = prims.map((prim) => prim.lod0), previousTriangles = lod0;
  for (const { level, share } of HUMANOID_LOD_LEVELS) {
    const goal = Math.floor(Math.min(lod0 * share, previousTriangles / 2));
    let results: ReturnType<typeof simplify>[] = [], borders: "locked" | "free" = "locked";
    for (const mode of SIMPLIFY_MODES) {
      let scale = 1;
      for (let round = 0; round < 10; round += 1) {
        results = prims.map((prim, i) => simplify(prim, previous[i]!, Math.min((prim.lod0.length / 3) * share * scale, previous[i]!.length / 3 / 2), mode.flags));
        const triangles = results.reduce((sum, result) => sum + result.indices.length / 3, 0);
        if (triangles <= goal) break;
        scale *= Math.max(0.5, (goal / triangles) * 0.98);
      }
      borders = mode.borders;
      if (results.reduce((sum, result) => sum + result.indices.length / 3, 0) <= goal) break;
    }
    const triangles = results.reduce((sum, result) => sum + result.indices.length / 3, 0);
    const meshes = new Map<number, Uint32Array[]>();
    prims.forEach((prim, i) => {
      const list = meshes.get(prim.mesh) ?? [];
      list[prim.primitive] = results[i]!.indices;
      meshes.set(prim.mesh, list);
    });
    levels.push({ name: level, meshes, level, triangles, errorM: Math.max(0, ...results.map((result) => result.errorM)), borders });
    previous = results.map((result) => result.indices);
    previousTriangles = triangles;
  }
  const names = document.getRoot().listMeshes().map((mesh) => mesh.getName());
  const meshTriangles: Record<string, number[]> = {};
  for (const prim of prims) {
    const name = names[prim.mesh]!;
    const row = meshTriangles[name] ?? (meshTriangles[name] = levels.map(() => 0).concat(0));
    row[0]! += prim.lod0.length / 3;
    levels.forEach((level, l) => { row[l + 1]! += level.meshes.get(prim.mesh)![prim.primitive]!.length / 3; });
  }
  return { lod0, levels, meshTriangles };
}

/** A self-contained copy of LOD0 drawing one level (for the silhouettes and the document checks), without textures. */
export async function levelDocument(document: Document, level: IndexOnlyLevel | undefined): Promise<Document> {
  const copy = cloneDocument(document);
  for (const extension of copy.getRoot().listExtensionsUsed()) {
    if (extension.extensionName === "EXT_meshopt_compression" || extension.extensionName === "KHR_texture_basisu") extension.dispose();
  }
  for (const texture of copy.getRoot().listTextures()) texture.dispose();
  if (level) {
    const meshes = copy.getRoot().listMeshes();
    for (const [mesh, indices] of level.meshes) meshes[mesh]!.listPrimitives().forEach((primitive, p) => {
      // A primitive the level leaves nothing of is not drawn (src/gltf-index-levels.ts leaves it out).
      if (!indices[p]!.length) { primitive.dispose(); return; }
      const accessor = copy.createAccessor().setType("SCALAR").setArray(new Uint32Array(indices[p]!)).setBuffer(copy.getRoot().listBuffers()[0]!);
      primitive.setIndices(accessor);
    });
  }
  return copy;
}

export const humanoidIo = () => new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });

/** A sphere's bounds as `lodChain` takes them (its box's centre and half diagonal give the sphere back). */
export function sphereBounds(sphere: { center: readonly number[]; radius: number }) {
  const half = sphere.radius / Math.sqrt(3);
  return { min: sphere.center.map((c) => c - half), max: sphere.center.map((c) => c + half) };
}

/** The rest-pose bounds of a document's skinned meshes (metres). */
export function restBounds(document: Document) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  const rest = worldMatrices(document);
  for (const node of skinnedMeshNodes(document)) for (const primitive of node.getMesh()!.listPrimitives()) {
    const positions = skinnedPositions(node, primitive, rest);
    for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k += 1) {
      min[k] = Math.min(min[k]!, positions[i + k]!);
      max[k] = Math.max(max[k]!, positions[i + k]!);
    }
  }
  return { min, max };
}

export type MeasuredPiece = PieceLevels & { chain: LodChain; silhouette: { recipe: string } };

/**
 * A piece's measured kit-lod-chain-v1 chain: the figure's sphere, the levels' triangles and switches, the rig every
 * level keeps and the silhouettes against LOD0 at each switch (adapters/blender/lod_silhouette.py, one Blender run),
 * checked against the policy. `variant` is LOD0's; every later level names the levels entry.
 */
export async function measureHumanoidPiece(document: Document, built: PieceLevels, { variant, figureSphere, sockets, workspace, assetId }: {
  variant: string; figureSphere: { center: readonly number[]; radius: number }; sockets: readonly string[]; workspace: string; assetId: string;
}): Promise<MeasuredPiece> {
  await simplifierReady();
  const io = humanoidIo();
  const working = (index: number) => (index ? `${variant}.${HUMANOID_LOD_LEVELS[index - 1]!.level}` : variant);
  const levels = [undefined, ...built.levels];
  const documents: Record<string, Document> = {}, glbs: Record<string, Uint8Array> = {};
  for (const [index, level] of levels.entries()) {
    documents[working(index)] = await levelDocument(document, level);
    glbs[working(index)] = await io.writeBinary(documents[working(index)]!);
  }
  const joints = document.getRoot().listSkins()[0]!.listJoints().length;
  const unmeasured = lodChain({
    bounds: sphereBounds(figureSphere), coverage: "solid",
    levels: [{ level: "lod0", variant: working(0), triangles: built.lod0, distance: HUMANOID_LOD_DISTANCES[0] },
      ...built.levels.map((level, index) => ({ level: level.level, variant: working(index + 1), triangles: level.triangles, distance: HUMANOID_LOD_DISTANCES[index + 1] ?? null }))],
    rig: { joints, sockets: [...sockets], clips: [] },
  });
  const measured = await measureLodSilhouettes(unmeasured, glbs, { workspace, assetId });
  const problems = [...checkLodChain(measured.chain, { impostor: "forbidden" }), ...checkLodChainDocuments(measured.chain, documents)];
  if (problems.length) throw new Error(`${assetId}: the LOD chain misses the policy (docs/levels-of-detail.md#kit-lod-policy):\n${problems.join("\n")}`);
  const levelsVariant = humanoidLevelsVariant(variant);
  const chain = { ...measured.chain, boundingSphere: { center: [...figureSphere.center], radius: figureSphere.radius },
    levels: measured.chain.levels.map((level, index) => ({ ...level, variant: index ? levelsVariant : variant })) };
  return { ...built, chain, silhouette: { recipe: measured.observations.recipe } };
}

/** The descriptor fields a piece's variant gains: its chain and each level's measured simplification. */
export function pieceLodFields(piece: MeasuredPiece): Json {
  return {
    lodChain: piece.chain,
    lods: piece.levels.map(({ level, triangles, errorM, borders }) => ({ level, variant: piece.chain.levels[1]!.variant, scene: level, triangles, errorM: +errorM.toFixed(5), borders })),
  };
}

export const HUMANOID_LOD_POLICY = { ...KIT_LOD_POLICY, levels: HUMANOID_LOD_RULE } as const;

/**
 * Each generic body's bounding sphere at rest (its rest bounds' centre and half diagonal, metres), which every piece
 * fitted to it declares. The body release build checks its body still has it (addBodyLevels).
 */
export const HUMANOID_FIGURE_SPHERES = {
  male: { center: [0, 0.9003, -0.0177], radius: 1.3087 },
  female: { center: [0, 0.8378, -0.0116], radius: 1.1743 },
} as const satisfies Record<string, { center: readonly number[]; radius: number }>;

/** The figure a body download key belongs to (`humanoid.body.male` -> male). */
const bodyFigure = (key: string) => {
  const figure = key.split(".").pop()!;
  if (!Object.hasOwn(HUMANOID_FIGURE_SPHERES, figure)) throw new Error(`no figure sphere for '${key}'`);
  return figure as keyof typeof HUMANOID_FIGURE_SPHERES;
};
export const BODY_LODS_SCHEMA = "humanoid-body-lods-v1";
/** The body release's file of chains: `<release>.lods.json`. */
export const bodyLodsFile = (release: string) => `${release}.lods.json`;

/**
 * Levels for a generic body's per-entry downloads in `dir` (scripts/pack-downloads.ts wrote them): for each variant of
 * `key` (`<key>.<variant>.gltf` and its meshopt-compressed .bin), `<key>.<variant>.lods.gltf` reading that same .bin
 * for its vertex data and `<key>.<variant>.lods.bin` for its indices, and `<release>.lods.json` with every variant's
 * measured chain and its triangles per body region and level. LOD0's files are only read.
 */
export async function addBodyLevels({ dir, key, release, workspace, log = () => {} }: {
  dir: string; key: string; release: string; workspace: string; log?: (line: string) => void;
}) {
  await simplifierReady();
  const figure = bodyFigure(key), sphere = HUMANOID_FIGURE_SPHERES[figure];
  const io = humanoidIo();
  const variants = (await readdir(dir)).flatMap((name) => {
    const match = name.startsWith(`${key}.`) && name.endsWith(".gltf") ? name.slice(key.length + 1, -".gltf".length) : undefined;
    return match && !match.endsWith(`.${HUMANOID_LOD_SUFFIX}`) && !match.startsWith("clips") ? [match] : [];
  }).sort();
  if (!variants.includes("default")) throw new Error(`${dir} has no ${key}.default.gltf`);
  const sockets = JSON.parse(await readFile(path.join(dir, `${key}.default.humanoid-sockets.json`), "utf8")) as { sockets: { joint: string }[] };
  const socketJoints = [...new Set(sockets.sockets.map(({ joint }) => joint))].sort();
  const out: Json = { schema: BODY_LODS_SCHEMA, key, lodPolicy: HUMANOID_LOD_POLICY, variants: {} };
  for (const variant of variants) {
    const file = path.join(dir, `${key}.${variant}.gltf`);
    const document = await io.read(file);
    const bounds = restBounds(document);
    const measuredSphere = Math.hypot(...[0, 1, 2].map((k) => bounds.max[k]! - bounds.min[k]!)) / 2;
    if (Math.abs(measuredSphere - sphere.radius) > 0.01) throw new Error(`${key}.${variant}: its rest sphere (${measuredSphere.toFixed(4)} m) is not HUMANOID_FIGURE_SPHERES.${figure} (${sphere.radius} m); update it`);
    log(`${key}.${variant}: index-only levels over LOD0 (scripts/humanoid-lods.ts)`);
    const built = humanoidPieceLevels(document);
    const piece = await measureHumanoidPiece(document, built, { variant, figureSphere: sphere, sockets: socketJoints, workspace: path.join(workspace, `${key}.${variant}`), assetId: `${key}.${variant}` });
    const levelsName = `${key}.${humanoidLevelsVariant(variant)}`;
    const lod0Json = JSON.parse(await readFile(file, "utf8")) as Json;
    const levels = indexOnlyLevelsGltf(lod0Json, built.levels, { uri: `${levelsName}.bin` });
    await writeFile(path.join(dir, `${levelsName}.bin`), levels.bin);
    await writeFile(path.join(dir, `${levelsName}.gltf`), `${JSON.stringify(levels.json)}\n`);
    out.variants[variant] = { levels: `${levelsName}.gltf`, ...pieceLodFields(piece), regions: built.meshTriangles };
    log(`${key}.${variant}: ${[built.lod0, ...built.levels.map((level) => level.triangles)].join(" / ")} triangles`);
  }
  await writeFile(path.join(dir, bodyLodsFile(release)), `${JSON.stringify(out, null, 2)}\n`);
  return out;
}


/**
 * One garment variant's levels (the shipped LOD0 GLB and its document): the measured chain over its figure's sphere
 * and the levels GLB, LOD0's JSON and buffer with the level index views after it, which the bundle exports as the
 * `<figure>.lods` entry sharing LOD0's vertex resource (asset-bundle-gltf.ts `levelsOf`).
 */
export async function garmentLevels(lod0Glb: Uint8Array, document: Document, { figure, assetId, workspace }: {
  figure: keyof typeof HUMANOID_FIGURE_SPHERES; assetId: string; workspace: string;
}) {
  await simplifierReady();
  const built = humanoidPieceLevels(document);
  const piece = await measureHumanoidPiece(document, built, { variant: figure, figureSphere: HUMANOID_FIGURE_SPHERES[figure], sockets: [], workspace, assetId });
  return { piece, glb: indexOnlyLevelsGlb(lod0Glb, built.levels) };
}

/** Example outfits of review/humanoid-clothing/examples.json reported and reviewed as dressed figures (#995). */
export const LOD_REPORT_COMPOSITIONS = [
  { id: "ranger", label: "Ranger", figure: "male" },
  { id: "class.warden", label: "Warden in plate", figure: "male" },
  { id: "resident.farmer", label: "Townsperson (Greyhaven's farmer)", figure: "male" },
] as const;
