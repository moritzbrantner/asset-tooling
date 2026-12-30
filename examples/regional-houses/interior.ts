import { bay, quarter, storey, timberJetty } from "./details.ts";
import type { Plan } from "./pitched.ts";
import { attic, pitchOf } from "./attic.ts";
import { type Rect, around, centred, slabOver, staircase } from "./stairs.ts";
import {
  type Part,
  type Vec,
  type View,
  amber,
  assembly,
  box,
  brass,
  cream,
  faceless,
  fit,
  oak,
  place,
  plaster,
  row,
  sides,
  stone,
  teal,
  walnut,
  wine,
} from "./stock.ts";

const thickness = 0.18,
  floor = 0.34,
  ceiling = 2.65,
  // The boards are laid on the floor and stand half their thickness proud of it.
  finished = floor + 0.012;

type Shape = Pick<Plan, "style" | "bays" | "depth">;

/** The clear floor of a storey between its inner walls. The ground floor of a jettied house is smaller. */
export function room({ style, bays, depth }: Shape, level: number) {
  const inset = style === "timber" && level === 0 ? timberJetty : 0;
  const w = bays * bay - 2 * inset,
    d = depth - 2 * inset;
  return { w, d, width: w - 2 * thickness, length: d - 2 * thickness };
}

/** The stairs of a house. They fit the ground floor and stand in the same place on every storey. */
export function stairsOf(plan: Shape & Pick<Plan, "floors">) {
  const { width, length } = room(plan, 0);
  return plan.floors > 1 ? staircase(width, length, storey) : undefined;
}

/** The room under the roof of a house, with the ladder that leads to it from the top storey. */
export function atticOf(plan: Shape & Pick<Plan, "floors">) {
  if (plan.style === "terrace") return undefined;
  const { width, length } = room(plan, plan.floors - 1);
  // The ladder ends in front of the rail round the stairwell, and leads towards the back.
  const back = stairsOf(plan)?.hole.front ?? 0.35;
  return attic({ width, length, depth: plan.depth }, pitchOf(plan.bays * bay, plan.style === "alpine"), {
    floor: finished - storey,
    ceiling: ceiling - storey,
    back: back - 0.13,
  });
}

// Work in the same facade coordinates as the exterior, with the finish towards +Y.
function fittings(paint: number) {
  const door = fit(
    "Inner door",
    box("Door lining", [1.32, 0.078, 2.08], [0, 0.034, floor + 1.04], walnut),
    row(box("Plank", [0.163, 0.058, 1.91], [-0.425, 0.091, floor + 0.955], oak), 6, [0.17, 0, 0]),
    row(box("Strap", [1.02, 0.054, 0.09], [0, 0.13, 0.68], walnut), 2, [0, 0, 1.24]),
    box("Latch", [0.14, 0.081, 0.06], [0.397, 0.154, 1.29], brass),
  );
  const casement = (sill: number, centre: number) =>
    fit(
      "Inner casement",
      box("Rebate", [1.12, 0.094, 1.32], [0, 0.042, 0], walnut),
      box("Panes", [0.91, 0.043, 1.12], [0, 0.1, 0], amber),
      box("Mullion", [0.061, 0.07, 1.14], [0, 0.134, 0], oak),
      row(box("Glazing bar", [0.92, 0.058, 0.047], [0, 0.125, -0.19], oak), 2, [0, 0, 0.38]),
      box("Sill", [1.29, sill, 0.099], [0, centre, -0.647], oak),
      box("Valance", [1.23, 0.153, 0.091], [0, 0.07, 0.63], paint),
    );
  // A full sill above the stairs would be in the way of a head on the upper flight.
  return { door, window: casement(0.29, 0.135), shallow: casement(0.15, 0.065) };
}

/** The same box higher up. A contact box is written in the axes of the house. */
function lifted(part: Part, height: number): Part {
  const [x, y, z] = part.settings.centre as Vec;
  return { ...part, settings: { ...part.settings, centre: [x, y, z + height] } };
}

