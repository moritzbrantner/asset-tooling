"""The animal animation kit's species (docs/animal-animations.md): each animal's source, size, proportions, temperament and coat.

A recipe declares this file as the Python input ``species`` and calls ``bind(rig, bake, bodies, clips, birds, skins)``; ``make`` builds one
animal with its clips in the current scene. A new species is an entry in ``SPECIES`` and a coat; a new breed or age borrows an
entry and changes its ``shape``, ``height`` and coat (``kin``).

What an entry says beside its body: ``mass`` (kg, recorded), ``heft`` (0 light to 1 heavy: less spring, more roll, slower
turns), ``tempo`` (gait -> speed and stride against the tables), ``stride``, ``supple`` (the spine's share in a gallop), ``rotary``
(the gallop of dogs, cats and deer), ``carriage`` (how the neck and head are held), ``swish`` (the tail's swing in degrees).
"""
import math

import bpy
import numpy as np
from mathutils import Vector, noise

R = BAKE = BODIES = CLIPS = BIRDS = SKINS = None


def bind(rig, bake, bodies, clips, birds, skins):
    global R, BAKE, BODIES, CLIPS, BIRDS, SKINS
    R, BAKE, BODIES, CLIPS, BIRDS, SKINS = rig, bake, bodies, clips, birds, skins


# ---------------------------------------------------------------- painting

