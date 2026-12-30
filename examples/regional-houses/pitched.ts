import { chimneyAt, pitchOf, purlin } from "./attic.ts";
import { atticOf, houseAssembly, room } from "./interior.ts";
import { bay, brace, casement, chimney, entrance, lantern, quarter, quoins, storey, timberJetty } from "./details.ts";
import {
  type Part,
  type Vec,
  type View,
  blueShale,
  box,
  cream,
  dressed,
  faceless,
  fit,
  granite,
  oak,
  place,
  round,
  row,
  shale,
  slate,
  stone,
  teal,
  varied,
  walnut,
  wine,
} from "./stock.ts";
import { around, centred, slabOver } from "./stairs.ts";

export type Plan = {
  id: string;
  name: string;
  style: "alpine" | "timber" | "terrace";
  bays: number;
  depth: number;
  floors: number;
  seed: number;
  reduction?: "stock" | "stock-fit";
};

function roof(width: number, depth: number, alpine: boolean, seed: number, lined: boolean) {
  const half = width / 2,
    over = alpine ? 0.9 : 0.4;
  const pitched = pitchOf(width, alpine),
    { rise, angle } = pitched;
  const length = (half + over) / Math.cos(angle);
  const span = depth + 2 * (alpine ? 1.3 : 0.51);
  // A scaled diamond closes both gables. Its lower half is buried in the wall.
  const gable = place(
    box("Gable core", [Math.SQRT2, depth - 0.025, Math.SQRT2], [0, 0, 0], alpine ? oak : cream, [0, Math.PI / 4, 0]),
    [0, 0, 0],
    0,
    [half, 1, rise],
  );
  const courses = Math.ceil(length / 0.43);
  const step = length / courses;
  // Alternate courses have one more slate. Both run to the same verge and
  // overlap enough to keep the roof closed at the extremes of the offsets.
  function slates(first: number, rows: number, eaves = false) {
    const count = Math.ceil(span / 0.53) + (first % 2);
    const pitch = (span + 0.07) / count;
    const label = eaves ? "Eaves" : "Slates";
    function tile(finish: number) {
      const size: Vec = [pitch - 0.008, step + (eaves ? 0.164 : 0.108), 0.067];
      const rotation: Vec = [0.105, 0, 0];
      return eaves
        ? dressed(0.012, label, size, [0, 0, 0], finish, rotation)
        : box(label, size, [0, 0, 0], finish, rotation);
    }
    const field = varied(
      tile(shale),
      count,
      [pitch, 0, 0],
      {
        seed: seed ^ first,
        rows,
        stride: [0, 2 * step, 0],
        offset: [0.001, eaves ? 0.032 : 0.018, 0.006],
        tilt: [0.018, 0.028, 0.006],
        grain: 1,
        chance: 0.29,
      },
      tile(blueShale),
    );
    return place(field, [(-(count - 1) * pitch) / 2, (first + 0.5) * step + (eaves ? 0.028 : 0), 0.11]);
  }
  const purlins = Math.max(3, Math.round(length / 0.93));
  const pitch = fit(
    "Roof slope",
    box("Sarking", [span, length, 0.16], [0, length / 2, 0], walnut),
    slates(0, Math.ceil((courses - 1) / 2)),
    slates(1, Math.floor((courses - 1) / 2)),
    slates(courses - 1, 1, true),
    row(
      dressed(0.024, "Purlin", [span + 0.25, purlin.high, purlin.thick], [0, purlin.first, -purlin.under], walnut),
      purlins,
      [0, (length - 2 * purlin.first) / (purlins - 1), 0],
    ),
    row(dressed(0.022, "Bargeboard", [0.148, length + 0.16, 0.223], [-span / 2, 0.5 * length, -0.023], oak), 2, [
      span,
      0,
      0,
    ]),
    dressed(0.019, "Fascia", [span + 0.18, 0.16, 0.228], [0, length, -0.048], walnut),
  );
  function slope(sign: number) {
    return place(pitch, [0, 0, rise], [-angle, 0, -sign * quarter]);
  }
  const truss = fit(
    "Gable truss",
    box("King post", [0.17, 0.21, rise], [0, 0, rise / 2], walnut),
    ...[-1, 1].map((s) => brace(s * half, 0, -s * half, rise, 0, 0.176)),
    ...[-1, 1].map((s) => brace(0, 0.01, s * half * 0.52, rise * 0.46, 0, 0.124)),
    box("Tie beam", [width + 0.21, 0.25, 0.19], [0, 0, 0], walnut),
  );
  return fit(
    "Roof",
    // The buried lower slopes of the diamond would cut through the upper room.
    lined ? { ...faceless(gable, [0, 0, -1], 85), label: "Gable" } : gable,
    slope(-1),
    slope(1),
    row(
      round(
        "Ridge tile",
        [0.379, 0.363, span / 15 + 0.065],
        [0, (-span * 7) / 15, rise + 0.167],
        slate,
        [quarter, 0, 0],
        10,
        0.89,
      ),
      15,
      [0, span / 15, 0],
    ),
    row(
      dressed(0.027, "Ridge pendant", [0.165, 0.174, 0.602], [0, -span / 2, rise - 0.203], oak, undefined, 1, 1.52),
      2,
      [0, span, 0],
    ),
    row(place(truss, [0, -depth / 2, 0]), 2, [0, depth, 0]),
    place(chimney(), chimneyAt(pitched, depth, lined)),
  );
}

