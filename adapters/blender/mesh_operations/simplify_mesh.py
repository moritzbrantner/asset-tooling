"""Simplify Mesh: ``simplify`` of high_to_low.py (``highToLow``), over the whole mesh or, with ``Part Triangles``, part by
part, so small loose parts survive a deep cut."""


def simplify_parts(module, shared, obj, budget, each):
    """Collapse every loose part but the largest to ``each`` triangles, and the largest to what is left of ``budget``. One
    collapse over all of them takes small stones down to a few faces first, since their edges are the shortest."""
    triangle_count = shared["triangle_count"]
    source = triangle_count(obj)
    body, *parts = shared["loose_parts"](obj)
    for part in parts:
        module["simplify"](part, max(16, each))
    left = budget - sum(triangle_count(part) for part in parts)
    if left < 16:
        raise ValueError(f"Simplify Mesh: {len(parts)} loose parts at {each} triangles leave the largest {left} of the budget of {budget}")
    module["simplify"](body, left)
    return shared["joined"](body, parts), {"triangles": triangle_count(body), "budget": budget, "source": source, "parts": len(parts) + 1}


def run(inputs, values, meshes):
    module = inputs.load_source("highToLow")
    obj, budget = meshes["Mesh"], values["Triangles"]
    if values["Part Triangles"]:
        obj, observed = simplify_parts(module, inputs.load_source("looseParts"), obj, budget, values["Part Triangles"])
    else:
        observed = module["simplify"](obj, budget)
    if observed["triangles"] > budget * (1 + module["SIMPLIFY_TOLERANCE"]):
        raise ValueError(f"Simplify Mesh: the mesh stops at {observed['triangles']} triangles, above the budget of {budget}; its separate parts cannot collapse further")
    return obj, observed
