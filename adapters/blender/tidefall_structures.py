"""Tidefall's towers and cores (docs/tidefall-kit.md), two buildings for each of the two teams.

A building is a few dozen blocks, each on a joint of its own. Three movements belong to it: ``idle`` (what floats, turns and
burns), ``wound`` (some blocks break off when it is half destroyed) and ``collapse`` (all of it comes down, from where
``wound`` left it). The falls are Blender's rigid bodies, recorded onto the joints.

``arguments`` are the schema version, ``building`` (``tower``, ``core``) and ``team`` (``tide``, ``ember``). The output has the nodes
``body`` and ``glow`` on one skeleton.
"""
import math

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

RECIPE = "tidefall-structures-v1"
S = {}
X, Y, Z = np.eye(3)
TEAMS, BUILDINGS = ("tide", "ember"), ("tower", "core")
FPS = 30


def use(shapes):
    S.update(shapes)
    globals().update({name: shapes[name] for name in ("Shape", "v", "unit", "turn", "smooth", "to_blender")})


def polar(angle, r, y=0.0):
    """Degrees about Y from the front (+Z) towards the left (+X)."""
    t = math.radians(angle)
    return v(math.sin(t) * r, y, math.cos(t) * r)


PAINTS = {
    "tide": {
        "stone": (0xd9d3c2, "stone"), "stone2": (0xb4bcc4, "stone"), "base": (0x8d9cab, "stone"), "inside": (0x6f7a88, "stone"), "roof": (0x2f7fd0, "leaf", dict(edge=.4)), "deep": (0x1d4f94, "leaf", dict(edge=.4)),
        "trim": (0x35d8d0, "metal", dict(sheen=.14)), "gold": (0xf0bd55, "metal"), "cloth": (0x2f8fe0, "cloth"), "mark": (0xc8fff6, "flat"), "pearl": (0xf6ead8, "skin"), "shell": (0xf2cdb8, "leaf", dict(edge=.5)), "shell2": (0xfaf0e0, "leaf", dict(edge=.5)),
    },
    "ember": {
        "stone": (0x6a5560, "stone"), "stone2": (0x574650, "stone"), "base": (0x54464e, "stone"), "inside": (0x3a2a30, "stone"), "roof": (0xc93a2c, "leaf", dict(edge=.4)), "deep": (0x8f2430, "leaf", dict(edge=.4)),
        "trim": (0xffa53a, "metal", dict(sheen=.14)), "gold": (0xd9803a, "metal"), "cloth": (0xd63a2c, "cloth"), "mark": (0xffe0a0, "flat"), "iron": (0x4a4048, "metal"),
    },
}
GLOW = {"tide": 0x4fe9ff, "ember": 0xff7a1f}