function canopy() {
  const support = fit(
    "Porch bracket",
    dressed(0.02, "Corbel", [0.127, 0.17, 0.592], [0, -0.074, 2.218], walnut),
    box("Knee", [0.108, 0.814, 0.136], [0, -0.374, 2.269], oak, [-0.62, 0, 0]),
  );
  return fit(
    "Door hood",
    row(place(support, [-0.817, 0, 0]), 2, [1.634, 0, 0]),
    row(box("Rafter", [0.124, 0.981, 0.113], [-0.812, -0.414, 2.512], walnut, [0.218, 0, 0]), 5, [0.406, 0, 0]),
    row(
      dressed(0.017, "Hood course", [1.907, 0.355, 0.079], [0, -0.129, 2.665], slate, [0.16, 0, 0]),
      3,
      [0, -0.302, -0.069],
    ),
  );
}

function balcony(width: number, paint: number) {
  const n = Math.round(width / 0.24),
    knees = Math.ceil(width / 0.95);
  const rail = fit(
    "Gallery rail",
    row(box("Spindle", [0.142, 0.085, 0.775], [-width / 2, 0, 0.47], paint, undefined, 1, 0.66), n + 1, [
      width / n,
      0,
      0,
    ]),
    row(dressed(0.017, "Rail", [width + 0.22, 0.153, 0.104], [0, 0, 0.152], walnut), 2, [0, 0, 0.751]),
  );
  return fit(
    "Gallery",
    box("Deck", [width + 0.23, 1.19, 0.173], [0, -0.531, 0], walnut),
    place(rail, [0, -1.036, 0]),
    ...[-1, 1].map((s) => place(rail, [(s * width) / 2, -0.516, 0], quarter, [1.03 / width, 1, 1])),
    row(box("Knee", [0.172, 1.33, 0.174], [-width / 2, -0.458, -0.39], walnut, [-0.56, 0, 0]), knees, [
      width / (knees - 1),
      0,
      0,
    ]),
  );
}

function oriel(sash: Part, lined: boolean) {
  // Keep the eave at -0.949 m and the upper edge against the facade.
  const roofDepth = lined ? 1.11 : 1.72;
  const cheek = place(sash, [0, 0, 1.554], quarter, [0.42, 1, 1]);
  return fit(
    "Oriel",
    box("Bay", [1.351, 0.641, 1.629], [0, -0.313, 1.55], oak),
    place(sash, [0, -0.632, 1.554]),
    place(cheek, [0.676, -0.316, 0]),
    place(cheek, [-0.676, -0.316, 0], Math.PI),
    dressed(0.029, "Apron", [1.06, 0.794, 0.33], [0, -0.353, 0.618], walnut, undefined, 1, 1.346),
    box(
      "Bay roof",
      [1.703, roofDepth, 0.427],
      [0, lined ? roofDepth / 2 - 0.949 : -0.089, 2.552],
      slate,
      undefined,
      1.6,
      lined ? 0.74 : 0.48,
    ),
    row(box("Console", [0.136, 0.846, 0.16], [-0.483, -0.28, 0.34], oak, [-0.446, 0, 0]), 2, [0.966, 0, 0]),
  );
}

