"""The people of Arcania's miniatures (docs/arcania-board.md): bodies, heads, weapons and what is worn on the back, each a part of
its own on one skeleton. A game puts a figure together from parts and paints it: a face names a colour slot, not a colour.

``arcania_board.py`` loads this file as its input ``people`` and calls ``use(shapes, figures)`` with Tidefall's shapes and figures.
A part is a function that returns what ships and what only the bake sees. Paint names are slots, or ``slot.kind`` where the
same slot is painted another way.
"""
import math

import numpy as np

X, Y, Z = np.eye(3)
PARTS = {}


def use(shapes, figures):
    globals().update({name: shapes[name] for name in ("Shape", "v", "unit", "turn", "smooth")})
    globals().update({name: figures[name] for name in ("leg", "fist", "grip_of", "frame_along", "skeleton", "face_detail")})
    at = dict(figures["TROOP_JOINTS"])
    right, along = grip_of({"hand_r": v(-.48, .84, -.01)}, SIZE, "hand_r")
    left, left_along = grip_of({"hand_l": v(.48, .84, -.01)}, SIZE)
    bones, joints = skeleton(at, chains=[
        ("spine_03", "cape", [(0, .84, -.13), (0, .62, -.18), (0, .40, -.22), (0, .18, -.25)]),
        ("pelvis", "tail", [(0, .50, -.12), (0, .40, -.26), (0, .36, -.42)]),
    ], extra=[
        ("hand_r", "weapon", right, right + along * .3), ("lowerarm_l", "shield", left + (-.05, .06, 0), left + (-.05, .16, 0)), ("hand_l", "off", left, left + left_along * .3),
        ("spine_03", "wing_l", (.08, .82, -.13), (.24, .92, -.18)), ("spine_03", "wing_r", (-.08, .82, -.13), (-.24, .92, -.18)),
    ])
    globals().update(J=joints, BONES=bones, RIGHT=(right, frame_along(along, X)), LEFT=(left, frame_along(left_along, -X)), SHIELD=left + (-.06, .085, .02))


SIZE = .056
SKIN = "skin"


def part(name):
    def keep(build):
        PARTS[name] = build
        return build
    return keep


def both(s, d, half, half_d):
    for shape, one in ((s, half), (d, half_d)):
        shape.add(one)
        shape.mirrored(one)


def ring_of(y, wide, deep, n, at=0.0, start=0.0):
    return [v(math.sin(math.tau * (i + start) / n) * wide, y, at + math.cos(math.tau * (i + start) / n) * deep) for i in range(n)]


# ---------------------------------------------------------------- bodies

def arms(half, half_d, sleeve, fore, hand, r=(.070, .066, .056, .054), cuff=None):
    a, b, h = J["upperarm_l"], J["lowerarm_l"], J["hand_l"]
    half.tube([
        (a + (-.05, 0, 0), (r[0], r[0] * 1.04), {"clavicle_l": .7, "spine_03": .3}), (a + (.04, 0, 0), (r[1], r[1] * 1.04), "upperarm_l"), (b + (-.02, 0, 0), (r[2], r[2] * 1.04), {"upperarm_l": .6, "lowerarm_l": .4}),
        (b + (.04, 0, 0), (r[2] * 1.02, r[2] * 1.06), "lowerarm_l"), (h + (.012, 0, 0), (r[3], r[3] * 1.05), "lowerarm_l"),
    ], [sleeve, sleeve, fore, fore], 7, side=Y, caps=(False, False))
    if cuff:
        half.tube([(b + (.045, 0, 0), (r[2] * 1.22, r[2] * 1.26), "lowerarm_l"), (b + (.085, 0, 0), (r[2] * 1.2, r[2] * 1.24), "lowerarm_l"), (h + (.0, 0, 0), (r[3] * 1.12, r[3] * 1.18), "lowerarm_l")], ["trim", cuff], 7, side=Y)
    fist(half, J, SIZE, hand)
    for z in (-.034, 0, .034):
        half_d.box(J["hand_l"] + (SIZE * 1.5, .018, z), (SIZE * 1.6, .05, .007), "d.dark", "hand_l", turn(Z, -26))


def trunk(s, stations, paints, n=10):
    s.tube([(v(0, y, z), (wide, deep), w) for y, wide, deep, z, w in stations], paints, n, side=X, caps=(True, False))


CHEST = {"spine_03": 1.0}
MAN = ((.44, .150, .130, 0, "pelvis"), (.53, .142, .120, 0, "pelvis"), (.62, .138, .116, .004, "spine_01"), (.74, .164, .128, .006, CHEST), (.84, .134, .106, 0, CHEST), (.90, .070, .068, 0, "neck_01"))


def flap(s, paint, wide=.085, top=.56, drop=.27, out=.128, flare=.045, border="trim", back=True, w=None):
    """A hanging cloth in front, and its twin behind."""
    rows = (0, .5, .82, 1)
    grid = [[v(x * (1 + .35 * t), top - drop * t - (.03 if x == 0 and t == 1 else 0), out + flare * t) for x in (-wide, 0, wide)] for t in rows]
    ws = [[{"pelvis": 1 - .5 * t, "thigh_r": .5 * t}, {"pelvis": 1.0 - .4 * t, "thigh_l": .2 * t, "thigh_r": .2 * t}, {"pelvis": 1 - .5 * t, "thigh_l": .5 * t}] for t in rows]
    s.sheet(grid, paint, w or ws, .016, border=border)
    if back:
        s.sheet([[p * (-1, 1, -1) for p in row] for row in grid], paint, [[q[2], q[1], q[0]] for q in ws], .016, border=border)


def skirt(s, paint, top, hem, wide0, deep0, wide1, deep1, n=14, border="trim", front=0.0, rows=(0, .35, .7, .94, 1), stride=.62, folds=.0):
    """Cloth all round from the waist: its sides go with the legs. ``front`` leaves it open there, in degrees each way."""
    grid, ws = [], []
    for t in rows:
        line, w = [], []
        for q in range(n + 1):
            u = q / n
            angle = math.radians((180 - front) * (1 - 2 * u))
            x, z = math.sin(angle), math.cos(angle)
            k = t ** .8
            ripple = 1 + folds * t * (1 if q % 2 else -1)
            line.append(v(x * (wide0 + (wide1 - wide0) * k) * ripple, top + (hem - top) * t, z * (deep0 + (deep1 - deep0) * k) * ripple))
            hang = smooth(t * 1.15) * stride
            left = smooth((x + .55) / 1.1)
            low = max(0.0, t - .5) * .8
            w.append({"pelvis": 1 - hang, "thigh_l": hang * left * (1 - low), "calf_l": hang * left * low, "thigh_r": hang * (1 - left) * (1 - low), "calf_r": hang * (1 - left) * low})
        if front == 0:
            line[-1], w[-1] = line[0], w[0]
        grid.append(line)
        ws.append(w)
    s.sheet(grid, paint, ws, .018, border=border)


def mantle(s, paint, rows, border="trim", open_=30, n=12, sway=.5):
    """A short cape round the shoulders: ``rows`` of (height, half width, half depth, forward)."""
    grid, ws = [], []
    for i, (y, wide, deep, at) in enumerate(rows):
        line, w = [], []
        for q in range(n + 1):
            t = math.radians((180 - open_) * (1 - 2 * q / n)) + math.pi
            x, z = -math.sin(t), math.cos(t)
            line.append(v(x * wide, y - .03 * abs(z) * (i / (len(rows) - 1)), at + z * deep))
            side = "l" if x > 0 else "r"
            arm = sway * abs(x) * (i / (len(rows) - 1))
            w.append({"spine_03": 1 - arm, f"upperarm_{side}": arm})
        grid.append(line)
        ws.append(w)
    s.sheet(grid, paint, ws, .018, border=border)


def belt(s, d, y=.572, wide=.154, deep=.132, paint="leather", buckle="trim"):
    s.tube([(v(0, y - .028, 0), (wide, deep), "pelvis"), (v(0, y + .028, 0), (wide * .98, deep * .98), "pelvis")], paint, 10, side=X)
    s.box((0, y, deep + .004), (.062, .056, .026), buckle, "pelvis", soft=False)
    d.box((0, y, deep + .02), (.03, .026, .02), "d.dark", "pelvis")


def boots(half, thigh=.080, knee=.066, shin=.056, cloth="dark", boot="leather", top=.215, foot=(.064, .235), cuff=None):
    leg(half, J, thigh, knee, shin, cloth, boot, "dark", top=top, foot=foot, n=7, cuff=cuff)


def pauldron(half, half_d, plate="plate", rim="trim", r=1.0, tiers=2):
    a = J["upperarm_l"]
    for i, (out, up, k, tilt) in enumerate(((.012, .030, 1.0, 22), (.070, -.010, .82, 44), (.115, -.05, .66, 60))[:tiers]):
        half.placed(a + (out * r, up * r, 0), turn(Z, -tilt))
        half.lathe([(.104 * r * k, -.036 * r), (.100 * r * k, .012), (.066 * r * k, .056 * r), (0, .074 * r)], [rim, plate, plate], {"clavicle_l": .6 - .25 * i, "upperarm_l": .4 + .25 * i}, 8)
        half.placed()
        half_d.ball(a + (out * r, (up + .055) * r, .055 * r), .012, "d.light", {"clavicle_l": .6 - .25 * i, "upperarm_l": .4 + .25 * i}, 6, 4)


@part("body.plate")
def body_plate():
    """A soldier in a breastplate and pauldrons, with a tabard."""
    s, d, half, half_d = Shape(), Shape(), Shape(), Shape()
    boots(half)
    arms(half, half_d, "cloth", "plate", "leather", cuff="plate")
    pauldron(half, half_d)
    half.ball(J["calf_l"] + (0, .0, .055), (.050, .058, .034), "plate", {"thigh_l": .4, "calf_l": .6}, 7, 4)
    both(s, d, half, half_d)
    trunk(s, MAN, ["cloth"] * 5)
    s.tube([(v(0, .625, .004), (.152, .130), "spine_02"), (v(0, .745, .010), (.182, .148), "spine_03"), (v(0, .850, .0), (.142, .116), "spine_03")], "plate", 10, side=X)
    d.plate([(-.012, .64), (.012, .64), (.012, .82), (-.012, .82)], .03, "d.light", "spine_03", None, (0, 0, .146))
    for side in (-1, 1):
        d.plate([(side * .03, .655), (side * .10, .69), (side * .11, .77), (side * .035, .75)], .05, "d.mid", "spine_03", None, (0, 0, .134))
    flap(s, "team")
    belt(s, d)
    return s, d


@part("body.heavy")
def body_heavy():
    """The same trade in heavier plate: three-tiered shoulders, tassets, a gorget. For heroes and guardians."""
    s, d, half, half_d = Shape(), Shape(), Shape(), Shape()
    boots(half, .088, .074, .064, "plate", "plate", foot=(.070, .245), cuff="trim")
    arms(half, half_d, "cloth", "plate", "leather", r=(.080, .076, .064, .060), cuff="plate")
    pauldron(half, half_d, r=1.22, tiers=3)
    half.ball(J["calf_l"] + (0, .0, .062), (.058, .066, .040), "trim", {"thigh_l": .4, "calf_l": .6}, 7, 4)
    half.plate([(-.065, .07), (.065, .07), (.075, -.07), (0, -.11), (-.075, -.07)], .030, "plate", {"pelvis": .5, "thigh_l": .5}, turn(Y, 62) @ turn(X, -14), (.150, .47, .055), edge="trim", bevel=.16)
    both(s, d, half, half_d)
    trunk(s, [(y, w * 1.10, dd * 1.08, z, b) for y, w, dd, z, b in MAN], ["cloth"] * 5)
    s.tube([(v(0, .615, .004), (.168, .142), "spine_02"), (v(0, .745, .014), (.204, .164), "spine_03"), (v(0, .855, .0), (.160, .128), "spine_03")], "plate", 10, side=X)
    s.tube([(v(0, .845, .005), (.128, .112), "spine_03"), (v(0, .905, .010), (.112, .104), "spine_03")], "trim", 10, side=X, caps=(False, True))
    d.plate([(0, .64), (.05, .72), (.022, .74), (.07, .83), (0, .79), (-.07, .83), (-.022, .74), (-.05, .72)], .05, "d.light", "spine_03", None, (0, 0, .150))
    flap(s, "team", .075, out=.140)
    belt(s, d, wide=.170, deep=.146)
    return s, d


