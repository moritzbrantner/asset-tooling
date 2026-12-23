"""Pack Atlas: the maps of several baked meshes copied, texel for texel, onto one set of images, as the rock kits do."""
import hashlib

import bpy
import numpy as np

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


def run(inputs, values, meshes):
    size, margin, interchange = values["Atlas Size"], values["Margin"], inputs.load_source("interchange")
    if size & (size - 1):
        raise ValueError(f"Pack Atlas: Atlas Size must be a power of two, not {size}")
    shared = inputs.load_source("atlasMeshes")
    surfaces = {socket: baked_surface(interchange, socket, meshes[socket]) for socket in shared["ATLAS_MESHES"] if socket in meshes}
    first, model = next(iter(surfaces.items()))
    edges, sharing = {}, {}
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
        sharing.setdefault(surface["maps"], []).append(socket)
    places = atlas_rects(edges, size)
    left_out = [f"'{socket}' ({edges[maps]} pixels)" for maps, place in places.items() if place is None for socket in sharing[maps]]
    if left_out:
        raise ValueError(f"Pack Atlas: an atlas of {size} pixels has no room for {', '.join(left_out)}")

    images = {kind: atlas_image(f"atlas-{kind}", int(size * share), [
        (surfaces[sockets[0]]["images"][kind], *(int(at * share) for at in places[maps])) for maps, sockets in sharing.items()], kind == "colour")
        for kind, share in model["shares"].items()}
    inputs.load_source("packedImages")["pack"](images, "atlas")
    material = model["material"].copy()
    material.name = "atlas"
    principled = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
    for slot, node in atlas_nodes(interchange, material, principled).items():
        node.image = images.get(slot, images["roughness"])
    made = shared["every_socket"](meshes)
    for socket, surface in surfaces.items():
        obj, maps = made[socket], surface["maps"]
        x, y = places[maps]
        corner = np.array([x, size - y - edges[maps]])  # Blender's V runs up
        obj.data.uv_layers[0].data.foreach_set("uv", ((corner + surface["uv"] * edges[maps]) / size).astype(np.float32).ravel())
        obj.data.materials.clear()
        obj.data.materials.append(material)
    return made, {"edge": size, "rects": {socket: {"x": places[maps][0], "y": places[maps][1], "edge": edges[maps]} for maps, sockets in sharing.items() for socket in sockets}}
