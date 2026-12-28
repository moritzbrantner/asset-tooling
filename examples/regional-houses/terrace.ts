import { houseAssembly } from "./interior.ts";
import { bay, casement, entrance, lantern, quarter, storey } from "./details.ts";
import type { Plan } from "./pitched.ts";
import {
  type View,
  box,
  cream,
  dressed,
  fit,
  granite,
  oak,
  place,
  plaster,
  round,
  row,
  stone,
  teal,
  varied,
  walnut,
} from "./stock.ts";

function parapet(w: number, d: number) {
  return fit(
    "Roof terrace",
    dressed(0.026, "Cornice", [w + 0.28, d + 0.28, 0.166], [0, 0, 0], plaster),
    row(dressed(0.026, "Front coping", [w + 0.142, 0.235, 0.384], [0, -d / 2 + 0.061, 0.235], cream), 2, [
      0,
      d - 0.122,
      0,
    ]),
    row(dressed(0.026, "Side coping", [0.23, d - 0.282, 0.383], [-w / 2 + 0.06, 0, 0.235], cream), 2, [w - 0.12, 0, 0]),
  );
}

function arcade() {
  // Nine radial blocks spanning a bay between two piers. The stilted arch
  // leaves the centre open and its crown carries the continuous roof beam.
  const count = 9,
    step = Math.PI / count,
    radius = bay / 2 - 0.155;
  return fit(
    "Arcade",
    ...Array.from({ length: count }, (_, i) => {
      const theta = (i - (count - 1) / 2) * step;
      return dressed(
        0.026,
        "Voussoir",
        [2 * (radius - 0.15) * Math.tan(step / 2) + 0.005, 0.42, 0.31],
        [radius * Math.sin(theta), 0, 1.666 + radius * Math.cos(theta)],
        i === 4 ? plaster : cream,
        [0, theta, 0],
        1,
        1.38,
      );
    }),
  );
}

