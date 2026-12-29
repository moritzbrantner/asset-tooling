"""The animation kit's mannequin (docs/humanoid-animations.md#the-mannequin): a light, neutral figure on the shared
humanoid rig, so a clip can be seen without a game's character.

``target`` is the generic body on that rig (docs/humanoid-bodies.md). The mannequin is built along the bones, not cut from
the body: every part is a tube of a few rings (three round an elbow and a knee), and each ring takes its shape from the body
by rays cast outwards from the bone. The weights are the body's own at the nearest point, so the joints bend as the body's do.
The limbs start inside the trunk, as a jointed wooden figure's do. One material; the colours are vertex colours: the figure's
left is cool and its right is warm, so a crossed leg can be told apart.

``arguments``: ``schemaVersion`` 1 and ``figure`` (``male`` or ``female``, for the observations only).
"""
import math

import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.interpolate import poly_3d_calc

MATERIAL = "humanoid-mannequin"
UP = Vector((0, 0, 1))
AHEAD = Vector((0, -1, 0))
COLOURS = {
    "trunk": (.62, .61, .58), "hips": (.36, .37, .39), "head": (.70, .68, .64), "face": (.30, .32, .35), "chest": (.74, .73, .69),
    "l": (.27, .43, .56), "r": (.66, .42, .24), "l.end": (.14, .25, .35), "r.end": (.42, .24, .12),
}
FINGERS = ("index", "middle", "ring", "pinky", "thumb")


class Source:
    """The body at rest: its surface per region, its weights and its joints."""

    def __init__(self, objects):
        self.rig = next(o for o in objects if o.type == "ARMATURE")
        self.at = {b.name: self.rig.matrix_world @ b.head_local for b in self.rig.data.bones}
        self.regions = {}
        everything = ([], [], [])
        for o in objects:
            if o.type != "MESH" or not o.vertex_groups or o.name in ("Eyes", "Eyebrows"):
                continue
            name = o.name if o.name.startswith("body.") else "head"
            o.data.calc_loop_triangles()
            verts = [o.matrix_world @ v.co for v in o.data.vertices]
            faces = [tuple(t.vertices) for t in o.data.loop_triangles]
            groups = {g.index: g.name for g in o.vertex_groups}
            weights = [{groups[g.group]: g.weight for g in v.groups if g.weight > 0} for v in o.data.vertices]
            self.regions[name] = (verts, faces)
            base = len(everything[0])
            everything[0].extend(verts)
            everything[1].extend(tuple(i + base for i in f) for f in faces)
            everything[2].extend(weights)
        self.verts, self.faces, self.weights = everything
        self.tree = BVHTree.FromPolygons(self.verts, self.faces)
        self.trees = {}

    def surface(self, names):
        if names not in self.trees:
            verts, faces = [], []
            for name in names:
                v, f = self.regions[name]
                faces += [tuple(i + len(verts) for i in t) for t in f]
                verts += v
            self.trees[names] = BVHTree.FromPolygons(verts, faces)
        return self.trees[names]

    def weight(self, point):
        """The body's weights at the nearest point of its surface."""
        near, _, face, _ = self.tree.find_nearest(point)
        corners = self.faces[face]
        out = {}
        for corner, share in zip(corners, poly_3d_calc([self.verts[i] for i in corners], near)):
            for joint, w in self.weights[corner].items():
                out[joint] = out.get(joint, 0) + w * share
        kept = sorted(out.items(), key=lambda kv: -kv[1])[:4]
        total = sum(w for _, w in kept)
        return {joint: w / total for joint, w in kept if w / total > .004}


