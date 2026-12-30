"""The beasts, flyers, swimmers and engines of Arcania's miniatures (docs/arcania-board.md), each on a small skeleton of its own.

``arcania_board.py`` loads this file as its input ``creatures``. A creature is a function that returns its kind of skeleton, its
joints and its pieces: the creature itself, and what a card may add to it (``hound+flames``). The kind says which movements
``src/arcania-creatures.ts`` makes for it: ``quad``, ``crawler``, ``flyer``, ``swimmer`` or ``engine``.
"""
import math

import numpy as np

X, Y, Z = np.eye(3)
CREATURES = {}


def use(shapes, figures, people):
    globals().update({name: shapes[name] for name in ("Shape", "v", "unit", "turn", "smooth")})
    globals().update({name: people[name] for name in ("rock",)})


def creature(name):
    def keep(build):
        CREATURES[name] = build
        return build
    return keep


def bones_of(at):
    """``at``: name to (parent, place[, end]), the left side and the middle; ``_l`` is mirrored."""
    order = {}
    for name, (parent, place, *end) in at.items():
        order[name] = (parent, v(*place), v(*end[0]) if end else None)
        if name.endswith("_l"):
            flip = v(-1, 1, 1)
            order[name[:-1] + "r"] = (parent[:-1] + "r" if parent.endswith("_l") else parent, v(*place) * flip, v(*end[0]) * flip if end else None)
    bones = {}
    for name, (parent, place, end) in order.items():
        child = next((c for c, e in order.items() if e[0] == name), None)
        tail = end if end is not None else order[child][1] if child else place + v(0, .06, .06)
        if np.linalg.norm(tail - place) < .02:
            tail = place + v(0, .06, 0)
        bones[name] = (parent, place, tail)
    return bones, {name: place for name, (_, place, _) in bones.items()}


def quad(front, back, spine, neck, head, tail, extra=None):
    """``front`` and ``back`` are (half width, hip height, z, middle joint (y, z), foot (y, z))."""
    at = {"root": (None, (0, 0, 0), (0, 0, .2)), "body": ("root", (0, spine[0], spine[1])), "chest": ("body", (0, spine[2], spine[3])), "neck": ("chest", neck), "head": ("neck", head[0]), "jaw": ("head", head[1], head[2]),
          "tail_1": ("body", tail[0]), "tail_2": ("tail_1", tail[1], tail[2])}
    for who, parent, (x, y, z, (my, mz), (fy, fz)) in (("fore", "chest", front), ("hind", "body", back)):
        at[f"{who}_a_l"] = (parent, (x, y, z))
        at[f"{who}_b_l"] = (f"{who}_a_l", (x, my, mz))
        at[f"{who}_c_l"] = (f"{who}_b_l", (x, fy, fz), (x, fy * .5, fz + .08))
    return bones_of(at | (extra or {}))


def limb(half, J, who, radii, paint, foot, paw, n=7, out=0.0):
    """A leg along its three joints, from inside the trunk to the paw."""
    a, b, c = (J[f"{who}_{k}_l"] for k in "abc")
    parent = "chest" if who == "fore" else "body"
    r0, r1, r2, r3 = radii
    half.tube([
        (a + v(-out, .06, 0), (r0 * .9, r0 * 1.15), {parent: .6, f"{who}_a_l": .4}), (a + (b - a) * .35, (r0, r0 * 1.2), f"{who}_a_l"), (b + (a - b) * .12, (r1, r1 * 1.08), {f"{who}_a_l": .7, f"{who}_b_l": .3}),
        (b + (c - b) * .15, (r1 * .94, r1), {f"{who}_a_l": .3, f"{who}_b_l": .7}), (b + (c - b) * .7, (r2, r2 * 1.05), f"{who}_b_l"), (c + v(0, .012, 0), (r2 * 1.05, r2 * 1.1), {f"{who}_b_l": .5, f"{who}_c_l": .5}),
    ], paint, n, side=X, caps=(False, False))
    w, h, long = paw
    half.tube([(v(c[0], h * .55, c[2] - w * .9), (w * .8, h * .5), f"{who}_c_l"), (v(c[0], h * .62, c[2] + long * .35), (w * 1.05, h * .60), f"{who}_c_l"), (v(c[0], h * .42, c[2] + long), (w * .8, h * .38), f"{who}_c_l")], foot, 6, side=X, square=.3)
    return c


def body_tube(s, stations, paint, n=10, belly=None):
    """The trunk from the rump to the chest: (z, y, half width, half height, how much it goes with the chest)."""
    s.tube([(v(0, y, z), (wide, tall), {"body": 1 - k, "chest": k} if 0 < k < 1 else "chest" if k >= 1 else "body") for z, y, wide, tall, k in stations], paint, n, side=X)


def collar(s, centre, r, up, w="neck", thick=.026):
    """The side's colour round a neck."""
    a = unit(np.cross(up, X))
    s.tube([(centre + X * math.sin(t) * r[0] + a * math.cos(t) * r[1], (thick, thick * .7), w) for t in np.linspace(0, math.tau, 11)], "team", 5, side=up, caps=(False, False))
    s.ball(centre + a * r[1] * (1 if a[1] < 0 or a[2] > 0 else -1), .026, "trim", w, 6, 4)


def eyes(s, head, at, r=.020, w="head", paint="glow"):
    for side in (-1, 1):
        s.ball(head + v(side * at[0], at[1], at[2]), (r * .7, r, r), paint, w, 6, 4)


def cone(s, base, axis, r, long, paint, w, n=5, soft=False):
    """A spike, a flame, a claw."""
    up = unit(axis)
    side = unit(np.cross(up, Z if abs(up[2]) < .9 else X))
    s.placed(base, np.stack([side, up, np.cross(side, up)], 1))
    s.lathe([(r * .85, -r), (r, long * .18), (r * .55, long * .62), (0, long)], paint, w, n, soft=soft)
    s.placed()


# ---------------------------------------------------------------- on four legs

@creature("hound")
def hound():
    bones, J = quad((.115, .50, .25, (.27, .20), (.055, .255)), (.115, .50, -.27, (.25, -.33), (.055, -.27)), (.54, -.10, .56, .20), (0, .64, .33), ((0, .80, .44), (0, .765, .50), (0, .74, .66)), ((0, .58, -.36), (0, .60, -.56), (0, .66, -.74)))
    s, d, half = Shape(), Shape(), Shape()
    limb(half, J, "fore", (.075, .050, .038, .04), "skin", "dark", (.044, .055, .075))
    limb(half, J, "hind", (.095, .050, .036, .04), "skin", "dark", (.042, .055, .075))
    s.add(half)
    s.mirrored(half)
    body_tube(s, ((-.40, .55, .055, .065, 0), (-.32, .55, .115, .120, 0), (-.12, .545, .112, .120, .1), (.08, .54, .130, .150, .7), (.24, .56, .140, .165, 1), (.36, .60, .100, .125, 1)), "skin")
    s.tube([(J["neck"] + v(0, -.05, -.06), (.110, .125), "chest"), (J["neck"] + v(0, .06, .03), (.100, .112), "neck"), (J["head"] + v(0, -.01, -.02), (.086, .094), {"neck": .5, "head": .5})], "skin", 9, side=X)
    h = J["head"]
    s.tube([(h + v(0, .0, -.07), (.070, .072), "head"), (h + v(0, .020, .01), (.096, .088), "head"), (h + v(0, .010, .085), (.078, .066), "head"), (h + v(0, -.015, .17), (.044, .040), "head"), (h + v(0, -.022, .255), (.034, .030), "head")], ["skin", "skin", "skin", "skin"], 9, side=X)
    s.tube([(J["jaw"] + v(0, -.012, .0), (.056, .026), "jaw"), (J["jaw"] + v(0, -.030, .12), (.034, .018), "jaw"), (J["jaw"] + v(0, -.028, .175), (.022, .014), "jaw")], "skin", 7, side=X)
    s.ball(h + v(0, .004, .258), (.020, .016, .014), "ink", "head", 6, 4)
    for side in (-1, 1):
        s.plate([(-.036, 0), (.036, 0), (.008, .115)], .028, "hair", "head", turn(Y, side * 20) @ turn(Z, -side * 14) @ turn(X, -12), h + v(side * .062, .070, -.020), bevel=.2)
        for z in (.13, .17):
            s.box(h + v(side * .022, -.050, z), (.010, .026, .012), "eye", "head")
    eyes(s, h, (.052, .036, .080), .018)
    # Ruff and tail.
    for k, (y, z, lean, long, r) in enumerate(((.73, .36, -30, .15, .066), (.70, .24, -44, .17, .066), (.68, .10, -56, .16, .058), (.66, -.04, -64, .14, .050))):
        cone(s, v(0, y, z), turn(X, lean) @ Y, r, long, "hair", "neck" if k == 0 else "chest" if k < 3 else "body", 6, True)
    for side in (-1, 1):
        cone(s, v(side * .085, .66, .30), turn(Z, -side * 62) @ turn(X, -50) @ Y, .060, .16, "hair", "chest", 6, True)
    s.tube([(J["tail_1"] + v(0, .0, .04), .046, "body"), (J["tail_1"] + v(0, .012, -.10), .068, "tail_1"), (J["tail_2"], .072, {"tail_1": .5, "tail_2": .5}), (J["tail_2"] + v(0, .05, -.12), .050, "tail_2"), (J["tail_2"] + v(0, .10, -.20), .006, "tail_2")], "hair", 7, side=X)
    collar(s, v(0, .70, .375), (.108, .118), unit(v(0, .8, .5)))
    flames = Shape()
    for k in range(6):
        cone(flames, v(0, .74 - .012 * k, .36 - .11 * k), turn(X, -46) @ Y, .052, .24 - .012 * k, "glow", "neck" if k == 0 else "chest" if k < 4 else "body", 6, True)
    for k in range(3):
        cone(flames, J["tail_2"] + v(0, .02 + .04 * k, -.02 - .07 * k), turn(X, -60 + 26 * k) @ Y, .050, .22, "glow", "tail_2", 6, True)
    for who, w in (("fore", "chest"), ("hind", "body")):
        for side, z in ((-1, "r"), (1, "l")):
            cone(flames, J[f"{who}_c_{z}"] + v(0, .04, -.03), turn(X, -72) @ Y, .034, .13, "glow", f"{who}_c_{z}", 5, True)
    return "quad", bones, {"hound": (s, d), "hound+flames": (flames, Shape())}