@part("body.fighter")
def body_fighter():
    """Someone quick: a padded jerkin, bare forearms in bracers, a sash with a hanging end."""
    s, d, half, half_d = Shape(), Shape(), Shape(), Shape()
    boots(half, .076, .062, .050, "cloth2", top=.24, foot=(.058, .225), cuff="leather")
    arms(half, half_d, "cloth", SKIN, SKIN, r=(.066, .060, .050, .046))
    b = J["lowerarm_l"]
    half.tube([(b + (.045, 0, 0), (.060, .062), "lowerarm_l"), (b + (.13, 0, 0), (.053, .055), "lowerarm_l")], "leather", 7, side=Y)
    half_d.box(b + (.09, .054, 0), (.012, .02, .10), "d.dark", "lowerarm_l")
    both(s, d, half, half_d)
    trunk(s, [(y, w * .95, dd * .95, z, b) for y, w, dd, z, b in MAN], ["cloth", "cloth", "cloth", "cloth", SKIN])
    skirt(s, "cloth", .575, .36, .142, .122, .176, .158, 12, front=16, rows=(0, .5, .92, 1), stride=.7)
    s.tube([(v(0, .545, 0), (.152, .130), "pelvis"), (v(0, .610, .0), (.146, .126), "spine_01")], "team", 10, side=X)
    s.sheet([[v(-.115 - .01 * k, .57 - .12 * k, .10 + .02 * k), v(-.075, .57 - .125 * k, .128 + .022 * k), v(-.035 + .006 * k, .57 - .12 * k, .128 + .02 * k)] for k in range(3)], "team", [[{"pelvis": 1 - .3 * k, "thigh_r": .3 * k}] * 3 for k in range(3)], .014, border="trim")
    d.placed((0, .74, .118), turn(Z, 36))
    d.box((0, 0, 0), (.036, .34, .045), "d.mid", "spine_03")
    d.placed()
    for y in (.66, .72, .78):
        d.box((0, y, .130), (.09, .010, .02), "d.dark", "spine_03")
    return s, d


@part("body.robe")
def body_robe():
    """A long robe with wide sleeves and a stole in front."""
    s, d, half, half_d = Shape(), Shape(), Shape(), Shape()
    boots(half, .070, .056, .048, "dark", top=.17, foot=(.058, .22))
    a, b, h = J["upperarm_l"], J["lowerarm_l"], J["hand_l"]
    half.tube([(a + (-.05, 0, 0), (.070, .074), {"clavicle_l": .7, "spine_03": .3}), (a + (.05, -.002, 0), (.066, .070), "upperarm_l"), (b, (.066, .070), {"upperarm_l": .5, "lowerarm_l": .5}), (h + (-.05, -.022, 0), (.096, .088), "lowerarm_l"), (h + (-.004, -.030, 0), (.108, .096), "lowerarm_l")],
              ["cloth", "cloth", "cloth", "trim"], 8, side=Y, caps=(False, False))
    half.tube([(h + (-.006, -.030, 0), (.100, .088), "lowerarm_l"), (h + (-.06, -.015, 0), (.050, .046), "lowerarm_l")], "dark", 8, side=Y, caps=(False, True))
    fist(half, J, SIZE, SKIN)
    both(s, d, half, half_d)
    trunk(s, [(y, w * .94, dd * .96, z, b) for y, w, dd, z, b in MAN], ["cloth"] * 5)
    skirt(s, "cloth", .60, .035, .134, .118, .232, .214, 16, stride=.66, folds=.035)
    # The stole: over the shoulders and down to the shins, the side it fights for.
    for side in (-1, 1):
        who = "l" if side > 0 else "r"
        path = [(.875, .085, -.02), (.862, .088, .088), (.74, .066, .142), (.60, .058, .142), (.40, .062, .178), (.20, .068, .206)]
        grid = [[v(side * x + dx, y, z) for dx in (-.034, .034)] for y, x, z in path]
        ws = [[{"spine_03": 1.0}] * 2] * 3 + [[{"pelvis": 1.0}] * 2, [{"pelvis": .5, f"thigh_{who}": .5}] * 2, [{"pelvis": .4, f"thigh_{who}": .3, f"calf_{who}": .3}] * 2]
        s.sheet(grid, "team", ws, .016, border="trim")
        for k, y in enumerate((.66, .50, .30)):
            d.ball((side * .062, y, .150 + .02 * k), (.016, .016, .03), "d.light", "pelvis", 6, 4)
    s.tube([(v(0, .565, 0), (.142, .126), "pelvis"), (v(0, .612, 0), (.138, .122), "spine_01")], "trim", 10, side=X)
    return s, d


@part("body.coat")
def body_coat():
    """A long coat, gloves and tall boots: hunters, runners and people of the road."""
    s, d, half, half_d = Shape(), Shape(), Shape(), Shape()
    boots(half, .074, .062, .054, "cloth2", top=.25, foot=(.060, .23), cuff="dark")
    arms(half, half_d, "cloth", "leather", "leather", r=(.066, .061, .054, .050), cuff="leather")
    both(s, d, half, half_d)
    trunk(s, [(y, w * .92, dd * .94, z, b) for y, w, dd, z, b in MAN], ["cloth"] * 5)
    skirt(s, "cloth", .59, .235, .134, .114, .196, .186, 14, front=22, stride=.72)
    belt(s, d, .575, .146, .126)
    d.placed((0, .73, .112), turn(Z, -38))
    d.box((0, 0, 0), (.034, .36, .05), "d.mid", "spine_03")
    d.placed()
    s.box((.118, .52, .055), (.055, .08, .075), "leather", "pelvis", turn(Y, 24))
    mantle(s, "team", ((.900, .078, .074, 0), (.850, .160, .122, 0), (.768, .205, .158, 0), (.744, .210, .163, 0)), open_=26)
    s.ball((0, .862, .112), .024, "trim", "spine_03", 7, 4)
    return s, d


@part("body.brute")
def body_brute():
    """A broad bare chest, a fur belt, a loincloth, heavy trousers."""
    s, d, half, half_d = Shape(), Shape(), Shape(), Shape()
    boots(half, .094, .078, .066, "cloth2", top=.22, foot=(.072, .25), cuff="hair")
    arms(half, half_d, SKIN, SKIN, SKIN, r=(.092, .092, .070, .066))
    b = J["lowerarm_l"]
    half.tube([(b + (.035, 0, 0), (.080, .084), "lowerarm_l"), (b + (.13, 0, 0), (.072, .076), "lowerarm_l")], "leather", 7, side=Y)
    for x in (.06, .105):
        half_d.placed(b + (x, 0, 0), turn(Z, 90))
        half_d.lathe([(.078, -.008), (.084, 0), (.078, .008)], "d.light", "lowerarm_l", 12, caps=(False, False))
    half_d.placed()
    both(s, d, half, half_d)
    trunk(s, ((.44, .166, .146, 0, "pelvis"), (.53, .160, .140, 0, "pelvis"), (.62, .164, .140, .006, "spine_01"), (.75, .206, .158, .012, CHEST), (.85, .172, .126, 0, CHEST), (.91, .080, .080, 0, "neck_01")), ["cloth2", SKIN, SKIN, SKIN, SKIN], 11)
    for side in (-1, 1):
        d.ball((side * .072, .775, .135), (.075, .055, .035), "d.skin", "spine_03", 9, 5)
        for y in (.60, .655):
            d.ball((side * .036, y, .135), (.034, .026, .022), "d.skin", "spine_01", 8, 4)
    d.placed((0, .74, .13), turn(Z, 40))
    d.box((0, 0, 0), (.045, .42, .08), "d.dark", "spine_03")
    d.placed()
    s.tube([(v(0, .515, 0), (.190, .170), "pelvis"), (v(0, .555, 0), (.202, .180), "pelvis"), (v(0, .600, .002), (.180, .158), "pelvis")], "hair", 11, side=X)
    flap(s, "team", .092, top=.55, drop=.30, out=.170, flare=.03)
    s.ball((0, .558, .186), (.040, .040, .022), "trim", "pelvis", 8, 4)
    return s, d


def rock(s, centre, size, w, seed, paint="stone", n=7, rows=4, rotation=None):
    """A boulder with flat faces."""
    rng = np.random.default_rng(seed)
    r = np.broadcast_to(np.asarray(size, float), (3,))
    frame = np.eye(3) if rotation is None else rotation
    c = np.asarray(centre, float)
    rings = []
    for k in range(rows + 1):
        t = math.pi * k / rows
        if k in (0, rows):
            rings.append([s.vertex(c + frame @ (r * (0, -.92 if k == 0 else .92, 0)), w)])
            continue
        turned = rng.uniform(0, 1)
        rings.append([s.vertex(c + frame @ (r * v(math.sin(t) * math.sin(math.tau * (i + turned) / n), -math.cos(t), math.sin(t) * math.cos(math.tau * (i + turned) / n)) * rng.uniform(.86, 1.12)), w) for i in range(n)])
    for a, b in zip(rings, rings[1:]):
        for i in range(n):
            j = (i + 1) % n
            if len(a) == 1:
                s.face((a[0], b[j], b[i]), paint, False)
            elif len(b) == 1:
                s.face((a[i], a[j], b[0]), paint, False)
            else:
                s.face((a[i], a[j], b[j], b[i]), paint, False)


def cracks(s, spots, w):
    """Light that shows between the stones."""
    for centre, size, lean in spots:
        s.box(centre, size, "glow", w, turn(Z, lean), soft=False)


@part("body.golem")
def body_golem():
    """Boulders held together by light."""
    s, d, half = Shape(), Shape(), Shape()
    h, k, a = J["thigh_l"], J["calf_l"], J["foot_l"]
    rock(half, h + (.035, -.08, 0), (.095, .125, .100), "thigh_l", 3)
    rock(half, k + (.035, -.085, .0), (.088, .125, .092), "calf_l", 5)
    rock(half, a + (.03, -.022, .035), (.100, .056, .125), "foot_l", 7, rows=4)
    u, b, hand = J["upperarm_l"], J["lowerarm_l"], J["hand_l"]
    rock(half, u + (.035, .035, 0), (.150, .125, .140), {"clavicle_l": .55, "upperarm_l": .45}, 11, n=8)
    rock(half, u + (.13, -.01, 0), (.085, .075, .080), "upperarm_l", 13)
    rock(half, b + (.075, -.006, 0), (.115, .098, .105), "lowerarm_l", 17)
    rock(half, hand + (.055, -.01, 0), (.100, .095, .100), "hand_l", 19)
    half.ball(u + (.03, .145, -.02), (.095, .035, .090), "moss", {"clavicle_l": .55, "upperarm_l": .45}, 7, 4)
    s.add(half)
    s.mirrored(half)
    rock(s, (0, .50, 0), (.155, .100, .135), "pelvis", 23, n=8)
    rock(s, (0, .605, .01), (.125, .080, .110), "spine_01", 29)
    rock(s, (0, .765, .008), (.235, .165, .170), "spine_03", 31, n=9, rows=5)
    rock(s, (.09, .865, -.045), (.120, .085, .105), "spine_03", 37)
    rock(s, (-.10, .855, -.035), (.110, .080, .100), "spine_03", 41)
    s.ball((-.03, .925, -.07), (.120, .032, .085), "moss", "spine_03", 8, 4)
    cracks(s, (((.045, .76, .168), (.020, .10, .020), 24), ((-.03, .71, .165), (.018, .085, .020), -38), ((.0, .815, .152), (.016, .07, .022), 62)), "spine_03")
    flap(s, "team", .105, top=.545, drop=.25, out=.150, flare=.012)
    s.tube([(v(0, .525, 0), (.178, .158), "pelvis"), (v(0, .575, 0), (.170, .150), "pelvis")], "leather", 9, side=X)
    d.placed((0, .765, .16))
    d.lathe([(.07, -.004), (.082, 0), (.07, .004)], "d.light", "spine_03", 18, caps=(False, False))
    d.placed()
    return s, d


