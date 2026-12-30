"""What grows and lies about in the wasteland (docs/wasteland-field.md): dry tufts, thorn, tumbleweed, stones, bones and what people
threw away, for a camera 15 to 150 m above it.

One run builds one GLB in which every piece is a node of its own at the origin, on one untextured material whose colour is in the
vertices. Nothing here stops anybody or can be used: every piece is low, faded and half covered, so that it is not taken for the
resource sites and obstacles of the wasteland kit. The declared Python input ``shapes`` is raid_settlement_shapes.py, which lays boxes,
rods and turned shapes and shades them.

Frame: metres, glTF right-handed, +Y up, the origin on the ground in the middle (tumbleweed: its own middle, because it rolls).
"""
import math

import bpy
import numpy as np

S = None
MATERIAL = "wasteland-field"

STRAW, STRAW_PALE, STRAW_DARK, OLIVE = 0xB59A5E, 0xCDB681, 0x7A6238, 0x7D7A45
TWIG, TWIG_DARK = 0x7B6248, 0x4E3B2B
STONE, STONE_RED, STONE_PALE = 0x8A7763, 0x855F45, 0xA0927D
BONE, BONE_DARK = 0xCFC3A6, 0x9C8B6B
RUBBER, STEEL, RUST, RUST_DARK = 0x2B2826, 0x8C8880, 0x72472F, 0x533526
WOOD, WOOD_DARK, CONCRETE, BRICK, CLOTH = 0x8A7257, 0x5D4A37, 0x857A6B, 0x80523E, 0x8C7B62

PIECES = {}


def piece(name, **values):
    def register(build):
        PIECES[name] = (build, values)
        return build
    return register


def between(low, high, *key):
    return low + (high - low) * (S.wobble(*key) + 1) / 2


# ---------------------------------------------------------------- what grows

def blade(part, s, root, lean, high, wide, bend, low, tip):
    """One blade, two faces of three triangles: dark at the root, pale at the tip, lit like the ground it stands on."""
    out = S.v(math.cos(lean), 0, math.sin(lean))
    side = S.v(-out[2], 0, out[0]) * wide / 2
    middle = root + out * bend * 0.35 + S.UP * high * 0.6
    end = root + out * bend + S.UP * high
    points = [root - side, root + side, middle + side * 0.75, middle - side * 0.75, end]
    colours = np.array([low, low, (low + tip) / 2, (low + tip) / 2, tip])
    up = [S.unit(S.UP + out * 0.35)] * 5
    faces = [[0, 1, 2, 3], [3, 2, 4]]
    s.put(part, points, up, colours, faces)
    s.put(part, points, up, colours, [face[::-1] for face in faces])


def tuft(s, name, blades, reach, high, tones):
    for i in range(blades):
        a = math.tau * i / blades + between(-0.4, 0.4, name, i)
        away = reach * 0.35 * abs(S.wobble(name, i, "root"))
        root = S.v(math.cos(a) * away, -0.02, math.sin(a) * away)
        part, tip = s.part(tones[i % len(tones)], vary=0.12)
        part.flat = True
        blade(part, s, root, a, between(0.55, 1.0, name, i, "high") * high, between(0.02, 0.045, name, i, "wide") * (1 + high), between(0.3, 1.0, name, i, "bend") * reach, S.linear(STRAW_DARK) * 0.55, tip)


@piece("grass-1", grows=True)
def grass_1(s):
    tuft(s, "grass-1", 22, 0.34, 0.42, (STRAW, STRAW_PALE, STRAW))


@piece("grass-2", grows=True)
def grass_2(s):
    tuft(s, "grass-2", 14, 0.42, 0.26, (STRAW, OLIVE, STRAW_PALE))


