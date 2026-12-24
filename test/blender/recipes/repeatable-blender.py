"""Prints what Blender and numpy run with, after a recipe has loaded factory settings and made its own scene."""
import json
import os

import bpy
from numpy._core._multiarray_umath import __cpu_features__

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.data.scenes.new("own")
print("REPEATABLE " + json.dumps({
    "threads": scene.render.threads,
    "avx512": sorted(name for name, on in __cpu_features__.items() if on and name.startswith("AVX512")),
    "blas": os.environ.get("OPENBLAS_CORETYPE"),
}))
