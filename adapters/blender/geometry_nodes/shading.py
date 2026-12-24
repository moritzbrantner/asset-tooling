"""Groups that put a material on geometry (asset-tooling#1309, docs/geometry-nodes.md#materials)."""

FAMILY = "shading"
SET_MATERIAL = "Set Material"
GROUPS = (SET_MATERIAL,)
GEOMETRY_KINDS = {SET_MATERIAL: {"inputs": {"Mesh": "mesh"}, "outputs": {"Mesh": "mesh"}}}


def build(c):
    tree = c.tree(
        SET_MATERIAL,
        "Give a whole mesh one material in place of its own. The material keeps its nodes until Bake Maps turns them into "
        "maps; until then the mesh shows its plain colour.",
    )
    c.socket(tree, "Mesh", "INPUT", "NodeSocketGeometry", "The mesh, in metres.")
    c.socket(tree, "Material", "INPUT", "NodeSocketMaterial", "The material, from a material group such as Stone Material.")
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "The mesh with the material.")
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    assign = b.add("GeometryNodeSetMaterial")
    b.feed(assign.inputs["Geometry"], source["Mesh"])
    b.feed(assign.inputs["Material"], source["Material"])
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], assign.outputs["Geometry"])
    return {SET_MATERIAL: tree}
