"""What the toy people hold, push and carry (docs/toy-people.md#props), as parts laid by ``toy_people_shapes.py``.

A recipe declares this file as the Python input ``props`` and calls ``bind(shapes)``. A held thing's origin is where the fist closes, its handle runs along +Y
and its working side looks along +Z. A pole for both fists has its working end where the clip needs it: up the handle for a hoe and a shovel,
down for a broom and a rake. A load's origin is the middle of its underside, a cart's the ground where the person who pushes it stands.
"""
import math

S = None
PROPS = {}
STILL = {"prop": 1}
WOOD, DARKWOOD, IRON, STEEL, RED, YELLOW, GREEN, BLUE, CREAM = "#b98250", "#7d5433", "#6f7a84", "#aeb8c0", "#d8503f", "#f0bf45", "#4f9a63", "#4c86c6", "#f3ead6"


def bind(shapes):
    global S
    S = shapes


def prop(name):
    def keep(make):
        PROPS[name] = make
        return make
    return keep


def bar(p, points, thick, colour, cell="plain", sides=6, tips=(.002, .002), front=(0, 0, 1)):
    p.path(points, thick, STILL, colour, cell, sides=sides, tips=tips, front=front)


def shaft(p, low, high, thick=.013, colour=WOOD): bar(p, [(0, low, 0), (0, high, 0)], thick, colour, "wood")


def turned(p, rows, sides=10, colour=CREAM, cell="plain", along=(0, 1, 0), front=(0, 0, 1), start=None, end=None):
    """A round thing: (point on its axis, radius[, colour]) from one end to the other, with hard edges."""
    p.tube([S.Ring(r[0], r[1], r[1], STILL, r[2] if len(r) > 2 else colour, cell, along=along, front=front, crease=True) for r in rows], sides, start=start, end=end, least=5)


def pail(p, y, low, high, tall, colour, rim, full=None, at=(0, 0, 0)):
    x, _, z = at
    up = lambda h: (x, y + h, z)
    turned(p, [(up(0), low, colour), (up(tall), high, rim), (up(tall + .008), high * 1.05, rim), (up(tall + .010), high * .90, colour), (up(tall * .55), high * .84, colour)], 10, start=up(0))
    p.tube([S.Ring(up(tall * .60), high * .90, high * .90, STILL, full or "#4c5157", "fur" if full else "plain")], 10, end=up(tall * (.80 if full else .58)), least=5)


def handle(p, y, wide, up, colour, thick=.006):
    """The bail of a pail, from its front to its back: a fist that hangs down closes round it."""
    points = [(0, y + math.cos(a) * up, math.sin(a) * wide) for a in (-1.571, -.9, 0, .9, 1.571)]
    bar(p, points if p.level == 0 else points[::2], thick, colour, sides=5, front=(1, 0, 0))


@prop("broom")
def _(p):
    shaft(p, -.34, .50)
    turned(p, [((0, -.355, 0), .021), ((0, -.310, 0), .018)], 6, RED)
    p.tube([S.Ring((0, y, 0), w, d, STILL, "#e2b85c", "straw", square=3, crease=y < -.49) for y, w, d in ((-.500, .100, .032), (-.420, .070, .028), (-.345, .026, .020))], 8, start=(0, -.495, 0))


@prop("rake")
def _(p):
    shaft(p, -.47, .50)
    p.box((0, -.470, 0), (.260, .024, .024), STILL, IRON)
    if p.level < 2:
        for x in (-.115, -.069, -.023, .023, .069, .115):
            bar(p, [(x, -.472, .008), (x, -.482, .034), (x, -.516, .040)], .0055, IRON, sides=4)


@prop("hoe")
def _(p):
    shaft(p, -.36, .66)
    bar(p, [(0, .640, 0), (0, .690, .010), (0, .690, .040)], .010, IRON, sides=5)
    p.box((0, .690, .085), (.130, .012, .110), STILL, IRON, "metal")


