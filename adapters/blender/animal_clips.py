"""The animal animation kit's clips (docs/animal-animations.md): gaits made from the footfall tables in ``animal-gaits.json`` and
the behaviours of standing, resting, eating and fighting animals.

A recipe declares this file as the Python input ``clips`` and calls ``bind(rig, gaits)`` with ``animal_rig.py``'s names and the
parsed tables. ``perform(animal, performer)`` yields (name, poses, facts) per clip of the animal's plan. An animal is a dict of its
own numbers (``animal_species.py``); every length here is a share of its hip height, so weight and size show through the hip
height, ``heft`` (0 light, 1 heavy: slower beats, less spring, more roll) and its temperament, not through a scaled clip.

Every moving clip is planned on the ground: the root travels along a path, each foot stands on one place until the table lifts
it, and the pose is what the root sees. So the feet stay where they are whatever the root does: start, stop, turn or walk on.
"""
import math

from mathutils import Vector

R = B = None
GAITS = {}
G = 9.81


def bind(rig, gaits, behaviours=None):
    global R, B
    R, B = rig, behaviours
    GAITS.update(gaits)


# ---------------------------------------------------------------- small curves

def smooth(a, b, x):
    if a == b:
        return 1.0 if x >= b else 0.0
    t = min(max((x - a) / (b - a), 0.0), 1.0)
    return t * t * (3 - 2 * t)


def ease(t):
    t = min(max(t, 0.0), 1.0)
    return t * t * t * (t * (6 * t - 15) + 10)


def wave(u, cycles=1.0, phase=0.0):
    return math.sin(2 * math.pi * (cycles * u + phase))


def keys(t, *points):
    """A smooth curve through (time, value): flat at every key that is a peak, a valley or an end, running on through the others."""
    if t <= points[0][0]:
        return points[0][1]
    if t >= points[-1][0]:
        return points[-1][1]
    slope = []
    for i, (at, value) in enumerate(points):
        if i in (0, len(points) - 1):
            slope.append(0.0)
            continue
        before = (value - points[i - 1][1]) / (at - points[i - 1][0])
        after = (points[i + 1][1] - value) / (points[i + 1][0] - at)
        slope.append(0.0 if before * after <= 0 else 2 * before * after / (before + after))
    i = max(k for k in range(len(points) - 1) if points[k][0] <= t)
    (a, va), (b, vb) = points[i], points[i + 1]
    h, s = b - a, (t - a) / (b - a)
    return (va * (1 + 2 * s) * (1 - s) ** 2 + slope[i] * h * s * (1 - s) ** 2 + vb * s * s * (3 - 2 * s) + slope[i + 1] * h * s * s * (s - 1))


def bump(t, a, b, rise=0.3, fall=0.3):
    """0 outside ``a``..``b``, 1 inside, with smooth flanks of ``rise`` and ``fall`` of the whole."""
    d = b - a
    return smooth(a, a + d * rise, t) * (1 - smooth(b - d * fall, b, t))


def samples(seconds):
    return int(round(seconds * R.RATE))


# ---------------------------------------------------------------- walking on the ground

class Path:
    """Where the root is on the ground at a time: (x, y, heading in radians)."""

    def __init__(self, at):
        self.at = at

    def see(self, t, place):
        """The world ``place`` (x, y, heading) as the root sees it at ``t``."""
        x, y, h = self.at(t)
        dx, dy = place[0] - x, place[1] - y
        return dx * math.cos(h) + dy * math.sin(h), -dx * math.sin(h) + dy * math.cos(h), place[2] - h


def straight(speed):
    return Path(lambda t: (speed * t, 0.0, 0.0))


def circle(speed, rate):
    """Forward at ``speed`` while turning ``rate`` radians a second to the left."""
    if not rate:
        return straight(speed)
    return Path(lambda t: (speed / rate * math.sin(rate * t), speed / rate * (1 - math.cos(rate * t)), rate * t))


class Contact:
    def __init__(self, start, end, place):
        self.start, self.end, self.place = start, end, place


def steps(performer, table, path, begin, stride, seconds, stand=(False, False), reach=None):
    """Every foot's contacts, a stride (``stride`` seconds) from ``begin`` strides on. A foot is put down where it will stand
    under its own hip or shoulder at the middle of its contact, ``reach`` metres ahead per leg pair. Where the clip begins or
    ends standing (``stand``) each foot's first or last contact is where it rests there. ``place`` is the toe's (x, y,
    heading) on the ground."""
    out, ever = {}, 10.0 + seconds
    finish = begin + seconds / stride
    for leg in performer.legs:
        rest, down, duty = performer.tail[f"Paw{leg}"], table["footfall"][leg], table["duty"][leg[0]]

        def at(t, ahead):
            x, y, h = path.at(t)
            return x + (rest.x + ahead) * math.cos(h) - rest.y * math.sin(h), y + (rest.x + ahead) * math.sin(h) + rest.y * math.cos(h), h

        first = math.floor(begin - down - duty) + 1  # the first contact that ends after the beginning
        last = math.floor(finish - down + 1e-9)  # the last that starts before the end
        contacts = []
        for k in range(first - (0 if stand[0] else 1), last + (1 if stand[1] else 2)):
            start, end = (k + down - begin) * stride, (k + down + duty - begin) * stride
            opening, closing = stand[0] and k == first, stand[1] and k == last
            place = at(0.0, 0.0) if opening else at(seconds, 0.0) if closing else at((start + end) / 2, (reach or {}).get(leg[0], 0.0))
            contacts.append(Contact(-ever if opening else start, ever if closing else end, place))
        out[leg] = contacts
    return out


