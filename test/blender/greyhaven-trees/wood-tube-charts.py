"""Exercise the two coarse levels' mesh and UV output in Blender without running the bake."""
import math
from pathlib import Path
import runpy

import numpy as np


adapters = Path(__file__).resolve().parents[3] / "adapters" / "blender"
tree = runpy.run_path(str(adapters / "greyhaven_trees.py"))
wood_module = runpy.run_path(str(adapters / "tree_wood.py"))
tubes = runpy.run_path(str(adapters / "tree_wood_tubes.py"))

# A five-metre stem crosses a chart boundary at 3 m. The 4 cm branch still has geometry at these levels.
starts = np.array([[0, 0, z] for z in range(5)] + [[2, 0, 1]], dtype=float)
ends = starts + [0, 0, 1]
radii = np.array([0.3] * 5 + [0.04])
wood = wood_module["Wood"]({
    "a": starts, "b": ends, "ra": radii, "rb": radii, "chain": np.array([0] * 5 + [1]),
    "s0": starts[:, 2], "frame": wood_module["frames"](ends - starts), "uvcone": np.arange(len(starts)),
}, [{"collar": 0.1, "repeats": 2, "scale": 1}, {"collar": 0.1, "repeats": 1, "scale": 1}], 0.02, 0.3)
layout = tree["chart_layout"](wood)

for level in (1, 2):
    mesh, _owner, _share = tubes["wood_tubes"](
        wood, layout, level, 0.02, tube_sides=tree["tube_sides"], loop_arrays=tree["loop_arrays"], chart_uv=tree["chart_uv"])
    points = tree["vertex_points"](mesh)
    corners, _face, offsets, totals = tree["loop_arrays"](mesh)
    uv = np.empty(len(corners) * 2, dtype=np.float32)
    mesh.uv_layers["UV1"].data.foreach_get("uv", uv)
    uv = uv.reshape(-1, 2)
    chart_seam, tip, twig = False, False, False
    for offset, total in zip(offsets, totals):
        face_points = points[corners[offset:offset + total]]
        face_uv = uv[offset:offset + total]
        if face_points[0, 0] > 1:
            np.testing.assert_array_equal(face_uv, 0, err_msg="unbaked wood must use the twig material")
            twig = True
            continue
        base_z = face_points[:, 2].min()
        cone = min(int(base_z), 4)
        chart = layout["chart"][cone]
        scale = layout["k"][chart]
        angle = ((face_uv[:, 0] * layout["side"] - layout["x"][chart] - layout["width"][chart] * 0.03)
                 / (math.tau * layout["girth"][chart] * scale))
        station = (face_uv[:, 1] * layout["side"] - layout["y"][chart]) / scale + layout["start"][chart]
        np.testing.assert_allclose(station, face_points[:, 2], atol=2e-6, rtol=0, err_msg="one chart per face at the surface's height")
        assert np.all((-2e-6 <= angle) & (angle <= 1 + 2e-6)), angle
        # The ring vertices and the full-detail bake use the same angular frame, including the unwrap at 0/1.
        ring = face_points[:, 2] <= 5
        full_angle, _along, _share = wood.coords(face_points[ring], np.full(int(ring.sum()), cone))
        np.testing.assert_allclose((angle[ring] - full_angle + 0.5) % 1 - 0.5, 0, atol=2e-6, rtol=0)
        if total == 3:
            np.testing.assert_allclose(angle[2], angle[:2].mean(), atol=2e-6, rtol=0)
            tip = True
        else:
            assert not base_z < 3 < face_points[:, 2].max(), "face spans a chart boundary"
            chart_seam |= face_points[:, 2].max() == 3
    assert chart_seam and tip and twig
