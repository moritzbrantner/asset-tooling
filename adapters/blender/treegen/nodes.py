"""TreeGen Geometry Nodes groups.

Each group is one composable operation with a documented interface, so the same groups serve a
species node tree in Blender and a Procgen Studio graph (one group per Studio node):

  Trunk      -> curves (level 0)
  Branches   curves -> curves (adds one level grown off a parent level)
  Bark Mesh  curves -> mesh (tubes, bark attributes)
  Leaf Blade -> mesh (one leaf or needle)
  Leaf Spray mesh -> mesh (one leafy shoot)
  Foliage    curves + mesh -> instances (shoots along the twigs)
  Assemble   mesh + instances -> geometry

Curves carry the named attributes later steps read: level, blen (branch length), r0 (base radius),
bseed, tree_h (tree height) and the built-in radius. No socket is a material or object: looks are
inputs stored as attributes that the generic TreeGen materials read.
"""
import math

from builder import B, BO, COL, F, G, I, inp, new_group, out

TAU = math.tau

MAT_BARK, MAT_LEAF, MAT_TWIG = "TreeGen Bark", "TreeGen Leaf", "TreeGen Twig"

SEED = inp("Seed", I, 0, desc="Random seed; the same seed always grows the same tree")


# ------------------------------------------------------------------- trunk
def build_trunk():
    ng, b, i, o = new_group("Trunk", "Grow a trunk curve: tapered, flared at the foot, leaning and bent by noise", [
        SEED,
        inp("Height", F, 12.0, 0.5, 80.0, "Trunk height in metres before variation"),
        inp("Height Variation", F, 0.12, 0.0, 0.5, "Random height change per seed, as a fraction"),
        inp("Radius", F, 0.35, 0.01, 3.0, "Radius at the foot above the flare, in metres"),
        inp("Tip Ratio", F, 0.1, 0.0, 1.0, "Radius at the top as a fraction of the foot's"),
        inp("Taper Power", F, 0.85, 0.1, 4.0, "Taper curve: below 1 thins early, above 1 stays thick longer"),
        inp("Flare", F, 0.7, 0.0, 3.0, "Extra radius at the root flare, as a fraction of the radius"),
        inp("Flare Height", F, 1.0, 0.05, 5.0, "Height in metres over which the flare fades"),
        inp("Lean", F, 0.04, 0.0, 0.5, "Lean of the top as a fraction of the height"),
        inp("Bend", F, 0.05, 0.0, 0.5, "Slow sideways wander as a fraction of the height"),
        inp("Bend Frequency", F, 0.25, 0.0, 4.0, "Wander frequency per metre"),
        inp("Gnarl", F, 0.0, 0.0, 1.0, "Short kinks in metres, strongest low on the trunk"),
        inp("Resolution", I, 48, 4, 256, "Points along the trunk curve"),
    ], [out("Curves", G, "Trunk curve, level 0")])
    seed = i["Seed"]
    h = b.mul(i["Height"], b.rnd(b.sub(1.0, i["Height Variation"]), b.add(1.0, i["Height Variation"]),
                                 b.add(seed, 9001), ident=0))
    rad = b.mul(i["Radius"], b.div(h, i["Height"]))
    line = b.make("GeometryNodeCurvePrimitiveLine", {"Start": (0, 0, 0), "End": b.xyz(0, 0, h)})
    rs = b.make("GeometryNodeResampleCurve", {"Curve": line, "Count": i["Resolution"]})
    b.set(rs.node, "Mode", "Count")
    f, length = b.param()
    seedv = b.vscale(b.xyz(1.37, 2.11, 0.53), seed)
    ncol = b.noise3(b.vadd(b.xyz(0, 0, b.mul(length, i["Bend Frequency"])), seedv), 1.0, 1.0, 0.5, out="Color")
    bend = b.vmul(b.vsub(ncol, (0.5, 0.5, 0.5)), (2, 2, 0.2))
    bend = b.vscale(bend, b.mul(b.mul(i["Bend"], h), b.pw(f, 1.2)))
    ang = b.rnd(0.0, TAU, b.add(seed, 11), ident=0)
    lean = b.vscale(b.xyz(b.m("COSINE", ang), b.m("SINE", ang), 0.0), b.mul(b.mul(i["Lean"], h), b.pw(f, 1.6)))
    gcol = b.noise3(b.vadd(b.xyz(0, 0, b.mul(length, 1.3)), b.vscale(seedv, 3.1)), 1.0, 2.0, 0.6, out="Color")
    gnarl = b.vscale(b.vmul(b.vsub(gcol, (0.5, 0.5, 0.5)), (2, 2, 0)),
                     b.mul(i["Gnarl"], b.mul(b.pw(f, 0.5), b.sub(1.15, f))))
    sp = b.make("GeometryNodeSetPosition", {"Geometry": rs, "Offset": b.vadd(b.vadd(bend, lean), gnarl)})
    taper = b.mix(b.pw(f, i["Taper Power"]), 1.0, i["Tip Ratio"])
    flare = b.pw(b.mx(b.sub(1.0, b.div(length, i["Flare Height"])), 0.0), 3.0)
    r = b.mul(rad, b.add(taper, b.mul(flare, i["Flare"])))
    g = b.make("GeometryNodeSetCurveRadius", {"Curve": sp, "Radius": r})
    for name, val, dt in (("level", 0, "INT"), ("blen", h, "FLOAT"), ("r0", rad, "FLOAT"), ("bseed", seed, "INT"),
                          ("tree_h", h, "FLOAT")):
        g = b.store(g, name, val, dt)
    b.L.new(g, o["Curves"])
    return ng


