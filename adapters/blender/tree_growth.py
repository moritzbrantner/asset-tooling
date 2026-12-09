"""A tree grown season by season (asset-tooling#1039): Palubicki et al. 2009's self-organizing tree model.

The skeleton is a history, not a branching recipe. Each season:

1. **Light.** Every leafy shoot (born in the last ``leafYears`` seasons) casts a shadow down a pyramid of voxels
   beneath it (shadow propagation: ``shadow`` at its own voxel, falling by ``falloff`` per voxel down, ``depth`` voxels
   deep), so each bud's light is the sky minus the shadow of the shoots above it, and its best direction is down the
   shadow's gradient, towards the light.
2. **Vigour.** Light gathers from the buds to the foot (basipetal), and the foot's vigour (``vigour`` times its light)
   flows back out (acropetal, Borchert and Honda's allocation): at every node the main axis takes ``apical`` of it,
   weighted by the light each side gathered, the lateral the rest. Apical control is stronger on the trunk while the
   tree is young (``leader`` for ``leaderYears``), so a species can grow a leader and then spread.
3. **Bud fates.** A bud with vigour of at least one grows a shoot of that many internodes (at most ``flush``), each
   ``internode`` long, turning from its bud's direction towards the light (``phototropism``) and up or down
   (``gravitropism``, the trunk's own ``trunkTropism``), with seeded jitter; every node sets a lateral bud by
   phyllotaxis (``divergence`` degrees round the shoot from the last, ``angle`` from it). Lateral buds break no
   sooner than the season after they were set (apical dominance) and die after ``budLife`` seasons asleep. A bud
   in the dark, or outside the species' space (an optional envelope), gets no vigour.
4. **Shedding.** A lateral branch whose light per internode falls below ``shed`` dies. Its first ``stub`` metres stay
   as a dead stub for ``stubYears`` seasons, then fall, leaving a scar the wood grows over.
5. **Wood.** Radii follow the pipe model from the leaf area each internode carries (``tip`` at a leafy shoot,
   ``pipe`` the exponent), and never shrink: a shed branch's pipes stay in the trunk.
6. **Load.** Every internode bends under the weight beyond it (wood and leaves), by its lever over its stiffness
   (radius to the fourth), ``sag`` times, at most ``sagMax`` radians a season. New growth turns up again, so limbs
   arch, and the bend stays as the wood sets.

Every internode records the season it grew in, so the wood knows its age (bark by age, the scars, the collars). The
growth stages are the same seed grown for fewer or more seasons (``years``). Coordinates: metres, Z up, the trunk's
foot at the origin. Deterministic: numpy's ``RandomState(seed)`` and fixed iteration orders, no hashing of objects.

Only numpy and the standard library: the recipe loads this file as a declared input (``growth``).
"""
import math

import numpy as np

UP = np.array([0.0, 0.0, 1.0])
ALIVE, STUB, GONE = 0, 1, 2
PARAMS = ("years", "internode", "flush", "vigour", "apical", "leader", "leaderYears", "shadow", "falloff", "depth",
          "phototropism", "gravitropism", "trunkTropism", "inertia", "jitter", "divergence", "angle", "budLife", "shed",
          "stub", "stubYears", "tip", "pipe", "sag", "sagMax", "leafYears", "clearBole")


def check(params):
    """``params`` holds exactly ``PARAMS``, each a number."""
    missing = [key for key in PARAMS if key not in params]
    extra = [key for key in params if key not in PARAMS]
    if missing or extra:
        raise ValueError(f"tree growth: missing {missing}, unknown {extra}")
    for key in PARAMS:
        if type(params[key]) not in (int, float):
            raise ValueError(f"tree growth: {key} is a number")


def rotate(vectors, axes, angles):
    """Rodrigues: ``vectors`` (n, 3) about unit ``axes`` (n, 3) by ``angles`` (n)."""
    c, s = np.cos(angles)[:, None], np.sin(angles)[:, None]
    return vectors * c + np.cross(axes, vectors) * s + axes * (np.sum(axes * vectors, 1) * (1 - c[:, 0]))[:, None]


def unit(v):
    n = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.maximum(n, 1e-12)


