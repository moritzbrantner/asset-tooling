"""What Tidefall's recipes share (docs/tidefall-kit.md): simple shapes on named bones, a painted look and its bake.

``tidefall_figures.py``, ``tidefall_structures.py`` and ``tidefall_scenery.py`` declare this file as the Python input
``shapes`` and call ``use(inputs.load_source("shapes"))``.

Everything is written in glTF's frame: metres, +Y up, a face looks along +Z, its left is +X. A ``Shape`` is a handful of
tubes, lathes, plates and sheets with a paint per face and bone weights per vertex. ``paint_bake`` joins a game mesh and
its ``detail`` (rivets, seams, straps, faces, strands: seen, never shipped as triangles), unwraps the game mesh into one
atlas and bakes the paint and the normals of the rounded, detailed source onto it.

The paint is what a brush would do: the flat colour, darker in the creases, cooler from below and lighter from above, light
on the worn edges, and a figure that grows brighter towards its head, where the player looks.
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

X, Y, Z = np.eye(3)


def v(*p):
    return np.array(p, float)


def unit(a):
    a = np.asarray(a, float)
    n = np.linalg.norm(a)
    return a / n if n > 1e-9 else a


def turn(axis, degrees):
    """A 3x3 turn about an axis."""
    return np.array(Matrix.Rotation(math.radians(degrees), 3, Vector(unit(axis))))


def smooth(t):
    t = min(1.0, max(0.0, t))
    return t * t * (3 - 2 * t)


def to_blender(p):
    p = np.asarray(p, float)
    return np.stack([p[..., 0], -p[..., 2], p[..., 1]], -1)


def srgb(value):
    c = [((value >> s) & 255) / 255 for s in (16, 8, 0)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


class Shape:
    """Faces with a paint each, on vertices with bone weights."""

    def __init__(self):
        self.P, self.W, self.F, self.M, self.S = [], [], [], [], []
        self.at = np.eye(4)

    # -- placing

    def placed(self, origin=(0, 0, 0), rotation=None, scale=1.0):
        """What follows is drawn in this frame, until the next call."""
        self.at = np.eye(4)
        self.at[:3, :3] = (np.eye(3) if rotation is None else rotation) * scale
        self.at[:3, 3] = origin
        return self

    def vertex(self, p, w):
        self.P.append(self.at[:3, :3] @ np.asarray(p, float) + self.at[:3, 3])
        self.W.append({w: 1.0} if isinstance(w, str) else dict(w))
        return len(self.P) - 1

    def face(self, ids, paint, soft=True):
        self.F.append(tuple(ids))
        self.M.append(paint)
        self.S.append(soft)

    # -- building

    def ring(self, centre, a, b, n, w, square=0.0, start=0.0):
        """``n`` points round ``centre`` on the ellipse of the half axes ``a`` and ``b``; ``square`` pushes it out to a box."""
        out = []
        for i in range(n):
            t = math.tau * (i + start) / n
            c, s = math.cos(t), math.sin(t)
            k = 1.0 + square * (1 / max(abs(c), abs(s)) - 1)
            out.append(self.vertex(np.asarray(centre) + np.asarray(a) * c * k + np.asarray(b) * s * k, w))
        return out

    def bridge(self, a, b, paint, soft=True):
        n = len(a)
        for i in range(n):
            j = (i + 1) % n
            self.face((a[i], a[j], b[j], b[i]), paint, soft)

    def cap(self, ring, paint, tip=None, w=None, flip=False, soft=True):
        """Closes a ring, flat or to a tip."""
        ids = list(ring)
        if tip is None:
            self.face(ids[::-1] if flip else ids, paint, soft)
            return
        t = self.vertex(tip, w)
        n = len(ids)
        for i in range(n):
            a, b = ids[i], ids[(i + 1) % n]
            self.face((b, a, t) if flip else (a, b, t), paint, soft)

    def tube(self, stations, paint, n=8, side=None, caps=(True, True), square=0.0, start=0.0, soft=True):
        """A limb through ``stations`` of (centre, (half width, half depth), weight). ``side`` is where the width points;
        ``paint`` may be one a span."""
        centres = [np.asarray(s[0], float) for s in stations]
        rings = []
        for i, (c, r, w) in enumerate(stations):
            r = (r, r) if np.isscalar(r) else r
            d = unit(centres[min(i + 1, len(centres) - 1)] - centres[max(i - 1, 0)])
            want = np.asarray(side if side is not None else (Z if abs(d[1]) > 0.9 else Y), float)
            a = unit(want - d * (want @ d))
            b = np.cross(d, a)
            rings.append(self.ring(c, a * r[0], b * r[1], n, w, square, start))
        paints = paint if isinstance(paint, (list, tuple)) else [paint] * (len(rings) - 1)
        for k in range(len(rings) - 1):
            self.bridge(rings[k], rings[k + 1], paints[k], soft)
        if caps[0]:
            self.cap(rings[0], paints[0], flip=True, soft=False)
        if caps[1]:
            self.cap(rings[-1], paints[-1], soft=False)
        return rings

    def lathe(self, profile, paint, w, n=12, caps=(True, True), soft=True, start=0.0, squash=1.0):
        """Turns (radius, height) about this frame's Y. A radius of 0 makes a tip."""
        rings = []
        for r, y in profile:
            rings.append(self.vertex((0, y, 0), w) if r <= 1e-6 else self.ring((0, y, 0), Z * r, X * r * squash, n, w, 0.0, start))
        paints = paint if isinstance(paint, (list, tuple)) else [paint] * (len(rings) - 1)
        for k in range(len(rings) - 1):
            a, b = rings[k], rings[k + 1]
            if isinstance(a, int) and isinstance(b, int):
                continue
            if isinstance(a, int):
                for i in range(n):
                    self.face((a, b[(i + 1) % n], b[i]), paints[k], soft)
            elif isinstance(b, int):
                for i in range(n):
                    self.face((a[i], a[(i + 1) % n], b), paints[k], soft)
            else:
                self.bridge(a, b, paints[k], soft)
        if caps[0] and not isinstance(rings[0], int):
            self.cap(rings[0], paints[0], flip=True, soft=False)
        if caps[1] and not isinstance(rings[-1], int):
            self.cap(rings[-1], paints[-1], soft=False)

    def ball(self, centre, r, paint, w, n=8, rows=5, rotation=None):
        r = np.broadcast_to(np.asarray(r, float), (3,))
        frame = np.eye(3) if rotation is None else rotation
        before = self.at.copy()
        self.at = before @ np.block([[frame * r, np.asarray(centre, float)[:, None]], [np.zeros((1, 3)), np.ones((1, 1))]])
        self.lathe([(math.sin(math.pi * k / rows), -math.cos(math.pi * k / rows)) if 0 < k < rows else (0, -1 if k == 0 else 1) for k in range(rows + 1)], paint, w, n)
        self.at = before

    def box(self, centre, size, paint, w, rotation=None, taper=1.0, soft=False):
        """``taper`` narrows its top."""
        frame = np.eye(3) if rotation is None else rotation
        h = np.asarray(size, float) / 2
        ids = []
        for y in (-1, 1):
            k = 1.0 if y < 0 else taper
            for x, z in ((-1, -1), (-1, 1), (1, 1), (1, -1)):
                ids.append(self.vertex(np.asarray(centre) + frame @ (h * (x * k, y, z * k)), w))
        self.face(ids[:4][::-1], paint, soft)
        self.face(ids[4:], paint, soft)
        for i in range(4):
            j = (i + 1) % 4
            self.face((ids[i], ids[j], ids[4 + j], ids[4 + i]), paint, soft)

    def plate(self, outline, thickness, paint, w, rotation=None, origin=(0, 0, 0), edge=None, bevel=0.0):
        """A flat outline in its XY plane, ``thickness`` along Z; ``bevel`` draws both faces in, as a blade's."""
        frame = np.eye(3) if rotation is None else rotation
        pts = [np.asarray(p, float) for p in outline]
        area = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:] + pts[:1]))
        pts = pts if area > 0 else pts[::-1]
        mid = sum(pts) / len(pts)
        weight = w if callable(w) else (lambda p: w)
        o = np.asarray(origin, float)

        def layer(z, inwards):
            return [self.vertex(o + frame @ v(*(p + (mid - p) * inwards), z), weight(p)) for p in pts]
        front = layer(thickness / 2, bevel)
        back = layer(-thickness / 2, bevel)
        self.face(front, paint, False)
        self.face(back[::-1], paint, False)
        if bevel:
            rim = layer(0, 0)
            self.bridge(rim, front, edge or paint, False)
            self.bridge(back, rim, edge or paint, False)
        else:
            self.bridge(back, front, edge or paint, False)

    def sheet(self, grid, paint, weights, thickness=0.02, border=None):
        """Cloth: ``grid[row][column]`` of points seen from outside, ``weights[row][column]``. Columns run to the figure's
        left when it is seen from the front, rows run down."""
        rows, cols = len(grid), len(grid[0])
        P = np.array(grid, float)
        N = np.zeros_like(P)
        for r in range(rows):
            for c in range(cols):
                du = P[r, min(c + 1, cols - 1)] - P[r, max(c - 1, 0)]
                dv = P[min(r + 1, rows - 1), c] - P[max(r - 1, 0), c]
                N[r, c] = unit(np.cross(dv, du))
        outer = [[self.vertex(P[r, c], weights[r][c]) for c in range(cols)] for r in range(rows)]
        inner = [[self.vertex(P[r, c] - N[r, c] * thickness, weights[r][c]) for c in range(cols)] for r in range(rows)]
        for r in range(rows - 1):
            for c in range(cols - 1):
                p = border if border and (r == rows - 2) else paint
                self.face((outer[r][c], outer[r + 1][c], outer[r + 1][c + 1], outer[r][c + 1]), p)
                self.face((inner[r][c], inner[r][c + 1], inner[r + 1][c + 1], inner[r + 1][c]), paint + ".in" if paint + ".in" in PAINTS else paint)
        edge = border or paint
        for r in range(rows - 1):
            self.face((outer[r + 1][0], outer[r][0], inner[r][0], inner[r + 1][0]), edge, False)
            self.face((outer[r][-1], outer[r + 1][-1], inner[r + 1][-1], inner[r][-1]), edge, False)
        for c in range(cols - 1):
            self.face((outer[0][c], outer[0][c + 1], inner[0][c + 1], inner[0][c]), edge, False)
            self.face((outer[-1][c + 1], outer[-1][c], inner[-1][c], inner[-1][c + 1]), edge, False)

    def mirrored(self, other):
        """Another shape's mirror image, its ``_l`` bones for ``_r``."""
        base = len(self.P)

        def swap(name):
            return name[:-2] + ("_r" if name.endswith("_l") else "_l") if name.endswith(("_l", "_r")) else name
        self.P += [p * (-1, 1, 1) for p in other.P]
        self.W += [{swap(k): x for k, x in w.items()} for w in other.W]
        self.F += [tuple(base + i for i in f[::-1]) for f in other.F]
        self.M += other.M
        self.S += other.S

    def add(self, other):
        base = len(self.P)
        self.P += [self.at[:3, :3] @ p + self.at[:3, 3] for p in other.P]
        self.W += other.W
        self.F += [tuple(base + i for i in f) for f in other.F]
        self.M += other.M
        self.S += other.S

    # -- to Blender

    def object(self, name, armature=None, materials=None):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(to_blender(np.array(self.P)).tolist(), [], self.F)
        order = sorted(set(self.M))
        for paint in order:
            mesh.materials.append((materials or {}).get(paint) or painted(paint))
        mesh.polygons.foreach_set("material_index", [order.index(m) for m in self.M])
        mesh.polygons.foreach_set("use_smooth", self.S)
        mesh.validate()
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        if armature:
            for bone in sorted({b for w in self.W for b in w}):
                group = obj.vertex_groups.new(name=bone)
                for i, w in enumerate(self.W):
                    if w.get(bone, 0) > 1e-4:
                        group.add([i], w[bone] / sum(w.values()), "REPLACE")
            obj.parent = armature
            obj.modifiers.new("Armature", "ARMATURE").object = armature
        return obj