@creature("lynx")
def lynx():
    bones, J = quad((.105, .44, .23, (.24, .18), (.05, .235)), (.110, .47, -.24, (.24, -.32), (.05, -.23)), (.48, -.08, .49, .18), (0, .57, .30), ((0, .70, .38), (0, .66, .43), (0, .64, .54)), ((0, .54, -.33), (0, .60, -.42), (0, .66, -.46)))
    s, d, half = Shape(), Shape(), Shape()
    limb(half, J, "fore", (.074, .050, .043, .04), "skin", "cloth2", (.054, .055, .070))
    limb(half, J, "hind", (.098, .052, .042, .04), "skin", "cloth2", (.054, .055, .075))
    s.add(half)
    s.mirrored(half)
    body_tube(s, ((-.36, .50, .055, .065, 0), (-.27, .50, .110, .118, 0), (-.08, .475, .108, .110, .1), (.10, .475, .118, .125, .7), (.23, .50, .122, .135, 1), (.33, .54, .085, .100, 1)), "skin")
    s.tube([(J["neck"] + v(0, -.04, -.05), (.096, .105), "chest"), (J["head"] + v(0, -.02, -.02), (.090, .094), {"neck": .5, "head": .5})], "skin", 9, side=X)
    h = J["head"]
    s.ball(h + v(0, .018, .02), (.108, .094, .098), "skin", "head", 9, 6)
    s.tube([(h + v(0, -.012, .080), (.056, .044), "head"), (h + v(0, -.020, .135), (.036, .028), "head")], "cloth2", 7, side=X)
    s.tube([(J["jaw"] + v(0, -.010, .02), (.044, .022), "jaw"), (J["jaw"] + v(0, -.014, .090), (.028, .016), "jaw")], "cloth2", 6, side=X)
    s.ball(h + v(0, .002, .138), (.016, .012, .012), "ink", "head", 6, 4)
    for side in (-1, 1):
        s.plate([(-.040, 0), (.040, 0), (.006, .120)], .026, "skin", "head", turn(Y, side * 24) @ turn(Z, -side * 20), h + v(side * .066, .080, -.010), bevel=.2)
        s.plate([(-.012, 0), (.012, 0), (0, .085)], .012, "ink", "head", turn(Z, -side * 14), h + v(side * .092, .185, -.010))
        cone(s, h + v(side * .080, -.030, .010), turn(Z, -side * 128) @ Y, .046, .14, "cloth2", "head", 5, True)
    eyes(s, h, (.048, .030, .092), .020)
    s.tube([(J["tail_1"] + v(0, -.01, .03), .036, "body"), (J["tail_2"], .042, {"tail_1": .5, "tail_2": .5}), (J["tail_2"] + v(0, .075, -.02), .034, "tail_2")], ["skin", "ink"], 7, side=X)
    for x, z in ((.075, .04), (-.075, .04), (.08, -.14), (-.08, -.14), (.05, -.05), (-.05, -.05)):
        d.ball((x, .575, z), (.026, .030, .036), "d.dark", "body", 7, 4)
    collar(s, v(0, .635, .345), (.098, .104), unit(v(0, .75, .55)))
    frost = Shape()
    for k in range(5):
        cone(frost, v(.03 * (-1) ** k, .60 - .015 * abs(k - 2), .24 - .13 * k), turn(X, -26 - 5 * k) @ turn(Z, 14 * (-1) ** k) @ Y, .040, .20 - .018 * k, "glow", "chest" if k < 3 else "body", 5)
    for side in (-1, 1):
        cone(frost, v(side * .10, .57, .22), turn(Z, -side * 42) @ turn(X, -20) @ Y, .036, .17, "glow", "chest", 5)
    return "quad", bones, {"lynx": (s, d), "lynx+frost": (frost, Shape())}


@creature("bear")
def bear():
    """Frostjaw: more jaw than bear, with ice along the back."""
    bones, J = quad((.165, .52, .25, (.28, .20), (.06, .25)), (.160, .50, -.28, (.26, -.34), (.06, -.27)), (.58, -.10, .62, .20), (0, .70, .33), ((0, .74, .47), (0, .665, .50), (0, .63, .74)), ((0, .62, -.42), (0, .62, -.50), (0, .60, -.56)))
    s, d, half = Shape(), Shape(), Shape()
    limb(half, J, "fore", (.115, .085, .072, .07), "skin", "skin", (.088, .070, .100))
    limb(half, J, "hind", (.130, .085, .070, .07), "skin", "skin", (.084, .070, .100))
    for who in ("fore", "hind"):
        c = J[f"{who}_c_l"]
        for x in (-.05, 0, .05):
            cone(half, v(c[0] + x, .030, c[2] + .10), v(0, -.35, 1), .016, .07, "eye", f"{who}_c_l", 4)
    s.add(half)
    s.mirrored(half)
    body_tube(s, ((-.45, .57, .09, .10, 0), (-.34, .59, .185, .190, 0), (-.12, .61, .195, .200, .1), (.10, .63, .205, .215, .7), (.27, .66, .200, .210, 1), (.41, .69, .140, .150, 1)), "skin", 11)
    h = J["head"]
    s.tube([(J["neck"] + v(0, -.02, -.02), (.150, .160), "chest"), (h + v(0, .010, -.02), (.140, .140), "head")], "skin", 9, side=X)
    s.tube([(h + v(0, .020, -.06), (.130, .118), "head"), (h + v(0, .030, .05), (.138, .108), "head"), (h + v(0, .0, .15), (.100, .076), "head"), (h + v(0, -.012, .26), (.080, .056), "head")], "skin", 9, side=X)
    s.tube([(J["jaw"] + v(0, -.020, -.02), (.124, .050), "jaw"), (J["jaw"] + v(0, -.045, .12), (.112, .046), "jaw"), (J["jaw"] + v(0, -.050, .25), (.086, .036), "jaw")], "cloth2", 9, side=X)
    s.box(h + v(0, -.052, .14), (.130, .014, .210), "ink", "head", soft=False)
    for side in (-1, 1):
        for z, long in ((.02, .09), (.10, .07), (.17, .06), (.235, .10)):
            cone(s, J["jaw"] + v(side * (.092 - z * .12), .0, z), v(side * .1, 1, .1), .018, long, "glow", "jaw", 5)
        s.ball(h + v(side * .105, .120, -.040), (.044, .048, .026), "skin", "head", 7, 4)
        s.ball(h + v(side * .062, .078, .115), (.016, .018, .016), "glow", "head", 6, 4)
    s.ball(h + v(0, .010, .262), (.034, .026, .020), "ink", "head", 7, 4)
    s.ball(J["tail_1"] + v(0, .02, -.04), (.055, .055, .050), "skin", "tail_1", 7, 4)
    collar(s, v(0, .715, .345), (.158, .168), unit(v(0, .55, .8)), thick=.034)
    for k in range(6):
        cone(s, v(.055 * (-1) ** k, .82 - .012 * k, .28 - .125 * k), turn(X, -22 - 5 * k) @ turn(Z, 16 * (-1) ** k) @ Y, .058, .27 - .022 * k, "glow", "chest" if k < 3 else "body", 5)
    return "quad", bones, {"bear": (s, d)}


