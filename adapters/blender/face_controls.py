"""Continuous facial controls (#854, #855) as paired shape keys for the pinned Blender script backend.

The declared input ``source`` is a figure's head part (the Universal Base Characters body cut to its head and face,
``scene.subset.skinned.gltf@1``) with its ``Eyes`` and ``Eyebrows`` meshes, as for ``face_variants.py``; ``face`` is
``face_variants.py`` itself, whose landmarks (eye centres, nose tip, mouth line, chin) place every field. The script adds
two shape keys per control, its ``lower`` and ``upper`` end, to the head, eye and eyebrow meshes and exports the part
again; the build copies only the morph targets back onto the shipped head (``src/face-controls.ts``).

A control is a normalized 0..1 slider with neutral 0.5, like the physique controls (#588): below neutral only the lower
target is weighted ``(0.5 - value) * 2``, above it only the upper target ``(value - 0.5) * 2``. Controls are independent
and add up with each other, the #348 face options and the #380/#588 age, build and jaw keys.

Every key is a smooth displacement field in rest model space on the face landmarks, scaled by the figure's interocular
distance, so one recipe fits the male and the female head. A shared guard fades every field out before the cranium
above the brows, the ears and back of the head, and the neck where the head part meets the body, so hair, headwear,
hoods, the head sockets and the garments keep fitting; the recipe fails if a key moves those vertices. Lid and socket
skin near an eyeball keeps its distance from the eyeball's centre (or moves with the eyeball for the eye controls), so
lids slide over the eye instead of cutting into it. No randomness is used.

The optional argument ``figure`` (``male``, the default, or ``female``, #855) scales each control by its
``FIGURE_GAIN`` on top of the shared ``GAIN``, so each head keeps its own reviewed range with the same fields.
"""
import math

import bpy
from mathutils import Vector

# id -> (lower target, upper target). The order is the order of the targets on every mesh.
CONTROLS = {
    "faceWidth": ("face.width.narrow", "face.width.wide"),
    "faceLength": ("face.length.short", "face.length.long"),
    "cheekbones": ("cheekbones.flat", "cheekbones.high"),
    "cheekFullness": ("cheeks.hollow", "cheeks.full"),
    "jawAngle": ("jaw.soft", "jaw.angular"),
    "chinHeight": ("chin.short", "chin.long"),
    "chinWidth": ("chin.narrow", "chin.wide"),
    "chinProjection": ("chin.recessed", "chin.forward"),
    "browHeight": ("brows.low", "brows.high"),
    "browRidge": ("browRidge.flat", "browRidge.heavy"),
    "browTilt": ("brows.tilt.down", "brows.tilt.up"),
    "browThickness": ("brows.thin", "brows.thick"),
    "eyeSize": ("eyes.size.small", "eyes.size.large"),
    "eyeSpacing": ("eyes.spacing.close", "eyes.spacing.wide"),
    "eyeTilt": ("eyes.tilt.down", "eyes.tilt.up"),
    "eyeDepth": ("eyes.depth.deep", "eyes.depth.shallow"),
    "eyeLids": ("eyes.lids.heavy", "eyes.lids.open"),
    "noseBridge": ("nose.bridge.low", "nose.bridge.high"),
    "noseWidth": ("nose.width.narrow", "nose.width.wide"),
    "noseLength": ("nose.length.short", "nose.length.long"),
    "noseTip": ("nose.tip.down", "nose.tip.up"),
    "mouthWidth": ("mouth.width.narrow", "mouth.width.wide"),
    "upperLip": ("lips.upper.thin", "lips.upper.full"),
    "lowerLip": ("lips.lower.thin", "lips.lower.full"),
    "mouthCorners": ("mouth.corners.down", "mouth.corners.up"),
}
KEYS = [key for pair in CONTROLS.values() for key in pair]
# Controls that move the eyeballs themselves; every other control leaves the Eyes mesh still.
EYE_CONTROLS = {"eyeSize", "eyeSpacing", "eyeDepth"}
# Controls that only reshape the eyebrow hair, not the skin below it.
BROW_ONLY = {"browThickness"}
# The reviewed strength of each control's fields at full weight (live Blender close-up and gameplay review, #854):
# every displacement is multiplied by it, so a control reads at the game camera without breaking the face.
GAIN = {
    "faceWidth": 1.8, "faceLength": 1.6, "cheekbones": 1.8, "cheekFullness": 1.8, "jawAngle": 1.5,
    "chinHeight": 1.7, "chinWidth": 2.0, "chinProjection": 1.6, "browHeight": 1.6, "browRidge": 1.7,
    "browTilt": 1.6, "browThickness": 1.3, "eyeSize": 1.3, "eyeSpacing": 1.4, "eyeTilt": 1.6, "eyeDepth": 1.4,
    "eyeLids": 1.5, "noseBridge": 1.8, "noseWidth": 1.6, "noseLength": 1.6, "noseTip": 1.6, "mouthWidth": 2.2,
    "upperLip": 1.6, "lowerLip": 1.6, "mouthCorners": 1.3,
}
# The female head's own range (#855), a factor on GAIN: a softer heavy jaw, brow ridge and square chin so their ends
# stay within the established semi-realistic style, and a little more lip and eye range.
FIGURE_GAIN = {
    "male": {},
    "female": {"jawAngle": .75, "browRidge": .7, "chinWidth": .8, "faceWidth": .9, "noseWidth": .85, "upperLip": 1.15,
               "lowerLip": 1.15, "eyeSize": 1.1},
}