@part("body.iron")
def body_iron():
    """A walking furnace of riveted plate."""
    s, d, half, half_d = Shape(), Shape(), Shape(), Shape()
    h, k, a = J["thigh_l"], J["calf_l"], J["foot_l"]
    half.tube([(h + (.03, .02, 0), (.062, .066), {"pelvis": .4, "thigh_l": .6}), (k + (.03, .03, 0), (.056, .060), {"thigh_l": .7, "calf_l": .3})], "steel", 7, side=X)
    half.tube([(k + (.03, .055, .004), (.092, .096), "calf_l"), (k + (.03, .0, .010), (.104, .108), "calf_l"), (a + (.03, .03, .004), (.114, .118), "calf_l")], ["trim", "plate"], 8, side=X)
    half.box(a + (.03, -.035, .045), (.200, .080, .290), "plate", "foot_l", taper=.82)
    u, b, hand = J["upperarm_l"], J["lowerarm_l"], J["hand_l"]
    half.tube([(u + (-.04, 0, 0), (.060, .062), "clavicle_l"), (b + (.02, 0, 0), (.054, .056), {"upperarm_l": .6, "lowerarm_l": .4})], "steel", 7, side=Y)
    half.placed(u + (.03, .015, 0), turn(Z, -26))
    half.lathe([(.150, -.075), (.156, -.045), (.146, .03), (.095, .092), (0, .112)], ["trim", "plate", "plate", "plate"], {"clavicle_l": .55, "upperarm_l": .45}, 9)
    half.placed()
    half.tube([(b + (.02, 0, 0), (.076, .080), "lowerarm_l"), (b + (.075, 0, 0), (.112, .114), "lowerarm_l"), (hand + (-.005, 0, 0), (.104, .108), "lowerarm_l")], ["trim", "plate"], 8, side=Y)
    fist(half, J, .082, "steel")
    for ang in range(0, 360, 60):
        half_d.ball(b + (.085, .108 * math.cos(math.radians(ang)), .110 * math.sin(math.radians(ang))), .012, "d.light", "lowerarm_l", 6, 4)
    both(s, d, half, half_d)
    s.tube([(v(0, .43, 0), (.150, .135), "pelvis"), (v(0, .52, 0), (.168, .150), "pelvis"), (v(0, .575, 0), (.120, .110), "spine_01")], ["trim", "plate"], 10, side=X)
    s.tube([(v(0, .57, .0), (.168, .152), "spine_02"), (v(0, .64, .010), (.222, .186), "spine_03"), (v(0, .78, .012), (.236, .194), "spine_03"), (v(0, .885, .0), (.180, .150), "spine_03"), (v(0, .915, 0), (.110, .100), "spine_03")], ["trim", "plate", "plate", "plate"], 12, side=X)
    for k_ in range(4):
        s.box(((k_ - 1.5) * .040, .725, .196), (.020, .100, .030), "glow", "spine_03", soft=False)
    s.box((0, .785, .190), (.200, .026, .050), "trim", "spine_03", turn(X, -6))
    s.box((0, .664, .186), (.200, .026, .050), "trim", "spine_03", turn(X, 6))
    for side in (-1, 1):
        s.tube([(v(side * .095, .86, -.13), .042, "spine_03"), (v(side * .105, 1.03, -.175), .040, "spine_03"), (v(side * .106, 1.05, -.178), .050, "spine_03"), (v(side * .107, 1.085, -.185), .048, "spine_03")], ["steel", "trim", "trim"], 7, side=X)
        for y in (.66, .74, .82):
            d.ball((side * .175, y, .115), .013, "d.light", "spine_03", 6, 4)
    flap(s, "team", .070, top=.50, drop=.20, out=.150, flare=.02, back=False)
    return s, d


@part("body.imp")
def body_imp():
    """A small fiend: thin limbs, a round belly, hooves and a tail."""
    s, d, half, half_d = Shape(), Shape(), Shape(), Shape()
    h, k, a = J["thigh_l"], J["calf_l"], J["foot_l"]
    half.tube([(h + (0, .05, 0), (.072, .080), {"pelvis": .7, "thigh_l": .3}), (h + (.008, -.09, .02), (.060, .068), "thigh_l"), (k, (.040, .044), {"thigh_l": .5, "calf_l": .5}), (a + (0, .05, 0), (.032, .036), "calf_l")], [SKIN, SKIN, SKIN], 7, side=X, caps=(False, False))
    half.tube([(a + (0, .055, .0), (.040, .044), "foot_l"), (a + (0, -.02, .020), (.050, .058), "foot_l"), (a + (0, -.074, .030), (.060, .078), "foot_l")], "dark", 7, side=X)
    arms(half, half_d, SKIN, SKIN, SKIN, r=(.056, .046, .040, .040))
    both(s, d, half, half_d)
    trunk(s, ((.44, .118, .110, 0, "pelvis"), (.54, .144, .150, .018, "pelvis"), (.64, .136, .138, .018, "spine_01"), (.76, .130, .108, .0, CHEST), (.85, .108, .090, 0, CHEST), (.91, .060, .060, 0, "neck_01")), [SKIN] * 5)
    s.ball((0, .575, .115), (.075, .085, .070), "glow", "spine_01", 8, 5)
    s.tube([(J["tail_1"], .036, "tail_1"), (v(0, .43, -.20), .030, "tail_1"), (J["tail_2"], .024, "tail_2"), (v(0, .37, -.40), .016, "tail_2")], SKIN, 6, side=X)
    s.plate([(0, -.02), (.06, .05), (0, .13), (-.06, .05)], .025, "glow", "tail_2", turn(X, -72), (0, .37, -.40), bevel=.3)
    flap(s, "team", .072, top=.50, drop=.17, out=.135, flare=.0, back=False)
    return s, d


# ---------------------------------------------------------------- heads

TOP = (0, 1.062, .018)
SKULL = (.114, .130, .118)


def face(s, d, look=None, centre=TOP, r=SKULL, jaw=True):
    c = v(*centre)
    s.ball(c, r, SKIN, "Head", 9, 6)
    s.tube([(v(0, .87, 0), (.052, .052), "neck_01"), (c + (0, -.06, -.012), (.050, .054), "Head")], SKIN, 7, side=X, caps=(False, False))
    if jaw:
        s.box(c + (0, -r[1] * .76, r[2] * .55), (r[0] * .74, r[1] * .46, r[2] * .56), SKIN, "Head", taper=1.3, soft=True)
    s.box(c + (0, -.016, r[2] * 1.03), (.030, .046, .036), SKIN, "Head", taper=.6)
    face_detail(d, tuple(c + (0, .004, 0)), r, SKIN, dict(eyes=.0, frown=-9, brow=.34) | (look or {}))
    d.M = ["d.dark" if paint == "hair" else paint for paint in d.M]  # the brows lie on the skin's own colour


def shell(s, rows, paint, open_=37, n=10, w="Head", border=None, thick=.02):
    """A hood, a helmet's bowl or a head of hair: ``rows`` of (height, half width, front, back), open towards the face."""
    grid, ws = [], []
    wide_open = open_ if isinstance(open_, (tuple, list)) else (open_,) * len(rows)
    for (y, wide, front, back), gap in zip(rows, wide_open):
        line = []
        for q in range(n + 1):
            t = math.radians((180 - gap) * (1 - 2 * q / n)) + math.pi
            line.append(v(-math.sin(t) * wide, y, (front + back) / 2 + math.cos(t) * (front - back) / 2 * 1.10))
        grid.append(line)
        ws.append([{"Head": 1.0} if y > .97 or w == "Head" else {"Head": .5, "neck_01": .5}] * (n + 1))
    s.sheet(grid, paint, ws, thick, border=border)
    return grid


HOOD = ((1.262, .040, -.030, -.150), (1.212, .108, .080, -.152), (1.120, .152, .130, -.142), (1.012, .154, .128, -.116), (.930, .118, .092, -.086))


def hood(s, paint, rim, rows=HOOD, open_=37, peak=None):
    grid = shell(s, rows, paint, open_, 10)
    s.sheet([[v(-.036, rows[0][0], -.038), v(0, rows[0][0] + .007, -.038), v(.036, rows[0][0], -.038)], [grid[1][-1], v(0, rows[1][0] + .010, rows[1][2] + .028), grid[1][0]]], paint, [["Head"] * 3] * 2, .018)
    edge = [line[0] for line in grid[1:]][::-1] + [v(0, rows[1][0] + .005, rows[1][2] + .032)] + [line[-1] for line in grid[1:]]
    s.tube([(p + (0, 0, .004), .016, "Head") for p in edge], rim, 5, side=Z)
    if peak:
        s.tube([(v(*p), r, "Head") for p, r in peak], paint, 6, side=X)


@part("head.hood")
def head_hood():
    s, d = Shape(), Shape()
    face(s, d)
    hood(s, "team", "trim", peak=(((0, 1.21, -.06), (.074, .080)), ((0, 1.27, -.14), (.046, .050)), ((0, 1.25, -.24), (.012, .012))))
    s.plate([(-.05, .03), (.05, .03), (.03, -.04), (-.02, -.05)], .03, "hair", "Head", turn(X, -14), v(*TOP) + (0, .085, .108))
    return s, d


@part("head.cowl")
def head_cowl():
    """A deep hood with only two lights in its shade."""
    s, d = Shape(), Shape()
    s.ball(v(*TOP) + (0, 0, -.01), (.112, .128, .110), "ink", "Head", 8, 6)
    hood(s, "cloth", "trim", peak=(((0, 1.21, -.05), (.080, .086)), ((0, 1.31, -.10), (.050, .054)), ((0, 1.40, -.13), (.010, .010))))
    for side in (-1, 1):
        s.ball(v(*TOP) + (side * .044, .012, .098), (.022, .014, .014), "glow", "Head", 6, 4)
    return s, d


@part("head.helm")
def head_helm():
    """A closed helm: eyes that glow in a dark slot."""
    s, d = Shape(), Shape()
    top = v(0, 1.075, .015)
    s.placed(top)
    s.lathe([(.112, -.165), (.150, -.120), (.158, .02), (.136, .100), (.080, .150), (0, .166)], ["trim", "plate", "plate", "plate", "plate"], "Head", 10)
    s.placed()
    for t in np.linspace(-42, 42, 5):
        s.box(top + turn(Y, t) @ v(0, -.004, .150), (.062, .040, .020), "ink", "Head", turn(Y, t), soft=False)
    s.box(top + (0, -.082, .152), (.022, .105, .020), "ink", "Head", turn(X, -4), soft=False)
    for side in (-1, 1):
        s.box(top + (side * .054, -.004, .158), (.038, .018, .016), "glow", "Head", turn(Y, side * 18), soft=False)
    s.tube([(top + (0, .034, .162), (.013, .013), "Head"), (top + (0, .118, .118), (.016, .014), "Head"), (top + (0, .172, .010), (.016, .014), "Head"), (top + (0, .110, -.128), (.014, .012), "Head")], "trim", 5, side=X)
    d.placed(top + (0, .034, 0))
    d.lathe([(.158, -.010), (.168, 0), (.158, .012)], "d.light", "Head", 16, caps=(False, False))
    d.placed()
    return s, d