# ---------------------------------------------------------------- branches
def build_branches():
    ng, b, i, o = new_group("Branches", "Grow one level of branches off the curves of a parent level", [
        inp("Curves", G, desc="Tree curves; children grow off those at Parent Level and are added"),
        inp("Parent Level", I, 0, 0, 8, "Level the new branches grow from (0 = trunk)"),
        SEED,
        inp("Density", F, 2.0, 0.0, 60.0, "Branch sites per metre of parent"),
        inp("Whorl", I, 1, 1, 12, "Branches per site, spread evenly around the parent"),
        inp("Probability", F, 1.0, 0.0, 1.0, "Chance that a site grows"),
        inp("Start", F, 0.3, 0.0, 1.0, "Lowest site as a fraction along the parent"),
        inp("End", F, 0.98, 0.0, 1.0, "Highest site as a fraction along the parent"),
        inp("Length", F, 0.5, 0.0, 2.0, "Branch length as a fraction of the parent's length"),
        inp("Length Base", F, 0.7, 0.0, 2.0, "Length factor at Start"),
        inp("Length Peak", F, 0.3, 0.001, 0.999, "Where along Start..End the longest branches grow"),
        inp("Length Tip", F, 0.2, 0.0, 2.0, "Length factor at End"),
        inp("Length Random", F, 0.25, 0.0, 1.0, "Random shortening per branch"),
        inp("Angle", F, 55.0, 0.0, 180.0, "Angle from the parent at Start, in degrees"),
        inp("Angle Tip", F, 35.0, 0.0, 180.0, "Angle from the parent at End, in degrees"),
        inp("Angle Random", F, 10.0, 0.0, 90.0, "Random angle change in degrees"),
        inp("Phyllotaxis", F, 137.5, 0.0, 360.0, "Turn between successive sites in degrees (180 = alternate)"),
        inp("Spread Random", F, 25.0, 0.0, 180.0, "Random turn around the parent in degrees"),
        inp("Planar", F, 0.0, 0.0, 1.0, "Pull branches into the parent's horizontal plane (flat sprays)"),
        inp("Gravity", F, 0.1, -1.0, 2.0, "Droop of the tip as a fraction of the branch length"),
        inp("Upturn", F, 0.0, -1.0, 2.0, "Lift of the tip as a fraction of the branch length"),
        inp("Noise", F, 0.08, 0.0, 1.0, "Slow wander as a fraction of the branch length"),
        inp("Noise Frequency", F, 1.2, 0.0, 10.0, "Wander frequency per metre"),
        inp("Kink", F, 0.0, 0.0, 1.0, "Short zigzag as a fraction of the branch length (gnarled wood)"),
        inp("Radius Ratio", F, 0.55, 0.0, 1.0, "Base radius as a fraction of the parent's radius there"),
        inp("Tip Ratio", F, 0.15, 0.0, 1.0, "Tip radius as a fraction of the base radius"),
        inp("Min Radius", F, 0.004, 0.0, 0.1, "Thinnest base radius in metres"),
        inp("Collar", F, 0.5, 0.0, 3.0, "Swelling where a branch joins its parent, as a fraction of its radius"),
        inp("Crown Prune", F, 0.0, 0.0, 1.0, "How strongly branches are cut back to the crown envelope"),
        inp("Crown Base", F, 0.3, -0.5, 1.5, "Bottom of the crown envelope as a fraction of tree height"),
        inp("Crown Top", F, 1.05, 0.0, 2.0, "Top of the crown envelope as a fraction of tree height"),
        inp("Crown Width", F, 0.45, 0.01, 2.0, "Envelope radius as a fraction of tree height"),
        inp("Resolution", I, 10, 2, 64, "Points along each branch"),
    ], [out("Curves", G, "The parent curves plus the new level")])
    s = b.add(b.mul(i["Seed"], 7.0), b.mul(b.add(i["Parent Level"], 1.0), 101.0))
    lvl = b.named("level", "INT")
    parents = b.separate(i["Curves"], b.cmp("EQUAL", lvl, i["Parent Level"], "INT"))
    pf, _ = b.param()
    parents = b.store(parents, "pf", pf)
    ctp = b.node("GeometryNodeCurveToPoints", mode="LENGTH")
    b.set(ctp, "Curve", parents)
    b.set(ctp, "Length", b.div(1.0, b.mx(i["Density"], 0.01)))
    tangent, normal = ctp.outputs["Tangent"], ctp.outputs["Normal"]
    orig = b.store(b.store(ctp.outputs["Points"], "pidx", b.index(), "INT"), "widx", 0, "INT")
    dup = b.node("GeometryNodeDuplicateElements", domain="POINT")
    b.set(dup, "Geometry", orig)
    b.set(dup, "Amount", b.sub(i["Whorl"], 1))
    dupg = b.store(dup.outputs["Geometry"], "widx", b.add(dup.outputs["Duplicate Index"], 1.0), "INT")
    pts = b.join(orig, dupg)

    u = b.maprange(b.named("pf"), i["Start"], i["End"], 0.0, 1.0, clamp=False)
    inside = b.band(b.cmp("GREATER_EQUAL", u, 0.0), b.cmp("LESS_EQUAL", u, 1.0))
    keep = b.band(inside, b.rbool(i["Probability"], b.add(s, 1)))

    pidx, widx = b.named("pidx", "INT"), b.named("widx", "INT")
    phi = b.add(b.mul(pidx, b.rad(i["Phyllotaxis"])), b.mul(widx, b.div(TAU, i["Whorl"])))
    phi = b.add(phi, b.rnd(b.mul(b.rad(i["Spread Random"]), -1.0), b.rad(i["Spread Random"]), b.add(s, 2)))
    rot = b.make("ShaderNodeVectorRotate", {"Vector": normal, "Axis": tangent, "Angle": phi},
                 rotation_type="AXIS_ANGLE")
    flat = b.vscale(b.norm(b.v("CROSS_PRODUCT", tangent, (0, 0, 1))),
                    b.sub(b.mul(b.m("MODULO", pidx, 2.0), 2.0), 1.0))
    side = b.norm(b.mix(i["Planar"], rot, flat, "VECTOR"))
    ang = b.rad(b.add(b.mix(u, i["Angle"], i["Angle Tip"]),
                      b.rnd(b.mul(i["Angle Random"], -1.0), i["Angle Random"], b.add(s, 3))))
    d = b.norm(b.vadd(b.vscale(tangent, b.m("COSINE", ang)), b.vscale(side, b.m("SINE", ang))))

    lt = b.m("LESS_THAN", u, i["Length Peak"])
    env = b.mix(lt, b.maprange(u, i["Length Peak"], 1.0, 1.0, i["Length Tip"]),
                b.maprange(u, 0.0, i["Length Peak"], i["Length Base"], 1.0))
    jitter = b.rnd(b.sub(1.0, i["Length Random"]), b.add(1.0, b.mul(i["Length Random"], 0.5)), b.add(s, 4))
    L = b.mx(b.mul(b.mul(b.mul(b.named("blen"), i["Length"]), env), jitter), 0.02)
    # crown envelope: cut the branch where its ray leaves an ellipsoid round the crown
    th = b.named("tree_h")
    cz = b.mul(b.mul(b.add(i["Crown Base"], i["Crown Top"]), 0.5), th)
    rx = b.mx(b.mul(i["Crown Width"], th), 0.01)
    rz = b.mx(b.mul(b.mul(b.sub(i["Crown Top"], i["Crown Base"]), 0.5), th), 0.01)
    inv = b.xyz(b.div(1.0, rx), b.div(1.0, rx), b.div(1.0, rz))
    sp_ = b.vmul(b.vsub(b.position(), b.xyz(0, 0, cz)), inv)
    sd = b.vmul(d, inv)
    qa = b.dot(sd, sd)
    qb = b.mul(2.0, b.dot(sp_, sd))
    qc = b.sub(b.dot(sp_, sp_), 1.0)
    disc = b.mx(b.sub(b.mul(qb, qb), b.mul(4.0, b.mul(qa, qc))), 0.0)
    t = b.div(b.add(b.mul(qb, -1.0), b.m("SQRT", disc)), b.mul(2.0, qa))
    Lc = b.mn(L, b.mx(t, b.mul(L, 0.15)))
    L = b.mix(i["Crown Prune"], L, Lc)

    pr = b.named("radius")
    r0 = b.mn(b.mul(b.mul(pr, i["Radius Ratio"]), b.pw(b.mx(env, 0.05), 0.5)), b.mul(pr, 0.85))
    r0 = b.mx(r0, i["Min Radius"])
    pts = b.store(pts, "blen", L)
    pts = b.store(pts, "r0", r0)
    pts = b.store(pts, "level", b.add(i["Parent Level"], 1), "INT")
    pts = b.store(pts, "bseed", b.rint(0, 100000, b.add(s, 5)), "INT")
    line = b.make("GeometryNodeCurvePrimitiveLine", {"Start": (0, 0, 0), "End": (0, 0, 1)})
    tmpl = b.make("GeometryNodeResampleCurve", {"Curve": line, "Count": i["Resolution"]})
    b.set(tmpl.node, "Mode", "Count")
    align = b.make("FunctionNodeAlignRotationToVector", {"Vector": d}, axis="Z")
    Ls = b.named("blen")  # the child's length as stored above (L itself reads the parent's)
    iop = b.make("GeometryNodeInstanceOnPoints", {"Points": pts, "Selection": keep, "Instance": tmpl,
                                                  "Rotation": align, "Scale": b.xyz(Ls, Ls, Ls)})
    kids = b.make("GeometryNodeRealizeInstances", {"Geometry": iop})
    f, _ = b.param()
    blen = b.named("blen")
    sag = b.mul(b.mul(b.sub(i["Upturn"], i["Gravity"]), blen), b.mul(f, f))
    bs = b.vscale(b.xyz(0.731, 0.177, 0.413), b.named("bseed", "INT"))
    ncol = b.noise3(b.vadd(b.vscale(b.position(), i["Noise Frequency"]), bs), 1.0, 1.0, 0.5, out="Color")
    wander = b.vscale(b.vsub(ncol, (0.5, 0.5, 0.5)), b.mul(b.mul(i["Noise"], blen), b.mul(f, 2.0)))
    kcol = b.noise3(b.vadd(b.vscale(b.position(), b.div(5.0, b.mx(blen, 0.2))), bs), 1.0, 0.0, 0.5, out="Color")
    kink = b.vscale(b.vsub(kcol, (0.5, 0.5, 0.5)), b.mul(b.mul(i["Kink"], blen), b.m("SINE", b.mul(f, math.pi))))
    kids = b.make("GeometryNodeSetPosition", {"Geometry": kids,
                                              "Offset": b.vadd(b.vadd(b.xyz(0, 0, sag), wander), kink)})
    r0 = b.named("r0")
    rr = b.mul(r0, b.mix(b.pw(f, 0.8), 1.0, i["Tip Ratio"]))
    # branch collar: the wood swells into the parent over four base radii
    near = b.pw(b.mx(b.sub(1.0, b.div(b.mul(f, blen), b.mul(r0, 4.0))), 0.0), 2.0)
    rr = b.mul(rr, b.add(1.0, b.mul(i["Collar"], near)))
    kids = b.make("GeometryNodeSetCurveRadius", {"Curve": kids, "Radius": rr})
    b.L.new(b.join(i["Curves"], kids), o["Curves"])
    return ng