def moving_foot(contacts, t, path, lift, curl, roll, unit):
    """The foot at ``t``: standing, rolling over its toe before it leaves, or swinging to its next place. Returns its place as the
    root sees it, its height and pitch, whether it stands, and how loaded the leg is (0 to 1 to 0 over a contact)."""
    before = after = None
    for contact in contacts:
        if contact.start - 1e-9 <= t <= contact.end + 1e-9:
            into, left = t - contact.start, contact.end - t
            whole = min(contact.end - contact.start, 1.0)
            begun = smooth(0.48 * whole, 0.0, left)
            return (*path.see(t, contact.place), 0.0, roll * begun, True, math.sin(math.pi / 2 * min(1.0, 2 * into / whole, 2 * left / whole)))
        if contact.end < t:
            before = contact
        elif after is None:
            after = contact
    s = (t - before.end) / (after.start - before.end)
    go = s - 0.62 * math.sin(2 * math.pi * s) / (2 * math.pi)
    a, b = path.see(t, before.place), path.see(t, after.place)
    away = math.hypot(b[0] - a[0], b[1] - a[1])
    full = min(1.0, (away + 0.25 * unit * abs(b[2] - a[2])) / (0.35 * unit)) ** 0.6  # a short step stays low
    height = lift * full * math.sin(math.pi * s ** 0.8) ** 1.25
    pitch = keys(s, (0.0, roll), (0.3, roll + (curl - roll) * full), (0.62, 0.42 * curl * full), (0.9, -5 * full), (1.0, 0.0))
    return (*(a[k] + (b[k] - a[k]) * go for k in range(3)), height, pitch, False, 0.0)


# ---------------------------------------------------------------- the gaits

def pace_of(animal, performer, name, table):
    """(speed, seconds a stride, stride length) of a gait: the Froude number of the table with the animal's own ``tempo`` for it,
    and Alexander's stride for that speed, in a whole number of samples."""
    quick, long = animal.get("tempo", {}).get(name, (1.0, 1.0))
    speed = quick * math.sqrt(table["froude"] * G * performer.size)
    stride = long * animal.get("stride", 1.0) * 2.3 * (speed * speed / (G * performer.size)) ** 0.3 * performer.size
    count = max(16, round(stride / speed * R.RATE))
    seconds = count / R.RATE
    return stride / seconds, seconds, stride


def body_in_gait(animal, performer, table, feet, cycle, vigour):
    """What the trunk, neck, head, tail and ears do in a stride. ``feet``: leg -> (x, y, heading, height, pitch, stands, load) as
    the root sees it; ``cycle``: strides done; ``vigour``: how much of the full gait there is (starting, stopping)."""
    unit, heft = performer.size, animal["heft"]
    load = {pair: sum(feet[leg][6] for leg in performer.legs if leg[0] == pair) for pair in "FH"}
    duty = table["duty"]
    mean = {pair: 2 * duty[pair] * 2 / math.pi for pair in "FH"}
    spring = table["bounce"] * unit * vigour * (1.15 - 0.5 * heft)
    front, rear = -spring * (load["F"] - mean["F"]), -spring * (load["H"] - mean["H"])
    length = max(performer.shoulders - performer.hips, 1e-6)
    pitch = math.degrees(math.atan2(rear - front, length))
    lead = {leg: feet[leg][0] - performer.tail[f"Paw{leg}"].x for leg in performer.legs}
    across = lambda pair: (lead[f"{pair}R"] - lead[f"{pair}L"]) / unit
    beat = lambda k, phase: math.cos(2 * math.pi * k * (cycle - phase))
    roll = (feet["HL"][6] + feet["FL"][6] - feet["HR"][6] - feet["FR"][6]) / 2
    heavy = 0.7 + 0.8 * heft
    flex, gathered = table["flex"]
    flex *= animal.get("supple", 1.0)
    nod, times, phase = table["nod"]
    lift, sway = table["tail"]
    hips = table["hips"] * across("H") * 1.6 * vigour
    shoulders = table["shoulders"] * across("F") * 1.6 * vigour
    bend = flex * beat(1, gathered) * vigour
    return {
        "move": (0.0, table["sway"] * unit * heavy * roll * vigour, (front + rear) / 2),
        "body": (-table["roll_body"] * heavy * roll * vigour, pitch - bend * 0.5, hips),
        "spine": (table["roll_body"] * heavy * roll * vigour * 0.8, bend, shoulders - hips),
        "nod": nod * heavy * beat(times, phase) * vigour + animal.get("carriage", {}).get("gait", 1.0) * table["neck"] * vigour, "yaw": -0.6 * shoulders,
        "tail": tuple((animal.get("tail_lift", 1.0) * lift * vigour * share + 0.25 * bend * share, sway * vigour * wave(cycle, 1, -0.12 * i) * (0.6 + 0.4 * i)) for i, share in enumerate((1.0, 0.6, 0.3))),
    }


