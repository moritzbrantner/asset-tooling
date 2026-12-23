"""The Blender steps of scripts/build-anatomical-humans.ts, each one call with a JSON request:

  blender -b --python anatomical_humans_build.py -- <request.json>

- ``wardrobe``: draws the sewing patterns of the ``wanted`` garments and paints their looks into ``wardrobe`` (needs the
  MPFB add-on enabled).
- ``person``: builds a design into ``<out>/<person>.blend`` (needs the MPFB add-on enabled). With ``stageOnly`` it only
  writes the garments to drape into ``drape``.
- ``stage``: writes a NeDO stage per clip into ``cloth``.
- ``pack``, ``unpack``: keep the simulations' results in one small file, and lay it out again.
- ``export``: bakes every clip and writes ``<out>/<id>.glb``, ``<out>/<id>.clips.json`` (props, seats, contacts, the
  measured checks) and one GLB per prop.
- ``review``: bakes clips and renders frames of them, or of a blended sequence, into ``frames``.
"""
import json
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import anatomical_human  # noqa: E402
import human_clips as hc  # noqa: E402
import library_motion as lm  # noqa: E402
import nedo_cloth  # noqa: E402

LIMITS = {"slipMm": 1.0, "jumpDegrees": 16.0, "fingerJumpDegrees": 25.0, "strikeDegrees": 28.0, "mouthMm": 6.0, "fistMm": 12.0, "seamDegrees": .1, "skirtJumpDegrees": 50, "clothInsideShare": .05}


def takes_of(clips):
    return sorted({part["clip"] for c in clips.values() for part in [c["base"], *c.get("layers", [])] if part["clip"][:2].isdigit()})


def open_studio(request):
    bpy.ops.wm.open_mainfile(filepath=request["blend"])
    rig = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    meshes = [o for o in bpy.data.objects if o.type == "MESH" and not o.name.startswith("sim.")]
    for o in [o for o in bpy.data.objects if o.name in ("Cube", "Light", "Camera")]:
        meshes = [m for m in meshes if m is not o]
        bpy.data.objects.remove(o)
    with open(request["clips"]) as file:
        clips = json.load(file)
    library = lm.Library([*request["libraries"], *(os.path.join(request["takes"], t + ".bvh") for t in takes_of(clips))])
    return hc.Studio(rig, library, clips, request.get("cloth")), rig, meshes, clips


def use_gpu():
    """Bakes on the graphics card where Cycles finds one, but not on a machine whose card is shared under a lock."""
    if os.environ.get("ASSET_TOOLING_GPU_LOCK"):
        return
    settings = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("OPTIX", "CUDA"):
        try:
            settings.compute_device_type = kind
        except TypeError:
            continue
        settings.get_devices()
        if any(d.type == kind for d in settings.devices):
            for d in settings.devices:
                d.use = d.type == kind
            bpy.context.scene.cycles.device = "GPU"
            return


def wardrobe(request):
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    anatomical_human.make_wardrobe(request["wardrobe"], request["wanted"], anatomical_human.load_painters(HERE))


def person(request):
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    with open(request["design"]) as file:
        design = json.load(file)
    use_gpu()
    anatomical_human.build(design, anatomical_human.load_painters(HERE), request["wardrobe"], request.get("drape"), request.get("stageOnly", False))
    if request.get("stageOnly"):
        return
    bpy.ops.wm.save_as_mainfile(filepath=request["blend"])


def stage(request):
    studio, rig, _, clips = open_studio(request)
    if "sim.cloth" not in bpy.data.objects:
        return  # Nobody in a shirt and trousers needs it.
    for name in request["names"]:
        spec = clips[name]
        poses = studio.build(spec)[0]
        lead = studio.build(clips[spec["after"]])[0] if spec.get("after") else ()
        nedo_cloth.stage(os.path.join(request["cloth"], name + ".npz"), rig, poses, name.endswith("_Loop"), studio.seat(poses, spec), lead)


def pack(request):
    studio, rig, _, _ = open_studio(request)
    nedo_cloth.pack(request["store"], request["design"], rig, studio, request["names"], request["drape"], request["cloth"])