def validate(p, inputs):
    if type(p) is not dict or not {"schemaVersion"} <= set(p) <= {"schemaVersion", "figure"} or p["schemaVersion"] != 1 \
            or type(p["schemaVersion"]) is not int or p.get("figure", "male") not in FIGURE_GAIN:
        raise ValueError("face controls take schemaVersion 1 and an optional figure, male or female")
    if set(inputs) != {"source", "face"}:
        raise ValueError("face controls take exactly the declared inputs source and face")


def smooth(t):
    t = min(1.0, max(0.0, t))
    return t * t * (3 - 2 * t)


def bump(p, centre, radii):
    """1 at the centre, falling smoothly to 0 on the ellipsoid with these radii."""
    d = sum(((p[i] - centre[i]) / radii[i]) ** 2 for i in range(3))
    return (1 - d) ** 2 if d < 1 else 0.0


def plateau(p, centre, inner, outer):
    """1 within ``inner`` of the centre, falling smoothly to 0 at ``outer``."""
    return smooth((outer - (p - centre).length) / (outer - inner))


def control_fields(lm, brow_top, brows, figure="male"):
    """For every control, ``field(p, kind, sign) -> q`` in rest model space; ``kind`` is head, eyes or brows and
    ``sign`` -1 for the lower and +1 for the upper target."""
    s, tip, mouth, chin = lm["scale"], lm["tip"], lm["mouth"], lm["chin"]
    eyes, r = lm["eyes"], lm["eyeRadius"]
    eye_z = eyes[0].z
    brow_z = eye_z + .022 * s
    is_brow, brow_line = brows
    lips = Vector((0, mouth.y - .018 * s, mouth.z))
    wings = Vector((0, tip.y + .014 * s, tip.z - .008 * s))

    def guard(p):
        """1 on the face, 0 on the cranium, the ears, the back of the head and the neck seam."""
        top = smooth((brow_top + .0095 * s - p.z) / (.0075 * s))
        bottom = smooth((p.z - (chin.z - .034 * s)) / (.012 * s))
        back = smooth((tip.y + .128 * s - p.y) / (.02 * s))
        ear = smooth((abs(p.x) - .054 * s) / (.007 * s)) * smooth((p.y - tip.y - .052 * s) / (.01 * s)) \
            * smooth((p.z - mouth.z - .006 * s) / (.008 * s))
        return top * bottom * back * (1 - ear)

    def eye_of(p):
        return (eyes[0], 1) if p.x >= 0 else (eyes[1], -1)

    def keep_on_eyeball(p, q):
        """Skin resting on an eyeball keeps its distance from the eyeball's centre."""
        centre, _ = eye_of(p)
        d = p - centre
        on_shell = smooth((r * 1.6 - d.length) / (r * .6))
        if not on_shell:
            return q
        e = q - centre
        if e.length < 1e-9:
            return q
        return centre + e.lerp(e.normalized() * d.length, on_shell)

    def eye_socket(p, kind):
        """How much of an eye's own move a point takes: the eyeball all of it, the lids and socket fading out."""
        centre, _ = eye_of(p)
        return 1.0 if kind == "eyes" else plateau(p, centre, 1.7 * r, 2.9 * r)

    def side(p):
        return math.copysign(1.0, p.x)

    def not_eyes(p):
        return 1 - max(bump(p, e, (.032 * s, .032 * s, .026 * s)) for e in eyes)

    def lateral(p, half):
        return math.exp(-(p.x / half) ** 2)

    fields = {}

    def face_width(p, kind, sign):
        w = smooth(abs(p.x) / (.055 * s)) * math.exp(-((p.z - (tip.z - .012 * s)) / (.042 * s)) ** 4)
        w *= smooth((tip.y + .115 * s - p.y) / (.04 * s)) * not_eyes(p)
        return p + Vector((side(p) * .0065 * s * sign * w, 0, 0))
    fields["faceWidth"] = face_width

    def face_length(p, kind, sign):
        w = smooth((tip.z - .006 * s - p.z) / (.05 * s)) * smooth((tip.y + .12 * s - p.y) / (.04 * s))
        return p + Vector((0, 0, -.009 * s * sign * w))
    fields["faceLength"] = face_length

    def cheekbones(p, kind, sign):
        q = p.copy()
        for sg in (1, -1):
            w = bump(p, (sg * .05 * s, tip.y + .04 * s, eye_z - .024 * s), (.026 * s, .028 * s, .02 * s))
            q += Vector((sg * .0045 * s, -.003 * s, .0015 * s)) * (sign * w)
        return q
    fields["cheekbones"] = cheekbones

    def cheek_fullness(p, kind, sign):
        q = p.copy()
        for sg in (1, -1):
            w = bump(p, (sg * .045 * s, tip.y + .05 * s, mouth.z + .014 * s), (.024 * s, .032 * s, .024 * s))
            q += Vector((sg * .005 * s, -.002 * s, 0)) * (sign * w)
        return q
    fields["cheekFullness"] = cheek_fullness

    def jaw_angle(p, kind, sign):
        q = p.copy()
        for sg in (1, -1):
            w = bump(p, (sg * .055 * s, tip.y + .095 * s, chin.z + .008 * s), (.03 * s, .036 * s, .03 * s))
            q += Vector((sg * .006 * s, 0, -.003 * s)) * (sign * w)
        return q
    fields["jawAngle"] = jaw_angle

    def chin_height(p, kind, sign):
        w = smooth((mouth.z - .007 * s - p.z) / (.022 * s)) * lateral(p, .04 * s) * smooth((tip.y + .1 * s - p.y) / (.04 * s))
        return p + Vector((0, 0, -.006 * s * sign * w))
    fields["chinHeight"] = chin_height

    def chin_width(p, kind, sign):
        w = bump(p, (0, chin.y + .006 * s, chin.z + .004 * s), (.042 * s, .038 * s, .026 * s))
        return p + Vector((p.x * .28 * sign * w, 0, 0))
    fields["chinWidth"] = chin_width

    def chin_projection(p, kind, sign):
        w = bump(p, (0, chin.y, chin.z + .002 * s), (.036 * s, .036 * s, .026 * s))
        return p + Vector((0, -.006 * s * sign * w, 0))
    fields["chinProjection"] = chin_projection

    def brow_height(p, kind, sign):
        w = 0.0
        for e in eyes:
            w = max(w, bump(p, (e.x, e.y, brow_z), (.042 * s, .04 * s, .02 * s)))
        return p + Vector((0, 0, .0032 * s * sign * w))
    fields["browHeight"] = brow_height

    def brow_ridge(p, kind, sign):
        w = 0.0
        for e in eyes:
            w = max(w, bump(p, (e.x * .9, e.y - .028 * s, brow_z - .002 * s), (.036 * s, .024 * s, .013 * s)))
        return p + Vector((0, -.003 * s, -.0008 * s)) * (sign * w)
    fields["browRidge"] = brow_ridge

    def brow_tilt(p, kind, sign):
        w = 0.0
        for e in eyes:
            w = max(w, bump(p, (e.x * 1.15, e.y, brow_z), (.032 * s, .04 * s, .017 * s)))
        along = max(-.5, min(1.0, (abs(p.x) - .02 * s) / (.03 * s)))
        return p + Vector((0, 0, .0035 * s * sign * w * along))
    fields["browTilt"] = brow_tilt

    def brow_thickness(p, kind, sign):
        if kind != "brows":
            return p.copy()
        if not is_brow(p):
            return p.copy()
        centre = brow_line(p)
        return p + Vector((0, 0, (p.z - centre) * (.38 if sign > 0 else .3) * sign))
    fields["browThickness"] = brow_thickness

    def eye_size(p, kind, sign):
        centre, _ = eye_of(p)
        w = eye_socket(p, kind)
        return centre + (p - centre) * (1 + (.17 if sign > 0 else .13) * sign * w)
    fields["eyeSize"] = eye_size

    def eye_spacing(p, kind, sign):
        _, sg = eye_of(p)
        return p + Vector((sg * .0028 * s * sign * eye_socket(p, kind), 0, 0))
    fields["eyeSpacing"] = eye_spacing

    def eye_tilt(p, kind, sign):
        if kind == "eyes":
            return p.copy()
        centre, sg = eye_of(p)
        w = bump(p, centre, (.03 * s, .03 * s, .024 * s))
        if not w:
            return p.copy()
        a = math.radians(9) * w * sg * sign
        d = p - centre
        return centre + Vector((d.x * math.cos(a) - d.z * math.sin(a), d.y, d.x * math.sin(a) + d.z * math.cos(a)))
    fields["eyeTilt"] = eye_tilt

    def eye_depth(p, kind, sign):
        return p + Vector((0, -.0026 * s * sign * eye_socket(p, kind), 0))
    fields["eyeDepth"] = eye_depth

    def eye_lids(p, kind, sign):
        if kind == "eyes":
            return p.copy()
        centre, _ = eye_of(p)
        w = bump(p, centre, (.028 * s, .03 * s, .024 * s))
        if not w:
            return p.copy()
        d = p - centre
        # The upper lid turns about the eyeball's horizontal axis: down (heavy) or up (open); the lower lid a little.
        k = smooth(d.z / (.006 * s)) * math.radians(10 if sign < 0 else 7) - smooth(-d.z / (.006 * s)) * math.radians(3)
        a = -sign * k * w
        c, si = math.cos(a), math.sin(a)
        return centre + Vector((d.x, d.y * c - d.z * si, d.y * si + d.z * c))
    fields["eyeLids"] = eye_lids

    def nose_bridge(p, kind, sign):
        w = bump(p, (0, tip.y + .02 * s, tip.z + .026 * s), (.013 * s, .022 * s, .024 * s))
        return p + Vector((0, -.0032 * s * sign * w, 0))
    fields["noseBridge"] = nose_bridge

    def nose_width(p, kind, sign):
        w = bump(p, wings, (.03 * s, .03 * s, .019 * s))
        return p + Vector((p.x * (.32 if sign > 0 else .2) * sign * w, 0, 0))
    fields["noseWidth"] = nose_width

    def nose_length(p, kind, sign):
        w = bump(p, tip, (.02 * s, .024 * s, .024 * s))
        return p + Vector((0, -.0035 * s, -.004 * s)) * (sign * w)
    fields["noseLength"] = nose_length

    def nose_tip(p, kind, sign):
        w = bump(p, (0, tip.y + .002 * s, tip.z - .002 * s), (.013 * s, .015 * s, .013 * s))
        return p + Vector((0, .0008 * s, .0035 * s)) * (sign * w)
    fields["noseTip"] = nose_tip

    def mouth_width(p, kind, sign):
        w = bump(p, lips, (.038 * s, .03 * s, .018 * s))
        return p + Vector((p.x * .15 * sign * w, 0, 0))
    fields["mouthWidth"] = mouth_width

    def lip(p, sign, upper):
        w = bump(p, lips, (.032 * s, .03 * s, .018 * s))
        side_w = smooth((p.z - mouth.z) / (.0025 * s)) if upper else smooth((mouth.z - p.z) / (.0025 * s))
        w *= side_w
        return p + Vector((0, -.0018 * s * sign * w, (p.z - mouth.z) * .55 * sign * w))

    fields["upperLip"] = lambda p, kind, sign: lip(p, sign, True)
    fields["lowerLip"] = lambda p, kind, sign: lip(p, sign, False)

    def mouth_corners(p, kind, sign):
        q = p.copy()
        for sg in (1, -1):
            w = bump(p, (sg * .025 * s, mouth.y - .012 * s, mouth.z), (.018 * s, .026 * s, .016 * s))
            q.z += .0024 * s * sign * w
        return q
    fields["mouthCorners"] = mouth_corners

    def guarded(control):
        field = fields[control]

        def apply(p, kind, sign):
            if kind == "eyes" and control not in EYE_CONTROLS:
                return p.copy()
            if kind == "head" and control in BROW_ONLY:
                return p.copy()
            q = p + (field(p, kind, sign) - p) * GAIN[control] * FIGURE_GAIN[figure].get(control, 1.0)
            if control not in EYE_CONTROLS and (kind == "head" or (kind == "brows" and not is_brow(p))):
                q = keep_on_eyeball(p, q)
            return p + (q - p) * guard(p)
        return apply

    return {control: guarded(control) for control in CONTROLS}


