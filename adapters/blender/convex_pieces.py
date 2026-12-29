"""A solid model as convex pieces, for the consumers that let a body walk, jump or climb against it.

CoACD (Wei, Liu, Ling and Su, "Approximate Convex Decomposition for 3D Meshes with Collision-Aware Concavity and Tree
Search", SIGGRAPH 2022, https://github.com/SarahWeiii/CoACD) cuts the model into parts and takes their hulls. The declared
input ``coacd`` is its pinned PyPI wheel (``src/coacd.ts``), run from a temporary directory with Blender's own Python and
numpy. The declared input ``model`` is a JSON file ``scripts/convex-pieces.ts`` writes, in glTF axes and metres:

* ``solids``: closed meshes (``vertices``, ``triangles``) to cut into pieces;
* ``cores``: closed meshes that fill a hollow of the solids, joined to them first, so a hollow log is solid;
* ``stones``: loose stones, as their points, each one hull;
* ``drawn``: the triangles as they are drawn, which the pieces are fitted to.

``threshold`` is CoACD's concavity in metres: the hulls stand off the model's hollows by about half of it. A hull only ever
stands out, never in, so every face the model shows then goes ``share`` of the way back to the surface behind it, at most
``most`` metres: the hollows and the ridges stray alike, and a third as many pieces fit as well as CoACD's own at a
smaller threshold. Pieces that lie within another, and rods thinner than ``thin`` metres, are left out.

The observation ``collisionPieces`` is the descriptor's field; the GLB holds the same hulls to look at.
"""
import json
import sys
import tempfile
import zipfile

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

RECIPE = "convex-pieces-v1"
SETTINGS = {"threshold", "share", "most", "thin"}
SEED = 0
LOSS = 0.015  # metres: how far inside its hull's corners a piece may stay with fewer of them
TOUCHES = 0.002  # metres: a face this near another piece is a cut between the two
FLAT = 0.02  # metres: a thinner piece is no solid
# Where on each triangle of a hull its distance from the model is measured.
SAMPLES = np.array([(1 / 3, 1 / 3, 1 / 3), (0.6, 0.2, 0.2), (0.2, 0.6, 0.2), (0.2, 0.2, 0.6), (0.5, 0.5, 0.0), (0.5, 0.0, 0.5), (0.0, 0.5, 0.5)])


def validate(arguments, inputs):
    if type(arguments) is not dict or arguments.get("schemaVersion") != 1 or set(arguments) - {"schemaVersion"} != SETTINGS:
        raise ValueError(f"convex pieces take schemaVersion 1 and exactly {sorted(SETTINGS)}")
    if not all(type(arguments[name]) in (int, float) and 0 <= arguments[name] <= 1 for name in SETTINGS) or arguments["threshold"] < 0.01:
        raise ValueError("convex pieces: every setting is a number in 0..1, and the threshold at least 0.01")
    if set(inputs) != {"model", "coacd"}:
        raise ValueError("convex pieces take exactly the declared inputs model and coacd")


def load(wheel):
    """The ``coacd`` module from the pinned wheel; a warm Blender keeps the one it has."""
    if "coacd" not in sys.modules:
        # Once imported, its libraries stay mapped without their files.
        with tempfile.TemporaryDirectory(prefix="coacd-") as directory:
            with zipfile.ZipFile(wheel) as archive:
                archive.extractall(directory)
            sys.path.insert(0, directory)
            try:
                import coacd
            finally:
                sys.path.remove(directory)
        coacd.set_log_level("error")
    return sys.modules["coacd"]


