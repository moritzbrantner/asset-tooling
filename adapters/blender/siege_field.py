"""What a siege leaves lying about its field (docs/siege-field.md): rope, brushwood and planks for a way through water,
the besiegers' tents, hurdles and stakes, and their fire.

One run makes every piece as a node of one GLB, all on one baked atlas; ``arguments`` are the schema version. The inputs are
the CC0 Poly Haven planks (``woodColour``), ``halls``, the crypt halls' recipe, whose shapes this one borrows, and ``nodes``,
the undead's, for its shader arithmetic.

Blender's axes: Z up; a piece's front looks along -Y (glTF +Z). The origin is the middle of its foot. What is laid across or
stretched says so at its function.
"""
import math

import bpy
import numpy as np
from mathutils import Matrix, Vector

RECIPE = "siege-field-v1"
ATLAS = 1024


def build_pieces(Piece, at):
    """The pieces' functions, over the borrowed shapes."""

    def sheet(p, point, columns, rows, paint, thick=.02, shade=None, matrix=None, sag=True):
        """Cloth: ``point(u, v)`` over the unit square, seen from both sides."""
        before = set(p.bm.verts)
        grid = [[Vector(point(i / columns, j / rows)) for i in range(columns + 1)] for j in range(rows + 1)]

        def normal(i, j):
            a = grid[j][min(i + 1, columns)] - grid[j][max(i - 1, 0)]
            b = grid[min(j + 1, rows)][i] - grid[max(j - 1, 0)][i]
            way = a.cross(b)
            return way.normalized() if way.length > 1e-6 else Vector((0, 0, 1))
        front = [[p.bm.verts.new(grid[j][i] + normal(i, j) * thick / 2) for i in range(columns + 1)] for j in range(rows + 1)]
        back = [[p.bm.verts.new(grid[j][i] - normal(i, j) * thick / 2) for i in range(columns + 1)] for j in range(rows + 1)]

        def face(*corners):
            corners = list(dict.fromkeys(corners))
            if len(corners) > 2:
                p.bm.faces.new(corners)
        for j in range(rows):
            for i in range(columns):
                face(front[j][i], front[j][i + 1], front[j + 1][i + 1], front[j + 1][i])
                face(back[j][i], back[j + 1][i], back[j + 1][i + 1], back[j][i + 1])
        for j in range(rows):
            face(front[j][0], front[j + 1][0], back[j + 1][0], back[j][0])
            face(front[j][columns], back[j][columns], back[j + 1][columns], front[j + 1][columns])
        for i in range(columns):
            face(front[0][i], back[0][i], back[0][i + 1], front[0][i + 1])
            face(front[rows][i], front[rows][i + 1], back[rows][i + 1], back[rows][i])
        faces = p.take([v for v in p.bm.verts if v not in before], paint, shade, matrix)
        for made in faces:
            made.smooth = True
        return faces

    def stick(p, points, radius, paint, sides=5, shade=None, ends=.7):
        """A crooked rod through ``points``, thinner at its ends."""
        for k, (a, b) in enumerate(zip(points, points[1:])):
            thick = radius * (ends if k in (0, len(points) - 2) and len(points) > 2 else 1)
            p.rod(a, b, thick, paint, sides, shade)

    def rope():
        """Half a metre of rope along +Z from the origin, one unit thick: a game sets length on length and scales its thickness."""
        p = Piece("rope")
        p.lathe([(1, 0), (1, .125), (1, .25), (1, .375), (1, .5)], "rope", 6, 1)
        return p

    def hanger():
        """An iron strap one metre long along +Z, an eye at each end; stretched, it stays a strap."""
        p = Piece("hanger")
        p.box((-.5, -.22, .02), (.5, .22, .98), "iron", 0, shade=1)
        for z in (.0, .93):
            p.box((-1, -.5, z), (1, .5, z + .07), "iron", .01, shade=1.1)
        return p

    def fascine(name, seed):
        """A bundle of brushwood 4.3 m long across the way, tied four times. Its foot is the origin."""
        p = Piece(name, seed)
        r = p.random
        for i in range(17):
            turn, out = i * 2.399963, .225 * math.sqrt((i + .5) / 17)
            y, z = out * math.cos(turn), .25 + out * math.sin(turn)
            reach = r.uniform(1.86, 2.16)
            points = [Vector((x * reach, y * (1.25 if abs(x) == 1 else 1) + r.uniform(-.03, .03), z + r.uniform(-.025, .025) + (.02 if abs(x) == 1 else 0)))
                      for x in (-1, -.35, .35, 1)]
            stick(p, points, r.uniform(.028, .052), "twig", 4 if i < 7 else 5)
        for x in (-1.45, -.5, .5, 1.45):
            p.lathe([(.282, -.018), (.292, 0), (.282, .018)], "rope", 9, .9, at(x, 0, .25, roll=90))
        for _ in range(7):
            x, turn = r.uniform(-2, 2), r.uniform(.2, 2.9)
            a = Vector((x, .24 * math.cos(turn), .25 + .24 * math.sin(turn)))
            p.rod(a, a + Vector((r.uniform(-.3, .3), .16 * math.cos(turn), .16 * math.sin(turn))), .012, "twig", 3)
        return p

    def planks(name, seed):
        """Three rough planks on two battens, 4.7 m along the way and 0.8 m wide: what wheels go on. The foot is their underside."""
        p = Piece(name, seed)
        r = p.random
        for i in range(3):
            long, x = r.uniform(2.2, 2.36), -.275 + i * .275
            shift = r.uniform(-.1, .1)
            p.box((x - .128, shift - long, .05), (x + .128, shift + long, .105), "wood", .012, .016, matrix=at(0, 0, 0, r.uniform(-.7, .7), r.uniform(-.2, .2)))
        for y in (-1.7, 0, 1.7):
            p.box((-.42, y - .06, 0), (.42, y + .06, .05), "wood", .01, .008)
        return p

    def hurdle():
        """A wattle hurdle 1.9 m wide and 1.2 m high: rods woven round stakes."""
        p = Piece("hurdle")
        r = p.random
        stakes = [-.86, -.5, -.16, .18, .52, .86]
        for x in stakes:
            p.rod((x, 0, -.18), (x + r.uniform(-.02, .02), 0, r.uniform(1.12, 1.24)), .026, "twig", 5)
        for row in range(13):
            z, side = .10 + row * .078, 1 if row % 2 else -1
            points = [Vector((-.96, 0, z))]
            for k, x in enumerate(stakes):
                points.append(Vector((x, side * (.036 if k % 2 else -.036), z + r.uniform(-.008, .008))))
            points.append(Vector((.96, 0, z)))
            stick(p, points, r.uniform(.020, .028), "twig", 4)
        return p

    def stakes():
        """Two metres of sharpened stakes that lean out over a rail."""
        p = Piece("stakes")
        r = p.random
        p.rod((-1.1, .1, .42), (1.1, .1, .40), .05, "bark", 6)
        for i in range(6):
            x = -.95 + i * .38 + r.uniform(-.04, .04)
            foot, tip = Vector((x, .55, -.1)), Vector((x + r.uniform(-.08, .08), -.62, r.uniform(1.02, 1.2)))
            way = (tip - foot).normalized()
            p.rod(foot, tip - way * .2, .048, "bark", 6)
            turn = Vector((0, 0, 1)).rotation_difference(way).to_matrix().to_4x4()
            p.lathe([(.048, 0), (0, .24)], "wood", 6, 1.25, Matrix.Translation(tip - way * .2) @ turn)
        return p

    def pegs(p, ends):
        """Guy ropes from high to a peg in the ground each."""
        for high, low in ends:
            p.rod(high, low, .011, "rope", 4, 1.1)
            way = (Vector(low) - Vector(high)).normalized()
            p.rod(Vector(low) - Vector((way.x, way.y, 0)) * .02 + Vector((0, 0, .14)), Vector(low) + Vector((way.x, way.y, 0)) * .05 - Vector((0, 0, .08)), .022, "wood", 5)

    def pavilion():
        """The captain's round tent, 4.2 m across and 3.5 m high, blue and white, its door towards the front."""
        p = Piece("pavilion")
        sides, wide, eaves, top = 14, 1.95, 1.62, 3.25
        ring = lambda i, radius, z: Vector((radius * math.sin(math.tau * (i / sides)), -radius * math.cos(math.tau * (i / sides)), z))
        for i in range(sides):
            paint = "blue" if i % 2 else "canvas"
            a, b = i - .5, i + .5
            belly = lambda u: math.sin(math.pi * u) * .035
            if i != 0:
                sheet(p, lambda u, v: ring(a + u, 2.08 - .13 * v - belly(u), eaves * v), 2, 2, paint, .02, 1)
            sheet(p, lambda u, v: ring(a + u, (wide + .10) * (1 - v) ** 1.12 + .05 * v + belly(u) * (1 - v), eaves - .02 + (top - eaves) * v - .16 * math.sin(math.pi * v) * (1 - .3 * v)), 2, 4, paint, .02, 1.05)
            # The valance, cut in tongues.
            sheet(p, lambda u, v: ring(a + u, wide + .115, eaves - .02 - v * (.18 + .10 * math.sin(math.pi * u))), 2, 1, "canvas" if i % 2 else "blue", .012, 1.1)
        # The door: dark, its flaps drawn aside.
        sheet(p, lambda u, v: ring(-.5 + u, 1.80 - .10 * v, eaves * v), 1, 1, "void", .01, 1)
        for side in (-1, 1):
            sheet(p, lambda u, v: ring(side * (.52 - .36 * u * (1 - v) ** .7), 2.10 - .12 * v + .10 * u * (1 - v), .02 + (eaves - .04) * v), 2, 3, "canvas", .02, .95)
        p.lathe([(.05, 0), (.05, .16), (.085, .19), (.06, .25), (0, .30)], "gold", 7, 1, at(0, 0, top - .02))
        p.rod((0, 0, top + .2), (0, 0, top + .95), .014, "wood", 5)
        sheet(p, lambda u, v: Vector((.02 + .62 * u, .05 * math.sin(4 * u), top + .92 - .30 * v * (1 - u * .72) - .05 * u)), 4, 1, "blue", .01, 1.15)
        pegs(p, [(ring(i + .5, wide + .12, eaves), ring(i + .5, 3.05, 0)) for i in range(0, sides, 2)])
        return p

    def ridge_tent(name, seed):
        """A soldiers' tent, 2.5 m wide, 3.6 m long and 1.9 m high, its ridge sagging between two poles."""
        p = Piece(name, seed)
        r = p.random
        half, high, deep = 1.25, 1.88, 1.75
        ridge = lambda v: high - .10 * math.sin(math.pi * v)
        for side in (-1, 1):
            def slope(u, v, side=side):
                y = -deep + 2 * deep * v
                sag = .11 * math.sin(math.pi * u) * (.45 + .55 * math.sin(math.pi * v))
                return Vector((side * half * u ** .94 * (1 + .03 * math.sin(9 * v)), y, ridge(v) * (1 - u) - sag * (1 - u * .4)))
            sheet(p, (lambda u, v: slope(1 - u, v)) if side < 0 else slope, 4, 5, "canvas", .02, r.uniform(.86, 1.02))
        # Closed behind; before, one flap is thrown back.
        sheet(p, lambda u, v: Vector(((half - 2 * half * u) * (1 - v) , deep - .03 + .05 * math.sin(math.pi * u), high * v)), 2, 2, "canvas", .02, .84)
        sheet(p, lambda u, v: Vector(((-half + half * u) * (1 - v), -deep + .05 - .02 * math.sin(5 * u), high * v)), 2, 2, "canvas", .02, .92)
        sheet(p, lambda u, v: Vector((half * (1 - v) * (1 - .12 * u) + .10 * u, -deep - .26 * u * (1 - v), high * v * .97 + .01)), 2, 3, "canvas", .02, .98)
        for y in (-deep - .02, deep + .02):
            p.rod((0, y, 0), (0, y, high + .16), .032, "bark", 5)
        pegs(p, [((side * .42, y, high * .66), (side * 1.95, y * 1.06, 0)) for side in (-1, 1) for y in (-1.5, 0, 1.5)] + [((0, -deep, high + .06), (0, -deep - 1.5, 0)), ((0, deep, high + .06), (0, deep + 1.5, 0))])
        return p

    def fire():
        """The camp's fire: a ring of stones, charred logs, and a pot on three poles."""
        p = Piece("fire")
        r = p.random
        for i in range(10):
            turn = math.tau * i / 10 + r.uniform(-.1, .1)
            p.box((-.12, -.09, -.05), (.12, .09, .10), "stone", .025, .035, matrix=at(.56 * math.sin(turn), .56 * math.cos(turn), .03, math.degrees(-turn) + r.uniform(-15, 15), r.uniform(-8, 8)))
        p.lathe([(.48, 0), (.30, .045), (0, .06)], "ash", 10, 1)
        for i in range(6):
            turn = math.tau * i / 6 + r.uniform(-.2, .2)
            p.rod((.44 * math.cos(turn), .44 * math.sin(turn), .05), (.06 * math.cos(turn), .06 * math.sin(turn), .17), .045, "char", 6)
        top = Vector((0, 0, 1.62))
        for i in range(3):
            turn = math.tau * i / 3 + .5
            foot = Vector((.82 * math.cos(turn), .82 * math.sin(turn), -.03))
            p.rod(foot, top + (top - foot).normalized() * .16, .027, "bark", 5)
        p.lathe([(.05, -.05), (.05, .05)], "rope", 6, 1, at(0, 0, 1.6))
        p.rod((0, 0, 1.55), (0, 0, .86), .010, "iron", 4)
        p.lathe([(0, .44), (.13, .45), (.21, .53), (.22, .64), (.185, .74), (.205, .78), (.18, .78), (.16, .73), (0, .70)], "iron", 10, .8)
        p.extras["flame"] = [0, .16, 0]
        return p

    def benches():
        """Two split logs to sit on, and one stood on end for a block."""
        p = Piece("log-seats")
        for x, y, turn in ((-1.25, .15, 82), (.2, 1.35, -8)):
            M = at(x, y, 0, turn)
            p.rod(M @ Vector((-.72, 0, .17)), M @ Vector((.72, 0, .18)), .18, "bark", 8)
            for end in (-1, 1):
                p.lathe([(.172, 0), (0, .004)], "wood", 8, 1.2, M @ at(end * .722, 0, .175, roll=end * 90))
        p.lathe([(.23, 0), (.215, .2), (.22, .46)], "bark", 9, 1, at(1.25, .4, 0))
        p.lathe([(.215, 0), (0, .006)], "wood", 9, 1.2, at(1.25, .4, .46))
        return p

    return {
        "rope": rope, "hanger": hanger, "fascine-a": lambda: fascine("fascine-a", 1), "fascine-b": lambda: fascine("fascine-b", 2),
        "planks-a": lambda: planks("planks-a", 1), "planks-b": lambda: planks("planks-b", 2), "hurdle": hurdle, "stakes": stakes,
        "pavilion": pavilion, "tent-a": lambda: ridge_tent("tent-a", 1), "tent-b": lambda: ridge_tent("tent-b", 5), "fire": fire, "log-seats": benches,
    }


