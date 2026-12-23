"""Hands that really hold, and arms that a human could have: handhold (https://github.com/Ozbrett/handhold, MIT) does both.

A recording says where a hand went, not how it holds something: the actor held nothing, and his hand was another size.
So a clip's props are placed by the recording first (``human_clips``), and then each hand is fitted to its prop:

1. ``Hands.grip`` asks handhold for a grip of the prop's own mesh by this person's own hand: the fingers closed on it, no
   skin inside it, and friction enough to carry it. One grip serves a whole clip, so a fist never fidgets.
2. ``Hands.place`` asks its arm solver for collarbone, elbow, forearm and wrist in every frame, inside a human's range.

``scripts/hands.ts`` runs handhold, without a window. Its space is the exported one, +Y up; a turn is measured from rest.
"""
import hashlib
import json
import math
import os
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

import hand_poses
import library_motion as lm

UP = Matrix.Rotation(math.radians(-90), 4, "X")        # Blender's +Z up as glTF's +Y up
UP_TURN = UP.to_quaternion()
SIDES = {"l": "left", "r": "right"}
VERSION = {"grips": 5, "arms": 7}   # of scripts/hands.ts and its handhold: kept answers of another one are asked for again
CHAIN = ("clavicle", "upperarm", "lowerarm", "hand")

# Where a hand holds each prop, in the prop's own frame, at ``at``. A handle runs along ``thumb`` and may be taken from any side;
# a surface is met by the palm, which faces along ``palm``. ``fingers`` fixes which way they point past it. A handle with a
# ``radius`` is a plain round bar: its grip is found once for each thickness.
# ``slant`` lays it aslant through the palm, in degrees: 0 is square to the forearm, a blade goes on almost along it.
HOLDS = {
    "tankard": {"at": (0, -.002, 0), "fingers": (1, 0, 0), "thumb": (0, 0, 1)},
    "loaf": {"at": (0, 0, -.03), "thumb": (0, 0, 1), "radius": .036},
    "spoon": {"at": (0, 0, -.01), "thumb": (0, 0, 1), "radius": .0045},
    "bowl": {"at": (0, .012, 0), "palm": (0, 0, 1)},
    "torch": {"at": (0, 0, 0), "thumb": (0, 0, 1), "radius": .015},
    "lantern": {"at": (0, 0, 0), "fingers": (0, 0, -1), "thumb": (0, 1, 0), "radius": .0085},
    "broom": {"at": (0, 0, 0), "thumb": (0, 0, 1), "radius": .0125},
    "rake": {"at": (0, 0, 0), "thumb": (0, 0, 1), "radius": .013},
    "axe": {"at": (0, 0, 0), "thumb": (0, 0, 1), "radius": .0145},
    "knife": {"at": (0, 0, -.005), "thumb": (0, 0, 1), "radius": .0115, "slant": 42},
}
BESIDE = ("tankard",)   # what stands beside the palm; for the left hand its fingers point the other way


def out(v):
    """A Blender vector for handhold."""
    return [round(x, 6) for x in UP_TURN @ Vector(v)]


def turn_out(q):
    q = UP_TURN @ q @ UP_TURN.inverted()
    return [q.x, q.y, q.z, q.w]


def plain(q):
    return [q.x, q.y, q.z, q.w]


def turn_in(q):
    return UP_TURN.inverted() @ Quaternion((q[3], q[0], q[1], q[2])) @ UP_TURN


def mirrored(v):
    """A place or a turn as a mirror across the body's middle shows it."""
    return Quaternion((v.w, v.x, -v.y, -v.z)) if isinstance(v, Quaternion) else Vector((-v[0], v[1], v[2]))


