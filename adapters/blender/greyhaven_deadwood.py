"""Greyhaven deadwood (docs/greyhaven-deadwood.md, #573, #1495): fallen logs, stumps, an upturned root plate and branches
for the floor of the Greyhaven woods, built high to low.

Every piece has a detailed source, a game mesh cut from it to the piece's budget, and that source baked onto the game
mesh's own UVs by ``lod_bake.py`` (colour, object-space normals, roughness and occlusion). A last run (``part`` ``atlas``)
packs the pieces' maps into one atlas. The sources are, by ``kind``:

* ``scan``: a CC0 Poly Haven scan of a fallen trunk, read, graded and cut by ``rock_scan.py`` as the scanned rocks are;
* ``tube``: a trunk no free scan fits (the hollow log and the stumps): a dense sculpt under a CC0 Poly Haven bark, whose
  height map moves the surface, with patches where the bark has come off and ends torn into splinters;
* ``plate``: a lumpy disc of the soil scan with roots and a trunk stub made as ``tube``s;
* ``branches``: scanned branches laid in a pile or a scatter. They are cut, not baked: each keeps the scan's own UVs, and
  the two pieces share the scan's own maps (tangent-space normals) instead of a cell of the atlas.

Moss is part of the source: it thickens the surface where it lies on top (``moss_field``) and takes the moss scan's colour, so
it bakes with an edge and a height of its own.

The arguments are ``part``: a piece of ``CELLS`` or ``atlas``. Blender coordinates are Z up; the GLB is exported +Y up. The
noise is hashed (``high_to_low.py``) and every random choice is seeded.
"""
import math
import random

import bmesh
import bpy
import numpy as np

RECIPE = "greyhaven-deadwood-v2"
BURY = 0.25  # metres of stump and root plate below the ground
CELL = 0.007  # metres between a sculpt's points: finer relief comes from the bark's normal map
REMESH = 0.014  # metres: the voxels of that surface
CAGE, RAY = 0.035, 0.08  # metres: how far outside the game mesh the bake's rays start, and how far they go
SAMPLES = 4  # per texel of the bake
MARGIN = 4  # texels between a bake's islands
INSIDE = 0.5  # a hollow's dark inside takes half the texels a metre
CHART = 1.2  # metres: the longest chart of a game mesh's UVs, so a long log packs into a square
OCCLUSION, OCCLUSION_LEAST = 0.8, 0.3  # the power of the baked occlusion that darkens the colour, and its darkest

# Mean colours (sRGB) the scans are graded to, near the standing trees' bark.
OAK_BARK, PINE_BARK, BRANCH = 0x6F6354, 0x6B594A, 0x6E6357
BARE, HEART, ROTTEN = 0x8C7D69, 0x7A6248, 0x4A3727
SOIL, MOSS = 0x6E5440, 0x4E5A31
SOIL_TILE, MOSS_TILE = 1.3, 0.8  # metres per repeat

# A bark: its inputs, the metres one repeat covers along and round the trunk, how far its height map moves the surface.
BARKS = {
    "oak": {"tile": 1.0, "depth": 0.03, "colour": OAK_BARK},
    "pine": {"tile": 1.0, "depth": 0.022, "colour": PINE_BARK},
}
# Per piece: ``edge`` is its cell in the atlas (texels), ``triangles`` its full detail, ``moss`` how much of its top the
# moss takes (0 to 1). Lengths in metres. A scan is turned about X, then Y, by ``tilt`` (degrees) to the pose it
# would come to rest in, and sunk by ``sink``.
CELLS = {
    "log-oak": {"kind": "scan", "scan": "dead_tree_trunk_02", "member": "dead_tree_trunk_02", "seed": 5731, "length": 4.8, "tilt": (210, -6), "sink": 0.14,
                "colour": OAK_BARK, "moss": 0.5, "triangles": 1900, "edge": 1024},
    "log-pine": {"kind": "scan", "scan": "dead_tree_trunk", "member": "dead_tree_trunk", "seed": 5732, "length": 5.6, "tilt": (0, 0), "sink": 0.06,
                 "colour": PINE_BARK, "moss": 0.42, "triangles": 1700, "edge": 1024},
    "log-hollow": {"kind": "tube", "seed": 5733, "length": 3.4, "radius": 0.44, "taper": 0.88, "bend": 0.12, "lump": 0.07, "bark": "oak", "bare": 0.35, "hollow": 0.72,
                   "jag": 0.5, "stubs": 2, "moss": 0.55, "triangles": 1960, "edge": 1024},
    "stump-oak": {"kind": "tube", "stands": True, "seed": 5734, "length": 0.5, "radius": 0.42, "taper": 0.93, "lump": 0.06, "bark": "oak", "bare": 0.2, "roots": 5,
                  "jag": 0.75, "moss": 0.5, "triangles": 1800, "edge": 512},
    "stump-pine": {"kind": "tube", "stands": True, "seed": 5735, "length": 0.62, "radius": 0.27, "taper": 0.9, "lump": 0.05, "bark": "pine", "bare": 0.3, "roots": 4,
                   "jag": 1.25, "moss": 0.42, "triangles": 1500, "edge": 512},
    "root-plate": {"kind": "plate", "seed": 5736, "width": 2.7, "height": 2.3, "thick": 0.32, "roots": 34, "trunk": {"radius": 0.36, "length": 1.15},
                   "moss": 0.42, "triangles": 2600, "edge": 512},
    "branch-pile": {"kind": "branches", "seed": 5737, "count": 19, "spread": (0.95, 0.7), "heap": 0.42, "length": (0.9, 2.1), "triangles": 1950, "edge": 512},
    "branches-scatter": {"kind": "branches", "seed": 5738, "count": 11, "spread": (1.5, 1.0), "heap": 0.0, "length": (0.5, 1.5), "triangles": 1000, "edge": 512},
}
SCANS = ("dead_tree_trunk_02", "dead_tree_trunk", "dry_branches_medium_01")
BRANCHES = ("dry_branches_medium_01", tuple(f"dry_branches_medium_01_{c}" for c in "abc"))
ATLAS = "atlas"
ATLAS_EDGE = 2048
# Top-left pixels of each piece's cell. The branches are turned copies of one scan: they keep its maps, outside the atlas.
ATLAS_RECTS = {
    "log-oak": (0, 0), "log-pine": (1024, 0), "log-hollow": (0, 1024), "stump-oak": (1024, 1024), "stump-pine": (1536, 1024),
    "root-plate": (1024, 1536),
}
BAKED = {part: cfg for part, cfg in CELLS.items() if cfg["kind"] != "branches"}  # the atlas's pieces, first in ``CELLS``
MODULES = {"outcrop", "scan", "relief", "bake", "limestone", "trees"}
INPUTS = MODULES | {"mossColour", "soilColour"} | {f"{bark}{kind}" for bark in BARKS for kind in ("Colour", "Height", "Normal", "Rough")} | {
    f"scan:{scan}:{file}" for scan in SCANS for file in ("gltf", "bin", "diff", "normal", "arm")}
