"""Bake Maps: the shared bake (``mapBake``) as it is. The normal map is in object space and is marked so."""


def run(inputs, values, meshes):
    return inputs.load_source("mapBake")["bake"]("Bake Maps", "baked", inputs, values, meshes)
