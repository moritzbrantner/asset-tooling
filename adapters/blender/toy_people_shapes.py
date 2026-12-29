"""How the toy people's parts are laid (docs/toy-people.md): rings of points along the bones, skinned as they are made.

A recipe declares this file as the Python input ``shapes``. Everything here is in the glTF frame, metres, +Y up, facing +Z, the
figure's left at +X. A ``Rig`` holds where the joints rest, a ``Build`` how thick the body is round them, a ``Part`` the points,
faces, texture places, colour slots and weights of one garment, head or tool. ``Part.level`` is the level of detail: a coarser one takes
fewer sides per ring and leaves out the rings marked for it, so every level is laid as cleanly as the first.
"""
import math

# Every colour a consumer may change. A face's slot is an index into this list; slot 0 keeps the colour it was made with.
SLOTS = ("fixed", "skin", "hands", "hair", "top", "trim", "bottom", "shoes", "over", "overtrim", "hat", "hatband", "bag")
# The atlas: eight columns, four rows of square cells, from the top left.
CELLS = (
    "face.smile", "face.grin", "face.calm", "face.old", "face.freckles", "face.stubble", "face.gruff", "face.laugh",
    "plain", "shade", "plaid", "stripes", "dots", "denim", "knit", "hair",
    "shirt", "keeper", "hivis", "bib", "jacket", "tunic", "apron", "mid",
    "leather", "wood", "straw", "metal", "shoe", "fur", "floral", "paw",
)
COLUMNS, ROWS = 8, 4
MARGIN = 0.03  # of a cell, so mip levels do not bleed

# Where the joints rest: the left side and the middle; the right side mirrors it. Names and axes are the shared humanoid's.
SKELETONS = {
    "adult": {
        "pelvis": (0, .640, -.010), "spine_01": (0, .710, 0), "spine_02": (0, .790, .004), "spine_03": (0, .880, 0), "neck_01": (0, 1.045, -.012), "Head": (0, 1.095, -.004), "eyes": (0, 1.300, .200),
        "clavicle_l": (.030, 1.015, .008), "upperarm_l": (.150, .985, -.012), "lowerarm_l": (.350, .985, -.016), "hand_l": (.538, .985, -.012),
        "middle_01_l": (.618, .982, -.008), "middle_02_l": (.660, .980, -.008), "thumb_01_l": (.562, .974, .022), "thumb_02_l": (.592, .956, .044),
        "thigh_l": (.080, .620, -.008), "calf_l": (.080, .345, -.008), "foot_l": (.080, .072, -.026), "ball_l": (.080, .020, .062),
    },
    "broad": {
        "pelvis": (0, .640, -.010), "spine_01": (0, .710, 0), "spine_02": (0, .790, .004), "spine_03": (0, .880, 0), "neck_01": (0, 1.060, -.012), "Head": (0, 1.110, -.004), "eyes": (0, 1.315, .200),
        "clavicle_l": (.040, 1.025, .008), "upperarm_l": (.192, .992, -.012), "lowerarm_l": (.398, .992, -.016), "hand_l": (.590, .992, -.012),
        "middle_01_l": (.674, .989, -.008), "middle_02_l": (.718, .987, -.008), "thumb_01_l": (.616, .980, .024), "thumb_02_l": (.648, .961, .047),
        "thigh_l": (.094, .620, -.008), "calf_l": (.094, .345, -.008), "foot_l": (.094, .072, -.026), "ball_l": (.094, .020, .062),
    },
    "child": {
        "pelvis": (0, .372, -.006), "spine_01": (0, .415, 0), "spine_02": (0, .462, .003), "spine_03": (0, .518, 0), "neck_01": (0, .622, -.008), "Head": (0, .650, -.002), "eyes": (0, .826, .176),
        "clavicle_l": (.020, .602, .005), "upperarm_l": (.098, .584, -.008), "lowerarm_l": (.226, .584, -.010), "hand_l": (.344, .584, -.008),
        "middle_01_l": (.400, .582, -.005), "middle_02_l": (.428, .581, -.005), "thumb_01_l": (.361, .577, .016), "thumb_02_l": (.382, .565, .031),
        "thigh_l": (.054, .360, -.005), "calf_l": (.054, .205, -.005), "foot_l": (.054, .052, -.018), "ball_l": (.054, .016, .042),
    },
}
PARENTS = {
    "root": None, "pelvis": "root", "spine_01": "pelvis", "spine_02": "spine_01", "spine_03": "spine_02", "neck_01": "spine_03", "Head": "neck_01", "eyes": "Head",
    **{f"{a}_{s}": b if b in ("pelvis", "spine_03") else f"{b}_{s}" for s in "lr" for a, b in (
        ("clavicle", "spine_03"), ("upperarm", "clavicle"), ("lowerarm", "upperarm"), ("hand", "lowerarm"), ("middle_01", "hand"), ("middle_02", "middle_01"), ("thumb_01", "hand"), ("thumb_02", "thumb_01"),
        ("thigh", "pelvis"), ("calf", "thigh"), ("foot", "calf"), ("ball", "foot"))},
}

