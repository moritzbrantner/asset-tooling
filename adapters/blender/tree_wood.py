"""One fused wood surface for a grown tree (asset-tooling#1039): the skeleton as a signed distance field, meshed whole.

Every internode thick enough to be wood is a round cone (a capsule whose two ends have their own radii). A chain of
internodes (an axis: the trunk, a limb, a twig) is the union of its cones, so it runs on without a seam; a chain joins
the wood it grows from by a smooth minimum whose reach is ``collar`` times its own radius, so every fork swells into a
branch collar with no crease, overlap or seam. Roots run out and down from the trunk's foot and join it the same way,
much more softly (``flare``), so the foot spreads into buttresses below the ground; dead stubs keep their blunt ends
and every scar a shed branch left is a healed knob. The field is cut flat ``bury`` metres below the ground.

The bark is in the field too: each point takes its owning internode's flow coordinates (round its axis and along the
wood from the foot, continued from parent to child across every fork) and is pushed out by a tiling height (the bark
cell's own relief) times a depth that grows with the wood's age (smooth young shoots, deep furrows on old wood), faded
out inside a collar's blend. So the same UVs that place the tiling bark colour place its relief, and the high-to-low
bake carries both.

The field is evaluated in blocks of ``BLOCK`` voxels only near the wood, written into an OpenVDB level set (Blender's
bundled ``openvdb`` module), flood-filled inside and meshed by OpenVDB's volume-to-mesh (``adaptivity`` merges flat
areas). ``uv_of`` gives any points their owning internode and flow UVs again, for the meshed vertices.

Only numpy and ``openvdb``: the recipe loads this file as a declared input (``wood``). Metres, Z up.
"""
import math

import numpy as np

BLOCK = 16  # voxels per block edge


def round_cone(p, a, b, ra, rb):
    """Signed distance from points ``p`` (n, 3) to each round cone (a, b, ra, rb), as (n, m) (Quilez's sdRoundCone,
    the cone between two spheres), and the share ``t`` along each cone's axis of the nearest point."""
    ba = b - a  # (m, 3)
    l2 = np.maximum(np.sum(ba * ba, -1), 1e-12)  # (m,)
    # A cone whose one end sphere swallows the other is that sphere: clamp the smaller radius so it never does.
    rb = np.where(np.abs(ra - rb) * 1.0001 >= np.sqrt(l2), np.where(ra > rb, ra - np.sqrt(l2) * 0.999, rb), rb)
    ra = np.where(np.abs(ra - rb) * 1.0001 >= np.sqrt(l2), np.where(rb > ra, rb - np.sqrt(l2) * 0.999, ra), ra)
    rr = ra - rb
    a2 = np.maximum(l2 - rr * rr, 1e-12)
    il2 = 1.0 / l2
    pa = p[:, None, :] - a[None]  # (n, m, 3)
    y = np.sum(pa * ba[None], -1)  # (n, m)
    z = y - l2
    x2v = pa * l2[None, :, None] - y[..., None] * ba[None]
    x2 = np.sum(x2v * x2v, -1)
    y2 = y * y * l2
    z2 = z * z * l2
    k = np.sign(rr) * rr * rr * x2
    d_end = np.sqrt(x2 + z2) * il2 - rb
    d_start = np.sqrt(x2 + y2) * il2 - ra
    d_side = (np.sqrt(x2 * a2 * il2) + y * rr) * il2 - ra
    d = np.where(np.sign(z) * a2 * z2 > k, d_end, np.where(np.sign(y) * a2 * y2 < k, d_start, d_side))
    t = np.clip(y * il2, 0.0, 1.0)
    return d, t


CREASE = 0.04  # metres: at most this far either side of where two chains' flows meet, the bark's relief fades out


def _unit_directions(directions):
    """Normalize direction rows and return their lengths."""
    scale = np.max(np.abs(directions), axis=1)
    if not np.all(np.isfinite(scale)):
        raise ValueError("Wood directions must have finite lengths")
    if np.any(scale == 0):
        raise ValueError("Wood directions must have nonzero lengths")
    scaled = directions / scale[:, None]
    norm = np.linalg.norm(scaled, axis=1)
    with np.errstate(over="ignore"):
        length = scale * norm
    if not np.all(np.isfinite(length)):
        raise ValueError("Wood directions must have finite lengths")
    return scaled / norm[:, None], length


