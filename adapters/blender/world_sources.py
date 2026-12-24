"""Reviewed offline mesh sources for the Geometry project."""
import ast
import base64
import colorsys
import hashlib
import importlib.util
import json
import math
import platform
from pathlib import Path
import sys
import tempfile
import zipfile

import bpy
import numpy as np
from mathutils import Matrix, Vector


def material(name, rgb):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*rgb, 1)
    mat.roughness = 0.78
    # New Blender 5 materials already have a shader. The interchange reads
    # Principled inputs ahead of viewport swatches.
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*rgb, 1)
    shader.inputs["Roughness"].default_value = 0.78
    return mat


def house(inputs, values, seed):
    with bpy.data.libraries.load(inputs["house.blend"]) as (_, data):
        data.objects = ["HouseOne"]
    obj = data.objects[0]
    bpy.context.scene.collection.objects.link(obj)
    modifier = obj.modifiers[0]
    settings = modifier.properties.inputs
    settings.Socket_3.value = seed
    settings.Socket_4.value = values["Floors"]
    settings.Socket_5.value = values["Roof Curvature"]
    settings.Socket_12.value = False
    settings.Socket_14.value = False
    graph = modifier.node_group
    output = graph.nodes["Group Output"].inputs[0]
    realize = graph.nodes.new("GeometryNodeRealizeInstances")
    graph.links.new(output.links[0].from_socket, realize.inputs[0])
    graph.links.new(realize.outputs[0], output)
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    # Blender procedural shader networks cannot travel as glTF. Retain the author's
    # face assignments and supply portable linear base colours for each surface.
    palette = {
        "Roof": colorsys.hsv_to_rgb(values["Roof Hue"], .83, .39),
        "GroundFloorWalls": (.49, .405, .305), "UpperFloorsPaint": (.86, .73, .52),
        "Beam": (.115, .052, .024), "Stone": (.31, .285, .23),
        "WindowGlass": (.042, .105, .135), "GreenSta.001": (.18, .32, .06),
        "Greenery": (.095, .23, .052),
    }
    for i, original in enumerate(mesh.materials):
        name = original.name if original else "Plaster"
        mesh.materials[i] = material("House " + name, palette.get(name, (.37, .255, .14)))
    for attr in list(mesh.attributes):
        if not attr.is_required and attr.name not in {"material_index", "sharp_face", "sharp_edge", "UVMap"}:
            mesh.attributes.remove(attr)
    # Face the long windowed elevation towards the inspection camera.
    mesh.transform(Matrix.Rotation(-math.pi / 2, 4, 'Z'))
    return mesh


def mtree_wood(wheel_path, values, seed):
    with tempfile.TemporaryDirectory() as directory, zipfile.ZipFile(wheel_path) as wheel:
        if sys.version_info[:2] != (3, 13) or sys.platform != "linux" or platform.machine() != "x86_64":
            raise ValueError("MTree requires Blender with CPython 3.13 on Linux x86-64")
        binary = wheel.extract("m_tree/m_tree.cpython-313-x86_64-linux-gnu.so", directory)
        digest = hashlib.sha256(Path(binary).read_bytes()).hexdigest()
        # A process can load MTree's core only once: a warm Blender's next run takes the one already there, also when
        # mtree_tree.py loaded it.
        mt = sys.modules.get("m_tree")
        if mt is None:
            spec = importlib.util.spec_from_file_location("m_tree", binary)
            mt = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(mt)
            mt.library_sha256 = digest
            sys.modules["m_tree"] = mt
        if getattr(mt, "library_sha256", None) != digest:
            raise ValueError("another m_tree is already loaded")
        trunk = mt.TrunkFunction()
        trunk.length = values["Height"]
        trunk.start_radius = values.get("Radius", trunk.length * .031)
        if "Bend" in values:
            trunk.randomness = values["Bend"]
        trunk.resolution = 48 / trunk.length
        trunk.end_radius = trunk.start_radius * .06
        trunk.seed = seed
        parent = trunk
        for level, length in enumerate((values["Spread"], values["Spread"] * .34)):
            branch = mt.BranchFunction()
            branch.seed = seed + level + 1
            branch.length.set_constant_property(mt.ConstantProperty(length))
            branch.distribution.start = values.get("Base", .29) if level == 0 else .18
            if "Angle" in values:
                branch.start_angle.set_constant_property(mt.ConstantProperty(values["Angle"] if not level else 52))
                branch.resolution = values["Resolution"]
                branch.start_radius.set_constant_property(mt.ConstantProperty(.52 if not level else .36))
            # The default 50% split rate compounds at every growth step on broad crowns.
            branch.split.probability = .22 if not level else .08
            branch.distribution.density = values["Density"]
            if level:
                branch.distribution.density *= min(1.7, .30 * values["Height"] / values["Spread"])
            parent.add_child(branch)
            parent = branch
        model = mt.Tree()
        model.set_trunk_function(trunk)
        model.execute_functions()
        wood = mt.BasicMesher().mesh_tree(model)
        mesher = mt.ManifoldMesher()
        mesher.radial_n_points = 16
        mesher.smooth_iterations = 4
        surface = mesher.mesh_tree(model)
        # ManifoldMesher walks the inside of the stem. Reverse each quad
        # around its first corner, including the matching per-loop UVs.
        order = [0, 3, 2, 1]
        faces = np.asarray(surface.get_polygons()).reshape(-1, 4)[:, order]
        loops = np.asarray(surface.get_uv_loops()).reshape(-1, 4)[:, order]
        return mt, wood, {
            "verts": np.asarray(surface.get_vertices()).reshape(-1, 3).copy(),
            "faces": faces,
            "uv": np.asarray(surface.get_uvs()).reshape(-1, 2)[loops.ravel()],
        }


