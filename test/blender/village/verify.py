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

    plans = json.loads(
        (Path(__file__).resolve().parents[3] / "adapters/blender/village-outlines.json").read_text()
    )["plans"]
    house = {"footprint": [[0, 0], [8, 0], [8, 10], [0, 10]], "storeys": 2, "rooms": 2}
    for size in (2, 3, 4):
        spec = dict(house, storeys=size)
        block = resize.village.layout(spec)[0]
        layout = resize.village.envelope.floorplan.house(spec, block.edges)
        assert layout.divisions == (5,) and len(layout.flights) == 1
        assert layout.flights[0].bounds == (2.76, 7.24)
    for spec in (
        dict(house, storeys=5),
        dict(house, rooms=4),
        dict(house, height=4.5),
        dict(house, stairs="through"),
    ):
        try:
            resize.village.layout(spec)
        except ValueError:
            continue
        raise AssertionError(spec)
    gallery = runpy.run_path(
        str(Path(__file__).resolve().parents[3] / "adapters/blender/arena_gallery.py")
    )["gallery"]
    for width in (12, 16, 32):
        model = gallery(width)
        assert model == gallery(width)
        ramps = [item for item in model["placements"] if item["module"] == "arena.ramp-tall"]
        assert [p["yaw"] for p in ramps] == [0, 180]
        assert [p["at"][0] for p in ramps] == [100 - width * 50, width * 50 - 100]
    free = {"footprint": [[0, 0], [6.3, 0], [6.3, 4], [0, 4]]}
    moved = resize.village.envelope.move(free, 1, 0.75)
    assert moved["footprint"][1] == [7.05, 0] and free["footprint"][1] == [6.3, 0]
    assert len(list(resize.handles(free, [0, 0]))) == 4
    for bad in [
        dict(free, entry=4),
        dict(free, height=1),
        dict(free, spacing=0),
        dict(free, footprint=[[0, 0], [6, 0], [6, 4], [2, 4], [2, -3], [0, -3]]),
        dict(free, levels=[]),
    ]:
        try:
            resize.village.layout(bad)
        except ValueError:
            continue
        raise AssertionError(bad)
    orchard = plans["Orchard"]
    assert [len(list(resize.handles(plan, [0, 0]))) for plan in plans.values()] == [6, 8, 8]
    moved, _ = resize.step(orchard, {}, 0, 3, True)
    assert moved["levels"][0]["2"] == "A." and moved["levels"][0]["4"] == "A.A."
    for bad in [
        dict(orchard, pitch=90),
        dict(orchard, outline=[[0, 0], [4, 0], [4, 4], [2, 4], [2, -1], [0, -1]]),
        dict(plans["Exchange"], stair=[0, -2]),
        dict(orchard, levels=[dict(orchard["levels"][0], **{"1": "A"})]),
    ]:
        try:
            resize.village.layout(bad)
        except ValueError:
            continue
        raise AssertionError(bad)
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


def check_slide(resize, scene, index, edge, side, opposite):
    bpy.context.window.scene = scene

    def coordinate(key):
        bpy.context.view_layer.update()
        obj = next(o for o in scene.objects if o.get("village_row") == key)
        mesh = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        return sum((mesh.matrix_world @ v.co).dot(axis) for v in mesh.data.vertices) / len(
            mesh.data.vertices
        )

    def counts():
        return len(bpy.data.meshes), len(bpy.data.lattices), len(bpy.data.objects)

    handle = next(i for i, h in enumerate(resize.controls(scene)) if h[:2] == (index, edge))
    _, _, point, axis = resize.controls(scene)[handle]
    start, fixed = coordinate(side), coordinate(opposite)
    baseline = counts()
    plan = scene["village_plan"]
    drag = resize.Drag(scene, index, edge)
    for metres in (0.2, 0.6, 0.95, 1.1, 1.8, 2, 0.4):
        assert not drag.slide(metres / 2)
        assert abs(coordinate(side) - start - metres) < 0.001, (
            scene.name,
            metres,
            coordinate(side) - start,
        )
        assert abs(coordinate(opposite) - fixed) < 0.001, (scene.name, metres, fixed, coordinate(opposite))
        assert (resize.controls(scene)[handle][2] - point - axis * metres).length < 0.001
        if scene.name == "Orchard":
            roof = next(o for o in scene.objects if o.get("village_asset") == "Hip")
            assert abs(roof.data.vertices[1].co.x - 6.4 - metres) < 0.001
    drag.cancel()
    assert counts() == baseline and scene["village_plan"] == plan
    assert abs(coordinate(side) - start) < 0.001 and scene not in resize.previews
    drag = resize.Drag(scene, index, edge)
    drag.slide(0.35)
    drag.finish()
    assert counts() == baseline and abs(coordinate(side) - start) < 0.001
    assert scene not in resize.previews


