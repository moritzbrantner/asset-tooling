"""Plan opposing landings, divisions and vertical routes in entrance-local metres."""

import math
from typing import NamedTuple

LANDING = 1.55


def tread_count(height):
    return math.ceil(height / 0.19)


class Flight(NamedTuple):
    left: float
    right: float
    start: float
    end: float

    @property
    def bounds(self):
        return min(self.start, self.end), max(self.start, self.end)


class Plan(NamedTuple):
    width: float
    depth: float
    flights: tuple
    divisions: tuple


def solve(width, depth, *, run, lane, margin, landing, clear, rooms, sides):
    if depth < run + 2 * (margin + landing) - 1e-6:
        raise ValueError(
            f"Allow {run + 2 * (margin + landing):.2f} m depth for the climb and both landings"
        )
    if width < 2 * margin + len(sides) * lane + clear or depth / rooms < 2.8:
        raise ValueError("Leave more space for the rooms and through route")
    lo = (depth - run) / 2
    hi = depth - lo
    flights = []
    for side in sides:
        if side == "left":
            flights.append(Flight(margin, margin + lane, lo, hi))
        elif side == "right":
            flights.append(Flight(width - margin - lane, width - margin, hi, lo))
        else:
            raise ValueError("Choose left or right stairs")
    return Plan(width, depth, tuple(flights), tuple(depth * i / rooms for i in range(1, rooms)))


def house(spec, edges):

    n = spec.get("storeys", 1)
    rooms = spec.get("rooms", 1)
    if type(n) is not int or not 1 <= n <= 4 or type(rooms) is not int or not 1 <= rooms <= 4:
        raise ValueError("Use 1–4 storeys and 1–4 rooms per storey")
    if spec.get("stairs", "left") not in ("left", "right"):
        raise ValueError("Choose left or right stairs")
    if n == rooms == 1:
        return None
    if len(edges) != 4:
        raise ValueError("Room and stair layouts require a rectangular footprint")
    i = spec.get("entry", 0)
    width, depth = edges[i].length * 2, edges[(i + 1) % 4].length * 2
    steps = tread_count(spec.get("height", 3))
    return solve(
        width,
        depth,
        run=steps * 0.28 if n > 1 else 0,
        lane=1.5,
        margin=0.22,
        landing=LANDING,
        clear=4.2,
        rooms=rooms,
        sides=(spec.get("stairs", "left"),) if n > 1 else (),
    )