@creature("elk")
def elk():
    bones, J = quad((.090, .66, .24, (.36, .255), (.075, .24)), (.095, .68, -.28, (.36, -.36), (.075, -.29)), (.70, -.10, .72, .18), (0, .84, .32), ((0, 1.06, .42), (0, 1.02, .46), (0, .99, .58)), ((0, .78, -.36), (0, .74, -.42), (0, .68, -.44)))
    s, d, half = Shape(), Shape(), Shape()
    limb(half, J, "fore", (.070, .040, .028, .03), "skin", "dark", (.036, .070, .040))
    limb(half, J, "hind", (.092, .042, .028, .03), "skin", "dark", (.036, .070, .040))
    s.add(half)
    s.mirrored(half)
    body_tube(s, ((-.40, .73, .055, .060, 0), (-.31, .71, .120, .125, 0), (-.10, .695, .118, .125, .1), (.10, .70, .125, .145, .7), (.25, .73, .120, .150, 1), (.35, .78, .080, .100, 1)), "skin")
    h = J["head"]
    s.tube([(J["neck"] + v(0, -.06, -.05), (.090, .120), "chest"), (J["neck"] + v(0, .07, .03), (.074, .092), "neck"), (h + v(0, -.01, -.02), (.060, .066), {"neck": .5, "head": .5})], ["hair", "hair"], 9, side=X)
    for k in range(4):
        cone(s, v(0, .80 + .05 * k, .39 + .012 * k), v(0, -1, .45), .050, .16, "hair", "neck", 5, True)
    s.tube([(h + v(0, .0, -.05), (.050, .052), "head"), (h + v(0, .016, .02), (.066, .060), "head"), (h + v(0, -.004, .10), (.044, .042), "head"), (h + v(0, -.020, .175), (.032, .030), "head")], "skin", 8, side=X)
    s.tube([(J["jaw"] + v(0, -.010, .0), (.034, .018), "jaw"), (J["jaw"] + v(0, -.022, .11), (.022, .013), "jaw")], "cloth2", 6, side=X)
    s.ball(h + v(0, -.010, .180), (.020, .016, .010), "ink", "head", 6, 4)
    eyes(s, h, (.054, .026, .045), .015)
    for side in (-1, 1):
        s.plate([(-.022, 0), (.022, 0), (.026, .06), (0, .12), (-.020, .06)], .018, "skin", "head", turn(Z, -side * 78) @ turn(X, -14), h + v(side * .052, .046, -.030), bevel=.2)
        # Antlers in blossom.
        beam = [h + v(side * x, y, z) for x, y, z in ((.030, .060, -.010), (.095, .180, -.060), (.190, .280, -.080), (.225, .400, -.030), (.200, .500, .010))]
        s.tube([(p, r, "head") for p, r in zip(beam, (.020, .018, .016, .013, .004))], "wood", 5, side=Z)
        for at, tip in ((1, (.110, .270, .080)), (2, (.300, .330, .010)), (3, (.320, .470, .010)), (2, (.170, .400, -.130))):
            s.tube([(beam[at], .013, "head"), (h + v(side * tip[0], tip[1], tip[2]), .004, "head")], "wood", 4, side=Z)
            s.ball(h + v(side * tip[0], tip[1], tip[2]), .026, "glow", "head", 6, 4)
        for at in (1, 2, 3):
            s.plate([(0, -.02), (.030, .03), (0, .09), (-.030, .03)], .012, "moss", "head", turn(Y, 50 * at) @ turn(X, 40), beam[at], bevel=.2)
    s.tube([(J["tail_1"] + v(0, .0, .02), .030, "body"), (J["tail_2"], .034, "tail_1"), (J["tail_2"] + v(0, -.07, -.02), .008, "tail_2")], "cloth2", 6, side=X)
    s.sheet([[turn(Z, a) @ v(0, r, 0) + v(0, .70, z) for a in (72, 40, 0, -40, -72)] for z, r in ((-.12, .142), (.0, .146), (.10, .160))], "team", [["body"] * 5, [{"body": .5, "chest": .5}] * 5, ["chest"] * 5], .014, border="trim")
    collar(s, v(0, .955, .375), (.078, .086), unit(v(0, .9, .4)), thick=.022)
    return "quad", bones, {"elk": (s, d)}


@creature("horse")
def horse():
    """The pennant rider's: ``saddle`` is where a figure sits."""
    bones, J = quad((.105, .62, .30, (.36, .315), (.075, .30)), (.110, .64, -.32, (.36, -.40), (.075, -.33)), (.72, -.10, .74, .22), (0, .84, .40), ((0, 1.08, .56), (0, 1.03, .60), (0, .95, .78)), ((0, .80, -.44), (0, .70, -.54), (0, .50, -.58)),
                    {"saddle": ("body", (0, .90, .0), (0, 1.0, .0))})
    s, d, half = Shape(), Shape(), Shape()
    limb(half, J, "fore", (.085, .052, .036, .04), "skin", "dark", (.046, .080, .045))
    limb(half, J, "hind", (.115, .054, .038, .04), "skin", "dark", (.046, .080, .045))
    s.add(half)
    s.mirrored(half)
    body_tube(s, ((-.46, .75, .07, .08, 0), (-.36, .74, .150, .155, 0), (-.12, .72, .150, .160, .1), (.10, .72, .150, .165, .7), (.30, .74, .145, .170, 1), (.42, .79, .095, .120, 1)), "skin")
    h = J["head"]
    s.tube([(J["neck"] + v(0, -.06, -.06), (.095, .150), "chest"), (J["neck"] + v(0, .08, .04), (.078, .116), "neck"), (h + v(0, -.01, -.03), (.062, .082), {"neck": .5, "head": .5})], "skin", 9, side=X)
    s.tube([(h + v(0, .010, -.06), (.054, .062), "head"), (h + v(0, .005, .03), (.068, .074), "head"), (h + v(0, -.060, .13), (.048, .050), "head"), (h + v(0, -.115, .215), (.042, .042), "head")], "skin", 8, side=X)
    s.tube([(J["jaw"] + v(0, -.050, .02), (.036, .028), "jaw"), (J["jaw"] + v(0, -.115, .12), (.028, .018), "jaw")], "skin", 6, side=X)
    eyes(s, h, (.060, .010, .060), .017, paint="ink")
    for side in (-1, 1):
        s.plate([(-.020, 0), (.020, 0), (0, .085)], .020, "skin", "head", turn(Z, -side * 14), h + v(side * .040, .066, -.030), bevel=.2)
        s.tube([(h + v(side * .062, -.005, .045), .010, "head"), (h + v(side * .050, -.105, .19), .010, "head")], "trim", 4, side=X)
    for k in range(6):
        t = k / 5
        p = J["neck"] * (1 - t) + h * t + v(0, .115 - .03 * t, -.075)
        s.plate([(-.050, -.02), (.050, -.02), (.040, -.14), (-.05, -.16)], .030, "hair", "neck" if t < .8 else "head", turn(Y, 90) @ turn(X, 8), p, bevel=.2)
    s.tube([(J["tail_1"] + v(0, .02, .02), .036, "body"), (J["tail_1"] + v(0, -.02, -.07), .052, "tail_1"), (J["tail_2"] + v(0, -.02, 0), .060, {"tail_1": .5, "tail_2": .5}), (J["tail_2"] + v(0, -.26, -.02), .010, "tail_2")], "hair", 7, side=X)
    # Caparison and saddle.
    rows = ((72, 0), (0, 0))
    grid = [[turn(Z, a) @ v(0, r, 0) + v(0, .72, z) for a in (104, 62, 24, 0, -24, -62, -104)] for z, r in ((-.36, .172), (-.16, .180), (.06, .182), (.24, .180))]
    s.sheet(grid, "team", [["body"] * 7, ["body"] * 7, [{"body": .4, "chest": .6}] * 7, ["chest"] * 7], .016, border="trim")
    s.box((0, .895, .0), (.17, .040, .24), "leather", "body")
    s.box((0, .935, -.115), (.15, .080, .035), "leather", "body", turn(X, -14))
    s.box((0, .925, .115), (.08, .065, .035), "leather", "body", turn(X, 14))
    return "quad", bones, {"horse": (s, d)}


@creature("mouse")
def mouse():
    """The scroll mouse: big ears, a scroll across its back, spectacles."""
    bones, J = quad((.085, .22, .13, (.13, .11), (.035, .15)), (.100, .24, -.13, (.14, -.17), (.035, -.10)), (.26, -.06, .28, .10), (0, .34, .15), ((0, .42, .19), (0, .37, .24), (0, .35, .32)), ((0, .22, -.26), (0, .16, -.42), (0, .22, -.58)))
    s, d, half = Shape(), Shape(), Shape()
    limb(half, J, "fore", (.040, .028, .022, .02), "skin", "cloth2", (.030, .034, .050), n=6)
    limb(half, J, "hind", (.075, .036, .026, .02), "skin", "cloth2", (.034, .034, .080), n=6)
    s.add(half)
    s.mirrored(half)
    body_tube(s, ((-.28, .23, .05, .06, 0), (-.20, .25, .130, .135, 0), (-.05, .265, .145, .150, .2), (.08, .295, .120, .130, .8), (.17, .33, .085, .095, 1)), "skin")
    h = J["head"]
    s.tube([(h + v(0, -.015, -.06), (.092, .092), "head"), (h + v(0, .0, .02), (.105, .100), "head"), (h + v(0, -.022, .10), (.062, .058), "head"), (h + v(0, -.036, .165), (.024, .022), "head")], "skin", 9, side=X)
    s.ball(h + v(0, -.034, .172), .020, "glow", "head", 6, 4)
    for side in (-1, 1):
        s.placed(h + v(side * .085, .095, -.030), turn(Y, side * 18) @ turn(X, 80) @ turn(Z, 0))
        s.lathe([(.078, -.010), (.080, .006), (.050, .010)], ["skin", "cloth2"], "head", 9)
        s.placed()
        s.ball(h + v(side * .052, .022, .078), (.024, .026, .018), "eye", "head", 7, 4)
        s.ball(h + v(side * .054, .022, .092), (.012, .014, .012), "ink", "head", 6, 4)
        s.placed(h + v(side * .052, .022, .088), turn(Y, side * 24) @ turn(X, 90))
        s.lathe([(.030, -.004), (.037, 0), (.030, .004)], "trim", "head", 9, caps=(False, False))
        s.placed()
        for lean in (-14, 6):
            s.tube([(h + v(side * .022, -.036, .15), .004, "head"), (h + v(side * .12, -.036 + lean * .002, .17), .002, "head")], "eye", 3, side=Y)
    s.tube([(J["tail_1"] + v(0, .0, .03), .024, "tail_1"), (J["tail_2"], .017, {"tail_1": .5, "tail_2": .5}), (J["tail_2"] + v(0, .0, -.11), .012, "tail_2"), (J["tail_2"] + v(0, .07, -.18), .005, "tail_2")], "cloth2", 5, side=X)
    s.tube([(v(-.24, .47, -.05), .058, "body"), (v(.24, .47, -.05), .058, "body")], "eye", 8, side=Y)
    for x in (-.235, .235):
        s.tube([(v(x - .022, .47, -.05), .068, "body"), (v(x + .022, .47, -.05), .068, "body")], "trim", 8, side=Y)
    s.tube([(v(-.045, .47, -.05), .065, "body"), (v(.045, .47, -.05), .065, "body")], "team", 8, side=Y)
    collar(s, v(0, .355, .150), (.092, .098), unit(v(0, .8, .5)), thick=.026)
    return "quad", bones, {"mouse": (s, d)}