@prop("shovel")
def _(p):
    shaft(p, -.10, .62)
    bar(p, [(-.050, -.10, 0), (.050, -.10, 0)], .012, DARKWOOD, sides=6, front=(0, 1, 0))
    p.tube([S.Ring((0, y, z), w, d, STILL, STEEL, "metal", square=3, crease=True) for y, w, d, z in ((.590, .030, .012, 0), (.630, .066, .010, .008), (.760, .062, .008, .016), (.810, .020, .005, .020))], 8, start=(0, .575, 0), end=(0, .820, .022))


@prop("sickle")
def _(p):
    shaft(p, -.050, .060, .014, DARKWOOD)
    arc = [(0, .15 + .105 * math.sin(a), .035 - .105 * math.cos(a) + .07) for a in (-1.15, -.5, .2, .9, 1.6, 2.2)]
    bar(p, [(0, .060, 0), arc[0]], .008, IRON, sides=5)
    wide = (.026, .032, .032, .028, .020, .004)
    for a, b, u, v in zip(arc, arc[1:], wide, wide[1:]):
        middle = (0, .15, .105)
        inwards = lambda q, w: S.add(q, S.mul(S.unit(S.sub(middle, q)), w))
        for x, turn in ((-.004, 1), (.004, -1)):
            corners = [S.add(q, (x, 0, 0)) for q in (a, b, inwards(b, v), inwards(a, u))][::turn]
            p.face([p.add(q, STILL) for q in corners], ((0, 0), (1, 0), (1, 1), (0, 1)), STEEL, "metal")


@prop("axe")
def _(p):
    shaft(p, -.240, .330, .015)
    p.tube([S.Ring((0, .270, z), w, h, STILL, c, "metal", along=(0, 0, 1), front=(0, 1, 0), square=3, crease=True) for z, w, h, c in ((-.040, .020, .032, IRON), (.020, .021, .034, IRON), (.090, .010, .062, STEEL), (.125, .002, .082, STEEL))], 8, start=(0, .270, -.045), end=(0, .270, .126))


@prop("pickaxe")
def _(p):
    shaft(p, -.240, .330, .015)
    bar(p, [(0, .240, .210), (0, .290, .110), (0, .312, 0), (0, .290, -.110), (0, .240, -.210)], [.006, .018, .022, .018, .006], IRON, "metal", front=(1, 0, 0))


@prop("hammer")
def _(p):
    shaft(p, -.070, .150, .013)
    turned(p, [((0, .160, -.055), .012), ((0, .160, -.010), .020), ((0, .160, .040), .020), ((0, .160, .046), .027), ((0, .160, .070), .027)], 8, IRON, along=(0, 0, 1), front=(0, 1, 0), start=(0, .160, -.060), end=(0, .160, .070))


@prop("spanner")
def _(p):
    p.box((0, .040, 0), (.026, .200, .012), STILL, STEEL, "metal")
    for x in (-.026, .026):
        p.box((x, .172, 0), (.022, .070, .014), STILL, STEEL, "metal", taper=.7)
    p.box((0, .142, 0), (.066, .024, .014), STILL, STEEL, "metal")


@prop("club")
def _(p):
    bar(p, [(0, -.090, 0), (0, .060, 0), (0, .230, 0), (.006, .400, 0), (.004, .450, 0)], [.018, .020, .036, .054, .040], DARKWOOD, "wood", sides=7, tips=(.008, .018))
    if p.level < 2:
        for a, y in ((.3, .30), (2.2, .33), (4.1, .29), (1.2, .40), (3.2, .41), (5.2, .39)):
            out = (math.sin(a), 0, math.cos(a))
            bar(p, [S.add((.005, y, 0), S.mul(out, .036)), S.add((.005, y + .008, 0), S.mul(out, .078))], [.013, .002], STEEL, sides=4, front=(0, 1, 0))