def unpack(request):
    nedo_cloth.unpack(request["store"], request["design"], request["drape"], request["cloth"])


def turned(a, b):
    angle = a.rotation_difference(b).angle
    return math.degrees(min(angle, math.tau - angle))


def measure(studio, name, spec, poses, props, mouth):
    """What a viewer would notice: a planted foot that slides, a joint that jerks, food that misses, a loop that jumps."""
    at = [p.solve() for p in poses]
    out = {"seconds": round((len(poses) - 1) / lm.FPS, 3)}
    if spec["base"]["clip"] not in ("Walk_Loop", "Sitting_Enter", "Sitting_Exit"):
        out["slipMm"] = round(1000 * max((p[f"foot_{s}"] - at[0][f"foot_{s}"]).length for p in at for s in lm.SIDES), 2)
    jump = {False: 0, True: 0}
    for a, b, c in zip(poses, poses[1:], poses[2:]):
        for j in lm.JOINTS:
            finger = "_0" in j and not j.startswith("spine") and j != "neck_01"
            jump[finger] = max(jump[finger], turned(a.turns[j].rotation_difference(b.turns[j]), b.turns[j].rotation_difference(c.turns[j])))
    out["strikeDegrees" if spec.get("strike") else "jumpDegrees"], out["fingerJumpDegrees"] = round(jump[False], 2), round(jump[True], 2)
    if name.endswith("_Loop"):
        out["seamDegrees"] = round(max(turned(poses[0].turns[j], poses[-1].turns[j]) for j in lm.JOINTS), 3)
    gaps = []
    for prop, joint, seat in props:
        lip = hc.PROPS[prop][1]
        if lip and max(mouth) > .98:
            for pose, near in zip(poses, mouth):
                if near > .98:
                    head = pose.turns["head"] @ studio.rest.turn["head"].inverted()
                    gaps.append(((hc.hand_matrix(pose, joint[-1]) @ seat @ Vector(lip)) - pose.solve()["head"] - head @ studio.mouth).length)
    for held, (_, joint, seat) in zip(spec.get("props", []), props):
        if held.get("haft"):  # Both fists stay on a long tool.
            off = 0
            for pose in poses:
                tool = hc.hand_matrix(pose, joint[-1]) @ seat
                along = tool.to_quaternion() @ Vector((0, 0, 1))
                for s in lm.SIDES:
                    to = studio.fist(pose, s) - tool.to_translation()
                    off = max(off, (to - along * to.dot(along)).length)
            out["fistMm"] = round(1000 * off, 1)
    if any(p.get("mouth") for p in spec.get("props", [])):
        out["mouthMm"] = round(1000 * max(gaps), 2) if gaps else None
        out["contactSeconds"] = [round(i / lm.FPS, 3) for i in range(1, len(mouth)) if mouth[i] > .98 >= mouth[i - 1]]
    failures = [f"{name}: {key} {out[key]} over {limit}" for key, limit in LIMITS.items() if key in out and (out[key] is None or out[key] > limit)]
    return out, failures


FROM_GLTF = Matrix.Rotation(math.radians(90), 4, "X")


def matrix(m):
    """``m`` for a consumer of the GLBs, row by row. A joint keeps its axes through the export; a prop's own mesh is
    turned to glTF's +Y up."""
    return [[round(x, 6) for x in row] for row in m @ FROM_GLTF]


def point(p):
    """A Blender point in glTF's axes."""
    return [round(x, 5) for x in (p[0], p[2], -p[1])]