@creature("tortoise")
def tortoise():
    bones, J = quad((.200, .22, .20, (.14, .25), (.045, .25)), (.200, .22, -.20, (.14, -.25), (.045, -.24)), (.26, -.05, .26, .14), (0, .26, .30), ((0, .34, .42), (0, .30, .45), (0, .29, .56)), ((0, .18, -.34), (0, .14, -.42), (0, .10, -.48)))
    s, d, half = Shape(), Shape(), Shape()
    limb(half, J, "fore", (.075, .066, .060, .05), "skin", "skin", (.066, .056, .060))
    limb(half, J, "hind", (.080, .066, .060, .05), "skin", "skin", (.066, .056, .055))
    s.add(half)
    s.mirrored(half)
    s.placed((0, .20, -.01))
    s.lathe([(.27, -.06), (.350, .0), (.345, .035)], ["cloth2", "trim"], "body", 12, squash=.90)
    s.lathe([(.335, .030), (.300, .150), (.200, .245), (.080, .285), (0, .290)], "plate", "body", 12, squash=.90, soft=False)
    s.placed()
    for k in range(6):
        a = math.tau * k / 6 + math.pi / 6
        n = unit(v(math.sin(a) * .9, .9, math.cos(a)))
        c = v(math.sin(a) * .205, .385, math.cos(a) * .225 - .01)
        s.placed(c, np.stack([unit(np.cross(n, Y)), n, np.cross(unit(np.cross(n, Y)), n)], 1))
        s.lathe([(.105, -.015), (.098, .012), (.045, .042), (0, .046)], ["trim", "plate", "plate"], "body", 6, soft=False)
        s.placed()
    s.placed((0, .475, -.01))
    s.lathe([(.115, -.01), (.108, .02), (.05, .055), (0, .06)], ["trim", "plate", "glow"], "body", 6, soft=False)
    s.placed()
    h = J["head"]
    s.tube([(J["neck"] + v(0, -.03, -.06), (.080, .075), "chest"), (J["neck"] + v(0, .02, .06), (.064, .062), "neck"), (h + v(0, -.01, -.01), (.062, .058), "head")], "skin", 8, side=X)
    s.tube([(h + v(0, .0, -.03), (.066, .058), "head"), (h + v(0, .012, .04), (.080, .068), "head"), (h + v(0, -.006, .120), (.052, .044), "head"), (h + v(0, -.014, .150), (.026, .022), "head")], "skin", 8, side=X)
    s.tube([(J["jaw"] + v(0, -.010, .0), (.056, .024), "jaw"), (J["jaw"] + v(0, -.012, .105), (.034, .016), "jaw")], "cloth2", 7, side=X)
    eyes(s, h, (.062, .026, .060), .017)
    s.tube([(J["tail_1"] + v(0, 0, .04), .034, "tail_1"), (J["tail_2"] + v(0, -.02, -.02), .006, "tail_2")], "skin", 6, side=X)
    s.sheet([[v(math.sin(math.radians(a)) * r, y, z) for a, r, y in ((-90, .318, .20), (-62, .315, .33), (-26, .250, .466), (0, .0, .545), (26, .250, .466), (62, .315, .33), (90, .318, .20))][::-1] for z in (-.045, .035)], "team", [["body"] * 7] * 2, .016, border="trim")
    return "quad", bones, {"tortoise": (s, d)}


@creature("burr")
def burr():
    """A thorny seed on four short roots, with a sprout."""
    bones, J = quad((.110, .20, .10, (.12, .14), (.035, .15)), (.110, .20, -.10, (.12, -.15), (.035, -.13)), (.28, -.04, .28, .06), (0, .36, .06), ((0, .40, .10), (0, .25, .18), (0, .23, .24)), ((0, .44, -.06), (0, .56, -.09), (0, .66, -.08)))
    s, d, half = Shape(), Shape(), Shape()
    limb(half, J, "fore", (.045, .036, .030, .02), "wood", "wood", (.036, .036, .050), n=6)
    limb(half, J, "hind", (.045, .036, .030, .02), "wood", "wood", (.036, .036, .045), n=6)
    s.add(half)
    s.mirrored(half)
    s.ball((0, .30, .0), (.205, .195, .200), "moss", "body", 10, 7)
    golden = math.pi * (3 - math.sqrt(5))
    for k in range(34):
        y = 1 - 1.72 * (k + .5) / 34
        r = math.sqrt(1 - y * y)
        n = v(math.sin(k * golden) * r, y, math.cos(k * golden) * r)
        if n[2] > .72 and n[1] < .55:
            continue
        cone(s, v(0, .30, 0) + n * (.190, .180, .185), n, .024, .115, "hair", "body", 4)
    for side in (-1, 1):
        s.ball((side * .066, .335, .176), (.034, .040, .022), "glow", "head", 7, 4)
        s.box((side * .070, .385, .185), (.075, .018, .020), "wood", "head", turn(Z, -side * 18))
    s.box((0, .255, .186), (.090, .034, .026), "ink", "jaw", soft=False)
    for x in (-.028, .004, .034):
        cone(s, v(x, .268, .200), -Y, .010, .026, "eye", "jaw", 4)
    s.tube([(v(0, .46, -.02), .020, "body"), (J["tail_2"], .015, "tail_1")], "wood", 5, side=X)
    for side in (-1, 1):
        s.plate([(0, -.01), (.050, .06), (0, .19), (-.050, .06)], .014, "team", "tail_2", turn(Y, side * 90) @ turn(X, 48), J["tail_2"], edge="trim", bevel=.15)
    return "quad", bones, {"burr": (s, d)}


def leather_wing(half, root, points, paint, bone="wing_a_l", tip="wing_b_l", w=None, edge="hair"):
    """A bat's wing: a bony leading edge, fingers and skin between. ``points`` runs from the root along the edge, then the fingers' ends."""
    lead, fingers = points
    half.tube([(root, .030, bone), (lead[0], .026, {bone: .5, tip: .5}), (lead[1], .010, tip)], edge, 5, side=Z)
    ends = [root + v(.02, -.10, -.14), *fingers, lead[1]]
    hubs = [root, *[lead[0]] * len(fingers), lead[1]]
    for k in range(len(ends) - 1):
        a, b, c, e = hubs[k], hubs[k + 1], ends[k + 1], ends[k]
        mid = (c + e) / 2 + ((a + b) / 2 - (c + e) / 2) * .22
        wa, wb = bone if k == 0 else tip, tip
        for flip in (0, 1):
            lift = (0, 0, .006 * (1 if flip else -1))
            ids = [half.vertex(p + lift, q) for p, q in ((a, bone if k == 0 else {bone: .5, tip: .5}), (e, wa), (mid, wb if k else {bone: .5, tip: .5}), (c, wb), (b, {bone: .5, tip: .5} if k < len(ends) - 2 else tip))]
            if np.linalg.norm(a - b) < 1e-6:
                ids = ids[:4]
            half.face(ids if flip else ids[::-1], paint)
        if k < len(fingers):
            half.tube([(b, .012, tip), (c, .005, tip)], edge, 4, side=Z)


