"""Non-destructive detail and rendering controls on a mesh branch. Local Z is up."""
import math

FAMILY = "techniques"
SIDES = "Surface Sides"
CULL = "Remove Hidden Faces"
SMOOTH = "Smooth By Angle"
BOX = "Box Projection UV"
UV_TRIM = "Trim Sheet UV"
WIND = "Wind Weights"
RAIN, SOOT, WEAR, OXIDATION, SCRATCHES, TRIM, WARNING = "Rain Streaks", "Soot Deposits", "Edge Wear", "Metal Oxidation", "Surface Scratches", "Raised Trim", "Warning Decal"
LAYERS = {
    RAIN: ("rain", "Wet vertical streaks on the stock finish."),
    SOOT: ("soot", "Darken the stock finish with rough deposits."),
    WEAR: ("wear", "Polish convex detail in the stock height field."),
    OXIDATION: ("oxidation", "Tarnish exposed stock metal."),
    SCRATCHES: ("scratches", "Cut fine lines into the stock metal normal map."),
    TRIM: ("trim", "Raise seams and studs on stock metal without extra faces."),
    WARNING: ("warning", "Stencil on Warning, Enamel, Teal or Gunmetal stock."),
}
GROUPS = (SIDES, CULL, SMOOTH, BOX, UV_TRIM, WIND, RAIN, SOOT, WEAR, OXIDATION, SCRATCHES, TRIM, WARNING)
GEOMETRY_KINDS = {name: {"inputs": {"Part": "mesh"}, "outputs": {"Mesh": "mesh"}} for name in GROUPS}
GEOMETRY_KINDS[SIDES]["inputs"]["Lining"] = "mesh"


