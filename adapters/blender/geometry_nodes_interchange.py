"""Geometry interchange for the Geometry Nodes producer (asset-tooling#1101, docs/geometry-nodes.md#geometry-interchange).

One geometry (a Geometry Nodes geometry set) travels as two files:

- a GLB with its mesh and its instances: positions, corner normals, every UV map (TEXCOORD_n), materials (PBR
  factors, a packed base colour image and the baked maps `material_maps` finds: normal, occlusion, roughness and
  metallic; a shader group's material by the record `SHADER_GROUP_KEY` describes), named point,face and corner attributes as glTF custom attributes
  (`_<name>`, their Blender domain and type in the mesh's `extras.assetTooling`), and instances through
  EXT_mesh_gpu_instancing (TRANSLATION, ROTATION, SCALE and the instances' named attributes);
- a JSON sidecar (schemas/geometry-nodes-sidecar-v2.schema.json) with its point cloud and curves, kept as point
  clouds and curves: their points, curve topology (per-curve point ranges, cyclic, type, resolution) and every named
  attribute, plus every curve's polyline as Blender evaluates it (`curves.evaluated`, asset-tooling#1106). It also
  summarises the GLB's contents and pins the GLB's SHA-256, so a sidecar never pairs with another GLB. Reading accepts
  v1 sidecars too; the evaluated polylines are derived data and are not read back.

Both files are written byte-deterministically from the geometry (no timestamps, no session state, sorted JSON keys,
float32 values written as their shortest round-trip decimal) and use glTF's frame: +Y up, metres, Blender's (x, y, z)
as (x, z, -y). Positions, normals, Bezier handles and instance transforms are converted; other named attributes are
carried verbatim. Geometry this format cannot carry (an edge-domain attribute, a string attribute, a volume, an
instance of an object or of curves) fails with a diagnostic naming it; nothing is dropped silently.

Reading accepts the GLBs this module writes and ordinary triangle GLBs (any node hierarchy, KHR_mesh_quantization,
EXT_mesh_gpu_instancing, embedded or data-URI buffers). Vertices of one glTF mesh with the same position are welded,
as Blender's importer does with merge_vertices; instances are realized.
"""

from __future__ import annotations

import base64
import hashlib
import json
import math
import os
import struct
import tempfile

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

SIDECAR_SCHEMA = "geometry-nodes-sidecar-v2"
# Sidecars an input may carry: v1 has no evaluated polylines, which are derived data and not read back anyway.
READ_SIDECAR_SCHEMAS = ("geometry-nodes-sidecar-v1", SIDECAR_SCHEMA)
# Blender's NURBS knots modes (knots_mode): NORMAL 0, ENDPOINT 1, BEZIER 2, ENDPOINT_BEZIER 3, CUSTOM 4. Custom knots
# live outside the attributes, so the sidecar cannot carry them; a curve using them fails instead of losing its shape.
CUSTOM_KNOTS = 4
GLB_GENERATOR = "asset-tooling geometry-nodes-interchange-v1"
EXTRAS_KEY = "assetTooling"

GLTF_FROM_BLENDER = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))
BLENDER_FROM_GLTF = GLTF_FROM_BLENDER.inverted()

# Blender attribute type -> (foreach property, components, numpy dtype). Integers travel as int32 arrays.
ATTRIBUTE_TYPES = {
    "FLOAT": ("value", 1, np.float32),
    "INT": ("value", 1, np.int32),
    "INT8": ("value", 1, np.int32),
    "BOOLEAN": ("value", 1, np.bool_),
    "FLOAT2": ("vector", 2, np.float32),
    "INT16_2D": ("value", 2, np.int32),
    "INT32_2D": ("value", 2, np.int32),
    "FLOAT_VECTOR": ("vector", 3, np.float32),
    "FLOAT_COLOR": ("color", 4, np.float32),
    "BYTE_COLOR": ("color_srgb", 4, np.float32),
    "QUATERNION": ("value", 4, np.float32),
    "FLOAT4X4": ("value", 16, np.float32),
}
GLTF_TYPE = {1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4"}
COMPONENTS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT2": 4, "MAT3": 9, "MAT4": 16}
COMPONENT_DTYPES = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NORMALIZED_SCALE = {5120: 127.0, 5121: 255.0, 5122: 32767.0, 5123: 65535.0}
CURVE_TYPES = ("CATMULL_ROM", "POLY", "BEZIER", "NURBS")
# 32-bit integer attributes travel as their unsigned bit pattern (UNSIGNED_INT); glTF has no signed 32-bit component.
WIDE_INTEGERS = {"INT", "INT32_2D"}
# Mesh attributes the GLB carries through its own fields rather than as custom attributes.
MESH_REPRESENTED = {"position", "material_index", "sharp_edge", "custom_normal"}
POSITIONAL = {"position", "handle_left", "handle_right"}
INSTANCE_REPRESENTED = {"position", "instance_transform"}
# glTF has no field for an object-space normal map, so its material says so in `extras` (docs/kit-standard.md#high-to-low);
# in Blender the material carries the same key as a custom property.
NORMAL_SPACE_KEY = "normalMapSpace"
# A material made by a shader-node group of the library (asset-tooling#1309). glTF cannot hold the nodes, so the material
# travels as its plain colour and roughness, and `extras.assetTooling.shaderGroup` records the group, its family, its
# digest and its values. In Blender the material carries that record as JSON under the same key; the bake rebuilds the
# nodes from it (mesh_operations/shared/shader_materials.py).
SHADER_GROUP_KEY = "shaderGroup"
# The look of a material that was read from a file (`material_look`), on the Blender material, so that the next input
# with the same one gets it too. It does not travel.
LOOK_KEY = "readLook"
READ_EXTENSIONS = {"EXT_mesh_gpu_instancing", "KHR_mesh_quantization", "KHR_materials_emissive_strength"}


class InterchangeError(RuntimeError):
    """Geometry the interchange cannot carry; the message names the socket and what is unsupported."""


# ---------------------------------------------------------------------------------------------------------------
# Shared helpers


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def canonical_json(value) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False).encode("utf8")


def to_gltf(vectors: np.ndarray) -> np.ndarray:
    """Blender (x, y, z) -> glTF (x, z, -y), rows of three."""
    out = np.empty_like(vectors)
    out[:, 0] = vectors[:, 0]
    out[:, 1] = vectors[:, 2]
    out[:, 2] = -vectors[:, 1]
    return out


def from_gltf(vectors: np.ndarray) -> np.ndarray:
    """glTF (x, y, z) -> Blender (x, -z, y), rows of three."""
    out = np.empty_like(vectors)
    out[:, 0] = vectors[:, 0]
    out[:, 1] = -vectors[:, 2]
    out[:, 2] = vectors[:, 1]
    return out


def json_numbers(array: np.ndarray, data_type: str, label: str):
    """A flat attribute array as JSON values: float32 as shortest round-trip decimals, integers, booleans."""
    flat = np.ascontiguousarray(array).reshape(-1)
    if data_type == "BOOLEAN":
        return [bool(value) for value in flat.tolist()]
    if ATTRIBUTE_TYPES[data_type][2] is np.int32:
        return [int(value) for value in flat.tolist()]
    values = flat.astype(np.float32)
    if not np.all(np.isfinite(values)):
        raise InterchangeError(f"{label} holds a non-finite number")
    # numpy prints a float32 as its shortest round-trip decimal; parsing it back gives the same float32.
    return [float(text) for text in values.astype(str).tolist()]


def read_attribute(attribute, label: str) -> np.ndarray:
    spec = ATTRIBUTE_TYPES.get(attribute.data_type)
    if spec is None:
        raise InterchangeError(f"{label}: attribute '{attribute.name}' has type {attribute.data_type}, which the interchange cannot carry")
    prop, width, dtype = spec
    count = len(attribute.data)
    values = np.empty(count * width, dtype=dtype)
    if count:
        attribute.data.foreach_get(prop, values)
    return values.reshape(count, width)