class Blocks:
    """The building's pieces: each block's own shape by the name of its joint."""

    def __init__(self):
        self.body, self.glow, self.detail, self.centre, self.order = {}, {}, Shape(), {}, []

    def block(self, name, centre):
        if name not in self.body:
            self.body[name], self.glow[name] = Shape(), Shape()
            self.centre[name] = np.asarray(centre, float)
            self.order.append(name)
        return self.body[name]

    def wedge(self, name, a0, a1, y0, y1, outer0, outer1, inner, paint, top=None, steps=3, skew=0.0):
        """A block of a round wall between two angles, closed on all sides."""
        s = self.block(name, polar((a0 + a1) / 2, (outer0 + inner) / 2, (y0 + y1) / 2))
        rings = []
        for y, r in ((y0, outer0), (y1, outer1)):
            shift = skew if y == y1 else 0.0
            arc = [polar(a0 + (a1 - a0) * i / steps + shift * 0, r, y) for i in range(steps + 1)]
            back = [polar(a0 + (a1 - a0) * i / steps, inner, y) for i in range(steps + 1)]
            rings.append(([s.vertex(p, name) for p in arc], [s.vertex(p, name) for p in back]))
        (o0, i0), (o1, i1) = rings
        for k in range(steps):
            s.face((o0[k], o0[k + 1], o1[k + 1], o1[k]), paint)
            s.face((i0[k + 1], i0[k], i1[k], i1[k + 1]), "inside")
            s.face((o1[k], o1[k + 1], i1[k + 1], i1[k]), top or paint, False)
            s.face((o0[k + 1], o0[k], i0[k], i0[k + 1]), "inside", False)
        s.face((o0[0], o1[0], i1[0], i0[0]), "inside", False)
        s.face((o0[-1], i0[-1], i1[-1], o1[-1]), "inside", False)
        return s

    def courses(self, name, a0, a1, y0, y1, r0, r1, rows, paint="stone2", steps=3):
        """Some stones of the wall in another colour, standing out a little: seen, not shipped."""
        facets = steps or 3
        for row in range(rows):
            y = y0 + (y1 - y0) * (row + .5) / rows
            r = r0 + (r1 - r0) * (row + .5) / rows
            wide = 2 * r * math.sin(math.radians((a1 - a0) / facets / 2))
            for k in range(facets):
                a = a0 + (a1 - a0) * (k + .5) / facets
                flat = r * math.cos(math.radians((a1 - a0) / facets / 2))
                shift = (.18, -.14, .06)[(k + row * 2) % 3]
                for side in (-1, 1):
                    if (k * 5 + row * 3 + side + int(a0)) % 4 == 0:
                        continue
                    share = .5 + side * shift
                    at = polar(a, flat - .008, y) + np.cross(Y, polar(a, 1)) * side * wide / 2 * (1 - share)
                    self.detail.box(at, (wide * share * .88, (y1 - y0) / rows * .80, .036), paint if (k + row + side) % 3 else "stone", name, turn(Y, a) @ turn(X, -math.degrees(math.atan2(r0 - r1, y1 - y0))))



def plinth(b, r, steps, n, paint="base", trim=None):
    s = b.block("base", (0, .1, 0))
    y = 0.0
    for i, (rr, h) in enumerate(steps):
        s.placed((0, y, 0), turn(Y, 180 / n))
        s.lathe([(rr * r, 0), (rr * r, h * .78), (rr * r * .965, h)], [paint, trim or paint], "base", n, caps=(False, True), soft=False)
        y += h
        # Slabs on every step.
        inner = steps[i + 1][0] * r if i + 1 < len(steps) else rr * r * .42
        count = max(8, int(math.tau * rr * r / .62))
        for k in range(count):
            b.detail.placed(polar(360 * k / count, (rr * r * .965 + inner) / 2, y + .002), turn(Y, 360 * k / count))
            b.detail.box((0, 0, 0), (math.tau * (rr * r + inner) / 2 / count * .86, .012, max(.05, (rr * r * .965 - inner) * .82)), ("stone2", paint, "stone")[(k * 5 + i) % 3], "base")
        b.detail.placed()
    s.placed()
    return y