# ---------------------------------------------------------------- paint and bake

def paints(Nodes, planks):
    """Each paint's material and what picks its output for a pass."""
    out = {}

    def paint(name, build, crease=.16):
        mat = bpy.data.materials.new(name)
        n = Nodes(mat)
        shade = n.add("ShaderNodeAttribute", (), 2, attribute_name="shade")
        colour, rough, metal, height, depth = build(n)
        colour = n.mix(1.0, colour, n.add("ShaderNodeCombineColor", (shade, shade, shade)), "MULTIPLY")
        dark = n.add("ShaderNodeAmbientOcclusion", {"Distance": crease}, 1, samples=16)
        colour = n.mix(1.0, colour, n.mix(n.step(dark, .05, .95), (.30, .28, .26), (1, 1, 1)), "MULTIPLY")
        lights = {"colour": n.add("ShaderNodeEmission", (colour,)), "surface": n.add("ShaderNodeEmission", (n.add("ShaderNodeCombineColor", (1.0, rough, metal)),))}
        lights["relief"] = n.add("ShaderNodeBsdfDiffuse", {"Normal": n.add("ShaderNodeBump", {"Strength": 1.0, "Distance": depth, "Height": height})} if height is not None else ())
        end = n.tree.nodes.new("ShaderNodeOutputMaterial")
        out[name] = (mat, lambda what: n.tree.links.new(lights[what], end.inputs["Surface"]))

    def grained(n, stretch, scale):
        """Noise drawn out along a piece's longest way, whichever that is: by the object's own axes."""
        where = n.add("ShaderNodeVectorMath", (n.add("ShaderNodeNewGeometry"), stretch), operation="MULTIPLY")
        return n.add("ShaderNodeTexNoise", {"Vector": where, "Scale": scale, "Detail": 5.0})

    def wood(n):
        where = n.add("ShaderNodeVectorMath", (n.add("ShaderNodeNewGeometry"), (1 / 1.3,) * 3), operation="MULTIPLY")
        picture = n.add("ShaderNodeTexImage", (where,), image=planks, projection="BOX", projection_blend=.25)
        return n.mix(1.0, picture, (.86, .70, .54), "MULTIPLY"), .88, 0.0, n.add("ShaderNodeRGBToBW", (picture,)), .012

    def barky(dark, light, scale):
        def build(n):
            ridges = n.math("ADD", n.math("MULTIPLY", grained(n, (1, 1, .22), scale), .6), n.math("MULTIPLY", n.noise(scale * 2.2, 4, 3.0), .4))
            return n.mix(n.step(ridges, .36, .62), dark, light), .92, 0.0, ridges, .02
        return build

    def cloth(colour, stain):
        def build(n):
            low = n.step(n.math("ADD", n.axis(2), n.math("MULTIPLY", n.noise(3.0, 5, 2.0), .5)), .75, .05)
            blots = n.step(n.noise(1.7, 6, 8.0), .48, .72)
            dirt = n.math("MAXIMUM", n.math("MULTIPLY", low, .75), n.math("MULTIPLY", blots, .5))
            folds = n.math("ADD", n.math("MULTIPLY", n.noise(5, 3, 1.0), .7), n.math("MULTIPLY", n.noise(90, 2, 6.0), .06))
            return n.mix(dirt, colour, stain), .95, 0.0, folds, .05
        return build

    def rope(n):
        """Three strands laid round each other: slanting stripes about whichever way the piece turns."""
        uv = n.add("ShaderNodeSeparateXYZ", (n.add("ShaderNodeNewGeometry"),), 2)
        x, y = (n.axis(i) for i in (0, 1))
        turn = n.math("DIVIDE", n.math("ARCTAN2", y, x), math.tau)
        lay = n.math("FRACT", n.math("ADD", n.math("MULTIPLY", turn, 3.0), n.math("MULTIPLY", uv, 12.0)))
        strand = n.math("SUBTRACT", 1.0, n.math("ABSOLUTE", n.math("SUBTRACT", n.math("MULTIPLY", lay, 2.0), 1.0)))
        round_ = n.step(strand, 0.0, .8)
        fibre = n.noise(40, 3, 2.0)
        colour = n.mix(round_, (.085, .058, .030), n.mix(fibre, (.36, .27, .15), (.52, .41, .25)))
        return colour, .95, 0.0, n.math("ADD", n.math("MULTIPLY", round_, .9), n.math("MULTIPLY", fibre, .2)), .02

    def plain(colour, other, rough, metal=0.0, scale=30, depth=.004):
        def build(n):
            grain = n.noise(scale, 4, 3.0)
            return n.mix(n.step(grain, .38, .66), colour, other), rough, metal, grain, depth
        return build

    paint("wood", wood)
    paint("twig", barky((.075, .050, .030), (.24, .175, .11), 34), .09)
    paint("bark", barky((.060, .043, .030), (.22, .165, .115), 22))
    paint("char", barky((.010, .009, .009), (.055, .050, .046), 26))
    paint("canvas", cloth((.76, .64, .44), (.33, .24, .135)), .3)
    paint("blue", cloth((.050, .115, .30), (.085, .085, .095)), .3)
    paint("rope", rope, .05)
    paint("iron", plain((.055, .054, .055), (.13, .075, .045), .62, .7, 38))
    paint("gold", plain((.62, .40, .12), (.45, .27, .08), .4, .9))
    paint("stone", plain((.30, .28, .25), (.18, .17, .155), .92, 0.0, 14, .012))
    paint("ash", plain((.20, .19, .18), (.05, .045, .042), .98, 0.0, 16, .01))
    paint("void", lambda n: (n.mix(0.0, (.012, .010, .009), (0, 0, 0)), 1.0, 0.0, None, 0))
    return out