@part("head.crest")
def head_crest():
    """A plume for a helm."""
    s = Shape()
    grid = [[v(x, 1.075 + y, z) for x in (-.022, .022)] for y, z in ((.150, .115), (.235, .100), (.290, .02), (.290, -.09), (.225, -.19), (.110, -.245), (-.01, -.250))]
    low = [v(0, 1.075 + y, z) for y, z in ((.140, .095), (.165, .060), (.172, .005), (.158, -.06), (.115, -.125), (.05, -.155), (-.03, -.165))]
    for k in range(len(grid) - 1):
        a, b, c, e = grid[k], grid[k + 1], low[k], low[k + 1]
        for x, order in ((0, 1), (1, -1)):
            ids = [s.vertex(p, "Head") for p in (c, e, b[x], a[x])][::order]
            s.face(ids, "team")
        s.face([s.vertex(p, "Head") for p in (a[0], b[0], b[1], a[1])], "team")
    return s, Shape()


@part("head.sallet")
def head_sallet():
    """An open helmet over a face."""
    s, d = Shape(), Shape()
    face(s, d, dict(frown=-14))
    s.placed(v(*TOP) + (0, .035, -.006))
    s.lathe([(.150, -.030), (.146, .004), (.136, .062), (.090, .118), (0, .140)], ["trim", "plate", "plate", "plate"], "Head", 10)
    s.placed()
    shell(s, ((1.10, .140, .06, -.150), (1.00, .142, .03, -.150), (.955, .165, .02, -.185)), "plate", 76, 6, border="trim")
    s.box(v(*TOP) + (0, .020, .140), (.024, .100, .020), "trim", "Head")
    return s, d


@part("head.hornhelm")
def head_hornhelm():
    s, d = head_sallet()
    for side in (-1, 1):
        s.tube([(v(*TOP) + (side * x, y, z), r, "Head") for x, y, z, r in ((.115, .075, 0, .040), (.195, .100, .01, .034), (.240, .170, .02, .024), (.238, .250, .03, .005))], ["trim", "wood", "wood"], 6, side=Z)
    return s, d


@part("head.halohelm")
def head_halohelm():
    """The golden sentinel's helm, before a ring of rays."""
    s, d = head_helm()
    s.placed((0, 1.115, -.125))
    s.placed((0, 1.115, -.125), turn(X, 90))
    s.lathe([(.165, -.010), (.190, -.012), (.190, .012), (.165, .010), (.165, -.010)], "glow", "Head", 14, caps=(False, False), soft=False)
    s.placed()
    for k in range(9):
        a = math.radians(-120 + 30 * k)
        long = .11 if k % 2 == 0 else .06
        s.plate([(-.018, 0), (.018, 0), (0, long)], .014, "glow", "Head", turn(Z, -math.degrees(a)), (math.sin(a) * .19, 1.115 + math.cos(a) * .19, -.125))
    return s, d


def hair_cap(s, rows, tufts=(), paint="hair", open_=52, border=None):
    # Closed over the crown, open from the brow down.
    y, wide, front, back = rows[0]
    crown = (y + .020, .012, (front + back) / 2 + .012, (front + back) / 2 - .012)
    shell(s, (crown, (y + .008, wide * .72, front * .72, back * .72), *rows), paint, (0, 0, 6, 34, *(open_,) * (len(rows) - 2)), 11, border=border, thick=.024)
    for p, wide, tall, lean, yaw in tufts:
        s.plate([(-wide / 2, tall * .5), (wide / 2, tall * .5), (wide * .36, -tall * .2), (0, -tall * .6), (-wide * .32, -tall * .25)], .035, paint, "Head", turn(Y, yaw) @ turn(Z, lean) @ turn(X, -16), v(*TOP) + p, bevel=.16)


SHORT = ((1.205, .070, .070, -.105), (1.165, .120, .108, -.140), (1.090, .134, .085, -.146), (1.020, .124, .010, -.134))
FRINGE = (((-.055, .088, .098), .072, .090, 22, -20), ((.012, .096, .108), .082, .080, -12, 4), ((.072, .076, .088), .058, .110, -24, 28))


@part("head.short")
def head_short():
    s, d = Shape(), Shape()
    face(s, d)
    hair_cap(s, SHORT, FRINGE)
    s.tube([(v(0, 1.135, .124), (.012, .012), "Head"), (v(.095, 1.125, .080), (.012, .012), "Head"), (v(.132, 1.110, -.02), (.012, .012), "Head"), (v(.0, 1.10, -.158), (.012, .012), "Head"), (v(-.132, 1.110, -.02), (.012, .012), "Head"), (v(-.095, 1.125, .080), (.012, .012), "Head"), (v(0, 1.135, .124), (.012, .012), "Head")], "team", 5, side=Y, caps=(False, False))
    return s, d


@part("head.tail")
def head_tail():
    """Hair drawn back into a long tail that flies."""
    s, d = Shape(), Shape()
    face(s, d, dict(brows=.07, frown=-6))
    hair_cap(s, SHORT, FRINGE)
    s.tube([(v(0, 1.17, -.13), .030, "Head"), (v(0, 1.20, -.19), .050, "Head"), (v(0, 1.12, -.27), .056, "Head"), (v(0, .98, -.31), .044, "Head"), (v(0, .86, -.30), .008, "Head")], ["team", "hair", "hair", "hair"], 6, side=X)
    return s, d


@part("head.long")
def head_long():
    """Loose hair to the shoulders."""
    s, d = Shape(), Shape()
    face(s, d, dict(brows=.07, frown=-6))
    hair_cap(s, ((1.215, .070, .070, -.105), (1.170, .126, .105, -.145), (1.080, .146, .075, -.158), (.965, .156, .030, -.165), (.860, .140, -.020, -.185), (.800, .100, -.060, -.190)), FRINGE)
    s.tube([(v(-.128, 1.135, .072), (.011, .011), "Head"), (v(0, 1.150, .132), (.013, .013), "Head"), (v(.128, 1.135, .072), (.011, .011), "Head")], "trim", 5, side=Y)
    s.ball((0, 1.152, .140), .018, "glow", "Head", 6, 4)
    return s, d


@part("head.veil")
def head_veil():
    """A nurse's or a keeper's wimple."""
    s, d = Shape(), Shape()
    face(s, d, dict(brows=.07, frown=-4))
    hair_cap(s, ((1.215, .072, .075, -.110), (1.170, .128, .112, -.146), (1.070, .144, .092, -.155), (.950, .160, .050, -.170), (.830, .180, .020, -.200)), paint="cloth2", open_=42, border="team")
    return s, d


@part("head.hat")
def head_hat():
    """A wide brim and a folded crown: scholars, keepers, people of the road."""
    s, d = Shape(), Shape()
    face(s, d)
    shell(s, SHORT[1:], "hair", 58, 8)
    s.placed(v(*TOP) + (0, .085, -.012), turn(X, -8))
    s.lathe([(.235, -.020), (.240, -.004), (.130, .012), (.122, .070), (.098, .105), (0, .112)], ["trim", "cloth2", "team", "cloth2", "cloth2"], "Head", 12)
    s.placed()
    return s, d


@part("head.pointed")
def head_pointed():
    """A witch's hat, bent at the tip."""
    s, d = Shape(), Shape()
    face(s, d, dict(frown=-12))
    shell(s, ((1.150, .130, .095, -.145), (1.05, .142, .060, -.158), (.93, .150, .02, -.17), (.84, .110, -.03, -.18)), "hair", 56, 9)
    s.placed(v(*TOP) + (0, .080, -.012), turn(X, -10))
    s.lathe([(.245, -.018), (.250, -.002), (.128, .018), (.112, .075), (.070, .165)], ["trim", "cloth", "team", "cloth"], "Head", 12, caps=(True, False))
    s.placed()
    s.tube([(v(0, 1.295, -.050), (.074, .074), "Head"), (v(.01, 1.375, -.080), (.044, .044), "Head"), (v(.05, 1.430, -.120), (.026, .026), "Head"), (v(.10, 1.430, -.150), (.006, .006), "Head")], "cloth", 7, side=X)
    return s, d


@part("head.turban")
def head_turban():
    """Cloth wound about the head and before the mouth: desert marksmen."""
    s, d = Shape(), Shape()
    face(s, d, dict(frown=-13))
    for y, wide, deep, r, lean in ((1.155, .096, .096, .046, 7), (1.200, .072, .072, .046, -9), (1.110, .110, .108, .034, 3)):
        s.tube([(turn(Z, lean) @ v(math.sin(t) * wide, 0, math.cos(t) * deep) + v(0, y, -.008), (r, r * .92), "Head") for t in np.linspace(0, math.tau, 11)], "cloth2", 6, side=Y, caps=(False, False))
    s.ball((0, 1.215, -.008), (.066, .036, .066), "cloth2", "Head", 7, 4)
    s.sheet([[turn(Y, a) @ v(0, y, out) + v(0, 0, .012) for a in (-74, -36, 0, 36, 74)][::-1] for y, out in ((1.042, .128), (.985, .132), (.920, .118))], "team", [["Head"] * 5] * 3, .018, border="trim")
    s.ball((0, 1.150, .138), .022, "glow", "Head", 7, 4)
    return s, d


@part("head.beard")
def head_beard():
    """A smith's bare crown and full beard."""
    s, d = Shape(), Shape()
    face(s, d, dict(frown=-15, brows=.14))
    s.tube([(v(0, y, z), (wide, deep), "Head") for y, wide, z, deep in ((1.045, .118, .055, .062), (.985, .122, .100, .064), (.920, .096, .130, .056), (.850, .052, .145, .040), (.810, .012, .148, .012))], "hair", 8, side=X)
    for side in (-1, 1):
        s.tube([(v(side * .014, 1.018, .138), (.022, .020), "Head"), (v(side * .075, .995, .122), (.022, .020), "Head"), (v(side * .118, .950, .085), (.008, .008), "Head")], "hair", 5, side=Y)
    shell(s, ((1.120, .126, .02, -.142), (1.030, .128, .02, -.140), (.970, .112, -.02, -.130)), "hair", 84, 7)
    s.tube([(v(math.sin(t) * .120, 1.115, .006 + math.cos(t) * .124), (.016, .016), "Head") for t in np.linspace(0, math.tau, 11)], "leather", 5, side=Y, caps=(False, False))
    return s, d


@part("head.golem")
def head_golem():
    s, d = Shape(), Shape()
    rock(s, (0, 1.000, .045), (.108, .100, .112), "Head", 43, n=8)
    rock(s, (0, 1.068, .060), (.098, .040, .090), "Head", 47, n=7)
    s.box((0, .935, .085), (.130, .060, .110), "stone", "Head", taper=1.15)
    for side in (-1, 1):
        s.box((side * .046, 1.012, .148), (.042, .022, .022), "glow", "Head", turn(Z, side * 9), soft=False)
    s.ball((.01, 1.100, .02), (.085, .026, .080), "moss", "Head", 7, 4)
    return s, d


@part("head.iron")
def head_iron():
    s, d = Shape(), Shape()
    s.tube([(v(0, .905, .02), (.105, .100), "Head"), (v(0, .960, .035), (.118, .115), "Head"), (v(0, 1.050, .035), (.112, .110), "Head"), (v(0, 1.110, .025), (.066, .066), "Head")], ["trim", "plate", "plate"], 9, side=X)
    s.box((0, 1.012, .142), (.150, .034, .026), "glow", "Head", soft=False)
    s.box((0, 1.044, .132), (.180, .026, .050), "trim", "Head", turn(X, 10))
    for k in (-1, 0, 1):
        s.box((k * .036, .955, .146), (.016, .050, .022), "ink", "Head", soft=False)
    return s, d