# -------------------------------------------------------------- leaf blade
def build_leaf_blade():
    ng, b, i, o = new_group("Leaf Blade", "One leaf (or needle) one metre long along +Y, facing +Z, with UVs", [
        inp("Width", F, 0.5, 0.005, 2.0, "Width as a fraction of the length"),
        inp("Widest", F, 0.7, 0.05, 3.0, "Below 1 the widest point moves towards the base"),
        inp("Tip", F, 1.0, 0.05, 4.0, "Above 1 the ends are pointed, below 1 blunt"),
        inp("Lobes", F, 0.0, 0.0, 12.0, "Number of lobes along each edge (oak)"),
        inp("Lobe Depth", F, 0.0, 0.0, 1.0, "How deep the lobes cut in"),
        inp("Serration", F, 0.0, 0.0, 0.5, "Fine teeth along the edge"),
        inp("Fold", F, 0.25, -1.0, 1.0, "V-fold up from the midrib"),
        inp("Curl", F, 0.15, -1.0, 1.0, "Tip curls down (positive) or up"),
        inp("Twist", F, 0.0, -3.0, 3.0, "Twist about the midrib towards the tip, in radians"),
        inp("Petiole", F, 0.15, 0.0, 0.9, "Bare stalk at the base as a fraction of the length"),
        inp("Rows", I, 9, 2, 64, "Vertices along the leaf"),
        inp("Columns", I, 5, 2, 16, "Vertices across the leaf"),
    ], [out("Mesh", G, "The leaf mesh with UVMap")])
    grid = b.make("GeometryNodeMeshGrid", {"Size X": 1.0, "Size Y": 1.0, "Vertices X": i["Columns"],
                                            "Vertices Y": i["Rows"]}, out=None)
    px, py, _ = b.sep(b.position())
    uu, vv = b.add(px, 0.5), b.add(py, 0.5)
    w = b.pw(b.m("SINE", b.mul(math.pi, b.pw(b.mx(vv, 0.0), i["Widest"]))), i["Tip"])
    lob = b.sub(1.0, b.mul(b.mul(i["Lobe Depth"], 0.5), b.sub(1.0, b.m("COSINE", b.mul(b.mul(vv, i["Lobes"]), TAU)))))
    ser = b.sub(1.0, b.mul(i["Serration"], b.m("ABSOLUTE", b.m("SINE", b.mul(vv, 40.0)))))
    half = b.mul(b.mul(b.mul(w, lob), ser), b.mul(i["Width"], 0.5))
    x = b.mul(b.mul(b.sub(uu, 0.5), 2.0), half)
    y = b.add(i["Petiole"], b.mul(vv, b.sub(1.0, i["Petiole"])))
    z = b.sub(b.mul(i["Fold"], b.m("ABSOLUTE", x)), b.mul(i["Curl"], b.mul(vv, vv)))
    tw = b.mul(i["Twist"], vv)
    xr = b.sub(b.mul(x, b.m("COSINE", tw)), b.mul(z, b.m("SINE", tw)))
    zr = b.add(b.mul(x, b.m("SINE", tw)), b.mul(z, b.m("COSINE", tw)))
    mesh = b.make("GeometryNodeSetPosition", {"Geometry": grid.outputs["Mesh"], "Position": b.xyz(xr, y, zr)})
    mesh = b.store(mesh, "UVMap", grid.outputs["UV Map"], "FLOAT2", "CORNER")
    mesh = b.make("GeometryNodeSetShadeSmooth", {"Geometry": mesh})
    b.L.new(b.set_material(mesh, MAT_LEAF), o["Mesh"])
    return ng


