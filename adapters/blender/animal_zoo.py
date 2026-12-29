"""The cartoon route of the animal animation kit (docs/animal-animations.md#cartoon-animals-on-rigid-joints): Zoo's expressive animals
(zoo_animals.py) walk, trot, gallop, back up and turn by the kit's gait tables.

The declared Python inputs: ``zoo`` (zoo_animals.py, which builds the animal with its own clips), ``rig`` (animal_rig.py, for its poses)
and ``clips`` (animal_clips.py); ``gaits`` is animal-gaits.json. The animal's ``walk`` is replaced, ``idle``, ``feed`` and ``rest`` stay as they
are, and the other gaits are added. A leg here is two rigid parts, a hip and a knee or hock, so the two are solved directly; the hoof
stands on one place while the animal passes over it, as in the skinned animals.
"""
import json
import math
from types import SimpleNamespace

import bpy
import numpy as np
from mathutils import Euler, Quaternion, Vector

# How each animal moves: its weight, its share of the tables' speed and stride (short: a straight leg has nothing to give), and its gaits.
ZOO = {
    "zebra": {"heft": 0.35, "gaits": ("Walk", "Trot", "Gallop"), "tempo": {"Walk": (0.62, 0.62), "Trot": (0.72, 0.72), "Gallop": (0.72, 0.78), "WalkBack": (0.7, 0.62)}},
    "giraffe": {"heft": 0.6, "walk": "Amble", "gaits": ("Walk", "Gallop"), "tempo": {"Amble": (0.48, 0.62), "Gallop": (0.55, 0.72), "WalkBack": (0.6, 0.6)}},
    "tiger": {"heft": 0.4, "gallop": "GallopRotary", "gaits": ("Walk", "Trot", "Gallop"), "tempo": {"Walk": (0.62, 0.64), "Trot": (0.72, 0.74), "GallopRotary": (0.72, 0.8), "WalkBack": (0.7, 0.64)}},
    "elephant": {"heft": 1.0, "walk": "Amble", "gaits": ("Walk",), "tempo": {"Amble": (0.42, 0.62), "WalkBack": (0.55, 0.6)}},
    "capybara": {"heft": 0.4, "gaits": ("Walk", "Trot", "Gallop"), "tempo": {"Walk": (0.62, 0.66), "Trot": (0.7, 0.72), "Gallop": (0.68, 0.8), "WalkBack": (0.7, 0.66)}},
}
LEGS = {"FL": "leg_3", "FR": "leg_2", "HL": "leg_1", "HR": "leg_0"}
NAMES = {"Walk": "walk", "Trot": "trot", "Gallop": "gallop", "WalkBack": "walk_back", "TurnLeft": "turn_left", "TurnRight": "turn_right"}


