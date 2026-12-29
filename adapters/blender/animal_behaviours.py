"""The animal animation kit's behaviours of four-legged animals (docs/animal-animations.md): drinking, sniffing, sitting, lying, sleeping,
grooming, calling, being petted, jumping, startling, fighting and dying.

A recipe declares this file as the Python input ``behaviours`` and calls ``bind(rig, clips)``; ``quadruped(animal)`` names an animal's clips. A
behaviour is a function of the time that returns a pose; what it needs to know of the body (how far it sinks until it lies, where a
folded foot goes) is worked out from the animal's own skeleton and skin. Animals differ by family: cattle, sheep, goats and deer kneel down
in front and get up behind first, horses get up in front first, dogs and cats sit down on the way.
"""
import math

from mathutils import Vector

R = C = None
RUMINANT, EQUID, PIG = "ruminant", "equid", "pig"


def bind(rig, clips):
    global R, C
    R, C = rig, clips


# ---------------------------------------------------------------- playing a function of time

def acted(animal, performer, seconds, pose_at, family, loop=False, **facts):
    """A clip in place from ``pose_at(t)``. The contacts are the spans in which a foot is said to be planted."""
    poses = [pose_at(i / R.RATE) for i in range(C.samples(seconds) + 1)]
    seconds = (len(poses) - 1) / R.RATE
    contacts = {leg: C.runs([(pose.feet.get(leg) or R.Foot()).planted for pose in poses]) for leg in performer.legs}
    facts.setdefault("entry", ["Idle"])
    facts.setdefault("exit", ["Idle"])
    if loop:
        facts = {key: value for key, value in facts.items() if key not in ("entry", "exit")}
    return poses, {"family": family, "loop": loop, "seconds": seconds, "contacts": contacts, **facts}


def ease_in(animal, performer, t, seconds):
    """The quiet stance, still where the clip begins and ends so that it meets ``Idle``'s first frame."""
    return {**C.quiet(animal, performer, t, seconds), "feet": C.standing(performer)}


def mixed(performer, leg, a, b, t, lift=0.0):
    """The foot on its way from ``a`` to ``b``: the ankle on a line, ``lift`` metres over it in the middle."""
    if t <= 0:
        return a
    if t >= 1:
        return b
    ankle = lambda foot: performer.foot(leg, foot, {}) @ performer.head[f"Paw{leg}"]
    turn = lambda name: getattr(a, name) + (getattr(b, name) - getattr(a, name)) * t
    return R.Foot(at=ankle(a).lerp(ankle(b), t) + Vector((0, 0, lift * math.sin(math.pi * t))), pitch=turn("pitch"), yaw=turn("yaw"), swing=turn("swing"), splay=turn("splay"), planted=False)


def blended(a, b, t):
    """Tuples and numbers between ``a`` and ``b``."""
    if isinstance(a, (int, float)):
        return a + (b - a) * t
    return tuple(blended(x, y, t) for x, y in zip(a, b))


# ---------------------------------------------------------------- the lying and the sitting body

def laid(performer, leg, foot, moved, turned, under=False):
    """The foot nearest to ``foot`` with which the leg's middle joint lies on the ground and not in it; ``under`` keeps the
    stifle no higher than the hip."""
    unit, best = performer.size, None
    thick = performer.thick[leg]
    hip = moved["Body"] @ performer.head[f"Shoulder{leg}"] if under and leg[0] == "H" else None
    for step in range(-12, 13):
        for swing in range(-70, 71, 7):
            tried = R.Foot(at=foot.at + Vector((step * 0.04 * unit, 0, 0)), pitch=foot.pitch, planted=False, swing=foot.swing + swing, splay=foot.splay)
            stifle, joint = performer.joints(leg, tried, moved, turned)
            cost = 6 * abs(joint.z - thick) / unit + (40 * max(0.0, thick - joint.z) / unit) + 0.35 * abs(step * 0.04) + 0.0012 * abs(swing)
            if hip:
                cost += 4 * max(0.0, stifle.z - hip.z + 0.03 * unit) / unit
            if best is None or cost < best[0] - 1e-9:
                best = (cost, tried)
    return best[1]


class Down:
    """How this animal lies: on its breastbone, the legs folded under (hoofed) or the forelegs out in front (pawed)."""

    def __init__(self, animal, performer):
        self.a, self.p = animal, performer
        unit = performer.size
        self.pawed = performer.profile == "pawed-quadruped"
        self.roll = 0.0 if self.pawed else 8.0
        level = R.Pose(body=(self.roll, 0, 0))
        self.depth = performer.lowest(performer.trunk(level)[0]) - 0.004 * unit
        self.length = max(performer.shoulders - performer.hips, 1e-6)
        moved, _ = performer.trunk(R.Pose(move=(0, 0, -self.depth), body=(self.roll, 0, 0)))
        self.feet = {}
        for leg in performer.legs:
            s, fore = R.side(leg), leg[0] == "F"
            upper, lower = performer.span[leg]
            paw = performer.head[f"Paw{leg}"]
            joint = moved["Chest" if fore else "Body"] @ performer.head[f"Leg{leg}"]
            if fore and self.pawed:  # the forearm along the ground, the paw flat before it
                ankle = Vector((joint.x + 0.93 * lower + 0.1 * upper, paw.y * 1.05, paw.z * 0.9))
                self.feet[leg] = R.Foot(at=ankle, pitch=0, planted=False, swing=14)
            elif fore:  # kneeling: the cannon back under the forearm
                ankle = Vector((joint.x + 0.86 * upper - 0.9 * lower, joint.y + s * 0.03 * unit, 0.055 * unit))
                self.feet[leg] = R.Foot(at=ankle, pitch=112, planted=False, swing=-6)
            elif self.pawed:  # the hind foot flat beside the belly
                hip = moved["Body"] @ performer.head[f"Shoulder{leg}"]
                self.feet[leg] = R.Foot(at=Vector((hip.x + 0.42 * unit, paw.y + s * 0.07 * unit, paw.z * 0.95)), pitch=0, planted=False, swing=-26, splay=10)
            else:  # the cannon forward along the belly, one hind leg further out than the other
                hip = moved["Body"] @ performer.head[f"Shoulder{leg}"]
                out = 0.16 if s * self.roll < 0 else 0.07
                self.feet[leg] = R.Foot(at=Vector((hip.x + 0.4 * unit, paw.y + s * out * unit, 0.06 * unit)), pitch=-58, planted=False, swing=-30, splay=12)
        turned = performer.trunk(R.Pose(move=(0, 0, -self.depth), body=(self.roll, 0, 0)))[1]
        for leg in performer.legs:  # the knee, elbow or hock has to come to lie on the ground, not in it
            self.feet[leg] = laid(performer, leg, self.feet[leg], moved, turned, True)

    def args(self, fore, hind, base):
        """``base`` with the forehand sunk by ``fore`` and the hindquarters by ``hind`` (0 stands, 1 lies)."""
        front, rear = -self.depth * fore, -self.depth * hind
        pitch = math.degrees(math.atan2(rear - front, self.length))
        both = min(fore, hind)
        roll, tilt, yaw = base.get("body", (0, 0, 0))
        x, y, z = base.get("move", (0, 0, 0))
        feet = {leg: mixed(self.p, leg, base["feet"][leg], self.feet[leg], fore if leg[0] == "F" else hind, 0.04 * self.p.size) for leg in self.p.legs}
        # sinking in front the animal rocks forward over its knees; behind, back onto its haunches
        rock = (0.05 if not self.pawed else -0.02) * self.p.size * (fore - hind)
        return {**base, "move": (x + rock, y, z + (front + rear) / 2), "body": (roll + self.roll * both, tilt + pitch, yaw), "feet": feet, "ground": C.smooth(0.9, 1.0, both),
                "follow": 0.35 + 0.2 * both}


def sitting(animal, performer):
    """The pose arguments of a dog or cat that sits: haunches and hocks on the ground, the forelegs straight."""
    unit, a, b = performer.size, *performer.span["HL"]
    hips, chest = performer.head["Body"], performer.head["ShoulderFL"]
    want = 0.97 * chest.z

    def height(pitch):
        pose = R.Pose(body=(0, pitch, 0), ground=0)
        moved = performer.trunk(pose)[0]
        low = performer.lowest(moved)
        return (moved["Chest"] @ chest).z - low, low, (moved["Chest"] @ chest).x
    lo, hi = -54.0, 0.0
    for _ in range(24):
        mid = (lo + hi) / 2
        lo, hi = (lo, mid) if height(mid)[0] < want else (mid, hi)
    _, low, x = height(hi)
    move = (chest.x - x - 0.03 * unit, 0, -low + 0.004 * unit)
    moved, turned = performer.trunk(R.Pose(move=move, body=(0, hi, 0)))
    feet = {}
    for leg in ("FL", "FR"):
        feet[leg] = R.Foot(x=-0.02 * unit)
    for leg in ("HL", "HR"):
        s, paw = R.side(leg), performer.head[f"Paw{leg}"]
        hip = moved["Body"] @ performer.head[f"Shoulder{leg}"]
        feet[leg] = laid(performer, leg, R.Foot(at=Vector((hip.x + 0.5 * a + 0.34 * unit, paw.y + s * 0.06 * unit, paw.z)), planted=False, swing=-34, splay=16), moved, turned)
    return {"move": move, "body": (0, hi, 0), "feet": feet}


def sit_args(animal, performer, sit, amount, base):
    x, y, z = base["move"]
    roll, pitch, yaw = base["body"]
    mx, my, mz = sit["move"]
    feet = {leg: mixed(performer, leg, base["feet"][leg], sit["feet"][leg], amount, 0.03 * performer.size) for leg in performer.legs}
    return {**base, "move": (x + mx * amount, y + my, z + mz * amount), "body": (roll, pitch + sit["body"][1] * amount, yaw), "feet": feet}