# ------------------------------------------------------------- leaf spray
def build_leaf_spray():
    ng, b, i, o = new_group("Leaf Spray", "One leafy shoot one metre long along +Y: leaves along it, a terminal "
                            "leaf, and the shoot itself, as one mesh", [
        inp("Leaf", G, desc="Leaf mesh (one metre long along +Y)"),
        SEED,
        inp("Count", I, 7, 1, 200, "Leaves along the shoot"),
        inp("Leaf Scale", F, 0.35, 0.0, 2.0, "Leaf length as a fraction of the shoot length"),
        inp("Angle", F, 55.0, 0.0, 180.0, "Leaf angle from the shoot in degrees"),
        inp("Phyllotaxis", F, 180.0, 0.0, 360.0, "Turn between leaves in degrees (180 = alternate)"),
        inp("Up Bias", F, 0.7, 0.0, 1.0, "Turn leaf faces towards the sky"),
        inp("Droop", F, 0.15, -1.0, 1.0, "Shoot tip droop as a fraction of its length"),
        inp("Start", F, 0.15, 0.0, 1.0, "Bare part of the shoot at its base"),
        inp("Size Random", F, 0.2, 0.0, 1.0, "Random leaf size change"),
        inp("Tip Scale", F, 1.15, 0.0, 3.0, "Size of the terminal leaf"),
        inp("Twig Radius", F, 0.012, 0.0, 0.2, "Shoot radius as a fraction of its length"),
        inp("Twig Color", COL, (0.045, 0.036, 0.026), desc="Shoot colour (linear)"),
        inp("Color A", COL, (0.045, 0.095, 0.015), desc="Leaf colour, one end of the range (linear)"),
        inp("Color B", COL, (0.09, 0.15, 0.025), desc="Leaf colour, other end of the range (linear)"),
        inp("Veins", F, 1.0, 0.0, 2.0, "Strength of the drawn veins (0 for needles)"),
        inp("Translucency", F, 0.25, 0.0, 1.0, "Light passing through the leaf"),
        inp("Roughness", F, 0.55, 0.0, 1.0, "Leaf surface roughness"),
    ], [out("Spray", G, "The shoot as one mesh")])
    seed = i["Seed"]
    line = b.make("GeometryNodeCurvePrimitiveLine", {"Start": (0, 0, 0), "End": (0, 1, 0)})
    rs = b.make("GeometryNodeResampleCurve", {"Curve": line, "Count": 8})
    b.set(rs.node, "Mode", "Count")
    _, py, _ = b.sep(b.position())
    shoot = b.make("GeometryNodeSetPosition", {"Geometry": rs,
                                               "Offset": b.xyz(0, 0, b.mul(b.mul(py, py), b.mul(i["Droop"], -1.0)))})
    f, _ = b.param()
    shoot = b.make("GeometryNodeSetCurveRadius", {"Curve": shoot, "Radius": b.mul(i["Twig Radius"],
                                                                                  b.mix(f, 1.0, 0.35))})
    ctp = b.node("GeometryNodeCurveToPoints", mode="COUNT")
    b.set(ctp, "Curve", shoot)
    b.set(ctp, "Count", b.add(i["Count"], 1))
    T = ctp.outputs["Tangent"]
    pts = b.store(ctp.outputs["Points"], "sf", b.div(b.index(), i["Count"]))
    sf = b.named("sf")
    is_tip = b.cmp("GREATER_EQUAL", sf, 0.999)
    keep = b.mx(b.cmp("GREATER_EQUAL", sf, i["Start"]), is_tip)
    phi = b.add(b.mul(b.index(), b.rad(i["Phyllotaxis"])), b.rnd(-0.25, 0.25, b.add(seed, 3)))
    side = b.make("ShaderNodeVectorRotate", {"Vector": (1, 0, 0), "Axis": T, "Angle": phi},
                  rotation_type="AXIS_ANGLE")
    sup = b.make("ShaderNodeVectorRotate", {"Vector": (0, 0, 1), "Axis": T, "Angle": phi},
                 rotation_type="AXIS_ANGLE")
    a = b.mul(b.rad(i["Angle"]), b.sub(1.0, is_tip))
    d = b.norm(b.vadd(b.vscale(T, b.m("COSINE", a)), b.vscale(side, b.m("SINE", a))))
    up = b.norm(b.vadd(b.vscale(b.xyz(0, 0, 1), i["Up Bias"]), b.vscale(sup, b.sub(1.0, i["Up Bias"]))))
    rot = b.make("FunctionNodeAxesToRotation", {"Primary Axis": d, "Secondary Axis": up},
                 primary_axis="Y", secondary_axis="Z")
    grow = b.add(0.65, b.mul(0.35, b.m("SINE", b.mul(sf, math.pi * 0.85))))
    sc = b.mul(b.mul(i["Leaf Scale"], grow), b.rnd(b.sub(1.0, i["Size Random"]), b.add(1.0, i["Size Random"]),
                                                    b.add(seed, 4)))
    sc = b.mul(sc, b.mix(b.m("GREATER_THAN", sf, 0.999), 1.0, i["Tip Scale"]))
    pts = b.store(pts, "leaf_var", b.rnd(0.0, 1.0, b.add(seed, 5)))
    leaves = b.make("GeometryNodeInstanceOnPoints", {"Points": pts, "Selection": keep, "Instance": i["Leaf"],
                                                     "Rotation": rot, "Scale": b.xyz(sc, sc, sc)})
    leaves = b.make("GeometryNodeRealizeInstances", {"Geometry": leaves})
    leaves = b.store(leaves, "Col", b.mixc(b.named("leaf_var"), i["Color A"], i["Color B"]), "FLOAT_COLOR")
    leaves = b.store(leaves, "leaf_look", b.xyz(i["Veins"], i["Translucency"], i["Roughness"]), "FLOAT_VECTOR")
    prof = b.make("GeometryNodeCurvePrimitiveCircle", {"Resolution": 4, "Radius": 1.0})
    twig = b.make("GeometryNodeCurveToMesh", {"Curve": shoot, "Profile Curve": prof, "Scale": b.named("radius"),
                                              "Fill Caps": False})
    twig = b.make("GeometryNodeSetShadeSmooth", {"Geometry": twig})
    twig = b.store(b.set_material(twig, MAT_TWIG), "Col", i["Twig Color"], "FLOAT_COLOR")
    b.L.new(b.join(twig, leaves), o["Spray"])
    return ng


