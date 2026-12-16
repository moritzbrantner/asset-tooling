"""Surface dressing with Blender's Poisson disk scatter and the library's Seeded Value."""
import bpy

FAMILY = "geology"
FIELD = "Rock Field"
GROUPS = (FIELD,)
GEOMETRY_KINDS = {FIELD: {"inputs": {"Terrain": "mesh", "Rock": "mesh"}, "outputs": {"Mesh": "mesh"}}}


def paint(b, mesh, name, rgb, selection=True):
    material = bpy.data.materials.new(name)
    material.diffuse_color = (*rgb, 1)
    if material.node_tree:
        shader = material.node_tree.nodes["Principled BSDF"]
        shader.inputs["Base Color"].default_value = material.diffuse_color
        shader.inputs["Roughness"].default_value = .91
    assign = b.add("GeometryNodeSetMaterial")
    b.feed(assign.inputs["Geometry"], mesh)
    b.feed(assign.inputs["Selection"], selection)
    assign.inputs["Material"].default_value = material
    return assign.outputs["Geometry"]


def build(c):
    tree = c.tree(FIELD, "Expose strata on steep slopes and bed a seeded field of stones into gentler ground.")
    for name, description in (("Terrain", "Upward-facing terrain in metres."), ("Rock", "A solid stone in metres.")):
        c.socket(tree, name, "INPUT", "NodeSocketGeometry", description)
    c.socket(tree, "Seed", "INPUT", "NodeSocketInt", "Scatter, scale, rotation and weathering.", 42, 0, 1000000)
    for name, description, default, low, high in [
        ("Spacing", "Minimum distance between stone centres in metres.", 1.8, .25, 30),
        ("Density", "Maximum candidates per square metre. Zero leaves just the relief.", .22, 0, 2),
        ("Scale", "Largest stone as a multiple of the input rock.", 1, .05, 5),
        ("Burial", "Fraction of stone height below its surface anchor.", .38, .1, .8),
        ("Cliff Angle", "Slope in degrees where exposed stone replaces soil.", 43, 10, 85),
        ("Bed Height", "Metres per layer of exposed rock.", 1.2, .15, 12),
    ]:
        c.socket(tree, name, "INPUT", "NodeSocketFloat", description, default, low, high)
    c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", "Terrain and embedded stones in one local frame.")
    b = c.Builder(tree)
    source = b.add("NodeGroupInput").outputs
    b.seed = source["Seed"]
    up = b.split(b.normal())[2]
    position = b.position()
    elevation = b.split(position)[2]
    weather = b.noise(position, .39, b.seeded(0, 100, 1, index=0))
    beds = b.modulo((elevation + weather * .5) / source["Bed Height"], 1)
    limit = b.cos(c.F(b, source["Cliff Angle"]) * .01745329252)
    # Smooth the slope field separately from geometry. Preserve the exact input surface.
    slope = b.blur(up, 2)
    steep = b.gt(limit, slope)
    smooth = b.add("GeometryNodeSetShadeSmooth", domain="FACE")
    b.feed(smooth.inputs["Geometry"], source["Terrain"])
    ground = paint(b, smooth.outputs["Geometry"], "Upland turf", (.108, .142, .065))
    ground = paint(b, ground, "Weathered soil", (.246, .181, .11), b.gt(limit + .071 + weather * .14, slope))
    ground = paint(b, ground, "Exposed limestone", (.335, .299, .25), steep)
    ground = paint(b, ground, "Shale bed", (.235, .204, .171), steep * b.gt(beds, .68))

    # Keep centres away from tile edges, and cap the realized face count even for dense input rocks.
    box = b.add("GeometryNodeBoundBox")
    b.feed(box.inputs["Geometry"], source["Terrain"])
    edge = b.min(*(b.min(p - a, z - p) for p, a, z in zip(
        b.split(position)[:2], b.split(box.outputs["Min"]), b.split(box.outputs["Max"]))))
    bounds = b.add("GeometryNodeBoundBox")
    b.feed(bounds.inputs["Geometry"], source["Rock"])
    low, high = (b.split(bounds.outputs[key]) for key in ("Min", "Max"))
    inset = b.max(high[0] - low[0], high[1] - low[1]) * source["Scale"] * .8
    scatter = b.add("GeometryNodeDistributePointsOnFaces", distribute_method="POISSON")
    for key, value in (("Mesh", source["Terrain"]), ("Seed", b.seed), ("Distance Min", source["Spacing"]),
                       ("Density Max", source["Density"]), ("Selection", b.gt(up, b.max(limit, .8)) * b.gt(edge, inset)),
                       ("Density Factor", b.clamp01((1 - up) * 3 + weather * .65))):
        b.feed(scatter.inputs[key], value)

    # Recenter arbitrary rock inputs, then move the pivot inside the stone before scaling it.
    pivot = b.xyz((low[0] + high[0]) * -.5, (low[1] + high[1]) * -.5,
                  -low[2] - (high[2] - low[2]) * source["Burial"])
    move = b.add("GeometryNodeTransform")
    b.feed(move.inputs["Geometry"], source["Rock"])
    b.feed(move.inputs["Translation"], pivot)
    stone = paint(b, move.outputs["Geometry"], "Fallen limestone", (.31, .283, .24))
    # A skew toward small fragments, with independently seeded elongation and yaw.
    size = (.22 + b.seeded(0, 1, 2) ** 2 * .78) * source["Scale"]
    count = b.add("GeometryNodeAttributeDomainSize", component="MESH")
    b.feed(count.inputs["Geometry"], source["Rock"])
    cap = b.floor(500000 / b.max(1, count.outputs["Face Count"]))
    trim = b.add("GeometryNodeDeleteGeometry", domain="POINT")
    b.feed(trim.inputs["Geometry"], scatter.outputs["Points"])
    b.feed(trim.inputs["Selection"], b.gt(b.add("GeometryNodeInputIndex").outputs[0], cap - 1))
    instance = b.add("GeometryNodeInstanceOnPoints")
    b.feed(instance.inputs["Points"], trim.outputs["Geometry"])
    b.feed(instance.inputs["Instance"], stone)
    b.feed(instance.inputs["Scale"], b.xyz(size, size * b.seeded(.68, 1.12, 3), size * b.seeded(.58, 1.18, 4)))
    b.feed(instance.inputs["Rotation"], b.xyz(0, 0, b.seeded(0, 6.283185307, 5)))
    realize = b.add("GeometryNodeRealizeInstances")
    b.feed(realize.inputs["Geometry"], instance.outputs["Instances"])
    join = b.add("GeometryNodeJoinGeometry")
    for mesh in (ground, realize.outputs["Geometry"]):
        b.feed(join.inputs["Geometry"], mesh)
    b.feed(b.add("NodeGroupOutput").inputs["Mesh"], join.outputs["Geometry"])
    return {FIELD: tree}
