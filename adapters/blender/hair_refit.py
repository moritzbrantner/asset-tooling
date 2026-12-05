"""Hair refit (#856): a hairstyle fitted to the male head, moved onto the female head as the shape key ``fit.female``.

The declared inputs are ``source`` (static meshes in the male rest model space: hairstyles fitted to the male head),
``male`` and ``female`` (each figure's fit target: its head on its skeleton, at rest). Every vertex keeps its direction
from the cranium's centre and its height over the scalp in that direction: it lands that high over the female scalp
in the same direction from her cranium's centre. Where a direction leaves through the open neck the nearest skin is
used, as in ``hair_beards.Head.radial``. Last, any vertex closer than 0.6 mm to her skin is lifted to it.

Only the shape key comes back onto the shipped piece (``scripts/build-hair-kit.ts`` bakes it into the positions), so the
piece's materials, UVs and attributes stay as they were. No randomness is used.
"""
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

KEY = "fit.female"
HEADS = {"male": "SuperHero_Male", "female": "Superhero_Female"}
CLEAR = .0006


def validate(p, inputs):
    if type(p) is not dict or set(p) != {"schemaVersion"} or p["schemaVersion"] != 1:
        raise ValueError("the hair refit takes schemaVersion 1 and nothing else")
    if set(inputs) != {"source", "male", "female"}:
        raise ValueError("the hair refit takes exactly the inputs source, male and female")


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path, bone_heuristic="BLENDER", guess_original_bind_pose=False)
    return [o for o in bpy.data.objects if o not in before]


class Scalp:
    """A figure's head at rest: its BVH, the cranium's centre and the skin's radius in a direction from it."""

    def __init__(self, objects, name):
        for o in objects:
            if o.type == "ARMATURE":
                o.data.pose_position = "REST"
        bpy.context.view_layer.update()
        head = next((o for o in objects if o.type == "MESH" and o.name.split(".")[0] == name), None)
        if head is None:
            raise ValueError(f"the fit target has no {name} mesh")
        group = head.vertex_groups.get("Head")
        if group is None:
            raise ValueError(f"{name} has no Head vertex group")
        dg = bpy.context.evaluated_depsgraph_get()
        evaluated = head.evaluated_get(dg)
        mesh = evaluated.to_mesh()
        m = head.matrix_world
        verts = [m @ v.co for v in mesh.vertices]
        mesh.calc_loop_triangles()
        self.tree = BVHTree.FromPolygons(verts, [tuple(t.vertices) for t in mesh.loop_triangles])
        on_head = [verts[v.index] for v in head.data.vertices if any(g.group == group.index and g.weight > .5 for g in v.groups)]
        evaluated.to_mesh_clear()
        top = max(p.z for p in on_head)
        # The cranium's centre: 11 cm under the top of the head, midway front to back in a band at that height.
        z = top - .11
        band = [p for p in on_head if abs(p.z - z) < .01]
        self.centre = Vector((0, (min(p.y for p in band) + max(p.y for p in band)) / 2, z))
        self.top = top

    def radial(self, d):
        hit = self.tree.ray_cast(self.centre, d, .4)
        if hit[0] is not None:
            return hit[3]
        near = self.tree.find_nearest(self.centre + d * .09)
        return (near[0] - self.centre).dot(d) if near[0] is not None else .09

    def lift(self, p):
        loc, normal, _, _ = self.tree.find_nearest(p, .05)
        # The skin's faces wind outward, so a point under the skin is behind its nearest face.
        if loc is None:
            return p
        if (p - loc).dot(normal) < CLEAR:
            return loc + normal * CLEAR
        return p


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    male = Scalp(import_glb(inputs["male"]), HEADS["male"])
    female = Scalp(import_glb(inputs["female"]), HEADS["female"])
    for action in list(bpy.data.actions):
        bpy.data.actions.remove(action)
    pieces = [o for o in import_glb(inputs["source"]) if o.type == "MESH"]
    report = {}
    for obj in sorted(pieces, key=lambda o: o.name):
        if obj.data.shape_keys:
            raise ValueError(f"{obj.name} already has shape keys; refit the unkeyed piece")
        m = obj.matrix_world
        inverse = m.inverted()
        obj.shape_key_add(name="Basis", from_mix=False)
        key = obj.shape_key_add(name=KEY, from_mix=False)
        moved, lifted = 0.0, 0
        for v in obj.data.vertices:
            p = m @ v.co
            rel = p - male.centre
            d = rel.normalized()
            height = rel.length - male.radial(d)
            q = female.centre + d * (female.radial(d) + height)
            lifted_q = female.lift(q)
            if (lifted_q - q).length > 1e-7:
                lifted += 1
            key.data[v.index].co = inverse @ lifted_q
            moved = max(moved, (lifted_q - p).length)
        report[obj.name] = {"vertices": len(obj.data.vertices), "maxMove": round(moved, 4), "lifted": lifted}
    bpy.ops.object.select_all(action="DESELECT")
    for o in pieces:
        o.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True,
        export_normals=True, export_tangents=False, export_animations=False, export_skins=False, export_morph=True,
        export_morph_normal=True, export_cameras=False, export_lights=False, export_extras=False, export_materials="NONE")
    return {"recipe": "hair-refit-v1", "key": KEY,
            "centres": {"male": [round(x, 4) for x in male.centre], "female": [round(x, 4) for x in female.centre]},
            "pieces": report}
