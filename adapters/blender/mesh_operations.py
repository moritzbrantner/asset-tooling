"""Mesh operations as steps beside the Geometry Nodes groups (docs/geometry-nodes.md#mesh-operations).

One run reads its input meshes with geometry_nodes_interchange.py (the declared input ``interchange``), applies one
operation in this Blender session and writes the result through the same interchange, as the bundle geometry_nodes.py
writes. src/mesh-operations.ts lists the operations with their sockets and names the modules each one loads:

* **Simplify Mesh**: ``simplify`` of high_to_low.py (``highToLow``), over the whole mesh or, with ``Part Triangles``,
  part by part, so small loose parts survive a deep cut;
* **Bake Maps**: ``bake_level`` of lod_bake.py (``lodBake``), whose normal map is in object space and is marked so;
* **Bake Rock Surface**: the same bake from ``sculpt_material`` of cliff_outcrop.py (``outcrop``), which paints the
  detailed mesh from its ``Mask`` colour and five scans (the declared inputs that material names);
* **Levels of Detail**: ``weld`` and ``decimate`` of nature_lod.py (``natureLod``), the kits' own coarser levels. They
  keep the UVs, so every level shares one set of baked maps;
* **Check Levels**: lod_silhouette.py (``silhouette``) at the pixel sizes src/mesh-operations.ts gives in ``check``,
  which then holds the measured chain against the kit LOD policy. The levels leave side by side, to look at;
* **Collision Mesh**: ``collision_mesh`` of cliff_outcrop.py around the largest loose part, as the limestone kit sets it;
* **Pack Atlas**: the maps of several baked meshes copied, texel for texel, onto one set of images, as the rock kits do;
* **Grade Stone**: ``grade_blender_image`` of stone_grade.py (``stoneGrade``) on every base colour map, as those kits
  grade their packed atlas.

Arguments: ``{schemaVersion: 1, group, values, geometry, ...}`` as src/geometry-nodes.ts writes them for every step.
"""
import base64
import hashlib
import json
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Matrix

BUNDLE_SCHEMA = "geometry-nodes-run-bundle-v1"
PART_WELD = 1e-4  # metres: a sculpt's polar grid closes its crown in a ring of points this close together
MASK = "Mask"
MASK_RANGE = 0.02  # a Mask whose every channel varies less than this paints one flat surface
MAX_MISSED = 0.1  # the share of a bake's texels whose ray may miss the detailed mesh before the bake is refused