# ---------------------------------------------------------------- foliage
def build_foliage():
    ng, b, i, o = new_group("Foliage", "Place shoots along the finest branches and in a cluster at every tip", [
        inp("Curves", G, desc="Tree curves"),
        inp("Spray", G, desc="Shoot to place (one metre long along +Y)"),
        inp("Min Level", I, 2, 0, 8, "Lowest branch level that carries shoots"),
        SEED,
        inp("Density", F, 8.0, 0.0, 200.0, "Shoots per metre of branch"),
        inp("Start", F, 0.2, 0.0, 1.0, "Bare part at each branch base"),
        inp("Tip Cluster", I, 3, 0, 32, "Extra shoots at each branch tip"),
        inp("Size", F, 0.4, 0.0, 5.0, "Shoot length in metres"),
        inp("Size Random", F, 0.25, 0.0, 1.0, "Random size change"),
        inp("Tip Shrink", F, 0.2, 0.0, 1.0, "Smaller shoots towards branch tips"),
        inp("Angle", F, 50.0, 0.0, 180.0, "Shoot angle from its branch in degrees"),
        inp("Phyllotaxis", F, 137.5, 0.0, 360.0, "Turn between successive shoots in degrees"),
        inp("Up Bias", F, 0.5, 0.0, 1.0, "Turn shoot faces towards the sky"),
        inp("Tilt Random", F, 0.4, 0.0, 2.0, "Random tilt of each shoot"),
    ], [out("Foliage", G, "Shoot instances")])
    s = b.add(i["Seed"], 77)
    twigs = b.separate(i["Curves"], b.cmp("GREATER_EQUAL", b.named("level", "INT"), i["Min Level"], "INT"))
    pf, _ = b.param()
    twigs = b.store(twigs, "pf", pf)
    ctp = b.node("GeometryNodeCurveToPoints", mode="LENGTH")
    b.set(ctp, "Curve", twigs)
    b.set(ctp, "Length", b.div(1.0, b.mx(i["Density"], 0.01)))
    ends = b.make("GeometryNodeCurveEndpointSelection", {"Start Size": 0, "End Size": 1})
    tips = b.make("GeometryNodeCurveToPoints", {"Curve": b.separate(twigs, ends, "POINT"), "Count": 1},
                  out=None, mode="COUNT")
    tdup = b.node("GeometryNodeDuplicateElements", domain="POINT")
    b.set(tdup, "Geometry", b.store(b.store(tips.outputs["Points"], "tipdir", tips.outputs["Tangent"],
                                            "FLOAT_VECTOR"), "tipn", tips.outputs["Normal"], "FLOAT_VECTOR"))
    b.set(tdup, "Amount", i["Tip Cluster"])
    tip_pts = b.store(tdup.outputs["Geometry"], "is_tip", 1.0)
    side_pts = b.store(b.store(ctp.outputs["Points"], "tipdir", ctp.outputs["Tangent"], "FLOAT_VECTOR"),
                       "tipn", ctp.outputs["Normal"], "FLOAT_VECTOR")
    allp = b.join(b.store(side_pts, "is_tip", 0.0), tip_pts)
    T, Nn, is_tip = b.named("tipdir", "FLOAT_VECTOR"), b.named("tipn", "FLOAT_VECTOR"), b.named("is_tip")
    keep = b.mx(b.cmp("GREATER_EQUAL", b.named("pf"), i["Start"]), is_tip)
    phi = b.add(b.mul(b.index(), b.rad(i["Phyllotaxis"])), b.rnd(-0.4, 0.4, b.add(s, 21)))
    side = b.make("ShaderNodeVectorRotate", {"Vector": Nn, "Axis": T, "Angle": phi}, rotation_type="AXIS_ANGLE")
    ang = b.rad(b.mix(is_tip, i["Angle"], b.mul(i["Angle"], 0.6)))
    d = b.norm(b.vadd(b.vscale(T, b.m("COSINE", ang)), b.vscale(side, b.m("SINE", ang))))
    up = b.vadd(b.vscale(b.xyz(0, 0, 1), i["Up Bias"]), b.vscale(side, b.sub(1.0, i["Up Bias"])))
    up = b.vadd(up, b.vscale(b.rvec((-1, -1, -1), (1, 1, 1), b.add(s, 22)), i["Tilt Random"]))
    rot = b.make("FunctionNodeAxesToRotation", {"Primary Axis": d, "Secondary Axis": b.norm(up)},
                 primary_axis="Y", secondary_axis="Z")
    shrink = b.sub(1.0, b.mul(i["Tip Shrink"], b.mx(b.pw(b.named("pf"), 3.0), is_tip)))
    sc = b.mul(b.mul(i["Size"], shrink), b.rnd(b.sub(1.0, i["Size Random"]), b.add(1.0, i["Size Random"]),
                                                b.add(s, 23)))
    allp = b.store(allp, "leaf_rand", b.rnd(0.0, 1.0, b.add(s, 24)))
    iop = b.make("GeometryNodeInstanceOnPoints", {"Points": allp, "Selection": keep, "Instance": i["Spray"],
                                                  "Rotation": rot, "Scale": b.xyz(sc, sc, sc)})
    b.L.new(iop, o["Foliage"])
    return ng