def check_resize():
    path = Path(bpy.data.filepath).with_name("village_resize.zip")
    sys.path.insert(0, str(path))
    import village_resize as resize

    resize.register()
    try:
        check_slide(resize, bpy.data.scenes["Wayside"], 1, 0, "1:0:front:0", "0:0:left:0")
        check_slide(resize, bpy.data.scenes["Cottage"], 0, 1, "0:0:right:0", "0:0:left:0")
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
        assert not drag.slide(0.72)
        drag.finish()
        assert scene not in resize.previews
        assert all(m.type != "LATTICE" for o in scene.objects for m in o.modifiers)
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


def check_pitches(outline):
    """Check every facet against its source wall across equal and unequal spans."""
    import math

    solver = outline.packaged_solver()
    slope = math.tan(math.radians(40))
    for w, d, r, s in itertools.product(range(1, 6), repeat=4):
        for points in [
            [[0, 0], [w + r, 0], [w + r, d], [w, d], [w, d + s], [0, d + s]],
            [
                [0, 0],
                [w, 0],
                [w, d],
                [w + r, d],
                [w + r, 0],
                [w + r + s, 0],
                [w + r + s, d + 2],
                [0, d + 2],
            ],
            [[0, 0], [w, 0], [w, d], [w + s, d], [w + s, d + 2], [-r, d + 2], [-r, d], [0, d]],
        ]:
            edges = tuple(outline.runs(points))
            vertices, faces = outline.roof_shape(edges, 40, solver)
            for edge, face in zip(edges, faces, strict=True):
                nx, ny = edge.normal
                for i in face:
                    x, y, z = vertices[i]
                    inset = 0.4 - (x - 2 * edge.x) * nx - (y - 2 * edge.y) * ny
                    assert abs(z - inset * slope) < 0.0001, (points, edge, i)
    print("Checked 1875 L, U and T roof pitches")


def check_outlines():
    import math

    import bmesh

    sys.path.insert(0, str(Path(bpy.data.filepath).with_name("village_resize.zip")))
    import village_resize as resize

    resize.register()
    check_slide(resize, bpy.data.scenes["Orchard"], 0, 1, "0:0:1:0", "0:0:5:0")
    check_pitches(resize.village.outline)
    for name, count, empty in (
        ("Orchard", 21, (3, 3)),
        ("Exchange", 42, (0, -3)),
        ("Crossing", 28, (5, -4)),
    ):
        scene = bpy.data.scenes[name]
        bpy.context.window.scene = scene
        plan = json.loads(scene["village_plan"])
        (roof,) = [o for o in scene.objects if o.get("village_asset") == "Hip"]
        mesh = bmesh.new()
        mesh.from_mesh(roof.data)
        assert all(e.is_manifold and e.is_contiguous for e in mesh.edges)
        mesh.free()
        n = len(plan["outline"])
        assert all(
            abs(f.normal.z - math.cos(math.radians(plan["pitch"]))) < 0.0001
            for f in list(roof.data.polygons)[:n]
        )
        assert not roof.ray_cast((*empty, 30), (0, 0, -1))[0]
        floors = [o for o in scene.objects if o.get("village_asset", "").startswith("Floor_")]
        assert len(floors) == (count if name != "Exchange" else count * 2 - 2)
        assert len({tuple(o.location) for o in floors}) == len(floors)
        assert all(roof.ray_cast((*o.location.xy, 30), (0, 0, -1))[0] for o in floors)
        if name == "Exchange":
            assert {int(o.location.y) for o in floors if o.location.z == 3 and o.location.x == -7} == {
                -5,
                -3,
                3,
                5,
            }
        mesh_count = len(bpy.data.meshes)
        for k in range(n):
            drag = resize.Drag(scene, 0, k)
            assert not drag.move(1), (name, k, drag.limit)
            drag.cancel()
            assert len(bpy.data.meshes) == mesh_count
            assert json.loads(scene["village_plan"]) == plan
    scene = bpy.data.scenes["Orchard"]
    bpy.context.window.scene = scene
    drag = resize.Drag(scene, 0, 3)
    assert not drag.slide(-0.32)
    assert drag.slide(2.2) and drag.delta == 2 and scene not in resize.previews
    assert drag.move(3) and drag.delta == 2
    drag.finish()
    assert json.loads(scene["village_plan"])["outline"][3] == [2, 0]
    sketch = bpy.data.meshes.new("Footprint")
    pts = [(-4, 0, 0), (0, 0, 0), (0, -4, 0), (6, -4, 0), (6, 2, 0), (2, 2, 0), (2, 4, 0), (-4, 4, 0)]
    sketch.from_pydata(pts, [], [list(reversed(range(len(pts))))])
    obj = bpy.data.objects.new("Sketch", sketch)
    scene.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.context.view_layer.update()
    assert bpy.ops.village.from_face(pitch=33, finish="Stone", tiles="Blue") == {"FINISHED"}
    new = bpy.context.window.scene
    assert new != scene and obj.name in scene.objects
    assert len(resize.controls(new)) == 8
    assert len([o for o in new.objects if o.get("village_asset") == "Floor_Brick"]) == 14
    assert json.loads(new["village_plan"])["pitch"] == 33
    print("Outline roofs, decks, all edge previews, limits and sketch passed")


