// Mesh operations as steps beside the Geometry Nodes groups (Decision 5.1.i1123, docs/geometry-nodes.md#mesh-operations):
// Geometry Nodes make the geometry, these operations reduce it and bake its surface, and both pass the same GLB and
// sidecar. They are listed by listGeometryOperations and run by runGeometryNodeGroup, so a caller chains
// group -> simplify -> bake without knowing which is which. adapters/blender/mesh_operations.py runs them on the
// high-to-low module's own `simplify` and `bake_level` (docs/high-to-low.md#the-module).
import { readFile } from "node:fs/promises";
import { canonicalJson } from "./canonical.js";
import type { GeometryNodeGroup, GeometryNodeSocket } from "./geometry-nodes.js";
import { sha256Bytes } from "./hash.js";

export const MESH_OPERATIONS_FAMILY = "mesh_operations";
export const MESH_OPERATIONS_SCRIPT_PATH = "adapters/blender/mesh_operations.py";
/** The Blender modules an operation loads, by the input name mesh_operations.py reads them under. */
const MODULES = { highToLow: "adapters/blender/high_to_low.py", lodBake: "adapters/blender/lod_bake.py" } as const;
type Module = keyof typeof MODULES;

const socket = (name: string, description: string, rest: Partial<GeometryNodeSocket>): GeometryNodeSocket => ({
  name, identifier: name, type: "GEOMETRY", geometryKind: null, description, default: null, min: null, max: null,
  subtype: null, supported: true, ...rest,
});
const mesh = (name: string, description: string) => socket(name, description, { geometryKind: "mesh" });
const integer = (name: string, value: number, min: number, max: number, description: string) =>
  socket(name, description, { type: "INT", default: value, min, max });
const toggle = (name: string, value: boolean, description: string) => socket(name, description, { type: "BOOLEAN", default: value });

const definitions: Array<{ name: string; description: string; inputs: GeometryNodeSocket[]; output: string; modules: Module[] }> = [
  {
    name: "Simplify Mesh",
    description: "Collapse a mesh to a triangle budget, keeping its outline, materials and attributes. Fails when the budget cannot be met.",
    inputs: [
      mesh("Mesh", "The detailed mesh to reduce."),
      integer("Triangles", 2000, 16, 200000, "Triangles the result may have, met within 3 %."),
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
      integer("Texture Size", 1024, 16, 2048, "Width and height of every map in pixels, a power of two."),
      integer("Samples", 4, 1, 64, "Cycles samples per pixel."),
      integer("Margin", 4, 1, 16, "Pixels between UV islands."),
      toggle("Occlusion", true, "Bake the detailed mesh's ambient occlusion."),
    ],
    output: "The reduced mesh with its baked maps.",
    modules: ["lodBake"],
  },
];

type File = { path: string; bytes: Uint8Array; sha256: string };
async function file(relative: string): Promise<File> {
  const bytes = new Uint8Array(await readFile(new URL(`../${relative}`, import.meta.url)));
  return { path: relative.slice(relative.lastIndexOf("/") + 1), bytes, sha256: sha256Bytes(bytes) };
}

/** The operations in the listing's shape, with the files that run each. An operation's digest covers its own interface,
 * the script and the modules it loads, so editing the bake leaves cached simplifications valid. */
export async function meshOperations() {
  const [script, ...modules] = await Promise.all([file(MESH_OPERATIONS_SCRIPT_PATH), ...Object.values(MODULES).map(file)]);
  const sources = Object.fromEntries(Object.keys(MODULES).map((name, index) => [name, modules[index]!])) as Record<Module, File>;
  const operations = definitions.map(({ name, description, inputs, output, modules: names }) => {
    const used = Object.fromEntries(names.map((module) => [module, sources[module]]));
    const group: GeometryNodeGroup = {
      name, description, inputs, outputs: [mesh("Mesh", output)], role: "group", family: MESH_OPERATIONS_FAMILY,
      supported: true, diagnostics: [],
      digest: sha256Bytes(canonicalJson({
        name, inputs: inputs.map((input) => ({ ...input })), script: script.sha256,
        modules: Object.fromEntries(Object.entries(used).map(([module, source]) => [module, source!.sha256])),
      })),
    };
    return { group, modules: used };
  });
  return { script, operations, groups: operations.map(({ group }) => group) };
}
