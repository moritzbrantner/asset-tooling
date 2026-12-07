"""The shrine kit's masonry (docs/shrine-kit.md, #981): the round arch, the broken wall and the fluted pillar and its stump,
laid and weathered like the monuments (docs/monuments.md, #975) so the two kits stand together in mmorpg's Wolfrun ruins.

The pieces keep the shrine's frame, modules, openings and collision boxes (``shrine.py``: metres, +Y up, front +Z, origin
at the module's base centre on the floor plane) and its fish-and-wave frieze and course layout. They are built in the
monuments' block language and baked by the monuments' recipe: this recipe hands ``monuments.py`` (the declared input
``monuments``) its own piece table, atlas page and node names and lets it run, as ``monuments.py`` itself points
``cliff_outcrop.generate_atlas`` at its table. So the arch's voussoirs, keystone, moulded imposts, spandrels, frieze
and cornice and the pillar's drums share the monuments' stone, bake, unwrap, hidden-face drop and levels of detail.

The arguments are those of ``monuments.py``: ``part`` (a piece of ``PARTS``, ``atlas`` or ``lod``). The inputs are
``monuments``, ``shrine`` and ``common`` (``kit_common.py``, which ``shrine.py`` binds) besides those ``monuments.py``
takes for the part.
"""
import math
import runpy

RECIPE = "shrine-masonry-v1"
PARTS = ("arch", "wall", "pillar", "pillar-broken")  # in the build's order, which the atlas's numbered inputs follow
PAGE = "shrine-stone"  # one atlas page and material for the four pieces
CELLS = {"arch": (0, 0, 1024), "wall": (1024, 0, 1024), "pillar": (0, 1024, 1024), "pillar-broken": (1024, 1024, 1024)}
OWN_INPUTS = {"monuments", "shrine", "common"}
INSET = 0.012  # metres the opening's faces stand back from the arch's declared opening, so worn stone never reaches into it
RELIEF = 0.045  # how deep the frieze is cut, metres
BAKE_SAMPLES = 16  # more than the monuments' 4: the ring's and frieze's narrow joints speckle with fewer