class Hands:
    """One person's hands. ``tools`` names bun, the script and the checkout; answers are kept in ``cache``."""

    def __init__(self, rig, rest, tools, cache):
        self.rig, self.rest, self.tools, self.cache = rig, rest, tools, cache
        os.makedirs(cache, exist_ok=True)
        self.files, self.report = {}, {}

    def export(self, name, objects):
        path = os.path.join(self.cache, name + ".glb")
        bpy.ops.object.select_all(action="DESELECT")
        for o in objects:
            o.hide_set(False)
            o.select_set(True)
        bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True, export_animations=False, export_materials="NONE",
                                  export_morph=False, export_yup=True, export_skins=True, export_def_bones=False)
        return path

    def person(self):
        """The bare hands on their rig, at rest."""
        if "person" not in self.files:
            body = next(o for o in self.rig.children if o.name == "body")
            held, self.rig.data.pose_position = self.rig.data.pose_position, "REST"
            bpy.context.view_layer.update()
            self.files["person"] = self.export(self.rig.name + ".hands", [self.rig, body])
            self.rig.data.pose_position = held
            with open(self.files["person"], "rb") as file:
                self.key = hashlib.sha256(file.read()).hexdigest()
        return self.files["person"]

    def prop(self, prop):
        if prop not in self.files:
            import human_clips
            bar = isinstance(prop, float)
            o = human_clips.join("bar" if bar else prop, [human_clips.tube("bar", [(0, 0, -.2), (0, 0, .2)], prop, human_clips.wood(), 16)] if bar else human_clips.PROPS[prop][0]())
            self.files[prop] = self.export(f"prop.{prop}", [o])
            bpy.data.objects.remove(o)
        return self.files[prop]

    def trunk(self):
        """The clothed trunk as three rods side by side, for the arms to stay out of."""
        if not hasattr(self, "rods"):
            at = self.rest.at
            low, high, wide = at["spine_01"].z, at["spine_03"].z + .06, abs(at["upperarm_l"].x) * .85
            points = np.array([v.co[:] for o in self.rig.children if o.type == "MESH" and not o.name.startswith(("sim", "under", "belt", "apron")) for v in o.data.vertices
                               if low < v.co.z < high and abs(v.co.x) < wide])
            front, back = np.percentile(points[:, 1], 4), np.percentile(points[:, 1], 96)
            half, side = (back - front) / 2, np.percentile(np.abs(points[:, 0]), 90)
            out_ = max(side - half, 0)
            self.rods = [((x, (front + back) / 2, at["pelvis"].z), (x, (front + back) / 2, high), half - .01) for x in (-out_, 0, out_)]
        return [{"a": out(a), "b": out(b), "radius": round(r, 5)} for a, b, r in self.rods]

    def ask(self, request):
        person = self.person()
        if "grips" not in request:
            request = {**request, "trunk": self.trunk()}
        prop = b"".join(open(g["prop"], "rb").read() for g in request.get("grips", []))
        key = hashlib.sha256(json.dumps([VERSION["grips" if "grips" in request else "arms"], self.key, {**request, "grips": [{**g, "prop": 0} for g in request.get("grips", [])]}]).encode() + prop).hexdigest()
        answer = os.path.join(self.cache, key[:24] + ".json")
        if not os.path.exists(answer):
            with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as file:
                json.dump({"person": person, **request}, file)
            try:
                done = subprocess.run([self.tools["bun"], self.tools["script"], self.tools["checkout"], file.name, answer], capture_output=True, text=True)
                if done.returncode:
                    raise RuntimeError(f"handhold failed: {done.stderr[-2000:]}")
            finally:
                os.unlink(file.name)
        with open(answer) as file:
            return json.load(file)

    def bar(self, radius, side, slant=None):
        """The best grip of a round bar along +Z, the fingers pointing along +Y past it: the hand joint's matrix, and the
        fingers' turns."""
        seat, closed, spin = self.grip(float(round(radius * 2000) / 2000), "r", (0, 0, 0), (0, 1, 0), (0, 0, 1), radius, slant)
        joint = spin.inverted().to_matrix().to_4x4() @ seat.inverted()
        if side == "r":
            return joint, closed
        # The left hand is the right one's mirror image, so its grip is too.
        turn = joint.to_quaternion() @ self.rest.turn["hand_r"].inverted()
        self.report[f"{radius}.l"] = self.report[f"{float(round(radius * 2000) / 2000)}.r"]
        return (Matrix.LocRotScale(mirrored(joint.to_translation()), mirrored(turn) @ self.rest.turn["hand_l"], None),
                {name[:-1] + "l": mirrored(q) for name, q in closed.items()})

    def prepare(self):
        """Works out the grips every villager needs side by side: they take most of a build's time."""
        bars = {(float(round(h["radius"] * 2000) / 2000), h.get("slant", 0)) for h in HOLDS.values() if "radius" in h}
        asks = [self.wish(bar, "r", (0, 0, 0), (0, 1, 0), (0, 0, 1), bar, slant) for bar, slant in sorted(bars)]
        mug = HOLDS["tankard"]
        asks.append(self.wish("tankard", "r", mug["at"], mug["fingers"], mug["thumb"]))
        self.person()
        with ThreadPoolExecutor(max(1, (os.cpu_count() or 2) // 2)) as pool:
            list(pool.map(self.ask, asks))

    def wish(self, prop, side, at, fingers, thumb, bar=None, slant=None):
        return {"grips": [{"name": f"{prop}.{side}", "side": SIDES[side], "prop": self.prop(prop), "at": out(at), "fingers": out(fingers), "thumb": out(thumb), **({"bar": bar} if bar else {}), **({"slant": slant} if slant else {})}]}

    def grip(self, prop, side, at, fingers, thumb, bar=None, slant=None):
        """The grip of ``prop`` nearest to that way of holding it: the prop's matrix in the hand joint, and the fingers' turns."""
        thumb = Vector(thumb).normalized()
        fingers = Vector(fingers)
        fingers = (fingers - thumb * fingers.dot(thumb)).normalized()
        name = f"{prop}.{side}"
        found = self.ask(self.wish(prop, side, at, fingers, thumb, bar, slant))["grips"][name]
        self.report[name] = {k: found[k] for k in ("touching", "segments", "palm", "stable", "skinMm", "movedMm", "wrapDegrees", "thumbDegrees", "palmMm") if k in found}
        p, q = found["propInHand"]["position"], found["propInHand"]["quaternion"]
        seat = Matrix.LocRotScale(Vector(p), Quaternion((q[3], q[0], q[1], q[2])), None) @ UP
        return seat, {bone: turn_in(q) for bone, q in found["fingers"].items()}, turn_in(found["spin"])

    def posed(self, prop, side, grip=None):
        """A grip set by hand (``hand_poses``), closed on the prop by this person's own hand: as ``grip``, for either side."""
        grip = grip or hand_poses.grips()[prop]
        turned, place = hand_poses.turns(self.rest, grip), hand_poses.prop_at(self.rest, grip)
        wrist = UP @ place.inverted() @ UP.inverted()
        pose = {"wrist": [round(x, 7) for column in wrist.transposed() for x in column],
                "aims": {finger: [out(v) for v in along] for finger, along in hand_poses.aims(self.rest, turned).items()}}
        name = f"{prop}.r"
        ask = self.wish(prop, "r", grip.get("at", (0, 0, 0)), (0, 1, 0), (0, 0, 1))
        ask["grips"][0]["pose"] = pose
        found = self.ask(ask)["grips"][name]
        self.report[f"{prop}.{side}"] = {k: found[k] for k in ("touching", "segments", "palm", "stable", "skinMm", "movedMm", "gapsMm")}
        p, q = found["propInHand"]["position"], found["propInHand"]["quaternion"]
        seat = Matrix.LocRotScale(Vector(p), Quaternion((q[3], q[0], q[1], q[2])), None) @ UP
        closed = {bone: turn_in(q) for bone, q in found["fingers"].items()}
        if side == "r":
            return seat, closed
        # A mirrored hand holds the mirrored prop, which is the prop itself seen from its other side.
        joint = seat.inverted()
        turn = joint.to_quaternion() @ self.rest.turn["hand_r"].inverted()
        joint = Matrix.LocRotScale(mirrored(joint.to_translation()), mirrored(turn) @ self.rest.turn["hand_l"], None)
        return joint.inverted(), {bone[:-1] + "l": mirrored(q) for bone, q in closed.items()}

    def ribs(self, pose):
        """What takes a point of ``pose`` back to the resting body: the solver's own body never moves."""
        at = pose.solve()
        return (pose.turns["spine_03"] @ self.rest.turn["spine_03"].inverted()).inverted(), at["spine_03"]

    def seen(self, pose, matrix):
        """A frame of the scene as the resting body's ribs see it, for handhold."""
        back, ribs = self.ribs(pose)
        return {"at": out(back @ (matrix.to_translation() - ribs) + self.rest.at["spine_03"]), "turn": plain(UP_TURN @ back @ matrix.to_quaternion())}

    @staticmethod
    def about(place, point, turn):
        """``place`` turned in the world about a ``point`` of its own."""
        middle = place @ Vector(point)
        return Matrix.Translation(middle) @ turn.to_matrix().to_4x4() @ Matrix.Translation(-middle) @ place

    def some(self, poses, count=8):
        return range(0, len(poses), max(1, len(poses) // count))

    def place(self, poses, side, wrists, turns, fingers=None, avoid=(), weights=None):
        """Brings the hand joint to ``wrists`` with the hand turned by ``turns`` from rest. ``avoid`` are rods, ``(a, b, radius)``,
        in the resting body. The solver's body rests, so everything is asked for as seen from the ribs."""
        rest = self.rest
        frames, ribs = [], []
        for pose, wrist, turn in zip(poses, wrists, turns):
            back, middle = self.ribs(pose)
            ribs.append(back.inverted())
            frames.append({"at": out(back @ (wrist - middle) + rest.at["spine_03"]), "turn": turn_out(back @ turn)})
        rods = [{"a": out(a), "b": out(b), "radius": r} for a, b, r in avoid]
        solved = self.ask({"arms": [{"side": SIDES[side], "loop": (poses[0].hips - poses[-1].hips).length < 1e-6, "frames": frames, "avoid": rods}]})["arms"][0]
        self.report.setdefault("arms", {})[side] = {k: round(max(abs(f[k]) for f in solved), 3) for k in ("flex", "radial", "twist", "miss", "short", "overlap", "clavicle")}
        self.report["arms"][side]["mean"] = round(sum(f["miss"] for f in solved) / len(solved), 1)
        for i, (pose, chest, frame) in enumerate(zip(poses, ribs, solved)):
            w = 1 if weights is None else weights[i]
            goal = {f"{j}_{side}": chest @ turn_in(q) @ rest.turn[f"{j}_{side}"] for j, q in zip(CHAIN, frame["turns"])}
            hand = goal[f"hand_{side}"] @ rest.turn[f"hand_{side}"].inverted()
            for j in lm.CHAINS[f"fingers.{side}"]:
                own = (fingers or {}).get(rest.names[j])
                if own:
                    goal[j] = hand @ own @ rest.turn[j]
            for j, q in goal.items():
                pose.turns[j] = q if w >= 1 else pose.turns[j].slerp(q, w)
            pose.solve()

    def hold(self, poses, prop, side, places, spots=None, hold=None, anchor=None, avoid=(), free=False):
        """Fits ``side`` to ``prop``, which stands at ``places``, its world matrix per pose. ``spots`` slides the hold along the
        handle per pose. With ``free`` the prop may come to its ``anchor`` from another side, if that is easier for the arm.
        Returns the prop's matrix in the hand joint."""
        hold = hold or HOLDS[prop]
        rest = self.rest
        thumb = Vector(hold.get("thumb", (0, 0, 0)))
        at = Vector(hold["at"])
        slide = [thumb * s for s in (spots if spots is not None else [0] * len(poses))]
        if "radius" in hold:
            own, closed = self.bar(hold["radius"], side, hold.get("slant"))
            frame = Matrix.LocRotScale(at, thumb.to_track_quat("Z", "Y"), None)
            if "fingers" in hold:
                fingers = Vector(hold["fingers"])
                frame = Matrix.LocRotScale(at, Matrix((fingers.cross(thumb), fingers, thumb)).transposed().to_quaternion(), None)
            else:
                rested = own.to_quaternion() @ rest.turn[f"hand_{side}"].inverted()
                ways = [Quaternion()]
                if free:  # Turned about the vertical, and its far end lifted or lowered.
                    ways += [Quaternion(Vector((0, 0, 1)), math.radians(yaw)) @ Quaternion(Vector((1, 0, 0)), math.radians(pitch))
                             for yaw in range(-75, 76, 25) for pitch in (-30, 0, 30)]
                brought = [[self.about(places[i], anchor, way) if free else places[i] for i in range(len(poses))] for way in ways]
                frames = [[self.seen(poses[i], some[i] @ Matrix.Translation(slide[i]) @ frame) for i in self.some(poses, 20 if free else 8)] for some in brought]
                # Handed over without the export's turn: the frames' own axes are only passed through.
                way = self.ask({"round": {"side": SIDES[side], "grip": {"at": list(own.to_translation()), "turn": plain(rested @ UP_TURN.inverted())}, "ways": frames}})["turned"]
                places = brought[way["brought"]]
                frame = frame @ Matrix.Rotation(math.radians(way["angle"]), 4, "Z") @ Matrix.Rotation(0 if way["way"] > 0 else math.pi, 4, "Y")
            joint = frame @ own
        else:
            if "fingers" in hold:
                fingers = Vector(hold["fingers"]) * (-1 if prop in BESIDE and side == "l" else 1)
                if "palm" in hold:
                    thumb = fingers.cross(Vector(hold["palm"])) * (1 if side == "r" else -1)
            else:
                palm = Vector(hold["palm"])
                across = palm.orthogonal().normalized()
                frames = []
                for i in self.some(poses):
                    m = places[i] @ Matrix.Translation(slide[i])
                    back, ribs = self.ribs(poses[i])
                    turn = back @ m.to_quaternion()
                    frames.append({"at": out(back @ (m @ at - ribs) + rest.at["spine_03"]), "axis": out(turn @ palm), "across": out(turn @ across)})
                way = self.ask({"approach": {"side": SIDES[side], "frames": frames}})["turned"]
                fingers = Quaternion(palm, math.radians(way["angle"])) @ across
                thumb = fingers.cross(palm) * way["palm"]
            seat, closed, _ = self.grip(prop, side, at, fingers, thumb)
            joint = seat.inverted()
        if spots is not None:
            loop = (poses[0].hips - poses[-1].hips).length < 1e-6
            for _ in range(2):  # Smoothed, and once more for what the smoothing took back.
                slide = [s + thumb * d for s, d in zip(slide, even(self.within(poses, side, places, slide, thumb, joint), loop, 1, 2))]
        wants = [m @ Matrix.Translation(s) @ joint for m, s in zip(places, slide)]
        turns = [m.to_quaternion() @ rest.turn[f"hand_{side}"].inverted() for m in wants]
        wrists = [m.to_translation() for m in wants]
        self.place(poses, side, wrists, turns, closed, avoid)
        if anchor:
            # Where the wrist had to give way, the prop turned with it: bring its ``anchor`` back to where it belongs. The hand
            # keeps the turn it could reach, or each correction would start another search and move the prop again.
            for _ in range(5):
                for i, (pose, m, s) in enumerate(zip(poses, places, slide)):
                    now = Matrix.LocRotScale(pose.solve()[f"hand_{side}"], pose.turns[f"hand_{side}"], None) @ (Matrix.Translation(s) @ joint).inverted()
                    wrists[i] = wrists[i] + (m @ Vector(anchor) - now @ Vector(anchor))
                    turns[i] = pose.turns[f"hand_{side}"] @ rest.turn[f"hand_{side}"].inverted()
                self.place(poses, side, wrists, turns, closed, avoid)
        return (Matrix.Translation(slide[0]) @ joint).inverted()

    def within(self, poses, side, places, slide, along, joint):
        """How far a hand has to slide along a handle in each pose for the arm to reach it."""
        out = []
        for pose, m, s in zip(poses, places, slide):
            at = pose.solve()
            shoulder, elbow, wrist = (at[f"{j}_{side}"] for j in ("upperarm", "lowerarm", "hand"))
            arm = .985 * ((elbow - shoulder).length + (wrist - elbow).length)
            off = (m @ Matrix.Translation(s) @ joint).to_translation() - shoulder
            way = (m.to_quaternion() @ along).normalized()
            foot = -off.dot(way)
            miss = (off + way * foot).length
            half = math.sqrt(max(arm * arm - miss * miss, 0))
            out.append(min(max(0, foot - half), foot + half))
        return out

    def check(self):
        """What a viewer would notice of the last clip's hands: a grip with loose fingers or skin inside the prop, a wrist short of
        its place; and, to look at, how far each joint went."""
        grips = {k: v for k, v in self.report.items() if k != "arms"}
        arms = self.report.get("arms", {})
        out = {"reachMm": round(1000 * max((a["short"] for a in arms.values()), default=0), 1), "wrists": {side: {k: round(a[k]) for k in ("flex", "radial", "miss")} for side, a in arms.items()}}
        if grips:
            out.update(fingersOn={k: len(v["touching"]) for k, v in grips.items()}, skinInPropMm=max(v["skinMm"] for v in grips.values()))
        self.report = {}
        return out

    def rest_hand(self, poses, side):
        """A hand with nothing to do: a third of the way closed, as a hand hangs, its wrist kept within a human's range."""
        _, closed = self.bar(HOLDS["axe"]["radius"], side, HOLDS["axe"].get("slant"))
        wrists, turns = [], []
        for pose in poses:
            wrists.append(pose.solve()[f"hand_{side}"].copy())
            turns.append(pose.turns[f"hand_{side}"] @ self.rest.turn[f"hand_{side}"].inverted())
        self.place(poses, side, wrists, turns, {joint: Quaternion().slerp(q, .34) for joint, q in closed.items()})


def even(values, loop, passes=2, wide=5):
    """Smoothed over time, a loop's end running on into its start."""
    values = np.array(values, float)
    n = len(values) - 1 if loop else len(values)
    for _ in range(passes):
        values = np.array([np.mean([values[(i + k) % n] if loop else values[min(max(i + k, 0), n - 1)] for k in range(-wide, wide + 1)], axis=0) for i in range(n)])
    return np.concatenate([values, values[:1]]) if loop else values
