// #1039: exercise the canonical tree growth recipe without creating meshes, textures, or renders.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const blender = process.env.ASSET_TOOLING_BLENDER;
const recipe = fileURLToPath(new URL("../../../adapters/blender/greyhaven_trees.py", import.meta.url));

test("oak and beech radius calibration preserves terminal pipes and fork demand", {
  skip: !blender, timeout: 125_000,
}, () => {
  const program = `
import math, random, runpy, sys

recipe = runpy.run_path(sys.argv[-1])
pipe_radii = recipe["pipe_radii"]

def assert_pipes(nodes, radii, spec, g):
    assert len(radii) == len(nodes)
    assert radii[0] == spec["trunk"][1]
    for i, node in enumerate(nodes):
        r = radii[i]
        assert math.isfinite(r) and r > 0
        kids = node["children"]
        if kids:
            demand = math.fsum(radii[c] ** g["pipe"] for c in kids)
            available = r ** g["pipe"]
            assert available >= demand or math.isclose(available, demand, rel_tol=1e-12), (i, available, demand)
        elif i:
            assert r == g["tip"]

def fixture(children, foot):
    return ([{"children": kids} for kids in children], {"trunk": (1.0, foot)},
            dict(pipe=2.3, tip=0.006, taper=0.0015, balancePipes=True))

# Regression: the former log remap makes this feasible root support less than its two children.
nodes, spec, g = fixture([[1, 2], [3, 4], [5, 6], [], [], [], []], 0.0111)
radii = pipe_radii(nodes, spec, g)
assert_pipes(nodes, radii, spec, g)
assert radii[1] == radii[2]
assert radii == pipe_radii(nodes, spec, g)

# More terminal demand gives a thicker limb, while the configured tips and root remain fixed.
nodes, spec, g = fixture([[1, 2], [3, 4], [5], [], [], []], 0.46)
radii = pipe_radii(nodes, spec, g)
assert_pipes(nodes, radii, spec, g)
assert radii[1] > radii[2] > g["tip"]

# At the minimum feasible root, the extra taper disappears and pipe demand is exactly additive.
foot = g["tip"] * 3 ** (1 / g["pipe"])
minimal = {"trunk": (1.0, foot)}
for taper in (0, g["taper"]):
    controls = dict(g, taper=taper)
    radii = pipe_radii(nodes, minimal, controls)
    assert_pipes(nodes, radii, minimal, controls)
    for i, node in enumerate(nodes):
        if node["children"]:
            assert math.isclose(radii[i] ** g["pipe"],
                                math.fsum(radii[c] ** g["pipe"] for c in node["children"]), rel_tol=1e-12)

# An infeasible foot (or excess demand with zero taper) must not silently break the invariant.
for bad_spec, controls in [({"trunk": (1.0, g["tip"])}, g), (spec, dict(g, taper=0))]:
    try:
        pipe_radii(nodes, bad_spec, controls)
    except ValueError:
        pass
    else:
        raise AssertionError("accepted infeasible pipe calibration")

# Real recipe skeletons, all current oak/beech individuals. No build(), generate(), or rendering.
selected = {"oak", "oak-young", "beech", "beech-young"}
for piece, base in recipe["PIECES"].items():
    assert bool(base.get("grow", {}).get("balancePipes")) == (piece in selected), piece
    if piece not in selected:
        continue
    for individual in range(1, recipe["INDIVIDUALS"] + 1):
        spec = recipe["individual_spec"](piece, individual)
        tree = recipe["grow_tree"](spec, random.Random(spec["seed"]))
        assert_pipes(tree["nodes"], tree["radii"], spec, spec["grow"])
        assert any(len(n["children"]) > 1 for n in tree["nodes"]), piece
        assert any(not n["trunk"] and not n["children"] for n in tree["nodes"]), piece
        if individual == 1:
            again = recipe["grow_tree"](spec, random.Random(spec["seed"]))
            assert tree["radii"] == again["radii"]
            assert [(tuple(n["p"]), n["children"]) for n in tree["nodes"]] == [(tuple(n["p"]), n["children"]) for n in again["nodes"]]
            # Calibration must not perturb the seeded growth topology or positions.
            legacy = dict(spec, grow=dict(spec["grow"], balancePipes=False))
            old = recipe["grow_tree"](legacy, random.Random(spec["seed"]))
            assert [(tuple(n["p"]), n["children"]) for n in tree["nodes"]] == [(tuple(n["p"]), n["children"]) for n in old["nodes"]]
print("pipe-radius invariants passed")
`;
  const run = spawnSync(blender!, [
    "--background", "--factory-startup", "--threads", "1", "--python-exit-code", "1", "--python-expr", program, "--", recipe,
  ], { encoding: "utf8", timeout: 120_000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
  assert.equal(run.status, 0, run.error?.message ?? (run.stdout + run.stderr));
  assert.ok(run.stdout.includes("pipe-radius invariants passed"), run.stdout);
});
