"""The animal animation kit's bodies (docs/animal-animations.md): a CC0 animal's mesh, brought to its shipped size and own
proportions and moved onto one of the kit's skeleton profiles.

A recipe declares this file as the Python input ``bodies`` and calls ``bind(rig, bake)``. A source keeps its triangles. Its own
bones only say where the joints are and which vertices follow them (``UAA``, ``FARM``), then they are gone.
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

R = BAKE = None


def bind(rig, bake):
    global R, BAKE
    R, BAKE = rig, bake


# Quaternius, Ultimate Animated Animals: profile joint -> the source bones whose vertices it takes, for the middle and the left.
UAA = {
    "Body": ("Body", "Back", "Torso"), "Spine": ("Torso2",), "Chest": ("Torso3",), "Neck": ("Neck1",), "Neck2": ("Neck2",), "Neck3": ("Neck3",), "Head": ("Head",),
    "EarL": ("Ear1.L", "Ear2.L", "Ear3.L", "Ear4.L"),
    "ShoulderFL": ("FrontShoulder.L",), "LegFL": ("FrontUpperLeg.L",), "ShinFL": ("FrontLowerLeg.L",), "PawFL": ("IKFrontLeg.L", "FF.L"),
    "ShoulderHL": ("BackShoulder.L", "BackLeg.L"), "LegHL": ("BackUpperLeg.L",), "ShinHL": ("BackLowerLeg.L",), "PawHL": ("IKBackLeg.L", "FFB.L"),
}


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def weights_of(obj):
    names = [group.name for group in obj.vertex_groups]
    held = np.zeros((len(obj.data.vertices), len(names)))
    for v in obj.data.vertices:
        for group in v.groups:
            held[v.index, group.group] = group.weight
    return names, held


def set_weights(obj, names, held):
    obj.vertex_groups.clear()
    held = held.copy()
    held[held < 0.02] = 0
    np.put_along_axis(held, np.argsort(-held, axis=1, kind="stable")[:, 4:], 0.0, 1)
    held /= np.maximum(held.sum(1, keepdims=True), 1e-9)
    for j, name in enumerate(names):
        group = obj.vertex_groups.new(name=name)
        for i in np.nonzero(held[:, j])[0]:
            group.add([int(i)], float(held[i, j]), "REPLACE")


def coords(obj):
    co = np.empty(len(obj.data.vertices) * 3)
    obj.data.vertices.foreach_get("co", co)
    return co.reshape(-1, 3)


def put(obj, co):
    obj.data.vertices.foreach_set("co", co.reshape(-1))
    obj.data.update()


def load(path, turned=90.0):
    """The source's skinned mesh, welded, in world space and facing +X, with each face's source material as its ``region``; its
    bones as (head, tail) and the materials' names."""
    if path.endswith(".glb"):
        bpy.ops.import_scene.gltf(filepath=path)
    else:
        with bpy.data.libraries.load(path) as (source, target):
            target.objects = list(source.objects)
        for obj in target.objects:
            bpy.context.scene.collection.objects.link(obj)
    armature = next(obj for obj in bpy.data.objects if obj.type == "ARMATURE")
    armature.data.pose_position = "REST"
    bpy.context.view_layer.update()
    obj = next(o for o in bpy.data.objects if o.type == "MESH" and o.find_armature() == armature)
    face = Matrix.Rotation(math.radians(turned), 4, "Z")
    bones = {bone.name: (face @ armature.matrix_world @ bone.head_local, face @ armature.matrix_world @ bone.tail_local) for bone in armature.data.bones}
    names = [group.name for group in obj.vertex_groups]
    mesh = obj.data.copy()
    mesh.transform(face @ obj.matrix_world)
    materials = [slot.material.name if slot.material else "" for slot in obj.material_slots]
    for other in list(bpy.data.objects):
        bpy.data.objects.remove(other)
    for action in list(bpy.data.actions):
        bpy.data.actions.remove(action)
    kept = bpy.data.objects.new("animal", mesh)
    bpy.context.scene.collection.objects.link(kept)
    if len(kept.vertex_groups) != len(names):
        kept.vertex_groups.clear()
        for name in names:
            kept.vertex_groups.new(name=name)
    index = np.empty(len(mesh.polygons), dtype=np.int32)
    mesh.polygons.foreach_get("material_index", index)
    mesh.attributes.new("region", "INT", "FACE").data.foreach_set("value", index)
    mesh.polygons.foreach_set("material_index", np.zeros(len(index), dtype=np.int32))
    mesh.materials.clear()
    while mesh.uv_layers:
        mesh.uv_layers.remove(mesh.uv_layers[0])
    while mesh.color_attributes:
        mesh.color_attributes.remove(mesh.color_attributes[0])
    if "custom_normal" in mesh.attributes:
        mesh.attributes.remove(mesh.attributes["custom_normal"])
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4 * max(v.co.length for v in bm.verts))
    bm.verts.index_update()
    seen, twice = set(), []
    for face in bm.faces:  # welding can lay two faces over the same corners
        corners = frozenset(v.index for v in face.verts)
        (twice.append(face) if corners in seen else seen.add(corners))
    bmesh.ops.delete(bm, geom=twice, context="FACES_ONLY")
    bm.to_mesh(mesh)
    bm.free()
    return kept, bones, materials