# ---------------------------------------------------------------- eating and drinking, nosing about

def low_head(animal, performer, p, height, head, stagger=0.16, sink=0.02, lean=3.0):
    """Lower the muzzle of ``p`` to ``height`` metres with a forefoot ahead."""
    unit, spec = performer.size, animal.get("graze", {})
    p["body"] = (p["body"][0], spec.get("lean", lean), 0.0)
    p["move"] = (0.03 * unit, p["move"][1], p["move"][2] - spec.get("sink", sink) * unit)
    ahead = spec.get("stagger", stagger) * unit
    p["feet"]["FL"].x, p["feet"]["FR"].x = ahead, -0.35 * ahead
    p["neck"] = (0, 0, p["neck"][2] if len(p["neck"]) < 4 else 0, *spec.get("curve", (0.5, 0.85)))
    p["head"] = (0, head, p["head"][2])
    p["follow"] = 0.2
    return C.reach_down(performer, R.Pose(**p), height)


def drink(animal, performer):
    """The muzzle in the water. Hoofed animals suck in long draughts, their ears moving with each; dogs and cats lap."""
    seconds, unit = 4.0, performer.size
    lap = performer.profile == "pawed-quadruped"
    spec = animal.get("graze", {})

    def pose(t):
        p = ease_in(animal, performer, t, seconds)
        gulp = 0.5 + 0.5 * C.wave(t, 3.0 if lap else 1.0)
        p["head"] = (0, 0, 1.5 * C.wave(t / seconds, 1))
        p["neck"] = (0, 0, 1.0 * C.wave(t / seconds, 1))
        p["ears"] = (10 + 8 * gulp, 4)
        p["jaw"] = (9 * gulp) if lap else 2.5 * gulp
        return low_head(animal, performer, p, (0.012 + (0.02 * gulp if lap else 0.006 * gulp)) * unit, spec.get("head", 32) - (4 if lap else 8))
    return acted(animal, performer, seconds, pose, "drink", True)


def sniff(animal, performer):
    """Nose to the ground, sweeping from side to side in short breaths."""
    seconds, unit = 4.0, performer.size

    def pose(t):
        p = ease_in(animal, performer, t, seconds)
        side = C.keys(t, (0, 0), (0.7, 22), (1.4, 14), (2.2, -20), (3.0, -12), (seconds, 0))
        puff = max(0.0, C.wave(t, 4.0)) * C.bump(t, 0, seconds, 0.1, 0.1)
        p["head"], p["neck"] = (0.1 * side, 0, side), (0, 0, 0.8 * side)
        p["ears"] = (-6, 0.2 * side)
        p["spine"] = (0, 0, 0.12 * side)
        made = low_head(animal, performer, p, (0.05 + 0.012 * puff) * unit, animal.get("graze", {}).get("head", 32) - 6)
        made.neck = (made.neck[0], made.neck[1], 0.8 * side, *made.neck[3:])
        return made
    return acted(animal, performer, seconds, pose, "sniff", True)


# ---------------------------------------------------------------- sitting, lying, sleeping

def tempo(animal, light, heavy):
    return light + (heavy - light) * animal["heft"]


def lie_down(animal, performer, up=False):
    """Down onto the breastbone, or up again; each family in its own order."""
    down = Down(animal, performer)
    seconds = tempo(animal, 1.7, 3.6) * (0.85 if up else 1.0)
    order = animal.get("lies", RUMINANT)
    front_first = not down.pawed  # hoofed animals kneel, dogs and cats sit first
    if up:  # cattle, sheep, goats and deer rise behind first; horses, dogs and cats in front
        front_first = order == EQUID or down.pawed
    first, second = (0.08, 0.5), (0.44, 0.9)
    fore, hind = (first, second) if front_first else (second, first)

    def pose(t):
        u = t / seconds
        f, h = C.smooth(*fore, u), C.smooth(*hind, u)
        if up:
            f, h = 1 - f, 1 - h
        base = ease_in(animal, performer, 0, seconds)
        busy = C.bump(u, 0.02, 0.98, 0.3, 0.3)
        nod = (16 if not up else -6 if front_first else 20) * busy
        base["neck"] = (0, base["neck"][1] + nod, 0)
        base["head"] = (0, base["head"][1] + 0.6 * nod, 0)
        base["ears"] = (10 * busy, 0)
        return R.Pose(**down.args(f, h, base))
    return acted(animal, performer, seconds, pose, "lie" if not up else "rise", entry=["Rest"] if up else ["Idle"], exit=["Idle"] if up else ["Rest"])


def lowered(animal, tail):
    """A tail that is carried upright, a cat's, comes down when the animal lies."""
    (lift, sway), *rest = tail
    return ((lift - animal.get("tail_down", 0), sway), *rest)


def rest(animal, performer):
    """Lying, awake: breathing, looking about, ears at work; cattle and sheep chew the cud."""
    seconds, down = 6.0, Down(animal, performer)

    def pose(t):
        u = t / seconds
        p = down.args(1.0, 1.0, ease_in(animal, performer, 0, seconds))
        air = C.wave(u, 2)
        look = C.keys(t, (0, 0), (1.3, 0), (2.1, 26), (3.6, 24), (4.6, -6), (seconds, 0))
        p["spine"] = (0, -1.6 * air, 0)
        p["neck"] = (0, 4 + 1.0 * air, 0.6 * look)
        p["head"] = (0, 2 + 0.6 * air, look)
        p["ears"] = ((20 * C.bump(u, 0.3, 0.36, 0.3, 0.5), 0), (20 * C.bump(u, 0.62, 0.68, 0.3, 0.5), 0))
        p["jaw"] = 6 * (0.5 + 0.5 * C.wave(t, 1.0, 0.75)) if animal.get("lies", RUMINANT) == RUMINANT and not down.pawed else 0
        p["tail"] = lowered(animal, C.tail_flick(animal, u, 1, 0.3))
        return R.Pose(**p)
    return acted(animal, performer, seconds, pose, "rest", True)


def sleep(animal, performer):
    """Asleep: the chin on the ground and the head turned to the flank; a horse dozes on its feet with one hind hoof tipped."""
    seconds, unit = 6.0, performer.size
    if animal.get("lies") == EQUID:
        def dozing(t):
            p = ease_in(animal, performer, 0, seconds)
            air = C.wave(t / seconds, 2)
            p["body"], p["move"] = (2.2, 0.8 + 0.2 * air, 0), (0, -0.015 * unit, -0.012 * unit + 0.002 * unit * air)
            p["neck"], p["head"] = (0, 30 + 1.4 * air, 0), (0, 16 + 1.2 * air, 0)
            p["ears"], p["jaw"] = (16, 26), 2.0
            p["feet"]["HL"] = R.Foot(x=0.1 * unit, pitch=38, planted=True)
            return R.Pose(**p)
        return acted(animal, performer, seconds, dozing, "sleep", True)
    down = Down(animal, performer)

    def pose(t):
        p = down.args(1.0, 1.0, ease_in(animal, performer, 0, seconds))
        air = C.wave(t / seconds, 2)
        turn = 62 if down.pawed else 40
        p["spine"] = (0, -2.2 * air, (0.45 if down.pawed else 0.12) * turn)
        p["neck"], p["head"] = (0, 0, turn), (6, 10, 1.35 * turn)
        p["ears"], p["follow"] = (12, 10), 0.2
        p["tail"] = lowered(animal, ((0, -26 if down.pawed else 0),) * 3)
        made = R.Pose(**p)
        performer.settle([made], False)
        return C.reach_down(performer, made, (0.012 + 0.004 * (1 + air)) * unit, 120)
    return acted(animal, performer, seconds, pose, "sleep", True)


def fall_asleep(animal, performer, waking=False):
    """From lying awake to asleep, and back."""
    seconds = 1.6
    awake, asleep = rest(animal, performer)[0][0], sleep(animal, performer)[0][0]

    def pose(t):
        u = C.smooth(0.05, 0.95, t / seconds)
        u = 1 - u if waking else u
        return tween(performer, awake, asleep, u)
    return acted(animal, performer, seconds, pose, "sleep", entry=["Sleep" if waking else "Rest"], exit=["Rest" if waking else "Sleep"])


def tween(performer, a, b, t):
    """The pose between two poses."""
    pad = lambda neck: neck if len(neck) > 3 else (*neck, 0.42, 0.74)
    feet = {leg: mixed(performer, leg, a.feet.get(leg) or R.Foot(), b.feet.get(leg) or R.Foot(), t) for leg in performer.legs}
    one = lambda name: blended(getattr(a, name), getattr(b, name), t)
    return R.Pose(move=one("move"), body=one("body"), spine=one("spine"), neck=blended(pad(a.neck), pad(b.neck), t), head=one("head"), follow=one("follow"), jaw=one("jaw"), ears=one("ears"), tail=one("tail"),
                  feet=feet, pivot=one("pivot"), ground=one("ground"))


