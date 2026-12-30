import { quarter } from "./details.ts";
import { type Rect, around, centred, levelRail, slabOver } from "./stairs.ts";
import { type Vec, box, brass, fit, iron, oak, place, row, stone, walnut } from "./stock.ts";

/** A gable roof: half its span between the walls, its rise and its angle. */
export type Pitch = { half: number; rise: number; angle: number };

export function pitchOf(span: number, alpine: boolean): Pitch {
  const half = span / 2,
    rise = half * (alpine ? 0.52 : 1.12);
  return { half, rise, angle: Math.atan2(rise, half) };
}

/** The purlins under a slope, by the slope's own axes: X along the ridge, Y down the slope, Z outward. */
export const purlin = { first: 0.28, high: 0.166, thick: 0.196, under: 0.158 };

/** Where the chimney passes through a roof, and how high its stack starts. */
export function chimneyAt({ half, rise }: Pitch, depth: number, lined: boolean): Vec {
  return [half * 0.54, depth * 0.23, Math.max(lined ? -0.19 : -1.1, rise * 0.46 - 1.1)];
}

const person = 1.8,
  // The attic floor lies this far below the top of the walls.
  sunk = 0.05,
  // The boards under the slopes, from their upper to their lower face.
  lined = [0.08, 0.12] as const,
  going = 0.054,
  wide = 0.72,
  rail = 0.86;

/**
 * A room under a gable roof, with a hatch and a loft ladder below its ridge. Undefined where a person
 * who is 1.8 m tall cannot stand there. Heights are measured from the top of the walls.
 */