# ---------------------------------------------------------------- paint

# name: (sRGB, kind). Set by a recipe with ``use_paints``.
PAINTS = {}
# What each kind does with its colour: how dark creases and undersides get, how much worn edges shine, how strong the
# brush's streaks are and which way they run, how wide the rounding of an edge is (m).
KINDS = {
    "cloth": dict(crease=0.62, under=0.40, edge=0.16, streak=0.10, along=(6, 6, 2.0), round=0.014),
    "leather": dict(crease=0.62, under=0.36, edge=0.30, streak=0.14, along=(9, 9, 9), round=0.010),
    "metal": dict(crease=0.60, under=0.30, edge=0.75, streak=0.10, along=(14, 14, 5), round=0.010, sheen=0.34),
    "wood": dict(crease=0.60, under=0.34, edge=0.28, streak=0.34, along=(30, 30, 2.2), round=0.010),
    "hair": dict(crease=0.60, under=0.40, edge=0.20, streak=0.42, along=(34, 34, 4.0), round=0.012),
    "skin": dict(crease=0.50, under=0.34, edge=0.05, streak=0.05, along=(5, 5, 5), round=0.020),
    "stone": dict(crease=0.62, under=0.34, edge=0.42, streak=0.26, along=(3.2, 3.2, 3.2), round=0.030),
    "leaf": dict(crease=0.55, under=0.45, edge=0.15, streak=0.20, along=(5, 5, 5), round=0.012),
    "flat": dict(crease=0.25, under=0.0, edge=0.0, streak=0.0, along=(5, 5, 5), round=0.004),
}
# How much darker a figure's feet are than its head: (height in metres at which it is whole, share at the ground).
GROUND = [1.0, 0.72]
CREASE = [0.32]


