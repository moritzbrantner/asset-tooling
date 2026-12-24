"""Greyhaven Outpost inn, an original scripted building for the existing pinned Blender script backend.

One run builds one part of the inn (#272, docs/greyhaven-inn.md). This file owns the layout every part shares, the
colliders, and the ceiling, roof and door, which are still factor-only materials without textures. The shell and the
furniture are simple meshes with baked maps (#970), built and baked by ``inn_rooms.py`` from the same layout.

Frame, shared by every part: metres, glTF right-handed +Y up, origin at the footprint's base
centre, front (the door wall) facing +Z. The footprint is 14 x 10 m and the ridge is at most
6 m high, the Outpost inn collider of mmorpg (id 101).

Parts:
- ``shell``: walls with the doorway and windows, timber framing, the floor and the threshold, plus
  an empty node ``door.hinge`` where the door's hinge sits when it is closed;
- ``ceiling``: the interior ceiling and its beams, hideable for interior views;
- ``roof``: the roof slopes, gables and ridge, hideable for interior views;
- ``door``: the door leaf with its hinge axis on the origin (+Y), closed along +X, and an empty
  node ``hinge`` at the origin;
- ``furniture``: the bar counter, back shelf, tables, chairs, stools, barrels and hearth, one named
  node per item; items of one model share its mesh;
- ``collision``: one axis-aligned box per collider, named ``collider.<tag>.<name>`` with the tags
  ``wall``, ``floor``, ``door`` (in the door's own frame) and ``furniture``.

The shell and furniture runs declare ``ROOM_INPUTS``: ``rooms`` (inn_rooms.py), ``garden`` (village_garden.py, the oak
and its helpers), ``common`` (kit_common.py), ``lodBake`` (lod_bake.py) and ``wood`` (the CC0 planks photograph).

Geometry is authored in glTF axes and converted to Blender's Z-up once (``to_blender``). No
randomness is used.
"""
import hashlib
import math

import bmesh
import bpy

PARTS = ("shell", "ceiling", "roof", "door", "furniture", "collision")
BAKED = ("shell", "furniture")
ROOM_INPUTS = {"rooms", "garden", "common", "lodBake", "wood"}
MATERIALS = {
    # name: (linear base colour, metallic, roughness)
    "plaster": ((.62, .57, .48), 0.0, .9),
    "timber": ((.13, .08, .045), 0.0, .78),
    "wood": ((.34, .22, .12), 0.0, .76),
    "shingle": ((.16, .12, .1), 0.0, .82),
    "iron": ((.29, .28, .27), 1.0, .48),
    "collider": ((.8, .1, .6), 0.0, 1.0),
}

# Layout (metres). Outer wall faces at x = +/-HX and z = +/-HZ.
HX, HZ, T = 6.8, 4.8, .3
IX, IZ = HX - T, HZ - T
WALL_H = 3.2
CEILING_Y, CEILING_T = 3.0, .08
FLOOR_T = .02
RIDGE_Y, EAVE_OUT = 6.0, .2
DOOR = {"x0": -.6, "x1": .6, "height": 2.2}
WINDOW = {"width": 1.0, "sill": 1.0, "head": 2.1}
WINDOWS = {"front": [-3.8, 3.8], "back": [-3.8, .6], "left": [1.6], "right": [1.0]}
LEAF = {"width": 1.18, "height": 2.17, "thickness": .06, "gap": .01}
# The hinge sits just inside the room's face of the doorway, so the open leaf lies along the inner wall.
HINGE = (DOOR["x0"], 0.0, IZ + .03)


def to_blender(point):
    x, y, z = point
    return (x, -z, y)


def chamfer_rect(u, v, c):
    return [(u, -v + c), (u, v - c), (u - c, v), (-u + c, v), (-u, v - c), (-u, -v + c), (-u + c, -v), (u - c, -v)]