@creature("drake")
def drake():
    bones, J = quad((.130, .42, .24, (.24, .18), (.055, .25)), (.135, .42, -.24, (.24, -.32), (.055, -.23)), (.46, -.08, .48, .18), (0, .58, .30), ((0, .80, .42), (0, .755, .47), (0, .73, .64)), ((0, .44, -.38), (0, .34, -.66), (0, .40, -.92)),
                    {"wing_a_l": ("chest", (.10, .60, .12)), "wing_b_l": ("wing_a_l", (.34, .92, -.02), (.62, .80, -.20))})
    s, d, half = Shape(), Shape(), Shape()
    limb(half, J, "fore", (.080, .056, .044, .04), "skin", "skin", (.056, .055, .075))
    limb(half, J, "hind", (.110, .060, .046, .04), "skin", "skin", (.058, .055, .080))
    for who in ("fore", "hind"):
        c = J[f"{who}_c_l"]
        for x in (-.032, 0, .032):
            cone(half, v(c[0] + x, .024, c[2] + .075), v(0, -.3, 1), .012, .05, "ink", f"{who}_c_l", 4)
    leather_wing(half, J["wing_a_l"], ([J["wing_b_l"], v(.62, .78, -.20)], [v(.20, .46, -.34), v(.44, .48, -.36)]), "hair", edge="skin")
    s.add(half)
    s.mirrored(half)
    body_tube(s, ((-.40, .44, .075, .080, 0), (-.28, .45, .130, .130, 0), (-.08, .44, .138, .135, .1), (.10, .45, .145, .150, .7), (.24, .49, .125, .135, 1), (.33, .54, .085, .095, 1)), "skin")
    h = J["head"]
    s.tube([(J["neck"] + v(0, -.05, -.05), (.088, .100), "chest"), (J["neck"] + v(0, .08, .03), (.066, .074), "neck"), (h + v(0, -.02, -.03), (.060, .066), {"neck": .4, "head": .6})], "skin", 8, side=X)
    s.tube([(h + v(0, .0, -.06), (.064, .058), "head"), (h + v(0, .014, .02), (.088, .070), "head"), (h + v(0, -.002, .11), (.060, .046), "head"), (h + v(0, -.012, .20), (.046, .034), "head")], "skin", 8, side=X)
    s.tube([(J["jaw"] + v(0, -.012, -.01), (.066, .028), "jaw"), (J["jaw"] + v(0, -.030, .10), (.044, .022), "jaw"), (J["jaw"] + v(0, -.030, .155), (.030, .016), "jaw")], "cloth2", 7, side=X)
    eyes(s, h, (.060, .036, .055), .019)
    for side in (-1, 1):
        cone(s, h + v(side * .055, .055, -.045), v(side * .35, .55, -1), .026, .20, "eye", "head", 5)
        for z in (.09, .14, .18):
            cone(s, h + v(side * (.046 - z * .08), -.028, z), -Y, .009, .030, "eye", "head", 4)
    for k in range(7):
        p = (h + v(0, .03, -.08), J["neck"] + v(0, .13, -.02), v(0, .645, .16), v(0, .60, .02), v(0, .585, -.14), v(0, .54, -.32), J["tail_2"] + v(0, .05, .02))[k]
        cone(s, p, v(0, 1, -.6), .030, .10 + .02 * (k in (1, 2, 3)), "glow", ("head", "neck", "chest", "chest", "body", "tail_1", "tail_2")[k], 4)
    s.tube([(J["tail_1"] + v(0, .0, .06), (.080, .076), "body"), (J["tail_1"] + v(0, -.05, -.14), (.056, .054), "tail_1"), (J["tail_2"], (.040, .038), {"tail_1": .5, "tail_2": .5}), (J["tail_2"] + v(0, .04, -.20), (.020, .018), "tail_2")], "skin", 7, side=X)
    s.plate([(0, -.02), (.075, .06), (0, .19), (-.075, .06)], .024, "glow", "tail_2", turn(X, -80), J["tail_2"] + v(0, .04, -.19), bevel=.25)
    for x, z, lean in ((.10, .13, 20), (-.11, .05, -24), (.11, -.06, -18), (-.10, -.18, 22)):
        s.box((x * 1.16, .47, z), (.022, .11, .020), "glow", "chest" if z > 0 else "body", turn(X, lean) @ turn(Z, -14 if x > 0 else 14), soft=False)
    collar(s, v(0, .665, .345), (.076, .084), unit(v(0, .85, .45)), thick=.024)
    return "quad", bones, {"drake": (s, d)}


# ---------------------------------------------------------------- on six legs

@creature("beetle")
def beetle():
    at = {"root": (None, (0, 0, 0), (0, 0, .2)), "body": ("root", (0, .26, 0)), "head": ("body", (0, .24, .28), (0, .24, .44)), "shell_l": ("body", (.02, .40, .14), (.05, .40, -.30))}
    for k, z in enumerate((.19, .0, -.19)):
        at[f"leg{k}_a_l"] = ("body", (.16, .22, z))
        at[f"leg{k}_b_l"] = (f"leg{k}_a_l", (.33, .30, z * 1.35))
        at[f"leg{k}_c_l"] = (f"leg{k}_b_l", (.43, .02, z * 1.75), (.47, .01, z * 1.8))
    bones, J = bones_of(at)
    s, d, half = Shape(), Shape(), Shape()
    for k in range(3):
        a, b, c = (J[f"leg{k}_{q}_l"] for q in "abc")
        half.tube([(a + v(-.05, 0, 0), .036, "body"), (a + (b - a) * .4, .034, f"leg{k}_a_l"), (b, .030, {f"leg{k}_a_l": .5, f"leg{k}_b_l": .5}), (b + (c - b) * .6, .020, f"leg{k}_b_l"), (c, .010, f"leg{k}_c_l")], "dark", 5, side=Z)
        half.ball(b, .036, "trim", f"leg{k}_b_l", 6, 4)
    # A wing case.
    rows = ((.20, .02), (.10, .0), (-.06, .0), (-.22, .0), (-.34, .02))
    grid = [[v(math.sin(math.radians(a)) * wide, .20 + math.cos(math.radians(a)) * tall, z) for a in (92, 66, 40, 16, 1)] for z, wide, tall in ((.20, .200, .150), (.10, .262, .225), (-.06, .285, .255), (-.23, .225, .205), (-.345, .06, .10))]
    half.sheet(grid, "plate", [["shell_l"] * 5] * 5, .022, border="trim")
    half.sheet([[p * v(1.03, 1, 1) + v(0, .012, 0) for p in row[1:3]] for row in grid[1:4]], "team", [["shell_l"] * 2] * 3, .012)
    s.add(half)
    s.mirrored(half)
    s.placed((0, .20, -.05), turn(X, 90))
    s.lathe([(.10, -.28), (.215, -.12), (.225, .10), (.12, .27)], "dark", "body", 10)
    s.placed()
    h = J["head"]
    s.placed((0, .26, .205), turn(X, 78))
    s.lathe([(.180, -.04), (.195, .02), (.120, .10)], ["trim", "plate"], "body", 10, squash=.9)
    s.placed()
    s.ball(h + v(0, -.02, .055), (.115, .088, .095), "dark", "head", 9, 5)
    eyes(s, h, (.082, .024, .105), .026)
    for side in (-1, 1):
        s.tube([(h + v(side * .045, -.05, .12), .020, "head"), (h + v(side * .095, -.055, .20), .017, "head"), (h + v(side * .050, -.055, .27), .005, "head")], "eye", 5, side=Y)
        s.tube([(h + v(side * .05, .05, .10), .008, "head"), (h + v(side * .14, .16, .18), .006, "head"), (h + v(side * .22, .17, .20), .003, "head")], "trim", 4, side=Y)
    # The siege beetle's ram, plates and bolts.
    ram = Shape()
    ram.tube([(h + v(0, .06, .04), (.070, .064), "head"), (h + v(0, .14, .17), (.056, .052), "head"), (h + v(0, .28, .28), (.040, .038), "head"), (h + v(0, .45, .30), (.010, .010), "head")], ["steel", "trim", "steel"], 7, side=X)
    for side in (-1, 1):
        ram.tube([(h + v(side * .09, .02, .09), .040, "head"), (h + v(side * .17, .05, .22), .032, "head"), (h + v(side * .13, .11, .34), .008, "head")], "steel", 6, side=Y)
        for z in (.08, -.08, -.22):
            cone(ram, v(side * .215, .385, z), v(side * .8, 1, -.1), .040, .13, "steel", "shell_l" if side > 0 else "shell_r", 5)
    for z, r in ((.02, .06), (-.16, .055)):
        ram.placed((0, .455 - abs(z) * .1, z))
        ram.lathe([(r, -.01), (r, .02), (r * .4, .035)], ["trim", "glow"], "body", 8)
        ram.placed()
    return "crawler", bones, {"beetle": (s, d), "beetle+ram": (ram, Shape())}


# ---------------------------------------------------------------- in the air

def flyer(body, neck, head, jaw, tail, wing, leg=None):
    at = {"root": (None, (0, 0, 0), (0, 0, .2)), "body": ("root", body), "neck": ("body", neck), "head": ("neck", head), "jaw": ("head", jaw, tuple(np.array(jaw) + (0, -.01, .1))), "tail_1": ("body", tail[0]), "tail_2": ("tail_1", tail[1], tail[2]),
          "wing_a_l": ("body", wing[0]), "wing_b_l": ("wing_a_l", wing[1]), "wing_c_l": ("wing_b_l", wing[2], wing[3])}
    if leg:
        at["leg_a_l"] = ("body", leg[0])
        at["leg_b_l"] = ("leg_a_l", leg[1], leg[2])
    return bones_of(at)


def feathers(half, J, paint, tip, long, count=11, thick=.012, spread=(8, 70)):
    """A wing's vane: a row of quills along its three bones, a shorter row of coverts over their roots."""
    path = [J["wing_a_l"], J["wing_b_l"], J["wing_c_l"], J["wing_c_l"] + (J["wing_c_l"] - J["wing_b_l"]) * .85]
    names = ("wing_a_l", "wing_b_l", "wing_c_l")
    half.tube([(p, (r, r * .8), w) for p, r, w in zip(path, (.040, .036, .026, .008), ("wing_a_l", {"wing_a_l": .5, "wing_b_l": .5}, {"wing_b_l": .5, "wing_c_l": .5}, "wing_c_l"))], paint, 6, side=Y)
    for row, (n, share, colour, up) in enumerate(((count, 1.0, tip, -.004), (count - 3, .52, paint, .010))):
        for k in range(n):
            t = (k + .4) / n
            i = min(2, int(t * 3))
            p = path[i] + (path[i + 1] - path[i]) * (t * 3 - i)
            reach = long * share * (.62 + .50 * math.sin(.5 + t * 2.1))
            yaw = spread[0] + (spread[1] - spread[0]) * t ** 1.6
            wide = .052 if row == 0 else .046
            # In the wing's plane: X outwards, -Z back.
            frame = turn(Y, -yaw) @ np.stack([X, -Z, Y], 1)
            half.plate([(-wide * .6, -.01), (wide * .6, -.01), (wide, reach * .6), (wide * .2, reach), (-wide * .8, reach * .55)], thick, colour, names[i], frame, p + v(0, up, 0), bevel=.10)


