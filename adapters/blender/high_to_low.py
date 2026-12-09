"""High to low (asset-tooling#1038, docs/high-to-low.md#the-module): detailed sources, budget meshes and object-space bakes.

The kit standard builds every static piece high to low (docs/kit-standard.md#high-to-low). This module holds the three
steps every recipe shares, each a stage of one ``external.blender.script@1`` run on GLBs, so src/high-to-low.ts
registers them as asset operations a kit build or a workflow chains (``mesh.high-to-low.{source,simplify,bake}@1``):

1. **source**: the detailed source. ``detail`` splits the mesh's edges down to ``edge`` metres (its UVs, colours and
   materials carried along) and displaces it along its normals by procedural relief of a material class, seeded and
   deterministic (no randomness but integer hashes of the lattice and ``seed``):

   * ``stone``: worn arrises, conchoidal chips out of the edges, hairline fractures, tool marks and grain;
   * ``timber``: grain along the piece's long axis, splits along it, worn edges;
   * ``bark``: furrows along +Z (glTF +Y), ridged and branching;
   * ``plaster``: crazing cracks, a trowelled swell, worn edges;
   * ``metal``: dents and scratches.

   ``amplitude`` (metres) scales every class's relief; the classes' parts keep their proportions to it.
2. **simplify**: the game mesh at a declared triangle budget: the source collapsed by quadric edge collapse (Blender's
   decimate, which keeps UV seams and the outline), its first UV set (tiling colour), colours and materials kept.
3. **bake**: lod_bake.py's ``bake_level`` (the declared input ``lodbake``) bakes the source onto the game mesh: an
   object-space normal map (render-engine ``NormalMapSpace::Object``, glTF's +Y-up frame) and, by ``maps``, occlusion,
   ORM or colour, on a second UV set (``channel: "uv1"``, ``TEXCOORD_1``) beside the tiling colour on ``TEXCOORD_0``,
   on the level's own unique UVs (``keep``) or on a fresh unique unwrap (``unique``).

A recipe whose source lives in its own session (a sculpt with a procedural material that no GLB holds) loads this file
and lod_bake.py as declared inputs and calls ``detail``, ``simplify`` and ``lod_bake.bake_level`` itself.

Arguments by stage (``schemaVersion: 1`` and ``stage`` always):

* ``source``: ``material`` (one of ``MATERIALS``), ``seed`` (an integer), ``amplitude`` (metres, 0.001..0.1) and
  ``edge`` (metres, 0.004..0.1); input ``mesh``;
* ``simplify``: ``triangles`` (16..200000); input ``mesh``;
* ``bake``: ``size`` (a power of two in 16..2048), ``samples`` (1..64), ``margin`` (texels, 1..16), ``occlusion``
  (whether occlusion takes the source's ambient occlusion), ``channel`` and ``maps`` (lod_bake.py's); inputs
  ``source``, ``mesh`` and ``lodbake``.

Blender coordinates are Z up; every GLB is exported +Y up.
"""
import math

import bmesh
import bpy
import numpy as np

RECIPE = "high-to-low-v1"
MATERIALS = ("stone", "timber", "bark", "plaster", "metal")
STAGES = ("source", "simplify", "bake")
SPLIT_ROUNDS = 24  # more than any edge needs to halve down to ``edge``
MAX_SOURCE_TRIANGLES = 4_000_000  # a source this dense already outresolves every bake
SMOOTH_ROUNDS = 10  # Laplacian rounds behind the convexity measure: about three edges' reach
SIMPLIFY_ROUNDS = 4  # collapse passes towards the budget
SIMPLIFY_TOLERANCE = 0.03  # the budget is met within 3 % (and never exceeded by more)
CHUNK = 65536  # points per cellular-noise batch


# ---------------------------------------------------------------- seeded noise at points (object space, metres)

def hashed(*integers):
    """Uniform values in [0, 1) from integer arrays: lowbias32 over a running mix, the same on every platform."""
    h = np.zeros(np.broadcast(*integers).shape, dtype=np.uint64)
    for value in integers:
        h = (h ^ (np.asarray(value).astype(np.int64).astype(np.uint64) & np.uint64(0xFFFFFFFF))) & np.uint64(0xFFFFFFFF)
        h = (h ^ (h >> np.uint64(16))) * np.uint64(0x7FEB352D) & np.uint64(0xFFFFFFFF)
        h = (h ^ (h >> np.uint64(15))) * np.uint64(0x846CA68B) & np.uint64(0xFFFFFFFF)
        h = h ^ (h >> np.uint64(16))
        h = (h + np.uint64(0x9E3779B9)) & np.uint64(0xFFFFFFFF)
    return (h & np.uint64(0xFFFFFF)).astype(np.float64) / float(1 << 24)