export function attic(
  { width, length, depth }: { width: number; length: number; depth: number },
  pitch: Pitch,
  { floor, ceiling, back }: { floor: number; ceiling: number; back: number },
) {
  const { half, rise, angle } = pitch;
  const top = -sunk;
  // The lowest corner of the first purlin beside the ridge, and the slope's boards beside a shoulder.
  const beam =
    rise -
    (purlin.first + purlin.high / 2) * Math.sin(angle) -
    (purlin.under + purlin.thick / 2) * Math.cos(angle);
  const boards = (x: number) => rise * (1 - x / half) - lined[1] / Math.cos(angle);
  const head = Math.min(beam, boards(0.3)) - top;
  if (head < person) return undefined;

  // Treads as far apart as stairs, but steep. The hatch reaches back far enough for a head to clear it.
  const count = Math.ceil((top - floor) / 0.195),
    step = (top - floor) / count,
    run = (count - 1) * going,
    foot = back - run;
  const hole: Rect = { left: -wide / 2, right: wide / 2, front: foot - 0.52, back };
  const middle = (hole.front + hole.back) / 2,
    deep = hole.back - hole.front;

  /** The ladder and the frame of the hatch, as the room below shows them. */
  function ladder() {
    const lean = Math.atan2(step, going),
      reach = Math.hypot(run, run * (step / going)) + 0.95;
    const stile = box(
      "Ladder stile",
      [0.046, reach, 0.11],
      [0, foot + (reach / 2 - 0.06) * Math.cos(lean), floor + (reach / 2 - 0.06) * Math.sin(lean) + 0.05],
      walnut,
      [lean, 0, 0],
    );
    const frame = around({ left: hole.left - 0.07, right: hole.right + 0.07, front: hole.front - 0.07, back: back + 0.07 }, hole);
    return fit(
      "Loft ladder",
      row(place(stile, [-0.31, 0, 0]), 2, [0.62, 0, 0]),
      row(box("Ladder tread", [0.59, 0.1, 0.036], [0, foot + 0.05, floor + step - 0.018], oak), count - 1, [
        0,
        going,
        step,
      ]),
      ...frame.map((r) => slabOver(r, ceiling - 0.028, top + 0.004, "Hatch frame", walnut)),
    );
  }

  function room(finish: number, exterior: boolean) {
    const slope = half / Math.cos(angle),
      under = -(lined[0] + lined[1]) / 2;
    const purlins = Math.max(3, Math.round((slope - 0.1) / 0.93));
    const side = fit(
      "Attic slope",
      box("Slope boards", [length + 0.03, slope, lined[1] - lined[0]], [0, slope / 2, under], oak, undefined, 2.1),
      // The roof of the combined view brings its own purlins through the boards.
      ...(exterior
        ? []
        : [
            row(
              box(
                "Attic purlin",
                [length, purlin.high, purlin.thick],
                [0, purlin.first, -purlin.under],
                walnut,
              ),
              purlins,
              [0, (slope - 2 * purlin.first) / (purlins - 1), 0],
            ),
          ]),
    );
    const gable = place(
      box("Gable lining", [Math.SQRT2, 0.03, Math.SQRT2], [0, length / 2 + 0.025, 0], finish, [0, quarter / 2, 0]),
      [0, 0, 0],
      0,
      [half, 1, rise],
    );
    const [x, y, base] = chimneyAt(pitch, depth, true);
    // Up into the stack where there is a roof, and to the slope's near side where there is none.
    const breast = exterior ? Math.max(base, rise * 0.46 - 0.35) : boards(x - 0.35);
    const leaf = [wide - 0.02, deep - 0.02];
    const floors = around(centred(width, length), hole).map(({ left, right, front, back }) => {
      const n = Math.ceil((right - left) / 0.27),
        each = (right - left) / n;
      return row(
        box("Attic board", [each - 0.006, back - front, 0.024], [left + each / 2, (front + back) / 2, top - 0.012], oak),
        n,
        [each, 0, 0],
      );
    });
    return fit(
      "Attic",
      ...floors,
      place(side, [0, 0, rise], [-angle, 0, quarter]),
      place(side, [0, 0, rise], [-angle, 0, -quarter]),
      gable,
      place(gable, [0, -(length + 0.05), 0]),
      box("Chimney breast", [0.7, 0.71, breast - top], [x, y, (breast + top) / 2], stone),
      // The open leaf stands on its hinges beside the hatch.
      box("Hatch leaf", [0.036, leaf[1]!, leaf[0]!], [hole.left - 0.03, middle, top + leaf[0]! / 2], oak),
      row(box("Hatch batten", [0.03, 0.09, leaf[0]! - 0.1], [hole.left - 0.063, hole.front + 0.2, top + leaf[0]! / 2], walnut), 2, [
        0,
        deep - 0.4,
        0,
      ]),
      row(box("Hatch hinge", [0.05, 0.11, 0.05], [hole.left - 0.012, hole.front + 0.2, top + 0.02], iron), 2, [0, deep - 0.4, 0]),
      box("Hatch ring", [0.03, 0.09, 0.09], [hole.left + 0.002, middle, top + leaf[0]! - 0.12], brass),
      place(levelRail(deep), [hole.right + 0.05, middle, top], quarter),
      place(levelRail(wide), [0.02, hole.front - 0.05, top]),
      box("Newel", [0.09, 0.09, rail + 0.07], [hole.right + 0.05, hole.front - 0.05, top + (rail + 0.07) / 2], walnut),
      box("Newel", [0.09, 0.09, rail + 0.07], [hole.right + 0.05, hole.back - 0.02, top + (rail + 0.07) / 2], walnut),
    );
  }

  /** Boxes that a person cannot enter. The slopes are stepped, on the safe side of the boards. */
  function solids() {
    const [x, y] = chimneyAt(pitch, depth, true),
      full = centred(2 * half, length + 0.36);
    const parts = [
      ...around(full, hole).map((r) => slabOver(r, ceiling, top, "Attic floor", oak)),
      ...Array.from({ length: count - 1 }, (_, i) =>
        box("Ladder tread", [0.6, going, step], [0, foot + (i + 0.5) * going, floor + (i + 0.5) * step], oak),
      ),
      box("Hatch rail", [0.06, deep, rail], [hole.right + 0.05, middle, top + rail / 2], oak),
      box("Hatch rail", [wide + 0.16, 0.06, rail], [0, hole.front - 0.05, top + rail / 2], oak),
      box("Hatch leaf", [0.06, deep, wide], [hole.left - 0.05, middle, top + wide / 2], oak),
      box("Chimney breast", [0.72, 0.73, head], [x, y, top + head / 2], stone),
      box("Ridge", [2 * half, length, 0.1], [0, 0, top + head + 0.05], oak),
    ];
    const bands = 8,
      high = head / bands;
    for (let i = 0; i < bands; i++) {
      const upper = top + (i + 1) * high;
      const inner = half * (1 - (upper + lined[1] / Math.cos(angle)) / rise);
      for (const sign of [-1, 1]) {
        parts.push(
          box("Slope", [half - inner, length, high], [(sign * (half + inner)) / 2, 0, upper - high / 2], oak),
        );
      }
    }
    for (const sign of [-1, 1]) {
      parts.push(box("Gable wall", [2 * half, 0.18, head], [0, (sign * (length + 0.18)) / 2, top + head / 2], stone));
    }
    return parts;
  }

  /** From the foot of the ladder up to the ridge line behind the hatch. */
  const route: Vec[] = [
    [0, foot - 0.3, floor],
    [0, back + 0.35, top],
  ];
  return { hole, top, head, route, ladder, room, solids };
}
