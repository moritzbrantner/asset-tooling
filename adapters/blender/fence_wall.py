"""Fence and wall family: the Blender components of the connecting fence and wall kit (#143).

The family (docs/fence-wall-kit.md) builds an end, a straight, a corner, a tee and a cross per style, on a square grid,
so that any two connected pieces meet in the same edge loop at any quarter turn. Its parameters, seed groups, styles
and preview layouts are data (assets/recipes/fence-wall.json); the connection description, the assemblies and the
descriptor are TypeScript (src/fence-wall-recipe.ts, scripts/fence-wall-components.ts). This recipe is the Blender part,
one run per component, named by ``component``:

- ``piece``: one piece's geometry at quarter turn 0, untextured: a placeholder material ``fence-wall-<texture>``.
  Arguments are the piece's derived dimensions (``fenceWallPieceArguments``), never manifest keys.
- ``materials``: the style's textured material, ``fence-wall-wood`` or ``fence-wall-stone``: the Outpost kit's tileable
  wood or stone maps (``outpost.py``'s ``material``, 1 m per tile), tinted and weathered, on one quad. No geometry.

Frame of every piece: metres, glTF right-handed +Y up, the origin at the centre of its square cell on the ground, east
+X and north -Z. A port is the midpoint of a cell edge; the piece's arms run from its post or pier (or straight through)
to its ports. The connection rules every piece keeps:

- **No face on a port plane, nothing past the cell.** A rail, wall or cope stone ends open on the port plane, so two
  connected pieces meet in one shared edge loop: the style's port profile (``fenceWallProfile``).
- **Ports keep the profile exactly.** Only the cope stones between the ports are jittered (seed ``seed``); the stone a
  port cuts keeps its square section, and the two pieces either side lay one half each.
- **Textures continue across ports.** U runs along each arm's own axis (X or Z, signed), V up the sides and out from the
  centre line on top (top faces are split there), with 1 m tiles: a port sits a whole number of tiles from a cell's
  centre, so both pieces sample the same texel on the joint at any quarter turn.

No randomness beyond numpy's legacy ``RandomState`` with the declared seed, which is stable across numpy versions.
"""
import math
import re

import bmesh
import bpy
import numpy as np

COMPONENTS = ("piece", "materials")
STYLES = ("rail-fence", "stone-wall")
PIECES = ("end", "straight", "corner", "tee", "cross")
PORTS = {"end": ("east",), "straight": ("east", "west"), "corner": ("east", "north"), "tee": ("east", "north", "west"),
         "cross": ("east", "north", "west", "south")}
# glTF axes: the unit vector along each arm.
ARMS = {"east": (1.0, 0.0, 0.0), "north": (0.0, 0.0, -1.0), "west": (-1.0, 0.0, 0.0), "south": (0.0, 0.0, 1.0)}
SHARED = {"schemaVersion", "component", "style", "piece", "cell", "height", "sink", "cap"}
STYLE_ARGUMENTS = {"rail-fence": {"rails", "railHeight", "railDepth", "post"},
                   "stone-wall": {"base", "top", "copingHeight", "copingWidth", "stones", "pier", "seed"}}
MATERIAL_ARGUMENTS = {"schemaVersion", "component", "style", "texture", "tint", "weathering"}
TEXTURES = {"rail-fence": "wood", "stone-wall": "stone"}
HEX = re.compile(r"^#[0-9a-f]{6}$")
CAP_OVERHANG = 0.05      # a pier cap's reach past its pier, each side (src/fence-wall-recipe.ts's CAP_OVERHANG)
CAP_RISE = 0.06          # how far a pier cap stands above the coping
STONE_GAP = 0.012        # the joint between cope stones
KIT = {"common": None, "outpost": None}


def k(name):
    return KIT["common"][name]


def material_name(texture):
    return f"fence-wall-{texture}"


# ---------------------------------------------------------------- validation

def number(value, low, high, label):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not low <= value <= high:
        raise ValueError(f"fence-wall {label} must be a number in [{low}, {high}]")
    return float(value)


