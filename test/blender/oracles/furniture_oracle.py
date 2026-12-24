"""The oracle for the furniture groups (docs/oracle-parity.md): Infinigen's own generators, run unchanged in their
pinned environment, as adapters/blender/infinigen_mesh.py runs them for the sources "Infinigen Table", "Infinigen
Chair", "Infinigen Bench" and "Infinigen Sofa".

  <infinigen-env>/bin/python -I furniture_oracle.py <jobs.json> <output directory>

A job is {name, source, seed, values}: `source` is "table", "chair", "bench" or "sofa", `values` the keyword arguments
the source passes on ({"dimensions": [1.6, 0.9, 0.75]} for a table of that length, depth and height). The source takes
the mesh as Blender's viewport has it, where Infinigen leaves its subdivision for the render: a job with `subdivided`
gets the rendered mesh instead, by showing that modifier of Infinigen's own in the viewport. Where `subdivided` is a
number, the modifier stops after that many of its steps: a sofa's five make millions of triangles. Each job writes
<name>.npz with the evaluated mesh in Blender's axes: positions, triangles, each triangle's material slot and, where the
mesh has a UV map, each triangle corner's UV. It prints one JSON object per name with the slots' material names and the
settings the generator drew for it: for every part's builder the plain numbers it was handed, as {builder: {setting:
value}}. They are read where the generator hands them on and change nothing.

A job with `draws` asks only what the generator draws: it is stopped where it hands its numbers to the first builder
noted here, builds nothing and writes no mesh. That is every number of a generator that draws before it builds, as
the sofa's does, at a hundredth of a second a seed, so that thousands of seeds can be compared."""
import inspect
import json
import sys
from pathlib import Path

jobs, output = json.loads(Path(sys.argv[1]).read_text()), Path(sys.argv[2])

import bpy
import numpy as np
import procfunc
from infinigen2.objects import chair, furniture_bases, sofa, storage, table

BEVEL = procfunc.ops.modifier.bevel

if bpy.app.online_access:
    raise RuntimeError("the oracle runs offline")

drawn = {}
RESET_EVERY = 50  # jobs that only draw share a scene: nothing but a material each is left in it


class OnlyDrawn(Exception):
    """Stops a generator at the builder it hands its numbers to, for a job that only asks what it draws."""


def plain(value):
    """A number, or a short row of numbers, as JSON has them; None for anything else."""
    if isinstance(value, (bool, int, float, np.integer, np.floating)):
        return value.item() if isinstance(value, np.generic) else value
    try:
        row = [plain(part) for part in value]
    except TypeError:
        return None
    return row if row and len(row) <= 4 and all(isinstance(part, (bool, int, float)) for part in row) else None


def noted(module, name):
    """Keep the plain numbers a generator hands to the builder of one part."""
    inner = getattr(module, name)
    names = list(inspect.signature(inner).parameters)

    def outer(*args, **kwargs):
        given = {**dict(zip(names, args)), **kwargs}
        drawn.setdefault(name, {}).update({key: plain(value) for key, value in given.items() if plain(value) is not None})
        if only_draws:
            raise OnlyDrawn()
        return inner(*args, **kwargs)

    setattr(module, name, outer)


for module, name in [
    (table, "table_top_rectangular"), (furniture_bases, "base_straight"), (furniture_bases, "base_pedestal"), (furniture_bases, "base_square"),
    (chair, "chair_dining_seat_slat_back"), (chair, "chair_dining_seat_solid_back"), (chair, "chair_base_wheeled"), (storage, "storage_legs_grid"),
    (sofa, "sofa"),
]:
    noted(module, name)


def noted_share(module, name, builder, setting):
    """A bench's grid of legs is handed its legs' thickness as nodes, 0.02 m plus a share of the base's shorter side,
    which is no plain number. Keep the share instead: the first number the generator draws."""
    inner, uniform = getattr(module, name), procfunc.random.uniform

    def outer(*args, **kwargs):
        def noting(*given, **named):
            made = uniform(*given, **named)
            drawn.setdefault(builder, {}).setdefault(setting, plain(made))
            return made

        procfunc.random.uniform = noting
        try:
            return inner(*args, **kwargs)
        finally:
            procfunc.random.uniform = uniform

    setattr(module, name, outer)


noted_share(chair, "_grid_base_rand", "storage_legs_grid", "diameter_share")

SOURCES = {"table": table.table_dining_rand, "chair": chair.chair_dining_rand, "bench": chair.chair_bench_rand, "sofa": sofa.sofa_rand}

report, only_draws = {}, False
for place, job in enumerate(jobs):
    only_draws = bool(job.get("draws"))
    if not only_draws or place % RESET_EVERY == 0:
        bpy.ops.wm.read_factory_settings(use_empty=True)
    drawn.clear()
    values = {key: tuple(value) if isinstance(value, list) else value for key, value in job.get("values", {}).items()}
    # A job with `unrounded` leaves out the bevels Infinigen rounds the seat and back of a chair or a bench with, to tell them from the rest.
    procfunc.ops.modifier.bevel = (lambda *args, **kwargs: None) if job.get("unrounded") else BEVEL
    try:
        result = SOURCES[job["source"]](np.random.default_rng(job["seed"]), **values)
    except OnlyDrawn:
        report[job["name"]] = {"materials": [], "drawn": json.loads(json.dumps(drawn))}
        continue
    for modifier in result.mesh.item().modifiers:
        if modifier.type == "SUBSURF" and job.get("subdivided", False):
            modifier.show_viewport = True
            if type(job["subdivided"]) is int:  # the first steps of Infinigen's own subdivision, where all of them are too many triangles to compare
                modifier.levels = job["subdivided"]
    # The scene holds intermediate objects: evaluate only what is returned, with its modifiers.
    made = result.mesh.item().evaluated_get(bpy.context.evaluated_depsgraph_get())
    mesh = made.to_mesh()
    mesh.transform(made.matrix_world)
    mesh.calc_loop_triangles()
    positions = np.empty((len(mesh.vertices), 3), dtype=np.float32)
    triangles = np.empty((len(mesh.loop_triangles), 3), dtype=np.int32)
    slots = np.empty(len(triangles), dtype=np.int32)
    mesh.vertices.foreach_get("co", positions.ravel())
    mesh.loop_triangles.foreach_get("vertices", triangles.ravel())
    mesh.loop_triangles.foreach_get("material_index", slots)
    parts = {"positions": positions, "triangles": triangles, "slots": slots}
    if mesh.uv_layers.active:
        corners = np.empty((len(triangles), 3), dtype=np.int32)
        mesh.loop_triangles.foreach_get("loops", corners.ravel())
        uv = np.empty((len(mesh.loops), 2), dtype=np.float32)
        mesh.uv_layers.active.data.foreach_get("uv", uv.ravel())
        parts["uv"] = uv[corners]
    np.savez(output / f"{job['name']}.npz", **parts)
    report[job["name"]] = {"materials": [slot.name if slot else None for slot in mesh.materials], "drawn": json.loads(json.dumps(drawn))}
    made.to_mesh_clear()

print(json.dumps(report))