class Coat:
    """The dense copy of an animal while it is sculpted and painted. Places are shares of the animal's height, masks run from 0 to 1.
    The game mesh has none of what is made here: it reaches the animal through the colour and the normal map."""

    def __init__(self, high, armature, tags, spec):
        self.high, self.tags, self.spec = high, tags, spec
        self.height = spec["height"]
        self.weights = {}
        names, held = BODIES.weights_of(high)
        for i, name in enumerate(names):
            if held[:, i].any():
                self.weights[name] = held[:, i]
        region = np.empty(len(high.data.polygons), dtype=np.int32)
        high.data.attributes["region"].data.foreach_get("value", region)
        self.share = np.zeros((len(high.data.vertices), len(tags)))
        for polygon, tag in zip(high.data.polygons, region):
            for v in polygon.vertices:
                self.share[v, tag] += 1
        self.share /= self.share.sum(1, keepdims=True)
        self.bones = {bone.name: (np.array(bone.head_local) / self.height, np.array(bone.tail_local) / self.height) for bone in armature.data.bones}
        self.skull = armature.data.bones["Head"].head_local.copy(), armature.data.bones["Head"].tail_local.copy()
        self.stand()
        self.ink = np.zeros(len(self.co))  # where a cleft or a fold is drawn dark
        if spec["profile"] != "bird":
            relief = self.forms()
            BAKE.displace(high, relief * self.height)
            self.stand()
        width, length, seed = spec["fur"]
        flow = BAKE.bone_flow(armature, self.weights)
        # clumps, the locks in them, and the hair of a lock
        self.clumps, self.locks, self.hair = (np.clip(BAKE.strands(self.half, flow, width * part, length * run, seed + i), -0.6, 0.6) for i, (part, run) in enumerate(((1, 1), (0.42, 0.5), (0.2, 0.6))))
        self.openness = BAKE.occlusion(high, 0.16 * self.height, 32)
        self.openness = np.maximum(self.openness, 0.85 * self.tag("wing", "tail"))  # folded, a wing shows what its spread root hides
        self.light = BAKE.baked_light(high, self.openness, 0.55, 0.35) * (1 - np.clip(BAKE.curvature(high, 4) / (0.0011 * self.height), -0.28, 0.45))[:, None]
        self.rough = np.full(len(self.co), 0.9)
        self.bare = np.zeros(len(self.co))
        self.relief = 0.0
        self.colour = None

    def stand(self):
        co = BAKE.coords(self.high)
        self.co = co / self.height
        self.x, self.side, self.y, self.z = self.co[:, 0], self.co[:, 1], np.abs(self.co[:, 1]), self.co[:, 2]
        self.half = np.stack([co[:, 0], np.abs(co[:, 1]), co[:, 2]], 1)
        self.up, self.facing = BAKE.normals(self.high)[:, 2], BAKE.normals(self.high)[:, 0]
        head, nose = (np.array(p) / self.height for p in self.skull)
        self.muzzle = ((self.co - head) @ (nose - head)) / max((nose - head) @ (nose - head), 1e-9)

    def ahead(self, a, b):
        """0 to 1 along the head from share ``a`` of its length to ``b``."""
        return step(a, b, self.muzzle) * self.on("Head", "Jaw")

    def ball(self, at, reach):
        return self.near(*at, reach)

    def line(self, a, b, reach, flat=False):
        """1 on the line between two places (both sides alike) falling to 0 ``reach`` away; ``flat`` ignores how far out it lies."""
        a, b = np.array(a, float), np.array(b, float)
        p = np.stack([self.x, self.y, self.z], 1)
        if flat:
            a, b, p = a * (1, 0, 1), b * (1, 0, 1), p * (1, 0, 1)
        d = b - a
        t = np.clip(((p - a) @ d) / max(d @ d, 1e-12), 0, 1)
        away = np.linalg.norm(p - (a + np.outer(t, d)), axis=1)
        return 1 - step(0.15 * reach, reach, away)

    def forms(self):
        """The anatomy under the coat, in shares of the height: shoulder blade, haunch, ribs, hip bones, tendons and joints, cheeks,
        eyelids, nostrils, the line of the mouth, cloven hooves or toes, skin folds."""
        spec, joint = self.spec, lambda name: self.bones[name][0]
        lean, off = spec.get("lean", 1.0), lambda p, x=0.0, y=0.0, z=0.0: np.array(p) + (x, y, z)
        out = np.zeros(len(self.co))
        body = self.on("Body", "Spine", "Chest", "Shoulder", "Neck")
        blade, point, elbow = joint("ShoulderFL"), joint("LegFL"), joint("ShinFL")
        hip, stifle, hock = joint("ShoulderHL"), joint("LegHL"), joint("ShinHL")
        out += lean * body * (0.006 * self.line(off(blade, 0.01), off(point, 0.02), 0.03) - 0.006 * self.line(off(blade, -0.055), off(point, -0.05), 0.03))
        out += lean * body * (0.007 * self.ball(off(point, -0.03, 0, 0.05), 0.09) - 0.005 * self.line(off(point, 0.05, 0, 0.05), off(blade, 0.07), 0.025))
        out += lean * body * (0.007 * self.ball((hip + stifle) / 2, 0.13) - 0.007 * self.line(off(hip, -0.075), off(stifle, -0.09, 0, -0.02), 0.028) + 0.007 * self.ball(off(hip, 0.03, 0, 0.09), 0.04))
        out -= lean * body * 0.007 * self.line(off(stifle, 0.055, 0, 0.09), off(stifle, 0.035, 0, 0.0), 0.03)  # the flank before the stifle
        room = step(blade[0] - 0.05, blade[0] - 0.11, self.x) * step(hip[0] + 0.06, hip[0] + 0.14, self.x) * step(0.25, 0.75, 1 - np.abs(self.up)) * body
        out += lean * room * 0.0022 * np.sin((self.x + 0.35 * self.z) * 2 * math.pi / 0.062)
        for pair, top in (("F", elbow), ("H", hock)):
            shin, ankle, toe = joint(f"Shin{pair}L"), joint(f"Paw{pair}L"), self.bones[f"Paw{pair}L"][1]
            low = self.on("Shin", "Paw", "Leg")
            back = -0.014 if spec["profile"] == "hoofed-quadruped" else -0.01
            out += low * (0.004 * self.ball(shin, 0.045) + 0.004 * self.ball(ankle, 0.035) - 0.0045 * self.line(off(shin, back, 0, -0.03), off(ankle, back, 0, 0.02), 0.009, True))
            foot = self.on("Paw") * (np.abs(self.x - toe[0]) < 0.16)
            if spec["profile"] == "pawed-quadruped":
                wide = max(float(self.y[(foot > 0.5) & (self.z < 0.05)].max(initial=toe[1])) - toe[1], 0.01)
                for share in (-0.45, 0.0, 0.45):
                    cleft = foot * step(0.008, 0.002, np.abs(self.y - toe[1] - share * wide)) * step(toe[0] - 0.075, toe[0] - 0.035, self.x) * step(0.085, 0.05, self.z)
                    out -= 0.007 * cleft
                    self.ink = np.maximum(self.ink, 0.75 * cleft)
            else:
                out += foot * 0.003 * step(0.012, 0.004, np.abs(self.z - 0.052))  # the coronet
                if spec.get("cloven", True):
                    cleft = foot * step(0.007, 0.002, np.abs(self.y - toe[1])) * step(0.06, 0.045, self.z) * step(ankle[0], ankle[0] + 0.03, self.x)
                    out -= 0.009 * cleft
                    self.ink = np.maximum(self.ink, 0.9 * cleft)
        skull = self.on("Head", "Jaw")
        place = lambda along, up: self.by_head(along, up)
        flat = lambda a, b, reach: self.line((a[0], 0, a[1]), (b[0], 0, b[1]), reach, True)
        size = spec.get("face", 1.0) if isinstance(spec.get("face", 1.0), float) else 1.0
        cheek = place(0.24, -0.035 * size)
        out += skull * 0.005 * step(0.055 * size, 0.0, np.hypot(self.x - cheek[0], self.z - cheek[1]))
        out += skull * 0.0035 * flat(place(0.3, 0.004 * size), place(0.62, -0.004 * size), 0.014 * size)
        mouth = skull * flat(place(1.0, -0.02 * size), place(0.52, -0.034 * size), 0.0055 * size)
        out -= 0.006 * mouth
        self.ink = np.maximum(self.ink, 0.8 * mouth)
        hole = place(0.93, 0.004 * size)
        nostril = skull * step(0.012 * size, 0.004 * size, np.hypot(self.x - hole[0], self.z - hole[1])) * step(0.0, 0.01, self.y)
        out -= 0.007 * nostril
        self.ink = np.maximum(self.ink, nostril)
        return out * spec.get("anatomy", 1.0)

    def on(self, *joints):
        """How much of a vertex follows the joints whose names begin so."""
        return np.clip(sum((w for name, w in self.weights.items() if name.startswith(joints)), np.zeros(len(self.co))), 0, 1)

    def tag(self, *names):
        return np.clip(sum((self.share[:, i] for i, tag in enumerate(self.tags) if tag in names), np.zeros(len(self.co))), 0, 1)

    def tagged(self, part):
        return np.clip(sum((self.share[:, i] for i, tag in enumerate(self.tags) if part in tag), np.zeros(len(self.co))), 0, 1)

    def near(self, x, y, z, reach):
        """1 at a place (both sides alike) falling to 0 ``reach`` away."""
        away = np.linalg.norm(np.stack([self.x, self.y, self.z], 1) - np.array((x, y, z)), axis=1)
        return 1 - step(0.45 * reach, reach, away)

    def noise(self, size, seed=0, mirrored=False, octaves=3):
        """Smooth noise of about -0.5 to 0.5 with blots ``size`` of the height across."""
        return BAKE.fractal(self.half / self.height if mirrored else self.co, 1 / size, octaves, seed)

    def flat(self, colour):
        self.colour = np.tile(BAKE.srgb(colour), (len(self.co), 1)) * self.light

    def lay(self, colour, mask, amount=1.0, lit=True):
        shade = np.tile(BAKE.srgb(colour), (len(self.co), 1)) * (self.light if lit else 1.0)
        t = np.clip(mask * amount, 0, 1)[:, None]
        self.colour = self.colour * (1 - t) + shade * t

    def fur(self, clumps=0.35, locks=0.25):
        self.colour = self.colour * (1 + (clumps * self.clumps + locks * self.locks) * (1 - self.bare))[:, None]

    def skin(self, colour, mask, rough=0.6):
        """Bare skin, horn or hoof: no fur, a smoother surface."""
        self.lay(colour, mask)
        self.rough = self.rough * (1 - mask) + rough * mask
        self.bare = np.maximum(self.bare, mask)

    def eyes(self, iris="#2a1a10", white=None, rim="#1a120d", lid=None):
        """The source's modelled eyes: a dark ball in its lid."""
        ball = self.tagged("Eye")
        self.lay(rim, step(0.05, 0.4, ball))
        self.lay(iris, ball)
        if white:
            self.lay(white, self.tagged("Eye_White") + self.tagged("Eyes_White"))
        if lid:  # some sources model a wide field round the eye
            self.lay(lid, self.tagged("Lighter"))
        pupil = np.clip(self.tagged("Black") * (ball > 0) + self.tagged("Dark") * (ball > 0) + self.tagged("Pupil"), 0, 1)
        self.lay("#080605", pupil, lit=False)
        self.rough = self.rough * (1 - ball) + 0.22 * ball
        self.bare = np.maximum(self.bare, ball)

    def by_head(self, along, up):
        """A place (x, z) beside the head's bone: ``along`` its length, ``up`` shares of the height off it."""
        head, nose = self.skull
        line = nose - head
        d = line.normalized()
        at = head + line * along + Vector((-d.z, 0, d.x)) * up * self.height
        return at.x / self.height, at.z / self.height

    def eye(self, along, up, size, iris="#20140c", rim="#17100c"):
        """A painted eye on a head that has none, ``size`` of the height across (``by_head``)."""
        x, z = self.by_head(along, up)
        close = (np.hypot(self.x - x, self.z - z) < size) & (self.on("Head") > 0.3)
        y = float(self.y[close].max(initial=0))
        ball = self.near(x, y, z, size)
        self.lay(rim, self.near(x, y, z, 1.9 * size), 0.85)
        self.lay(iris, ball, lit=False)
        self.lay("#060404", self.near(x, y, z, 0.55 * size), lit=False)
        self.lay("#e8e4da", self.near(x + 0.3 * size, y, z + 0.4 * size, 0.45 * size), 0.9, lit=False)
        self.rough = self.rough * (1 - ball) + 0.22 * ball
        self.bare = np.maximum(self.bare, ball)


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def legs_dark(c, colour, low=0.0, high=0.34, amount=0.8):
    """Points: the legs darken from the knee down."""
    c.lay(colour, (c.on("Shin") + c.on("Paw") + 0.35 * c.on("Leg")) * step(high, low, c.z), amount)


