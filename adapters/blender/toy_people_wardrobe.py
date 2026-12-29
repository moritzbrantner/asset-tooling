"""The toy people's heads, hair, clothes and shoes (docs/toy-people.md#parts), as parts laid by ``toy_people_shapes.py``.

A recipe declares this file as the Python input ``wardrobe`` and calls ``bind(shapes)``. ``PARTS`` maps every part's name to the function that
lays it on a build. Parts of one kind (a head, a top, bottoms, shoes) replace each other; the kinds cover the body without skin under cloth, and
what goes over something else (``over.*``, hats, bags) lies a few millimetres outside it on the same weights, so nothing comes through in motion.
"""
import math

S = None
PARTS = {}


def bind(shapes):
    global S
    S = shapes


def part(name):
    def keep(make):
        PARTS[name] = make
        return make
    return keep


# -- heads -----------------------------------------------------------------------------------------------------------------

DARK = "#2b1d1a"
FACES = ("smile", "grin", "calm", "old", "freckles", "stubble", "gruff", "laugh")
FLAT_UV = ((.5, .5),) * 4


def head(p, face):
    rig, skull = p.rig, S.Skull(p.rig, p.build["head"])
    size, neck, k = skull.size, rig.at["neck_01"], rig.size
    # The neck goes up into the head; the head is rows of points by elevation.
    p.tube([S.Ring((0, neck[1] - .035 * k, neck[2]), .058 * k, .056 * k, {"spine_03": .5, "neck_01": .5}),
            S.Ring((0, skull.at(0, -90)[1] + .02 * size, neck[2] + .006 * k), .052 * k, .050 * k, {"neck_01": .5, "Head": .5})], 8)
    n = p.sides(16, 8)
    rows = [e for e, extra in ((-66, 0), (-46, 1), (-28, 0), (-10, 1), (8, 0), (27, 1), (47, 0), (68, 1)) if not (extra and p.level)]
    azimuths = [-180 + 360 * i / n for i in range(n)]
    grid = [[p.add(skull.at(a, e), skull.weights) for a in azimuths] for e in rows]
    chin, crown = p.add(skull.at(0, -90), skull.weights), p.add(skull.at(0, 90), skull.weights)

    def lay(corners, middle):
        # The face is one picture, laid on the front half from ahead.
        on = abs(middle) < 80
        places = []
        for c in corners:
            x, y, _ = S.sub(p.points[c], skull.middle)
            places.append((.5 + x / (.50 * size), .5 + (y + .035 * size) / (.50 * size)) if on else (.5, .5))
        p.face(corners, places, "skin", f"face.{face}" if on else "plain")
    for i in range(n):
        j, middle = (i + 1) % n, azimuths[i] + 180 / n
        lay((chin, grid[0][j], grid[0][i]), middle)
        for a, b in zip(grid, grid[1:]):
            lay((a[i], a[j], b[j], b[i]), middle)
        lay((grid[-1][i], grid[-1][j], crown), middle)
    # Eyes: dark buttons with a light in them, all on the ``eyes`` joint, which closes them by going flat.
    for side in (1, -1):
        a, e = skull.toward(.088 * side, -.026)
        at, normal = skull.at(a, e, -.004), skull.normal(a, e)
        if p.level < 2:
            p.dome(S.add(at, (.0015 * side * size, 0, 0)), normal, (0, 1, 0), .0325 * size, .0440 * size, .0125 * size, {"eyes": 1}, "#ffffff", sides=10, rings=((1, .5),))
        p.dome(at, normal, (0, 1, 0), .0245 * size, .0365 * size, .0175 * size, {"eyes": 1}, DARK, sides=10, rings=((1, .62),))
        if p.level < 2:
            glint = S.add(at, S.add(S.mul(normal, .0165 * size), (.0075 * size, .0135 * size, 0)))
            u, r = S.unit(S.cross((0, 1, 0), normal)), .0085 * size
            corners = [S.add(glint, S.add(S.mul(u, x * r), (0, y * r * 1.15, 0))) for x, y in ((-1, 0), (-.6, -.8), (.6, -.8), (1, 0), (.6, .8), (-.6, .8))]
            p.face([p.add(c, {"eyes": 1}) for c in corners], ((.5, .5),) * 6, "#ffffff", "plain")
    if p.level < 2:
        a, e = skull.toward(0, -.066)
        p.dome(skull.at(a, e, -.006), S.unit(S.add(skull.normal(a, e), (0, -.1, 0))), (0, 1, 0), .025 * size, .020 * size, .026 * size, skull.weights, "skin", sides=6, rings=((1, 0), (.75, .72)))
        for side in (1, -1):
            p.dome(skull.at(94 * side, -7, -.006), S.unit((side, .05, .30)), (0, 1, 0), .034 * size, .046 * size, .030 * size, skull.weights, "skin", sides=6, rings=((.8, 0), (1, .75)))


for face in FACES:
    PARTS[f"head.{face}"] = lambda p, face=face: head(p, face)

# Brows: per kind the places (x, y from the head's middle, half height) of one brow from the nose out.
BROWS = {
    "soft": ((.052, .040, .006), (.086, .053, .008), (.122, .042, .004)), "thick": ((.046, .036, .010), (.086, .050, .013), (.128, .036, .006)),
    "stern": ((.040, .022, .010), (.084, .046, .012), (.126, .052, .005)), "raised": ((.052, .056, .006), (.086, .070, .007), (.120, .054, .004)),
}


def brows(p, kind):
    if p.level == 2:
        return
    skull = S.Skull(p.rig, p.build["head"])
    for side in (1, -1):
        rows = [[p.add(skull.at(*skull.toward(x * side, y + d * half), off), skull.weights) for d, off in ((-1, .0005), (0, .011), (1, .0005))] for x, y, half in BROWS[kind]]
        for a, b in zip(rows, rows[1:]):
            for i in range(2):
                corners = (a[i], b[i], b[i + 1], a[i + 1])
                p.face(corners if side > 0 else corners[::-1], FLAT_UV, "hair", "plain")


for kind in BROWS:
    PARTS[f"brows.{kind}"] = lambda p, kind=kind: brows(p, kind)

# -- hair --------------------------------------------------------------------------------------------------------------------