@part("head.imp")
def head_imp():
    s, d = Shape(), Shape()
    c = v(0, 1.055, .035)
    s.ball(c, (.150, .132, .138), SKIN, "Head", 10, 6)
    s.box(c + (0, -.095, .070), (.130, .070, .110), SKIN, "Head", taper=1.3, soft=True)
    for side in (-1, 1):
        s.ball(c + (side * .058, .014, .122), (.032, .024, .022), "glow", "Head", 7, 4)
        s.plate([(0, -.045), (.13, .050), (.17, .13), (.02, .05)], .024, SKIN, "Head", turn(Y, -14 if side > 0 else 194), c + (side * .120, .010, -.01), bevel=.12)
        s.tube([(c + (side * x, y, z), r, "Head") for x, y, z, r in ((.070, .100, .02, .034), (.105, .175, .0, .026), (.090, .245, .02, .005))], "dark", 6, side=Z)
        s.box(c + (side * .024, -.082, .128), (.014, .030, .014), "eye", "Head")
    d.box(c + (0, -.066, .130), (.12, .014, .03), "d.dark", "Head")
    return s, d


# -- the eight heroes' heads: portraits in small

@part("head.runekeeper")
def head_runekeeper():
    """A teal hood edged with gold over a white beard to the belt."""
    s, d = Shape(), Shape()
    face(s, d, dict(frown=-12, brows=.15))
    rows = ((1.285, .044, -.020, -.150), (1.232, .120, .098, -.160), (1.128, .168, .150, -.152), (1.010, .172, .142, -.126), (.915, .140, .100, -.100))
    hood(s, "cloth", "trim", rows, 36, peak=(((0, 1.225, -.06), (.090, .092)), ((0, 1.290, -.150), (.054, .056)), ((0, 1.255, -.260), (.012, .012))))
    s.tube([(v(0, y, z), (wide, deep), w) for y, wide, z, deep, w in ((1.030, .108, .066, .060, "Head"), (.965, .118, .112, .064, "Head"), (.880, .112, .148, .060, "Head"), (.780, .092, .166, .052, {"Head": .5, "spine_03": .5}), (.670, .062, .168, .042, "spine_03"), (.575, .012, .162, .014, "spine_03"))], "hair", 9, side=X)
    for side in (-1, 1):
        s.tube([(v(side * .012, 1.016, .142), (.024, .020), "Head"), (v(side * .072, .985, .138), (.024, .020), "Head"), (v(side * .100, .900, .130), (.010, .010), "Head")], "hair", 5, side=Y)
    s.plate([(0, .045), (.030, 0), (0, -.045), (-.030, 0)], .02, "glow", "Head", turn(X, -30), (0, 1.226, .142))
    return s, d


@part("head.pyromancer")
def head_pyromancer():
    """Red hair that burns upwards behind a gold circlet."""
    s, d = Shape(), Shape()
    face(s, d, dict(brows=.07, frown=-7))
    hair_cap(s, ((1.215, .074, .072, -.110), (1.170, .130, .108, -.150), (1.080, .156, .076, -.172), (.965, .176, .026, -.190), (.850, .170, -.030, -.225), (.760, .110, -.080, -.250)), FRINGE)
    # Tongues of fire that lean back and lick upwards, tall in the middle.
    for x, y, z, tall, lean, back in ((0, 1.205, -.05, .27, 0, -18), (-.065, 1.190, -.04, .21, 15, -10), (.065, 1.190, -.04, .21, -15, -10), (-.115, 1.130, -.08, .19, 26, -24), (.115, 1.130, -.08, .19, -26, -24), (-.140, 1.000, -.15, .17, 30, -44), (.140, 1.000, -.15, .17, -30, -44), (0, 1.10, -.16, .24, 0, -46), (-.07, .92, -.21, .17, 12, -62), (.07, .92, -.21, .17, -12, -62)):
        s.placed((x, y, z), turn(Z, lean) @ turn(X, back))
        s.tube([(v(0, -.03, 0), .052, "Head"), (v(0, tall * .28, .012), .050, "Head"), (v(0, tall * .62, -.018), .028, "Head"), (v(0, tall, .014), .003, "Head")], ["hair", "hair", "glow"], 6, side=X)
    s.placed()
    s.tube([(v(-.126, 1.125, .076), (.013, .013), "Head"), (v(0, 1.132, .134), (.015, .015), "Head"), (v(.126, 1.125, .076), (.013, .013), "Head")], "trim", 5, side=Y)
    s.plate([(0, .046), (.026, 0), (0, -.034), (-.026, 0)], .03, "glow", "Head", None, (0, 1.146, .142))
    return s, d


@part("head.chronomancer")
def head_chronomancer():
    """Silver hair above a high collar, a clock's ring behind."""
    s, d = Shape(), Shape()
    face(s, d, dict(frown=-8))
    hair_cap(s, ((1.225, .070, .075, -.110), (1.180, .128, .118, -.150), (1.090, .148, .080, -.165), (.985, .140, .010, -.160), (.930, .100, -.04, -.150)), (((-.065, .110, .100), .090, .100, 30, -26), ((.020, .120, .110), .100, .080, -24, 6), ((.095, .080, .075), .060, .120, -30, 36)))
    grid = [[v(math.sin(math.radians(a)) * r, y, math.cos(math.radians(a)) * r * .92 - .004) for a in (138, 95, 48, 0, -48, -95, -138)] for y, r in ((1.010, .200), (.930, .160), (.860, .118))]
    s.sheet([[p * (1, 1, -1) for p in row][::-1] for row in grid], "cloth", [["spine_03"] * 7] * 3, .018)
    s.sheet([[p * (1, 1, -1) + (0, .012, 0) for p in grid[0]][::-1], [p * (1, 1, -1) for p in grid[0]][::-1]], "trim", [["spine_03"] * 7] * 2, .022)
    return s, d


@part("back.clock")
def back_clock():
    """The Chronomancer's ring of hours."""
    s, d = Shape(), Shape()
    c = v(0, .98, -.215)
    s.placed(c, turn(X, 90))
    s.lathe([(.290, -.010), (.318, -.013), (.318, .013), (.290, .010), (.290, -.010)], "trim", "spine_03", 20, caps=(False, False), soft=False)
    s.lathe([(.196, -.007), (.212, -.008), (.212, .008), (.196, .007), (.196, -.007)], "trim", "spine_03", 16, caps=(False, False), soft=False)
    s.placed()
    for k in range(12):
        a = math.tau * k / 12
        s.box(c + (math.sin(a) * .252, math.cos(a) * .252, 0), (.014 if k % 3 else .028, .070, .016), "trim" if k % 3 else "glow", "spine_03", turn(Z, -math.degrees(a)), soft=False)
    for a, long in ((-38, .20), (62, .15)):
        s.plate([(-.014, 0), (.014, 0), (.018, long * .7), (0, long), (-.018, long * .7)], .014, "glow", "spine_03", turn(Z, -a), c + (0, 0, .012))
    s.plate([(-.03, .20), (.03, .20), (.012, .0), (-.012, .0)], .02, "steel", "spine_03", None, c + (0, -.30, -.0))
    return s, d


@part("head.warden")
def head_warden():
    """Brown curls and a wreath of leaves."""
    s, d = Shape(), Shape()
    face(s, d, dict(frown=-12))
    hair_cap(s, ((1.215, .080, .078, -.115), (1.170, .134, .112, -.152), (1.080, .150, .078, -.164), (.980, .142, .020, -.160), (.920, .110, -.03, -.150)), (((-.070, .088, .090), .076, .080, 18, -30), ((-.01, .100, .108), .080, .064, -8, 0), ((.062, .088, .094), .076, .080, -18, 26)))
    s.tube([(v(0, .990, .075), (.092, .048), "Head"), (v(0, .940, .088), (.072, .042), "Head"), (v(0, .905, .088), (.03, .02), "Head")], "hair", 7, side=X)
    for k in range(11):
        a = math.radians(-125 + 25 * k)
        s.plate([(0, -.02), (.026, .025), (0, .085), (-.026, .025)], .012, "moss", "Head", turn(Y, math.degrees(a)) @ turn(X, 22) @ turn(Z, 40 if k % 2 else -40), (math.sin(a) * .148, 1.150 + .012 * (k % 2), math.cos(a) * .138 - .008), bevel=.2)
    return s, d


@part("head.battlemage")
def head_battlemage():
    """Dark violet waves, a gold diadem, a rune on the cheek."""
    s, d = Shape(), Shape()
    face(s, d, dict(brows=.08, frown=-14))
    hair_cap(s, ((1.215, .072, .072, -.110), (1.172, .128, .108, -.150), (1.080, .152, .072, -.170), (.965, .172, .020, -.190), (.850, .150, -.040, -.215), (.770, .080, -.090, -.225)), FRINGE)
    for side in (-1, 1):
        s.plate([(-.03, 0), (.03, 0), (0, .15)], .02, "trim", "Head", turn(Y, side * 34) @ turn(Z, -side * 16), (side * .062, 1.135, .118), bevel=.1)
        s.ball((side * .118, .975, .05), (.014, .030, .014), "glow", "Head", 5, 4)
    s.plate([(-.026, 0), (.026, 0), (0, .19)], .024, "trim", "Head", None, (0, 1.130, .134), bevel=.1)
    s.plate([(0, .038), (.022, 0), (0, -.030), (-.022, 0)], .03, "glow", "Head", None, (0, 1.150, .150))
    d.box((.062, 1.030, .108), (.010, .050, .03), "d.dark", "Head", turn(Z, 14))
    d.box((.072, 1.042, .104), (.026, .010, .03), "d.dark", "Head", turn(Z, 34))
    return s, d


@part("head.barbarian")
def head_barbarian():
    """A red mane, a braided beard, war paint over one eye."""
    s, d = Shape(), Shape()
    face(s, d, dict(frown=-20, brows=.16))
    hair_cap(s, ((1.225, .082, .070, -.115), (1.180, .144, .104, -.158), (1.085, .170, .060, -.185), (.965, .190, .010, -.205), (.850, .176, -.040, -.225), (.770, .110, -.090, -.235)), (((-.075, .100, .080), .080, .110, 34, -34), ((0, .110, .098), .090, .080, 6, 0), ((.080, .095, .075), .080, .120, -34, 34)))
    s.tube([(v(0, y, z), (wide, deep), w) for y, wide, z, deep, w in ((1.030, .122, .058, .064, "Head"), (.965, .132, .105, .068, "Head"), (.890, .112, .142, .060, "Head"), (.805, .062, .160, .042, "Head"), (.760, .012, .162, .012, "Head"))], "hair", 9, side=X)
    for side in (-1, 1):
        s.tube([(v(side * .085, .930, .130), (.032, .028), "Head"), (v(side * .095, .840, .160), (.028, .025), "Head"), (v(side * .095, .800, .165), (.022, .020), "Head"), (v(side * .094, .740, .168), (.010, .010), "Head")], ["hair", "trim", "wood"], 6, side=X)
        s.tube([(v(side * .014, 1.014, .142), (.024, .020), "Head"), (v(side * .090, .990, .125), (.024, .020), "Head"), (v(side * .140, .930, .085), (.008, .008), "Head")], "hair", 5, side=Y)
    for x in (.030, .056, .082):
        s.box((x, 1.085, .118 - x * .25), (.012, .105, .024), "glow", "Head", turn(Y, 22), soft=False)
    return s, d


