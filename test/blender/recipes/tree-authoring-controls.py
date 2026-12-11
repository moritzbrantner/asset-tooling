"""Exercise the saved artist controls on an evaluated Greyhaven tree."""

import json
from math import cos, sin
from pathlib import Path
import runpy

import bpy
import numpy as np
from mathutils import Vector


tree = bpy.context.view_layer.objects.active
modifier, = [item for item in tree.modifiers if item.type == "NODES"]
group = modifier.node_group
assert sum(node.type == "GROUP" for node in group.nodes) == 3
assert len([obj for obj in bpy.context.scene.objects if obj.type == "CURVE"]) == 2
sockets = {item.name: item.identifier for item in group.interface.items_tree
           if item.item_type == "SOCKET" and item.in_out == "INPUT"}
assert modifier.properties.inputs[sockets["Twig thickness"]]["value"] == 0.5


def set_controls(**values):
    for label, value in values.items():
        modifier.properties.inputs[sockets[label]]["value"] = value
    tree.update_tag()
    bpy.context.view_layer.update()


def sample():
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = tree.evaluated_get(depsgraph)
    mesh = evaluated.to_mesh(preserve_all_data_layers=True, depsgraph=depsgraph)
    try:
        positions = np.empty(3 * len(mesh.vertices), dtype=np.float32)
        mesh.vertices.foreach_get("co", positions)
        counts = {material.name: 0 for material in mesh.materials}
        for polygon in mesh.polygons:
            counts[mesh.materials[polygon.material_index].name] += 1
        return positions, counts, list(mesh.uv_layers.keys())
    finally:
        evaluated.to_mesh_clear()


positions, full, uv = sample()
bark, = [name for name in full if "bark" in name.lower()]
leaves, = [name for name in full if "leaves" in name.lower()]
assert np.all(np.isfinite(positions)) and "UVMap" in uv and full[bark] > 1000 and full[leaves] > 100

set_controls(**{"Foliage density": 0.55})
_, thinned, _ = sample()
assert thinned[bark] == full[bark] and 0 < thinned[leaves] < full[leaves]
set_controls(**{"Foliage density": 0.0})
wood, bare, _ = sample()
assert bare[bark] == full[bark] and bare.get(leaves, 0) == 0
set_controls(**{"Wood thickness": 1.25})
wider, _, _ = sample()
assert np.max(np.abs(wider - wood)) > .02
set_controls(**{"Smooth branches": False})
_, angular, _ = sample()
assert angular[bark] < bare[bark]

set_controls(**{"Foliage density": 1.0, "Wood thickness": 1.0, "Smooth branches": True, "Leaf droop": .3})
drooped, shaped, _ = sample()
assert shaped == full and np.max(np.abs(drooped - positions)) > .04
set_controls(**{"Spread variation": 0.4, "Droop variation": .4})
varied, shaped, _ = sample()
assert shaped == full and np.max(np.abs(varied - drooped)) > .04
set_controls(**{"Spread variation": 0.0, "Droop variation": 0.0})
assert np.array_equal(sample()[0], drooped)
set_controls(**{"Spread variation": 0.4, "Droop variation": .4})
assert np.array_equal(sample()[0], varied)

# Compare Blender's crown deformation with the closed-form height falloff on
# both materials. Point order and UVs should survive an edit of the modifier.
recipe = json.loads(bpy.data.texts["Greyhaven tree recipe.json"].as_string())
height = recipe["height"]
set_controls(**{"Crown shift X": 2.4, "Crown shift Y": -.8, "Crown width": .76, "Crown starts at": .24})
shaped_crown, shaped, shaped_uv = sample()
before = varied.reshape((-1, 3))
after = shaped_crown.reshape((-1, 3))
t = np.clip((before[:, 2] / height - .24) / .76, 0, 1)
blend = t * t * (3 - 2 * t)
np.testing.assert_allclose(after[:, :2], before[:, :2] + blend[:, None] * ([2.4, -.8] - .24 * before[:, :2]),
                           atol=3e-6, rtol=0)