def travel(animal, performer, table, path, begin, stride, seconds, stand=(False, False), vigour=lambda t: 1.0, look=lambda t: (0.0, 0.0), bend=lambda t: 0.0, reach=None):
    """The poses of a clip that covers ground."""
    unit = performer.size
    lift, curl, roll = ({pair: table[key][pair] * animal.get("action", 1.0) for pair in "FH"} for key in ("lift", "curl", "roll"))
    contacts = steps(performer, table, path, begin, stride, seconds, stand, reach or {"F": -0.075 * unit, "H": -0.02 * unit})
    poses = []
    for i in range(samples(seconds) + 1):
        t = i / R.RATE
        seen, feet = {}, {}
        for leg in performer.legs:
            pair, rest = leg[0], performer.tail[f"Paw{leg}"]
            found = moving_foot(contacts[leg], t, path, lift[pair] * unit, curl[pair], roll[pair], unit)
            seen[leg] = found
            x, y, heading, height, pitch, stands, _ = found
            feet[leg] = R.Foot(x - rest.x, (y - rest.y) * R.side(leg), height, pitch, math.degrees(heading), planted=stands,
                               swing=-7 * math.sin(math.pi * min(1.0, height / (lift[pair] * unit))) if height else 0.0)
        body = body_in_gait(animal, performer, table, seen, begin + t / stride, vigour(t))
        down, aside = look(t)
        curve = bend(t)
        neck, head = animal.get("carriage", {}).get("neck", 0.0), animal.get("carriage", {}).get("head", 0.0)
        poses.append(R.Pose(
            move=body["move"], body=body["body"], spine=(body["spine"][0], body["spine"][1], body["spine"][2] + curve),
            neck=(0, neck + body["nod"] + down, body["yaw"] + aside * 0.6 + curve), head=(0, head + 0.35 * body["nod"] + down * 0.6, 0.4 * body["yaw"] + aside + curve * 1.2),
            tail=body["tail"], ears=(animal.get("ears_back", 0) + (22 if table["froude"] > 3 else 6 if table["froude"] > 0.8 else 0) * vigour(t), 0), feet=feet))
    return poses, contacts


def contact_facts(contacts, seconds):
    """Per foot the intervals (seconds) it stands still in the clip; a loop's contact that runs past the end is given as two."""
    out = {}
    for leg, found in contacts.items():
        intervals = []
        for contact in found:
            a, b = math.ceil(max(contact.start, 0.0) * R.RATE - 1e-6) / R.RATE, math.floor(min(contact.end, seconds) * R.RATE + 1e-6) / R.RATE  # whole samples: between two the foot is on its way
            if b - a > 1e-6:
                intervals.append([round(a, 4), round(b, 4)])
        out[leg] = intervals
    return out


def steady(animal, performer, name, turning=0.0):
    """A looping gait at its own speed, optionally on a circle."""
    table = GAITS["gaits"][name]
    speed, seconds, stride = pace_of(animal, performer, name, table)
    back = -1 if table.get("backwards") else 1
    rate = turning * speed / performer.size
    path = circle(back * speed, rate)
    duty = table["duty"]
    poses, contacts = travel(animal, performer, table, path, 0.0, seconds, seconds, bend=lambda t: math.degrees(rate) * 0.09)
    family = {"Walk": "walk", "Amble": "walk", "Pace": "pace", "Trot": "trot", "Canter": "canter", "Gallop": "gallop", "GallopRotary": "gallop", "WalkBack": "walk-back"}[name]
    return poses, {"family": family, "loop": True, "seconds": seconds, "speed": round(back * speed, 4), "stride": round(stride, 4), "turnRate": round(math.degrees(rate), 3),
                   "contacts": contact_facts(contacts, seconds), "gait": name, "duty": duty,
                   "events": sorted(({"name": "footfall", "foot": leg, "seconds": round((table["footfall"][leg] % 1) * seconds, 4)} for leg in performer.legs), key=lambda e: e["seconds"])}


def root_curve(path, seconds):
    """The root's way through a clip that is not steady: [seconds, metres ahead, metres to the left, degrees to the left]."""
    count = max(2, math.ceil(seconds * 40))
    rows = []
    for i in range(count + 1):
        t = seconds * i / count
        x, y, h = path.at(t)
        rows.append([round(t, 4), round(x, 4), round(y, 4), round(math.degrees(h), 3)])
    return rows