def tree(inputs, values, seed, draw):
    mt, axes, wood = mtree_wood(inputs["mtree.whl"], values, seed)
    mesh = bpy.data.meshes.new("MTree")
    points = wood["verts"].tolist()
    faces = wood["faces"].tolist()
    bark_faces = len(faces)
    # BasicMesher is only a guide for attachment. The visible forks share vertices.
    rings = np.asarray(axes.get_vertices()).reshape(-1, 8, 3)
    centers = rings.mean(axis=1)
    radius = np.linalg.norm(rings[:, 0] - centers, axis=1)
    leaf = mt.LeafShapeGenerator()
    leaf.contour_resolution = 8
    leaf.enable_venation = False
    leaf.seed = seed
    blade = leaf.generate()
    outline = np.asarray(blade.get_vertices()).reshape(-1, 3)[:16:2]
    for i, center in enumerate(centers[radius < .012]):
        for k in range(values["Leaves"]):
            index = 200 + 2 * (i * 8 + k)
            turn = Matrix.Rotation(draw(index) * math.tau, 3, 'Z')
            tilt = Matrix.Rotation(draw(index + 1) * 2.4 - 1.2, 3, 'X')
            start = len(points)
            points.extend((center + .14 * outline @ np.asarray(turn @ tilt).T).tolist())
            faces.append(list(range(start, len(points))))
    mesh.from_pydata(points, [], faces)
    mesh.materials.append(material("Bark", (.135, .071, .036)))
    mesh.materials.append(material("Leaves", (.145, .32, .044)))
    for face in mesh.polygons:
        face.material_index = int(face.index >= bark_faces)
        face.use_smooth = face.index < bark_faces
    return mesh


def preset(path, name, draw):
    """Read the Infinigen2 preset's ANT arguments without importing its scene runtime."""
    module = ast.parse(Path(path).read_text())
    function = next(f for f in module.body if isinstance(f, ast.FunctionDef) and f.name == name)
    params = {}
    for index, keyword in enumerate(function.body[-1].value.keywords):
        if keyword.arg in {"dimensions", "material", "mesh_resolution", "dimension_profile"}:
            continue
        expr = keyword.value
        if isinstance(expr, ast.Call):
            distribution = ast.unparse(expr.func)
            low, high = map(ast.literal_eval, expr.args[1:])
            if distribution == "pf.random.normal":
                # Infinigen cliff distortion has a normal distribution.
                from statistics import NormalDist
                value = NormalDist(low, high).inv_cdf(max(1e-8, draw(index)))
            elif distribution in {"pf.random.uniform", "pf.random.randint"}:
                value = low + (high - low) * draw(index)
                if distribution == "pf.random.randint":
                    value = int(value)
            else:
                raise ValueError(distribution)
        else:
            value = ast.literal_eval(expr)
        params[keyword.arg] = value
    return params