def arch(M, S):
    a = S["ARCH"]
    w2, spring, top = a["width"] / 2, a["springline"], a["top"]
    r_in, r_out = a["radius"] + INSET, a["radius"] + a["ring"]
    f0, f1 = a["frieze"]
    half_t, J = S["WALL_T"] / 2, M["JOINT"]
    box, moulded, mapped, arc = M["box"], M["moulded"], mapped_block(M), M["arc"]
    blocks = []
    jamb = S["MODULE"] / 2 - w2 - INSET
    for side in (-1, 1):
        cx = side * (w2 + INSET + jamb / 2)
        blocks.append(box((jamb, 0.24, 2 * half_t + 0.06), 0.0, 301 + (side > 0), 90, density=34, amp=M["ARCH_AMP"], chips=0.024, at=(cx, 0.0),
                          stone=True, pale=0.55, bites=[((-side * jamb / 2, 0.24, half_t + 0.03), 0.06)]))
        blocks += M["ashlar"]((jamb, spring - 0.1 - 0.24, 2 * half_t), 0.24, (cx, 0.0), 303 + (side > 0), course=0.46, length=0.55, bites=0.3)
        body = jamb / 2 - 0.05
        blocks.append(moulded(body, [(body, spring - 0.1), (body, spring - 0.06), *arc(body, spring - 0.01, 0.05, -90, 0, 4)[1:], (body + 0.05, spring - 0.005), (body + 0.04, spring)],
                              305 + (side > 0), 160, depth_extra=half_t + 0.05 - (body + 0.05), at=(cx, 0.0), chips=0.018, moss=0.6))
    # The ring: nine voussoirs between joints, the keystone proud of the rest; its game mesh is the ring whole.
    stones = 9
    for i in range(stones):
        a0, a1 = math.pi * (1 - i / stones), math.pi * (1 - (i + 1) / stones)
        key = i == stones // 2
        ro, depth = (r_out + 0.1, half_t + 0.035) if key else (r_out, half_t)
        g0, g1 = J / 2 / r_in, J / 2 / r_in
        blocks.append(mapped(voussoir(r_in, ro, a1 + g1, a0 - g0, spring, depth), 311 + i, 90 if key else 0, grid=(12, 16, 18), sculpt_only=not key,
                             tint=0.05 * math.sin(i * 2.1), pale=0.7))
    blocks.append(mapped(voussoir(r_in, r_out, 0.0, math.pi, spring, half_t), 320, 900, grid=(8, 96, 10), low_only=True))
    # Spandrels between the ring and the frieze, two stones each side, and one game block each side.
    split = spring + 0.75
    for side in (-1, 1):
        for k, (y0, y1) in enumerate(((spring, split), (split, f0))):
            blocks.append(mapped(spandrel(side, r_out, spring, y0 + J / 2, y1 - J / 2, S["MODULE"] / 2 - J / 2, half_t - 0.01), 321 + 2 * k + (side > 0), 0,
                                 grid=(24, 24, 18), sculpt_only=True, tint=0.05 * (k - 0.5) * side, pale=0.55))
        blocks.append(mapped(spandrel(side, r_out, spring, spring, f0, S["MODULE"] / 2, half_t - 0.01), 325 + (side > 0), 300, grid=(14, 24, 8), low_only=True))
    # The frieze: two long stones carved with the shrine's fish and waves, one game block.
    length, height = S["MODULE"] - 0.08, f1 - f0 - 0.04

    def cut(x, y):
        u, v = x + S["MODULE"] / 2 - 0.04, y - f0 - 0.02
        return S["frieze_pattern"](u, v, height, length) if 0 <= u <= length and 0 <= v <= height else 0.0
    for i, (x0, x1) in enumerate(((-S["MODULE"] / 2, -0.35), (-0.35, S["MODULE"] / 2))):
        blocks.append(box((x1 - x0 - J, f1 - f0 - J, 2 * half_t), f0 + J / 2, 331 + i, 0, density=66, amp=0.0015, chips=0.012, at=((x0 + x1) / 2, 0.0),
                          stone=True, pale=0.5, sculpt_only=True, relief=(RELIEF, lambda x, y, c=(x0 + x1) / 2: cut(x + c, y)), moss=0.4))
    blocks.append(box((S["MODULE"], f1 - f0, 2 * half_t), f0, 333, 220, density=14, amp=0.001, chips=0.0, stone=True, low_only=True))
    # A cornice of three stones, the right one broken short; the first two share one game block.
    cornice = ((-S["MODULE"] / 2 - 0.05, -0.7), (-0.7, 0.85), (0.85, 1.55))
    for i, (x0, x1) in enumerate(cornice):
        stone = (x0 + J / 2, x1 - J / 2)
        broken = [((stone[1] - stone[0]) / 2 - 0.07, top, 0.2), 0.24] if i == 2 else None
        blocks.append(cornice_block(M, stone, f1, top, half_t, 341 + i, 0, bites=[(tuple(broken[0]), broken[1])] if broken else None, sculpt_only=i < 2))
    blocks.append(cornice_block(M, (cornice[0][0], cornice[1][1]), f1, top, half_t, 344, 500, low_only=True))
    h = half_t + 0.07
    crown = spring + a["radius"]
    proxy = S["proxy"]
    return blocks, {
        "module": {"width": S["MODULE"], "height": top, "depth": S["WALL_T"]},
        "opening": {"shape": "round-arch", "width": a["width"], "springline": spring, "crown": crown, "depth": S["WALL_T"],
                    "min": [-w2, 0, -half_t], "max": [w2, crown, half_t]},
        "collisionProxies": [proxy("left-jamb", "solid", (-S["MODULE"] / 2, 0, -h), (-w2, top, h)),
                             proxy("right-jamb", "solid", (w2, 0, -h), (S["MODULE"] / 2, top, h)),
                             proxy("crown", "solid", (-w2, crown, -h), (w2, top, h))]}


def cornice_block(M, span, y0, y1, half_t, seed, triangles, bites=None, **extra):
    """A cornice stone over ``span`` (x0, x1) from ``y0`` to ``y1``: a cyma under a projecting corona."""
    x0, x1 = span
    body = (x1 - x0) / 2 - 0.07
    profile = [(body, y0), (body, y0 + 0.03), *M["arc"](body, y0 + 0.08, 0.05, -90, 0, 4)[1:], (body + 0.065, y0 + 0.1), (body + 0.07, y0 + 0.11),
               (body + 0.07, y1 - 0.02), (body + 0.055, y1)]
    return M["moulded"](body, profile, seed, triangles, depth_extra=half_t - body, at=((x0 + x1) / 2, 0.0), chips=0.024, moss=1.0,
                        **({"bites": bites} if bites else {}), **extra)