def sized(obj, bones, height):
    """Scale to ``height`` metres (the whole mesh), stand it on the ground and centre it; the bones' heads likewise."""
    co = coords(obj)
    scale = height / (co[:, 2].max() - co[:, 2].min())
    offset = np.array([-(co[:, 0].max() + co[:, 0].min()) / 2, 0, -co[:, 2].min()])
    co = (co + offset) * scale
    put(obj, co)
    return co, {name: Vector((np.array(head) + offset) * scale) for name, (head, _) in bones.items()}, {name: Vector((np.array(tail) + offset) * scale) for name, (_, tail) in bones.items()}


def tail_thirds(bones):
    """The source's tail bones, four to eight of them, shared out over the three joints."""
    names = sorted((name for name in bones if name.startswith("Tail")), key=lambda name: int(name[4:]))
    a = max(1, round(len(names) / 3))
    b = max(a + 1, round(2 * len(names) / 3))
    return {"Tail": names[:a], "Tail2": names[a:b], "Tail3": names[b:]}


def middle(x, z):
    return Vector((x, 0, z))


def from_uaa(path, spec):
    """An Ultimate Animated Animal on the quadruped profile."""
    obj, bones, materials = load(path)
    height = spec["source_height"]
    co, at, _ = sized(obj, bones, height)
    names, held = weights_of(obj)
    column = {name: i for i, name in enumerate(names)}
    joints = [name for name, _ in R.QUADRUPED]
    mapped = np.zeros((len(co), len(joints)))
    bones_of = {**UAA, **tail_thirds(at)}
    tails = [bones_of[joint][0] for joint in ("Tail", "Tail2", "Tail3")]
    joint_at = lambda name: middle(at[name].x, at[name].z)
    for joint, sources in bones_of.items():
        for source in sources:
            if source in column:
                mapped[:, joints.index(joint)] += held[:, column[source]]
            other = source.replace(".L", ".R")
            if joint[-1] == "L" and other in column:
                mapped[:, joints.index(R.mirrored(joint))] += held[:, column[other]]
    lost = mapped.sum(1) < 1e-3
    for i in np.nonzero(lost)[0]:  # a stray vertex follows its nearest neighbour
        away = ((co - co[i]) ** 2).sum(1)
        away[lost] = np.inf
        mapped[i] = mapped[int(np.argmin(away))]
    mapped /= mapped.sum(1, keepdims=True)

    mine = lambda joint: mapped[:, joints.index(joint)]
    left = lambda name: Vector((at[name].x, abs(at[name].y), at[name].z))
    hip, elbow = left("BackLeg.L"), left("FrontUpperLeg.L")
    trunk = co[mine("Chest") + mine("Spine") + mine("Body") > 0.5]
    top = lambda x: trunk[np.abs(trunk[:, 0] - x) < 0.06 * height][:, 2].max()
    neck, head = at["Neck1"], at["Head"]
    line = lambda x: hip.z + (neck.z - hip.z) * (x - hip.x) / (neck.x - hip.x)
    x1, x2 = at["Torso2"].x, at["Torso3"].x
    skull = co[mine("Head") > 0.6]
    nose = skull[np.argmax(skull[:, 0] - 0.25 * skull[:, 2])]
    places = {
        "Body": (middle(hip.x, line(hip.x)), middle(x1, line(x1))), "Spine": (middle(x1, line(x1)), middle(x2, line(x2))), "Chest": (middle(x2, line(x2)), middle(neck.x, neck.z)),
        "Neck": (middle(neck.x, neck.z), middle(at["Neck2"].x, at["Neck2"].z)), "Neck2": (middle(at["Neck2"].x, at["Neck2"].z), middle(at["Neck3"].x, at["Neck3"].z)),
        "Neck3": (middle(at["Neck3"].x, at["Neck3"].z), middle(head.x, head.z)), "Head": (middle(head.x, head.z), middle(nose[0], nose[2])),
        "Tail": (joint_at(tails[0]), joint_at(tails[1])), "Tail2": (joint_at(tails[1]), joint_at(tails[2])),
    }
    places["Jaw"] = jaw(places["Head"], height)
    places["EarL"] = tuple(Vector(p) * height for p in spec["ear"]) if "ear" in spec else (left("Ear1.L"), left("Ear4.L"))
    end = co[mine("Tail3") > 0.5]
    end = end[np.argmax(((end - np.array(at["Tail1"])) ** 2).sum(1))]
    places["Tail3"] = (places["Tail2"][1], middle(end[0], end[2]))
    for leg, upper, lower, foot in (("FL", "FrontUpperLeg.L", "FrontLowerLeg.L", "IKFrontLeg.L"), ("HL", "BackUpperLeg.L", "BackLowerLeg.L", "IKBackLeg.L")):
        paw = co[(mine(f"Paw{leg}") > 0.6) & (co[:, 2] < 0.04 * height)]
        ankle = left(foot)
        start = hip if leg == "HL" else Vector((elbow.x - 0.02 * height, elbow.y * 0.75, elbow.z + 0.62 * (top(elbow.x) - elbow.z)))
        places[f"Shoulder{leg}"], places[f"Leg{leg}"] = (start, left(upper)), (left(upper), left(lower))
        places[f"Shin{leg}"], places[f"Paw{leg}"] = (left(lower), ankle), (ankle, Vector((paw[:, 0].max(), ankle.y, 0)))
    if "ear" in spec:  # the source's ears hang on the head bone
        weigh_ears(co, mapped, joints, places["EarL"], spec.get("ear_reach", 0.035) * height)
    weigh_jaw(co, mapped, joints, places)
    set_weights(obj, joints, mapped)
    return obj, places, materials