def sit(animal, performer, way=0):
    """A dog or cat sits (``way`` 0), sits down (1) or stands up from it (-1)."""
    down = sitting(animal, performer)
    seconds = 5.0 if way == 0 else tempo(animal, 0.9, 1.5)

    def pose(t):
        u = t / seconds
        amount = 1.0 if way == 0 else C.smooth(0.04, 0.92, u) if way > 0 else 1 - C.smooth(0.06, 0.94, u)
        base = ease_in(animal, performer, 0, seconds)
        p = sit_args(animal, performer, down, amount, base)
        busy = C.bump(u, 0.0, 1.0, 0.4, 0.4) if way else 0.0
        air = C.wave(u, 2) if way == 0 else 0.0
        look = C.keys(t, (0, 0), (1.2, 0), (1.8, 24), (3.0, 20), (3.8, -8), (seconds, 0)) if way == 0 else 0.0
        p["spine"] = (0, -1.2 * air + 6 * busy, 0)
        p["neck"], p["head"] = (0, base["neck"][1] + 0.8 * air + 9 * busy, 0.5 * look), (0.12 * look, base["head"][1] + 0.5 * air, look)
        p["follow"] = 0.12
        p["tail"] = tuple((-9 * amount + (0, 4, 4)[i] * amount, 9 * C.wave(u, 2, -0.1 * i) * (way == 0)) for i in range(3))
        return R.Pose(**p)
    return acted(animal, performer, seconds, pose, "sit" if way >= 0 else "rise", way == 0, entry=["Sit"] if way < 0 else ["Idle"], exit=["Sit"] if way > 0 else ["Idle"])


# ---------------------------------------------------------------- care

def shake(animal, performer):
    """A shake from the head to the tail, as after rain."""
    beats = 2.6 + 2.2 * (1 - animal["heft"])
    seconds = tempo(animal, 1.3, 2.0)

    def pose(t):
        u = t / seconds
        p = ease_in(animal, performer, 0, seconds)
        swing = lambda late, begin: math.sin(2 * math.pi * beats * (t - late)) * C.bump(u, begin, begin + 0.66, 0.3, 0.45)
        head, chest, hips = swing(0.0, 0.08), swing(0.07, 0.16), swing(0.14, 0.24)
        crouch = C.bump(u, 0.04, 0.94, 0.2, 0.3)
        p["body"], p["spine"] = (9 * hips, 1.0 * crouch, 0), (11 * chest - 9 * hips, 0, 2 * chest)
        p["move"] = (0, 0, -0.025 * performer.size * crouch)
        p["neck"], p["head"] = (18 * head, p["neck"][1] + 12 * crouch, 7 * head), (32 * head, p["head"][1] + 8 * crouch, 10 * head)
        p["ears"] = ((-30 * head, 26 * abs(head)), (30 * head, 26 * abs(head)))
        p["tail"] = tuple((0, 34 * swing(0.2 + 0.04 * i, 0.32)) for i in range(3))
        return R.Pose(**p)
    return acted(animal, performer, seconds, pose, "care")


def groom(animal, performer):
    """Hoofed animals turn round and nibble their flank; a dog or cat sits and washes a forepaw."""
    if performer.profile == "pawed-quadruped":
        return wash(animal, performer)
    seconds = 4.0

    def pose(t):
        p = ease_in(animal, performer, 0, seconds)
        there = C.smooth(0.0, 0.9, t) * (1 - C.smooth(seconds - 0.9, seconds, t))
        rub = C.wave(t, 2.5) * there
        p["spine"] = (0, 0, 15 * there)
        p["body"] = (-2 * there, 0, 0)
        p["neck"] = (0, p["neck"][1] + (26 + 5 * rub) * there, 100 * there)
        p["head"] = (18 * there, p["head"][1] + (26 + 8 * rub) * there, (150 + 4 * rub) * there)
        p["ears"], p["jaw"] = (22 * there, 0), 5 * abs(rub)
        return R.Pose(**p)
    return acted(animal, performer, seconds, pose, "care")


def wash(animal, performer):
    """Sitting, a forepaw lifted to the mouth and licked. Begins and ends sitting."""
    seconds, unit, down = 4.0, performer.size, sitting(animal, performer)

    def pose(t):
        p = sit_args(animal, performer, down, 1.0, ease_in(animal, performer, 0, seconds))
        there = C.smooth(0.0, 0.7, t) * (1 - C.smooth(seconds - 0.7, seconds, t))
        lick = C.wave(t, 2.0) * there
        p["neck"], p["head"] = (0, p["neck"][1] + 34 * there, 10 * there), (8 * there, p["head"][1] + (44 + 9 * lick) * there, 12 * there)
        p["jaw"], p["follow"], p["ears"] = 5 * max(0.0, lick), 0.12, (6 * there, 0)
        p["body"] = (-2.5 * there, *p["body"][1:])
        p["tail"] = ((-9, 0), (-5, 0), (-5, 0))
        made = R.Pose(**p)
        moved = performer.trunk(made)[0]
        mouth = moved["Head"] @ performer.tail["Head"]
        at = Vector((mouth.x + 0.02 * unit, 0.03 * unit, mouth.z - 0.12 * unit + 0.025 * unit * lick))
        made.feet["FL"] = mixed(performer, "FL", made.feet["FL"], R.Foot(at=at, pitch=58, planted=False), there)
        return made
    return acted(animal, performer, seconds, pose, "care", entry=["Sit"], exit=["Sit"])


def scratch(animal, performer):
    """Sitting, a hind foot scratches behind the ear. Begins and ends sitting."""
    seconds, unit, down = 2.6, performer.size, sitting(animal, performer)

    def pose(t):
        p = sit_args(animal, performer, down, 1.0, ease_in(animal, performer, 0, seconds))
        there = C.smooth(0.0, 0.5, t) * (1 - C.smooth(seconds - 0.55, seconds, t))
        quick = C.wave(t, 6.0) * there
        p["body"] = (-13 * there, p["body"][1] + 7 * there, 6 * there)
        p["spine"] = (-4 * there, 12 * there, 16 * there)
        p["neck"], p["head"] = (-8 * there, p["neck"][1] + 24 * there, 20 * there), (-26 * there + 3 * quick, p["head"][1] + 12 * there, 24 * there)
        p["ears"], p["follow"] = (24 * there, 14 * there), 0.12
        p["tail"] = ((-9, 0), (-5, 0), (-5, 0))
        made = R.Pose(**p)
        moved = performer.trunk(made)[0]
        spot = moved["Neck3"] @ (performer.head["Neck3"] + Vector((0, 0.1 * unit, -0.02 * unit)))
        at = Vector((spot.x - 0.13 * unit + 0.03 * unit * quick, spot.y + 0.06 * unit, spot.z - 0.16 * unit + 0.05 * unit * quick))
        made.feet["HL"] = mixed(performer, "HL", made.feet["HL"], R.Foot(at=at, pitch=-35, planted=False, swing=-20, splay=24), there)
        return made
    return acted(animal, performer, seconds, pose, "care", entry=["Sit"], exit=["Sit"])


def petted(animal, performer):
    """Leaning into a hand on the neck, head low and tilted, ears aside."""
    seconds, unit = 4.0, performer.size

    def pose(t):
        u = t / seconds
        p = ease_in(animal, performer, 0, seconds)
        there = C.bump(t, 0.0, seconds, 0.2, 0.2)
        stroke = C.wave(t, 0.75) * there
        p["move"], p["body"] = (0, 0.035 * unit * there, -0.01 * unit * there), (-2.6 * there, 0, 0)
        p["neck"], p["head"] = (0, p["neck"][1] + (13 + 2 * stroke) * there, 10 * there), ((-15 + 4 * stroke) * there, p["head"][1] + 6 * there, 15 * there)
        p["ears"] = (22 * there, 18 * there)
        wag = animal.get("wag", 0) * there
        p["tail"] = tuple((0.25 * wag, wag * (0.6 + 0.3 * i) * C.wave(t, 3.0, -0.08 * i)) for i in range(3)) if wag else C.tail_flick(animal, u, 1)
        return R.Pose(**p)
    return acted(animal, performer, seconds, pose, "petted")


def call(animal, performer):
    """A moo, bleat, neigh or grunt with the neck stretched, or two barks; ``call`` gives (raise of the head, opening of the mouth, how long)."""
    lift, gape, long = animal.get("call", (16, 16, 1.1))
    bark = animal.get("barks", 0)
    seconds = 0.45 * bark + 0.6 if bark else long + 1.0
    starts = [0.2 + 0.45 * k for k in range(bark)] or [0.45]

    def pose(t):
        p = ease_in(animal, performer, 0, seconds)
        if bark:
            out = max(C.bump(t, at, at + 0.26, 0.25, 0.6) for at in starts)
            ready = C.bump(t, 0.0, seconds, 0.2, 0.3)
            p["move"], p["spine"] = (0.02 * performer.size * out, 0, 0.012 * performer.size * out), (0, -5 * out, 0)
            p["body"] = (0, -2.5 * out, 0)
            p["neck"], p["head"] = (0, p["neck"][1] - 7 * ready - 5 * out, 0), (0, p["head"][1] - lift * out - 3 * ready, 0)
        else:
            ready = C.keys(t, (0, 0), (0.45, 1), (0.45 + long, 1), (seconds, 0))
            out = C.keys(t, (0.3, 0), (0.55, 1), (0.4 + long, 0.75), (0.65 + long, 0))
            shiver = C.wave(t, animal.get("tremble", 0)) * out if animal.get("tremble") else 0.0
            p["move"], p["spine"] = (0.02 * performer.size * ready, 0, 0), (0, 3.5 * out, 0)
            p["neck"], p["head"] = (0, p["neck"][1] + 0.4 * lift * ready, 0), (0, p["head"][1] - lift * ready + 1.5 * shiver, 0)
        p["jaw"], p["ears"] = gape * out, (14 * out, 0)
        return R.Pose(**p)
    return acted(animal, performer, seconds, pose, "call", events=[{"name": "call", "seconds": round(at + 0.05, 4)} for at in starts])


# ---------------------------------------------------------------- alarm and flight