@part("head.archer")
def head_archer():
    """A green hood with gold leaves and a braid over the shoulder."""
    s, d = Shape(), Shape()
    face(s, d, dict(brows=.07, frown=-8))
    s.plate([(-.075, .045), (.075, .045), (.050, -.05), (.0, .0), (-.055, -.06)], .03, "hair", "Head", turn(X, -16), v(*TOP) + (0, .080, .108))
    rows = ((1.285, .042, -.030, -.155), (1.232, .114, .092, -.160), (1.125, .160, .142, -.148), (1.010, .162, .134, -.120), (.925, .128, .096, -.090))
    hood(s, "cloth", "trim", rows, 38, peak=(((0, 1.232, -.07), (.076, .080)), ((0, 1.290, -.170), (.046, .050)), ((0, 1.240, -.275), (.010, .010))))
    s.tube([(v(.075, .985, .105), (.030, .028), "Head"), (v(.095, .895, .140), (.036, .032), {"Head": .5, "spine_03": .5}), (v(.100, .800, .165), (.032, .030), "spine_03"), (v(.098, .725, .170), (.020, .020), "spine_03"), (v(.098, .665, .168), (.018, .016), "spine_03")], ["hair", "hair", "trim", "hair"], 6, side=X)
    for side in (-1, 1):
        for k, (y, z) in enumerate(((1.19, .05), (1.12, .075), (1.04, .06))):
            s.plate([(0, -.02), (.018, .02), (0, .065), (-.018, .02)], .012, "trim", "Head", turn(Y, side * 72) @ turn(Z, side * (24 + 20 * k)), (side * (.128 + .030 * min(k, 1)), y, z), bevel=.2)
    return s, d


@part("head.builder")
def head_builder():
    """A bronze helmet with a brim, a fair beard in braids."""
    s, d = Shape(), Shape()
    face(s, d, dict(frown=-13, brows=.15))
    s.placed(v(*TOP) + (0, .055, 0), turn(X, -6))
    s.lathe([(.190, -.016), (.194, .0), (.152, .014), (.146, .070), (.100, .122), (0, .144)], ["trim", "plate", "trim", "plate", "plate"], "Head", 12)
    s.placed()
    s.tube([(v(*TOP) + (0, .072, .160), (.020, .016), "Head"), (v(*TOP) + (0, .165, .090), (.022, .018), "Head"), (v(*TOP) + (0, .200, -.015), (.022, .018), "Head"), (v(*TOP) + (0, .145, -.120), (.020, .016), "Head")], "trim", 5, side=X)
    s.placed(v(*TOP) + (0, .105, .148), turn(X, 70))
    s.lathe([(.044, -.012), (.044, .010), (.018, .020)], ["trim", "glow"], "Head", 8)
    s.placed()
    s.tube([(v(0, y, z), (wide, deep), w) for y, wide, z, deep, w in ((1.030, .124, .060, .066, "Head"), (.960, .136, .108, .070, "Head"), (.870, .120, .148, .062, "Head"), (.775, .080, .168, .048, {"Head": .5, "spine_03": .5}), (.710, .02, .172, .016, "spine_03"))], "hair", 9, side=X)
    for side in (-1, 1):
        s.tube([(v(side * .082, .900, .150), (.036, .030), "Head"), (v(side * .088, .790, .178), (.032, .028), {"Head": .5, "spine_03": .5}), (v(side * .086, .740, .182), (.026, .024), "spine_03"), (v(side * .084, .665, .180), (.012, .012), "spine_03")], ["hair", "trim", "hair"], 6, side=X)
        s.tube([(v(side * .014, 1.012, .144), (.026, .022), "Head"), (v(side * .092, .985, .128), (.026, .022), "Head"), (v(side * .146, .935, .085), (.008, .008), "Head")], "hair", 5, side=Y)
    shell(s, ((1.10, .134, .02, -.150), (1.00, .138, .02, -.150), (.93, .118, -.02, -.140)), "hair", 82, 7)
    return s, d


# ---------------------------------------------------------------- in the right hand: along the joint ``weapon``'s Y

def held(build, off=False):
    """Draws in the hand's frame: Y along the grip, X towards the figure's left (outwards from its back hand for the left)."""
    def wrapped():
        s, d = Shape(), Shape()
        at, frame = LEFT if off else RIGHT
        s.placed(at, frame)
        d.placed(at, frame)
        build(s, d)
        return s, d
    return wrapped


def tool(name, off=False):
    def keep(build):
        PARTS[name] = held(build, off)
        return build
    return keep


W = "weapon"


def haft(s, low, high, r=.019, paint="wood", w=W, n=6):
    s.tube([(v(0, low, 0), r, w), (v(0, high, 0), r, w)], paint, n, side=X)


def blade(s, long, wide, w=W, base=.12, paint="steel", tip=.12, guard=.165, grip="leather", spin=90, thick=.034):
    s.tube([(v(0, -.10, 0), .020, w), (v(0, base - .02, 0), .020, w)], grip, 5, side=X)
    s.ball((0, -.115, 0), .030, "trim", w, 6, 4)
    s.box((0, base - .015, 0), (.050, .034, guard), "trim", w)
    s.plate([(-wide, base), (wide, base), (wide * 1.1, base + long - tip), (0, base + long), (-wide * 1.1, base + long - tip)], thick, paint, w, turn(Y, spin), bevel=.42)


@tool("hand.sword")
def sword(s, d):
    blade(s, .46, .044)


@tool("hand.saber")
def saber(s, d):
    s.tube([(v(0, -.09, 0), .018, W), (v(0, .09, 0), .018, W)], "leather", 5, side=X)
    s.ball((0, .10, 0), (.052, .018, .052), "trim", W, 8, 4)
    s.plate([(-.030, .11), (.030, .11), (.038, .30), (.085, .48), (.125, .56), (.020, .46), (-.024, .30)], .026, "steel", W, turn(Y, 90), bevel=.4)


@tool("hand.saber2", off=True)
def saber2(s, d):
    s.tube([(v(0, -.09, 0), .018, "off"), (v(0, .09, 0), .018, "off")], "leather", 5, side=X)
    s.ball((0, .10, 0), (.052, .018, .052), "trim", "off", 8, 4)
    s.plate([(-.030, .11), (.030, .11), (.038, .30), (.085, .48), (.125, .56), (.020, .46), (-.024, .30)], .026, "steel", "off", turn(Y, 90), bevel=.4)


@tool("hand.greatsword")
def greatsword(s, d):
    blade(s, .80, .062, base=.17, guard=.26, tip=.16, thick=.042)
    d.plate([(-.012, .20), (.012, .20), (.012, .74), (-.012, .74)], .06, "d.dark", W, turn(Y, 90))


@tool("hand.runeblade")
def runeblade(s, d):
    """The Battlemage's: violet light along the fuller."""
    blade(s, .74, .058, base=.16, guard=.25, tip=.18, thick=.040)
    for y in (.26, .38, .50, .62):
        s.plate([(0, -.040), (.020, 0), (0, .040), (-.020, 0)], .054, "glow", W, turn(Y, 90), (0, y, 0))
    for side in (-1, 1):
        s.plate([(0, 0), (.06, .02), (.10, .10), (.03, .06)], .03, "trim", W, turn(Y, 90 if side > 0 else -90), (0, .14, side * .09), bevel=.1)


@tool("hand.axe")
def axe(s, d):
    haft(s, -.16, .44)
    for side in (1,):
        s.plate([(.012, .28), (.10, .22), (.165, .20), (.185, .33), (.155, .46), (.09, .43), (.012, .40)], .044, "steel", W, turn(Y, 90), edge="steel", bevel=.12)
    s.ball((0, .34, 0), (.036, .070, .036), "trim", W, 7, 4)


@tool("hand.greataxe")
def greataxe(s, d):
    """Two broad bits on a long haft."""
    haft(s, -.42, .60, .024)
    for y in (-.30, -.12, .10):
        s.tube([(v(0, y - .035, 0), .029, W), (v(0, y + .035, 0), .029, W)], "leather", 6, side=X)
    for spin in (90, -90):
        s.plate([(.015, .34), (.10, .27), (.190, .22), (.235, .30), (.250, .43), (.225, .56), (.175, .63), (.10, .57), (.015, .50)], .052, "steel", W, turn(Y, spin), bevel=.13)
    s.ball((0, .42, 0), (.048, .11, .048), "trim", W, 7, 4)
    s.placed(RIGHT[0], RIGHT[1])
    s.lathe([(.030, .58), (.034, .60), (0, .72)], "steel", W, 6)


@tool("hand.hammer")
def hammer(s, d):
    """A mason's and a smith's maul."""
    haft(s, -.22, .42, .021)
    s.box((0, .42, 0), (.135, .135, .250), "steel", W)
    for z in (-.105, .105):
        s.box((0, .42, z), (.155, .155, .030), "trim", W)


@tool("hand.gearhammer")
def gearhammer(s, d):
    """The Builder's: a head of bronze with a turning wheel."""
    haft(s, -.42, .50, .024)
    s.box((0, .50, 0), (.170, .170, .310), "plate", W)
    for z in (-.130, .130):
        s.box((0, .50, z), (.196, .196, .042), "trim", W)
    for x in (-.092, .092):
        s.placed(RIGHT[0] + RIGHT[1] @ v(x, .50, 0), RIGHT[1] @ turn(Z, 90))
        s.lathe([(.060, -.014), (.060, .014), (.020, .020)], ["trim", "glow"], W, 8)
    s.placed(RIGHT[0], RIGHT[1])


@tool("hand.mace")
def mace(s, d):
    haft(s, -.16, .32)
    s.ball((0, .38, 0), (.062, .080, .062), "steel", W, 8, 5)
    for k in range(6):
        s.plate([(.03, .31), (.105, .36), (.105, .42), (.03, .46)], .020, "trim", W, turn(Y, 60 * k))


@tool("hand.spear")
def spear(s, d):
    haft(s, -.52, .62, .017)
    s.plate([(-.018, .60), (.018, .60), (.050, .70), (0, .88), (-.050, .70)], .030, "steel", W, turn(Y, 90), bevel=.4)
    s.tube([(v(0, .55, 0), .028, W), (v(0, .62, 0), .024, W)], "trim", 6, side=X)
    s.sheet([[v(.016, .54 - .02 * k, -.01 - .10 * k), v(.016, .44 + .02 * k, -.01 - .09 * k)] for k in range(3)][::1], "team", [[W] * 2] * 3, .012)


@tool("hand.leafspear")
def leafspear(s, d):
    """The Warden's: a blade like a leaf, vines round the haft."""
    haft(s, -.52, .60, .021)
    s.plate([(-.022, .56), (.022, .56), (.075, .68), (.060, .82), (0, 1.00), (-.060, .82), (-.075, .68)], .036, "steel", W, turn(Y, 90), bevel=.35)
    for k in range(9):
        a = k * 1.25
        s.plate([(0, -.02), (.024, .02), (0, .075), (-.024, .02)], .012, "moss", W, turn(Y, math.degrees(a)) @ turn(X, 38), v(math.sin(a) * .024, -.30 + k * .095, math.cos(a) * .024), bevel=.2)
    s.ball((0, .55, 0), (.036, .046, .036), "trim", W, 7, 4)


@tool("hand.banner")
def banner(s, d):
    """A tall pole with the side's cloth."""
    haft(s, -.50, .92, .018)
    s.plate([(-.020, .92), (.020, .92), (.034, .98), (0, 1.08), (-.034, .98)], .026, "trim", W, turn(Y, 90), bevel=.3)
    s.tube([(v(0, .86, -.03), .012, W), (v(0, .86, .27), .012, W)], "trim", 5, side=Y)
    grid = [[v(.012 * math.sin(k * 1.7), .85 - .125 * k + (.05 if j == 1 and k == 3 else 0), .012 + .115 * j) for j in (0, 1, 2)] for k in range(4)]
    s.sheet(grid, "team", [[W] * 3] * 4, .014, border="trim")
    s.plate([(0, .06), (.042, 0), (0, -.06), (-.042, 0)], .024, "trim", W, turn(Y, 90), (.012, .69, .127))