# Per style, by azimuth from the front in degrees: the elevation it ends at and how thick it lies there; how thick over the crown.
HAIR = {
    "short": {"end": ((0, 37), (30, 36), (52, 31), (68, 6), (84, 4), (104, 10), (130, -26), (180, -34)), "crown": .040, "edge": ((0, .034), (50, .026), (90, .018), (180, .018)), "lean": .012},
    "buzz": {"end": ((0, 42), (40, 38), (62, 12), (84, 6), (104, 12), (130, -22), (180, -30)), "crown": .011, "edge": ((0, .010), (180, .009))},
    "quiff": {"end": ((0, 38), (30, 38), (52, 32), (68, 8), (84, 6), (104, 10), (130, -24), (180, -32)), "crown": .052, "edge": ((0, .064), (40, .050), (70, .020), (180, .018)), "lean": .030},
    "side": {"end": ((0, 32), (40, 30), (58, 24), (72, 4), (86, 4), (104, 10), (130, -26), (180, -34)), "crown": .044, "edge": ((0, .040), (60, .034), (90, .020), (180, .018)), "parting": True},
    "bob": {"end": ((0, 24), (36, 22), (54, 10), (68, -34), (90, -44), (130, -46), (180, -46)), "crown": .036, "edge": ((0, .034), (50, .036), (80, .058), (180, .054))},
    "long": {"end": ((0, 36), (24, 33), (46, 20), (62, -16), (80, -44), (130, -48), (180, -48)), "crown": .036, "edge": ((0, .026), (50, .034), (90, .044), (180, .046)), "drop": ((60, 0), (85, .11), (120, .155), (180, .165))},
    "pulled": {"end": ((0, 40), (38, 37), (60, 14), (84, 8), (104, 8), (130, -20), (180, -30)), "crown": .027, "edge": ((0, .018), (90, .014), (180, .014))},
    "curls": {"end": ((0, 34), (40, 28), (62, -4), (84, -16), (110, -28), (180, -36)), "crown": .092, "edge": ((0, .060), (60, .072), (110, .080), (180, .066)), "bumps": .014},
    "tousled": {"end": ((0, 24), (30, 27), (52, 18), (68, -2), (84, 0), (104, 6), (130, -28), (180, -36)), "crown": .054, "edge": ((0, .044), (60, .036), (90, .024), (180, .026)), "bumps": .013},
    "ring": {"start": ((0, 22), (180, 26)), "end": ((60, 20), (84, 0), (104, 4), (130, -24), (180, -32)), "crown": .012, "edge": ((0, .022), (180, .024)), "only": 62},
}
# Styles that are the pulled-back hair with something tied to it.
TIED = ("ponytail", "bun", "bunches", "plait")


def hair(p, style, hat=False):
    """``hat`` leaves the crown out and lies flat, for wearing under a hat."""
    skull, look = S.Skull(p.rig, p.build["head"]), HAIR["pulled" if style in TIED else style]
    s = skull.size
    end = lambda a: S.table(look["end"], abs(a))
    edge = lambda a: S.table(look["edge"], abs(a))
    if look.get("start"):
        start = lambda a: S.table(look["start"], abs(a))
        side = lambda a: edge(a) * S.smooth(look["only"] - 4, look["only"] + 26, abs(a)) + .002
        rows = [lambda a: (start(a), .004), lambda a: (start(a) - 6, side(a)), lambda a: (S.mix(start(a), end(a), .6), side(a)), lambda a: (end(a), side(a) * .8)]
        skull.shell(p, rows if p.level < 2 else rows[1:], 16, "hair", only=lambda a: abs(a) > look["only"])
        return
    # The row over the crown stays at every level: without it the round head comes through the coarse cap.
    shares = [f for f, extra in (((.30, 0), (.56, 0), (.80, 1), (1, 0)) if not look.get("drop") else ((.30, 0), (.56, 0), (1, 0))) if not (extra and p.level)]
    crown = look["crown"]

    def row(f, k):
        def at(a):
            e, off = S.mix(90, end(a), f), S.mix(crown, edge(a), S.smooth(.2, 1, f))
            if look.get("bumps") and p.level == 0 and f < 1:
                off += look["bumps"] * (1 if (round(a / 22.5) + k) % 2 else -1)
            if look.get("lean") and abs(a) < 60:
                off += look["lean"] * math.cos(math.radians(a * 1.5)) * math.sin(math.pi * min(1, f * 1.1))
            if look.get("parting") and f < .95:
                off -= .030 * math.exp(-((a - 32) / 13) ** 2)  # the hair goes over from a line on the left
            if hat:
                e, off = S.mix(33, min(30, end(a)), f), min(off, .022) * S.smooth(-.4, .5, f)
            return e, off
        return at
    rows = [(lambda a: (33, .002)) if hat else (lambda a: (90, crown))] + [row(f, k) for k, f in enumerate(shares)]
    if look.get("drop"):
        def hang(share, inwards):
            def at(a):
                drop, q = S.table(look["drop"], abs(a)) * share * s, skull.at(a, end(a), edge(a))
                return (q[0] * (1 - inwards), q[1] - drop, q[2] * (1 - inwards * .4) - .004) if drop > .001 else S.add(q, (0, -.002, 0))
            return at
        rows += [hang(1, .10)] if p.level else [hang(.5, .02), hang(1, .12)]
    skull.shell(p, rows, 16, "hair")
    low, full = {"Head": 1}, p.level == 0

    def lock(points, radius, sides, tip, front=(0, 0, 1)):
        chosen = range(len(points)) if full else (0, len(points) - 2, len(points) - 1)
        p.path([points[i] for i in chosen], [radius[i] * s for i in chosen], low, "hair", "hair", sides=sides, front=front, tips=(0, tip * s))
    if style == "ponytail":
        root = skull.at(180, 20 if hat else 34, .010)
        lock([S.add(root, S.mul(d, s)) for d in ((0, 0, 0), (0, .012, -.050), (0, -.050, -.092), (0, -.150, -.090), (0, -.235, -.062))], (.028, .036, .052, .044, .020), 8, .018, (0, 1, .2))
        p.path([S.add(root, (0, .010 * s, -.020 * s)), S.add(root, (0, .014 * s, -.036 * s))], .036 * s, low, "trim", sides=8, front=(0, 1, 0), closed=False)
    if style == "bun":
        root = skull.at(180, 6 if hat else 52, .030)
        out = S.unit(S.sub(root, skull.middle))
        lock([S.add(root, S.mul(out, d * s)) for d in (-.030, .012, .050, .080)], (.046, .072, .066, .034), 8, .012, (1, 0, 0))
    if style in ("bunches", "plait"):
        for side in (1, -1):
            root = skull.at(118 * side, 14 if style == "bunches" else -16, .006)
            way, radius = (((0, 0, 0), (.045, .008, -.012), (.082, -.050, -.018), (.080, -.125, -.012)), (.022, .044, .048, .022)) if style == "bunches" else (((0, 0, 0), (.026, -.045, .006), (.030, -.120, .020), (.026, -.190, .026)), (.026, .034, .032, .016))
            points = [S.add(root, (x * side * s, y * s, z * s)) for x, y, z in way]
            lock(points, radius, 6, .014)
            if full:
                tie = points[0] if style == "bunches" else points[3]
                p.path([S.add(tie, (-.004 * side * s, .010 * s, 0)), S.add(tie, (.012 * side * s, -.004 * s, 0))], (.031 if style == "bunches" else .024) * s, low, "trim", sides=6, closed=False)


for style in (*(name for name in HAIR if name != "pulled"), *TIED):
    PARTS[f"hair.{style}"] = lambda p, style=style: hair(p, style)
    PARTS[f"hair.{style}.hat"] = lambda p, style=style: hair(p, style, True)


