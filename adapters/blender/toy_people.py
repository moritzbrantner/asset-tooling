"""The toy people (docs/toy-people.md): the parts of one build, or the tools they hold, as low-polygon meshes on one atlas.

An original scripted recipe for the pinned Blender script backend. ``toy_people_shapes.py`` (input ``shapes``) holds the skeletons and the ring
builder, ``toy_people_wardrobe.py`` (``wardrobe``) the heads, hair and clothes, ``toy_people_props.py`` (``props``) the tools and ``toy_people_atlas.py``
(``atlas``) the picture. One run writes every part of one build at three levels of detail, one object each, named ``<part>@<level>``, all skinned
to that build's skeleton; ``src/toy-people.ts`` puts people together from them. ``arguments``: ``schemaVersion`` 1 and ``build``, one of the builds or ``props``.

``COLOR_0`` holds a face's own colour, white where its slot gives it, and the slot's number in alpha (sixteenths).
``lay(build)`` also runs in a live Blender session.
"""
import math
from types import SimpleNamespace

import bpy
import numpy as np
from mathutils import Vector

MATERIAL = "toy-people"
LEVELS = 3


def linear(channel):
    return channel / 12.92 if channel <= .04045 else ((channel + .055) / 1.055) ** 2.4


def to_blender(p):
    return (p[0], -p[2], p[1])


def picture(shapes, atlas):
    pixels = atlas.paint(shapes)
    tall, wide = pixels.shape[:2]
    image = bpy.data.images.new("toy-people-atlas", wide, tall)
    whole = np.ones((tall, wide, 4), "f")
    whole[..., :3] = pixels[::-1]
    image.pixels.foreach_set(whole.ravel())
    image.pack()
    return image


def material(image):
    made = bpy.data.materials.new(MATERIAL)
    tree = made.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    shader.inputs["Roughness"].default_value = .75
    shader.inputs["Metallic"].default_value = 0
    if image is not None:
        texture = tree.nodes.new("ShaderNodeTexImage")
        texture.image = image
        tree.links.new(texture.outputs["Color"], shader.inputs["Base Color"])
    return made


def armature(shapes, rig):
    data = bpy.data.armatures.new(f"toy-{rig.name}")
    o = bpy.data.objects.new(f"toy-{rig.name}", data)
    bpy.context.scene.collection.objects.link(o)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.mode_set(mode="EDIT")
    children = {}
    for joint, parent in shapes.PARENTS.items():
        children.setdefault(parent, []).append(joint)
    for joint, parent in shapes.PARENTS.items():
        bone = data.edit_bones.new(joint)
        bone.head = Vector(to_blender(rig.at[joint]))
        ahead = next((c for c in children.get(joint, ()) if math.dist(rig.at[c], rig.at[joint]) > .012), None)
        bone.tail = Vector(to_blender(rig.at[ahead])) if ahead else bone.head + Vector((0, 0, .04))
        if parent:
            bone.parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    return o


def mesh(part, name, shared, rig=None):
    """A Blender object of a laid part."""
    data = bpy.data.meshes.new(name)
    data.from_pydata([to_blender(p) for p in part.points], [], part.faces)
    uv = data.uv_layers.new(name="UVMap")
    colour = data.color_attributes.new("Color", "BYTE_COLOR", "CORNER")
    corner = 0
    for polygon, places, slot, tint in zip(data.polygons, part.uvs, part.slots, part.colours):
        polygon.use_smooth = True
        rgba = (*(linear(int(tint[i:i + 2], 16) / 255) for i in (1, 3, 5)), slot / 16)
        for place in places:
            uv.data[corner].uv = (place[0], 1 - place[1])
            colour.data[corner].color = rgba
            corner += 1
    for edge in data.edges:
        if frozenset(edge.vertices) in part.sharp:
            edge.use_edge_sharp = True
    data.materials.append(shared)
    data.validate()
    o = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(o)
    if rig is not None:
        for i, weights in enumerate(part.weights):
            kept = sorted(((w, j) for j, w in weights.items() if w > .004), reverse=True)[:4]
            total = sum(w for w, _ in kept)
            for w, joint in kept:
                (o.vertex_groups.get(joint) or o.vertex_groups.new(name=joint)).add([i], w / total, "REPLACE")
        o.parent = rig
        o.modifiers.new("Armature", "ARMATURE").object = rig
    return o


def lay(build, shapes, wardrobe, props, atlas):
    """Every part of ``build`` as objects, and how many triangles each has per level."""
    wardrobe.bind(shapes)
    props.bind(shapes)
    # The picture is painted once, with the tools; the people get it when they are put together.
    shared, counts = material(picture(shapes, atlas) if build == "props" else None), {}
    if build == "props":
        for name, make in props.PROPS.items():
            for level in range(LEVELS):
                part = shapes.Part(name, None, None, level)
                make(part)
                mesh(part, f"{name}@{level}", shared)
                counts.setdefault(name, []).append(part.triangles())
        return counts
    look = shapes.BUILDS[build]
    rig = shapes.Rig(look["skeleton"])
    bones = armature(shapes, rig)
    for name, make in wardrobe.PARTS.items():
        for level in range(LEVELS):
            part = shapes.Part(name, rig, look, level)
            make(part)
            if part.faces:
                mesh(part, f"{name}@{level}", shared, bones)
            counts.setdefault(name, []).append(part.triangles())
    return counts


def generate(output_path, arguments, inputs):
    shapes, wardrobe, props, atlas = (SimpleNamespace(**inputs.load_source(name)) for name in ("shapes", "wardrobe", "props", "atlas"))
    if set(arguments) != {"schemaVersion", "build"} or arguments["schemaVersion"] != 1 or arguments["build"] not in (*shapes.BUILDS, "props"):
        raise ValueError("the toy people take schemaVersion 1 and a build")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    build = arguments["build"]
    counts = lay(build, shapes, wardrobe, props, atlas)
    bpy.ops.export_scene.gltf(filepath=output_path, export_format="GLB", export_yup=True, export_texcoords=True, export_normals=True, export_vertex_color="ACTIVE", export_all_vertex_colors=False,
                              export_animations=False, export_skins=build != "props", export_morph=False, export_cameras=False, export_lights=False, export_extras=False, export_influence_nb=4, export_image_format="AUTO")
    skeleton = shapes.BUILDS[build]["skeleton"] if build != "props" else None
    return {
        "recipe": "toy-people-v1", "build": build, "slots": list(shapes.SLOTS), "cells": list(shapes.CELLS), "triangles": counts,
        **({"skeleton": skeleton, "joints": [{"name": joint, "parent": parent, "at": [round(v, 6) for v in shapes.Rig(skeleton).at[joint]]} for joint, parent in shapes.PARENTS.items()]} if skeleton else {}),
    }