def cow_coat(c, spec):
    """A dairy cow: ``pied`` black and white like a Friesian, or plain with a dark head and a pale belly."""
    if spec.get("pied"):
        c.flat("#e9e2d3")
        blot = c.noise(0.42, spec["pied"], octaves=2) + 0.12 * c.noise(0.12, 3)
        black = step(-0.02, 0.012, blot) * (1 - c.on("Shin", "Paw")) * (1 - step(0.45, 0.3, c.z))
        black = np.maximum(black, c.on("Head", "Neck3", "Ear") * (1 - step(0.035, 0.012, c.y) * c.on("Head") * step(-0.1, 0.35, c.up + 0.4 * c.facing)))
        c.lay("#211c1a", black, 0.97)
    else:
        c.flat("#8e5a34")
        c.lay("#5c3720", c.on("Head", "Neck3", "Neck2"), 0.45)
        c.lay("#c79c6c", step(-0.15, -0.75, c.up) * step(0.35, 0.45, c.z), 0.75)
        legs_dark(c, "#4a2d1c", 0.02, 0.36, 0.55)
        c.lay("#e3d3b8", c.on("Head") * step(0.03, 0.012, c.y) * step(-0.1, 0.3, c.facing + c.up), 0.8)  # a blaze
    c.fur(0.22, 0.16)
    c.lay("#1d1512", c.on("Tail3") * step(0.42, 0.3, c.z), 0.85)
    nose = c.tag("Muzzle")
    c.skin("#c08f80" if not spec.get("pied") else "#b9877c", nose, 0.5)
    c.skin("#3a3029", c.tag("Hooves"), 0.55)
    c.skin("#cdbf9f", c.tag("Horns", "horn"), 0.5)
    c.skin("#d9a596", c.tag("udder"), 0.65)
    c.lay("#7a4a44", c.on("Ear") * step(0.1, 0.8, c.facing), 0.5)
    c.eyes()


def horse_coat(c, spec):
    """A bay horse, or a donkey with its cross, by ``coat_colours``: (body, back, belly, points, mane, muzzle)."""
    body, back, belly, points, mane, muzzle = spec["coat_colours"]
    c.flat(body)
    c.lay(back, step(0.2, 0.9, c.up) * (1 - c.on("Head")), 0.5)
    c.lay(belly, step(-0.2, -0.8, c.up) * step(0.35, 0.45, c.z), 0.75)
    c.lay(body, c.on("Body", "Chest", "Spine") * (0.5 + c.noise(0.2, 5, True)), 0.2)
    legs_dark(c, points, 0.12, 0.4, 0.95)
    c.lay(points, c.on("Ear") * step(0.86, 0.95, c.z), 0.6)
    if spec.get("cross"):
        c.lay(points, step(0.016, 0.006, c.y) * step(0.3, 0.8, c.up) * step(0.5, 0.6, c.z), 0.85)
        c.lay(points, step(0.03, 0.012, np.abs(c.x - spec["cross"])) * step(0.42, 0.58, c.z) * c.on("Chest", "Shoulder", "Neck"), 0.75)
    c.fur(0.16, 0.12)
    c.lay(mane, c.tag("Hair"))
    c.lay(mane, c.on("Tail2", "Tail3"), 0.95)
    c.colour = c.colour * (1 + 0.6 * c.locks * np.maximum(c.tag("Hair"), c.on("Tail")))[:, None]
    if spec.get("star"):
        c.lay("#efe8da", c.on("Head") * step(0.02, 0.008, c.y) * step(0.1, 0.5, c.up + c.facing) * step(0.86, 0.9, c.z), 0.9)
    c.lay(muzzle, np.maximum(c.tag("Muzzle"), c.ahead(0.7, 0.95)), 0.85)
    c.skin("#2a231e", c.tag("Hooves"), 0.55)
    c.eyes("#24160e")


def deer_coat(c, spec):
    """A red deer in summer coat; ``spots`` for a fawn or a fallow deer."""
    c.flat("#99603a")
    c.lay("#5a3722", step(0.4, 0.95, c.up) * step(0.05, 0.015, c.y) * step(0.45, 0.55, c.z), 0.7)
    c.lay("#dcc6a0", step(-0.2, -0.75, c.up) * step(0.4, 0.5, c.z), 0.8)
    legs_dark(c, "#5f4029", 0.05, 0.36, 0.6)
    if spec.get("spots"):
        f1, _ = BAKE.cells(c.half / c.height, 17, 3)
        c.lay("#f0e4c8", step(0.33, 0.2, f1) * step(0.0, 0.35, c.up + 0.25) * c.on("Body", "Spine", "Chest", "Shoulder"), 0.9)
    c.lay("#dcc6a0", c.tag("Main_Light"), 0.85)
    c.lay("#33241a", np.maximum(c.tag("Main_Dark"), c.tag("Material.011") * 0), 0.9)
    c.fur(0.3, 0.2)
    c.lay("#d8c39c", c.on("Tail"), 0.6)
    c.skin("#1d1713", c.tag("Hooves"), 0.55)
    c.skin("#8a7253", c.tag("antler"), 0.6)
    c.lay("#1a1411", c.ahead(0.88, 0.96), 0.95)
    c.eyes("#2a1a10", white="#6b4a30", lid="#7a4c2f")


def dog_coat(c, spec):
    """A village dog by ``coat_colours``: (body, back, light parts, points). ``saddle`` paints the back of a shepherd dog."""
    body, back, pale, points = spec["coat_colours"]
    c.flat(body)
    c.lay(back, step(0.0, 0.8, c.up) * step(0.4, 0.6, c.z), 0.55)
    if spec.get("saddle"):
        c.lay(back, np.maximum(step(0.42, 0.56, c.z + 0.07 * c.noise(0.1, 4, True)) * c.on("Body", "Spine", "Chest", "Neck", "Shoulder"), c.on("Tail") * step(-0.5, 0.3, c.up)), 0.95)
    c.lay(pale, c.tag("Main_Light"), 0.9)
    c.lay(pale, step(-0.15, -0.7, c.up) * step(0.2, 0.3, c.z), 0.8)
    c.lay(pale, c.on("Paw"), 0.6)
    c.lay(pale, c.on("Neck", "Chest") * step(0.2, 0.8, c.facing), 0.6)
    c.lay(points, c.on("Ear") * step(0.0, 0.7, c.up + 0.5), 0.55)
    c.fur(0.24, 0.2)
    c.lay(points, c.ahead(0.5, 0.9) * (0.55 if spec.get("saddle") else 0.15))
    c.skin("#120e0d", np.maximum(c.tag("Nose"), c.ahead(0.88, 0.95) * step(-0.5, 0.0, c.up + c.facing - 0.5)), 0.4)
    c.eyes("#3a2212", white="#1f140d")


def wolf_coat(c, spec):
    """A grey wolf: grizzled back, pale cheeks, throat and legs."""
    c.flat("#8d857a")
    c.lay("#4c4844", step(-0.1, 0.8, c.up) * step(0.45, 0.6, c.z), 0.75)
    c.lay("#cfc6b4", np.maximum(c.tag("Main_Light"), step(-0.1, -0.7, c.up) * step(0.2, 0.35, c.z)), 0.85)
    c.lay("#b5a992", c.on("Shin", "Paw", "Leg"), 0.6)
    c.lay("#3a3633", c.on("Tail3"), 0.7)
    c.lay("#5a5550", c.on("Ear"), 0.6)
    c.fur(0.38, 0.26)
    c.skin("#141110", c.tag("Nose"), 0.4)
    c.eyes("#b98a34", white="#1c1611")


def fox_coat(c, spec):
    c.flat("#b9602a")
    c.lay("#8d4319", step(0.2, 0.9, c.up) * step(0.4, 0.6, c.z), 0.5)
    c.lay("#ece2d0", np.maximum(c.tag("Main_Light", "Grey"), step(-0.2, -0.7, c.up) * step(0.25, 0.35, c.z)), 0.9)
    c.lay("#241a16", np.maximum(c.on("Shin", "Paw") * step(0.36, 0.22, c.z), c.on("Ear") * step(0.1, -0.5, c.facing)), 0.9)
    c.lay("#ece2d0", c.on("Tail3") * step(0.0, 1.0, c.on("Tail3")), 0.75)
    c.fur(0.45, 0.35)
    c.skin("#120e0d", c.tag("Black"), 0.4)
    c.eyes("#8a5a1c")