export function pitched(plan: Plan, view: View) {
  const { name, style, bays, depth, floors, seed } = plan;
  const alpine = style === "alpine",
    paint = alpine ? wine : teal;
  const width = bays * bay,
    solids: Part[] = [],
    parts: Part[] = [];
  const lined = view === "both";
  const light = casement(paint, true, alpine),
    dark = casement(paint, false, alpine);
  const jetty = alpine ? 0 : timberJetty;
  for (let level = 0; level < floors; level++) {
    const inset = level === 0 ? jetty : 0;
    const w = width - 2 * inset,
      d = depth - 2 * inset,
      z = storey * level;
    let material = cream;
    if (level === 0) {
      material = alpine && floors === 1 ? oak : stone;
    } else if (alpine) {
      material = oak;
    }
    const wall = box("Storey", [w, d, storey], [0, 0, z + storey / 2], material, undefined, 2.1);
    solids.push(wall);
    // The stairs pass through every floor but the lowest one, and a hatch leads into an attic. Keep the
    // exterior to the outside of the rooms there: the walls have no ends, and the band runs round the
    // rooms instead of through them.
    let walls = wall;
    if (lined && (level < floors - 1 || atticOf(plan))) walls = faceless(walls, [0, 0, 1]);
    if (lined && level > 0) walls = faceless(walls, [0, 0, -1]);
    parts.push(walls);
    if (lined && level > 0) {
      const inner = room(plan, 0);
      const band = around(centred(w + 0.29, d + 0.29), centred(inner.width + 0.02, inner.length + 0.02));
      parts.push(...band.map((r) => slabOver(r, z + 0.0215, z + 0.2345, "Floor band", walnut)));
    } else {
      parts.push(box("Floor band", [w + 0.29, d + 0.29, 0.213], [0, 0, z + 0.128], walnut));
    }
    if (material === stone) {
      parts.push(quoins(w, d, lined));
    }
    const sideBays = Math.round(d / bay);
    function facade(length: number, count: number, front: boolean) {
      const step = length / count,
        members: Part[] = [];
      for (let i = 0; i < count; i++) {
        const x = step * (i - (count - 1) / 2);
        if (front && level === 0 && i === Math.floor((count - 1) / 2)) {
          members.push(place(entrance(paint), [x, 0, 0]), place(lantern(), [x + 0.839, 0, 1.58]));
          if (!alpine || floors === 1) {
            members.push(place(canopy(), [x, 0, 0]));
          }
        } else {
          const sash = (i + level) % 3 === 0 ? light : dark;
          if (front && level === 1 && !alpine && i === 0) {
            members.push(place(oriel(sash, lined), [x, 0, 0]));
          } else {
            members.push(place(sash, [x, -0.012, 1.554]));
          }
        }
      }
      if (!alpine && level > 0) {
        const panel = fit(
          "Braced panel",
          brace(-step / 2, 0.206, step / 2, 0.621, -0.066),
          brace(step / 2, 0.206, -step / 2, 0.621, -0.066),
        );
        members.push(
          row(place(panel, [(step - length) / 2, 0, 0]), count, [step, 0, 0]),
          box("Breast rail", [length, 0.145, 0.12], [0, -0.062, 0.815], walnut),
          box("Head rail", [length, 0.15, 0.13], [0, -0.063, 2.34], walnut),
        );
      }
      if (alpine && material === oak) {
        members.push(row(box("Log course", [length + 0.427, 0.153, 0.157], [0, 0.027, 0.338], oak), 13, [0, 0, 0.199]));
      }
      members.push(
        row(box("Upright", [0.173, 0.182, storey], [-length / 2, -0.035, storey / 2], walnut), count + 1, [step, 0, 0]),
      );
      return fit("Wall fittings", ...members);
    }
    const side = facade(d, sideBays, false);
    parts.push(
      place(facade(w, bays, true), [0, -d / 2, z]),
      place(facade(w, bays, false), [0, d / 2, z], Math.PI),
      place(side, [w / 2, 0, z], quarter),
      place(side, [-w / 2, 0, z], -quarter),
    );
    if (alpine && level === 1) {
      parts.push(place(balcony(w - 0.29, paint), [0, -d / 2, z]));
    }
    if (!alpine && level === 1) {
      const count = 4 * bays + 1,
        reach = depth + 0.46;
      const joist = (length: number, x: number, y: number) =>
        box("Jetty joist", [0.139, length, 0.163], [x, y, z - 0.072], walnut);
      if (lined) {
        // Only the ends show below the jetty. The two outer joists follow the side walls.
        const end = 0.23 + jetty + 0.12;
        const ends = row(joist(end, bay / 4 - w / 2, (end - reach) / 2), count - 2, [bay / 4, 0, 0]);
        parts.push(row(joist(reach, -w / 2, 0), 2, [w, 0, 0]), row(ends, 2, [0, reach - end, 0]));
      } else {
        parts.push(row(joist(reach, -w / 2, 0), count, [bay / 4, 0, 0]));
      }
    }
  }
  const plinth = box("Footing", [width - 2 * jetty + 0.32, depth - 2 * jetty + 0.32, 0.258], [0, 0, 0.129], granite);
  parts.push(plinth, place(roof(width, depth, alpine, seed, lined), [0, 0, floors * storey]));
  return houseAssembly(plan, view, fit(name, ...parts), [plinth, ...solids]);
}