def check_modes():
    import bmesh

    sys.path.insert(0, str(Path(bpy.data.filepath).with_name("village_resize.zip")))
    import village_resize as resize

    resize.register()
    check_slide(resize, bpy.data.scenes["Orchard"], 0, 1, "0:0:1:0", "0:0:5:0")

    def parts(scene):
        return {o["village_asset"]: o for o in scene.objects if "village_asset" in o}

    def inspect(scene, area):
        items = parts(scene)
        assert set(items) == {"Envelope Shell", "Envelope Slab", "Envelope Joinery", "Hip"}
        assert all("village_row" not in o for o in scene.objects)
        for key, obj in items.items():
            bm = bmesh.new()
            bm.from_mesh(obj.data)
            assert all(e.is_manifold and e.is_contiguous for e in bm.edges), (scene.name, key)
            assert bm.calc_volume(signed=True) > 0
            if key == "Envelope Slab":
                assert abs(bm.calc_volume() - 0.15 * area) < 0.0001
            bm.free()
        return items["Envelope Shell"]

    for name, area in (("Lodge", 10.7 * 6.2), ("Court", 96 - 4.4 * 4), ("OrchardFree", 84)):
        scene = bpy.data.scenes[name]
        bpy.context.window.scene = scene
        inspect(scene, area)
        for _, edge, _, _ in resize.controls(scene):
            drag = resize.Drag(scene, 0, edge)
            assert not drag.slide(0.125)
            drag.cancel()
    base = scene["village_plan"]
    meshes = len(bpy.data.meshes)

    def signature():
        return {key: tuple(tuple(v.co) for v in o.data.vertices) for key, o in parts(scene).items()}

    original = signature()
    first = None
    for _ in range(2):
        drag = resize.Drag(scene, 0, 1)
        assert not drag.slide(0.375)
        shell = inspect(scene, 87)
        assert max(v.co.x for v in shell.data.vertices) == 6.75
        assert min(v.co.x for v in shell.data.vertices) == -6
        # The doorway follows the centre of the longer facade and stays clear.
        for offset in (-0.72, -0.6, 0, 0.6, 0.72):
            hit = shell.ray_cast((0.375 + offset, -5, 1.5), (0, 1, 0), distance=2)[0]
            assert hit == (abs(offset) > 0.66)
        if first is None:
            first = signature()
        assert signature() == first and first != original
        assert drag.slide(-3) and signature() == first
        drag.cancel()
        assert signature() == original and scene["village_plan"] == base
        assert len(bpy.data.meshes) == meshes
    drag = resize.Drag(scene, 0, 1)
    drag.slide(0.375)
    drag.finish()
    assert json.loads(scene["village_plan"])["footprint"][1] == [6.75, -4]
    assert signature() == first and len(bpy.data.meshes) == meshes
    assert bpy.ops.village.offset_wall(edge=1, distance=-0.75) == {"FINISHED"}
    assert signature() == original
    assert bpy.ops.village.offset_wall(edge=1, distance=0.75) == {"FINISHED"}
    assert signature() == first
    # Draw a new off-grid face without touching the shipped examples on disk.
    sketch = bpy.data.meshes.new("Sketch")
    sketch.from_pydata([(0, 0, 0), (0, 4.2, 0), (7.7, 4.2, 0), (7.7, 0, 0)], [], [[0, 1, 2, 3]])
    obj = bpy.data.objects.new("Sketch", sketch)
    scene.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.context.view_layer.update()
    assert bpy.ops.village.from_face(mode="FREE", height=3.25, spacing=2.2) == {"FINISHED"}
    new = bpy.context.window.scene
    assert new != scene
    shell = inspect(new, 7.7 * 4.2)
    assert max(v.co.z for v in shell.data.vertices) == 3.25
    print("Both construction modes, metric drag, repeatability, geometry and free sketch passed")