def validate(arguments, inputs):
    if not isinstance(arguments, dict) or arguments.get("schemaVersion") != 1 or arguments.get("component") not in COMPONENTS:
        raise ValueError("fence-wall arguments must be {schemaVersion: 1, component: piece | materials, ...}")
    if arguments["component"] == "materials":
        if set(arguments) != MATERIAL_ARGUMENTS:
            raise ValueError(f"fence-wall materials take exactly {sorted(MATERIAL_ARGUMENTS)}")
        if set(inputs) != {"common", "outpost"}:
            raise ValueError("fence-wall materials take exactly the inputs common and outpost")
        if arguments["style"] not in STYLES or arguments["texture"] != TEXTURES[arguments["style"]]:
            raise ValueError("fence-wall materials: the texture is the style's (wood for rail-fence, stone for stone-wall)")
        if not isinstance(arguments["tint"], str) or not HEX.match(arguments["tint"]):
            raise ValueError("fence-wall materials: tint is #rrggbb sRGB")
        number(arguments["weathering"], 0, 1, "weathering")
        return
    style = arguments.get("style")
    if style not in STYLES:
        raise ValueError("fence-wall style is rail-fence or stone-wall")
    if set(arguments) != SHARED | STYLE_ARGUMENTS[style]:
        raise ValueError(f"fence-wall {style} pieces take exactly {sorted(SHARED | STYLE_ARGUMENTS[style])}")
    if set(inputs) != {"common"}:
        raise ValueError("fence-wall pieces take exactly the input common")
    if arguments["piece"] not in PIECES:
        raise ValueError(f"fence-wall piece is one of {', '.join(PIECES)}")
    if arguments["cap"] not in ("flat", "pitched"):
        raise ValueError("fence-wall cap is flat or pitched")
    cell = number(arguments["cell"], 1, 4, "cell")
    if cell != round(cell):
        raise ValueError("fence-wall cell is a whole number of metres, so textures continue across ports")
    height = number(arguments["height"], 0.6, 2, "height")
    number(arguments["sink"], 0, 0.3, "sink")
    centre = arguments["post" if style == "rail-fence" else "pier"]
    if centre is None:
        if arguments["piece"] != "straight":
            raise ValueError("fence-wall: only a straight may stand without a post or pier")
    else:
        number(centre, 0.05, cell / 2, "post or pier width")
    if style == "rail-fence":
        rails = arguments["rails"]
        if isinstance(rails, bool) or not isinstance(rails, int) or not 1 <= rails <= 3:
            raise ValueError("fence-wall rails is an integer 1..3")
        rail_height = number(arguments["railHeight"], 0.04, 0.3, "railHeight")
        depth = number(arguments["railDepth"], 0.03, 0.2, "railDepth")
        if rails * rail_height > height / 2 or (centre is not None and depth > centre):
            raise ValueError("fence-wall rails must fit half the post's height and be no deeper than the post")
    else:
        base = number(arguments["base"], 0.3, 1.2, "base")
        top = number(arguments["top"], 0.2, 1, "top")
        cope_height = number(arguments["copingHeight"], 0.1, 0.4, "copingHeight")
        cope_width = number(arguments["copingWidth"], 0.2, 1.2, "copingWidth")
        stones = arguments["stones"]
        if isinstance(stones, bool) or not isinstance(stones, int) or not 2 <= stones <= 12:
            raise ValueError("fence-wall stones is an integer 2..12")
        seed = arguments["seed"]
        if isinstance(seed, bool) or not isinstance(seed, int) or not 0 <= seed < 2**32:
            raise ValueError("fence-wall seed is an unsigned 32-bit integer")
        if top > base or cope_width < top or cope_height > height - 0.3 or (centre is not None and centre < base):
            raise ValueError("fence-wall: the top no thicker than the base, a coping covering the top, a pier at least the base")


# ---------------------------------------------------------------- geometry (glTF frame)

