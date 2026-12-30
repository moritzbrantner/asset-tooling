import { type Part, type Vec, box, brass, fit, oak, place, row, walnut } from "./stock.ts";

/** An axis-aligned area of a floor. X runs across the house, Y from the front to the back. */
export type Rect = { left: number; right: number; front: number; back: number };

// A person who is 1.8 m tall has to be out from under the ceiling before the third step. That sets
// the depth of a tread.
const lane = 0.84,
  going = 0.3,
  turn = 0.86,
  side = 0.08,
  slab = 0.28,
  rail = 0.86;

export function centred(width: number, length: number): Rect {
  return { left: -width / 2, right: width / 2, front: -length / 2, back: length / 2 };
}

/** The floor that is left round an opening. The strips on both sides keep their full depth. */
export function around(area: Rect, hole?: Rect): Rect[] {
  if (!hole) return [area];
  return [
    { ...area, right: hole.left },
    { ...area, left: hole.right },
    { left: hole.left, right: hole.right, front: area.front, back: hole.front },
    { left: hole.left, right: hole.right, front: hole.back, back: area.back },
  ].filter((r) => r.right - r.left > 0.001 && r.back - r.front > 0.001);
}

export function slabOver({ left, right, front, back }: Rect, low: number, high: number, label: string, finish: number) {
  return box(
    label,
    [right - left, back - front, high - low],
    [(left + right) / 2, (front + back) / 2, (low + high) / 2],
    finish,
  );
}

/** A rail along X on a level floor, centred on its origin. */
export function levelRail(span: number) {
  const posts = Math.max(1, Math.round(span / 0.25));
  return fit(
    "Landing rail",
    box("Handrail", [span, 0.086, 0.066], [0, 0, rail - 0.033], walnut),
    row(
      box("Baluster", [0.044, 0.044, rail - 0.03], [(span / posts - span) / 2, 0, (rail - 0.03) / 2], oak),
      posts,
      [span / posts, 0, 0],
    ),
  );
}

/**
 * Two flights with a half landing in the back right corner of a room. The upper flight ends above
 * the start of the lower one, so the same stairs can stand on every storey.
 * Heights are measured from the finished floor.
 */