def use_paints(paints, height=1.0, foot=0.72, crease=0.32):
    PAINTS.clear()
    PAINTS.update(paints)
    GROUND[:] = [height, foot]
    CREASE[:] = [crease]


def painted(name):
    """The material a paint is baked from: an emission of the colour the brush leaves, and normals rounded at the edges."""
    known = bpy.data.materials.get(f"paint.{name}")
    if known:
        return known
    colour, kind = PAINTS[name][:2]
    k = dict(KINDS[kind], **(PAINTS[name][2] if len(PAINTS[name]) > 2 else {}))
    mat = bpy.data.materials.new(f"paint.{name}")
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()

    def node(kind, **values):
        n = tree.nodes.new(kind)
        for key, value in values.items():
            if key.startswith("_"):
                setattr(n, key[1:], value)
                continue
            target = n.inputs[int(key[1:])] if key[1:].isdigit() else n.inputs[key.replace("_", " ")]
            if isinstance(value, bpy.types.NodeSocket):
                tree.links.new(value, target)
            else:
                target.default_value = value
        return n

    def math_(op, a, b=0.0, clamp=False):
        return node("ShaderNodeMath", _operation=op, _use_clamp=clamp, i0=a, i1=b).outputs[0]

    def blend(mode, share, a, b):
        n = node("ShaderNodeMix", _data_type="RGBA", _blend_type=mode)
        sockets = [s for s in n.inputs if s.enabled]
        for s, value in zip(sockets, (share, a, b)):
            if isinstance(value, bpy.types.NodeSocket):
                tree.links.new(value, s)
            else:
                s.default_value = value
        return next(s for s in n.outputs if s.enabled)

    geometry = node("ShaderNodeNewGeometry")
    bevel = node("ShaderNodeBevel", _samples=6, Radius=k["round"])
    normal = node("ShaderNodeSeparateXYZ", i0=bevel.outputs[0])
    place = node("ShaderNodeSeparateXYZ", i0=geometry.outputs["Position"])
    base = (*srgb(colour), 1.0)
    # Streaks of the brush.
    stretched = node("ShaderNodeVectorMath", _operation="MULTIPLY", i0=geometry.outputs["Position"], i1=k["along"]).outputs[0]
    streak = node("ShaderNodeTexNoise", Vector=stretched, Scale=1.6, Detail=3.0, Roughness=0.6).outputs[0]
    tone = math_("ADD", 1.0 - k["streak"], math_("MULTIPLY", streak, 2 * k["streak"]))
    # From above lighter, from below darker and cooler.
    up = math_("ADD", 0.5, math_("MULTIPLY", normal.outputs[2], 0.5))
    tone = math_("MULTIPLY", tone, math_("ADD", 1.0 - k["under"], math_("MULTIPLY", up, k["under"] * 1.35)))
    if "sheen" in k:
        # Metal: a bright band where it would show the sky, a dark one where it would show the ground.
        band = node("ShaderNodeMapRange", Value=normal.outputs[2], From_Min=-0.05, From_Max=0.35, To_Min=1.0 - k["sheen"], To_Max=1.0 + k["sheen"] * 0.6, _interpolation_type="SMOOTHSTEP").outputs[0]
        tone = math_("MULTIPLY", tone, band)
    height = node("ShaderNodeMapRange", Value=place.outputs[2], From_Min=0.0, From_Max=GROUND[0], To_Min=GROUND[1], To_Max=1.0, _interpolation_type="SMOOTHSTEP").outputs[0]
    if kind != "flat":
        tone = math_("MULTIPLY", tone, height)
    occlusion = node("ShaderNodeAmbientOcclusion", _samples=12, Distance=CREASE[0]).outputs["AO"]
    dark = math_("MULTIPLY", math_("SUBTRACT", 1.0, occlusion), k["crease"], True)
    colour_ = blend("MULTIPLY", 1.0, base, node("ShaderNodeCombineColor", Red=tone, Green=tone, Blue=tone).outputs[0])
    # Creases go towards a dark violet instead of grey.
    colour_ = blend("MIX", dark, colour_, blend("MULTIPLY", 1.0, colour_, (0.16, 0.13, 0.26, 1.0)))
    if k["edge"]:
        flat = node("ShaderNodeVectorMath", _operation="DOT_PRODUCT", i0=bevel.outputs[0], i1=geometry.outputs["Normal"]).outputs["Value"]
        worn = node("ShaderNodeMapRange", Value=flat, From_Min=0.99, From_Max=0.86, To_Min=0.0, To_Max=1.0).outputs[0]
        worn = math_("MULTIPLY", math_("MULTIPLY", worn, occlusion), math_("MULTIPLY", k["edge"], math_("ADD", 0.35, streak)), True)
        light = tuple(min(1.0, c * 1.5 + 0.10) for c in base[:3])
        colour_ = blend("MIX", worn, colour_, (*light, 1.0))
    glow = node("ShaderNodeEmission", Color=colour_)
    lit = node("ShaderNodeBsdfDiffuse", Normal=bevel.outputs[0])
    out = node("ShaderNodeOutputMaterial")
    out.name = "Out"
    glow.name, lit.name = "Glow", "Lit"
    tree.links.new(glow.outputs[0], out.inputs[0])
    return mat


