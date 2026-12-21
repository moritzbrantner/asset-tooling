// #1138: MTree (src/mtree.ts) as the tree kits drive it through adapters/blender/mtree_tree.py, checked before the kits
// rely on it: the pinned core loads in Blender's Python, its mesher gives one connected mesh with UVs and its branch
// hierarchy, the add-on's leaf distribution gives quads on the thin wood, the kept wood comes out closed and wound
// outwards, the wind follows the hierarchy, and the same seed gives the same bytes. Skips without a Blender or the
// archive (`bun scripts/install-mtree.ts`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MTREE_DEFAULT_PATH } from "../../../src/mtree.ts";

const ADAPTER = fileURLToPath(new URL("../../../adapters/blender/mtree_tree.py", import.meta.url));
const archive = process.env.ASSET_TOOLING_MTREE_ARCHIVE ?? MTREE_DEFAULT_PATH;
const blender = process.env.ASSET_TOOLING_BLENDER;

const SCRIPT = `
import hashlib, json, runpy, sys
import bmesh, bpy, numpy
from mathutils import Vector
adapter, archive = sys.argv[sys.argv.index("--") + 1:][:2]
mt = runpy.run_path(adapter)
loaded = mt["load"](archive)
spec = {"trunk": {"length": 10.3, "radius": 0.25, "endRadius": 0.01, "shape": 0.9, "up": 0.85, "randomness": 0.08, "resolution": 2},
        "branches": [{"length": (3.5, 0.3), "radius": 0.3, "angle": (100, 45), "start": 0.1, "end": 1.0, "density": 4, "gravity": 8,
                      "stiffness": 0.3, "up": 0.2, "flatness": 0.5, "resolution": 1.4, "shape": "Cylindrical"},
                     {"length": (0.7, 0.35), "radius": 0.5, "angle": (70, 55), "start": 0.2, "end": 0.95, "density": 4, "gravity": 10,
                      "flatness": 0.8, "phyllotaxis": 180, "resolution": 1.5}]}
def counts(data):
    bm = bmesh.new()
    bm.from_mesh(data)
    seen, components = set(), 0
    for v in bm.verts:
        if v.index in seen:
            continue
        components += 1
        stack = [v]
        while stack:
            x = stack.pop()
            if x.index not in seen:
                seen.add(x.index)
                stack += [e.other_vert(x) for e in x.link_edges]
    boundary = sum(1 for e in bm.edges if e.is_boundary)
    # One winding: every edge two faces share runs opposite ways in them.
    consistent = all(len(e.link_loops) != 2 or e.link_loops[0].vert is not e.link_loops[1].vert for e in bm.edges)
    # Outward: the trunk's faces between 1 m and 3 m face away from its axis.
    trunk = [f for f in bm.faces if 1.0 < f.calc_center_median().z < 3.0 and Vector(f.calc_center_median().xy).length < 0.35]
    outward = sum(1 for f in trunk if f.normal.dot(Vector((*f.calc_center_median().xy, 0)).normalized()) > 0) / max(1, len(trunk))
    bm.free()
    return components, boundary, consistent, outward
def digest(data):
    co = numpy.zeros(len(data.vertices) * 3, dtype=numpy.float32)
    data.vertices.foreach_get("co", co)
    return hashlib.sha256(co.tobytes()).hexdigest()
tree = mt["grow"](loaded[0], spec, 7)
full = mt["mesh"](loaded, tree, 8, 2, "full", 0.3)
again = mt["mesh"](loaded, mt["grow"](loaded[0], spec, 7), 8, 2, "again", 0.3)
uv = numpy.zeros(len(full.loops) * 2, dtype=numpy.float32)
full.uv_layers[0].data.foreach_get("uv", uv)
depth = mt["attribute"](full, "hierarchy_depth")
raw = counts(full)
cards = mt["leaf_cards"](loaded, full, [("sprig", 0.5, 1.0)], {"count": 400, "maxRadius": 0.02, "scale": 0.6, "scaleVariation": 0.2, "rotation": 0.1, "mode": 0}, 3, bpy.context.scene.collection)
points, weights, phases = mt["wind"](full, 10.0, 0.2)
trunk_weight = max(w for w, d in zip(weights, depth) if d == 0)
tip_weight = max(weights)
wood = full.copy()
caps = mt["wood"](wood, 1, 0.005)
kept = counts(wood)
print("MTREE " + json.dumps({
    "components": raw[0], "openEnds": raw[1], "uvs": len(full.uv_layers), "uvSpan": float(uv.max() - uv.min()),
    "depths": sorted({int(d) for d in depth}), "attributes": sorted(a.name for a in full.attributes if not a.name.startswith((".", "UV"))),
    "same": digest(full) == digest(again), "cards": len(cards), "quads": all(len(c["corners"]) == 4 for c in cards),
    "cardLength": sorted((c["corners"][3] - c["corners"][0]).length for c in cards)[len(cards) // 2],
    "trunkWeight": trunk_weight, "tipWeight": tip_weight, "phases": len({round(p, 6) for p in phases}),
    "woodComponents": kept[0], "woodOpen": kept[1], "woodConsistent": kept[2], "woodOutward": kept[3], "caps": caps}))
`;

test("#1138: MTree grows one connected, UV-mapped tree, scatters cards and leaves the kept wood closed", {
  skip: !blender ? "set ASSET_TOOLING_BLENDER" : !existsSync(archive) ? "run bun scripts/install-mtree.ts" : false, timeout: 300_000,
}, () => {
  const run = Bun.spawnSync([blender!, "--background", "--factory-startup", "--python-exit-code", "1", "--python-expr", SCRIPT, "--", ADAPTER, archive], { stdout: "pipe", stderr: "pipe" });
  assert.equal(run.exitCode, 0, run.stderr.toString());
  const line = run.stdout.toString().split("\n").find((text) => text.startsWith("MTREE "));
  assert.ok(line, run.stdout.toString());
  const r = JSON.parse(line.slice(6));
  // MTree's mesher: one connected mesh in which every branch grows out of its parent, UV-mapped, with its hierarchy.
  assert.equal(r.components, 1);
  assert.equal(r.uvs, 1);
  assert.ok(r.uvSpan > 1, "tiling UVs: once round each branch, on along it");
  assert.deepEqual(r.depths.slice(0, 3), [0, 1, 2]);
  for (const name of ["radius", "direction", "stem_id", "hierarchy_depth", "branch_extent", "pivot_position"]) assert.ok(r.attributes.includes(name), name);
  assert.ok(r.openEnds > 0, "MTree leaves its branch ends open");
  assert.ok(r.same, "the same seed grows the same tree");
  // The add-on's leaf distribution: quads of the asked size on the thin wood, about as many as asked.
  assert.ok(r.quads && r.cards > 200 && r.cards < 800, `${r.cards} cards`);
  assert.ok(r.cardLength > 0.4 && r.cardLength < 0.8, `card length ${r.cardLength}`);
  // The wind from the hierarchy: the trunk sways little, the branch tips fully, one phase per first-order branch.
  assert.ok(r.trunkWeight < 0.201 && r.tipWeight > 0.95 && r.phases > 10, `trunk ${r.trunkWeight}, tip ${r.tipWeight}, ${r.phases} phases`);
  // The kept wood: still one piece, every open end capped, one winding, the trunk facing out.
  assert.equal(r.woodComponents, 1);
  assert.equal(r.woodOpen, 0);
  assert.ok(r.caps > 0 && r.woodConsistent, "capped with one winding");
  assert.ok(r.woodOutward > 0.95, `trunk faces outward ${r.woodOutward}`);
});
