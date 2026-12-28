"""Cut stock, turn it, repeat it and assemble it. Metres, Blender Z up."""
import math

import bpy

FAMILY = "stock"
BOARD, TURN, ROW, JOIN, BOUNDS, BORE, PLACE, CHAMFER, ARRAY = GROUPS = (
    "Cut Stock", "Turned Stock", "Repeat Part", "Fit Parts", "Part Bounds", "Bored Stock", "Place Part", "Chamfered Stock",
    "Varied Array",
)
PORTS = tuple(f"Piece {i}" for i in range(1, 13))
GEOMETRY_KINDS = {
    name: {"inputs": dict.fromkeys(inputs, "mesh"), "outputs": {"Mesh": "mesh"}}
    for name, inputs in [(BOARD, ()), (CHAMFER, ()), (TURN, ()), (ROW, ("Part",)),
                         (ARRAY, ("Part", "Alternate")), (JOIN, PORTS), (BOUNDS, ("Part",)), (BORE, ()), (PLACE, ("Part",))]
}
FINISHES = {
    "Oak": (.32, .134, .05), "Iron": (.066, .085, .105), "Brass": (.62, .32, .07),
    "Enamel": (.63, .085, .025), "Stone": (.39, .36, .31), "Steel": (.52, .6, .66),
    "Leather": (.105, .036, .019), "Warning": (.98, .54, .04), "Ivory": (.88, .78, .54),
    "Teal": (.026, .198, .20), "Copper": (.314, .151, .084), "Brick": (.198, .085, .057),
    "Lamp": (1.0, .426, .105), "Slate": (.049, .061, .073), "Oxide": (.048, .091, .083),
    "Porcelain": (.48, .416, .304), "Wine": (.114, .029, .017), "Glass": (.026, .043, .054),
    "Walnut": (.118, .068, .04), "Gunmetal": (.048, .054, .057), "Tarnish": (.393, .239, .096),
    "Granite": (.22, .201, .172), "Pewter": (.261, .271, .255), "Pitch": (.032, .046, .044),
    "Smut": (.108, .085, .066), "Amber": (.49, .234, .076), "Plaster": (.289, .247, .208),
    "Shale": (.053, .067, .082), "Blue Shale": (.079, .102, .129),
}