# Rows of the trunk from the hips up: (share of the way from the hip joints to the shoulders, half width, half depth, how far forward).
MAN = ((-.05, .140, .108, .000), (.22, .138, .110, .006), (.50, .144, .112, .006), (.78, .154, .110, .000), (1.01, .142, .094, -.008), (1.12, .106, .080, -.010), (1.18, .064, .062, -.010))
WOMAN = ((-.05, .143, .110, .000), (.22, .126, .102, .004), (.45, .120, .097, .004), (.76, .137, .107, .006), (1.01, .128, .089, -.006), (1.12, .096, .076, -.010), (1.18, .058, .058, -.010))
SLIM = ((-.05, .118, .094, .000), (.22, .114, .092, .003), (.50, .118, .093, .003), (.78, .131, .096, .000), (1.01, .126, .084, -.008), (1.12, .094, .074, -.010), (1.18, .058, .058, -.010))
BROAD = ((-.05, .168, .136, .006), (.22, .180, .156, .022), (.48, .184, .160, .024), (.78, .188, .140, .008), (1.01, .176, .112, -.006), (1.12, .130, .092, -.010), (1.18, .074, .070, -.010))
ELDER = ((-.05, .138, .114, .006), (.22, .143, .128, .018), (.48, .142, .126, .014), (.78, .140, .110, -.002), (1.00, .128, .092, -.014), (1.12, .098, .080, -.014), (1.18, .060, .060, -.012))
CHILD = ((-.05, .096, .080, .000), (.22, .097, .083, .005), (.50, .097, .082, .005), (.78, .099, .077, .000), (1.01, .092, .067, -.004), (1.12, .070, .057, -.006), (1.18, .046, .046, -.006))
BUILDS = {
    # skeleton, trunk, arm, leg and hand thickness, size of the head
    "woman": {"skeleton": "adult", "trunk": WOMAN, "arm": .041, "leg": .066, "hand": .94, "head": .98},
    "man": {"skeleton": "adult", "trunk": MAN, "arm": .046, "leg": .067, "hand": 1.0, "head": 1.0},
    "slim": {"skeleton": "adult", "trunk": SLIM, "arm": .038, "leg": .057, "hand": .96, "head": .98},
    "elder": {"skeleton": "adult", "trunk": ELDER, "arm": .041, "leg": .061, "hand": .98, "head": 1.0},
    "broad": {"skeleton": "broad", "trunk": BROAD, "arm": .056, "leg": .080, "hand": 1.10, "head": 1.03},
    "child": {"skeleton": "child", "trunk": CHILD, "arm": .031, "leg": .045, "hand": .68, "head": .88},
}


def add(a, b): return (a[0] + b[0], a[1] + b[1], a[2] + b[2])
def sub(a, b): return (a[0] - b[0], a[1] - b[1], a[2] - b[2])
def mul(a, k): return (a[0] * k, a[1] * k, a[2] * k)
def cross(a, b): return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
def dot(a, b): return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
def unit(a):
    n = math.sqrt(dot(a, a)) or 1
    return mul(a, 1 / n)
def mix(a, b, f): return a + (b - a) * f


def table(rows, x):
    """The value at ``x`` of the straight lines through ``rows`` of (x, value)."""
    if x <= rows[0][0]:
        return rows[0][1]
    for (a, u), (b, v) in zip(rows, rows[1:]):
        if x <= b:
            return mix(u, v, (x - a) / (b - a))
    return rows[-1][1]


