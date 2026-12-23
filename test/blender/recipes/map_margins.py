"""lod_bake.py's ``fill`` against the function it replaced (#1252), bit by bit (test/blender/recipes/map-margins.test.ts).

  blender --background --factory-startup --python-exit-code 1 --python map_margins.py -- <lod_bake.py> <result.json>

``reference`` is the old function: it computes the whole image for every ring. Its three keyword arguments are for the
negative controls only. The result names every comparison that failed, and for each control the cases that caught it.
Without Blender (python3 map_margins.py -- ...) the masks are compared and the bakes are left out.
"""
import ast
import json
import sys

import numpy as np

STEPS = ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1))
ROUNDS = 4096
SMALL = 1 << 16  # texels: larger masks take one image and no controls, for time


def reference(values, known, steps=STEPS, roll=np.roll, rounds=ROUNDS):
    known = known.copy()
    for _ in range(rounds):
        if known.all():
            break
        total = np.zeros_like(values)
        count = np.zeros(known.shape, dtype=np.float32)
        for dy, dx in steps:
            shifted = roll(known, (dy, dx), (0, 1))
            total += roll(values * known[..., None], (dy, dx), (0, 1)) * (shifted[..., None] > 0)
            count += shifted
        grow = ~known & (count > 0)
        if not grow.any():
            break
        values[grow] = total[grow] / count[grow][:, None]
        known |= grow
    return values


def shift_without_wrap(array, step, axes):
    moved = np.roll(array, step, axes)
    for axis, by in zip(axes, step):
        if by:
            np.moveaxis(moved, axis, 0)[0 if by > 0 else -1] = 0
    return moved


def rings(known):
    """How many rounds ``known`` needs."""
    known, count = known.copy(), 0
    while known.any() and not known.all():
        known |= np.logical_or.reduce([np.roll(known, step, (0, 1)) for step in STEPS])
        count += 1
    return count


def discs(rng, shape, count, radius):
    y, x = np.ogrid[:shape[0], :shape[1]]
    made = np.zeros(shape, dtype=bool)
    for _ in range(count):
        cy, cx = rng.integers(shape[0]), rng.integers(shape[1])
        made |= (y - cy) ** 2 + (x - cx) ** 2 <= rng.uniform(1, radius) ** 2
    return made