def triangle_count(obj):
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def loose_parts(obj):
    """``obj`` split into its connected parts, largest first."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=PART_WELD)
    bm.to_mesh(obj.data)
    bm.free()
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.separate(type="LOOSE")
    bpy.ops.object.mode_set(mode="OBJECT")
    return sorted(bpy.context.selected_objects, key=lambda part: (-triangle_count(part), part.name))


def joined(body, parts):
    bpy.ops.object.select_all(action="DESELECT")
    for part in (body, *parts):
        part.select_set(True)
    bpy.context.view_layer.objects.active = body
    if parts:
        bpy.ops.object.join()
    return body


def simplify_parts(module, obj, budget, each):
    """Collapse every loose part but the largest to ``each`` triangles, and the largest to what is left of ``budget``. One
    collapse over all of them takes small stones down to a few faces first, since their edges are the shortest."""
    source = triangle_count(obj)
    body, *parts = loose_parts(obj)
    for part in parts:
        module["simplify"](part, max(16, each))
    left = budget - sum(triangle_count(part) for part in parts)
    if left < 16:
        raise ValueError(f"Simplify Mesh: {len(parts)} loose parts at {each} triangles leave the largest {left} of the budget of {budget}")
    module["simplify"](body, left)
    return joined(body, parts), {"triangles": triangle_count(body), "budget": budget, "source": source, "parts": len(parts) + 1}


def simplify(inputs, values, meshes):
    module = inputs.load_source("highToLow")
    obj, budget = meshes["Mesh"], values["Triangles"]
    if values["Part Triangles"]:
        obj, observed = simplify_parts(module, obj, budget, values["Part Triangles"])
    else:
        observed = module["simplify"](obj, budget)
    if observed["triangles"] > budget * (1 + module["SIMPLIFY_TOLERANCE"]):
        raise ValueError(f"Simplify Mesh: the mesh stops at {observed['triangles']} triangles, above the budget of {budget}; its separate parts cannot collapse further")
    return obj, observed


def pack(images, name):
    """Embed the baked images as PNG, the only bytes the interchange carries."""
    for kind, image in sorted(images.items()):
        image.name = f"{name}-{kind}"
        image.file_format = "PNG"
        image.pack()


def refuse_misses(observed, size, group):
    """A bake whose rays do not find the detailed mesh fills the gap from its neighbours; refuse it instead."""
    covered = observed["coverage"] * size * size
    missed = observed["misses"]["colour"] / max(1.0, covered)
    if missed > MAX_MISSED:
        raise ValueError(f"{group}: {missed:.0%} of the surface found no detailed mesh behind it; Detailed and Mesh must be the same shape in the same place")
    return {**observed, "missed": round(missed, 4)}


def bordered(unwrap, border):
    """``unwrap`` with its islands pulled in from the edges of the maps by ``border``."""
    def unwrap_inside(obj, *arguments):
        unwrap(obj, *arguments)
        layer = obj.data.uv_layers.active.data
        uv = np.empty(len(layer) * 2, dtype=np.float32)
        layer.foreach_get("uv", uv)
        layer.foreach_set("uv", border + uv * (1 - 2 * border))
    return unwrap_inside


def tangent_normals(low, image, margin):
    """The baked object-space normals of ``image`` again as a tangent-space map: ``low`` wears them and bakes onto itself."""
    material = bpy.data.materials.new("tangent")
    tree = material.node_tree
    source, target = tree.nodes.new("ShaderNodeTexImage"), tree.nodes.new("ShaderNodeTexImage")
    source.image, source.interpolation = image, "Closest"
    split, turned, normal = (tree.nodes.new(kind) for kind in ("ShaderNodeSeparateColor", "ShaderNodeCombineColor", "ShaderNodeNormalMap"))
    tree.links.new(source.outputs["Color"], split.inputs["Color"])
    # The map is in glTF's frame (+Y up): Blender's Y is -Z there, and its Z is Y.
    flip = tree.nodes.new("ShaderNodeMath")
    flip.operation = "SUBTRACT"
    flip.inputs[0].default_value = 1
    tree.links.new(split.outputs["Blue"], flip.inputs[1])
    for channel, value in (("Red", split.outputs["Red"]), ("Green", flip.outputs[0]), ("Blue", split.outputs["Green"])):
        tree.links.new(value, turned.inputs[channel])
    normal.space = "OBJECT"
    tree.links.new(turned.outputs["Color"], normal.inputs["Color"])
    tree.links.new(normal.outputs["Normal"], next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED").inputs["Normal"])
    made = bpy.data.images.new("tangent", *image.size, alpha=False, float_buffer=False)
    made.colorspace_settings.is_data = True
    made.generated_color = (0.5, 0.5, 1, 1)
    target.image = made
    tree.nodes.active = target
    worn = low.data.materials[0]
    low.data.materials[0] = material
    bpy.ops.object.select_all(action="DESELECT")
    low.select_set(True)
    bpy.context.view_layer.objects.active = low
    bpy.context.scene.cycles.samples = 1
    bpy.ops.object.bake(type="NORMAL", normal_space="TANGENT", normal_r="POS_X", normal_g="POS_Y", normal_b="POS_Z",
                        use_selected_to_active=False, use_clear=False, margin=margin, margin_type="EXTEND")
    low.data.materials[0] = worn
    for node in worn.node_tree.nodes:
        if node.type == "TEX_IMAGE" and node.image == image:
            node.image = made
        if node.type == "NORMAL_MAP":
            node.space = "TANGENT"
    return made


def bake(group, name, inputs, values, meshes):
    """``bake_level`` onto a fresh unwrap. It measures its own ray distance from the 95th percentile of the gap between
    the two meshes; with ``Reach`` the operation sets it. A sculpt's layers stand further proud of its reduced mesh than
    that percentile, and a ray that starts beneath one shades the rock too smooth."""
    size, low = values["Texture Size"], meshes["Mesh"]
    if size & (size - 1):
        raise ValueError(f"{group}: Texture Size must be a power of two, not {size}")
    low.data.materials.clear()
    bake_level = inputs.load_source("lodBake")["bake_level"]
    if "Reach" in values:
        bake_level.__globals__["reach"] = lambda low, highs: (values["Reach"], 2 * values["Reach"])
    if values.get("Border"):
        bake_level.__globals__["unwrap"] = bordered(bake_level.__globals__["unwrap"], values["Border"])
    low, images, observed = bake_level(
        [low], [meshes["Detailed"]], size, values["Samples"], values["Margin"], values["Occlusion"])
    material = low.data.materials[0]
    material.name = name
    if values.get("Tangent Space"):
        images["normal"] = tangent_normals(low, images["normal"], 2 * values["Margin"])
    else:
        material["normalMapSpace"] = "object"
    pack(images, name)
    return low, refuse_misses(observed, size, group)


def bake_maps(inputs, values, meshes):
    return bake("Bake Maps", "baked", inputs, values, meshes)


def check_mask(obj, group):
    """The rock's paint is its Mask alone, so a missing or flat one would bake one plain surface without an error."""
    mask = obj.data.color_attributes.get(MASK)
    if mask is None or mask.domain != "POINT":
        raise ValueError(f"{group}: Detailed has no point colour named '{MASK}'")
    values = np.empty(len(mask.data) * 4, dtype=np.float32)
    mask.data.foreach_get("color", values)
    spread = np.ptp(values.reshape(-1, 4), axis=0)
    if spread.max() < MASK_RANGE:
        raise ValueError(f"{group}: '{MASK}' is blank (one value over the whole mesh), so nothing says where rock, gravel, grass and moss go")