def world_points(obj):
    m = obj.matrix_world
    return [m @ v.co for v in obj.data.vertices]


def brows_of(brows, eye_z, scale):
    """The ``Eyebrows`` mesh holds the brows and the lashes, as separate islands. Returns whether a point is on a brow
    (an island whose mean height is above the lashes) and the brows' centre height at a point's x (the mean height of
    the brow vertices within 4 mm)."""
    import bmesh
    points = world_points(brows)
    bm = bmesh.new()
    bm.from_mesh(brows.data)
    bm.verts.ensure_lookup_table()
    seen, brow_indices = set(), set()
    for start in bm.verts:
        if start.index in seen:
            continue
        seen.add(start.index)
        stack, island = [start], []
        while stack:
            vertex = stack.pop()
            island.append(vertex.index)
            for edge in vertex.link_edges:
                other = edge.other_vert(vertex)
                if other.index not in seen:
                    seen.add(other.index)
                    stack.append(other)
        if sum(points[i].z for i in island) / len(island) > eye_z + .009 * scale:
            brow_indices.update(island)
    bm.free()
    on_brow = {tuple(round(c, 6) for c in points[i]) for i in brow_indices}
    brow_points = [points[i] for i in brow_indices]

    def is_brow(p):
        return tuple(round(c, 6) for c in p) in on_brow

    def centre(p):
        near = [q.z for q in brow_points if abs(q.x - p.x) < .004 and q.x * p.x > 0]
        return sum(near) / len(near) if near else p.z
    return is_brow, centre