export function terrace(plan: Plan, view: View) {
  const { name, bays, depth, floors, seed } = plan;
  const width = bays * bay,
    h = floors * storey,
    front = -depth / 2,
    line = front - 1.42;
  const wall = box("House", [width, depth, h], [0, 0, h / 2], cream, undefined, 2.45);
  const pier = fit(
    "Column",
    round("Shaft", [0.345, 0.345, 1.57], [0, 0, 0.838], plaster, undefined, 10),
    dressed(0.026, "Base", [0.484, 0.488, 0.313], [0, 0, 0.1565], stone),
    dressed(0.026, "Capital", [0.508, 0.495, 0.212], [0, 0, 1.588], granite),
  );
  const columns = Array.from({ length: bays + 1 }, (_, i) => place(pier, [i * bay - width / 2, line, 0]));
  const arcadeWidth = width + 0.45;
  const porch = fit(
    "Loggia",
    ...columns,
    row(place(arcade(), [(bay - width) / 2, line, 0]), bays, [bay, 0, 0]),
    dressed(0.026, "Beam", [arcadeWidth, 0.495, 0.196], [0, line, 2.77], walnut),
    dressed(0.026, "Porch roof", [arcadeWidth, 1.94, 0.163], [0, line + 0.573, 2.925], plaster),
    row(box("Rafter", [0.116, 2.15, 0.135], [-width / 2, line + 0.527, 2.82], oak), 4 * bays + 1, [bay / 4, 0, 0]),
  );
  const window = casement(teal, false, false),
    lit = casement(teal, true, false);
  const sideCount = Math.round(depth / bay);
  const side = row(place(window, [(depth / sideCount - depth) / 2, 0, 1.6]), sideCount, [depth / sideCount, 0, 0]);
  const walls = fit(
    "Courtyard walls",
    wall,
    dressed(0.026, "Plinth", [width + 0.16, depth + 0.16, 0.32], [0, 0, 0.16], stone),
    row(
      fit(
        "Upper windows",
        place(side, [width / 2, 0, 0], quarter),
        place(side, [-width / 2, 0, 0], -quarter),
        row(place(window, [(bay - width) / 2, depth / 2, 1.58], Math.PI), bays, [bay, 0, 0]),
      ),
      floors,
      [0, 0, storey],
    ),
    place(lantern(), [bay - width / 2, front, 1.946]),
    place(entrance(teal), [(bay - width) / 2, front, 0]),
    row(place(lit, [(3 * bay - width) / 2, front, 1.56]), bays - 1, [bay, 0, 0]),
  );
  const upper =
    floors === 2
      ? [
          row(place(window, [(bay - width) / 2, front, storey + 1.6]), bays, [bay, 0, 0]),
          row(box("Terrace rail", [arcadeWidth, 0.16, 0.135], [0, line, 3.151], teal), 2, [0, 0, 0.63]),
          row(box("Baluster", [0.119, 0.143, 0.79], [-width / 2, line, 3.398], walnut), bays * 8 + 1, [bay / 8, 0, 0]),
        ]
      : [];
  const towerWidth = bay + 0.57,
    towerDepth = depth * 0.62,
    x = (width - towerWidth) / 2,
    y = (depth - towerDepth) / 2;
  const tower = fit(
    "Stair tower",
    dressed(0.026, "Pavilion", [towerWidth, towerDepth, 2.42], [0, 0, 1.21], plaster),
    row(box("Pavilion band", [towerWidth + 0.194, towerDepth + 0.196, 0.101], [0, 0, 2.073], teal), 2, [0, 0, 0.15]),
    place(lit, [0, -towerDepth / 2, 1.265]),
    place(window, [towerWidth / 2, 0, 1.265], quarter),
    place(parapet(towerWidth, towerDepth), [0, 0, 2.42]),
    row(dressed(0.026, "Scupper", [0.17, 0.52, 0.153], [-0.86, -towerDepth / 2, 2.256], walnut), 4, [0.573, 0, 0]),
  );
  const urn = fit(
    "Water jar",
    round("Foot", [0.352, 0.352, 0.367], [0, 0, 0.1835], oak, undefined, 14, 1.64),
    round("Belly", [0.579, 0.579, 0.133], [0, 0, 0.427], oak, undefined, 14),
    round("Shoulder", [0.579, 0.579, 0.19], [0, 0, 0.586], oak, undefined, 14, 0.43),
    round("Lip", [0.333, 0.333, 0.086], [0, 0, 0.708], walnut),
  );
  const pergola = fit(
    "Pergola",
    row(row(box("Post", [0.147, 0.147, 2.16], [0.26, 0.29, 1.08], walnut), 2, [0, 2.45, 0]), 2, [2.52, 0, 0]),
    row(box("Header", [3.012, 0.154, 0.18], [1.52, 0.29, 2.12], walnut), 2, [0, 2.45, 0]),
    place(
      varied(box("Shade lath", [0.147, 3.177, 0.135], [0, 0, 0], oak), 11, [0.282, 0, 0], {
        seed,
        offset: [0.018, 0.072, 0],
        tilt: [0, 0.027, 0.014],
        stretch: [0.115, 0.033, 0],
        grain: 1,
      }),
      [0.091, 1.51, 2.26],
    ),
  );
  return houseAssembly(
    plan,
    view,
    fit(
      name,
      walls,
      porch,
      ...upper,
      place(parapet(width, depth), [0, 0, h]),
      place(tower, [x, y, h]),
      place(pergola, [-width / 2, front, h]),
      place(
        varied(
          urn,
          3,
          [0.647, -0.084, 0],
          {
            seed: seed ^ 1,
            offset: [0.012, 0.08, 0],
            tilt: [0, 0, 0.45],
            stretch: [0, 0, 0.16],
            grain: 1,
            chance: 0.5,
          },
          place(urn, [0, 0, 0], 0, [0.75, 0.75, 0.8]),
        ),
        [-width / 2 + 0.753, front + 1, h + 0.08],
      ),
    ),
    [wall],
    columns,
  );
}