def show(which):
    """Every paint shows its colour (``Glow``) or takes light with its rounded normals (``Lit``)."""
    for mat in bpy.data.materials:
        if mat.name.startswith("paint.") and mat.node_tree.nodes.get("Out"):
            tree = mat.node_tree
            tree.links.new(tree.nodes[which].outputs[0], tree.nodes["Out"].inputs[0])


def select(objects, active):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = active


def image_of(name, size, colour):
    image = bpy.data.images.new(name, size, size, alpha=False, float_buffer=False)
    image.colorspace_settings.name = "sRGB" if colour else "Non-Color"
    if not colour:
        image.generated_color = (0.5, 0.5, 1.0, 1.0)
    return image


def cycles(samples):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = False
    scene.cycles.seed = 7
    scene.view_settings.view_transform = "Standard"
    scene.render.bake.use_selected_to_active = True
    scene.render.bake.margin = 8


def unwrap(objects, margin=0.006, angle=60):
    """One atlas for all of them, at one density."""
    select(objects, objects[0])
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(angle), island_margin=margin, area_weight=0.0, scale_to_bounds=False)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(margin=margin, rotate=True)
    bpy.ops.object.mode_set(mode="OBJECT")


def paint_bake(lows, details, name, size, normal_size=None, samples=24, extrusion=0.018, roughness=0.75, grow=None):
    """Bakes ``lows`` and what lies on them (``details``) onto the ``lows``, which take the one material ``name``.

    ``grow(obj)`` scales the UVs of what deserves more texels before packing."""
    unwrap(lows)
    if grow:
        grow(lows)
        select(lows, lows[0])
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.select_all(action="SELECT")
        bpy.ops.uv.pack_islands(margin=0.006, rotate=True)
        bpy.ops.object.mode_set(mode="OBJECT")
    for low in lows:
        # The bake, the tangents and the game see the same triangles.
        mesh = bmesh.new()
        mesh.from_mesh(low.data)
        bmesh.ops.triangulate(mesh, faces=mesh.faces)
        mesh.to_mesh(low.data)
        mesh.free()
    source = []
    for low in lows:
        copy = low.copy()
        copy.data = low.data.copy()
        bpy.context.scene.collection.objects.link(copy)
        source.append(copy)
    source += details
    colour, normal = image_of(f"{name}.colour", size, True), image_of(f"{name}.normal", normal_size, False) if normal_size else None
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = True
    tree = mat.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = 0.0
    picture = tree.nodes.new("ShaderNodeTexImage")
    picture.image = colour
    relief = None
    if normal:
        relief = tree.nodes.new("ShaderNodeTexImage")
        relief.image = normal
    for low in lows:
        low.data.materials.clear()
        low.data.materials.append(mat)
        low.data.polygons.foreach_set("material_index", [0] * len(low.data.polygons))
    cycles(samples)
    bake = bpy.context.scene.render.bake
    bake.cage_extrusion, bake.max_ray_distance = extrusion, extrusion * 2.5

    # One target for all of them: a bake builds its scene once.
    copies = []
    for low in lows:
        copy = low.copy()
        copy.data = low.data.copy()
        bpy.context.scene.collection.objects.link(copy)
        copies.append(copy)
    if len(copies) > 1:
        select(copies, copies[0])
        bpy.ops.object.join()
    onto = bpy.context.view_layer.objects.active if len(copies) > 1 else copies[0]

    def run(kind, target, light):
        show(light)
        tree.nodes.active = target
        select([*source, onto], onto)
        bpy.ops.object.bake(type=kind, use_clear=True, margin=8)
    run("EMIT", picture, "Glow")
    if normal:
        run("NORMAL", relief, "Lit")
        bend = tree.nodes.new("ShaderNodeNormalMap")
        tree.links.new(relief.outputs[0], bend.inputs["Color"])
        tree.links.new(bend.outputs[0], shader.inputs["Normal"])
    tree.links.new(picture.outputs[0], shader.inputs["Base Color"])
    for image in (colour, normal):
        if image:
            image.file_format = "PNG"
            image.pack()
    for obj in (*source, onto):
        bpy.data.objects.remove(obj)
    return mat