class Mesh:
    """Faces in glTF axes, each with its own vertices (flat shading) and per-corner UVs."""

    def __init__(self):
        self.faces = []

    def face(self, points, uvs, outward):
        points = [tuple(float(c) for c in p) for p in points]
        a, b, c = (np.array(points[i]) for i in range(3))
        normal = np.cross(b - a, c - a)
        if float(np.dot(normal, np.array(outward, dtype=float))) < 0:
            points, uvs = points[::-1], uvs[::-1]
        self.faces.append((points, [tuple(float(x) for x in uv) for uv in uvs]))

    def to_object(self, name, material):
        mesh = bpy.data.meshes.new(f"{name}-geometry")
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        mesh.materials.append(material)
        bm = bmesh.new()
        uv = bm.loops.layers.uv.new("UVMap")
        for points, uvs in self.faces:
            face = bm.faces.new([bm.verts.new(k("to_blender")(p)) for p in points])
            face.material_index = 0
            for loop, coord in zip(face.loops, uvs):
                loop[uv].uv = coord
        bm.to_mesh(mesh)
        bm.free()
        return obj


def along(arm, t, w, y):
    """A point ``t`` along ``arm`` from the centre, ``w`` across it (up x arm) and ``y`` up."""
    a = ARMS[arm]
    s = (a[2], 0.0, -a[0])
    return (a[0] * t + s[0] * w, y, a[2] * t + s[2] * w)


def u_of(arm, point):
    """U: the arm's own coordinate (X or Z, signed): a port lies a whole number of 1 m tiles from the centre."""
    return point[0] if ARMS[arm][0] else point[2]


def prism(mesh, arm, t0, t1, section, ends=(False, False), top_split=True, bottom=True):
    """A prism along ``arm`` from ``t0`` to ``t1`` over ``section`` = (w0 at y0, w1 at y1): a box, or a trapezoid
    whose sides lean in (a battered wall). Its top (and bottom) is split on the centre line, so V there runs out from
    it. ``ends`` closes the (t0, t1) ends; a port end is never closed."""
    (half0, y0), (half1, y1) = section
    a = ARMS[arm]
    s = (a[2], 0.0, -a[0])
    for side in (-1, 1):
        corners = [along(arm, t0, side * half0, y0), along(arm, t1, side * half0, y0), along(arm, t1, side * half1, y1), along(arm, t0, side * half1, y1)]
        mesh.face(corners, [(u_of(arm, p), p[1]) for p in corners], (side * s[0], 0.0, side * s[2]))
    for y, half, sign, enabled in ((y1, half1, 1, True), (y0, half0, -1, bottom)):
        if not enabled:
            continue
        if top_split:
            for side in (-1, 1):
                corners = [along(arm, t0, 0, y), along(arm, t1, 0, y), along(arm, t1, side * half, y), along(arm, t0, side * half, y)]
                mesh.face(corners, [(u_of(arm, p), abs(w)) for p, w in zip(corners, (0, 0, half, half))], (0, sign, 0))
        else:
            corners = [along(arm, t0, -half, y), along(arm, t1, -half, y), along(arm, t1, half, y), along(arm, t0, half, y)]
            mesh.face(corners, [(u_of(arm, p), w) for p, w in zip(corners, (-half, -half, half, half))], (0, sign, 0))
    for t, sign, enabled in ((t0, -1, ends[0]), (t1, 1, ends[1])):
        if not enabled:
            continue
        corners = [along(arm, t, -half0, y0), along(arm, t, half0, y0), along(arm, t, half1, y1), along(arm, t, -half1, y1)]
        mesh.face(corners, [(w, p[1]) for p, w in zip(corners, (-half0, half0, half1, -half1))], (a[0] * sign, 0, a[2] * sign))