def sheep_coat(c, spec):
    """Wool in lumps over the body; a bare, dark or pale face and legs."""
    face = spec.get("face", "#2c2723")
    wool = 1 - np.clip(c.tag("Black") + c.on("Head", "Jaw", "Ear", "Paw", "Shin") * step(0.0, 0.5, c.tag("Black")), 0, 1)
    c.flat("#ded3bd")
    lumps, _ = BAKE.cells(c.half / c.height, 13 if not spec.get("lamb") else 17, 5)
    curl = 0.5 - np.clip(lumps, 0, 1)
    c.colour = c.colour * (1 + 0.42 * curl + 0.16 * c.noise(0.05, 2, True))[:, None]
    c.lay("#b3a285", step(-0.1, -0.8, c.up), 0.6)
    c.lay("#a6967c", step(0.42, 0.3, c.z), 0.35)
    c.lay(face, 1 - wool)
    c.lay("#4a403a" if face == "#2c2723" else "#cbb9a4", (1 - wool) * c.on("Head") * step(0.0, 0.8, c.up), 0.35)
    c.relief = wool * (0.03 if not spec.get("lamb") else 0.02) * curl
    c.rough = c.rough * wool + 0.8 * (1 - wool)
    c.bare = 1 - wool
    c.skin("#1a1512", c.on("Paw") * step(0.05, 0.03, c.z), 0.55)
    c.skin("#5b463f" if face == "#2c2723" else "#c79a8c", c.ahead(0.86, 0.97), 0.5)
    c.eye(*spec["eye"], 0.017, iris="#b08a3c")


def goat_coat(c, spec):
    c.flat("#d9cdb6")
    brown = step(0.0, 0.05, c.noise(0.35, 8, octaves=2) + 0.12) * c.on("Body", "Spine", "Chest", "Shoulder") * step(0.35, 0.5, c.z)
    c.lay("#7a5234", np.maximum(brown, c.on("Neck", "Neck2")), 0.85)
    c.lay("#4d3524", c.on("Head") * step(0.03, 0.045, c.y) * step(-0.8, 0.2, c.up), 0.5)
    c.lay("#3a2a1f", step(0.018, 0.006, c.y) * step(0.3, 0.8, c.up) * step(0.45, 0.55, c.z), 0.8)
    legs_dark(c, "#4d3524", 0.02, 0.3, 0.75)
    c.lay("#e9dfca", step(-0.2, -0.7, c.up) * step(0.4, 0.5, c.z), 0.6)
    c.fur(0.4, 0.3)
    c.lay("#efe7d6", c.tag("beard"), 0.9)
    c.skin("#6b5d4c", c.tag("horn"), 0.5)
    c.skin("#1d1713", c.tag("Hooves"), 0.55)
    c.lay("#b98a7e", c.ahead(0.86, 0.97), 0.7)
    c.eyes("#6b4a20", white="#8a6a3a", lid="#a8937a")


def pig_coat(c, spec):
    c.flat("#d59a8c")
    c.lay("#b97668", step(0.3, 0.9, c.up), 0.25)
    c.lay("#e5b6a6", step(-0.2, -0.8, c.up), 0.5)
    c.lay("#c27f72", c.on("Ear"), 0.6)
    c.lay("#8a6a58", step(0.05, 0.25, c.noise(0.3, 11)) * step(0.55, 0.25, c.z), 0.45)  # dried mud
    c.fur(0.12, 0.14)
    c.skin("#c87f76", c.ahead(0.9, 0.96), 0.45)
    c.skin("#4a3a33", c.on("Paw") * step(0.07, 0.05, c.z), 0.55)
    c.rough = np.minimum(c.rough, 0.75)
    c.eye(*spec["eye"], 0.018)


def cat_coat(c, spec):
    """A mackerel tabby, or a black cat with white feet (``coat_colours``: body, stripes, pale parts)."""
    body, stripe, pale = spec["coat_colours"]
    c.flat(body)
    bars = np.sin((c.x * 26 + 0.9 * c.noise(0.2, 6, True)) * math.pi)
    c.lay(stripe, step(0.15, 0.6, bars) * step(0.2, 0.32, c.z) * c.on("Body", "Spine", "Chest", "Shoulder"), 0.75)
    rings = np.sin(c.z * 38 * math.pi)
    c.lay(stripe, step(0.1, 0.6, np.sin(c.z * 34 * math.pi)) * c.on("Leg", "Shin", "Neck"), 0.55)
    c.lay(stripe, step(0.0, 0.5, rings) * c.on("Tail"), 0.7)
    c.lay(stripe, step(0.03, 0.012, c.y) * step(0.3, 0.8, c.up) * c.on("Body", "Spine", "Chest", "Neck"), 0.8)
    c.lay(stripe, c.on("Head") * step(0.1, 0.6, np.sin(c.y * 75 * math.pi)) * step(0.0, 0.5, c.up), 0.5)
    c.lay(pale, step(-0.2, -0.75, c.up) * step(0.1, 0.2, c.z), 0.7)
    c.lay(pale, np.maximum(c.tag("White.002"), c.on("Paw")), 0.9)
    c.lay(pale, c.ahead(0.45, 0.85), 0.75)
    c.lay(pale, c.on("Chest", "Neck") * step(0.1, 0.7, c.facing), 0.6)
    c.fur(0.25, 0.2)
    c.lay("#c98a80", c.on("Ear") * step(0.2, 0.8, c.facing), 0.6)
    c.skin("#b8736c", c.ahead(0.94, 1.0), 0.5)
    c.eye(*spec["eye"], 0.028, iris="#8f9a3a")


def hen_coat(c, spec):
    """A russet hen, or by ``coat_colours`` (body, hackle, wing, tail) another breed."""
    body, hackle, wing, tail = spec["coat_colours"]
    c.flat(body)
    rows = np.sin((c.x * 30 + 0.35 * np.sin(c.z * 60)) * math.pi)
    c.lay(hackle, c.on("Neck", "Neck2", "Neck3", "Head") * step(0.5, 0.75, c.z), 0.85)
    c.lay(wing, c.tag("wing"), 0.9)
    c.lay(tail, c.tag("tail") * step(-0.3, -0.42, c.x), 0.95)
    c.lay(hackle, step(-0.1, -0.8, c.up) * c.tag("feather"), 0.35)
    c.colour = c.colour * (1 + 0.2 * np.clip(rows, -0.6, 0.6) * c.tag("feather", "wing"))[:, None]
    c.fur(0.5, 0.35)
    bird_bare(c, spec, "#c9a24a", "#c9983e", iris="#c4702a")
    c.skin("#b3201c", np.maximum(c.tag("comb"), 0.9 * c.near(c.by_head(0.35, 0.02)[0], 0.05, c.by_head(0.35, 0.02)[1], 0.055) * (1 - c.tag("bill"))), 0.55)
    c.eye(*spec["eye"], 0.02, iris="#c4702a", rim="#7c1a16")


def bird_bare(c, spec, bill, leg, iris):
    c.skin(bill, c.tag("bill"), 0.45)
    c.skin(leg, c.tag("leg"), 0.6)


