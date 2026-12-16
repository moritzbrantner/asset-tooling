"""Greyhaven Outpost building kit: the textures, wear and export over the kit's authored geometry.

The kit (#366) builds the exteriors of mmorpg's Greyhaven Outpost houses and smithy (mmorpg#420) in the
look of the scripted Greyhaven inn (docs/greyhaven-inn.md): a stone plinth, plaster panels in a dark
timber frame, plank doors, small glazed windows with shutters and a 30 degree shingle roof.

Two layers, each editable on its own:

- **Geometry** is hand-authored in Blender: ``assets/authored/outpost-kit.blend`` (the declared input
  ``kit``) holds one collection ``outpost.<part>`` per module, its root empty ``outpost.<part>`` carrying
  the descriptor's observations (proxies, openings, hinge, roof, smoke) as the JSON custom property
  ``outpost``. Its materials are untextured placeholders named ``outpost-<material>``.
- **Textures and wear** live here: small tileable plaster, timber, stone, shingle and slate maps (colour,
  normal and ORM) generated with numpy and aged by ``wear`` in [0, 1]. ``dress`` gives the placeholders
  these materials; wear never touches the geometry, so every wear variant shares the pristine meshes.

Frame of every module: metres, glTF right-handed +Y up, origin on the ground at the centre of the module's
outer face (the hinge for ``door``, the outer corner for ``corner``, the ground under the ridge for roof
modules), the outside towards +Z. docs/outpost-kit.md describes the grid the authored geometry keeps.
Roof modules take ``roof``: ``shingle`` (default) or ``slate``. ``compositions`` places the modules on the
mmorpg house (8 x 6 m), smithy (6 x 7 m) and two-room farmhouse (8 x 7 m) footprints.

No randomness: variation comes from a SHA-256 of fixed keys, the textures from numpy's legacy
``RandomState``, which is stable across numpy versions. Every module that uses a texture embeds the same
PNG bytes, so a ``gltf-resources-v1`` bundle stores them once.

In a live Blender session, ``use_common(runpy.run_path('kit_common.py'))`` and
``use_geometry('assets/authored/outpost-kit.blend')`` bind the helpers and the geometry; ``build`` and
``build_composition`` then lay modules out, dressed at any wear. ``generate`` is the script-backend entry
point.
"""
import json
import math
import re

import bmesh
import bpy
import numpy as np
from mathutils import Vector

AUTHORED = ("wall", "wall-half", "wall-window", "wall-door", "door", "corner", "gable", "roof", "roof-half",
            "roof-verge", "chimney", "gable-wide", "roof-wide", "roof-wide-verge", "wall-hearth", "partition-door")
# Slope footings (#992), scripted here rather than authored: socles that carry a wall's plinth down to the
# ground in 0.5 m steps to 4 m (2 m, the 1 m half and the outer corner), and door steps of 1-4 treads.
FOUNDATION_HEIGHTS = tuple(0.5 * k for k in range(1, 9))
FOUNDATION_KINDS = ("foundation", "foundation-half", "foundation-corner", "foundation-chimney")
# The chimney's foot in its own frame: x -0.6..0.6, out to z 0.82 from the gable's face.
CHIMNEY_FOOT = (0.6, 0.82)
STEP_TREADS = (1, 2, 3, 4)
FOUNDATIONS = tuple(f"{kind}-{round(h * 100):03d}" for h in FOUNDATION_HEIGHTS for kind in FOUNDATION_KINDS)
STEP_PARTS = tuple(f"steps-{n}" for n in STEP_TREADS)
SCRIPTED = FOUNDATIONS + STEP_PARTS
PARTS = AUTHORED + SCRIPTED
# The socle: its face stands ``projection`` in front of the wall's outer face (6 cm proud of the plinth), and a
# ``chamfer`` high weathering slope leads it back to the plinth's face at the ground line.
SOCLE = {"projection": 0.08, "chamfer": 0.06, "plinth": 0.02, "back": -0.32}
# Door steps in front of ``wall-door``'s threshold (1.24 m wide, 0.22 m deep, its top at the ground line): each
# tread one stone course high (0.25 m), so ``steps-<n>`` bridges a drop of n x 0.25 m from the threshold.
STEPS = {"rise": 0.25, "going": 0.3, "width": 1.24, "nosing": 0.03, "threshold": 0.22, "under": -0.08}
# One block impostor per composition (#992): the last level of its chain.
IMPOSTORS = ("impostor-house", "impostor-smithy", "impostor-farmhouse")
IMPOSTOR_TEXTURE = 512
# The far levels of the authored modules (#992): ``lod2`` and ``lod3`` are relief cards built here from each module's
# frame and observations, never a remesh, baked onto one shared atlas page (material ``outpost-far``) by one run.
FAR = "far-levels"
FAR_TEXTURE = 1024
FAR_DARK = (0.05, 0.04, 0.035)   # what a bake ray that meets nothing (through an open doorway) leaves
# The wall frame the lod2 cards keep as proud strips (metres): the plinth, head rail and top plate, the half posts at
# each end, the plaster's plane behind the timber face.
TRIMS = {"plinth": (0.0, 0.5), "rail": (2.25, 2.41), "plate": (3.44, 3.6), "post": 0.09, "plaster": -0.04, "back": -0.32}
WALL_TOP = 3.6
ROOFED = ("roof", "roof-half", "roof-verge", "roof-wide", "roof-wide-verge")
ROOFS = ("shingle", "slate")
# The grid the compositions lay out; the authored modules keep it (docs/outpost-kit.md).
MODULE = 2.0
SPAN = 6.0
HALF_SPAN = SPAN / 2
WIDE_SPAN = 7.0         # the farmhouse's span: gable-wide, roof-wide and roof-wide-verge (#685)
# Wall modules that are not one 2 m module wide.
WIDTHS = {"wall-half": MODULE / 2, "wall-hearth": 3.0, "foundation-half": MODULE / 2}
DOOR = {"x0": -0.6, "x1": 0.6, "height": 2.2}
LEAF = {"width": 1.16, "height": 2.18, "thickness": 0.06, "z": -0.12}
TEXTURE = 512
SHARP_ANGLE = math.radians(35)

# name: (sRGB base colour factor, metallic, roughness, texture or None)
MATERIALS = {
    "plaster": ((1, 1, 1), 0.0, 1.0, "plaster"),
    "stone": ((1, 1, 1), 0.0, 1.0, "stone"),
    "timber": ((0.62, 0.56, 0.52), 0.0, 1.0, "wood"),
    "wood": ((1, 1, 1), 0.0, 1.0, "wood"),
    "shingle": ((1, 1, 1), 0.0, 1.0, "shingle"),
    "slate": ((1, 1, 1), 0.0, 1.0, "slate"),
    "iron": ((0.29, 0.28, 0.27), 1.0, 0.5, None),
    "glass": ((0.12, 0.15, 0.17), 0.0, 0.15, None),
    "soot": ((0.03, 0.03, 0.03), 0.0, 0.95, None),
}
# Wear presets the bundle ships as variants; the recipe takes any ``wear`` in [0, 1]. Wear is texture
# only: every variant shares the pristine geometry.
WEAR_PRESETS = {"weathered": 0.5, "worn": 1.0}
WEAR = 0.0              # the wear of the module being built (``build`` sets it)


def use_common(common):
    """Bind kit_common.py's shared helpers (the declared Python input ``common``) into this module."""
    globals().update({name: common[name] for name in common["NAMES"]})


# ---------------------------------------------------------------- textures (numpy, tileable)

def finish_maps(colour, height, strength, ao, rough):
    return np.clip(colour, 0, 1), normal_map(height, strength), np.stack([np.clip(ao, 0, 1), np.clip(rough, 0, 1), np.zeros_like(ao)], -1)


def wood_maps(size):
    """Wood grain along U, 1 m per tile: streaks, growth lines and a few knots."""
    streak = fbm(size, 2, 4, 611, stretch=(1, 12))
    lines = fbm(size, 4, 3, 621, stretch=(1, 40))
    ring = np.abs(np.sin(lines * 40.0))
    height = streak * 0.5 + ring * 0.3 + lines * 0.2
    shade = 0.88 + (streak - 0.5) * 0.45 - ring * 0.12
    base = np.array([0.56, 0.42, 0.29])
    return finish_maps(base * shade[..., None], height, 2.0, 1 - ring * 0.15, 0.76 + ring * 0.1)


def stones(size, rows, seed, widths, gap, horizontal=True):
    """Running-bond units on a 1 m tile: per pixel the joint factor (0 in a joint, 1 inside a unit,
    ``gap`` metres of falloff) and a per-unit value. ``horizontal`` also joints the rows."""
    ys = np.arange(size) / size
    xs = np.arange(size) / size
    state = np.random.RandomState(seed)
    row = np.minimum((ys * rows).astype(int), rows - 1)
    fy = ys * rows - row
    edge = np.zeros((size, size))
    value = np.zeros((size, size))
    for r in range(rows):
        cuts = [0.0]
        while cuts[-1] < 1.0:
            cuts.append(cuts[-1] + widths[0] + state.rand() * (widths[1] - widths[0]))
        cuts = np.array(cuts) / cuts[-1]  # units fill the row exactly, so it tiles
        u = (xs + state.rand()) % 1.0
        k = np.minimum(np.searchsorted(cuts, u, side="right") - 1, len(cuts) - 2)
        dx = np.minimum(u - cuts[k], cuts[k + 1] - u)
        mask = row == r
        dy = np.minimum(fy[mask], 1 - fy[mask]) / rows if horizontal else np.full(mask.sum(), 1.0)
        vals = state.rand(len(cuts))
        edge[mask] = np.minimum(dx[None, :], dy[:, None])
        value[mask] = vals[k][None, :]
    joint = np.clip(edge / gap, 0, 1)
    return joint, value


# The stone's course grid, in metres: courses of COURSE[0] laid in running bond of COURSE[1] long blocks, each
# course offset by half a block from the one below. ``course_stone`` maps every stone face onto it.
COURSE = (0.25, 0.5)


def bond(size, seed, gap, jitter=0.03):
    """Running-bond blocks on a 1 m tile (``COURSE``): per pixel the joint factor (0 in a joint, 1 inside a
    block) and a per-block value. Odd courses start half a block along; each joint wanders by up to ``jitter``
    metres so the blocks are hand-dressed, not machined, yet every course keeps the bond."""
    rows, per_row = round(1 / COURSE[0]), round(1 / COURSE[1])
    xs = ys = np.arange(size) / size
    state = np.random.RandomState(seed)
    row = np.minimum((ys * rows).astype(int), rows - 1)
    fy = ys * rows - row
    edge = np.zeros((size, size))
    value = np.zeros((size, size))
    for r in range(rows):
        start = (r % 2) * COURSE[1] / 2
        cuts = np.array([start + k * COURSE[1] + (state.rand() - 0.5) * 2 * jitter for k in range(per_row)])
        cuts = np.concatenate([cuts - 1, cuts, cuts + 1])
        k = np.searchsorted(cuts, xs, side="right") - 1
        dx = np.minimum(xs - cuts[k], cuts[k + 1] - xs)
        mask = row == r
        dy = np.minimum(fy[mask], 1 - fy[mask]) / rows
        vals = state.rand(per_row)
        edge[mask] = np.minimum(dx[None, :], dy[:, None])
        value[mask] = vals[k % per_row][None, :]
    return np.clip(edge / gap, 0, 1), value


def stone_maps(size):
    """Coursed stone, 1 m per tile: four 0.25 m courses of 0.5 m grey-brown blocks in running bond, in dark
    mortar."""
    joint, value = bond(size, 711, 0.03)
    rough_n = fbm(size, 16, 3, 721)
    bulge = np.sqrt(joint)
    height = bulge * 0.7 + rough_n * 0.3
    tone = np.array([0.56, 0.54, 0.5]) * (0.82 + value[..., None] * 0.3) + np.array([0.04, 0.02, -0.02]) * (value[..., None] - 0.5)
    mortar = np.array([0.36, 0.33, 0.29])
    colour = mortar * (1 - joint[..., None]) + tone * (0.9 + rough_n[..., None] * 0.2) * joint[..., None]
    return finish_maps(colour, height, 5.0, 0.55 + bulge * 0.45, 0.88 + (1 - joint) * 0.08)


