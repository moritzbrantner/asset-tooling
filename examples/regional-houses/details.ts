import {
  amber,
  box,
  brass,
  cream,
  dressed,
  fit,
  glass,
  granite,
  iron,
  oak,
  place,
  round,
  row,
  stone,
  walnut,
} from "./stock.ts";

export const bay = 2.16,
  storey = 2.85,
  timberJetty = 0.225,
  quarter = Math.PI / 2;

export function casement(paint: number, lit: boolean, shutters: boolean) {
  const leaf = fit(
    "Shutter",
    row(box("Board", [0.125, 0.072, 1.29], [0.642, -0.091, 0], paint), 3, [0.132, 0, 0]),
    row(box("Strap", [0.415, 0.046, 0.078], [0.774, -0.141, -0.41], walnut), 2, [0, 0, 0.82]),
  );
  return fit(
    "Casement",
    box("Reveal", [1.12, 0.11, 1.35], [0, -0.045, 0], walnut),
    row(box("Stile", [0.107, 0.156, 1.263], [-0.492, -0.126, 0], walnut), 2, [0.984, 0, 0]),
    box("Glazing", [0.887, 0.06, 1.09], [0, -0.086, 0], lit ? amber : glass),
    box("Mullion", [0.05, 0.064, 1.18], [0, -0.144, 0], oak),
    row(box("Glazing bar", [0.94, 0.065, 0.044], [0, -0.147, -0.188], oak), 2, [0, 0, 0.376]),
    dressed(0.016, "Drip cap", [1.28, 0.22, 0.102], [0, -0.105, 0.68], paint),
    dressed(0.021, "Sill", [1.3, 0.32, 0.115], [0, -0.135, -0.683], granite),
    ...(shutters ? [leaf, place(leaf, [-1.548, 0, 0])] : []),
  );
}

export function entrance(paint: number) {
  const knob = round("Latch", [0.097, 0.097, 0.12], [0.346, -0.225, 1.05], brass, [quarter, 0, 0]);
  return fit(
    "Doorway",
    box("Rebate", [1.31, 0.16, 2.38], [0, -0.068, 1.19], walnut),
    row(box("Plank", [0.161, 0.07, 2.039], [-0.425, -0.15, 1.115], paint), 6, [0.17, 0, 0]),
    row(box("Hinge", [0.69, 0.048, 0.084], [-0.192, -0.199, 0.44], iron), 2, [0, 0, 1.373]),
    row(dressed(0.022, "Jamb", [0.147, 0.265, 2.285], [-0.622, -0.129, 1.155], oak), 2, [1.244, 0, 0]),
    dressed(0.032, "Lintel", [1.64, 0.315, 0.195], [0, -0.14, 2.325], oak),
    knob,
    dressed(0.031, "Threshold", [1.57, 0.61, 0.143], [0, -0.275, 0.0715], stone),
  );
}

export function chimney() {
  const pot = fit(
    "Flue",
    round("Pot", [0.274, 0.274, 0.464], [-0.192, 0, 2.53], walnut),
    round("Rim", [0.341, 0.341, 0.116], [-0.192, 0, 2.749], granite),
  );
  return fit(
    "Chimney",
    dressed(0.04, "Stack", [0.715, 0.724, 2.328], [0, 0, 1.164], stone),
    dressed(0.03, "Cap", [0.887, 0.898, 0.185], [0, 0, 2.31], granite),
    box("Band", [0.79, 0.795, 0.098], [0, 0, 2.015], cream),
    row(pot, 2, [0.384, 0, 0]),
  );
}

// Work in a wall's X/Z plane. Both end coordinates are on the centre of the member.
export function brace(x: number, z: number, dx: number, dz: number, y: number, width = 0.135) {
  return box("Brace", [width, 0.148, Math.hypot(dx, dz)], [x + dx / 2, y, z + dz / 2], walnut, [
    0,
    Math.atan2(dx, dz),
    0,
  ]);
}

export function lantern() {
  const lamp = fit(
    "Lantern",
    round("Horn panes", [0.243, 0.243, 0.336], [0, 0, 0], amber, undefined, 8),
    row(round("Iron rim", [0.295, 0.295, 0.052], [0, 0, -0.175], iron, undefined, 8), 2, [0, 0, 0.35]),
    row(row(box("Cage", [0.021, 0.021, 0.34], [-0.083, -0.083, 0], iron), 2, [0.166, 0, 0]), 2, [0, 0.166, 0]),
    box("Hood", [0.318, 0.318, 0.142], [0, 0, 0.26], iron, undefined, 1, 0.2),
  );
  return fit(
    "Door light",
    place(lamp, [0, -0.356, 0]),
    box("Arm", [0.064, 0.493, 0.065], [0, -0.216, 0.36], iron),
    dressed(0.017, "Bracket", [0.149, 0.174, 0.412], [0, -0.065, 0.233], walnut),
  );
}

export function quoins(width: number, depth: number, lined: boolean) {
  // Keep the exposed ends fixed. Stop the short axis inside the 18 cm wall.
  const trim = lined ? 0.075 : 0;
  const corner = fit(
    "Bonded corner",
    dressed(
      0.035,
      "Long quoin",
      [0.568, 0.347 - trim, 0.296],
      [0.132, 0.052 - trim / 2, 0.458],
      granite,
      [0, 0.013, 0.012],
    ),
    dressed(
      0.029,
      "Return quoin",
      [0.345 - trim, 0.603, 0.317],
      [0.052 - trim / 2, 0.134, 0.786],
      granite,
      [0, -0.009, -0.016],
    ),
  );
  const stack = row(corner, 4, [0, 0, 0.661]);
  return fit(
    "Quoins",
    place(stack, [-width / 2, -depth / 2, 0]),
    place(stack, [width / 2, -depth / 2, 0], quarter),
    place(stack, [width / 2, depth / 2, 0], Math.PI),
    place(stack, [-width / 2, depth / 2, 0], -quarter),
  );
}
