"""Join Plant: a plant's wood and its leaves as one mesh (docs/geometry-nodes.md#join-plant)."""
import re

import bpy


def run(inputs, values, meshes):
    """The wood first, then the leaves, where each stands. Both keep their slots, UVs and smoothness."""
    wood, leaves = meshes["Wood"], meshes["Leaves"]
    for socket, obj in meshes.items():
        if not obj.data.materials or not all(obj.data.materials):
            raise ValueError(f"Join Plant: '{socket}' has no material slot, so nothing tells it from the rest of the plant")
    # An ivy's stalks have the stems' material: the same one where both look alike, or one of that name with Blender's
    # number behind it. The stalks get a slot of their own, because the levels of detail tell leaves from wood by the slot.
    plain = lambda material: re.sub(r"\.\d{3}$", "", material.name)
    names = {plain(material) for material in wood.data.materials}
    for slot, material in enumerate(leaves.data.materials):
        if plain(material) in names:
            leaves.data.materials[slot] = material.copy()
            leaves.data.materials[slot].name = f"{plain(material)} (leaves)"
    for material in wood.data.materials:
        name = plain(material)
        # The leaves' own of that name has just left its slot, and gives the name up.
        if name in bpy.data.materials and bpy.data.materials[name] not in wood.data.materials[:]:
            bpy.data.materials[name].name = f"{name} (left)"
        if name not in bpy.data.materials:
            material.name = name
    # Joining goes by a UV map's name: the leaves' picture must stay on the map the wood's bark uses.
    for ours, theirs in zip(wood.data.uv_layers, leaves.data.uv_layers):
        theirs.name = ours.name
    with bpy.context.temp_override(active_object=wood, object=wood, selected_objects=[wood, leaves], selected_editable_objects=[wood, leaves]):
        bpy.ops.object.join()
    return wood, {"slots": len(wood.data.materials)}