def roof_maps(size, seed, base, widths, rows, gap, strength, wear=0.0):
    """Overlapping roof units, 1 m per tile, ``rows`` courses: each unit is thickest at its lower edge.
    With ``wear`` some units are missing: a dark, flat recess where the boards show through."""
    ys = np.arange(size) / size
    joint, value = stones(size, rows, seed, widths, gap, horizontal=False)
    fy = (ys * rows) % 1.0  # 0 at a course's top edge (image rows run down the slope)
    taper = (0.35 + 0.65 * fy)[:, None]
    grain = fbm(size, 4, 3, seed + 7, stretch=(6, 1))
    height = joint * taper + grain * 0.15
    shade = (0.78 + value * 0.32)[..., None] * (0.92 + grain[..., None] * 0.16) * (0.75 + 0.25 * taper[..., None])
    colour = np.array(base) * shade * (0.35 + 0.65 * joint[..., None])
    ao, rough = 0.6 + 0.4 * joint * taper, 0.8 + (1 - joint) * 0.1
    if wear > 0:
        # ``value`` is distinct per unit, so a unit is missing whole. A tile holds only a few dozen units, so
        # a fixed share of them goes, at least one, in a hashed order: more wear only adds missing units. The
        # tile repeats every metre and every roof module alike, so holes stay sparse or they read as a grid.
        rank, count = unit_rank(value)
        missing = (rank < math.ceil(count * MISSING_SHARE * wear)).astype(float)
        colour = colour * (1 - missing[..., None]) + np.array([0.035, 0.03, 0.028]) * missing[..., None]
        height = height * (1 - missing) - 0.3 * missing
        ao, rough = ao * (1 - 0.7 * missing), rough + (0.95 - rough) * missing
    return finish_maps(colour, height, strength, ao, rough)


MISSING_SHARE = 0.07     # of the roof units, missing at full wear
UNIT_IDS = 64            # roof unit ids a wear mask can hold
# Roof textures: seed, base colour, unit widths, courses, joint falloff and normal strength.
ROOF_MAPS = {
    "shingle": (811, (0.5, 0.42, 0.35), (0.11, 0.22), 4, 0.012, 4.0),
    "slate": (911, (0.4, 0.42, 0.46), (0.2, 0.3), 4, 0.01, 3.0),
}


def unit_rank(value):
    """Per pixel the rank of its roof unit in the hashed order units go missing in, and the unit count."""
    units = np.unique(value)
    order = units[np.argsort((units * 9973.0) % 1.0)]
    rank = np.empty(len(units), dtype=int)
    rank[np.searchsorted(units, order)] = np.arange(len(units))
    return rank[np.searchsorted(units, value)], len(units)


def roof_units(size, rows, seed, widths):
    """Per pixel of a roof tile: where it sits in its unit, as ``stones`` lays them out (the same random draws):
    across the unit in [0, 1] (``lu``), the unit's width in metres, down the course in [0, 1] (``fy``, 0 at its top
    edge) and the unit's per-unit value."""
    ys = np.arange(size) / size
    xs = np.arange(size) / size
    state = np.random.RandomState(seed)
    row = np.minimum((ys * rows).astype(int), rows - 1)
    fy = np.broadcast_to((ys * rows - row)[:, None], (size, size))
    lu, width, value = np.zeros((size, size)), np.zeros((size, size)), np.zeros((size, size))
    for r in range(rows):
        cuts = [0.0]
        while cuts[-1] < 1.0:
            cuts.append(cuts[-1] + widths[0] + state.rand() * (widths[1] - widths[0]))
        cuts = np.array(cuts) / cuts[-1]
        u = (xs + state.rand()) % 1.0
        k = np.minimum(np.searchsorted(cuts, u, side="right") - 1, len(cuts) - 2)
        vals = state.rand(len(cuts))
        mask = row == r
        lu[mask] = ((u - cuts[k]) / (cuts[k + 1] - cuts[k]))[None, :]
        width[mask] = (cuts[k + 1] - cuts[k])[None, :]
        value[mask] = vals[k][None, :]
    return lu, width, fy, value


RECESS_STUB, RECESS_HOLE = 0.3, 0.75   # the roof wear mask's A: the broken piece that stays, the hole