# --------------------------------------------------------------- bark mesh
def bark_height(b, raw, scale, zs, width, wobble, breaks):
    """Bark relief from the seamless bark coordinate: 0 deep in a furrow, about 1 on a ridge top.

    Bark Mesh displaces the trunk and limbs by it and the bark material recomputes it per pixel from the same
    attributes, so the modelled furrows and the shaded ones coincide. Works in both node tree kinds."""
    c = b.vmul(raw, b.xyz(scale, scale, b.mul(scale, zs)))
    wob = b.vsub(b.noise3(c, 0.8, 3.0, 0.5, out="Color"), (0.5, 0.5, 0.5))
    c = b.vadd(c, b.vscale(wob, wobble))
    vor = b.make("ShaderNodeTexVoronoi", {"Vector": c, "Scale": 1.0, "Randomness": 1.0}, out="Distance",
                 voronoi_dimensions="3D", feature="DISTANCE_TO_EDGE")
    ridge = b.maprange(vor, 0.0, b.mx(width, 0.001), interp="SMOOTHSTEP")
    # cross cracks: a second, less stretched cell pattern breaks the ridges into plates
    cz = b.mul(scale, b.mx(b.mul(zs, 3.5), 0.6))
    cc = b.vadd(b.vmul(raw, b.xyz(b.mul(scale, 0.9), b.mul(scale, 0.9), cz)), b.vscale(wob, 0.6))
    crack = b.make("ShaderNodeTexVoronoi", {"Vector": cc, "Scale": 1.0, "Randomness": 1.0}, out="Distance",
                   voronoi_dimensions="3D", feature="DISTANCE_TO_EDGE")
    crack = b.maprange(crack, 0.0, 0.13, interp="SMOOTHSTEP")
    ridge = b.mul(ridge, b.mix(breaks, 1.0, b.add(0.05, b.mul(crack, 0.95))))
    # rounded, rough ridge tops
    rough = b.noise3(c, 4.0, 4.0, 0.6)
    return b.mn(b.mul(ridge, b.add(0.78, b.mul(rough, 0.44))), 1.0)