def filled(solid, cores):
    """``solid`` with every one of ``cores`` joined to it, as one closed mesh."""
    def add(name, mesh):
        data = bpy.data.meshes.new(name)
        data.from_pydata(mesh["vertices"], [], mesh["triangles"])
        obj = bpy.data.objects.new(name, data)
        bpy.context.scene.collection.objects.link(obj)
        return obj
    body, others = add("solid", solid), [add("core", core) for core in cores]
    for other in others:
        modifier = body.modifiers.new("core", "BOOLEAN")
        modifier.operation, modifier.solver, modifier.object = "UNION", "MANIFOLD", other
    shape = body.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    shape.calc_loop_triangles()
    joined = {"vertices": [list(v.co) for v in shape.vertices], "triangles": [list(t.vertices) for t in shape.loop_triangles]}
    for obj in (body, *others):
        bpy.data.objects.remove(obj)
    if len(joined["triangles"]) < 4:
        raise ValueError("convex pieces: a core does not join the solid")
    return joined


def hull(points):
    """The convex hull's corners and triangles, wound outward; none for a flat one."""
    bm = bmesh.new()
    try:
        for p in points:
            bm.verts.new(p)
        # ``geom_interior`` and unused input stay in ``bm``; the faces name the corners.
        bmesh.ops.convex_hull(bm, input=bm.verts[:], use_existing_faces=False)
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
        corners = sorted({v for f in bm.faces for v in f.verts}, key=lambda v: tuple(v.co))
        index = {v: i for i, v in enumerate(corners)}
        vertices = np.array([tuple(v.co) for v in corners], dtype=float).reshape(-1, 3)
        triangles = np.array(sorted([index[v] for v in f.verts] for f in bm.faces), dtype=int).reshape(-1, 3)
    finally:
        bm.free()
    if len(vertices) < 4:
        return None
    a, b, c = (vertices[triangles[:, k]] - vertices.mean(0) for k in range(3))
    volumes = np.einsum("ij,ij->i", a, np.cross(b, c)) / 6
    triangles[volumes < 0] = triangles[volumes < 0][:, ::-1]
    piece = (vertices, triangles)
    normals, distances, _ = planes(piece)
    flat = len(normals) < 4 or (distances - (vertices @ normals.T).min(0)).min() < FLAT
    return None if flat else piece


def planes(piece):
    """A hull's face planes as unit normals and distances (``n . p <= d`` inside), one a triangle."""
    vertices, triangles = piece
    a, b, c = (vertices[triangles[:, k]] for k in range(3))
    normals = np.cross(b - a, c - a)
    lengths = np.linalg.norm(normals, axis=1)
    kept = lengths > 1e-6  # a sliver has no direction to trust
    normals = normals[kept] / lengths[kept, None]
    return normals, np.einsum("ij,ij->i", normals, a[kept]), kept


def depths(piece, points):
    """How deep each point lies in a hull (metres), negative outside it."""
    normals, distances, _ = planes(piece)
    return (distances - points @ normals.T).min(1)


def simple(piece):
    """The hull of the fewest corners that loses no more than ``LOSS``: from the outermost ones, always the farthest left out."""
    vertices, _ = piece
    kept = sorted({int(pick(vertices[:, axis])) for axis in range(3) for pick in (np.argmin, np.argmax)})
    while len(kept) < len(vertices):
        fewer = hull(vertices[kept])
        # Until the first corners span a solid, the one farthest from them all.
        outside = -depths(fewer, vertices) if fewer else np.linalg.norm(vertices[:, None] - vertices[kept][None], axis=2).min(1)
        farthest = int(outside.argmax())
        if farthest in kept or fewer and outside[farthest] < LOSS:
            return fewer or piece
        kept.append(farthest)
    return piece


