"""MTree (Modular Tree, https://github.com/GoodPie/modular_tree), the tree kits' golden standard (#1138).

The owner chose MTree on 2026-12-13 as the baseline the Greyhaven tree kits are grown with
(docs/trees.md). This module is the conifers' adapter to it, so every recipe drives it the same way:

* ``load(archive)`` reads the pinned MTree release archive (``src/mtree.ts``'s ``MTREE_SOURCE``, the official Linux
  add-on zip). Its MIT C++ core, ``m_tree`` (PyPI ``modular-tree``), is the wheel inside it for this Blender's Python;
  its GPL-3.0-or-later add-on code is run from the archive as it is, never copied into this repository: its mesh
  conversion (``mesh_utils.create_mesh_from_cpp``) and its leaf distribution (``node_groups.distribute_leaves``, the
  Geometry Nodes group the add-on puts on a tree). Meshes MTree generates are not GPL;
* ``grow`` builds MTree's node chain (trunk, branches, twigs) from a plain spec and executes it; ``mesh`` meshes it
  with MTree's ``ManifoldMesher``: one connected, UV-mapped mesh of quads in which every branch grows out of its parent,
  with MTree's attributes per vertex (``radius``, ``direction``, ``stem_id``, ``hierarchy_depth``, ``branch_extent``,
  ``pivot_position``, ``phyllotaxis_angle``);
* ``level_chain`` gives ``grow`` the chain for a tree described by its trunk and branch levels (counts, spans, angles,
  lengths), as greyhaven_trees.py's snags, the Scots pines and the old growth are;
* ``leaf_cards`` scatters cards with MTree's leaf distribution (points on the thin wood, aligned to the branch there);
* ``wood`` keeps the wood a level draws (``hierarchy_depth`` and ``radius``) and caps what it cut and MTree left open;
* ``displace_foot`` is the reference video's trunk-foot displacement (Cinematic Cookie, *Creating Photorealistic Trees
  That Don't Suck!*): the foot subdivided, displaced under a spherical gradient around it and faded into the
  undisplaced trunk;
* ``wind`` derives each vertex's branch weight and phase from MTree's branch hierarchy and its Pivot Painter data
  (``pivot_position``, ``branch_extent``, ``stem_id``), as its Unity and Unreal exporters read them.

Everything is seeded: MTree's functions take their seeds from the spec and the leaf distribution its seed input.
"""
import hashlib
import importlib.util
import io
import math
import os
import sys
import tempfile
import zipfile

import bmesh
import bpy
import numpy
from mathutils import Vector, noise
from mathutils.kdtree import KDTree

VERSION = "5.6.0"
# The add-on's leaf distribution group reads these: no camera, so its distance LOD and culling never apply.
FAR = 1.0e6
UPRIGHT = 0.22  # how hard each trunk segment of ``level_chain`` turns back to vertical, so trunks wander but do not lean over
# A ``broken`` tree (``level_chain``): the share of their length its branches grow, and how often a limb snaps along it.
SNAP_REACH, SNAP_CHANCE = 0.8, 0.35
GOLDEN_RATIO_CONJUGATE = 0.61803398875  # MTree's Pivot Painter stem-id hash (pivot_painter/core.py)
FLOAT_ATTRIBUTES = ("radius", "stem_id", "hierarchy_depth", "branch_extent", "phyllotaxis_angle")
VECTOR_ATTRIBUTES = ("direction", "pivot_position")
CROWN_SHAPES = ("Conical", "Spherical", "Hemispherical", "Cylindrical", "TaperedCylindrical", "Flame", "InverseConical", "TendFlame")
_LOADED = {}


def core(library):
    """MTree's core from its native ``library``'s bytes. A process can load it only once, so a warm Blender's next run (#1067)
    takes the one already there, also when world_sources.py loaded it, if it is the same library."""
    digest = hashlib.sha256(library).hexdigest()
    loaded = sys.modules.get("m_tree")
    if loaded is None:
        with tempfile.TemporaryDirectory(prefix="mtree-") as directory:
            path = os.path.join(directory, "m_tree.so")
            with open(path, "wb") as out:
                out.write(library)
            spec = importlib.util.spec_from_file_location("m_tree", path)
            loaded = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(loaded)
        loaded.library_sha256 = digest
        sys.modules["m_tree"] = loaded
    if getattr(loaded, "library_sha256", None) != digest:
        raise RuntimeError("mtree: another m_tree is already imported")
    return loaded


