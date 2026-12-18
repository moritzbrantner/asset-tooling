"""Run in stock Blender. With Village.blend open, also test the shipped example assemblies."""

import hashlib
import itertools
import json
import runpy
import sys
from pathlib import Path

import bpy


def check_rig(script, spec, rig):
    recipe = runpy.run_path(script)
    doc = json.loads(Path(spec).read_text())
    assert hashlib.sha256(Path(rig).read_bytes()).hexdigest() == doc["rig"]
    with bpy.data.libraries.load(str(Path(rig).resolve())) as (_, data):
        data.node_groups = ["Village • 2 m bay"]
    (graph,) = data.node_groups
    (menu,) = (n for n in graph.nodes if n.type == "MENU_SWITCH")
    names = {name for name, _ in recipe["modules"]()}
    assert len(names) == 14 and names == {item.name for item in menu.enum_items}
    for name in names:
        assert menu.inputs[name].links[0].from_node == graph.nodes[name]
    cottage, hall = doc["plans"].values()
    dimensions = recipe["dimensions"]
    assert dimensions(cottage) == (2, 3)
    assert dimensions(hall) == (3, 4)
    for invalid in (
        [dict(cottage[0], front="..")],
        [dict(cottage[0], back="...")],
        [dict(cottage[0], right="..?")],
        [dict(hall[0], left=".P.."), hall[1]],
        [hall[0], dict(hall[1], front=".D.")],
        cottage * 2,
    ):
        try:
            dimensions(invalid)
        except ValueError:
            continue
        raise AssertionError(invalid)


def check_built():
    parts = [o for o in bpy.data.objects if o.asset_data]
    assert len(parts) == 27, len(parts)
    assert all(o.preview and o.preview.image_size[0] and not o.location.length for o in parts)
    assert all(i.packed_file for i in bpy.data.images if i.filepath)
    for name, count, entry in (("Cottage", 10, 1), ("Guildhall", 28, 2)):
        scene = bpy.data.scenes[name]
        bpy.context.window.scene = scene
        assert sum("Facade" in o.modifiers for o in scene.objects) == count
        obj = scene.objects[f"{name} 1 front {entry}"]
        selector = obj.modifiers["Facade"].properties.inputs.Socket_2
        original = selector.value
        assert original == ("Lime Entry" if entry == 1 else "Stone Portal")
        for choice in [o.name for o in parts if o.name.startswith(("Lime ", "Stone "))] + [original]:
            selector.value = choice
            bpy.context.view_layer.update()
            evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
            assert len(evaluated.data.polygons) == len(bpy.data.objects[choice].data.polygons)
            for x in (-0.8, -0.4, 0, 0.4, 0.8):
                hit = evaluated.ray_cast((x, -1, 1.5), (0, 1, 0))[0]
                assert hit == (abs(x) > 0.4 or not choice.endswith(("Entry", "Portal"))), (choice, x)
    dg = bpy.context.evaluated_depsgraph_get()
    heights = [
        scene.ray_cast(dg, (-2, y, 2 if y < -2 else 4), (0, 0, -1))[1].z for y in (-2.5, -1, 0, 1, 2.5)
    ]
    assert abs(heights[0]) < 0.02 and abs(heights[-1] - 3) < 0.02
    assert all(a < b for a, b in itertools.pairwise(heights)), heights


if "--" in sys.argv:
    check_rig(*sys.argv[sys.argv.index("--") + 1 :])
else:
    check_built()
