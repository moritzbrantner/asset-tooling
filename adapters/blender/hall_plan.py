"""Plan in glTF metres. Each turn is a right-handed quarter turn around +Y."""

import random

THEMES = ("foundry", "laboratory", "terminal", "reactor", "dam")


def plan(theme, width, depth, seed):
    if theme not in THEMES or type(seed) is not int or not 0 <= seed <= 2**31 - 1:
        raise ValueError("Unknown hall or invalid seed")
    if any(
        type(n) is not int or n % 4 or not lo <= n <= hi
        for n, lo, hi in [(width, 24, 64), (depth, 36, 80)]
    ):
        raise ValueError("Use 4 m bays, width 24–64 m and depth 36–80 m")
    w, d = width // 2, depth // 2
    lane = w - 4
    rng = random.Random(seed)
    parts = []

    def add(key, x, y, z, turn=0):
        parts.append({"key": key, "at": [x, y, z], "turn": turn % 4})

    # Keep both ends of the bridge and the two side routes registered.
    for s in (-1, 1):
        x = s * lane
        add("junction", x, 0, 4, 0 if s < 0 else 2)
        if d == 18:
            add("ramp-short", x, 0, 11)
        else:
            add("ramp-tall", x, 0, 12)
        add("freight" if s < 0 else "passage", x, 0, 0)
        for z in range(-4, -d + 3, -4):
            opening = (z // 4 + (s == 1)) % 3 == 0
            add("junction" if opening else "passage", x, 0, z, 0 if s < 0 else 2)

        for z in range(-d + 2, d, 4):
            add("pier", s * (w - 0.63), 0, z)
            add("stripe", s * (lane - 2.52), 0, z)
            if theme != "terminal":
                add("rack", s * (w - 1.72), 5.5, z)
                add("cables", s * (w - 2.26), 6.68, z, 1)
                if z % 8 == (-d + 2) % 8 and z + 4 <= d:
                    add("louvre", s * (w - 0.16), 0.5, z + 2, -s)
            if z >= 8 and rng.random() < 0.78:
                add("crate", s * (lane - 1.62), 0, z)
        add(
            "sign-sector-a" if s < 0 else "sign-sector-d",
            x,
            2.8 if theme == "terminal" else 4,
            -d + 0.03,
        )
    for x in range(-w + 2, w, 4):
        if theme != "terminal":
            add("louvre", x, 7.62, -d + 0.14)
            add("cables", x, 6.21, -d + 0.32)
    for x in range(-lane + 4, lane, 4):
        add("bridge", x, 2.6, 4, 1)
    for z in range(-d + 2, d, 8):
        for x in range(-w + 2, w, 4):
            if theme != "terminal":
                add("truss", x, 9.86, z)
    if theme in ("foundry", "terminal", "dam"):
        for x in range(-w + 2, w, 4):
            add("gantry", x, 8.52, -3, 0)
        add("hoist", 2, 5.02, -3)
        if theme == "terminal":
            for side in (-1, 1):
                add("pier", side * (w - 1.71), 0, -3)
    # Additional floor space gets its own work islands under open shelters.
    for offset in range(10, lane - 5, 8):
        for side in (-1, 1):
            for z in range(-d + 5, 0, 8):
                add("canopy", side * offset, 0, z)
                add(rng.choice(("crate", "generator")), side * offset, 0, z, side)
    if theme == "foundry":
        add("furnace", 0, 0, -d + 4)
        for z in range(-d + 8, 2, 2):
            add("scanner" if z in (-4, -3) else "belt", 0, 0, z, 3)
        for z in range(-d + 10, -1, 6):
            for s in (-1, 1):
                if z not in (-4, -3):
                    add("assembly-arm", s * 1.72, 0, z, -s)
        for s in (-1, 1):
            add("generator", s * 3.79, 0, -d + 4, 1)
    elif theme == "laboratory":
        for z in range(-d + 4, 1, 6):
            add("airlock", 0, 0, z)
            for s in (-1, 1):
                add("generator", s * 4.4, 0, z, 1)
    elif theme == "terminal":
        for i, z in enumerate(range(-d + 3, 1, 5)):
            for y in range(min(2 if abs(z + 3) < 3 else 3, 1 + i % 3)):
                add("container", (-1) ** i * 1.5, 2 * y, z)
    elif theme == "reactor":
        for z in range(-d + 5, 0, 9):
            add("core", 0, 0, z)
            for s in (-1, 1):
                add("rack", s * 4.12, 0, z)
    elif theme == "dam":
        for z in range(-d + 4, 1, 4):
            for s in (-1, 1):
                add("rack", s * 5.2, 0, z)
                add("turbine", s * 2.8, 0, z, -s)
    return {
        "schema": 1,
        "theme": theme,
        "width": width,
        "depth": depth,
        "seed": seed,
        "parts": parts,
    }
