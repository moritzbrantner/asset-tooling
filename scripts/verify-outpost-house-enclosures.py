# /// script
# requires-python = ">=3.11"
# dependencies = ["shapely>=2.1,<3"]
# ///
"""Verify house plan polygons independently with GEOS. Run with uv from any directory."""

import argparse
from collections import Counter
from dataclasses import dataclass
from itertools import product
import json
import math
from pathlib import Path
import subprocess

from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import polygonize, unary_union


@dataclass(frozen=True)
class Case:
    length: int
    span: int
    gable_front: bool
    slot: int
    entry: str
    porch: bool

    @property
    def size(self):
        return (self.span, self.length) if self.gable_front else (self.length, self.span)

    def request(self):
        width, _ = self.size

        def solid(run):
            return ["wall"] * (run // 2) + ["wall-half"] * (run % 2)

        return {"set": {
            "length": self.length, "span": self.span,
            "roofline": "gable-front" if self.gable_front else "eaves-front",
            "chimney": "back" if self.gable_front else "right",
            "elevations.front": solid(self.slot) + ["wall-door"] + solid(width - self.slot - 2),
            "elevations.back": {"windows": 0}, "elevations.left": {"windows": 0},
            "elevations.right": {"windows": 0}, "entryProfile": self.entry,
            "attachment": "side-porch" if self.porch else "none",
        }}


def wall_enclosure(items):
    # The published Outpost wall and door modules span 2 m along local X,
    # except the 1 m half wall. Treat the doorway as a closed threshold.
    segments = []
    for wall in items:
        key = wall["key"].removeprefix("outpost.kit.")
        if key not in {"wall", "wall-half", "wall-window", "wall-door", "wall-hearth"}:
            continue
        x, _, z = wall["translation"]
        angle = math.radians(wall["yawDegrees"])
        half = 0.5 if key == "wall-half" else 1
        dx = round(half * math.cos(angle), 8)
        dz = round(-half * math.sin(angle), 8)
        segments.append(LineString([(x - dx, z - dz), (x + dx, z + dz)]))
    rooms = list(polygonize(unary_union(segments)))
    if len(rooms) != 1:
        raise ValueError(f"{len(rooms)} closed rooms, expected one")
    return rooms[0]


def verify(case, plan):
    width, depth = case.size
    enclosed = wall_enclosure(plan["items"])
    recessed = case.entry == "recessed"
    cx = -width / 2 + case.slot + 1
    expected_area = width * depth - (2 if recessed else 0)
    if not enclosed.is_valid or abs(enclosed.area - expected_area) > 1e-8:
        raise ValueError(f"Incorrect enclosed area {enclosed.area}")
    if enclosed.contains(Point(cx, depth / 2 - 0.5)) == recessed or not enclosed.contains(Point(cx, depth / 2 - 1.1)):
        raise ValueError("The walls do not enclose the expected side of the threshold")

    data = plan["footprint"]
    if recessed:
        ring = Polygon(data["enclosedOutline"])
        if not ring.is_valid or not ring.exterior.is_ccw or not ring.equals(enclosed):
            raise ValueError("Declared indoor outline differs from the polygonized walls")

    envelope = enclosed
    if case.porch:
        panel, = [p for p in plan["items"] if p.get("attachment") == "side-porch" and p["key"] == "outpost.kit.roof"]
        x, _, z = panel["translation"]
        sx, _, sz = panel["scale"]
        if panel["yawDegrees"] != 0:
            raise ValueError("Check the measured porch roof orientation")
        # The published roof section spans 2.00 m along X and 6.73 m along Z.
        half_z = 6.73 * sz / 2
        envelope = enclosed.union(box(x - sx, z - half_z, x + sx, z + half_z))
    if recessed or case.porch:
        ring = Polygon(data["outline"])
        if not ring.is_valid or not ring.exterior.is_ccw or ring.symmetric_difference(envelope).area > 1e-8:
            raise ValueError("Total outline differs from the projected house and porch")


def main():
    cases = []
    for length, span, gable in product(range(6, 13), (6, 7), (False, True)):
        if span == 7 and length % 2:  # no half-bay wide roof in this kit
            continue
        width = span if gable else length
        for slot, profile, porch in product(range(width - 1), ("flush", "recessed"), (False, True)):
            cases.append(Case(length, span, gable, slot, profile, porch))
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path(__file__).resolve().parents[1], help="Asset Tooling checkout")
    root = parser.parse_args().repo
    counts = Counter()
    for start in range(0, len(cases), 24):
        batch = cases[start:start + 24]
        result = subprocess.run(
            ["bun", "scripts/build-outpost-house.ts", "plan"], cwd=root,
            input=json.dumps({"requests": [case.request() for case in batch]}),
            text=True, stdout=subprocess.PIPE, check=True,
        )
        for case, wrapped in zip(batch, json.loads(result.stdout)["plans"], strict=True):
            try:
                verify(case, wrapped["plan"])
            except (KeyError, ValueError) as error:
                raise ValueError(f"{case}: {error}") from error
            counts[f"{case.entry}/{'side-porch' if case.porch else 'none'}"] += 1
    print(json.dumps({"method": "GEOS polygonization of published-module wall centre-lines", "passing": counts}, indent=2))


if __name__ == "__main__":
    main()