def block(mesh, half, y0, y1, cap=None, rise=0.0, grain_up=False):
    """A square block about the vertical axis (a post, pier or cap slab), open at the bottom, with a flat top or a
    pyramid of ``rise`` on it. Planar UVs: U around and V up, or U up for a post's wood grain (``grain_up``)."""
    corners = [(-half, -half), (half, -half), (half, half), (-half, half)]
    for i in range(4):
        (x0, z0), (x1, z1) = corners[i], corners[(i + 1) % 4]
        quad = [(x0, y0, z0), (x1, y0, z1), (x1, y1, z1), (x0, y1, z0)]
        outward = ((x0 + x1) / 2, 0.0, (z0 + z1) / 2)
        along_edge = (lambda p: p[0]) if abs(x1 - x0) > abs(z1 - z0) else (lambda p: p[2])
        mesh.face(quad, [(p[1], along_edge(p)) if grain_up else (along_edge(p), p[1]) for p in quad], outward)
    if cap == "pitched":
        apex = (0.0, y1 + rise, 0.0)
        for i in range(4):
            (x0, z0), (x1, z1) = corners[i], corners[(i + 1) % 4]
            tri = [(x0, y1, z0), (x1, y1, z1), apex]
            mesh.face(tri, [(p[0], p[2]) for p in tri], ((x0 + x1) / 2, half, (z0 + z1) / 2))
    else:
        quad = [(x, y1, z) for x, z in corners]
        mesh.face(quad, [(p[0], p[2]) for p in quad], (0, 1, 0))


def rail_fence(a, mesh):
    cell, height, sink = a["cell"], a["height"], a["sink"]
    half_cell, post = cell / 2, a["post"]
    if post is not None:
        block(mesh, post / 2, -sink, height, a["cap"], rise=post * 0.45, grain_up=True)
    depth = a["railDepth"] / 2
    for i in range(1, a["rails"] + 1):
        centre = height * i / (a["rails"] + 1)
        section = ((depth, centre - a["railHeight"] / 2), (depth, centre + a["railHeight"] / 2))
        if post is None:
            # A straight without a post: each rail runs through from the west port to the east one.
            prism(mesh, "east", -half_cell, half_cell, section)
            continue
        for arm in PORTS[a["piece"]]:
            prism(mesh, arm, post / 2, half_cell, section)


def stone_wall(a, mesh):
    cell, height, sink = a["cell"], a["height"], a["sink"]
    half_cell, pier = cell / 2, a["pier"]
    under = height - a["copingHeight"]
    body = ((a["base"] / 2, -sink), (a["top"] / 2, under))
    state = np.random.RandomState(a["seed"])
    length = half_cell / a["stones"]
    cap_face = 0.0
    if pier is not None:
        block(mesh, pier / 2, -sink, under)
        cap_half = pier / 2 + CAP_OVERHANG
        block(mesh, cap_half, under, height + CAP_RISE, a["cap"], rise=pier * 0.3)
        cap_face = cap_half
    runs = [("east", -half_cell)] if pier is None else [(arm, pier / 2) for arm in PORTS[a["piece"]]]
    for arm, start in runs:
        prism(mesh, arm, start, half_cell, body, bottom=False)
        # Cope stones centred every `length` from the port inwards (one on each port, cut in half by it), so a stone
        # lies across every joint and both pieces lay half of it. Only the ports' stones keep the profile exactly.
        stop = -half_cell if pier is None else cap_face
        index = 0
        while True:
            centre = half_cell - index * length
            lo, hi = centre - (length - STONE_GAP) / 2, centre + (length - STONE_GAP) / 2
            # The outer port's stone (the first), and on a straight without a pier the far port's (the last).
            outer, far = index == 0, pier is None and abs(centre + half_cell) < 1e-9
            if outer:
                hi = half_cell
            if far:
                lo = -half_cell
            if hi <= stop + 1e-9:
                break
            if lo < stop:
                if hi - stop < length / 4:
                    break
                lo = stop
            if outer or far:
                h, w = a["copingHeight"], a["copingWidth"] / 2
            else:
                h = a["copingHeight"] * (1 + (state.rand() - 0.5) * 0.16)
                w = a["copingWidth"] / 2 * (1 + (state.rand() - 0.5) * 0.1)
            prism(mesh, arm, lo, hi, ((w, under), (w, under + h)), ends=(not far, not outer))
            index += 1
            if far:
                break


def triangle_count(obj):
    return sum(len(p.vertices) - 2 for p in obj.data.polygons)


