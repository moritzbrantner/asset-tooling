"""A mesh taken apart into its connected parts and put together again (``looseParts``)."""
import bmesh
import bpy

PART_WELD = 1e-4  # metres: a sculpt's polar grid closes its crown in a ring of points this close together


def triangle_count(obj):
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def loose_parts(obj):
    """``obj`` split into its connected parts, largest first."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=PART_WELD)
    bm.to_mesh(obj.data)
    bm.free()
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.separate(type="LOOSE")
    bpy.ops.object.mode_set(mode="OBJECT")
    return sorted(bpy.context.selected_objects, key=lambda part: (-triangle_count(part), part.name))


def joined(body, parts):
    bpy.ops.object.select_all(action="DESELECT")
    for part in (body, *parts):
        part.select_set(True)
    bpy.context.view_layer.objects.active = body
    if parts:
        bpy.ops.object.join()
    return body