def beard(p, kind):
    """A beard or a moustache on the lower face."""
    skull = S.Skull(p.rig, p.build["head"])
    s = skull.size
    if kind != "moustache":
        wide, thick = 84, .034 if kind == "full" else .044
        n = 8 if p.level == 0 else 4
        azimuths = [S.mix(-wide, wide, i / n) for i in range(n + 1)]
        above = lambda a: S.table(((0, -30), (24, -30), (40, -22), (84, 0)), abs(a))
        rows = []
        for f, off in ((0, .002), (.16, thick), (.62, thick * 1.15), (1, .012)):
            row = []
            for a in azimuths:
                q = skull.at(a, S.mix(above(a), -68, f), off * (1 - .55 * abs(a) / wide))
                if kind == "long" and f > .5:
                    q = S.add(q, (0, -.075 * (1 - abs(a) / wide) * s * (1.2 if f == 1 else .7), .012 * s))
                row.append(p.add(q, skull.weights))
            rows.append(row)
        for r in range(3):
            for i in range(n):
                p.face((rows[r + 1][i], rows[r + 1][i + 1], rows[r][i + 1], rows[r][i]), ((i / n, 1 - (r + 1) / 3), ((i + 1) / n, 1 - (r + 1) / 3), ((i + 1) / n, 1 - r / 3), (i / n, 1 - r / 3)), "hair", "hair")
    if p.level < 2:
        for side in (1, -1):
            places = [skull.at(*skull.toward(x * side, y), off) for x, y, off in ((.004, -.088, .016), (.040, -.092, .016), (.088, -.116, .004))]
            p.path(places, [.014 * s, .017 * s, .006 * s], skull.weights, "hair", "hair", sides=6 if p.level == 0 else 4, front=(0, 1, 0), tips=(0, .006 * s))


for kind in ("full", "long", "moustache"):
    PARTS[f"beard.{kind}"] = lambda p, kind=kind: beard(p, kind)


def glasses(p, dark):
    if p.level == 2:
        return
    skull = S.Skull(p.rig, p.build["head"])
    s, colour = skull.size, "#20242c" if dark else "#3a2a22"
    for side in (1, -1):
        a, e = skull.toward(.090 * side, -.028)
        at, normal = skull.at(a, e, .020), S.unit(S.add(skull.normal(a, e), (0, 0, .8)))
        u, n = S.unit(S.cross((0, 1, 0), normal)), p.sides(10, 6)
        ring = lambda wide, high, out: [p.add(S.add(at, S.add(S.mul(normal, out * s), S.add(S.mul(u, math.sin(math.tau * i / n) * wide * s), (0, math.cos(math.tau * i / n) * high * s, 0)))), skull.weights) for i in range(n)]
        rings = [ring(.054, .043, -.004), ring(.050, .039, .006)] if dark else [ring(.054, .054, -.002), ring(.050, .050, .006), ring(.041, .041, -.002)]
        for outer, inner in zip(rings, rings[1:]):
            for i in range(n):
                j = (i + 1) % n
                p.face((outer[j], outer[i], inner[i], inner[j]), FLAT_UV, colour, "plain")
        if dark:
            p.face(tuple(reversed(rings[-1])), [(.5, .5)] * n, colour, "plain")
        p.path([S.add(skull.at(*skull.toward(.090 * side, -.020), .018), S.mul(u, .050 * side * s)), skull.at(92 * side, 0, .012)], .0045 * s, skull.weights, colour, sides=4, closed=False)
    p.path([skull.at(*skull.toward(x, -.020), .022) for x in (-.042, .042)], .0050 * s, skull.weights, colour, sides=4, front=(0, 1, 0), closed=False)


PARTS["face.glasses"] = lambda p: glasses(p, False)
PARTS["face.sunglasses"] = lambda p: glasses(p, True)

# -- hats ---------------------------------------------------------------------------------------------------------------------

ROUND = ((0, .052), (.34, .050), (.68, .044), (1, .034))
TALL = ((0, .074), (.30, .090), (.62, .076), (1, .032))
FLAT = ((0, .046), (.40, .070), (.66, .062), (1, .034))


def hat(p, crown, line=30, brim=None, droop=.0, band=True, cell="plain", thick=.010, tilt=0.0, raised=0.0):
    """``crown`` lists (share of the way from the top down to ``line``, distance off the skull); ``brim(azimuth)`` is how far it stands out;
    ``raised`` lifts the top to a point."""
    skull = S.Skull(p.rig, p.build["head"])
    s, first = skull.size, len(p.points)
    chosen = crown[1:] if p.level < 2 else crown[2:]
    rows = [lambda a: (90, crown[0][1])] + [lambda a, f=f, o=o: (S.mix(90, line, f), o) for f, o in chosen]
    made = skull.shell(p, rows, 16, "hat", cell, inside=brim is None)
    if raised:
        p.points[made[0][0]] = S.add(p.points[made[0][0]], (0, raised * s, 0))
    if band and p.level < 2:
        skull.shell(p, [lambda a: (line + 13, crown[-1][1] + .006), lambda a: (line + 1, crown[-1][1] + .007)], 16, "hatband", "plain", inside=False)
    if brim:
        edge = made[-1]
        n = len(edge)
        rims = [[], [], []]
        for i in range(n):
            a, q = -180 + 360 * i / n, p.points[edge[i]]
            out, far, fall = S.unit((q[0], 0, q[2] - skull.middle[2])), brim(a) * s, (droop(a) if callable(droop) else droop) * s
            for rim, (reach, down) in zip(rims, ((far, fall), (far * .98, fall + thick * s), (-.030 * s, thick * s))):
                rim.append(p.add(S.add(q, S.add(S.mul(out, reach), (0, -down, 0))), skull.weights))
        outer, lower, inner = rims
        for i in range(n):
            j, u = (i + 1) % n, (i / n, (i + 1) / n)
            for a, b, v, c in ((outer, edge, (0, .5), cell), (lower, outer, (0, .1), cell), (inner, lower, (.5, 0), "shade")):
                p.face((a[i], a[j], b[j], b[i]), ((u[0], v[0]), (u[1], v[0]), (u[1], v[1]), (u[0], v[1])), "hat", c)
            p.sharp.update((frozenset((outer[i], outer[j])), frozenset((lower[i], lower[j])), frozenset((edge[i], edge[j]))))
    if tilt:
        t, y0, z0 = math.radians(tilt), skull.at(0, line)[1], skull.middle[2]
        for i in range(first, len(p.points)):
            x, y, z = p.points[i]
            p.points[i] = (x, y0 + (y - y0) * math.cos(t) + (z - z0) * math.sin(t), z0 + (z - z0) * math.cos(t) - (y - y0) * math.sin(t))
    return skull


def peak(far, wide):
    """A brim over the eyes only."""
    return lambda a: far * max(0, math.cos(math.radians(min(90, abs(a) * wide)))) ** .55 if abs(a) * wide < 89 else .001


@part("hat.cap")
def _(p):
    skull = hat(p, ROUND, brim=peak(.118, 1.28), droop=lambda a: .020 * (abs(a) < 70), band=False, tilt=3)
    if p.level == 0:
        p.dome(skull.at(0, 90, .050), (0, 1, 0), (0, 0, 1), .014, .014, .012, skull.weights, "hatband", sides=6, rings=((1, 0),))


@part("hat.sun")
def _(p): hat(p, ROUND, brim=lambda a: .105, droop=.030, tilt=3)


@part("hat.keeper")
def _(p): hat(p, TALL, line=31, brim=lambda a: .100 - .016 * math.sin(math.radians(a)) ** 2, droop=lambda a: .010 - .034 * math.sin(math.radians(a)) ** 2, tilt=3)