def start_stop(animal, performer, stopping):
    """From standing into the walk, or from the walk to a stand. The feet keep the walk's beat throughout; the root gathers
    speed or loses it under them. The moving end is the walk's own beginning (phase 0), so a player goes on without a jump."""
    walk = animal["walk"]
    table = GAITS["gaits"][walk]
    speed, stride, _ = pace_of(animal, performer, walk, table)
    lifts = [(down + table["duty"][leg[0]]) % 1 for leg, down in table["footfall"].items()]
    if stopping:
        begin, finish = 0.0, 1.0 + max(table["footfall"].values()) + 0.28
        steady_for, over = 0.86 * stride, 0.86 * stride
        run = lambda t: t if t < steady_for else steady_for + over * integral(1 - min((t - steady_for) / over, 1.0), True)
        vigour = lambda t: 1.0 - smooth(steady_for * 0.8, steady_for + over * 1.05, t)
    else:
        begin, finish = min(lifts) - 0.05, 2.0
        wait, over = 0.05 * stride, 1.4 * stride
        run = lambda t: over * integral(min(max((t - wait) / over, 0.0), 1.0)) if t < wait + over else over / 2 + (t - wait - over)
        vigour = lambda t: smooth(0.0, wait + over, t)
    seconds = samples((finish - begin) * stride) / R.RATE
    stride = seconds / (finish - begin)
    path = Path(lambda t: (speed * run(t), 0.0, 0.0))
    poses, contacts = travel(animal, performer, table, path, begin, stride, seconds, (not stopping, stopping), vigour,
                             look=lambda t: ((2 if stopping else -4) * bump(t, 0, seconds, 0.4, 0.5), 0.0))
    return poses, {"family": "stop" if stopping else "start", "loop": False, "seconds": seconds, "root": root_curve(path, seconds), "contacts": contact_facts(contacts, seconds),
                   "entry": [walk_clip(animal)] if stopping else ["Idle"], "exit": ["Idle"] if stopping else [walk_clip(animal)]}


def integral(u, falling=False):
    """How far a smooth start (speed 0 to 1 over a unit of time) has come at ``u``; ``falling``: a smooth stop, with ``u`` of it left."""
    done = u ** 3 - u ** 4 / 2
    return 0.5 - done if falling else done


def walk_clip(animal):
    return "Walk"


def turn_on_spot(animal, performer, way):
    """A quarter turn on the spot in small steps, ``way`` 1 to the left; begins and ends standing, so it chains."""
    walk = GAITS["gaits"][animal["walk"]]
    downs = {"HL": 0.5, "FL": 0.25, "HR": 0.0, "FR": 0.75} if way > 0 else {"HL": 0.0, "FL": 0.75, "HR": 0.5, "FR": 0.25}
    table = {**walk, "footfall": downs, "duty": {"F": 0.66, "H": 0.66}, "nod": [1.2, 2, 0.1], "bounce": walk["bounce"] * 0.5, "hips": 0.0, "shoulders": 0.0, "neck": 0}
    _, stride, _ = pace_of(animal, performer, animal["walk"], walk)
    begin, finish = 0.11, 2.78 + 0.22
    stride *= 0.9
    seconds = samples((finish - begin) * stride) / R.RATE
    stride = seconds / (finish - begin)
    # the hind feet hardly travel: the turn goes round a point between the hips and the middle
    about = performer.hips + 0.35 * (performer.shoulders - performer.hips)

    def at(t):
        h = way * math.radians(90) * smooth(0.02 * seconds, 0.93 * seconds, t)
        return about - about * math.cos(h), -about * math.sin(h), h
    path = Path(at)
    poses, contacts = travel(animal, performer, table, path, begin, stride, seconds, (True, True), lambda t: 0.8 * bump(t, 0, seconds, 0.2, 0.25),
                             look=lambda t: (0.0, way * 16 * bump(t, -0.01, seconds, 0.25, 0.5)), bend=lambda t: way * 9 * bump(t, 0, seconds, 0.3, 0.4))
    return poses, {"family": "turn", "loop": False, "seconds": seconds, "root": root_curve(path, seconds), "contacts": contact_facts(contacts, seconds), "entry": ["Idle"], "exit": ["Idle"], "turnDegrees": 90 * way}


# ---------------------------------------------------------------- standing

def standing(performer):
    return {leg: R.Foot() for leg in performer.legs}


def held(performer, seconds):
    """All feet down for the whole clip."""
    return {leg: [[0.0, round(seconds, 4)]] for leg in performer.legs}


def muzzle_height(performer, pose):
    return performer.chin(performer.trunk(pose)[0])