export function houseAssembly(plan: Plan, view: View, exterior: Part, solids: Part[], columns: Part[] = []) {
  const { id, name, style, bays, floors } = plan;
  if (view === "outside") return assembly(id, name, exterior, [...solids, ...columns]);

  const rooms: Part[] = [],
    contacts: Part[] = [];
  const terrace = style === "terrace";
  const paint = style === "alpine" ? wine : teal;
  const { door, window, shallow } = fittings(paint);
  const stairs = stairsOf(plan),
    loft = atticOf(plan);
  for (let level = 0; level < floors; level++) {
    const { w, d, width, length } = room(plan, level),
      z = storey * level;
    // A flight leaves every storey but the top one and arrives on every storey but the ground floor.
    const rising = level < floors - 1 ? stairs : undefined,
      arriving = level > 0 ? stairs : undefined;
    const finish = style === "alpine" ? oak : terrace ? plaster : cream;
    // The inward shell closes even the narrow seams between floorboards.
    let shell = box(
      "Room",
      [width, length, ceiling - floor],
      [0, 0, (ceiling + floor) / 2],
      finish,
      undefined,
      2.1,
    );
    const above = level === floors - 1 ? loft : undefined;
    if (rising || above) shell = faceless(shell, [0, 0, 1]);
    if (arriving) shell = faceless(shell, [0, 0, -1]);
    // `stairs` is the part of a wall that the stairwell runs along. The steps would cut through a window
    // behind them, so the wall stays closed there while a flight leaves this storey.
    function wall(span: number, count: number, front = false, stairs?: [number, number]) {
      const pitch = span / count;
      const pieces = [
        box("Skirting", [span - 2 * thickness, 0.08, 0.177], [0, 0.035, floor + 0.088], terrace ? stone : walnut),
        box("Wall plate", [span - 2 * thickness, 0.135, 0.165], [0, 0.064, ceiling - 0.082], terrace ? paint : walnut),
      ];
      if (!terrace) {
        pieces.push(
          row(
            box("Stud", [0.144, 0.141, ceiling - floor], [pitch - span / 2, 0.058, (ceiling + floor) / 2], walnut),
            count - 1,
            [pitch, 0, 0],
          ),
        );
      }
      for (let i = 0; i < count; i++) {
        const entry = front && level === 0 && i === (terrace ? 0 : Math.floor((count - 1) / 2));
        const x = pitch * (i - (count - 1) / 2);
        const beside = stairs && x + 0.66 > stairs[0] && x - 0.66 < stairs[1];
        if (beside && rising) continue;
        if (entry) pieces.push(place(door, [x, 0, 0]));
        else pieces.push(place(beside ? shallow : window, [x, 0, 1.554]));
      }
      return fit("Wall finish", ...pieces);
    }
    const sideBays = Math.round(d / bay),
      side = wall(d, sideBays);
    const well = rising?.hole,
      shaft = stairs?.hole;
    const boards = around(centred(width, length), arriving?.hole).map((area) => {
      const across = area.right - area.left;
      const count = Math.ceil(across / (terrace ? 0.56 : 0.23)),
        step = across / count;
      return row(
        box(
          "Floor course",
          [step - 0.005, area.back - area.front, 0.024],
          [area.left + step / 2, (area.front + area.back) / 2, floor],
          terrace ? stone : oak,
        ),
        count,
        [step, 0, 0],
      );
    });
    const joists = 2 * bays + 1,
      spacing = (width - 0.22) / (2 * bays),
      firstJoist = 0.11 - width / 2;
    // Joists that would cross the stairwell or a hatch and its frame stop at the edge.
    const gap = above && {
      left: above.hole.left - 0.07,
      right: above.hole.right + 0.07,
      front: above.hole.front - 0.07,
      back: above.hole.back + 0.07,
    };
    const opening = well ?? gap;
    function joistRow(first: number, count: number, start: number, end: number) {
      return row(
        box(
          "Ceiling joist",
          [0.136, end - start, 0.154],
          [firstJoist + first * spacing, (start + end) / 2, ceiling - 0.073],
          walnut,
        ),
        count,
        [spacing, 0, 0],
      );
    }
    const crossing = Array.from({ length: joists }, (_, i) => firstJoist + i * spacing).map(
      (x) => !!opening && x + 0.068 > opening.left && x - 0.068 < opening.right,
    );
    const beams: Part[] = [];
    for (let i = 0; i < joists; ) {
      const next = crossing.indexOf(!crossing[i], i),
        count = (next < 0 ? joists : next) - i;
      if (opening && crossing[i]) {
        beams.push(joistRow(i, count, -length / 2, opening.front));
        if (length / 2 - opening.back > 0.3) beams.push(joistRow(i, count, opening.back, length / 2));
      } else {
        beams.push(joistRow(i, count, -length / 2, length / 2));
      }
      i += count;
    }
    const pieces = [
      sides(shell, "inside"),
      place(wall(w, bays, true), [0, -length / 2, 0]),
      place(wall(w, bays, false, shaft && [-shaft.right, -shaft.left]), [0, length / 2, 0], Math.PI),
      place(shaft ? wall(d, sideBays, false, [shaft.front, shaft.back]) : side, [width / 2, 0, 0], quarter),
      place(side, [-width / 2, 0, 0], -quarter),
      ...boards,
      ...beams,
    ];
    // Two layers fill the space between a ceiling and the next floor and line the stairwell. Each one
    // stays inside the walls of its own storey, so nothing shows under a jetty.
    const plate = centred(w - 0.12, d - 0.12);
    if (well) pieces.push(...around(plate, well).map((r) => slabOver(r, ceiling, storey, "Ceiling layer", finish)));
    if (arriving) pieces.push(...around(plate, arriving.hole).map((r) => slabOver(r, 0, floor, "Floor layer", finish)));

    const full = centred(w, d);
    contacts.push(...around(full, arriving?.hole).map((r) => slabOver(r, z, z + finished, "Floor slab", stone)));
    if (above) {
      // The attic floor closes the top storey. Its boards take the last 24 mm.
      const layer = around(plate, above.hole).map((r) =>
        slabOver(r, ceiling, storey + above.top - 0.024, "Ceiling layer", finish),
      );
      pieces.push(...layer, place(above.ladder(), [0, 0, storey]));
      contacts.push(...above.solids().map((part) => lifted(part, z + storey)));
      rooms.push(place(above.room(finish, view === "both"), [0, 0, z + storey]));
    } else {
      contacts.push(...around(full, well).map((r) => slabOver(r, z + ceiling, z + storey, "Ceiling slab", stone)));
    }
    if (rising) {
      const { display, solids } = rising.climb(level === 0, ceiling - finished);
      pieces.push(place(display, [0, 0, finished]));
      contacts.push(...solids.map((part) => lifted(part, z + finished)));
      // The storey above a jetty is wider than the stairs. Fill the slot beside the flight.
      const slot: Rect = { ...rising.hole, right: width / 2, back: length / 2 };
      for (const r of around(slot, rising.hole)) {
        const filling = slabOver(r, floor, ceiling, "Stair lining", finish);
        pieces.push(filling);
        contacts.push(lifted(filling, z));
      }
    } else if (arriving) {
      const { display, solids } = arriving.guard();
      pieces.push(place(display, [0, 0, finished]));
      contacts.push(...solids.map((part) => lifted(part, z + finished)));
    }
    rooms.push(place(fit("Room finish", ...pieces), [0, 0, z]));
    for (const sign of [-1, 1]) {
      contacts.push(
        box(
          "End wall",
          [w, thickness, ceiling - floor],
          [0, (sign * (length + thickness)) / 2, z + (ceiling + floor) / 2],
          stone,
        ),
        box(
          "Side wall",
          [thickness, length, ceiling - floor],
          [(sign * (width + thickness)) / 2, 0, z + (ceiling + floor) / 2],
          stone,
        ),
      );
    }
  }
  const lining = fit("Interior", ...rooms);
  const display = view === "both" ? sides(exterior, view, lining) : lining;
  return assembly(id, name + " · " + view, display, view === "both" ? [...contacts, ...columns] : contacts);
}