def jaw(head, height):
    """The lower jaw's hinge and chin, from the head's joint and the nose."""
    base, nose = head
    return base.lerp(nose, 0.32) - Vector((0, 0, 0.03 * height)), nose - Vector((0.02 * height, 0, 0.025 * height))


def weigh_ears(co, held, joints, ear, reach):
    half = np.stack([co[:, 0], np.abs(co[:, 1]), co[:, 2]], 1)
    a, b = np.array(ear[0]), np.array(ear[1])
    t = ((half - a) @ (b - a)) / max((b - a) @ (b - a), 1e-12)
    away = np.linalg.norm(half - (a + np.outer(np.clip(t, 0, 1), b - a)), axis=1)
    share = np.clip(1.6 - away / reach, 0, 1) * np.clip((t - 0.02) / 0.2, 0, 1) * (held[:, [joints.index("Head"), joints.index("Neck3"), joints.index("Neck2")]].sum(1) > 0.5)
    for name, there in (("EarL", co[:, 1] > 0), ("EarR", co[:, 1] < 0)):
        part = share * there
        held *= (1 - part)[:, None]
        held[:, joints.index(name)] += part


def weigh_jaw(co, held, joints, places):
    """The lower jaw: what lies under the line of the mouth, from the hinge to the nose."""
    (hinge, chin), (_, nose) = places["Jaw"], places["Head"]
    along = np.clip((co[:, 0] - hinge.x) / max(nose.x - hinge.x, 1e-6), 0, 1.2)
    mouth = hinge.z + along * (nose.z - hinge.z) - 0.25 * (nose.z - chin.z)
    size = (nose - hinge).length
    share = step(0.0, 0.45, along) * step(0.0, 0.09 * size, mouth - co[:, 2]) * held[:, joints.index("Head")]
    held[:, joints.index("Head")] -= share
    held[:, joints.index("Jaw")] += share


# ---------------------------------------------------------------- sources with a coarser rig