class Mesh:
    def __init__(self, source):
        self.source, self.verts, self.faces, self.colours = source, [], [], []

    def middle(self, centre, across, front, surface, limit):
        """The middle of the skin round ``centre`` in the plane of ``across`` and ``front``: a bone may run beside it."""
        along, near = across.cross(front).normalized(), []
        for name in surface:
            for v in self.source.regions[name][0]:
                d = v - centre
                if v.x * centre.x > 0 and abs(d.dot(along)) < .25 * limit and d.length < 1.2 * limit:
                    near.append((d.dot(across), d.dot(front)))
        if len(near) < 4:
            return centre
        a, b = ((min(p[k] for p in near) + max(p[k] for p in near)) / 2 for k in (0, 1))
        return centre + across * a + front * b

    def ring(self, centre, across, front, sides, surface, limit):
        """``sides`` points round ``centre`` where rays in the plane of ``across`` and ``front`` leave ``surface``; a ray that
        finds no skin takes its neighbours' reach."""
        tree = self.source.surface(surface)
        found = []
        for i in range(sides):
            a = math.tau * (i + .5 * (sides % 4 == 2)) / sides
            d = (across * math.cos(a) + front * math.sin(a)).normalized()
            hit, _, _, far = tree.ray_cast(centre, d, 2 * limit)
            found.append((d, None if hit is None else min(far, limit)))
        known = [f for _, f in found if f is not None]
        if not known:
            raise RuntimeError(f"no skin round {tuple(round(c, 3) for c in centre)} in {surface}")
        reach = []
        for i, (_, far) in enumerate(found):
            if far is None:
                beside = [next((found[(i + s * k) % sides][1] for k in range(1, sides) if found[(i + s * k) % sides][1] is not None)) for s in (1, -1)]
                far = sum(beside) / 2
            reach.append(far)
        points = [centre + d * far for (d, _), far in zip(found, reach)]
        first = len(self.verts)
        self.verts += points
        return list(range(first, first + sides))

    def point(self, p):
        self.verts.append(Vector(p))
        return len(self.verts) - 1

    def loft(self, rings, colours, start=None, end=None):
        """Skin between ``rings``; ``colours`` names one per gap or a function of (gap, side); ``start`` and ``end`` are tips."""
        sides = len(rings[0])
        colour = colours if callable(colours) else lambda k, i: colours if isinstance(colours, str) else colours[k]
        for k in range(len(rings) - 1):
            for i in range(sides):
                j = (i + 1) % sides
                self.faces.append((rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i]))
                self.colours.append(colour(k, i))
        if start is not None:
            tip = self.point(start)
            for i in range(sides):
                self.faces.append((tip, rings[0][(i + 1) % sides], rings[0][i]))
                self.colours.append(colour(0, i))
        if end is not None:
            tip = self.point(end)
            for i in range(sides):
                self.faces.append((rings[-1][i], rings[-1][(i + 1) % sides], tip))
                self.colours.append(colour(len(rings) - 2, i))

    def finish(self, rig):
        data = bpy.data.meshes.new(MATERIAL)
        data.from_pydata([tuple(v) for v in self.verts], [], self.faces)
        data.update()
        colour = data.color_attributes.new("Color", "BYTE_COLOR", "CORNER")
        for polygon, name in zip(data.polygons, self.colours):
            polygon.use_smooth = True
            for loop in polygon.loop_indices:
                colour.data[loop].color = (*COLOURS[name], 1)
        material = bpy.data.materials.new(MATERIAL)
        nodes = material.node_tree.nodes
        shader = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
        shader.inputs["Base Color"].default_value = (1, 1, 1, 1)
        shader.inputs["Roughness"].default_value = .62
        shader.inputs["Metallic"].default_value = 0
        attribute = nodes.new("ShaderNodeVertexColor")
        attribute.layer_name = "Color"
        material.node_tree.links.new(attribute.outputs["Color"], shader.inputs["Base Color"])
        data.materials.append(material)
        o = bpy.data.objects.new("Mannequin", data)
        bpy.context.scene.collection.objects.link(o)
        for i, v in enumerate(self.verts):
            for joint, w in self.source.weight(v).items():
                (o.vertex_groups.get(joint) or o.vertex_groups.new(name=joint)).add([i], w, "REPLACE")
        import bmesh
        bm = bmesh.new()
        bm.from_mesh(data)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(data)
        bm.free()
        o.parent = rig
        o.modifiers.new("Armature", "ARMATURE").object = rig
        return o


def between(a, b, t):
    return a + (b - a) * t


def trunk(m, at):
    """From the crotch to the base of the neck, level rings."""
    hip = (at["thigh_l"] + at["thigh_r"]) / 2
    neck = at["neck_01"]
    x, surface = Vector((1, 0, 0)), ("body.torso", "body.hips", "body.neck")
    heights = [hip.z - .035, hip.z + .02, hip.z + .075, hip.z + .13]
    waist = heights[-1]
    heights += [between(waist, neck.z, t) for t in (.18, .36, .54, .70, .83)]
    path = [("pelvis", hip.z), ("spine_01", at["spine_01"].z), ("spine_02", at["spine_02"].z), ("spine_03", at["spine_03"].z), ("neck_01", neck.z)]

    def middle(z):
        points = [at[name] for name, _ in path]
        for a, b in zip(points, points[1:]):
            if a.z <= z <= b.z:
                return Vector((0, between(a.y, b.y, (z - a.z) / (b.z - a.z)) , z))
        return Vector((0, (points[0] if z < points[0].z else points[-1]).y, z))

    rings = [m.ring(middle(z), x, AHEAD, 16, surface, .32) for z in heights]
    # The shoulders' slope: a ring at the collar bones' height drawn in to the neck.
    collar = m.ring(Vector((0, neck.y, neck.z + .012)), x, AHEAD, 16, surface, .085)
    rings.append(collar)
    crotch = hip + Vector((0, 0, -.095))
    front = lambda k, i: "hips" if k < 3 else "chest" if k in (5, 6, 7) and 2 <= i <= 5 else "trunk"
    m.loft(rings, front, start=crotch)
    return rings