ATLAS_INPUTS = MODULES | {f"{kind}{i}" for kind in ("colour", "normal", "rough") for i in range(len(BAKED))}
COLLISION_TRIANGLES = 120
COLLISION_SIDES = 8


def validate(arguments, inputs):
    if type(arguments) is not dict or set(arguments) != {"schemaVersion", "part"} or arguments["schemaVersion"] != 1:
        raise ValueError("greyhaven deadwood arguments must be {schemaVersion: 1, part}")
    if arguments["part"] != ATLAS and arguments["part"] not in CELLS:
        raise ValueError(f"greyhaven deadwood part must be one of {', '.join(CELLS)} or {ATLAS}")
    expected = ATLAS_INPUTS if arguments["part"] == ATLAS else INPUTS
    if set(inputs) != expected:
        raise ValueError(f"greyhaven deadwood takes exactly the inputs {', '.join(sorted(expected))}")


class Kit:
    """The recipes this one builds on, by declared input: the outcrops' materials (``o``), the scans (``rs``), hashed noise
    (``relief``), the bake, the rocks' small mesh steps and the trees' root flare."""

    def __init__(self, inputs, collection):
        self.inputs, self.collection = inputs, collection
        self.o, self.rs, self.relief, self.bake, self.limestone, self.trees = (
            inputs.load_source(name) for name in ("outcrop", "scan", "relief", "bake", "limestone", "trees"))
        self.fbm, self.smoothstep = self.relief["fbm"], self.relief["smoothstep"]

    def linear(self, colour):
        return self.o["srgb_to_linear"](np.array([(colour >> shift & 255) / 255 for shift in (16, 8, 0)]))


# ------------------------------------------------------------------------------------------------------ moss and shade


def moss_field(kit, points, up, amount, seed):
    """How much moss lies at each point (0 to 1): on what faces up, in patches, more of them with ``amount``."""
    patches = 0.75 * kit.fbm(points, 1.3, 3, seed) + 0.4 * kit.fbm(points, 5.0, 3, seed + 1)
    return kit.smoothstep(0.0, 0.3, 0.85 * (up - 0.45) + 0.75 * patches + 1.6 * (amount - 0.5)) * kit.smoothstep(-0.05, 0.3, up)


def finish_source(kit, obj, amount, seed, dark=None):
    """Lay moss on a source: it stands a centimetre or two proud in small cushions. Then write its ``Mask``: the share of
    ``Wood``'s colour already in R, moss in B, and in A the shade near the ground, underneath and (``dark``) inside."""
    mesh = obj.data
    count = len(mesh.vertices)
    points, normals = np.empty(count * 3), np.empty(count * 3)
    mesh.vertices.foreach_get("co", points)
    mesh.vertices.foreach_get("normal", normals)
    points, normals = points.reshape(-1, 3), normals.reshape(-1, 3)
    moss = moss_field(kit, points, normals[:, 2], amount, seed)
    if dark is not None:
        moss = moss * (1 - dark)
    cushions = 0.5 + 0.5 * kit.fbm(points, 28.0, 2, seed + 2)
    mesh.vertices.foreach_set("co", (points + normals * (moss * (0.005 + 0.013 * cushions))[:, None]).ravel())
    ground = 0.55 * (1 - kit.smoothstep(-0.02, 0.3, points[:, 2]))
    under = 0.3 * np.clip(-normals[:, 2], 0, 1)
    shade = 1 - (1 - ground) * (1 - under) * (1 - (0 if dark is None else 0.8 * dark))
    attribute = mesh.color_attributes.get("Mask")
    data = np.zeros(count * 4, dtype=np.float32)
    if attribute:
        attribute.data.foreach_get("color", data)
    else:
        attribute = mesh.color_attributes.new("Mask", "FLOAT_COLOR", "POINT")
    data = data.reshape(-1, 4)
    data[:, 2], data[:, 3] = moss, np.clip(shade, 0, 1)
    attribute.data.foreach_set("color", data.ravel())
    mesh.update()


