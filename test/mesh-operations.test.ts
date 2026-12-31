// What a mesh operation's digest covers (asset-tooling#1280, docs/geometry-nodes.md#mesh-operations), without Blender. A
// graph saves the digest of every operation node and the cache is keyed by it, so a change may move only the operations
// it touches. The Blender runs are test/blender/recipes/mesh-operations.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { carriedMeshes, MESH_OPERATIONS, MESH_OPERATIONS_SCRIPT_PATH, meshOperations } from "../src/mesh-operations.ts";

const packaged = async (relative: string) => new Uint8Array(await readFile(new URL(`../${relative}`, import.meta.url)));
const digests = async (...listed: Parameters<typeof meshOperations>) =>
  Object.fromEntries((await meshOperations(...listed)).groups.map((group) => [group.name, group.digest]));
/** The operations whose digest moves when the file at `edited` gains a line. */
async function movedBy(edited: string) {
  const [before, after] = await Promise.all([digests(), digests(MESH_OPERATIONS, async (relative) => {
    const bytes = await packaged(relative);
    return relative === edited ? new Uint8Array([...bytes, 10]) : bytes;
  })]);
  return Object.keys(before).filter((name) => before[name] !== after[name]);
}
const ALL = MESH_OPERATIONS.map(({ name }) => name);

test("adding an operation leaves the digests of the others as they were", async () => {
  const added = "adapters/blender/mesh_operations/added.py", before = await digests();
  const after = await digests(
    [{ ...MESH_OPERATIONS[0]!, name: "Added", operation: added }, ...MESH_OPERATIONS],
    async (relative) => relative === added ? new TextEncoder().encode("def run(inputs, values, meshes): ...\n") : packaged(relative),
  );
  const { Added: digest, ...others } = after;
  assert.match(digest!, /^[0-9a-f]{64}$/);
  assert.deepEqual(others, before);
});

test("editing one operation's code moves its digest alone", async () => {
  for (const { name, operation } of MESH_OPERATIONS) {
    assert.deepEqual(await movedBy(operation), [name], operation);
  }
});

test("editing a module moves the operations that load it, and editing the runner moves all", async () => {
  const expected: Record<string, string[]> = {
    "high_to_low.py": ["Simplify Mesh"],
    "lod_bake.py": ["Bake Maps", "Bake Rock Surface"],
    "cliff_outcrop.py": ["Bake Rock Surface", "Collision Mesh"],
    "nature_lod.py": ["Levels of Detail"],
    "lod_silhouette.py": ["Check Levels"],
    "stone_grade.py": ["Grade Stone"],
    "mesh_operations/shared/loose_parts.py": ["Simplify Mesh", "Levels of Detail", "Collision Mesh"],
    "mesh_operations/shared/map_bake.py": ["Bake Maps", "Bake Rock Surface"],
    "mesh_operations/shared/packed_images.py": ["Bake Maps", "Bake Rock Surface", "Pack Atlas"],
    "mesh_operations/shared/shader_materials.py": ["Bake Maps"],
    "mesh_operations/shared/atlas_meshes.py": ["Pack Atlas", "Grade Stone"],
  };
  for (const [module, names] of Object.entries(expected)) {
    assert.deepEqual(await movedBy(`adapters/blender/${module}`), names, module);
  }
  assert.deepEqual(await movedBy(MESH_OPERATIONS_SCRIPT_PATH), ALL);
});

test("a mesh that lives on whole in a later step is no piece of its own, unless something else takes it too", () => {
  const node = (group: string, geometry: Record<string, string>) => ({ group, request: { geometry: Object.fromEntries(Object.entries(geometry).map(([input, glb]) => [input, { glb }])) } });
  const dressed = node("Dress Leaves", { Mesh: "leaves.glb" }), joined = node("Join Plant", { Wood: "wood.glb", Leaves: "dressed.glb" });
  assert.deepEqual([...carriedMeshes([node("Tree", {}), dressed, joined])].sort(), ["dressed.glb", "leaves.glb", "wood.glb"]);
  // A scatter places the bare wood as well, so the wood is still a piece.
  assert.deepEqual([...carriedMeshes([dressed, joined, node("Scatter on Surface", { Instance: "wood.glb" })])].sort(), ["dressed.glb", "leaves.glb"]);
  // A bake makes another mesh of what it takes, and a starter file has no request.
  assert.deepEqual([...carriedMeshes([node("Bake Maps", { Detailed: "rock.glb", Mesh: "low.glb" }), {}])], []);
});
