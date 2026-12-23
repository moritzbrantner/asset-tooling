"""The limestone kit's stone grade (adapters/blender/stone_grade.py) on one PNG, as its atlas step runs it.
Arguments after --: the module, the image, the result."""
import runpy
import sys

import bpy

module, source, result = sys.argv[sys.argv.index("--") + 1:]
image = bpy.data.images.load(source)
runpy.run_path(module)["grade_blender_image"](image)
with open(result, "wb") as file:
    file.write(image.packed_file.data)