def startle(animal, performer):
    """A shock: the head up, the body thrown back over the haunches on stiff legs, then a long look."""
    seconds, unit = 1.5, performer.size

    def pose(t):
        p = ease_in(animal, performer, 0, seconds)
        jolt = C.keys(t, (0, 0), (0.12, 1), (0.45, 0.55), (0.9, 0.35), (seconds, 0))
        dip = C.keys(t, (0, 0), (0.1, 1), (0.35, 0.1), (0.8, 0))
        p["move"], p["body"] = (-0.075 * unit * jolt, 0, -0.045 * unit * dip), (0, -3.5 * jolt, 0)
        p["spine"] = (0, -2 * jolt, 0)
        p["neck"], p["head"] = (0, p["neck"][1] - 20 * jolt, 0), (0, p["head"][1] - 6 * jolt, 0)
        p["ears"] = (-14 * jolt + 30 * dip, 0)
        p["tail"] = ((14 * jolt, 0), (6 * jolt, 0), (0, 0))
        return R.Pose(**p)
    return acted(animal, performer, seconds, pose, "startle", exit=["Idle", "Flee"])


def flee(animal, performer):
    """From a stand into the gallop: down on the haunches and away."""
    gait = "GallopRotary" if animal.get("rotary") else "Gallop"
    table = C.GAITS["gaits"][gait]
    speed, stride, _ = C.pace_of(animal, performer, gait, table)
    lifts = [(down + table["duty"][leg[0]]) % 1 for leg, down in table["footfall"].items()]
    begin, finish = min(lifts) - 0.12, 4.0
    seconds = C.samples((finish - begin) * stride) / R.RATE
    stride = seconds / (finish - begin)
    wait, over = 0.02, 2.5 * stride
    run = lambda t: over * C.integral(min(max((t - wait) / over, 0.0), 1.0)) if t < wait + over else over / 2 + (t - wait - over)
    path = C.Path(lambda t: (speed * run(t), 0.0, 0.0))
    crouch = lambda t: C.bump(t, 0.0, 0.7 * stride, 0.4, 0.5)
    poses, contacts = C.travel(animal, performer, table, path, begin, stride, seconds, (True, False), lambda t: C.smooth(0, wait + 0.8 * over, t), look=lambda t: (-8 * C.bump(t, 0, seconds, 0.2, 0.6), 0.0))
    for i, pose in enumerate(poses):
        sink = crouch(i / R.RATE)
        pose.move = (pose.move[0], pose.move[1], pose.move[2] - 0.07 * performer.size * sink)
        pose.body = (pose.body[0], pose.body[1] - 5 * sink, pose.body[2])
    return poses, {"family": "start", "loop": False, "seconds": seconds, "root": C.root_curve(path, seconds), "contacts": C.contact_facts(contacts, seconds), "entry": ["Idle", "Startle"], "exit": ["Gallop"]}


def jump(animal, performer):
    """Out of the canter over a fence or ditch and on: one stride, the gathered push of both hind legs, the flight, the forefeet down one after
    the other."""
    table = C.GAITS["gaits"]["Canter"]
    speed, stride, _ = C.pace_of(animal, performer, "Canter", table)
    unit, foot, hind = performer.size, table["duty"]["F"], table["duty"]["H"]
    landed = 2.9
    down = table["footfall"]
    spans = {"HR": [(-1.0, -1.0 + hind), (0.0, hind), (1.0, 1.36), (landed, landed + hind)], "HL": [(down["HL"] - 1, down["HL"] - 1 + hind), (down["HL"], down["HL"] + hind), (1.05, 1.4), (landed + down["HL"], landed + down["HL"] + hind)],
             "FR": [(down["FR"] - 1, down["FR"] - 1 + foot), (down["FR"], down["FR"] + foot), (landed + down["FR"] - 1, landed + down["FR"] - 1 + foot), (landed + down["FR"], landed + 1)],
             "FL": [(down["FL"] - 1, down["FL"] - 1 + foot), (down["FL"], down["FL"] + foot), (landed + down["FL"] - 1, landed + down["FL"] - 1 + foot), (landed + down["FL"], landed + 1)]}
    seconds = C.samples(landed * stride) / R.RATE
    path = C.straight(speed)
    reach = {"F": -0.075 * unit, "H": -0.02 * unit}
    contacts = {leg: [C.Contact(a * stride, b * stride, (speed * (a + b) / 2 * stride + performer.tail[f"Paw{leg}"].x + reach[leg[0]], performer.tail[f"Paw{leg}"].y, 0.0)) for a, b in found] for leg, found in spans.items()}
    off, on = 1.4, landed + down["FR"] - 1
    high = min(0.42 * unit, 0.5 * C.G * ((on - off) * stride / 2) ** 2 + 0.12 * unit)
    poses = []
    for i in range(C.samples(seconds) + 1):
        t = i / R.RATE
        c = t / stride
        air = max(0.0, 1 - ((c - (off + on) / 2) / ((on - off) / 2)) ** 2) if off < c < on else 0.0
        gather, fall = C.bump(c, 0.72, 1.4, 0.6, 0.35), C.bump(c, on - 0.1, on + 0.5, 0.35, 0.6)
        seen, feet = {}, {}
        for leg in performer.legs:
            pair, rest = leg[0], performer.tail[f"Paw{leg}"]
            leap = C.bump(c, 0.8, 2.2, 0.35, 0.35) if pair == "F" else C.bump(c, 1.4, 2.7, 0.3, 0.45)
            lift = (table["lift"][pair] + (0.24 if pair == "F" else 0.3) * leap) * unit
            found = C.moving_foot(contacts[leg], t, path, lift, table["curl"][pair] + 24 * leap, table["roll"][pair], unit)
            x, y, heading, height, pitch, stands, _ = found
            seen[leg] = found
            feet[leg] = R.Foot(x - rest.x, (y - rest.y) * R.side(leg), height + high * air * 0.9, pitch, 0.0, planted=stands, swing=-10 * leap)
        easy = 1 - C.bump(c, 0.7, 2.75, 0.2, 0.2)
        body = C.body_in_gait(animal, performer, table, seen, c, easy)
        climb = -15 * C.bump(c, 0.95, 1.85, 0.4, 0.45) + 13 * C.bump(c, 1.75, 2.6, 0.4, 0.5)
        poses.append(R.Pose(move=(0, 0, body["move"][2] + high * air - 0.07 * unit * gather - 0.04 * unit * fall), body=(0, body["body"][1] + climb, 0), spine=(0, body["spine"][1] + 7 * gather - 4 * air, 0),
                            neck=(0, animal.get("carriage", {}).get("neck", 0.0) + body["nod"] + 10 * C.bump(c, 1.0, 2.1, 0.4, 0.4) - 8 * fall, 0), head=(0, animal.get("carriage", {}).get("head", 0.0) + 0.3 * body["nod"] + 6 * air, 0),
                            tail=tuple((lift_ + 8 * air, sway) for lift_, sway in body["tail"]), ears=(8, 0), feet=feet))
    return poses, {"family": "jump", "loop": False, "seconds": seconds, "root": C.root_curve(path, seconds), "contacts": C.contact_facts(contacts, seconds), "entry": ["Canter"], "exit": ["Canter"],
                   "events": [{"name": "takeoff", "seconds": round(off * stride, 4)}, {"name": "land", "seconds": round(on * stride, 4)}]}


# ---------------------------------------------------------------- fighting

def butt(animal, performer):
    """Head down, the weight back, then the whole body behind the forehead."""
    seconds, unit = 1.3, performer.size

    def pose(t):
        p = ease_in(animal, performer, 0, seconds)
        k = lambda *points: C.keys(t, (0, 0), *points, (seconds, 0))
        p["move"] = (unit * k((0.4, -0.1), (0.62, 0.15), (0.8, 0.12)), 0, unit * k((0.4, -0.05), (0.62, -0.01), (0.85, -0.02)))
        p["body"], p["spine"] = (0, k((0.4, 3), (0.62, 1), (0.8, -3)), 0), (0, k((0.4, 6), (0.62, -5), (0.85, 0)), 0)
        p["neck"], p["head"] = (0, p["neck"][1] + k((0.4, 34), (0.58, 40), (0.7, 14), (0.9, 8)), 0), (0, p["head"][1] + k((0.4, 52), (0.58, 60), (0.72, 6), (0.9, 6)), 0)
        p["ears"], p["tail"] = (k((0.3, 30), (0.9, 24)), 0), ((k((0.4, 8), (0.8, 14)), 0),) * 3
        hop = C.smooth(0.46, 0.62, t) * (1 - C.smooth(0.86, 1.12, t))
        up = lambda a, b: math.sin(math.pi * min(max((t - a) / (b - a), 0), 1))
        for leg, late in (("FL", 0.0), ("FR", 0.04)):
            z = 0.09 * unit * max(up(0.44 + late, 0.6 + late), 0.5 * up(0.88 + late, 1.1 + late))
            p["feet"][leg] = R.Foot(x=0.14 * unit * hop, z=z if z > 1e-4 * unit else 0.0, pitch=30 * z / (0.09 * unit), planted=hop in (0.0, 1.0) and z <= 1e-4 * unit)
        return R.Pose(**p)
    return acted(animal, performer, seconds, pose, "attack", events=[{"name": "strike", "seconds": 0.62}])


