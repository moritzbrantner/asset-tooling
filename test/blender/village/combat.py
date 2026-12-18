"""Check the real authoring path and the saved scenes, without rendering."""

import json
import math
import sys
import tempfile
from pathlib import Path

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "adapters/blender"))
import arena_gallery as arena

for width in range(12, 33, 2):
    split = arena.combat(width, "split")
    cargo = arena.combat(width, "cargo")
    assert len(split["routes"]) == len(cargo["routes"]) + 2
    assert split["spawns"] == cargo["spawns"]
    for model in (split, cargo):
        placements = model["placements"]
        assert model == arena.combat(width, model["layout"])
        assert len({(p["module"], *p["at"]) for p in placements}) == len(placements)
        assert (
            sum(p["module"] == "arena.floor" for p in placements) == (width + 12) * 10
        )
        assert sum(p["module"] == "arena.ramp-tall" for p in placements) == 2
        assert all(p["module"] in arena.kit.BOXES for p in placements)
        assert all(
            [x, 0, z] in team
            for team, z in zip(model["spawns"], (-1800, 1800), strict=True)
            for x in (-100, 100)
        )
        for p in placements:
            x, y, z = p["at"]
            if p["module"].endswith(("sign-sector-a", "sign-sector-d")):
                continue
            assert dict(p, at=[-x, y, -z]) in placements or any(
                other["module"] == p["module"]
                and other["at"] == [-x, y, -z]
                and (other["yaw"] - p["yaw"]) % 360 == 180
                for other in placements
            )

for width, layout in ((11, "split"), (13, "cargo"), (34, "split"), (12, "invalid")):
    try:
        arena.combat(width, layout)
    except ValueError:
        continue
    raise AssertionError((width, layout))

with tempfile.TemporaryDirectory() as tmp:
    sys.argv = ["blender", "--", tmp, "--width", "12", "--arena", "split", "cargo"]
    arena.main()
    bpy.ops.wm.open_mainfile(filepath=str(Path(tmp) / "Combat.blend"))
    for name in ("Split12", "Cargo12"):
        scene = bpy.data.scenes[name]
        model = json.loads((Path(tmp) / (name + ".json")).read_text())
        guides = scene.collection.children[name + " · Routes"]
        assert guides.hide_render and guides.hide_viewport
        assert len(guides.objects) == len(model["routes"]) + 5
        actual = sorted(
            (
                obj["village_asset"],
                round(obj.location.x * 100),
                round(obj.location.z * 100),
                round(-obj.location.y * 100),
                round(math.degrees(obj.rotation_euler.z)) % 360,
            )
            for obj in scene.objects
            if "village_asset" in obj
        )
        assert actual == sorted(
            (p["module"], *p["at"], p["yaw"]) for p in model["placements"]
        )