def smooth(a, b, x):
    f = min(1, max(0, (x - a) / (b - a)))
    return f * f * (3 - 2 * f)


class Rig:
    """The joints of a skeleton at rest and how the skin between them follows."""

    def __init__(self, name):
        self.name, self.at = name, {"root": (0, 0, 0)}
        for joint, p in SKELETONS[name].items():
            self.at[joint] = p
            if joint.endswith("_l"):
                self.at[f"{joint[:-2]}_r"] = (-p[0], p[1], p[2])
        self.size = self.at["thigh_l"][1] / .620

    def trunk(self, p):
        """Weights of a point of the trunk."""
        y, k = p[1], self.size
        rows = [("pelvis", self.at["pelvis"][1]), ("spine_01", self.at["spine_01"][1] + .02 * k), ("spine_02", self.at["spine_02"][1] + .03 * k), ("spine_03", self.at["spine_03"][1] + .02 * k)]
        out = {}
        if y <= rows[0][1]:
            out = {"pelvis": 1}
        elif y >= rows[-1][1]:
            out = {"spine_03": 1}
        else:
            for (a, u), (b, v) in zip(rows, rows[1:]):
                if u <= y <= v:
                    f = (y - u) / (v - u)
                    out = {a: 1 - f, b: f}
        shoulder = self.at["upperarm_l"]
        reach = smooth(.45, 1.0, abs(p[0]) / shoulder[0]) * smooth(shoulder[1] - .10 * k, shoulder[1] + .02 * k, y) * .55
        if reach > .02:
            out = {j: w * (1 - reach) for j, w in out.items()}
            out[f"clavicle_{'l' if p[0] > 0 else 'r'}"] = reach
        return out

    def arm(self, x):
        """Weights of a point of the left arm, ``x`` out from the middle."""
        k, elbow, wrist = self.size, self.at["lowerarm_l"][0], self.at["hand_l"][0]
        bend, turn = smooth(elbow - .034 * k, elbow + .034 * k, x), smooth(wrist - .022 * k, wrist + .014 * k, x)
        return {"upperarm_l": 1 - bend, "lowerarm_l": bend * (1 - turn), "hand_l": bend * turn}

    def leg(self, y):
        k, knee, ankle = self.size, self.at["calf_l"][1], self.at["foot_l"][1]
        bend, turn = 1 - smooth(knee - .044 * k, knee + .044 * k, y), 1 - smooth(ankle - .012 * k, ankle + .040 * k, y)
        return {"thigh_l": 1 - bend, "calf_l": bend * (1 - turn), "foot_l": bend * turn}

    def skirt(self, p):
        """A skirt hangs from the hips and follows both thighs, each on its own side."""
        hip, k = self.at["thigh_l"], self.size
        follow = 1 - smooth(hip[1] - .30 * k, hip[1] + .04 * k, p[1])
        left = min(1, max(0, .5 + .5 * p[0] / (hip[0] * .7)))
        low = 1 - smooth(.10 * k, .34 * k, p[1])
        out = {"pelvis": 1 - follow}
        for s, share in (("l", left), ("r", 1 - left)):
            out[f"thigh_{s}"], out[f"calf_{s}"] = follow * share * (1 - .45 * low), follow * share * .45 * low
        return out


class Ring:
    """One row of points round ``at``: ``wide`` along the ring's right, ``deep`` along its front; ``square`` above 2 makes it boxier."""

    def __init__(self, at, wide, deep=None, weights=None, slot="skin", cell="plain", t=None, square=2.0, crease=False, keep=0, front=(0, 0, 1), along=(0, 1, 0), shape=None):
        self.at, self.wide, self.deep, self.weights, self.slot, self.cell, self.t = at, wide, wide if deep is None else deep, weights, slot, cell, t
        self.square, self.crease, self.keep, self.front, self.along, self.shape = square, crease, keep, front, along, shape

    def point(self, angle):
        s, c = math.sin(angle), math.cos(angle)
        e = 2 / self.square
        a, b = math.copysign(abs(s) ** e, s), math.copysign(abs(c) ** e, c)
        w = unit(self.along)
        v = unit(sub(self.front, mul(w, dot(self.front, w))))
        u = cross(w, v)
        p = add(self.at, add(mul(u, a * self.wide), mul(v, b * self.deep)))
        return self.shape(angle, p) if self.shape else p


