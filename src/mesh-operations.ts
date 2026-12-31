// Mesh operations as steps beside the Geometry Nodes groups (Decision 5.1.i1123, docs/geometry-nodes.md#mesh-operations):
// Geometry Nodes make the geometry, these operations reduce it and bake its surface, and both pass the same GLB and
// sidecar. They are listed by listGeometryOperations and run by runGeometryNodeGroup, so a caller chains
// group -> simplify -> bake without knowing which is which. adapters/blender/mesh_operations.py runs each from its own module
// in mesh_operations/, on the high-to-low module's `simplify` and `bake_level` (docs/high-to-low.md#the-module). A surface a GLB cannot hold is
// rebuilt inside its operation from what the mesh does carry and catalogued scans, declared by digest.
import { readFile } from "node:fs/promises";
import { canonicalJson } from "./canonical.js";
import type { GeometryNodeGroup, GeometryNodeSocket } from "./geometry-nodes.js";
import { sha256Bytes } from "./hash.js";
import { checkLodChain, LOD_LEVEL_SHARES, LOD_SILHOUETTE, LOD_TIERS, lodChain, silhouettePixels, withSilhouettes } from "./kit-lod-policy.js";

export const MESH_OPERATIONS_FAMILY = "mesh_operations";
export const MESH_OPERATIONS_SCRIPT_PATH = "adapters/blender/mesh_operations.py";
/** The Blender modules an operation loads beside its own, by the input name it reads them under. Those in shared/ are parts
 * that several operations share. */
const MODULES = {
  highToLow: "adapters/blender/high_to_low.py", lodBake: "adapters/blender/lod_bake.py", outcrop: "adapters/blender/cliff_outcrop.py",
  natureLod: "adapters/blender/nature_lod.py", silhouette: "adapters/blender/lod_silhouette.py", stoneGrade: "adapters/blender/stone_grade.py",
  looseParts: "adapters/blender/mesh_operations/shared/loose_parts.py", mapBake: "adapters/blender/mesh_operations/shared/map_bake.py",
  shaderMaterials: "adapters/blender/mesh_operations/shared/shader_materials.py",
  packedImages: "adapters/blender/mesh_operations/shared/packed_images.py", atlasMeshes: "adapters/blender/mesh_operations/shared/atlas_meshes.py",
} as const;
type Module = keyof typeof MODULES;
/** Catalogued CC0 scans of cliff_outcrop.py's `sculpt_material`, by the input name it reads them under. */
export const ROCK_SURFACE_SCANS = {
  rockColour: "poly-haven.rock-face-03-diff-2k-jpg", rockHeight: "poly-haven.rock-face-03-disp-2k-jpg",
  grassColour: "poly-haven.forrest-ground-01-diff-2k-jpg", gravelColour: "poly-haven.rocks-ground-02-diff-2k-jpg",
  mossColour: "poly-haven.mossy-rock-diff-2k-jpg",
} as const;

const socket = (name: string, description: string, rest: Partial<GeometryNodeSocket>): GeometryNodeSocket => ({
  name, identifier: name, type: "GEOMETRY", geometryKind: null, description, default: null, min: null, max: null,
  subtype: null, supported: true, ...rest,
});
const mesh = (name: string, description: string) => socket(name, description, { geometryKind: "mesh" });
const integer = (name: string, value: number, min: number, max: number, description: string) =>
  socket(name, description, { type: "INT", default: value, min, max });
const decimal = (name: string, value: number, min: number, max: number, description: string) =>
  socket(name, description, { type: "FLOAT", default: value, min, max });
const toggle = (name: string, value: boolean, description: string) => socket(name, description, { type: "BOOLEAN", default: value });

const bakeSettings = (samples: number, margin: number, occlusion: boolean, occlusionNote = "") => [
  integer("Texture Size", 1024, 16, 2048, "Width and height of every map in pixels, a power of two."),
  integer("Samples", samples, 1, 64, "Cycles samples per pixel."),
  integer("Margin", margin, 1, 16, "Pixels between UV islands."),
  toggle("Occlusion", occlusion, `Bake the detailed mesh's ambient occlusion.${occlusionNote}`),
];

export const CHECK_LEVELS = "Check Levels";
const LEVELS = ["Level 1", "Level 2", "Level 3"] as const;
/** Pack Atlas's meshes. A group interface has no lists; the largest rock kits so far have eight to eleven pieces. */
const ATLAS_MESHES = Array.from({ length: 12 }, (_, index) => `Mesh ${index + 1}`);

