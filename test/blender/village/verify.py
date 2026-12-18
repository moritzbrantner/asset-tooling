"""Run in stock Blender. With Village.blend open, also test the shipped example assemblies."""

import hashlib
import itertools
import json
import runpy
import sys
from pathlib import Path

import bpy
from mathutils import Vector


def check_steps(doc):
    sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
    from adapters.blender import village_resize as resize

    cottage = {"levels": doc["plans"]["Cottage"]}
    wide, _ = resize.step(cottage, {}, 0, 1, True)
    assert wide["levels"][0]["front"] == "DA."
    assert wide["levels"][0]["back"] == ".A."
    assert cottage["levels"][0]["front"] == "DA"
    for side in range(4):
        house = doc["plans"]["Wayside"]
        larger, _ = resize.step(house, {}, 0, side, True)
        blocks = resize.village.layout(larger)
        assert (blocks[0].w, blocks[0].d) == ((4, 5) if side % 2 else (3, 6))
        assert blocks[1].y + resize.AXES[side][1] == 1
        restored, _ = resize.step(larger, {}, 0, side, False)
        assert restored == house
    tower = doc["plans"]["Gatehouse"]
    assert len(list(resize.handles(tower, [0, 0]))) == 2
    for invalid in [(tower, 0, 1, True), (cottage, 0, 3, False), (doc["plans"]["Cloister"], 0, 2, True)]:
        try:
            resize.step(invalid[0], {}, *invalid[1:])
        except ValueError:
            continue
        raise AssertionError(invalid)


def check_resize():
    path = Path(bpy.data.filepath).with_name("village_resize.zip")
    sys.path.insert(0, str(path))
    import village_resize as resize

    resize.register()
    try:
        scene = bpy.data.scenes["Cottage"]
        bpy.context.window.scene = scene
        old = scene.objects["Cottage 1 front 2"]
        old.modifiers["Facade"].properties.inputs.Socket_2.value = "Stone Casement"
        marker = bpy.data.objects.new("Unmanaged", None)
        scene.collection.objects.link(marker)
        count = len(bpy.data.objects)
        drag = resize.Drag(scene, 0, 1)
        assert drag.move(9) and drag.delta == 1
        assert list(scene["village_origin"]) == [1, 0]
        assert {o.location.x for o in scene.objects if "village_row" in o and "left" in o.name} == {-2}
        assert {o.location.x for o in scene.objects if "village_row" in o and "right" in o.name} == {4}
        assert sum(o.get("village_asset") == "Floor_WoodDark" for o in scene.objects) == 9
        assert any(o.get("village_asset") == "Roof_RoundTiles_6x6" for o in scene.objects)
        drag.cancel()
        assert old == scene.objects["Cottage 1 front 2"] and len(bpy.data.objects) == count
        drag = resize.Drag(scene, 0, 3)
        drag.move(1)
        drag.finish()
        assert (
            scene.objects["Cottage 1 front 3"].modifiers["Facade"].properties.inputs.Socket_2.value
            == "Stone Casement"
        )
        assert marker == scene.objects["Unmanaged"]
        assert list(scene["village_origin"]) == [-1, 0]
        scene = bpy.data.scenes["Wayside"]
        bpy.context.window.scene = scene
        baseline = (len(bpy.data.objects), len(bpy.data.meshes), len(bpy.data.collections))
        for _ in range(2):
            for edge in (0, 1):
                for delta in (1, -1):
                    drag = resize.Drag(scene, 0, edge)
                    drag.move(delta)
                    assert drag.delta == delta
                    drag.finish()
        assert baseline == (len(bpy.data.objects), len(bpy.data.meshes), len(bpy.data.collections))
        drag = resize.Drag(scene, 1, 0)
        drag.move(2)
        drag.move(1)
        drag.finish()
        check_joints(scene, [(3, 0, 2)])
        assert any(o.get("village_asset") == "Roof_RoundTiles_4x6" for o in scene.objects)
        drag = resize.Drag(scene, 0, 1)
        drag.move(1)
        drag.finish()
        check_joints(scene, [(5, 0, 2)])
    finally:
        resize.unregister()


