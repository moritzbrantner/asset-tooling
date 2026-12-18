"""Drive real viewport handles with Blender's window events. Use the generated default file."""

import json
import os
import sys
import traceback
from pathlib import Path

import bpy
import village_resize
from bpy_extras.view3d_utils import location_3d_to_region_2d

OUTPUT = Path(sys.argv[sys.argv.index("--") + 1])
OUTPUT.mkdir(parents=True, exist_ok=True)


def exercise():
    window = bpy.context.window
    outline = window.scene.name == "Orchard"
    free = window.scene.name == "OrchardFree"
    assert free or outline or window.scene.name == "Cloister"
    original = json.loads(window.scene["village_plan"])

    def shot(name):
        bpy.ops.screen.screenshot(filepath=str(OUTPUT / (name + ".png")))

    def gesture(handle, cancel):
        area = next(a for a in window.screen.areas if a.type == "VIEW_3D")
        region = next(r for r in area.regions if r.type == "WINDOW")
        view = area.spaces.active.region_3d
        _, _, point, axis = village_resize.controls(window.scene)[handle]
        start = location_3d_to_region_2d(region, view, point)
        step = location_3d_to_region_2d(region, view, point + axis * 2) - start
        anchor = start + step.normalized() * 23

        def send(key, value, delta):
            x, y = anchor + step * delta
            window.event_simulate(type=key, value=value, x=round(x + region.x), y=round(y + region.y))

        send("MOUSEMOVE", "NOTHING", 0)
        yield 0.45
        send("LEFTMOUSE", "PRESS", 0)
        yield 0.2
        steps = 21 if free else 30
        for i in range(1, steps + 1):
            send("MOUSEMOVE", "NOTHING", i / 30)
            yield 0.055
            if i in (9, 21):
                yield 0.2
                current = village_resize.controls(window.scene)[handle][2]
                assert abs((current - point).dot(axis) - 2 * i / 30) < 0.1
                shot(("inner" if cancel else "outer") + str(i))
        yield 0.4
        shot("wing" if cancel else "wider")
        plan = json.loads(window.scene["village_plan"])
        if cancel:
            if free:
                assert abs(plan["footprint"][3][0] - 1.4) < 0.1
            elif outline:
                assert plan["outline"][3] == [1, 0], plan
            else:
                assert len(plan["wings"][0]["right"]) == 4, plan
            send("ESC", "PRESS", 1)
            yield 0.25
            send("ESC", "RELEASE", 1)
        else:
            if free:
                assert abs(plan["footprint"][1][0] - 7.4) < 0.1
            elif outline:
                assert plan["outline"][1] == [4, -2], plan
            else:
                assert len(plan["levels"][0]["front"]) == 4, plan
        send("LEFTMOUSE", "RELEASE", 1)
        yield 0.5

    shot("initial")
    yield from gesture(3 if outline or free else 4, True)
    assert json.loads(window.scene["village_plan"]) == original
    yield from gesture(1, False)
    assert list(window.scene["village_origin"]) == ([0, 0] if outline or free else [1, 0])
    assert window.scene not in village_resize.previews
    if free:
        assert abs(json.loads(window.scene["village_plan"])["footprint"][1][0] - 7.4) < 0.1
    shot("confirmed")
    for value in ("PRESS", "RELEASE"):
        window.event_simulate(type="Z", value=value, x=430, y=450, ctrl=True)
        yield 0.5
    assert json.loads(window.scene["village_plan"]) == original
    assert list(window.scene["village_origin"]) == [0, 0]
    shot("undo")
    print("Viewport drag, cancellation, commit and undo passed", flush=True)


events = exercise()


def advance():
    try:
        return next(events)
    except StopIteration:
        bpy.ops.wm.quit_blender()
    except Exception:  # noqa: BLE001 - timer failures must exit the test process
        traceback.print_exc()
        sys.stderr.flush()
        os._exit(1)


bpy.app.timers.register(advance, first_interval=2)