/** The kinds of Dress Leaves, in the order of its Leaf setting and of leaf-pictures.json (scripts/leaf-pictures.py). */
export const LEAF_PICTURES = ["hornbeam-sprig", "oak-sprig", "ivy-leaf"] as const;
const LEAF_PICTURE_FILES = "adapters/blender/mesh_operations/leaf_pictures/";

/** `operation` is the Python module with its code. `optional` names the geometry inputs a run may leave unconnected; every
 * other one is needed. */
export type MeshOperationDefinition = {
  name: string; description: string; operation: string; inputs: GeometryNodeSocket[]; outputs: GeometryNodeSocket[];
  modules: Module[]; scans?: Record<string, string>; optional?: string[];
  /** Files of its own beside its module, by the input name it reads them under. */
  files?: Record<string, string>;
  /** The inputs whose mesh lives on whole in the output, which is then the piece to look at and to deliver. */
  carries?: string[];
};
export const MESH_OPERATIONS: readonly MeshOperationDefinition[] = [
  {
    name: "Simplify Mesh",
    operation: "adapters/blender/mesh_operations/simplify_mesh.py",
    description: "Collapse a mesh to a triangle budget, keeping its outline, materials and attributes. Fails when the budget cannot be met.",
    inputs: [
      mesh("Mesh", "The detailed mesh to reduce."),
      integer("Triangles", 2000, 16, 200000, "Triangles the result may have, met within 3 %."),
      integer("Part Triangles", 0, 0, 1000, "Triangles each loose part but the largest keeps, such as the stones round a rock's foot. 0 collapses all parts alike."),
    ],
    outputs: [mesh("Mesh", "The reduced mesh, smooth-shaded.")],
    modules: ["highToLow", "looseParts"],
  },
  {
    name: "Bake Maps",
    operation: "adapters/blender/mesh_operations/bake_maps.py",
    description: "Bake a detailed mesh onto its reduced one: an object-space normal map, base colour and occlusion, roughness and metallic on fresh UVs. The result has one material.",
    inputs: [
      mesh("Detailed", "The mesh whose surface is kept as maps."),
      mesh("Mesh", "The reduced mesh that takes the maps, in the same place."),
      ...bakeSettings(4, 4, true),
    ],
    outputs: [mesh("Mesh", "The reduced mesh with its baked maps.")],
    modules: ["lodBake", "mapBake", "packedImages", "shaderMaterials"],
  },
  {
    name: "Bake Rock Surface",
    operation: "adapters/blender/mesh_operations/bake_rock_surface.py",
    description: "Paint a rock from its Mask colour and CC0 scans, and bake it onto the reduced mesh: rock, with gravel (red), grass (green) and moss (blue) blended in and cavities darkened (alpha). Maps as Bake Maps writes them.",
    inputs: [
      mesh("Detailed", "The sculpted rock in metres, with a point colour named Mask."),
      mesh("Mesh", "The reduced rock that takes the maps, in the same place."),
      ...bakeSettings(4, 4, false, " The Mask's alpha already darkens cavities."),
      decimal("Reach", 0.5, 0.01, 5, "Metres a ray starts outside the reduced rock, and the depth it may travel below it. More than any layer or stone stands proud."),
      decimal("Border", 0, 0, 0.2, "The share of the maps kept empty along every edge, so a kit can place them side by side in an atlas."),
      toggle("Tangent Space", false, "Write the normal map in tangent space, for renderers and kits that take no object-space map."),
    ],
    outputs: [mesh("Mesh", "The reduced rock with its baked maps.")],
    modules: ["lodBake", "outcrop", "mapBake", "packedImages"], scans: ROCK_SURFACE_SCANS,
  },
  {
    name: "Levels of Detail",
    operation: "adapters/blender/mesh_operations/levels_of_detail.py",
    description: "Make three coarser levels of a game mesh for greater distances. They keep its UVs, so all four share one set of baked maps.",
    inputs: [
      mesh("Mesh", "The finished game mesh, baked or not."),
      ...LEVELS.map((name, index) => decimal(name, [0.48, 0.235, 0.115][index]!, 0.01, 1, `The share of the mesh's triangles level ${index + 1} keeps.`)),
      integer("Part Triangles", 4, 0, 1000, "The fewest triangles each loose part but the largest keeps, which takes the rest. 4 keep a stone solid. 0 collapses all parts alike."),
    ],
    outputs: LEVELS.map((name, index) => mesh(name, `The mesh for ${["the middle distance", "far away", "the horizon"][index]}.`)),
    modules: ["natureLod", "looseParts"],
  },
  {
    name: CHECK_LEVELS,
    operation: "adapters/blender/mesh_operations/check_levels.py",
    description: "Hold a mesh and its three levels against the kit policy: triangle shares, and outlines measured where each level takes over. Fails naming the level that breaks it.",
    inputs: [
      mesh("Mesh", "The game mesh."),
      ...LEVELS.map((name) => mesh(name, `${name} of the mesh, in the same place.`)),
      integer("Triangles", 2000, 16, 200000, "The most triangles the game mesh may have."),
      ...["Mesh", "Level 1", "Level 2"].map((name, index) => decimal(`${name} Ends`, [60, 180, 300][index]!, 1, 10000, `Metres at which ${index ? name : "the mesh"} gives way to the next level.`)),
    ],
    outputs: [mesh("Levels", "The mesh and its levels side by side.")],
    modules: ["silhouette"],
  },
  {
    name: "Collision Mesh",
    operation: "adapters/blender/mesh_operations/collision_mesh.py",
    description: "A closed low mesh round a rock for gameplay. Its loose stones and soft foot stay out, so a character walks onto them.",
    inputs: [
      mesh("Mesh", "The sculpted rock, before Simplify Mesh."),
      decimal("Lean X", 0, -5, 5, "The Lean X the rock was made with."),
      decimal("Lean Y", 0, -5, 5, "The Lean Y the rock was made with."),
      decimal("Bury", 0.4, 0.05, 3, "Metres the hull reaches below the ground."),
    ],
    outputs: [mesh("Mesh", "The hull, wound outward.")],
    modules: ["outcrop", "looseParts"],
  },
  {
    name: "Pack Atlas",
    operation: "adapters/blender/mesh_operations/pack_atlas.py",
    description: "Put the baked maps of several meshes side by side on one atlas, so that all of them draw with one material. The meshes keep their shape; their UVs move onto their part of the atlas. Meshes with the same maps, such as levels of detail, share one part.",
    inputs: [
      ...ATLAS_MESHES.map((name, index) => mesh(name, index ? "Another baked mesh, or nothing." : "A baked mesh: base colour, normal and metallic-roughness map.")),
      integer("Atlas Size", 2048, 16, 4096, "Width and height of the atlas in pixels, a power of two."),
      integer("Margin", 2, 0, 64, "Pixels every mesh's UVs must stay clear of its maps' edges, so that neighbours don't bleed into it. The operation checks this; Bake Rock Surface's Border makes the room."),
    ],
    outputs: ATLAS_MESHES.map((name) => mesh(name, `${name} on the atlas, empty when nothing is connected.`)),
    modules: ["atlasMeshes", "packedImages"], optional: ATLAS_MESHES.slice(1),
  },
  {
    name: "Grade Stone",
    operation: "adapters/blender/mesh_operations/grade_stone.py",
    description: "Put Greyhaven's stone grade on the base colour maps of baked meshes, as the rock kits grade their atlas: colour speckle softened, colour drawn towards one warm grey, lightness kept. Meshes with the same map, such as those on one atlas, keep sharing it. Use it after Pack Atlas.",
    inputs: ATLAS_MESHES.map((name, index) => mesh(name, index ? "Another baked mesh, or nothing." : "A baked mesh with a base colour map.")),
    outputs: ATLAS_MESHES.map((name) => mesh(name, `${name} with its colour graded, empty when nothing is connected.`)),
    modules: ["stoneGrade", "atlasMeshes"], optional: ATLAS_MESHES.slice(1),
  },
  {
    name: "Dress Leaves",
    operation: "adapters/blender/mesh_operations/dress_leaves.py",
    description: "Put a picture of real leaves on every card of a plant's leaves, cut out and seen from both sides: a sprig for a tree, a leaf for ivy. Each card gets one of four pictures. Stalks keep their material.",
    inputs: [
      mesh("Mesh", "A plant's loose leaves with their UVs: Tree's Leaves, or Ivy Leaves with Cards."),
      integer("Leaf", 0, 0, LEAF_PICTURES.length - 1, "0 is a sprig of hornbeam, 1 a sprig of oak, 2 a leaf of ivy."),
      integer("Seed", 0, 0, 1000000, "Which of the four pictures each card gets."),
      toggle("Fit Cards", true, "Make every card as wide for its length as its picture is. Without it a leaf is squeezed into the card it gets."),
    ],
    outputs: [mesh("Mesh", "The leaves with their pictures.")],
    modules: [], carries: ["Mesh"],
    files: {
      pictures: `${LEAF_PICTURE_FILES}leaf-pictures.json`,
      ...Object.fromEntries(LEAF_PICTURES.flatMap((name) => [[`${name}-colour`, `${LEAF_PICTURE_FILES}${name}.png`], [`${name}-normal`, `${LEAF_PICTURE_FILES}${name}-normal.png`]])),
    },
  },
  {
    name: "Join Plant",
    operation: "adapters/blender/mesh_operations/join_plant.py",
    description: "Put a plant's wood and its leaves into one mesh, so that it is placed, scattered and drawn as one piece. Both keep their materials.",
    inputs: [
      mesh("Wood", "The wood: Tree's Mesh, or Climbing Stems' Mesh."),
      mesh("Leaves", "The leaves: Tree's Leaves or Ivy Leaves, dressed or not."),
    ],
    outputs: [mesh("Mesh", "The whole plant, with the wood's slots first.")],
    modules: [], carries: ["Wood", "Leaves"],
  },
];

