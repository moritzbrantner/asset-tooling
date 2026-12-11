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
    attachment: str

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
            "attachment": self.attachment, "flooring": "planks",
        }}


def wall_rooms(items):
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
    return list(polygonize(unary_union(segments)))


def verify_floor(case, plan, enclosed, workroom=None):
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
    if workroom is not None:
        main_outline = box(-width / 2, -depth / 2, width / 2, depth / 2)
        shared = workroom.boundary.intersection(main_outline.boundary)
        # A horizontal ray through the packed plinth at the finished floor
        # finds its front 10 mm past the wall datum. Seat the boards 2 mm in.
        joint = .008
        inside = workroom.difference(shared.buffer(joint, cap_style="flat"))
        passage = None
        for item in plan["items"]:
            if item.get("attachment") != "side-workroom":
                continue
            kind = item["key"].removeprefix("outpost.kit.")
            if kind not in {"wall", "wall-half", "wall-window", "wall-door"}:
                continue
            half = 0.6 if kind == "wall-door" else 0.5 if kind == "wall-half" else 1
            x, _, z = item["translation"]
            plinth = translate(rotate(box(-half, -.32, half, joint if kind == "wall-door" else 0),
                                      -item["yawDegrees"], origin=(0, 0)),
                               xoff=x, yoff=z)
            if kind == "wall-door":
                if passage is not None:
                    raise ValueError("Workroom has multiple passage frames")
                passage = plinth
            else:
                inside = inside.difference(plinth)
        if passage is None:
            raise ValueError("Workroom has no passage frame")
        interior = unary_union((interior, passage, inside))
        if interior.geom_type != "Polygon":
            raise ValueError("The plinths separate the workroom floor from the house")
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
    rooms = wall_rooms(plan["items"])
    has_workroom = case.attachment == "side-workroom"
    if len(rooms) != (2 if has_workroom else 1):
        raise ValueError(f"Incorrect number of closed rooms: {len(rooms)}")
    enclosed = unary_union(rooms)
    workroom = None
    if has_workroom:
        core = box(-width / 2, -depth / 2, width / 2, depth / 2)
        workroom, = [room for room in rooms if room.intersection(core).area < 1e-8]
        if not workroom.equals(box(*plan["workroom"]["bounds"])):
            raise ValueError("Declared workroom bounds differ from its wall axes")
        shared = workroom.boundary.intersection(core.boundary)
        x, _, z = plan["workroom"]["passage"]
        portal = Point(x, z)
        if abs(shared.length - 4) > 1e-8 or not shared.covers(portal):
            raise ValueError("Workroom passage misses the shared side wall")
        for item in plan["items"]:
            if item["key"] == "outpost.kit.wall-window" and item.get("attachment") != "side-workroom":
                if shared.covers(Point(item["translation"][0], item["translation"][2])):
                    raise ValueError("An exterior window opens into the enclosed workroom")
        for footing in plan["foundations"]:
            mid_x, _, mid_z = footing["translation"]
            if abs(mid_x - x) > .10 or abs(footing["yawDegrees"]) != 90:
                continue
            if footing["module"] in ("foundation", "foundation-half"):
                base_width = 1 if footing["module"] == "foundation-half" else 2
                half = base_width * footing.get("scale", [1])[0] / 2
                if mid_z - half < z + .6 - 1e-8 and mid_z + half > z - .6 + 1e-8:
                    raise ValueError("A footing crosses beneath the workroom aperture")
                if mid_z - half < shared.bounds[3] - 1e-8 and mid_z + half > shared.bounds[1] + 1e-8:
                    side = 1 if x > 0 else -1
                    if side * (mid_x - x) + .08 > .008 + 1e-8:
                        raise ValueError("A socle projects into the workroom floor cut")
    recessed = case.entry == "recessed"
    cx = -width / 2 + case.slot + 1
    expected_area = width * depth - (2 if recessed else 0) + (12 if has_workroom else 0)
    if not enclosed.is_valid or abs(enclosed.area - expected_area) > 1e-8:
        raise ValueError(f"Incorrect enclosed area {enclosed.area}")
    if enclosed.contains(Point(cx, depth / 2 - 0.5)) == recessed or not enclosed.contains(Point(cx, depth / 2 - 1.1)):
        raise ValueError("The walls do not enclose the expected side of the threshold")

    data = plan["footprint"]
    if recessed or has_workroom:
        ring = Polygon(data["enclosedOutline"])
        if not ring.is_valid or not ring.exterior.is_ccw or not ring.equals(enclosed):
            raise ValueError("Declared indoor outline differs from the polygonized walls")

    verify_floor(case, plan, enclosed, workroom)

    envelope = enclosed
    if case.attachment == "side-porch":
        panel, = [p for p in plan["items"] if p.get("attachment") == "side-porch" and p["key"] == "outpost.kit.roof"]
        x, _, z = panel["translation"]
        sx, _, sz = panel["scale"]
        if panel["yawDegrees"] != 0:
            raise ValueError("Check the measured porch roof orientation")
        # The published roof section spans 2.00 m along X and 6.73 m along Z.
        half_z = 6.73 * sz / 2
        envelope = enclosed.union(box(x - sx, z - half_z, x + sx, z + half_z))
    if recessed or case.attachment != "none":
        ring = Polygon(data["outline"])
        if not ring.is_valid or not ring.exterior.is_ccw or ring.symmetric_difference(envelope).area > 1e-8:
            raise ValueError("Total outline differs from the projected house and porch")