def nearest_along(path, co):
    """How far along the polyline ``path`` each vertex lies, and how far from it."""
    best, at, travelled = np.full(len(co), np.inf), np.zeros(len(co)), 0.0
    for i, (a, b) in enumerate(zip(path, path[1:])):
        a, b = np.array(a), np.array(b)
        d = b - a
        long = np.linalg.norm(d)
        t = ((co - a) @ d) / max(long * long, 1e-12)
        t = np.clip(t, 0 if i else -1, 1 if i < len(path) - 2 else 2)
        away = np.linalg.norm(co - (a + np.outer(t, d)), axis=1)
        closer = away < best - 1e-9
        best[closer], at[closer] = away[closer], (travelled + t * long)[closer]
        travelled += long
    return at, best


def share_along(path, co, blend=0.3):
    """Weights along a chain whose joints are ``path``'s points but the last: each hands over to the next round its joint,
    across ``blend`` of the shorter bone on either side."""
    at, _ = nearest_along(path, co)
    lengths = [(b - a).length for a, b in zip(path, path[1:])]
    rises, travelled = [np.ones(len(co))], 0.0
    for i in range(1, len(lengths)):
        travelled += lengths[i - 1]
        wide = blend * min(lengths[i - 1], lengths[i])
        rises.append(step(travelled - wide, travelled + wide, at))
    rises.append(np.zeros(len(co)))
    return np.stack([rises[i] - rises[i + 1] for i in range(len(lengths))], 1)


def smoother(obj, levels=1, rounded=0.8):
    """Split a coarse source's faces and round them out between its own vertices, so its outline is no longer a polygon."""
    BAKE.note_curve(obj)
    BAKE.apply_modifier(obj, "SUBSURF", levels=levels, render_levels=levels, subdivision_type="SIMPLE")
    BAKE.round_out(obj, rounded)


def from_farm(path, spec):
    """An animal of Quaternius' older packs, whose legs have two bones and whose neck one: the joints are the species' own
    ``joints`` (side view, metres at ``source_height``), and only the legs' share of a vertex comes from the source."""
    obj, bones, materials = load(path, spec.get("turned", 90.0))
    height = spec["source_height"]
    if spec.get("smooth"):
        smoother(obj, 1, spec["smooth"])
    co, _, _ = sized(obj, bones, height)
    names, held = weights_of(obj)
    total = np.maximum(held.sum(1), 1e-9)
    joints = [name for name, _ in R.QUADRUPED]
    mapped = np.zeros((len(co), len(joints)))
    column = lambda joint: joints.index(joint)
    points = {name: [Vector(p) if len(p) == 3 else middle(*p) for p in chain] for name, chain in spec["joints"].items()}
    trunk = points["trunk"]
    order = ("Body", "Spine", "Chest", "Neck", "Neck2", "Neck3", "Head")
    places = {name: (trunk[i], trunk[i + 1]) for i, name in enumerate(order)}
    limbs = np.zeros(len(co))
    for leg, groups in spec["limbs"].items():
        share = sum(held[:, names.index(group)] for group in groups) / total
        chain = [Vector((p.x, abs(p.y) * R.side(leg), p.z)) for p in points[leg[0]]]
        low = (share > 0.5) & (co[:, 2] < 0.05 * height)
        chain.append(Vector((co[low, 0].max(), chain[-1].y, 0)))
        parts = share_along(chain, co)
        for i, part in enumerate(("Shoulder", "Leg", "Shin", "Paw")):
            mapped[:, column(part + leg)] += share * parts[:, i]
            if leg[-1] == "L":
                places[part + leg] = (chain[i], chain[i + 1])
        limbs += share
    rest = np.clip(1 - limbs, 0, 1)
    tail = points["tail"]
    if "tail_groups" in spec:
        behind = sum(held[:, names.index(group)] for group in spec["tail_groups"]) / total
    else:
        x, z = spec.get("tail_box", (-1e9, 0))
        behind = step(x + 0.02 * height, x, co[:, 0]) * (co[:, 2] > z) * rest
    parts = share_along(tail, co)
    for i, name in enumerate(("Tail", "Tail2", "Tail3")):
        mapped[:, column(name)] += np.minimum(behind, rest) * parts[:, i]
        places[name] = (tail[i], tail[i + 1])
    rest = np.clip(rest - behind, 0, 1)
    parts = share_along(trunk, co)
    for i, name in enumerate(order):
        mapped[:, column(name)] += rest * parts[:, i]
    mapped /= np.maximum(mapped.sum(1, keepdims=True), 1e-9)
    places["EarL"] = tuple(points["ear"])
    places["Jaw"] = jaw(places["Head"], spec.get("jaw_size", 1.0) * height * 0.7)
    weigh_ears(co, mapped, joints, places["EarL"], spec["ear_reach"])
    weigh_jaw(co, mapped, joints, places)
    set_weights(obj, joints, mapped)
    return obj, places, materials