/**
 * The meshes of a run that live on whole in a later step's output (`carries`): a tree's plain leaves once they are dressed,
 * its wood and leaves once they are joined. Given every node with its group and the GLB paths it took, by input, and
 * returned as those paths. A mesh that another step takes for something else, such as a scatter, is not among them.
 */
export function carriedMeshes(nodes: Iterable<{ group?: string; request?: { geometry?: Record<string, { glb: string } | null> } }>): Set<string> {
  const carries = new Map(MESH_OPERATIONS.map(({ name, carries: inputs = [] }) => [name, inputs]));
  const carried = new Set<string>(), used = new Set<string>();
  for (const { group = "", request } of nodes) {
    for (const [input, given] of Object.entries(request?.geometry ?? {})) {
      if (given) (carries.get(group)?.includes(input) ? carried : used).add(given.glb);
    }
  }
  return new Set([...carried].filter((path) => !used.has(path)));
}

/** Triangles and world bounds of a GLB. */
async function measure(glb: Uint8Array) {
  const { getBounds, NodeIO } = await import("@gltf-transform/core");
  const root = (await new NodeIO().readBinary(glb)).getRoot(), bounds = getBounds(root.listScenes()[0]!);
  const triangles = root.listMeshes().flatMap((made) => made.listPrimitives()).reduce((sum, primitive) => sum + (primitive.getIndices() ?? primitive.getAttribute("POSITION")!).getCount() / 3, 0);
  return { triangles, bounds };
}