def chick_coat(c, spec):
    c.flat("#f4d468")
    c.lay("#d9a94c", step(0.2, 0.9, c.up) * step(0.02, 0.09, 0.09 - c.y + 0.02), 0.3)
    c.lay("#fae9a8", step(-0.1, -0.8, c.up), 0.6)
    c.lay("#e6bf58", c.tag("wing", "tail"), 0.6)
    c.fur(0.18, 0.16)
    bird_bare(c, spec, "#c98a4a", "#c98a4a", None)
    c.eye(*spec["eye"], 0.034, iris="#120d0a", rim="#c9a040")


def camel_coat(c, spec):
    """A dromedary: sand-coloured, the hump, throat and crown shaggy and darker."""
    c.flat("#bf9560")
    c.lay("#a67b4a", step(0.0, 0.8, c.up) * step(0.5, 0.65, c.z), 0.5)
    c.lay("#8a6238", np.maximum(step(0.7, 0.78, c.z) * c.on("Body", "Spine", "Chest"), c.on("Neck", "Neck2") * step(0.1, 0.8, -c.up)), 0.75)
    c.lay("#8a6238", c.on("Head") * step(0.2, 0.7, c.up) * step(0.35, 0.1, c.muzzle), 0.7)
    c.lay("#d9bd8d", step(-0.2, -0.8, c.up) * step(0.4, 0.5, c.z), 0.6)
    c.lay("#a98553", c.on("Shin", "Paw"), 0.4)
    c.fur(0.4, 0.3)
    c.lay("#6b4a2a", c.on("Tail3"), 0.8)
    c.skin("#7a5b40", c.ahead(0.86, 0.97), 0.6)
    c.skin("#5a4532", c.on("Paw") * step(0.03, 0.015, c.z), 0.6)
    c.eyes("#20140c")


def crow_coat(c, spec):
    c.flat("#1c1d22")
    c.lay("#2c3140", step(0.1, 0.9, c.up), 0.5)
    c.lay("#14151a", c.tag("wing", "tail"), 0.7)
    rows = np.sin((c.x * 34 + 0.3 * np.sin(c.y * 70)) * math.pi)
    c.colour = c.colour * (1 + 0.3 * np.clip(rows, -0.6, 0.6) * c.tag("feather", "wing", "tail"))[:, None]
    c.fur(0.4, 0.35)
    c.rough = c.rough * 0.62
    bird_bare(c, spec, "#17171a", "#1a1a1d", None)
    c.eye(*spec["eye"], 0.03, iris="#0a0807", rim="#26262c")


def goose_coat(c, spec):
    """A white farm goose with an orange bill and feet."""
    c.flat("#ece8dd")
    c.lay("#cfc9ba", c.tag("wing") * step(-0.1, -0.35, c.x), 0.45)
    c.lay("#d8d2c4", step(0.1, -0.8, c.up), 0.35)
    rows = np.sin((c.x * 22 + 0.4 * np.sin(c.z * 40)) * math.pi)
    c.colour = c.colour * (1 + 0.1 * np.clip(rows, -0.6, 0.6) * c.tag("feather", "wing"))[:, None]
    furrow = np.sin(c.z * 70 * math.pi) * c.on("Neck2", "Neck3")
    c.colour = c.colour * (1 + 0.06 * furrow)[:, None]
    c.fur(0.22, 0.18)
    bird_bare(c, spec, "#d9822e", "#d17a2a", None)
    c.eye(*spec["eye"], 0.013, iris="#3a5a78", rim="#d9822e")


# ---------------------------------------------------------------- the animals

UAA = "quaternius.ultimate-animated-animals-"
HOOFED, PAWED = "hoofed-quadruped", "pawed-quadruped"


def udder(obj, places, tags, height):
    x, z = places["ShoulderHL"][0].x + 0.12 * height, 0.43 * height
    r = 0.075 * height
    BODIES.add_piece(obj, [BODIES.ring((x, 0, z + 0.08 * height), (0, 0, -1), r, r * 1.15, 8, Vector((1, 0, 0))), BODIES.ring((x, 0, z), (0, 0, -1), r, r * 1.2, 8, Vector((1, 0, 0))),
                           BODIES.ring((x, 0, z - 0.035 * height), (0, 0, -1), r * 0.7, r * 0.8, 8, Vector((1, 0, 0)))], {"Body": 1.0}, "udder", tags, caps=(False, True))
    for dx in (-0.032, 0.032):
        at = Vector((x + dx * height, 0.028 * height, z - 0.03 * height))
        BODIES.add_piece(obj, BODIES.horn([at, at - Vector((0, 0, 0.032 * height))], [0.011 * height, 0.008 * height], 4), {"Body": 1.0}, "udder", tags, mirror=True, caps=(False, True))


def goat_parts(obj, places, tags, height):
    head, nose = places["Head"]
    top = Vector((head.x + 0.02 * height, 0.03 * height, head.z + 0.045 * height))
    curve = [top, top + Vector((-0.035, 0.012, 0.07)) * height, top + Vector((-0.095, 0.03, 0.115)) * height, top + Vector((-0.16, 0.05, 0.12)) * height]
    BODIES.add_piece(obj, BODIES.horn(curve, [0.021 * height, 0.017 * height, 0.011 * height, 0], 5), {"Head": 1.0}, "horn", tags, mirror=True, caps=(False, False))
    chin = head.lerp(nose, 0.72) - Vector((0, 0, 0.055 * height))
    BODIES.add_piece(obj, BODIES.horn([chin, chin + Vector((-0.01, 0, -0.045)) * height, chin + Vector((-0.024, 0, -0.085)) * height], [(0.022 * height, 0.02 * height), (0.016 * height, 0.016 * height), 0], 5),
                     {"Jaw": 1.0}, "beard", tags, caps=(False, False))


def wool_tail(obj, places, tags, height):
    a, b, c, d = places["Tail"][0], places["Tail2"][0], places["Tail3"][0], places["Tail3"][1]
    joints = {0: {"Tail": 1.0}, 1: {"Tail": 0.5, "Tail2": 0.5}, 2: {"Tail2": 0.5, "Tail3": 0.5}, 3: {"Tail3": 1.0}}
    at = lambda p: joints[min(range(4), key=lambda i: (p - (a, b, c, d)[i]).length)]
    r = 0.03 * height
    BODIES.add_piece(obj, BODIES.horn([a, b, c, d], [r, 1.2 * r, 1.1 * r, 0], 6), at, "wool", tags, caps=(False, False))


def antlers(obj, places, tags, height):
    """A red stag's antlers: a beam sweeping out and back up with three tines."""
    head, _ = places["Head"]
    base = Vector((head.x + 0.005 * height, 0.028 * height, head.z + 0.04 * height))
    p = lambda x, y, z: base + Vector((x, y, z)) * height
    parts = [([p(0, 0, 0), p(-0.05, 0.05, 0.08), p(-0.09, 0.12, 0.17), p(-0.07, 0.16, 0.27), p(-0.02, 0.17, 0.36)], [0.014, 0.012, 0.011, 0.009, 0]),
             ([p(-0.012, 0.012, 0.02), p(0.05, 0.03, 0.045), p(0.085, 0.04, 0.09)], [0.009, 0.007, 0]),
             ([p(-0.075, 0.09, 0.13), p(-0.01, 0.12, 0.16), p(0.02, 0.13, 0.21)], [0.008, 0.006, 0]),
             ([p(-0.078, 0.15, 0.25), p(-0.12, 0.17, 0.31), p(-0.12, 0.18, 0.37)], [0.008, 0.006, 0])]
    for points, radii in parts:
        BODIES.add_piece(obj, BODIES.horn(points, [r * height for r in radii], 5), {"Head": 1.0}, "antler", tags, mirror=True, caps=(False, False))