def reach_down(performer, pose, height, limit=150):
    """Bend ``pose``'s neck down until the muzzle is ``height`` metres above the ground; the head keeps the angle it was given.
    What the neck cannot reach, the shoulders give."""
    roll, _, yaw, *shares = pose.neck
    lo, hi = -40.0, float(limit)
    pose.neck = (roll, hi, yaw, *shares)
    if muzzle_height(performer, pose) > height:
        for _ in range(40):
            if muzzle_height(performer, pose) <= height or pose.spine[1] > 40:
                break
            pose.spine = (pose.spine[0], pose.spine[1] + 1.0, pose.spine[2])
        return pose
    for _ in range(22):
        mid = (lo + hi) / 2
        pose.neck = (roll, mid, yaw, *shares)
        lo, hi = (mid, hi) if muzzle_height(performer, pose) > height else (lo, mid)
    return pose


def breath(animal, t, seconds, rate=None):
    """The rib cage's slow swell: a whole number of breaths in the clip."""
    count = max(1, round(seconds * (rate or animal.get("breaths", 0.35))))
    return wave(t / seconds, count)


def tail_flick(animal, u, times=1, at=0.0):
    """A lazy swing of the tail that runs down it."""
    s = animal.get("swish", 14)
    return tuple((0.0, s * (0.5 + 0.35 * i) * wave(u, times, at - 0.1 * i)) for i in range(3))


def quiet(animal, performer, t, seconds):
    """What a standing animal always does: breathe, lean slowly from side to side, let the tail and ears move."""
    unit, u = performer.size, t / seconds
    air, lean = breath(animal, t, seconds), wave(u, 1)
    carriage = animal.get("carriage", {})
    ear = lambda at: 26 * bump(u, at, at + 0.35 / seconds, 0.3, 0.5) + 18 * bump(u, at + 0.45 / seconds, at + 0.8 / seconds, 0.3, 0.5)
    return dict(move=(0.0, 0.012 * unit * lean, 0.0025 * unit * air - 0.002 * unit * abs(lean)), body=(-0.8 * lean, 0.25 * air, 0.0), spine=(0.5 * lean, -0.7 * air, 0.0),
                neck=(0, carriage.get("neck", 0.0) + 1.2 * air, 2.0 * wave(u, 1, 0.2)), head=(1.0 * wave(u, 1, 0.35), carriage.get("head", 0.0) + 0.8 * air, 2.5 * wave(u, 1, 0.2)),
                tail=tail_flick(animal, u, 1), ears=((animal.get("ears_back", 0) + ear(0.22), 0.4 * ear(0.22)), (animal.get("ears_back", 0) + ear(0.6), 0.4 * ear(0.6))))


def still(animal, performer, seconds, change, family, loop=True, **facts):
    """A clip on four planted feet: ``change(t, pose arguments)`` edits the quiet stance."""
    poses = []
    for i in range(samples(seconds) + 1):
        t = i / R.RATE
        arguments = {**quiet(animal, performer, t, seconds), "feet": standing(performer)}
        made = change(t, arguments)
        poses.append(made if isinstance(made, R.Pose) else R.Pose(**arguments))
    contacts = {leg: runs([pose.feet[leg].planted for pose in poses]) for leg in performer.legs}
    return poses, {"family": family, "loop": loop, "seconds": seconds, "contacts": contacts, **facts}


def runs(flags):
    """Intervals (seconds) of consecutive true samples."""
    out, start = [], None
    for i, flag in enumerate([*flags, False]):
        if flag and start is None:
            start = i
        elif not flag and start is not None:
            if i - 1 > start:
                out.append([round(start / R.RATE, 4), round((i - 1) / R.RATE, 4)])
            start = None
    return out


def idle(animal, performer):
    return still(animal, performer, animal.get("idle", 6.0), lambda t, p: None, "idle")


def look_around(animal, performer):
    seconds = 6.0
    wide = animal.get("gaze", 48)

    def change(t, p):
        aside = keys(t, (0, 0), (0.9, wide), (2.3, wide * 0.92), (3.4, -wide * 0.85), (4.7, -wide), (seconds, 0))
        up = keys(t, (0, 0), (0.7, -9), (2.6, -6), (3.1, -11), (4.8, -5), (seconds, 0))
        roll, pitch, yaw = p["neck"]
        p["neck"] = (roll, pitch + up, yaw + 0.62 * aside)
        p["spine"] = (p["spine"][0], p["spine"][1], 0.06 * aside)
        p["head"] = (p["head"][0] - 0.05 * aside, p["head"][1] + 0.5 * up, p["head"][2] + aside)
        alert = bump(t, 0.2, seconds - 0.4, 0.15, 0.2)
        turn = 0.12 * aside
        p["ears"] = ((-8 * alert, turn), (-8 * alert, -turn))
    return still(animal, performer, seconds, change, "look")


