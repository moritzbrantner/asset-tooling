"""Raid Defense forest tiles: four appearance stages of one 1 m forest cell, built from the Zoo tree family.

Owner decisions of 2026-11-17 on asset-tooling#133 (Atlas Decision 3.1.4): Raid Defense uses the chunky, toy-style
``zoo-scenery`` tree family adapted to its 1 m cells (Q1 A), as a dedicated ``raid-forest`` kit with one tile
composition per stage (Q2 A):

- ``stocked``: four standing trees, two round and two pine;
- ``thinned``: two of them still standing, fresh stumps where the others stood and pale wood chips;
- ``depleted``: four stumps and the chips, nothing standing;
- ``regrowing``: the four stumps, weathered, with three saplings between them.

The stages are visual data only. Raid Defense keeps each forest tile, its ``stored_wood/wood_capacity``, depletion
and regrowth, and maps that state to a stage; nothing here holds stock, a timer or randomness.

The trees and saplings are the ``zoo_scenery.py`` builders (the declared Python input ``zoo``), placed, scaled and
turned on the tile, so the family's shapes and ``zoo-*`` materials are shared rather than copied. Stumps and chips
are new pieces in the same lathe style. Every stump stands exactly where a ``stocked`` tree stands, so switching
stages keeps each trunk in place.

Frame: metres, glTF right-handed +Y up, front +Z, origin at the centre of the tile on the ground (y = 0). Each stage
is one mesh node ``raid.forest.<stage>.mesh`` with plain-colour materials (no textures, no vertex colours). There
is no randomness: the layout tables below fix every position, size and turn.
"""
import math

import bmesh
import bpy
from mathutils import Matrix, Vector

STAGES = ("stocked", "thinned", "depleted", "regrowing")

# Extra colours in the Zoo palette (sRGB, roughness): the fresh cut face and the weathered one of a regrowing stand.
MATERIALS = {
    "stump-cut": ((0.86, 0.7, 0.47), 0.8),
    "stump-cut-old": ((0.66, 0.57, 0.45), 0.85),
}

# The four tree spots, in Blender axes (x right, y back, front is -y): (x, y, kind, scale, turn in degrees).
# Scale is relative to the Zoo tree (1.51 m tall); the back trees stand taller so the front ones don't hide them.
TREES = (
    (-0.2, 0.19, "round", 0.6, 20),
    (0.21, 0.2, "pine", 0.66, 75),
    (-0.22, -0.2, "pine", 0.54, 140),
    (0.19, -0.19, "round", 0.5, 250),
)
# Stumps per tree spot: (height, cut tilt in degrees, tilt heading). A stump is the spot's scaled Zoo trunk
# (base radius 0.085 m round, 0.07 m pine) widened by STUMP_WIDEN so it still reads from the overhead camera.
STUMPS = ((0.11, 7, 40), (0.09, 9, 200), (0.1, 6, 300), (0.12, 8, 120))
TRUNK_RADIUS = {"round": 0.085, "pine": 0.07}
STUMP_WIDEN = 1.3
# Wood chips: (x, y, turn, length).
CHIPS = ((-0.05, 0.25, 30, 0.1), (0.32, 0.06, 110, 0.085), (-0.33, -0.05, 75, 0.09), (0.05, -0.28, 160, 0.085),
         (0.02, 0.03, 10, 0.1), (-0.09, -0.12, 135, 0.075))
# Saplings between the stumps: (x, y, kind, scale, turn).
SAPLINGS = ((0.0, 0.02, "pine", 0.3, 15), (-0.3, -0.01, "round", 0.26, 200), (0.3, -0.02, "round", 0.3, 95))

# Which tree spots still stand in ``thinned``: the two back trees.
THINNED_STANDING = (0, 1)

zoo = None


def use_zoo(module):
    """Bind the Zoo scenery recipe (a module dict) and add the kit's extra colours to its palette."""
    global zoo
    zoo = module
    zoo["MATERIALS"].update(MATERIALS)


def place(b, build_piece, x, y, scale, turn):
    """Build one Zoo-style piece into a scratch builder, then scale, turn about Z and move it into ``b``."""
    scratch = zoo["Builder"]("scratch")
    build_piece(scratch)
    matrix = Matrix.Translation((x, y, 0)) @ Matrix.Rotation(math.radians(turn), 4, "Z") @ Matrix.Scale(scale, 4)
    bmesh.ops.transform(scratch.bm, matrix=matrix, verts=scratch.bm.verts)
    for face in scratch.bm.faces:
        face.material_index = b.slot(scratch.materials[face.material_index])
    mesh = bpy.data.meshes.new("raid-piece")
    scratch.bm.to_mesh(mesh)
    scratch.bm.free()
    b.bm.from_mesh(mesh)
    bpy.data.meshes.remove(mesh)


