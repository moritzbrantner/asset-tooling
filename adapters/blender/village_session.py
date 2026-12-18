"""Load the adjacent Village add-on for this Blender session only."""

import sys
from pathlib import Path

import bpy

if not hasattr(bpy.types.Scene, "village_handles"):
    sys.path.insert(0, str(Path(__file__).with_name("village_resize.zip")))
    import village_resize

    village_resize.register()