class Builder:
    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.points = []
        self.materials = []

    def slot(self, material):
        if material not in self.materials:
            self.materials.append(material)
        return self.materials.index(material)

    def vert(self, point):
        self.points.append(point)
        return self.bm.verts.new(to_blender(point))

    def face(self, verts, material):
        self.bm.faces.new(verts).material_index = self.slot(material)

    def box(self, lo, hi, material):
        x0, y0, z0 = lo
        x1, y1, z1 = hi
        if not (x1 > x0 and y1 > y0 and z1 > z0):
            return
        v = [self.vert(p) for p in [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]]
        for quad in [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (1, 2, 6, 5), (0, 4, 7, 3)]:
            self.face([v[i] for i in quad], material)

    def beam(self, lo, hi, material, chamfer=.015):
        """A box whose four edges along its longest axis are chamfered."""
        size = [hi[i] - lo[i] for i in range(3)]
        axis = size.index(max(size))
        u_axis, v_axis = [i for i in range(3) if i != axis]
        cu, cv = (lo[u_axis] + hi[u_axis]) / 2, (lo[v_axis] + hi[v_axis]) / 2
        c = min(chamfer, size[u_axis] / 3, size[v_axis] / 3)
        rings = []
        for along in (lo[axis], hi[axis]):
            ring = []
            for u, v in chamfer_rect(size[u_axis] / 2, size[v_axis] / 2, c):
                point = [0.0, 0.0, 0.0]
                point[axis], point[u_axis], point[v_axis] = along, cu + u, cv + v
                ring.append(tuple(point))
            rings.append([self.vert(p) for p in ring])
        a, b = rings
        for i in range(8):
            j = (i + 1) % 8
            self.face([a[i], a[j], b[j], b[i]], material)
        self.face(list(reversed(a)), material)
        self.face(b, material)

    def cylinder(self, centre, radius, y0, y1, material, segments=12):
        """A vertical cylinder."""
        a, b = [[self.vert((centre[0] + radius * math.cos(2 * math.pi * i / segments), y, centre[1] + radius * math.sin(2 * math.pi * i / segments))) for i in range(segments)]
                for y in (y0, y1)]
        for i in range(segments):
            j = (i + 1) % segments
            self.face([a[i], b[i], b[j], a[j]], material)
        self.face(list(reversed(a)), material)
        self.face(b, material)


# -------------------------------------------------------- the factor-only parts

def ceiling(objects):
    b = Builder("inn.ceiling")
    b.box((-IX, CEILING_Y, -IZ), (IX, CEILING_Y + CEILING_T, IZ), "wood")
    x = -IX + .8
    while x < IX - .4:
        b.beam((x - .08, CEILING_Y - .2, -IZ), (x + .08, CEILING_Y, IZ), "timber")
        x += 1.6
    objects.append(b)
    return []


def roof(objects):
    b = Builder("inn.roof")
    run = HZ + EAVE_OUT
    thickness = .12
    # The underside meets the outer wall face at WALL_H and continues to the eave.
    eave_y = WALL_H - (RIDGE_Y - thickness - WALL_H) * EAVE_OUT / HZ
    x0, x1 = -HX - EAVE_OUT, HX + EAVE_OUT
    for sign in (-1, 1):
        # Slab from the eave to the ridge: lower and upper surfaces.
        lower = [(x0, eave_y, sign * run), (x1, eave_y, sign * run), (x1, RIDGE_Y - thickness, 0), (x0, RIDGE_Y - thickness, 0)]
        upper = [(x, y + thickness, z) for x, y, z in lower]
        lv, uv = [b.vert(p) for p in lower], [b.vert(p) for p in upper]
        b.face(lv[::-1] if sign > 0 else lv, "shingle")
        b.face(uv if sign > 0 else uv[::-1], "shingle")
        for i in range(4):
            j = (i + 1) % 4
            b.face([lv[i], lv[j], uv[j], uv[i]], "shingle")
        # Shingle courses: shallow steps across the slope.
        for k in range(1, 9):
            t = k / 9
            z = sign * run * (1 - t)
            y = eave_y + (RIDGE_Y - thickness - eave_y) * t + thickness
            b.beam((x0, y - .01, min(z, z + sign * .05)), (x1, y + .025, max(z, z + sign * .05)), "shingle", chamfer=.008)
    # Gables: plaster triangles above the side walls with a timber edge.
    for x in (-HX, HX):
        outline = [(-HZ, WALL_H), (HZ, WALL_H), (0, RIDGE_Y - thickness)]
        x0g, x1g = (x, x + T) if x < 0 else (x - T, x)
        a = [b.vert((x0g, y, z)) for z, y in outline]
        c = [b.vert((x1g, y, z)) for z, y in outline]
        b.face(a, "plaster")
        b.face(c[::-1], "plaster")
        for i in range(3):
            j = (i + 1) % 3
            b.face([a[i], a[j], c[j], c[i]], "plaster")
        b.beam((x - .2, WALL_H, -.1), (x + .2, RIDGE_Y - thickness - .05, .1), "timber")
    b.beam((x0, RIDGE_Y - .16, -.1), (x1, RIDGE_Y, .1), "timber")
    objects.append(b)
    return []