def tree_builder(kind):
    return zoo["BUILDERS"][("tree", kind)]


def stump(radius, height, tilt, heading, cut):
    """A short trunk with a root flare under a slanted cut face of colour ``cut``."""
    def build_stump(b):
        flare = [(0, 0), (radius * 1.45, 0), (radius * 1.08, height * 0.3), (radius, height), (0, height)]
        b.lathe("trunk", flare, segments=9)
        # The cut face sits a hair proud of the trunk top and leans, so the stump reads as freshly felled.
        disc = [(0, -0.006), (radius * 0.9, -0.006), (radius * 0.9, 0.004), (0, 0.006)]
        b.lathe(cut, disc, (0, 0, height), segments=9, tilt=(tilt, heading))
    return build_stump


def chip(length):
    def build_chip(b):
        b.lathe("stump-cut", [(0, 0), (length / 2, 0), (length * 0.4, 0.016), (0, 0.018)], segments=4, scale=(1, 0.45, 1))
    return build_chip


def stumps(b, spots, cut):
    for index in spots:
        x, y, kind, scale, turn = TREES[index]
        height, tilt, heading = STUMPS[index]
        place(b, stump(TRUNK_RADIUS[kind] * scale * STUMP_WIDEN, height, tilt, heading, cut), x, y, 1, turn)


def chips(b):
    for x, y, turn, length in CHIPS:
        place(b, chip(length), x, y, 1, turn)


def build_stocked(b):
    for x, y, kind, scale, turn in TREES:
        place(b, tree_builder(kind), x, y, scale, turn)
    return {"trees": len(TREES), "stumps": 0, "saplings": 0}


def build_thinned(b):
    for index in THINNED_STANDING:
        x, y, kind, scale, turn = TREES[index]
        place(b, tree_builder(kind), x, y, scale, turn)
    felled = [i for i in range(len(TREES)) if i not in THINNED_STANDING]
    stumps(b, felled, "stump-cut")
    chips(b)
    return {"trees": len(THINNED_STANDING), "stumps": len(felled), "saplings": 0, "chips": len(CHIPS)}


def build_depleted(b):
    stumps(b, range(len(TREES)), "stump-cut")
    chips(b)
    return {"trees": 0, "stumps": len(TREES), "saplings": 0, "chips": len(CHIPS)}


def build_regrowing(b):
    stumps(b, range(len(TREES)), "stump-cut-old")
    for x, y, kind, scale, turn in SAPLINGS:
        place(b, tree_builder(kind), x, y, scale, turn)
    return {"trees": 0, "stumps": len(TREES), "saplings": len(SAPLINGS)}


BUILDERS = {"stocked": build_stocked, "thinned": build_thinned, "depleted": build_depleted, "regrowing": build_regrowing}


def build(stage, collection, location=(0, 0, 0)):
    """Build one stage under an empty root ``raid.forest.<stage>`` at ``location`` (glTF axes)."""
    if stage not in BUILDERS:
        raise ValueError(f"raid forest stage must be one of {', '.join(STAGES)}")
    root = bpy.data.objects.new(f"raid.forest.{stage}", None)
    root.empty_display_size = 0.2
    collection.objects.link(root)
    b = zoo["Builder"](f"raid.forest.{stage}.mesh")
    info = BUILDERS[stage](b)
    b.finish(collection, root)
    x, y, z = location
    root.location = Vector((x, -z, y))
    return root, info


def generate(output_path, arguments, inputs):
    if not isinstance(arguments, dict) or set(arguments) != {"schemaVersion", "stage"} or arguments["schemaVersion"] != 1:
        raise ValueError("raid forest arguments must be exactly {schemaVersion: 1, stage}")
    if set(inputs) != {"zoo"}:
        raise ValueError("raid forest recipe takes exactly the input 'zoo' (zoo_scenery.py)")
    use_zoo(inputs.load_source("zoo"))
    stage = arguments["stage"]
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    root, info = build(stage, bpy.context.scene.collection)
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
        export_yup=True, export_texcoords=False, export_normals=True, export_tangents=False,
        export_vertex_color="NONE", export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False)
    return {"recipe": "raid-forest-v1", "stage": stage, "unit": "meter", "axes": "right-handed-y-up",
            "origin": "tile-ground-center", "facing": "+Z", "triangleCount": triangles, "bounds": bounds, "piece": info}