FARM = "quaternius.farm-animals-"
PACK_LIMBS = {leg + s: (f"{p}UpLeg.{s}", f"{p}LowLeg.{s}", f"{p}Foot.{s}") for leg, p in (("F", "Front"), ("H", "Back")) for s in "LR"}
SPECIES = {
    "cow": {"source": UAA + "cow-glb/Cow.glb", "from": "uaa", "source_height": 1.55, "height": 1.5, "profile": HOOFED, "mass": 600, "ear": ((0.61, 0.08, 0.908), (0.602, 0.25, 0.92)), "ear_reach": 0.042,
            "attacks": ("Butt", "Kick"), "call": (20, 15, 1.5), "heft": 1.0, "walk": "Walk", "swish": 18, "stride": 0.95, "tempo": {"Walk": (0.85, 0.97), "Canter": (0.85, 0.95), "Gallop": (0.72, 0.9)},
            "coat": cow_coat, "lean": 0.7, "asymmetric": True, "pied": 21, "fur": (0.04, 0.12, 21), "relief": 0.0015, "parts": udder},
    "horse": {"source": UAA + "horse-glb/Horse.glb", "from": "uaa", "source_height": 1.8, "height": 1.95, "profile": HOOFED, "mass": 500,
              "lies": "equid", "attacks": ("Kick",), "call": (22, 20, 1.3), "tremble": 5, "heft": 0.45, "walk": "Walk", "swish": 16, "stride": 0.94, "graze": {"head": 30, "stagger": 0.2, "lean": 4}, "carriage": {"neck": 6, "head": 4},
              "coat": horse_coat, "cloven": False, "lean": 0.55, "coat_colours": ("#7d4524", "#5a2f18", "#8f5a34", "#1b1412", "#15100e", "#2a1d18"), "star": True, "fur": (0.035, 0.12, 31), "relief": 0.0012},
    "donkey": {"source": UAA + "donkey-glb/Donkey.glb", "from": "uaa", "source_height": 1.4, "height": 1.35, "profile": HOOFED, "mass": 180,
               "lies": "equid", "attacks": ("Kick",), "call": (26, 24, 1.6), "tremble": 2, "heft": 0.45, "walk": "Walk", "swish": 14, "stride": 0.92, "graze": {"head": 30, "stagger": 0.18}, "ears_back": 0,
               "coat": horse_coat, "cloven": False, "lean": 0.55, "coat_colours": ("#8b8078", "#6d635d", "#d3cabb", "#3a322e", "#2a2421", "#d8cfc0"), "cross": 0.17, "fur": (0.04, 0.12, 41), "relief": 0.002},
    "sheep": {"source": FARM + "sheep-blend/Sheep.blend", "from": "farm", "source_height": 1.0, "height": 0.95, "profile": HOOFED, "mass": 70, "smooth": 0.85, "limbs": PACK_LIMBS,
              "joints": {"trunk": ((-0.42, 0.64), (-0.15, 0.64), (0.08, 0.64), (0.26, 0.69), (0.33, 0.77), (0.38, 0.83), (0.43, 0.89), (0.67, 0.745)),
                         "F": ((0.16, 0.15, 0.72), (0.125, 0.2, 0.43), (0.18, 0.2, 0.27), (0.15, 0.2, 0.085)), "H": ((-0.42, 0.15, 0.63), (-0.35, 0.17, 0.43), (-0.55, 0.169, 0.33), (-0.515, 0.17, 0.085)),
                         "tail": ((-0.655, 0.75), (-0.695, 0.65), (-0.705, 0.55), (-0.705, 0.45)), "ear": ((0.44, 0.07, 0.95), (0.316, 0.115, 0.99))}, "ear_reach": 0.04,
              "call": (12, 15, 0.8), "tremble": 7, "heft": 0.45, "walk": "Walk", "swish": 8, "stride": 0.92, "graze": {"head": 38, "stagger": 0.18, "chew": 9}, "gaze": 40,
              "coat": sheep_coat, "anatomy": 0.5, "lean": 0.0, "streaks": 0.25, "eye": (0.29, 0.031), "fur": (0.03, 0.05, 51), "relief": 0.0, "parts": wool_tail},
    "pig": {"source": FARM + "pig-blend/Pig.blend", "from": "farm", "source_height": 0.8, "height": 0.78, "profile": HOOFED, "mass": 120, "smooth": 0.85, "limbs": PACK_LIMBS,
            "joints": {"trunk": ((-0.5, 0.5), (-0.2, 0.51), (0.05, 0.52), (0.25, 0.52), (0.34, 0.54), (0.42, 0.55), (0.5, 0.55), (0.85, 0.41)),
                       "F": ((0.27, 0.13, 0.56), (0.245, 0.2, 0.33), (0.31, 0.206, 0.18), (0.292, 0.206, 0.065)), "H": ((-0.5, 0.14, 0.5), (-0.43, 0.17, 0.32), (-0.615, 0.175, 0.19), (-0.59, 0.175, 0.065)),
                       "tail": ((-0.7, 0.58), (-0.78, 0.6), (-0.835, 0.66), (-0.77, 0.7)), "ear": ((0.51, 0.1, 0.645), (0.765, 0.155, 0.545))}, "ear_reach": 0.055, "tail_box": (-0.72, 0.5),
            "attacks": ("Bite",), "lies": "pig", "call": (8, 12, 0.7), "tremble": 6, "heft": 0.75, "walk": "Walk", "swish": 10, "stride": 0.95, "graze": {"head": 36, "stagger": 0.1, "chew": 10, "sink": 0.02, "lean": 5}, "gaze": 26, "shape": {"trunk": (0.94, 1.0)},
            "coat": pig_coat, "lean": 0.35, "eye": (0.42, 0.06), "fur": (0.02, 0.08, 61), "relief": 0.001},
    "dog": {"source": UAA + "shibainu-glb/ShibaInu.glb", "from": "uaa", "source_height": 0.56, "height": 0.56, "profile": PAWED, "mass": 14,
            "net": {"small": True, "tail": (0.05, 0.24, 0.43, 0.62, 0.81)}, "heft": 0.1, "barks": 2, "call": (12, 24, 0.2), "wag": 34, "walk": "Walk", "rotary": True, "swish": 26, "graze": {"head": 30, "stagger": 0.12}, "tail_lift": 0.4,
            "coat": dog_coat, "coat_colours": ("#a86c39", "#7d4a24", "#ece0ca", "#6b4022"), "fur": (0.018, 0.05, 71), "relief": 0.0022},
    "cat": {"source": "quaternius.animal-pack-vol2.cat-blend/Cat.blend", "from": "farm", "turned": 0.0, "source_height": 0.42, "height": 0.42, "profile": PAWED, "mass": 4.5,
            "limbs": {"FL": ("Bone.017", "Bone.018", "Bone.019"), "FR": ("Bone.014", "Bone.015", "Bone.016"), "HL": ("Bone.008", "Bone.009", "Bone.010"), "HR": ("Bone.011", "Bone.012", "Bone.013")},
            "net": {"small": True, "tail": (0.06, 0.35, 0.65, 0.93)}, "tail_groups": ("Bone.004", "Bone.005", "Bone.006", "Bone.007"),
            "joints": {"trunk": ((-0.16, 0.205), (-0.06, 0.2), (0.02, 0.197), (0.08, 0.205), (0.105, 0.22), (0.13, 0.232), (0.155, 0.242), (0.267, 0.232)),
                       "F": ((0.078, 0.03, 0.222), (0.092, 0.037, 0.155), (0.062, 0.038, 0.115), (0.072, 0.038, 0.03)), "H": ((-0.162, 0.04, 0.19), (-0.13, 0.052, 0.13), (-0.203, 0.055, 0.073), (-0.222, 0.05, 0.022)),
                       "tail": ((-0.205, 0.225), (-0.235, 0.295), (-0.25, 0.355), (-0.254, 0.418)), "ear": ((0.18, 0.034, 0.28), (0.194, 0.043, 0.327))}, "ear_reach": 0.02,
            "heft": 0.0, "walk": "Walk", "rotary": True, "supple": 1.3, "call": (10, 15, 0.7), "swish": 24, "stride": 0.95, "graze": {"head": 24, "stagger": 0.08}, "tail_lift": 0.2,
            "tail_hang": (-22, -8, 6), "tail_down": 75, "shape": {"leg": (1.14, 0.95)}, "coat": cat_coat, "anatomy": 0.8, "coat_colours": ("#8a7a66", "#3a3028", "#e6ddce"), "eye": (0.68, 0.044), "fur": (0.012, 0.03, 81), "relief": 0.0015},
    "deer": {"source": UAA + "deer-glb/Deer.glb", "from": "uaa", "source_height": 1.45, "height": 1.4, "profile": HOOFED, "mass": 90,
             "heft": 0.15, "walk": "Walk", "rotary": True, "supple": 0.7, "swish": 12, "graze": {"head": 34, "stagger": 0.16}, "gaze": 60,
             "coat": deer_coat, "fur": (0.04, 0.13, 91), "relief": 0.004},
    "wolf": {"source": UAA + "wolf-glb/Wolf.glb", "from": "uaa", "source_height": 0.95, "height": 0.92, "profile": PAWED, "mass": 40, "call": (38, 17, 2.4), "ear": ((0.79, 0.085, 0.85), (0.856, 0.126, 0.997)), "ear_reach": 0.045,
             "heft": 0.2, "walk": "Walk", "rotary": True, "swish": 10, "graze": {"head": 28, "stagger": 0.12}, "carriage": {"neck": 6, "head": 2},
             "tail_hang": (-52, -8, 14), "coat": wolf_coat, "fur": (0.03, 0.09, 101), "relief": 0.006},
    "fox": {"source": UAA + "fox-glb/Fox.glb", "from": "uaa", "source_height": 0.5, "height": 0.48, "profile": PAWED, "mass": 6,
            "heft": 0.05, "walk": "Walk", "rotary": True, "swish": 10, "graze": {"head": 28, "stagger": 0.12},
            "net": {"small": True}, "tail_hang": (-30, 2, 8), "coat": fox_coat, "fur": (0.018, 0.05, 111), "relief": 0.004},
}