def kick(animal, performer):
    """The weight onto the forelegs, the head down, and both hind hooves out behind."""
    seconds, unit = 1.35, performer.size

    def pose(t):
        p = ease_in(animal, performer, 0, seconds)
        k = lambda *points: C.keys(t, (0, 0), *points, (seconds, 0))
        up = k((0.34, 0.4), (0.56, 1), (0.8, 0.55), (1.02, 0))
        out = k((0.36, 0.05), (0.56, 1), (0.74, 0.35), (0.95, 0))
        p["move"] = (unit * k((0.3, 0.08), (0.56, 0.12), (0.9, 0.04)), 0, unit * k((0.28, -0.05), (0.56, 0.06), (0.95, -0.03)))
        p["pivot"], p["body"], p["spine"] = 1.0, (0, 17 * up, 0), (0, k((0.34, 8), (0.56, -9), (0.85, 3)), 0)
        p["neck"], p["head"] = (0, p["neck"][1] + 30 * up, 0), (0, p["head"][1] + 12 * up, 0)
        p["ears"], p["tail"] = (34 * k((0.25, 1), (0.9, 0.8)), 0), ((22 * up, 0), (10 * up, 0), (0, 0))
        off = C.smooth(0.24, 0.36, t) * (1 - C.smooth(0.88, 1.04, t))
        for leg in ("HL", "HR"):
            hung = R.Foot(x=(0.1 - 0.95 * out) * unit, z=(0.14 + 0.5 * out) * unit, pitch=40 + 38 * out, hang=1.0, planted=False, swing=20 * out)
            if off > 0:
                stand = R.Foot()
                moved = performer.trunk(R.Pose(**{**p, "feet": {}}))[0]
                at = performer.foot(leg, hung, moved) @ performer.head[f"Paw{leg}"]
                p["feet"][leg] = mixed(performer, leg, stand, R.Foot(at=at, pitch=hung.pitch + 17 * up, planted=False, swing=hung.swing), off)
        return R.Pose(**p)
    return acted(animal, performer, seconds, pose, "attack", events=[{"name": "strike", "seconds": 0.56}])


def bite(animal, performer):
    """A lunge of the head and a snap."""
    seconds, unit = 0.95, performer.size

    def pose(t):
        p = ease_in(animal, performer, 0, seconds)
        k = lambda *points: C.keys(t, (0, 0), *points, (seconds, 0))
        p["move"] = (unit * k((0.26, -0.08), (0.44, 0.17), (0.6, 0.13)), 0, unit * k((0.26, -0.06), (0.44, -0.02)))
        p["body"], p["spine"] = (0, k((0.26, 3), (0.44, -3)), 0), (0, k((0.26, 7), (0.44, -6)), 0)
        p["neck"], p["head"] = (0, p["neck"][1] + k((0.26, -8), (0.44, 24), (0.62, 12)), 0), (0, p["head"][1] + k((0.26, 8), (0.44, -8), (0.62, 6)), k((0.44, 0), (0.56, 12), (0.68, -10), (0.8, 0)))
        p["jaw"], p["ears"] = k((0.24, 6), (0.38, 30), (0.47, 2), (0.6, 4)), (30 * k((0.2, 1), (0.7, 0.8)), 0)
        return R.Pose(**p)
    return acted(animal, performer, seconds, pose, "attack", events=[{"name": "strike", "seconds": 0.46}])


def pounce(animal, performer):
    """Low on the haunches, a spring forward and down on both forepaws. The root goes along."""
    unit = performer.size
    crouched, flown = 0.55, 0.42
    seconds, far = crouched + flown + 0.65, 2.4 * unit
    path = C.Path(lambda t: (far * C.smooth(crouched - 0.1, crouched + flown + 0.12, t), 0.0, 0.0))
    spans = {"HL": (crouched + 0.05, crouched + flown + 0.08), "HR": (crouched + 0.08, crouched + flown + 0.12), "FL": (crouched - 0.12, crouched + flown - 0.03), "FR": (crouched - 0.09, crouched + flown)}
    ever = 20.0
    contacts = {leg: [C.Contact(-ever, a, (performer.tail[f"Paw{leg}"].x, performer.tail[f"Paw{leg}"].y, 0.0)), C.Contact(b, ever, (far + performer.tail[f"Paw{leg}"].x, performer.tail[f"Paw{leg}"].y, 0.0))] for leg, (a, b) in spans.items()}

    def pose(t):
        p = ease_in(animal, performer, 0, seconds)
        k = lambda *points: C.keys(t, (0, 0), *points, (seconds, 0))
        low, air = k((0.3, 1), (crouched - 0.08, 1), (crouched + 0.1, 0)), C.bump(t, crouched, crouched + flown, 0.5, 0.5)
        land = C.bump(t, crouched + flown - 0.05, seconds, 0.25, 0.7)
        wiggle = C.wave(t, 4.0) * C.bump(t, 0.2, crouched - 0.05, 0.3, 0.3)
        p["move"] = (0, 0.012 * unit * wiggle, unit * (-0.3 * low + 0.34 * air - 0.16 * land))
        p["body"], p["spine"] = (0, -13 * C.bump(t, crouched - 0.1, crouched + 0.24, 0.5, 0.5) + 17 * C.bump(t, crouched + 0.18, crouched + flown + 0.2, 0.5, 0.5), 5 * wiggle), (0, 10 * low - 8 * air + 6 * land, 0)
        p["neck"], p["head"] = (0, p["neck"][1] + 12 * low + 16 * air + 16 * land, 0), (0, p["head"][1] - 4 * low + 18 * air + 16 * land, 0)
        p["ears"], p["jaw"] = (-8 * low + 22 * air, 0), 14 * air
        p["tail"] = tuple((-6 * low + 12 * air, 12 * wiggle * (i + 1) / 2) for i in range(3))
        for leg in performer.legs:
            x, y, _, height, pitch, stands, _ = C.moving_foot(contacts[leg], t, path, 0.34 * unit if leg[0] == "F" else 0.26 * unit, 50, 26, unit)
            rest = performer.tail[f"Paw{leg}"]
            p["feet"][leg] = R.Foot(x - rest.x, (y - rest.y) * R.side(leg), height, pitch if not stands or t > crouched - 0.3 else 0.0, planted=stands)
        return R.Pose(**p)
    poses, facts = acted(animal, performer, seconds, pose, "attack", events=[{"name": "strike", "seconds": round(crouched + flown, 4)}], root=C.root_curve(path, seconds))
    facts["contacts"] = C.contact_facts(contacts, facts["seconds"])
    return poses, facts


def hit(animal, performer, struck):
    """Struck from the left (1) or the right (-1): the body gives way, the head whips round, and it finds its stance."""
    seconds, unit = 0.8, performer.size

    def pose(t):
        p = ease_in(animal, performer, 0, seconds)
        jolt = C.keys(t, (0, 0), (0.1, 1), (0.32, 0.3), (0.5, -0.12), (seconds, 0))
        whip = C.keys(t, (0, 0), (0.15, 1), (0.4, 0.2), (seconds, 0))
        p["move"], p["body"] = (-0.03 * unit * jolt, -struck * 0.075 * unit * jolt, -0.03 * unit * abs(jolt)), (struck * 9 * jolt, 0, -struck * 4 * jolt)
        p["spine"] = (struck * 5 * jolt, 0, -struck * 8 * jolt)
        p["neck"], p["head"] = (0, p["neck"][1] - 8 * whip, -struck * 16 * whip), (struck * 10 * whip, p["head"][1] - 10 * whip, -struck * 26 * whip)
        p["ears"], p["jaw"], p["tail"] = (32 * whip, 0), 14 * whip, ((-14 * abs(jolt), struck * 14 * jolt),) * 3
        return R.Pose(**p)
    return acted(animal, performer, seconds, pose, "hit")


def death(animal, performer):
    """The forelegs give way, the body goes down in front and topples onto its right side; it ends lying still."""
    seconds, unit = 2.6, performer.size
    down = Down(animal, performer)

    def pose(t):
        p = ease_in(animal, performer, 0, seconds)
        k = lambda *points: C.keys(t, (0, 0), *points)
        rear, buckle, fall = k((0.2, 1), (0.55, 0)), k((0.35, 0), (0.95, 1), (seconds, 1)), C.smooth(0.8, 1.55, t)
        settle, still = C.bump(t, 1.5, 1.95, 0.3, 0.7), C.smooth(1.7, seconds, t)
        front, back = -0.55 * down.depth * buckle, -0.35 * down.depth * C.smooth(0.7, 1.2, t)
        p["move"] = (0.03 * unit * buckle, -0.1 * unit * fall, (front + back) / 2 * (1 - fall) - 0.6 * down.depth * fall)
        p["body"] = (87 * fall - 4 * settle, (math.degrees(math.atan2(back - front, down.length)) - 7 * rear) * (1 - fall), 4 * buckle)
        p["spine"] = (0, 5 * fall, 4 * buckle * (1 - fall))
        p["follow"] = 0.35 + 0.65 * fall
        p["neck"], p["head"] = (0, (p["neck"][1] - 12 * rear + 16 * buckle) * (1 - fall) + (12 - 6 * still) * fall, 10 * buckle * (1 - fall)), (0, (p["head"][1] - 14 * rear) * (1 - fall) + (18 - 6 * still + 8 * settle) * fall, 0)
        p["jaw"], p["ears"] = 16 * rear + 7 * fall, (24 * rear + 10 * fall, 8 * fall)
        p["tail"] = ((-4 * fall, 0),) * 3
        p["ground"] = C.smooth(1.05, 1.5, t)
        for leg in performer.legs:
            s, fore = R.side(leg), leg[0] == "F"
            share = C.smooth(0.45 if fore else 0.8, 1.3 if fore else 1.5, t)
            if share <= 0:
                continue
            # lying, the legs hang loosely from the body: bent, the upper pair sunk a little toward the lower
            fallen = -performer.girth + (0.16 if s > 0 else 0.05) * unit
            loose = R.Foot(x=((0.1 if fore else -0.02) + 0.05 * settle) * unit, y=(fallen - performer.head[f"Paw{leg}"].y) * s, z=(0.2 if fore else 0.16) * unit, pitch=34 if fore else 22, hang=1.0, planted=False)
            moved = performer.trunk(R.Pose(**{**p, "feet": {}}))[0]
            stand = performer.foot(leg, loose, moved)
            p["feet"][leg] = Between(performer, leg, stand, share)
        return R.Pose(**p)
    return acted(animal, performer, seconds, pose, "death", exit=[])


