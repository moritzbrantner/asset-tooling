// Grown, not assembled (#1039, docs/greyhaven-trees.md#grown-not-assembled): the season-by-season growth model
// (adapters/blender/tree_growth.py) and the fused wood (adapters/blender/tree_wood.py) on the managed Blender's Python,
// numpy and OpenVDB. The growth is deterministic, every internode knows its season, laterals follow the phyllotaxis,
// radii follow the pipe model and never shrink, apical control decides between a leader and a spreading crown, shed
// branches leave stubs and scars; the wood of a fork is one closed surface with a collar, wound outwards.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(fileURLToPath(new URL("../../..", import.meta.url)));

const SCRIPT = String.raw`
import json, math, runpy, sys
import numpy as np
root = sys.argv[sys.argv.index("--") + 1]
g = runpy.run_path(f"{root}/adapters/blender/tree_growth.py")
w = runpy.run_path(f"{root}/adapters/blender/tree_wood.py")
p = {"years": 16, "internode": 0.45, "flush": 3, "vigour": 2.0, "apical": 0.44, "leader": 0.56, "leaderYears": 6, "shadow": 0.35, "falloff": 1.6,
     "depth": 6, "phototropism": 0.1, "gravitropism": -0.02, "trunkTropism": 0.3, "inertia": 1.0, "jitter": 0.08, "divergence": 144.0,
     "angle": 60.0, "budLife": 2, "shed": 0.08, "stub": 0.4, "stubYears": 4, "tip": 0.008, "pipe": 2.3, "sag": 0.003, "sagMax": 0.05,
     "leafYears": 1, "clearBole": 0.25}
out = {}
a, b = g["grow"](p, 5681), g["grow"](p, 5681)
# Inspect the actual output, then mutate its parentage, geometry and wood independently.
inspect = runpy.run_path(f"{root}/scripts/tree-population.py")["inspect"]
out["population"] = inspect(a, g, p)
for field, index, changed, expected in [
    ("parent", 1, 1, "parent links"), ("start", 1, a.start[1] + 1, "disconnected junction"),
    ("radius", 0, p["tip"] / 2, "pipe radius"), ("end", 0, np.full(3, np.nan), "junction"),
]:
    old = getattr(a, field)[index].copy()
    getattr(a, field)[index] = changed
    try:
        inspect(a, g, p)
    except ValueError as exc:
        assert expected in str(exc), exc
    else:
        raise AssertionError(f"accepted invalid {field}")
    getattr(a, field)[index] = old
out["same"] = a.n == b.n and bool(np.array_equal(a.view("end"), b.view("end"))) and bool(np.array_equal(a.view("radius"), b.view("radius")))
out["other"] = g["grow"](p, 13600).n != a.n or not np.allclose(g["grow"](p, 13600).view("end")[:10], a.view("end")[:10])
live = a.view("state") != g["GONE"]
born = a.view("born")
out["internodes"] = int(live.sum())
out["seasons"] = [int(born[live].min()), int(born[live].max())]
out["stubs"] = int((a.view("state") == g["STUB"]).sum())
out["scars"] = len(a.scars)
# Pipe model: a parent is at least as thick as each live child.
parent = a.view("parent")
r = a.view("radius")
kids = np.nonzero(live & (parent >= 0))[0]
out["pipe"] = bool(np.all(r[parent[kids]] >= r[kids] - 1e-9))
out["foot"] = float(r[0])
# Phyllotaxis: successive lateral buds on one shoot turn by the divergence.
turns = []
for i in np.nonzero(live & (a.view("main") >= 0))[0][:400]:
    j = a.view("main")[i]
    if a.view("born")[j] == a.view("born")[i] and a.view("order")[j] == a.view("order")[i]:
        turns.append((a.view("azimuth")[j] - a.view("azimuth")[i]) % math.tau)
out["divergence"] = float(np.degrees(np.median(turns)))
# Apical control: a strong leader grows taller and narrower than a weak one from the same seed.
def shape(apical):
    t = g["grow"](dict(p, apical=apical, leader=apical, years=12), 5681)
    e = t.view("end")[t.view("state") != g["GONE"]]
    return float(e[:, 2].max()), float(max(np.ptp(e[:, 0]), np.ptp(e[:, 1])))
out["excurrent"], out["decurrent"] = shape(0.6), shape(0.4)
# A fork's wood: two chains, the branch blended in with a collar; one closed surface, wound outwards.
cones = {"a": np.array([[0, 0, -0.3], [0, 0, 1.0], [0, 0, 1.0]]), "b": np.array([[0, 0, 1.0], [0, 0, 2.0], [0.7, 0, 1.6]]),
         "ra": np.array([0.2, 0.18, 0.08]), "rb": np.array([0.18, 0.12, 0.05]), "chain": np.array([0, 0, 1]), "s0": np.array([-0.3, 1.0, 1.0]),
         "age": np.array([10.0, 8.0, 4.0]), "frame": w["frames"](np.array([[0, 0, 1.0], [0, 0, 1.0], [0.76, 0, 0.65]]))}
chains = [{"collar": 0.0, "reach": 0.08, "repeats": 1, "scale": 1.0}, {"collar": 0.08, "repeats": 1, "scale": 1.0}]
def mesh(collar):
    chains[1]["collar"] = collar
    wood = w["Wood"](cones, chains, 0.01, 0.3)
    points, tris, quads = wood.mesh(0.0)
    faces = np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]], tris])[:, ::-1]
    v = points[faces]
    volume = float(np.einsum("ij,ij->i", v[:, 0], np.cross(v[:, 1], v[:, 2])).sum() / 6)
    # The surface's points at the fork's height: how far the wood swells round the branch's root.
    near = points[(np.abs(points[:, 2] - 1.1) < 0.02) & (points[:, 0] > 0)]
    return {"faces": int(len(faces)), "volume": volume, "reach": float(near[:, 0].max()) if len(near) else 0.0}
out["fork"], out["plain"] = mesh(0.12), mesh(1e-6)
print("RESULT " + json.dumps(out))
`;

