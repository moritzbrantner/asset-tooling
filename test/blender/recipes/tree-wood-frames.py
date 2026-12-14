"""Compare seasonal bark frames with Blender's quaternion transport."""

import math
from pathlib import Path
import runpy

from mathutils import Vector
import numpy as np


root = Path(__file__).resolve().parents[3]
recipe = runpy.run_path(str(root / "adapters/blender/tree_wood.py"))
frames = recipe["frames"]


def blender_frames(tangents, first_normal):
    """Use mathutils' shortest-arc quaternion between normalized directions."""
    previous = Vector(tangents[0])
    normal = Vector(first_normal)
    result = [(normal.copy(), previous.cross(normal))]
    for coordinates in tangents[1:]:
        direction = Vector(coordinates)
        normal = previous.rotation_difference(direction) @ normal
        result.append((normal.copy(), direction.cross(normal)))
        previous = direction
    return np.array(result, dtype=float)


def assert_orthonormal(tangents, radial):
    columns = np.concatenate((tangents[:, None, :], radial), axis=1)
    np.testing.assert_allclose(columns @ columns.transpose(0, 2, 1), np.tile(np.eye(3), (len(tangents), 1, 1)), atol=1e-12)
    np.testing.assert_allclose(np.linalg.det(columns), 1, atol=1e-12)


def check_seeded_bends():
    rng = np.random.default_rng(1402)
    for _ in range(32):
        directions = rng.normal(size=(28, 3))
        tangents = directions / np.linalg.norm(directions, axis=1)[:, None]
        radial = frames(directions)
        assert_orthonormal(tangents, radial)
        scaled = frames(directions * rng.uniform(.01, 50, (len(tangents), 1)))
        np.testing.assert_allclose(radial, scaled, atol=1e-12)
        expected = blender_frames(tangents, radial[0, 0])
        np.testing.assert_allclose(radial, expected, atol=3e-5, rtol=0)


def check_right_angle():
    # Z turns into Y, the initial seam vector. Projection alone collapses it.
    start = np.array([[0., 0, 0], [0, 0, 1]])
    end = np.array([[0., 0, 1], [0, 1, 1]])
    tangents = end - start
    radial = frames(tangents)
    np.testing.assert_allclose(radial[:, 0], [[0, 1, 0], [0, 0, -1]], atol=1e-12)
    assert_orthonormal(tangents, radial)
    diameters = np.array([.2, .15])
    cones = {"a": start, "b": end, "ra": diameters / 2, "rb": diameters / 2,
             "chain": np.array([0, 0]), "s0": np.array([0., 1.]), "frame": radial}
    wood = recipe["Wood"](cones, [{"collar": 0., "repeats": 1, "scale": 1.}], 0.02, 0.3)
    # An authored 45-degree spoke lands in the same angular sector and at the same
    # distance on both sides of the elbow. The expected spokes are analytic.
    spoke = math.sqrt(0.5) * np.array([[-1., 1, 0], [-1, 0, -1]])
    points = start[1] + spoke * 0.05
    angle, along, share = wood.coords(points, np.array([0, 1]))
    np.testing.assert_allclose(angle, [0.125, 0.125], atol=1e-12)
    np.testing.assert_allclose(along, [1, 0], atol=1e-12)
    np.testing.assert_allclose(share, [1, 0], atol=1e-12)
    np.testing.assert_allclose(wood.flow_of(np.array([0, 1]), angle, along), [[0.125, 0.125], [1., 1.]])


def check_degenerate_cases():
    tangents = np.array([[0., 0., 1.], [0, 0, 1], [0, 0, -1]])
    radial = frames(tangents)
    assert_orthonormal(tangents, radial)
    np.testing.assert_allclose(radial[:, 0], [[0, 1, 0]] * 3, atol=1e-12)
    for directions in (np.array([[0., 0, 0]]), np.array([[float("nan"), 0, 1.]])):
        try:
            frames(directions)
        except ValueError:
            continue
        raise AssertionError("Invalid tangent accepted")


check_right_angle()
check_seeded_bends()
check_degenerate_cases()