def cloth_into_body(rig, meshes, count):
    """How deep the finished skirt mesh reaches into the clothed body, in millimetres: the worst vertex, and the share
    of vertices more than 5 mm deep, over every fourth frame."""
    body, skirt = bpy.data.objects.get("sim.body"), next((m for m in meshes if any(g.name.startswith("skirt_") for g in m.vertex_groups)), None)
    if not body or not skirt:
        return {}
    body.hide_set(False)
    worst, deep, seen = 0, 0, 0
    for i in range(0, count, 4):
        bpy.context.scene.frame_set(i)
        graph = bpy.context.evaluated_depsgraph_get()
        tree = BVHTree.FromObject(body, graph)
        mesh = skirt.evaluated_get(graph).to_mesh()
        for v in mesh.vertices:
            at, normal, _, distance = tree.find_nearest(v.co)
            inside = distance if distance < .12 and (v.co - at).dot(normal) < 0 else 0
            worst, deep, seen = max(worst, inside), deep + (inside > .005), seen + 1
        skirt.evaluated_get(graph).to_mesh_clear()
    body.hide_set(True)
    return {"clothIntoBodyMm": round(1000 * worst, 1), "clothInsideShare": round(deep / seen, 4)}


def export(request):
    studio, rig, meshes, clips = open_studio(request)
    record, failures, seen = {}, [], {}
    actions = {}
    for name in request["names"]:
        spec = clips[name]
        poses, props, action = studio.bake(name, spec, meshes)
        mouth = studio.mouth_curve
        actions[name] = [(rig, action)] + [(m.data.shape_keys, m.data.shape_keys.animation_data.action) for m in meshes if m.data.shape_keys]
        record[name], bad = measure(studio, name, spec, poses, props, mouth)
        failures += bad
        record[name].update(loop=name.endswith("_Loop"), props=[{"prop": p, "joint": j, "matrix": matrix(seat if j else FROM_GLTF.inverted() @ seat)} for p, j, seat in props])
        seat = studio.seat(poses, spec)
        if seat:
            record[name]["seat"] = {"x": round(seat[0], 4), "y": round(seat[1], 4), "top": round(seat[2], 4), "radius": seat[3]}
        if studio.cloth:
            record[name].update(cloth_into_body(rig, meshes, len(poses)), skirtJumpDegrees=round(studio.skirt_jump, 1))
            if record[name].get("clothInsideShare", 0) > LIMITS["clothInsideShare"]:
                failures.append(f"{name}: {record[name]['clothInsideShare']:.0%} of the skirt lies inside the legs")
            if studio.skirt_jump > LIMITS["skirtJumpDegrees"]:
                failures.append(f"{name}: a skirt joint turns by {studio.skirt_jump:.0f} degrees more from one frame to the next")
        seen.update({p: None for p, _, _ in props})
    if failures:
        raise RuntimeError("; ".join(failures))
    rig.animation_data.action = None
    for name, owned in actions.items():
        for owner, action in owned:
            owner.animation_data.action = None
            track = owner.animation_data.nla_tracks.new()
            track.name = name
            track.strips.new(name, 0, action)
            track.mute = False
    bpy.context.scene.render.fps = lm.FPS
    bpy.ops.object.select_all(action="DESELECT")
    for o in (rig, *meshes):
        o.hide_set(False)
        o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=os.path.join(request["out"], rig.name + ".glb"), export_format="GLB", use_selection=True, export_animations=True,
                              export_animation_mode="NLA_TRACKS", export_force_sampling=False, export_optimize_animation_size=True, export_morph=True,
                              export_morph_normal=False, export_yup=True, export_image_format="AUTO", export_skins=True, export_def_bones=False)
    triangles = {m.name: sum(len(p.vertices) - 2 for p in m.data.polygons) for m in meshes}
    with open(os.path.join(request["out"], rig.name + ".clips.json"), "w") as file:
        head = studio.rest.matrix["head"].inverted() @ Vector(rig["mouth"])
        json.dump({"id": rig.name, "fps": lm.FPS, "mouth": {"joint": studio.rest.names["head"], "position": [round(x, 5) for x in head]},
                   "lips": {p: point(hc.PROPS[p][1]) for p in seen if hc.PROPS[p][1]},"triangles": sum(triangles.values()), "meshes": triangles, "joints": len(rig.data.bones),
                   "wears": rig["worn"].to_dict(), "clips": record}, file, indent=2)
        file.write("\n")
    for prop in seen:
        o = hc.join(prop, hc.PROPS[prop][0]())
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True)
        bpy.ops.export_scene.gltf(filepath=os.path.join(request["out"], f"prop.{prop}.glb"), export_format="GLB", use_selection=True, export_animations=False)