def tide_tower():
    b = Blocks()
    top = plinth(b, 1.32, ((1, .14), (.88, .14)), 10)
    for i in range(4):
        a0, a1 = i * 90 + 45, i * 90 + 135
        b.wedge(f"low_{i + 1}", a0, a1, top, 1.28, .98, .80, .34, "stone")
        b.courses(f"low_{i + 1}", a0, a1, top, 1.28, .98, .80, 3)
        s = b.body[f"low_{i + 1}"]
        # A buttress like a wave running up the wall.
        a = (a0 + a1) / 2 - 45 if i % 2 else (a0 + a1) / 2 - 45
        s.tube([(polar(a0, 1.10, top - .02), (.17, .17), f"low_{i + 1}"), (polar(a0, 1.02, .75), (.135, .15), f"low_{i + 1}"), (polar(a0, .86, 1.22), (.09, .12), f"low_{i + 1}")], "stone2", 6, side=np.cross(Y, polar(a0, 1)), square=.4)
    for i in range(4):
        a0, a1 = i * 90, i * 90 + 90
        name = f"mid_{i + 1}"
        b.wedge(name, a0, a1, 1.28, 2.20, .80, .68, .30, "stone")
        b.courses(name, a0, a1, 1.30, 2.18, .80, .68, 3)
        s = b.body[name]
        # A long blue shield of tiles on each side.
        for k, (y, w) in enumerate(((2.10, .24), (1.90, .27), (1.70, .26), (1.52, .20))):
            s.plate([(-w, .10), (w, .10), (w * .8, -.10), (0, -.17), (-w * .8, -.10)], .06, "roof" if k % 2 else "deep", name, turn(Y, a0 + 45) @ turn(X, -14), polar(a0 + 45, .80 - .12 * (y - 1.28) / .92 + .03, y), bevel=.12)
    ring = b.block("band", (0, 1.28, 0))
    ring.lathe([(.86, 1.21), (.90, 1.25), (.88, 1.33), (.83, 1.36)], "trim", "band", 12, caps=(False, False))
    for i in range(6):
        a0, a1 = i * 60 - 30, i * 60 + 30
        name = f"crown_{i + 1}"
        b.wedge(name, a0, a1, 2.20, 2.50, .80, 1.04, .30, "stone", top="stone2", steps=2)
        s = b.body[name]
        # Scalloped tiles round the gallery.
        for k in (-1, 1):
            s.plate([(-.24, .16), (.24, .16), (.22, -.06), (0, -.20), (-.22, -.06)], .06, "roof" if k > 0 else "deep", name, turn(Y, i * 60 + k * 15) @ turn(X, -8), polar(i * 60 + k * 15, 1.02, 2.42), edge="trim", bevel=.10)
    # Three waves that rise and curl over the water they hold.
    for i in range(3):
        a = i * 120 + 60
        name = f"wave_{i + 1}"
        s = b.block(name, polar(a, .78, 2.95))
        side = np.cross(Y, polar(a, 1))
        path = ((.86, 2.44, .24, .15), (.96, 2.80, .20, .13), (.92, 3.20, .165, .11), (.70, 3.52, .13, .09), (.42, 3.62, .09, .07), (.24, 3.50, .055, .045), (.24, 3.38, .012, .012))
        s.tube([(polar(a, r, y), (w, t), name) for r, y, w, t in path], ["deep", "roof", "roof", "roof", "trim", "trim"], 7, side=side)
        s.ball(polar(a, .97, 2.52), (.13, .13, .13), "gold", name, 7, 5)
    for a in (0, 180):
        name = "mid_1" if a == 0 else "mid_3"
        s = b.body[name]
        s.sheet([[polar(a, .93 - .10 * t, 2.18 - 1.05 * t) + np.cross(Y, polar(a, 1)) * k * (.21 - .02 * t) + (0, -.12 * (1 - abs(k)) * (t == 1), 0) for k in (-1, 0, 1)] for t in (0, .4, .85, 1)], "cloth", [[name] * 3] * 4, .02, border="trim")
        c = polar(a, .90, 1.80)
        b.detail.placed(c, turn(Y, a) @ turn(X, 5))
        for k in (-1, 0, 1):
            b.detail.tube([(v(-.13 + .052 * j, k * .11 + .035 * math.sin(j * 1.25), .02), (.017, .016), name) for j in range(6)], "mark", 5, side=Z)
        b.detail.placed()
    orb = b.block("orb", (0, 3.02, 0))
    b.glow["orb"].ball((0, 3.02, 0), .40, "glow", "orb", 12, 8)
    return b, dict(top=3.02, radius=1.32, first=("crown_2", "crown_5", "wave_2", "mid_2"), float=("orb",))