@part("hat.straw")
def _(p): hat(p, FLAT, brim=lambda a: .122, droop=.020, cell="straw", tilt=4)


@part("hat.hard")
def _(p):
    skull = hat(p, ROUND, line=29, brim=lambda a: .030 + .040 * max(0, math.cos(math.radians(a))) ** 2, droop=.008, band=False, tilt=3)
    if p.level == 0:
        # The ridge over the crown.
        across = lambda a, e: [p.add(skull.at(a + x, e, o), skull.weights) for x, o in ((-9, .046), (0, .062), (9, .046))]
        rows = [across(0, 40), across(0, 62), [p.add(S.add(skull.at(0, 90, o), (x * .030, 0, 0)), skull.weights) for x, o in ((-1, .050), (0, .068), (1, .050))], across(180, 62)[::-1], across(180, 40)[::-1]]
        for a, b in zip(rows, rows[1:]):
            for i in range(2):
                p.face((a[i], a[i + 1], b[i + 1], b[i]), FLAT_UV, "hat", "plain")


@part("hat.beanie")
def _(p):
    skull = hat(p, ((0, .060), (.36, .056), (.70, .048), (1, .038)), line=25, band=False, cell="knit")
    skull.shell(p, [lambda a: (40, .040), lambda a: (38, .054), lambda a: (24, .052)], 16, "hatband", "knit")
    if p.level < 2:
        crown = skull.at(0, 90, .052)
        p.path([S.add(crown, (0, d * skull.size, 0)) for d in (0, .026, .056)], [v * skull.size for v in (.022, .042, .026)], skull.weights, "hatband", "fur", sides=6, tips=(0, .012))


@part("hat.flat")
def _(p): hat(p, ((0, .044), (.42, .076), (.74, .074), (1, .034)), line=31, brim=peak(.070, 1.4), droop=lambda a: .016 * (abs(a) < 64), band=False, cell="plaid", tilt=5)


@part("hat.bandana")
def _(p):
    skull = hat(p, ((0, .034), (.40, .034), (.70, .032), (1, .026)), line=27, band=False, cell="dots")
    if p.level == 0:
        knot = skull.at(180, 20, .030)
        for side in (1, -1):
            p.slab([S.add(knot, v) for v in ((0, .012, -.004), (.018 * side + .006, -.070, -.030), (.050 * side, -.050, -.024))][::-side], .008, skull.weights, "hat", "plain")
        p.dome(knot, (0, 0, -1), (0, 1, 0), .022, .018, .022, skull.weights, "hat", sides=6)


@part("hat.hood")
def _(p):
    """A hood up over the head: open at the face, down to the shoulders."""
    skull = S.Skull(p.rig, p.build["head"])
    end = lambda a: S.table(((0, 41), (30, 38), (52, 22), (66, -14), (82, -46), (180, -58)), abs(a))
    rows = [lambda a: (90, .058)] + [lambda a, f=f, o=o: (S.mix(90, end(a), f), o) for f, o in ((.35, .056), (.7, .052), (1, .046))]
    skull.shell(p, rows, 16, "hat", "plain")


@part("hat.helmet")
def _(p):
    """An iron cap with a rim and a nose guard."""
    skull = hat(p, ((0, .056), (.36, .046), (.70, .040), (1, .034)), line=28, cell="metal", raised=.030)
    if p.level < 2:
        a, b, w = skull.at(0, 30, .040), skull.at(*skull.toward(0, -.052), .034), .015
        p.slab([S.add(b, (-w * .8, 0, 0)), S.add(b, (w * .8, 0, 0)), S.add(a, (w, 0, 0)), S.add(a, (-w, 0, 0))], .008, skull.weights, "hatband", "metal")


@part("hat.horns")
def _(p):
    """The iron cap with a band of fur and two horns."""
    skull = hat(p, ((0, .056), (.36, .048), (.70, .042), (1, .036)), line=28, band=False, cell="metal", raised=.024)
    skull.shell(p, [lambda a: (42, .040), lambda a: (39, .058), lambda a: (26, .054)], 16, "hatband", "fur")
    s = skull.size
    for side in (1, -1):
        root = skull.at(88 * side, 42, .034)
        points = [S.add(root, (x * side * s, y * s, z * s)) for x, y, z in ((0, 0, 0), (.060, .014, 0), (.100, .066, .010), (.096, .130, .022))]
        p.path(points if p.level == 0 else points[::3], [v * s for v in ((.036, .033, .024, .008) if p.level == 0 else (.036, .012))], skull.weights, "#efe3c6", sides=6, tips=(0, .006))


# -- trunk and arms --------------------------------------------------------------------------------------------------------------


def section(p, f):
    """Half width, half depth and forward shift of the trunk at a share ``f`` of the way from the hip joints to the shoulders."""
    return tuple(S.table([(r[0], r[c]) for r in p.build["trunk"]], f) for c in (1, 2, 3))


def height(p, f):
    return S.mix(p.rig.at["thigh_l"][1], p.rig.at["upperarm_l"][1], f)


def trunk_rows(p, low, high, off=0.0, slot="top", cell="plain"):
    """The rows of the trunk between two shares of the way from hips to shoulders, ``off`` further out."""
    k, out = p.rig.size, []
    for f in [low] + [f for f, *_ in p.build["trunk"] if low + .06 < f < high - .06] + [high]:
        wide, deep, ahead = section(p, f)
        out.append(S.Ring((0, height(p, f), ahead), wide + off * k, deep + off * k, p.rig.trunk, slot, cell, t=(f - low) / (high - low), square=2.35, keep=-1 if .4 < f < .8 else 0 if f in (low, high) or f > .9 else 1))
    return out


def on_trunk(p, x, f, front, off):
    """A place on the trunk's front (``front`` 1) or back (-1), ``x`` out from the middle."""
    wide, deep, ahead = section(p, f)
    k = p.rig.size
    inside = min(.98, abs(x) / (wide + off * k))
    return (x, height(p, f), ahead + front * (deep + off * k) * (1 - inside ** 2.35) ** (1 / 2.35))