def value_noise(p, frequency, seed):
    """Smooth value noise in [0, 1] at points ``p`` (n, 3), ``frequency`` cells per metre (a scalar or per axis)."""
    q = p * frequency
    cell = np.floor(q).astype(np.int64)
    f = q - cell
    f = f * f * (3 - 2 * f)
    total = 0.0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                corner = hashed(cell[:, 0] + dx, cell[:, 1] + dy, cell[:, 2] + dz, seed)
                weight = (f[:, 0] if dx else 1 - f[:, 0]) * (f[:, 1] if dy else 1 - f[:, 1]) * (f[:, 2] if dz else 1 - f[:, 2])
                total = total + corner * weight
    return total


def fbm(p, frequency, octaves, seed):
    """Fractal value noise in about [-1, 1]."""
    total, weight, amp = 0.0, 0.0, 1.0
    for octave in range(octaves):
        total = total + amp * (value_noise(p, frequency * 2 ** octave, seed * 31 + octave) - 0.5) * 2
        weight += amp
        amp *= 0.5
    return total / weight


def cells(p, size, seed):
    """Cellular noise with one jittered feature point per cube of ``size`` metres: the nearest and second-nearest
    distances (F1, F2) and the nearest cell's hash in [0, 1)."""
    f1, f2, ids = np.empty(len(p)), np.empty(len(p)), np.empty(len(p))
    for start in range(0, len(p), CHUNK):
        q = p[start:start + CHUNK] / size
        base = np.floor(q).astype(np.int64)
        best, second, which = np.full(len(q), np.inf), np.full(len(q), np.inf), np.zeros(len(q))
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for dz in (-1, 0, 1):
                    c = base + (dx, dy, dz)
                    feature = c + np.stack([hashed(c[:, 0], c[:, 1], c[:, 2], seed, k) for k in range(3)], -1)
                    d = np.linalg.norm(q - feature, axis=1)
                    closer = d < best
                    second = np.where(closer, best, np.minimum(second, d))
                    which = np.where(closer, hashed(c[:, 0], c[:, 1], c[:, 2], seed, 7), which)
                    best = np.where(closer, d, best)
        f1[start:start + len(q)], f2[start:start + len(q)], ids[start:start + len(q)] = best * size, second * size, which
    return f1, f2, ids