def write_attribute(attributes, name: str, data_type: str, domain: str, values: np.ndarray, label: str):
    spec = ATTRIBUTE_TYPES.get(data_type)
    if spec is None:
        raise InterchangeError(f"{label}: attribute '{name}' has unsupported type {data_type}")
    attribute = attributes.get(name)
    if attribute is None:
        attribute = attributes.new(name, data_type, domain)
    elif attribute.data_type != data_type or attribute.domain != domain:
        raise InterchangeError(
            f"{label}: attribute '{name}' is {attribute.domain}/{attribute.data_type} here but {domain}/{data_type} in the input"
        )
    prop, width, dtype = spec
    flat = np.ascontiguousarray(values, dtype=dtype).reshape(-1)
    if flat.size != len(attribute.data) * width:
        raise InterchangeError(f"{label}: attribute '{name}' has {flat.size} values for {len(attribute.data)} elements of {width}")
    if flat.size:
        attribute.data.foreach_set(prop, flat)
    return attribute


def user_attributes(attributes, skip):
    """Named attributes in a stable order (by name), without internal (`.`-prefixed) ones and `skip`."""
    return sorted((a for a in attributes if not a.name.startswith(".") and a.name not in skip), key=lambda a: a.name)


def float32_text(value: float) -> float:
    return float(str(np.float32(value)))


# ---------------------------------------------------------------------------------------------------------------
# Baked maps on a material


def feeding(socket, kind=None):
    """The link into `socket` when it comes from a node of `kind` (any kind without one), or None."""
    link = socket.links[0] if socket is not None and socket.is_linked else None
    return link if link is not None and (kind is None or link.from_node.type == kind) else None


def image_behind(socket, channel=None):
    """The image texture node feeding `socket`: directly, or through `channel` of a Separate Color node."""
    link = feeding(socket)
    if link is not None and link.from_node.type == "SEPARATE_COLOR" and channel is not None:
        if link.from_socket.name != channel:
            return None
        link = feeding(link.from_node.inputs["Color"])
    node = link.from_node if link is not None else None
    return node if node is not None and node.type == "TEX_IMAGE" and node.image is not None else None


def occlusion_socket(material):
    """The glTF exporter's occlusion slot: the Occlusion input of a `glTF Material Output` group node, or None."""
    for node in material.node_tree.nodes:
        if node.type == "GROUP" and node.node_tree and "Occlusion" in node.inputs:
            return node.inputs["Occlusion"]
    return None


def material_maps(material, principled):
    """The maps a bake wired into `material`, as image texture nodes by glTF slot: `normal` (a Normal Map node fed by an
    image), `roughness` and `metallic` (an image, or the green and blue of one packed ORM image) and `occlusion`. A slot
    fed by anything else, such as a procedural bump, is not a map and stays what it was before maps travelled: absent."""
    maps = {
        "roughness": image_behind(principled.inputs["Roughness"], "Green"),
        "metallic": image_behind(principled.inputs["Metallic"], "Blue"),
        "occlusion": image_behind(occlusion_socket(material), "Red"),
    }
    normal = feeding(principled.inputs["Normal"], "NORMAL_MAP")
    if normal is not None:
        node = normal.from_node
        swizzle = feeding(node.inputs["Color"], "COMBINE_COLOR")
        # read_maps turns an object-space map from glTF's frame into Blender's before the Normal Map node.
        maps["normal"] = image_behind(swizzle.from_node.inputs["Red"], "Red") if swizzle else image_behind(node.inputs["Color"])
    return {slot: node for slot, node in maps.items() if node is not None}


# ---------------------------------------------------------------------------------------------------------------
# GLB writing