def build(c):
    finishes = []
    for name, colour in FINISHES.items():
        mat = bpy.data.materials.new("Stock " + name)
        mat.diffuse_color = (*colour, 1)
        shader = mat.node_tree.nodes["Principled BSDF"]
        shader.inputs["Base Color"].default_value = mat.diffuse_color
        shader.inputs["Metallic"].default_value = .82 if name in ("Iron", "Brass", "Steel", "Copper", "Tarnish", "Pewter", "Gunmetal", "Pitch") else 0
        shader.inputs["Roughness"].default_value = .38 if name in ("Brass", "Steel", "Enamel") else .73
        if name in ("Copper", "Tarnish", "Pewter", "Gunmetal", "Pitch", "Glass"):
            shader.inputs["Roughness"].default_value = .18 if name == "Glass" else .45
        if name in ("Lamp", "Amber"):
            shader.inputs["Emission Color"].default_value = (*colour, 1)
            shader.inputs["Emission Strength"].default_value = .83 if name == "Lamp" else .51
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
        if name == CHAMFER:
            settings.append(("Bevel", "Float", "Chamfer in metres, limited by the narrowest end. Zero keeps square edges.", .015, 0, 1))
        if name in (TURN, BORE):
            settings.append(("Sides", "Int", "Facets around the shaft.", 12, 3, 32))
        if name == BORE:
            settings.append(("Bore", "Float", "Hole diameter as a share of the outside diameter.", .62, .025, .985))
        b, src, out = group(name, {TURN: "A tapered round or elliptical shaft.", BOARD: "A rectangular or tapered board.",
                                   CHAMFER: "A rectangular or tapered block with a flat bevel on each edge.",
                                   BORE: "An open sleeve, washer or polygonal ring with a through hole."}[name], settings)
        if name == BORE:
            # Wrap a grid around the outside, top, inside and bottom of the sleeve.
            # The first and last column and row coincide; merge only those seam vertices.
            blank = b.add("GeometryNodeMeshGrid")
            sides = c.F(b, src["Sides"])
            b.feed(blank.inputs["Vertices X"], sides + 1)
            b.feed(blank.inputs["Vertices Y"], 5)
            b.feed(blank.inputs["Size X"], 1)
            b.feed(blank.inputs["Size Y"], 1)
            a, h, _ = b.split(b.position())
            theta = (a + .5) * math.tau
            inner = b.gt(h, -.1) * b.gt(.4, h)
            radius = .5 * (1 + inner * (c.F(b, src["Bore"]) - 1))
            height = b.gt(h, -.35) * b.gt(.1, h) - .5
            bend = b.add("GeometryNodeSetPosition")
            b.feed(bend.inputs["Geometry"], blank.outputs["Mesh"])
            b.feed(bend.inputs["Position"], b.xyz(radius * b.cos(theta), radius * b.sin(theta), height))
            blank = b.add("GeometryNodeMergeByDistance")
            b.feed(blank.inputs["Geometry"], bend.outputs["Geometry"])
            b.feed(blank.inputs["Distance"], .00001)
        elif name == TURN:
            blank = b.add("GeometryNodeMeshCylinder", fill_type="NGON")
            b.feed(blank.inputs["Vertices"], src["Sides"])
            b.feed(blank.inputs["Radius"], .5)
            b.feed(blank.inputs["Depth"], 1)
        else:
            blank = b.add("GeometryNodeMeshCube")
        x, y, z = b.split(b.position())
        scale = 1 + (z + .5) * (c.F(b, src["Taper"]) - 1)
        shape = b.add("GeometryNodeSetPosition")
        mesh = blank.outputs["Geometry" if name == BORE else "Mesh"]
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
        if name == CHAMFER:
            # Cut after sizing, before UV projection, so the new faces get their own coordinates.
            width, depth, height = b.split(src["Size"])
            narrow = b.min(height, b.min(width, depth) * b.min(1, src["Taper"]))
            offset = b.min(src["Bevel"], narrow * .4)
            bevel = b.add("GeometryNodeMeshBevel")
            b.feed(bevel.inputs["Mesh"], mesh)
            b.feed(bevel.inputs["Selection"], True)
            b.feed(bevel.inputs["Segments"], 1)
            for end_name in ("Start", "End"):
                for side_name in ("Left", "Right"):
                    b.feed(bevel.inputs[f"{end_name} {side_name} Offset"], offset)
            choice = b.add("GeometryNodeSwitch", input_type="GEOMETRY")
            b.feed(choice.inputs["Switch"], b.gt(offset, 0))
            b.feed(choice.inputs["False"], mesh)
            b.feed(choice.inputs["True"], bevel.outputs["Mesh"])
            mesh = choice.outputs["Output"]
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

    def place():
        b, src, out = group(PLACE, "Position a finished assembly about its own pivot before joining it.", [
            ("Offset", "Vector", "Translation in metres.", (0, 0, 0), -1000, 1000),
            ("Rotation", "Vector", "XYZ Euler angles in radians.", (0, 0, 0), -math.tau, math.tau),
            ("Scale", "Vector", "Local scale before rotation.", (1, 1, 1), .001, 100),
        ])
        move = b.add("GeometryNodeTransform")
        for key, port in (("Geometry", "Part"), ("Translation", "Offset"), ("Rotation", "Rotation"), ("Scale", "Scale")):
            b.feed(move.inputs[key], src[port])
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

    def varied_array():
        # Studio can also open just the stock family in an editable Blender file.
        if c.SEEDED_VALUE not in bpy.data.node_groups:
            c.build_seeded_value()
        zero = (0, 0, 0)
        b, src, out = group(ARRAY, "Fit a seeded row or grid of whole parts, varying each about its own origin.", [
            ("Seed", "Int", "Seed shared by all cells.", 0, -c.INT_MAX - 1, c.INT_MAX),
            ("Count", "Int", "Pieces across each row.", 2, 1, 64),
            ("Pitch", "Vector", "Step across a row in metres.", (1, 0, 0), -100, 100),
            ("Rows", "Int", "Number of rows.", 1, 1, 64),
            ("Stride", "Vector", "Step between row origins in metres.", (0, 1, 0), -100, 100),
            ("Offset", "Vector", "Maximum displacement either way per axis in metres.", zero, 0, 100),
            ("Tilt", "Vector", "Maximum XYZ Euler rotation either way in radians.", zero, 0, math.pi),
            ("Stretch", "Vector", "Maximum fractional change in local size per axis.", zero, 0, .95),
            ("Chance", "Float", "Fraction using Alternate when connected.", .5, 0, 1),
            ("Grain", "Float", "Random shift in repeats of a tiling UVMap. Leave zero for an atlas.", 0, 0, 1),
        ])
        b.seed = src["Seed"]
        count = c.F(b, src["Count"])
        line = b.add("GeometryNodeMeshLine", mode="OFFSET")
        b.feed(line.inputs["Count"], count * src["Rows"])
        i = b.index()
        row = b.floor(i / count)
        column = i - row * count
        # Reserve a stride of 64 so extending either dimension keeps existing cells.
        cell = column + row * 64

        def draw(slot):
            return b.seeded(0, 1, slot, cell)

        def spread(name, start):
            return b.xyz(*(2 * draw(start + axis) - 1 for axis in range(3))) * c.V(b, src[name])

        grid = b.add("GeometryNodeSetPosition")
        b.feed(grid.inputs["Geometry"], line.outputs["Mesh"])
        b.feed(grid.inputs["Position"], c.V(b, src["Pitch"]) * column + c.V(b, src["Stride"]) * row + spread("Offset", 0))
        # Capture before instancing so all corners, including seams and subparts,
        # receive the same translation without exporting a scratch attribute.
        grain = b.add("GeometryNodeCaptureAttribute", domain="POINT")
        grain.capture_items.new("VECTOR", "Shift")
        b.feed(grain.inputs["Geometry"], grid.outputs["Geometry"])
        b.feed(grain.inputs["Shift"], b.xyz(draw(10), draw(11), 0) * src["Grain"])

        size = b.add("GeometryNodeAttributeDomainSize", component="MESH")
        b.feed(size.inputs["Geometry"], src["Alternate"])
        choices = b.add("GeometryNodeGeometryToInstance")
        for port in ("Alternate", "Part"):
            b.feed(choices.inputs["Geometry"], src[port])
        copies = b.add("GeometryNodeInstanceOnPoints")
        b.feed(copies.inputs["Points"], grain.outputs["Geometry"])
        b.feed(copies.inputs["Instance"], choices.outputs["Instances"])
        b.feed(copies.inputs["Pick Instance"], True)
        b.feed(copies.inputs["Instance Index"], b.gt(size.outputs["Point Count"], 0) * b.gt(src["Chance"], draw(9)))
        b.feed(copies.inputs["Rotation"], spread("Tilt", 3))
        b.feed(copies.inputs["Scale"], b.xyz(1, 1, 1) + spread("Stretch", 6))
        realize = b.add("GeometryNodeRealizeInstances")
        b.feed(realize.inputs["Geometry"], copies.outputs["Instances"])
        mesh = realize.outputs["Geometry"]
        shifted = b.store(mesh, "UVMap", b.attribute("UVMap", vector=True) + c.V(b, grain.outputs["Shift"]), "FLOAT2", "CORNER")
        use_shift = b.add("GeometryNodeSwitch", input_type="GEOMETRY")
        b.feed(use_shift.inputs["Switch"], b.gt(src["Grain"], 0))
        b.feed(use_shift.inputs["False"], mesh)
        b.feed(use_shift.inputs["True"], shifted)
        b.feed(out, use_shift.outputs["Output"])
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

    return {tree.name: tree for tree in (stock(BOARD), stock(TURN), row(), fit(), bounds(), stock(BORE), place(), stock(CHAMFER), varied_array())}
