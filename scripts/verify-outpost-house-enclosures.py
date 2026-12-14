# /// script
# requires-python = ">=3.11"
# dependencies = ["shapely>=2.1,<3"]
# ///
"""Verify house plan polygons independently with GEOS. Run with uv from any directory.

Without --plan, plan and verify every supported house case. With --plan, verify one
plan file against the house it was requested as, given by the case options.
"""

import argparse
from collections import Counter
from dataclasses import asdict, dataclass
from itertools import product
import json
import math
from pathlib import Path
import subprocess
import sys

import shapely
from shapely.affinity import rotate, translate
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
            "attachment": "side-porch" if self.porch else "none", "flooring": "planks",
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
        # Enclosure describes nominal bay axes. Return anchors can sit off
        # the half-metre lattice to mate the released plaster faces.
        if key == "wall-half" and wall.get("entry") == "recess":
            nominal_x, nominal_z = round(x * 2) / 2, round(z * 2) / 2
            if max(abs(x - nominal_x), abs(z - nominal_z)) > 0.041:
                raise ValueError("Return anchor misses its structural bay")
            x, z = nominal_x, nominal_z
        angle = math.radians(wall["yawDegrees"])
        half = 0.5 if key == "wall-half" else 1
        dx = round(half * math.cos(angle), 8)
        dz = round(-half * math.sin(angle), 8)
        segments.append(LineString([(x - dx, z - dz), (x + dx, z + dz)]))
    rooms = list(polygonize(unary_union(segments)))
    if len(rooms) != 1:
        raise ValueError(f"{len(rooms)} closed rooms, expected one")
    return rooms[0]


def verify_floor(case, plan, enclosed):
    # Subtract measured wall modules from the enclosed room, independently
    # of the producer's offset and tile decomposition. The backing boards
    # meet the inner face of the stone plinth, 32 cm behind the wall datum.
    width, depth = case.size
    interior = enclosed.intersection(box(-width / 2 + .32, -depth / 2 + .32,
                                         width / 2 - .32, depth / 2 - .32))
    for item in plan["items"]:
        if item.get("entry") != "recess" or item["key"] not in {"outpost.kit.wall-door", "outpost.kit.wall-half"}:
            continue
        half = 1 if item["key"].endswith("wall-door") else .5
        footprint = box(-half, -.32, half, 0)
        x, _, z = item["translation"]
        interior = interior.difference(translate(rotate(footprint, -item["yawDegrees"], origin=(0, 0)), xoff=x, yoff=z))
    floor = plan["floor"]
    outline = Polygon(floor["outline"])
    if not outline.is_valid or not outline.exterior.is_ccw or outline.symmetric_difference(interior).area > 1e-7:
        raise ValueError("Floor outline differs from the room inside the fitted plinths")
    panels = []
    for tile in floor["tiles"]:
        x, y, z = tile["translation"]
        width, height, depth = tile["scale"]
        if y != 0 or height != 1 or not (0 < width <= 1 and 0 < depth <= 1):
            raise ValueError("Invalid unit floor panel transform")
        panels.append(box(x - width / 2, z - depth / 2, x + width / 2, z + depth / 2))
    occupied = unary_union(panels)
    if occupied.symmetric_difference(interior).area > 1e-7 or sum(p.area for p in panels) - occupied.area > 1e-7:
        raise ValueError("Floor panel union or multiplicity differs from the enclosed room")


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

    verify_floor(case, plan, enclosed)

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


def check_floor_counterexamples(case, plan):
    enclosed = wall_enclosure(plan["items"])
    tiles = plan["floor"]["tiles"]
    for corrupted in (tiles[1:], [*tiles, tiles[0]]):
        try:
            verify_floor(case, {**plan, "floor": {**plan["floor"], "tiles": corrupted}}, enclosed)
        except ValueError as error:
            if "union or multiplicity" not in str(error):
                raise
        else:
            raise ValueError("Floor verifier accepted missing or overlapping boards")


def verify_plan_file(case, path):
    """Verify one plan file, the planner's wrapped `{"plan": ...}` entry or a bare plan, as the requested case.

    Returns the verdict as a JSON-ready dict: `pass`, or `rejected` with the failed invariant's reason.
    """
    data = json.loads(Path(path).read_text())
    plan = data if "items" in data else data["plan"]
    result = {"plan": str(path), "case": asdict(case), "shapely": shapely.__version__, "geos": shapely.geos_version_string}
    try:
        verify(case, plan)
    except ValueError as error:
        return {"verdict": "rejected", "reason": str(error), **result}
    return {"verdict": "pass", "enclosedArea": wall_enclosure(plan["items"]).area,
            "floorTiles": len(plan["floor"]["tiles"]), **result}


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
    single = parser.add_argument_group("one plan file", "Verify --plan as the requested house; every option is required. "
                                       "Prints the verdict as JSON and exits 1 if a geometry invariant rejects the plan.")
    single.add_argument("--plan", type=Path, help='plan JSON: the planner\'s {"plan": ...} entry or a bare plan')
    single.add_argument("--length", type=int, help="requested length in metres")
    single.add_argument("--span", type=int, help="requested span in metres")
    single.add_argument("--roofline", choices=("eaves-front", "gable-front"))
    single.add_argument("--door-slot", type=int, help="metres from the left end of the front elevation to the door bay")
    single.add_argument("--entry", choices=("flush", "recessed"), help="requested entryProfile")
    single.add_argument("--attachment", choices=("none", "side-porch"))
    args = parser.parse_args()
    if args.plan:
        missing = [name for name in ("length", "span", "roofline", "door_slot", "entry", "attachment") if getattr(args, name) is None]
        if missing:
            parser.error("--plan needs " + ", ".join("--" + name.replace("_", "-") for name in missing))
        case = Case(args.length, args.span, args.roofline == "gable-front", args.door_slot, args.entry, args.attachment == "side-porch")
        result = verify_plan_file(case, args.plan)
        print(json.dumps(result, indent=2))
        sys.exit(0 if result["verdict"] == "pass" else 1)
    root = args.repo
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
                if case == cases[0]:
                    check_floor_counterexamples(case, wrapped["plan"])
            except (KeyError, ValueError) as error:
                raise ValueError(f"{case}: {error}") from error
            counts[f"{case.entry}/{'side-porch' if case.porch else 'none'}"] += 1
    print(json.dumps({"method": "GEOS bay polygonization, plinth subtraction and union of transformed floor tiles", "passing": counts}, indent=2))


if __name__ == "__main__":
    main()