def port_points(obj, cell):
    """Every vertex on each port plane, glTF axes, rounded to 1e-6: what the connection component checks."""
    points = {arm: set() for arm in ARMS}
    for v in obj.data.vertices:
        p = (v.co.x, v.co.z, -v.co.y)
        for arm, (ax, _, az) in ARMS.items():
            if abs(p[0] * ax + p[2] * az - cell / 2) < 1e-5:
                points[arm].add(tuple(round(c, 6) + 0.0 for c in p))
    return {arm: sorted(list(p) for p in pts) for arm, pts in points.items() if pts}


def placeholder(texture):
    mat = bpy.data.materials.new(material_name(texture))
    mat.use_nodes = True
    mat.use_backface_culling = True
    return mat


def export(output_path, objects, tangents):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True,
        export_normals=True, export_tangents=tangents, export_vertex_color="NONE", export_animations=False, export_skins=False,
        export_morph=False, export_cameras=False, export_lights=False, export_extras=False)


def srgb(hex_colour):
    return tuple(int(hex_colour[i:i + 2], 16) / 255 for i in (1, 3, 5))


def materials(arguments):
    """The style's material: outpost.py's ``material`` for its texture at the weathering, with the tint as its base-colour
    factor, renamed ``fence-wall-<texture>`` (its images too)."""
    outpost = KIT["outpost"]
    texture = arguments["texture"]
    table = outpost["MATERIALS"]
    _, metallic, roughness, maps = table[texture]
    table[texture] = (srgb(arguments["tint"]), metallic, roughness, maps)
    outpost["WEAR"] = float(arguments["weathering"])
    mat = outpost["material"](texture)
    mat.name = material_name(texture)
    for node in mat.node_tree.nodes:
        if node.type == "TEX_IMAGE" and node.image:
            node.image.name = node.image.name.split("@")[0].replace("outpost-", "fence-wall-")
    return mat


def quad(name, mat):
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    mesh.materials.append(mat)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    face = bm.faces.new([bm.verts.new(k("to_blender")(p)) for p in ((0, 0, 0), (1, 0, 0), (1, 0, -1), (0, 0, -1))])
    for loop, coord in zip(face.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        loop[uv].uv = coord
    bm.to_mesh(mesh)
    bm.free()
    return obj


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    KIT["common"] = inputs.load_source("common")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for collection in (bpy.data.meshes, bpy.data.materials):
        for item in list(collection):
            collection.remove(item)
    if arguments["component"] == "materials":
        KIT["outpost"] = inputs.load_source("outpost")
        KIT["outpost"]["use_common"](KIT["common"])
        mat = materials(arguments)
        obj = quad(f"fence-wall.{arguments['style']}.materials", mat)
        export(output_path, [obj], False)
        images = sorted(n.image.name for n in mat.node_tree.nodes if n.type == "TEX_IMAGE" and n.image)
        return {"recipe": "fence-wall-v1", "component": "materials", "style": arguments["style"], "materials": [mat.name], "images": images,
                "tint": arguments["tint"], "weathering": arguments["weathering"]}
    mesh = Mesh()
    (rail_fence if arguments["style"] == "rail-fence" else stone_wall)(arguments, mesh)
    texture = TEXTURES[arguments["style"]]
    obj = mesh.to_object(f"fence-wall.{arguments['style']}.{arguments['piece']}", placeholder(texture))
    bpy.context.view_layer.update()
    gltf = [(v.co.x, v.co.z, -v.co.y) for v in obj.data.vertices]
    bounds = {"min": [round(min(p[i] for p in gltf), 6) + 0.0 for i in range(3)], "max": [round(max(p[i] for p in gltf), 6) + 0.0 for i in range(3)]}
    half = arguments["cell"] / 2
    if any(abs(p[0]) > half + 1e-6 or abs(p[2]) > half + 1e-6 for p in gltf):
        raise ValueError("fence-wall: a piece crossed its cell's boundary")
    export(output_path, [obj], False)
    return {"recipe": "fence-wall-v1", "component": "piece", "style": arguments["style"], "piece": arguments["piece"],
            "triangleCount": triangle_count(obj), "faces": len(obj.data.polygons), "bounds": bounds, "materials": [material_name(texture)],
            "ports": port_points(obj, arguments["cell"])}