def perpendicular(d):
    """A unit vector perpendicular to each row of ``d``."""
    p = np.cross(d, UP)
    flat = np.linalg.norm(p, axis=1) < 1e-4
    p[flat] = np.cross(d[flat], np.array([1.0, 0.0, 0.0]))
    return unit(p)


class Tree:
    """The tree as structure-of-arrays over internodes, in growth order (a parent always before its children)."""

    def __init__(self, capacity=4096):
        self.n = 0
        self.capacity = 0
        self.arrays = {"parent": (np.int32, ()), "depth": (np.int32, ()), "dir": (np.float64, (3,)), "length": (np.float64, ()),
                       "born": (np.int32, ()), "order": (np.int32, ()), "lateral": (np.bool_, ()), "radius": (np.float64, ()),
                       "state": (np.int8, ()), "main": (np.int32, ()), "side": (np.int32, ()), "budDir": (np.float64, (3,)),
                       "budBorn": (np.int32, ()), "budAlive": (np.bool_, ()), "tipAlive": (np.bool_, ()), "azimuth": (np.float64, ()),
                       "stubUntil": (np.int32, ()), "limb": (np.int32, ()), "start": (np.float64, (3,)), "end": (np.float64, (3,))}
        self.grow_to(capacity)

    def grow_to(self, capacity):
        if capacity <= self.capacity:
            return
        capacity = max(capacity, self.capacity * 2)
        for name, (dtype, shape) in self.arrays.items():
            fresh = np.zeros((capacity, *shape), dtype=dtype)
            if self.capacity:
                fresh[:self.n] = getattr(self, name)[:self.n]
            setattr(self, name, fresh)
        self.capacity = capacity

    def add(self, count):
        """Room for ``count`` more internodes; their indices."""
        self.grow_to(self.n + count)
        first = self.n
        self.n += count
        index = np.arange(first, self.n)
        self.main[index] = -1
        self.side[index] = -1
        self.limb[index] = -1
        return index

    def view(self, name):
        return getattr(self, name)[:self.n]


def levels(tree, live):
    """Internode indices of ``live`` grouped by depth, shallowest first."""
    depth = tree.view("depth")
    index = np.nonzero(live)[0]
    order = np.argsort(depth[index], kind="stable")
    index = index[order]
    cuts = np.nonzero(np.diff(depth[index]))[0] + 1
    return np.split(index, cuts)


def place(tree):
    """Every live internode's start and end from its parent's end and its own direction and length."""
    live = tree.view("state") != GONE
    for group in levels(tree, live):
        parents = tree.parent[group]
        root = parents < 0
        starts = np.where(root[:, None], 0.0, tree.end[np.maximum(parents, 0)])
        tree.start[group] = starts
        tree.end[group] = starts + tree.dir[group] * tree.length[group, None]


class Light:
    """Shadow propagation (Palubicki et al. 2009, section 4.2) over a voxel grid of the season's leafy shoots."""

    def __init__(self, points, voxel, shadow, falloff, depth):
        self.voxel, self.shadow = voxel, shadow
        self.depth = int(depth)
        lo = points.min(0) - voxel * (self.depth + 2)
        hi = points.max(0) + voxel * 3
        self.lo = lo
        dims = np.ceil((hi - lo) / voxel).astype(int) + 1
        cells = self.cell(points)
        counts = np.zeros(dims, dtype=np.float64)
        np.add.at(counts, tuple(cells.T), 1.0)
        field = np.zeros_like(counts)
        for q in range(self.depth + 1):
            weight = shadow * falloff ** (-q)
            box = self.box(counts, q)
            if q:
                field[:, :, :-q] += weight * box[:, :, q:]
            else:
                field += weight * box
        self.field = field

    @staticmethod
    def box(grid, q):
        """Each voxel's sum over the (2q+1)^2 square of voxels around it in its own layer."""
        if q == 0:
            return grid
        padded = np.pad(grid, ((q + 1, q), (q + 1, q), (0, 0)))
        summed = padded.cumsum(0).cumsum(1)
        w = 2 * q + 1
        return summed[w:, w:] - summed[:-w, w:] - summed[w:, :-w] + summed[:-w, :-w]

    def cell(self, points):
        return np.clip(np.floor((points - self.lo) / self.voxel).astype(int), 0, None)

    def at(self, points):
        """Shadow at ``points`` (the voxel each falls in; outside the grid there is none)."""
        cells = self.cell(points)
        dims = np.array(self.field.shape)
        inside = np.all(cells < dims, 1)
        out = np.zeros(len(points))
        c = cells[inside]
        out[inside] = self.field[c[:, 0], c[:, 1], c[:, 2]]
        return out

    def towards(self, points):
        """The direction of least shadow at ``points``: down the shadow's gradient, leaning a little to the sky."""
        h = self.voxel
        grad = np.zeros((len(points), 3))
        for k in range(3):
            offset = np.zeros(3)
            offset[k] = h
            grad[:, k] = self.at(points + offset) - self.at(points - offset)
        return unit(-grad + UP * 0.25 * self.shadow)