def settled(index, pieces, drawn, share, most):
    """Piece ``index`` with its open faces ``share`` of the way back to the model."""
    vertices, triangles = piece = pieces[index]
    normals, distances, kept = planes(piece)
    corners = vertices[triangles[kept]]
    points = np.einsum("sk,tkc->tsc", SAMPLES, corners)
    flat = points.reshape(-1, 3)
    low, high = vertices.min(0) - TOUCHES, vertices.max(0) + TOUCHES
    inside = np.zeros(len(flat), dtype=bool)
    for other, each in enumerate(pieces):
        if other != index and (each[0].min(0) <= high).all() and (each[0].max(0) >= low).all():
            inside |= depths(each, flat) > -TOUCHES
    gaps = np.array([0.0 if hidden else drawn.find_nearest(Vector(p))[3] for p, hidden in zip(flat, inside)]).reshape(len(points), -1)
    # A cut between two pieces stays closed.
    cuts = inside.reshape(len(points), -1).mean(1) > 0.5
    moves = np.where(cuts, 0, np.minimum(most, share * gaps.max(1)))
    for normal, distance, move in sorted(zip(normals, distances, moves), key=lambda face: -face[2]):
        if move < TOUCHES:
            break
        piece = clipped(piece, normal, distance - move) or piece
    return simple(piece)


def clipped(piece, normal, distance):
    """What of a hull lies behind a plane; none when that is too flat to be a solid."""
    vertices, _ = piece
    beyond = vertices @ normal - distance
    cut, left = beyond > 0, beyond <= 0
    if not cut.any():
        return piece
    # Every way from a corner before the plane to one behind it lies in the hull, its edges among them.
    share = beyond[cut][:, None] / (beyond[cut][:, None] - beyond[left][None])
    crossings = vertices[cut][:, None] + share[..., None] * (vertices[left][None] - vertices[cut][:, None])
    return hull(np.concatenate([vertices[left], crossings.reshape(-1, 3)]))


def rod(vertices, thin):
    """Whether a piece is thinner than ``thin`` all along its longest way."""
    way = np.linalg.svd(vertices - vertices.mean(0))[2][0]
    aside = vertices - np.outer(vertices @ way, way)
    return np.linalg.norm(aside[:, None] - aside[None], axis=2).max() < thin


def outer(pieces):
    """The pieces that do not lie within one other."""
    kept = list(pieces)
    for piece in sorted(pieces, key=lambda p: np.ptp(p[0], axis=0).prod()):
        if any(other is not piece and depths(other, piece[0]).min() > -TOUCHES for other in kept):
            kept = [each for each in kept if each is not piece]
    return kept


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    with open(inputs["model"], encoding="utf8") as source:
        model = json.load(source)
    coacd = load(inputs["coacd"])
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    cut = []
    for solid in model["solids"]:
        if model["cores"]:
            solid = filled(solid, model["cores"])
        mesh = coacd.Mesh(np.array(solid["vertices"], dtype=float), np.array(solid["triangles"], dtype=np.int32))
        # The mesh is closed already; CoACD's own repair would remesh it in voxels.
        cut += [vertices for vertices, _ in coacd.run_coacd(mesh, threshold=arguments["threshold"], real_metric=True, preprocess_mode="off", seed=SEED)]
    pieces = outer([piece for piece in map(hull, cut + model["stones"]) if piece and not rod(piece[0], arguments["thin"])])
    if not pieces:
        raise ValueError("convex pieces: the model has no volume")
    surface = BVHTree.FromPolygons(model["drawn"]["vertices"], model["drawn"]["triangles"])
    fitted = [settled(i, pieces, surface, arguments["share"], arguments["most"]) for i in range(len(pieces))]
    corners, indices, names = [], [], {}
    for number, (vertices, triangles) in enumerate(fitted):
        rows = [tuple(round(float(c), 3) + 0.0 for c in p) for p in vertices]
        for row in rows:
            if row not in names:
                names[row] = len(corners)
                corners.append(list(row))
        indices.append(sorted({names[row] for row in rows}))
        data = bpy.data.meshes.new(f"piece_{number}")
        data.from_pydata([(x, -z, y) for x, y, z in vertices], [], triangles.tolist())
        obj = bpy.data.objects.new(data.name, data)
        bpy.context.scene.collection.objects.link(obj)
    bpy.ops.export_scene.gltf(filepath=output_path, export_format="GLB", export_yup=True, export_materials="NONE", export_animations=False, export_extras=False)
    return {"recipe": RECIPE, "collisionPieces": {"vertices": corners, "pieces": indices}, "cut": len(cut)}