def build(c):
    result = {}

    def group(name, description, *settings):
        tree = result[name] = c.tree(name, description)
        c.socket(tree, "Part", "INPUT", "NodeSocketGeometry", "Mesh to treat. Branch proxies before this step.")
        for key, kind, note, *limits in settings:
            c.socket(tree, key, "INPUT", "NodeSocket"+kind, note, *limits)
        c.socket(tree, "Mesh", "OUTPUT", "NodeSocketGeometry", description)
        b = c.Builder(tree)
        src = b.add("NodeGroupInput").outputs
        return b, src

    def send(mesh):
        b.feed(b.add("NodeGroupOutput").inputs["Mesh"], mesh)

    b, src = group(SIDES, "Choose the visible side of an outward mesh. Supply a finished interior or flip the original faces.",
                   ("Lining", "Geometry", "Optional interior, already facing the viewer inside. An empty mesh uses reversed Part faces."),
                   ("Mode", "Int", "0 outside, 1 inside, 2 both. Apply before fitting unrelated solids.", 0, 0, 2))

    def choose(condition, yes, no):
        switch = b.add("GeometryNodeSwitch", input_type="GEOMETRY")
        b.feed(switch.inputs["Switch"], condition)
        b.feed(switch.inputs["True"], yes)
        b.feed(switch.inputs["False"], no)
        return switch.outputs["Output"]

    size = b.add("GeometryNodeAttributeDomainSize", component="MESH")
    b.feed(size.inputs["Geometry"], src["Lining"])
    flip = b.add("GeometryNodeFlipFaces")
    b.feed(flip.inputs["Mesh"], src["Part"])
    inside = choose(b.gt(size.outputs["Face Count"], 0), src["Lining"], flip.outputs["Mesh"])
    both = b.add("GeometryNodeJoinGeometry")
    b.feed(both.inputs["Geometry"], inside)
    b.feed(both.inputs["Geometry"], src["Part"])
    send(choose(b.gt(src["Mode"], 1), both.outputs["Geometry"],
                choose(b.gt(src["Mode"], 0), inside, src["Part"])))

    b, src = group(CULL, "Delete faces pointing into a known solid backing. This does not test occlusion.",
                   ("Direction", "Vector", "Local outward normal to remove. Zero disables removal.", (0, 1, 0), -1, 1),
                   ("Tolerance", "Float", "Cone half angle in degrees.", 5, 0, 89))
    delete = b.add("GeometryNodeDeleteGeometry", domain="FACE", mode="ALL")
    alignment = b.vmath("DOT_PRODUCT", b.normal(), b.vmath("NORMALIZE", src["Direction"]))
    threshold = b.math("COSINE", c.F(b, src["Tolerance"]) * math.pi / 180)
    b.feed(delete.inputs["Geometry"], src["Part"])
    b.feed(delete.inputs["Selection"], b.gt(alignment, threshold - .000001))
    send(delete.outputs["Geometry"])

    b, src = group(SMOOTH, "Shade gently turning surfaces together and keep hard rims without adding edges.",
                   ("Angle", "Float", "Maximum smooth angle in degrees.", 40, 0, 180))
    faces = b.add("GeometryNodeSetShadeSmooth", domain="FACE")
    b.feed(faces.inputs["Geometry"], src["Part"])
    b.feed(faces.inputs["Shade Smooth"], True)
    edges = b.add("GeometryNodeSetShadeSmooth", domain="EDGE")
    b.feed(edges.inputs["Geometry"], faces.outputs["Geometry"])
    angle = b.add("GeometryNodeInputMeshEdgeAngle").outputs["Unsigned Angle"]
    b.feed(edges.inputs["Shade Smooth"], b.gt(c.F(b, src["Angle"])*math.pi/180 + .000001, angle))
    send(edges.outputs["Geometry"])

    b, src = group(BOX, "Project the dominant face axis at a consistent texture density across joined pieces.",
                   ("Tile", "Float", "Metres per repeat.", 1, .001, 100),
                   ("Offset", "Vector", "Projection origin in metres.", (0, 0, 0), -1000, 1000))
    x, y, z = b.split(b.position() - c.V(b, src["Offset"]))
    # Use one axis per face even on a smooth cylinder. Per-corner normals would tear the UVs.
    field = b.add("GeometryNodeFieldOnDomain", data_type="FLOAT_VECTOR", domain="FACE")
    b.feed(field.inputs["Value"], b.normal())
    nx, ny, nz = map(b.abs, b.split(field.outputs["Value"]))
    cap, side = b.gt(nz, b.max(nx, ny)), b.gt(nx, ny)
    tile = c.F(b, src["Tile"])
    u = b.mix(side * (1-cap), x, y) / tile
    v = b.mix(cap, z, y) / tile
    send(b.store(src["Part"], "UVMap", b.xyz(u, v, 0), "FLOAT2", "CORNER"))

    b, src = group(UV_TRIM, "Fit existing UVs into a horizontal trim band. U can repeat along the strip.",
                   ("Start", "Float", "Lower V coordinate in Blender.", 0, 0, 1),
                   ("Height", "Float", "Band height in UV units.", .25, .0001, 1),
                   ("Repeats", "Float", "Horizontal texture repetitions.", 1, .001, 1000),
                   ("Inset", "Float", "Padding on both sides as a fraction of band height.", .02, 0, .49))
    u, v, _ = b.split(b.attribute("UVMap", vector=True))
    # Stock projections can have negative coordinates or span several tiles.
    extent = b.add("GeometryNodeAttributeStatistic", data_type="FLOAT", domain="CORNER")
    b.feed(extent.inputs["Geometry"], src["Part"])
    b.feed(extent.inputs["Attribute"], v)
    v = (v - c.F(b, extent.outputs["Min"])) / b.max(.000001, extent.outputs["Range"])
    pad = c.F(b, src["Inset"])
    height = c.F(b, src["Height"])
    band = b.min(src["Start"], 1-height) + (pad + v*(1-2*pad))*height
    send(b.store(src["Part"], "UVMap", b.xyz(u*c.F(b, src["Repeats"]), band, 0), "FLOAT2", "CORNER"))

    b, src = group(WIND, "Write bend, flutter and gust phase for the runtime wind shader. The base stays fixed.",
                   ("Base", "Float", "Root height in metres.", 0, -1000, 1000),
                   ("Height", "Float", "Distance from base to tip in metres.", 1, .001, 1000),
                   ("Flutter", "Float", "Tip flutter.", .25, 0, 1),
                   ("Phase", "Float", "Gust offset in turns.", .5, 0, 1))
    z = b.split(b.position())[2]
    h = b.clamp01((z-c.F(b, src["Base"]))/c.F(b, src["Height"]))
    mesh = b.store(src["Part"], "BEND", h*h)
    mesh = b.store(mesh, "FLUTTER", h*c.F(b, src["Flutter"]))
    send(b.store(mesh, "GUST_PHASE", src["Phase"]))

    for name, (key, note) in LAYERS.items():
        b, src = group(name, note+" Bake with Finish Stock. One strength per material.",
                       ("Strength", "Float", "Overrides this layer for the connected material.", .5, 0, 1))
        # Join Geometry fills missing attributes with zero. Reserve that value for inheritance.
        send(b.store(src["Part"], "stock_"+key, 1+c.F(b, src["Strength"]), "FLOAT", "FACE"))
    return result