def check_rig(script, spec, rig):
    recipe = runpy.run_path(script)
    doc = json.loads(Path(spec).read_text())
    assert hashlib.sha256(Path(rig).read_bytes()).hexdigest() == doc["rig"]
    with bpy.data.libraries.load(str(Path(rig).resolve())) as (_, data):
        data.node_groups = ["Village • 2 m bay"]
    (graph,) = data.node_groups
    (menu,) = (n for n in graph.nodes if n.type == "MENU_SWITCH")
    names = {name for name, _ in recipe["modules"]()}
    assert len(names) == 15 and names == {item.name for item in menu.enum_items}
    for name in names:
        assert menu.inputs[name].links[0].from_node == graph.nodes[name]
    check_steps(doc)
    cottage, hall = doc["plans"]["Cottage"], doc["plans"]["Guildhall"]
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

    layout = recipe["layout"]
    wayside = doc["plans"]["Wayside"]
    tower = doc["plans"]["Gatehouse"]
    cloister = doc["plans"]["Cloister"]
    assert [(b.x, b.y) for b in layout(wayside)] == [(0, 0), (5, 1)]
    assert [(b.x, b.y) for b in layout(tower)] == [(0, 0), (5, 0), (-4, 0)]
    assert [(b.x, b.y) for b in layout(cloister)] == [(0, 0), (6, -5), (6, 5)]
    # Rotate a joint onto both gable ends and check the outside-in order.
    wing = wayside["wings"][0]
    for side, expected in (("front", (-1, -7)), ("back", (1, 7))):
        floor, upper = wayside["levels"]
        candidate = dict(
            wayside,
            levels=[dict(floor, **{side: "D.A"}), dict(upper, **{side: "..A"})],
            wings=[dict(wing, side=side, start=0)],
        )
        last = layout(candidate)[1]
        assert (last.x, last.y) == expected
    for invalid in (
        dict(wayside, wings=[wing, wing]),
        dict(wayside, wings=[dict(wing, start=3)]),
        dict(wayside, wings=[dict(wing, front="A")]),
        dict(wayside, dormers={"right": [1, 2]}),
        dict(tower, dormers={"left": [1]}),
        dict(wayside, roof="spire"),
        dict(wayside, levels=[dict(wayside["levels"][0], front="A.A"), wayside["levels"][1]]),
        dict(wayside, levels=[wayside["levels"][0], dict(wayside["levels"][1], right="C.A.C")]),
    ):
        try:
            layout(invalid)
        except ValueError:
            continue
        raise AssertionError(invalid)


def check_joints(scene, joints):
    bpy.context.window.scene = scene
    dg = bpy.context.evaluated_depsgraph_get()
    for x, y, wall_y in joints:
        # Ray crosses the shared wall, then repeat against the adjacent solid bay.
        for offset in (-0.35, 0, 0.35):
            for centre, blocked in ((y, False), (wall_y, True)):
                hit = scene.ray_cast(dg, (x - 0.7, centre + offset, 1.5), (1, 0, 0), distance=1.4)[0]
                assert hit == blocked, (scene.name, x, centre, offset)
    for i, (x, y, wall_y) in enumerate(joints, 1):
        cover = scene.collection.children[scene.name + " · Roof"].children[f"{scene.name} wing {i} · Cover"]
        (roof,) = [o for o in cover.objects if o.name.startswith("Roof_RoundTiles")]
        verts = [roof.matrix_world @ v.co for v in roof.data.vertices]
        peak = max(v.z for v in verts)
        ridge = [v for v in verts if v.z > peak - 0.15]
        assert max(v.x for v in ridge) - min(v.x for v in ridge) > 3
        assert all(abs(v.y - (y + wall_y) / 2) < 0.3 for v in ridge)
        assert abs(min(abs(v.x) for v in verts) - abs(x) + 0.04) < 0.01
        assert peak < 5.4


def check_built():
    parts = [o for o in bpy.data.objects if o.asset_data]
    assert len(parts) == 41, len(parts)
    assert all(o.preview and o.preview.image_size[0] and not o.location.length for o in parts)
    assert all(i.packed_file for i in bpy.data.images if i.filepath)
    check_joints(bpy.data.scenes["Wayside"], [(3, 0, 2)])
    check_joints(bpy.data.scenes["Gatehouse"], [(2, -1, 1), (-2, -1, 1)])
    check_joints(bpy.data.scenes["Cloister"], [(3, -4, -6), (3, 4, 6)])
    for name, tint, dormers in (
        ("Cloister", "Verdigris", 3),
        ("Gatehouse", "Blue", 0),
        ("Wayside", "Clay", 3),
    ):
        house = bpy.data.scenes[name]
        bpy.context.window.scene = house
        roofs = house.collection.children[name + " · Roof"]
        assert sum(o.name.startswith("Roof_Dormer") for o in roofs.all_objects) == dormers
        for obj in roofs.all_objects:
            if obj.name.startswith(("Roof_Dormer", "Roof_Tower", "Roof_RoundTiles")):
                assert any(
                    slot.material.name.startswith(
                        "MI_RoundTiles" if tint == "Clay" else "Village tiles · " + tint
                    )
                    for slot in obj.material_slots
                )
            if obj.name.startswith("Roof_Front") and obj.location.y > 0 and abs(obj.location.x) < 0.1:
                assert (obj.matrix_world.to_3x3() @ Vector((0, -1, 0))).y > 0.99
    arcade = bpy.data.scenes["Cloister"]
    bpy.context.window.scene = arcade
    for x in (4, 6, 8):
        for y in (-3, 3):
            assert not arcade.ray_cast(
                bpy.context.evaluated_depsgraph_get(), (x, y - 0.5, 1.5), (0, 1, 0), distance=1
            )[0]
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
    check_resize()