@piece("grass-3", grows=True)
def grass_3(s):
    """Several small tufts that share one root of sand."""
    for k in range(4):
        a = k * 2.4 + 0.3
        s.at((math.cos(a) * 0.34 * (k > 0), 0, math.sin(a) * 0.34 * (k > 0)))
        tuft(s, f"grass-3-{k}", 9, 0.22, between(0.2, 0.42, "grass-3", k), (STRAW, STRAW_PALE, OLIVE))
    s.at()


def branch(s, start, way, long, thick, depth, key):
    end = start + way * long
    s.rod(start, end, (thick, thick * 0.55), TWIG if depth else TWIG_DARK, sides=3, caps=(False, False))
    if depth == 0:
        return
    for i in range(3):
        turned = S.unit(way + S.v(S.wobble(key, i, "x"), 0.25 + 0.3 * S.wobble(key, i, "y"), S.wobble(key, i, "z")) * 0.95)
        branch(s, start + way * long * between(0.45, 0.95, key, i), turned, long * between(0.5, 0.75, key, i, "l"), thick * 0.55, depth - 1, f"{key}{i}")


@piece("thorn-1", grows=True)
def thorn_1(s):
    for i in range(5):
        a = math.tau * i / 5 + 0.4 * S.wobble("thorn-1", i)
        branch(s, S.v(0, -0.05, 0), S.unit(S.v(math.cos(a) * 0.8, 0.75, math.sin(a) * 0.8)), 0.42, 0.028, 2, f"thorn-1-{i}")


@piece("thorn-2", grows=True)
def thorn_2(s):
    """A dead bush the wind has laid to one side."""
    for i in range(4):
        a = -0.9 + 0.6 * i
        branch(s, S.v(0, -0.05, 0), S.unit(S.v(math.cos(a), 0.45, math.sin(a))), 0.55, 0.034, 2, f"thorn-2-{i}")


@piece("tumbleweed", grows=True, rolls=0.42)
def tumbleweed(s):
    """Loops of dry stalk in a ball that rolls."""
    for i in range(13):
        axis = S.unit(S.v(S.wobble("t", i, 0), S.wobble("t", i, 1), S.wobble("t", i, 2)))
        side = S.unit(np.cross(axis, S.v(0.3, 1, 0.2)))
        other, radius = np.cross(axis, side), between(0.28, 0.42, "t", i, "r")
        ring = [(side * math.cos(t) + other * math.sin(t)) * radius * (1 + 0.12 * S.wobble("t", i, k)) for k, t in enumerate(np.linspace(0, math.tau * 0.85, 8))]
        for a, b in zip(ring, ring[1:]):
            s.rod(a, b, 0.012, STRAW if i % 3 else TWIG, sides=3, caps=(False, False))


# ---------------------------------------------------------------- stones

def stones(s, name, count, reach, sizes, tones):
    for i in range(count):
        a, away = 2.4 * i + S.wobble(name, i), reach * math.sqrt((i + 0.4) / count)
        r = between(*sizes, name, i, "r") * (1.0 if i else 1.5)
        flat = between(0.5, 0.8, name, i, "flat")
        s.ball((math.cos(a) * away, r * flat * 0.35, math.sin(a) * away), (r, r * flat, r * between(0.7, 1.1, name, i, "z")), tones[i % len(tones)], sides=6, rows=3, dent=0.22)


@piece("stones-1")
def stones_1(s):
    stones(s, "stones-1", 7, 0.8, (0.07, 0.17), (STONE_RED, STONE, STONE_RED))


@piece("stones-2")
def stones_2(s):
    stones(s, "stones-2", 5, 0.6, (0.10, 0.20), (STONE_RED, STONE_RED, STONE))


@piece("stones-3")
def stones_3(s):
    stones(s, "stones-3", 11, 1.2, (0.05, 0.12), (STONE, STONE_PALE, STONE_RED))


# ---------------------------------------------------------------- what was left