def bake_rock_surface(inputs, values, meshes):
    group, detailed = "Bake Rock Surface", meshes["Detailed"]
    check_mask(detailed, group)
    detailed.data.materials.clear()
    detailed.data.materials.append(inputs.load_source("outcrop")["sculpt_material"]("rock_source", inputs))
    result = bake(group, "rock", inputs, values, meshes)
    paint = meshes["Mesh"].data.color_attributes.get(MASK)
    if paint:  # it is in the maps now; left on the game mesh, viewers would tint the rock with it
        meshes["Mesh"].data.color_attributes.remove(paint)
    return result


LEVELS = ("Level 1", "Level 2", "Level 3")
ATLAS_MESHES = tuple(f"Mesh {index + 1}" for index in range(12))
COLLISION_RISE, COLLISION_RISE_MAX, COLLISION_FOOT_MIN = 0.18, 0.5, 0.2  # limestone_rocks.py's foot of a low rock


def reduced(module, obj, ratio, least):
    """``obj`` at ``ratio`` of its triangles. One collapse over all parts takes small closed ones down to two triangles,
    a flat shard that no longer counts in the outline; ``least`` keeps every one of them solid at the largest's expense."""
    if not least:
        module["weld"](obj)
        module["decimate"](obj, ratio)
        return obj
    budget = int(triangle_count(obj) * ratio)
    body, *parts = loose_parts(obj)
    for part in parts:
        count = triangle_count(part)
        module["decimate"](part, min(1, (max(least, round(count * ratio)) + 0.5) / count))
    left = budget - sum(triangle_count(part) for part in parts)
    if left < 16:
        raise ValueError(f"Levels of Detail: {len(parts)} loose parts at {least} triangles leave the largest {left} of {budget}; lower Part Triangles")
    module["decimate"](body, min(1, left / triangle_count(body)))
    return joined(body, parts)


def levels_of_detail(inputs, values, meshes):
    module, lod0 = inputs.load_source("natureLod"), meshes["Mesh"]
    made = {}
    for name in LEVELS:
        level = lod0.copy()
        level.data = lod0.data.copy()
        bpy.context.scene.collection.objects.link(level)
        made[name] = reduced(module, level, values[name], values["Part Triangles"])
    return made, {"triangles": {name: triangle_count(obj) for name, obj in {"Mesh": lod0, **made}.items()}}


def measure_levels(inputs, arguments):
    """Every level's silhouette against LOD0's, before the meshes are read: lod_silhouette.py clears the scene."""
    paths = {"lod0": "Mesh", **{f"level{index + 1}": name for index, name in enumerate(LEVELS)}}
    output = Path(bpy.app.tempdir) / "silhouette.json"
    return inputs.load_source("silhouette")["generate"](
        str(output), arguments["check"], {name: inputs[arguments["geometry"][socket]["glb"]] for name, socket in paths.items()})