class Part:
    def __init__(self, name, rig, build=None, level=0):
        self.name, self.rig, self.build, self.level = name, rig, build, level
        self.points, self.weights, self.faces, self.uvs, self.slots, self.colours, self.sharp = [], [], [], [], [], [], set()

    # -- laying ------------------------------------------------------------------------------------------------------------

    def sides(self, count, least=4):
        """How many sides a ring of ``count`` has on this level; always even, so one point is in the middle of the front."""
        return count if not self.level else max(least, 2 * round(count * (.62 if self.level == 1 else .40) / 2))

    def add(self, p, weights):
        self.points.append(p)
        self.weights.append(weights if isinstance(weights, dict) else weights(p))
        return len(self.points) - 1

    def face(self, corners, places, slot, cell):
        """``places`` are (s, t) inside ``cell``; ``slot`` is a slot's name or a fixed colour, #rrggbb."""
        kept = [(c, uv) for k, (c, uv) in enumerate(zip(corners, places)) if c not in corners[:k]]
        if len(kept) < 3:
            return
        self.faces.append(tuple(c for c, _ in kept))
        self.uvs.append(tuple(place(cell, *uv) for _, uv in kept))
        fixed = slot.startswith("#")
        self.slots.append(0 if fixed else SLOTS.index(slot))
        self.colours.append(slot if fixed else "#ffffff")

    def tube(self, rings, sides=8, start=None, end=None, least=4, turn=0.0, only=None):
        """Skin between ``rings``. ``start`` and ``end`` close it with a point. A band takes the slot and cell of its lower ring.
        ``only(angle)`` leaves columns out."""
        if self.level:
            # The second level drops the rings marked 1; the third keeps the ends, the changes of colour and the rings marked -1.
            rings = [ring for i, ring in enumerate(rings) if i and ring.slot != rings[i - 1].slot or ring.keep < 1 and (self.level == 1 or ring.keep < 0 or i in (0, len(rings) - 1))]
        n = self.sides(sides, least)
        angles = [-math.pi + math.tau * i / n + turn for i in range(n)]
        rows = [[self.add(ring.point(a), ring.weights) for a in angles] for ring in rings]
        run = [0.0]
        for a, b in zip(rings, rings[1:]):
            run.append(run[-1] + math.dist(a.at, b.at) + abs(a.wide - b.wide))
        t = [ring.t if ring.t is not None else r / (run[-1] or 1) for ring, r in zip(rings, run)]
        wanted = lambda i: only is None or only((angles[i] + angles[(i + 1) % n] + (math.tau if i == n - 1 else 0)) / 2)
        for r in range(len(rings) - 1):
            low = rings[r]
            for i in range(n):
                if not wanted(i):
                    continue
                j = (i + 1) % n
                self.face((rows[r][i], rows[r][j], rows[r + 1][j], rows[r + 1][i]), ((i / n, t[r]), ((i + 1) / n, t[r]), ((i + 1) / n, t[r + 1]), (i / n, t[r + 1])), low.slot, low.cell)
        for ring, row in zip(rings, rows):
            if ring.crease:
                self.sharp.update(frozenset((row[i], row[(i + 1) % n])) for i in range(n))
        for tip, ring, row, at in ((start, rings[0], rows[0], t[0]), (end, rings[-1], rows[-1], t[-1])):
            if tip is None:
                continue
            top = self.add(tip, ring.weights)
            for i in range(n):
                j = (i + 1) % n
                corners = (top, row[j], row[i]) if tip is start else (row[i], row[j], top)
                places = ((.5, at), ((i + 1) / n, at), (i / n, at)) if tip is start else ((i / n, at), ((i + 1) / n, at), (.5, at))
                self.face(corners, places, ring.slot, ring.cell)
        return rows

    def dome(self, at, normal, up, wide, high, out, weights, slot, sides=8, rings=((1, 0), (.72, .72)), least=4, cell="plain"):
        """A low button on a surface: an eye, a nose, an ear."""
        w = unit(normal)
        self.tube([Ring(add(at, mul(w, out * h)), wide * r, high * r, weights, slot, cell, along=w, front=up) for r, h in rings], sides, end=add(at, mul(w, out)), least=least)

    def slab(self, corners, thick, weights, slot, cell="plain"):
        """A flat piece with a front and four edges: ``corners`` counter-clockwise seen from the front, the back left open."""
        normal = unit(cross(sub(corners[1], corners[0]), sub(corners[2], corners[0])))
        front = [self.add(add(c, mul(normal, thick)), weights) for c in corners]
        back = [self.add(c, weights) for c in corners]
        n = len(corners)
        square = ((0, 0), (1, 0), (1, 1), (0, 1))
        self.face(tuple(front), square[:n] if n <= 4 else tuple((.5 + .5 * math.cos(math.tau * i / n), .5 + .5 * math.sin(math.tau * i / n)) for i in range(n)), slot, cell)
        for i in range(n):
            j = (i + 1) % n
            self.face((back[i], back[j], front[j], front[i]), ((0, 0), (1, 0), (1, .1), (0, .1)), slot, cell)
            self.sharp.add(frozenset((front[i], front[j])))
            self.sharp.add(frozenset((front[i], back[i])))

    def box(self, centre, size, weights, slot, cell="plain", taper=1.0):
        """A box, ``taper`` as wide at the top."""
        x, y, z = (s / 2 for s in size)
        low, high = [(-x, -y, z), (x, -y, z), (x, -y, -z), (-x, -y, -z)], [(-x * taper, y, z * taper), (x * taper, y, z * taper), (x * taper, y, -z * taper), (-x * taper, y, -z * taper)]
        a, b = [[self.add(add(centre, c), weights) for c in row] for row in (low, high)]
        square = ((0, 0), (1, 0), (1, 1), (0, 1))
        for i in range(4):
            j = (i + 1) % 4
            self.face((a[i], a[j], b[j], b[i]), square, slot, cell)
        self.face(tuple(b), square, slot, cell)
        self.face(tuple(reversed(a)), square, slot, cell)
        for row in (a, b):
            for i in range(4):
                self.sharp.add(frozenset((row[i], row[(i + 1) % 4])))
        for i in range(4):
            self.sharp.add(frozenset((a[i], b[i])))

    def path(self, points, thick, weights, slot, cell="plain", sides=6, front=(0, 0, 1), closed=True, tips=(0, 0)):
        """A round bar along ``points``; ``thick`` is one radius or one per point."""
        radius = thick if isinstance(thick, (list, tuple)) else [thick] * len(points)
        rings = []
        for i, p in enumerate(points):
            along = sub(points[min(i + 1, len(points) - 1)], points[max(i - 1, 0)])
            rings.append(Ring(p, radius[i], radius[i], weights, slot, cell, along=along, front=front, crease=closed and i in (0, len(points) - 1) and not any(tips)))
        first, last = unit(sub(points[0], points[1])), unit(sub(points[-1], points[-2]))
        self.tube(rings, sides, start=add(points[0], mul(first, tips[0])) if closed else None, end=add(points[-1], mul(last, tips[1])) if closed else None, least=3 if sides < 6 else 4)

    # -- whole parts -------------------------------------------------------------------------------------------------------

    def mirrored(self):
        """This part and its mirror image on the right side, in one."""
        base, swap = len(self.points), lambda j: f"{j[:-2]}_r" if j.endswith("_l") else f"{j[:-2]}_l" if j.endswith("_r") else j
        self.points += [(-x, y, z) for x, y, z in self.points[:base]]
        self.weights += [{swap(j): w for j, w in weights.items()} for weights in self.weights[:base]]
        for k in range(len(self.faces)):
            self.faces.append(tuple(i + base for i in reversed(self.faces[k])))
            self.uvs.append(tuple(reversed(self.uvs[k])))
            self.slots.append(self.slots[k])
            self.colours.append(self.colours[k])
        self.sharp |= {frozenset(i + base for i in edge) for edge in self.sharp}
        return self

    def merge(self, other):
        base = len(self.points)
        self.points += other.points
        self.weights += other.weights
        self.faces += [tuple(i + base for i in f) for f in other.faces]
        self.uvs, self.slots, self.colours = self.uvs + other.uvs, self.slots + other.slots, self.colours + other.colours
        self.sharp |= {frozenset(i + base for i in edge) for edge in other.sharp}
        return self

    def triangles(self):
        return sum(len(f) - 2 for f in self.faces)