def seed_tree(p):
    """A seedling: one upright internode with its terminal bud."""
    tree = Tree()
    index = tree.add(1)[0]
    tree.parent[index], tree.depth[index] = -1, 0
    tree.dir[index], tree.length[index] = UP, p["internode"]
    tree.born[index], tree.order[index], tree.state[index] = 0, 0, ALIVE
    tree.tipAlive[index], tree.budAlive[index] = True, False
    tree.radius[index] = p["tip"]
    return tree


def lateral_dir(d, azimuth, angle):
    """A lateral bud's direction: ``angle`` radians off the shoot ``d``, at ``azimuth`` round it (0 along the shoot's
    horizontal side, so a distichous species' sprays lie flat)."""
    p1 = perpendicular(d)
    p2 = np.cross(d, p1)
    side = p1 * np.cos(azimuth)[:, None] + p2 * np.sin(azimuth)[:, None]
    return unit(d * np.cos(angle) + side * np.sin(angle))


def gather(tree, light_of_tip, light_of_bud, live):
    """Basipetal: the light each internode's main side, lateral side and whole subtree gathers."""
    n = tree.n
    main_q, side_q, total = np.zeros(n), np.zeros(n), np.zeros(n)
    for group in reversed(levels(tree, live)):
        m, s = tree.main[group], tree.side[group]
        main_q[group] = np.where(m >= 0, total[np.maximum(m, 0)], light_of_tip[group])
        side_q[group] = np.where(s >= 0, total[np.maximum(s, 0)], light_of_bud[group])
        total[group] = main_q[group] + side_q[group]
    return main_q, side_q, total


def allocate(tree, main_q, side_q, total, p, year, live):
    """Acropetal: the foot's vigour split at every node, ``apical`` (``leader`` on a young trunk) to the main axis."""
    n = tree.n
    vigour = np.zeros(n)
    tip_v, bud_v = np.zeros(n), np.zeros(n)
    roots = np.nonzero(live & (tree.view("parent") < 0))[0]
    vigour[roots] = p["vigour"] * total[roots]
    young = year <= p["leaderYears"]
    for group in levels(tree, live):
        lam = np.where((tree.order[group] == 0) & young, p["leader"], p["apical"])
        qm, ql = main_q[group], side_q[group]
        denom = lam * qm + (1 - lam) * ql
        share = np.where(denom > 1e-12, lam * qm / np.maximum(denom, 1e-12), 0.0)
        vm = vigour[group] * share
        vl = vigour[group] - vm
        m, s = tree.main[group], tree.side[group]
        has_m, has_s = m >= 0, s >= 0
        vigour[m[has_m]] = vm[has_m]
        vigour[s[has_s]] = vl[has_s]
        tip_v[group[~has_m]] = vm[~has_m]
        bud_v[group[~has_s]] = vl[~has_s]
    return tip_v, bud_v