# --- review ---------------------------------------------------------------------------------------------------------

def light(scene):
    for name, at, power, size, colour in (("key", (-2.2, -3.2, 3.2), 210, 1.6, (1, .95, .88)), ("fill", (3.2, -2.6, 1.8), 70, 3, (.8, .88, 1)),
                                          ("rim", (1.5, 3.2, 3), 190, 1.2, (1, 1, 1))):
        lamp = bpy.data.lights.new(name, "AREA")
        lamp.energy, lamp.size, lamp.color = power, size, colour
        o = bpy.data.objects.new(name, lamp)
        scene.collection.objects.link(o)
        o.location = at
        o.rotation_euler = (Vector((0, 0, 1.1)) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    scene.world = bpy.data.worlds.new("review")
    background = next((n for n in scene.world.node_tree.nodes if n.type == "BACKGROUND"), None)
    if background:
        background.inputs[0].default_value = (.2, .21, .23, 1)
    bpy.ops.mesh.primitive_plane_add(size=30)
    bpy.context.object.data.materials.append(hc.paint("review.ground", (.17, .17, .16), .95))


def seat_props(studio, seat):
    x, y, top, _ = seat
    s = hc.join("stool", hc.stool())
    s.location = (x, y, top)
    legs = [hc.tube("leg", [(a * 1.25 + x, b * 1.25 + y, 0), (a * .8 + x, b * .8 + y, top - .02)], .016, hc.wood()) for a in (-.11, .11) for b in (-.11, .11)]
    return [s, *legs]


def review(request):
    """Every ``step``-th frame of each clip, or with ``sequence`` the clips crossfaded into one take."""
    studio, rig, meshes, clips = open_studio(request)
    scene = bpy.context.scene
    light(scene)
    camera = bpy.data.objects.new("review", bpy.data.cameras.new("review"))
    scene.collection.objects.link(camera)
    scene.camera = camera
    scene.render.engine = "BLENDER_EEVEE"
    scene.eevee.taa_render_samples = 16
    scene.view_settings.view_transform = "AgX"
    scene.render.fps = lm.FPS
    scene.render.resolution_x, scene.render.resolution_y = request["size"]

    def shoot(name, count, low, lens):
        camera.data.lens = lens
        camera.location = request.get("camera", (-1.5, -3.6, 1.45))
        camera.rotation_euler = (Vector((0, -.1, low)) - camera.location).to_track_quat("-Z", "Y").to_euler()
        for k, i in enumerate(range(0, count, request.get("step", 1))):
            scene.frame_set(i)
            scene.render.filepath = os.path.join(request["frames"], name, f"{k:04d}.png")
            bpy.ops.render.render(write_still=True)

    if request.get("sequence"):
        steps, actions, seat, held = request["sequence"], {}, None, None
        for name in dict.fromkeys(n for n, _ in steps):
            poses, props, actions[name] = studio.bake(name, clips[name], [])
            seat = seat or studio.seat(poses, clips[name])
            held = held or (props[0] if props else None)
        _, _, frames = hc.sequence(rig, "sequence", steps, actions)
        if held:
            hc.attach(rig, *held)
        if seat:
            seat_props(studio, seat)
        shoot("sequence", len(frames), .9, 68)
        return
    for name in request["names"]:
        spec = clips[name]
        poses, props, _ = studio.bake(name, spec, meshes)
        shown = [hc.attach(rig, *p) for p in props]
        seat = studio.seat(poses, spec)
        if seat:
            shown += seat_props(studio, seat)
        shoot(name, len(poses) - 1, .78 if seat else .98, 80 if seat else 74)
        for o in shown:
            bpy.data.objects.remove(o)


if __name__ == "__main__":
    with open(sys.argv[sys.argv.index("--") + 1]) as given:
        asked = json.load(given)
    {"wardrobe": wardrobe, "person": person, "stage": stage, "pack": pack, "unpack": unpack, "export": export, "review": review}[asked["step"]](asked["request"])