def graze(animal, performer):
    """Head down at the grass: small bites, a step of the head to the next tuft, one forefoot ahead of the other."""
    seconds = 6.0
    unit = performer.size
    spec = animal.get("graze", {})
    ahead = spec.get("stagger", 0.16) * unit

    def change(t, p):
        u = t / seconds
        aside = keys(t, (0, 0), (0.8, 0), (1.5, 10), (3.0, 11), (3.8, -8), (5.2, -8), (seconds, 0))
        tear = max(0.0, wave(t, 1.0, -0.05)) ** 3 * bump(u, 0.0, 1.0, 0.03, 0.03)
        chew = 0.5 + 0.5 * wave(t, 2.0, 0.25)
        p["body"] = (p["body"][0], spec.get("lean", 3.0), 0.0)
        p["move"] = (0.03 * unit, p["move"][1], p["move"][2] - spec.get("sink", 0.02) * unit)
        p["feet"]["FL"].x, p["feet"]["FR"].x = ahead, -0.35 * ahead
        p["neck"] = (0, 0, 0.7 * aside, *spec.get("curve", (0.5, 0.85)))
        p["head"] = (3 * wave(t, 0.5), spec.get("head", 32) - 9 * tear, aside)
        p["follow"], p["jaw"] = 0.2, spec.get("chew", 7) * chew
        pose = R.Pose(**p)
        return reach_down(performer, pose, (spec.get("height", 0.03) + 0.035 * tear) * unit)
    return still(animal, performer, seconds, change, "eat")


# ---------------------------------------------------------------- layers

def ear_layer(animal, performer):
    """Ears only, to add over any clip: a fly lands, one ear flicks twice, then the other."""
    seconds = 2.0
    flick = lambda t, at: 34 * bump(t, at, at + 0.16, 0.4, 0.6) + 24 * bump(t, at + 0.2, at + 0.36, 0.4, 0.6)

    def change(t, p):
        back = animal.get("ears_back", 0)
        p["ears"] = ((back + flick(t, 0.2), 0.5 * flick(t, 0.2)), (back + flick(t, 1.0), 0.5 * flick(t, 1.0)))
        p.update(move=(0, 0, 0), body=(0, 0, 0), spine=(0, 0, 0), neck=(0, 0, 0), head=(0, 0, 0), tail=((0, 0),) * 3)
    return still(animal, performer, seconds, change, "layer", loop=False, layer="additive", joints=["EarL", "EarR"])


def tail_layer(animal, performer):
    """Tail only, to add over any clip: a swish to each side that runs down to the tip."""
    seconds = 2.4
    wide = 2.2 * animal.get("swish", 14)

    def change(t, p):
        go = lambda i: keys(t - 0.09 * i, (0, 0), (0.35, 1), (0.95, -1), (1.45, 0.45), (2.0, 0))
        p["tail"] = tuple((6 * abs(go(i)), wide * (0.55 + 0.25 * i) * go(i)) for i in range(3))
        p.update(move=(0, 0, 0), body=(0, 0, 0), spine=(0, 0, 0), neck=(0, 0, 0), head=(0, 0, 0), ears=(0, 0))
    return still(animal, performer, seconds, change, "layer", loop=False, layer="additive", joints=["Tail", "Tail2", "Tail3"])


# ---------------------------------------------------------------- birds

FOLDED = (0.0, 0.0, 0.0, 1.0)


def head_forward(performer, pose, ahead):
    """Bend ``pose``'s neck so that the head stands ``ahead`` metres before where it rests; the head keeps its own aim."""
    rest = performer.head["Head"].x
    roll, _, yaw, *shares = pose.neck
    lo, hi = -60.0, 85.0
    for _ in range(18):
        mid = (lo + hi) / 2
        pose.neck = (roll, mid, yaw, *shares)
        lo, hi = (mid, hi) if (performer.trunk(pose)[0]["Head"] @ performer.head["Head"]).x < rest + ahead else (lo, mid)
    return pose


def bird_travel(animal, performer, table, path, begin, stride, seconds, speed, stand=(False, False), vigour=lambda t: 1.0, bend=lambda t: 0.0):
    """The poses of a bird that walks or runs: like ``travel``, with a head that holds its place in the air while the body goes on
    under it and then darts ahead, once a step."""
    unit, heft = performer.size, animal["heft"]
    contacts = steps(performer, table, path, begin, stride, seconds, stand, {"L": -0.02 * unit, "R": -0.02 * unit})
    duty = table["duty"]["L"]
    wings = table.get("wings", FOLDED)
    poses = []
    for i in range(samples(seconds) + 1):
        t = i / R.RATE
        cycle, full = begin + t / stride, vigour(t)
        feet, load = {}, {}
        for leg in performer.legs:
            rest = performer.tail[f"Paw{leg}"]
            x, y, heading, height, pitch, stands, load[leg] = moving_foot(contacts[leg], t, path, table["lift"] * unit, table["curl"], table["roll"], unit)
            feet[leg] = R.Foot(x - rest.x, (y - rest.y) * R.side(leg), height, pitch, math.degrees(heading), planted=stands)
        lean = load["L"] - load["R"]
        up = -table["bounce"] * unit * (load["L"] + load["R"] - 4 * duty / math.pi) * full
        lead = (feet["R"].x - feet["L"].x) / unit
        carriage = animal.get("carriage", {})
        u = (2 * cycle + 0.1) % 1
        hold = 0.6
        dart = (0.5 - u / hold) if u < hold else -0.5 + smooth(hold, 1.0, u)
        reach = min(table["bob"] * unit * 2.2, abs(speed) * hold * stride / 2) * full * (1 if speed > 0 else -1)
        curve = bend(t)
        pose = R.Pose(
            move=(0.0, table["sway"] * unit * lean * full, up), body=(-table["roll_body"] * lean * full, animal.get("pitch", 0.0) * full + table["pitch"] * math.cos(4 * math.pi * cycle) * full + (table["neck"] * 0.35) * full, table["hips"] * lead * full + 0.4 * curve),
            neck=(0, carriage.get("neck", 0.0), curve), head=(0, carriage.get("head", 0.0), 1.4 * curve), follow=0.0,
            tail=((table["tail"][0] * full + 2.0 * math.cos(4 * math.pi * cycle), table["tail"][1] * lean * full),) * 3, feet=feet,
            wings=tuple(w * full + f * (1 - full) for w, f in zip(wings, FOLDED)), pivot=0.5)
        poses.append(head_forward(performer, pose, reach * dart + math.sin(math.radians(table["neck"])) * 0.5 * unit * full))
    return poses, contacts