def grow(params, seed, envelope=None, snapshots=()):
    """Grow ``params``' species from ``seed`` for ``params["years"]`` seasons. ``envelope`` (optional): a function of
    points (n, 3) giving 1 inside the species' space and less towards and beyond its edge, at the tree's final size,
    scaled by the season's share of the years. Returns the final ``Tree`` (with ``year``, ``scars`` and ``stages``:
    copies of the tree after each season in ``snapshots``)."""
    check(params)
    p = dict(params)
    rng = np.random.RandomState(seed)
    tree = seed_tree(p)
    tree.scars = []
    tree.stages = {}
    years = int(p["years"])
    angle = math.radians(p["angle"])
    divergence = math.radians(p["divergence"])
    for year in range(1, years + 1):
        place(tree)
        state = tree.view("state")
        live = state != GONE
        alive = state == ALIVE
        born = tree.view("born")
        leafy = alive & (born > year - 1 - p["leafYears"])
        ends = tree.view("end")
        light = Light(ends[leafy | (alive & tree.view("tipAlive"))], p["internode"], p["shadow"], p["falloff"], p["depth"])
        exposure = np.clip(1.0 - (light.at(ends) - p["shadow"]), 0.0, 1.0)
        if envelope is not None:
            exposure *= envelope(ends, year / years)
        tips = alive & tree.view("tipAlive") & (tree.view("main") < 0)
        buds = alive & tree.view("budAlive") & (tree.view("side") < 0)
        # A lateral bud breaks no sooner than the season after it was set.
        ready = buds & (tree.view("budBorn") < year)
        # Lateral buds on the trunk below the clear bole never break once the tree is past its youth.
        height = ends[:, 2].max()
        low = (tree.view("order") == 0) & (ends[:, 2] < p["clearBole"] * height) & (year > p["leaderYears"])
        ready &= ~low
        light_tip = np.where(tips, exposure, 0.0)
        light_bud = np.where(ready, exposure, 0.0)
        main_q, side_q, total = gather(tree, light_tip, light_bud, live & (state == ALIVE))
        tip_v, bud_v = allocate(tree, main_q, side_q, total, p, year, live & (state == ALIVE))
        grow_shoots(tree, p, rng, light, year, tips, ready, tip_v, bud_v, angle, divergence)
        # Lateral buds that slept too long die; so do buds in the dark.
        tree.budAlive[:tree.n] &= ~((tree.budBorn[:tree.n] < year - p["budLife"]) & (tree.side[:tree.n] < 0))
        shed(tree, p, year, light, exposure_of(tree, light, p, envelope, year / years))
        thicken(tree, p, year)
        place(tree)
        sag(tree, p)
        if year in snapshots:
            place(tree)
            tree.stages[year] = copy_tree(tree)
    place(tree)
    tree.year = years
    return tree


def exposure_of(tree, light, p, envelope, share):
    ends = tree.view("end")
    exposure = np.clip(1.0 - (light.at(ends) - p["shadow"]), 0.0, 1.0)
    if envelope is not None:
        exposure *= envelope(ends, share)
    return exposure


def grow_shoots(tree, p, rng, light, year, tips, buds, tip_v, bud_v, angle, divergence):
    """Every bud with vigour of at least one grows its shoot this season."""
    starts = []
    for index in np.nonzero(tips & (tip_v >= 1.0))[0]:
        starts.append((index, False, tip_v[index]))
    for index in np.nonzero(buds & (bud_v >= 1.0))[0]:
        starts.append((index, True, bud_v[index]))
    starts.sort(key=lambda item: (item[1], item[0]))
    for index, is_lateral, vigour in starts:
        count = int(min(p["flush"], math.floor(vigour)))
        if is_lateral:
            direction = tree.budDir[index].copy()
            order = tree.order[index] + 1
            tree.budAlive[index] = False
        else:
            direction = tree.dir[index].copy()
            order = tree.order[index]
            tree.tipAlive[index] = False
        parent = index
        position = tree.end[index].copy()
        azimuth = rng.uniform(0, math.tau) if is_lateral else tree.azimuth[index]
        limb = tree.limb[index] if not is_lateral or tree.order[index] > 0 else -2
        for k in range(count):
            towards = light.towards(position[None])[0]
            tropism = p["trunkTropism"] if order == 0 else p["gravitropism"]
            jitter = rng.normal(size=3) * p["jitter"]
            d = direction * p["inertia"] + towards * p["phototropism"] + UP * tropism + jitter
            d /= max(1e-9, np.linalg.norm(d))
            new = tree.add(1)[0]
            tree.parent[new], tree.depth[new] = parent, tree.depth[parent] + 1
            tree.dir[new], tree.length[new] = d, p["internode"] * rng.uniform(0.85, 1.15)
            tree.born[new], tree.order[new], tree.state[new] = year, order, ALIVE
            tree.lateral[new] = is_lateral and k == 0
            tree.radius[new] = p["tip"]
            azimuth = azimuth + divergence + rng.uniform(-0.15, 0.15)
            tree.azimuth[new] = azimuth
            tree.budDir[new] = lateral_dir(d[None], np.array([azimuth]), angle + rng.uniform(-0.12, 0.12))[0]
            tree.budBorn[new], tree.budAlive[new] = year, True
            tree.tipAlive[new] = k == count - 1
            tree.limb[new] = new if limb == -2 else limb
            if k == 0 and limb == -2:
                limb = new
            if k == 0 and is_lateral:
                tree.side[parent] = new
            else:
                tree.main[parent] = new
            tree.start[new] = position
            position = position + d * tree.length[new]
            tree.end[new] = position
            parent = new
            direction = d


