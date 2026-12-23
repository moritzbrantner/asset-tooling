"""The oracle for the Boulder group (docs/oracle-parity.md): Infinigen's own boulder generators, run unchanged in their
pinned environment. They call Blender's A.N.T. Landscape add-on as an extension. Here that extension forwards to the
pinned sources, whose noise and mesh code is that of the published extension 0.2.0, so nothing is downloaded.

  <infinigen-env>/bin/python -I boulder_oracle.py <world-sources directory> <jobs.json> <output directory>

A job is {name, preset, seed, dimensions, resolution}; `preset` names a function of infinigen2.objects.boulder. Each job
writes <name>.npz with positions and triangles in Blender's axes."""
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

sources, jobs, output = Path(sys.argv[1]), json.loads(Path(sys.argv[2]).read_text()), Path(sys.argv[3])
ADDON = ("__init__.py", "add_mesh_ant_landscape.py", "ant_functions.py", "ant_noise.py", "eroder.py", "mesh_ant_displace.py", "stats.py", "utils.py")
MANIFEST = """schema_version = "1.0.0"
id = "antlandscape"
version = "0.2.0"
name = "A.N.T. Landscape"
tagline = "Pinned sources for the boulder oracle"
maintainer = "Jimmy Hazevoet and contributors"
type = "add-on"
blender_version_min = "4.2.0"
license = ["SPDX:GPL-2.0-or-later"]
"""
FORWARD = "from ant_landscape import add_mesh_ant_landscape, bl_info, register, unregister\n"

with tempfile.TemporaryDirectory() as directory:
    package, extension = Path(directory) / "ant_landscape", Path(directory) / "blender_org" / "antlandscape"
    package.mkdir()
    extension.mkdir(parents=True)
    for name in ADDON:
        shutil.copyfile(sources / name, package / name)
    (extension / "__init__.py").write_text(FORWARD)
    (extension / "blender_manifest.toml").write_text(MANIFEST)
    sys.path.insert(0, directory)
    os.environ["BLENDER_USER_EXTENSIONS"] = directory

    import bpy
    import numpy as np
    import procfunc as pf
    from infinigen2.objects import boulder

    if bpy.app.online_access:
        raise RuntimeError("the oracle runs offline")
    for job in jobs:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        result = getattr(boulder, job["preset"])(
            np.random.default_rng(job["seed"]), dimensions=pf.Vector(job["dimensions"]), mesh_resolution=job["resolution"])
        mesh = result.mesh.item().data
        mesh.calc_loop_triangles()
        positions = np.empty((len(mesh.vertices), 3), dtype=np.float32)
        triangles = np.empty((len(mesh.loop_triangles), 3), dtype=np.int32)
        mesh.vertices.foreach_get("co", positions.ravel())
        mesh.loop_triangles.foreach_get("vertices", triangles.ravel())
        np.savez(output / f"{job['name']}.npz", positions=positions, triangles=triangles)