def add_moss(kit, material):
    """Lay the moss scan over whatever ``material`` shows, by its ``Mask``'s B with a frayed edge, and flatten the wood's own
    relief beneath it."""
    tree = material.node_tree
    links = tree.links
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")

    def math_node(operation, a, b):
        node = tree.nodes.new("ShaderNodeMath")
        node.operation = operation
        for socket, value in zip(node.inputs, (a, b)):
            if isinstance(value, (int, float)):
                socket.default_value = value
            else:
                links.new(value, socket)
        return node.outputs[0]

    mask = tree.nodes.new("ShaderNodeVertexColor")
    mask.layer_name = "Mask"
    parts = tree.nodes.new("ShaderNodeSeparateColor")
    links.new(mask.outputs["Color"], parts.inputs["Color"])
    coordinates = tree.nodes.new("ShaderNodeTexCoord")
    grain = tree.nodes.new("ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value = 60.0
    grain.inputs["Detail"].default_value = 3.0
    links.new(coordinates.outputs["Object"], grain.inputs["Vector"])
    frayed = math_node("ADD", parts.outputs[2], math_node("MULTIPLY", math_node("SUBTRACT", grain.outputs[0], 0.5), 1.1))
    edge = tree.nodes.new("ShaderNodeMapRange")
    edge.interpolation_type = "SMOOTHSTEP"
    edge.inputs["From Min"].default_value, edge.inputs["From Max"].default_value = 0.34, 0.56
    links.new(frayed, edge.inputs["Value"])
    cover = edge.outputs["Result"]
    moss = kit.o["graded"](tree, kit.inputs["mossColour"], MOSS_TILE, MOSS)
    # Cushions are light on top and dark between.
    tone = tree.nodes.new("ShaderNodeMapRange")
    tone.inputs["From Min"].default_value, tone.inputs["From Max"].default_value = 0.35, 0.7
    tone.inputs["To Min"].default_value, tone.inputs["To Max"].default_value = 0.6, 1.25
    links.new(grain.outputs[0], tone.inputs["Value"])
    lit = tree.nodes.new("ShaderNodeVectorMath")
    lit.operation = "SCALE"
    links.new(moss, lit.inputs[0])
    links.new(tone.outputs["Result"], lit.inputs["Scale"])
    links.new(kit.o["mix"](tree, cover, bsdf.inputs["Base Color"].links[0].from_socket, lit.outputs["Vector"]), bsdf.inputs["Base Color"])
    normal = next(n for n in tree.nodes if n.type == "NORMAL_MAP")
    strength = math_node("SUBTRACT", 1.0, cover)
    links.new(math_node("MULTIPLY", strength, math_node("SUBTRACT", 1.0, parts.outputs[0])) if "wood" in material else strength, normal.inputs["Strength"])
    return material


def shaded(tree, colour, alpha):
    """``colour`` darkened towards ``alpha`` 1, as the outcrops' and scans' materials darken by their ``Mask``."""
    node = tree.nodes.new("ShaderNodeMix")
    node.data_type, node.blend_type = "RGBA", "MULTIPLY"
    node.inputs[7].default_value = (0.18, 0.17, 0.16, 1)
    tree.links.new(alpha, node.inputs["Factor"])
    tree.links.new(colour, node.inputs[6])
    return node.outputs[2]


def bark_material(kit, bark):
    """A sculpt's bake source: the bark scan on the trunk's own UVs, and the ``Wood`` colour where the ``Mask``'s R is 1
    (bare wood, a torn end, a rotten inside)."""
    material = bpy.data.materials.new(f"bark_{bark}")
    material.use_nodes = True
    material["wood"] = True
    tree = material.node_tree
    links = tree.links
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    texture = kit.rs["_uv_texture"]
    colour = texture(tree, kit.inputs[f"{bark}Colour"], True)
    grade = tree.nodes.new("ShaderNodeMix")
    grade.data_type, grade.blend_type = "RGBA", "MULTIPLY"
    grade.inputs["Factor"].default_value = 1.0
    grade.inputs[7].default_value = (*(kit.linear(BARKS[bark]["colour"]) / kit.o["mean_linear"](colour.image)).tolist(), 1)
    links.new(colour.outputs["Color"], grade.inputs[6])
    mask, wood = (tree.nodes.new("ShaderNodeVertexColor") for _ in range(2))
    mask.layer_name, wood.layer_name = "Mask", "Wood"
    parts = tree.nodes.new("ShaderNodeSeparateColor")
    links.new(mask.outputs["Color"], parts.inputs["Color"])
    links.new(shaded(tree, kit.o["mix"](tree, parts.outputs[0], grade.outputs[2], wood.outputs["Color"]), mask.outputs["Alpha"]), bsdf.inputs["Base Color"])
    rough = tree.nodes.new("ShaderNodeSeparateColor")  # a plain roughness map, or green of occlusion, roughness and metal
    links.new(texture(tree, kit.inputs[f"{bark}Rough"], False).outputs["Color"], rough.inputs["Color"])
    links.new(rough.outputs["Green"], bsdf.inputs["Roughness"])
    normal = tree.nodes.new("ShaderNodeNormalMap")
    normal.uv_map = "UVMap"
    links.new(texture(tree, kit.inputs[f"{bark}Normal"], False).outputs["Color"], normal.inputs["Color"])
    links.new(normal.outputs["Normal"], bsdf.inputs["Normal"])
    return add_moss(kit, material)


def soil_material(kit):
    """The root plate's earth: the forest ground scan, mostly without its leaves' colours."""
    material = bpy.data.materials.new("soil")
    material.use_nodes = True
    tree = material.node_tree
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    earth = kit.o["graded"](tree, kit.inputs["soilColour"], SOIL_TILE, SOIL)
    grey = tree.nodes.new("ShaderNodeHueSaturation")
    grey.inputs["Saturation"].default_value = 0.55
    tree.links.new(earth, grey.inputs["Color"])
    mask = tree.nodes.new("ShaderNodeVertexColor")
    mask.layer_name = "Mask"
    tree.links.new(shaded(tree, grey.outputs["Color"], mask.outputs["Alpha"]), bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.95
    bump = tree.nodes.new("ShaderNodeNormalMap")
    tree.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return add_moss(kit, material)


# -------------------------------------------------------------------------------------------------------- sculpted wood


class Heights:
    """A bark's height map, 0 to 1 about its mean, sampled with wrapping."""

    def __init__(self, path):
        image = bpy.data.images.load(path, check_existing=True)
        width, height = image.size
        data = np.empty(width * height * 4, dtype=np.float32)
        image.pixels.foreach_get(data)
        self.map = data.reshape(height, width, 4)[..., 0].astype(float)
        low, high = np.percentile(self.map, (2, 98))
        self.map = np.clip((self.map - low) / (high - low), 0, 1) - np.clip((self.map.mean() - low) / (high - low), 0, 1)

    def at(self, u, v):
        rows, columns = self.map.shape
        x, y = u * columns - 0.5, v * rows - 0.5
        i, j = np.floor(x).astype(int), np.floor(y).astype(int)
        fx, fy = x - i, y - j
        read = lambda a, b: self.map[b % rows, a % columns]
        return (read(i, j) * (1 - fx) + read(i + 1, j) * fx) * (1 - fy) + (read(i, j + 1) * (1 - fx) + read(i + 1, j + 1) * fx) * fy


class Surface:
    """Grids of points gathered into one mesh, with the ``Mask``'s R (own colour) and ``Wood`` per point."""

    def __init__(self):
        self.points, self.uvs, self.own, self.wood, self.dark, self.faces, self.count = [], [], [], [], [], [], 0

    def grid(self, points, uvs, own, wood, dark, flip=False):
        """Add a (rows, columns) grid of points as quads; every array broadcasts to the grid."""
        rows, columns = points.shape[:2]
        index = np.arange(rows * columns).reshape(rows, columns) + self.count
        quads = np.stack([index[:-1, :-1], index[:-1, 1:], index[1:, 1:], index[1:, :-1]], -1).reshape(-1, 4)
        self.faces.append(quads[:, ::-1] if flip else quads)
        flat = lambda a, k: np.broadcast_to(a, (rows, columns, k) if k else (rows, columns)).reshape((-1, k) if k else -1)
        for store, value, k in ((self.points, points, 3), (self.uvs, uvs, 2), (self.own, own, 0), (self.wood, wood, 3), (self.dark, dark, 0)):
            store.append(flat(value, k))
        self.count += rows * columns

    def object(self, name, material, collection):
        points, uvs, wood = (np.concatenate(a) for a in (self.points, self.uvs, self.wood))
        own, dark, faces = np.concatenate(self.own), np.concatenate(self.dark), np.concatenate(self.faces)
        mesh = bpy.data.meshes.new(name)
        mesh.vertices.add(len(points))
        mesh.vertices.foreach_set("co", points.ravel())
        mesh.loops.add(faces.size)
        mesh.polygons.add(len(faces))
        mesh.loops.foreach_set("vertex_index", faces.ravel())
        mesh.polygons.foreach_set("loop_start", np.arange(len(faces)) * 4)
        mesh.update(calc_edges=True)
        mesh.uv_layers.new(name="UVMap").data.foreach_set("uv", uvs[faces.ravel()].ravel())
        mask = np.stack([own, dark, np.zeros(len(own)), np.zeros(len(own))], -1)
        for attribute, values in (("Mask", mask), ("Wood", np.concatenate([wood, np.ones((len(wood), 1))], -1))):
            mesh.color_attributes.new(attribute, "FLOAT_COLOR", "POINT").data.foreach_set("color", values.astype(np.float32).ravel())
        mesh.polygons.foreach_set("use_smooth", np.ones(len(faces), dtype=bool))
        mesh.materials.append(material)
        # Close the seam round the trunk, where the rings meet the ends, and an end's middle; the UVs stay per corner.
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-6)
        bm.to_mesh(mesh)
        bm.free()
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        collection.objects.link(obj)
        return obj


def shards(kit, x, y, radius, jag, seed):
    """How far a torn end stands out (m) at each point of the cross-section: splinters of random length, longest on one
    side, each sloping off, with fibres on them. The second value is a splinter's own tone, 0 to 1."""
    points = np.stack([x, y, np.zeros_like(x)], -1).reshape(-1, 3)
    warped = points + 0.05 * radius * np.stack([kit.fbm(points, 6 / radius, 2, seed + k) for k in range(3)], -1)
    first, second, tone = kit.relief["cells"](warped * (1, 1, 0) + (0, 0, 0.31), 0.3 * radius, seed)
    long = kit.smoothstep(0.35, 1.0, tone) * jag * radius
    side = 0.5 + 0.5 * (points[:, 0] * math.cos(seed) + points[:, 1] * math.sin(seed)) / radius
    height = long * (0.25 + 0.75 * side) * (1 - 0.55 * first / (0.3 * radius)) + 0.12 * jag * radius * side
    height += 0.03 * radius * kit.fbm(points, 9 / radius, 2, seed + 5)
    height -= 0.05 * radius * (1 - kit.smoothstep(0.0, 0.03 * radius, second - first))
    return height.reshape(x.shape), tone.reshape(x.shape)


def end_grain(kit, x, y, radius, tone, seed):
    """A torn end's colour: growth rings round a darker heart, cracks from it, each splinter a little its own."""
    points = np.stack([x, y, np.zeros_like(x)], -1).reshape(-1, 3)
    r = (np.hypot(points[:, 0], points[:, 1]) / radius).reshape(x.shape)
    wobble = 0.06 * kit.fbm(points, 3 / radius, 3, seed + 7).reshape(x.shape)
    rings = 0.5 + 0.5 * np.cos((r + wobble) * radius / 0.017 * math.tau)
    angle = np.arctan2(y, x)
    cracks = np.zeros(x.shape)
    rng = random.Random(seed)
    for _ in range(8):
        at, reach = rng.uniform(-math.pi, math.pi), rng.uniform(0.4, 1.0)
        away = np.abs((angle - at + 0.25 * wobble * 10 + math.pi) % math.tau - math.pi) * np.maximum(r, 0.05) * radius
        cracks = np.maximum(cracks, (1 - kit.smoothstep(0.002, 0.007, away)) * (r < reach))
    heart, sap = kit.linear(HEART), kit.linear(BARE)
    colour = heart + (sap - heart) * kit.smoothstep(0.3, 0.85, r + wobble)[..., None]
    light = (0.62 + 0.3 * rings + 0.35 * (tone - 0.5)) * (0.5 + 0.5 * kit.smoothstep(0.0, 0.3, r)) * (1 - 0.65 * cracks)
    return colour * np.clip(light, 0.12, 1.3)[..., None]


def tube(kit, surface, cfg, axis, bark, heights, *, start="torn", end="torn", flare=None):
    """A trunk along ``axis(t)`` (t 0 to 1: the centre and two directions across, per point) of radius ``cfg['radius']``
    tapering to ``taper``: bark moved by its height map, bare patches (``bare``, a share), and each end ``torn``, ``flat``
    or ``open``. ``hollow`` is the inside's share of the radius, open at both ends."""
    seed, length, radius = cfg["seed"], cfg["length"], cfg["radius"]
    cell = cfg.get("cell", CELL)
    columns = max(24, math.ceil(math.tau * radius / cell))
    rows = max(8, math.ceil(length / cell))
    theta = np.linspace(0, math.tau, columns + 1)
    theta[-1] = 0.0  # the seam's two sides are the same points; the UVs run on
    turn = np.linspace(0, 1, columns + 1)
    cos, sin = np.cos(theta), np.sin(theta)
    jag, lump = cfg["jag"], cfg["lump"]
    taper = lambda t: 1 - (1 - cfg["taper"]) * t

    def radial(t, angle_cos, angle_sin):
        """The trunk's own shape before its bark: lumps and the root flare, as a share of the radius."""
        where = np.stack(np.broadcast_arrays(angle_cos * 1.1, angle_sin * 1.1, t * length / radius * 0.55), -1)
        shape = 1 + lump * 1.6 * kit.fbm(where.reshape(-1, 3), 1.0, 2, seed + 11).reshape(where.shape[:-1])
        return shape * taper(t) * (flare(t) if flare else 1)

    across = lambda share: (cos * radius * share, sin * radius * share)
    torn = {}
    for which, kind, at in (("start", start, 0.0), ("end", end, 1.0)):
        torn[which] = (lambda x, y, s=seed + (101 if which == "start" else 202): shards(kit, x, y, radius, jag, s)) if kind == "torn" else (
            lambda x, y: (np.zeros_like(x), np.full_like(x, 0.5)))
    lead, _ = torn["start"](*across(1.0))
    trail, _ = torn["end"](*across(1.0))
    t = np.linspace(0, 1, rows + 1)[:, None]
    along = -lead + t * (length + lead + trail)  # metres from the start; the ends' splinters stretch the rows

    def place(along_metres, x, y):
        centre, one, two = axis(along_metres / length)
        return centre + one * x[..., None] + two * y[..., None]

    # The outside: the wood, and the bark on it where it has not come off.
    repeats = max(1, round(math.tau * radius / BARKS[bark]["tile"]))
    u, v = np.broadcast_to(turn * repeats, along.shape), along / BARKS[bark]["tile"]
    share = np.clip(along / length, 0, 1)
    shape = radial(share, cos, sin)
    # Long, narrow patches: bark comes off along the trunk.
    where = np.stack(np.broadcast_arrays(cos * radius * 3.4, sin * radius * 3.4, along * 1.1), -1).reshape(-1, 3)
    patches = kit.fbm(where, 1.0, 5, seed + 21).reshape(along.shape)
    nearest_end = np.minimum(along + lead, length + trail - along) / radius
    if start != "torn":
        nearest_end = (length + trail - along) / radius
    # The bark goes first where the wood tore.
    bare = kit.smoothstep(0.0, 0.05, patches + (cfg["bare"] - 0.5) * 1.1 + 0.35 * (1 - kit.smoothstep(0.0, 0.5, nearest_end)))
    grain = np.stack(np.broadcast_arrays(cos * radius * 75, sin * radius * 75, along * 3.0), -1).reshape(-1, 3)
    fibres = kit.fbm(grain, 1.0, 2, seed + 31).reshape(along.shape)
    streaks = kit.fbm(grain * (0.12, 0.12, 0.4), 1.0, 3, seed + 32).reshape(along.shape)
    depth = min(BARKS[bark]["depth"], 0.1 * radius)
    bark_height = depth * (0.35 + heights.at(u, v))
    outer = radius * shape + (1 - bare) * bark_height + bare * (0.004 * fibres * min(1, radius / 0.3) - 0.2 * depth)
    silver = kit.linear(BARE) * np.clip(0.72 + 0.3 * fibres + 0.7 * streaks, 0.25, 1.3)[..., None]
    surface.grid(place(along, cos * outer, sin * outer), np.stack([u, v], -1), bare, silver, 0.0, flip=False)

    inner = None
    if cfg.get("hollow"):
        ridges = kit.fbm(np.stack(np.broadcast_arrays(cos * 5, sin * 5, along * 0.9), -1).reshape(-1, 3), 1.0, 4, seed + 41).reshape(along.shape)
        inner = radius * shape * cfg["hollow"] * (1 + 0.16 * ridges)
        depth_in = kit.smoothstep(0.0, 1.6, nearest_end)
        rotten = kit.linear(ROTTEN) * np.clip(0.9 + 1.1 * ridges, 0.25, 1.8)[..., None]
        surface.grid(place(along, cos * inner, sin * inner), np.stack([u, v], -1), 1.0, rotten, 0.35 + 0.65 * depth_in, flip=True)

    for which, kind, row in (("start", start, 0), ("end", end, -1)):
        if kind == "open":
            continue
        # From the rim to the middle (or the hollow's rim), on the torn surface.
        edge, stop = outer[row], (inner[row] if inner is not None else np.zeros(columns + 1))
        steps = max(4, math.ceil(float((edge - stop).max()) / cell))
        s = np.linspace(0, 1, steps + 1)[:, None]
        reach = edge + (stop - edge) * s
        x, y = cos * reach, sin * reach
        out, tone = torn[which](x * radius / np.maximum(edge, 1e-6), y * radius / np.maximum(edge, 1e-6))
        rim_out, _ = torn[which](*across(1.0))
        out = np.where(s == 0, rim_out, out)
        if inner is not None:
            out = out + (rim_out - out) * s  # the inside's rows end where the outside's do
        at = -out if which == "start" else length + out
        colour = end_grain(kit, x, y, radius, tone, seed + 51) if kind == "torn" else np.broadcast_to(kit.linear(ROTTEN), (*x.shape, 3))
        surface.grid(place(at, x, y), np.stack([np.broadcast_to(u[row], x.shape), np.broadcast_to(s, x.shape)], -1), 1.0, colour, 0.0, flip=which == "start")


def lying(cfg):
    """A log's axis along X, bowed sideways, each point sunk an eighth of its radius into the ground."""
    length, bend = cfg["length"], cfg["bend"]

    def axis(t):
        inside = np.clip(t, 0, 1)
        radius = cfg["radius"] * (1 - (1 - cfg["taper"]) * inside)
        centre = np.stack([(t - 0.5) * length, bend * np.sin(math.pi * inside) - bend / 2, radius * 0.86], -1)
        return centre, np.array([0.0, 0.0, -1.0]), np.array([0.0, 1.0, 0.0])
    return axis


def standing(cfg):
    """A stump's axis: up from ``BURY`` below the ground, leaning a little."""
    rng = random.Random(cfg["seed"])
    lean = np.array([rng.uniform(-0.07, 0.07), rng.uniform(-0.07, 0.07), 1.0])

    def axis(t):
        return (t * cfg["length"])[..., None] * lean + (0, 0, -BURY), np.array([1.0, 0.0, 0.0]), np.array([0.0, 1.0, 0.0])
    return axis


def between(path, radii):
    """An axis through ``path``'s points (n, 3), with directions across that do not twist."""
    path = np.asarray(path, dtype=float)
    knots = np.linspace(0, 1, len(path))
    tangent = np.gradient(path, axis=0)
    tangent /= np.linalg.norm(tangent, axis=1, keepdims=True)
    side = np.cross(tangent[0], (0.31, 0.17, 0.93))
    sides = []
    for d in tangent:
        side = side - d * (side @ d)
        side /= np.linalg.norm(side)
        sides.append(side)
    sides = np.array(sides)
    others = np.cross(tangent, sides)

    def axis(t):
        read = lambda a: np.stack([np.interp(t, knots, a[:, k]) for k in range(3)], -1)
        swell = np.interp(t, knots, radii)[..., None]
        beyond = (t - np.clip(t, 0, 1))[..., None] * np.linalg.norm(np.diff(path, axis=0), axis=1).sum()
        return read(path) + read(tangent) * beyond, read(sides) * swell, read(others) * swell
    return axis


def sculpt_tube(kit, name, cfg):
    """The hollow log's and the stumps' source."""
    surface = Surface()
    heights = Heights(kit.inputs[f"{cfg['bark']}Height"])
    material = bark_material(kit, cfg["bark"])
    if cfg.get("stands"):
        full = {**cfg, "length": cfg["length"] + BURY}
        phase = random.Random(cfg["seed"]).uniform(0, math.tau)
        columns = max(24, math.ceil(math.tau * cfg["radius"] / CELL))
        angles = np.linspace(0, math.tau, columns + 1)
        angles[-1] = 0.0

        def flare(t):
            heights_up = t[:, 0] * full["length"] - BURY
            shape = np.array([[kit.trees["root_flare"](a, h, cfg["radius"], cfg["roots"], phase) for a in angles[:-1]] for h in heights_up])
            return np.concatenate([shape, shape[:, :1]], 1)
        tube(kit, surface, full, standing(full), cfg["bark"], heights, start="flat", flare=flare)
    else:
        axis = lying(cfg)
        tube(kit, surface, cfg, axis, cfg["bark"], heights)
        rng = random.Random(cfg["seed"])
        for i in range(cfg["stubs"]):
            # Snapped branches: short tubes from inside the log out of its upper half.
            t, angle = rng.uniform(0.2, 0.8), rng.uniform(-1.0, 1.0)
            centre, _, _ = axis(np.array([t]))
            out = np.array([rng.uniform(0.2, 0.6), math.sin(angle), math.cos(angle)])
            out /= np.linalg.norm(out)
            reach = cfg["radius"] * rng.uniform(1.25, 1.6)
            stub = {"seed": cfg["seed"] + 60 + i, "length": reach - cfg["radius"] * 0.8, "radius": cfg["radius"] * rng.uniform(0.17, 0.26), "taper": 0.8, "lump": 0.08,
                    "bare": 0.45, "jag": 1.0}
            path = [centre[0] + out * cfg["radius"] * 0.8, centre[0] + out * reach]
            tube(kit, surface, stub, between(path, (1.25, 1.0)), cfg["bark"], heights, start="open")
    return surface.object(name, material, kit.collection)


def sculpt_plate(kit, name, cfg):
    """The root plate's source: a lumpy disc of earth across X, roots over its faces and beyond its rim, the trunk's stub."""
    rng = random.Random(cfg["seed"])
    seed, width, height, thick = cfg["seed"], cfg["width"], cfg["height"], cfg["thick"]
    middle = height / 2 - BURY
    columns, rows = 420, 300
    around = np.linspace(0, math.tau, columns + 1)
    around[-1] = 0.0
    over = np.linspace(0, math.pi, rows + 1)[:, None]
    # A flat pebble: a sphere squashed along X, its rim ragged and its faces lumpy.
    ball = np.stack(np.broadcast_arrays(np.cos(over), np.sin(over) * np.cos(around), np.sin(over) * np.sin(around)), -1)
    flat = ball.reshape(-1, 3)
    ragged = 0.94 + 0.3 * kit.fbm(flat, 1.6, 4, seed).reshape(ball.shape[:2]) + 0.14 * kit.fbm(flat, 6.0, 4, seed + 1).reshape(ball.shape[:2])
    face = np.sign(ball[..., 0]) * np.abs(ball[..., 0]) ** 0.7
    # Clods with cracks between them, and hollows where the earth has fallen out from between the roots.
    first, second, _ = kit.relief["cells"](flat * (0.6, 1.3, 1.2) + 0.05 * np.stack([kit.fbm(flat, 5.0, 2, seed + 5 + k) for k in range(3)], -1), 0.36, seed + 3)
    clods = kit.smoothstep(0.0, 0.1, second - first) - 1.2 * first
    lumps = 1.1 + (0.75 * kit.fbm(flat * (1, 3, 3), 1.0, 4, seed + 2) + 0.2 * clods + 0.1 * kit.fbm(flat, 22.0, 3, seed + 4)).reshape(ball.shape[:2])
    points = np.stack([face * thick * lumps, ball[..., 1] * width / 2 * ragged, middle + ball[..., 2] * height / 2 * ragged], -1)
    points[..., 2] = np.maximum(points[..., 2], -BURY)
    earth = Surface()
    earth.grid(points, np.zeros((rows + 1, columns + 1, 2)), 0.0, np.zeros(3), 0.0, flip=True)
    parts = [earth.object(f"{name}_earth", soil_material(kit), kit.collection)]

    wood = Surface()
    heights = Heights(kit.inputs["oakHeight"])
    for i in range(cfg["roots"]):
        angle = math.tau * (i + rng.uniform(-0.35, 0.35)) / cfg["roots"]
        side = 1 if i % 4 == 0 else -1
        thickness = rng.uniform(0.04, 0.075) * (1.5 if i % 3 == 0 else 0.8)
        begin, reach, curl = rng.uniform(0.02, 0.2), rng.uniform(1.05, 1.45), rng.uniform(-0.9, 0.9)
        path = []
        for k in range(9):
            t = begin + (reach - begin) * k / 8
            a = angle + curl * (t - begin) + 0.08 * math.sin(k * 1.7 + i)
            # Out of the earth near the middle, over the face, in and out of the clods, and free beyond the rim.
            lift = thick * 1.12 * math.sqrt(max(0.0, 1 - min(t, 1.0) ** 2)) ** 0.7 * (0.35 + 0.65 * min(1.0, k / 2)) + 0.03 * math.sin(k * 2.1 + i * 1.3)
            beyond = max(0.0, t - 0.95)
            up = middle + math.sin(a) * height / 2 * t - 0.9 * beyond
            path.append((side * (lift - 0.5 * beyond), math.cos(a) * width / 2 * t, max(up, -BURY)))
        length = float(np.linalg.norm(np.diff(np.array(path), axis=0), axis=1).sum())
        root = {"seed": seed + 70 + i, "length": length, "radius": thickness, "taper": 1.0, "lump": 0.12, "bare": 0.3, "jag": 1.2, "cell": 0.009}
        tube(kit, wood, root, between(path, np.linspace(1.35, 0.35, 9)), "oak", heights, start="open")
    trunk = cfg["trunk"]
    stub = {"seed": seed + 99, "length": trunk["length"], "radius": trunk["radius"], "taper": 0.86, "lump": 0.06, "bare": 0.3, "jag": 0.8}
    path = [(thick * 0.2, 0, middle - 0.1), (thick * 0.2 + trunk["length"] / 2, 0, middle - 0.18), (thick * 0.2 + trunk["length"], 0, middle - 0.3)]
    tube(kit, wood, stub, between(path, (1.3, 1.05, 1.0)), "oak", heights, start="open")
    parts.append(wood.object(f"{name}_wood", bark_material(kit, "oak"), kit.collection))
    return parts


# ------------------------------------------------------------------------------------------------------------- the scans


def scans_for(kit, colour):
    return kit.rs["Scans"](kit.inputs, kit.o, colour, {}, kit.collection)


def scanned_log(kit, name, cfg):
    """A scanned trunk as the piece's source: along X, rolled, scaled to its length and sunk into the ground."""
    scans = scans_for(kit, cfg["colour"])
    obj = scans.object(name, cfg["scan"], cfg["member"])
    kit.rs["keep_largest"](obj)
    kit.rs["place"](obj, tilt=tuple(math.radians(a) for a in cfg["tilt"]))
    low, high = kit.rs["bounds_of"]([obj])
    scale = cfg["length"] / float(high[0] - low[0])
    kit.rs["place"](obj, scale=scale)
    low, high = kit.rs["bounds_of"]([obj])
    kit.rs["place"](obj, at=(-(low[0] + high[0]) / 2, -(low[1] + high[1]) / 2, -float(low[2]) - cfg["sink"]))
    for material in obj.data.materials:
        add_moss(kit, material)
    return obj, scans.used()


def laid_branches(kit, name, cfg):
    """Scanned branches laid across each other in a heap, or flat on the ground, each cut to its share of the triangles."""
    from mathutils import Euler, Matrix, Vector
    rng = random.Random(cfg["seed"])
    scans = scans_for(kit, BRANCH)
    scan, members = BRANCHES
    lengths = sorted((rng.uniform(*cfg["length"]) for _ in range(cfg["count"])), reverse=True)
    # The forked branch only among the longest, and with twice the triangles, or its twigs collapse into blades.
    picks = [0 if i % 4 == 0 and i < len(lengths) // 2 else 1 + i % 2 for i in range(len(lengths))]
    weights = [length * (2.2 if pick == 0 else 1.0) for length, pick in zip(lengths, picks)]
    share = cfg["triangles"] / sum(weights)
    laid = []
    for i, length in enumerate(lengths):
        obj = scans.object(f"{name}_{i}", scan, members[picks[i]])
        kit.rs["decimated"](obj, max(24, int(share * weights[i])))
        points = kit.rs["points"]([obj])
        centre = points.mean(0)
        # Its own length along X: the scans lie at any angle.
        _, _, directions = np.linalg.svd(points - centre, full_matrices=False)
        if np.linalg.det(directions) < 0:
            directions[2] *= -1
        own = Matrix([[*row, 0] for row in directions.tolist()] + [[0, 0, 0, 1]])
        spread = (points - centre) @ directions.T
        size = length / float(np.ptp(spread[:, 0]))
        x, y = (rng.uniform(-s, s) * 0.75 for s in cfg["spread"])
        near = 1 - min(1.0, math.hypot(x, y) / max(cfg["spread"]))
        rise = cfg["heap"] * near * i / len(lengths)
        tilt = rng.uniform(-0.22, 0.22) if cfg["heap"] else rng.uniform(-0.03, 0.03)
        turn = Euler((rng.uniform(0, math.tau) if cfg["heap"] else 0.0, tilt, rng.uniform(0, math.tau)), "XYZ").to_matrix().to_4x4()
        obj.matrix_basis = turn @ Matrix.Scale(size, 4) @ own @ Matrix.Translation(-Vector(centre))
        kit.rs["apply_transform"](obj)
        low, _ = kit.rs["bounds_of"]([obj])
        kit.rs["place"](obj, at=(x, y, rise - 0.015 - float(low[2])))
        laid.append(obj)
    joined = kit.rs["join"](laid, name)
    material = joined.data.materials[0]
    joined.data.materials.clear()
    joined.data.materials.append(material)
    return joined, scans.used()


def branch_maps(kit, obj, name, edge):
    """The branches' own maps at the cell's size, on the scan's UVs: the graded colour, the normal map and the roughness."""
    scan, _ = BRANCHES
    files = kit.rs["scan_inputs"](kit.inputs, scan)

    def image(label, path, size, data):
        source = bpy.data.images.load(path, check_existing=False)
        source.colorspace_settings.is_data = data
        source.scale(size, size)
        pixels = np.empty(size * size * 4, dtype=np.float32)
        source.pixels.foreach_get(pixels)
        made = bpy.data.images.new(f"{name}_{label}", size, size, alpha=False)
        made.colorspace_settings.is_data = data
        return made, pixels.reshape(size, size, 4)

    colour, pixels = image("colour", files["diff"], edge, False)
    linear = kit.o["srgb_to_linear"](pixels[..., :3].astype(float))
    inside = pixels[..., :3].max(-1) > kit.rs["EMPTY"]
    linear = linear * kit.linear(BRANCH) / linear[inside].mean(0)
    pixels[..., :3] = np.where(linear <= 0.0031308, linear * 12.92, 1.055 * np.maximum(linear, 1e-6) ** (1 / 2.4) - 0.055)
    colour.pixels.foreach_set(np.clip(kit.bake["fill"](pixels, inside), 0, 1).ravel())
    normal, pixels = image("normal", files["normal"], edge, True)
    normal.pixels.foreach_set(pixels.ravel())
    rough, pixels = image("rough", files["arm"], edge // 2, True)
    rough.pixels.foreach_set(pixels.ravel())
    return colour, normal, rough


# ------------------------------------------------------------------------------------------------------------- the build


def surface_material(name, colour, normal, rough):
    """The game mesh's material: the piece's maps, roughness in green and metal (none) in blue."""
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    tree = material.node_tree
    bsdf = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")

    def texture(image):
        node = tree.nodes.new("ShaderNodeTexImage")
        node.image = image
        return node
    tree.links.new(texture(colour).outputs["Color"], bsdf.inputs["Base Color"])
    channels = tree.nodes.new("ShaderNodeSeparateColor")
    tree.links.new(texture(rough).outputs["Color"], channels.inputs["Color"])
    tree.links.new(channels.outputs["Green"], bsdf.inputs["Roughness"])
    tree.links.new(channels.outputs["Blue"], bsdf.inputs["Metallic"])
    normal_map = tree.nodes.new("ShaderNodeNormalMap")
    tree.links.new(texture(normal).outputs["Color"], normal_map.inputs["Color"])
    tree.links.new(normal_map.outputs["Normal"], bsdf.inputs["Normal"])
    return material


def unwrap(obj, edge):
    """Unique UVs for a long shape: each face projected along the axis it faces most, in charts of at most ``CHART`` metres
    along the length, evened to one texel density and packed. (Smart UV Project keeps a five-metre side in one chart, and a
    square cell then stays three quarters empty.)"""
    mesh = obj.data
    count = len(mesh.polygons)
    normals, centres = np.empty(count * 3), np.empty(count * 3)
    mesh.polygons.foreach_get("normal", normals)
    mesh.polygons.foreach_get("center", centres)
    normals, centres = normals.reshape(-1, 3), centres.reshape(-1, 3)
    axes = np.concatenate([np.eye(3), -np.eye(3)])
    facing = (normals @ axes.T)
    # A face joins the chart most of its neighbours are in, unless it faces away from it: fewer, larger charts.
    edges = {}
    for polygon in mesh.polygons:
        for key in polygon.edge_keys:
            edges.setdefault(key, []).append(polygon.index)
    neighbours = [[] for _ in range(count)]
    for faces in edges.values():
        for a in faces:
            neighbours[a] += [b for b in faces if b != a]
    chart = facing.argmax(1)
    for _ in range(12):
        votes = facing * 1.2
        for face, beside in enumerate(neighbours):
            for other in beside:
                votes[face, chart[other]] += 0.7
        votes[facing < 0.2] = -9
        chart = votes.argmax(1)
    low = centres.min(0)
    longest = int(np.ptp(centres, axis=0).argmax())
    pieces = max(1, math.ceil(float(np.ptp(centres[:, longest])) / CHART))
    along = np.minimum((centres[:, longest] - low[longest]) / max(float(np.ptp(centres[:, longest])), 1e-6) * pieces, pieces - 1).astype(int)
    corners = np.empty(len(mesh.loops), dtype=np.int64)
    mesh.loops.foreach_get("vertex_index", corners)
    points = np.empty(len(mesh.vertices) * 3)
    mesh.vertices.foreach_get("co", points)
    points = points.reshape(-1, 3)
    sizes = np.empty(count, dtype=np.int64)
    mesh.polygons.foreach_get("loop_total", sizes)
    faces = np.repeat(np.arange(count), sizes)
    axis = chart[faces] % 3
    p = points[corners]
    uv = np.stack([p[np.arange(len(p)), (axis + 1) % 3], p[np.arange(len(p)), (axis + 2) % 3]], -1)
    uv[:, 0] *= np.where(chart[faces] < 3, 1, -1)  # seen from outside, so the charts are not mirrored
    uv *= np.where(inside_of(obj)[corners] > 0.5, INSIDE, 1.0)[:, None] if "Mask" in mesh.color_attributes else 1.0
    uv += np.stack([chart[faces] * 50.0, along[faces] * 50.0], -1)  # apart, so no two charts touch
    while mesh.uv_layers:
        mesh.uv_layers.remove(mesh.uv_layers[0])
    mesh.uv_layers.new(name="UVMap").data.foreach_set("uv", uv.ravel())
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(margin_method="FRACTION", margin=MARGIN / edge, rotate=True, rotate_method="AXIS_ALIGNED", shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")


def baked(kit, source, name, cfg):
    """The game mesh: the source cut to the budget, unwrapped, and the source baked onto it. A scan's flakes and the root
    plate's crossing parts are first remeshed into one closed surface: cut as they are, they fold over."""
    if cfg["kind"] == "tube":
        low = kit.rs["copy"](source, f"{name}_low", kit.collection)
    else:
        low = kit.rs["body_mesh"]([source], f"{name}_low", REMESH, kit.collection)
    kit.rs["decimated"](low, cfg["triangles"])
    kit.limestone["drop_splinters"](low)
    unwrap(low, cfg["edge"])
    # The cut lies within centimetres of its source. Rays measured over the whole piece reach through its forks and cracks to
    # the other side.
    kit.bake["bake_level"].__globals__["reach"] = lambda *_: (CAGE, RAY)
    low, images, observations = kit.bake["bake_level"]([low], [source], cfg["edge"], SAMPLES, MARGIN, occlusion=True, channel="keep")
    # Occlusion goes into the colour: the atlas has no slot for it.
    edge = cfg["edge"]
    colour, orm = (np.empty(edge * edge * 4, dtype=np.float32) for _ in range(2))
    images["colour"].pixels.foreach_get(colour)
    images["orm"].pixels.foreach_get(orm)
    colour, orm = colour.reshape(-1, 4), orm.reshape(-1, 4)
    colour[:, :3] *= np.clip(orm[:, :1], OCCLUSION_LEAST, 1) ** (OCCLUSION / 2.2)
    images["colour"].pixels.foreach_set(colour.ravel())
    images["orm"].scale(edge // 2, edge // 2)
    low.data.materials.clear()
    low.data.materials.append(surface_material(name, images["colour"], images["normal"], images["orm"]))
    return low, observations


def tube_collision(cfg):
    """A closed, outward-wound 8-sided tube through a hollow log (solid) or a stump, a little inside the wood."""
    if cfg.get("stands"):
        full = cfg["length"] + BURY
        axis = standing({**cfg, "length": full})
        steps, shares = np.array((0.0, BURY + 0.1, full)) / full, (1.35, 1.12, cfg["taper"] * 0.97)
    else:
        steps = np.linspace(0, 1, 5)
        shares = 0.96 * (1 - (1 - cfg["taper"]) * steps)
        axis = lying(cfg)
    centre, one, two = axis(steps)
    points = []
    for c, share in zip(centre, shares):
        for k in range(COLLISION_SIDES):
            a = math.tau * k / COLLISION_SIDES
            points.append(c + (one * math.cos(a) + two * math.sin(a)) * cfg["radius"] * share)
    n, rings = COLLISION_SIDES, len(steps)
    triangles = []
    for i in range(rings - 1):
        for k in range(n):
            a, b = i * n + k, i * n + (k + 1) % n
            triangles += [[a, b, b + n], [a, b + n, a + n]]
    points += [centre[0], centre[-1]]
    for k in range(n):
        triangles += [[rings * n, (k + 1) % n, k], [rings * n + 1, (rings - 1) * n + k, (rings - 1) * n + (k + 1) % n]]
    mesh = {"shape": "triangle-mesh", "vertices": [[round(float(x), 3), round(float(z), 3), round(float(-y), 3)] for x, y, z in points], "triangles": triangles}
    return mesh


def outward(kit, mesh):
    if kit.rs["signed_volume"](mesh) < 0:
        mesh["triangles"] = [[a, c, b] for a, b, c in mesh["triangles"]]
    return mesh


def build(kit, part):
    """One piece: its game mesh with its maps, and what the build reports."""
    cfg, name = CELLS[part], f"deadwood_{part}"
    observations, scans, collision = {}, [], None
    if cfg["kind"] == "branches":
        low, scans = laid_branches(kit, name, cfg)
        low.data.materials[0] = surface_material(name, *branch_maps(kit, low, name, cfg["edge"]))
    else:
        if cfg["kind"] == "scan":
            source, scans = scanned_log(kit, f"{name}_source", cfg)
            finish_source(kit, source, cfg["moss"], cfg["seed"])
            collision = kit.rs["collision_mesh"]([source], name, COLLISION_TRIANGLES, kit.collection, 0.09)
        elif cfg["kind"] == "tube":
            source = sculpt_tube(kit, f"{name}_source", cfg)
            finish_source(kit, source, cfg["moss"], cfg["seed"], inside_of(source))
            collision = outward(kit, tube_collision(cfg))
        else:
            parts = sculpt_plate(kit, f"{name}_source", cfg)
            for i, each in enumerate(parts):
                finish_source(kit, each, cfg["moss"] - 0.12 * i, cfg["seed"], inside_of(each))
            collision = kit.rs["collision_mesh"]([parts[0]], name, COLLISION_TRIANGLES, kit.collection, 0.12)
            source = kit.rs["join"](parts, f"{name}_source")
        low, observations = baked(kit, source, name, cfg)
        bpy.data.objects.remove(source)
    for attribute in list(low.data.color_attributes):
        low.data.color_attributes.remove(attribute)
    low.name = low.data.name = name
    return low, {"recipe": RECIPE, "part": part, "seed": cfg["seed"], "bakeEdge": cfg["edge"], "bake": observations, "collisionMesh": collision, "scans": scans,
                 "fit": {key: cfg[key] for key in ("length", "radius", "width", "height") if type(cfg.get(key)) is float},
                 "bury": BURY if cfg["kind"] == "plate" or cfg.get("stands") else cfg.get("sink", 0.0)}


def inside_of(obj):
    """How deep inside the hollow each point lies: the ``Mask``'s G, which ``Surface`` wrote."""
    values = np.empty(len(obj.data.vertices) * 4, dtype=np.float32)
    obj.data.color_attributes["Mask"].data.foreach_get("color", values)
    return values.reshape(-1, 4)[:, 1].astype(float)


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    part = arguments["part"]
    if part == ATLAS:
        # generate_atlas packs the table it finds in its own module, so it is pointed at this kit's.
        o = inputs.load_source("outcrop")
        o["generate_atlas"].__globals__.update(OUTCROPS=BAKED, ATLAS_EDGE=ATLAS_EDGE, ATLAS_RECTS=ATLAS_RECTS)
        return {**o["generate_atlas"](output_path, inputs), "recipe": RECIPE}
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    kit = Kit(inputs, bpy.context.scene.collection)
    low, observations = build(kit, part)
    observations["triangles"] = kit.o["triangles"](low)
    bpy.ops.object.select_all(action="DESELECT")
    low.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True,
        export_texcoords=True, export_normals=True, export_tangents=False, export_vertex_color="NONE", export_image_format="AUTO",
        export_animations=False, export_skins=False, export_morph=False, export_cameras=False, export_lights=False, export_extras=False)
    return observations