class Between:
    """A foot on its way from its stance to a move given as a matrix: for legs that are carried by a rolling body."""
    planted, splay, yaw, hang, z = False, 0.0, 0.0, 0.0, 1.0

    def __init__(self, performer, leg, stand, share):
        self.performer, self.leg, self.goal, self.share, self.swing = performer, leg, stand, share, 0.0

    def move(self):
        ankle = self.performer.head[f"Paw{self.leg}"]
        start = self.performer.foot(self.leg, R.Foot(), {})
        q = start.to_quaternion().slerp(self.goal.to_quaternion(), self.share)
        made = R.about(ankle, q, (start @ ankle).lerp(self.goal @ ankle, self.share) - ankle)
        low = min((made @ self.performer.tail[f"Paw{self.leg}"]).z, (made @ ankle).z - 0.045 * self.performer.size)  # it slides over the ground, not through it
        return made if low >= 0 else R.Matrix.Translation((0, 0, -low)) @ made


def play_bow(animal, performer):
    """A dog asks to play: the chest to the ground, the hindquarters up, the tail going."""
    seconds, unit = 2.6, performer.size
    down = Down(animal, performer)

    def pose(t):
        there = C.smooth(0.0, 0.4, t) * (1 - C.smooth(seconds - 0.45, seconds, t))
        base = ease_in(animal, performer, 0, seconds)
        p = down.args(0.78 * there, 0.0, base)
        p["neck"], p["head"] = (0, base["neck"][1] - 14 * there, 0), (6 * C.wave(t, 0.8) * there, base["head"][1] - 6 * there, 10 * C.wave(t, 0.8) * there)
        p["ears"], p["jaw"] = (-6 * there, 0), 9 * there
        p["tail"] = tuple((12 * there, 30 * there * C.wave(t, 3.2, -0.08 * i)) for i in range(3))
        p["ground"] = 0.0
        return R.Pose(**p)
    return acted(animal, performer, seconds, pose, "play")


def wag_layer(animal, performer):
    """A wagging tail, to add over any clip. Loops."""
    wide = animal["wag"]

    def change(t, p):
        p["tail"] = tuple((0.2 * wide, wide * (0.7 + 0.25 * i) * C.wave(t, 3.0, -0.09 * i)) for i in range(3))
        p.update(move=(0, 0, 0), body=(0, 0, 0), spine=(0, 0, 0), neck=(0, 0, 0), head=(0, 0, 0), ears=(0, 0))
    return C.still(animal, performer, 1.0, change, "layer", loop=True, layer="additive", joints=["Tail", "Tail2", "Tail3"])


# ---------------------------------------------------------------- birds

def bird_base(animal, performer, t, seconds):
    return {**C.bird_quiet(animal, performer, t, seconds), "feet": C.standing(performer)}


def bird_clip(animal, performer, seconds, pose_at, family, loop=False, **facts):
    """Like ``acted``: ``pose_at(t, arguments)`` changes the quiet stance; it may return a pose of its own."""
    def pose(t):
        p = bird_base(animal, performer, t if loop else 0, seconds)
        made = pose_at(t, p)
        return made if isinstance(made, R.Pose) else R.Pose(**p)
    return acted(animal, performer, seconds, pose, family, loop, **facts)


def settled(performer):
    """How far a bird sinks until its breast lies on the ground, its feet staying where they are."""
    return performer.lowest(performer.trunk(R.Pose())[0]) - 0.01 * performer.size


def bird_down(animal, performer, p, amount, spread=0.0):
    depth = settled(performer)
    p["move"] = (p["move"][0] - 0.05 * performer.size * amount, p["move"][1] * (1 - amount), p["move"][2] - depth * amount)
    p["neck"] = (0, p["neck"][1] - 8 * amount, p["neck"][2])
    p["wings"] = (3 + 10 * spread, 0.0, 0.0, 1.0 - (0.05 + 0.3 * spread) * amount)
    p["tail"] = ((4 * amount, 0),) * 3
    return p


def bird_lie(animal, performer, up=False):
    seconds = 1.3

    def change(t, p):
        amount = C.smooth(0.08, 0.92, t / seconds)
        amount = 1 - amount if up else amount
        busy = C.bump(t, 0, seconds, 0.3, 0.3)
        bird_down(animal, performer, p, amount)
        p["body"] = (3 * C.wave(t, 1.5) * busy, 5 * busy * (1 if not up else -1), 0)
        p["neck"] = (0, p["neck"][1] + 10 * busy, 0)
    return bird_clip(animal, performer, seconds, change, "lie" if not up else "rise", entry=["Rest"] if up else ["Idle"], exit=["Idle"] if up else ["Rest"])


def bird_rest(animal, performer, brood=False):
    """Sitting on the breast; ``brood`` spreads the wings over eggs or chicks and settles from side to side."""
    seconds = 5.0

    def change(t, p):
        bird_down(animal, performer, p, 1.0, 1.0 if brood else 0.0)
        shuffle = C.wave(t, 2.0) * C.bump(t, 2.4, 3.6, 0.3, 0.3) if brood else 0.0
        yaw = C.darting(t, (0, 0), (0.9, 28), (2.0, 5), (3.3, -30), (4.4, 0))
        p["body"], p["move"] = (4 * shuffle, 0, 3 * shuffle), (p["move"][0], 0.03 * performer.size * shuffle, p["move"][2])
        p["neck"] = (0, p["neck"][1] + C.darting(t, (0, 0), (2.0, 5), (3.3, 0)), 0.4 * yaw)
        p["head"] = (C.darting(t, (0, 0), (0.9, -8), (2.0, 0), (3.3, 9), (4.4, 0)), p["head"][1], yaw)
        if brood:
            raised, sweep, twist, folded = p["wings"]
            p["wings"] = tuple((raised + 5 * shuffle * s, sweep, twist, folded) for s in (1, -1))
    return bird_clip(animal, performer, seconds, change, "brood" if brood else "rest", True)


def bird_sleep(animal, performer):
    """Asleep on the breast, the head turned back and the bill under the shoulder feathers."""
    seconds = 5.0

    def change(t, p):
        air = C.wave(t / seconds, 3)
        bird_down(animal, performer, p, 1.0)
        p["body"] = (0, -0.6 * air, 0)
        p["neck"], p["head"], p["follow"] = (0, -16, 95), (0, 22 + 0.8 * air, 165), 0.0
        p["wings"] = (3 + 0.8 * air, 0, 0, 0.95)
    return bird_clip(animal, performer, seconds, change, "sleep", True)


def preen(animal, performer):
    """The head goes round to the shoulder and combs through the feathers, the wing a little away from the body."""
    seconds = 3.6

    def change(t, p):
        there = C.smooth(0.0, 0.5, t) * (1 - C.smooth(seconds - 0.5, seconds, t))
        nibble = C.wave(t, 5.0) * there
        p["neck"] = (0, p["neck"][1] + 6 * there, 75 * there)
        p["head"] = (24 * there, p["head"][1] + (34 + 6 * nibble) * there, (128 + 5 * nibble) * there)
        p["jaw"] = 7 * max(0.0, nibble)
        p["wings"] = ((14 * there, 0, 0, 1 - 0.24 * there), p["wings"])
        p["body"] = (-3 * there, 0, 0)
    return bird_clip(animal, performer, seconds, change, "care")


def ruffle(animal, performer):
    """All the feathers shaken into place, from the head to the tail."""
    seconds = 1.4

    def change(t, p):
        swing = lambda late: math.sin(2 * math.pi * 6 * (t - late)) * C.bump(t, 0.12 + late, 1.1 + late, 0.3, 0.4)
        up = C.bump(t, 0.0, seconds, 0.25, 0.3)
        p["body"], p["move"] = (8 * swing(0.05), -4 * up, 0), (0, 0, 0.02 * performer.size * up)
        p["head"], p["neck"] = (18 * swing(0.0), p["head"][1], 14 * swing(0.0)), (0, p["neck"][1] - 4 * up, 6 * swing(0.0))
        p["wings"] = tuple((10 * up + 9 * s * swing(0.08), 0, 0, 1 - 0.22 * up) for s in (1, -1))
        p["tail"] = ((8 * up, 20 * swing(0.14)),) * 3
    return bird_clip(animal, performer, seconds, change, "care")


def wingbeat(cycle, wide=1.0, middle=12.0, tuck=0.3):
    """The wings at ``cycle`` strokes: down slowly and spread, up quickly with the wrists drawn in."""
    c = cycle % 1
    phase = c / 0.56 * 0.5 if c < 0.56 else 0.5 + (c - 0.56) / 0.44 * 0.5
    stroke, up = math.cos(2 * math.pi * phase), 0.5 - 0.5 * math.cos(2 * math.pi * max(0.0, phase - 0.5) * 2) if phase > 0.5 else 0.0
    speed = -math.sin(2 * math.pi * phase)
    return (middle + 44 * wide * stroke, -6 + 14 * up, 13 * -speed * wide * (1 if phase < 0.5 else 0.8), tuck * up, -20 * speed * wide)


def spread(animal, wings, amount):
    """``wings`` opened by ``amount`` from the folded wing."""
    return tuple(w * amount for w in wings[:3]) + (1 - amount * (1 - wings[3]),) + tuple(w * amount for w in wings[4:])