@tool("hand.staff")
def staff(s, d):
    """A staff that holds a crystal between two horns."""
    haft(s, -.50, .54, .019)
    s.tube([(v(0, .46, 0), .028, W), (v(0, .52, 0), .032, W)], "trim", 6, side=X)
    for side in (-1, 1):
        s.tube([(v(0, .52, side * z), r, W) if y is None else (v(0, y, side * z), r, W) for y, z, r in ((.52, .010, .020), (.58, .070, .017), (.67, .080, .013), (.74, .045, .004))], "trim", 5, side=X)
    s.placed(RIGHT[0] + RIGHT[1] @ v(0, .66, 0), RIGHT[1])
    s.lathe([(0, -.085), (.042, -.01), (.034, .035), (0, .090)], "glow", W, 6, soft=False)


@tool("hand.runestaff")
def runestaff(s, d):
    """The Runekeeper's: a gold ring of runes about a turquoise star."""
    haft(s, -.52, .50, .021)
    c = RIGHT[0] + RIGHT[1] @ v(0, .66, 0)
    ring = RIGHT[1] @ turn(Z, 90)
    s.placed(c, ring)
    s.lathe([(.118, -.014), (.146, -.016), (.146, .016), (.118, .014), (.118, -.014)], "trim", W, 14, caps=(False, False), soft=False)
    s.placed(c, RIGHT[1])
    for k in range(8):
        a = math.tau * k / 8
        s.box((0, math.cos(a) * .170, math.sin(a) * .170), (.024, .044, .020), "trim" if k % 2 else "glow", W, turn(X, math.degrees(a)), soft=False)
    s.lathe([(0, -.090), (.044, -.012), (.044, .012), (0, .090)], "glow", W, 6, soft=False)


@tool("hand.flamestaff")
def flamestaff(s, d):
    """A brazier on a pole."""
    haft(s, -.50, .50, .019, "dark")
    s.lathe([(.026, .48), (.070, .53), (.082, .58), (.060, .585)], ["trim", "trim", "trim"], W, 8)
    for x, z, tall, lean in ((0, 0, .24, 0), (.036, .02, .16, -16), (-.034, .012, .17, 18), (.0, -.04, .15, 0)):
        s.placed(RIGHT[0] + RIGHT[1] @ v(x, .57, z), RIGHT[1] @ turn(Z, lean))
        s.lathe([(.034, 0), (.040, tall * .25), (.022, tall * .62), (0, tall)], "glow", W, 6)
    s.placed(RIGHT[0], RIGHT[1])


@tool("hand.crook")
def crook(s, d):
    """A living staff: a crook with leaves and a flower."""
    haft(s, -.50, .50, .020)
    s.tube([(v(0, .48, 0), .021, W), (v(0, .60, -.02), .021, W), (v(0, .70, .035), .019, W), (v(0, .68, .115), .016, W), (v(0, .60, .125), .012, W)], "wood", 6, side=X)
    s.ball((0, .585, .118), (.036, .036, .036), "glow", W, 7, 5)
    for k, (y, z, a) in enumerate(((.42, .02, 40), (.55, -.03, -50), (.68, .0, 20), (.72, .08, 80), (.30, -.01, -120))):
        s.plate([(0, -.02), (.034, .03), (0, .11), (-.034, .03)], .012, "moss", W, turn(Y, a) @ turn(X, 34), (0, y, z), bevel=.2)


@tool("hand.lantern")
def lantern(s, d):
    """A lantern on a pole."""
    haft(s, -.50, .60, .017)
    s.tube([(v(0, .58, -.01), .014, W), (v(0, .60, .13), .012, W)], "trim", 5, side=Y)
    s.placed(RIGHT[0] + RIGHT[1] @ v(0, .46, .13), RIGHT[1])
    s.lathe([(.040, -.07), (.054, -.055), (.054, .045), (.030, .085), (0, .11)], ["trim", "glow", "trim", "trim"], W, 6, soft=False)
    s.placed(RIGHT[0], RIGHT[1])


@tool("hand.orb")
def orb(s, d):
    """Fire held over the palm."""
    for x, z, tall, lean in ((0, 0, .26, 0), (.040, .02, .17, -20), (-.038, .01, .18, 22), (0, -.045, .16, 0), (0, .05, .15, 6)):
        s.placed(RIGHT[0] + RIGHT[1] @ v(x - .05, .03, z), RIGHT[1] @ turn(X, 0) @ turn(Z, lean))
        s.lathe([(0, -.05), (.044, 0), (.050, tall * .22), (.026, tall * .6), (0, tall)], "glow", W, 6)
    s.placed(RIGHT[0], RIGHT[1])


@tool("hand.sling")
def sling(s, d):
    s.tube([(v(0, -.02, 0), .010, W), (v(0, .14, .03), .009, W), (v(0, .27, .0), .009, W)], "leather", 5, side=X)
    s.ball((0, .31, 0), (.062, .058, .062), "stone", W, 7, 4)


# ---------------------------------------------------------------- in the left hand and on the left arm

@tool("off.bow", off=True)
def bow(s, d):
    s.tube([(v(0, -.09, -.004), (.022, .020), "off"), (v(0, 0, 0), (.020, .019), "off"), (v(0, .09, -.004), (.022, .020), "off")], "leather", 6, side=X)
    for side in (1, -1):
        path = [(.08, .0, .022, .018), (.22, .040, .030, .016), (.38, .030, .028, .015), (.50, -.045, .020, .012), (.55, -.085, .014, .010)]
        s.tube([(v(z, side * y, 0), (w, t), "off") for y, z, w, t in path], ["wood", "wood", "wood", "trim"], 5, side=Z)
    s.tube([(v(-.083, .53, 0), .006, "off"), (v(-.083, -.53, 0), .006, "off")], "eye", 3, side=Z)


@tool("off.greatbow", off=True)
def greatbow(s, d):
    """The Archer's: recurved, with gold leaves at the grip."""
    s.tube([(v(0, -.10, -.004), (.026, .022), "off"), (v(0, .10, -.004), (.026, .022), "off")], "leather", 6, side=X)
    for side in (1, -1):
        path = [(.09, .0, .028, .022), (.24, .055, .040, .020), (.42, .050, .038, .018), (.58, -.040, .030, .016), (.68, -.110, .022, .013), (.74, -.085, .012, .010)]
        s.tube([(v(z, side * y, 0), (w, t), "off") for y, z, w, t in path], ["trim", "wood", "wood", "wood", "trim"], 6, side=Z)
        s.plate([(0, -.02), (.026, .04), (0, .13), (-.026, .04)], .016, "trim", "off", turn(Z, -90 * side + 90 + side * 14), (.045, side * .12, 0), bevel=.2)
    s.tube([(v(-.108, .67, 0), .007, "off"), (v(-.108, -.67, 0), .007, "off")], "glow", 3, side=Z)


@tool("off.book", off=True)
def book(s, d):
    """An open book."""
    for side in (-1, 1):
        s.box((.055, side * .072, .055), (.026, .140, .185), "cloth2", "off", turn(Z, side * 14))
        s.box((.078, side * .070, .055), (.022, .124, .165), "eye", "off", turn(Z, side * 14))
        for z in (.01, .045, .08, .115):
            d.box((.092, side * .070, z), (.012, .09, .012), "d.dark", "off", turn(Z, side * 14))


@tool("off.lantern", off=True)
def off_lantern(s, d):
    s.tube([(v(0, .0, .02), .010, "off"), (v(0, 0, .12), .010, "off")], "trim", 5, side=Y)
    s.placed(LEFT[0] + LEFT[1] @ v(-.12, 0, .06), LEFT[1] @ turn(Z, 90))
    s.lathe([(.044, -.07), (.058, -.055), (.058, .045), (.032, .085), (0, .12)], ["trim", "glow", "trim", "trim"], "off", 6, soft=False)
    s.placed(LEFT[0], LEFT[1])


def shield(outline, build):
    def wrapped():
        s, d = Shape(), Shape()
        s.placed(SHIELD, frame_along(Z, Y))
        d.placed(SHIELD, frame_along(Z, Y))
        s.plate(outline, .050, "team", "shield", edge="trim", bevel=.10)
        build(s, d)
        return s, d
    return wrapped


def boss(s, d):
    s.ball((0, .01, .028), (.058, .058, .042), "trim", "shield", 7, 4)


def round_marks(s, d):
    boss(s, d)
    for k in range(6):
        a = math.tau * k / 6
        d.box((math.sin(a) * .135, math.cos(a) * .135 + .01, .028), (.022, .11, .03), "d.light", "shield", turn(Z, -math.degrees(a)))


def tower_marks(s, d):
    s.plate([(-.030, -.27), (.030, -.27), (.030, .27), (-.030, .27)], .066, "plate", "shield", bevel=.1)
    s.plate([(-.16, -.028), (.16, -.028), (.16, .040), (-.16, .040)], .064, "plate", "shield", bevel=.1)
    boss(s, d)


def star_marks(s, d):
    pts = []
    for k in range(16):
        a, r = math.tau * k / 16, (.165 if k % 4 == 0 else .105) if k % 2 == 0 else .046
        pts.append((math.sin(a) * r, math.cos(a) * r + .01))
    s.plate(pts, .078, "trim", "shield", bevel=.2)
    s.ball((0, .01, .038), (.034, .034, .024), "glow", "shield", 7, 4)


def leaf_marks(s, d):
    for lean, long in ((0, .23), (42, .17), (-42, .17), (84, .13), (-84, .13)):
        s.plate([(0, 0), (.040, long * .45), (0, long), (-.040, long * .45)], .074, "moss", "shield", turn(Z, lean), (0, -.06, 0), bevel=.25)
    s.ball((0, -.05, .036), (.036, .036, .026), "trim", "shield", 7, 4)


def shields():
    circle = [(math.sin(t) * .195, math.cos(t) * .195 + .01) for t in np.linspace(0, math.tau, 12, endpoint=False)]
    kite = [(0, .29), (.10, .25), (.200, .24), (.190, .02), (.105, -.20), (0, -.33), (-.105, -.20), (-.190, .02), (-.200, .24), (-.10, .25)]
    tower = [(-.170, -.33), (.170, -.33), (.185, .0), (.170, .30), (0, .36), (-.170, .30), (-.185, .0)]
    PARTS["off.round"] = shield(circle, round_marks)
    PARTS["off.kite"] = shield(kite, star_marks)
    PARTS["off.tower"] = shield(tower, tower_marks)
    PARTS["off.leaf"] = shield(kite, leaf_marks)


shields()


# ---------------------------------------------------------------- on the back and shoulders

def cape(s, paint, wide0=.135, wide1=.215, low=.10, border="trim", fork=0.0):
    rows, cols = 6, 5
    grid, ws = [], []
    for r in range(rows):
        t = r / (rows - 1)
        line, w = [], []
        for q in range(cols):
            u = 2 * q / (cols - 1) - 1
            line.append(v(-u * (wide0 + (wide1 - wide0) * t), .868 + (low - .868) * t + fork * t ** 3 * (1 - abs(u)), -.125 - .135 * t ** .8 + .030 * u * u - .012 * math.cos(u * 6) * t))
            k = t * 3
            w.append({"spine_03": max(0, 1 - k * 1.6), **{f"cape_{i + 1}": max(0.0, 1 - abs(k - (i + .5))) for i in range(3)}} if t < 1 else {"cape_3": 1.0})
        grid.append(line)
        ws.append(w)
    s.sheet(grid, paint, ws, .020, border=border)
    s.tube([(v(x, .865 + .012 * (1 - abs(x) / .12), -.09 - .03 * (1 - abs(x) / .12)), (.030, .028), "spine_03") for x in (-.13, -.065, 0, .065, .13)], paint, 6, side=Y)


@part("back.cape")
def back_cape():
    s = Shape()
    cape(s, "team")
    return s, Shape()


@part("back.cloak")
def back_cloak():
    """A wide cloak in the figure's own colour."""
    s = Shape()
    cape(s, "cloth", .150, .270, .05)
    return s, Shape()


