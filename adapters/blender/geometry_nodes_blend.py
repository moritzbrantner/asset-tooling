"""Write the reviewed Geometry Nodes library as a .blend to open and inspect (docs/geometry-nodes.md#the-library).

  blender --background --factory-startup --python geometry_nodes_blend.py -- --save <file.blend>

Builds the core's building blocks and every family module in adapters/blender/geometry_nodes/ (every .py there but
core.py), keeps them with a fake user and saves. `bun scripts/geometry-nodes.ts library --blend <file>` runs it. The
.blend is a view of the library, not part of any run's identity: the Python modules stay the library.
"""

import runpy
import sys
from pathlib import Path
from types import SimpleNamespace

import bpy

LIBRARY = Path(__file__).resolve().parent / "geometry_nodes"

arguments = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
if len(arguments) != 2 or arguments[0] != "--save":
    raise SystemExit("usage: geometry_nodes_blend.py -- --save <file.blend>")
core = SimpleNamespace(**runpy.run_path(str(LIBRARY / "core.py")))
trees = list(core.build_blocks().values())
for module in sorted(LIBRARY.glob("*.py")):
    if module.name != "core.py":
        trees.extend(made() if callable(made) else made for made in runpy.run_path(str(module))["build"](core).values())
for tree in trees:
    tree.use_fake_user = True
bpy.ops.wm.save_as_mainfile(filepath=arguments[1], compress=True)
