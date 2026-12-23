"""Hands that really hold, and arms that a human could have: handhold (https://github.com/Ozbrett/handhold, MIT) does both.

A recording says where a hand went, not how it holds something: the actor held nothing, and his hand was another size.
So a clip's props are placed by the recording first (``human_clips``), and then each hand is fitted to its prop:

1. ``Hands.grip`` takes the hand people were measured to have for such a thing (``measured_grips``) and has handhold close it on
   the prop's own mesh by this person's own skin, with none of it inside. One grip serves every clip, so a fist never fidgets.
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
import measured_grips
import library_motion as lm

UP = Matrix.Rotation(math.radians(-90), 4, "X")        # Blender's +Z up as glTF's +Y up
UP_TURN = UP.to_quaternion()
SIDES = {"l": "left", "r": "right"}
VERSION = {"grips": 11, "arms": 9}   # of scripts/hands.ts and its handhold: kept answers of another one are asked for again
CHAIN = ("clavicle", "upperarm", "lowerarm", "hand")

# Where a hand holds each prop, in the prop's own frame, at ``at``, and ``like`` what: a task people's hands were measured in
# (``measured_grips``). That is all a new prop needs. A handle of ``radius`` runs along ``thumb``; it may be taken from any side, or
# with ``fingers`` only so that they point that way past it. A surface is met by the palm, which faces along ``palm``.
# What is ``soft`` gives by so much under a finger.
# ``slants`` are the ways a handle may lie across the palm, in degrees: 0 is square to the forearm.
SQUARE, ASLANT = (0, 8, 16), (8, 14, 20, 28)
HOLDS = {
    "tankard": {"at": (0, -.002, .005), "fingers": (0, 1, 0), "thumb": (0, 0, 1), "radius": .0065, "like": "jug handle"},
    "loaf": {"at": (0, 0, -.03), "thumb": (0, 0, 1), "radius": .036, "like": "cup", "soft": .0015},
    "spoon": {"at": (0, 0, -.01), "thumb": (0, 0, 1), "radius": .0045, "like": "jug handle"},
    "bowl": {"at": (0, .012, 0), "palm": (0, 0, 1)},
    "torch": {"at": (0, 0, 0), "thumb": (0, 0, 1), "radius": .015, "like": "iron"},
    "lantern": {"at": (0, 0, 0), "fingers": (0, 0, -1), "thumb": (0, 1, 0), "radius": .0085, "like": "jug handle"},
    "broom": {"at": (0, 0, 0), "thumb": (0, 0, 1), "radius": .013, "like": "iron"},
    "rake": {"at": (0, 0, 0), "thumb": (0, 0, 1), "radius": .013, "like": "iron"},
    "axe": {"at": (0, 0, 0), "thumb": (0, 0, 1), "radius": .0145, "like": "iron", "slants": ASLANT},
    "knife": {"at": (0, 0, -.005), "thumb": (0, 0, 1), "radius": .0115, "like": "knife", "slants": (24, 34)},
}
WHOLE = ("tankard",)   # its handle is more than a bar: the grip is closed on the prop itself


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

    def prop(self, prop, mirror=False):
        name = f"{prop}.mirrored" if mirror else prop
        if name not in self.files:
            import human_clips
            bar = isinstance(prop, float)
            o = human_clips.join("bar" if bar else prop, [human_clips.tube("bar", [(0, 0, -.2), (0, 0, .2)], prop, human_clips.wood(), 16)] if bar else human_clips.PROPS[prop][0]())
            if mirror:
                o.data.transform(Matrix.Diagonal((-1, 1, 1, 1)))
                o.data.flip_normals()
            self.files[name] = self.export(f"prop.{name}", [o])
            bpy.data.objects.remove(o)
        return self.files[name]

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

    def poses_of(self, hold):
        """The grips ``hold`` may mean on this person's hand: worked out once, then kept."""
        slants = hold.get("slants", SQUARE)
        self.person()
        kept = os.path.join(self.cache, "pose." + hashlib.sha256(json.dumps([measured_grips.VERSION, measured_grips.hands(), self.key, hold.get("like"), hold.get("radius"), slants]).encode()).hexdigest()[:24] + ".json")
        if not os.path.exists(kept):
            body = next(o for o in self.rig.children if o.name == "body")
            grip = measured_grips.round_handle(self.rest, body, hold["like"], hold["radius"], slants) if "radius" in hold else [measured_grips.flat_on(self.rest, body, hold.get("like", "cloth"))]
            with open(kept, "w") as file:
                json.dump(grip, file)
        with open(kept) as file:
            return json.load(file)

    def wish(self, prop, side, hold):
        """What handhold is asked: the hand of ``hold`` round ``prop``, for its skin to be closed on it. A left hand is asked for as the
        right one that its mirror image is, on the mirrored prop."""
        flip = (lambda v: (-v[0], v[1], v[2])) if side == "l" else tuple
        whole = "radius" not in hold or prop in WHOLE
        asks = []
        for k, grip in enumerate(self.poses_of(hold)):
            if "surface" in grip:
                grip.update(at=flip(hold["at"]), palm=flip(hold["palm"]), faces=flip(hold["fingers"]))
            elif whole:
                grip.update(at=flip(hold["at"]), up=flip(hold["thumb"]), faces=flip(hold["fingers"]))
            turned, place = hand_poses.turns(self.rest, grip), hand_poses.prop_at(self.rest, grip)
            wrist = UP @ place.inverted() @ UP.inverted()
            asks.append({"name": f"{prop}.{side}.{k}", "prop": self.prop(prop if whole else hold["radius"], whole and side == "l"),
                         "wrist": [round(x, 7) for column in wrist.transposed() for x in column],
                         "aims": {finger: [out(v) for v in along] for finger, along in hand_poses.aims(self.rest, turned).items()},
                         **({"slide": .015} if "surface" in grip else {})})  # A palm on a surface is held by nothing but that.
        return {"grips": asks}

    def grip(self, prop, side, hold):
        """How ``side`` holds ``prop``: the hand joint's matrix in the prop's frame (in a bare handle's: along +Z, the fingers past it along
        +Y), and the fingers' turns."""
        # The best is the one with no skin in the prop beyond a hair's give, and nothing of the hand off it.
        found = min(self.ask(self.wish(prop, side, hold))["grips"].values(),
                    key=lambda g: 5 * max(0, g["skinMm"] - 1.05) + sum(min(max(gap, 0), 10) for gap in g["gapsMm"].values()))
        self.report[f"{prop}.{side}"] = {k: found[k] for k in ("touching", "segments", "palm", "skinMm", "movedMm", "gapsMm")}
        self.report[f"{prop}.{side}"]["skinMm"] = max(0, found["skinMm"] - 1000 * hold.get("soft", 0))
        p, q = found["propInHand"]["position"], found["propInHand"]["quaternion"]
        joint = (Matrix.LocRotScale(Vector(p), Quaternion((q[3], q[0], q[1], q[2])), None) @ UP).inverted()
        closed = {bone: turn_in(q) for bone, q in found["fingers"].items()}
        if side == "r":
            return joint, closed
        turn = joint.to_quaternion() @ self.rest.turn["hand_r"].inverted()
        return (Matrix.LocRotScale(mirrored(joint.to_translation()), mirrored(turn) @ self.rest.turn["hand_l"], None),
                {bone[:-1] + "l": mirrored(q) for bone, q in closed.items()})

    def prepare(self):
        """Works out the grips every villager needs, handhold's part side by side."""
        asks = [self.wish(prop, "r", hold) for prop, hold in HOLDS.items() if "radius" in hold]
        with ThreadPoolExecutor(max(1, (os.cpu_count() or 2) // 2)) as pool:
            list(pool.map(self.ask, asks))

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

    def hold(self, poses, prop, side, places, spots=None, hold=None, anchor=None, avoid=(), free=False, when=None):
        """Fits ``side`` to ``prop``, which stands at ``places``, its world matrix per pose. ``spots`` slides the hold along the
        handle per pose. With ``free`` the prop may come to its ``anchor`` from another side, if that is easier for the arm.
        ``when`` says per pose how much the
        anchor matters. Returns the prop's matrix in the hand joint."""
        hold = hold or HOLDS[prop]
        rest = self.rest
        thumb = Vector(hold.get("thumb", (0, 0, 0)))
        at = Vector(hold["at"])
        slide = [thumb * s for s in (spots if spots is not None else [0] * len(poses))]
        if prop in WHOLE:
            joint, closed = self.grip(prop, side, hold)
        elif "radius" in hold:
            own, closed = self.grip(prop, side, hold)
            frame = Matrix.LocRotScale(at, thumb.to_track_quat("Z", "Y"), None)
            if "fingers" in hold:
                fingers = Vector(hold["fingers"])
                frame = Matrix.LocRotScale(at, Matrix((fingers.cross(thumb), fingers, thumb)).transposed().to_quaternion(), None)
            else:
                rested = own.to_quaternion() @ rest.turn[f"hand_{side}"].inverted()
                ways = [Quaternion()]
                if free:  # Turned about the vertical, and its far end lifted or lowered.
                    ways += [Quaternion(Vector((0, 0, 1)), math.radians(yaw)) @ Quaternion(Vector((1, 0, 0)), math.radians(pitch))
                             for yaw in range(-75, 76, 25) for pitch in (-60, -30, 0, 30, 60)]
                brought = [[self.about(places[i], anchor, way) if free else places[i] for i in range(len(poses))] for way in ways]
                frames = [[self.seen(poses[i], some[i] @ Matrix.Translation(slide[i]) @ frame) for i in self.some(poses, 20 if free else 8)] for some in brought]
                # Handed over without the export's turn: the frames' own axes are only passed through.
                way = self.ask({"round": {"side": SIDES[side], "grip": {"at": list(own.to_translation()), "turn": plain(rested @ UP_TURN.inverted())}, "ways": frames}})["turned"]
                places = brought[way["brought"]]
                frame = frame @ Matrix.Rotation(math.radians(way["angle"]), 4, "Z") @ Matrix.Rotation(0 if way["way"] > 0 else math.pi, 4, "Y")
            joint = frame @ own
        else:
            if "fingers" in hold:
                fingers = Vector(hold["fingers"])
                palm = Vector(hold["palm"]) if "palm" in hold else thumb.cross(fingers) * (1 if side == "r" else -1)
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
            joint, closed = self.grip(prop, side, {**hold, "palm": tuple(palm), "fingers": tuple(fingers)})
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
            # A place the arm cannot reach would be chased further each time, so the best round is kept.
            best = None
            when = when or [1] * len(poses)
            for _ in range(9):
                off = []
                for pose, m, s in zip(poses, places, slide):
                    now = Matrix.LocRotScale(pose.solve()[f"hand_{side}"], pose.turns[f"hand_{side}"], None) @ (Matrix.Translation(s) @ joint).inverted()
                    off.append(m @ Vector(anchor) - now @ Vector(anchor))
                worst = max(o.length * w for o, w in zip(off, when))
                if best is None or worst < best[0]:
                    best = worst, [w.copy() for w in wrists], [t.copy() for t in turns]
                for i, (pose, o) in enumerate(zip(poses, off)):
                    wrists[i] = wrists[i] + o
                    turns[i] = pose.turns[f"hand_{side}"] @ rest.turn[f"hand_{side}"].inverted()
                self.place(poses, side, wrists, turns, closed, avoid)
            self.place(poses, side, best[1], best[2], closed, avoid)
            # The prop goes along with this hand: what shows is how near its anchor came, not where the wrist was asked to be.
            self.report["arms"][side]["short"] = 0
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
        _, closed = self.grip("axe", side, HOLDS["axe"])
        self.report.pop(f"axe.{side}", None)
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