/** Check Levels' share of the kit LOD policy (src/kit-lod-policy.ts), which stays in one place: the pixel size Blender
 * measures each silhouette at, and the verdict on what it measured. */
export async function levelsCheck(values: Record<string, unknown>, glbs: Record<string, Uint8Array>) {
  const [lod0, ...rest] = await Promise.all(["Mesh", ...LEVELS].map((socket) => measure(glbs[socket]!)));
  const distance = (name: string) => values[`${name} Ends`] as number;
  const chain = lodChain({
    bounds: lod0!.bounds, coverage: "solid",
    levels: [
      { level: "lod0", variant: "default", triangles: lod0!.triangles, distance: distance("Mesh") },
      { level: "lod1", variant: "lod1", triangles: rest[0]!.triangles, distance: distance("Level 1") },
      { level: "lod2", variant: "lod2", triangles: rest[1]!.triangles, distance: distance("Level 2") },
      { level: "lod3", variant: "lod3", triangles: rest[2]!.triangles, distance: null },
    ],
  });
  const problems = lod0!.triangles > (values.Triangles as number) ? [`the mesh has ${lod0!.triangles} triangles, more than ${values.Triangles}`] : [];
  return {
    arguments: { schemaVersion: 1, levels: LEVELS.map((_name, index) => ({ input: `level${index + 1}`, pixels: silhouettePixels(chain, index + 1) })), views: LOD_SILHOUETTE.views, samples: 16 },
    verify(observed: { levels: Array<{ iou: number; pixels: number }> }) {
      const failed = [...problems, ...checkLodChain(withSilhouettes(chain, observed.levels), { impostor: "forbidden" })];
      if (failed.length) throw new Error(`${CHECK_LEVELS}: ${failed.join("; ")}`);
    },
  };
}

