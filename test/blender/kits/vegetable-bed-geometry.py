"""Blender-native geometry and seed contract for the vegetable bed."""
from pathlib import Path
import importlib.util
import tempfile
from mathutils import Vector

import bpy

ROOT = Path(__file__).resolve().parents[3]
CROP_SOURCE = ROOT / "adapters/blender/settlement_props.py"
spec = importlib.util.spec_from_file_location("settlement_props", CROP_SOURCE)
crop = importlib.util.module_from_spec(spec)
spec.loader.exec_module(crop)


def load(name):
    path = CROP_SOURCE.with_name(name)
    scope = {"__file__": str(path), "__name__": name}
    exec(compile(path.read_text(), str(path), "exec"), scope)
    return scope


kit = load("outpost.py")
kit["use_common"](load("kit_common.py"))
crop.use_kit(kit)


def build(seed):
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    crop.CROP_SEED = seed
    root, info = crop.build("vegetable-bed", bpy.context.scene.collection)
    mesh = next(obj.data for obj in root.children_recursive if obj.type == "MESH")
    points = [tuple(round(v, 6) for v in vertex.co) for vertex in mesh.vertices]
    names = {mat.name for mat in mesh.materials}
    assert {"outpost-crop-outer", "outpost-crop-leaf", "outpost-crop-heart", "outpost-crop-vein", "outpost-carrot-leaf"} <= names
    assert 12000 < sum(len(face.vertices) - 2 for face in mesh.polygons) < 28000
    assert info["collisionProxies"][0]["size"] == [1.8, 0.3, 1.0]
    # Frame footprint and crop height remain appropriate for the consumer.
    assert max(abs(p[0]) for p in points) <= .96
    assert max(abs(p[1]) for p in points) <= .55
    assert .40 < max(p[2] for p in points) < .55
    return points


assert build(1402) == build(1402)
assert build(1402) != build(1403)
# Inspect the exported GLB after reimport rather than trusting Blender's viewport.
# Heart panels are the closed shell; their geometric normals must face away
# from its center so single-sided WebGL materials show the outside.
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)
root = bpy.data.objects.new("head", None)
bpy.context.scene.collection.objects.link(root)
builder = kit["Builder"]("head")
crop.cabbage(builder, "normal-check")
builder.finish(bpy.context.scene.collection, root)
with tempfile.TemporaryDirectory() as directory:
    path = str(Path(directory) / "head.glb")
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", export_normals=True, export_materials="EXPORT")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    bpy.ops.import_scene.gltf(filepath=path)
    mesh = next(obj.data for obj in bpy.context.scene.objects if obj.type == "MESH")
    heart = [face for face in mesh.polygons if mesh.materials[face.material_index].name.startswith("outpost-crop-heart")]
    assert len(heart) > 200
    outward = [face.normal.dot(face.center - Vector((0, 0, .123))) for face in heart]
    assert min(outward) > 0, f"Inward-facing exported cabbage shell: {min(outward)}"
    # Export just the head ribs so their normals are checked independently
    # of the separate veins on the low wrapper leaves.
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    root = bpy.data.objects.new("ribs", None)
    bpy.context.scene.collection.objects.link(root)
    class RibBuilder(kit["Builder"]):
        def faces(self, verts, polys, mat, key="", **kwargs):
            return super().faces(verts, polys, mat, key, **kwargs) if "head-rib" in key else []
    builder = RibBuilder("ribs")
    crop.cabbage(builder, "normal-check")
    builder.finish(bpy.context.scene.collection, root)
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", export_normals=True)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    bpy.ops.import_scene.gltf(filepath=path)
    mesh = next(obj.data for obj in bpy.context.scene.objects if obj.type == "MESH")
    assert len(mesh.polygons) > 30
    assert min(face.normal.dot(face.center - Vector((0, 0, .123))) for face in mesh.polygons) > 0

for seed in (-1, 2**32, True, 1.5):
    try:
        crop.validate({"schemaVersion": 1, "prop": "vegetable-bed", "cropSeed": seed}, {"outpost": 1, "common": 1})
    except ValueError:
        pass
    else:
        raise AssertionError(f"Accepted invalid seed {seed}")
print("vegetable geometry checks passed")
