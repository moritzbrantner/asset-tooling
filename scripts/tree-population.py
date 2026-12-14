"""Measure simulated Greyhaven tree skeletons before mesh fitting and baking."""

import argparse
import json
from pathlib import Path
import runpy
import subprocess
import time

import numpy as np

ROOT = Path(__file__).resolve().parents[1]


def inspect(tree, growth, params):
    """Check observable geometry and topology without using the grower's traversal or pipe sums."""
    state = tree.view("state")
    if not np.isin(state, [growth["ALIVE"], growth["STUB"], growth["GONE"]]).all():
        raise ValueError("unknown internode state")
    living = state == growth["ALIVE"]
    present = state != growth["GONE"]
    indices = np.flatnonzero(present)
    parent = tree.view("parent")
    radius = tree.view("radius")
    born = tree.view("born")
    start, end = tree.view("start"), tree.view("end")
    length = tree.view("length")
    if len(indices) == 0 or indices[0] != 0 or parent[0] != -1:
        raise ValueError("missing root")
    children = indices[1:]
    parents = parent[children]
    if np.any(parents < 0) or np.any(parents >= children) or not np.all(present[parents]):
        raise ValueError("parent links do not form a rooted tree in growth order")
    referenced = np.concatenate((tree.view("main")[indices], tree.view("side")[indices]))
    referenced = np.sort(referenced[referenced >= 0])
    if not np.array_equal(referenced, children) or not np.all(
        (tree.view("main")[parents] == children) | (tree.view("side")[parents] == children)
    ):
        raise ValueError("child links disagree with the rooted parent graph")
    if (
        np.any(born[parents] > born[children])
        or np.any(born[indices] < 0)
        or np.any(born[indices] > tree.year)
    ):
        raise ValueError("child predates its parent or growth season")
    if not np.allclose(start[children], end[parents], atol=1e-8, rtol=0):
        raise ValueError("disconnected junction")
    if not np.all(np.isfinite(end[indices])) or not np.all(np.isfinite(start[indices])):
        raise ValueError("nonfinite endpoint")
    measured = np.linalg.norm(end[indices] - start[indices], axis=1)
    if np.any(measured <= 0) or not np.allclose(measured, length[indices], atol=1e-8, rtol=1e-9):
        raise ValueError("internode length differs from geometry")
    if not np.all(np.isfinite(radius[indices])) or np.any(radius[indices] <= 0):
        raise ValueError("invalid wood radius")

    # Each leafy internode contributes one pipe at every ancestor. Trace those
    # paths independently of the model's bottom-up main/side accumulation.
    tips = np.flatnonzero(living & (born >= tree.year - params["leafYears"]))
    pipes = np.zeros(tree.n, dtype=np.int64)
    frontier = tips
    while len(frontier):
        np.add.at(pipes, frontier, 1)
        frontier = parent[frontier]
        frontier = frontier[frontier >= 0]
    required = params["tip"] * np.maximum(1, pipes[indices]) ** (1 / params["pipe"])
    if np.any(radius[indices] + 1e-10 < required):
        raise ValueError("insufficient pipe radius for live leaf area")
    spans = np.ptp(np.concatenate((start[indices], end[indices])), axis=0)
    return dict(
        internodes=len(indices),
        forks=int(np.count_nonzero(np.bincount(parents, minlength=tree.n) >= 2)),
        leafyInternodes=len(tips),
        stubs=int(np.count_nonzero(state == growth["STUB"])),
        height=float(spans[2]),
        horizontalSpan=float(max(spans[:2])),
        rootRadius=float(radius[0]),
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("species", choices=["oak", "beech"])
    parser.add_argument("--seed", type=int, default=0, help="first raw growth seed")
    parser.add_argument("--count", type=int, default=16)
    parser.add_argument("--years", type=int, help="inspect an earlier growth stage")
    args = parser.parse_args()
    if args.count < 1 or args.seed < 0 or args.seed + args.count > 2**32:
        parser.error("require at least one seed within the uint32 range")
    listing = json.loads(
        subprocess.check_output(["bun", "scripts/recipe-params.ts", "greyhaven-trees"], cwd=ROOT)
    )
    species = listing["pieces"][args.species]
    if species["form"] != "simulated":
        parser.error("species does not use seasonal growth")
    params = {
        r["key"].removeprefix("growth."): r["value"]
        for r in species["parameters"]
        if r["key"].startswith("growth.")
    }
    if args.years is not None:
        if not 1 <= args.years <= params["years"]:
            parser.error("growth stage outside the species' configured seasons")
        params["years"] = args.years
    growth = runpy.run_path(str(ROOT / "adapters/blender/tree_growth.py"))
    samples = []
    started = time.monotonic()
    for seed in range(args.seed, args.seed + args.count):
        tree = growth["grow"](params, seed)
        try:
            samples.append(dict(seed=seed, **inspect(tree, growth, params)))
        except ValueError as exc:
            raise SystemExit(
                f"{args.species}, raw seed {seed}, season {params['years']}: {exc}"
            ) from exc
    ranges = {
        key: dict(
            zip(
                ("min", "median", "max"),
                map(float, np.percentile([s[key] for s in samples], [0, 50, 100])),
            )
        )
        for key in samples[0]
        if key != "seed"
    }
    print(
        json.dumps(
            dict(
                species=args.species,
                seasons=params["years"],
                numpy=np.__version__,
                parameters=params,
                seconds=time.monotonic() - started,
                distribution=ranges,
                samples=samples,
            ),
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