def ember_tower():
    b = Blocks()
    top = plinth(b, 1.36, ((1, .16), (.86, .14)), 6)
    for i in range(4):
        a0, a1 = i * 90 + 45, i * 90 + 135
        name = f"low_{i + 1}"
        b.wedge(name, a0, a1, top, 1.22, 1.02, .80, .34, "stone", steps=2)
        b.courses(name, a0, a1, top, 1.22, 1.0, .78, 3, steps=2)
        s = b.body[name]
        # Spurs of rock at the corners.
        s.tube([(polar(a0, 1.14, top - .06), (.21, .19), name), (polar(a0, 1.06, .72), (.15, .14), name), (polar(a0, .98, 1.40), (.012, .012), name)], "stone2", 5, side=np.cross(Y, polar(a0, 1)), soft=False)
        # Fire behind a slit.
        b.glow[name].plate([(-.065, -.16), (.065, -.16), (.05, .16), (0, .24), (-.05, .16)], .04, "glow", name, turn(Y, a0 + 45) @ turn(X, -12), polar(a0 + 45, .862, .74))
        s.plate([(-.13, -.22), (.13, -.22), (.10, .20), (0, .33), (-.10, .20)], .05, "iron", name, turn(Y, a0 + 45) @ turn(X, -12), polar(a0 + 45, .835, .74))
    for i in range(4):
        a0, a1 = i * 90, i * 90 + 90
        name = f"mid_{i + 1}"
        b.wedge(name, a0, a1, 1.22, 2.12, .76, .60, .28, "stone", steps=2)
        b.courses(name, a0, a1, 1.24, 2.10, .76, .60, 3, steps=2)
        s = b.body[name]
        s.plate([(-.24, .36), (.24, .36), (.17, -.12), (0, -.42), (-.17, -.12)], .07, "roof", name, turn(Y, a0 + 45) @ turn(X, -10), polar(a0 + 45, .70, 1.72), edge="trim", bevel=.12)
        b.detail.plate([(-.10, .22), (.10, .22), (.0, -.22)], .03, "mark", name, turn(Y, a0 + 45) @ turn(X, -10), polar(a0 + 45, .735, 1.76))
    ring = b.block("band", (0, 1.22, 0))
    ring.lathe([(.86, 1.13), (.90, 1.18), (.88, 1.28), (.80, 1.33)], "trim", "band", 8, caps=(False, False), soft=False)
    for i in range(6):
        a0, a1 = i * 60 - 30, i * 60 + 30
        name = f"crown_{i + 1}"
        b.wedge(name, a0, a1, 2.12, 2.40, .70, .98, .28, "iron", top="stone2", steps=1)
        s = b.body[name]
        # A tusk of iron leaning out over the gallery.
        s.tube([(polar(i * 60, .90, 2.26), (.13, .12), name), (polar(i * 60, 1.20, 2.40), (.095, .09), name), (polar(i * 60, 1.33, 2.72), (.06, .055), name), (polar(i * 60, 1.24, 3.04), (.008, .008), name)], ["iron", "roof", "trim"], 6, side=np.cross(Y, polar(i * 60, 1)))
        s.box(polar(i * 60 + 30, .93, 2.46), (.20, .16, .14), "stone2", name, turn(Y, i * 60 + 30))
    bowl = b.block("bowl", (0, 2.60, 0))
    bowl.lathe([(.20, 2.38), (.34, 2.46), (.62, 2.70), (.66, 2.80), (.58, 2.81), (.44, 2.66)], ["iron", "iron", "gold", "trim", "inside"], "bowl", 10, caps=(False, False))
    b.block("orb", (0, 2.95, 0))
    g = b.glow["orb"]
    g.lathe([(.46, 2.66), (.50, 2.80), (.34, 3.05), (.16, 3.36), (0, 3.62)], "glow", "orb", 8)
    for i in range(5):
        a = i * 72 + 20
        g.tube([(polar(a, .36, 2.72), (.15, .14), "orb"), (polar(a, .42, 2.98), (.10, .09), "orb"), (polar(a + 10, .33, 3.26 + .06 * (i % 3)), (.006, .006), "orb")], "glow", 5)
    return b, dict(top=2.95, radius=1.36, first=("crown_2", "crown_5", "crown_3", "mid_2"), float=("orb",))


