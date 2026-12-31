"""The library's shader-node materials, rebuilt where they are baked (``shaderMaterials``, asset-tooling#1309).

A material made by a shader-node group travels as a plain colour with a record of its group and values
(geometry_nodes_interchange.py). ``build`` gives the material its nodes back: the group feeds the material's own
Principled BSDF, which is where ``bake_level`` of lod_bake.py reads a surface.
"""
import json
from types import SimpleNamespace

SHADER_GROUP_KEY = "shaderGroup"
SURFACE = {"Color": "Base Color", "Roughness": "Roughness", "Metallic": "Metallic", "Normal": "Normal"}


def build(inputs, obj):
    """Wire the recorded group into every such material of ``obj``."""
    families, trees, core = {}, {}, None
    for slot in obj.material_slots:
        if slot.material is None or SHADER_GROUP_KEY not in slot.material:
            continue
        slot.material = slot.material.copy()  # another input with this material shares it, and keeps its plain colour
        record = json.loads(slot.material[SHADER_GROUP_KEY])
        family = record["family"]
        if family not in families:
            core = core or SimpleNamespace(**inputs.load_source("core"))
            families[family] = inputs.load_source(f"family.{family}")["build"](core)
        named = (family, record["group"])
        if named not in trees:
            made = families[family][record["group"]]
            trees[named] = made() if callable(made) else made  # as geometry_nodes.py reads a family
        tree = slot.material.node_tree
        principled = next(node for node in tree.nodes if node.type == "BSDF_PRINCIPLED")
        group = tree.nodes.new("ShaderNodeGroup")
        group.node_tree = trees[named]
        for name, value in record["values"].items():
            group.inputs[name].default_value = value
        for name, socket in SURFACE.items():
            tree.links.new(group.outputs[name], principled.inputs[socket])
