"""Collision Mesh: ``collision_mesh`` of cliff_outcrop.py (``outcrop``) around the largest loose part, as the limestone kit
sets it."""
import bmesh
import bpy
import numpy as np

COLLISION_RISE, COLLISION_RISE_MAX, COLLISION_FOOT_MIN = 0.18, 0.5, 0.2  # limestone_rocks.py's foot of a low rock


def run(inputs, values, meshes):
    shared = inputs.load_source("looseParts")
    body, *stones = shared["loose_parts"](meshes["Mesh"])
    points = np.empty(len(body.data.vertices) * 3)
    body.data.vertices.foreach_get("co", points)
    points = points.reshape(-1, 3)
    height = float(points[:, 2].max())
    if height <= 0:
        raise ValueError("Collision Mesh: the rock lies below the ground")
    make = inputs.load_source("outcrop")["collision_mesh"]
    foot = max(COLLISION_FOOT_MIN, 1.5 * min(COLLISION_RISE_MAX, COLLISION_RISE * height))
    make.__globals__.update(BURY=values["Bury"], COLLISION_FOOT=foot)
    try:
        hull = make(points, {"height": height, "lean": (values["Lean X"], values["Lean Y"])})
    except IndexError:
        raise ValueError("Collision Mesh: the rock has no surface on one side; connect the whole sculpt, before Simplify Mesh") from None
    mesh = bpy.data.meshes.new("collision")
    mesh.from_pydata([(x, -z, y) for x, y, z in hull["vertices"]], [], hull["triangles"])  # glTF to Blender axes
    bm = bmesh.new()
    bm.from_mesh(mesh)
    closed, volume = all(len(edge.link_faces) == 2 for edge in bm.edges), bm.calc_volume(signed=True)
    bm.free()
    if not closed or volume <= 0:
        raise ValueError("Collision Mesh: the hull is not closed and wound outward")
    obj = bpy.data.objects.new("collision", mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj, {"triangles": shared["triangle_count"](obj), "volume": round(volume, 4), "stones": len(stones)}