def bake(objects, looks, size):
    scene = bpy.context.scene
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
        obj.data.uv_layers.new(name="atlas")
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    # A rope is seen from close by and is a thousandth of a tent.
    bpy.ops.object.mode_set(mode="OBJECT")
    for obj in objects:
        grow = {"rope": 1.0, "hanger": .35, "pavilion": .55, "tent-a": .6, "tent-b": .6}.get(obj.name, 1.0) * (.30 if obj.name in ("rope", "hanger") else 1)
        layer = obj.data.uv_layers["atlas"].data
        uv = np.empty(len(layer) * 2)
        layer.foreach_get("uv", uv)
        layer.foreach_set("uv", uv * grow)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(margin=.003, rotate=True, shape_method="AABB")
    bpy.ops.object.mode_set(mode="OBJECT")
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = False
    images = {}
    for what, edge in (("colour", size), ("relief", size // 2), ("surface", size // 4)):
        image = images[what] = bpy.data.images.new(f"siege-field.{what}", edge, edge, alpha=False, is_data=what != "colour")
        for mat, show in looks.values():
            show(what)
            node = mat.node_tree.nodes.new("ShaderNodeTexImage")
            node.image = image
            mat.node_tree.nodes.active = node
        bpy.ops.object.bake(type="NORMAL" if what == "relief" else "EMIT", use_clear=True, margin=4)
        image.file_format = "PNG"
        image.pack()
    final = bpy.data.materials.new("siege-field")
    final.use_nodes = True
    final.use_backface_culling = True
    tree = final.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")

    def show(what):
        node = tree.nodes.new("ShaderNodeTexImage")
        node.image = images[what]
        return node.outputs[0]
    tree.links.new(show("colour"), shader.inputs["Base Color"])
    bend = tree.nodes.new("ShaderNodeNormalMap")
    tree.links.new(show("relief"), bend.inputs["Color"])
    tree.links.new(bend.outputs[0], shader.inputs["Normal"])
    split = tree.nodes.new("ShaderNodeSeparateColor")
    tree.links.new(show("surface"), split.inputs[0])
    tree.links.new(split.outputs[1], shader.inputs["Roughness"])
    tree.links.new(split.outputs[2], shader.inputs["Metallic"])
    for obj in objects:
        obj.data.materials.clear()
        obj.data.materials.append(final)
        obj.data.polygons.foreach_set("material_index", [0] * len(obj.data.polygons))
        obj.data.attributes.remove(obj.data.attributes["shade"])


def build(planks, Piece, at, Nodes, size=ATLAS):
    looks, objects, extras = paints(Nodes, planks), [], {}
    for index, (name, make) in enumerate(build_pieces(Piece, at).items()):
        piece = make()
        extras[name], used = piece.extras, piece.paints
        obj = piece.finish()
        for paint in used:
            obj.data.materials.append(looks[paint][0])
        obj.data.set_sharp_from_angle(angle=math.radians(46))
        # The rope is baked about its own axis; nothing else shades it.
        obj.location = (0, 0, 0) if name == "rope" else ((index % 4 + 1) * 9, (index // 4) * 9, 0)
        objects.append(obj)
    bake(objects, looks, size)
    for obj in objects:
        obj.location = (0, 0, 0)
    return objects, extras


def generate(output_path, arguments, inputs):
    if arguments != {"schemaVersion": 1}:
        raise ValueError("siege_field takes schemaVersion 1")
    if set(inputs) != {"halls", "nodes", "woodColour"}:
        raise ValueError("siege_field takes the inputs halls, nodes and woodColour")
    halls, Nodes = inputs.load_source("halls"), inputs.load_source("nodes")["Nodes"]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    objects, extras = build(bpy.data.images.load(inputs["woodColour"]), halls["Piece"], halls["at"], Nodes)
    bpy.ops.object.select_all(action="DESELECT")
    pieces = {}
    for obj in objects:
        obj.select_set(True)
        obj.data.calc_loop_triangles()
        P = np.array([v.co for v in obj.data.vertices])[:, (0, 2, 1)] * (1, 1, -1)
        pieces[obj.name] = {"triangles": len(obj.data.loop_triangles), "bounds": {"min": P.min(0).round(4).tolist(), "max": P.max(0).round(4).tolist()}, **extras[obj.name]}
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True, export_normals=True, export_tangents=False,
        export_vertex_color="NONE", export_image_format="AUTO", export_animations=False, export_cameras=False, export_lights=False, export_extras=False)
    return {"recipe": RECIPE, "unit": "meter", "axes": "right-handed-y-up", "pieces": pieces, "triangleCount": sum(p["triangles"] for p in pieces.values())}