np.testing.assert_array_equal(after[:, 2], before[:, 2])
np.testing.assert_array_equal(after[blend == 0], before[blend == 0])
assert shaped == full and shaped_uv == uv and np.max(np.abs(after - before)) > 1
set_controls(**{"Crown shift X": 0.0, "Crown shift Y": 0.0, "Crown width": 1.0})
assert np.array_equal(sample()[0], varied)

# Production sends fitted branch stations and direction samples through the
# same Blender graph. For this height and lean the middle tangent is analytic.
crown_source = Path(__file__).resolve().parents[3] / "adapters/blender/tree_author_crown.py"
shape_growth = runpy.run_path(str(crown_source))["shape_growth"]
stations = np.array([[0, 0, 0], [1, 0, 6], [1, 0, 10]], dtype=np.float64)
vertical = np.tile([0., 0., 1.], (3, 1))
scars = [{"at": stations[1], "dir": vertical[1], "parent": 0, "radius": .2}]
shape = {"startsAt": .2, "shiftX": 2., "shiftY": 0., "width": 1.2}
starts, ends, shoots, buds, marks = shape_growth(stations[:1].repeat(3, axis=0), stations, vertical, vertical, scars, shape, 10.)
np.testing.assert_array_equal(starts, np.zeros_like(stations))
np.testing.assert_allclose(ends, [[0, 0, 0], [2.1, 0, 6], [3.2, 0, 10]], atol=2e-6)
np.testing.assert_array_equal(shoots[0], vertical[0])
slope = 2.2 * 1.5 / 8
axis = np.array([slope, 0, 1.]) / np.hypot(slope, 1)
np.testing.assert_allclose(shoots[1], axis, atol=1e-5)
np.testing.assert_array_equal(buds, shoots)
np.testing.assert_array_equal(marks[0]["at"], ends[1])
np.testing.assert_array_equal(marks[0]["dir"], shoots[1])
assert marks[0]["parent"] == 0 and marks[0]["radius"] == .2

# Test the game handoff against a known rotation and scaling about the bud,
# independently of the Geometry Nodes graph's offset calculation.
foliage_source = crown_source.with_name("tree_author_foliage.py")
foliage = runpy.run_path(str(foliage_source))
origin, across, along = Vector((0, -.06, 1)), Vector((1, 0, 0)), Vector((0, 1, 0))
cards = [
    {"id": 13 * i, "frame": (origin, across, along),
     "corners": [origin, origin + across, origin + across + along], "node": i}
    for i in range(96)
]


def edit(shape):
    return foliage["evaluate_foliage"](cards, foliage["foliage_socket_values"](shape))


angle, scale = .42, 1.4
edited = edit({"spread": scale, "droop": angle})
bud = np.array([.5, 0, 1])
matrix = np.array([[1, 0, 0], [0, cos(angle), sin(angle)], [0, -sin(angle), cos(angle)]])
expected = bud + scale * (np.asarray(cards[0]["corners"]) - bud) @ matrix.T
np.testing.assert_allclose(edited[0]["corners"], expected, atol=2e-6, rtol=0)
for card in edited:
    base, right, forward = card["frame"]
    np.testing.assert_allclose(base + right * .5 + forward * .06, bud, atol=2e-6, rtol=0)

thin = edit({"density": .35, "spreadVariation": .4, "droopVariation": .3})
thick = edit({"density": .75, "spreadVariation": .4, "droopVariation": .3})
larger = {card["id"]: card for card in thick}
assert 0 < len(thin) < len(thick) < len(cards)
for card in thin:
    np.testing.assert_array_equal(card["corners"], larger[card["id"]]["corners"])
    assert card["node"] == larger[card["id"]]["node"]

print("TREE_CONTROLS " + json.dumps({"woodFaces": full[bark], "fullLeafCards": full[leaves],
                                    "thinnedLeafCards": thinned[leaves], "linearWoodFaces": angular[bark]}))