def subtree(tree, root):
    """``root`` and every internode below it (growth order keeps children after parents)."""
    out, stack = [], [root]
    while stack:
        i = stack.pop()
        out.append(i)
        for child in (tree.main[i], tree.side[i]):
            if child >= 0 and tree.state[child] != GONE:
                stack.append(child)
    return out


def shed(tree, p, year, light, exposure):
    """Self-pruning: a lateral branch gathering less than ``shed`` light per internode dies, leaving a stub of its first
    ``stub`` metres for ``stubYears`` seasons; a stub's time up, it falls and leaves a scar."""
    state = tree.view("state")
    # Stubs whose time is up fall.
    for index in np.nonzero((state == STUB) & (tree.view("stubUntil") <= year) & tree.view("lateral"))[0]:
        parent = tree.parent[index]
        tree.scars.append({"at": tree.start[index].copy(), "dir": tree.dir[index].copy(), "radius": float(tree.radius[index]),
                           "year": int(year), "parent": int(parent)})
        for i in subtree(tree, index):
            tree.state[i] = GONE
        tree.side[parent] = -1
    alive = tree.view("state") == ALIVE
    leafy = alive & (tree.view("born") > year - 1 - p["leafYears"])
    q = np.where(leafy, exposure, 0.0)
    count = alive.astype(float)
    total_q, total_n = q.copy(), count.copy()
    for group in reversed(levels(tree, alive)):
        for child_of in ("main", "side"):
            c = getattr(tree, child_of)[group]
            ok = c >= 0
            total_q[group[ok]] += total_q[c[ok]] * alive[c[ok]]
            total_n[group[ok]] += total_n[c[ok]] * alive[c[ok]]
    roots = np.nonzero(alive & tree.view("lateral") & (tree.view("born") < year - 1))[0]
    dead = set()
    for index in roots:
        if index in dead or tree.state[index] != ALIVE:
            continue
        if total_q[index] / max(1.0, total_n[index]) >= p["shed"]:
            continue
        members = subtree(tree, index)
        dead.update(members)
        # The stub: the branch's first ``stub`` metres along its main axis, dead.
        keep, run, i = [], 0.0, index
        while i >= 0 and run < p["stub"] and tree.radius[i] > p["tip"] * 1.6:
            keep.append(i)
            run += tree.length[i]
            i = tree.main[i]
        for member in members:
            tree.state[member] = GONE
        for member in keep:
            tree.state[member] = STUB
            tree.stubUntil[member] = year + int(p["stubYears"])
            tree.side[member] = -1
            tree.budAlive[member] = tree.tipAlive[member] = False
        if keep:
            tree.main[keep[-1]] = -1
        else:
            tree.side[tree.parent[index]] = -1
            tree.scars.append({"at": tree.start[index].copy(), "dir": tree.dir[index].copy(), "radius": float(tree.radius[index]),
                               "year": int(year), "parent": int(tree.parent[index])})


