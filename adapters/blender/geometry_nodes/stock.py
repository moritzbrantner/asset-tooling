"""Cut stock, turn it, repeat it and assemble it. Metres, Blender Z up."""
import math

import bpy

FAMILY = "stock"
BOARD, TURN, ROW, JOIN, BOUNDS = GROUPS = ("Cut Stock", "Turned Stock", "Repeat Part", "Fit Parts", "Part Bounds")
PORTS = tuple(f"Piece {i}" for i in range(1, 13))
GEOMETRY_KINDS = {
    name: {"inputs": dict.fromkeys(inputs, "mesh"), "outputs": {"Mesh": "mesh"}}
    for name, inputs in [(BOARD, ()), (TURN, ()), (ROW, ("Part",)), (JOIN, PORTS), (BOUNDS, ("Part",))]
}
FINISHES = {
    "Oak": (.32, .134, .05), "Iron": (.066, .085, .105), "Brass": (.62, .32, .07),
    "Enamel": (.63, .085, .025), "Stone": (.39, .36, .31), "Steel": (.52, .6, .66),
    "Leather": (.105, .036, .019), "Warning": (.98, .54, .04), "Ivory": (.88, .78, .54),
    "Teal": (.026, .198, .20),
}


def build(c):
    finishes = []
    for name, colour in FINISHES.items():
        mat = bpy.data.materials.new("Stock " + name)
        mat.diffuse_color = (*colour, 1)
        shader = mat.node_tree.nodes["Principled BSDF"]
        shader.inputs["Base Color"].default_value = mat.diffuse_color
        shader.inputs["Metallic"].default_value = .82 if name in ("Iron", "Brass", "Steel") else 0
        shader.inputs["Roughness"].default_value = .38 if name in ("Brass", "Steel", "Enamel") else .73
        finishes.append(mat)

    def group(name, description, settings=()):
        tree = c.tree(name, description)
        for port in GEOMETRY_KINDS[name]["inputs"]:
            c.socket(tree, port, "INPUT", "NodeSocketGeometry", "Mesh in assembly coordinates.")
        for key, kind, note, *limits in settings:
            c.socket(tree, key, "INPUT", "NodeSocket" + kind, note, *limits)
        c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", description)
        b = c.Builder(tree)
        return b, b.add("NodeGroupInput").outputs, b.add("NodeGroupOutput").inputs["Mesh"]

    def stock(name):
        settings = [
            ("Size", "Vector", "Full local dimensions in metres before taper.", (1, 1, 1), .0001, 100),
            ("Centre", "Vector", "Centre in metres.", (0, 0, 0), -100, 100),
            ("Rotation", "Vector", "XYZ Euler angles in radians.", (0, 0, 0), -6.284, 6.284),
            ("Taper", "Float", "Top width and depth as a share of the base.", 1, .001, 3),
            ("Finish", "Int", ", ".join(f"{i} {key}" for i, key in enumerate(FINISHES)), 0, 0, len(finishes)-1),
            ("Tile", "Float", "Metres per texture repeat.", 1, .001, 20),
        ]
        if name == TURN:
            settings.append(("Sides", "Int", "Facets around the shaft.", 12, 3, 32))
        b, src, out = group(name, "A tapered round or elliptical shaft." if name == TURN else "A rectangular or tapered board.", settings)
        if name == TURN:
            blank = b.add("GeometryNodeMeshCylinder", fill_type="NGON")
            b.feed(blank.inputs["Vertices"], src["Sides"])
            b.feed(blank.inputs["Radius"], .5)
            b.feed(blank.inputs["Depth"], 1)
        else:
            blank = b.add("GeometryNodeMeshCube")
        x, y, z = b.split(b.position())
        scale = 1 + (z + .5) * (c.F(b, src["Taper"]) - 1)
        shape = b.add("GeometryNodeSetPosition")
        mesh = blank.outputs["Mesh"]
        if name == TURN:
            # Blender unwraps the cylinder wall across U from 0 to 1, splitting the seam.
            around, _, _ = b.split(blank.outputs["UV Map"])
            _, _, vertical = b.split(b.normal())
            mesh = b.store(mesh, "stock_wall", b.xyz(around, b.abs(vertical), 0), "FLOAT_VECTOR", "CORNER")
        b.feed(shape.inputs["Geometry"], mesh)
        b.feed(shape.inputs["Position"], b.xyz(x * scale, y * scale, z) * c.V(b, src["Size"]))
        # Project each face along its dominant axis before rotating or repeating the part.
        nx, ny, nz = (b.abs(n) for n in b.split(b.normal()))
        end = b.gt(nz, b.max(nx, ny))
        side = b.gt(nx, ny)
        tile = c.F(b, src["Tile"])
        u = x + (y - x) * side * (1 - end)
        v = z + (y - z) * end
        mesh = shape.outputs["Geometry"]
        if name == TURN:
            around, cap, _ = b.split(b.attribute("stock_wall", vector=True))
            width, depth, _ = b.split(src["Size"])
            repeats = b.max(1, b.floor(.5 + math.pi * (width + depth) / (2 * tile)))
            u = x * cap + around * repeats * tile * (1 - cap)
            v = y * cap + z * (1 - cap)
        mesh = b.store(mesh, "UVMap", b.xyz(u / tile, v / tile, 0), "FLOAT2", "CORNER")
        if name == TURN:
            clear = b.add("GeometryNodeRemoveAttribute")
            b.feed(clear.inputs["Geometry"], mesh)
            b.feed(clear.inputs["Name"], "stock_wall")
            mesh = clear.outputs["Geometry"]
        for i, mat in enumerate(finishes):
            paint = b.add("GeometryNodeSetMaterial")
            b.feed(paint.inputs["Geometry"], mesh)
            b.feed(paint.inputs["Selection"], b.gt(.5, b.abs(c.F(b, src["Finish"]) - i)))
            b.feed(paint.inputs["Material"], mat)
            mesh = paint.outputs["Geometry"]
        move = b.add("GeometryNodeTransform")
        b.feed(move.inputs["Geometry"], mesh)
        b.feed(move.inputs["Translation"], src["Centre"])
        b.feed(move.inputs["Rotation"], src["Rotation"])
        b.feed(out, move.outputs["Geometry"])
        return b.t

    def row():
        b, src, out = group(ROW, "Repeat the supplied piece in a straight line, including the original.", [
            ("Count", "Int", "Total pieces.", 2, 1, 64),
            ("Pitch", "Vector", "Displacement per copy in metres.", (1, 0, 0), -100, 100),
        ])
        line = b.add("GeometryNodeMeshLine", mode="OFFSET")
        b.feed(line.inputs["Count"], src["Count"])
        b.feed(line.inputs["Offset"], src["Pitch"])
        copies = b.add("GeometryNodeInstanceOnPoints")
        b.feed(copies.inputs["Points"], line.outputs["Mesh"])
        b.feed(copies.inputs["Instance"], src["Part"])
        realize = b.add("GeometryNodeRealizeInstances")
        b.feed(realize.inputs["Geometry"], copies.outputs["Instances"])
        b.feed(out, realize.outputs["Geometry"])
        return b.t

    def fit():
        b, src, out = group(JOIN, "Join fitted pieces without changing their placement or materials.")
        join = b.add("GeometryNodeJoinGeometry")
        for key in reversed(PORTS):
            b.feed(join.inputs["Geometry"], src[key])
        b.feed(out, join.outputs["Geometry"])
        return b.t

    def bounds():
        b, src, out = group(BOUNDS, "A separate axis-aligned box following the connected part.")
        box = b.add("GeometryNodeBoundBox")
        b.feed(box.inputs["Geometry"], src["Part"])
        b.feed(out, box.outputs["Bounding Box"])
        return b.t

    return {tree.name: tree for tree in (stock(BOARD), stock(TURN), row(), fit(), bounds())}