def place(cell, s, t):
    """A place of the atlas, in glTF's texture frame (v down)."""
    k = CELLS.index(cell)
    s, t = (MARGIN + (1 - 2 * MARGIN) * min(1, max(0, v)) for v in (s, t))
    return ((k % COLUMNS + s) / COLUMNS, (k // COLUMNS + 1 - t) / ROWS)


class Skull:
    """The big round head: a surface a hair, a hat or a pair of glasses can be laid on, by azimuth (0 ahead, positive to the left)
    and elevation, in degrees, and a distance off the skin."""

    def __init__(self, rig, size):
        self.size = size
        joint = rig.at["Head"]
        self.middle = (0, joint[1] + .232 * size, joint[2] + .006 * size)
        self.half = (.232 * size, .236 * size, .218 * size)
        self.weights = {"Head": 1}

    def at(self, azimuth, elevation, off=0.0):
        a, e = math.radians(azimuth), math.radians(elevation)
        d = (math.cos(e) * math.sin(a), math.sin(e), math.cos(e) * math.cos(a))
        r = sum(abs(v / h) ** 2.45 for v, h in zip(d, self.half)) ** (-1 / 2.45)
        p = [v * r for v in d]
        low = p[1] / self.half[1]
        # Full cheeks and a small chin.
        wide = 1 + .050 * math.exp(-((low + .34) / .30) ** 2) - .10 * smooth(.55, 1.0, -low)
        p[0] *= wide
        p[2] *= 1 + .02 * math.exp(-((low + .40) / .30) ** 2) * (p[2] > 0)
        return add(add(self.middle, tuple(p)), mul(d, off * self.size))

    def normal(self, azimuth, elevation):
        a, b = sub(self.at(azimuth + 2, elevation), self.at(azimuth - 2, elevation)), sub(self.at(azimuth, elevation + 2), self.at(azimuth, elevation - 2))
        return unit(cross(a, b))

    def toward(self, x, y):
        """Azimuth and elevation of the place on the face ``x`` beside and ``y`` above the head's middle (of a head of size 1)."""
        azimuth = elevation = 0.0
        for _ in range(40):
            p = sub(self.at(azimuth, elevation), self.middle)
            azimuth += (x * self.size - p[0]) * 160
            elevation += (y * self.size - p[1]) * 160
        return azimuth, elevation

    def shell(self, part, rows, sides, slot, cell="hair", inside=True, only=None, least=6):
        """A cap over the skull. ``rows`` run from the crown (or the first row) down: each a function of the azimuth giving
        (elevation, distance off the skin) or a point. ``inside`` turns the last row in to the skin."""
        n = part.sides(sides, least)
        azimuths = [-180 + 360 * i / n for i in range(n)]
        # Fewer sides cut the corners of the round head: a coarser cap lies a little further out.
        extra = (0, .005, .014)[part.level]
        spot = lambda row, a: row(a) if len(row(a)) == 3 else self.at(a, row(a)[0], row(a)[1] + (extra if row(a)[1] > .005 else 0))
        made = []
        for k, row in enumerate(rows):
            if k == 0 and row(0)[0] >= 89 and len(row(0)) == 2:
                top = part.add(self.at(0, 90, row(0)[1]), self.weights)
                made.append([top] * n)
            else:
                made.append([part.add(spot(row, a), self.weights) for a in azimuths])
        if inside:
            last = rows[-1]
            def tucked(a):
                value = last(a)
                return self.at(a, value[0] + 2, -.012) if len(value) == 2 else add(value, mul(unit(sub(self.middle, value)), .02 * self.size))
            made.append([part.add(tucked(a), self.weights) for a in azimuths])
        count = len(made) - 1
        for r in range(count):
            for i in range(n):
                j = (i + 1) % n
                if only is not None and not only(azimuths[i] + 180 / n):
                    continue
                part.face((made[r + 1][i], made[r + 1][j], made[r][j], made[r][i]), ((i / n, 1 - (r + 1) / count), ((i + 1) / n, 1 - (r + 1) / count), ((i + 1) / n, 1 - r / count), (i / n, 1 - r / count)), slot, cell)
        if inside:
            part.sharp.update(frozenset((made[-2][i], made[-2][(i + 1) % n])) for i in range(n))
        return made