def bird_steady(animal, performer, name):
    table = GAITS["birds"][name]
    speed, seconds, stride = pace_of(animal, performer, name, table)
    back = -1 if table.get("backwards") else 1
    poses, contacts = bird_travel(animal, performer, table, straight(back * speed), 0.0, seconds, seconds, back * speed)
    return poses, {"family": {"Walk": "walk", "Run": "run", "WalkBack": "walk-back"}[name], "loop": True, "seconds": seconds, "speed": round(back * speed, 4), "stride": round(stride, 4), "turnRate": 0.0,
                   "contacts": contact_facts(contacts, seconds), "gait": name, "duty": table["duty"],
                   "events": [{"name": "footfall", "foot": leg, "seconds": round(table["footfall"][leg] * seconds, 4)} for leg in performer.legs]}


def bird_turn(animal, performer, way):
    """A quarter turn on the spot in four small steps."""
    walk = GAITS["birds"]["Walk"]
    table = {**walk, "footfall": {"L": 0.0, "R": 0.5} if way > 0 else {"L": 0.5, "R": 0.0}, "duty": {"L": 0.68, "R": 0.68}, "hips": 0.0, "bob": 0.0, "lift": 0.12}
    _, stride, _ = pace_of(animal, performer, "Walk", walk)
    begin, finish = 0.13, 2.8
    seconds = samples((finish - begin) * stride) / R.RATE
    stride = seconds / (finish - begin)
    path = Path(lambda t: (0.0, 0.0, way * math.radians(90) * smooth(0.02 * seconds, 0.93 * seconds, t)))
    poses, contacts = bird_travel(animal, performer, table, path, begin, stride, seconds, 1e-6, (True, True), lambda t: 0.8 * bump(t, 0, seconds, 0.2, 0.25), lambda t: way * 14 * bump(t, -0.01, seconds, 0.25, 0.5))
    return poses, {"family": "turn", "loop": False, "seconds": seconds, "root": root_curve(path, seconds), "contacts": contact_facts(contacts, seconds), "entry": ["Idle"], "exit": ["Idle"], "turnDegrees": 90 * way}


def darting(t, *points):
    """A bird's head moves in jerks: holds each value and jumps to the next within a tenth of a second."""
    value = points[0][1]
    for at, target in points[1:]:
        value += (target - value) * smooth(at, at + 0.12, t)
    return value


def bird_quiet(animal, performer, t, seconds):
    unit, u = performer.size, t / seconds
    air, lean = breath(animal, t, seconds, 0.6), wave(u, 1)
    carriage = animal.get("carriage", {})
    return dict(move=(0.0, 0.02 * unit * lean, 0.003 * unit * air), body=(-1.0 * lean, 0.6 * air, 0.0), neck=(0, carriage.get("neck", 0.0), 0.0), head=(0, carriage.get("head", 0.0), 0.0), follow=0.0,
                tail=((1.5 * air, 0.0),) * 3, wings=(0.0, 0.0, 0.0, 1.0 - 0.012 * (1 + air)))


def bird_still(animal, performer, seconds, change, family, loop=True, **facts):
    poses = []
    for i in range(samples(seconds) + 1):
        t = i / R.RATE
        arguments = {**bird_quiet(animal, performer, t, seconds), "feet": standing(performer)}
        made = change(t, arguments)
        poses.append(made if isinstance(made, R.Pose) else R.Pose(**arguments))
    contacts = {leg: runs([pose.feet[leg].planted for pose in poses]) for leg in performer.legs}
    return poses, {"family": family, "loop": loop, "seconds": seconds, "contacts": contacts, **facts}