def kin(base, **changes):
    return {**SPECIES[base], "kin": base, **changes}


SPECIES.update({
    # A calf is not a small cow: long legs under a short, narrow barrel, a big head with a short muzzle, no horns, no udder.
    "calf": kin("cow", height=0.98, mass=60, heft=0.2, pied=33, parts=None, hornless=True, swish=26, stride=0.9, tempo={},
                shape={"trunk": (0.86, 0.8), "neck": (0.85, 0.78), "Head": (0.84, 0.98), "leg": (1.13, 0.86), "Paw": (0.95, 1.0), "tail": (0.8, 0.8)}, relief=0.003, idle=5.0),
    "cow-brown": kin("cow", pied=None),
    "lamb": kin("sheep", height=0.52, mass=9, heft=0.0, lamb=True, face="#cfc0a8", graze={"head": 58, "stagger": 0.24, "lean": 8, "sink": 0.08, "chew": 9}, parts=wool_tail, stride=0.86, swish=26,
                net={"small": True}, shape={"trunk": (0.84, 0.72), "neck": (0.95, 0.75), "Head": (0.84, 1.0), "leg": (1.2, 0.85), "tail": (1.15, 1.0)}, eye=(0.33, 0.035), relief=0.0),
    "goat": kin("deer", asymmetric=True, height=0.92, mass=55, heft=0.25, rotary=False, supple=1.0, swish=18, parts=goat_parts, coat=goat_coat, stride=0.92, gaze=50,
                shape={"trunk": (0.96, 1.08), "neck": (0.8, 1.05), "Head": (1.0, 1.05), "leg": (0.84, 1.12), "Ear": (1.0, 0.9)}, fur=(0.03, 0.09, 121), relief=0.004),
    # A shepherd's dog from the wolf: stockier, a shorter ruff, the black saddle.
    "dog-shepherd": kin("wolf", wag=26, barks=2, call=(12, 24, 0.2), height=0.68, mass=32, swish=24, tail_hang=(-58, -6, 22), coat=dog_coat, coat_colours=("#a9743f", "#1f1a18", "#c99a63", "#2a211c"), saddle=True, tail_lift=0.6,
                        shape={"trunk": (0.97, 0.95), "leg": (1.02, 1.0), "neck": (1.0, 0.92)}, relief=0.004),
    # A small terrier from the village dog: short legs, a big head, a pale rough coat.
    "dog-small": kin("dog", height=0.34, mass=7, heft=0.0, coat_colours=("#d9cbb0", "#b49a72", "#efe6d4", "#7a5a3a"), stride=0.95,
                     shape={"leg": (0.74, 1.05), "Head": (1.02, 1.05), "neck": (0.85, 1.0), "tail": (0.8, 1.0)}, relief=0.003, fur=(0.02, 0.05, 131)),
    "stag": kin("deer", height=1.95, mass=190, heft=0.35, parts=antlers, stride=0.96, gaze=45, shape={"neck": (0.95, 1.35), "trunk": (1.0, 1.08), "leg": (0.96, 1.08)}, whole_height=True),
})


SPECIES.update({
    "chicken": {"from": "bird", "bird": "chicken", "height": 0.42, "profile": "bird", "mass": 2.4, "heft": 0.2, "breaths": 0.6, "walk": "Walk",
                "scratches": True, "call": (14, 18, 0.16, 4),
                "coat": hen_coat, "coat_colours": ("#9a5526", "#b9763a", "#7a3f1c", "#2f2019"), "eye": (0.3, 0.043), "fur": (0.02, 0.04, 141), "relief": 0.002},
})
SPECIES["chick"] = kin("chicken", bird="chick", height=0.12, mass=0.06, heft=0.0, coat=chick_coat, eye=(0.5, 0.1), fur=(0.006, 0.012, 151), relief=0.0010, peck={"lean": 22, "head": 40, "rise": 0.12})


def hump(obj, places, tags, height):
    x = places["Spine"][0].x + 0.35 * (places["Body"][0].x - places["Spine"][0].x)
    top = max(v.co.z for v in obj.data.vertices if abs(v.co.x - x) < 0.05 * height)
    BODIES.bulge(obj, (x, 0, top, 0.24 * height, 0.13 * height, 0.12 * height, 0.15 * height, (0, 0, 1)))