def door(objects):
    b = Builder("inn.door")
    w, h, t, gap = LEAF["width"], LEAF["height"], LEAF["thickness"], LEAF["gap"]
    planks = 6
    for i in range(planks):
        x0 = gap + w * i / planks
        b.beam((x0 + .002, FLOOR_T, -t / 2), (x0 + w / planks - .002, FLOOR_T + h, t / 2), "wood", chamfer=.006)
    for y in (.35, h - .35):
        b.beam((gap + .04, FLOOR_T + y - .07, t / 2), (gap + w - .04, FLOOR_T + y + .07, t / 2 + .03), "timber")
        b.beam((gap, FLOOR_T + y - .03, -t / 2 - .008), (gap + w * .8, FLOOR_T + y + .03, -t / 2), "iron", chamfer=.003)
        b.beam((gap, FLOOR_T + y - .03, t / 2 + .03), (gap + w * .8, FLOOR_T + y + .03, t / 2 + .038), "iron", chamfer=.003)
    b.cylinder((gap + w - .14, t / 2 + .05), .035, FLOOR_T + 1.0, FLOOR_T + 1.08, "iron", segments=10)
    b.cylinder((gap + w - .14, -t / 2 - .05), .035, FLOOR_T + 1.0, FLOOR_T + 1.08, "iron", segments=10)
    objects.append(b)
    return [("hinge", (0.0, 0.0, 0.0))]


# ----------------------------------------------------------- furniture layout

TABLES = [(-4.3, -2.2), (-4.3, 1.4), (-1.6, -1.2)]
TABLE = (1.4, .8, .76)
CHAIR = (.44, .44, .46, .96)
BAR = [((2.2, -3.4), (6.0, -2.8)), ((2.2, -2.8), (2.8, -1.6))]
BAR_H = 1.08
SHELF = ((2.4, -IZ), (6.3, -IZ + .32), 2.3)
STOOLS = [(3.2, -2.35), (4.2, -2.35), (5.2, -2.35)]
BARRELS = [(6.0, -1.9), (6.0, -1.1), (-6.0, 4.0), (-5.25, 4.05)]
BARREL = (.34, .9)
HEARTH = ((-IX, -1.0), (-IX + .6, 1.0), 1.25)


def chair_positions():
    out = []
    for t, (x, z) in enumerate(TABLES, start=1):
        for k, (dx, dz, facing) in enumerate([(-.38, -.62, 1), (.38, -.62, 1), (-.38, .62, -1), (.38, .62, -1)], start=1):
            out.append((f"chair.{t}.{k}", x + dx, z + dz, facing))
    return out