@creature("owl")
def owl():
    bones, J = flyer((0, .42, -.02), (0, .58, .02), (0, .66, .04), (0, .62, .13), ((0, .30, -.14), (0, .20, -.24), (0, .12, -.32)), ((.10, .56, -.02), (.30, .60, -.05), (.50, .58, -.10), (.70, .54, -.16)), ((.07, .24, .01), (.075, .10, .03), (.075, .03, .10)))
    s, d, half = Shape(), Shape(), Shape()
    feathers(half, J, "skin", "hair", .30, 10)
    half.tube([(J["leg_a_l"] + v(0, .06, 0), (.050, .054), {"body": .6, "leg_a_l": .4}), (J["leg_b_l"] + v(0, .02, 0), (.030, .034), "leg_b_l")], "cloth2", 6, side=X)
    for a in (-28, 0, 28):
        half.tube([(J["leg_b_l"] + v(0, -.02, 0), .018, "leg_b_l"), (J["leg_b_l"] + turn(Y, a) @ v(0, -.075, .085), .010, "leg_b_l")], "trim", 4, side=X)
    s.add(half)
    s.mirrored(half)
    s.tube([(v(0, .20, -.05), (.070, .070), "body"), (v(0, .30, -.025), (.130, .125), "body"), (v(0, .45, -.005), (.150, .138), "body"), (v(0, .57, .010), (.125, .112), {"body": .6, "neck": .4})], "skin", 10, side=X)
    for r in range(3):
        for k in range(5 - r):
            d.ball(((k - (4 - r) / 2) * .055, .50 - .065 * r, .125 - .008 * r), (.026, .034, .02), "d.light", "body", 6, 4)
    h = J["head"] + v(0, .05, .01)
    s.ball(h, (.165, .140, .135), "skin", "head", 10, 7)
    for side in (-1, 1):
        s.placed(h + v(side * .066, .008, .098), turn(Y, side * 22) @ turn(X, 86))
        s.lathe([(.086, -.012), (.078, .012), (.040, .018)], ["hair", "cloth2"], "head", 11)
        s.placed()
        s.ball(h + v(side * .070, .012, .120), (.034, .036, .018), "glow", "head", 8, 4)
        s.ball(h + v(side * .072, .012, .134), (.016, .020, .010), "ink", "head", 6, 4)
        cone(s, h + v(side * .095, .095, .010), v(side * .7, 1, -.1), .040, .13, "hair", "head", 5, True)
    cone(s, h + v(0, -.004, .130), v(0, -.75, .8), .024, .070, "trim", "head", 5)
    for k in (-1, 0, 1):
        s.plate([(-.040, 0), (.040, 0), (.048, .16), (0, .19), (-.048, .16)], .014, "hair", "tail_1", turn(Y, 180 + k * 18) @ turn(X, 112), J["tail_1"] + v(0, .02, .02), bevel=.1)
    # A scholar's stole.
    s.tube([(v(math.sin(t) * .125, .585, .008 + math.cos(t) * .118), (.026, .018), "neck") for t in np.linspace(0, math.tau, 11)], "team", 5, side=Y, caps=(False, False))
    s.plate([(-.050, .0), (.050, .0), (.058, -.15), (0, -.19), (-.058, -.15)], .020, "team", "body", turn(X, 6), (0, .575, .138), edge="trim", bevel=.1)
    return "flyer", bones, {"owl": (s, d)}


@creature("roc")
def roc():
    """An eagle the size of a storm."""
    bones, J = flyer((0, .52, -.02), (0, .62, .22), (0, .72, .38), (0, .69, .46), ((0, .52, -.26), (0, .50, -.42), (0, .50, -.58)), ((.10, .60, .06), (.38, .72, .04), (.68, .70, -.06), (.96, .62, -.20)), ((.09, .44, -.04), (.10, .27, .02), (.10, .17, .10)))
    s, d, half = Shape(), Shape(), Shape()
    feathers(half, J, "skin", "hair", .42, 13, .014)
    half.tube([(J["leg_a_l"] + v(0, .04, 0), (.060, .066), {"body": .6, "leg_a_l": .4}), (J["leg_b_l"] + v(0, .03, 0), (.028, .032), "leg_b_l")], "cloth2", 6, side=X)
    for a in (-34, 0, 34, 180):
        half.tube([(J["leg_b_l"] + v(0, .0, 0), .022, "leg_b_l"), (J["leg_b_l"] + turn(Y, a) @ v(0, -.055, .075), .016, "leg_b_l"), (J["leg_b_l"] + turn(Y, a) @ v(0, -.115, .085), .004, "leg_b_l")], ["trim", "ink"], 4, side=X)
    s.add(half)
    s.mirrored(half)
    s.tube([(v(0, .52, -.34), (.055, .045), "body"), (v(0, .53, -.18), (.130, .115), "body"), (v(0, .54, .02), (.155, .145), "body"), (v(0, .59, .18), (.120, .120), {"body": .5, "neck": .5}), (J["head"] + v(0, -.02, -.04), (.084, .084), {"neck": .5, "head": .5})], ["skin", "skin", "skin", "cloth2"], 10, side=X)
    h = J["head"]
    s.ball(h + v(0, .012, .02), (.092, .086, .105), "cloth2", "head", 9, 6)
    s.tube([(h + v(0, .010, .095), (.046, .046), "head"), (h + v(0, .008, .165), (.034, .036), "head"), (h + v(0, -.035, .215), (.010, .014), "head")], "trim", 7, side=X)
    s.tube([(J["jaw"] + v(0, -.014, .0), (.034, .018), "jaw"), (J["jaw"] + v(0, -.020, .080), (.018, .010), "jaw")], "trim", 6, side=X)
    eyes(s, h, (.070, .030, .075), .020)
    for side in (-1, 1):
        s.box(h + v(side * .062, .056, .080), (.050, .016, .070), "skin", "head", turn(Y, -side * 24) @ turn(X, 14))
    for k in range(5):
        cone(s, h + v(0, .080 - .014 * k, -.02 - .050 * k), v(0, .5, -1), .036, .15, "skin" if k % 2 else "glow", "head" if k < 2 else "neck", 5, True)
    for k in range(-2, 3):
        s.plate([(-.046, 0), (.046, 0), (.056, .26), (0, .31), (-.056, .26)], .014, "hair" if k % 2 else "skin", "tail_1" if abs(k) < 2 else "tail_1", turn(Y, 180 + k * 15) @ turn(X, 92), J["tail_1"] + v(0, .0, .02), bevel=.1)
    collar(s, v(0, .645, .250), (.112, .112), unit(v(0, .45, .85)), thick=.030)
    return "flyer", bones, {"roc": (s, d)}


@creature("wyvern")
def wyvern():
    """A dragon of coloured glass."""
    bones, J = flyer((0, .52, -.04), (0, .62, .18), (0, .84, .32), (0, .80, .38), ((0, .48, -.24), (0, .40, -.50), (0, .46, -.78)), ((.09, .60, .04), (.36, .84, .02), (.70, .80, -.10), (.92, .66, -.22)), ((.10, .42, -.06), (.11, .26, .0), (.11, .18, .08)))
    s, d, half = Shape(), Shape(), Shape()
    a, b, c = J["wing_a_l"], J["wing_b_l"], J["wing_c_l"]
    tip = v(.96, .68, -.26)
    half.tube([(a, .030, "wing_a_l"), (b, .026, {"wing_a_l": .5, "wing_b_l": .5}), (c, .018, {"wing_b_l": .5, "wing_c_l": .5}), (tip, .006, "wing_c_l")], "skin", 5, side=Y)
    panes = ((a, b, v(.30, .56, -.40), v(.10, .50, -.24), "wing_a_l", "wing_b_l"), (b, c, v(.56, .56, -.50), v(.30, .56, -.40), "wing_b_l", "wing_b_l"), (c, tip, v(.80, .54, -.52), v(.56, .56, -.50), "wing_c_l", "wing_c_l"))
    for k, (p, q, r, t, w0, w1) in enumerate(panes):
        for flip in (0, 1):
            ids = [half.vertex(x + (0, .005 * (1 if flip else -1), 0), w) for x, w in ((p, w0), (q, w1), (r, w1), (t, w0))]
            half.face(ids if flip else ids[::-1], "glow" if k % 2 else "hair", False)
        half.tube([(q, .012, w1), (r, .005, w1)], "skin", 4, side=Y)
    half.tube([(J["leg_a_l"] + v(0, .05, 0), (.060, .070), {"body": .6, "leg_a_l": .4}), (J["leg_b_l"], (.030, .034), "leg_b_l")], "skin", 6, side=X, soft=False)
    for ang in (-28, 0, 28):
        half.tube([(J["leg_b_l"] + v(0, .01, 0), .020, "leg_b_l"), (J["leg_b_l"] + turn(Y, ang) @ v(0, -.09, .08), .005, "leg_b_l")], "eye", 4, side=X)
    s.add(half)
    s.mirrored(half)
    s.tube([(v(0, .50, -.28), (.062, .060), "body"), (v(0, .52, -.12), (.120, .115), "body"), (v(0, .55, .06), (.130, .130), "body"), (v(0, .62, .17), (.084, .092), {"body": .4, "neck": .6}), (v(0, .74, .25), (.058, .064), "neck"), (J["head"] + v(0, -.02, -.03), (.054, .058), {"neck": .4, "head": .6})], "skin", 7, side=X, soft=False)
    h = J["head"]
    s.tube([(h + v(0, .0, -.05), (.058, .052), "head"), (h + v(0, .014, .02), (.080, .062), "head"), (h + v(0, -.004, .11), (.052, .040), "head"), (h + v(0, -.014, .20), (.028, .024), "head")], "skin", 7, side=X, soft=False)
    s.tube([(J["jaw"] + v(0, -.010, -.01), (.054, .024), "jaw"), (J["jaw"] + v(0, -.026, .12), (.026, .014), "jaw")], "cloth2", 6, side=X, soft=False)
    eyes(s, h, (.056, .032, .050), .018)
    for side in (-1, 1):
        cone(s, h + v(side * .046, .046, -.040), v(side * .3, .6, -1), .024, .22, "glow", "head", 4)
    for k, (p, w) in enumerate(((v(0, .82, .20), "neck"), (v(0, .72, .12), "neck"), (v(0, .68, .02), "body"), (v(0, .645, -.12), "body"), (v(0, .56, -.27), "tail_1"), (v(0, .48, -.42), "tail_1"))):
        cone(s, p, v(0, 1, -.7), .030, .15 - .012 * k, "glow", w, 4)
    s.tube([(J["tail_1"] + v(0, .01, .05), (.066, .062), "body"), (J["tail_1"] + v(0, -.05, -.14), (.044, .042), "tail_1"), (J["tail_2"], (.030, .028), {"tail_1": .5, "tail_2": .5}), (J["tail_2"] + v(0, .05, -.22), (.012, .012), "tail_2")], "skin", 6, side=X, soft=False)
    for lean in (-40, 0, 40):
        s.plate([(-.018, 0), (.018, 0), (0, .20)], .016, "glow", "tail_2", turn(Y, 180 + lean) @ turn(X, 84), J["tail_2"] + v(0, .05, -.20), bevel=.2)
    collar(s, v(0, .665, .195), (.086, .092), unit(v(0, .75, .6)), thick=.026)
    return "flyer", bones, {"wyvern": (s, d)}