def arms(p, sleeve="short", slot="top", cell="plain", cuff=None, loose=1.0):
    """Both arms: a round shoulder inside the trunk, the sleeve, its edge, and the bare arm where it ends."""
    rig, k, r = p.rig, p.rig.size, p.build["arm"]
    up, elbow, wrist = (rig.at[f"{j}_l"] for j in ("upperarm", "lowerarm", "hand"))
    upper, lower, full, trim = elbow[0] - up[0], wrist[0] - elbow[0], r * 1.30 * loose, cuff or slot
    at = lambda x: (x, up[1], S.mix(up[2], elbow[2], min(1, (x - up[0]) / upper)))
    row = lambda x, radius, s, c="plain", crease=False, keep=0, t=None: S.Ring(at(x), radius, radius, rig.arm(x), s, c, crease=crease, keep=keep, along=(1, 0, 0), t=t)
    bend = lambda s, c, w: [row(elbow[0] - .036 * k, w, s, c, keep=1, t=.55), row(elbow[0], w * 1.04, s, c, keep=-1, t=.5), row(elbow[0] + .036 * k, w, s, c, keep=1, t=.45)]
    rows = [row(up[0] - .036 * k, full * .70, slot, cell, keep=1, t=1), row(up[0] + .002 * k, full * 1.0, slot, cell, keep=-1, t=.92)]
    end = row(wrist[0] - .004 * k, r * .84, "skin")
    if sleeve == "long":
        rows += [row(up[0] + upper * .5, full * .98, slot, cell, keep=1, t=.75)] + bend(slot, cell, full * .93)
        rows += [row(elbow[0] + lower * .62, full * .92, slot, cell, keep=1, t=.25), row(wrist[0] - .040 * k, full * .92, trim, "plain" if cuff else cell, crease=bool(cuff), t=.12), row(wrist[0] - .004 * k, full * .94, trim, "shade", crease=True, t=0), row(wrist[0] - .008 * k, r * .7, "hands")]
    elif sleeve == "rolled":
        rows += [row(up[0] + upper * .55, full, slot, cell, keep=1, t=.75), row(elbow[0] - .052 * k, full, slot, cell, crease=True, t=.6), row(elbow[0] - .050 * k, full * 1.13, trim, crease=True), row(elbow[0] - .014 * k, full * 1.13, trim, "shade", crease=True), row(elbow[0] - .016 * k, r, "skin"),
                 row(elbow[0] + .012 * k, r * 1.03, "skin", keep=1), row(elbow[0] + .046 * k, r * 1.02, "skin", keep=1), row(elbow[0] + lower * .6, r * .97, "skin", keep=1), end]
    else:
        edge = up[0] + upper * .56
        rows += [row(edge, full * 1.12, trim, "plain" if cuff else "shade", crease=True, t=0), row(edge - .004 * k, r * .98, "skin")]
        rows += bend("skin", "plain", r * 1.02) + [row(elbow[0] + lower * .55, r * .98, "skin", keep=1), end]
    arm = S.Part("arm", rig, p.build, p.level)
    arm.tube(rows, 8)
    p.merge(arm.mirrored())


@part("hands")
def _(p):
    """Mittens with a thumb: four fingers in one, big enough to read, that close round a handle."""
    rig, k, big = p.rig, p.rig.size, p.build["hand"]
    wrist, knuckle, finger = (rig.at[f"{j}_l"] for j in ("hand", "middle_01", "middle_02"))
    hand = S.Part("hand", rig, p.build, p.level)
    row = lambda x, wide, thick, weights, keep=0, down=0.0: S.Ring((x, wrist[1] - (.002 + down) * big, wrist[2] + .006 * big), wide * big, thick * big, weights, "hands", along=(1, 0, 0), square=2.4, keep=keep, front=(0, 0, 1))
    flat = lambda x, wide, thick, weights, keep=0, down=0.0: row(x, thick, wide, weights, keep, down)
    hand.tube([flat(wrist[0] - .012 * k, .032, .029, {"lowerarm_l": .3, "hand_l": .7}), flat(S.mix(wrist[0], knuckle[0], .50), .051, .032, {"hand_l": 1}, keep=-1), flat(knuckle[0], .053, .033, {"hand_l": .5, "middle_01_l": .5}, down=.002),
               flat(finger[0], .049, .029, {"middle_01_l": .45, "middle_02_l": .55}, down=.004), flat(finger[0] + .034 * big, .037, .022, {"middle_02_l": 1}, keep=1, down=.007)], 8, end=(finger[0] + .050 * big, wrist[1] - .010 * big, wrist[2] + .006 * big))
    if p.level < 2:
        one, two = rig.at["thumb_01_l"], rig.at["thumb_02_l"]
        way, long = S.unit(S.sub(two, one)), math.dist(one, two)
        def follow(q):
            f = S.dot(S.sub(q, one), way) / long
            return {"hand_l": 1} if f < -.1 else {"hand_l": .4, "thumb_01_l": .6} if f < .5 else {"thumb_01_l": .4, "thumb_02_l": .6} if f < 1.3 else {"thumb_02_l": 1}
        hand.path([S.add(one, S.mul(way, d * big)) for d in (-.010, .022)] + [S.add(two, S.mul(way, .016 * big))], [r * big for r in (.019, .022, .017)], follow, "hands", sides=5, front=(0, 1, 0), tips=(0, .014 * big))
    p.merge(hand.mirrored())


def collar(p, slot):
    """A turned-down collar round the neck, open at the front."""
    k, neck = p.rig.size, trunk_rows(p, 1.0, 1.18)[-1]
    y, z = neck.at[1], neck.at[2]
    ring = lambda up, wide, c="plain", crease=True, dips=0: S.Ring((0, y + up * k, z + .003), neck.wide * wide, neck.deep * wide, p.rig.trunk, slot, c, crease=crease, shape=lambda a, q: (q[0], q[1] - dips * .018 * k * max(0, math.cos(a)) ** 6, q[2]))
    p.tube([ring(-.032, 1.51, "shade", dips=1), ring(-.024, 1.53, dips=1), ring(.020, 1.10), ring(.004, .86, "shade", False)], 12, only=(lambda a: abs(a) > .36) if p.level == 0 else None)


def top(p, cell="plain", sleeve="short", low=-.10, trim=None, loose=1.0, cuff=None, neck=None, arm_cell="plain"):
    k, rows = p.rig.size, trunk_rows(p, low, 1.18, .004 * loose, "top", cell)
    first, last = rows[0], rows[-1]
    first.crease = last.crease = True
    hem = S.Ring((0, first.at[1] + .006 * k, first.at[2]), first.wide * .90, first.deep * .90, first.weights, trim or "top", "shade", t=0)
    if trim:
        first.slot, first.cell = trim, "plain"
        rows.insert(1, S.Ring((0, first.at[1] + .026 * k, first.at[2]), first.wide, first.deep, first.weights, "top", cell, t=.07, square=2.35, keep=1))
    last.slot, last.cell = trim or "top", "shade"
    p.tube([hem] + rows + [S.Ring((0, last.at[1] - .010 * k, last.at[2]), last.wide * .78, last.deep * .78, last.weights, "skin", "shade")], 12, least=6)
    arms(p, sleeve, cuff=cuff, loose=loose, cell=arm_cell)
    if neck:
        collar(p, neck)


PARTS["top.tee"] = lambda p: top(p)
PARTS["top.paw"] = lambda p: top(p, "paw", trim="trim", cuff="trim", arm_cell="mid")
PARTS["top.stripes"] = lambda p: top(p, "stripes", "long", arm_cell="stripes")
PARTS["top.shirt"] = lambda p: top(p, "shirt", "rolled", neck="top")
PARTS["top.plaid"] = lambda p: top(p, "plaid", "rolled", neck="top", arm_cell="plaid")
PARTS["top.keeper"] = lambda p: top(p, "keeper", neck="top")
PARTS["top.jumper"] = lambda p: top(p, "knit", "long", trim="trim", loose=1.10, cuff="trim", arm_cell="knit")
PARTS["top.blouse"] = lambda p: top(p, "dots", neck="trim")
PARTS["top.jacket"] = lambda p: top(p, "jacket", "long", low=-.12, trim="trim", loose=1.12, cuff="trim", neck="trim")
PARTS["top.work"] = lambda p: top(p, "jacket", "long", low=-.12, loose=1.08, neck="top")
PARTS["top.tunic"] = lambda p: top(p, "tunic", "long", low=-.02, cuff="trim")
PARTS["top.rags"] = lambda p: top(p, "tunic", low=-.02)