class Rigid:
    """The animal as the gait generator sees it: hip height, where the hooves stand, how far shoulders and hips lie apart."""
    bird, profile = False, "hoofed-quadruped"

    def __init__(self, objects, rig):
        self.objects, self.R = objects, rig
        at = {name: obj.matrix_world.translation.copy() for name, obj in objects.items()}
        self.legs = tuple(LEGS)
        self.hip = {leg: at[name] for leg, name in LEGS.items()}
        self.knee = {leg: at[name + "_lower"] for leg, name in LEGS.items()}
        self.tail, self.sole, self.shoe = {}, {}, {}
        for leg, name in LEGS.items():
            points = [obj.matrix_world @ v.co for obj in (objects[name + "_lower"],) for v in obj.data.vertices]
            low = min(p.z for p in points)
            sole = [p for p in points if p.z < low + 0.01]
            self.sole[leg] = Vector((sum(p.x for p in sole) / len(sole), sum(p.y for p in sole) / len(sole), low))
            self.tail[f"Paw{leg}"] = Vector((self.sole[leg].x, self.sole[leg].y, 0.0))
            self.shoe[leg] = np.array([tuple(p - self.knee[leg]) for p in points if p.z < low + 0.5 * (self.knee[leg].z - low)])
        self.size = self.hip["HL"].z
        self.hips, self.shoulders = self.hip["HL"].x, self.hip["FL"].x
        self.body = at["body"]
        self.short = 0.0

    def stand(self, pose, lower):
        """The body's turn and place: the spine's bend is shared between its two ends."""
        turn = self.R.spun(tuple(b + s / 2 for b, s in zip(pose.body, pose.spine)))
        pivot = Vector((self.hips + (self.shoulders - self.hips) * pose.pivot, 0, self.body.z))
        return turn, pivot, Vector(pose.move) - Vector((0, 0, lower))

    def placed(self, stand, point):
        turn, pivot, move = stand
        return pivot + move + turn @ (point - pivot)

    def reach(self, leg):
        return (self.knee[leg] - self.hip[leg]).length, (self.sole[leg] - self.knee[leg]).length

    def target(self, leg, pose):
        foot = pose.feet[leg]
        return self.sole[leg] + Vector((foot.x, foot.y * self.R.side(leg), foot.z))

    def sinks(self, poses, loop):
        """How far the body sinks in every sample so that each standing leg reaches its place, smoothly."""
        needs = []
        for pose in poses:
            need = 0.0
            for leg in self.legs:
                if pose.feet[leg].planted:
                    a, b = self.reach(leg)
                    stand = self.stand(pose, 0.0)
                    away = self.target(leg, pose) - self.placed(stand, self.hip[leg])
                    flat, long = math.hypot(away.x, away.y), 0.998 * (a + b)
                    need = max(need, -away.z - math.sqrt(max(long * long - flat * flat, 0.0)))
            needs.append(need)
        count, reach = len(needs), 6
        at = (lambda i: needs[i % (count - 1)]) if loop else (lambda i: needs[min(max(i, 0), count - 1)])
        wide = [max(at(i + k) for k in range(-reach, reach + 1)) for i in range(count)]
        over = (lambda i: wide[i % (count - 1)]) if loop else (lambda i: wide[min(max(i, 0), count - 1)])
        bell = [math.exp(-0.5 * (k / 2.6) ** 2) for k in range(-reach, reach + 1)]
        return [sum(w * over(i + k) for w, k in zip(bell, range(-reach, reach + 1))) / sum(bell) for i in range(count)]

    def leg_turns(self, leg, pose, stand):
        """The hip's and the knee's turns that put the hoof on its place. A wide paw rolls over its edge: it is lifted by as much as
        its toe or heel would go into the ground."""
        rise = 0.0
        for _ in range(10):
            hip, knee, at_knee = self.solved(leg, pose, stand, rise)
            turned = np.array((stand[0] @ hip @ knee).to_matrix())
            low = at_knee.z + float((self.shoe[leg] @ turned[2]).min()) - (0.0 if pose.feet[leg].planted else 0.75 * pose.feet[leg].z)  # swinging, it clears the ground
            if low > -5e-4 and (rise == 0 or low < 5e-4 or not pose.feet[leg].planted):
                break
            rise = max(0.0, rise - low)
        return hip, knee

    def solved(self, leg, pose, stand, rise):
        turn = stand[0]
        away = turn.inverted() @ (self.target(leg, pose) + Vector((0, 0, rise)) - self.placed(stand, self.hip[leg]))
        a, b = self.reach(leg)
        aside = math.atan2(away.y - (self.sole[leg].y - self.hip[leg].y), -away.z)
        ahead = math.atan2(away.x, math.hypot(away.y, away.z))
        d = min(max(away.length, abs(a - b) + 1e-4), 0.9999 * (a + b))
        self.short = max(self.short, away.length - d if pose.feet[leg].planted else 0.0)
        bend = 1 if leg[0] == "F" else -1
        at_hip = math.acos(min(max((a * a + d * d - b * b) / (2 * a * d), -1), 1))
        at_knee = math.pi - math.acos(min(max((a * a + b * b - d * d) / (2 * a * b), -1), 1))
        slant = lambda v: math.atan2(v.x, -v.z)
        upper, lower = slant(self.knee[leg] - self.hip[leg]), slant(self.sole[leg] - self.knee[leg])
        hip = ahead + bend * at_hip - upper
        knee = -bend * at_knee - (lower - upper)
        first, second = Quaternion((1, 0, 0), aside) @ Quaternion((0, 1, 0), -hip), Quaternion((0, 1, 0), -knee)
        return first, second, self.placed(stand, self.hip[leg]) + turn @ first @ (self.knee[leg] - self.hip[leg])

    def play(self, poses, loop):
        """Every joint's turn per sample, and the body's shift."""
        self.short = 0.0
        out = {name: [] for name in ("body", "neck", "head", "tail", *LEGS.values(), *(name + "_lower" for name in LEGS.values()))}
        shift = []
        for pose, lower in zip(poses, self.sinks(poses, loop)):
            stand = self.stand(pose, lower)
            turn = stand[0]
            out["body"].append(turn)
            shift.append(self.placed(stand, self.body) - self.body)
            pitch = math.degrees(turn.to_euler().y)
            e = lambda x, y, z: Euler((math.radians(x), math.radians(y), math.radians(z))).to_quaternion()
            out["neck"].append(e(0, 0.7 * pose.neck[1] - 0.6 * pitch, 0.6 * pose.neck[2]))
            out["head"].append(e(0, -0.3 * pose.neck[1] - 0.3 * pitch, 0.4 * pose.head[2]))
            out["tail"].append(e(1.6 * pose.tail[0][1], pose.tail[0][0] - 6, 0))
            for leg, name in LEGS.items():
                hip, knee = self.leg_turns(leg, pose, stand)
                out[name].append(hip)
                out[name + "_lower"].append(knee)
        return out, shift