def check_floor_counterexamples(case, plan):
    enclosed = unary_union(wall_rooms(plan["items"]))
    tiles = plan["floor"]["tiles"]
    for corrupted in (tiles[1:], [*tiles, tiles[0]]):
        try:
            verify_floor(case, {**plan, "floor": {**plan["floor"], "tiles": corrupted}}, enclosed)
        except ValueError as error:
            if "union or multiplicity" not in str(error):
                raise
        else:
            raise ValueError("Floor verifier accepted missing or overlapping boards")


def check_workroom_counterexamples(case, plan):
    wall_x, _, door_z = plan["workroom"]["passage"]
    # Remove just the boards occupying the doorway's original wall thickness.
    # The house and the workroom each still have all their own floor boards.
    tiles = plan["floor"]["tiles"]
    neck = [i for i, tile in enumerate(tiles)
            if abs(tile["translation"][0] - wall_x) < tile["scale"][0] / 2
            and abs(tile["translation"][2] - door_z) < .6]
    if not neck:
        raise ValueError("The example contains no boards crossing the side wall")
    index = neck[0]
    damaged = {**plan, "floor": {**plan["floor"], "tiles": tiles[:index] + tiles[index + 1:]}}
    try:
        verify(case, damaged)
    except ValueError as error:
        if "union or multiplicity" not in str(error):
            raise
    else:
        raise ValueError("Workroom verifier accepted a broken floor passage")


def main():
    cases = []
    for length, span, gable in product(range(6, 13), (6, 7), (False, True)):
        if span == 7 and length % 2:  # no half-bay wide roof in this kit
            continue
        width = span if gable else length
        for slot, profile, attachment in product(range(width - 1), ("flush", "recessed"), ("none", "side-porch", "side-workroom")):
            cases.append(Case(length, span, gable, slot, profile, attachment))
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path(__file__).resolve().parents[1], help="Asset Tooling checkout")
    root = parser.parse_args().repo
    counts = Counter()
    checked_workroom = False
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
                if not checked_workroom and case.attachment == "side-workroom":
                    check_workroom_counterexamples(case, wrapped["plan"])
                    checked_workroom = True
            except (KeyError, ValueError) as error:
                raise ValueError(f"{case}: {error}") from error
            counts[f"{case.entry}/{case.attachment}"] += 1
    print(json.dumps({"method": "GEOS bay polygonization, plinth subtraction and union of transformed floor tiles", "passing": counts}, indent=2))


if __name__ == "__main__":
    main()