def load(archive):
    """``(m_tree, mesh_utils, node_groups)`` from the pinned MTree archive: the core from the wheel for this Python
    (``cp311`` or ``cp313``), the add-on's two modules executed from the archive. Fails closed on any other version."""
    if archive in _LOADED:
        return _LOADED[archive]
    tag = f"cp{sys.version_info.major}{sys.version_info.minor}"
    with zipfile.ZipFile(archive) as z:
        manifest = z.read("blender_manifest.toml").decode()
        if f'version = "{VERSION}"' not in manifest:
            raise RuntimeError(f"mtree: the archive is not MTree {VERSION}")
        wheels = [n for n in z.namelist() if n.startswith("wheels/") and f"-{VERSION}-{tag}-{tag}-" in n]
        if len(wheels) != 1:
            raise RuntimeError(f"mtree: no MTree {VERSION} wheel for Python {tag} in the archive (Blender's Python is {sys.version.split()[0]})")
        with zipfile.ZipFile(io.BytesIO(z.read(wheels[0]))) as wheel:
            library = wheel.read(next(n for n in wheel.namelist() if n.startswith("m_tree/m_tree.") and n.endswith(".so")))
        sources = {name: z.read(f"python_classes/{name}.py").decode() for name in ("mesh_utils", "resources/node_groups")}
    m_tree = core(library)
    modules = []
    for name, source in sources.items():
        namespace = {"__name__": f"mtree_addon_{name.replace('/', '_')}"}
        exec(compile(source, f"modular_tree/python_classes/{name}.py", "exec"), namespace)
        modules.append(namespace)
    _LOADED[archive] = (m_tree, modules[0], modules[1])
    return _LOADED[archive]


def _constant(m, value):
    return m.PropertyWrapper(m.ConstantProperty(float(value)))


def _curve(m, start, end, power=1.0):
    """A property from ``start`` at the parent's foot to ``end`` at its tip (MTree's SimpleCurveProperty)."""
    curve = m.SimpleCurveProperty()
    curve.x_min, curve.y_min, curve.x_max, curve.y_max, curve.power = 0.0, float(start), 1.0, float(end), float(power)
    wrapper = m.PropertyWrapper()
    wrapper.set_simple_curve_property(curve)
    return wrapper


def _value(m, value):
    return _curve(m, *value) if isinstance(value, (tuple, list)) else _constant(m, value)


def _branches(m, p, seed):
    """One MTree BranchFunction from a plain spec: ``length``, ``radius`` (its start radius as a share of the parent's)
    and ``angle`` are constants or ``(foot, tip)`` curves along the parent; the rest MTree's own fields."""
    f = m.BranchFunction()
    f.seed = int(seed)
    f.length = _value(m, p["length"])
    f.start_radius = _value(m, p["radius"])
    f.end_radius = float(p.get("endRadius", 0.05))
    f.randomness = _value(m, p.get("randomness", 0.3))
    f.start_angle = _value(m, p["angle"])
    f.flatness = float(p.get("flatness", 0.5))
    f.resolution = float(p.get("resolution", 2.0))
    f.break_chance = float(p.get("breakChance", 0.0))
    d = f.distribution
    d.start, d.end, d.density, d.phillotaxis = float(p["start"]), float(p["end"]), float(p["density"]), float(p.get("phyllotaxis", 137.5))
    g = f.gravity
    g.strength, g.stiffness, g.up_attraction = float(p["gravity"]), float(p.get("stiffness", 0.1)), float(p.get("up", 0.0))
    s = f.split
    s.probability, s.radius, s.angle = float(p.get("split", 0.0)), float(p.get("splitRadius", 0.8)), float(p.get("splitAngle", 35.0))
    if p.get("shape"):
        c = f.crown
        c.shape, c.base_size, c.height = getattr(m.CrownShape, p["shape"]), float(p.get("crownBase", 0.0)), -1.0
        c.angle_variation = float(p.get("angleVariation", 0.0))
    return f


