"""Runs a directory of staged clips through the NeDO cloth solver, in one go: the solver takes longer to start than most
clips take to simulate, and a shared graphics card is asked for once.

  python nedo_simulate.py <nedo checkout> <directory>

Every ``<name>.npz`` comes from ``adapters/blender/nedo_cloth.py`` and gives way to ``<name>.cloth.npz``, the sheet's positions for
the clip's own
frames. Runs in NeDO's environment (PyTorch, Warp, an NVIDIA GPU), not in Blender.
"""
import json
import shutil
import sys
import tempfile
from pathlib import Path

import numpy as np

# Wool cloth: heavy, hardly stretching, folding softly.
MATERIAL = {"density": .38, "tri_ke": 40.0, "tri_ka": 40.0, "edge_ke": .0015, "friction": .35}
# ``damping_rate`` stands in for the air: a real skirt does not swing freely.
PHYSICS = {"damping_rate": 5.0, "body_contact_radius": .006, "body_contact_stiffness": 2000.0}
SOLVER = {"iterations": 15, "query_radius": .01, "filter_rings": 1}


def simulate(checkout, stage, result):
    import torch

    import infer
    from nedo.config import load_config
    from nedo.scene import Scene
    from dataclasses import replace

    data = np.load(stage)
    fps, first, count = int(data["fps"]), int(data["first"]), int(data["count"])
    config = load_config(checkout / "config.yaml")
    dt = config.physics.dt
    stride = round(1 / fps / dt)

    def tensor(value, device, dtype=torch.float32):
        return torch.as_tensor(np.ascontiguousarray(value), dtype=dtype, device=device)

    def up(points):
        """Blender's +Z up as NeDO's +Y up: its gravity pulls along -Y."""
        return np.stack([points[..., 0], points[..., 2], -points[..., 1]], -1)

    def scene_of(path, device):
        body, held = tensor(up(data["body"]), device), tensor(up(data["pin_positions"]), device)

        def between(frames):
            def at(t):
                x = min(max(t * fps, 0), len(frames) - 1)
                i = min(int(x), len(frames) - 2)
                return torch.lerp(frames[i], frames[i + 1], x - i)
            return at
        rest = tensor(up(data["rest"]), device)
        scene = Scene.procedural(
            rest=rest, positions=rest.clone(), velocity=torch.zeros_like(rest), components=np.zeros(len(rest), dtype=np.int64),
            times=np.arange(len(body)) / fps, device=device, faces=tensor(data["triangles"], device, torch.long),
            body_faces=tensor(data["body_triangles"], device, torch.long), body_at=between(body),
            pin_mask=tensor(data["pins"], device, torch.bool), pins_at=between(held), prescribe_before_step=True)
        settings = replace(config, material=replace(config.material, **MATERIAL), physics=replace(config.physics, **PHYSICS),
                           solver=replace(config.solver, **SOLVER))
        return {"save_stride": stride, "check_stride": stride * 10}, settings, scene

    infer.load_plan_and_scene = scene_of
    work = Path(tempfile.mkdtemp(dir=result.parent))
    try:
        (work / "plan.yaml").write_text("{}\n")
        infer.run_rollout(work / "plan.yaml", checkout / "checkpoints" / "2026-12-08.pt", work / "out")
        cloth = np.load(work / "out" / "rollout.npz")["positions"]
        cloth = np.stack([cloth[..., 0], -cloth[..., 2], cloth[..., 1]], -1)
        rows = [json.loads(line) for line in (work / "out" / "metrics.jsonl").read_text().splitlines()]
        done = json.loads((work / "out" / "result.json").read_text())
        depth = max(r.get("body_max_depth_mm", 0) for r in rows if r["step"] >= first * stride)
        np.savez(result, positions=cloth[first:first + count], rest=data["rest"], triangles=data["triangles"])
        print("SIMULATED", stage.stem, "frames", len(data["body"]), "vertices", len(data["rest"]), "seconds", done["seconds"],
              "deepest into body mm", round(depth, 2), "stretch p99", round(max(r["edge_p99"] for r in rows), 3), flush=True)
    finally:
        shutil.rmtree(work, ignore_errors=True)


def main():
    checkout, directory = (Path(a).resolve() for a in sys.argv[1:3])
    sys.path.insert(0, str(checkout))
    for stage in sorted(p for p in directory.glob("*.npz") if not p.name.endswith(".cloth.npz")):
        simulate(checkout, stage, stage.with_name(stage.stem + ".cloth.npz"))
        stage.unlink()

main()
