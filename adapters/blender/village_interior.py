"""Floor plates, room dividers and stacked flights from the solved plan."""

if __package__:
    from . import floorplan
else:
    import floorplan


def build(deck, inside, plan, spec, level):
    height = spec.get("height", 3)
    entry = spec.get("entry", 0)
    pts = spec["footprint"]
    x, y = pts[entry]
    end = pts[(entry + 1) % 4]
    dx, dy = (end[0] - x) / plan.width, (end[1] - y) / plan.width

    def point(u, v, z):
        return x + dx * u - dy * v, y + dy * u + dx * v, z

    def box(a, b, c, d, low, high, material=1, mesh=inside):
        mesh.shared.clear()
        rings = [[point(u, v, z) for u, v in ((a, c), (b, c), (b, d), (a, d))] for z in (low, high)]
        for ring in rings:
            mesh.face(material, *ring)
        for k in range(4):
            mesh.face(material, rings[0][k - 1], rings[0][k], rings[1][k], rings[1][k - 1])

    w, d = plan.width, plan.depth
    left, right = 0.22, w - 0.22
    if plan.flights:
        (flight,) = plan.flights
        a, b = flight.left, flight.right
        lo, hi = flight.bounds
        if level:
            # The stringer and upper deck share the same opening, including
            # after rotation, mirroring or a change of floor height.
            for u, v, s, t in [(0, w, 0, lo), (0, w, hi, d), (0, a, lo, hi), (b, w, lo, hi)]:
                box(u, v, s, t, -0.16, 0, 3, deck)
        if level < spec["storeys"] - 1:
            count = floorplan.tread_count(height)
            rise = height / count
            for i in range(count):
                y0 = flight.start + (flight.end - flight.start) * i / count
                y1 = flight.start + (flight.end - flight.start) * (i + 1) / count
                s, t = sorted((y0, y1))
                box(a, b, s, t, max(0, (i - 1) * rise), (i + 1) * rise)
                # Contrast the leading edge without overlapping the next tread.
                box(
                    a,
                    b,
                    min(y0, 0.92 * y0 + 0.08 * y1),
                    max(y0, 0.92 * y0 + 0.08 * y1),
                    (i + 1) * rise - 0.04,
                    (i + 1) * rise + 0.002,
                    3,
                )
        # Keep each landing open. The spine guards the void and meets each divider.
        if a < 1:
            left = b + 0.13
            box(b, left, lo, hi, 0, height - 0.16, 0)
        else:
            right = a - 0.13
            box(right, a, lo, hi, 0, height - 0.16, 0)
        if level == spec["storeys"] - 1:
            v = flight.start
            for u in (a + 0.055, b - 0.055):
                box(u - 0.045, u + 0.045, v - 0.045, v + 0.045, 0, 1)
            box(a, b, v - 0.055, v + 0.055, 0.94, 1.05)
            box(a, b, v - 0.035, v + 0.035, 0.46, 0.54)

    for split in plan.divisions:
        middle = w / 2
        l, r = left, right
        # Stop short of the stair lane on both landings, including after resizing.
        if plan.flights and not lo - floorplan.LANDING - 0.07 <= split <= hi + floorplan.LANDING + 0.07:
            l, r = 0.22, w - 0.22
        for a, b in ((l, middle - 0.66), (middle + 0.66, r)):
            box(a, b, split - 0.07, split + 0.07, 0, height - 0.16, 0)
        box(middle - 0.66, middle + 0.66, split - 0.07, split + 0.07, 2.32, height - 0.16, 0)
        for u in (middle - 0.66, middle + 0.66):
            box(u - 0.065, u + 0.065, split - 0.1, split + 0.1, 0, 2.32)
        box(middle - 0.78, middle + 0.78, split - 0.1, split + 0.1, 2.32, 2.46)
