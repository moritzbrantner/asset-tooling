// ProcGen Studio geometry lists. Keep repeated parts as shared nodes so a single
// edit in the Blender modifier reaches every instance, including its bounds.
export type Vec = [number, number, number];
type Settings = Record<string, Vec | number>;
export type Part = { label: string; group: string; settings: Settings; inputs: Record<string, Part> };
const zero: Vec = [0, 0, 0];

// Finish socket indices from adapters/blender/geometry_nodes/stock.py.
export const oak = 0,
  iron = 1,
  brass = 2,
  stone = 4,
  teal = 9,
  slate = 13,
  cream = 15,
  wine = 16,
  glass = 17,
  walnut = 18,
  granite = 21,
  amber = 25,
  plaster = 26,
  shale = 27,
  blueShale = 28;

export function box(
  label: string,
  size: Vec,
  centre: Vec,
  finish: number,
  rotation = zero,
  tile = 1.6,
  taper = 1,
): Part {
  return { label, group: "Cut Stock", settings: { size, centre, finish, rotation, tile, taper }, inputs: {} };
}

// Only break selected exposed edges. Avoid spending faces on every piece of joinery.
export function dressed(bevel: number, ...args: Parameters<typeof box>): Part {
  const part = box(...args);
  return { ...part, group: "Chamfered Stock", settings: { ...part.settings, bevel } };
}

export function round(
  label: string,
  size: Vec,
  centre: Vec,
  finish: number,
  rotation = zero,
  sides = 12,
  taper = 1,
): Part {
  return { label, group: "Turned Stock", settings: { size, centre, finish, rotation, sides, taper }, inputs: {} };
}

export function place(part: Part, offset: Vec, yaw: number | Vec = 0, scale: Vec = [1, 1, 1]): Part {
  return {
    label: part.label,
    group: "Place Part",
    settings: { offset, rotation: typeof yaw === "number" ? [0, 0, yaw] : yaw, scale },
    inputs: { part },
  };
}

export function row(part: Part, count: number, pitch: Vec): Part {
  if (count === 1) {
    return part;
  }
  return { label: part.label, group: "Repeat Part", settings: { count, pitch }, inputs: { part } };
}

type Variation = {
  seed: number;
  rows?: number;
  stride?: Vec;
  offset?: Vec;
  tilt?: Vec;
  stretch?: Vec;
  chance?: number;
  grain?: number;
};

export function varied(part: Part, count: number, pitch: Vec, options: Variation, alternate?: Part): Part {
  return {
    label: part.label,
    group: "Varied Array",
    settings: { count, pitch, ...options },
    inputs: alternate ? { part, alternate } : { part },
  };
}

export function fit(label: string, ...parts: Part[]): Part {
  if (parts.length > 12) {
    return fit(label, fit(label + " section", ...parts.slice(0, 12)), ...parts.slice(12));
  }
  const inputs = Object.fromEntries(parts.map((part, i) => ["piece_" + (i + 1), part]));
  return { label, group: "Fit Parts", settings: {}, inputs };
}

export function assembly(id: string, name: string, display: Part, solids: Part[]) {
  const nodes: { id: string; label: string; group: string; settings: Settings; x: number; y: number }[] = [];
  const connections: [string, string][] = [];
  const positions = new Map<Part, { key: string; column: number }>();
  const heights = new Map<number, number>();
  function visit(part: Part, role?: string) {
    const known = positions.get(part);
    if (known) {
      return known;
    }
    const inputs = Object.entries(part.inputs).map(([port, child]) => ({ port, ...visit(child) }));
    const column = Math.max(0, ...inputs.map((input) => input.column + 1));
    const key = role ?? "part-" + nodes.length;
    const y = heights.get(column) ?? 0;
    const { label, group, settings } = part;
    nodes.push({ id: key, label, group, settings, x: column * 390, y });
    heights.set(column, y + 450);
    for (const input of inputs) {
      connections.push([input.key + ".mesh", key + "." + input.port]);
    }
    const position = { key, column };
    positions.set(part, position);
    return position;
  }
  visit(display, "display");
  visit(
    fit(
      "Solids",
      ...solids.map((part) => ({
        label: part.label + " bounds",
        group: "Part Bounds",
        settings: {},
        inputs: { part },
      })),
    ),
    "collision",
  );
  return { id, name, exportedAt: "2026-12-28T00:00:00.000Z", nodes, connections };
}

export type View = "outside" | "inside" | "both";

export function sides(part: Part, view: View, lining?: Part): Part {
  return {
    label: part.label + " sides",
    group: "Surface Sides",
    settings: { mode: { outside: 0, inside: 1, both: 2 }[view] },
    inputs: lining ? { part, lining } : { part },
  };
}

/** Remove the faces of an outward part that point along `direction`, within `tolerance` degrees. */
export function faceless(part: Part, direction: Vec, tolerance = 5): Part {
  return { label: part.label, group: "Remove Hidden Faces", settings: { direction, tolerance }, inputs: { part } };
}