def tide_core():
    b = Blocks()
    top = plinth(b, 2.25, ((1, .16), (.86, .16), (.70, .14)), 14, trim="stone2")
    # Four gate posts, a pearl on each.
    for i in range(4):
        a = i * 90 + 45
        name = f"post_{i + 1}"
        s = b.block(name, polar(a, 1.78, .8))
        s.placed(polar(a, 1.78, .16))
        s.lathe([(.26, 0), (.28, .10), (.19, .20), (.16, .88), (.23, .98), (.24, 1.08), (.12, 1.12)], ["stone2", "stone2", "stone", "gold", "gold", "stone"], name, 8)
        s.placed()
        b.glow[name].ball(polar(a, 1.78, 1.42), .16, "glow", name, 8, 6)
    # The shell: a low lip in front, a great fan behind.
    ribs = 9
    for i in range(ribs):
        u = i / (ribs - 1) * 2 - 1
        name = f"fan_{i + 1}"
        lean = u * 66
        s = b.block(name, v(math.sin(math.radians(lean)) * 1.2, .5 + math.cos(math.radians(lean)) * 1.5, -.7))
        long = 2.55 - .55 * abs(u) ** 1.6
        wide = .30 + .04 * (1 - abs(u))
        frame = turn(Z, -lean)
        path = ((.10, -.30, .35), (.8, -.72, .62), (1.55, -.84, .90), (2.15, -.68, 1.05), (long, -.40, .86))
        stations = [(v(0, top + .02, 0) + frame @ v(0, y * long / 2.55 if y < 2.5 else long, 0) + (0, 0, z), (wide * w, .085), name) for y, z, w in path]
        s.tube(stations, ["shell2", "shell", "shell", "shell2"], 6, side=frame @ X)
        s.ball(stations[-1][0] + (0, .02, .01), (wide * .82, .10, .10), "gold" if i % 2 else "trim", name, 7, 4, rotation=frame)
    for i in range(7):
        a = -72 + i * 24
        name = f"lip_{i + 1}"
        s = b.block(name, polar(a, 1.0, .62))
        s.tube([(polar(a, .50, top - .02), (.15, .10), name), (polar(a, .92, top + .10), (.20, .085), name), (polar(a, 1.22, top + .36), (.24, .075), name), (polar(a, 1.30, top + .52), (.16, .06), name)], ["shell2", "shell", "shell2"], 6, side=np.cross(Y, polar(a, 1)))
    hub = b.block("hub", (0, .6, -.1))
    hub.lathe([(.66, top - .02), (.60, top + .14), (.36, top + .24), (.30, top + .30)], ["trim", "gold", "stone"], "hub", 12)
    b.block("orb", (0, 1.62, 0))
    b.glow["orb"].ball((0, 1.62, .05), .62, "glow", "orb", 16, 10)
    ring = b.block("ring", (0, 1.62, .05))
    ring.placed((0, 1.62, .05), turn(X, 18))
    n = 18
    ring.tube([(v(math.sin(math.tau * i / n) * .92, 0, math.cos(math.tau * i / n) * .92), (.05, .07), "ring") for i in range(n + 1)], "gold", 5, side=Y, caps=(False, False))
    for i in range(6):
        ring.box(v(math.sin(math.tau * i / 6) * .92, 0, math.cos(math.tau * i / 6) * .92), (.13, .17, .13), "trim", "ring", turn(Y, i * 60 + 45))
    ring.placed()
    return b, dict(top=1.62, radius=2.25, body=.55, first=("fan_2", "fan_7", "lip_2", "lip_5", "post_1", "fan_8"), float=("orb", "ring"))