def smin(a, b, k):
    """Quilez's polynomial smooth minimum of ``a`` and ``b`` within ``k``, and how near each point is to the crease
    where the two meet (1 on it, 0 from a quarter of ``k`` or ``CREASE`` out), where the owning cone, and so the bark's
    flow, switches."""
    k = np.maximum(k, 1e-6)
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0.0, 1.0)
    width = np.minimum(0.25 * k, CREASE)
    return b + (a - b) * h - k * h * (1.0 - h), np.clip(1.0 - np.abs(a - b) / width, 0.0, 1.0)


class Wood:
    """The wood as round cones grouped into chains.

    ``cones``: arrays ``a``, ``b`` (m, 3), ``ra``, ``rb``, ``chain`` (its chain), ``s0`` (metres of wood from the foot to
    its start along its chain and the chains it grows from), ``age`` (seasons) and ``frame`` (m, 2, 3: two unit vectors
    across its axis, carried along its chain so the flow's U does not twist). ``chains``: per chain its ``collar`` (the
    smooth minimum's reach, metres) and ``repeats`` (bark repeats round it) and ``scale`` (bark repeats per metre along
    it). Chains are joined in order, so a chain comes after the wood it grows from.
    """

    def __init__(self, cones, chains, voxel, bury, relief=None, depth=None):
        self.c = cones
        self.chains = chains
        self.voxel = voxel
        self.bury = bury
        self.relief = relief  # (size, size) tileable height, mean 0, or None
        self.depth = depth  # per cone: the bark's relief in metres, or None
        self.unit, self.length = _unit_directions(cones["b"] - cones["a"])
        lo = np.minimum(cones["a"] - cones["ra"][:, None], cones["b"] - cones["rb"][:, None])
        hi = np.maximum(cones["a"] + cones["ra"][:, None], cones["b"] + cones["rb"][:, None])
        # A cone changes the field within its collar's reach of its own surface (a smooth minimum blends wherever the two
        # distances are that close) and the bark's relief; every block it can change must see it, or blocks disagree.
        self.reach = np.array([chains[c].get("reach", chains[c]["collar"]) for c in cones["chain"]]) + (0 if depth is None else depth) + 3 * voxel
        self.lo, self.hi = lo - self.reach[:, None], hi + self.reach[:, None]

    # ------------------------------------------------------------------ blocks

    def blocks(self):
        """Each block near the wood (its integer block coordinate) and the cones that reach into it."""
        if getattr(self, "_table", None) is not None:
            return self._table
        self._table = self._blocks()
        return self._table

    def _blocks(self):
        size = BLOCK * self.voxel
        half = size * math.sqrt(3) / 2
        table = {}
        for index in range(len(self.c["a"])):
            lo = np.floor(self.lo[index] / size).astype(int)
            hi = np.floor(self.hi[index] / size).astype(int)
            grid = np.stack(np.meshgrid(*[np.arange(lo[k], hi[k] + 1) for k in range(3)], indexing="ij"), -1).reshape(-1, 3)
            centres = (grid + 0.5) * size
            d, _t = round_cone(centres, self.c["a"][index:index + 1], self.c["b"][index:index + 1],
                               self.c["ra"][index:index + 1], self.c["rb"][index:index + 1])
            # Blocks deep inside the cone, or too far out, hold none of its surface.
            near = np.abs(d[:, 0]) < half + self.reach[index]
            for key in map(tuple, grid[near]):
                table.setdefault(key, []).append(index)
        return table

    # ------------------------------------------------------------------ the field

    def field(self, points, cones):
        """The fused wood's signed distance at ``points`` from ``cones`` (indices, in chain order), with each point's
        owning cone, its share along it and how far it is into a collar's blend."""
        a, b = self.c["a"][cones], self.c["b"][cones]
        d_all, t_all = round_cone(points, a, b, self.c["ra"][cones], self.c["rb"][cones])
        chain_of = self.c["chain"][cones]
        n = len(points)
        field = np.full(n, np.inf)
        owner = np.full(n, -1, dtype=np.int64)
        share = np.zeros(n)
        blend = np.zeros(n)
        order = np.argsort(chain_of, kind="stable")
        chain_sorted = chain_of[order]
        cuts = np.nonzero(np.diff(chain_sorted))[0] + 1
        for group in np.split(order, cuts):
            chain = chain_of[group[0]]
            d = d_all[:, group]
            best = np.argmin(d, 1)
            dc = d[np.arange(n), best]
            first = ~np.isfinite(field)
            fused, h = smin(np.where(first, dc, field), dc, self.chains[chain]["collar"])
            take = dc < field
            owner = np.where(take, cones[group][best], owner)
            share = np.where(take, t_all[np.arange(n), group[best]], share)
            blend = np.where(first, 0.0, np.maximum(blend, h))
            field = np.where(first, dc, fused)
        field = np.maximum(field, -(points[:, 2] + self.bury))
        return field, owner, share, blend

    def frame_of(self, cones):
        """Return the axis and both radial unit vectors for each straight cone.

        At each joint, the shortest rotation carrying the old axis to the next carries the ring phase with it.
        """
        frame = self.c["frame"][cones]
        return self.unit[cones], frame[:, 0], frame[:, 1]

    def coords(self, points, cones):
        """``points`` round and along ``cones``: the angle in turns (0..1) in the cone's frame (``frame_of``);
        how far along the cone's axis (metres, unclamped); and the share along it (0..1)."""
        a = self.c["a"][cones]
        length = self.length[cones]
        unit, f0, f1 = self.frame_of(cones)
        along = np.sum((points - a) * unit, 1)
        share = np.clip(along / length, 0.0, 1.0)
        q = points - a - unit * along[:, None]
        angle = np.arctan2(np.sum(q * f1, 1), np.sum(q * f0, 1)) / math.tau % 1.0
        return angle, along, share

    def flow_of(self, cones, angle, along):
        """Flow UVs (TEXCOORD_0) at ``angle`` (turns) and ``along`` (metres) on ``cones``: U round the axis
        (``repeats`` per turn), V along the wood from the foot (``scale`` per metre, continued across forks)."""
        chain = self.c["chain"][cones]
        repeats = np.array([c["repeats"] for c in self.chains])[chain]
        scale = np.array([c["scale"] for c in self.chains])[chain]
        return angle * repeats, (self.c["s0"][cones] + along) * scale

    def flow(self, points, owner, share=None):
        """Flow coordinates of ``points`` on their owning cones (``coords``, ``flow_of``), along clamped to the cone."""
        angle, along, share = self.coords(points, owner)
        return self.flow_of(owner, angle, share * self.length[owner])

    def height(self, u, v):
        """The tiling relief at ``u``, ``v`` (bilinear)."""
        size = self.relief.shape[0]
        x, y = (u % 1.0) * size - 0.5, (v % 1.0) * size - 0.5
        x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
        fx, fy = x - x0, y - y0
        x0, y0, x1, y1 = x0 % size, y0 % size, (x0 + 1) % size, (y0 + 1) % size
        r = self.relief
        return (r[y0, x0] * (1 - fx) * (1 - fy) + r[y0, x1] * fx * (1 - fy) + r[y1, x0] * (1 - fx) * fy + r[y1, x1] * fx * fy)

    def evaluate(self, points, cones):
        field, owner, share, blend = self.field(points, cones)
        if self.relief is not None:
            ok = owner >= 0
            u, v = self.flow(points[ok], owner[ok], share[ok])
            depth = self.depth[owner[ok]] * (1.0 - blend[ok]) ** 2
            field[ok] -= depth * self.height(u, v)
        return field

    # ------------------------------------------------------------------ meshing

    def mesh(self, adaptivity=0.0, log=None):
        """The fused surface: vertices (n, 3) and faces (quads and triangles as lists), via an OpenVDB level set."""
        import openvdb

        band = 3.0 * self.voxel
        grid = openvdb.FloatGrid(band)
        grid.transform = openvdb.createLinearTransform(self.voxel)
        grid.gridClass = openvdb.GridClass.LEVEL_SET
        table = self.blocks()
        offsets = np.stack(np.meshgrid(*[np.arange(BLOCK)] * 3, indexing="ij"), -1).reshape(-1, 3)
        written = 0
        for key in sorted(table):
            cones = np.array(sorted(set(table[key])), dtype=np.int64)
            ijk = np.array(key) * BLOCK
            points = (ijk + offsets) * self.voxel
            values = self.evaluate(points, cones)
            if values.min() > band or values.max() < -band:
                if values.max() < -band:
                    grid.copyFromArray(np.full((BLOCK, BLOCK, BLOCK), -band, dtype=np.float32), tuple(int(x) for x in ijk))
                continue
            values = np.clip(values, -band, band).astype(np.float32).reshape(BLOCK, BLOCK, BLOCK)
            grid.copyFromArray(values, tuple(int(x) for x in ijk))
            written += 1
        if log:
            log(f"wood field: {len(table)} blocks near the wood, {written} on its surface")
        grid.signedFloodFill()
        points, triangles, quads = grid.convertToPolygons(0.0, adaptivity)
        return np.asarray(points, dtype=np.float64), np.asarray(triangles, dtype=np.int64), np.asarray(quads, dtype=np.int64)

    def owners(self, points):
        """Each point's owning cone and share along it (for the meshed vertices' flow and attributes)."""
        size = BLOCK * self.voxel
        table = self.blocks()
        keys = np.floor(points / size).astype(int)
        owner = np.full(len(points), -1, dtype=np.int64)
        share = np.zeros(len(points))
        order = np.lexsort(keys.T[::-1])
        sorted_keys = keys[order]
        cuts = np.nonzero(np.any(np.diff(sorted_keys, axis=0) != 0, 1))[0] + 1
        everything = np.arange(len(self.c["a"]))
        for group in np.split(order, cuts):
            key = tuple(keys[group[0]])
            cones = np.array(sorted(set(table.get(key, []))), dtype=np.int64)
            if not len(cones):
                cones = everything
            _f, o, t, _b = self.field(points[group], cones)
            owner[group], share[group] = o, t
        return owner, share