# ---------------------------------------------------------------- proportions

def reshaped(obj, places, spec, profile):
    """Give the body its own proportions: ``shape`` maps joints (or the families "trunk", "neck", "leg", "fore", "hind") to
    (length, thickness) factors. Every vertex moves with its joints, so the surface stays whole. Then the animal is brought to
    its shipped ``height`` with its feet on the ground. Returns the joints' new places."""
    families = {"Body": "trunk", "Spine": "trunk", "Chest": "trunk", "Neck": "neck", "Neck2": "neck", "Neck3": "neck", "Tail": "tail", "Tail2": "tail", "Tail3": "tail"}
    shape = spec.get("shape", {})
    whole = {}
    for joint, (a, b) in places.items():
        whole[joint] = (a, b)
        if R.mirrored(joint) != joint:
            whole[R.mirrored(joint)] = tuple(Vector((p.x, -p.y, p.z)) for p in (a, b))

    def factors(joint):
        plain = joint[:-2] if joint[-2:] in ("FL", "FR", "HL", "HR") else joint[:-1] if joint[-1] in "LR" else joint
        family = "leg" if plain in ("Shoulder", "Leg", "Shin", "Paw") else families.get(joint, joint)
        pair = {"F": "fore", "H": "hind"}.get(joint[-2:-1]) if family == "leg" else None
        length, thick = 1.0, 1.0
        for key in (family, pair, plain, f"{plain}{joint[-2:-1]}" if pair else None):
            if key in shape:
                length, thick = length * shape[key][0], thick * shape[key][1]
        return length, thick

    parents = dict(R.PROFILES[profile]["joints"])
    joints = [joint for joint, _ in R.PROFILES[profile]["joints"]]
    co = coords(obj)
    names, held = weights_of(obj)
    moved, maps = {}, {}
    for joint in joints:
        a, b = whole[joint]
        parent = parents[joint]
        length, thick = factors(joint)
        axis = (b - a).normalized()
        grow = Matrix.Identity(3) * thick + (length - thick) * Matrix([[axis[i] * axis[j] for j in range(3)] for i in range(3)])
        base = maps[parent] @ a if parent else a.copy()
        maps[joint] = Matrix.Translation(base) @ grow.to_4x4() @ Matrix.Translation(-a)
        moved[joint] = (base, maps[joint] @ b)
    flat = np.concatenate([co, np.ones((len(co), 1))], 1)
    out = np.zeros_like(co)
    for j, name in enumerate(names):
        out += held[:, j:j + 1] * (flat @ np.array(maps[name])[:3].T)
    low, high = out[:, 2].min(), out[:, 2].max()
    scale = spec["height"] / (high - low)
    shift = np.array([-(out[:, 0].max() + out[:, 0].min()) / 2, 0, -low])
    put(obj, (out + shift) * scale)
    place = lambda p: Vector((np.array(p) + shift) * scale)
    result = {joint: (place(moved[joint][0]), place(moved[joint][1])) for joint in places}
    for joint, (a, b) in result.items():
        if joint.startswith("Paw"):
            b.z = 0.0
    # a leg that grew or shrank is set back on the ground: the fore- and hind feet need not have stayed level
    return result


# ---------------------------------------------------------------- pieces of its own