def bark_color(b, h, furrow, plate, top):
    """Furrow dark, ridge sides the plate colour, ridge tops weathered: Col and the shader share it."""
    col = b.mixc(b.maprange(h, 0.0, 0.45, interp="SMOOTHSTEP"), furrow, plate)
    return b.mixc(b.mul(b.maprange(h, 0.55, 1.0, interp="SMOOTHSTEP"), 0.85), col, top)


def _tube(b, i, curves, sides, ring_len, relief):
    if ring_len is not None:
        rs = b.make("GeometryNodeResampleCurve", {"Curve": curves, "Length": ring_len})
        b.set(rs.node, "Mode", "Length")
        curves = rs
    _, plen = b.param()
    curves = b.store(curves, "pv", plen)
    arc = b.make("GeometryNodeCurveArc", {"Resolution": sides, "Radius": 1.0, "Start Angle": 0.0,
                                          "Sweep Angle": TAU}, mode="RADIUS")
    pf, _ = b.param()
    arc = b.store(arc, "pu", pf)
    mesh = b.make("GeometryNodeCurveToMesh", {"Curve": curves, "Profile Curve": arc,
                                              "Scale": b.named("radius"), "Fill Caps": False})
    pu, pv, r0 = b.named("pu"), b.named("pv"), b.named("r0")
    T = i["Bark Scale"]
    th = b.mul(pu, TAU)
    rr = b.div(r0, T)
    seedoff = b.mul(b.named("bseed", "INT"), 0.0137)
    coord = b.xyz(b.mul(b.m("COSINE", th), rr), b.mul(b.m("SINE", th), rr),
                  b.add(b.div(pv, b.mul(T, i["Bark Stretch"])), seedoff))
    mesh = b.store(mesh, "bark_coord", coord, "FLOAT_VECTOR")
    ut = b.mx(b.m("ROUND", b.div(b.mul(r0, TAU), T)), 1.0)
    mesh = b.store(mesh, "UVMap", b.xyz(b.mul(pu, ut), b.div(pv, T), 0.0), "FLOAT2", "CORNER")
    if not relief:
        # too thin to model: the shader draws the relief, the viewer colour takes its middle
        return b.store(mesh, "bark_h", 0.6)
    h = bark_height(b, coord, i["Ridge Scale"], i["Ridge Stretch"], i["Furrow Width"], i["Ridge Wobble"],
                    i["Ridge Breaks"])
    swell = b.noise3(b.vmul(coord, (0.5, 0.5, 0.2)), 1.0, 2.0, 0.5)
    depth = b.mul(b.mul(i["Bark Depth"], relief), b.mn(b.div(r0, 0.25), 1.0))
    disp = b.add(b.mul(b.sub(h, 1.0), depth), b.mul(b.sub(swell, 0.5), b.mul(depth, 2.0)))
    lobes = b.pw(b.mx(b.m("COSINE", b.add(b.mul(th, i["Buttresses"]), seedoff)), 0.0), 3.0)
    fall = b.m("EXPONENT", b.mul(b.div(pv, i["Buttress Height"]), -1.0))
    but = b.mul(b.mul(b.mul(lobes, fall), i["Buttress"]), b.mul(b.named("radius"), relief))
    nrm = b.node("GeometryNodeInputNormal").outputs[0]
    mesh = b.make("GeometryNodeSetPosition", {"Geometry": mesh, "Offset": b.vscale(nrm, b.add(disp, but))})
    return b.store(mesh, "bark_h", h)