def thicken(tree, p, year):
    """Pipe-model radii from the leaf area each internode carries, never shrinking."""
    state = tree.view("state")
    alive = state == ALIVE
    live = state != GONE
    leafy = alive & (tree.view("born") > year - 1 - p["leafYears"])
    area = leafy.astype(float)
    for group in reversed(levels(tree, live)):
        for child_of in ("main", "side"):
            c = getattr(tree, child_of)[group]
            ok = c >= 0
            area[group[ok]] += area[c[ok]]
    radius = p["tip"] * np.maximum(area, 1.0) ** (1.0 / p["pipe"])
    tree.radius[:tree.n] = np.where(live, np.maximum(tree.view("radius"), radius), tree.view("radius"))


def sag(tree, p):
    """Bend every internode under the weight beyond it: by its lever (the load's horizontal reach from its start) times
    the load over its stiffness (radius^4), ``sag`` times, at most ``sagMax`` radians; the whole subtree turns about
    the internode's start, down."""
    if p["sag"] <= 0:
        return
    state = tree.view("state")
    live = state != GONE
    r = tree.view("radius")
    mass = np.where(live, r * r * tree.view("length") * 1e3, 0.0)
    mass += np.where(state == ALIVE, 0.02, 0.0)  # leaves and buds
    mid = (tree.view("start") + tree.view("end")) / 2
    total, moment = mass.copy(), mass[:, None] * mid
    for group in reversed(levels(tree, live)):
        for child_of in ("main", "side"):
            c = getattr(tree, child_of)[group]
            ok = c >= 0
            total[group[ok]] += total[c[ok]]
            moment[group[ok]] += moment[c[ok]]
    centre = moment / np.maximum(total, 1e-12)[:, None]
    lever = centre - tree.view("start")
    lever[:, 2] = 0.0
    reach = np.linalg.norm(lever, axis=1)
    stiffness = (r / p["tip"]) ** 4
    angle = np.minimum(p["sag"] * total * reach / stiffness, p["sagMax"])
    axis = np.cross(UP, lever)
    axis_len = np.linalg.norm(axis, axis=1)
    bend = live & (axis_len > 1e-9) & (tree.view("order") > 0)
    axis = axis / np.maximum(axis_len, 1e-12)[:, None]
    # The subtree turns about each internode's start: compose rotations from the foot out, as a rotation vector sum
    # (small angles), so a branch's every descendant turns by the sum of its ancestors' bends.
    turn = np.where(bend[:, None], -axis * angle[:, None], 0.0)
    acc = np.zeros((tree.n, 3))
    for group in levels(tree, live):
        parents = tree.parent[group]
        acc[group] = np.where((parents >= 0)[:, None], acc[np.maximum(parents, 0)], 0.0) + turn[group]
    norm = np.linalg.norm(acc, axis=1)
    moved = norm > 1e-9
    idx = np.nonzero(moved)[0]
    tree.dir[idx] = unit(rotate(tree.dir[idx], acc[idx] / norm[idx, None], norm[idx]))
    tree.budDir[idx] = unit(rotate(tree.budDir[idx], acc[idx] / norm[idx, None], norm[idx]))
    # The bend sets: what was turned stays turned, so it is not applied again.


def copy_tree(tree):
    out = Tree(tree.n + 1)
    out.n = tree.n
    for name in tree.arrays:
        getattr(out, name)[:tree.n] = getattr(tree, name)[:tree.n]
    out.scars = [dict(s) for s in tree.scars]
    return out


def chains(tree):
    """The live wood as axes: each a list of internode indices, from the trunk's foot or a branch's first internode
    along its main children; trunk first, then by growth order. A chain's ``parent`` is the chain it forks from."""
    state = tree.view("state")
    out, of = [], {}
    starts = [i for i in range(tree.n) if state[i] != GONE and (tree.parent[i] < 0 or tree.side[tree.parent[i]] == i)]
    for s in starts:
        chain, i = [], s
        while i >= 0 and state[i] != GONE:
            chain.append(i)
            of[i] = len(out)
            i = tree.main[i]
        parent = tree.parent[s]
        out.append({"nodes": chain, "parent": of.get(parent, -1) if parent >= 0 else -1, "fork": int(parent)})
    return out