def grow(m, spec, seed):
    """MTree's tree for ``spec``: ``trunk`` (length, radius, endRadius, shape, up, randomness, resolution) and a list
    of ``branches`` levels, each growing on the one before (the first on the trunk). Executed, ready to mesh."""
    t = spec["trunk"]
    trunk = m.TrunkFunction()
    trunk.seed = int(seed)
    trunk.length = float(t["length"])
    trunk.start_radius = float(t["radius"])
    trunk.end_radius = float(t.get("endRadius", 0.02))
    trunk.shape = float(t.get("shape", 0.7))
    trunk.up_attraction = float(t.get("up", 0.6))
    trunk.randomness = float(t.get("randomness", 0.1))
    trunk.resolution = float(t.get("resolution", 3.0))
    parent = trunk
    for level, p in enumerate(spec["branches"]):
        child = _branches(m, p, seed + 101 * (level + 1))
        parent.add_child(child)
        parent = child
    tree = m.Tree()
    tree.set_trunk_function(trunk)
    tree.execute_functions()
    return tree


def lerp_angle(degrees):
    """MTree's ``start_angle`` for a branch that leaves its parent at ``degrees``: MTree blends the parent's direction and
    the sideways one by angle / 90, which is not that angle between 0 and 90."""
    a = math.radians(min(degrees, 130))
    return 90.0 * math.sin(a) / (math.sin(a) + math.cos(a))


def last_origin(first, spacing, segment, segments, count):
    """Where MTree stops for exactly ``count`` branches on a parent of equal segments, the first ``first`` metres up it and
    the rest ``spacing`` apart: its own running length at the last of them, which loses what is left of a segment after
    the last branch on it, so it lags behind the true length. The parent's last segment bears none."""
    running, ahead, grown = 0.0, first, 0
    for _ in range(segments - 1):
        if ahead > segment:
            ahead -= segment
            running += segment
            continue
        left = segment - ahead
        running += ahead
        here = int(left / spacing) + 1
        for k in range(here):
            running += spacing if k else 0.0
            grown += 1
            if grown == count:
                return running
        ahead = spacing - (left - (here - 1) * spacing)
    return running


def level_chain(spec, bury, detail=1):
    """MTree's node chain (``grow``) for a tree given by its trunk (length, radius, lean, bend, sides, rings) and branch
    ``levels`` (``count`` branches over ``span`` of the parent, their ``angle`` and ``length`` as a share of the parent's
    from the first to the last, ``radius`` as a share of the parent's, ``bend``, ``lift`` and ``segs``): the trunk is
    ``bury`` metres longer, for its buried foot, and the lowest branches leave widest and reach furthest. ``bend`` and
    ``lift`` are a segment's, so ``detail`` times finer steps wander as far. A ``broken`` tree's branches are
    shorter and end blunt, and a limb may snap (MTree's break chance). MTree grows its trunk one step longer than asked and a branch one shorter."""
    length, radius, _lean, bend, _sides, rings = spec["trunk"]
    finer = math.sqrt(detail)
    total, steps = length + bury, rings * detail
    step = total / steps
    density = (steps - 1) / (total - step)
    trunk = {"length": total - step, "radius": radius, "endRadius": radius * (0.12 if spec["leader"] else 0.55), "shape": 0.8,
             "up": UPRIGHT / detail * density, "randomness": bend / finer * density, "resolution": density * 1.0001}
    branches, parent = [], total
    for depth, lv in enumerate(spec["levels"]):
        least, most = lv["span"]
        most = min(most, 1.0 - 1.0 / steps)
        spacing = (most - least) * parent / lv["count"]
        first = least * parent + spacing / 2
        share = [1.0 - spec.get("taper", 0.35) * s if spec["leader"] and depth == 0 else 1.0 for s in (least, most)]
        snapped = SNAP_REACH if spec.get("broken") else 1.0
        reach = [parent * s * t * snapped for s, t in zip(reversed(lv["length"]), share)]
        mean = sum(reach) / 2
        steps_here = max(1, round(lv["segs"] * snapped)) * detail
        step_here = mean / steps_here
        branches.append({
            "start": first / parent, "end": (last_origin(first, spacing, step, steps, lv["count"]) + spacing / 4) / parent, "density": 1.0 / spacing - 0.001,
            "length": tuple(r + step_here for r in reach), "angle": tuple(lerp_angle(a) for a in reversed(lv["angle"])),
            "radius": lv["radius"], "endRadius": 0.2 if snapped == 1.0 else 0.45,
            "breakChance": SNAP_CHANCE / mean if snapped < 1.0 and depth == 0 else 0.0,
            "randomness": lv["bend"] / finer / step_here, "up": lv["lift"] / max(1e-6, lv["bend"]) / finer, "flatness": 0.0,
            "resolution": 1.0 / step_here, "gravity": 0.0,
        })
        parent, step, steps = mean, step_here, steps_here
    return {"trunk": trunk, "branches": branches}