def flap(animal, performer):
    """Stretched tall on its toes, the bird beats its wings four times and folds them again."""
    beats, rate = 4, animal.get("beat", 5.0) * 0.8
    seconds = beats / rate + 0.7

    def change(t, p):
        up = C.bump(t, 0.0, seconds, 0.2, 0.25)
        there = C.smooth(0.05, 0.3, t) * (1 - C.smooth(seconds - 0.4, seconds - 0.08, t))
        p["move"], p["body"] = (0, 0, 0.06 * performer.size * up), (0, (-8 if animal.get("flies") else -20) * up, 0)
        p["neck"] = (0, p["neck"][1] - 8 * up, 0)
        p["wings"] = spread(animal, wingbeat((t - 0.2) * rate + 0.05, 0.7 if animal.get("flies") else 0.95, 32 if animal.get("flies") else 8), there)
        p["tail"] = ((-8 * up, 0),) * 3
    return bird_clip(animal, performer, seconds, change, "care")


def scratch_ground(animal, performer):
    """A hen at work: one foot rakes back twice, then the other, then a look at what turned up."""
    seconds, unit = 2.8, performer.size
    rakes = (("L", 0.25), ("L", 0.6), ("R", 1.15), ("R", 1.5))

    def change(t, p):
        busy = C.bump(t, 0.0, 2.1, 0.12, 0.2)
        side = 0.0
        for leg, at in rakes:
            u = (t - at) / 0.33
            if 0 <= u <= 1:
                reach = C.keys(u, (0, 0), (0.3, 0.22), (0.72, -0.34), (1, 0))
                height = 0.16 * C.bump(u, 0.0, 0.45, 0.4, 0.5) + 0.1 * C.bump(u, 0.68, 1.0, 0.4, 0.5)
                p["feet"][leg] = R.Foot(x=reach * unit, z=height * unit, pitch=48 * C.bump(u, 0.4, 1.0, 0.4, 0.5), planted=False)
        lean = C.keys(t, (0, 0), (0.2, -1), (0.95, -1), (1.15, 1), (1.85, 1), (2.15, 0))
        side = 0.05 * unit * lean
        p["move"], p["body"] = (-0.02 * unit, side, -0.04 * unit * busy), (4 * lean, 14 * busy + 12 * C.bump(t, 1.95, 2.8, 0.3, 0.3), 0)
        look = C.bump(t, 1.95, 2.8, 0.25, 0.3)
        p["neck"], p["head"] = (0, p["neck"][1] + 14 * busy + 34 * look, 0), (0, p["head"][1] + 18 * busy + 44 * look, 0)
        p["tail"] = ((10 * busy, 0),) * 3
    return bird_clip(animal, performer, seconds, change, "eat")


def bird_drink(animal, performer):
    """The bill dips in, then the head goes up and the water runs down."""
    seconds, unit = 3.0, performer.size
    spec = animal.get("peck", {})

    def change(t, p):
        dip = max(C.bump(t, a, a + 0.55, 0.35, 0.4) for a in (0.15, 1.6))
        swallow = max(C.bump(t, a + 0.55, a + 1.3, 0.3, 0.35) for a in (0.15, 1.6))
        p["body"] = (0, spec.get("lean", 26) * dip - 4 * swallow, 0)
        p["head"] = (0, p["head"][1] + spec.get("head", 48) * dip - 34 * swallow, 0)
        p["jaw"] = 5 * max(0.0, C.wave(t, 5)) * swallow
        if dip > 0.02:
            low = C.reach_down(performer, R.Pose(**{**p, "neck": (0, 0, 0)}), 0.03 * unit, 175)
            p["neck"] = (0, p["neck"][1] * (1 - dip) + low.neck[1] * dip, 0)
        else:
            p["neck"] = (0, p["neck"][1] - 6 * swallow, 0)
    return bird_clip(animal, performer, seconds, change, "drink")


def bird_call(animal, performer):
    """The neck stretched and the bill open: a cock's crow, a honk, a caw, a cluck; ``call`` is (raise, gape, how long, how often)."""
    lift, gape, long, times = animal.get("call", (10, 16, 0.18, 3))
    gap = long + 0.22
    seconds = gap * times + 0.5
    starts = [0.2 + gap * k for k in range(times)]

    def change(t, p):
        out = max(C.bump(t, a, a + long, 0.25, 0.4) for a in starts)
        ready = C.bump(t, 0.0, seconds, 0.2, 0.25)
        p["move"], p["body"] = (0, 0, 0.02 * performer.size * ready), (0, (6 if animal.get("flies") else -5) * out, 0)
        p["neck"], p["head"] = (0, p["neck"][1] - 0.4 * lift * ready + 5 * out, 0), (0, p["head"][1] - lift * out, 0)
        p["jaw"], p["tail"] = gape * out, ((-6 * out, 0),) * 3
    return bird_clip(animal, performer, seconds, change, "call", events=[{"name": "call", "seconds": round(a + 0.03, 4)} for a in starts])


def bird_startle(animal, performer):
    """A jump of fright: down on the legs, up tall, the wings half out."""
    seconds, unit = 1.0, performer.size

    def change(t, p):
        dip, tall = C.keys(t, (0, 0), (0.09, 1), (0.26, 0), (1, 0)), C.keys(t, (0, 0), (0.1, 0), (0.28, 1), (0.7, 0.5), (seconds, 0))
        p["move"], p["body"] = (-0.05 * unit * tall, 0, -0.16 * unit * dip + 0.03 * unit * tall), (0, 6 * dip - 9 * tall, 0)
        p["neck"], p["head"] = (0, p["neck"][1] + 6 * dip - 10 * tall, 0), (0, p["head"][1], 0)
        p["wings"] = (26 * tall, 0, 0, 1 - 0.5 * tall)
        p["tail"] = ((-10 * tall, 0),) * 3
    return bird_clip(animal, performer, seconds, change, "startle")


def bird_hit(animal, performer, struck):
    seconds, unit = 0.6, performer.size

    def change(t, p):
        jolt = C.keys(t, (0, 0), (0.08, 1), (0.26, 0.25), (0.4, -0.1), (seconds, 0))
        p["move"], p["body"] = (0, -struck * 0.1 * unit * jolt, -0.06 * unit * abs(jolt)), (struck * 13 * jolt, 0, -struck * 6 * jolt)
        p["neck"], p["head"] = (0, p["neck"][1], -struck * 14 * jolt), (struck * 12 * jolt, p["head"][1], -struck * 26 * jolt)
        p["wings"] = tuple((20 * abs(jolt), 0, 0, 1 - (0.5 if s == -struck else 0.15) * abs(jolt)) for s in (1, -1))
    return bird_clip(animal, performer, seconds, change, "hit")


def bird_death(animal, performer):
    """The legs give way, a last beat of the wings, and it lies on its side."""
    seconds, unit = 1.8, performer.size
    depth = settled(performer)

    def change(t, p):
        drop, fall, still = C.smooth(0.1, 0.5, t), C.smooth(0.4, 0.95, t), C.smooth(1.0, seconds, t)
        beat = C.wave(t, 5.0) * C.bump(t, 0.15, 1.2, 0.2, 0.6)
        p["move"], p["body"] = (0, -0.1 * unit * fall, -depth * drop), (82 * fall, 14 * drop * (1 - fall), 0)
        p["follow"], p["ground"] = fall, C.smooth(0.4, 0.9, t)
        p["neck"], p["head"] = (0, p["neck"][1] * (1 - fall) + 30 * fall, 0), (0, p["head"][1] * (1 - fall) + (36 + 8 * still) * fall, 0)
        p["wings"] = tuple((14 * beat + 6 * fall, 0, 0, 1 - (0.35 if s > 0 else 0.12) * C.bump(t, 0.1, 9.0, 0.02, 0.1)) for s in (1, -1))
        for leg in performer.legs:
            share = C.smooth(0.35, 0.9, t)
            if share > 0:
                loose = R.Foot(x=-0.1 * unit, z=0.3 * unit, pitch=46, hang=1.0, planted=False)
                p["feet"][leg] = Between(performer, leg, performer.foot(leg, loose, performer.trunk(R.Pose(**{**p, "feet": {}}))[0]), share)
    return bird_clip(animal, performer, seconds, change, "death", exit=[])


# ---- on the wing

def tucked(performer, amount=1.0):
    """The legs drawn up behind in flight."""
    unit = performer.size
    return {leg: R.Foot(x=-0.42 * unit * amount, z=0.46 * unit * amount, pitch=74 * amount, hang=1.0, planted=False) for leg in performer.legs}


def in_flight(animal, performer, t, wings, pitch=0.0, heave=0.0, sway=0.0):
    """The body on the wing: stretched out, the neck forward, the legs drawn up."""
    level = animal.get("level", 8.0)
    return dict(move=(0, 0, heave), body=(sway, level + pitch, 0), neck=(0, animal.get("stretch", 38) + 0.3 * pitch, 0), head=(-0.6 * sway, animal.get("ahead", 12), 0), follow=0.0,
                tail=((-animal.get("tail_level", 0), 0),) * 3, wings=wings, feet=tucked(performer))


def fly(animal, performer):
    """The wingbeat in level flight. The body rides up on every downstroke."""
    beats, rate = 2, animal["beat"]
    seconds = C.samples(beats / rate) / R.RATE
    unit = performer.size

    def pose(t):
        c = beats * t / seconds
        return R.Pose(**in_flight(animal, performer, t, wingbeat(c), 1.5 * math.cos(2 * math.pi * c), 0.09 * unit * math.sin(2 * math.pi * (c - 0.22))))
    poses, facts = acted(animal, performer, seconds, pose, "fly", True, speed=animal["cruise"], turnRate=0.0)
    return poses, facts