@prop("sword")
def _(p):
    shaft(p, -.070, .040, .014, DARKWOOD)
    turned(p, [((0, -.092, 0), .012), ((0, -.080, 0), .020), ((0, -.068, 0), .012)], 6, YELLOW, start=(0, -.096, 0), end=(0, -.066, 0))
    p.box((0, .050, 0), (.030, .022, .130), STILL, YELLOW)
    p.tube([S.Ring((0, y, 0), w, d, STILL, STEEL, "metal", crease=True) for y, w, d in ((.060, .009, .030), (.390, .007, .024))], 4, end=(0, .470, 0), least=4)


@prop("bow")
def _(p):
    points = [(0, -.360, -.120), (0, -.300, -.050), (0, -.160, .014), (0, 0, 0), (0, .160, .014), (0, .300, -.050), (0, .360, -.120)]
    bar(p, points if p.level < 2 else points[::3], [.006, .010, .013, .016, .013, .010, .006] if p.level < 2 else [.007, .015, .007], DARKWOOD, "wood", front=(1, 0, 0))
    bar(p, [(0, -.045, 0), (0, .045, 0)], .019, RED, "leather", sides=6)
    if p.level < 2:
        bar(p, [(0, -.355, -.118), (0, .355, -.118)], .0025, CREAM, sides=4, front=(1, 0, 0))


@prop("arrow")
def _(p):
    """Its nock is in the fist, its point ahead."""
    for a, b, thick, colour in ((-.010, .500, .005, "#caa46a"), (.500, .545, [.013, .001], STEEL), (0, .070, [.018, .012], RED)):
        bar(p, [(0, 0, a), (0, 0, b)], thick, colour, sides=4, front=(0, 1, 0))


@prop("torch")
def _(p):
    bar(p, [(0, -.120, 0), (0, .260, 0)], [.014, .020], DARKWOOD, "wood")
    turned(p, [((0, .240, 0), .026), ((0, .310, 0), .036)], 7, "#4a3527", cell="leather", start=(0, .236, 0))
    p.tube([S.Ring((0, y, 0), r, r, STILL, c, "plain") for y, r, c in ((.300, .036, "#ff8a2a"), (.345, .050, "#ffa63a"), (.400, .034, "#ffd35c"))], 7, end=(.006, .480, 0), least=5)


@prop("shield")
def _(p):
    """Round, held by the grip behind it: the face looks along +Z."""
    n = p.sides(14, 7)
    turned(p, [((0, 0, .022), .215, "#5d666f"), ((0, 0, .040), .215, "#5d666f"), ((0, 0, .046), .190, "#8d3a32"), ((0, 0, .062), .100, "#8d3a32"), ((0, 0, .066), .066, "#8a939c"), ((0, 0, .092), .040, "#8a939c")], n, along=(0, 0, 1), front=(0, 1, 0), end=(0, 0, .098))
    back = [p.add((.214 * math.sin(math.tau * i / n), .214 * math.cos(math.tau * i / n), .024), STILL) for i in range(n)]
    middle = p.add((0, 0, .044), STILL)
    for i in range(n):
        p.face((back[i], back[(i + 1) % n], middle), ((0, .5), (1, .5), (.5, 1)), DARKWOOD, "wood")
    bar(p, [(0, -.075, .024), (0, -.050, 0), (0, .050, 0), (0, .075, .024)], .011, "#4a3527", sides=5)


@prop("watering-can")
def _(p):
    """Held by the handle over it: the can hangs below the fist and its spout looks along +Z."""
    pail(p, -.215, .066, .060, .125, GREEN, "#3f8053")
    handle(p, -.100, .054, .100, "#3f8053", .010)
    bar(p, [(0, -.185, .055), (0, -.150, .120), (0, -.085, .185)], [.016, .012, .010], GREEN, sides=6)
    turned(p, [((0, -.092, .176), .012), ((0, -.070, .204), .030)], 8, "#3f8053", along=(0, .6, .8), front=(0, 1, 0), end=(0, -.068, .206))


@prop("bucket")
def _(p):
    pail(p, -.230, .058, .076, .130, STEEL, IRON)
    handle(p, -.098, .076, .098, IRON)