def bird_idle(animal, performer):
    """Standing, with the small jerks of the head a bird never stops making."""
    seconds = 5.0

    def change(t, p):
        yaw = darting(t, (0, 0), (0.7, 18), (1.5, -6), (2.6, -22), (3.3, -14), (4.4, 0))
        tilt = darting(t, (0, 0), (1.5, 9), (2.6, 0), (3.3, -8), (4.4, 0))
        p["neck"] = (0, p["neck"][1] + darting(t, (0, 0), (0.7, 3), (2.6, -3), (4.4, 0)), 0.4 * yaw)
        p["head"] = (tilt, p["head"][1], yaw)
    return bird_still(animal, performer, seconds, change, "idle")


def bird_look(animal, performer):
    """Alert: the neck stretched, one eye and then the other on what moved."""
    seconds = 5.0

    def change(t, p):
        up = bump(t, 0.1, seconds - 0.15, 0.06, 0.08)
        yaw = darting(t, (0, 0), (0.4, 55), (1.6, 70), (2.4, -40), (3.0, -68), (4.3, 0))
        p["move"] = (p["move"][0], p["move"][1], p["move"][2] + 0.035 * performer.size * up)
        p["neck"] = (0, p["neck"][1] - 12 * up, 0.35 * yaw)
        p["head"] = (darting(t, (0, 0), (1.6, -12), (2.4, 0), (3.0, 12), (4.3, 0)), p["head"][1], yaw)
        p["tail"] = ((6 * up, 0),) * 3
    return bird_still(animal, performer, seconds, change, "look")


def peck(animal, performer):
    """Head down at the ground: a quick peck, a look, two more."""
    seconds = 4.0
    unit = performer.size
    spec = animal.get("peck", {})

    def change(t, p):
        hits = max(bump(t, a, a + 0.26, 0.45, 0.55) for a in (0.45, 0.95, 2.1, 2.45, 2.8))
        low = bump(t, -1.0, 9.0) * (0.72 + 0.28 * hits)
        side = darting(t, (0, 0), (1.35, 14), (1.95, -8), (3.2, 0))
        p["body"] = (0, spec.get("lean", 26) + 5 * hits, 0.3 * side)
        p["move"] = (-0.04 * unit, 0, -0.05 * unit)
        p["head"] = (0, spec.get("head", 48) + 14 * hits, side)
        p["neck"] = (0, 0, 0.6 * side)
        p["tail"] = ((16 + 4 * hits, 0),) * 3
        p["jaw"] = 9 * max(bump(t, a + 0.02, a + 0.2, 0.3, 0.4) for a in (0.45, 0.95, 2.1, 2.45, 2.8))
        pose = R.Pose(**p)
        return reach_down(performer, pose, (0.015 + spec.get("rise", 0.22) * (1 - hits)) * unit, 175)
    return bird_still(animal, performer, seconds, change, "eat", events=[{"name": "peck", "seconds": round(a + 0.12, 4)} for a in (0.45, 0.95, 2.1, 2.45, 2.8)])


def bird_plan(animal, performer):
    plan = {
        "Idle": bird_idle, "LookAround": bird_look,
        "Walk": lambda a, p: bird_steady(a, p, "Walk"), "Run": lambda a, p: bird_steady(a, p, "Run"), "WalkBack": lambda a, p: bird_steady(a, p, "WalkBack"),
        "TurnLeft": lambda a, p: bird_turn(a, p, 1), "TurnRight": lambda a, p: bird_turn(a, p, -1), "Eat": peck,
    }
    if B:
        plan.update(B.bird(animal, performer))
    return plan


# ---------------------------------------------------------------- the plans

def quadruped_plan(animal, performer):
    gallop = "GallopRotary" if animal.get("rotary") else "Gallop"
    plan = {
        "Idle": idle, "LookAround": look_around,
        "Walk": lambda a, p: steady(a, p, a["walk"]),
        "Trot": lambda a, p: steady(a, p, a.get("trot", "Trot")),
        "Canter": lambda a, p: steady(a, p, "Canter"),
        "Gallop": lambda a, p: steady(a, p, gallop),
        "WalkBack": lambda a, p: steady(a, p, "WalkBack"),
        "WalkLeft": lambda a, p: steady(a, p, a["walk"], 0.28),
        "WalkRight": lambda a, p: steady(a, p, a["walk"], -0.28),
        "WalkStart": lambda a, p: start_stop(a, p, False),
        "WalkStop": lambda a, p: start_stop(a, p, True),
        "TurnLeft": lambda a, p: turn_on_spot(a, p, 1),
        "TurnRight": lambda a, p: turn_on_spot(a, p, -1),
        "Eat": graze,
        "EarFlick": ear_layer, "TailSwish": tail_layer,
    }
    if B:
        plan.update(B.quadruped(animal, performer))
    return plan


def perform(animal, performer, only=None):
    plan = bird_plan(animal, performer) if performer.bird else quadruped_plan(animal, performer)
    for name, make in plan.items():
        if not only or name in only:
            yield (name, *make(animal, performer))