def add_keys(head, eyes, brows, face, figure="male"):
    """Adds a Basis and every control's two keys to the three meshes; returns the landmarks and displacement maxima."""
    lm = face["landmarks"](head, eyes)
    brow_top = max(p.z for p in world_points(brows))
    fields = control_fields(lm, brow_top, brows_of(brows, lm["eyes"][0].z, lm["scale"]), figure)
    stats = {}
    for obj, kind in ((head, "head"), (eyes, "eyes"), (brows, "brows")):
        if obj.data.shape_keys:
            obj.shape_key_clear()
        obj.shape_key_add(name="Basis", from_mix=False)
        inverse = obj.matrix_world.inverted()
        points = world_points(obj)
        for control, (lower, upper) in CONTROLS.items():
            for key, sign in ((lower, -1), (upper, 1)):
                block = obj.shape_key_add(name=key, from_mix=False)
                largest = 0.0
                for index, p in enumerate(points):
                    q = fields[control](p, kind, sign)
                    largest = max(largest, (q - p).length)
                    block.data[index].co = inverse @ q
                stats.setdefault(key, {})[kind] = round(largest, 6)
        obj.data.update()
    return lm, brow_top, stats


def fixed_vertices(head, lm, brow_top):
    """The head vertices no key may move: the cranium above the brows, the neck below the chin, the back of the head
    and the ears."""
    s, tip, mouth, chin = lm["scale"], lm["tip"], lm["mouth"], lm["chin"]
    return {i for i, p in enumerate(world_points(head))
            if p.z > brow_top + .01 * s or p.z < chin.z - .035 * s or p.y - tip.y > .13 * s
            or (abs(p.x) > .062 * s and p.y - tip.y > .063 * s and p.z > mouth.z + .014 * s)}


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    face = inputs.load_source("face")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    bpy.ops.import_scene.gltf(filepath=inputs["source"], bone_heuristic="BLENDER", guess_original_bind_pose=False)
    for action in list(bpy.data.actions):
        bpy.data.actions.remove(action)
    imported = list(bpy.context.scene.objects)
    for obj in imported:
        if obj.type == "ARMATURE":
            obj.data.pose_position = "REST"
    bpy.context.view_layer.update()
    meshes = {o.name: o for o in imported if o.type == "MESH" and not o.name.startswith("Icosphere")}
    if "Eyes" not in meshes or "Eyebrows" not in meshes or len(meshes) != 3:
        raise ValueError(f"the head part must hold Eyes, Eyebrows and one head mesh, not {sorted(meshes)}")
    eyes, brows = meshes.pop("Eyes"), meshes.pop("Eyebrows")
    (head,) = meshes.values()
    figure = arguments.get("figure", "male")
    lm, brow_top, stats = add_keys(head, eyes, brows, face, figure)
    fixed = fixed_vertices(head, lm, brow_top)
    points = world_points(head)
    for block in head.data.shape_keys.key_blocks[1:]:
        for i in fixed:
            distance = (block.data[i].co - head.data.vertices[i].co).length
            if distance > 1e-6:
                raise ValueError(f"{block.name} moves the fixed cranium, ears or neck by {distance} m at {points[i]}")
    bpy.ops.object.select_all(action="DESELECT")
    for obj in imported:
        if not obj.name.startswith("Icosphere"):
            obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True,
        export_yup=True, export_texcoords=True, export_normals=True, export_tangents=False,
        export_animations=False, export_skins=True, export_morph=True, export_morph_normal=True,
        export_cameras=False, export_lights=False, export_extras=False)
    return {
        "recipe": "face-controls-v1", "controls": {control: list(pair) for control, pair in CONTROLS.items()}, "head": head.name,
        "maxDisplacement": stats, "fixedVertices": len(fixed),
    }