type File = { path: string; bytes: Uint8Array; sha256: string };
const packaged = async (relative: string) => new Uint8Array(await readFile(new URL(`../${relative}`, import.meta.url)));
const catalogFile = async (name: string) => JSON.parse(await readFile(new URL(`../catalog/${name}.json`, import.meta.url), "utf8"));
/** The SHA-256 the catalog declares for a source. */
async function cataloguedDigests(): Promise<(id: string) => string> {
  const { sources } = await catalogFile("sources") as { sources: Array<{ id: string; source: { sha256?: string } }> };
  return (id) => {
    const digest = sources.find((source) => source.id === id)?.source.sha256;
    if (!digest) throw new Error(`the catalog declares no digest for '${id}'`);
    return digest;
  };
}

/** An operation's scans as job files, read from the canonical storage and checked against the catalog. */
export async function meshOperationScans(scans: Readonly<Record<string, string>>): Promise<Record<string, File>> {
  if (Object.keys(scans).length === 0) return {};
  const [digest, { entries }] = await Promise.all([cataloguedDigests(), catalogFile("storage") as Promise<{ entries: Array<{ sourceId: string; path: string }> }>]);
  return Object.fromEntries(await Promise.all(Object.entries(scans).map(async ([name, id]) => {
    const stored = entries.find((entry) => entry.sourceId === id);
    if (!stored) throw new Error(`the catalog stores no file for '${id}'`);
    const bytes = new Uint8Array(await readFile(new URL(`../${stored.path}`, import.meta.url))), sha256 = sha256Bytes(bytes);
    if (sha256 !== digest(id)) throw new Error(`${stored.path} is not the catalogued scan; fetch it with: git lfs pull --include="${stored.path}"`);
    return [name, { path: `${name}.jpg`, bytes, sha256 }] as const;
  })));
}

/** The operations in the listing's shape, with the files that run each. An operation's digest covers its own interface and
 * code, the runner, the modules it loads and its scans as catalogued, so adding or editing one operation leaves the cached
 * results of the others valid (asset-tooling#1280), and listing needs no scan on disk. */
export async function meshOperations(definitions = MESH_OPERATIONS, read: (relative: string) => Promise<Uint8Array> = packaged) {
  const file = async (relative: string): Promise<File> => {
    const bytes = await read(relative);
    return { path: relative.slice("adapters/blender/".length), bytes, sha256: sha256Bytes(bytes) };
  };
  const [digest, script, ...loaded] = await Promise.all([cataloguedDigests(), file(MESH_OPERATIONS_SCRIPT_PATH), ...Object.values(MODULES).map(file)]);
  const sources = Object.fromEntries(Object.keys(MODULES).map((name, index) => [name, loaded[index]!])) as Record<Module, File>;
  const operations = await Promise.all(definitions.map(async ({ name, description, operation, inputs, outputs, modules: names, scans = {}, optional = [], files = {} }) => {
    const own = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([input, relative]) => [input, await file(relative)] as const)));
    const modules: Record<string, File> = { operation: await file(operation), ...Object.fromEntries(names.map((module) => [module, sources[module]])), ...own };
    const group: GeometryNodeGroup = {
      name, description, inputs, outputs, role: "group", family: MESH_OPERATIONS_FAMILY,
      supported: true, diagnostics: [],
      digest: sha256Bytes(canonicalJson({
        name, inputs: inputs.map((input) => ({ ...input })), outputs: outputs.map((output) => ({ ...output })), script: script.sha256,
        modules: Object.fromEntries(Object.entries(modules).map(([module, source]) => [module, source.sha256])),
        ...(name === CHECK_LEVELS ? { policy: { shares: LOD_LEVEL_SHARES, silhouette: LOD_SILHOUETTE, tiers: LOD_TIERS } } : {}),
        ...(Object.keys(scans).length ? { scans: Object.fromEntries(Object.entries(scans).map(([scan, id]) => [scan, digest(id)])) } : {}),
      })),
    };
    return { group, modules, scans, optional };
  }));
  return { script, operations, groups: operations.map(({ group }) => group) };
}