# -- hips, legs, shoes ----------------------------------------------------------------------------------------------------------------


def legs(p, end="long", cell="denim", wide=1.0):
    """The hips and both legs: a ball at the hip joint inside the hips, three rows round the knee."""
    rig, k, r = p.rig, p.rig.size, p.build["leg"]
    hip, knee, ankle = (rig.at[f"{j}_l"] for j in ("thigh", "calf", "foot"))
    slot, rows = "bottom", [ring for ring in trunk_rows(p, -.02, .30, -.006, "bottom") if ring.t in (0, 1)]
    rows[0].weights = {"pelvis": 1}
    p.tube([S.Ring((0, hip[1] - .062 * k, -.004 * k), rows[0].wide * .80, rows[0].deep * .78, {"pelvis": 1}, slot, t=0)] + rows, 12, start=(0, hip[1] - .085 * k, -.004 * k), least=6)  # the belt line and the seat; a shirt hides the rest
    at = lambda y: (hip[0], y, S.table(((ankle[1], ankle[2] + .010 * k), (knee[1], knee[2]), (hip[1], hip[2])), y))
    row = lambda y, radius, s=slot, c=cell, crease=False, keep=0, t=None: S.Ring(at(y), radius, radius, rig.leg(y), s, c, crease=crease, keep=keep, along=(0, -1, 0), t=(y - ankle[1]) / (hip[1] - ankle[1]) if t is None else t)
    skin = lambda y: r * S.table(((ankle[1], .60), (S.mix(ankle[1], knee[1], .6), .76), (knee[1], .74), (hip[1], 1)), y)
    cloth = lambda y: r * wide * S.table(((ankle[1], .86), (knee[1], .92), (S.mix(knee[1], hip[1], .6), 1.04), (hip[1], 1.12)), y)
    middle, shin = S.mix(knee[1], hip[1], .52), S.mix(ankle[1], knee[1], .48)
    rows = [row(hip[1] + .046 * k, cloth(hip[1]) * .72), row(hip[1] + .002 * k, cloth(hip[1]), keep=-1)]
    if end == "short":
        edge = knee[1] + .012 * k
        rows += [row(middle, cloth(middle) * 1.04, keep=1), row(edge, cloth(middle) * 1.12, c="shade", crease=True), row(edge + .004 * k, skin(edge), "skin", "plain"), row(knee[1] - .020 * k, skin(knee[1]) * 1.02, "skin", "plain", keep=-1),
                 row(knee[1] - .056 * k, skin(knee[1]), "skin", "plain", keep=1), row(shin, skin(shin) * 1.04, "skin", "plain", keep=1), row(ankle[1] - .006 * k, skin(ankle[1]), "skin", "plain")]
    else:
        rows += [row(middle, cloth(middle), keep=1)] + [row(knee[1] + d * k, cloth(knee[1] + d * k) * (1.02 if d == 0 else 1), keep=-1 if d == 0 else 1) for d in (.046, 0, -.046)]
        hem = ankle[1] + (.040 if end == "turned" else .004) * k
        if end == "turned":
            rows += [row(hem, cloth(hem) * .98, crease=True), row(hem - .002 * k, cloth(hem) * 1.16, c="plain", crease=True), row(hem - .038 * k, cloth(hem) * 1.16, c="shade", crease=True), row(hem - .034 * k, r * .55, "skin", "shade")]
        else:
            rows += [row(shin, cloth(shin), keep=1), row(hem, cloth(hem) * 1.02, c="shade", crease=True, t=0), row(hem + .004 * k, r * .55, "skin", "shade")]
    leg = S.Part("leg", rig, p.build, p.level)
    leg.tube(rows, 8)
    p.merge(leg.mirrored())


PARTS["bottom.jeans"] = lambda p: legs(p)
PARTS["bottom.trousers"] = lambda p: legs(p, cell="plain")
PARTS["bottom.turned"] = lambda p: legs(p, "turned")
PARTS["bottom.shorts"] = lambda p: legs(p, "short", cell="plain", wide=1.04)
PARTS["bottom.wide"] = lambda p: legs(p, cell="plain", wide=1.16)


def skirt(p, cell="plain"):
    """A long skirt to the calves."""
    rig, k, r = p.rig, p.rig.size, p.build["leg"]
    hip, knee, ankle = (rig.at[f"{j}_l"] for j in ("thigh", "calf", "foot"))
    hem, waist = S.mix(ankle[1], knee[1], .30), trunk_rows(p, -.06, .16, .011, "bottom", cell)
    down = lambda y, w, d, c=cell, crease=False, keep=0: S.Ring((0, y, 0), w * k, d * k, rig.skirt, "bottom", c, crease=crease, keep=keep, square=2.2)
    waist[-1].crease = True
    rows = [down(hem + .012 * k, .190, .186, "shade"), down(hem, .212, .212, crease=True, keep=-1), down(S.mix(hip[1], hem, .62), .190, .182, keep=1), down(S.mix(hip[1], hem, .30), .172, .154, keep=-1)] + waist
    for i, ring in enumerate(rows):
        ring.t = i / (len(rows) - 1)
    p.tube(rows, 12, least=6)
    leg = S.Part("leg", rig, p.build, p.level)
    leg.tube([S.Ring((hip[0], y, S.mix(ankle[2] + .010 * k, knee[2], f)), r * w, r * w, rig.leg(y), "skin", along=(0, -1, 0), keep=keep) for y, w, f, keep in ((knee[1] + .030 * k, .74, 1, 0), (S.mix(ankle[1], knee[1], .5), .78, .5, 1), (ankle[1] - .006 * k, .60, 0, 0))], 8)
    p.merge(leg.mirrored())


PARTS["bottom.skirt"] = lambda p: skirt(p)
PARTS["bottom.floral"] = lambda p: skirt(p, "floral")


def shoes(p, tall=0.0, sole="#efe9dc", cell="shoe"):
    """A round-toed shoe on a thick sole; ``tall`` is how far the shaft goes up the shin."""
    rig, k = p.rig, p.rig.size
    ankle, ball, knee = rig.at["foot_l"], rig.at["ball_l"], rig.at["calf_l"]
    w, x = k * (1.12 if rig.name == "broad" else 1), ankle[0]
    back, tip = ankle[2] - .056 * w, ball[2] + .062 * w
    long, middle = (tip - back) / 2, (tip + back) / 2
    follow = lambda q: {"foot_l": 1} if q[2] < ball[2] - .02 * k else {"ball_l": 1} if q[2] > ball[2] + .012 * k else {"foot_l": .5, "ball_l": .5}

    def last(_, q):
        # Wider at the toes than at the heel, a little turned out.
        ahead = (q[2] - middle) / long
        return (x + (q[0] - x) * (1 + .16 * ahead) + .004 * w * (ahead + 1), q[1], q[2])
    ring = lambda y, wide, far, shift, slot, c, crease=False, keep=0: S.Ring((x, y * k, middle + shift * w), wide * w, long * far, follow, slot, c, square=2.5, crease=crease, keep=keep, shape=last)
    shaft = lambda y, wide, c, crease=False: S.Ring((x, y, S.table(((ankle[1], ankle[2] + .008 * k), (knee[1], knee[2])), y)), wide * w, wide * w * 1.04, rig.leg(y) if y > ankle[1] + .02 * k else {"foot_l": 1}, "shoes", c, crease=crease)
    rows = [ring(.002, .050, .96, 0, sole, "plain", True), ring(.022, .053, 1.0, 0, "shoes", cell, True), ring(.046, .051, .93, -.004, "shoes", cell, keep=1), ring(.070, .043, .66, -.022, "shoes", cell, keep=-1)]
    if tall:
        high = ankle[1] + tall * k
        rows += [shaft(ankle[1] + .034 * k, .046, "plain"), shaft(high, .056, "shade", True), shaft(high - .006 * k, .034, "shade")]
    else:
        high = max(ankle[1] + .018 * k, .090 * k)
        rows += [shaft(high, .040, "shade", True), shaft(high - .006 * k, .026, "shade")]
    shoe = S.Part("shoe", rig, p.build, p.level)
    shoe.tube(rows, 8)
    p.merge(shoe.mirrored())