def mesh(loaded, tree, radial, smooth, name="mtree", drop=0.0):
    """MTree's ManifoldMesher mesh of ``tree`` (``radial`` points around the trunk, ``smooth`` iterations), turned into
    a Blender mesh by the add-on's own conversion, lowered by ``drop`` metres (a trunk buried below the ground)."""
    m, mesh_utils, _groups = loaded
    mesher = m.ManifoldMesher()
    mesher.radial_n_points = int(radial)
    mesher.smooth_iterations = int(smooth)
    data = bpy.data.meshes.new(name)
    mesh_utils["create_mesh_from_cpp"](data, mesher.mesh_tree(tree))
    if drop:
        co = numpy.zeros(len(data.vertices) * 3, dtype=numpy.float32)
        data.vertices.foreach_get("co", co)
        co[2::3] -= drop
        data.vertices.foreach_set("co", co)
        pivots = attribute(data, "pivot_position")
        pivots[:, 2] -= drop
        data.attributes["pivot_position"].data.foreach_set("vector", pivots.ravel())
        data.update()
    return data


def scale(data, factor, drop):
    """Scale MTree's mesh uniformly about its buried foot (``drop`` metres below the origin), its pivots, radii and
    branch extents with it, as greyhaven_trees.py's ``scale_tree`` fits a skeleton to its height."""
    foot = numpy.array([0.0, 0.0, -drop], dtype=numpy.float32)
    co = attribute(data, "position")
    data.vertices.foreach_set("co", ((co - foot) * factor + foot).ravel())
    pivots = attribute(data, "pivot_position")
    data.attributes["pivot_position"].data.foreach_set("vector", ((pivots - foot) * factor + foot).ravel())
    for name in ("radius", "branch_extent"):
        data.attributes[name].data.foreach_set("value", attribute(data, name) * factor)
    data.update()


def attribute(data, name):
    """One of MTree's per-vertex attributes as a numpy array (vectors as rows)."""
    if name in VECTOR_ATTRIBUTES or name == "position":
        out = numpy.zeros(len(data.vertices) * 3, dtype=numpy.float32)
        data.attributes[name].data.foreach_get("vector", out)
        return out.reshape(-1, 3)
    out = numpy.zeros(len(data.vertices), dtype=numpy.float32)
    data.attributes[name].data.foreach_get("value", out)
    return out


def strip_attributes(data):
    """Drop MTree's attributes, so the glTF export carries only what the kit declares."""
    for name in FLOAT_ATTRIBUTES + VECTOR_ATTRIBUTES + ("leaf_normal",):
        if name in data.attributes:
            data.attributes.remove(data.attributes[name])


def surface(data, max_radius):
    """The area (m²) of the faces MTree's leaf distribution can put leaves on: thinner than ``max_radius``."""
    radius = attribute(data, "radius")
    data.calc_loop_triangles()
    area = 0.0
    for poly in data.polygons:
        if sum(radius[v] for v in poly.vertices) / len(poly.vertices) < max_radius:
            area += poly.area
    return area


