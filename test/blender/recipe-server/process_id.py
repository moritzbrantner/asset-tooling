"""A recipe whose bytes depend on the process that runs it (test/blender/recipe-server, #1067): its output is the
Blender process id. A warm run can never match a cold one, so the recipe server's check sends it back to cold Blender
and says why. No asset recipe does this; the fixture stands for one that would."""

import os


def generate(output_path, arguments, inputs):
    with open(output_path, "w", encoding="utf-8") as handle:
        handle.write(f"{os.getpid()} {arguments['n']}\n")
    return {"n": arguments["n"]}