def head(m, at):
    neck, skull = at["neck_01"], at["Head"]
    x = Vector((1, 0, 0))
    top = max(v.z for v in m.source.regions["head"][0])
    surface = ("head", "body.neck", "body.torso")
    middle = lambda z, y: Vector((0, y, z))
    chin = skull.z + .012
    rows = [(neck.z - .015, neck.y, .08), (between(neck.z, skull.z, .55), between(neck.y, skull.y, .5), .075)]
    face = [(0.10, .012), (.26, .018), (.42, .016), (.58, .010), (.74, .006), (.90, .004)]
    rows += [(between(chin, top, t), skull.y - .02 - d, .16) for t, d in face]
    rings = [m.ring(middle(z, y), x, AHEAD, 12, surface, limit) for z, y, limit in rows]
    colour = lambda k, i: "face" if k in (3, 4) and i in (2, 3) else "head"
    m.loft(rings, colour, end=(0, skull.y - .012, top))


def limb_rings(m, joints, spans, sides, surface, limit, front):
    """Rings round the bones ``joints``; ``spans`` is (bone, share along it)."""
    out = []
    for bone, t in spans:
        a, b = joints[bone], joints[bone + 1]
        along = (b - a).normalized()
        if 0 < bone and t < .06 or bone + 2 < len(joints) and t > .94:
            # The ring at a joint lies in the plane that halves its angle.
            before = (joints[bone] - joints[bone - 1]).normalized() if t < .5 else along
            after = along if t < .5 else (joints[bone + 2] - joints[bone + 1]).normalized()
            along = (before + after).normalized()
        across = along.cross(front).normalized()
        up = across.cross(along).normalized()
        out.append(m.ring(m.middle(between(a, b, t), across, up, surface, limit), across, up, sides, surface, limit))
    return out


def arm(m, at, s):
    joints = [at[f"upperarm_{s}"], at[f"lowerarm_{s}"], at[f"hand_{s}"]]
    surface = ("body.upperarms", "body.forearms", "body.hands", "body.torso")
    spans = [(0, -.20), (0, 0), (0, .16), (0, .34), (0, .56), (0, .76), (0, .90), (1, 0), (1, .10), (1, .28), (1, .55), (1, .80), (1, .985)]
    rings = limb_rings(m, joints, spans, 8, surface, .085, AHEAD)
    along = (joints[1] - joints[0]).normalized()
    m.loft(rings, lambda k, i: f"{s}.end" if k in (6, 7) else s, start=joints[0] - along * .075, end=joints[2] + (joints[2] - joints[1]).normalized() * .012)


def hand(m, at, s):
    """The palm as a flat tube, each finger as a four-sided one."""
    wrist = at[f"hand_{s}"]
    knuckles = {f: at[f"{f}_01_{s}"] for f in FINGERS}
    across = (knuckles["index"] - knuckles["pinky"]).normalized()
    middle = (knuckles["index"] + knuckles["pinky"] + knuckles["middle"] + knuckles["ring"]) / 4
    along = (middle - wrist).normalized()
    across = (across - along * across.dot(along)).normalized()
    out = across.cross(along).normalized()
    surface = ("body.hands", "body.forearms")
    rings = [m.ring(between(wrist, middle, t), across, out, 8, surface, .065) for t in (.05, .45, .98)]
    m.loft(rings, f"{s}.end", start=wrist, end=between(wrist, middle, 1.08))
    for finger in FINGERS:
        chain = [at[f"{finger}_0{k}_{s}"] for k in (1, 2, 3)] + [at[f"{finger}_04_leaf_{s}"]]
        rows = []
        for k, share in ((0, .1), (0, .95), (1, .95), (2, .75)):
            a, b = chain[k], chain[k + 1]
            d = (b - a).normalized()
            side = (across - d * across.dot(d)).normalized() if finger != "thumb" else d.cross(out).normalized()
            up = side.cross(d).normalized()
            # A square turned by an eighth: two edges on the back, two on the palm's side.
            u, v = (side + up).normalized(), (side - up).normalized()
            thick = .013 if finger != "thumb" else .017
            rows.append(m.ring(m.middle(between(a, b, share), u, v, surface, thick), u, v, 4, surface, thick))
        m.loft(rows, f"{s}.end", start=chain[0], end=chain[3] + (chain[3] - chain[2]).normalized() * .004)