def smooth(e0, e1, v):
    t = np.clip((v - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def roof_recess(size, seed, widths, rows):
    """The roof wear mask's A: how far each pixel turns to the dark brown recess (the shadowed underlayment) if its
    unit goes missing, so a shader drops any occurrence of a unit with a broken outline rather than a flat rectangle.
    Each unit has its own shape: often a stub stays at the top, broken off along a ragged, slanting line, now and then
    a sliver along one side, and every visible edge is soft. Up to ``RECESS_STUB`` is the piece that stays (shadowed
    along its break), from ``RECESS_HOLE`` the hole. As the material generator's roof family (src/procedural-materials.ts)."""
    lu, width, fy, value = roof_units(size, rows, seed, widths)
    rank, count = unit_rank(value)
    r = np.random.RandomState(seed + 14).rand(count, 6)[rank]
    nz = fbm(size, 48, 2, seed + 15) * 2 - 1
    low = fbm(size, 12, 2, seed + 16) * 2 - 1
    stub = np.where(r[..., 2] < 0.3, 0.0, 0.12 + 0.4 * r[..., 0])
    brk = np.where(stub > 0, np.clip(stub + (r[..., 1] - 0.5) * 0.5 * (lu - 0.5) + 0.04 * nz, 0, 0.6), 0.0)
    sliver = np.where(r[..., 3] < 0.4, (0.12 + 0.25 * r[..., 4]) * (1 + 0.25 * low), 0.0)
    across = np.where(r[..., 5] < 0.5, lu - sliver, 1 - lu - sliver)
    hole = (fy >= brk) & (across > 0)
    nearest = np.minimum(np.minimum(np.minimum(lu, 1 - lu), across) * width, np.minimum(1 - fy, fy - brk) / rows)
    inner = smooth(0, 0.02 + 0.03 * r[..., 1], nearest + 0.008 * nz)
    piece = RECESS_STUB * (0.4 + 0.6 * (1 - smooth(0, 0.01, np.maximum((brk - fy) / rows, -across * width))))
    return np.where(hole, RECESS_HOLE + (1 - RECESS_HOLE) * inner, piece)


def plaster_fall(size):
    """The field plaster falls away along: a pixel has fallen once it exceeds ``0.8 - 0.2 * wear``."""
    return fbm(size, 3, 4, 1201) * 0.65 + fbm(size, 12, 3, 1211) * 0.35


def daub_maps(size, metres):
    """Wattle and daub, ``metres`` per tile: woven rods under clay. Returns colour, height and roughness."""
    ys = np.arange(size) / size
    xs = np.arange(size) / size
    stake = np.floor(xs * 4 * metres)                            # four stakes per metre
    weave = np.sin((ys[:, None] * 12 * metres + 0.5 * (stake[None, :] % 2)) * 2 * math.pi)
    rods = np.clip(np.abs(weave) * 1.2, 0, 1)
    clay = fbm(size, 8, 4, 1011)
    cover = np.clip((clay - 0.38) * 3, 0, 1)                     # clay still clinging over the rods
    height = rods * (1 - cover) * 0.7 + clay * 0.5
    colour = (np.array([0.27, 0.22, 0.17]) * (0.75 + rods[..., None] * 0.35) * (1 - cover[..., None])
              + np.array([0.45, 0.41, 0.35]) * (0.85 + clay[..., None] * 0.2) * cover[..., None])
    return colour, height, 0.95 + 0 * rods


def plaster_maps(size, wear=0.0):
    """Lime plaster, 2 m per tile: broad blotches, trowel waves and a fine grain. With ``wear`` patches
    have fallen away to a recessed wattle and daub; more wear widens them."""
    broad = fbm(size, 3, 4, 511)
    trowel = fbm(size, 6, 3, 521, stretch=(1, 2))
    fine = fbm(size, 48, 2, 531)
    height = broad * 0.3 + trowel * 0.4 + fine * 0.3
    shade = 0.95 + (broad - 0.5) * 0.22 + (fine - 0.5) * 0.08
    colour = np.array([0.82, 0.77, 0.67]) * shade[..., None]
    ao, rough = 1 - (1 - broad) * 0.1, 0.9 + (fine - 0.5) * 0.1
    if wear > 0:
        field = plaster_fall(size)
        fallen = np.clip((field - (0.8 - 0.2 * wear)) * 14, 0, 1)
        rim = np.clip((field - (0.8 - 0.2 * wear) + 0.03) * 14, 0, 1) - fallen     # a broken plaster edge
        d_colour, d_height, d_rough = daub_maps(size, TILE["plaster"])
        colour = colour * (1 - fallen[..., None]) * (1 - 0.25 * rim[..., None]) + d_colour * 0.85 * fallen[..., None]
        height = height * (1 - fallen) + (d_height * 0.4 - 0.9) * fallen
        ao, rough = ao * (1 - 0.35 * fallen), rough * (1 - fallen) + d_rough * fallen
    return finish_maps(colour, height, 1.5, ao, rough)


def weathered(name, maps, wear):
    """``maps`` aged by ``wear`` in [0, 1]: grime and rain streaks on plaster, greyed and checked
    timber, moss in the stone joints and on the roof. The normal map stays as it is."""
    colour, normal, orm = maps
    if wear <= 0:
        return maps
    size = colour.shape[0]
    grime = fbm(size, 3, 4, 1101)
    streak = fbm(size, 10, 3, 1111, stretch=(12, 1))
    lum = colour.mean(axis=-1, keepdims=True)
    if name == "plaster":
        stain = np.clip((grime - 0.45) * 2.5, 0, 1) * 0.25 + np.clip((streak - 0.5) * 3, 0, 1) * 0.2
        tint = np.array([0.66, 0.6, 0.5]) * lum / 0.75
        colour = (colour * (1 - wear * 0.35) + tint * wear * 0.35) * (1 - wear * stain[..., None])
    elif name == "wood":
        grey = lum * np.array([0.92, 0.93, 0.96]) * 1.1
        colour = (colour * (1 - wear * 0.55) + grey * wear * 0.55) * (1 - wear * 0.18 * grime[..., None])
    else:
        # Moss and lichen settle where the surface is dark (joints, butts) and the noise allows.
        moss_n = fbm(size, 5, 4, 1121)
        dark = np.clip((0.55 - lum[..., 0] / max(lum.max(), 1e-6)) * 2.5, 0, 1)
        moss = np.clip((moss_n - 0.62 + 0.3 * wear) * 4, 0, 1) * (0.35 + 0.65 * dark) * wear
        green = np.array([0.24, 0.3, 0.13]) * (0.75 + 0.5 * moss_n[..., None])
        colour = colour * (1 - wear * 0.12 * grime[..., None])
        colour = colour * (1 - moss[..., None] * 0.85) + green * moss[..., None] * 0.85
        orm = orm.copy()
        orm[..., 1] = np.clip(orm[..., 1] + moss * 0.1, 0, 1)
    return np.clip(colour, 0, 1), normal, orm


def texture_maps(name, wear=0.0):
    if name == "plaster":
        maps = plaster_maps(TEXTURE, wear)
    elif name == "wood":
        maps = wood_maps(TEXTURE)
    elif name == "stone":
        maps = stone_maps(TEXTURE)
    else:
        maps = roof_maps(TEXTURE, *ROOF_MAPS[name], wear)
    return weathered(name, maps, wear)


def wear_mask(name):
    """The wear of texture ``name`` as data for a shader that ages the pristine maps at any ``wear`` in
    [0, 1] (docs/outpost-kit.md#wear-masks), so every wear level shares one material. Linear RGB in [0, 1]:

    - R, plaster: the wear from which the pixel shows the wattle and daub beneath; 1 never. Roofs: the id of
      the pixel's roof unit, ``(k + 0.5) / UNIT_IDS``, so a shader can drop each occurrence of a unit at its
      own random wear. Wood and stone: 1.
    - G, grime: how much full wear darkens the pixel (rain streaks and stains, grime).
    - B, plaster: the wattle and daub beneath, from its dark rods (0) to its pale clay (1). Stone and roofs:
      the wear from which moss settles; 1 never. Wood: 1.
    - A, roofs only (RGBA): the unit's recess (``roof_recess``). The other masks are RGB.
    """
    size = TEXTURE
    reveal, moss = np.ones((size, size)), np.ones((size, size))
    grime = fbm(size, 3, 4, 1101)
    if name == "plaster":
        reveal = np.clip((0.8 - plaster_fall(size)) / 0.2, 1 / 255, 1)
        streak = fbm(size, 10, 3, 1111, stretch=(12, 1))
        grime = np.clip((grime - 0.45) * 2.5, 0, 1) * 0.25 + np.clip((streak - 0.5) * 3, 0, 1) * 0.2
        d_colour = daub_maps(size, TILE["plaster"])[0].mean(axis=-1)
        rods, clay = np.mean([0.27, 0.22, 0.17]) * 0.75, np.mean([0.45, 0.41, 0.35]) * 1.05
        moss = np.clip((d_colour - rods) / (clay - rods), 0, 1)
    elif name == "wood":
        grime = grime * 0.18
    else:
        if name in ROOF_MAPS:
            seed, _, widths, rows, gap, _ = ROOF_MAPS[name]
            # Not a threshold: the tile repeats every metre, so a baked order would repeat its holes in a grid.
            # The unit's id lets a shader decide each occurrence of a unit on its own.
            rank, count = unit_rank(stones(size, rows, seed, widths, gap, horizontal=False)[1])
            if count > UNIT_IDS:
                raise ValueError(f"{name}: {count} roof units do not fit {UNIT_IDS} ids")
            reveal = (rank + 0.5) / UNIT_IDS
            recess = roof_recess(size, seed, widths, rows)
        lum = texture_maps(name)[0].mean(axis=-1)
        dark = np.clip((0.55 - lum / max(lum.max(), 1e-6)) * 2.5, 0, 1)
        # ``weathered``'s moss at full wear, as the wear it starts from: the more, the sooner.
        full = np.clip((fbm(size, 5, 4, 1121) - 0.32) * 4, 0, 1) * (0.35 + 0.65 * dark)
        moss = 1 - full
        grime = grime * 0.12
        if name in ROOF_MAPS:
            return np.clip(np.stack([reveal, grime, moss, recess], -1), 0, 1)
    return np.clip(np.stack([reveal, grime, moss], -1), 0, 1)


def make_mask_image(name, pixels):
    """``make_image`` for a wear mask, which may carry an A channel of data: RGBA, unpremultiplied, Non-Color."""
    if pixels.shape[-1] == 3:
        return make_image(name, pixels, False)
    size = pixels.shape[0]
    image = bpy.data.images.get(name)
    if image is not None:
        bpy.data.images.remove(image)
    image = bpy.data.images.new(name, size, size, alpha=True)
    image.colorspace_settings.name = "Non-Color"
    image.alpha_mode = "CHANNEL_PACKED"
    image.pixels.foreach_set(pixels[::-1].astype(np.float32).ravel())  # Blender rows run bottom-up
    image.file_format = "PNG"
    image.pack()
    return image


WEAR_TEXTURES = ("plaster", "wood", "stone", "shingle", "slate")
WEAR_MASKS = "wear-masks"   # the part that builds them


def build_wear_masks(collection):
    """One 1 m quad per texture, its material ``outpost-wear-<texture>`` carrying the mask as its base colour
    (Non-Color): the bundle's ``outpost.kit.wear-masks`` entry, which ships the masks beside the modules."""
    mesh = bpy.data.meshes.new("outpost.wear-masks")
    obj = bpy.data.objects.new("outpost.wear-masks", mesh)
    collection.objects.link(obj)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    for index, name in enumerate(WEAR_TEXTURES):
        mat = bpy.data.materials.new(f"outpost-wear-{name}")
        mat.use_nodes = True
        nodes, links = mat.node_tree.nodes, mat.node_tree.links
        bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = make_mask_image(f"outpost-wear-{name}", wear_mask(name))
        links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        mesh.materials.append(mat)
        corners = [to_blender((index * 1.5 + x, 0, -y)) for x, y in ((0, 0), (1, 0), (1, 1), (0, 1))]
        face = bm.faces.new([bm.verts.new(c) for c in corners])
        face.material_index = index
        for loop, coord in zip(face.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
            loop[uv].uv = coord
    bm.to_mesh(mesh)
    bm.free()
    return obj


def wear_tag():
    """The suffix of materials and images at the current wear (none when pristine)."""
    return "" if WEAR <= 0 else f"@wear{round(WEAR * 100):03d}"


def material(name):
    existing = bpy.data.materials.get(f"outpost-{name}{wear_tag()}")
    if existing is not None:
        return existing
    colour, metallic, roughness, texture = MATERIALS[name]
    mat = bpy.data.materials.new(f"outpost-{name}{wear_tag()}")
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    linear = tuple(srgb_to_linear(c) for c in colour) + (1,)
    bsdf.inputs["Base Color"].default_value = linear
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    mat.use_backface_culling = True
    if texture is None:
        return mat
    images = []
    for kind, data in zip(("color", "normal", "orm"), texture_maps(texture, WEAR)):
        image_name = f"outpost-{texture}-{kind}{wear_tag()}"
        image = bpy.data.images.get(image_name) or make_image(image_name, data, kind == "color")
        images.append(image)
    tex = []
    for image in images:
        node = nodes.new("ShaderNodeTexImage")
        node.image = image
        tex.append(node)
    if colour != (1, 1, 1):
        mix = nodes.new("ShaderNodeMix")
        mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
        mix.inputs["Factor"].default_value = 1.0
        links.new(tex[0].outputs["Color"], mix.inputs[6])
        mix.inputs[7].default_value = linear
        links.new(mix.outputs[2], bsdf.inputs["Base Color"])
    else:
        links.new(tex[0].outputs["Color"], bsdf.inputs["Base Color"])
    nmap = nodes.new("ShaderNodeNormalMap")
    links.new(tex[1].outputs["Color"], nmap.inputs["Color"])
    links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    sep = nodes.new("ShaderNodeSeparateColor")
    links.new(tex[2].outputs["Color"], sep.inputs["Color"])
    links.new(sep.outputs[1], bsdf.inputs["Roughness"])
    links.new(sep.outputs[2], bsdf.inputs["Metallic"])
    return mat


# ---------------------------------------------------------------- geometry

# Metres per texture tile.
TILE = {"plaster": 2.0, "stone": 1.0, "timber": 1.0, "wood": 1.0, "shingle": 1.0, "slate": 1.0}


class Builder:
    """One mesh in glTF axes; per face a material and UVs (planar, with an optional grain direction)."""

    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new("UVMap")
        self.materials = []

    def slot(self, name):
        if name not in self.materials:
            self.materials.append(name)
        return self.materials.index(name)

    def faces(self, verts, polys, mat, key="", grain=None, uvs=None):
        """Faces over ``verts``. UVs are planar per face: U along ``grain`` (a glTF direction) when it
        lies in the face, otherwise along the face's dominant box axes; ``uvs`` overrides per vertex."""
        bverts = [self.bm.verts.new(to_blender(p)) for p in verts]
        made = [self.bm.faces.new([bverts[i] for i in q]) for q in polys]
        scale = 1.0 / TILE.get(mat, 1.0)
        offset = (rnd(key, "u"), rnd(key, "v"))
        for f, q in zip(made, polys):
            f.normal_update()
            f.material_index = self.slot(mat)
            n = Vector((f.normal.x, f.normal.z, -f.normal.y))  # glTF axes
            if uvs is not None:
                for loop, i in zip(f.loops, q):
                    loop[self.uv].uv = uvs[i]
                continue
            g = Vector(grain).normalized() if grain is not None else None
            if g is None or abs(g.dot(n)) > 0.7:
                axis = max(range(3), key=lambda i: abs(n[i]))
                u_axis, v_axis = [(2, 1), (0, 2), (0, 1)][axis]
                u_dir, v_dir = Vector([1 if i == u_axis else 0 for i in range(3)]), Vector([1 if i == v_axis else 0 for i in range(3)])
            else:
                u_dir = (g - n * g.dot(n)).normalized()
                v_dir = n.cross(u_dir)
            for loop, i in zip(f.loops, q):
                p = Vector(verts[i])
                loop[self.uv].uv = (p.dot(u_dir) * scale + offset[0], p.dot(v_dir) * scale + offset[1])
        return made

    def block(self, lo, hi, mat, chamfer=0.015, key="", grain=None):
        """A box with every edge chamfered; ``grain`` defaults to its longest axis."""
        h = [(hi[i] - lo[i]) / 2 for i in range(3)]
        c0 = [(hi[i] + lo[i]) / 2 for i in range(3)]
        if grain is None:
            longest = max(range(3), key=lambda i: h[i])
            grain = [1 if i == longest else 0 for i in range(3)]
        c = min(chamfer, min(h) * 0.45)
        verts, index = [], {}
        for corner in range(8):
            s = [1 if corner & (1 << i) else -1 for i in range(3)]
            for face_axis in range(3):
                index[(corner, face_axis)] = len(verts)
                verts.append([c0[i] + s[i] * (h[i] if i == face_axis else h[i] - c) for i in range(3)])
        polys = []
        for axis in range(3):
            for sign in (-1, 1):
                cs = [k for k in range(8) if (1 if k & (1 << axis) else -1) == sign]
                a, b = [i for i in range(3) if i != axis]
                ring = sorted(cs, key=lambda k: math.atan2(1 if k & (1 << b) else -1, 1 if k & (1 << a) else -1))
                polys.append([index[(k, axis)] for k in ring])
        for a in range(3):
            for b in range(a + 1, 3):
                free = 3 - a - b
                for sa in (-1, 1):
                    for sb in (-1, 1):
                        cs = [k for k in range(8) if (1 if k & (1 << a) else -1) == sa and (1 if k & (1 << b) else -1) == sb]
                        lo_k, hi_k = sorted(cs, key=lambda k: k & (1 << free))
                        polys.append([index[(lo_k, a)], index[(hi_k, a)], index[(hi_k, b)], index[(lo_k, b)]])
        for corner in range(8):
            polys.append([index[(corner, 0)], index[(corner, 1)], index[(corner, 2)]])
        made = self.faces(verts, polys, mat, key, grain)
        bmesh.ops.recalc_face_normals(self.bm, faces=made)
        return made

    def box(self, lo, hi, mat, key="", grain=None, skip_back=False):
        """A plain box (12 triangles) for small trim that needs no chamfer."""
        outline = [(lo[0], lo[1]), (hi[0], lo[1]), (hi[0], hi[1]), (lo[0], hi[1])]
        if grain is None:
            grain = (1, 0, 0) if hi[0] - lo[0] >= hi[1] - lo[1] else (0, 1, 0)
        made = self.prism(outline, lo[2], hi[2], mat, key, grain)
        if skip_back:  # the face against the wall is never seen
            bmesh.ops.delete(self.bm, geom=[f for f in made if f.normal.y > 0.99], context="FACES_ONLY")
        return made

    def prism(self, outline, z0, z1, mat, key="", grain=None):
        """Extrude a counter-clockwise (x, y) outline from z0 (back) to z1 (front)."""
        n = len(outline)
        verts = [(x, y, z0) for x, y in outline] + [(x, y, z1) for x, y in outline]
        polys = [list(range(n - 1, -1, -1)), list(range(n, 2 * n))]
        polys += [[i, (i + 1) % n, n + (i + 1) % n, n + i] for i in range(n)]
        made = self.faces(verts, polys, mat, key, grain)
        bmesh.ops.recalc_face_normals(self.bm, faces=made)
        return made

    def beam(self, a, b, width, z0, z1, mat="timber", key=""):
        """A straight timber from (x, y) ``a`` to ``b`` in the wall plane, ``width`` across."""
        d = Vector((b[0] - a[0], b[1] - a[1]))
        n = Vector((-d.y, d.x)).normalized() * (width / 2)
        outline = [(a[0] - n.x, a[1] - n.y), (b[0] - n.x, b[1] - n.y), (b[0] + n.x, b[1] + n.y), (a[0] + n.x, a[1] + n.y)]
        if (outline[1][0] - outline[0][0]) * (outline[2][1] - outline[0][1]) - (outline[1][1] - outline[0][1]) * (outline[2][0] - outline[0][0]) < 0:
            outline.reverse()
        return self.prism(outline, z0, z1, mat, key, grain=(d.x, d.y, 0))

    def quad(self, points, mat, key="", grain=None):
        return self.faces(points, [[0, 1, 2, 3]], mat, key, grain)

    def transform(self, faces, matrix):
        for v in {v for f in faces for v in f.verts}:
            g = matrix @ Vector((v.co.x, v.co.z, -v.co.y))
            v.co = to_blender(g)

    def finish(self, collection, parent=None):
        bm = self.bm
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4], quad_method="BEAUTY", ngon_method="BEAUTY")
        mesh = bpy.data.meshes.new(f"{self.name}-geometry")
        bm.to_mesh(mesh)
        bm.free()
        for name in self.materials:
            mesh.materials.append(material(name))
        mesh.set_sharp_from_angle(angle=SHARP_ANGLE)
        obj = bpy.data.objects.new(self.name, mesh)
        collection.objects.link(obj)
        obj.parent = parent
        return obj


def build_plank_floor(builder, half_width, half_depth):
    """The Marshal house's 0.2 m boards and dark joints, in the glTF frame."""
    z, index = -half_depth, 0
    while z < half_depth - 1e-9:
        z1 = min(z + 0.2, half_depth)
        builder.box((-half_width, 0.0, z + 0.004), (half_width, 0.02, z1 - 0.004), "wood", f"floor/board{index}", grain=(1, 0, 0))
        z, index = z1, index + 1
    builder.box((-half_width, -0.01, -half_depth), (half_width, 0.016, half_depth), "soot", "floor/joints")


def r6(v):
    return [round(c, 6) for c in v]


# ---------------------------------------------------------------- authored geometry

GEOMETRY = {"path": None}
PLACEHOLDER = re.compile(r"^outpost-([a-z]+)")


def use_geometry(path):
    """Bind the kit's authored geometry, ``assets/authored/outpost-kit.blend`` (the declared input ``kit``)."""
    GEOMETRY["path"] = str(path)


def dress(objects, roof="shingle"):
    """Give ``objects``' placeholder materials (``outpost-<material>``) the kit's textured materials at the
    current ``WEAR``; a roof module's shingle becomes ``roof``."""
    for obj in objects:
        if obj.type != "MESH":
            continue
        materials = obj.data.materials
        for i, placeholder in enumerate(materials):
            match = PLACEHOLDER.match(placeholder.name) if placeholder else None
            if match is None or match.group(1) not in MATERIALS:
                raise ValueError(f"{obj.name}: material {placeholder and placeholder.name} is not an outpost-<material> placeholder")
            name = roof if match.group(1) == "shingle" else match.group(1)
            materials[i] = material(name)
            if placeholder.users == 0:
                bpy.data.materials.remove(placeholder)


# Where a module's left end sits on the 1 m stone tile: 2 m modules are centred on whole metres, the 1 m
# ``wall-half`` on half metres, so measuring U from each module's left end keeps the bond continuous across
# every seam, and the building's corners, which are on whole metres, fall at QUOIN.
COURSE_ORIGIN = {"wall": 1.0, "wall-window": 1.0, "wall-door": 1.0, "wall-half": 0.5, "wall-hearth": 1.5,
                 # The footings lie on the same bond: a socle under its wall, the steps centred on the doorway.
                 "foundation": 1.0, "foundation-half": 0.5, "steps": 1.0}


def course_origin(part):
    """``COURSE_ORIGIN`` of ``part``; a footing's height or tread count (``foundation-150``, ``steps-2``) is dropped."""
    return COURSE_ORIGIN.get(re.sub(r"-\d+$", "", part), 0.0)
# Where an outside corner falls along a course: a quarter block into a stone, so the corner stone shows a
# quarter on one face and three quarters round the other, and the next course, offset half a block, the
# other way round. The corners alternate like quoins.
QUOIN = COURSE[1] / 4


def roof_tiles(objects):
    """Number the roof's 1 m texture tiles down the slope. The authored roof maps each course to one row of the
    texture, so V cycles through 0-1 every four courses; it now runs on across them (V + k for the k-th tile from
    the ridge), which samples the same texels (the textures repeat) but gives each tile of the roof its own
    ``floor(uv)``. A shader that drops roof units per tile (docs/outpost-kit.md#wear-masks) then keys every
    occurrence on its own instead of repeating its holes every four courses. Faces off the slope (the butts) take
    the tile of the nearest slope face."""
    for obj in objects:
        if obj.type != "MESH" or not obj.data.uv_layers:
            continue
        mesh = obj.data
        roofs = {i for i, m in enumerate(mesh.materials) if m and m.name.split("@")[0] in ("outpost-shingle", "outpost-slate")}
        faces = [f for f in mesh.polygons if f.material_index in roofs]
        if not faces:
            continue
        uv = mesh.uv_layers.active.data
        down_v = {f.index: sum(1 - uv[i].uv[1] for i in f.loop_indices) / f.loop_total for f in faces}   # glTF V, down the slope
        slopes, butts = {}, []
        for f in faces:
            n = f.normal
            if abs(n.z) < 0.3:
                butts.append(f)
                continue
            downhill = -(Vector((0, 0, 1)) - n * n.z).normalized()
            # One side of the roof per horizontal direction, whatever its pitch (an eave course may be flatter).
            side = ("x", downhill.x > 0) if abs(downhill.x) > abs(downhill.y) else ("y", downhill.y > 0)
            slopes.setdefault(side, []).append(f)
        tile = {}
        for side, group in slopes.items():
            downhill = sum(((-(Vector((0, 0, 1)) - f.normal * f.normal.z).normalized()) * f.area for f in group), Vector()).normalized()
            # Down the slope, metres and V both grow by 1 per tile, so their difference steps by 1 at each tile.
            offset = {f.index: f.center.dot(downhill) - down_v[f.index] for f in group}
            top = offset[min(group, key=lambda f: f.center.dot(downhill)).index]
            for f in group:
                tile[f.index] = round(offset[f.index] - top)
        on_slope = [f for group in slopes.values() for f in group]
        for f in butts:
            tile[f.index] = tile[min(on_slope, key=lambda g: (g.center - f.center).length).index] if on_slope else 0
        for f in faces:
            for i in f.loop_indices:
                uv[i].uv[1] -= tile[f.index]


def stone_islands(mesh, stone):
    """The connected pieces of ``mesh`` made of the ``stone`` material indices, as lists of polygon indices."""
    by_vertex = {}
    polys = [p for p in mesh.polygons if p.material_index in stone]
    for p in polys:
        for v in p.vertices:
            by_vertex.setdefault(v, []).append(p.index)
    seen, islands = set(), []
    for p in polys:
        if p.index in seen:
            continue
        stack, island = [p.index], []
        seen.add(p.index)
        while stack:
            i = stack.pop()
            island.append(i)
            for v in mesh.polygons[i].vertices:
                for j in by_vertex[v]:
                    if j not in seen:
                        seen.add(j)
                        stack.append(j)
        islands.append(sorted(island))
    return islands


def course_stone(objects, part):
    """Lay every stone face on the kit's course grid (``COURSE``, ``bond``) in world-space metres, so the
    plinth's and the chimney's courses meet across faces, corners and modules at one scale and the corners
    alternate like quoins.

    V is the height above the ground, so every course of every module is level with its neighbours. U runs
    round each stone piece as one strip: along X on its front face, then on round both ends, so the bond turns
    the corners. Plinths start U from the module's left end plus ``QUOIN`` (``COURSE_ORIGIN``), the corner
    block from its origin, the building's corner, plus ``QUOIN``; each chimney piece starts ``QUOIN`` before its
    own left front corner. Tops and soffits take X and Z. A piece that stands inside, behind the wall's inner
    face (``wall-hearth``'s fireplace), is laid as seen from the room, turned half round, and like a chimney
    piece starts ``QUOIN`` before its own left front corner."""
    root = next(o for o in objects if o.parent is None)
    to_root = root.matrix_world.inverted()
    scale = 1.0 / TILE["stone"]
    for obj in objects:
        if obj.type != "MESH":
            continue
        stone = {i for i, m in enumerate(obj.data.materials) if m and m.name.startswith("outpost-stone")}
        if not stone:
            continue
        local = to_root @ obj.matrix_world
        normals = local.to_3x3().inverted().transposed()
        mesh = obj.data
        uv = mesh.uv_layers.active.data
        gltf = lambda i: (lambda c: (c.x, c.z, -c.y))(local @ mesh.vertices[i].co)  # glTF axes
        for island in stone_islands(mesh, stone):
            inside = max(gltf(v)[2] for i in island for v in mesh.polygons[i].vertices) <= -0.3
            turn = -1 if inside else 1
            point = lambda i: (lambda p: (turn * p[0], p[1], turn * p[2]))(gltf(i))
            pts = [point(v) for i in island for v in mesh.polygons[i].vertices]
            x0, x1, front = min(p[0] for p in pts), max(p[0] for p in pts), max(p[2] for p in pts)
            if part == "chimney" or inside:
                fx = QUOIN - x0
            else:
                fx = course_origin(part) + QUOIN
            for i in island:
                poly = mesh.polygons[i]
                nb = normals @ poly.normal
                n = (turn * nb.x, nb.z, -turn * nb.y)
                axis = max(range(3), key=lambda k: abs(n[k]))
                for li in poly.loop_indices:
                    x, y, z = point(mesh.loops[li].vertex_index)
                    if axis == 1:
                        u, v = x + fx, z
                    elif axis == 0 and n[0] > 0:
                        u, v = x1 + fx + (front - z), y
                    elif axis == 0:
                        u, v = x0 + fx - (front - z), y
                    else:
                        u, v = x + fx, y
                    uv[li].uv = (u * scale, v * scale)


def return_plaster(mesh, half_width):
    """Stop the lining behind the perpendicular panel and close it against the back of the end post."""
    plaster = next(i for i, mat in enumerate(mesh.materials) if mat.name.startswith("outpost-plaster"))
    # Blender +Y is the depth into the wall. The post is 90 mm wide and
    # reaches 120 mm back, hiding the return on both straight runs and corners.
    inset = -TRIMS["plaster"] + .004
    bm = bmesh.new()
    try:
        bm.from_mesh(mesh)
        uv = bm.loops.layers.uv.active
        for sign in (-1, 1):
            end = {v for f in bm.faces if f.material_index == plaster for v in f.verts
                   if abs(v.co.x - sign * half_width) < 1e-5}
            back = max(v.co.y for v in end)
            for v in end:
                v.co.x = sign * (half_width - inset)
            # Window and door panels have a separate inner skin. Only the
            # room-facing boundary needs a return, across the full thickness.
            edge = [v for v in end if abs(v.co.y - back) < 1e-5]
            low, high = min(v.co.z for v in edge), max(v.co.z for v in edge)
            x = sign * (half_width - inset)
            corners = [(x, y, z) for y, z in ((.09, low), (back, low), (back, high), (.09, high))]
            face = bm.faces.new([bm.verts.new(p) for p in corners[::sign]])
            face.material_index = plaster
            for loop in face.loops:
                loop[uv].uv = (loop.vert.co.y / TILE["plaster"], loop.vert.co.z / TILE["plaster"])
        bm.to_mesh(mesh)
    finally:
        bm.free()


def load_module(part, collection):
    """Append module ``part`` from the authored geometry into ``collection``, undressed; its root and the
    observations stored on the root."""
    if GEOMETRY["path"] is None:
        raise RuntimeError("bind the authored geometry with use_geometry(path) first")
    name = f"outpost.{part}"
    with bpy.data.libraries.load(GEOMETRY["path"], link=False) as (source, target):
        if name not in source.collections:
            raise ValueError(f"{GEOMETRY['path']} has no collection {name}")
        target.collections = [name]
    loaded = target.collections[0]
    objects = list(loaded.all_objects)
    for obj in objects:
        collection.objects.link(obj)
    bpy.data.collections.remove(loaded)
    roots = [o for o in objects if o.parent is None]
    if len(roots) != 1 or roots[0].type != "EMPTY" or "outpost" not in roots[0]:
        raise ValueError(f"{name} must hold one root empty with the 'outpost' observations")
    # Placeholders are renamed so ``material`` never mistakes one for a dressed material.
    for obj in objects:
        if obj.type == "MESH":
            if part == "wall" or part.startswith("wall-"):
                return_plaster(obj.data, WIDTHS.get(part, MODULE) / 2)
            for placeholder in obj.data.materials:
                if placeholder and not placeholder.name.endswith(".authored"):
                    match = PLACEHOLDER.match(placeholder.name)
                    placeholder.name = f"outpost-{match.group(1) if match else placeholder.name}.authored"
    return roots[0], json.loads(roots[0]["outpost"])


# ---------------------------------------------------------------- compositions

def yaw_point(p, degrees):
    a = math.radians(degrees)
    c, s = math.cos(a), math.sin(a)
    return (p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c)


def layout(modules, length):
    """Centres of ``modules`` (2 m wide, or as ``WIDTHS`` gives) laid end to end over ``length``, from -length/2."""
    widths = [WIDTHS.get(m, MODULE) for m in modules]
    if abs(sum(widths) - length) > 1e-9:
        raise ValueError(f"modules {modules} do not fill {length} m")
    x, out = -length / 2, []
    for m, w in zip(modules, widths):
        out.append((m, x + w / 2))
        x += w
    return out


def composition(length, front, back_side, left, right, door_side, chimney_side, roof, building_yaw, wide=False,
                hang_door=True, inside=()):
    """A ridge-frame building (ridge along X, ``length`` long, 6 m span along Z, or with ``wide`` 7 m and the
    ``-wide`` gable and roof) turned by ``building_yaw``. The eave walls are ``front`` (+Z) and ``back_side``
    (-Z), the gable walls ``right`` (+X) and ``left`` (-X). With ``hang_door`` False the doorway stays open;
    ``inside`` adds ``(part, translation, yaw)`` items such as a partition."""
    span = WIDE_SPAN if wide else SPAN
    half_span = span / 2
    suffix = "-wide" if wide else ""
    items = []
    def add(key, t, yaw, variant="default"):
        items.append({"key": f"outpost.kit.{key}", "variant": variant, "translation": t, "yawDegrees": yaw})
    sides = [("front", front, (0, 0, half_span), 0, length), ("back", back_side, (0, 0, -half_span), 180, length),
             ("right", right, (length / 2, 0, 0), 90, span), ("left", left, (-length / 2, 0, 0), -90, span)]
    door = None
    for name, modules, origin, yaw, run in sides:
        for module, u in layout(modules, run):
            t = yaw_point((u, 0, 0), yaw)
            t = (t[0] + origin[0], 0, t[2] + origin[2])
            add(module, t, yaw)
            if module == "wall-door" and name == door_side and hang_door:
                hinge = yaw_point((DOOR["x0"] + (DOOR["x1"] - DOOR["x0"] - LEAF["width"]) / 2, 0.01, LEAF["z"]), yaw)
                door = ((t[0] + hinge[0], hinge[1], t[2] + hinge[2]), yaw)
        if name in ("right", "left"):
            add(f"gable{suffix}", origin, yaw)
        if name == chimney_side:
            add("chimney", origin, yaw)
    if door:
        add("door", door[0], door[1])
    for part, t, yaw in inside:
        add(part, t, yaw)
    for x, z, yaw in [(length / 2, half_span, 0), (-length / 2, half_span, -90), (-length / 2, -half_span, 180), (length / 2, -half_span, 90)]:
        add("corner", (x, 0, z), yaw)
    variant = "default" if roof == "shingle" else roof  # the bundle variant of that roofing
    if wide and length % MODULE:
        raise ValueError("the wide roof has no half section: a wide building is whole 2 m modules long")
    roof_modules = [f"roof{suffix}"] * int(length // MODULE) + (["roof-half"] if length % MODULE else [])
    x = -length / 2
    for m in roof_modules:
        w = MODULE / 2 if m == "roof-half" else MODULE
        add(m, (x + w / 2, 0, 0), 0, variant)
        x += w
    add(f"roof{suffix}-verge", (length / 2, 0, 0), 0, variant)
    add(f"roof{suffix}-verge", (-length / 2, 0, 0), 180, variant)
    for item in items:
        t = yaw_point(item["translation"], building_yaw)
        item["translation"] = r6([t[0], t[1], t[2]])
        item["yawDegrees"] = round(((item["yawDegrees"] + building_yaw + 180) % 360) - 180, 6)
    return items


# Each composition's ridge frame: its length along the ridge, its span and the building's yaw.
FRAMES = {"house": (8.0, SPAN, 0), "smithy": (7.0, SPAN, -90), "farmhouse": (8.0, WIDE_SPAN, 0)}


def footings(name, items):
    """Where a composition's footings go (#992), in its frame: a socle under every footprint edge, laid from
    one corner in 2 m modules and a 1 m half where the edge is odd (every joint then falls on the plinth's
    bond), one at each corner, one round the chimney's foot, and the steps at the doorway. The consumer picks each socle's height
    (``<module>-<cm>``) and the steps' treads (``steps-<n>``) from the ground."""
    length, span, building_yaw = FRAMES[name]
    out = []
    for origin, yaw, run in [((0, 0, span / 2), 0, length), ((0, 0, -span / 2), 180, length),
                             ((length / 2, 0, 0), 90, span), ((-length / 2, 0, 0), -90, span)]:
        modules = ["foundation"] * int(run // MODULE) + (["foundation-half"] if run % MODULE else [])
        for module, u in layout(modules, run):
            t = yaw_point((u, 0, 0), yaw)
            out.append({"module": module, "translation": (t[0] + origin[0], 0, t[2] + origin[2]), "yawDegrees": yaw})
    for x, z, yaw in [(length / 2, span / 2, 0), (-length / 2, span / 2, -90), (-length / 2, -span / 2, 180), (length / 2, -span / 2, 90)]:
        out.append({"module": "foundation-corner", "translation": (x, 0, z), "yawDegrees": yaw})
    for item in out:
        t = yaw_point(item["translation"], building_yaw)
        item["translation"] = r6([t[0], t[1], t[2]])
        item["yawDegrees"] = round(((item["yawDegrees"] + building_yaw + 180) % 360) - 180, 6)
    out += [{"module": "foundation-chimney", "translation": item["translation"], "yawDegrees": item["yawDegrees"]}
            for item in items if item["key"] == "outpost.kit.chimney"]
    door = next(item for item in items if item["key"] == "outpost.kit.wall-door")
    return out, [{"translation": door["translation"], "yawDegrees": door["yawDegrees"]}]


def compositions():
    """Working placements for mmorpg's Outpost house (8 x 6 m, colliders 103-106), smithy (6 x 7 m,
    collider 102) and farmhouse (8 x 7 m), in a footprint-base-centre frame whose +Z side has the door."""
    house = composition(8.0, ["wall-window", "wall-half", "wall-door", "wall-half", "wall-window"],
                        ["wall", "wall-window", "wall-window", "wall"], ["wall", "wall-window", "wall"],
                        ["wall", "wall", "wall"], "front", "right", "shingle", 0)
    # The smithy's ridge runs along its 7 m depth; its door is in the front gable wall.
    smithy = composition(7.0, ["wall-half", "wall-window", "wall", "wall-window"], ["wall-window", "wall", "wall-window", "wall-half"],
                         ["wall", "wall", "wall"], ["wall", "wall-door", "wall"], "right", "left", "slate", -90)
    # The farmhouse (#685): 8 x 7 m, its ridge along the 8 m width over the 7 m span. The front doorway stays
    # open. The hall (x -4..1) has the hearth on the -X gable, under the chimney; through the partition's
    # doorway at the back lies the chamber (x 1..4). The partition stands on the eave walls' module joints.
    farmhouse = composition(8.0, ["wall-window", "wall-half", "wall-door", "wall-window", "wall-half"],
                            ["wall-half", "wall-window", "wall", "wall-window", "wall-half"], ["wall", "wall-hearth", "wall"],
                            ["wall", "wall-half", "wall-window", "wall"], "front", "left", "shingle", 0, wide=True,
                            hang_door=False, inside=[("partition-door", (1.0, 0, 0), 90)])
    out = {"house": {"footprint": {"width": 8.0, "depth": 6.0}, "items": house},
           "smithy": {"footprint": {"width": 6.0, "depth": 7.0}, "items": smithy},
           "farmhouse": {"footprint": {"width": 8.0, "depth": WIDE_SPAN}, "items": farmhouse}}
    for name, composed in out.items():
        composed["foundations"], composed["steps"] = footings(name, composed["items"])
    return out


# ---------------------------------------------------------------- footings (#992)

def footing(part, collection):
    """Build a scripted footing under a root empty ``outpost.<part>``; the root and its observations. Every
    face is the kit's coursed stone, laid on the plinth's bond by ``course_stone``.

    - ``foundation-<cm>`` (2 m) and ``foundation-half-<cm>`` (1 m) stand under a wall module, in its frame:
      a socle from the ground line down to -<cm> / 100 m. Its face stands ``SOCLE["projection"]`` in front of
      the wall's outer face and leans back to the plinth's face in a weathering chamfer at the top, so the
      floor line reads as one shadow round the building. Like the walls it has no end caps, and nothing
      faces the room: the ground or a floor covers its top and its back.
    - ``foundation-corner-<cm>`` fills the outer corner in front of the two socles (the ``corner`` frame).
    - ``steps-<n>`` stand in front of ``wall-door``'s threshold, in its frame: n treads one course (0.25 m)
      high, the first level with the threshold, each with a chamfered nosing, the stone carried back under
      the threshold to the wall."""
    root = bpy.data.objects.new(f"outpost.{part}", None)
    collection.objects.link(root)
    b = Builder(f"outpost.{part}.mesh")
    kind, number = part.rsplit("-", 1)
    p, c, face, back = SOCLE["projection"], SOCLE["chamfer"], SOCLE["plinth"], SOCLE["back"]
    if kind in ("foundation", "foundation-half"):
        h, w = int(number) / 100, MODULE if kind == "foundation" else MODULE / 2
        b.quad([(-w / 2, -h, p), (w / 2, -h, p), (w / 2, -c, p), (-w / 2, -c, p)], "stone")
        b.quad([(-w / 2, -c, p), (w / 2, -c, p), (w / 2, 0, face), (-w / 2, 0, face)], "stone")
        info = {"module": {"width": w, "height": h, "depth": round(p - back, 6)},
                "footing": {"kind": kind, "height": h, "projection": p, "chamfer": c},
                "collisionProxies": [proxy("foundation", "solid", (-w / 2, -h, back), (w / 2, 0, p))]}
    elif kind == "foundation-corner":
        h = int(number) / 100
        b.quad([(0, -h, p), (p, -h, p), (p, -c, p), (0, -c, p)], "stone")
        b.quad([(p, -h, p), (p, -h, 0), (p, -c, 0), (p, -c, p)], "stone")
        b.quad([(0, -c, p), (p, -c, p), (face, 0, face), (0, 0, face)], "stone")
        b.quad([(p, -c, p), (p, -c, 0), (face, 0, 0), (face, 0, face)], "stone")
        info = {"footing": {"kind": kind, "height": h, "projection": p, "chamfer": c},
                "collisionProxies": [proxy("foundation-corner", "solid", (back, -h, back), (p, 0, p))]}
    elif kind == "foundation-chimney":
        # Round the chimney's foot, open against the gable's socle: each side a face and a chamfer back to the foot.
        h, (fx, fz), e = int(number) / 100, CHIMNEY_FOOT, p - face
        foot = [(-fx, 0.0), (-fx, fz), (fx, fz), (fx, 0.0)]
        out = [(-fx - e, 0.0), (-fx - e, fz + e), (fx + e, fz + e), (fx + e, 0.0)]
        for i, normal in enumerate(((-1, 0, 0), (0, 0, 1), (1, 0, 0))):
            (ax, az), (bx, bz), (fax, faz), (fbx, fbz) = out[i], out[i + 1], foot[i], foot[i + 1]
            b.quad(oriented([(ax, -h, az), (bx, -h, bz), (bx, -c, bz), (ax, -c, az)], normal), "stone")
            b.quad(oriented([(ax, -c, az), (bx, -c, bz), (fbx, 0.0, fbz), (fax, 0.0, faz)], (normal[0], 1, normal[2])), "stone")
        info = {"footing": {"kind": kind, "height": h, "projection": p, "chamfer": c},
                "collisionProxies": [proxy("foundation-chimney", "solid", (-fx - e, -h, 0.0), (fx + e, 0, fz + e))]}
    else:
        n = int(number)
        r, g, k, w = STEPS["rise"], STEPS["going"], STEPS["nosing"], STEPS["width"]
        z0, under = STEPS["threshold"], STEPS["under"]
        # The side profile (z, y), clockwise: under the threshold, up behind its front face, then each tread
        # and its nosing and riser, down to the ground and back along it to the wall.
        outline = [(face, under), (z0 - 0.005, under), (z0 - 0.005, 0.0)]
        for t in range(1, n + 1):
            top, front = -(t - 1) * r, z0 + t * g
            outline += [(front - k, top), (front, top - k), (front, -t * r)]
        outline.append((face, -n * r))
        left = [(-w / 2, y, z) for z, y in outline]
        right = [(w / 2, y, z) for z, y in outline]
        b.faces(right, [list(range(len(right)))], "stone")
        b.faces(left, [list(range(len(left) - 1, -1, -1))], "stone")
        # Treads, nosings and risers; the faces under and behind the threshold, the ground and the wall are never seen.
        for i in range(2, 2 + 3 * n):
            b.quad([left[i], left[i + 1], right[i + 1], right[i]], "stone")
        proxies = [proxy("under-threshold", "solid", (-w / 2, -n * r, face), (w / 2, under, z0))]
        proxies += [proxy(f"tread-{t}", "solid", (-w / 2, -n * r, z0 + (t - 1) * g), (w / 2, -(t - 1) * r, z0 + t * g)) for t in range(1, n + 1)]
        info = {"steps": {"treads": n, "rise": r, "going": g, "width": w, "drop": round(n * r, 6), "front": round(z0 + n * g, 6)},
                "collisionProxies": proxies}
    b.finish(collection, root)
    return root, info


# ---------------------------------------------------------------- block impostors (#992)

def oriented(points, outward):
    """``points`` (glTF) wound so the face's normal points along ``outward``."""
    a, b, c = (Vector(p) for p in points[:3])
    return list(points) if (b - a).cross(c - a).dot(Vector(outward)) >= 0 else list(reversed(points))


def impostor_shape(name, placed):
    """The block impostor's faces of composition ``name`` (glTF, composition frame) from its placed modules
    ``placed`` ({part: [mesh objects]}): the walls, a gable triangle under each verge, the roof's two slopes
    with their fascias and soffits, and the chimney as a tapered box. Returns (baked faces, roof faces with
    their (u, v) in metres: U along the ridge, V down the slope)."""
    length, span, yaw = FRAMES[name]
    hx, hz = length / 2, span / 2
    to_frame = lambda p: yaw_point(p, -yaw)
    world = lambda objs: [(lambda q: (q.x, q.z, -q.y))(o.matrix_world @ v.co) for o in objs for v in o.data.vertices]
    roofs = [to_frame(p) for part, objs in placed.items() if part in ROOFED for p in world(objs)]
    ridge = max(p[1] for p in roofs)
    eave = max(abs(p[2]) for p in roofs)
    verge = max(abs(p[0]) for p in roofs)
    eave_top = max(p[1] for p in roofs if abs(p[2]) > eave - 0.05)
    eave_bottom = min(p[1] for p in roofs)
    top = 3.6
    to_world = lambda p: tuple(round(c, 6) for c in yaw_point(p, yaw))
    out = lambda d: tuple(yaw_point(d, yaw))
    baked, roof = [], []
    for sign in (1, -1):
        baked.append(oriented([to_world((-hx, 0, sign * hz)), to_world((hx, 0, sign * hz)), to_world((hx, top, sign * hz)), to_world((-hx, top, sign * hz))], out((0, 0, sign))))
        baked.append(oriented([to_world((sign * hx, 0, -hz)), to_world((sign * hx, 0, hz)), to_world((sign * hx, top, hz)), to_world((sign * hx, top, -hz))], out((sign, 0, 0))))
        baked.append(oriented([to_world((sign * hx, top, -hz)), to_world((sign * hx, top, hz)), to_world((sign * hx, ridge, 0))], out((sign, 0, 0))))
        slope = oriented([(-verge, ridge, 0), (verge, ridge, 0), (verge, eave_top, sign * eave), (-verge, eave_top, sign * eave)], (0, 1, sign * 0.5))
        down = math.hypot(eave, ridge - eave_top)
        roof.append(([to_world(p) for p in slope], [(p[0], abs(p[2]) / eave * down) for p in slope]))
        baked.append(oriented([to_world((-verge, eave_bottom, sign * eave)), to_world((verge, eave_bottom, sign * eave)),
                               to_world((verge, eave_top, sign * eave)), to_world((-verge, eave_top, sign * eave))], out((0, 0, sign))))
        baked.append(oriented([to_world((-verge, top, sign * hz)), to_world((verge, top, sign * hz)),
                               to_world((verge, eave_bottom, sign * eave)), to_world((-verge, eave_bottom, sign * eave))], out((0, -1, 0))))
    # The chimney: its foot's box up to the stack's box at the top, open only against the ground.
    stone = world(placed["chimney"])
    high = max(p[1] for p in stone)
    foot = [p for p in stone if p[1] < 0.3]
    stack = [p for p in stone if p[1] > high - 0.6]
    box = lambda ps, y: [(min(q[0] for q in ps), y, min(q[2] for q in ps)), (max(q[0] for q in ps), y, min(q[2] for q in ps)),
                         (max(q[0] for q in ps), y, max(q[2] for q in ps)), (min(q[0] for q in ps), y, max(q[2] for q in ps))]
    lo, hi = box(foot, 0.0), box(stack, high)
    centre = [sum(q[i] for q in lo + hi) / 8 for i in range(3)]
    for i in range(4):
        j = (i + 1) % 4
        mid = [(lo[i][a] + lo[j][a] + hi[i][a] + hi[j][a]) / 4 - centre[a] for a in range(3)]
        baked.append(oriented([lo[i], lo[j], hi[j], hi[i]], (mid[0], 0, mid[2])))
    baked.append(oriented(hi, (0, 1, 0)))
    return baked, roof


def build_impostor(name, roof, collection):
    """The block impostor of composition ``name`` (``impostor-<name>``): at most 32 triangles in the
    composition's frame, every face but the roof's slopes carrying a Cycles bake of the composition's albedo
    (``outpost-impostor-<name>``, one 512 px page), the slopes the kit's tiled ``roof`` material. The bake
    never sees ``roof``, so both roof variants share one page."""
    placed = {}
    for item in compositions()[name]["items"]:
        part = item["key"].split(".")[-1]
        variant = item["variant"] if item["variant"] in ROOFS else "shingle"
        module, _ = build(part, collection, item["translation"], variant, item["yawDegrees"])
        placed.setdefault(part, []).extend(o for o in [module] + list(module.children_recursive) if o.type == "MESH")
    bpy.context.view_layer.update()
    baked_faces, roof_faces = impostor_shape(name, placed)

    image = bpy.data.images.new(f"outpost-impostor-{name}-color", IMPOSTOR_TEXTURE, IMPOSTOR_TEXTURE, alpha=False)
    image.colorspace_settings.name = "sRGB"
    mat = bpy.data.materials.new(f"outpost-impostor-{name}")
    mat.use_nodes = True
    mat.use_backface_culling = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = 0.95
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = image
    links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nodes.active = tex

    def mesh_object(label, faces, material_name=None):
        bm = bmesh.new()
        uv = bm.loops.layers.uv.new("UVMap")
        for points, coords in faces:
            face = bm.faces.new([bm.verts.new(to_blender(p)) for p in points])
            if coords:
                for loop, (u, v) in zip(face.loops, coords):
                    loop[uv].uv = (u / TILE["shingle"], -v / TILE["shingle"])
        mesh = bpy.data.meshes.new(label)
        bm.to_mesh(mesh)
        bm.free()
        obj = bpy.data.objects.new(label, mesh)
        collection.objects.link(obj)
        return obj

    target = mesh_object(f"outpost.impostor-{name}.mesh", [(f, None) for f in baked_faces])
    target.data.materials.append(mat)
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = target
    target.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.02, area_weight=0.0, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode="OBJECT")

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 4
    scene.cycles.seed = 0
    for objs in placed.values():
        for obj in objs:
            obj.select_set(True)
    target.select_set(True)
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"}, use_selected_to_active=True, cage_extrusion=0.3,
                        max_ray_distance=0.8, margin=4, target="IMAGE_TEXTURES")
    image.file_format = "PNG"
    image.pack()

    slopes = mesh_object(f"outpost.impostor-{name}.roof", roof_faces)
    slopes.data.materials.append(material(roof))
    # The modules only fed the bake.
    for objs in placed.values():
        for obj in objs:
            bpy.data.objects.remove(obj)
    for obj in list(collection.objects):
        if obj.type == "EMPTY":
            bpy.data.objects.remove(obj)
    bpy.ops.object.select_all(action="DESELECT")
    target.select_set(True)
    slopes.select_set(True)
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.join()
    target.data.set_sharp_from_angle(angle=SHARP_ANGLE)
    root = bpy.data.objects.new(f"outpost.impostor-{name}", None)
    collection.objects.link(root)
    target.parent = root
    return root, {"impostor": {"composition": name, "texture": IMPOSTOR_TEXTURE, "material": f"outpost-impostor-{name}"},
                  "collisionProxies": []}


# ---------------------------------------------------------------- far levels (#992)

def box_faces(lo, hi, skip=()):
    """The faces of the box ``lo``..``hi`` (glTF), wound outwards; ``skip`` leaves out sides such as ``-y``."""
    out = []
    for axis, label in enumerate("xyz"):
        a, b = [k for k in range(3) if k != axis]
        for sign in (-1, 1):
            if f"{'-' if sign < 0 else '+'}{label}" in skip:
                continue
            points = []
            for ca, cb in ((lo[a], lo[b]), (hi[a], lo[b]), (hi[a], hi[b]), (lo[a], hi[b])):
                p = [0.0, 0.0, 0.0]
                p[axis], p[a], p[b] = (hi if sign > 0 else lo)[axis], ca, cb
                points.append(tuple(p))
            out.append(oriented(points, [sign if k == axis else 0 for k in range(3)]))
    return out


def plane_with_holes(x0, x1, y0, y1, z, holes, normal):
    """The plane at depth ``z`` over x0..x1, y0..y1 less the rectangles ``holes`` ((x0, x1, y0, y1)), as grid cells."""
    xs = sorted({x0, x1, *[c for h in holes for c in h[:2] if x0 < c < x1]})
    ys = sorted({y0, y1, *[c for h in holes for c in h[2:] if y0 < c < y1]})
    out = []
    for i in range(len(xs) - 1):
        for j in range(len(ys) - 1):
            cx, cy = (xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2
            if not any(h[0] < cx < h[1] and h[2] < cy < h[3] for h in holes):
                out.append(oriented([(xs[i], ys[j], z), (xs[i + 1], ys[j], z), (xs[i + 1], ys[j + 1], z), (xs[i], ys[j + 1], z)], (0, 0, normal)))
    return out


def reveals(hole, z0, z1, sides=("left", "right", "top", "bottom")):
    """The sides of an opening ``hole`` through depths z0..z1, facing into it."""
    x0, x1, y0, y1 = hole
    faces = {"left": ([(x0, y0, z0), (x0, y0, z1), (x0, y1, z1), (x0, y1, z0)], (1, 0, 0)),
             "right": ([(x1, y0, z0), (x1, y0, z1), (x1, y1, z1), (x1, y1, z0)], (-1, 0, 0)),
             "top": ([(x0, y1, z0), (x1, y1, z0), (x1, y1, z1), (x0, y1, z1)], (0, -1, 0)),
             "bottom": ([(x0, y0, z0), (x1, y0, z0), (x1, y0, z1), (x0, y0, z1)], (0, 1, 0))}
    return [oriented(*faces[side]) for side in sides]


def strips(x0, x1, y0, y1, z0, z1, holes, skip=("-z", "-x", "+x")):
    """A proud timber strip x0..x1 at y0..y1 from z0 out to z1, broken where it crosses an opening."""
    cuts = sorted((h[0], h[1]) for h in holes if h[2] < y1 and h[3] > y0)
    out, start = [], x0
    for c0, c1 in cuts + [(x1, x1)]:
        if c0 > start:
            out += box_faces((start, y0, z0), (min(c0, x1), y1, z1), skip)
        start = max(start, c1)
    return out


def wall_card(level, x0, x1, half, holes, through, glass=None, two_sided=False):
    """A wall module's card. ``lod3`` is its slab with its openings ``holes`` (``through`` ones open on both faces, the
    others closed by a pane at ``glass``): from the timber face (z 0) back to the inner face, or for a ``two_sided``
    partition between its faces at +-``half``. ``lod2`` sets each face back to the plaster's plane and stands the
    plinth, head rail, top plate, the half posts at the ends and the posts beside a doorway proud of it."""
    faces = []
    sides = [(1, half), (-1, -half)] if two_sided else [(1, 0.0)]
    rear = -half if two_sided else TRIMS["back"]
    planes = {}
    for s, face in sides:
        plane = face if level == "lod3" else face + s * TRIMS["plaster"]
        planes[s] = plane
        p0, p1 = TRIMS["plinth"]
        out = ("-z" if s > 0 else "+z", "-x", "+x")
        # The plaster or timber face stands on the stone plinth, 2 cm proud of the face.
        faces += plane_with_holes(x0, x1, 0.0 if two_sided else p1, WALL_TOP, plane, holes, s)
        if not two_sided:
            faces += strips(x0, x1, p0, p1, plane, 0.02, holes, out + ("-y",))
        if level == "lod3":
            continue
        lo_z, hi_z = sorted((plane, face))
        faces += strips(x0, x1, *TRIMS["rail"], lo_z, hi_z, holes, out)
        faces += strips(x0, x1, *TRIMS["plate"], lo_z, hi_z, holes, out + ("+y",))
        # The half posts at the ends show only their inner side; the door posts both.
        posts = [(x0, x0 + TRIMS["post"], ("-x",)), (x1 - TRIMS["post"], x1, ("+x",))]
        posts += [(h[0] - 0.14, h[0], ()) for h, t in zip(holes, through) if t] + [(h[1], h[1] + 0.14, ()) for h, t in zip(holes, through) if t]
        for px0, px1, hidden in posts:
            faces += box_faces((px0, 0.0 if two_sided else p1, lo_z), (px1, TRIMS["plate"][0], hi_z), (out[0], "+y", "-y") + hidden)
        if not two_sided:   # a doorway's stone threshold, flush with the ground and standing out in front
            for hole, open_through in zip(holes, through):
                if open_through:
                    faces += box_faces((hole[0] - 0.02, -0.08, 0.0), (hole[1] + 0.02, 0.0, 0.22), ("-z", "-y"))
    if not two_sided:
        faces += plane_with_holes(x0, x1, 0, WALL_TOP, rear, [h for h, t in zip(holes, through) if t], -1)
    # The top; like the authored modules, a card has no end caps: its neighbour or a corner closes them.
    faces += box_faces((x0, 0, rear), (x1, WALL_TOP, half if two_sided else 0.0), ("-x", "+x", "-y", "-z", "+z"))
    for hole, open_through in zip(holes, through):
        around = ("left", "right", "top") if hole[2] <= 1e-6 else ("left", "right", "top", "bottom")
        back = planes.get(-1, rear) if open_through else glass
        faces += reveals(hole, back, planes[1], around)
        if not open_through:
            faces.append(oriented([(hole[0], hole[2], glass), (hole[1], hole[2], glass), (hole[1], hole[3], glass), (hole[0], hole[3], glass)], (0, 0, 1)))
    return faces


def roof_card(level, x0, x1, roof, eave, eave_top, eave_bottom, ridge, outer_end=False):
    """A roof module's card: the slopes' top from the ridge to the eave, the fascias and the soffits up to the apex
    under the ridge; ``lod2`` steps each slope in four courses and adds the ridge cap. ``outer_end`` closes the verge's
    outer end (+X)."""
    tan = math.tan(math.radians(roof["pitchDegrees"]))
    half = roof["span"] / 2
    slope_top = eave_top + eave * tan
    apex = roof["wallTop"] + half * tan
    faces = []
    for s in (1, -1):
        if level == "lod3":
            faces.append(oriented([(x0, slope_top, 0), (x1, slope_top, 0), (x1, eave_top, s * eave), (x0, eave_top, s * eave)], (0, 1, s)))
        else:
            # Four courses, each one's butt standing 3 cm proud of the course below it.
            courses, butt = 4, 0.03
            for k in range(courses):
                za, zb = eave * k / courses, eave * (k + 1) / courses
                ya, yb = slope_top - za * tan, slope_top - zb * tan
                lift = butt if k < courses - 1 else 0.0
                faces.append(oriented([(x0, ya, s * za), (x1, ya, s * za), (x1, yb + lift, s * zb), (x0, yb + lift, s * zb)], (0, 1, s)))
                if lift:
                    faces.append(oriented([(x0, yb, s * zb), (x1, yb, s * zb), (x1, yb + lift, s * zb), (x0, yb + lift, s * zb)], (0, 0, s)))
        faces.append(oriented([(x0, eave_bottom, s * eave), (x1, eave_bottom, s * eave), (x1, eave_top, s * eave), (x0, eave_top, s * eave)], (0, 0, s)))
        faces.append(oriented([(x0, apex, 0), (x1, apex, 0), (x1, eave_bottom, s * eave), (x0, eave_bottom, s * eave)], (0, -1, 0)))
    if level == "lod2":   # the ridge cap
        faces += box_faces((x0, slope_top - 0.05, -0.12), (x1, ridge, 0.12), ("-x", "+x", "-y"))
    if outer_end:
        top = ridge if level == "lod2" else slope_top
        ring = [(x1, eave_bottom, -eave), (x1, eave_top, -eave), (x1, top, 0), (x1, eave_top, eave), (x1, eave_bottom, eave), (x1, apex, 0)]
        faces.append(oriented(ring, (1, 0, 0)))
    return faces


def far_cards(part, info, sources):
    """The far levels' faces (glTF, module frame) of authored module ``part``: {level: faces}."""
    points = [(lambda q: (q.x, q.z, -q.y))(o.matrix_world @ v.co) for o in sources for v in o.data.vertices]
    lo = [min(p[i] for p in points) for i in range(3)]
    hi = [max(p[i] for p in points) for i in range(3)]
    rect = lambda ps: (min(p[0] for p in ps), max(p[0] for p in ps), min(p[2] for p in ps), max(p[2] for p in ps))
    cards = {}
    if part in ("wall", "wall-half", "wall-window", "wall-door", "partition-door", "wall-hearth"):
        holes, through, glass = [], [], None
        if "window" in info:
            w = info["window"]
            holes, through, glass = [(w["min"][0], w["max"][0], w["min"][1], w["max"][1])], [False], w["min"][2]
        if "doorway" in info:
            d = info["doorway"]
            holes, through = [(d["min"][0], d["max"][0], 0.0, d["max"][1])], [True]
        two_sided = part == "partition-door"
        back = hi[2] if two_sided else -TRIMS["back"]
        for level in ("lod2", "lod3"):
            cards[level] = wall_card(level, lo[0], hi[0], back, holes, through, glass, two_sided)
        if part == "wall-window":
            # The open shutters and the sill board.
            for x0, x1 in ((-0.91, w["min"][0]), (w["max"][0], 0.91)):
                cards["lod2"] += box_faces((x0, 1.07, 0.0), (x1, 2.23, 0.055), ("-z", "-y"))
            cards["lod2"] += box_faces((w["min"][0] - 0.04, 1.07, 0.0), (w["max"][0] + 0.04, 1.15, 0.06), ("-z", "-x", "+x"))
        if part == "wall-hearth":
            # The hearth in the room: a stone block with the fireplace's mouth, its firebox dark to the back.
            inner = [p for p in points if p[2] < TRIMS["back"] - 0.05]
            hx0, hx1, hz0, _ = rect(inner)
            hy1 = max(p[1] for p in inner)
            soot = [(lambda q: (q.x, q.z, -q.y))(o.matrix_world @ o.data.vertices[v].co) for o in sources for poly in o.data.polygons
                    if o.data.materials[poly.material_index].name.startswith("outpost-soot") for v in poly.vertices]
            mouth = (min(p[0] for p in soot), max(p[0] for p in soot), min(p[1] for p in soot), max(p[1] for p in soot))
            firebox = TRIMS["back"] - 0.01
            hearth = plane_with_holes(hx0, hx1, 0, hy1, hz0, [mouth], -1)
            hearth += box_faces((hx0, 0, hz0), (hx1, hy1, TRIMS["back"]), ("-z", "+z", "-y"))
            hearth += reveals(mouth, hz0, firebox)
            hearth.append(oriented([(mouth[0], mouth[2], firebox), (mouth[1], mouth[2], firebox), (mouth[1], mouth[3], firebox), (mouth[0], mouth[3], firebox)], (0, 0, -1)))
            cards["lod3"] += hearth
            # lod2 adds the mantel over the mouth, the hearthstone before it and the frame on the room's side.
            cards["lod2"] += hearth + box_faces((mouth[0] - 0.15, mouth[3] + 0.05, hz0 - 0.06), (mouth[1] + 0.15, mouth[3] + 0.2, hz0), ("+z",))
            cards["lod2"] += box_faces((mouth[0] - 0.3, 0, hz0 - 0.4), (mouth[1] + 0.3, 0.06, hz0), ("+z", "-y"))
            room = [(hx0, hx1, 0, hy1)]
            cards["lod2"] += strips(lo[0], hi[0], *TRIMS["rail"], TRIMS["back"] - 0.04, TRIMS["back"], room, ("+z", "-x", "+x"))
            cards["lod2"] += strips(lo[0], hi[0], *TRIMS["plate"], TRIMS["back"] - 0.04, TRIMS["back"], room, ("+z", "-x", "+x", "+y"))
    elif part in ("gable", "gable-wide"):
        apex = hi[1]
        for level in ("lod2", "lod3"):
            z = 0.0 if level == "lod3" else TRIMS["plaster"]
            base = WALL_TOP
            faces = [oriented([(lo[0], base, z), (hi[0], base, z), (0, apex, z)], (0, 0, 1)),
                     oriented([(lo[0], base, TRIMS["back"]), (hi[0], base, TRIMS["back"]), (0, apex, TRIMS["back"])], (0, 0, -1))]
            for s in (1, -1):
                edge = s * hi[0]
                faces.append(oriented([(edge, base, TRIMS["back"]), (edge, base, z), (0, apex, z), (0, apex, TRIMS["back"])], (s, 1, 0)))
            faces += box_faces((lo[0], base - 0.02, TRIMS["back"]), (hi[0], base, z), ("-x", "+x", "+y", "-z", "+z"))
            if level == "lod2":
                tan = (apex - base) / hi[0]
                for s in (1, -1):   # the rafters along both roof edges, proud of the plaster
                    edge, inner = s * hi[0], s * (hi[0] - 0.2)
                    faces.append(oriented([(edge, base, 0), (inner, base, 0), (0, apex - 0.2 * tan, 0), (0, apex, 0)], (0, 0, 1)))
                    faces.append(oriented([(inner, base, z), (inner, base, 0), (0, apex - 0.2 * tan, 0), (0, apex - 0.2 * tan, z)], (-s, -1, 0)))
                collar = base + 0.55 * (apex - base)
                half = hi[0] * (1 - 0.55) - 0.15
                faces += box_faces((-half, collar - 0.16, z), (half, collar, 0), ("-z", "-x", "+x"))
                faces += box_faces((-0.08, collar, z), (0.08, apex - 0.2, 0), ("-z", "-y", "+y"))
            cards[level] = faces
    elif part in ROOFED:
        roof = info.get("roof") or {"span": SPAN if "wide" not in part else WIDE_SPAN, "pitchDegrees": 30.0, "wallTop": WALL_TOP}
        eave = max(abs(p[2]) for p in points)
        eave_top = max(p[1] for p in points if abs(p[2]) > eave - 0.06)
        for level in ("lod2", "lod3"):
            cards[level] = roof_card(level, lo[0], hi[0], roof, eave, eave_top, lo[1], hi[1], outer_end=part.endswith("verge"))
    elif part == "chimney":
        def ring(y0, y1):
            ps = [p for p in points if y0 <= p[1] <= y1]
            return rect(ps)
        foot, breast, stack = ring(0, 0.3), ring(0.55, 2.5), ring(hi[1] - 0.6, hi[1])
        def frustum(r0, y0, r1, y1, top):
            corners = lambda r, y: [(r[0], y, r[2]), (r[1], y, r[2]), (r[1], y, r[3]), (r[0], y, r[3])]
            a, b = corners(r0, y0), corners(r1, y1)
            centre = ((r0[0] + r0[1] + r1[0] + r1[1]) / 4, (r0[2] + r0[3] + r1[2] + r1[3]) / 4)
            faces = []
            for i in range(4):
                j = (i + 1) % 4
                mid = ((a[i][0] + a[j][0]) / 2 - centre[0], 0, (a[i][2] + a[j][2]) / 2 - centre[1])
                faces.append(oriented([a[i], a[j], b[j], b[i]], mid))
            if top:
                faces.append(oriented(b, (0, 1, 0)))
            return faces
        cards["lod3"] = frustum(foot, 0.0, stack, hi[1], True)
        cards["lod2"] = (frustum(foot, 0.0, foot, 0.5, True) + frustum(breast, 0.5, breast, 2.5, False)
                         + frustum(breast, 2.5, stack, 3.0, False) + frustum(stack, 3.0, stack, hi[1], True))
    elif part == "door":
        b = info["leafBounds"]
        cards["lod2"] = box_faces(b["min"], (b["max"][0], b["max"][1], 0.03))
    elif part == "corner":
        cards["lod2"] = box_faces(lo, hi, ("-y",))
    return cards


def far_object(name, faces, collection):
    """A mesh object of ``faces`` (glTF points), one material slot, its UVs laid later."""
    bm = bmesh.new()
    bm.loops.layers.uv.new("UVMap")
    for points in faces:
        bm.faces.new([bm.verts.new(to_blender(p)) for p in points])
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    return obj


def build_far_levels(collection):
    """Every authored module variant's far cards (``far_cards``) on one ``FAR_TEXTURE`` page: each card unwrapped,
    all packed together, each baked (Cycles, the albedo) from its own module's LOD0. Returns the roots, one per card,
    named ``far|<part>|<variant>|<level>``, and their observations."""
    cards = []
    for part in AUTHORED:
        for roof in (ROOFS if part in ROOFED else ("shingle",)):
            variant = "default" if roof == "shingle" else roof
            root, info = build(part, collection, roof=roof)
            bpy.context.view_layer.update()
            sources = [o for o in root.children_recursive if o.type == "MESH"]
            for level, faces in sorted(far_cards(part, info, sources).items()):
                cards.append((part, variant, level, far_object(f"outpost.{part}@{variant}.{level}.mesh", faces, collection), sources))

    image = bpy.data.images.new("outpost-far-color", FAR_TEXTURE, FAR_TEXTURE, alpha=False)
    image.generated_color = FAR_DARK + (1.0,)
    image.colorspace_settings.name = "sRGB"
    mat = bpy.data.materials.new("outpost-far")
    mat.use_nodes = True
    mat.use_backface_culling = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = 0.95
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = image
    links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nodes.active = tex
    objects = [card[3] for card in cards]
    for obj in objects:
        obj.data.materials.append(mat)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.004, area_weight=0.0, scale_to_bounds=False)
    bpy.ops.uv.pack_islands(margin=0.004)
    bpy.ops.object.mode_set(mode="OBJECT")

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 4
    scene.cycles.seed = 0
    for part, variant, level, obj, sources in cards:
        bpy.ops.object.select_all(action="DESELECT")
        for source in sources:
            source.select_set(True)
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"}, use_selected_to_active=True, cage_extrusion=0.3,
                            max_ray_distance=0.6, margin=2, use_clear=False, target="IMAGE_TEXTURES")
    image.file_format = "PNG"
    image.pack()

    for obj in list(collection.objects):
        if obj not in objects:
            bpy.data.objects.remove(obj)
    roots, observations = [], []
    for part, variant, level, obj, _ in cards:
        obj.data.set_sharp_from_angle(angle=SHARP_ANGLE)
        root = bpy.data.objects.new(f"far|{part}|{variant}|{level}", None)
        collection.objects.link(root)
        obj.parent = root
        roots.append(root)
        observations.append({"part": part, "variant": variant, "level": level, "triangles": sum(len(p.vertices) - 2 for p in obj.data.polygons)})
    return roots, observations