class GltfWriter:
    def __init__(self, scene_name: str):
        self.document = {
            "asset": {"version": "2.0", "generator": GLB_GENERATOR},
            "scene": 0,
            "scenes": [{"name": scene_name, "nodes": []}],
        }
        self.binary = bytearray()
        self.materials = {}
        self.textures = {}
        self.extensions = set()

    def _list(self, key):
        return self.document.setdefault(key, [])

    def view(self, data: bytes, target=None) -> int:
        while len(self.binary) % 4:
            self.binary.append(0)
        view = {"buffer": 0, "byteOffset": len(self.binary), "byteLength": len(data)}
        if target is not None:
            view["target"] = target
        self.binary.extend(data)
        views = self._list("bufferViews")
        views.append(view)
        return len(views) - 1

    def accessor(self, array: np.ndarray, kind: str, component: int, target=None, bounds=False) -> int:
        dtype = COMPONENT_DTYPES[component]
        data = np.ascontiguousarray(array, dtype=dtype)
        count = data.shape[0]
        accessor = {"bufferView": self.view(data.tobytes(), target), "componentType": component, "count": count, "type": kind}
        if bounds and count:
            accessor["min"] = [float(v) for v in data.reshape(count, -1).min(axis=0).tolist()]
            accessor["max"] = [float(v) for v in data.reshape(count, -1).max(axis=0).tolist()]
        accessors = self._list("accessors")
        accessors.append(accessor)
        return len(accessors) - 1

    def image(self, image, label: str) -> int:
        packed = image.packed_file
        if packed is None:
            raise InterchangeError(f"{label}: image '{image.name}' is not packed, so its bytes are undeclared")
        data = bytes(packed.data)
        if data[:8] == b"\x89PNG\r\n\x1a\n":
            mime = "image/png"
        elif data[:3] == b"\xff\xd8\xff":
            mime = "image/jpeg"
        else:
            raise InterchangeError(f"{label}: image '{image.name}' is neither PNG nor JPEG")
        images = self._list("images")
        images.append({"name": image.name, "bufferView": self.view(data), "mimeType": mime})
        textures = self._list("textures")
        textures.append({"source": len(images) - 1})
        return len(textures) - 1

    def material(self, material, label: str) -> int:
        key = material.name
        if key in self.materials:
            return self.materials[key]
        base = list(material.diffuse_color)
        metallic, roughness, emission, strength, texture = material.metallic, material.roughness, [0.0, 0.0, 0.0], 0.0, None
        masked = False
        principled, maps = None, {}
        if material.use_nodes and material.node_tree:
            principled = next((n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if principled is not None:
            color = principled.inputs["Base Color"]
            base = list(color.default_value)
            base[3] = principled.inputs["Alpha"].default_value
            metallic = principled.inputs["Metallic"].default_value
            roughness = principled.inputs["Roughness"].default_value
            emission = list(principled.inputs["Emission Color"].default_value)[:3]
            strength = principled.inputs["Emission Strength"].default_value
            if color.is_linked:
                source = color.links[0].from_node
                if source.type != "TEX_IMAGE" or source.image is None:
                    raise InterchangeError(f"{label}: material '{material.name}' takes its base colour from a {source.type} node; only an image texture can travel")
                texture = self.image(source.image, label)
                # The colour's own alpha cuts leaves out of their cards.
                cut_out = image_behind(principled.inputs["Alpha"])
                masked = cut_out is not None and cut_out.image == source.image
                base = [1.0, 1.0, 1.0, 1.0 if masked else base[3]]
            maps = material_maps(material, principled)
        pbr = {
            "baseColorFactor": [float32_text(v) for v in base],
            "metallicFactor": float32_text(metallic),
            "roughnessFactor": float32_text(roughness),
        }
        if texture is not None:
            pbr["baseColorTexture"] = {"index": texture}
        entry = {"name": material.name, "pbrMetallicRoughness": pbr}
        self.material_maps(entry, material, maps, label)
        if SHADER_GROUP_KEY in material:
            entry.setdefault("extras", {})[EXTRAS_KEY] = {SHADER_GROUP_KEY: json.loads(material[SHADER_GROUP_KEY])}
        if strength > 0 and any(v > 0 for v in emission):
            entry["emissiveFactor"] = [float32_text(min(1.0, v * strength)) for v in emission]
        if masked:
            # What is cut out of a card is a leaf, which is seen from both sides.
            entry.update(alphaMode="MASK", alphaCutoff=0.5, doubleSided=True)
        elif base[3] < 1.0:
            entry["alphaMode"] = "BLEND"
        materials = self._list("materials")
        materials.append(entry)
        self.materials[key] = len(materials) - 1
        return self.materials[key]

    def map(self, node, label: str) -> int:
        """The texture index of a baked map; the slots packed into one image share it."""
        if node.image.name not in self.textures:
            self.textures[node.image.name] = self.image(node.image, label)
        return self.textures[node.image.name]

    def material_maps(self, entry: dict, material, maps: dict, label: str):
        """Write the baked `maps` (material_maps) into the glTF material `entry`."""
        pbr = entry["pbrMetallicRoughness"]
        roughness, metallic = maps.get("roughness"), maps.get("metallic")
        if metallic is not None and (roughness is None or roughness.image != metallic.image):
            raise InterchangeError(f"{label}: material '{material.name}' takes metallic from an image without its roughness; glTF packs both into one")
        if roughness is not None:
            if metallic is None and pbr["metallicFactor"] != 0:
                raise InterchangeError(f"{label}: material '{material.name}' has a roughness map and a constant metallic of {pbr['metallicFactor']}, which glTF would multiply by the map's blue")
            pbr["metallicRoughnessTexture"] = {"index": self.map(roughness, label)}
            pbr["roughnessFactor"] = 1.0
            pbr["metallicFactor"] = 0.0 if metallic is None else 1.0
        if "occlusion" in maps:
            entry["occlusionTexture"] = {"index": self.map(maps["occlusion"], label)}
        if "normal" in maps:
            entry["normalTexture"] = {"index": self.map(maps["normal"], label)}
            space = material.get(NORMAL_SPACE_KEY)
            if space is not None:
                entry["extras"] = {NORMAL_SPACE_KEY: str(space)}

    def add_node(self, node: dict, root=True) -> int:
        nodes = self._list("nodes")
        nodes.append(node)
        if root:
            self.document["scenes"][0]["nodes"].append(len(nodes) - 1)
        return len(nodes) - 1

    def custom(self, values: np.ndarray, data_type: str, target=None) -> int:
        """A custom attribute's accessor, every type but 32-bit integers as float32 (exact for 8- and 16-bit integers
        and booleans). glTF has no signed 32-bit component and forbids UNSIGNED_INT in a mesh's custom vertex
        attributes, so a mesh's 32-bit integers (`target` 34962) travel as two UNSIGNED_SHORTs each, the low and the
        high 16 bits of their bit pattern (asset-tooling#1106); an instance attribute keeps the unsigned bit pattern."""
        width = ATTRIBUTE_TYPES[data_type][1]
        if data_type in WIDE_INTEGERS:
            bits = np.ascontiguousarray(values, dtype=np.int32).view(np.uint32).reshape(-1, width)
            if target == 34962:
                halves = np.stack([bits & 0xFFFF, bits >> 16], axis=-1).astype(np.uint16).reshape(-1, 2 * width)
                return self.accessor(halves, GLTF_TYPE[2 * width], 5123, target)
            return self.accessor(bits, GLTF_TYPE[width], 5125, target)
        return self.accessor(values.astype(np.float32), GLTF_TYPE[width], 5126, target)

    def glb(self) -> bytes:
        if not self.document["scenes"][0]["nodes"]:
            del self.document["scenes"][0]["nodes"]
        if self.binary:
            while len(self.binary) % 4:
                self.binary.append(0)
            self.document["buffers"] = [{"byteLength": len(self.binary)}]
        if self.extensions:
            self.document["extensionsUsed"] = sorted(self.extensions)
        text = canonical_json(self.document)
        text += b" " * ((4 - len(text) % 4) % 4)
        chunks = struct.pack("<II", len(text), 0x4E4F534A) + text
        if self.binary:
            chunks += struct.pack("<II", len(self.binary), 0x004E4942) + bytes(self.binary)
        return struct.pack("<III", 0x46546C67, 2, 12 + len(chunks)) + chunks


def mesh_glb(writer: GltfWriter, mesh, label: str):
    """Add `mesh` as one glTF mesh (a primitive per material slot sharing one vertex set). Returns (index, summary)."""
    points = len(mesh.vertices)
    faces = len(mesh.polygons)
    corners = len(mesh.loops)
    for attribute in mesh.attributes:
        if attribute.name.startswith(".") or attribute.name in MESH_REPRESENTED:
            continue
        if attribute.domain == "EDGE":
            raise InterchangeError(f"{label}: mesh attribute '{attribute.name}' is on the edge domain, which GLB cannot carry")
        if attribute.data_type not in ATTRIBUTE_TYPES or attribute.data_type == "FLOAT4X4":
            raise InterchangeError(f"{label}: mesh attribute '{attribute.name}' has type {attribute.data_type}, which GLB cannot carry")

    position = read_attribute(mesh.attributes["position"], label).astype(np.float32)
    corner_vert = np.empty(corners, dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", corner_vert)
    loop_start = np.empty(faces, dtype=np.int32)
    loop_total = np.empty(faces, dtype=np.int32)
    mesh.polygons.foreach_get("loop_start", loop_start)
    mesh.polygons.foreach_get("loop_total", loop_total)
    corner_face = np.repeat(np.arange(faces, dtype=np.int32), loop_total)
    normals = np.empty(corners * 3, dtype=np.float32)
    if corners:
        mesh.corner_normals.foreach_get("vector", normals)
    normals = to_gltf(normals.reshape(corners, 3))
    triangles = len(mesh.loop_triangles)
    tri_corners = np.empty(triangles * 3, dtype=np.int32)
    tri_faces = np.empty(triangles, dtype=np.int32)
    if triangles:
        mesh.loop_triangles.foreach_get("loops", tri_corners)
        mesh.loop_triangles.foreach_get("polygon_index", tri_faces)
    tri_corners = tri_corners.reshape(triangles, 3)

    uv_maps, custom = [], []
    for attribute in user_attributes(mesh.attributes, MESH_REPRESENTED):
        values = read_attribute(attribute, label)
        if attribute.domain == "CORNER" and attribute.data_type == "FLOAT2":
            uv_maps.append((attribute.name, values.astype(np.float32)))
            continue
        custom.append((attribute, values))
    # Keep the mesh's own UV map order (the first is TEXCOORD_0).
    order = {layer.name: index for index, layer in enumerate(mesh.uv_layers)}
    uv_maps.sort(key=lambda item: (order.get(item[0], len(order)), item[0]))

    def per_corner(attribute, values):
        if attribute.domain == "POINT":
            return values[corner_vert]
        if attribute.domain == "FACE":
            return values[corner_face]
        return values

    # A glTF vertex per distinct (point, normal, UVs, corner and face attribute values), in first-corner order.
    columns = [corner_vert.reshape(-1, 1).view(np.uint8), normals.view(np.uint8)]
    for _, values in uv_maps:
        columns.append(np.ascontiguousarray(values).view(np.uint8))
    for attribute, values in custom:
        if attribute.domain != "POINT":
            exact = per_corner(attribute, values)
            columns.append(np.ascontiguousarray(exact.astype(np.uint8) if exact.dtype == np.bool_ else exact).view(np.uint8))
    rows = np.ascontiguousarray(np.concatenate(columns, axis=1)) if corners else np.zeros((0, 1), dtype=np.uint8)
    if corners:
        _, first, inverse = np.unique(rows, axis=0, return_index=True, return_inverse=True)
        order_of = np.argsort(first, kind="stable")
        rank = np.empty_like(order_of)
        rank[order_of] = np.arange(order_of.size)
        corner_vertex = rank[inverse.reshape(-1)]
        representative = first[order_of]
    else:
        corner_vertex = np.zeros(0, dtype=np.int64)
        representative = np.zeros(0, dtype=np.int64)

    attributes = {
        "POSITION": writer.accessor(to_gltf(position[corner_vert[representative]]), "VEC3", 5126, 34962, bounds=True),
        "NORMAL": writer.accessor(normals[representative], "VEC3", 5126, 34962),
    }
    for index, (_, values) in enumerate(uv_maps):
        uv = values[representative].copy()
        uv[:, 1] = 1.0 - uv[:, 1]
        attributes[f"TEXCOORD_{index}"] = writer.accessor(uv, "VEC2", 5126, 34962)
    described = []
    for attribute, values in custom:
        semantic = "_" + attribute.name
        if semantic in attributes:
            raise InterchangeError(f"{label}: two mesh attributes map to the glTF attribute '{semantic}'")
        attributes[semantic] = writer.custom(per_corner(attribute, values)[representative], attribute.data_type, 34962)
        described.append({"name": attribute.name, "semantic": semantic, "domain": attribute.domain, "type": attribute.data_type})

    slots = list(mesh.materials)
    face_material = np.zeros(faces, dtype=np.int32)
    if faces and "material_index" in mesh.attributes:
        face_material = read_attribute(mesh.attributes["material_index"], label).reshape(-1)
    if slots:
        face_material = np.clip(face_material, 0, len(slots) - 1)
    else:
        face_material = np.zeros(faces, dtype=np.int32)
    tri_material = face_material[tri_faces] if triangles else np.zeros(0, dtype=np.int32)
    primitives = []
    for slot in sorted(set(tri_material.tolist())):
        indices = corner_vertex[tri_corners[tri_material == slot]].reshape(-1).astype(np.uint32)
        primitive = {"attributes": attributes, "indices": writer.accessor(indices, "SCALAR", 5125, 34963), "mode": 4}
        if slots and slots[slot] is not None:
            primitive["material"] = writer.material(slots[slot], label)
        primitives.append(primitive)
    extras = {EXTRAS_KEY: {"attributes": described, "uvMaps": [name for name, _ in uv_maps]}}
    meshes = writer._list("meshes")
    meshes.append({"name": label, "primitives": primitives, "extras": extras})
    summary = {
        "points": points,
        "faces": faces,
        "triangles": triangles,
        "materials": [slot.name if slot is not None else None for slot in slots],
        "uvMaps": [name for name, _ in uv_maps],
        "attributes": described,
    }
    return len(meshes) - 1, summary


def instances_glb(writer: GltfWriter, geometry, label: str):
    """Add the geometry's instances as one EXT_mesh_gpu_instancing node per referenced mesh. Returns their summary."""
    cloud = geometry.instances_pointcloud()
    if cloud is None or len(cloud.points) == 0:
        return None
    references = geometry.instance_references()
    count = len(cloud.points)
    reference_index = read_attribute(cloud.attributes[".reference_index"], label).reshape(-1) if ".reference_index" in cloud.attributes else np.zeros(count, dtype=np.int32)
    transforms = read_attribute(cloud.attributes["instance_transform"], label).reshape(count, 4, 4)
    named = []
    for attribute in user_attributes(cloud.attributes, INSTANCE_REPRESENTED):
        if attribute.data_type not in ATTRIBUTE_TYPES or attribute.data_type == "FLOAT4X4":
            raise InterchangeError(f"{label}: instance attribute '{attribute.name}' has type {attribute.data_type}, which GLB cannot carry")
        named.append((attribute, read_attribute(attribute, label)))
    described = [{"name": a.name, "semantic": "_" + a.name, "domain": "INSTANCE", "type": a.data_type} for a, _ in named]
    groups = []
    for index, reference in enumerate(references):
        selected = np.nonzero(reference_index == index)[0]
        if selected.size == 0:
            continue
        if not isinstance(reference, bpy.types.GeometrySet):
            raise InterchangeError(f"{label}: instance reference {index} is a {type(reference).__name__}; only geometry can be instanced across the interchange")
        if reference.pointcloud is not None or reference.curves is not None or reference.volume is not None or reference.grease_pencil is not None:
            raise InterchangeError(f"{label}: instance reference {index} holds a point cloud, curves or volume; realize those instances in the group")
        nested = reference.instances_pointcloud()
        if nested is not None and len(nested.points):
            raise InterchangeError(f"{label}: instance reference {index} holds nested instances; realize them in the group")
        if reference.mesh is None or len(reference.mesh.vertices) == 0:
            continue
        mesh_index, _ = mesh_glb(writer, reference.mesh, f"{label} instance {index}")
        translation, rotation, scale = [], [], []
        for row in selected.tolist():
            # Blender stores the matrix column by column; glTF's frame conjugates it.
            matrix = GLTF_FROM_BLENDER @ Matrix(transforms[row].T.tolist()) @ BLENDER_FROM_GLTF
            loc, rot, sca = matrix.decompose()
            rebuilt = Matrix.LocRotScale(loc, rot, sca)
            if max(abs(a - b) for x, y in zip(rebuilt, matrix) for a, b in zip(x, y)) > 1e-4 * max(1.0, max(abs(v) for r in matrix for v in r)):
                raise InterchangeError(f"{label}: instance {row} has a sheared transform, which EXT_mesh_gpu_instancing cannot carry")
            translation.append(tuple(loc))
            rotation.append((rot.x, rot.y, rot.z, rot.w))
            scale.append(tuple(sca))
        extension = {"attributes": {
            "TRANSLATION": writer.accessor(np.array(translation, dtype=np.float32), "VEC3", 5126),
            "ROTATION": writer.accessor(np.array(rotation, dtype=np.float32), "VEC4", 5126),
            "SCALE": writer.accessor(np.array(scale, dtype=np.float32), "VEC3", 5126),
        }}
        for attribute, values in named:
            extension["attributes"]["_" + attribute.name] = writer.custom(values[selected], attribute.data_type)
        writer.extensions.add("EXT_mesh_gpu_instancing")
        writer.add_node({
            "name": f"{label}.instances.{index}",
            "mesh": mesh_index,
            "extensions": {"EXT_mesh_gpu_instancing": extension},
            "extras": {EXTRAS_KEY: {"attributes": described}},
        })
        groups.append({"reference": index, "count": int(selected.size)})
    return {"count": count, "references": groups, "attributes": described}


# ---------------------------------------------------------------------------------------------------------------
# Sidecar writing


def attribute_entries(attributes, skip, label: str, convert=()):
    entries = []
    for attribute in user_attributes(attributes, skip):
        values = read_attribute(attribute, label)
        if attribute.name in convert:
            values = to_gltf(values.astype(np.float32))
        entries.append({
            "name": attribute.name,
            "domain": attribute.domain,
            "type": attribute.data_type,
            "data": json_numbers(values, attribute.data_type, f"{label}: attribute '{attribute.name}'"),
        })
    return entries


def point_cloud_sidecar(cloud, label: str):
    if cloud is None or len(cloud.points) == 0:
        return None
    position = to_gltf(read_attribute(cloud.attributes["position"], label).astype(np.float32))
    return {
        "count": len(cloud.points),
        "positions": json_numbers(position, "FLOAT_VECTOR", f"{label}: point positions"),
        "attributes": attribute_entries(cloud.attributes, {"position"}, label),
    }


def curves_sidecar(curves, label: str):
    if curves is None or len(curves.curves) == 0:
        return None
    count = len(curves.curves)
    offsets = np.empty(count + 1, dtype=np.int32)
    curves.curve_offset_data.foreach_get("value", offsets)
    attributes = curves.attributes

    def curve_values(name, default):
        attribute = attributes.get(name)
        if attribute is None:
            return np.full(count, default)
        return read_attribute(attribute, label).reshape(-1)

    types = curve_values("curve_type", 0)
    if types.size and (types.min() < 0 or types.max() >= len(CURVE_TYPES)):
        raise InterchangeError(f"{label}: unknown curve type {int(types.max())}")
    check_knots(curve_values("knots_mode", 0), types, label)
    position = to_gltf(read_attribute(attributes["position"], label).astype(np.float32))
    skip = {"position", "curve_type", "cyclic", "resolution"}
    entries = attribute_entries(attributes, skip, label, convert={"handle_left", "handle_right"})
    data = {
        "count": count,
        "pointCount": len(curves.points),
        "offsets": [int(v) for v in offsets.tolist()],
        "types": [CURVE_TYPES[int(v)] for v in types.tolist()],
        "cyclic": [bool(v) for v in curve_values("cyclic", False).tolist()],
        "resolution": [int(v) for v in curve_values("resolution", 12).tolist()],
        "positions": json_numbers(position, "FLOAT_VECTOR", f"{label}: curve positions"),
        "pointAttributes": [entry for entry in entries if entry["domain"] == "POINT"],
        "curveAttributes": [entry for entry in entries if entry["domain"] == "CURVE"],
    }
    data["evaluated"] = evaluated_curves(data, label)
    return data


def check_knots(knots_mode, types, label: str):
    nurbs = CURVE_TYPES.index("NURBS")
    for index, (mode, kind) in enumerate(zip(np.asarray(knots_mode).tolist(), np.asarray(types).tolist())):
        if int(kind) == nurbs and int(mode) == CUSTOM_KNOTS:
            raise InterchangeError(f"{label}: NURBS curve {index} has custom knots, which the sidecar cannot carry")


def evaluated_curves(data, label: str):
    """Every curve's polyline as Blender evaluates it (asset-tooling#1106): the curves `data` describes (a sidecar's
    `curves`, which carries everything that shapes them) are read into a scratch object, resampled at their evaluated
    points by Geometry Nodes' Resample Curve, and read back in glTF's frame. Bezier, Catmull-Rom and NURBS curves are
    evaluated at their resolution (NURBS with their order, weights and knots mode); a poly curve is its own points."""
    name = "geometry-nodes.evaluate"
    curves = read_curves(data, name, label)
    host = bpy.data.objects.new(name, curves)
    bpy.context.scene.collection.objects.link(host)
    tree = bpy.data.node_groups.new(name, "GeometryNodeTree")
    try:
        tree.interface.new_socket("Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
        tree.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
        group_in = tree.nodes.new("NodeGroupInput")
        resample = tree.nodes.new("GeometryNodeResampleCurve")
        resample.inputs["Mode"].default_value = "Evaluated"
        group_out = tree.nodes.new("NodeGroupOutput")
        tree.links.new(group_in.outputs[0], resample.inputs["Curve"])
        tree.links.new(resample.outputs["Curve"], group_out.inputs[0])
        host.modifiers.new("evaluate", "NODES").node_group = tree
        geometry = host.evaluated_get(bpy.context.evaluated_depsgraph_get()).evaluated_geometry()
        evaluated = geometry.curves
        if evaluated is None or len(evaluated.curves) != data["count"]:
            raise InterchangeError(f"{label}: evaluating the curves gave {0 if evaluated is None else len(evaluated.curves)} curves, not {data['count']}")
        offsets = np.empty(data["count"] + 1, dtype=np.int32)
        evaluated.curve_offset_data.foreach_get("value", offsets)
        position = to_gltf(read_attribute(evaluated.attributes["position"], label).astype(np.float32))
        return {
            "pointCount": len(evaluated.points),
            "offsets": [int(v) for v in offsets.tolist()],
            "positions": json_numbers(position, "FLOAT_VECTOR", f"{label}: evaluated curve positions"),
        }
    finally:
        bpy.data.objects.remove(host)
        bpy.data.hair_curves.remove(curves)
        bpy.data.node_groups.remove(tree)


def write_geometry(geometry, socket: str):
    """The GLB and sidecar bytes of one geometry set, and its summary (the observations of one output)."""
    label = f"output '{socket}'"
    if geometry.volume is not None:
        raise InterchangeError(f"{label} contains a volume, which the interchange cannot carry")
    if geometry.grease_pencil is not None:
        raise InterchangeError(f"{label} contains Grease Pencil, which the interchange cannot carry")
    writer = GltfWriter(socket)
    mesh_summary = None
    if geometry.mesh is not None and len(geometry.mesh.vertices) > 0:
        mesh_index, mesh_summary = mesh_glb(writer, geometry.mesh, label)
        writer.add_node({"name": socket, "mesh": mesh_index})
    instance_summary = instances_glb(writer, geometry, label)
    glb = writer.glb()
    sidecar = {
        "schema": SIDECAR_SCHEMA,
        "socket": socket,
        "frame": "gltf",
        "glb": {"sha256": sha256(glb), "byteLength": len(glb)},
        "mesh": mesh_summary,
        "instances": instance_summary,
        "pointCloud": point_cloud_sidecar(geometry.pointcloud, label),
        "curves": curves_sidecar(geometry.curves, label),
    }
    sidecar_bytes = canonical_json(sidecar) + b"\n"
    summary = {
        "mesh": None if mesh_summary is None else {k: mesh_summary[k] for k in ("points", "faces", "triangles")},
        "instances": None if instance_summary is None else {"count": instance_summary["count"]},
        "pointCloud": None if sidecar["pointCloud"] is None else {"count": sidecar["pointCloud"]["count"]},
        "curves": None if sidecar["curves"] is None else {"count": sidecar["curves"]["count"], "points": sidecar["curves"]["pointCount"]},
    }
    return glb, sidecar_bytes, summary


def write_material(record: dict, color, roughness: float, socket: str):
    """The GLB, sidecar and summary of a material output: a GLB without a scene node whose one material is the plain
    `color` and `roughness` with the shader group's `record`. It holds no geometry, so no geometry input takes it."""
    material = bpy.data.materials.new(record["group"])
    material.diffuse_color, material.metallic, material.roughness = color, 0.0, roughness
    principled = next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    principled.inputs["Base Color"].default_value = color
    principled.inputs["Metallic"].default_value = 0.0
    principled.inputs["Roughness"].default_value = roughness
    material[SHADER_GROUP_KEY] = canonical_json(record).decode("utf8")
    writer = GltfWriter(socket)
    writer.material(material, f"output '{socket}'")
    glb = writer.glb()
    sidecar = {"schema": SIDECAR_SCHEMA, "socket": socket, "frame": "gltf", "glb": {"sha256": sha256(glb), "byteLength": len(glb)},
               "mesh": None, "instances": None, "pointCloud": None, "curves": None}
    return glb, canonical_json(sidecar) + b"\n", {"mesh": None, "instances": None, "pointCloud": None, "curves": None}


# ---------------------------------------------------------------------------------------------------------------
# Reading


def parse_glb(data: bytes, label: str):
    if len(data) < 12 or data[:4] != b"glTF":
        raise InterchangeError(f"{label}: not a GLB")
    magic, version, length = struct.unpack_from("<III", data, 0)
    if version != 2 or length != len(data):
        raise InterchangeError(f"{label}: GLB version {version} or length {length} does not match its {len(data)} bytes")
    offset, document, binary = 12, None, b""
    while offset < len(data):
        chunk_length, chunk_type = struct.unpack_from("<II", data, offset)
        chunk = data[offset + 8: offset + 8 + chunk_length]
        if chunk_type == 0x4E4F534A and document is None:
            document = json.loads(chunk.decode("utf8"))
        elif chunk_type == 0x004E4942 and not binary:
            binary = chunk
        offset += 8 + chunk_length
    if document is None:
        raise InterchangeError(f"{label}: GLB has no JSON chunk")
    for extension in document.get("extensionsRequired", []):
        if extension not in READ_EXTENSIONS:
            raise InterchangeError(f"{label}: GLB requires the unsupported extension {extension}")
    buffers = []
    for index, buffer in enumerate(document.get("buffers", [])):
        uri = buffer.get("uri")
        if uri is None:
            buffers.append(binary)
        elif uri.startswith("data:") and ";base64," in uri:
            buffers.append(base64.b64decode(uri.split(";base64,", 1)[1]))
        else:
            raise InterchangeError(f"{label}: buffer {index} names an external file, which is an undeclared input")
    return document, buffers


class GltfReader:
    def __init__(self, data: bytes, label: str):
        self.label = label
        self.document, self.buffers = parse_glb(data, label)
        self.cache = {}

    def view_bytes(self, index):
        view = self.document["bufferViews"][index]
        buffer = self.buffers[view["buffer"]]
        start = view.get("byteOffset", 0)
        return buffer[start: start + view["byteLength"]], view.get("byteStride")

    def accessor(self, index) -> np.ndarray:
        if index in self.cache:
            return self.cache[index]
        accessor = self.document["accessors"][index]
        if "sparse" in accessor:
            raise InterchangeError(f"{self.label}: accessor {index} is sparse, which is not supported")
        width = COMPONENTS[accessor["type"]]
        dtype = np.dtype(COMPONENT_DTYPES[accessor["componentType"]])
        count = accessor["count"]
        if "bufferView" not in accessor:
            values = np.zeros((count, width), dtype=np.float32)
        else:
            data, stride = self.view_bytes(accessor["bufferView"])
            offset = accessor.get("byteOffset", 0)
            element = dtype.itemsize * width
            stride = stride or element
            raw = np.frombuffer(bytes(data), dtype=np.uint8)
            rows = np.lib.stride_tricks.as_strided(raw[offset:], shape=(count, element), strides=(stride, 1)) if count else np.zeros((0, element), np.uint8)
            values = np.ascontiguousarray(rows).view(dtype).reshape(count, width)
            if accessor.get("normalized"):
                values = np.maximum(values.astype(np.float32) / NORMALIZED_SCALE[accessor["componentType"]], -1.0)
        self.cache[index] = values
        return values

    def node_matrix(self, node) -> Matrix:
        if "matrix" in node:
            m = node["matrix"]
            return Matrix([[m[c * 4 + r] for c in range(4)] for r in range(4)])
        t = node.get("translation", [0, 0, 0])
        r = node.get("rotation", [0, 0, 0, 1])
        s = node.get("scale", [1, 1, 1])
        return Matrix.LocRotScale(Vector(t), Quaternion((r[3], r[0], r[1], r[2])), Vector(s))

    def instances(self, node):
        extension = node.get("extensions", {}).get("EXT_mesh_gpu_instancing")
        if extension is None:
            return [Matrix.Identity(4)]
        attributes = extension["attributes"]
        count = None
        columns = {}
        for name in ("TRANSLATION", "ROTATION", "SCALE"):
            if name in attributes:
                columns[name] = self.accessor(attributes[name]).astype(np.float64)
                count = columns[name].shape[0]
        matrices = []
        for i in range(count or 0):
            t = columns["TRANSLATION"][i] if "TRANSLATION" in columns else (0, 0, 0)
            r = columns["ROTATION"][i] if "ROTATION" in columns else (0, 0, 0, 1)
            s = columns["SCALE"][i] if "SCALE" in columns else (1, 1, 1)
            matrices.append(Matrix.LocRotScale(Vector(t), Quaternion((r[3], r[0], r[1], r[2])), Vector(s)))
        return matrices

    def mesh_placements(self):
        """(mesh index, world matrix) for every mesh in the default scene, instances realized, in node order."""
        document = self.document
        scenes = document.get("scenes", [])
        roots = scenes[document.get("scene", 0)].get("nodes", []) if scenes else []
        placements = []

        def visit(index, parent):
            node = document["nodes"][index]
            world = parent @ self.node_matrix(node)
            if "mesh" in node:
                for instance in self.instances(node):
                    placements.append((node["mesh"], world @ instance))
            for child in node.get("children", []):
                visit(child, world)

        for root in roots:
            visit(root, Matrix.Identity(4))
        return placements


def read_maps(material, principled, entry: dict, texture):
    """Wire a glTF material's baked maps as `material_maps` finds them again. A map read through a second UV set
    (texCoord 1 and up), and a roughness map scaled by its factors, are left out, as every map was before they travelled."""
    nodes, links = material.node_tree.nodes, material.node_tree.links
    first_uv = lambda info: info is not None and info.get("texCoord", 0) == 0
    separated = {}

    def channel(info, name):
        if info["index"] not in separated:
            node = nodes.new("ShaderNodeSeparateColor")
            links.new(texture(info, True).outputs["Color"], node.inputs["Color"])
            separated[info["index"]] = node
        return separated[info["index"]].outputs[name]

    pbr = entry.get("pbrMetallicRoughness", {})
    packed = pbr.get("metallicRoughnessTexture")
    if first_uv(packed) and pbr.get("roughnessFactor", 1) == 1 and pbr.get("metallicFactor", 1) in (0, 1):
        links.new(channel(packed, "Green"), principled.inputs["Roughness"])
        if principled.inputs["Metallic"].default_value != 0:
            links.new(channel(packed, "Blue"), principled.inputs["Metallic"])
    if first_uv(entry.get("occlusionTexture")):
        group = bpy.data.node_groups.get("glTF Material Output")
        if group is None:
            group = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
            group.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
        node = nodes.new("ShaderNodeGroup")
        node.node_tree = group
        links.new(channel(entry["occlusionTexture"], "Red"), node.inputs["Occlusion"])
    if first_uv(entry.get("normalTexture")):
        normal = nodes.new("ShaderNodeNormalMap")
        space = (entry.get("extras") or {}).get(NORMAL_SPACE_KEY)
        if space == "object":
            # The map holds glTF's (x, y, z); Blender's object frame is (x, -z, y).
            material[NORMAL_SPACE_KEY] = space
            normal.space = "OBJECT"
            flip = nodes.new("ShaderNodeMath")
            flip.operation = "SUBTRACT"
            flip.inputs[0].default_value = 1.0
            links.new(channel(entry["normalTexture"], "Blue"), flip.inputs[1])
            combine = nodes.new("ShaderNodeCombineColor")
            links.new(channel(entry["normalTexture"], "Red"), combine.inputs["Red"])
            links.new(flip.outputs[0], combine.inputs["Green"])
            links.new(channel(entry["normalTexture"], "Green"), combine.inputs["Blue"])
            links.new(combine.outputs["Color"], normal.inputs["Color"])
        else:
            links.new(texture(entry["normalTexture"], True).outputs["Color"], normal.inputs["Color"])
        links.new(normal.outputs["Normal"], principled.inputs["Normal"])


def material_look(reader: GltfReader, index: int) -> str:
    """What a glTF material looks like, its name included: the hash of its entry, with every texture by its image's
    bytes, so that two files' entries compare."""
    def resolved(value):
        if isinstance(value, list):
            return [resolved(item) for item in value]
        if not isinstance(value, dict):
            return value
        return {key: image_of(item) if key.endswith("Texture") else resolved(item) for key, item in value.items()}

    def image_of(info):
        source = reader.document["textures"][info["index"]]["source"]
        image = reader.document["images"][source]
        content = sha256(bytes(reader.view_bytes(image["bufferView"])[0])) if "bufferView" in image else None
        return {**info, "index": source if content is None else content}

    return sha256(canonical_json(resolved(reader.document["materials"][index])))


def known_material(entry: dict, look: str):
    """A material of this Blender with that look: one read before in this run, from this input or another, or one that
    the library built. Without this, Blender would name the second one `.001` and a joined mesh would carry both."""
    for material in bpy.data.materials:
        if material.get(LOOK_KEY) == look:
            return material
    built = bpy.data.materials.get(entry.get("name") or "")
    if built is None or LOOK_KEY in built:
        return None
    writer = GltfWriter("")
    try:
        writer.material(built, "")
    except InterchangeError:
        return None  # its nodes cannot travel, so no file holds it
    return built if writer.document["materials"][0] == entry else None


def build_material(reader: GltfReader, index: int, images: dict, workdir: str):
    entry = reader.document["materials"][index]
    look = material_look(reader, index)
    known = known_material(entry, look)
    if known is not None:
        return known
    material = bpy.data.materials.new(entry.get("name") or f"material.{index}")
    material[LOOK_KEY] = look
    material.use_nodes = True
    principled = next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    pbr = entry.get("pbrMetallicRoughness", {})
    base = pbr.get("baseColorFactor", [1, 1, 1, 1])
    principled.inputs["Base Color"].default_value = base
    principled.inputs["Alpha"].default_value = base[3]
    principled.inputs["Metallic"].default_value = pbr.get("metallicFactor", 1.0)
    principled.inputs["Roughness"].default_value = pbr.get("roughnessFactor", 1.0)
    material.diffuse_color = base
    material.metallic = pbr.get("metallicFactor", 1.0)
    material.roughness = pbr.get("roughnessFactor", 1.0)
    emissive = entry.get("emissiveFactor")
    if emissive and any(emissive):
        principled.inputs["Emission Color"].default_value = (*emissive, 1.0)
        principled.inputs["Emission Strength"].default_value = 1.0

    def texture(info, data: bool):
        """An image texture node for a glTF texture reference; `data` for a map that is not a colour."""
        source = reader.document["textures"][info["index"]]["source"]
        if source not in images:
            image_entry = reader.document["images"][source]
            if "bufferView" not in image_entry:
                raise InterchangeError(f"{reader.label}: image {source} is not embedded, so its bytes are undeclared")
            content, _ = reader.view_bytes(image_entry["bufferView"])
            suffix = ".png" if image_entry.get("mimeType") == "image/png" else ".jpg"
            path = os.path.join(workdir, f"image-{len(images)}{suffix}")
            with open(path, "wb") as handle:
                handle.write(bytes(content))
            image = bpy.data.images.load(path)
            image.pack()
            image.name = image_entry.get("name") or f"image.{source}"
            image.colorspace_settings.is_data = data
            images[source] = image
        node = material.node_tree.nodes.new("ShaderNodeTexImage")
        node.image = images[source]
        return node

    if pbr.get("baseColorTexture") is not None:
        colour = texture(pbr["baseColorTexture"], False)
        material.node_tree.links.new(colour.outputs["Color"], principled.inputs["Base Color"])
        if entry.get("alphaMode") == "MASK":
            material.node_tree.links.new(colour.outputs["Alpha"], principled.inputs["Alpha"])
    read_maps(material, principled, entry, texture)
    record = ((entry.get("extras") or {}).get(EXTRAS_KEY) or {}).get(SHADER_GROUP_KEY)
    if record is not None:
        material[SHADER_GROUP_KEY] = canonical_json(record).decode("utf8")
    return material


def read_material(glb_path: str, socket: str):
    """The Blender material of a material output (`write_material`): its plain look and the shader group's record."""
    with open(glb_path, "rb") as handle:
        reader = GltfReader(handle.read(), f"input '{socket}'")
    if len(reader.document.get("materials", [])) != 1:
        raise InterchangeError(f"{reader.label}: a material input holds one material")
    return build_material(reader, 0, {}, "")


def weld(positions: np.ndarray):
    """Points for the rows of `positions` that share a position, to the exact float32 bits. Returns each point's first
    row, points in the order they are first used, and each row's point."""
    bits = np.ascontiguousarray(positions, dtype=np.float32).view(np.uint32).reshape(-1, 3)
    order = np.lexsort(bits.T)  # stable, so the first row of a group is its lowest
    ranked = bits[order]
    begins = np.ones(len(order), dtype=np.bool_)
    begins[1:] = (ranked[1:] != ranked[:-1]).any(axis=1)
    first = order[begins]
    by_use = np.argsort(first)
    number = np.empty(len(first), dtype=np.int64)
    number[by_use] = np.arange(len(first))
    point = np.empty(len(order), dtype=np.int64)
    point[order] = number[np.cumsum(begins) - 1]
    return first[by_use], point


def read_glb_mesh(data: bytes, name: str, label: str, workdir: str):
    """One Blender mesh from every mesh of a GLB (in the Blender frame), or None for a GLB without triangles."""
    reader = GltfReader(data, label)
    document = reader.document
    positions, normals, corner_point = [], [], []
    uv_layers, attributes = {}, {}
    tri_material, materials, material_slot = [], [], {}
    images = {}
    has_normals = True
    point_base = 0
    corner_base = 0

    for mesh_index, world in reader.mesh_placements():
        mesh = document["meshes"][mesh_index]
        extras = mesh.get("extras", {}).get(EXTRAS_KEY, {})
        described = {entry["semantic"]: entry for entry in extras.get("attributes", [])}
        uv_names = extras.get("uvMaps", [])
        normal_matrix = world.to_3x3().inverted_safe().transposed()
        # Primitives usually share one vertex set, a primitive per material: each set is read and welded once.
        used = [primitive["attributes"]["POSITION"] for primitive in mesh["primitives"] if "POSITION" in primitive["attributes"]]
        sets = {accessor: reader.accessor(accessor).astype(np.float32) for accessor in used}
        rows = np.concatenate(list(sets.values())) if sets else np.zeros((0, 3), np.float32)
        first_rows, row_point = weld(rows)
        starts = dict(zip(sets, np.cumsum([0] + [len(values) for values in sets.values()]).tolist()))
        for primitive in mesh["primitives"]:
            mode = primitive.get("mode", 4)
            if mode != 4:
                raise InterchangeError(f"{label}: mesh {mesh_index} has a primitive of mode {mode}; only triangles are supported")
            if "POSITION" not in primitive["attributes"]:
                continue
            accessor = primitive["attributes"]["POSITION"]
            count = len(sets[accessor])
            indices = reader.accessor(primitive["indices"]).reshape(-1).astype(np.int64) if "indices" in primitive else np.arange(count)
            indices = indices[: indices.size - indices.size % 3].reshape(-1, 3)
            vertex_point = row_point[starts[accessor]: starts[accessor] + count]
            welded = vertex_point[indices] if indices.size else np.zeros((0, 3), dtype=np.int64)
            # A triangle whose corners weld together has no area; Blender would drop it, so drop it here.
            keep = (welded[:, 0] != welded[:, 1]) & (welded[:, 1] != welded[:, 2]) & (welded[:, 0] != welded[:, 2])
            indices = indices[keep]
            corners = indices.reshape(-1)
            corner_point.append(vertex_point[corners] + point_base)

            if "NORMAL" in primitive["attributes"]:
                n = reader.accessor(primitive["attributes"]["NORMAL"]).astype(np.float64)[corners] @ np.array(normal_matrix).T
                length = np.linalg.norm(n, axis=1, keepdims=True)
                n = np.where(length > 0, n / np.where(length > 0, length, 1.0), n)
                normals.append(from_gltf(n.astype(np.float32)))
            else:
                has_normals = False

            for semantic in sorted(primitive["attributes"]):
                values = reader.accessor(primitive["attributes"][semantic])
                if semantic.startswith("TEXCOORD_"):
                    index = int(semantic.split("_")[1])
                    uv_name = uv_names[index] if index < len(uv_names) else ("UVMap" if index == 0 else f"UVMap.{index:03d}")
                    uv = values.astype(np.float32)[corners].copy()
                    uv[:, 1] = 1.0 - uv[:, 1]
                    uv_layers.setdefault(uv_name, []).append((corner_base, uv))
                elif semantic.startswith("_") or semantic.startswith("COLOR_"):
                    entry = described.get(semantic)
                    if entry is None:
                        width = values.shape[1]
                        guessed = {1: "FLOAT", 2: "FLOAT2", 3: "FLOAT_VECTOR", 4: "FLOAT_COLOR"}[width]
                        attr_name = semantic[1:] if semantic.startswith("_") else ("Color" if semantic == "COLOR_0" else semantic)
                        entry = {"name": attr_name, "domain": "CORNER" if semantic.startswith("COLOR_") else "POINT", "type": guessed}
                    if entry["type"] not in ATTRIBUTE_TYPES:
                        raise InterchangeError(f"{label}: attribute '{entry['name']}' has unsupported type {entry['type']}")
                    known = attributes.setdefault(entry["name"], {"domain": entry["domain"], "type": entry["type"], "parts": []})
                    if (known["domain"], known["type"]) != (entry["domain"], entry["type"]):
                        raise InterchangeError(f"{label}: attribute '{entry['name']}' is {known['domain']}/{known['type']} in one mesh and {entry['domain']}/{entry['type']} in another")
                    if semantic.startswith("COLOR_") and values.shape[1] == 3:
                        values = np.concatenate([values.astype(np.float32), np.ones((values.shape[0], 1), np.float32)], axis=1)
                    width = ATTRIBUTE_TYPES[entry["type"]][1]
                    if entry["type"] in WIDE_INTEGERS and values.dtype == np.uint16 and values.shape[1] == 2 * width:
                        # A 32-bit integer as two UNSIGNED_SHORTs, low then high (GltfWriter.custom).
                        halves = values.astype(np.uint32).reshape(values.shape[0], width, 2)
                        values = halves[:, :, 0] | (halves[:, :, 1] << 16)
                    if values.shape[1] != width:
                        raise InterchangeError(f"{label}: attribute '{entry['name']}' has {values.shape[1]} components, {entry['type']} needs {width}")
                    if entry["type"] in WIDE_INTEGERS:
                        exact = values.view(np.int32) if values.dtype == np.uint32 else np.rint(values).astype(np.int32)
                    else:
                        exact = values.astype(np.float32)
                    known["parts"].append((corner_base, exact[corners]))

            slot_key = primitive.get("material")
            if slot_key is not None and slot_key not in material_slot:
                material_slot[slot_key] = len(materials)
                materials.append(build_material(reader, slot_key, images, workdir))
            tri_material.append(np.full(indices.shape[0], material_slot.get(slot_key, 0) if slot_key is not None else -1, dtype=np.int32))
            corner_base += corners.size

        if first_rows.size:
            local = rows[first_rows].astype(np.float64)
            homogeneous = np.concatenate([local, np.ones((local.shape[0], 1))], axis=1)
            matrix = np.array(world, dtype=np.float64)
            positions.append(from_gltf((homogeneous @ matrix.T)[:, :3].astype(np.float32)))
            point_base += local.shape[0]

    if corner_base == 0:
        return None
    position = np.concatenate(positions).astype(np.float32)
    corner_vert = np.concatenate(corner_point).astype(np.int32)
    faces = corner_vert.size // 3
    mesh = bpy.data.meshes.new(name)
    mesh.vertices.add(position.shape[0])
    mesh.vertices.foreach_set("co", position.reshape(-1))
    mesh.loops.add(corner_vert.size)
    mesh.loops.foreach_set("vertex_index", corner_vert)
    mesh.polygons.add(faces)
    mesh.polygons.foreach_set("loop_start", np.arange(0, corner_vert.size, 3, dtype=np.int32))
    mesh.update(calc_edges=True)

    for material in materials:
        mesh.materials.append(material)
    if materials:
        slots = np.concatenate(tri_material)
        slots[slots < 0] = 0
        write_attribute(mesh.attributes, "material_index", "INT", "FACE", slots, label)

    def gather(parts, width, dtype=np.float32):
        # Corners of meshes without this attribute keep zero.
        full = np.zeros((corner_vert.size, width), dtype=dtype)
        for start, values in parts:
            full[start: start + values.shape[0]] = values
        return full

    for uv_name, parts in uv_layers.items():
        layer = mesh.uv_layers.new(name=uv_name)
        layer.data.foreach_set("uv", gather(parts, 2).reshape(-1))
    used, first_corner = np.unique(corner_vert, return_index=True)
    for attr_name, entry in sorted(attributes.items()):
        width = ATTRIBUTE_TYPES[entry["type"]][1]
        per_corner = gather(entry["parts"], width, np.int32 if entry["type"] in WIDE_INTEGERS else np.float32)
        if entry["domain"] == "POINT":
            values = np.zeros((position.shape[0], width), dtype=per_corner.dtype)
            values[used] = per_corner[first_corner]  # every corner of a point carries its value; take the first
        elif entry["domain"] == "FACE":
            values = per_corner[0::3]
        else:
            values = per_corner
        if ATTRIBUTE_TYPES[entry["type"]][2] is np.int32:
            values = np.rint(values).astype(np.int32)
        elif entry["type"] == "BOOLEAN":
            values = values > 0.5
        write_attribute(mesh.attributes, attr_name, entry["type"], entry["domain"], values, label)
    if "sharp_face" not in attributes and has_normals and normals:
        # A GLB from elsewhere: triangles whose three corner normals agree are flat-shaded (sharp faces), the rest
        # smooth, so Blender derives the normals itself and no custom-normal data leaks into the next group's
        # attributes. This module's GLBs carry sharp_face as an attribute instead.
        corner_normals = np.concatenate(normals).astype(np.float64).reshape(faces, 3, 3)
        flat = (np.einsum("fj,fj->f", corner_normals[:, 0], corner_normals[:, 1]) > 1.0 - 1e-6) & (
            np.einsum("fj,fj->f", corner_normals[:, 0], corner_normals[:, 2]) > 1.0 - 1e-6)
        if flat.any():
            write_attribute(mesh.attributes, "sharp_face", "BOOLEAN", "FACE", flat, label)
    return mesh


def entries_to_attributes(attributes, entries, domain, count, label, convert=()):
    for entry in entries:
        width = ATTRIBUTE_TYPES[entry["type"]][1]
        values = np.array(entry["data"], dtype=ATTRIBUTE_TYPES[entry["type"]][2]).reshape(count, width) if count else np.zeros((0, width))
        if entry["name"] in convert:
            values = from_gltf(values.astype(np.float32))
        write_attribute(attributes, entry["name"], entry["type"], domain, values, label)


def read_point_cloud(data, name, label):
    if data is None:
        return None
    cloud = bpy.data.pointclouds.new(name)
    cloud.resize(data["count"])
    positions = from_gltf(np.array(data["positions"], dtype=np.float32).reshape(-1, 3))
    write_attribute(cloud.attributes, "position", "FLOAT_VECTOR", "POINT", positions, label)
    entries_to_attributes(cloud.attributes, data["attributes"], "POINT", data["count"], label)
    return cloud


def read_curves(data, name, label):
    if data is None:
        return None
    knots = next((entry["data"] for entry in data["curveAttributes"] if entry["name"] == "knots_mode"), [0] * data["count"])
    check_knots(knots, [CURVE_TYPES.index(value) for value in data["types"]], label)
    curves = bpy.data.hair_curves.new(name)
    offsets = data["offsets"]
    curves.add_curves([offsets[i + 1] - offsets[i] for i in range(data["count"])])
    for type_name in CURVE_TYPES:
        indices = [i for i, value in enumerate(data["types"]) if value == type_name]
        if indices:
            curves.set_types(type=type_name, indices=indices)
    positions = from_gltf(np.array(data["positions"], dtype=np.float32).reshape(-1, 3))
    write_attribute(curves.attributes, "position", "FLOAT_VECTOR", "POINT", positions, label)
    write_attribute(curves.attributes, "cyclic", "BOOLEAN", "CURVE", np.array(data["cyclic"], dtype=np.bool_), label)
    write_attribute(curves.attributes, "resolution", "INT", "CURVE", np.array(data["resolution"], dtype=np.int32), label)
    entries_to_attributes(curves.attributes, data["pointAttributes"], "POINT", data["pointCount"], label, convert={"handle_left", "handle_right"})
    entries_to_attributes(curves.attributes, data["curveAttributes"], "CURVE", data["count"], label)
    return curves


def read_geometry(glb_path: str, sidecar_path, socket: str, collection):
    """Objects in `collection` holding one input geometry: its mesh, point cloud and curves."""
    label = f"input '{socket}'"
    with open(glb_path, "rb") as handle:
        glb = handle.read()
    sidecar = None
    if sidecar_path is not None:
        with open(sidecar_path, "rb") as handle:
            sidecar = json.loads(handle.read().decode("utf8"))
        if sidecar.get("schema") not in READ_SIDECAR_SCHEMAS:
            raise InterchangeError(f"{label}: the sidecar is not {' or '.join(READ_SIDECAR_SCHEMAS)}")
        if sidecar["glb"]["sha256"] != sha256(glb) or sidecar["glb"]["byteLength"] != len(glb):
            raise InterchangeError(f"{label}: the sidecar belongs to another GLB (its SHA-256 differs)")
    objects = []
    with tempfile.TemporaryDirectory(prefix="gn-images-", dir=os.getcwd()) as workdir:
        mesh = read_glb_mesh(glb, f"{socket}.mesh", label, workdir)
    if mesh is not None:
        objects.append(bpy.data.objects.new(f"{socket}.mesh", mesh))
    if sidecar is not None:
        cloud = read_point_cloud(sidecar.get("pointCloud"), f"{socket}.points", label)
        if cloud is not None:
            objects.append(bpy.data.objects.new(f"{socket}.points", cloud))
        curves = read_curves(sidecar.get("curves"), f"{socket}.curves", label)
        if curves is not None:
            objects.append(bpy.data.objects.new(f"{socket}.curves", curves))
    for obj in objects:
        collection.objects.link(obj)
    return objects