def leg(m, at, s):
    joints = [at[f"thigh_{s}"], at[f"calf_{s}"], at[f"foot_{s}"]]
    surface = ("body.thighs", "body.shins", "body.feet", "body.hips")
    spans = [(0, .06), (0, .22), (0, .45), (0, .70), (0, .90), (1, 0), (1, .09), (1, .25), (1, .45), (1, .70), (1, .90), (1, 1.0)]
    rings = limb_rings(m, joints, spans, 10, surface, .13, AHEAD)
    along = (joints[1] - joints[0]).normalized()
    m.loft(rings, lambda k, i: f"{s}.end" if k in (4, 5) else s, start=joints[0] - along * .05, end=joints[2] + (joints[2] - joints[1]).normalized() * .03)


def foot(m, at, s):
    ankle, ball = at[f"foot_{s}"], at[f"ball_{s}"]
    flat = Vector((ball.x - ankle.x, ball.y - ankle.y, 0)).normalized()
    across = flat.cross(UP).normalized()
    skin = [v for v in m.source.regions["body.feet"][0] if (v.x > 0) == (ankle.x > 0)]
    ends = [(v - ankle).dot(flat) for v in skin]
    low, high, to_ball = min(ends), max(ends), (ball - ankle).dot(flat)
    base = Vector((ankle.x, ankle.y, 0))
    rows = []
    # A shoe: at each station as wide and as high as the foot there, flat underneath.
    for d in (between(low, 0, .06), between(low, 0, .45), to_ball * .12, to_ball * .45, to_ball * .8, between(to_ball, high, .25), between(to_ball, high, .75)):
        near = [(v - base) for v in skin if abs((v - ankle).dot(flat) - d) < .014 and v.z < ankle.z + .035]
        side = [v.dot(across) for v in near]
        a, b, top = min(side), max(side), max(v.z for v in near)
        c, half = (a + b) / 2, (b - a) / 2 + .003
        outline = ((1, 0), (1.04, .30), (.80, .72), (.35, 1), (-.35, 1), (-.80, .72), (-1.04, .30), (-1, 0))
        first = len(m.verts)
        m.verts += [base + flat * d + across * (c + half * x) + UP * (top * z) for x, z in outline]
        rows.append(list(range(first, first + len(outline))))
    m.loft(rows, f"{s}.end", start=base + flat * low + UP * .02, end=base + flat * (high + .004) + UP * .012)


def generate(output_path, arguments, inputs):
    if set(arguments) != {"schemaVersion", "figure"} or arguments["schemaVersion"] != 1 or arguments["figure"] not in ("male", "female"):
        raise ValueError("the mannequin takes schemaVersion 1 and a figure, male or female")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=inputs["target"], bone_heuristic="BLENDER", guess_original_bind_pose=False)
    added = [o for o in bpy.context.scene.objects if o not in before]
    source = Source(added)
    m = Mesh(source)
    trunk(m, source.at)
    head(m, source.at)
    for s in "lr":
        arm(m, source.at, s)
        hand(m, source.at, s)
        leg(m, source.at, s)
        foot(m, source.at, s)
    made = m.finish(source.rig)
    for o in added:
        if o.type == "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    for action in list(bpy.data.actions):
        bpy.data.actions.remove(action)
    bpy.ops.object.select_all(action="DESELECT")
    source.rig.select_set(True)
    made.select_set(True)
    bpy.context.view_layer.objects.active = source.rig
    bpy.ops.export_scene.gltf(filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=False, export_normals=True,
                              export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_animations=False, export_skins=True, export_morph=False,
                              export_cameras=False, export_lights=False, export_extras=False, export_influence_nb=4)
    made.data.calc_loop_triangles()
    return {"recipe": "humanoid-mannequin-v1", "figure": arguments["figure"], "triangles": len(made.data.loop_triangles),
            "height": round(max(v.z for v in m.verts), 4)}