# ---------------------------------------------------------------- entry points

def build(part, collection, location=(0, 0, 0), roof="shingle", yaw=0.0, wear=0.0):
    """Place one authored module under its root ``outpost.<part>`` at ``location`` (glTF axes), dressed
    at ``wear`` in [0, 1]: 0 is the pristine kit, ``WEAR_PRESETS`` names the bundle's worn variants."""
    global WEAR
    if part not in PARTS:
        raise ValueError(f"outpost part must be one of {', '.join(PARTS)}")
    if roof not in ROOFS:
        raise ValueError(f"outpost roof must be one of {', '.join(ROOFS)}")
    if not 0 <= wear <= 1:
        raise ValueError("outpost wear must be in [0, 1]")
    WEAR = float(wear)
    if part in SCRIPTED:
        root, info = footing(part, collection)
    else:
        root, info = load_module(part, collection)
        dress([root] + list(root.children_recursive), roof if part in ROOFED else "shingle")
    course_stone([root] + list(root.children_recursive), part)
    if part in ROOFED:
        roof_tiles([root] + list(root.children_recursive))
    root.location = to_blender(location)
    root.rotation_euler = (0, 0, math.radians(yaw))
    return root, info


def build_composition(name, collection, location=(0, 0, 0), wear=0.0):
    """Lay a composition out in a live session (review only)."""
    roots = []
    for item in compositions()[name]["items"]:
        part = item["key"].split(".")[-1]
        t = item["translation"]
        roof = item["variant"] if item["variant"] in ROOFS else "shingle"
        root, _ = build(part, collection, (t[0] + location[0], t[1] + location[1], t[2] + location[2]), roof, item["yawDegrees"], wear)
        roots.append(root)
    return roots