def furniture_items():
    """``(name, collider box min, collider box max)`` of every furniture item."""
    items = []
    for i, ((x0, z0), (x1, z1)) in enumerate(BAR, start=1):
        items.append((f"bar-counter.{i}", (x0, 0, z0), (x1, BAR_H + .04, z1)))
    (sx0, sz0), (sx1, sz1), sh = SHELF
    items.append(("back-shelf", (sx0, 0, sz0), (sx1, sh, sz1)))
    for t, (x, z) in enumerate(TABLES, start=1):
        w, d, h = TABLE
        items.append((f"table.{t}", (x - w / 2, 0, z - d / 2), (x + w / 2, h, z + d / 2)))
    for name, x, z, _ in chair_positions():
        w, d, _, back = CHAIR
        items.append((name, (x - w / 2, 0, z - d / 2), (x + w / 2, back, z + d / 2)))
    for i, (x, z) in enumerate(STOOLS, start=1):
        items.append((f"stool.{i}", (x - .19, 0, z - .19), (x + .19, .72, z + .19)))
    r, h = BARREL
    for i, (x, z) in enumerate(BARRELS, start=1):
        items.append((f"barrel.{i}", (x - r * 1.08, 0, z - r * 1.08), (x + r * 1.08, h, z + r * 1.08)))
    (hx0, hz0), (hx1, hz1), hh = HEARTH
    items.append(("hearth", (hx0, 0, hz0), (hx1, hh, hz1)))
    return items


def layout():
    """What inn_rooms.py builds the shell and the furniture from."""
    names = ("HX", "HZ", "T", "IX", "IZ", "WALL_H", "CEILING_Y", "FLOOR_T", "DOOR", "WINDOW", "WINDOWS")
    return {**{name: globals()[name] for name in names}, "SEAT": CHAIR[2], "ITEMS": furniture_items(),
            "FACING": {name: facing for name, _, _, facing in chair_positions()}}


# ------------------------------------------------------------------- colliders

def collision(objects):
    def collider(tag, name, lo, hi):
        b = Builder(f"collider.{tag}.{name}")
        b.box(lo, hi, "collider")
        objects.append(b)

    collider("wall", "front.left", (-HX, 0, IZ), (DOOR["x0"], WALL_H, HZ))
    collider("wall", "front.right", (DOOR["x1"], 0, IZ), (HX, WALL_H, HZ))
    collider("wall", "front.lintel", (DOOR["x0"], DOOR["height"], IZ), (DOOR["x1"], WALL_H, HZ))
    collider("wall", "back", (-HX, 0, -HZ), (HX, WALL_H, -IZ))
    collider("wall", "left", (-HX, 0, -IZ), (-IX, WALL_H, IZ))
    collider("wall", "right", (IX, 0, -IZ), (HX, WALL_H, IZ))
    collider("floor", "interior", (-IX, 0, -IZ), (IX, FLOOR_T, IZ))
    w, h, t, gap = LEAF["width"], LEAF["height"], LEAF["thickness"], LEAF["gap"]
    collider("door", "leaf", (gap, FLOOR_T, -t / 2), (gap + w, FLOOR_T + h, t / 2))
    for name, lo, hi in furniture_items():
        collider("furniture", name, lo, hi)
    return []


BUILDERS = {"ceiling": ceiling, "roof": roof, "door": door, "collision": collision}


def material(name):
    colour, metallic, roughness = MATERIALS[name]
    result = bpy.data.materials.new(name)
    result.use_nodes = True
    shader = result.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*colour, 1)
    shader.inputs["Metallic"].default_value = metallic
    shader.inputs["Roughness"].default_value = roughness
    return result


def validate(p, inputs):
    if type(p) is not dict or set(p) != {"schemaVersion", "part"}:
        raise ValueError("inn requires exactly schemaVersion and part")
    if type(p["schemaVersion"]) is not int or p["schemaVersion"] != 1:
        raise ValueError("inn schemaVersion must be 1")
    if p["part"] not in PARTS:
        raise ValueError("inn part must be one of " + ", ".join(PARTS))
    expected = ROOM_INPUTS if p["part"] in BAKED else set()
    if set(inputs) != expected:
        raise ValueError(f"the inn's {p['part']} takes exactly the inputs {sorted(expected)}")


