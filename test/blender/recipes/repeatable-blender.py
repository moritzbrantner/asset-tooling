"""Prints what Blender and numpy run with, after a recipe has loaded factory settings and made its own scene."""
import json
import os

import bpy
from numpy._core._multiarray_umath import __cpu_dispatch__, __cpu_features__
from numpy.lib.introspect import opt_func_info

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.data.scenes.new("own")
# numpy goes by its dispatch targets (AVX512_SKX), and those can be switched off. What a processor has besides (AVX512BW)
# stays listed as a feature, but no code is chosen by it (#1414).
targets = {name for name in __cpu_dispatch__ if __cpu_features__[name]}
chosen = {name for kinds in opt_func_info().values() for kind in kinds.values() for name in kind["current"].split()}
print("REPEATABLE " + json.dumps({
    "chosen": bool(chosen),
    "threads": scene.render.threads,
    "avx512": sorted(name for name in targets | chosen if "AVX512" in name),
    "blas": os.environ.get("OPENBLAS_CORETYPE"),
}))