SPECIES.update({
    "camel": kin("horse", height=2.25, mass=480, heft=0.7, walk="Amble", trot="Pace", coat=camel_coat, parts=hump, cloven=True, star=False, lies="ruminant", attacks=("Bite", "Kick"), call=(14, 18, 1.8), tremble=4, swish=8,
                 stride=0.98, carriage={"neck": 9, "head": -4}, graze={"head": 34, "stagger": 0.18}, fur=(0.05, 0.12, 161), relief=0.006, lean=0.5,
                 shape={"trunk": (0.84, 0.95), "neck": (1.3, 0.72), "Head": (0.86, 0.82), "leg": (1.1, 0.95), "Paw": (0.9, 1.25), "tail": (0.62, 0.5), "Ear": (0.55, 0.8)}),
    "goose": {"from": "bird", "bird": "goose", "height": 0.8, "profile": "bird", "mass": 5, "heft": 0.5, "breaths": 0.5, "walk": "Walk", "flies": True, "beat": 4.2, "cruise": 15.0, "level": 4.0, "stretch": 74, "ahead": 4, "tail_level": 0,
              "call": (16, 20, 0.35, 2), "peck": {"lean": 16, "head": 40, "rise": 0.12}, "coat": goose_coat, "eye": (0.22, 0.032), "fur": (0.03, 0.06, 171), "relief": 0.003},
    "crow": {"from": "bird", "bird": "crow", "height": 0.21, "profile": "bird", "mass": 0.5, "heft": 0.0, "breaths": 0.8, "walk": "Walk", "flies": True, "beat": 4.6, "cruise": 10.0, "level": 6.0, "stretch": 24, "ahead": 2, "tail_level": 0,
             "call": (4, 24, 0.24, 3), "peck": {"lean": 30, "head": 44, "rise": 0.2}, "coat": crow_coat, "eye": (0.3, 0.05), "fur": (0.01, 0.022, 181), "relief": 0.0009},
})


# ---------------------------------------------------------------- building

def body_of(spec, source_path):
    """The fitted, reshaped game mesh with its joints' places and its faces' tags."""
    obj, places, tags = {"uaa": BODIES.from_uaa, "farm": BODIES.from_farm, "bird": BIRDS.build}[spec["from"]](source_path if spec["from"] != "bird" else spec["bird"], spec)
    if spec.get("hornless"):
        BODIES.without(obj, tags, ("Horns",))
    places = BODIES.reshaped(obj, places, spec, spec["profile"])
    height = spec["height"]
    if spec.get("parts"):
        spec["parts"](obj, places, tags, height)
    BODIES.tidy(obj)
    return obj, places, tags


def wear(name, spec, obj, armature, places, tags, size, samples):
    """Sculpt and paint a dense copy of the animal and bake it onto a game mesh of few triangles: one material, one atlas. A bird is
    built with few triangles and is its own game mesh."""
    high = BAKE.duplicate(obj, f"{name}.high")  # before the unwrapping, which forgets the regions
    if spec["from"] == "bird":
        low = obj
        BAKE.unwrap([low], 0.006)
    else:
        low = SKINS.game_mesh(obj, places, tags, spec)
    BAKE.note_curve(high)
    count = sum(len(p.vertices) - 2 for p in obj.data.polygons)
    levels = max(2, min(5, round(math.log(170000 / count, 4))))
    BAKE.apply_modifier(high, "SUBSURF", levels=levels, render_levels=levels, subdivision_type="SIMPLE")
    BAKE.round_out(high, 0.8)
    coat = Coat(high, armature, tags, spec)
    spec["coat"](coat, spec)
    coat.lay("#120c09", coat.ink, lit=False)
    streaks = (1 + (0.2 * coat.hair + 0.12 * coat.locks) * spec.get("streaks", 1.0) * (1 - coat.bare))[:, None]
    BAKE.displace(high, coat.relief * coat.height + spec["relief"] * (1.7 * coat.clumps + 1.0 * coat.locks + 0.4 * coat.hair) * (1 - coat.bare))
    BAKE.paint(high, np.clip(coat.colour * streaks, 0.003, 1), np.clip(coat.rough, 0.2, 1), ao=False, openness=coat.openness)
    for o in (low, high):
        for polygon in o.data.polygons:
            polygon.use_smooth = True
    BAKE.triangulate(low)
    high.data.materials.clear()
    high.data.materials.append(BAKE.high_material(f"{name}_bake", "smooth"))
    part = BAKE.Part(name, high, low, "smooth", None, None)
    part.sculpted = True
    material = BAKE.bake([part], f"animal-{name}", size, samples, (0.012 if low is obj else 0.055) * spec["height"], occlusion=True)
    material.use_backface_culling = True
    bpy.data.objects.remove(high, do_unlink=True)
    if low is not obj:
        SKINS.settle_uvs(low)
        bpy.data.objects.remove(obj, do_unlink=True)
    BAKE.limit_weights(low)
    return low


def make(name, source_path, bake_size=0, bake_samples=8, only=None):
    """Build ``name`` with its clips; returns what the catalogue needs to know."""
    spec = SPECIES[name]
    scene = bpy.context.scene
    noise.seed_set(1)
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj)
    scene.render.fps, scene.render.fps_base = R.RATE, 1.0
    obj, places, tags = body_of(spec, source_path)
    armature = R.build_rig("AnimalArmature", spec["profile"], places, scene.collection)
    obj.name = obj.data.name = name
    for polygon in obj.data.polygons:
        polygon.use_smooth = True
    if bake_size:
        obj = wear(name, spec, obj, armature, places, tags, bake_size, bake_samples)
    elif spec["from"] != "bird":
        obj = SKINS.game_mesh(obj, places, tags, spec)
    if "region" in obj.data.attributes:
        obj.data.attributes.remove(obj.data.attributes["region"])
    obj.name = obj.data.name = name
    obj.modifiers.new("Armature", "ARMATURE").object = armature
    obj.parent = armature
    controls = R.add_controls(armature, spec["profile"])
    roof = BIRDS.BIRDS[spec["bird"]].get("roof", 30.0) if spec["from"] == "bird" else 0.0
    performer = R.Performer(armature, spec["profile"], controls, obj, lambda side, *wing: BIRDS.fold(side, *wing, roof=roof))
    performer.hang = spec.get("tail_hang", performer.hang)
    facts = {}
    for clip, poses, found in CLIPS.perform(spec, performer, only):
        played = performer.play(poses, found["loop"])
        R.write_action(armature, clip, played, found.get("joints"))
        found.update(sunk=round(float(played["sunk"]), 4), short=round(float(played["short"]), 4))
        facts[clip] = found
    R.drop_controls(armature, controls)
    first = bpy.data.actions[next(iter(facts))]
    armature.animation_data_create().action = first  # the exporter looks for actions only on an object that plays one
    armature.animation_data.action_slot = first.slots[0]
    root = bpy.data.objects.new(f"animal.{name}", None)
    scene.collection.objects.link(root)
    armature.parent = root
    root.rotation_euler = (0, 0, math.radians(-90))
    bpy.context.view_layer.update()
    gltf = lambda p: [round(p.y, 4), round(p.z, 4), round(p.x, 4)]  # +X forward here, +Z in the file; +Y left, +X there
    return {"animal": name, "profile": spec["profile"], "height": spec["height"], "massKg": spec["mass"], "hipHeight": round(performer.size, 4), "clips": facts,
            "joints": [joint for joint, _ in R.PROFILES[spec["profile"]]["joints"]], "parents": {joint: parent for joint, parent in R.PROFILES[spec["profile"]]["joints"]},
            "feet": {leg: gltf(performer.tail[f"Paw{leg}"]) for leg in performer.legs}, "bends": {leg: R.PROFILES[spec["profile"]]["bend"][leg[0]] for leg in performer.legs},
            "sockets": {"muzzle": gltf(places["Head"][1]), "back": gltf(places["Spine"][0]) if "Spine" in places else gltf(places["Body"][0])},
            "triangles": sum(len(p.vertices) - 2 for p in obj.data.polygons)}


def export(path):
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True, export_normals=True, export_tangents=True,
        export_animations=True, export_animation_mode="ACTIONS", export_force_sampling=False, export_optimize_animation_size=False,
        export_optimize_animation_keep_anim_armature=True, export_skins=True, export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