test("the growth model grows a history and the wood fuses a fork with a collar", {
  skip: !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set", timeout: 600000,
}, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "tree-growth-"));
  try {
    const script = path.join(dir, "check.py");
    await writeFile(script, SCRIPT);
    const run = spawnSync(process.env.ASSET_TOOLING_BLENDER!, ["-b", "--factory-startup", "--python-exit-code", "1", "-P", script, "--", ROOT], { encoding: "utf8", maxBuffer: 1 << 26 });
    const line = run.stdout.split("\n").find((l) => l.startsWith("RESULT "));
    assert.ok(line, `${run.stdout.slice(-2000)}\n${run.stderr.slice(-2000)}`);
    const out = JSON.parse(line.slice(7));
    assert.equal(out.population.internodes, out.internodes);
    assert.ok(out.population.forks > 0 && out.population.rootRadius > 0);
    assert.equal(out.same, true, "the same seed grows the same tree");
    assert.equal(out.other, true, "another seed grows another");
    assert.ok(out.internodes > 300, `${out.internodes} internodes`);
    assert.deepEqual(out.seasons, [0, 16], "every internode knows the season it grew in");
    assert.ok(out.stubs > 0 && out.scars > 0, `self-pruning leaves stubs (${out.stubs}) and scars (${out.scars})`);
    assert.equal(out.pipe, true, "a parent is at least as thick as each child");
    assert.ok(Math.abs(out.divergence - 144) < 12, `phyllotaxis turns by the divergence: ${out.divergence}°`);
    const [tall, wide] = [out.excurrent, out.decurrent];
    assert.ok(tall[0] / tall[1] > wide[0] / wide[1], `a strong leader is taller for its width: ${tall} against ${wide}`);
    assert.ok(out.fork.volume > 0 && out.plain.volume > 0, "the fused wood is wound outwards");
    assert.ok(out.fork.reach > out.plain.reach + 0.005, `the collar swells the wood round the branch's root: ${out.fork.reach} against ${out.plain.reach}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