PARTS["shoes.trainers"] = lambda p: shoes(p)
PARTS["shoes.shoes"] = lambda p: shoes(p, sole="#4a3527")
PARTS["shoes.boots"] = lambda p: shoes(p, .090, sole="#3a2a20")
PARTS["shoes.wellies"] = lambda p: shoes(p, .150, sole="#e8d9b0", cell="plain")

# -- over the clothes ---------------------------------------------------------------------------------------------------------------------


def shell(p, low, high, off, slot, cell, only=None, sides=12, edge="shade"):
    """A second skin over the top: a vest, a bib, armour."""
    rows, k = trunk_rows(p, low, high, off, slot, cell), p.rig.size
    first, last = rows[0], rows[-1]
    first.crease = last.crease = True
    last.cell = edge
    inner = [S.Ring((0, r.at[1] + d * k, r.at[2]), r.wide - .012 * k, r.deep - .012 * k, r.weights, slot, edge, square=2.35) for r, d in ((first, .004), (last, -.002))]
    p.tube([inner[0]] + rows + [inner[1]], sides, only=only, least=6)


BIB = lambda a: abs(a) < .80


@part("over.vest")
def _(p): shell(p, -.10, 1.10, .015, "over", "leather")


@part("over.hivis")
def _(p):
    shell(p, -.10, 1.10, .015, "over", "hivis")
    for low, high in (((.16, .28), (.52, .64)) if p.level == 0 else ((.34, .54),)):
        rows = trunk_rows(p, low, high, .019, "#dfe5e8")
        p.tube([rows[0], rows[-1]], 12, least=6)


@part("over.fur")
def _(p):
    shell(p, .02, 1.06, .018, "over", "leather")
    k, y = p.rig.size, trunk_rows(p, 0, 1.06)[-1]
    p.tube([S.Ring((0, y.at[1] + up * k, y.at[2]), y.wide * w, y.deep * d, p.rig.trunk, "overtrim", "fur") for up, w, d in ((-.030, 1.24, 1.30), (.004, 1.30, 1.38), (.040, .96, 1.02), (.030, .70, .70))], 12, least=6)


@part("over.armour")
def _(p):
    shell(p, .08, 1.10, .017, "over", "metal")
    k, up, r = p.rig.size, p.rig.at["upperarm_l"], p.build["arm"] * 1.72
    side = S.Part("pad", p.rig, p.build, p.level)
    side.tube([S.Ring((up[0] + .070 * k, up[1], up[2]), r * 1.02, r, {"upperarm_l": 1}, "over", "metal", along=(-1, .30, 0), crease=True), S.Ring((up[0] + .020 * k, up[1] + .020 * k, up[2]), r, r, {"upperarm_l": .8, "clavicle_l": .2}, "over", "metal", along=(-1, .5, 0))], 8, end=(up[0] - .020 * k, up[1] + .062 * k, up[2]))
    p.merge(side.mirrored())


def straps(p, slot, off=.010, buttons=True):
    """Two straps over the shoulders."""
    if p.level == 2:
        return
    k, x = p.rig.size, p.build["trunk"][3][1] * .52
    strap = S.Part("strap", p.rig, p.build, p.level)
    points = [on_trunk(p, x, .80, 1, off), on_trunk(p, x, .98, 1, off), S.add(on_trunk(p, x, 1.10, 1, off), (0, .012 * k, -.010 * k)), S.add(on_trunk(p, x, 1.10, -1, off), (0, .012 * k, .010 * k)), on_trunk(p, x, .98, -1, off), on_trunk(p, x, .66, -1, off)]
    rows = [[strap.add((q[0] + d * .017 * k, q[1], q[2]), p.rig.trunk(q)) for d in (-1, 1)] for q in points]
    for a, b in zip(rows, rows[1:]):
        strap.face((a[0], a[1], b[1], b[0]), ((.4, .4), (.6, .4), (.6, .6), (.4, .6)), slot, "plain")
    if p.level == 0 and buttons:
        strap.dome(S.add(points[0], (0, .004 * k, .002)), (0, 0, 1), (0, 1, 0), .013 * k, .013 * k, .006 * k, p.rig.trunk(points[0]), "#d9b64a", sides=6, rings=((1, 0),))
    p.merge(strap.mirrored())


@part("over.dungarees")
def _(p):
    shell(p, -.03, .46, .012, "over", "plain", edge="plain")
    shell(p, .40, .86, .013, "over", "bib", only=BIB, sides=16 if p.level == 0 else 12)  # the bib
    straps(p, "over")


@part("over.apron")
def _(p):
    shell(p, .34, .90, .015, "over", "apron", only=BIB, sides=16 if p.level == 0 else 12)
    k, knee, hip = p.rig.size, p.rig.at["calf_l"][1], p.rig.at["thigh_l"][1]
    rows = trunk_rows(p, .0, .40, .017, "over")
    low = [S.Ring((0, S.mix(knee, hip, f), 0), w * k, d * k, p.rig.skirt, "over", c, square=2.4, crease=f < .2) for f, w, d, c in ((.06, .216, .218, "shade"), (.55, .190, .176, "plain"))]
    p.tube(low + rows, 16 if p.level == 0 else 12, only=lambda a: abs(a) < 1.25)
    band = trunk_rows(p, .35, .43, .023, "overtrim")
    p.tube([band[0], band[-1]], 12, least=6)  # the ties, round the waist


@part("over.coat")
def _(p):
    """The skirts of a long work coat, open at the front, below a jacket or a tunic."""
    k, knee, hip = p.rig.size, p.rig.at["calf_l"][1], p.rig.at["thigh_l"][1]
    w = k * (1.1 if p.rig.name == "broad" else 1)
    low = [S.Ring((0, S.mix(knee, hip, f), 0), wide * w, deep * w, p.rig.skirt, "over", c, crease=f < .2) for f, wide, deep, c in ((.06, .182, .168, "shade"), (.55, .168, .150, "plain"))]
    p.tube(low + trunk_rows(p, .0, .30, .016, "over"), 16 if p.level == 0 else 12, only=lambda a: abs(a) > .20)


