"""Measure every shipped glTF scene: triangles, pieces, materials, textures, extent.

usage: python3 -I analyze.py OUT.json ROOT[=consumer] ...
"""
import json, os, struct, sys
import numpy as np

CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}


def load(path):
    if path.endswith(".glb"):
        data = open(path, "rb").read()
        jl = struct.unpack_from("<I", data, 12)[0]
        doc = json.loads(data[20:20 + jl])
        rest = data[20 + jl:]
        bin_ = rest[8:8 + struct.unpack_from("<I", rest, 0)[0]] if rest else b""
        bufs = [bin_]
    else:
        doc = json.load(open(path))
        bufs = []
        for b in doc.get("buffers", []):
            uri = b.get("uri")
            if uri is None:
                bufs.append(None)
                continue
            p = os.path.normpath(os.path.join(os.path.dirname(path), uri))
            bufs.append(open(p, "rb").read() if os.path.exists(p) else None)
    return doc, bufs


def accessor(doc, bufs, i):
    a = doc["accessors"][i]
    if "bufferView" not in a:
        return None
    bv = doc["bufferViews"][a["bufferView"]]
    if "EXT_meshopt_compression" in bv.get("extensions", {}):
        return None
    buf = bufs[bv["buffer"]]
    if buf is None:
        return None
    dt = np.dtype(CT[a["componentType"]])
    n = NC[a["type"]]
    off = bv.get("byteOffset", 0) + a.get("byteOffset", 0)
    stride = bv.get("byteStride", 0) or dt.itemsize * n
    count = a["count"]
    raw = np.frombuffer(buf, dtype=np.uint8, count=stride * (count - 1) + dt.itemsize * n, offset=off)
    if stride == dt.itemsize * n:
        return np.frombuffer(raw.tobytes(), dtype=dt).reshape(count, n)
    out = np.empty((count, n), dtype=dt)
    for k in range(count):
        out[k] = np.frombuffer(raw[k * stride:k * stride + dt.itemsize * n].tobytes(), dtype=dt)
    return out


def components(pos, idx):
    # Weld by quantised position, then union-find over triangle edges.
    q = np.round(pos / 1e-4).astype(np.int64)
    _, weld = np.unique(q, axis=0, return_inverse=True)
    weld = weld.reshape(-1)
    tri = weld[idx.reshape(-1, 3)]
    parent = np.arange(weld.max() + 1)

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    for a, b, c in tri:
        ra, rb, rc = find(a), find(b), find(c)
        parent[rb] = ra
        parent[find(rc)] = ra
    roots = np.array([find(t[0]) for t in tri])
    _, counts = np.unique(roots, return_counts=True)
    return counts


def matmul_node(node):
    if "matrix" in node:
        return np.array(node["matrix"], dtype=float).reshape(4, 4).T
    t = node.get("translation", [0, 0, 0]); r = node.get("rotation", [0, 0, 0, 1]); s = node.get("scale", [1, 1, 1])
    x, y, z, w = r
    R = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                  [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                  [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
    M = np.eye(4); M[:3, :3] = R * np.array(s); M[:3, 3] = t
    return M


def analyze(path):
    doc, bufs = load(path)
    tris = 0; prims = 0; pieces = []; mins = []; maxs = []
    mats_used = set()
    scene = doc.get("scenes", [{}])[doc.get("scene", 0)] if doc.get("scenes") else {"nodes": list(range(len(doc.get("nodes", []))))}
    stack = [(n, np.eye(4)) for n in scene.get("nodes", [])]
    while stack:
        ni, P = stack.pop()
        node = doc["nodes"][ni]
        M = P @ matmul_node(node)
        if "mesh" in node:
            for pr in doc["meshes"][node["mesh"]]["primitives"]:
                if pr.get("mode", 4) != 4:
                    continue
                prims += 1
                mats_used.add(pr.get("material", -1))
                pa = doc["accessors"][pr["attributes"]["POSITION"]]
                if "indices" in pr:
                    n = doc["accessors"][pr["indices"]]["count"] // 3
                else:
                    n = pa["count"] // 3
                tris += n
                lo, hi = np.array(pa["min"]), np.array(pa["max"])
                corners = np.array([[a, b, c, 1] for a in (lo[0], hi[0]) for b in (lo[1], hi[1]) for c in (lo[2], hi[2])])
                w = (M @ corners.T).T[:, :3] if "skin" not in node else corners[:, :3]
                mins.append(w.min(0)); maxs.append(w.max(0))
                try:
                    pos = accessor(doc, bufs, pr["attributes"]["POSITION"])
                    idx = accessor(doc, bufs, pr["indices"]) if "indices" in pr else np.arange(pa["count"])
                    if pos is not None and idx is not None and n <= 60000:
                        pieces.extend(components(pos.astype(float), idx.astype(np.int64)).tolist())
                except Exception as e:  # noqa
                    pass
        for c in node.get("children", []):
            stack.append((c, M))
    mats = doc.get("materials", [])
    textured = 0; colours = set()
    for i in mats_used:
        if i < 0 or i >= len(mats):
            continue
        m = mats[i]
        pbr = m.get("pbrMetallicRoughness", {})
        if "baseColorTexture" in pbr or "KHR_materials_pbrSpecularGlossiness" in m.get("extensions", {}):
            textured += 1
        else:
            colours.add(tuple(round(c, 2) for c in pbr.get("baseColorFactor", [1, 1, 1, 1])))
    imgs = doc.get("images", [])
    ext = (np.max(maxs, 0) - np.min(mins, 0)).round(2).tolist() if mins else None
    pieces.sort(reverse=True)
    return {
        "tris": tris, "prims": prims, "materials": len([i for i in mats_used if i >= 0]),
        "textured": textured, "flat_colours": len(colours), "images": len(imgs),
        "pieces": len(pieces), "pieces12": sum(1 for p in pieces if p == 12),
        "largest_piece_share": round(pieces[0] / max(1, sum(pieces)), 2) if pieces else None,
        "skins": len(doc.get("skins", [])), "animations": len(doc.get("animations", [])),
        "extent": ext, "nodes": len(doc.get("nodes", [])),
    }


def main():
    out = sys.argv[1]
    rows = []
    for spec in sys.argv[2:]:
        root, consumer = spec.split("=")
        for dirpath, _, files in os.walk(root):
            for f in files:
                if f.endswith((".gltf", ".glb")):
                    p = os.path.join(dirpath, f)
                    try:
                        r = analyze(p)
                    except Exception as e:
                        r = {"error": str(e)}
                    r["path"] = os.path.relpath(p, root); r["consumer"] = consumer
                    rows.append(r)
    json.dump(rows, open(out, "w"), indent=1)
    print(len(rows), "scenes")


main()