def check_storeys():
    import math

    import bmesh

    sys.path.insert(0, str(Path(bpy.data.filepath).with_name("village_resize.zip")))
    import village_resize as resize

    resize.register()
    for name, count, rooms, h, depth in (("Weavers", 2, 2, 3, 10), ("Watch", 3, 3, 3.25, 13)):
        scene = bpy.data.scenes[name]
        bpy.context.window.scene = scene

        def inspect(scene=scene, count=count, rooms=rooms, h=h, depth=depth, name=name):
            bpy.context.view_layer.update()
            dg = bpy.context.evaluated_depsgraph_get()

            def world(u, v, z):
                return (u - 4, v - depth / 2, z) if name == "Weavers" else (depth / 2 - v, u - 4, z)

            for obj in scene.objects:
                if "village_asset" not in obj:
                    continue
                bm = bmesh.new()
                bm.from_mesh(obj.data)
                assert all(e.is_manifold and e.is_contiguous for e in bm.edges), obj.name
                bm.free()

            def check_point(u, v, z):
                p = world(u, v, z)
                hit, pos, *_ = scene.ray_cast(dg, (p[0], p[1], p[2] + 0.12), (0, 0, -1), distance=0.2)
                assert hit and abs(pos.z - z) < 0.005, (name, p, pos)
                assert not scene.ray_cast(dg, (p[0], p[1], p[2] + 0.05), (0, 0, 1), distance=2.05)[0], p

            for floor in range(count):
                # Walk a 60 cm wide straight path through every divider.
                for u in (3.7, 4, 4.3):
                    a, b = world(u, 0.55, floor * h + 1), world(u, depth - 0.55, floor * h + 1)
                    assert not scene.ray_cast(dg, a, Vector(b) - Vector(a), distance=depth - 1.1)[0]
                for i in range(1, rooms):
                    x, y, z = world(5.3, depth * i / rooms - 0.4, floor * h + 1)
                    assert scene.ray_cast(
                        dg, (x, y, z), (0, 1, 0) if name == "Weavers" else (-1, 0, 0), distance=0.8
                    )[0]
                if floor == count - 1:
                    continue
                n = math.ceil(h / 0.19)
                for k in range(-1, n + 1):
                    v = (depth - 0.28 * n) / 2 + (k + 0.5) * 0.28
                    for u in (0.65, 0.97, 1.29):
                        check_point(
                            u if name == "Weavers" else 8 - u,
                            v if name == "Weavers" else depth - v,
                            floor * h + min(k + 1, n) * h / n,
                        )

        inspect()
        before = len(bpy.data.meshes)
        plan = scene["village_plan"]
        drag = resize.Drag(scene, 0, 2 if name == "Weavers" else 3)
        assert not drag.slide(0.375)
        assert drag.slide(-4)
        drag.cancel()
        assert scene["village_plan"] == plan and len(bpy.data.meshes) == before
        assert bpy.ops.village.cutaway(floor=1) == {"FINISHED"}
        assert scene.collection.children[name + " · Floor 2"].hide_viewport
        assert bpy.ops.village.cutaway(floor=0) == {"FINISHED"}
        assert not scene.collection.children[name + " · Roof"].hide_viewport
        inspect()
    print("Both stair directions, every tread, landing, partition, headroom and cutaway passed")


if "--" in sys.argv:
    check_rig(*sys.argv[sys.argv.index("--") + 1 :])
elif "Weavers" in bpy.data.scenes:
    check_storeys()
elif "OrchardFree" in bpy.data.scenes:
    check_modes()
elif "Orchard" in bpy.data.scenes:
    check_outlines()
else:
    check_built()
    check_resize()
