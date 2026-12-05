"""Facial hair follows the face (#856): the head's face option and face control targets as beard shape keys.

The declared inputs are ``head`` (the male head part carrying the #348 face option and the #854 face control morph
targets) and ``source`` (the beards: static meshes in the same rest model space). Each beard vertex takes the
displacement of the skin under it: the inverse-distance mix of the nearest head vertices, so a moustache rides the
upper lip, a chin beard the chin and a strap the jaw, and a long beard's hanging part moves with the chin and jaw it
hangs from. A target that moves no vertex of a beard by ``THRESHOLD`` or more is left off that beard.

Only the shape keys come back onto the shipped beards (``scripts/build-hair-kit.ts``, by vertex position; positions only,
the displacements are small enough to keep the rest normals). The age,
build and physique keys come from ``male_variety.py`` as before. No randomness is used.
"""
import bpy
from mathutils import Vector
from mathutils.kdtree import KDTree

HEAD = "SuperHero_Male"
NEAREST = 6
THRESHOLD = .0005


def validate(p, inputs):
    if type(p) is not dict or set(p) != {"schemaVersion", "targets"} or p["schemaVersion"] != 1:
        raise ValueError("the face follow takes schemaVersion 1 and targets")
    if type(p["targets"]) is not list or not p["targets"] or not all(type(t) is str for t in p["targets"]):
        raise ValueError("targets must name the head's morph targets to follow")
    if set(inputs) != {"head", "source"}:
        raise ValueError("the face follow takes exactly the inputs head and source")


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path, bone_heuristic="BLENDER", guess_original_bind_pose=False)
    return [o for o in bpy.data.objects if o not in before]


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    imported = import_glb(inputs["head"])
    for o in imported:
        if o.type == "ARMATURE":
            o.data.pose_position = "REST"
    bpy.context.view_layer.update()
    head = next((o for o in imported if o.type == "MESH" and o.name.split(".")[0] == HEAD), None)
    if head is None or not head.data.shape_keys:
        raise ValueError(f"the head input has no {HEAD} mesh with shape keys")
    blocks = head.data.shape_keys.key_blocks
    missing = [t for t in arguments["targets"] if t not in blocks]
    if missing:
        raise ValueError(f"the head has no targets {missing}")
    m = head.matrix_world
    basis = [m @ v.co for v in head.data.vertices]
    tree = KDTree(len(basis))
    for i, p in enumerate(basis):
        tree.insert(p, i)
    tree.balance()
    deltas = {t: [m.to_3x3() @ (blocks[t].data[i].co - head.data.vertices[i].co) for i in range(len(basis))] for t in arguments["targets"]}
    for action in list(bpy.data.actions):
        bpy.data.actions.remove(action)
    beards = sorted((o for o in import_glb(inputs["source"]) if o.type == "MESH"), key=lambda o: o.name)
    report = {}
    for obj in beards:
        if obj.data.shape_keys:
            raise ValueError(f"{obj.name} already has shape keys; follow the unkeyed beard")
        mw = obj.matrix_world
        to_local = mw.inverted().to_3x3()
        mixes = []
        for v in obj.data.vertices:
            near = tree.find_n(mw @ v.co, NEAREST)
            weights = [(index, 1 / (distance + 1e-4) ** 2) for _, index, distance in near]
            total = sum(w for _, w in weights)
            mixes.append([(index, w / total) for index, w in weights])
        moved = {}
        offsets = {}
        for target in arguments["targets"]:
            delta = deltas[target]
            offs = []
            for mix in mixes:
                d = Vector()
                for index, w in mix:
                    d += delta[index] * w
                offs.append(d)
            biggest = max(d.length for d in offs)
            if biggest >= THRESHOLD:
                offsets[target] = offs
                moved[target] = round(biggest, 4)
        if offsets:
            obj.shape_key_add(name="Basis", from_mix=False)
            for target in arguments["targets"]:
                if target not in offsets:
                    continue
                key = obj.shape_key_add(name=target, from_mix=False)
                for v, d in zip(obj.data.vertices, offsets[target]):
                    key.data[v.index].co = v.co + to_local @ d
        report[obj.name] = moved
    bpy.ops.object.select_all(action="DESELECT")
    for o in beards:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True,
        export_normals=True, export_tangents=False, export_animations=False, export_skins=False, export_morph=True,
        export_morph_normal=False, export_cameras=False, export_lights=False, export_extras=False, export_materials="NONE")
    return {"recipe": "hair-face-follow-v1", "beards": report}
