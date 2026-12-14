// TreeGen (#1104, docs/treegen.md): the Geometry Nodes tree library builds headless, its committed interface manifest
// (the node templates Procgen Studio reads) matches the groups, every species graph grows the same tree from the same
// seed and another from another seed, and a tree exported for a Studio step keeps its shoots as GPU instances and its
// colour as COLOR_0.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(fileURLToPath(new URL("../../..", import.meta.url)));

const SCRIPT = String.raw`
import json, struct, sys
root, tmp = sys.argv[sys.argv.index("--") + 1:][:2]
sys.path.insert(0, f"{root}/adapters/blender/treegen")
import bpy, build, graph
build.build()
with open(f"{root}/adapters/blender/treegen/library.json") as f:
    out = {"manifest": graph.manifest() == json.load(f), "species": {}}
coll = build.collection("TreeGen Test")

def stats(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    gs = ob.evaluated_get(dg).evaluated_geometry()
    shoots = sum(1 for i in dg.object_instances if i.is_instance and i.parent and i.parent.original == ob)
    return {"verts": len(gs.mesh.vertices), "shoots": shoots, "size": [round(x, 3) for x in ob.dimensions]}

for p in graph.species_files(build.SPECIES_DIR):
    g = graph.load(p)
    name = g["name"]
    first = stats(build.tree(name, 1, (0, 0, 0), coll))
    again = stats(build.tree(name, 1, (0, 0, 0), coll))
    other = stats(build.tree(name, 2, (0, 0, 0), coll))
    out["species"][name] = {"height": g["nodes"]["trunk"]["inputs"]["Height"], "first": first, "again": again,
                            "other": other}
    for o in list(coll.objects):
        bpy.data.objects.remove(o, do_unlink=True)

glb = f"{tmp}/birch.glb"
build.export_glb(build.tree("Birch", 1, (0, 0, 0), coll), glb)
data = open(glb, "rb").read()
doc = json.loads(data[20:20 + struct.unpack("<I", data[12:16])[0]])
out["glb"] = {"extensions": doc.get("extensionsUsed", []),
              "colors": [("COLOR_0" in p["attributes"]) for m in doc["meshes"] for p in m["primitives"]],
              "instanced": sum(1 for n in doc["nodes"] if "EXT_mesh_gpu_instancing" in n.get("extensions", {}))}
print("RESULT " + json.dumps(out))
`;

test("TreeGen grows every species from its seed and exports Studio-ready GLB", {
  skip: !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set", timeout: 900000,
}, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "treegen-"));
  try {
    const script = path.join(dir, "check.py");
    await writeFile(script, SCRIPT);
    const run = spawnSync(process.env.ASSET_TOOLING_BLENDER!, ["-b", "--factory-startup", "--python-exit-code", "1", "-P", script, "--", ROOT, dir], { encoding: "utf8", maxBuffer: 1 << 26 });
    const line = run.stdout.split("\n").find((l) => l.startsWith("RESULT "));
    assert.ok(line, `${run.stdout.slice(-2000)}\n${run.stderr.slice(-2000)}`);
    const out = JSON.parse(line.slice(7));
    assert.equal(out.manifest, true, "library.json matches the groups; rebuild it with blender -b -P adapters/blender/treegen/build.py -- --manifest adapters/blender/treegen/library.json");
    assert.deepEqual(Object.keys(out.species).sort(), ["Beech", "Birch", "Oak", "Scots Pine", "Spruce"]);
    for (const [name, s] of Object.entries<any>(out.species)) {
      assert.deepEqual(s.again, s.first, `${name}: the same seed grows the same tree`);
      assert.notDeepEqual(s.other, s.first, `${name}: another seed grows another tree`);
      assert.ok(s.first.verts > 1000 && s.first.shoots > 1000, `${name}: bark and foliage: ${JSON.stringify(s.first)}`);
      const height = s.first.size[2];
      assert.ok(height > 0.75 * s.height && height < 1.4 * s.height, `${name}: ${height} m tall for a ${s.height} m trunk`);
    }
    assert.ok(out.glb.extensions.includes("EXT_mesh_gpu_instancing"), `GLB extensions: ${out.glb.extensions}`);
    assert.ok(out.glb.instanced > 0, "the shoots stay GPU instances");
    assert.ok(out.glb.colors.length >= 3 && out.glb.colors.every(Boolean), `every primitive carries COLOR_0: ${out.glb.colors}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