# ---------------------------------------------------------------- in water, or in the sky as if it were

def chain(points, extra):
    at = {"root": (None, (0, 0, 0), (0, 0, .2))}
    parent = "root"
    for k, p in enumerate(points):
        at[f"part_{k + 1}"] = (parent, p)
        parent = f"part_{k + 1}"
    return bones_of(at | extra)


@creature("whale")
def whale():
    """The star whale: night-blue, with stars on its flanks."""
    pts = [(0, .52, .20), (0, .54, -.06), (0, .54, -.32), (0, .54, -.54)]
    bones, J = chain(pts, {"head": ("part_1", (0, .52, .28), (0, .52, .5)), "jaw": ("head", (0, .42, .34), (0, .40, .6)), "fin_l": ("part_1", (.20, .44, .12), (.50, .34, -.04)), "fluke_l": ("part_4", (.03, .54, -.60), (.28, .56, -.72))})
    s, d, half = Shape(), Shape(), Shape()
    half.plate([(0, -.06), (.16, -.10), (.36, -.24), (.40, -.32), (.20, -.22), (0, .10)][::1], .036, "skin", "fin_l", turn(Z, -14) @ np.stack([X, Z, -Y], 1), J["fin_l"], bevel=.14)
    half.plate([(0, .06), (.14, .02), (.32, -.12), (.34, -.20), (.14, -.12), (0, -.08)], .034, "skin", "fluke_l", turn(Z, 6) @ np.stack([X, Z, -Y], 1), J["fluke_l"], bevel=.14)
    s.add(half)
    s.mirrored(half)
    spans = ((.56, .50, .09, .080, "head"), (.48, .51, .190, .165, "head"), (.30, .53, .252, .225, {"head": .4, "part_1": .6}), (.08, .545, .262, .240, {"part_1": .6, "part_2": .4}), (-.16, .55, .205, .190, {"part_2": .7, "part_3": .3}), (-.38, .545, .120, .115, {"part_3": .7, "part_4": .3}), (-.58, .54, .055, .050, "part_4"), (-.66, .54, .035, .030, "part_4"))
    s.tube([(v(0, y, z), (wide, tall), w) for z, y, wide, tall, w in spans], "skin", 12, side=X)
    s.tube([(v(0, .445, .56), (.080, .030), "jaw"), (v(0, .425, .46), (.170, .055), "jaw"), (v(0, .400, .28), (.215, .085), {"jaw": .4, "part_1": .6}), (v(0, .385, .06), (.205, .080), "part_2"), (v(0, .42, -.16), (.13, .05), "part_3")], "cloth2", 9, side=X)
    for k in range(5):
        d.box(((k - 2) * .060, .355, .22), (.010, .06, .42), "d.dark", "part_1")
    for side in (-1, 1):
        s.ball((side * .215, .485, .40), (.018, .026, .026), "glow", "head", 7, 4)
        for z, y, r in ((.28, .62, .022), (.16, .57, .016), (.10, .68, .026), (-.04, .60, .018), (-.12, .67, .022), (-.26, .59, .016), (.20, .71, .014), (-.02, .74, .014), (-.36, .60, .012)):
            wide = np.interp(z, (-.38, -.16, .08, .30), (.120, .205, .262, .252))
            tall = np.interp(z, (-.38, -.16, .08, .30), (.115, .190, .240, .225))
            x = wide * math.sqrt(max(0, 1 - ((y - .545) / tall) ** 2))
            s.placed((side * x, y, z), turn(Y, side * 90) @ turn(Z, 45 * (r > .02)))
            s.plate([(0, r * 1.7), (r * .45, r * .45), (r * 1.7, 0), (r * .45, -r * .45), (0, -r * 1.7), (-r * .45, -r * .45), (-r * 1.7, 0), (-r * .45, r * .45)], .020, "glow", "part_2" if z < .16 else "part_1")
            s.placed()
    s.plate([(-.09, -.02), (.10, -.02), (-.04, .11)], .030, "skin", "part_3", turn(Y, 90), (0, .735, -.10), bevel=.2)
    s.sheet([[v(math.sin(math.radians(a)) * .272, .545 + math.cos(math.radians(a)) * .250, z) for a in (96, 60, 28, 0, -28, -60, -96)] for z in (.10, .02, -.05)], "team", [["part_1"] * 7, ["part_2"] * 7, ["part_2"] * 7], .016, border="trim")
    return "swimmer", bones, {"whale": (s, d)}


@creature("leviathan")
def leviathan():
    """The tide leviathan rears out of its own wave."""
    pts = [(0, .02, -.30), (0, .30, -.42), (0, .62, -.30), (0, .90, -.06), (0, 1.02, .16)]
    bones, J = chain(pts, {"head": ("part_5", (0, 1.00, .28), (0, .96, .5)), "jaw": ("head", (0, .92, .32), (0, .86, .56)), "fin_l": ("part_3", (.13, .66, -.22), (.42, .62, -.36)), "coil": ("root", (.0, .06, .10), (0, .2, .1))})
    s, d, half = Shape(), Shape(), Shape()
    path = [v(0, -.05, -.24), *[v(*p) for p in pts], v(0, .99, .26)]
    sizes = (.175, .185, .180, .160, .135, .112, .100)
    names = ["part_1", "part_1", {"part_1": .4, "part_2": .6}, {"part_2": .4, "part_3": .6}, {"part_3": .4, "part_4": .6}, {"part_4": .4, "part_5": .6}, {"part_5": .5, "head": .5}]
    s.tube([(p, (r, r * 1.05), w) for p, r, w in zip(path, sizes, names)], "skin", 10, side=X)
    for k in range(7):
        t = k / 6 * 4.6 + .4
        i = min(5, int(t))
        p = path[i] + (path[i + 1] - path[i]) * (t - i)
        fwd = unit(np.cross(X, path[i + 1] - path[i]))
        r = sizes[i] + (sizes[i + 1] - sizes[i]) * (t - i)
        w = names[min(6, round(t))]
        s.box(p - fwd * r * .80 * -1, (r * 1.3, .055, .05), "cloth2", w, np.stack([X, unit(path[i + 1] - path[i]), fwd], 1))
        s.plate([(-.06, 0), (.07, 0), (.0, .17)], .022, "glow" if k % 2 else "hair", w, np.stack([unit(path[i + 1] - path[i]), -fwd, np.cross(unit(path[i + 1] - path[i]), -fwd)], 1), p - fwd * r * .85, bevel=.1)
    h = J["head"]
    s.tube([(h + v(0, .010, -.06), (.112, .100), "head"), (h + v(0, .030, .04), (.135, .098), "head"), (h + v(0, .000, .17), (.092, .064), "head"), (h + v(0, -.020, .30), (.066, .046), "head")], "skin", 9, side=X)
    s.tube([(J["jaw"] + v(0, -.012, -.02), (.108, .044), "jaw"), (J["jaw"] + v(0, -.040, .12), (.080, .036), "jaw"), (J["jaw"] + v(0, -.045, .24), (.052, .026), "jaw")], "cloth2", 8, side=X)
    eyes(s, h, (.098, .050, .080), .026)
    for side in (-1, 1):
        for z in (.10, .17, .24):
            cone(s, h + v(side * (.092 - z * .16), -.050, z), -Y, .014, .055, "eye", "head", 4)
        half2 = [(0, -.03), (.10, .06), (.20, .22), (.06, .15), (.02, .26), (-.04, .10)]
        s.plate(half2, .016, "glow", "head", turn(Y, 62 if side > 0 else 118) @ turn(X, -20), h + v(side * .110, .02, -.04), edge="hair", bevel=.08)
        cone(s, h + v(side * .060, .080, -.03), v(side * .4, .7, -1), .028, .24, "eye", "head", 5)
    half.plate([(0, 0), (.16, .13), (.34, .12), (.27, -.02), (.33, -.14), (.16, -.12), (.04, -.14)], .018, "glow", "fin_l", turn(Y, 24) @ turn(Z, 8), J["fin_l"], edge="hair", bevel=.06)
    s.add(half)
    s.mirrored(half)
    # Its tail breaks the water before it, and the water itself.
    s.tube([(v(.30, -.05, .16), .10, "coil"), (v(.26, .14, .22), .095, "coil"), (v(.10, .20, .30), .078, "coil"), (v(-.08, .10, .34), .058, "coil"), (v(-.14, -.05, .34), .045, "coil")], "skin", 8, side=Y)
    for k in range(13):
        a = math.tau * k / 13
        long = .13 + .06 * (k % 3)
        cone(s, v(math.sin(a) * .36, -.01, math.cos(a) * .33 - .02), v(math.sin(a) * .55, 1, math.cos(a) * .55), .075, long, "glow" if k % 2 else "hair", "root", 5, True)
    s.placed((0, .0, -.02))
    s.lathe([(.40, -.02), (.39, .035), (.30, .055), (0, .05)], ["hair", "glow", "hair"], "root", 14)
    s.placed()
    collar(s, v(0, .945, .05), (.140, .142), unit(v(0, .35, .75)), "part_4", .034)
    return "swimmer", bones, {"leviathan": (s, d)}