export function staircase(width: number, length: number, rise: number) {
  const count = Math.ceil(rise / 0.38),
    step = rise / (2 * count),
    run = (count - 1) * going,
    half = count * step;
  const left = width / 2 - 2 * (lane + side),
    front = length / 2 - run - turn;
  if (left + width / 2 < 1.2 || front + length / 2 < 1.2) {
    throw new Error("Leave 1.2 m of floor beside and in front of the stairs");
  }
  const hole: Rect = { left: left + side, right: width / 2, front, back: length / 2 };
  const cheek = left + side / 2,
    spine = cheek + lane + side,
    up = cheek + (side + lane) / 2,
    on = spine + (side + lane) / 2;
  const landing = front + run;
  const slope = Math.atan2(step, going),
    slant = Math.hypot(run, run * (step / going));
  // The first flight climbs to the back, the second one returns to the front.
  const lower = Array.from({ length: count - 1 }, (_, i) => ({
    y: front + (i + 0.5) * going,
    top: (i + 1) * step,
    above: (2 * count - 1 - i) * step,
  }));

  const sloped = (label: string, x: number, thickness: number, z: number, finish: number) =>
    box(label, [x, slant + 0.05, thickness], [0, run / 2, (run / 2) * (step / going) + z], finish, [slope, 0, 0]);
  const flight = fit(
    "Flight",
    row(box("Tread", [lane, going + 0.03, 0.045], [0, going / 2 - 0.015, step - 0.0225], oak), count - 1, [
      0,
      going,
      step,
    ]),
    row(box("Riser", [lane, 0.028, step - 0.045], [0, 0.014, (step - 0.045) / 2], walnut), count - 1, [
      0,
      going,
      step,
    ]),
    sloped("Soffit", lane, 0.03, -0.075, oak),
  );
  const banister = fit(
    "Banister",
    sloped("String", side + 0.016, 0.24, step / 2, walnut),
    sloped("Handrail", 0.086, 0.066, step / 2 + rail - 0.033, walnut),
    row(box("Baluster", [0.044, 0.044, rail - 0.03], [0, going / 2, step + (rail - 0.03) / 2], oak), count - 1, [
      0,
      going,
      step,
    ]),
  );
  function returning(part: Part, x: number) {
    return place(part, [x, landing, half], Math.PI);
  }
  function newel(x: number, y: number, low: number, high: number) {
    return box("Newel", [0.105, 0.105, high - low], [x, y, (low + high) / 2], walnut);
  }
  function board(x: number, y: number, low: number, high: number, depth = going) {
    return box("Stair board", [side - 0.02, depth - 0.006, high - low], [x, y, (low + high) / 2], oak);
  }

  /** One storey's climb. Nothing may stand under the upper flight where another one arrives there. */
  function climb(ground: boolean, clear: number) {
    const beneath = (top: number) => (ground ? 0 : top - slab);
    const pieces = [
      place(flight, [up, front, 0]),
      returning(flight, on),
      slabOver({ ...hole, front: landing }, half - 0.2, half, "Half landing", oak),
      place(banister, [cheek, front, 0]),
      returning(banister, spine),
      place(levelRail(turn - 0.05), [cheek, landing + (turn + 0.05) / 2, half], Math.PI / 2),
      row(board(cheek, landing + turn / 6, 0, half, turn / 3), 3, [0, turn / 3, 0]),
      newel(cheek, front + 0.053, 0, step + rail + 0.09),
      newel(cheek, landing + 0.053, 0, clear),
      newel(spine, landing + 0.053, beneath(half), half + step + rail + 0.09),
      newel(spine, front - 0.053, rise, rise + rail + 0.09),
      ...lower.flatMap(({ y, top, above }) => [
        board(cheek, y, 0, top - step / 2),
        board(spine, y, beneath(top), above - step / 2),
      ]),
    ];
    const solids = [
      slabOver({ ...hole, front: landing }, half - 0.2, half, "Half landing", oak),
      box("Stair guard", [side, turn, half + rail], [cheek, landing + turn / 2, (half + rail) / 2], oak),
    ];
    for (const { y, top, above } of lower) {
      for (const [x, z] of [
        [up, top],
        [on, above],
      ] as const) {
        solids.push(box("Stair tread", [lane, going, slab], [x, y, z - slab / 2], oak));
      }
      const low = beneath(top);
      solids.push(
        box("Stair guard", [side, going, top + rail], [cheek, y, (top + rail) / 2], oak),
        box("Stair guard", [side, going, above + rail - low], [spine, y, (above + rail + low) / 2], oak),
      );
    }
    if (ground) {
      const height = rise - step - slab;
      const size: Vec = [lane / 5 - 0.006, 0.05, height];
      pieces.push(
        fit(
          "Stair cupboard",
          row(box("Plank", size, [on - 0.4 * lane, front + 0.03, height / 2], oak), 5, [lane / 5, 0, 0]),
          row(box("Strap", [0.62, 0.03, 0.08], [on + 0.06, front - 0.004, 0.36], walnut), 2, [0, 0, 1.3]),
          box("Latch", [0.05, 0.05, 0.13], [on - 0.3, front - 0.01, 1.02], brass),
        ),
      );
      solids.push(box("Stair cupboard", [lane, 0.06, height], [on, front + 0.03, height / 2], oak));
    }
    return { display: fit("Staircase", ...pieces), solids };
  }

  /** The rail round the opening on the storey where the stairs end. */
  function guard() {
    const across = lane + side,
      deep = length / 2 - front;
    return {
      display: fit(
        "Stairwell rail",
        place(levelRail(across - 0.105), [up, front - 0.053, 0]),
        place(levelRail(deep + 0.053 - 0.07), [cheek, (front + length / 2 + 0.017) / 2, 0], Math.PI / 2),
        newel(cheek, front - 0.053, 0, rail + 0.09),
      ),
      solids: [
        box("Stair guard", [across, 0.09, rail], [up, front - 0.053, rail / 2], oak),
        box("Stair guard", [side, deep, rail], [cheek, front + deep / 2, rail / 2], oak),
      ],
    };
  }

  /** Points on the floor that lead up one storey, for a check with a character controller. */
  const route: Vec[] = [
    [up, front - 0.5, 0],
    [up, landing + turn / 2, half],
    [on, landing + turn / 2, half],
    [on, front - 0.5, rise],
  ];
  return { hole, climb, guard, route };
}