def ember_core():
    b = Blocks()
    top = plinth(b, 2.25, ((1, .18), (.84, .16), (.66, .14)), 7, trim="stone2")
    for i in range(7):
        a = i * 360 / 7 + 180
        name = f"rock_{i + 1}"
        tall = (2.9, 2.3, 1.7, 1.25, 1.25, 1.7, 2.3)[i]
        s = b.block(name, polar(a, 1.05, top + tall * .45))
        side = np.cross(Y, polar(a, 1))
        s.tube([(polar(a, 1.12, top - .06), (.44, .34), name), (polar(a, 1.26, top + tall * .34), (.40, .30), name), (polar(a, 1.10, top + tall * .72), (.27, .22), name), (polar(a, .82, top + tall), (.03, .03), name)], ["stone", "stone", "stone2"], 6, side=side, soft=False)
        # Lava in the rock.
        g = b.glow[name]
        out = polar(a, 1)
        for y0, k0, y1, k1, wide in ((.10, -.10, .40, .07, .045), (.40, .07, .62, -.05, .035), (.28, .02, .36, .22, .028)):
            p = polar(a, 1.43 + .02 * (y0 < .2), top + tall * y0) + side * k0
            q = polar(a, 1.50 - .30 * max(0, y1 - .34) * 2, top + tall * y1) + side * k1
            g.tube([(p, (wide, .07), name), (q, (wide * .5, .07), name)], "glow", 4, side=side)
    for i in range(7):
        a = i * 360 / 7 + 180 / 7 + 180
        name = f"horn_{i + 1}"
        s = b.block(name, polar(a, 1.7, .9))
        s.tube([(polar(a, 1.55, .20), (.20, .18), name), (polar(a, 1.90, .46), (.15, .14), name), (polar(a, 2.06, .90), (.10, .095), name), (polar(a, 1.92, 1.42), (.010, .010), name)], ["iron", "roof", "trim"], 6, side=np.cross(Y, polar(a, 1)))
    s = b.block("hoop", (0, 1.5, 0))
    n = 14
    s.tube([(polar(360 * i / n, 1.36, 1.28), (.085, .06), "hoop") for i in range(n + 1)], "trim", 5, side=Y, caps=(False, False))
    s = b.block("hub", (0, .6, 0))
    s.lathe([(.80, top - .02), (.70, top + .20), (.58, top + .30), (.46, top + .20)], ["iron", "gold", "inside"], "hub", 9, soft=False)
    b.block("orb", (0, 1.55, 0))
    g = b.glow["orb"]
    g.lathe([(0, .72), (.34, .98), (.60, 1.42), (.46, 1.92), (.22, 2.40), (0, 2.75)], "glow", "orb", 7, soft=False)
    for i in range(5):
        a = i * 72
        g.tube([(polar(a, .34, 1.2), (.20, .16), "orb"), (polar(a, .56, 1.62), (.12, .11), "orb"), (polar(a + 14, .50, 2.12), (.006, .006), "orb")], "glow", 5, soft=False)
    return b, dict(top=1.55, radius=2.25, body=.62, first=("rock_2", "rock_6", "horn_2", "horn_4", "horn_6"), float=("orb",))


DESIGNS = {("tower", "tide"): tide_tower, ("tower", "ember"): ember_tower, ("core", "tide"): tide_core, ("core", "ember"): ember_core}


# ---------------------------------------------------------------- the falls

