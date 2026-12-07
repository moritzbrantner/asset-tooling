"""Compare two builds of a wildlife GLB or bundle scene (#945): every older entry must stay byte-identical, only new
animations may be added. python3 compare.py <old.glb|old.gltf> <new.glb|new.gltf>

Prints, per animation, whether its sampled keyframe bytes (every channel's input and output accessor) are identical,
and whether everything outside the animations (nodes, skins, meshes, materials, textures, their buffer bytes) is."""
import json
import os
import struct
import sys


def load(path):
    data = open(path, "rb").read()
    if data[:4] == b"glTF":
        length = struct.unpack("<I", data[12:16])[0]
        gltf = json.loads(data[20:20 + length])
        rest = data[20 + length:]
        blob = rest[8:8 + struct.unpack("<I", rest[:4])[0]]
        return gltf, [blob]
    gltf = json.loads(data)
    return gltf, [open(os.path.join(os.path.dirname(path), b["uri"]), "rb").read() for b in gltf["buffers"]]


COMPONENTS = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}
SIZES = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}


def accessor_bytes(gltf, buffers, index):
    """The accessor's description and its own elements' bytes (several accessors may share one buffer view)."""
    accessor = gltf["accessors"][index]
    view = gltf["bufferViews"][accessor["bufferView"]]
    element = COMPONENTS[accessor["type"]] * SIZES[accessor["componentType"]]
    stride = view.get("byteStride", element)
    start = view.get("byteOffset", 0) + accessor.get("byteOffset", 0)
    data = buffers[view["buffer"]]
    elements = b"".join(data[start + i * stride:start + i * stride + element] for i in range(accessor["count"]))
    meta = {k: v for k, v in accessor.items() if k not in ("bufferView", "byteOffset")}
    return json.dumps(meta, sort_keys=True).encode() + elements


def animation(gltf, buffers, anim):
    parts = []
    for channel in anim["channels"]:
        sampler = anim["samplers"][channel["sampler"]]
        target = channel["target"]
        parts.append(json.dumps([gltf["nodes"][target["node"]]["name"], target["path"], sampler.get("interpolation")]).encode())
        parts += [accessor_bytes(gltf, buffers, sampler["input"]), accessor_bytes(gltf, buffers, sampler["output"])]
    return b"".join(parts)


def static(gltf, buffers):
    """Everything but the animations, with accessors resolved to their bytes, so a moved buffer offset does not count."""
    used = set()
    for mesh in gltf.get("meshes", []):
        for primitive in mesh["primitives"]:
            used |= set(primitive["attributes"].values()) | ({primitive["indices"]} if "indices" in primitive else set())
    for skin in gltf.get("skins", []):
        used.add(skin["inverseBindMatrices"])
    doc = {k: v for k, v in gltf.items() if k not in ("animations", "accessors", "bufferViews", "buffers")}
    return json.dumps(doc, sort_keys=True).encode() + b"".join(accessor_bytes(gltf, buffers, i) for i in sorted(used))


old, new = (load(p) for p in sys.argv[1:3])
old_anims = {a["name"]: animation(*old, a) for a in old[0]["animations"]}
new_anims = {a["name"]: animation(*new, a) for a in new[0]["animations"]}
same = static(*old) == static(*new)
print("static (nodes, skin, meshes, materials, textures):", "identical" if same else "DIFFERENT")
ok = same
for name in old_anims:
    equal = new_anims.get(name) == old_anims[name]
    ok &= equal
    print(f"  {name}: {'identical' if equal else 'DIFFERENT' if name in new_anims else 'MISSING'}")
added = [name for name in new_anims if name not in old_anims]
print("added:", added)
print("order:", [a["name"] for a in new[0]["animations"]])
print("OK" if ok else "FAIL")
sys.exit(0 if ok else 1)