def masks():
    """(name, known) for every shape a map's known area may take."""
    rng = np.random.default_rng(1252)
    for shape in ((32, 32), (24, 56), (33, 17)):
        size = "x".join(map(str, shape))
        for share in (0.002, 0.05, 0.5, 0.98):
            yield f"scattered {share} {size}", rng.random(shape) < share
        for n in range(4):
            yield f"islands {n} {size}", discs(rng, shape, 5, 9)
            yield f"holes {n} {size}", ~discs(rng, shape, 5, 9)
        for name, at in (("corner", (0, 0)), ("far corner", (-1, -1)), ("middle", (shape[0] // 2, shape[1] // 2))):
            known = np.zeros(shape, dtype=bool)
            known[at] = True
            yield f"one known texel, {name} {size}", known
            yield f"one unknown texel, {name} {size}", ~known
        for name, at in (("top", np.s_[-1, 3:9]), ("bottom", np.s_[0, 3:9]), ("left", np.s_[3:9, 0]), ("right", np.s_[3:9, -1])):
            known = np.zeros(shape, dtype=bool)
            known[at] = True
            yield f"touches the {name} {size}", known
        yield f"all known {size}", np.ones(shape, dtype=bool)
        yield f"none known {size}", np.zeros(shape, dtype=bool)
    for shape in ((1, 1), (1, 9), (9, 1), (2, 2), (2, 7), (3, 3)):
        for n in range(3):
            yield f"tiny {n} {'x'.join(map(str, shape))}", rng.random(shape) < 0.3
    for edge, count in ((512, 600), (1024, 3500)):
        yield f"islands {edge}", discs(rng, (edge, edge), count, 40) & ~discs(rng, (edge, edge), count, 5)


def images(known, index):
    """Values for a mask: a map's 8-bit steps, and signed numbers of every size, whose sums round differently in another
    order. Some are a view into a wider image. Unknown texels hold values too, which must not leak."""
    rng = np.random.default_rng(index)
    steps = (rng.integers(0, 256, (*known.shape, 4)) / 255).astype(np.float32)
    yield "8-bit, 4 channels", steps
    if known.size <= SMALL:
        signed = (rng.normal(size=(*known.shape, 4)) * 10.0 ** rng.integers(-4, 5, (*known.shape, 4))).astype(np.float32)
        signed[rng.random(signed.shape) < 0.05] = -0.0
        yield "signed, 1 channel", signed[..., :1].copy()
        yield "signed, 3 channels of 4", signed[..., :3]
        yield "float64", signed.astype(np.float64)


def same(a, b):
    return a.dtype == b.dtype and a.shape == b.shape and a.tobytes() == b.tobytes()


class Comparison:
    def __init__(self, space):
        self.space, self.fill = space, space["fill"]
        self.report = {"numpy": np.__version__, "blender": None, "compared": 0, "failed": [], "bakes": [],
                       "caught": {"another neighbour order": [], "no wrapping": [], "one round fewer": []}}

    def limited(self, values, known, rounds):
        self.space["FILL_ROUNDS"] = rounds
        try:
            return self.fill(values, known)
        finally:
            self.space["FILL_ROUNDS"] = ROUNDS

    def run(self, name, values, known):
        """Compare one image, then show that each wrong version of the old function would have been told apart."""
        whole = values.base if values.base is not None and values.base.ndim == 3 else values

        def copy():
            image = whole.copy()
            return image, image[..., :values.shape[2]]

        (new_image, new), (old_image, old), before = copy(), copy(), known.copy()
        made = self.fill(new, known)
        reference(old, known)
        needed = rings(known)
        problems = [text for text, bad in (
            ("other bytes", not same(new_image, old_image)), ("not in place", made is not new), ("changed the mask", not same(known, before)),
        ) if bad]
        small = known.size <= SMALL
        if needed > 1 and small:
            stopped = copy()[1], copy()[1]
            if not same(self.limited(stopped[0], known, needed - 1), reference(stopped[1], known, rounds=needed - 1)):
                problems.append("other bytes when stopped a round early")
        self.report["compared"] += 1
        self.report["failed"] += [f"{name}: {problem}" for problem in problems]
        if small:
            for control, wrong in (("another neighbour order", {"steps": STEPS[::-1]}), ("no wrapping", {"roll": shift_without_wrap}),
                                   ("one round fewer", {"rounds": max(0, needed - 1)})):
                if not same(new, reference(copy()[1], known, **wrong)):
                    self.report["caught"][control].append(name)
        return new


def bakes(comparison):
    """Every call of ``fill`` in two real bakes with occlusion: a rough, open ball onto a coarse one."""
    import bpy
    from mathutils import noise
    comparison.report["blender"] = bpy.app.version_string
    for size in (128, 256):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=5, radius=1)
        high = bpy.context.object
        colours = high.data.color_attributes.new("Col", "FLOAT_COLOR", "POINT")
        for vertex in high.data.vertices:
            grain = noise.noise(vertex.co * 6)
            colours.data[vertex.index].color = (0.5 + 0.4 * grain, 0.4, 0.3 - 0.2 * grain, 1)
            vertex.co *= 1 + 0.05 * grain
        high.data.materials.append(bpy.data.materials.new("stone"))
        tree = high.data.materials[0].node_tree
        attribute = tree.nodes.new("ShaderNodeVertexColor")
        attribute.layer_name = "Col"
        tree.links.new(attribute.outputs["Color"], tree.nodes["Principled BSDF"].inputs["Base Color"])
        # An opening, so that some rays miss and the map has holes inside its islands.
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="DESELECT")
        bpy.ops.object.mode_set(mode="OBJECT")
        for polygon in high.data.polygons:
            polygon.select = polygon.center.z > 0.93
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.delete(type="FACE")
        bpy.ops.object.mode_set(mode="OBJECT")
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=1)
        calls = []

        def compared(values, known):
            name = f"bake {size}, call {len(calls) + 1}"
            calls.append({"name": name, "known": round(float(known.mean()), 3), "rings": rings(known)})
            values[...] = comparison.run(name, values, known)
            return values

        comparison.space["fill"] = compared
        comparison.space["bake_level"]([bpy.context.object], [high], size, 1, 4, occlusion=True)
        comparison.space["fill"] = comparison.fill
        comparison.report["bakes"] += calls


def main(source, result):
    try:
        import bpy  # noqa: F401
    except ImportError:
        with open(source) as file:
            tree = ast.parse(file.read())
        tree.body = [node for node in tree.body if getattr(node, "name", None) == "fill"]
        space = {"np": np, "FILL_ROUNDS": ROUNDS}
        exec(compile(tree, source, "exec"), space)
    else:
        import runpy
        space = runpy.run_path(source)["fill"].__globals__
    comparison = Comparison(space)
    for index, (name, known) in enumerate(masks()):
        for kind, values in images(known, index):
            comparison.run(f"{name}, {kind}", values, known)
    if "bake_level" in space:
        bakes(comparison)
    with open(result, "w") as file:
        json.dump(comparison.report, file)


main(*sys.argv[sys.argv.index("--") + 1:])