def frames(directions):
    """Unit vectors across each direction (m, 2, 3), carried by the shortest rotation at each joint."""
    if not len(directions):
        return np.zeros((0, 2, 3))
    directions, _length = _unit_directions(np.asarray(directions, dtype=np.float64))
    out = np.zeros((len(directions), 2, 3))
    d0 = directions[0]
    n = np.cross(d0, [0.0, 0.0, 1.0])
    if np.linalg.norm(n) < 1e-4:
        n = np.cross(d0, [1.0, 0.0, 0.0])
    n /= np.linalg.norm(n)
    out[0, 0], out[0, 1] = n, np.cross(d0, n)
    for i, (previous, current) in enumerate(zip(directions, directions[1:]), start=1):
        cosine = np.dot(previous, current)
        # Cross with the small difference (or sum) to retain the turn axis close to parallel or antiparallel.
        offset = current + previous if cosine < 0 else current - previous
        axis = np.cross(previous, offset)
        sine = math.hypot(*axis)
        if sine:
            axis /= sine
            # Rodrigues' rotation formula. Normalize the angle's sine and cosine together for roundoff.
            magnitude = math.hypot(sine, cosine)
            sin_turn, cos_turn = sine / magnitude, cosine / magnitude
            n = n * cos_turn + np.cross(axis, n) * sin_turn + axis * np.dot(axis, n) * (1 - cos_turn)
        # For an exact reversal use a half-turn about the previous normal, leaving that normal fixed.
        # For an unchanged direction use the identity. Remove accumulated roundoff from the rotated normal.
        b = np.cross(current, n)
        b /= np.linalg.norm(b)
        n = np.cross(b, current)
        out[i, 0], out[i, 1] = n, b
    return out
