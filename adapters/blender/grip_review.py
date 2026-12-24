"""Every grip of the villagers as a small model to look at: the prop, upright, held by the hands of several people side by side.

  blender -b --python grip_review.py -- request.json

``request``: ``people`` {name: dressed .blend}, ``out``, ``hands`` (the tools and cache of ``hand_grips.Hands``), ``props`` or all of
them. Writes ``<out>/<prop>.glb``, whose node ``grip`` is where the first hand holds, and ``<out>/grips.json`` with what each
hand measures. The hands are cut off below the elbow and frozen in the grip the clips use.
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy  # noqa: E402
import bmesh  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

import hand_grips  # noqa: E402
import human_clips  # noqa: E402
import library_motion as lm  # noqa: E402

SKIN = 1024            # pixels of a hand's own piece of the skin texture's sheet
CUT = .35              # how much of the forearm goes along
# What both palms carry, and a hand that steadies or cradles, stands here as the clips ask for it.
SURFACES = {
    "crate": {s: {"at": (x, .02, 0), "palm": (0, 0, 1), "fingers": (.25 * (1 if s == "r" else -1), -1, 0)} for s, x in (("r", -.14), ("l", .14))},
    "bowl": {"l": {"at": (0, .012, 0), "palm": (0, 0, 1), "fingers": (0, -1, 0)}},
    "table": {"l": {"at": (.05, 0, 0), "palm": (0, 0, -1), "fingers": (0, 1, 0)}},
}


def holds():
    out = {prop: {"r": hold} for prop, hold in hand_grips.HOLDS.items() if "radius" in hold}
    return {**out, **SURFACES}


def in_prop(prop, hold, joint):
    """The hand joint in the prop's own frame: a bare handle's grip is found along +Z."""
    if "radius" not in hold or prop in hand_grips.WHOLE:
        return joint
    along, ahead = Vector(hold["thumb"]), Vector(hold.get("fingers", (0, 1, 0)))
    return Matrix.LocRotScale(Vector(hold["at"]), Matrix((ahead.cross(along), ahead, along)).transposed().to_quaternion(), None) @ joint


def frozen(rig, body, side, name):
    """The posed hand and a piece of its forearm as a plain mesh."""
    graph = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(body.evaluated_get(graph), depsgraph=graph)
    mesh.transform(body.matrix_world)
    elbow, wrist = (rig.matrix_world @ rig.pose.bones[f"{j}_{side}"].head for j in ("lowerarm", "hand"))
    along, own = (wrist - elbow).normalized(), {g.index for g in body.vertex_groups if g.name.endswith(f"_{side}") and g.name.split("_")[0] in ("lowerarm", "hand", "index", "middle", "ring", "pinky", "thumb")}
    kept = {v.index for v in body.data.vertices if sum(g.weight for g in v.groups if g.group in own) > .5 and (mesh.vertices[v.index].co - wrist).dot(along) > -CUT * (wrist - elbow).length}
    work = bmesh.new()
    work.from_mesh(mesh)
    bmesh.ops.delete(work, geom=[v for v in work.verts if v.index not in kept], context="VERTS")
    work.to_mesh(mesh)
    work.free()
    o = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(o)
    return o


def person(request, who, blend, store):
    bpy.ops.wm.open_mainfile(filepath=blend)
    rig = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    rest, body = lm.Rest(rig), next(o for o in rig.children if o.name == "body")
    hands, made, measured = hand_grips.Hands(rig, rest, *request["hands"]), [], {}
    hands.prepare()
    for prop, sides in holds().items():
        if request.get("props") and prop not in request["props"]:
            continue
        for side, hold in sides.items():
            joint, closed = hands.grip(prop, side, hold)
            pose = lm.Pose(rest, dict(rest.turn), rest.at["pelvis"].copy())
            for j in lm.CHAINS[f"fingers.{side}"]:
                if rest.names[j] in closed:
                    pose.turns[j] = closed[rest.names[j]] @ rest.turn[j]
            lm.bake(rig, "grip", [pose, pose])
            bpy.context.scene.frame_set(0)
            o = frozen(rig, body, side, f"{prop}.{who}.{side}")
            own = in_prop(prop, hold, joint)
            o.data.transform(own @ rest.matrix[f"hand_{side}"].inverted())
            o["grip"] = [x for row in own for x in row]
            made.append(o)
            seen = hands.report[f"{prop}.{side}"]
            measured.setdefault(prop, {})[f"{who}.{side}"] = {"fingers": len([f for f in seen["touching"] if f != "thumb"]), "thumb": "thumb" in seen["touching"], "skinInPropMm": seen["skinMm"], "gapsMm": seen["gapsMm"]}
    for image in {n.image for o in made for m in o.data.materials for n in m.node_tree.nodes if n.type == "TEX_IMAGE" and n.image}:
        if max(image.size) > SKIN:
            image.scale(SKIN, SKIN)
        image.file_format = "JPEG"
        image.pack()
    path = os.path.join(store, who + ".hands.blend")
    bpy.data.libraries.write(path, set(made), fake_user=True)
    return path, measured


def show(request, stores):
    """One GLB per prop: the same prop once for each person, each with that person's hands on it."""
    for prop in holds():
        if request.get("props") and prop not in request["props"]:
            continue
        bpy.ops.wm.read_factory_settings(use_empty=True)
        scene, made = bpy.context.scene, []
        wide = None
        for k, (who, path) in enumerate(stores.items()):
            with bpy.data.libraries.load(path) as (there, here):
                here.objects = [n for n in there.objects if n.startswith(f"{prop}.{who}.")]
            held = human_clips.join(f"{prop}.{who}", human_clips.PROPS[prop][0]())
            if wide is None:
                xs = [v.co.x for v in held.data.vertices] + [v.co.x for o in here.objects for v in o.data.vertices]
                wide = max(xs) - min(xs) + .08
                grip = bpy.data.objects.new("grip", None)
                scene.collection.objects.link(grip)
                m = here.objects[0]["grip"]
                grip.matrix_world = Matrix([m[i:i + 4] for i in range(0, 16, 4)])
                made.append(grip)
            for o in here.objects:
                scene.collection.objects.link(o)
            for o in (held, *here.objects):
                o.location.x += k * wide
                made.append(o)
                for key in list(o.keys()):
                    del o[key]
        bpy.ops.object.select_all(action="DESELECT")
        for o in made:
            o.select_set(True)
        bpy.ops.export_scene.gltf(filepath=os.path.join(request["out"], prop + ".glb"), export_format="GLB", use_selection=True, export_animations=False, export_yup=True,
                                  export_skins=False, export_morph=False, export_image_format="JPEG", export_jpeg_quality=88)


def main():
    with open(sys.argv[sys.argv.index("--") + 1]) as file:
        request = json.load(file)
    os.makedirs(request["out"], exist_ok=True)
    stores, record = {}, {}
    for who, blend in request["people"].items():
        stores[who], measured = person(request, who, blend, request["out"])
        for prop, hands in measured.items():
            record.setdefault(prop, {}).update(hands)
    show(request, stores)
    for path in stores.values():
        os.unlink(path)
    with open(os.path.join(request["out"], "grips.json"), "w") as file:
        json.dump(record, file, indent=2)


if __name__ == "__main__":
    main()