def add_piece(obj, loops, weights, tag, tags, mirror=False, caps=(True, True)):
    """Join a part lofted through ``loops`` (rings of points, or single points) to the body: a horn, an udder, a tail, a comb.
    ``weights``: joint -> weight, or a function of the point; ``mirror`` makes its twin on the right."""
    names = [group.name for group in obj.vertex_groups]
    for hand in ((1, -1) if mirror else (1,)):
        bm = bmesh.new()
        layer = bm.verts.layers.deform.verify()
        rows = []
        for loop in loops:
            row = []
            for p in loop:
                p = Vector(p)
                held = weights(p) if callable(weights) else weights
                v = bm.verts.new((p.x, p.y * hand, p.z))
                for joint, weight in held.items():
                    v[layer][names.index(R.mirrored(joint) if hand < 0 else joint)] = weight
                row.append(v)
            rows.append(row)
        for a, b in zip(rows, rows[1:]):
            count = max(len(a), len(b))
            at = lambda row, i: row[0] if len(row) == 1 else row[i % count]
            for i in range(count):
                corners = []
                for v in (at(a, i), at(a, i + 1), at(b, i + 1), at(b, i)):
                    if v not in corners:
                        corners.append(v)
                bm.faces.new(corners)
        for cap, row in zip(caps, (rows[0], rows[-1])):
            if cap and len(row) > 2:
                bm.faces.new(row)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        mesh = bpy.data.meshes.new("piece")
        bm.to_mesh(mesh)
        bm.free()
        if tag not in tags:
            tags.append(tag)
        mesh.attributes.new("region", "INT", "FACE").data.foreach_set("value", [tags.index(tag)] * len(mesh.polygons))
        piece = bpy.data.objects.new("piece", mesh)
        for name in names:
            piece.vertex_groups.new(name=name)
        bpy.context.scene.collection.objects.link(piece)
        BAKE.join([obj, piece], obj.name)


def ring(centre, along, wide, deep, count=6, up=Vector((0, 0, 1))):
    """A ring of ``count`` points round ``centre`` across ``along``: ``wide`` to the sides, ``deep`` toward ``up``."""
    along = Vector(along).normalized()
    out = along.cross(up)
    out = out.normalized() if out.length > 1e-6 else Vector((0, 1, 0))
    top = out.cross(along).normalized()
    return [Vector(centre) + out * wide * math.cos(2 * math.pi * i / count) + top * deep * math.sin(2 * math.pi * i / count) for i in range(count)]


def horn(points, radii, count=5):
    """Loops of a horn or tail along ``points``; a radius of 0 closes it to a tip."""
    points = [Vector(p) for p in points]
    loops = []
    for i, (p, r) in enumerate(zip(points, radii)):
        along = points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]
        wide, deep = r if isinstance(r, tuple) else (r, r)
        loops.append(ring(p, along, wide, deep, count, Vector((0, 0, 1)) if abs(along.normalized().z) < 0.9 else Vector((1, 0, 0))) if wide else [p])
    return loops


def bulge(obj, *pushes):
    """Push the skin outward (or in) round points: (x, y, z, reach x, reach y, reach z, metres, direction), both sides alike."""
    co = coords(obj)
    n = np.empty(len(co) * 3)
    obj.data.vertices.foreach_get("normal", n)
    n = n.reshape(-1, 3)
    for x, y, z, rx, ry, rz, metres, direction in pushes:
        near = 1 - np.sqrt(((co[:, 0] - x) / rx) ** 2 + ((np.abs(co[:, 1]) - y) / ry) ** 2 + ((co[:, 2] - z) / rz) ** 2)
        co = co + (step(0, 1, near) * metres)[:, None] * (n if direction is None else np.array(direction))
    put(obj, co)


def without(obj, tags, gone):
    """Take the faces of some source materials away and close what they leave open."""
    names, held = weights_of(obj)
    drop = {i for i, tag in enumerate(tags) if tag in gone}
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    layer = bm.faces.layers.int["region"]
    faces = [face for face in bm.faces if face[layer] in drop]
    bmesh.ops.delete(bm, geom=faces, context="FACES")
    open_edges = [edge for edge in bm.edges if edge.is_boundary]
    if open_edges:
        bmesh.ops.holes_fill(bm, edges=open_edges, sides=12)
    bm.to_mesh(obj.data)
    bm.free()


def tidy(obj):
    """Triangles only, and no two over the same corners."""
    BAKE.triangulate(obj)
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.verts.index_update()
    seen, twice = set(), []
    for face in bm.faces:
        corners = frozenset(v.index for v in face.verts)
        (twice.append(face) if corners in seen else seen.add(corners))
    bmesh.ops.delete(bm, geom=twice, context="FACES_ONLY")
    bmesh.ops.dissolve_degenerate(bm, dist=1e-6, edges=bm.edges)
    slivers = [face for face in bm.faces if face.calc_area() < 1e-9]
    bmesh.ops.delete(bm, geom=slivers, context="FACES_ONLY")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.to_mesh(obj.data)
    bm.free()