def build_bark_mesh():
    ng, b, i, o = new_group("Bark Mesh", "Turn tree curves into bark tubes with seamless bark coordinates, UVs, "
                            "furrows, root buttresses and the bark look as attributes", [
        inp("Curves", G, desc="Tree curves"),
        inp("Bark Scale", F, 0.5, 0.01, 5.0, "Size in metres of one bark coordinate unit"),
        inp("Bark Stretch", F, 3.0, 0.1, 10.0, "How much longer than wide a coordinate unit runs up the stem"),
        inp("Bark Depth", F, 0.03, 0.0, 0.3, "Depth of the modelled furrows on the trunk in metres"),
        inp("Buttress", F, 0.35, 0.0, 3.0, "Root buttress swelling as a fraction of the radius"),
        inp("Buttresses", F, 5.0, 0.0, 12.0, "Number of root buttresses"),
        inp("Buttress Height", F, 0.6, 0.01, 5.0, "Height in metres over which buttresses fade"),
        inp("Trunk Sides", I, 64, 3, 256, "Sides of the trunk tube; enough to model the furrows"),
        inp("Limb Sides", I, 18, 3, 64, "Sides of first-level branches"),
        inp("Twig Sides", I, 5, 3, 32, "Sides of finer branches"),
        inp("Ring Length", F, 0.03, 0.005, 2.0, "Trunk ring spacing in metres (limbs use three times this)"),
        inp("Plate Color", COL, (0.14, 0.11, 0.08), desc="Colour of the ridge sides (linear)"),
        inp("Top Color", COL, (0.2, 0.18, 0.15), desc="Weathered colour of the ridge tops (linear)"),
        inp("Furrow Color", COL, (0.012, 0.009, 0.007), desc="Colour inside the furrows (linear)"),
        inp("Upper Color", COL, (0.14, 0.11, 0.08), desc="Bark colour high on the tree (pine's orange)"),
        inp("Upper Start", F, 2.0, 0.0, 2.0, "Fraction of tree height where the upper colour begins"),
        inp("Upper Blend", F, 0.2, 0.01, 1.0, "Fraction of tree height over which it blends in"),
        inp("Ridge Scale", F, 4.5, 0.1, 20.0, "Fine ridges per coarse pattern unit"),
        inp("Ridge Stretch", F, 0.3, 0.05, 4.0, "Below 1 the fine ridges run longer up the stem"),
        inp("Furrow Width", F, 0.3, 0.0, 0.6, "Width of the fine furrows"),
        inp("Ridge Wobble", F, 0.5, 0.0, 2.0, "How wavy the fine ridges run"),
        inp("Ridge Breaks", F, 0.5, 0.0, 1.0, "Cross cracks that break the ridges into plates"),
        inp("Algae", F, 0.3, 0.0, 1.0, "Green algae in the furrows and on the weather side"),
        inp("Moss", F, 0.4, 0.0, 1.0, "Moss on upward faces near the ground"),
        inp("Lichen", F, 0.3, 0.0, 1.0, "Pale lichen patches"),
        inp("Lenticels", F, 0.0, 0.0, 1.0, "Dark horizontal lenticels and fissured patches (birch)"),
    ], [out("Mesh", G, "Bark mesh")])
    lvl = b.named("level", "INT")
    m0 = _tube(b, i, b.separate(i["Curves"], b.cmp("EQUAL", lvl, 0, "INT")), i["Trunk Sides"], i["Ring Length"], 1.0)
    m1 = _tube(b, i, b.separate(i["Curves"], b.cmp("EQUAL", lvl, 1, "INT")), i["Limb Sides"],
               b.mul(i["Ring Length"], 3.0), 0.5)
    m2 = _tube(b, i, b.separate(i["Curves"], b.cmp("GREATER_EQUAL", lvl, 2, "INT")), i["Twig Sides"], None, None)
    mesh = b.make("GeometryNodeSetShadeSmooth", {"Geometry": b.join(m0, m1, m2)})
    _, _, pz = b.sep(b.position())
    up = b.maprange(b.div(pz, b.mx(b.named("tree_h"), 0.1)), i["Upper Start"],
                    b.add(i["Upper Start"], i["Upper Blend"]), interp="SMOOTHSTEP")
    plate = b.mixc(up, i["Plate Color"], i["Upper Color"])
    top = b.mixc(up, i["Top Color"], i["Upper Color"])
    mesh = b.store(mesh, "bark_plate", plate, "FLOAT_COLOR")
    mesh = b.store(mesh, "bark_top", top, "FLOAT_COLOR")
    mesh = b.store(mesh, "Col", bark_color(b, b.named("bark_h"), i["Furrow Color"], plate, top), "FLOAT_COLOR")
    mesh = b.store(mesh, "bark_furrow", i["Furrow Color"], "FLOAT_COLOR")
    mesh = b.store(mesh, "bark_a", b.xyz(i["Ridge Scale"], i["Ridge Stretch"], i["Furrow Width"]), "FLOAT_VECTOR")
    mesh = b.store(mesh, "bark_b", b.xyz(i["Ridge Wobble"], i["Lichen"], i["Lenticels"]), "FLOAT_VECTOR")
    mesh = b.store(mesh, "bark_c", b.xyz(i["Ridge Breaks"], i["Algae"], i["Moss"]), "FLOAT_VECTOR")
    b.L.new(b.set_material(mesh, MAT_BARK), o["Mesh"])
    return ng


# ---------------------------------------------------------------- assemble
def build_assemble():
    ng, b, i, o = new_group("Assemble", "Join the bark and the foliage into one tree", [
        inp("Bark", G, desc="Bark mesh"),
        inp("Foliage", G, desc="Foliage instances"),
        inp("Show Foliage", BO, True, desc="Include the foliage"),
    ], [out("Tree", G, "The tree")])
    sw = b.node("GeometryNodeSwitch", input_type="GEOMETRY")
    b.set(sw, "Switch", i["Show Foliage"])
    b.set(sw, "True", i["Foliage"])
    b.L.new(b.join(i["Bark"], sw.outputs[0]), o["Tree"])
    return ng


BUILDERS = [build_trunk, build_branches, build_leaf_blade, build_leaf_spray, build_foliage, build_bark_mesh,
            build_assemble]


def build_all():
    return [f() for f in BUILDERS]
