"""The wireframe review tile (#1324, docs/kit-standard.md#creatures-and-characters): the mesh as the scene's camera sees it,
every triangle outlined and the triangle count written in the corner.

A kit's Blender review script calls it beside its shaded tile, with the camera, resolution and pose already set:

    sys.path.insert(0, "<repository>/scripts")
    from review_wireframe import wireframe_tile
    triangles = wireframe_tile(meshes, os.path.join(out, "wire.png"))

Lines are drawn in the shader on the nearest surface, so hidden edges stay hidden and the pose is the scene's. At the game
camera's own pixels a creature's triangles are smaller than a line: use the same view with a narrower field of view, as
scripts/review-creature.py does.
"""

import bpy
from mathutils import Matrix, Vector

SURFACE, LINE, INK = (0.55, 0.57, 0.6), (0.02, 0.03, 0.05), (1.0, 1.0, 1.0)


def triangle_count(objects):
    """The triangles the objects draw, modifiers and pose applied."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    total = 0
    for obj in objects:
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        mesh.calc_loop_triangles()
        total += len(mesh.loop_triangles)
        evaluated.to_mesh_clear()
    return total


def emission(name, colour):
    material = bpy.data.materials.new(name)
    tree = material.node_tree
    tree.nodes.clear()
    shader = tree.nodes.new("ShaderNodeEmission")
    shader.inputs["Color"].default_value = (*colour, 1)
    tree.links.new(shader.outputs[0], tree.nodes.new("ShaderNodeOutputMaterial").inputs["Surface"])
    return material, shader


def wire_material(thickness):
    """A grey surface shaded by how far it faces the camera, its triangles outlined ``thickness`` pixels wide."""
    material, shader = emission("review_wireframe", SURFACE)
    tree = material.node_tree
    wire = tree.nodes.new("ShaderNodeWireframe")
    wire.use_pixel_size = True
    wire.inputs["Size"].default_value = thickness
    facing = tree.nodes.new("ShaderNodeLayerWeight")
    facing.inputs["Blend"].default_value = 0.3
    for source, factor, a, b in ((facing.outputs["Facing"], 0, SURFACE, tuple(c * 0.45 for c in SURFACE)), (wire.outputs["Fac"], 1, None, LINE)):
        mix = tree.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        tree.links.new(source, mix.inputs["Factor"])
        if a is None:
            tree.links.new(previous.outputs[2], mix.inputs[6])
        else:
            mix.inputs[6].default_value = (*a, 1)
        mix.inputs[7].default_value = (*b, 1)
        previous = mix
    tree.links.new(previous.outputs[2], shader.inputs["Color"])
    return material


def label(scene, text, height=0.07):
    """``text`` in the lower left corner of the camera's view, ``height`` of the frame high."""
    camera = scene.camera
    bpy.context.view_layer.update()  # a camera just moved still has its old matrix
    corners = camera.data.view_frame(scene=scene)  # at one metre before the lens
    left, bottom = min(c.x for c in corners), min(c.y for c in corners)
    tall = max(c.y for c in corners) - bottom
    depth = -corners[0].z
    near = camera.data.clip_start * 1.5 / depth
    data = bpy.data.curves.new("review_wireframe_label", "FONT")
    data.body = text
    data.size = tall * height * near
    data.materials.append(emission("review_wireframe_ink", INK)[0])
    obj = bpy.data.objects.new("review_wireframe_label", data)
    scene.collection.objects.link(obj)
    obj.matrix_world = camera.matrix_world @ Matrix.Translation(Vector((left + tall * height * 0.4, bottom + tall * height * 0.4, -depth)) * near)
    return obj


def wireframe_tile(objects, path, thickness=1.0):
    """Render ``objects`` as a wireframe with the scene's camera, resolution and frame to ``path`` (PNG), and return the
    triangle count written on the tile. Everything else the scene shows stays as it is; materials are put back."""
    scene = bpy.context.scene
    count = triangle_count(objects)
    material = wire_material(thickness)
    worn = [(slot, slot.material) for obj in objects for slot in obj.material_slots]
    bare = [obj for obj in objects if not obj.material_slots]
    for slot, _ in worn:
        slot.material = material
    for obj in bare:
        obj.data.materials.append(material)
    text = label(scene, f"{count:,} triangles")
    output = scene.render.filepath
    scene.render.filepath = path
    try:
        bpy.ops.render.render(write_still=True)
    finally:
        scene.render.filepath = output
        for slot, own in worn:
            slot.material = own
        for obj in bare:
            obj.data.materials.clear()
        ink = text.data.materials[0]
        curve = text.data
        bpy.data.objects.remove(text)
        bpy.data.curves.remove(curve)
        for used in (ink, material):
            bpy.data.materials.remove(used)
    return count