@piece("bones")
def bones(s):
    """The ribs and the skull of something that found no water."""
    s.rod((-0.62, 0.10, 0.02), (0.55, 0.07, -0.03), (0.035, 0.05), BONE, sides=5)
    for i in range(6):
        x = -0.38 + 0.16 * i
        for side in (-1, 1):
            if (i, side) in ((1, 1), (4, -1)):
                continue
            high = 0.30 - 0.035 * abs(i - 2.5)
            a, b, c = S.v(x, 0.09, 0.02 * side), S.v(x + 0.03, high, 0.24 * side), S.v(x + 0.05, 0.02, 0.36 * side)
            s.rod(a, b, (0.022, 0.018), BONE, sides=4, caps=(False, False))
            s.rod(b, c, (0.018, 0.008), BONE_DARK, sides=4, caps=(False, False))
    s.at((0.86, 0.08, 0.05), S.turn("y", -24))
    s.ball((0, 0.03, 0), (0.15, 0.10, 0.10), BONE, sides=7, rows=4)
    s.box((0.19, 0.0, 0), (0.24, 0.09, 0.11), BONE, bevel=0.02, taper=(0.9, 0.6))
    for side in (-1, 1):
        s.rod((-0.04, 0.08, 0.07 * side), (-0.10, 0.20, 0.25 * side), (0.024, 0.006), BONE_DARK, sides=4)
    s.at()


@piece("tyre")
def tyre(s):
    s.at((0, 0.02, 0), S.turn("z", 9))
    s.lathe([(0.27, 0.02), (0.44, 0.0), (0.50, 0.06), (0.50, 0.16), (0.44, 0.22), (0.27, 0.20), (0.27, 0.02)], RUBBER, sides=14, cap=False)
    s.ball((0, 0.0, 0), (0.29, 0.10, 0.29), STONE, sides=8, rows=4)
    s.at()


@piece("sheet")
def sheet(s):
    """Corrugated iron, bent and half under the sand."""
    s.at((0, 0.09, 0), S.turn("x", 8) @ S.turn("z", -6))
    part, c = s.part(RUST)
    rows = []
    for i in range(13):
        x = -0.72 + 0.12 * i
        lift = 0.035 * (i % 2) + 0.16 * max(0.0, (i - 7) / 5) ** 2
        tone = c * (1.3 if (i * 7) % 5 == 0 else 1.0) if i % 4 else S.linear(STEEL) * 0.8
        rows.append((x, lift, tone))
    for sign in (1, -1):
        for (x0, y0, t0), (x1, y1, t1) in zip(rows, rows[1:]):
            n = S.unit(S.v(-(y1 - y0), x1 - x0, 0)) * sign
            long = 0.52 + 0.05 * S.wobble("sheet", x0)
            quad = [S.v(x0, y0, -0.5), S.v(x0, y0, long), S.v(x1, y1, long), S.v(x1, y1, -0.5)]
            s.put(part, quad, [n] * 4, np.array([t0, t0, t1, t1]), [[0, 1, 2, 3] if sign > 0 else [3, 2, 1, 0]])
    s.at()


@piece("planks")
def planks(s):
    for i, (x, z, a, long) in enumerate(((0.0, 0.0, 12, 1.5), (0.12, 0.24, -21, 1.1), (-0.2, -0.22, 48, 0.9), (0.35, -0.1, 83, 0.7))):
        s.at((x, 0.035 + 0.03 * i, z), S.turn("y", a) @ S.turn("z", 3 * S.wobble("plank", i)))
        s.box((0, 0, 0), (long, 0.035, 0.13), WOOD if i % 2 else WOOD_DARK, bevel=0.006)
    s.at()


