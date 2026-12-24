"""The bake behind Bake Maps and Bake Rock Surface (``mapBake``): ``bake_level`` of lod_bake.py (``lodBake``)."""

MAX_MISSED = 0.1  # the share of a bake's texels whose ray may miss the detailed mesh before the bake is refused


def refuse_misses(observed, size, group):
    """A bake whose rays do not find the detailed mesh fills the gap from its neighbours; refuse it instead."""
    covered = observed["coverage"] * size * size
    missed = observed["misses"]["colour"] / max(1.0, covered)
    if missed > MAX_MISSED:
        raise ValueError(f"{group}: {missed:.0%} of the surface found no detailed mesh behind it; Detailed and Mesh must be the same shape in the same place")
    return {**observed, "missed": round(missed, 4)}


def read_occlusion(material, socket):
    """Feed the glTF occlusion ``socket`` from the red of the packed map whose green is the roughness. ``bake_level``
    leaves that to its caller, and the interchange writes ``occlusionTexture`` only from a wired socket."""
    tree = material.node_tree
    principled = next(node for node in tree.nodes if node.type == "BSDF_PRINCIPLED")
    packed = principled.inputs["Roughness"].links[0].from_node
    tree.links.new(packed.outputs["Red"], socket)


def bake(group, name,inputs, values, meshes, adjust=None, tangent=None):
    """``bake_level`` onto a fresh unwrap. It measures its own ray distance from the 95th percentile of the gap between
    the two meshes. An operation may ``adjust`` the globals of its module first, and ``tangent`` turns the baked
    object-space normal map into a tangent-space one; without it the material says that the map is in object space."""
    size, low = values["Texture Size"], meshes["Mesh"]
    if size & (size - 1):
        raise ValueError(f"{group}: Texture Size must be a power of two, not {size}")
    low.data.materials.clear()
    bake_level = inputs.load_source("lodBake")["bake_level"]
    if adjust:
        adjust(bake_level.__globals__)
    low, images, observed = bake_level(
        [low], [meshes["Detailed"]], size, values["Samples"], values["Margin"], values["Occlusion"])
    material = low.data.materials[0]
    material.name = name
    if values["Occlusion"]:
        read_occlusion(material, bake_level.__globals__["occlusion_socket"](material))
    if tangent:
        images["normal"] = tangent(low, images["normal"])
    else:
        material["normalMapSpace"] = "object"
    inputs.load_source("packedImages")["pack"](images, name)
    return low, refuse_misses(observed, size, group)
