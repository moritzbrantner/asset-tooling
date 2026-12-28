import { bay, quarter, storey, timberJetty } from "./details.ts";
import type { Plan } from "./pitched.ts";
import {
  type Part,
  type View,
  amber,
  assembly,
  box,
  brass,
  cream,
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
  ceiling = 2.65;

// Work in the same facade coordinates as the exterior, with the finish towards +Y.
function fittings(paint: number) {
  const door = fit(
    "Inner door",
    box("Door lining", [1.32, 0.078, 2.08], [0, 0.034, floor + 1.04], walnut),
    row(box("Plank", [0.163, 0.058, 1.91], [-0.425, 0.091, floor + 0.955], oak), 6, [0.17, 0, 0]),
    row(box("Strap", [1.02, 0.054, 0.09], [0, 0.13, 0.68], walnut), 2, [0, 0, 1.24]),
    box("Latch", [0.14, 0.081, 0.06], [0.397, 0.154, 1.29], brass),
  );
  const window = fit(
    "Inner casement",
    box("Rebate", [1.12, 0.094, 1.32], [0, 0.042, 0], walnut),
    box("Panes", [0.91, 0.043, 1.12], [0, 0.1, 0], amber),
    box("Mullion", [0.061, 0.07, 1.14], [0, 0.134, 0], oak),
    row(box("Glazing bar", [0.92, 0.058, 0.047], [0, 0.125, -0.19], oak), 2, [0, 0, 0.38]),
    box("Sill", [1.29, 0.29, 0.099], [0, 0.135, -0.647], oak),
    box("Valance", [1.23, 0.153, 0.091], [0, 0.07, 0.63], paint),
  );
  return { door, window };
}

export function houseAssembly(plan: Plan, view: View, exterior: Part, solids: Part[], columns: Part[] = []) {
  const { id, name, style, depth, bays, floors } = plan;
  if (view === "outside") return assembly(id, name, exterior, [...solids, ...columns]);

  const rooms: Part[] = [],
    contacts: Part[] = [];
  const terrace = style === "terrace";
  const paint = style === "alpine" ? wine : teal;
  const { door, window } = fittings(paint);
  for (let level = 0; level < floors; level++) {
    const inset = style === "timber" && level === 0 ? timberJetty : 0;
    const w = bays * bay - 2 * inset,
      d = depth - 2 * inset,
      z = storey * level;
    const width = w - 2 * thickness,
      length = d - 2 * thickness;
    // The inward shell closes even the narrow seams between floorboards.
    const shell = box(
      "Room",
      [width, length, ceiling - floor],
      [0, 0, (ceiling + floor) / 2],
      style === "alpine" ? oak : terrace ? plaster : cream,
      undefined,
      2.1,
    );
    function wall(span: number, count: number, front = false) {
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
        pieces.push(place(entry ? door : window, [pitch * (i - (count - 1) / 2), 0, entry ? 0 : 1.554]));
      }
      return fit("Wall finish", ...pieces);
    }
    const side = wall(d, Math.round(d / bay));
    const boards = Math.ceil(width / (terrace ? 0.56 : 0.23)),
      step = width / boards;
    const room = fit(
      "Room finish",
      sides(shell, "inside"),
      place(wall(w, bays, true), [0, -length / 2, 0]),
      place(wall(w, bays), [0, length / 2, 0], Math.PI),
      place(side, [width / 2, 0, 0], quarter),
      place(side, [-width / 2, 0, 0], -quarter),
      row(
        box("Floor course", [step - 0.005, length, 0.024], [(step - width) / 2, 0, floor], terrace ? stone : oak),
        boards,
        [step, 0, 0],
      ),
      row(box("Ceiling joist", [0.136, length, 0.154], [-width / 2 + 0.11, 0, ceiling - 0.073], walnut), 2 * bays + 1, [
        (width - 0.22) / (2 * bays),
        0,
        0,
      ]),
    );
    rooms.push(place(room, [0, 0, z]));
    contacts.push(
      box("Floor slab", [w, d, floor + 0.012], [0, 0, z + (floor + 0.012) / 2], stone),
      box("Ceiling slab", [w, d, storey - ceiling], [0, 0, z + (ceiling + storey) / 2], stone),
    );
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