@piece("rubble")
def rubble(s):
    """Broken concrete with its iron, and a few bricks."""
    for i in range(6):
        a, away = 2.4 * i, 0.16 + 0.12 * i
        size = between(0.16, 0.38, "rubble", i)
        s.at((math.cos(a) * away, size * 0.22, math.sin(a) * away), S.turn("y", 60 * i) @ S.turn("z", 22 * S.wobble("rubble", i, "t")) @ S.turn("x", 18 * S.wobble("rubble", i, "u")))
        s.box((0, 0, 0), (size * 1.3, size * 0.55, size), CONCRETE, bevel=0.03, taper=(between(0.6, 1, "rubble", i, "a"), between(0.7, 1, "rubble", i, "b")))
    for i in range(4):
        s.at((0.5 * math.cos(1.9 * i + 1), 0.04, 0.55 * math.sin(1.9 * i + 1)), S.turn("y", 70 * i))
        s.box((0, 0, 0), (0.24, 0.07, 0.11), BRICK, bevel=0.008)
    s.at()
    s.rod((0.05, 0.1, 0.0), (0.42, 0.34, 0.14), 0.011, RUST_DARK, sides=4)
    s.rod((0.42, 0.34, 0.14), (0.62, 0.24, 0.26), 0.011, RUST_DARK, sides=4)


@piece("drum")
def drum(s):
    """An oil drum, crushed and rusted through, so that nobody takes it for full."""
    s.at((0, 0.13, 0), S.turn("x", 90) @ S.turn("y", 20), 1.0)
    s.lathe([(0.27, -0.42), (0.285, -0.41), (0.27, -0.16), (0.285, -0.14), (0.27, -0.12), (0.25, 0.14), (0.27, 0.16), (0.22, 0.38)], RUST_DARK, sides=10, colours=(RUST_DARK, RUST, RUST_DARK, RUST, RUST_DARK, RUST, RUST_DARK))
    s.at()
    for part in s.parts:  # crushed flat
        part.points = [S.v(p[0], max(0.0, p[1] * (0.62 if p[1] > 0.12 else 1.0)), p[2]) for p in part.points]


@piece("pipe")
def pipe(s):
    s.rod((-0.9, 0.06, 0.05), (0.55, 0.09, -0.08), 0.06, RUST, sides=7)
    s.rod((0.55, 0.09, -0.08), (0.75, 0.10, 0.22), 0.06, RUST_DARK, sides=7)
    s.lathe([(0.10, -0.03), (0.10, 0.03)], RUST_DARK, sides=8, origin=(-0.9, 0.06, 0.05))


@piece("rag")
def rag(s):
    """A piece of tarpaulin the sand holds down."""
    part, c = s.part(CLOTH)
    side = 6
    points = []
    for i in range(side):
        for k in range(side):
            u, w = i / (side - 1) - 0.5, k / (side - 1) - 0.5
            lift = 0.05 + 0.07 * S.wobble("rag", i, k) + 0.05 * math.sin(u * 9 + w * 3)
            points.append(S.v(u * 1.2 + 0.08 * S.wobble("rag", i, k, "x"), max(-0.03, lift * (1 - 1.2 * max(abs(u), abs(w)))), w * 0.9 + 0.08 * S.wobble("rag", i, k, "z")))
    faces = [[i * side + k, i * side + k + 1, (i + 1) * side + k + 1, (i + 1) * side + k] for i in range(side - 1) for k in range(side - 1)]
    tones = np.array([c * (1 + 0.35 * S.wobble("rag", n, "c")) for n in range(len(points))])
    normals = [S.unit(S.UP + S.v(S.wobble("rag", n, 1), 0, S.wobble("rag", n, 2)) * 0.35) for n in range(len(points))]
    s.put(part, points, normals, tones, faces)


