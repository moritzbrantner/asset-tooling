"""Bake Maps: the shared bake (``mapBake``) as it is, with the detailed mesh's shader-node materials rebuilt first
(``shaderMaterials``). The normal map is in object space and is marked so."""


def run(inputs, values, meshes):
    inputs.load_source("shaderMaterials")["build"](inputs, meshes["Detailed"])
    return inputs.load_source("mapBake")["bake"]("Bake Maps", "baked", inputs, values, meshes)