@prop("feed-bucket")
def _(p):
    pail(p, -.230, .058, .076, .130, YELLOW, "#c9962c", full="#c98a3d")
    handle(p, -.098, .076, .098, IRON)


@prop("feed-bowl")
def _(p):
    pail(p, -.030, .050, .090, .060, WOOD, DARKWOOD, full="#e0b04b")


@prop("seed-bag")
def _(p):
    p.tube([S.Ring((0, y, 0), w, d, STILL, "#c9a36a", "leather", square=2.6) for y, w, d in ((-.150, .060, .050), (-.110, .080, .064), (-.030, .070, .056), (.010, .050, .040))] + [S.Ring((0, .030, 0), .064, .052, STILL, "#b08a52", "shade", crease=True), S.Ring((0, .018, 0), .046, .036, STILL, "#e0b04b", "fur")], 10, start=(0, -.158, 0), end=(0, .034, 0), least=6)


@prop("basket")
def _(p):
    """A basket hung on the arm or carried in both hands, full of apples."""
    p.tube([S.Ring((0, y, 0), w, d, STILL, c, "straw", square=2.6, crease=crease) for y, w, d, c, crease in ((0, .100, .070, "#c58f4e", True), (.110, .130, .094, "#c58f4e", False), (.116, .140, .102, "#a06f38", True), (.130, .138, .100, "#a06f38", True), (.120, .118, .082, "#7d5433", False))], 10, start=(0, 0, 0), least=6)
    handle(p, .120, .094, .130, "#a06f38", .009)
    for x, z, c in ((-.060, .020, RED), (.010, -.024, "#e8743c"), (.064, .018, RED), (.004, .040, "#8fbf4d"))[:4 if p.level < 2 else 1]:
        r = .040 if p.level < 2 else .080
        p.tube([S.Ring((x, .108 + r * h, z), r * w, r * w, STILL, c) for h, w in ((-.2, .95), (.35, .95), (.8, .6))], 7, end=(x, .108 + r, z), least=5)


@prop("crate")
def _(p):
    """A crate of cabbages, carried in both hands: its origin is the middle of its underside."""
    w, h, d, t = .300, .150, .210, .014
    p.box((0, .010, 0), (w, .020, d), STILL, DARKWOOD, "wood")
    for side in (1, -1):
        for y in ((.046, .112) if p.level < 2 else (.078,)):
            tall = .052 if p.level < 2 else .120
            p.box((0, y, side * (d / 2 - t / 2)), (w, tall, t), STILL, WOOD, "wood")
            p.box((side * (w / 2 - t / 2), y, 0), (t, tall, d), STILL, WOOD, "wood")
    for x, z, c in ((-.080, -.030, "#8fc26a"), (.010, .032, "#7db45c"), (.092, -.022, "#96c972"))[:3 if p.level < 2 else 1]:
        r = .058 if p.level < 2 else .120
        p.tube([S.Ring((x, .112 + r * u, z), r * v, r * v * (1 if p.level < 2 else .6), STILL, c, "fur") for u, v in ((-.2, .9), (.35, .95), (.8, .6))], 7, end=(x, .112 + r, z), least=5)


@prop("box")
def _(p):
    """A parcel, carried in both hands."""
    p.box((0, .105, 0), (.270, .210, .220), STILL, "#c9975c")
    if p.level < 2:
        p.box((0, .106, 0), (.060, .214, .223), STILL, "#e6c590")


@prop("cement-sack")
def _(p):
    p.tube([S.Ring((x, .070, 0), w, d, STILL, "#d8cfbd", "leather", along=(1, 0, 0), front=(0, 0, 1), square=2.8) for x, w, d in ((-.170, .030, .080), (-.120, .068, .100), (0, .078, .108), (.120, .068, .100), (.170, .030, .080))], 8, start=(-.176, .070, 0), end=(.176, .070, 0))