def check_levels(inputs, values, meshes):
    row = [meshes[name] for name in ("Mesh", *LEVELS)]
    width = max(corner[0] for corner in row[0].bound_box) - min(corner[0] for corner in row[0].bound_box)
    for index, obj in enumerate(row):
        obj.data.transform(Matrix.Translation((index * width * 1.15, 0, 0)))
    bpy.ops.object.select_all(action="DESELECT")
    for obj in row:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = row[0]
    bpy.ops.object.join()
    return {"Levels": row[0]}, {}


def collision(inputs, values, meshes):
    body, *stones = loose_parts(meshes["Mesh"])
    points = np.empty(len(body.data.vertices) * 3)
    body.data.vertices.foreach_get("co", points)
    points = points.reshape(-1, 3)
    height = float(points[:, 2].max())
    if height <= 0:
        raise ValueError("Collision Mesh: the rock lies below the ground")
    make = inputs.load_source("outcrop")["collision_mesh"]
    foot = max(COLLISION_FOOT_MIN, 1.5 * min(COLLISION_RISE_MAX, COLLISION_RISE * height))
    make.__globals__.update(BURY=values["Bury"], COLLISION_FOOT=foot)
    try:
        hull = make(points, {"height": height, "lean": (values["Lean X"], values["Lean Y"])})
    except IndexError:
        raise ValueError("Collision Mesh: the rock has no surface on one side; connect the whole sculpt, before Simplify Mesh") from None
    mesh = bpy.data.meshes.new("collision")
    mesh.from_pydata([(x, -z, y) for x, y, z in hull["vertices"]], [], hull["triangles"])  # glTF to Blender axes
    bm = bmesh.new()
    bm.from_mesh(mesh)
    closed, volume = all(len(edge.link_faces) == 2 for edge in bm.edges), bm.calc_volume(signed=True)
    bm.free()
    if not closed or volume <= 0:
        raise ValueError("Collision Mesh: the hull is not closed and wound outward")
    obj = bpy.data.objects.new("collision", mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj, {"triangles": triangle_count(obj), "volume": round(volume, 4), "stones": len(stones)}


ATLAS_SLOTS = {"colour": "base colour", "normal": "normal", "roughness": "metallic-roughness"}
UV_SLACK = 1e-3  # pixels a UV may fall short of Pack Atlas's Margin by, for float32 rounding


def baked_surface(interchange, socket, obj):
    """The one material of a baked mesh, its images by kind, their digests, and the settings beside the maps that a
    shared material holds only once."""
    found = []
    for material in obj.data.materials or [None]:
        principled = material and next((node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED"), None)
        slots = atlas_nodes(interchange, material, principled) if principled else {}
        missing = [label for slot, label in ATLAS_SLOTS.items() if slot not in slots]
        if missing:
            raise ValueError(f"Pack Atlas: '{socket}' has no {' and no '.join(missing)} map" + (f" on material '{material.name}'" if material else ""))
        digest = {slot: hashlib.sha256(node.image.packed_file.data).hexdigest() for slot, node in slots.items()}
        images = {slot: slots[slot].image for slot in ATLAS_SLOTS}
        if digest.get("occlusion", digest["roughness"]) != digest["roughness"]:
            images["occlusion"] = slots["occlusion"].image
        emission = tuple(principled.inputs["Emission Color"].default_value)[:3] if principled.inputs["Emission Strength"].default_value else None
        found.append({"material": material, "images": images, "maps": tuple(digest[kind] for kind in images), "settings": {
            "normal map space": material.get("normalMapSpace", "tangent"), "occlusion map": "occlusion" in slots,
            "metallic": "mapped" if "metallic" in slots else round(principled.inputs["Metallic"].default_value, 4),
            "opacity": round(principled.inputs["Alpha"].default_value, 4), "emission": emission}})
    if not obj.data.uv_layers:
        raise ValueError(f"Pack Atlas: '{socket}' has maps but no UVs")
    if len({surface["maps"] for surface in found}) > 1:
        raise ValueError(f"Pack Atlas: '{socket}' has {len(found)} materials with different maps; bake it onto one first")
    return found[0]


def atlas_nodes(interchange, material, principled):
    """The image nodes of a baked material by slot."""
    colour = interchange["image_behind"](principled.inputs["Base Color"])
    return {**({"colour": colour} if colour else {}), **interchange["material_maps"](material, principled)}


def atlas_rects(edges, size):
    """The top-left pixel of each map edge in ``edges`` on an atlas of ``size``: the largest first, each at the first free
    multiple of its own edge, row by row. Powers of two so placed leave no gap, and no mip level
    mixes two maps before one is down to a texel."""
    places = {}
    for name, edge in sorted(edges.items(), key=lambda item: -item[1]):
        places[name] = next(((x, y) for y in range(0, size - edge + 1, edge) for x in range(0, size - edge + 1, edge) if all(
            x >= left + edges[other] or left >= x + edge or y >= top + edges[other] or top >= y + edge
            for other, (left, top) in filter(lambda item: item[1], places.items()))), None)
    return places


def atlas_image(name, size, cells, colour):
    """One image of ``size`` with each ``(image, x, y)`` of ``cells`` copied in, white between them."""
    atlas = np.ones((size, size, 4), dtype=np.float32)
    for image, x, y in cells:
        edge = image.size[0]
        texels = np.empty(edge * edge * 4, dtype=np.float32)
        image.pixels.foreach_get(texels)
        atlas[size - y - edge:size - y, x:x + edge] = texels.reshape(edge, edge, 4)  # Blender's rows run bottom-up
    made = bpy.data.images.new(name, size, size, alpha=False)
    made.colorspace_settings.is_data = not colour
    made.pixels.foreach_set(atlas.ravel())
    return made


def pack_atlas(inputs, values, meshes):
    size, margin, interchange = values["Atlas Size"], values["Margin"], inputs.load_source("interchange")
    if size & (size - 1):
        raise ValueError(f"Pack Atlas: Atlas Size must be a power of two, not {size}")
    # In socket order: the arguments arrive sorted by name, "Mesh 10" before "Mesh 2".
    surfaces = {socket: baked_surface(interchange, socket, meshes[socket]) for socket in ATLAS_MESHES if socket in meshes}
    first, model = next(iter(surfaces.items()))
    edges, shared = {}, {}
    for socket, surface in surfaces.items():
        for key, value in surface["settings"].items():
            if value != model["settings"][key]:
                raise ValueError(f"Pack Atlas: '{socket}' has {key} {value}, '{first}' has {model['settings'][key]}; one material cannot hold both")
        for kind, image in surface["images"].items():
            width, height = image.size
            if width != height or width & (width - 1) or not width or image.is_float:
                raise ValueError(f"Pack Atlas: '{socket}' has a {kind} map of {width} x {height}{' in float' if image.is_float else ''}; it takes 8-bit squares with a power-of-two edge")
        edge = max(image.size[0] for image in surface["images"].values())
        surface["shares"] = {kind: image.size[0] / edge for kind, image in surface["images"].items()}
        if surface["shares"] != model["shares"]:
            raise ValueError(f"Pack Atlas: '{socket}' has maps at {surface['shares']} of its largest, '{first}' at {model['shares']}; bake them alike")
        uv = np.empty(len(meshes[socket].data.loops) * 2, dtype=np.float32)
        meshes[socket].data.uv_layers[0].data.foreach_get("uv", uv)
        surface["uv"] = uv = uv.astype(np.float64).reshape(-1, 2)
        clear = float(min(uv.min(), 1 - uv.max())) * edge
        if clear < -UV_SLACK:
            raise ValueError(f"Pack Atlas: '{socket}' has UVs up to {-clear:.2f} pixels outside its maps; a tiled or overfull unwrap cannot go on an atlas")
        if not clear >= margin - UV_SLACK:
            raise ValueError(f"Pack Atlas: '{socket}' comes within {clear:.2f} pixels of its maps' edges, Margin asks for {margin}; bake it with a larger Border")
        edges[surface["maps"]] = edge
        shared.setdefault(surface["maps"], []).append(socket)
    places = atlas_rects(edges, size)
    left_out = [f"'{socket}' ({edges[maps]} pixels)" for maps, place in places.items() if place is None for socket in shared[maps]]
    if left_out:
        raise ValueError(f"Pack Atlas: an atlas of {size} pixels has no room for {', '.join(left_out)}")

    images = {kind: atlas_image(f"atlas-{kind}", int(size * share), [
        (surfaces[sockets[0]]["images"][kind], *(int(at * share) for at in places[maps])) for maps, sockets in shared.items()], kind == "colour")
        for kind, share in model["shares"].items()}
    pack(images, "atlas")
    material = model["material"].copy()
    material.name = "atlas"
    principled = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
    for slot, node in atlas_nodes(interchange, material, principled).items():
        node.image = images.get(slot, images["roughness"])
    made = {}
    for socket in ATLAS_MESHES:
        obj = made[socket] = meshes.get(socket) or bpy.data.objects.new(socket, bpy.data.meshes.new(socket))
        if socket not in meshes:
            bpy.context.scene.collection.objects.link(obj)
            continue
        maps, uv = surfaces[socket]["maps"], surfaces[socket]["uv"]
        x, y = places[maps]
        corner = np.array([x, size - y - edges[maps]])  # Blender's V runs up
        obj.data.uv_layers[0].data.foreach_set("uv", ((corner + uv * edges[maps]) / size).astype(np.float32).ravel())
        obj.data.materials.clear()
        obj.data.materials.append(material)
    return made, {"edge": size, "rects": {socket: {"x": places[maps][0], "y": places[maps][1], "edge": edges[maps]} for maps, sockets in shared.items() for socket in sockets}}


def grade_stone(inputs, values, meshes):
    """The stone grade on every base colour map, as the rock kits' atlas step puts it on theirs. Maps with the same bytes
    are graded once and stay one image, so meshes on one atlas still share it. The grade softens colour over a share of
    the whole image, so it belongs after Pack Atlas: graded piece by piece, an atlas would differ at every seam."""
    grade, interchange = inputs.load_source("stoneGrade")["grade_blender_image"], inputs.load_source("interchange")
    graded, made = {}, {}
    for socket in ATLAS_MESHES:
        obj = made[socket] = meshes.get(socket) or bpy.data.objects.new(socket, bpy.data.meshes.new(socket))
        if socket not in meshes:
            bpy.context.scene.collection.objects.link(obj)
            continue
        if not obj.data.materials:
            raise ValueError(f"Grade Stone: '{socket}' has no material, so no colour to grade")
        for material in obj.data.materials:
            principled = material and next((node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED"), None)
            node = principled and interchange["image_behind"](principled.inputs["Base Color"])
            if not node:
                raise ValueError(f"Grade Stone: '{socket}' has no base colour map" + (f" on material '{material.name}'" if material else "") + "; bake it first")
            if node.image.is_float:
                raise ValueError(f"Grade Stone: '{socket}' has a base colour map in float; it takes 8-bit maps")
            maps = hashlib.sha256(node.image.packed_file.data).hexdigest()
            if maps not in graded:
                graded[maps] = grade(node.image)
            node.image = graded[maps]
    return made, {"maps": len(graded)}


OPERATIONS = {
    "Simplify Mesh": simplify, "Bake Maps": bake_maps, "Bake Rock Surface": bake_rock_surface, "Levels of Detail": levels_of_detail,
    "Check Levels": check_levels, "Collision Mesh": collision,
    "Pack Atlas": pack_atlas, "Grade Stone": grade_stone,
}


def generate(output_path, arguments, inputs):
    group = arguments["group"]
    if arguments.get("schemaVersion") != 1 or group not in OPERATIONS:
        raise ValueError(f"mesh_operations.py has no operation named {group!r}")
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj)
    measured = measure_levels(inputs, arguments) if "check" in arguments else {}
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj)
    interchange = inputs.load_source("interchange")
    collection = bpy.context.scene.collection
    meshes = {}
    for socket, files in arguments["geometry"].items():
        loaded = interchange["read_geometry"](inputs[files["glb"]], inputs[files["sidecar"]] if files["sidecar"] else None, socket, collection)
        if not loaded:
            raise ValueError(f"{group}: '{socket}' is an empty mesh")
        meshes[socket] = loaded[0]
    result, observed = OPERATIONS[group](inputs, arguments["values"], meshes)
    bundle, summaries = [], {}
    encode = lambda data: base64.b64encode(data).decode("ascii")
    for socket, obj in (result if isinstance(result, dict) else {"Mesh": result}).items():
        geometry = obj.evaluated_get(bpy.context.evaluated_depsgraph_get()).evaluated_geometry()
        glb, sidecar, summaries[socket] = interchange["write_geometry"](geometry, socket)
        bundle.append({"socket": socket, "glb": encode(glb), "sidecar": encode(sidecar)})
    Path(output_path).write_text(json.dumps({"schema": BUNDLE_SCHEMA, "group": group, "outputs": bundle}))
    return {"group": group, "outputs": summaries, "observations": {**observed, **measured}}