def write(objects, clip, turns, shift, rig):
    """The clip as the zoo recipe writes its own: one muted track a joint, linear keys where the motion needs them. Every joint the other
    clips move is held, so that clips cross-fade."""
    for name, obj in objects.items():
        if name == "animal_root":
            continue
        action = bpy.data.actions.new(f"{name}|{clip}")
        slot = action.slots.new(id_type="OBJECT", name=name)
        bag = action.layers.new("Layer").strips.new(type="KEYFRAME").channelbag(slot, ensure=True)
        count = len(shift)

        def curves(path, values, tolerance):
            keep = rig.kept(values, tolerance)
            for axis in range(values.shape[1]):
                curve = bag.fcurves.new(path, index=axis)
                curve.keyframe_points.add(len(keep))
                curve.keyframe_points.foreach_set("co", np.stack([np.array(keep, float), values[keep, axis]], 1).ravel())
                curve.keyframe_points.foreach_set("interpolation", [1] * len(keep))
                curve.update()
        q = np.array([tuple(v) for v in turns.get(name, [Quaternion()] * count)])
        for i in range(1, count):
            if q[i] @ q[i - 1] < 0:
                q[i] *= -1
        curves("rotation_quaternion", q, 0.0005)
        if name == "body":
            curves("location", np.array([tuple(Vector(obj["rest"]) + s) for s in shift]), 0.0004)
        if name in ("eye_left", "eye_right"):
            curves("scale", np.ones((count, 3)), 0.001)
        animation = obj.animation_data or obj.animation_data_create()
        track = animation.nla_tracks.new()
        track.name = clip
        strip = track.strips.new(clip, 0, action)
        strip.action_slot = action.slots[0]
        track.mute = True


def at_rate(objects, fps, rate):
    """The clips the animal came with, on the kit's finer frames."""
    for obj in objects.values():
        for track in obj.animation_data.nla_tracks if obj.animation_data else ():
            for strip in track.strips:
                for layer in strip.action.layers:
                    for bag in layer.strips[0].channelbags:
                        for curve in bag.fcurves:
                            co = np.empty(2 * len(curve.keyframe_points))
                            curve.keyframe_points.foreach_get("co", co)
                            co[::2] *= rate / fps
                            curve.keyframe_points.foreach_set("co", co)
                            curve.update()
                strip.action_frame_start, strip.action_frame_end = strip.action.frame_range
                strip.frame_end = strip.action.frame_range[1]
    bpy.context.scene.render.fps = rate