@prop("toolbox")
def _(p):
    p.box((0, -.140, 0), (.110, .100, .240), STILL, RED, "metal")
    p.box((0, -.082, 0), (.104, .020, .232), STILL, "#a83a2e")
    points = [(0, -.075, -.070), (0, -.004, -.050), (0, -.004, .050), (0, -.075, .070)]
    bar(p, points, .009, IRON, sides=5, front=(1, 0, 0))


@prop("cart")
def _(p):
    """A two-wheeled hand cart, its bar before whoever pushes it."""
    y, z = .335, .760
    p.box((0, y - .080, z), (.360, .030, .440), STILL, DARKWOOD, "wood")
    for side in (1, -1):
        p.box((side * .186, y, z), (.024, .150, .460), STILL, GREEN)
        p.box((0, y, z + side * .224), (.360, .150, .022), STILL, GREEN)
        n = p.sides(12, 6)
        x = side * .222
        turned(p, [((x - .017, .130, z + .040), .128, "#4a3527"), ((x + .017, .130, z + .040), .128, YELLOW)], n, along=(1, 0, 0), front=(0, 1, 0), start=(x - .017, .130, z + .040), end=(x + .026, .130, z + .040))
        bar(p, [(side * .110, y + .010, z - .200), (side * .080, .640, .400)], .014, WOOD, "wood")
    bar(p, [(-.215, .645, .385), (.215, .645, .385)], .016, WOOD, "wood", front=(0, 1, 0))


@prop("wheelbarrow")
def _(p):
    """One wheel, two handles beside whoever pushes it."""
    p.tube([S.Ring((0, h, z), w, d, STILL, c, "plain", square=3.4, crease=True) for h, w, d, z, c in ((.250, .100, .130, .480, GREEN), (.420, .190, .230, .460, "#3f8053"), (.424, .176, .216, .460, "#3f8053"), (.290, .100, .130, .480, "#3f8053"))], 8, start=(0, .250, .480), end=(0, .300, .480))
    turned(p, [((-.022, .110, .740), .108, "#3b3a3a"), ((.022, .110, .740), .108, IRON)], p.sides(12, 6), along=(1, 0, 0), front=(0, 1, 0), start=(-.022, .110, .740), end=(.026, .110, .740))
    for side in (1, -1):
        bar(p, [(side * .210, .470, .050), (side * .180, .390, .300), (side * .036, .120, .740)], .014, WOOD, "wood")
        bar(p, [(side * .130, .300, .330), (side * .140, .002, .300)], .012, IRON, sides=5)


@prop("camera")
def _(p):
    """Held up before the eyes: the lens looks along +Z."""
    black = "#30343b"
    p.box((0, 0, 0), (.120, .074, .046), STILL, black)
    p.box((0, .046, 0), (.044, .020, .038), STILL, black, taper=.8)
    turned(p, [((0, 0, .022), .028), ((0, 0, .052), .026)], 8, "#8b939c", along=(0, 0, 1), front=(0, 1, 0), end=(0, 0, .044))


@prop("cup")
def _(p):
    turned(p, [((0, -.045, 0), .026, RED), ((0, .045, 0), .034, CREAM), ((0, .050, 0), .036, CREAM), ((0, .052, 0), .020, CREAM)], 8, start=(0, -.045, 0), end=(0, .052, 0))
    bar(p, [(0, .050, 0), (.012, .110, 0)], .005, YELLOW, sides=4)


@prop("ice-cream")
def _(p):
    p.tube([S.Ring((0, y, 0), r, r, STILL, "#d9a05b", "straw") for y, r in ((-.060, .006), (.040, .034))], 8, start=(0, -.066, 0), least=5)
    for y, r, c in ((.056, .040, "#f7b9c6"), (.108, .031, CREAM)):
        p.tube([S.Ring((0, y + r * h, 0), r * w, r * w, STILL, c) for h, w in ((-.6, .9), (0, 1), (.6, .8))], 8, end=(0, y + r, 0), least=5)