def hull(name, shape, centre, share=1.0):
    mesh = bpy.data.meshes.new(name)
    # Smaller than what is seen: neighbours that touched would burst apart.
    mesh.from_pydata(((to_blender(np.array(shape.P)) - to_blender(centre)) * share).tolist(), [], shape.F)
    obj = bpy.data.objects.new(f"fall.{name}", mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = to_blender(centre)
    obj.rotation_mode = "QUATERNION"
    return obj


def falls(blocks, plan, team):
    """The matrices of every block through ``wound`` and ``collapse``, in Blender's frame."""
    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.frame_start, scene.frame_end = 1, 400
    loose = [n for n in blocks.order if n not in ("base", *plan["float"])]
    objects = {n: hull(n, blocks.body[n], blocks.centre[n], plan.get("body", .80)) for n in loose}
    ground = Shape()
    ground.box((0, -.5, 0), (30, 1, 30), "stone", "base")
    floor = hull("ground", ground, v(0, 0, 0))
    base = hull("plinth", blocks.body["base"], v(0, 0, 0))
    bpy.ops.rigidbody.world_add()
    world = scene.rigidbody_world
    world.substeps_per_frame, world.solver_iterations = 12, 30
    world.point_cache.frame_start, world.point_cache.frame_end = 1, 400
    for obj in (floor, base, *objects.values()):
        S["select"]([obj], obj)
        bpy.ops.rigidbody.object_add()
        body = obj.rigid_body
        body.type = "PASSIVE" if obj in (floor, base) else "ACTIVE"
        body.collision_shape = "BOX" if obj is floor else "CONVEX_HULL"
        body.collision_margin, body.use_margin = 0.0, True
        body.friction, body.restitution = .75, .12
        body.linear_damping, body.angular_damping = .05, .25
        body.mass = 1.0
        # A ring's hull would push apart whatever stands in it: rings only meet the ground.
        ring = obj.name[5:] in ("ring", "band", "bowl", "hoop", "hub")
        body.collision_collections = [obj in (floor, base) or not ring, obj in (floor, base) or ring, *[False] * 18]
    # A piece is held until its time, then let go with a push outwards and a spin.
    start = {}
    rng = np.random.RandomState(7 if team == "tide" else 19)
    WOUND, COLLAPSE = 8, 78
    for name, obj in objects.items():
        first = name in plan["first"]
        go = WOUND + rng.randint(0, 6) if first else COLLAPSE + int(max(0, 3.2 - blocks.centre[name][1]) * 5) + rng.randint(0, 4)
        out = blocks.centre[name] * (1, 0, 1)
        push = unit(out + rng.normal(0, .25, 3) * (1, 0, 1)) * (1.3 if first else .55) + v(0, .5 if first else 0, 0)
        spin = rng.normal(0, 1, 3) * (1.8 if first else .9)
        start[name] = go
        at, body = Vector(obj.location), obj.rigid_body
        body.kinematic = True
        body.keyframe_insert("kinematic", frame=1)
        body.keyframe_insert("kinematic", frame=go)
        obj.keyframe_insert("location", frame=1)
        obj.keyframe_insert("location", frame=go - 2)
        obj.keyframe_insert("rotation_quaternion", frame=1)
        obj.keyframe_insert("rotation_quaternion", frame=go - 2)
        obj.location = at + Vector(to_blender(push).tolist()) * (2 / FPS)
        obj.rotation_quaternion = Quaternion(Vector(spin), float(np.linalg.norm(spin)) * 2 / FPS)
        obj.keyframe_insert("location", frame=go)
        obj.keyframe_insert("rotation_quaternion", frame=go)
        body.kinematic = False
        body.keyframe_insert("kinematic", frame=go + 1)
        for layer in obj.animation_data.action.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    for curve in bag.fcurves:
                        for key in curve.keyframe_points:
                            key.interpolation = "LINEAR" if "kinematic" not in curve.data_path else "CONSTANT"
    last = COLLAPSE + 110
    track = {name: [] for name in objects}
    for frame in range(1, last + 1):
        scene.frame_set(frame)
        graph = bpy.context.evaluated_depsgraph_get()
        for name, obj in objects.items():
            track[name].append(np.array(obj.evaluated_get(graph).matrix_world))
    bpy.ops.rigidbody.world_remove()
    for obj in (floor, base, *objects.values()):
        bpy.data.objects.remove(obj)
    scene.frame_set(1)
    ranges = {"wound": (WOUND - 3, COLLAPSE - 5), "collapse": (COLLAPSE - 4, last - 1)}
    return {clip: {name: track[name][a:b] for name in track} for clip, (a, b) in ranges.items()}


def animate(rig, blocks, plan, moves):
    """``idle`` for what floats, ``wound`` and ``collapse`` from the falls."""
    rig.animation_data_create()
    for bone in rig.pose.bones:
        bone.rotation_mode = "QUATERNION"
    rest = {b.name: b.matrix_local.copy() for b in rig.data.bones}

    def key(bone, world, frame, last):
        basis = rest[bone].inverted() @ world
        q = basis.to_quaternion()
        if bone in last and last[bone].dot(q) < 0:
            q.negate()
        last[bone] = q
        pose = rig.pose.bones[bone]
        pose.location, pose.rotation_quaternion = basis.to_translation(), q
        pose.keyframe_insert("location", frame=frame)
        pose.keyframe_insert("rotation_quaternion", frame=frame)

    def keep(name, action):
        track = rig.animation_data.nla_tracks.new()
        track.name = name
        track.strips.new(name, 0, action).name = name
        rig.animation_data.action = None
        for bone in rig.pose.bones:
            bone.location, bone.rotation_quaternion = (0, 0, 0), Quaternion()
    clips = []
    action = bpy.data.actions.new("idle")
    rig.animation_data.action = action
    seconds, last = 6, {}
    for frame in range(0, seconds * FPS + 1, 6):
        t = frame / (seconds * FPS)
        for i, bone in enumerate(plan["float"]):
            way = 1 if i == 0 else -1
            lift = .07 * math.sin(math.tau * (2 * t + i * .3))
            world = Matrix.Translation((0, 0, lift)) @ rest[bone] @ (rest[bone].to_3x3().inverted() @ Matrix.Rotation(way * math.tau * t, 3, "Z") @ rest[bone].to_3x3()).to_4x4()
            key(bone, world, frame, last)
    keep("idle", action)
    clips.append({"name": "idle", "seconds": seconds, "loop": True})
    for name, tracks in moves.items():
        action = bpy.data.actions.new(name)
        rig.animation_data.action = action
        count, last = len(next(iter(tracks.values()))), {}
        still = {}
        for frame in range(0, count, 2):
            for block, matrices in tracks.items():
                world = Matrix(matrices[frame].tolist())
                centre = Matrix.Translation(Vector(to_blender(blocks.centre[block]).tolist()))
                # Its joint stands where the block's middle is, turned as in rest.
                key(block, world @ centre.inverted() @ rest[block], frame, last)
        if name == "collapse":
            # What floated goes down with the rest.
            for bone in plan["float"]:
                for frame, t in ((0, 0), (8, .06), (16, .28), (24, .62), (32, .92), (36, 1)):
                    drop = (blocks.centre[bone][1] - .55) * t
                    key(bone, Matrix.Translation((0, 0, -drop)) @ rest[bone] @ Matrix.Rotation(t * 1.4, 4, "X"), frame, last)
        keep(name, action)
        clips.append({"name": name, "seconds": round((count - 1) / FPS, 4), "loop": False})
    return clips


# ---------------------------------------------------------------- the recipe

def make(building, team):
    blocks, plan = DESIGNS[building, team]()
    S["use_paints"](PAINTS[team], height=1.6, foot=.74, crease=.40)
    moves = falls(blocks, plan, team)
    bones = {"root": (None, v(0, 0, 0), v(0, .3, 0))}
    bones.update({name: ("root", blocks.centre[name], blocks.centre[name] + v(0, .2, 0)) for name in blocks.order})
    rig = S["armature"](f"{building}.{team}", bones)
    body, glow = Shape(), Shape()
    for name in blocks.order:
        body.add(blocks.body[name])
        glow.add(blocks.glow[name])
    low, detail = body.object("body", rig), blocks.detail.object("detail")
    for obj in (low, detail):
        obj.data.set_sharp_from_angle(angle=math.radians(40))
    S["paint_bake"]([low], [detail], f"{building}-{team}", 1024, 512, extrusion=.03)
    colour = GLOW[team]
    shine = glow.object("glow", rig, {"glow": S["glowing"](f"glow-{team}", colour)})
    shine.data.set_sharp_from_angle(angle=math.radians(40))
    return rig, [low, shine], plan, animate(rig, blocks, plan, moves), bones


def validate(arguments, inputs):
    if set(arguments) != {"schemaVersion", "building", "team"} or arguments["schemaVersion"] != 1 or arguments["building"] not in BUILDINGS or arguments["team"] not in TEAMS:
        raise ValueError(f"tidefall-structures arguments must be {{schemaVersion: 1, building: {BUILDINGS}, team: {TEAMS}}}")
    if set(inputs) != {"shapes"}:
        raise ValueError("tidefall-structures takes the input 'shapes' (tidefall_shapes.py)")


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    use(inputs.load_source("shapes"))
    S["fresh"]()
    rig, objects, plan, clips, bones = make(arguments["building"], arguments["team"])
    S["export"](output_path, [rig, *objects], animations=True)
    return {"recipe": RECIPE, "unit": "meter", "axes": "right-handed-y-up", "building": arguments["building"], "team": arguments["team"], "clips": clips, "joints": list(bones),
            "light": plan["top"], "radius": plan["radius"], "triangleCount": sum(S["triangles"](o) for o in objects)}