def validate(arguments, inputs):
    if not isinstance(arguments, dict) or arguments.get("schemaVersion") != 1 or "part" not in arguments:
        raise ValueError("outpost arguments must be {schemaVersion: 1, part, roof?, wear?}")
    if set(arguments) - {"schemaVersion", "part", "roof", "wear"}:
        raise ValueError("outpost arguments must be {schemaVersion: 1, part, roof?, wear?}")
    wear = arguments.get("wear", 0)
    if isinstance(wear, bool) or not isinstance(wear, (int, float)) or not 0 <= wear <= 1:
        raise ValueError("outpost wear must be a number in [0, 1]")
    if arguments["part"] not in PARTS + IMPOSTORS + (WEAR_MASKS, FAR):
        raise ValueError(f"outpost part must be one of {', '.join(PARTS + IMPOSTORS + (WEAR_MASKS, FAR))}")
    if arguments["part"] in IMPOSTORS + (WEAR_MASKS, FAR) and "wear" in arguments:
        raise ValueError("the outpost wear masks, far levels and impostors take no wear")
    if "roof" in arguments and (arguments["part"] not in ROOFED + IMPOSTORS or arguments["roof"] not in ROOFS):
        raise ValueError("outpost roof applies to roof modules and impostors only and must be shingle or slate")
    if set(inputs) != {"common", "kit"}:
        raise ValueError("outpost recipe takes exactly the inputs 'common' (kit_common.py) and 'kit' (outpost-kit.blend)")


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    use_common(inputs.load_source("common"))
    use_geometry(inputs["kit"])
    part = arguments["part"]
    roof = arguments.get("roof", "shingle")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    wear = float(arguments.get("wear", 0))
    if part == WEAR_MASKS:
        obj = build_wear_masks(bpy.context.scene.collection)
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.ops.export_scene.gltf(
            filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True,
            export_normals=True, export_vertex_color="NONE", export_animations=False, export_skins=False,
            export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
        return {"recipe": "outpost-kit-v1", "part": part, "textures": list(WEAR_TEXTURES)}
    if part == FAR:
        roots, cards = build_far_levels(bpy.context.scene.collection)
        bpy.ops.object.select_all(action="DESELECT")
        for root in roots:
            root.select_set(True)
            for child in root.children:
                child.select_set(True)
        bpy.ops.export_scene.gltf(
            filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True,
            export_normals=True, export_tangents=False, export_vertex_color="NONE", export_animations=False, export_skins=False,
            export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
        return {"recipe": "outpost-kit-v1", "part": part, "texture": FAR_TEXTURE, "cards": cards}
    if part in IMPOSTORS:
        root, info = build_impostor(part.removeprefix("impostor-"), roof, bpy.context.scene.collection)
    else:
        root, info = build(part, bpy.context.scene.collection, roof=roof, wear=wear)
    objects = [root] + list(root.children_recursive)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    triangles = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objects if o.type == "MESH")
    bpy.context.view_layer.update()
    points = [o.matrix_world @ v.co for o in objects if o.type == "MESH" for v in o.data.vertices]
    gltf = [(p.x, p.z, -p.y) for p in points]
    bounds = {"min": [round(min(p[i] for p in gltf), 6) for i in range(3)], "max": [round(max(p[i] for p in gltf), 6) for i in range(3)]}
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True,
        export_yup=True, export_texcoords=True, export_normals=True, export_tangents=True,
        export_vertex_color="NONE", export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False)
    result = {"recipe": "outpost-kit-v1", "part": part, "roofMaterial": roof if part in ROOFED + IMPOSTORS else "none", "wear": wear, "unit": "meter",
              "axes": "right-handed-y-up", "origin": "module-base-center", "facing": "+Z", "triangleCount": triangles,
              "bounds": bounds, **info}
    if part == "wall":
        result["compositions"] = compositions()
    return result