@prop("bread-roll")
def _(p):
    p.tube([S.Ring((x, 0, 0), w, w * .9, STILL, "#d79a4e", "plain", along=(1, 0, 0)) for x, w in ((-.066, .014), (-.034, .032), (.034, .032), (.066, .014))], 7, start=(-.074, 0, 0), end=(.074, 0, 0), least=5)
    bar(p, [(-.078, .022, 0), (.078, .022, 0)], .016, "#b8452f", sides=5, front=(0, 1, 0), tips=(.008, .008))


@prop("balloon")
def _(p):
    """The string's end is in the fist; keep the balloon upright, it floats."""
    bar(p, [(0, -.060, 0), (.006, .300, .004), (0, .600, 0)] if p.level == 0 else [(0, -.060, 0), (0, .600, 0)], .0028, CREAM, sides=4)
    p.tube([S.Ring((0, y, 0), r, r, STILL, "trim") for y, r in ((.612, .016), (.670, .078), (.760, .118), (.850, .104))], 10, start=(0, .594, 0), end=(0, .905, 0), least=6)


@prop("map")
def _(p):
    for a, b, za, zb in ((-.120, -.040, .010, -.010), (-.040, .040, -.010, .010), (.040, .120, .010, -.010)):
        corners = [(a, -.070, za), (b, -.070, zb), (b, .090, zb), (a, .090, za)]
        p.face([p.add(q, STILL) for q in corners], ((0, 0), (1, 0), (1, 1), (0, 1)), "#eadfb8", "plain")
        p.face([p.add(S.add(q, (0, 0, -.003)), STILL) for q in reversed(corners)], ((0, 0), (1, 0), (1, 1), (0, 1)), "#9cc48a", "floral")


@prop("mixing-bowl")
def _(p):
    pail(p, -.020, .050, .100, .074, "#5f9ec4", CREAM, full="#f0d9a0")
    bar(p, [(.030, .030, 0), (.090, .140, 0)], .009, WOOD, "wood", sides=5)


@prop("oven-tray")
def _(p):
    """A tray of loaves, carried in both hands."""
    p.box((0, .010, 0), (.300, .018, .200), STILL, IRON, "metal")
    for x in (-.085, 0, .085)[:3 if p.level < 2 else 1]:
        p.tube([S.Ring((x, .018 + h, 0), w, .070, STILL, "#d79a4e", "plain") for h, w in ((0, .034), (.030, .032))], 8, end=(x, .050, 0), least=5)


@prop("wood-bundle")
def _(p):
    """Logs, carried in both hands or on a raider's back."""
    for x, y in (((0, .045), (0, .125)) if p.level == 2 else ((-.052, .048), (.052, .048), (0, .134))):
        turned(p, [((-.190, y, x), .050, "#8a5a34"), ((.190, y, x), .050, "#e0b985")], 7, along=(1, 0, 0), cell="wood", start=(-.190, y, x), end=(.190, y, x))
    if p.level < 2:
        turned(p, [((-.02, .078, 0), .112, "#caa46a"), ((.02, .078, 0), .112, "#caa46a")], 8, along=(1, 0, 0))


@prop("loot-sack")
def _(p):
    p.tube([S.Ring((0, y, 0), w, w * .9, STILL, c, "leather") for y, w, c in ((0, .080, "#a98a5c"), (.060, .125, "#a98a5c"), (.140, .110, "#a98a5c"), (.200, .044, "#7d5433"), (.216, .040, "#a98a5c"), (.250, .066, "#a98a5c"))], 9, start=(0, -.004, 0), end=(0, .235, 0), least=6)


@prop("plank")
def _(p): p.box((0, 0, 0), (.090, .020, .620), STILL, WOOD, "wood")


@prop("surveyor-board")
def _(p):
    """A clipboard."""
    p.box((0, .040, 0), (.130, .180, .010), STILL, DARKWOOD, "wood")
    p.box((0, .034, .007), (.110, .150, .004), STILL, CREAM)
    p.box((0, .122, .010), (.050, .020, .014), STILL, STEEL)