def glowing(name, colour):
    """What shines by itself: a material without a texture."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = True
    shader = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    shader.inputs["Base Color"].default_value = (*srgb(colour), 1)
    shader.inputs["Emission Color"].default_value = (*srgb(colour), 1)
    shader.inputs["Emission Strength"].default_value = 1.0  # how strongly is the game's matter: `light` in the descriptor
    shader.inputs["Roughness"].default_value = 0.4
    return mat


def armature(name, bones):
    """``bones``: name to (parent, head, tail) in rest."""
    data = bpy.data.armatures.new(name)
    rig = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(rig)
    select([rig], rig)
    bpy.ops.object.mode_set(mode="EDIT")
    for bone, (parent, head, tail) in bones.items():
        made = data.edit_bones.new(bone)
        made.head, made.tail = to_blender(head).tolist(), to_blender(tail).tolist()
        if parent:
            made.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    return rig


def export(path, objects, animations=False, skins=True, tangents=True):
    select(objects, objects[0])
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True, export_normals=True, export_tangents=tangents,
        export_vertex_color="NONE", export_image_format="AUTO", export_skins=skins, export_influence_nb=4, export_def_bones=False, export_morph=False,
        export_animations=animations, export_animation_mode="NLA_TRACKS", export_force_sampling=True, export_optimize_animation_size=True,
        export_cameras=False, export_lights=False, export_extras=False)


def triangles(obj):
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def fresh():
    bpy.ops.wm.read_factory_settings(use_empty=True)