def glide(animal, performer):
    """On stretched wings, a little raised, correcting with the tail and the wingtips."""
    seconds, unit = 4.0, performer.size

    def pose(t):
        u = t / seconds
        lean = 5 * C.wave(u, 1)
        wings = tuple((9 + 1.6 * C.wave(u, 3) - 0.3 * s * lean, 4 + 2 * C.wave(u, 2, 0.1), 2 * C.wave(u, 2, 0.25 * s), 0.04, 5) for s in (1, -1))
        return R.Pose(**in_flight(animal, performer, t, wings, 1.2 * C.wave(u, 1, 0.2), 0.05 * unit * C.wave(u, 1), lean))
    return acted(animal, performer, seconds, pose, "fly", True, speed=round(animal["cruise"] * 0.85, 3), turnRate=0.0)


def perch(animal, performer):
    """Gripping a branch: low over the feet, the tail working for balance. The origin is the branch."""
    seconds, unit = 4.0, performer.size

    def change(t, p):
        rock = C.wave(t / seconds, 2)
        yaw = C.darting(t, (0, 0), (0.6, 35), (1.7, -10), (2.6, -45), (3.4, 0))
        p["move"], p["body"] = (0.02 * unit, 0.01 * unit * rock, -0.14 * unit), (1.5 * rock, -16 + 1.5 * rock, 0)
        p["neck"], p["head"] = (0, p["neck"][1] + 4, 0.4 * yaw), (C.darting(t, (0, 0), (1.7, 10), (2.6, 0)), p["head"][1], yaw)
        p["tail"] = ((-6 + 4 * rock, 0),) * 3
    return bird_clip(animal, performer, seconds, change, "perch", True)


def way(ahead, up, seconds):
    """The root's rows of a clip that leaves the ground: [seconds, ahead, left, degrees, up]."""
    count = max(2, math.ceil(seconds * 40))
    return [[round(seconds * i / count, 4), round(ahead(seconds * i / count), 4), 0.0, 0.0, round(up(seconds * i / count), 4)] for i in range(count + 1)]


def take_off(animal, performer):
    """Down on the legs, a leap, and up on deep fast beats until it flies level at its cruising speed."""
    unit, rate, speed = performer.size, animal["beat"], animal["cruise"]
    leap, beats = 0.3, 6
    seconds = C.samples(leap + beats / rate) / R.RATE
    over = seconds - leap + 0.08
    ahead = lambda t: speed * over * C.integral(min(max((t - leap + 0.08) / over, 0.0), 1.0))
    high = 0.3 * speed * over / 2
    up = lambda t: high * C.smooth(leap - 0.04, seconds + 0.15, t)

    def pose(t):
        p = bird_base(animal, performer, 0, seconds)
        crouch, off = C.keys(t, (0, 0), (0.18, 1), (leap, 0), (seconds, 0)), C.smooth(leap - 0.06, leap + 0.24, t)
        level = C.smooth(leap, seconds - 0.05, t)
        c = beats * (t - leap) / (seconds - leap)
        beat = wingbeat(c, 1.05 - 0.05 * level, 30 - 18 * level) if t >= leap else wingbeat(0.0, 1.05, 30)
        flight = in_flight(animal, performer, t, beat, -34 * (1 - level), 0.09 * unit * math.sin(2 * math.pi * (c - 0.22)) * level)
        p["move"] = (0.03 * unit * crouch, 0, -0.32 * unit * crouch)
        p["body"] = (0, 12 * crouch, 0)
        stand = R.Pose(**p)
        open_ = C.smooth(0.12, leap, t)
        both = dict(move=blended(stand.move, flight["move"], off), body=blended(stand.body, flight["body"], off), neck=blended(p["neck"], flight["neck"], off), head=blended(p["head"], flight["head"], off), follow=0.0,
                    tail=((flight["tail"][0][0] * off - 14 * C.bump(t, leap, seconds, 0.2, 0.5), 0),) * 3, wings=spread(animal, beat, open_))
        planted = t <= leap - 0.05
        feet = {}
        for leg in performer.legs:
            if planted:
                feet[leg] = R.Foot(pitch=26 * C.smooth(0.16, leap - 0.05, t))
            else:
                share = C.smooth(leap - 0.05, leap + 0.32, t)
                body = performer.trunk(R.Pose(**both))[0]
                feet[leg] = Pushed(performer, leg, performer.foot(leg, tucked(performer)[leg], body), share, 26)
        return R.Pose(**both, feet=feet)
    poses, facts = acted(animal, performer, seconds, pose, "fly", exit=["Fly"], root=way(ahead, up, seconds), events=[{"name": "takeoff", "seconds": round(leap - 0.05, 4)}])
    return poses, facts


def land(animal, performer):
    """In on spread wings, the body thrown up to brake on short fast beats, the feet out in front, down, and the wings folded."""
    unit, rate, speed = performer.size, animal["beat"], animal["cruise"] * 0.85
    brake, touch = 0.5, 1.35
    seconds = 2.1
    over = touch - 0.15
    done = lambda t: 1 - min(max((t - 0.15) / over, 0.0), 1.0)
    far = speed * (0.15 + over / 2)
    ahead = lambda t: speed * t if t < 0.15 else far - speed * over * C.integral(done(t))
    high = 0.24 * far
    up = lambda t: high * (1 - C.smooth(-0.3, touch, t)) / (1 - C.smooth(-0.3, touch, 0.0))

    def pose(t):
        p = bird_base(animal, performer, 0, seconds)
        flare = C.bump(t, 0.35, touch + 0.12, 0.45, 0.25)
        down = C.smooth(touch - 0.32, touch + 0.06, t)
        glide_ = (9, 4, 0, 0.04, 5)
        beat = wingbeat((t - brake) * rate, 0.8, 34)
        wings = blended(glide_, beat, C.smooth(brake - 0.2, brake + 0.05, t))
        flight = in_flight(animal, performer, t, wings, -58 * flare)
        give = C.keys(t, (0, 0), (touch - 0.02, 0), (touch + 0.12, 1), (touch + 0.45, 0), (seconds, 0))
        p["move"], p["body"] = (0, 0, -0.26 * unit * give), (0, 10 * give, 0)
        both = dict(move=blended(flight["move"], p["move"], down), body=blended(flight["body"], p["body"], down), neck=blended(flight["neck"], p["neck"], down), head=blended(flight["head"], p["head"], down), follow=0.0,
                    tail=((flight["tail"][0][0] * (1 - down) - 26 * flare, 0),) * 3, wings=spread(animal, wings, 1 - C.smooth(touch + 0.05, touch + 0.5, t)))
        feet = {}
        for leg in performer.legs:
            if t >= touch:
                feet[leg] = R.Foot()
            else:
                share = 1 - C.smooth(0.4, touch - 0.02, t)
                body = performer.trunk(R.Pose(**both))[0]
                feet[leg] = Pushed(performer, leg, performer.foot(leg, tucked(performer)[leg], body), share, -14)
        return R.Pose(**both, feet=feet)
    return acted(animal, performer, seconds, pose, "fly", entry=["Glide", "Fly"], root=way(ahead, up, seconds), events=[{"name": "land", "seconds": touch}])


class Pushed(Between):
    """A foot between its stance, tipped ``tip`` degrees, and the drawn-up leg."""

    def __init__(self, performer, leg, stand, share, tip):
        super().__init__(performer, leg, stand, share)
        self.tip = tip

    def move(self):
        ankle = self.performer.head[f"Paw{self.leg}"]
        start = self.performer.foot(self.leg, R.Foot(pitch=self.tip), {})
        q = start.to_quaternion().slerp(self.goal.to_quaternion(), self.share)
        return R.about(ankle, q, (start @ ankle).lerp(self.goal @ ankle, self.share) - ankle)


def bird(animal, performer):
    """A bird's behaviours."""
    plan = {"Drink": bird_drink, "LieDown": bird_lie, "Rest": bird_rest, "GetUp": lambda a, p: bird_lie(a, p, True), "Sleep": bird_sleep, "Brood": lambda a, p: bird_rest(a, p, True),
            "Preen": preen, "Shake": ruffle, "Flap": flap, "Call": bird_call, "Startle": bird_startle, "HitLeft": lambda a, p: bird_hit(a, p, 1), "HitRight": lambda a, p: bird_hit(a, p, -1), "Death": bird_death}
    if animal.get("scratches"):
        plan["ScratchGround"] = scratch_ground
    if animal.get("flies"):
        plan.update({"Perch": perch, "TakeOff": take_off, "Fly": fly, "Glide": glide, "Land": land})
    return plan


# ---------------------------------------------------------------- the plan

def quadruped(animal, performer):
    """An animal's behaviours by its kind."""
    pawed = performer.profile == "pawed-quadruped"
    plan = {"Drink": drink, "Sniff": sniff}
    if pawed:
        plan.update({"SitDown": lambda a, p: sit(a, p, 1), "Sit": sit, "SitUp": lambda a, p: sit(a, p, -1)})
    plan.update({"LieDown": lie_down, "Rest": rest, "GetUp": lambda a, p: lie_down(a, p, True)})
    if animal.get("lies") != EQUID:
        plan.update({"FallAsleep": fall_asleep, "WakeUp": lambda a, p: fall_asleep(a, p, True)})
    plan.update({"Sleep": sleep, "Shake": shake, "Groom": groom})
    if pawed:
        plan["Scratch"] = scratch
    plan.update({"Petted": petted, "Call": call, "Startle": startle, "Flee": flee, "Jump": jump})
    plan.update({name: {"Butt": butt, "Kick": kick, "Bite": bite, "Pounce": pounce}[name] for name in animal.get("attacks", ("Bite", "Pounce") if pawed else ("Butt",))})
    plan.update({"HitLeft": lambda a, p: hit(a, p, 1), "HitRight": lambda a, p: hit(a, p, -1), "Death": death})
    if animal.get("wag"):
        plan.update({"PlayBow": play_bow, "TailWag": wag_layer})
    return plan