def add_empties(empties):
    for name, point in empties:
        empty = bpy.data.objects.new(name, None)
        empty.location = to_blender(point)
        bpy.context.scene.collection.objects.link(empty)
        empty.select_set(True)


def export(output_path, baked):
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True,
        export_yup=True, export_texcoords=baked, export_normals=True, export_tangents=False,
        export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=baked)


def generate_baked(output_path, part, inputs):
    """The shell or the furniture: a simple mesh with one material of baked maps (inn_rooms.py)."""
    rooms, common = inputs.load_source("rooms"), inputs.load_source("common")
    rooms["use"](layout(), inputs.load_source("garden"), common)
    objects, baked = rooms["build"](part, bpy.context.scene.collection, inputs["wood"], inputs.load_source("lodBake"))
    bpy.ops.object.select_all(action="DESELECT")
    empties = [("door.hinge", HINGE)] if part == "shell" else []
    add_empties(empties)
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.update()
    export(output_path, True)
    corners = [obj.matrix_world @ v.co for obj in objects for v in obj.data.vertices]
    points = [(p.x, p.z, -p.y) for p in corners]
    return {"triangleCount": sum(len(face.vertices) - 2 for obj in objects for face in obj.data.polygons),
            "uniqueTriangleCount": sum(len(face.vertices) - 2 for data in {obj.data for obj in objects} for face in data.polygons),
            "nodes": sorted([obj.name for obj in objects] + [name for name, _ in empties]),
            "bounds": {"min": [round(min(p[i] for p in points), 6) for i in range(3)], "max": [round(max(p[i] for p in points), 6) for i in range(3)]},
            "materials": sorted({slot.name for obj in objects for slot in obj.data.materials}), **baked}


def generate_plain(output_path, part):
    materials = {}
    builders = []
    empties = BUILDERS[part](builders)
    bpy.ops.object.select_all(action="DESELECT")
    triangles, geometry, lows, highs, nodes = 0, b"", [math.inf] * 3, [-math.inf] * 3, []
    for builder in builders:
        bm = builder.bm
        if part != "collision":
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bmesh.ops.triangulate(bm, faces=bm.faces, quad_method="FIXED", ngon_method="EAR_CLIP")
        for face in bm.faces:
            face.smooth = False
        triangles += len(bm.faces)
        mesh = bpy.data.meshes.new(f"{builder.name}-geometry")
        bm.to_mesh(mesh)
        bm.free()
        for name in builder.materials:
            mesh.materials.append(materials.setdefault(name, material(name)))
        obj = bpy.data.objects.new(builder.name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        for point in builder.points:
            for i in range(3):
                lows[i], highs[i] = min(lows[i], point[i]), max(highs[i], point[i])
        geometry += builder.name.encode("ascii") + b"\n"
        geometry += b"".join(float(c).hex().encode("ascii") + b"\n" for v in mesh.vertices for c in v.co)
        geometry += b"".join((",".join(str(i) for i in f.vertices) + ":" + str(f.material_index) + "\n").encode("ascii") for f in mesh.polygons)
        nodes.append(builder.name)
    add_empties(empties)
    export(output_path, False)
    return {"triangleCount": triangles, "nodes": sorted(nodes + [name for name, _ in empties]),
            "bounds": {"min": [round(c, 6) for c in lows], "max": [round(c, 6) for c in highs]},
            "materials": sorted(materials), "geometrySha256": hashlib.sha256(geometry).hexdigest()}


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    part = arguments["part"]
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    built = generate_baked(output_path, part, inputs) if part in BAKED else generate_plain(output_path, part)
    return {"recipe": "greyhaven-inn-v1", "parameters": arguments, "part": part, "unit": "meter",
            "axes": "right-handed-y-up", "origin": "footprint-base-center", "facing": "+Z", **built}