@piece("pole")
def pole(s):
    """A telegraph pole that came down beside the old road, its wire still on it."""
    s.rod((-2.7, 0.05, 0.0), (2.6, 0.16, 0.12), (0.12, 0.09), WOOD_DARK, sides=7, ends=WOOD)
    s.at((2.1, 0.17, 0.11), S.turn("y", 2))
    s.box((0, 0.05, 0), (0.12, 0.1, 1.7), WOOD, bevel=0.01)
    for z in (-0.72, -0.4, 0.4, 0.72):
        s.lathe([(0.035, 0.1), (0.05, 0.14), (0.03, 0.2)], STONE_PALE, sides=6, origin=(0, 0, z))
    s.at()
    wire = [S.v(2.1, 0.2, 0.82), S.v(1.5, 0.05, 1.15), S.v(0.5, 0.02, 1.05), S.v(-0.6, 0.03, 1.4), S.v(-1.6, 0.0, 1.25)]
    for a, b in zip(wire, wire[1:]):
        s.rod(a, b, 0.012, RUST_DARK, sides=3, caps=(False, False))


@piece("sign")
def sign(s):
    """A road sign on its back: nobody reads it any more."""
    s.at((0, 0.03, 0), S.turn("z", 3))
    s.rod((-1.5, 0.02, 0), (0.1, 0.03, 0), 0.035, STEEL, sides=6)
    r = S.turn("x", -90)
    s.slab([(0.0, -0.42), (0.55, -0.42), (0.82, 0.0), (0.55, 0.42), (0.0, 0.42)], 0.02, RUST, (0, 0.06, 0), r, edge=RUST_DARK)
    s.slab([(0.08, -0.32), (0.50, -0.32), (0.70, 0.0), (0.50, 0.32), (0.08, 0.32)], 0.012, 0x9C8F72, (0, 0.074, 0), r)
    s.at()


@piece("pistol", held=True)
def pistol(s):
    """What whoever has no rifle shoots with, in the fist: the barrel along the forearm, down in a hanging hand, its top ahead."""
    s.box((0.045, -0.13, 0), (0.045, 0.30, 0.038), STEEL, bevel=0.008)
    s.box((-0.02, -0.02, 0), (0.12, 0.055, 0.036), WOOD_DARK, bevel=0.008)
    s.box((0.075, -0.25, 0), (0.02, 0.02, 0.014), RUST_DARK)


# ---------------------------------------------------------------- to a file

def material():
    mat = bpy.data.materials.new(MATERIAL)
    mat.use_nodes = True
    mat.use_backface_culling = True
    tree = mat.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    shader.inputs["Roughness"].default_value = 0.9
    shader.inputs["Metallic"].default_value = 0.0
    colours = tree.nodes.new("ShaderNodeVertexColor")
    colours.layer_name = "Color"
    tree.links.new(colours.outputs["Color"], shader.inputs["Base Color"])
    return mat


def build(name, collection, mat, rays=40):
    s = S.Shape(name)
    s.vary = 0.06
    PIECES[name][0](s)
    return s.object(collection, mat, ground=name not in ("tumbleweed", "pistol"), shade=0.7, rays=rays)


def bind(shapes):
    global S
    S = shapes


def generate(output_path, arguments, inputs):
    if arguments != {"schemaVersion": 1}:
        raise ValueError("wasteland field arguments must be {schemaVersion: 1}")
    bind(_Module(inputs.load_source("shapes")))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mat = material()
    pieces = {}
    for name in PIECES:
        obj = build(name, bpy.context.scene.collection, mat)
        points = [(p.co.x, p.co.z, -p.co.y) for p in obj.data.vertices]
        pieces[name] = {"triangles": len(obj.data.polygons), **PIECES[name][1],
                        "bounds": {"min": [round(min(p[i] for p in points), 4) for i in range(3)], "max": [round(max(p[i] for p in points), 4) for i in range(3)]}}
        obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=False, export_normals=True, export_tangents=False,
        export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_animations=False, export_skins=False, export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
    return {"recipe": "wasteland-field-v1", "unit": "meter", "axes": "right-handed-y-up", "pieces": pieces}


class _Module:
    """The names of a declared input, as attributes."""

    def __init__(self, loaded):
        self.__dict__.update(loaded if isinstance(loaded, dict) else vars(loaded))