def landscape(inputs, values, seed, shape, draw):
    with tempfile.TemporaryDirectory() as directory:
        package = Path(directory) / "ant_landscape"
        package.mkdir()
        for key in inputs:
            if key.endswith(".py") and key not in {"ant.py", "boulder.py", "seeded.py"}:
                (package / key).write_bytes(Path(inputs[key]).read_bytes())
        if "ant_landscape" in sys.modules:
            raise RuntimeError("Run in a factory Blender without an ambient A.N.T. Landscape")
        sys.path.insert(0, directory)
        registered = False
        try:
            import ant_landscape as ant
            ant.register()
            registered = True
            size = values["Resolution"]
            sphere = shape == "boulder"
            if sphere:
                params = preset(inputs["boulder.py"], "boulder_rock_rand", draw)
            else:
                params = preset(inputs["ant.py"], f"landscape_{shape}_rand", draw)
            result = bpy.ops.mesh.landscape_add(
                sphere_mesh=sphere, mesh_size=2, mesh_size_x=2, mesh_size_y=2,
                subdivision_x=size, subdivision_y=size, random_seed=seed, remove_double=sphere,
                refresh=True, smooth_mesh=False, water_plane=False, **params)
            if result != {"FINISHED"}:
                raise ValueError(f"A.N.T. Landscape failed: {result}")
            mesh = bpy.context.object.data.copy()
        finally:
            sys.path.pop(0)
            if registered:
                del bpy.types.Object.ant_landscape
                ant.unregister()
            for key in list(sys.modules):
                if key == "ant_landscape" or key.startswith("ant_landscape."):
                    del sys.modules[key]
    mesh.materials.append(material(shape, (.295, .275, .235)))
    return mesh


def infinigen_mesh(path, group, values):
    palettes = {
        "Infinigen Plant": ((.09, .27, .045), (.23, .42, .07)),
        "Infinigen Flower": ((.8, .26, .12), (.94, .64, .13), (.84, .15, .16)),
        "Infinigen Sofa": ((.09, .24, .26), (.19, .36, .34)),
    }
    palette = palettes.get(group, ((.21, .092, .035), (.44, .23, .09), (.13, .06, .03)))
    mesh = bpy.data.meshes.new(group)
    with np.load(path, allow_pickle=False) as data:
        mesh.from_pydata((data["positions"] * values.get("Scale", 1)).tolist(), [], data["triangles"].tolist())
        slots = data["slots"]
        for index in range(int(slots.max()) + 1):
            mesh.materials.append(material(f"{group} {index}", palette[index % len(palette)]))
        mesh.polygons.foreach_set("material_index", slots)
    return mesh


def generate(output_path, arguments, inputs):
    group, values = arguments["group"], arguments["values"]
    seeded = inputs.load_source("seeded.py")["seeded_unit"]
    draw = lambda index: seeded(values["Seed"], 0, index)
    seed = 1 + int(draw(100) * 99999)
    if "mesh.npz" in inputs:
        mesh = infinigen_mesh(inputs["mesh.npz"], group, values)
    elif group == "French House":
        mesh = house(inputs, values, seed)
    elif group == "MTree":
        mesh = tree(inputs, values, seed, draw)
    else:
        mesh = landscape(inputs, values, seed, group.split()[1].lower(), draw)
    if not mesh.polygons or mesh.validate():
        raise ValueError(f"{group} produced an empty or invalid mesh")
    coords = np.array([v.co[:] for v in mesh.vertices])
    extent = np.ptp(coords, axis=0)
    if not np.isfinite(coords).all() or min(extent) <= 0:
        raise ValueError(f"{group} produced invalid bounds")
    center = coords.min(axis=0) + extent * [.5, .5, 0]
    mesh.transform(Matrix.Translation(-Vector(center)))
    if "Width" in values:
        width = values["Width"]
        depth = width * .75 if group == "Infinigen Boulder" else width
        mesh.transform(Matrix.Diagonal((*([width, depth, values["Height"]] / extent), 1)))
    mesh.update()
    obj = bpy.data.objects.new(group, mesh)
    bpy.context.scene.collection.objects.link(obj)
    geometry = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).evaluated_geometry()
    glb, sidecar, summary = inputs.load_source("interchange")["write_geometry"](geometry, "Mesh")
    encode = lambda data: base64.b64encode(data).decode("ascii")
    bundle = {"schema": "geometry-nodes-run-bundle-v1", "group": group,
              "outputs": [{"socket": "Mesh", "glb": encode(glb), "sidecar": encode(sidecar)}]}
    Path(output_path).write_text(json.dumps(bundle))
    return {"group": group, "outputs": {"Mesh": summary}}
