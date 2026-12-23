"""Levels of Detail: ``weld`` and ``decimate`` of nature_lod.py (``natureLod``), the kits' own coarser levels. They keep the
UVs, so every level shares one set of baked maps."""
import bpy

LEVELS = ("Level 1", "Level 2", "Level 3")


def reduced(module, shared, obj, ratio, least):
    """``obj`` at ``ratio`` of its triangles. One collapse over all parts takes small closed ones down to two triangles,
    a flat shard that no longer counts in the outline; ``least`` keeps every one of them solid at the largest's expense."""
    if not least:
        module["weld"](obj)
        module["decimate"](obj, ratio)
        return obj
    triangle_count = shared["triangle_count"]
    budget = int(triangle_count(obj) * ratio)
    body, *parts = shared["loose_parts"](obj)
    for part in parts:
        count = triangle_count(part)
        module["decimate"](part, min(1, (max(least, round(count * ratio)) + 0.5) / count))
    left = budget - sum(triangle_count(part) for part in parts)
    if left < 16:
        raise ValueError(f"Levels of Detail: {len(parts)} loose parts at {least} triangles leave the largest {left} of {budget}; lower Part Triangles")
    module["decimate"](body, min(1, left / triangle_count(body)))
    return shared["joined"](body, parts)


def run(inputs, values, meshes):
    module, shared, lod0 = inputs.load_source("natureLod"), inputs.load_source("looseParts"), meshes["Mesh"]
    made = {}
    for name in LEVELS:
        level = lod0.copy()
        level.data = lod0.data.copy()
        bpy.context.scene.collection.objects.link(level)
        made[name] = reduced(module, shared, level, values[name], values["Part Triangles"])
    return made, {"triangles": {name: shared["triangle_count"](obj) for name, obj in {"Mesh": lod0, **made}.items()}}
