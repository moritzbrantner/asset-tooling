"""The twelve mesh sockets of the operations that handle a whole atlas at once (``atlasMeshes``)."""
import bpy

ATLAS_MESHES = tuple(f"Mesh {index + 1}" for index in range(12))


def every_socket(meshes):
    """The connected ``meshes`` by socket, with an empty mesh for each socket that has none. In socket order: the
    arguments arrive sorted by name, "Mesh 10" before "Mesh 2"."""
    made = {}
    for socket in ATLAS_MESHES:
        made[socket] = meshes.get(socket)
        if not made[socket]:
            made[socket] = bpy.data.objects.new(socket, bpy.data.meshes.new(socket))
            bpy.context.scene.collection.objects.link(made[socket])
    return made