def generate(output_path, arguments, inputs):
    if type(arguments) is not dict or set(arguments) != {"schemaVersion", "animal"} or arguments["schemaVersion"] != 1 or arguments["animal"] not in ZOO:
        raise ValueError(f"animal_zoo takes schemaVersion 1 and an animal of {sorted(ZOO)}")
    if set(inputs) != {"zoo", "rig", "clips", "gaits"}:
        raise ValueError("animal_zoo takes the inputs zoo, rig, clips and gaits")
    zoo, rig, clips = (SimpleNamespace(**inputs.load_source(name)) for name in ("zoo", "rig", "clips"))
    with open(inputs["gaits"], encoding="utf8") as file:
        clips.bind(rig, json.load(file))
    species = arguments["animal"]
    animal = {"walk": "Walk", "supple": 0.6, "swish": 12, **ZOO[species]}
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    root = zoo.build(species, bpy.context.scene.collection)
    bpy.context.view_layer.update()
    objects = {obj.name: obj for obj in root.children_recursive}
    for obj in objects.values():
        obj.rotation_mode = "QUATERNION"
        for track in [t for t in (obj.animation_data.nla_tracks if obj.animation_data else ()) if t.name == "walk"]:
            obj.animation_data.nla_tracks.remove(track)
    performer = Rigid(objects, rig)
    fps = bpy.context.scene.render.fps
    at_rate(objects, fps, rig.RATE)
    own = {"idle": "idle", "feed": "eat", "rest": "rest"}
    facts = {clip: {"family": family, "loop": True, "seconds": round(zoo.POSES[species][clip][1], 4), "contacts": {}, "given": True, "sunk": 0.0, "short": 0.0} for clip, family in own.items()}
    makers = {"Walk": lambda: clips.steady(animal, performer, animal["walk"]), "Trot": lambda: clips.steady(animal, performer, "Trot"),
              "Gallop": lambda: clips.steady(animal, performer, animal.get("gallop", "Gallop")), "WalkBack": lambda: clips.steady(animal, performer, "WalkBack"),
              "TurnLeft": lambda: clips.turn_on_spot(animal, performer, 1), "TurnRight": lambda: clips.turn_on_spot(animal, performer, -1)}
    for name in (*animal["gaits"], "WalkBack", "TurnLeft", "TurnRight"):
        poses, found = makers[name]()
        turns, shift = performer.play(poses, found["loop"])
        write(objects, NAMES[name], turns, shift, rig)
        for key in ("entry", "exit"):
            if key in found:
                found[key] = ["idle"]
        found.update(sunk=0.0, short=round(performer.short, 4))
        facts[NAMES[name]] = found
    bpy.ops.object.select_all(action="DESELECT")
    for obj in (root, *objects.values()):
        obj.select_set(True)
    bpy.context.view_layer.update()
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True,
        export_texcoords=False, export_normals=True, export_tangents=False, export_vertex_color="ACTIVE",
        export_animations=True, export_animation_mode="NLA_TRACKS", export_force_sampling=False,
        export_optimize_animation_size=False, export_optimize_animation_keep_anim_object=True,
        export_skins=False, export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
    gltf = lambda p: [round(p.x, 5), round(p.z, 5), round(-p.y, 5)]
    names = sorted(objects)
    return {"recipe": "animal-zoo-v1", "sampleRate": rig.RATE, "animal": species, "profile": "quadruped-rigid", "facing": "+X", "hipHeight": round(performer.size, 4),
            "height": round(max((obj.matrix_world @ v.co).z for obj in objects.values() if obj.type == "MESH" for v in obj.data.vertices), 3),
            "joints": ["animal_root", *names], "parents": {"animal_root": None, **{name: objects[name].parent.name for name in names}},
            "feet": {leg: gltf(performer.sole[leg]) for leg in performer.legs}, "bends": {leg: 1 if leg[0] == "F" else -1 for leg in performer.legs},
            "legJoints": {leg: {"hip": "body", "upper": name, "middle": name + "_lower", "foot": name + "_lower"} for leg, name in LEGS.items()},
            "clips": facts, "triangles": sum(len(p.vertices) - 2 for obj in objects.values() if obj.type == "MESH" for p in obj.data.polygons)}