def leaf_cards(loaded, data, cells, leaves, seed, collection):
    """Cards scattered by MTree's leaf distribution (the add-on's Geometry Nodes group) over ``data``: for each cell
    ``(name, width, share)`` a quad of that width and unit length along +Z, distributed at its ``share`` of
    ``leaves["count"]`` cards over the wood thinner than ``leaves["maxRadius"]``, sized ``leaves["scale"]`` (varied by
    ``scaleVariation``), turned by ``rotation`` (``mode`` 0, MTree's random) or by MTree's phyllotaxis (``mode`` 1).
    The quad lies in the leaf's YZ plane: MTree turns its Z onto the branch by the least rotation, whose axis is level
    across the branch, so a card lies flat along a level twig, as a spray of needles does, rather than standing on edge.
    Returns each card's four corners (stem pair first) and its cell, in the distribution's order."""
    _m, _mesh_utils, groups = loaded
    area = max(1e-6, surface(data, leaves["maxRadius"]))
    host = bpy.data.objects.new("mtree_leaf_host", data)
    collection.objects.link(host)
    cards = []
    for index, (cell, width, share) in enumerate(cells):
        quad = bpy.data.meshes.new(f"mtree_leaf_{cell}")
        quad.from_pydata([(0, -width / 2, 0), (0, width / 2, 0), (0, width / 2, 1), (0, -width / 2, 1)], [], [(0, 1, 2, 3)])
        leaf = bpy.data.objects.new(f"mtree_leaf_{cell}", quad)
        collection.objects.link(leaf)
        groups["distribute_leaves"](host, leaf_object=leaf, distribution_mode=int(leaves["mode"]), lod_1_distance=FAR, cull_distance=FAR,
                                    enable_normal_transfer=False, density=leaves["count"] * share / area, scale=leaves["scale"],
                                    max_radius=leaves["maxRadius"])
        modifier = host.modifiers[groups["LEAVES_MODIFIER_NAME"]]
        for name, value in (("Seed", int(seed) + index), ("Scale Variation", leaves["scaleVariation"]), ("Rotation Variation", leaves["rotation"])):
            groups["_set_modifier_input"](modifier, groups["_find_socket_identifier"](modifier.node_group, name), value)
        evaluated = host.evaluated_get(bpy.context.evaluated_depsgraph_get())
        out = evaluated.to_mesh()
        extra = len(out.vertices) - len(data.vertices)
        if extra % 4:
            raise RuntimeError("mtree: the leaf distribution's cards are not quads")
        co = numpy.zeros(len(out.vertices) * 3, dtype=numpy.float32)
        out.vertices.foreach_get("co", co)
        # The group joins the realized cards before the tree: the cards are the first vertices, the tree the rest.
        tree = numpy.zeros(len(data.vertices) * 3, dtype=numpy.float32)
        data.vertices.foreach_get("co", tree)
        if not numpy.allclose(co[extra * 3:], tree):
            raise RuntimeError("mtree: the leaf distribution did not keep the tree after its cards")
        corners = co.reshape(-1, 3)[:extra]
        for k in range(extra // 4):
            cards.append({"corners": [Vector(c) for c in corners[4 * k:4 * k + 4]], "cell": cell})
        evaluated.to_mesh_clear()
        host.modifiers.remove(modifier)
        bpy.data.objects.remove(leaf)
        bpy.data.meshes.remove(quad)
    collection.objects.unlink(host)
    bpy.data.objects.remove(host)
    return cards


def wood(data, depth, min_radius=0.0):
    """The wood a level draws, in place: vertices deeper in MTree's hierarchy than ``depth`` or thinner than
    ``min_radius`` (the trunk's are always kept) go, and every hole this or MTree's open branch ends leave is capped
    (``cap``). Returns how many caps were added."""
    hd, radius = attribute(data, "hierarchy_depth"), attribute(data, "radius")
    bm = bmesh.new()
    bm.from_mesh(data)
    bm.verts.ensure_lookup_table()
    gone = [v for v in bm.verts if hd[v.index] > depth or (hd[v.index] > 0 and radius[v.index] < min_radius)]
    bmesh.ops.delete(bm, geom=gone, context="VERTS")
    caps = cap(bm)
    bm.to_mesh(data)
    bm.free()
    data.update()
    return caps


def cap(bm):
    """Close every open rim of ``bm``, wound against the faces beside it so the cap faces out, each corner taking its
    rim's UVs. MTree's mesher leaves each branch end open and shares some edges of a branch's collar between three
    faces, so Blender's hole fill cannot close every rim. A simple rim (a branch end) is one fan from its first corner;
    any other is a fan round its centre, which takes its rim's attributes. Returns how many rims were capped."""
    boundary = [e for e in bm.edges if e.is_boundary]
    rims, seen = [], set()
    by_vert = {}
    for e in boundary:
        for v in e.verts:
            by_vert.setdefault(v, []).append(e)
    for e in boundary:
        if e in seen:
            continue
        rim, stack = [], [e]
        while stack:
            x = stack.pop()
            if x in seen:
                continue
            seen.add(x)
            rim.append(x)
            stack += [y for v in x.verts for y in by_vert[v] if y not in seen]
        rims.append(rim)
    uv = bm.loops.layers.uv.active
    floats = list(bm.verts.layers.float.values())
    vectors = list(bm.verts.layers.float_vector.values())
    for rim in rims:
        # The cap runs each boundary edge against the face beside it (that face runs a -> b, the cap b -> a).
        step, corner = {}, {}
        for e in rim:
            loop = e.link_loops[0]
            a, b = loop.vert, loop.link_loop_next.vert
            step.setdefault(b, []).append(a)
            corner[a], corner[b] = loop[uv].uv.copy(), loop.link_loop_next[uv].uv.copy()
        ring = []
        if all(len(nexts) == 1 for nexts in step.values()) and len(step) == len(rim):
            v = rim[0].verts[0]
            while v not in ring and v in step:
                ring.append(v)
                v = step[v][0]
        if len(ring) == len(rim) >= 3:
            # A simple rim (every branch end): one fan from its first corner, n - 2 triangles.
            for k in range(1, len(ring) - 1):
                face = bm.faces.new((ring[0], ring[k], ring[k + 1]))
                face.smooth = True
                face.material_index = rim[0].link_loops[0].face.material_index
                for loop in face.loops:
                    loop[uv].uv = corner[loop.vert]
            continue
        # In the rim's order, not a set's: a set of BMesh elements iterates by address, so the centre's sum (and the
        # GLB's bytes) would change from run to run.
        verts = list(dict.fromkeys(v for e in rim for v in e.verts))
        centre = bm.verts.new(sum((v.co for v in verts), Vector()) / len(verts))
        for layer in floats:
            centre[layer] = sum(v[layer] for v in verts) / len(verts)
        for layer in vectors:
            centre[layer] = sum((Vector(v[layer]) for v in verts), Vector()) / len(verts)
        for e in rim:
            loop = e.link_loops[0]
            a, b = loop.vert, loop.link_loop_next.vert  # the face beside it runs a -> b, so the cap runs b -> a
            face = bm.faces.new((b, a, centre))
            face.smooth = True
            face.material_index = loop.face.material_index
            face.loops[0][uv].uv = loop.link_loop_next[uv].uv.copy()
            face.loops[1][uv].uv = loop[uv].uv.copy()
            face.loops[2][uv].uv = (loop[uv].uv + loop.link_loop_next[uv].uv) / 2
    return len(rims)


def trunk_axis(data, slab=0.25):
    """The trunk as a polyline from its vertices (``hierarchy_depth`` 0), in greyhaven_trees.py's branch format: its
    axis points and radii every ``slab`` metres up."""
    hd = attribute(data, "hierarchy_depth")
    co = attribute(data, "position")[hd == 0]
    zs = co[:, 2]
    points, radii = [], []
    z = float(zs.min())
    top = float(zs.max())
    while z < top + slab:
        ring = co[(zs >= z - slab / 2) & (zs < z + slab / 2)]
        if len(ring) >= 3:
            centre = ring.mean(axis=0)
            points.append(Vector((float(centre[0]), float(centre[1]), float(min(max(z, zs.min()), top)))))
            radii.append(float(numpy.median(numpy.linalg.norm(ring[:, :2] - centre[:2], axis=1))))
        z += slab
    return {"points": points, "radii": radii, "level": 0}


def limbs(data, slab=0.3):
    """Each first-order branch (``hierarchy_depth`` 1) by its ``stem_id``, in greyhaven_trees.py's branch format: from
    its pivot, its axis points and radii every ``slab`` metres out."""
    hd, stem, pivot = attribute(data, "hierarchy_depth"), attribute(data, "stem_id"), attribute(data, "pivot_position")
    co, radius = attribute(data, "position"), attribute(data, "radius")
    out = []
    first = hd == 1
    for s in numpy.unique(stem[first]):
        own = numpy.nonzero(first & (stem == s))[0]
        start = pivot[own[0]]
        step = (numpy.linalg.norm(co[own] - start, axis=1) / slab).astype(int)
        points, radii = [Vector(start)], []
        for k in numpy.unique(step):
            ring = own[step == k]
            if k and len(ring) >= 3:
                points.append(Vector(co[ring].mean(axis=0)))
                radii.append(float(numpy.median(radius[ring])))
        out.append({"points": points, "radii": [*radii[:1], *radii] or [0.0], "level": 1})
    return out


def displace_foot(data, foot, p, seed):
    """The trunk's foot (#1138), as the reference video does it: the trunk faces within ``p["radius"]`` of ``foot``
    subdivided ``p["cuts"]`` times, then pushed out along the ground under a spherical gradient around ``foot``
    (``p["flare"]`` in lobes, ``p["lobes"]`` round the trunk, and ``p["relief"]`` of seeded noise), the gradient fading
    it into the undisplaced trunk. Only the trunk moves; its lowest ring stays flat."""
    hd = attribute(data, "hierarchy_depth")
    bm = bmesh.new()
    bm.from_mesh(data)
    bm.verts.ensure_lookup_table()
    depth = bm.verts.layers.float.get("hierarchy_depth")
    reach = p["radius"]
    near = [f for f in bm.faces if all(hd[v.index] == 0 and (v.co - foot).length < reach for v in f.verts)]
    edges = list(dict.fromkeys(e for f in near for e in f.edges))  # in face order, so the cuts' vertices come in one order
    if p["cuts"] and edges:
        bmesh.ops.subdivide_edges(bm, edges=edges, cuts=int(p["cuts"]), use_grid_fill=True)
    offset = Vector((seed % 97, seed % 89, seed % 83)) * 0.37
    lowest = min(v.co.z for v in bm.verts)
    for v in bm.verts:
        if v[depth] > 0.5:
            continue
        mask = max(0.0, 1.0 - (v.co - foot).length / reach)
        if mask <= 0.0:
            continue
        mask = mask * mask * (3 - 2 * mask)
        radial = Vector((v.co.x - foot.x, v.co.y - foot.y, 0.0))
        r = radial.length
        if r < 1e-5:
            continue
        a = math.atan2(radial.y, radial.x)
        lobes = 0.75 + 0.25 * math.cos(p["lobes"] * a + seed % 7)
        relief = noise.fractal(v.co * p["scale"] + offset, 0.6, 2.0, 3)
        grow = 1.0 + p["flare"] * mask * mask * lobes + p["relief"] * mask * relief
        v.co.x, v.co.y = foot.x + radial.x * grow, foot.y + radial.y * grow
        if v.co.z <= lowest + 1e-4:
            v.co.z = lowest
    bm.to_mesh(data)
    bm.free()
    data.update()


def wind(data, height, trunk_top, collection_points=None):
    """Each vertex's ``(weight, phase)`` from MTree's hierarchy (#1138): the trunk sways up to ``trunk_top`` at its top;
    a branch takes its parent's weight where it leaves it (its ``pivot_position``) and rises to 1 over its
    ``branch_extent``; the phase is one per first-order branch, MTree's Pivot Painter hash of its ``stem_id``, shared by
    everything growing on it. Returns the points, weights and phases, for greyhaven_trees.py's ``wind_field``."""
    co = attribute(data, "position")
    hd, stem = attribute(data, "hierarchy_depth"), attribute(data, "stem_id")
    pivot, extent = attribute(data, "pivot_position"), attribute(data, "branch_extent")
    n = len(co)
    weight, phase = numpy.zeros(n), numpy.zeros(n)
    trunk = hd == 0
    weight[trunk] = trunk_top * numpy.clip(co[trunk, 2] / max(1e-3, height), 0.0, 1.0) ** 1.2
    done = numpy.nonzero(trunk)[0]
    for depth in range(1, int(hd.max()) + 1 if n else 1):
        tree = KDTree(len(done))
        for i in done:
            tree.insert(co[i], int(i))
        tree.balance()
        here = numpy.nonzero(hd == depth)[0]
        for i in here:
            _c, parent, _d = tree.find(pivot[i])
            w0 = weight[parent]
            t = min(1.0, float(numpy.linalg.norm(co[i] - pivot[i])) / max(1e-3, float(extent[i])))
            weight[i] = w0 + (1.0 - w0) * t ** 1.2
            phase[i] = (float(stem[i]) * GOLDEN_RATIO_CONJUGATE) % 1.0 if depth == 1 else phase[parent]
        done = numpy.concatenate([done, here])
    return [Vector(c) for c in co], weight.tolist(), phase.tolist()