def smoothstep(e0, e1, v):
    t = np.clip((v - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- the detailed source

def weld(obj):
    """Merge coincident vertices: a GLB splits them at every UV seam and hard edge, which would open cracks in a
    displaced source and leave a collapse only boundaries to keep. Seams stay in the corners' own UVs and colours."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.to_mesh(obj.data)
    bm.free()
    if obj.data.has_custom_normals:
        with bpy.context.temp_override(object=obj, active_object=obj):
            bpy.ops.mesh.customdata_custom_splitnormals_clear()
    obj.data.shade_smooth()


def split_to(obj, edge):
    """Split every edge longer than ``edge`` until none is, triangulating as it goes; UVs, colours and materials are
    interpolated. Open borders and non-manifold edges stay whole: a collapse keeps every vertex on them, so a split
    border would hold the game mesh far above its budget. Stops early where splitting no longer shortens the long
    edges (degenerate or overlapping faces, or fans on a whole border, which a split only multiplies) or the source
    would pass MAX_SOURCE_TRIANGLES. Returns the triangle count."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    previous = math.inf
    for _ in range(SPLIT_ROUNDS):
        lengths = [(e.calc_length(), e) for e in bm.edges if e.is_manifold]
        long = [e for length, e in lengths if length > edge]
        # A round halves the long edges; where their mean no longer falls, splitting only multiplies faces.
        mean = sum(length for length, _ in lengths if length > edge) / max(1, len(long))
        if not long or mean > 0.8 * previous or len(bm.faces) > MAX_SOURCE_TRIANGLES / 2:
            break
        previous = mean
        bmesh.ops.subdivide_edges(bm, edges=long, cuts=1, use_grid_fill=False)
        bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return len(obj.data.polygons)


def neighbourhood(mesh):
    """The mesh's edges as index pairs and each vertex's degree."""
    edges = np.empty(len(mesh.edges) * 2, dtype=np.int64)
    mesh.edges.foreach_get("vertices", edges)
    edges = edges.reshape(-1, 2)
    degree = np.bincount(edges.ravel(), minlength=len(mesh.vertices)).astype(np.float64)
    return edges, np.maximum(degree, 1)


def convexity(points, normals, edges, degree):
    """How far a vertex stands proud of its smoothed neighbourhood along its normal (metres): positive on arrises and
    knobs, negative in joints and hollows. Measured after SMOOTH_ROUNDS of Laplacian smoothing."""
    smoothed = points.copy()
    for _ in range(SMOOTH_ROUNDS):
        total = np.zeros_like(smoothed)
        np.add.at(total, edges[:, 0], smoothed[edges[:, 1]])
        np.add.at(total, edges[:, 1], smoothed[edges[:, 0]])
        smoothed = 0.5 * smoothed + 0.5 * total / degree[:, None]
    return np.sum((points - smoothed) * normals, axis=1)


def relief(material, p, n, convex, edge, amplitude, seed, axis):
    """The displacement (metres, along the normal) of a ``material`` class at points ``p`` with normals ``n``."""
    a = amplitude
    reach = edge * math.sqrt(SMOOTH_ROUNDS)  # the convexity's own scale
    arris = smoothstep(0.08 * reach, 0.45 * reach, convex)  # 1 on worn edges and knobs
    patch = fbm(p, 3.0, 3, seed + 1)  # where wear is heavy or light
    if material == "stone":
        worn = -1.1 * a * arris * (0.55 + 0.45 * patch)
        f1, f2, ids = cells(p, 0.07, seed + 2)
        chip = -1.8 * a * smoothstep(0.0, 0.6, arris + 0.25 * patch) * (ids < 0.4) * np.sqrt(np.clip(1 - (f1 / 0.045) ** 2, 0, 1))
        g1, g2, gid = cells(p, 0.28, seed + 3)
        fracture = -0.9 * a * (1 - smoothstep(0.0, 0.006, g2 - g1)) * smoothstep(0.1, 0.5, fbm(p, 1.5, 2, seed + 4))
        stroke = np.sum(p * axis, axis=1) / 0.012 + 1.5 * fbm(p, 6.0, 2, seed + 5)
        tool = -0.3 * a * (0.5 + 0.5 * np.sin(2 * math.pi * stroke)) ** 4 * (1 - arris) * smoothstep(0.0, 0.4, -patch)
        grain = 0.3 * a * fbm(p, 45.0, 3, seed + 6)
        return worn + chip + fracture + tool + grain
    if material == "timber":
        along = (p @ axis)[:, None] * axis[None, :]
        across = p - along
        q = across * 70.0 + along * 2.5
        grain = 0.45 * a * fbm(q, 1.0, 3, seed + 2)
        lines = np.abs(fbm(across * 18.0 + along * 0.6, 1.0, 2, seed + 3))
        split = -2.2 * a * (1 - smoothstep(0.0, 0.035, lines)) * smoothstep(0.2, 0.6, fbm(p, 1.2, 2, seed + 4))
        worn = -0.9 * a * arris * (0.6 + 0.4 * patch)
        return grain + split + worn
    if material == "bark":
        # Furrows run up the trunk (Blender +Z, glTF +Y): ridged noise stretched along it.
        ridge = 1 - np.abs(fbm(p * np.array((14.0, 14.0, 1.6)), 1.0, 3, seed + 2))
        furrow = -2.0 * a * (1 - ridge) ** 2
        plates = 0.4 * a * fbm(p * np.array((5.0, 5.0, 2.0)), 1.0, 3, seed + 3)
        return furrow + plates + 0.25 * a * fbm(p, 60.0, 2, seed + 4)
    if material == "plaster":
        f1, f2, _ = cells(p, 0.16, seed + 2)
        crack = -1.0 * a * (1 - smoothstep(0.0, 0.004, f2 - f1)) * smoothstep(0.0, 0.5, fbm(p, 1.0, 2, seed + 3))
        swell = 0.7 * a * fbm(p, 4.0, 3, seed + 4)
        worn = -1.2 * a * arris * (0.5 + 0.5 * patch)
        return crack + swell + worn + 0.15 * a * fbm(p, 50.0, 2, seed + 5)
    # metal
    f1, f2, ids = cells(p, 0.09, seed + 2)
    dent = -1.5 * a * (ids < 0.3) * np.clip(1 - (f1 / 0.05) ** 2, 0, 1) ** 2
    scratch_line = np.abs(np.sin(2 * math.pi * (np.sum(p * axis, axis=1) / 0.004 + 3 * fbm(p, 4.0, 2, seed + 3))))
    scratch = -0.25 * a * (scratch_line < 0.05) * smoothstep(0.3, 0.6, fbm(p, 2.0, 2, seed + 4))
    worn = -0.6 * a * arris
    return dent + scratch + worn


def long_axis(objects):
    """The objects' longest bounding-box axis (Blender axes), for grain and tool marks."""
    corners = np.array([tuple(obj.matrix_world @ v.co) for obj in objects for v in obj.data.vertices])
    extent = corners.max(axis=0) - corners.min(axis=0) if len(corners) else np.ones(3)
    axis = np.zeros(3)
    axis[int(np.argmax(extent))] = 1.0
    return axis


def detail(objects, material, seed, amplitude, edge):
    """Turn ``objects`` (meshes, in place) into a detailed source of ``material``'s class (step 1)."""
    validate_source(material, seed, amplitude, edge)
    axis = long_axis(objects)
    observations = {"material": material, "seed": seed, "amplitude": amplitude, "edge": edge, "triangles": 0, "relief": {}}
    for index, obj in enumerate(sorted(objects, key=lambda o: o.name)):
        if obj.data.shape_keys:
            obj.shape_key_clear()
        for modifier in list(obj.modifiers):
            obj.modifiers.remove(modifier)
        weld(obj)
        split_to(obj, edge)
        mesh = obj.data
        count = len(mesh.vertices)
        points = np.empty(count * 3)
        mesh.vertices.foreach_get("co", points)
        points = points.reshape(-1, 3)
        normals = np.empty(count * 3)
        mesh.vertices.foreach_get("normal", normals)
        normals = normals.reshape(-1, 3)
        edges, degree = neighbourhood(mesh)
        convex = convexity(points, normals, edges, degree)
        # The mesh's own frame, in metres (a kit piece is exported unscaled): the same piece displaces the same way
        # wherever it stands.
        d = relief(material, points, normals, convex, edge, amplitude, seed * 1009 + index, axis)
        mesh.vertices.foreach_set("co", (points + normals * d[:, None]).ravel())
        mesh.update()
        if mesh.has_custom_normals:
            with bpy.context.temp_override(object=obj, active_object=obj):
                bpy.ops.mesh.customdata_custom_splitnormals_clear()
        mesh.shade_smooth()
        observations["triangles"] += len(mesh.polygons)
        observations["relief"][obj.name] = {"min": round(float(d.min()), 5), "max": round(float(d.max()), 5), "mean": round(float(d.mean()), 5)}
    return observations


def validate_source(material, seed, amplitude, edge):
    if material not in MATERIALS:
        raise ValueError(f"high_to_low material must be one of {', '.join(MATERIALS)}")
    if type(seed) is not int or not 0 <= seed < 2 ** 31:
        raise ValueError("high_to_low seed must be an integer in 0..2^31-1")
    if type(amplitude) not in (int, float) or not 0.001 <= amplitude <= 0.1:
        raise ValueError("high_to_low amplitude must be 0.001..0.1 metres")
    if type(edge) not in (int, float) or not 0.004 <= edge <= 0.1:
        raise ValueError("high_to_low edge must be 0.004..0.1 metres")


# ---------------------------------------------------------------- the game mesh

def triangle_count(obj):
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def simplify(obj, triangles):
    """Collapse ``obj`` (in place) to ``triangles`` within SIMPLIFY_TOLERANCE (step 2). Quadric edge collapse keeps the
    outline, UV seams and colours; nothing is removed that no collapse can reach (loose parts stay whole)."""
    if type(triangles) is not int or not 16 <= triangles <= 200000:
        raise ValueError("high_to_low triangles must be an integer in 16..200000")
    weld(obj)
    before = triangle_count(obj)
    for _ in range(SIMPLIFY_ROUNDS):
        now = triangle_count(obj)
        if now <= triangles * (1 + SIMPLIFY_TOLERANCE):
            break
        modifier = obj.modifiers.new("high_to_low", "DECIMATE")
        modifier.decimate_type = "COLLAPSE"
        modifier.ratio = triangles / now
        modifier.use_collapse_triangulate = True
        with bpy.context.temp_override(object=obj, active_object=obj):
            bpy.ops.object.modifier_apply(modifier=modifier.name)
    return {"triangles": triangle_count(obj), "budget": triangles, "source": before}


# ---------------------------------------------------------------- the GLB stages

def imported(path):
    """Every object a GLB adds, by name: its meshes and the empties (sockets, grip ends) that ride along to the output."""
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return sorted((o for o in bpy.context.scene.objects if o not in before), key=lambda o: o.name)


def alive(objects):
    """The objects not removed since (a join removes all but its target)."""
    kept = []
    for obj in objects:
        try:
            obj.name
        except ReferenceError:
            continue
        kept.append(obj)
    return kept


def meshes(objects):
    return [o for o in alive(objects) if o.type == "MESH"]


def one_mesh(objects):
    """The objects joined into one mesh with their materials, UVs and colours."""
    target = objects[0]
    if len(objects) > 1:
        with bpy.context.temp_override(active_object=target, selected_editable_objects=objects, object=target):
            bpy.ops.object.join()
    return target


def export(objects, output_path):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    colours = any(obj.type == "MESH" and len(obj.data.color_attributes) for obj in objects)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True, export_normals=True,
        export_tangents=False, export_vertex_color="ACTIVE" if colours else "NONE", export_all_vertex_colors=False,
        export_animations=False, export_skins=False, export_morph=False, export_cameras=False, export_lights=False,
        export_extras=False, export_image_format="AUTO")


def validate(arguments, inputs):
    if type(arguments) is not dict or arguments.get("schemaVersion") != 1 or arguments.get("stage") not in STAGES:
        raise ValueError(f"high_to_low arguments are {{schemaVersion: 1, stage: {' | '.join(STAGES)}, ...}}")
    keys = {"source": {"material", "seed", "amplitude", "edge"}, "simplify": {"triangles"},
            "bake": {"size", "samples", "margin", "occlusion", "channel", "maps"}}[arguments["stage"]]
    if set(arguments) != {"schemaVersion", "stage"} | keys:
        raise ValueError(f"high_to_low stage {arguments['stage']} takes exactly {', '.join(sorted(keys))}")
    expected = {"source", "mesh", "lodbake"} if arguments["stage"] == "bake" else {"mesh"}
    if set(inputs) != expected:
        raise ValueError(f"high_to_low stage {arguments['stage']} takes exactly the inputs {', '.join(sorted(expected))}")


def clear_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for action in list(bpy.data.actions):
        bpy.data.actions.remove(action)


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    clear_scene()
    stage = arguments["stage"]
    if stage == "source":
        objects = imported(inputs["mesh"])
        observations = detail(meshes(objects), arguments["material"], arguments["seed"], float(arguments["amplitude"]), float(arguments["edge"]))
        export(objects, output_path)
    elif stage == "simplify":
        objects = imported(inputs["mesh"])
        obj = one_mesh(meshes(objects))
        observations = simplify(obj, arguments["triangles"])
        export(alive(objects), output_path)
    else:
        lod_bake = inputs.load_source("lodbake")
        # The game mesh first, so its materials and images keep their names; the source's take a suffix.
        lows = imported(inputs["mesh"])
        highs = imported(inputs["source"])
        low, _, observations = lod_bake["bake_level"](
            meshes(lows), meshes(highs), arguments["size"], arguments["samples"], arguments["margin"], arguments["occlusion"],
            arguments["channel"], tuple(arguments["maps"]))
        for obj in highs:
            bpy.data.objects.remove(obj)
        empties = [o for o in alive(lows) if o.type != "MESH"]
        if arguments["channel"] == "unique" and not empties:
            lod_bake["export_level"](low, output_path)
        else:
            export([low, *empties], output_path)
    return {"recipe": RECIPE, "stage": stage, **observations}