def mapped_block(M):
    def mapped(shape, seed, triangles, grid, **extra):
        return M["block"]("mapped", seed, triangles, shape=shape, grid=grid, amp=M["ARCH_AMP"], chips=0.02, stone=True, **extra)
    return mapped


def voussoir(r_in, r_out, a_lo, a_hi, spring, half):
    """A wedge of the ring between angles ``a_lo`` and ``a_hi``: u across the ring, v round it, w through the wall."""
    def shape(u, v, w):
        r = r_in + (r_out - r_in) * (u + 1) / 2
        angle = a_lo + (a_hi - a_lo) * v
        return (r * math.cos(angle), max(spring, spring + r * math.sin(angle)), w * half)
    return shape


def spandrel(side, r_out, spring, y0, y1, edge, half):
    """The stone between the ring's back and the module's edge from ``y0`` to ``y1``, on the ``side`` of the arch."""
    def shape(u, v, w):
        y = y0 + (y1 - y0) * v
        back = math.sqrt(max(0.0, r_out * r_out - (y - spring) ** 2))
        return (side * (back + (edge - back) * (u + 1) / 2), y, w * half)
    return shape


def wall(M, S):
    """The broken wall: the shrine's courses and joints, every stone whose top stands above the break left out."""
    box, J, half_t = M["box"], M["JOINT"], S["WALL_T"] / 2
    blocks, tops = [], []
    courses = list(zip(S["COURSES"], S["COURSES"][1:]))
    laid = []
    for course, (y0, y1) in enumerate(courses):
        joints = S["course_joints"]("wall", S["MODULE"], course, -S["MODULE"] / 2, S["MODULE"] / 2)
        laid.append([(a0, a1) for a0, a1 in zip(joints, joints[1:]) if y1 <= S["wall_break"]((a0 + a1) / 2) + 1e-6])
    for course, ((y0, y1), kept) in enumerate(zip(courses, laid)):
        above = laid[course + 1] if course + 1 < len(laid) else []
        for a0, a1 in kept:
            key = f"wall/{course}/{a0:.3f}"
            proud = (S["rnd"](key, "out") - 0.5) * 0.012
            covered = any(b0 < a1 - 0.05 and b1 > a0 + 0.05 for b0, b1 in above)  # a stone at the break has lost a corner
            bites = [] if covered else [((((a1 - a0) / 2) * (1 if S["rnd"](key, "side") < 0.5 else -1), y1, half_t), 0.035 + 0.02 * S["rnd"](key, "size"))]  # shallow enough for the bake to reach
            blocks.append(box((a1 - a0 - J, y1 - y0 - J, 2 * half_t + proud), y0 + J / 2, 400 + len(blocks), 0, density=30, amp=M["ARCH_AMP"], chips=0.024 + 0.006 * course,
                              at=((a0 + a1) / 2, 0.0), stone=True, pale=0.6, sculpt_only=True, tint=(S["rnd"](key, "tint") - 0.5) * 2 * M["TINT"], bites=bites, moss=0.8))
            tops.append((a0, a1, y1))
        for x0, x1 in runs(kept):  # the game mesh: one block per course and unbroken run of stones
            blocks.append(box((x1 - x0, y1 - y0, 2 * half_t), y0, 480 + len(blocks), max(24, int((x1 - x0) * 40)), density=14, amp=M["ARCH_AMP"] * 0.5, chips=0.0,
                              at=((x0 + x1) / 2, 0.0), stone=True, low_only=True))
    h = half_t + 0.02
    proxies = []
    for i in range(4):  # one box per metre, as high as the wall stands over it (shrine.py's wall)
        x0, x1 = -2 + i, -1 + i
        top = max([y1 for a0, a1, y1 in tops if a0 < x1 and a1 > x0] + [0.6])
        proxies.append(S["proxy"](f"wall.{i}", "solid", (x0, 0, -h), (x1, top, h)))
    return blocks, {"module": {"width": S["MODULE"], "height": S["WALL_H"], "depth": S["WALL_T"]}, "collisionProxies": proxies}