@part("back.fur")
def back_fur():
    """A pelt over the shoulders."""
    s = Shape()
    s.tube([(v(math.sin(t) * .205, .865 - .02 * abs(math.sin(t)), -.010 + math.cos(t) * .145), (.062, .056), "spine_03") for t in np.linspace(.55, math.tau - .55, 11)], "hair", 7, side=Y)
    for k, t in enumerate(np.linspace(.62, math.tau - .62, 15)):
        s.placed(v(math.sin(t) * .225, .850 - .02 * abs(math.sin(t)), math.cos(t) * .162 - .01), turn(Y, math.degrees(t)) @ turn(X, 108 + (k % 3) * 18))
        s.lathe([(.036, -.03), (.030, .03), (0, .095)], "hair", "spine_03", 5)
    s.placed()
    cape(s, "hair", .150, .200, .30, border=None)
    return s, Shape()


@part("back.leaves")
def back_leaves():
    """The Warden's shoulders: lapping leaves of green and gold."""
    s, half = Shape(), Shape()
    for k in range(9):
        a = math.radians(-70 + 35 * (k % 5) + (17 if k > 4 else 0))
        up = .895 - .055 * (k > 4)
        half.plate([(0, .03), (.046, -.04), (.030, -.12), (0, -.175), (-.030, -.12), (-.046, -.04)], .016, "moss" if k % 3 else "trim", {"clavicle_l": .6, "upperarm_l": .4}, turn(Y, 90 - math.degrees(a)) @ turn(X, -52), (.150 + .072 * math.cos(a) * (1 + (k > 4) * .3), up, .085 * math.sin(a) * 1.2 - .008), bevel=.2)
    s.add(half)
    s.mirrored(half)
    return s, Shape()


@part("back.quiver")
def back_quiver():
    s = Shape()
    s.placed((-.05, .70, -.165), turn(Z, 20) @ turn(X, -8))
    s.lathe([(.044, -.22), (.050, -.19), (.054, .13), (.062, .14), (.062, .18)], ["dark", "leather", "trim", "trim"], "spine_03", 7)
    for i in range(4):
        a = math.tau * i / 4 + .4
        p = v(math.cos(a) * .028, 0, math.sin(a) * .028)
        s.tube([(p + (0, .16, 0), .008, "spine_03"), (p * 1.3 + (0, .30, 0), .008, "spine_03")], "wood", 4, caps=(False, True))
        s.plate([(-.024, .24), (.024, .24), (.028, .31), (0, .335), (-.028, .31)], .008, "team", "spine_03", turn(Y, i * 45), p * 1.3)
    return s, Shape()


@part("back.pack")
def back_pack():
    """A bedroll, a satchel and scrolls."""
    s, d = Shape(), Shape()
    s.box((0, .70, -.185), (.22, .24, .13), "leather", "spine_03", taper=.86)
    s.tube([(v(-.16, .845, -.185), (.050, .050), "spine_03"), (v(.16, .845, -.185), (.050, .050), "spine_03")], "team", 7, side=Y)
    for x in (-.075, .075):
        s.box((x, .72, -.255), (.030, .25, .018), "trim", "spine_03")
    s.tube([(v(.10, .62, -.215), .026, "spine_03"), (v(.135, .95, -.235), .026, "spine_03")], "eye", 6, side=X)
    return s, d


@part("back.chest")
def back_chest():
    """A relic in its shrine, carried on the back."""
    s = Shape()
    s.box((0, .70, -.205), (.24, .26, .17), "wood", "spine_03")
    s.box((0, .85, -.205), (.27, .05, .20), "trim", "spine_03", taper=.8)
    s.box((0, .70, -.295), (.13, .16, .02), "glow", "spine_03", soft=False)
    s.placed((0, .93, -.205))
    s.lathe([(.05, -.06), (.055, -.02), (0, .09)], "glow", "spine_03", 6, soft=False)
    s.placed()
    return s, Shape()


def feather_wing(s, paint, tip, span=1.0):
    """A wing on the joint wing_l: three rows of feathers from one arm."""
    root = J["wing_l"]
    arm = [root, root + v(.17, .15, -.05) * span, root + v(.36, .19, -.09) * span, root + v(.52, .10, -.11) * span]
    s.tube([(p, (r, r * .8), "wing_l") for p, r in zip(arm, (.034, .034, .026, .010))], paint, 6, side=Z)
    for k in range(9):
        t = k / 8
        f = t * 3
        i = min(2, int(f))
        p = arm[i] + (arm[i + 1] - arm[i]) * (f - i)
        long = (.24 + .22 * math.sin(t * 2.3)) * span
        s.plate([(-.030, .02), (.030, .02), (.036, -long * .6), (0, -long), (-.036, -long * .55)], .012, tip if k % 2 else paint, "wing_l", turn(Z, 12 + t * 52) @ turn(X, 10), p + (0, 0, -.012 - .006 * (k % 2)), bevel=.12)


@part("back.wings")
def back_wings():
    """Feathered wings, half spread."""
    s, half = Shape(), Shape()
    feather_wing(half, "cloth2", "glow")
    s.add(half)
    s.mirrored(half)
    return s, Shape()


@part("back.vanes")
def back_vanes():
    """A sprite's four clear wings."""
    s, half = Shape(), Shape()
    for lean, long, wide in ((-52, .50, .115), (-112, .36, .10)):
        half.plate([(0, 0), (wide * .7, long * .35), (wide, long * .7), (0, long), (-wide * .7, long * .75), (-wide * .5, long * .3)], .010, "glow", "wing_l", turn(Y, 18) @ turn(Z, lean), J["wing_l"], bevel=.06, edge="trim")
    s.add(half)
    s.mirrored(half)
    return s, Shape()


@part("back.spikes")
def back_spikes():
    """Crystals that have grown out of the shoulders."""
    s = Shape()
    for k, (x, y, z, tall, lean, back) in enumerate(((.0, .87, -.10, .34, 0, -26), (.11, .87, -.08, .27, -20, -22), (-.12, .86, -.08, .29, 24, -20), (.21, .86, -.02, .22, -42, -8), (-.21, .86, -.02, .20, 44, -8), (.05, .76, -.16, .20, -8, -58), (-.07, .74, -.15, .22, 14, -60))):
        s.placed((x, y, z), turn(Z, lean) @ turn(X, back))
        s.lathe([(.040, -.05), (.052, tall * .3), (.034, tall * .75), (0, tall)], "glow", "spine_03", 5, soft=False)
    s.placed()
    return s, Shape()


@part("back.caldera")
def back_caldera():
    """A burning crater between the shoulders, with rivers of light down the front."""
    s = Shape()
    s.placed((0, .92, -.03))
    s.lathe([(.245, -.08), (.200, .03), (.150, .13), (.105, .14), (.085, .08)], ["stone", "stone", "dark", "dark"], "spine_03", 9, soft=False)
    s.lathe([(.092, .09), (.05, .11), (0, .12)], "glow", "spine_03", 9, caps=(False, False))
    s.placed()
    for x, z, tall in ((0, 0, .22), (.05, .02, .15), (-.045, -.02, .16)):
        s.placed((x, 1.01, z - .03))
        s.lathe([(.030, 0), (.036, tall * .3), (0, tall)], "glow", "spine_03", 5)
    s.placed()
    for x, lean in ((.06, 12), (-.08, -16), (.0, 0)):
        s.box((x, .84, .165), (.026, .15, .03), "glow", "spine_03", turn(Z, lean) @ turn(X, -22), soft=False)
    return s, Shape()


@part("back.grove")
def back_grove():
    """Trees that grow on a giant's shoulders."""
    s = Shape()
    for x, z, tall, r in ((0, -.10, .42, .14), (.17, -.04, .30, .11), (-.17, -.05, .33, .115), (.07, -.19, .28, .10), (-.08, -.20, .26, .095)):
        s.tube([(v(x, .86, z), .026, "spine_03"), (v(x * 1.08, .86 + tall * .5, z), .018, "spine_03")], "wood", 5, side=X)
        s.ball((x * 1.1, .86 + tall * .72, z), (r, r * .86, r), "moss", "spine_03", 7, 5)
        s.ball((x * 1.1 + r * .3, .86 + tall * .98, z + r * .2), (r * .62, r * .55, r * .62), "moss", "spine_03", 6, 4)
    return s, Shape()


@part("back.chapel")
def back_chapel():
    """A lit chapel with two towers on a giant's back."""
    s = Shape()
    s.box((0, .98, -.10), (.24, .24, .20), "stone", "spine_03")
    s.plate([(-.15, 0), (.15, 0), (0, .20)], .24, "cloth2", "spine_03", None, (0, 1.10, -.10))
    for k, (x, y, tall) in enumerate(((-.05, .96, .11), (.05, .96, .11))):
        s.box((x, y, .004), (.034, tall, .016), "glow", "spine_03", soft=False)
    s.placed((0, 1.12, .022), turn(X, 90))
    s.lathe([(.040, -.008), (.040, .008)], "glow", "spine_03", 8, soft=False)
    s.placed()
    for side in (-1, 1):
        s.box((side * .175, .99, -.10), (.095, .32, .10), "stone", "spine_03")
        s.placed((side * .175, 1.15, -.10))
        s.lathe([(.078, 0), (.072, .02), (0, .20)], ["trim", "cloth2"], "spine_03", 6, soft=False)
        s.placed()
        s.box((side * .175, 1.06, -.045), (.026, .07, .014), "glow", "spine_03", soft=False)
    return s, Shape()


@part("back.gears")
def back_gears():
    """A cog on each shoulder: engines and builders."""
    s, half = Shape(), Shape()
    half.placed(J["upperarm_l"] + (.055, .075, .0), turn(Z, -40))
    pts = []
    for k in range(20):
        a, r = math.tau * k / 20, .100 if (k // 2) % 2 == 0 else .076
        pts.append((math.sin(a) * r, math.cos(a) * r))
    w = {"clavicle_l": .6, "upperarm_l": .4}
    half.plate(pts, .026, "trim", w, turn(X, -90), (0, .018, 0))
    half.lathe([(.040, .020), (.036, .046), (0, .050)], "glow", w, 7)
    half.placed()
    s.add(half)
    s.mirrored(half)
    return s, Shape()


@part("back.standard")
def back_standard():
    """A guard's pennant on a pole behind the shoulder."""
    s = Shape()
    s.tube([(v(-.09, .50, -.16), .015, "spine_03"), (v(-.09, 1.52, -.20), .013, "spine_03")], "wood", 5, side=X)
    s.sheet([[v(-.095, 1.49 - .02 * k, -.20 - .010 * k) + v(-.0 - .115 * k, 0, 0), v(-.095, 1.24 + .035 * k, -.20 - .010 * k) + v(-.115 * k, 0, 0)] for k in range(4)], "team", [["spine_03"] * 2] * 4, .014, border=None)
    s.placed((-.09, 1.52, -.20))
    s.lathe([(.024, 0), (.028, .02), (0, .08)], "trim", "spine_03", 6)
    s.placed()
    return s, Shape()


@part("back.amulet")
def back_amulet():
    """A great hourglass clasp on the breast, a long front of cloth: the Chronomancer's."""
    s = Shape()
    s.placed((0, .745, .150))
    s.lathe([(.040, -.070), (.040, -.056), (.032, -.050), (.008, 0), (.032, .050), (.040, .056), (.040, .070)], ["trim", "trim", "glow", "glow", "trim", "trim"], "spine_03", 7, soft=False)
    s.placed()
    for side in (-1, 1):
        s.tube([(v(side * .035, .69, .158), .008, "spine_03"), (v(side * .035, .80, .152), .008, "spine_03")], "trim", 4, side=X)
        s.tube([(v(side * .036, .80, .148), .010, "spine_03"), (v(side * .10, .868, .100), .010, "spine_03")], "trim", 4, side=Z)
    return s, Shape()
