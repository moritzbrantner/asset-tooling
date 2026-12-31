"""Grade Stone: ``grade_blender_image`` of stone_grade.py (``stoneGrade``) on every base colour map, as the rock kits grade
their packed atlas."""
import hashlib


def run(inputs, values, meshes):
    """Maps with the same bytes are graded once and stay one image, so meshes on one atlas still share it. The grade
    softens colour over a share of the whole image, so it belongs after Pack Atlas: graded piece by piece, an atlas would
    differ at every seam."""
    grade, interchange = inputs.load_source("stoneGrade")["grade_blender_image"], inputs.load_source("interchange")
    graded, seen, made = {}, set(), inputs.load_source("atlasMeshes")["every_socket"](meshes)
    for socket, obj in made.items():
        if socket not in meshes:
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
            if material in seen:  # inputs with the same material share it, and it is graded already
                continue
            seen.add(material)
            maps = hashlib.sha256(node.image.packed_file.data).hexdigest()
            if maps not in graded:
                graded[maps] = grade(node.image)
            node.image = graded[maps]
    return made, {"maps": len(graded)}