def runs(spans):
    merged = []
    for a0, a1 in spans:
        if merged and abs(merged[-1][1] - a0) < 1e-6:
            merged[-1] = (merged[-1][0], a1)
        else:
            merged.append((a0, a1))
    return merged


def pillar_foot(M):
    """The square plinth and Attic base of the shrine's pillars; returns blocks and the base's top."""
    plinth = M["moulded"](0.4, [(0.4, 0.0), (0.4, 0.19), (0.385, 0.21), (0.37, 0.22)], 501, 90, chips=0.024, bites=[((0.4, 0.22, 0.4), 0.09)])
    base, top = M["attic_base"](0.27, 0.22, 502, 420, plinth=0.36)
    return [plinth, *base], top


def pillar(M, S):
    foot, base_top = pillar_foot(M)
    capital_from = S["WALL_H"] - 0.256 * 0.245 / 0.2
    capital, _ = M["doric_capital"](0.245, capital_from, 505, 360, 0.4, moss=0.6)
    drums = [M["drum"]((0.27, 0.262), base_top, 1.12, 511, 0, flute_from=base_top + 0.08),
             M["drum"]((0.262, 0.252), 1.12, 1.9, 512, 0, at=(0.004, -0.003)),
             M["drum"]((0.252, 0.245), 1.9, capital_from, 513, 0, flute_to=capital_from - 0.06, at=(-0.003, 0.002))]
    return foot + drums + capital, {"collisionProxies": [S["proxy"]("pillar", "solid", (-0.4, 0, -0.4), (0.4, S["WALL_H"], 0.4))]}


def pillar_broken(M, S):
    foot, base_top = pillar_foot(M)
    drums = [M["drum"]((0.27, 0.262), base_top, 1.12, 521, 0, flute_from=base_top + 0.08),
             M["drum"]((0.262, 0.258), 1.12, 1.6, 522, 0, top=0.24, at=(0.004, -0.003))]
    return foot + drums, {"collisionProxies": [S["proxy"]("pillar", "solid", (-0.4, 0, -0.4), (0.4, 1.75, 0.4))]}


BUILDERS = {"arch": arch, "wall": wall, "pillar": pillar, "pillar-broken": pillar_broken}


def generate(output_path, arguments, inputs):
    part = arguments.get("part") if isinstance(arguments, dict) else None
    piece = arguments.get("piece") if part == "lod" else part
    if part != "atlas" and piece not in PARTS:
        raise ValueError(f"shrine masonry part must be one of {', '.join(PARTS)}, atlas or lod")
    M = runpy.run_path(inputs["monuments"])
    S = runpy.run_path(inputs["shrine"])
    S["use_common"](runpy.run_path(inputs["common"]))
    S = S["use_common"].__globals__  # run_path returns a copy of the module's globals; its functions keep the real ones, now with kit_common bound
    built = {name: BUILDERS[name](M, S) for name in PARTS}
    # monuments.py runs on this table: its pieces, page, node names and numbered atlas inputs.
    M = M["generate"].__globals__  # the real globals, so every function of monuments.py sees this table
    M.update(PIECES={name: dict(blocks=blocks, recenter=False) for name, (blocks, _) in built.items()}, PAGES={PAGE: CELLS},
             EDGES={name: cell[2] for name, cell in CELLS.items()}, NAME="shrine.", RECIPE=RECIPE, BAKE_SAMPLES=BAKE_SAMPLES,
             ATLAS_INPUTS=M["RECIPE_INPUTS"] | {f"{kind}{i}" for kind in ("colour", "normal", "rough") for i in range(len(PARTS))})
    expected = (M["ATLAS_INPUTS"] if part == "atlas" else {"source", *M["RECIPE_INPUTS"]} if part == "lod" else M["INPUTS"]) | OWN_INPUTS
    if set(inputs) != expected:
        raise ValueError(f"shrine masonry takes exactly the inputs {', '.join(sorted(expected))}")
    result = M["generate"](output_path, arguments, {name: inputs[name] for name in expected - OWN_INPUTS})
    if part not in ("atlas", "lod"):
        result.update(built[part][1])  # the shrine's own collision boxes, module and opening
    return {**result, "recipe": RECIPE}
