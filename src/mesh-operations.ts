// Mesh operations as steps beside the Geometry Nodes groups (Decision 5.1.i1123, docs/geometry-nodes.md#mesh-operations):
// Geometry Nodes make the geometry, these operations reduce it and bake its surface, and both pass the same GLB and
// sidecar. They are listed by listGeometryOperations and run by runGeometryNodeGroup, so a caller chains
// group -> simplify -> bake without knowing which is which. adapters/blender/mesh_operations.py runs them on the
// high-to-low module's own `simplify` and `bake_level` (docs/high-to-low.md#the-module). A surface a GLB cannot hold is
// rebuilt inside its operation from what the mesh does carry and catalogued scans, declared by digest.
import { readFile } from "node:fs/promises";
import { canonicalJson } from "./canonical.js";
import type { GeometryNodeGroup, GeometryNodeSocket } from "./geometry-nodes.js";
import { sha256Bytes } from "./hash.js";

export const MESH_OPERATIONS_FAMILY = "mesh_operations";
export const MESH_OPERATIONS_SCRIPT_PATH = "adapters/blender/mesh_operations.py";
/** The Blender modules an operation loads, by the input name mesh_operations.py reads them under. */
const MODULES = {
  highToLow: "adapters/blender/high_to_low.py", lodBake: "adapters/blender/lod_bake.py", outcrop: "adapters/blender/cliff_outcrop.py",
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
const toggle = (name: string, value: boolean, description: string) => socket(name, description, { type: "BOOLEAN", default: value });

const bakeSettings = (samples: number, margin: number, occlusion: boolean, occlusionNote = "") => [
  integer("Texture Size", 1024, 16, 2048, "Width and height of every map in pixels, a power of two."),
  integer("Samples", samples, 1, 64, "Cycles samples per pixel."),
  integer("Margin", margin, 1, 16, "Pixels between UV islands."),
  toggle("Occlusion", occlusion, `Bake the detailed mesh's ambient occlusion.${occlusionNote}`),
];

const definitions: Array<{ name: string; description: string; inputs: GeometryNodeSocket[]; output: string; modules: Module[]; scans?: Record<string, string> }> = [
  {
    name: "Simplify Mesh",
    description: "Collapse a mesh to a triangle budget, keeping its outline, materials and attributes. Fails when the budget cannot be met.",
    inputs: [
      mesh("Mesh", "The detailed mesh to reduce."),
      integer("Triangles", 2000, 16, 200000, "Triangles the result may have, met within 3 %."),
      integer("Part Triangles", 0, 0, 1000, "Triangles each loose part but the largest keeps, such as the stones round a rock's foot. 0 collapses all parts alike."),
    ],
    output: "The reduced mesh, smooth-shaded.",
    modules: ["highToLow"],
  },
  {
    name: "Bake Maps",
    description: "Bake a detailed mesh onto its reduced one: an object-space normal map, base colour and occlusion, roughness and metallic on fresh UVs. The result has one material.",
    inputs: [
      mesh("Detailed", "The mesh whose surface is kept as maps."),
      mesh("Mesh", "The reduced mesh that takes the maps, in the same place."),
      ...bakeSettings(4, 4, true),
    ],
    output: "The reduced mesh with its baked maps.",
    modules: ["lodBake"],
  },
  {
    name: "Bake Rock Surface",
    description: "Paint a rock from its Mask colour and CC0 scans, and bake it onto the reduced mesh: rock, with gravel (red), grass (green) and moss (blue) blended in and cavities darkened (alpha). Maps as Bake Maps writes them.",
    inputs: [
      mesh("Detailed", "The sculpted rock in metres, with a point colour named Mask."),
      mesh("Mesh", "The reduced rock that takes the maps, in the same place."),
      ...bakeSettings(4, 4, false, " The Mask's alpha already darkens cavities."),
      socket("Reach", "Metres a ray starts outside the reduced rock, and the depth it may travel below it. More than any layer or stone stands proud.", { type: "FLOAT", default: 0.5, min: 0.01, max: 5 }),
    ],
    output: "The reduced rock with its baked maps.",
    modules: ["lodBake", "outcrop"], scans: ROCK_SURFACE_SCANS,
  },
];

type File = { path: string; bytes: Uint8Array; sha256: string };
async function file(relative: string): Promise<File> {
  const bytes = new Uint8Array(await readFile(new URL(`../${relative}`, import.meta.url)));
  return { path: relative.slice(relative.lastIndexOf("/") + 1), bytes, sha256: sha256Bytes(bytes) };
}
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

/** The operations in the listing's shape, with the files that run each. An operation's digest covers its own interface,
 * the script, the modules it loads and its scans as catalogued, so editing the bake leaves cached simplifications valid
 * and listing needs no scan on disk. */
export async function meshOperations() {
  const [digest, script, ...modules] = await Promise.all([cataloguedDigests(), file(MESH_OPERATIONS_SCRIPT_PATH), ...Object.values(MODULES).map(file)]);
  const sources = Object.fromEntries(Object.keys(MODULES).map((name, index) => [name, modules[index]!])) as Record<Module, File>;
  const operations = definitions.map(({ name, description, inputs, output, modules: names, scans = {} }) => {
    const used = Object.fromEntries(names.map((module) => [module, sources[module]]));
    const group: GeometryNodeGroup = {
      name, description, inputs, outputs: [mesh("Mesh", output)], role: "group", family: MESH_OPERATIONS_FAMILY,
      supported: true, diagnostics: [],
      digest: sha256Bytes(canonicalJson({
        name, inputs: inputs.map((input) => ({ ...input })), script: script.sha256,
        modules: Object.fromEntries(Object.entries(used).map(([module, source]) => [module, source!.sha256])),
        ...(Object.keys(scans).length ? { scans: Object.fromEntries(Object.entries(scans).map(([scan, id]) => [scan, digest(id)])) } : {}),
      })),
    };
    return { group, modules: used, scans };
  });
  return { script, operations, groups: operations.map(({ group }) => group) };
}