# ---------------------------------------------------------------- engines

def engine(axles, arm, extra=None, body=(0, .22, 0)):
    at = {"root": (None, (0, 0, 0), (0, 0, .2)), "body": ("root", body), "arm": ("body", arm[0], arm[1])}
    for k, (x, y, z) in enumerate(axles):
        at[f"wheel{k}_l"] = ("body", (x, y, z), (x + .05, y, z))
    return bones_of(at | (extra or {}))


def wheel(half, J, name, r, w=.045, spokes=5):
    c = J[name]
    half.placed(c, turn(Z, 90))
    half.lathe([(r * .80, -w * .5), (r, -w * .5), (r, w * .5), (r * .80, w * .5), (r * .80, -w * .5)], ["steel", "wood", "steel", "wood"], name, 12, caps=(False, False), soft=False)
    half.lathe([(r * .22, -w * .8), (r * .22, w * .8)], "trim", name, 7, soft=False)
    half.placed()
    for k in range(spokes):
        half.box(c + turn(X, 360 * k / spokes) @ v(0, r * .5, 0), (w * .5, r * .75, w * .7), "wood", name, turn(X, 360 * k / spokes))


@creature("ballista")
def ballista():
    bones, J = engine([(.20, .13, .16), (.20, .13, -.20)], ((0, .46, .02), (0, .46, .3)), {"bow_l": ("arm", (.06, .50, .26), (.42, .50, .16)), "string": ("arm", (0, .50, -.02), (0, .50, -.1))})
    s, half = Shape(), Shape()
    wheel(half, J, "wheel0_l", .13)
    wheel(half, J, "wheel1_l", .13)
    half.box((.115, .15, -.02), (.055, .06, .56), "wood", "body")
    half.tube([(J["bow_l"], (.030, .036), "bow_l"), (v(.24, .50, .25), (.024, .030), "bow_l"), (v(.44, .50, .12), (.012, .014), "bow_l")], ["trim", "steel"], 6, side=Y)
    s.add(half)
    s.mirrored(half)
    for z in (.16, -.20):
        s.tube([(v(-.20, .13, z), .016, "body"), (v(.20, .13, z), .016, "body")], "steel", 5, side=Y)
    s.box((0, .17, -.02), (.20, .035, .46), "wood", "body")
    s.tube([(v(0, .17, .0), (.075, .075), "body"), (v(0, .40, .0), (.050, .050), "body")], "wood", 6, side=X, square=.4)
    s.ball((0, .42, .0), (.070, .055, .070), "trim", "body", 8, 4)
    s.box((0, .47, .02), (.085, .055, .70), "wood", "arm")
    s.box((0, .515, .10), (.045, .030, .52), "steel", "arm")
    s.box((0, .50, .25), (.17, .085, .075), "trim", "arm")
    s.tube([(v(0, .545, -.08), .014, "string"), (v(0, .545, .44), .014, "string")], "wood", 5, side=X)
    cone(s, v(0, .545, .43), Z, .030, .13, "glow", "string", 5)
    for spin in (0, 90):
        s.plate([(-.035, 0), (.035, 0), (.030, .10), (-.030, .10)], .008, "team", "string", turn(X, 90) @ turn(Y, spin), (0, .545, -.09))
    for side in (-1, 1):
        s.tube([(v(side * .43, .50, .12), .006, "bow_l" if side > 0 else "bow_r"), (v(0, .53, -.07), .006, "string")], "eye", 3, side=Y)
    s.plate([(-.16, -.16), (.16, -.16), (.18, .10), (0, .20), (-.18, .10)], .030, "team", "arm", turn(X, -8), (0, .60, .32), edge="trim", bevel=.1)
    s.box((0, .60, .345), (.050, .10, .02), "ink", "arm", soft=False)
    return "engine", bones, {"ballista": (s, Shape())}


@creature("trebuchet")
def trebuchet():
    bones, J = engine([(.24, .12, .20), (.24, .12, -.22)], ((0, .80, .0), (0, .66, -.3)), {"sling": ("arm", (0, .40, -.44), (0, .30, -.36))})
    s, half = Shape(), Shape()
    wheel(half, J, "wheel0_l", .12)
    wheel(half, J, "wheel1_l", .12)
    half.box((.15, .15, 0), (.060, .065, .70), "wood", "body")
    for z, lean in ((.17, 14), (-.17, -14)):
        half.box((.145, .49, z * .56), (.050, .68, .055), "wood", "body", turn(X, -lean))
    half.box((.145, .43, 0), (.040, .045, .28), "wood", "body")
    half.ball((.145, .80, 0), (.045, .055, .055), "trim", "body", 7, 4)
    s.add(half)
    s.mirrored(half)
    for z in (-.32, .30, .02):
        s.box((0, .15, z), (.30, .050, .060), "wood", "body")
    s.tube([(v(-.16, .80, 0), .026, "body"), (v(.16, .80, 0), .026, "body")], "steel", 6, side=Y)
    d1 = unit(v(0, -.40, -.44))
    s.tube([(J["arm"] - d1 * .30, (.046, .050), "arm"), (J["arm"], (.050, .056), "arm"), (J["sling"], (.022, .024), "arm")], "wood", 6, side=X, square=.3)
    for t in (.12, .24, .36):
        p = J["arm"] + d1 * t
        s.tube([(p, .052 - t * .05, "arm"), (p + d1 * .03, .052 - t * .05, "arm")], "trim", 6, side=X)
    end = J["arm"] - d1 * .28
    s.box(end + v(0, -.10, 0), (.22, .20, .20), "stone", "arm", taper=1.15)
    s.box(end + v(0, .01, 0), (.24, .030, .22), "trim", "arm")
    s.tube([(J["sling"], .008, "sling"), (J["sling"] + v(.03, -.12, .08), .008, "sling")], "leather", 4, side=X)
    s.tube([(J["sling"], .008, "sling"), (J["sling"] + v(-.03, -.12, .08), .008, "sling")], "leather", 4, side=X)
    s.ball(J["sling"] + v(0, -.17, .10), .072, "glow", "sling", 7, 5)
    s.sheet([[v(.135, .72 - .13 * k, .10 + .02 * k), v(.135, .72 - .13 * k, -.10 - .02 * k)] for k in range(3)], "team", [["body"] * 2] * 3, .014, border="trim")
    s.sheet([[v(-.135, .72 - .13 * k, -.10 - .02 * k), v(-.135, .72 - .13 * k, .10 + .02 * k)] for k in range(3)], "team", [["body"] * 2] * 3, .014, border="trim")
    # A sun on the frame.
    s.placed((0, .47, .20), turn(X, 82))
    s.lathe([(.075, -.012), (.075, .012), (.03, .022)], ["trim", "glow"], "body", 10)
    s.placed()
    return "engine", bones, {"trebuchet": (s, Shape())}


@creature("cannon")
def cannon():
    bones, J = engine([(.24, .20, .02)], ((0, .40, .0), (0, .44, .3)), body=(0, .20, 0))
    s, half = Shape(), Shape()
    wheel(half, J, "wheel0_l", .20, .055, 6)
    half.plate([(-.36, -.08), (.12, -.06), (.16, .08), (.02, .16), (-.12, .12), (-.36, -.02)], .045, "wood", "body", turn(Y, -90), (.125, .28, 0), edge="trim", bevel=.08)
    s.add(half)
    s.mirrored(half)
    s.tube([(v(-.24, .20, .02), .020, "body"), (v(.24, .20, .02), .020, "body")], "steel", 6, side=Y)
    s.box((0, .25, -.20), (.21, .05, .24), "wood", "body")
    up = unit(v(0, .16, 1))
    base = J["arm"]
    path = [(-.30, .06), (-.27, .105), (-.20, .135), (-.02, .130), (.0, .150), (.05, .150), (.07, .120), (.36, .098), (.38, .130), (.46, .134), (.47, .10)]
    s.tube([(base + up * z, r, "arm") for z, r in path], ["trim", "plate", "plate", "trim", "trim", "trim", "plate", "trim", "trim", "ink"], 10, side=X)
    s.ball(base - up * .33, .045, "trim", "arm", 7, 4)
    for side in (-1, 1):
        s.ball(base + v(side * .14, 0, 0), .040, "trim", "arm", 6, 4)
    for z in (.14, .24):
        s.tube([(base + up * z, .118, "arm"), (base + up * (z + .035), .114, "arm")], "glow", 10, side=X)
    s.box(base + up * -.13 + v(0, .135, 0), (.05, .05, .05), "glow", "arm", soft=False)
    s.plate([(-.24, -.11), (.24, -.11), (.26, .08), (.14, .20), (-.14, .20), (-.26, .08)], .030, "team", "body", turn(X, -10), (0, .33, .20), edge="trim", bevel=.08)
    return "engine", bones, {"cannon": (s, Shape())}