def belt(p, off=.023):
    rows = trunk_rows(p, .16, .25, off, "overtrim", "leather")
    rows = [rows[0], rows[-1]]
    for ring in rows:
        ring.crease = True
    p.tube(rows, 12, least=6)
    if p.level == 0:
        z, w = rows[0].at[2] + rows[0].deep, .021 * p.rig.size
        y, h = (rows[0].at[1] + rows[1].at[1]) / 2, (rows[1].at[1] - rows[0].at[1]) * .62
        p.slab([(-w, y - h, z), (w, y - h, z), (w, y + h, z), (-w, y + h, z)], .006 * p.rig.size, p.rig.trunk((0, y, z)), "#d9b64a")


PARTS["over.belt"] = lambda p: belt(p)


@part("over.toolbelt")
def _(p):
    belt(p)
    if p.level == 2:
        return
    k, row = p.rig.size, trunk_rows(p, .05, .25, .013)[0]
    for side in (1, -1):
        x, y = side * (row.wide + .012 * k), row.at[1] + .020 * k
        p.box((x, y - .010 * k, .012 * k), (.046 * k, .085 * k, .070 * k), {"pelvis": 1}, "overtrim", "leather", taper=1.12)
        if p.level == 0:
            p.path([(x, y + .020 * k, .022 * k), (x, y + .078 * k, .026 * k)], .010 * k, {"pelvis": 1}, "#d8a13a" if side > 0 else "#8f9aa5", sides=5, tips=(0, .001))


@part("over.scarf")
def _(p):
    k, neck = p.rig.size, trunk_rows(p, 1.0, 1.18)[-1]
    y, z = neck.at[1], neck.at[2]
    p.tube([S.Ring((0, y + up * k, z + .004 * k), neck.wide * wide, neck.deep * wide, p.rig.trunk, "overtrim", "stripes") for up, wide in ((-.030, 1.25), (-.014, 1.66), (.014, 1.58), (.030, 1.0))], 10, least=6)
    if p.level < 2:
        x, front, low = .040 * k, z + neck.deep * 1.6, on_trunk(p, .040 * k, .5, 1, .018)
        p.slab([(x - .028 * k, low[1], low[2]), (x + .028 * k, low[1], low[2] - .006 * k), (x + .022 * k, y - .020 * k, front - .004 * k), (x - .022 * k, y - .020 * k, front)], .012 * k, p.rig.trunk, "overtrim", "stripes")


# -- carried on the body -------------------------------------------------------------------------------------------------------------------------


@part("bag.backpack")
def _(p):
    k, rows = p.rig.size, trunk_rows(p, .30, .96)
    y0, y1, z = rows[0].at[1], rows[-1].at[1], -max(r.deep - r.at[2] for r in rows) - .054 * k
    w = {"spine_03": .7, "spine_02": .3}
    ring = lambda y, wide, d, c="plain", keep=0: S.Ring((0, y, z), wide * k, d * k, w, "bag", c, square=3.2, keep=keep)
    p.tube([ring(y0, .092, .050), ring(y0 + .020 * k, .106, .062, "leather"), ring(S.mix(y0, y1, .68), .104, .060, "leather", keep=1), ring(y1, .088, .050)], 8, start=(0, y0 - .006 * k, z), end=(0, y1 + .022 * k, z))
    if p.level == 0:
        p.box((0, S.mix(y0, y1, .30), z - .064 * k), (.120 * k, .100 * k, .040 * k), w, "trim", "leather", taper=.92)
    straps(p, "bag", buttons=False)


@part("bag.shoulder")
def _(p):
    """A bag on the left hip, its strap over the right shoulder."""
    k, row = p.rig.size, trunk_rows(p, .0, .3, .010)[0]
    x, y = row.wide + .034 * k, row.at[1] + .020 * k
    p.box((x, y - .030 * k, .010 * k), (.056 * k, .110 * k, .130 * k), {"pelvis": 1}, "bag", "leather", taper=1.06)
    if p.level == 2:
        return
    p.slab([(x + .029 * k, y - .034 * k, .072 * k), (x + .029 * k, y - .034 * k, -.052 * k), (x + .031 * k, y + .026 * k, -.056 * k), (x + .031 * k, y + .026 * k, .076 * k)], .006 * k, {"pelvis": 1}, "bag", "shade")
    for front in (1, -1):
        points = [on_trunk(p, share * section(p, f)[0], f, front, .012) for f, share in ((.05, .92), (.30, .62), (.55, .28), (.80, -.10), (1.0, -.48))]
        wide, _, ahead = section(p, 1.115)
        points.append((-.62 * wide, height(p, 1.115) + .010 * k, ahead))
        rows = [[p.add((q[0] + a * .010 * k, q[1] + a * .012 * k, q[2]), p.rig.trunk(q)) for a in (-1, 1)] for q in points]
        for a, b in zip(rows, rows[1:]):
            corners = (a[0], a[1], b[1], b[0])
            p.face(corners if front > 0 else corners[::-1], ((.4, .4), (.6, .4), (.6, .6), (.4, .6)), "bag", "plain")


@part("bag.camera")
def _(p):
    """A camera hanging on the chest by its strap."""
    k, w, black = p.rig.size, {"spine_02": .5, "spine_03": .5}, "#30343b"
    _, y, z = on_trunk(p, 0, .55, 1, .004)
    p.box((0, y, z + .026 * k), (.100 * k, .064 * k, .042 * k), w, black)
    p.box((0, y + .038 * k, z + .026 * k), (.036 * k, .016 * k, .034 * k), w, black, taper=.8)
    p.tube([S.Ring((0, y - .002 * k, z + out * k), .024 * k, .024 * k, w, "#8b939c", along=(0, 0, 1), front=(0, 1, 0), crease=out > .06) for out in (.046, .066)], 8, end=(0, y - .002 * k, z + .060 * k))
    if p.level < 2:
        neck = trunk_rows(p, 1.0, 1.18)[-1]
        for side in (1, -1):
            p.path([(side * .046 * k, y + .026 * k, z + .016 * k), (side * neck.wide * 1.35, neck.at[1] - .040 * k, neck.at[2] + neck.deep * 1.35), (side * neck.wide * 1.40, neck.at[1] + .004 * k, neck.at[2] - .010 * k)], .0055 * k, p.rig.trunk, black, sides=4, closed=False)


@part("bag.quiver")
def _(p):
    k, w = p.rig.size, {"spine_03": .8, "spine_02": .2}
    _, _, z = on_trunk(p, 0, .6, -1, .040)
    low, high = (.060 * k, p.rig.at["spine_01"][1], z), (-.070 * k, p.rig.at["neck_01"][1] - .010 * k, z)
    p.path([low, high], [.030 * k, .040 * k], w, "bag", "leather", sides=6, tips=(.006 * k, -.01 * k))
    if p.level < 2:
        way = S.unit(S.sub(high, low))
        for x, d in ((-.014, 0), (.012, .010), (0, -.016)):
            root = S.add(high, (x * k, 0, d * k))
            p.path([root, S.add(root, S.mul(way, .070 * k))], .0045 * k, w, "#caa46a", sides=4, closed=False)
            p.path([S.add(root, S.mul(way, d * k)) for d in (.050, .090)], .012 * k, w, "trim", sides=4, front=(1, 0, 1))
