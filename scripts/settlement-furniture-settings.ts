/** Authored proportions for the shared Greyhaven plank furniture family. */

type Range = { minimum: number; maximum: number; default: number };

function range(minimum: number, maximum: number, value: number): Range {
  return { minimum, maximum, default: value };
}

const proportions = {
  table: {
    length: range(1, 2.6, 1.4), width: range(0.60, 1.20, 0.80), height: range(0.68, 0.88, 0.76),
    plankCount: range(3, 8, 4), plankThickness: range(0.025, 0.085, 0.056), beamThickness: range(0.045, 0.12, 0.086),
  },
  bench: {
    length: range(0.9, 2.4, 1.55), width: range(0.30, 0.58, 0.44), height: range(0.41, 0.59, 0.48),
    plankCount: range(2, 5, 3), plankThickness: range(0.025, 0.085, 0.045), beamThickness: range(0.045, 0.12, 0.070),
  },
  stool: {
    length: range(0.38, 0.75, 0.47), width: range(0.32, 0.65, 0.40), height: range(0.38, 0.69, 0.45),
    plankCount: range(2, 4, 3), plankThickness: range(0.025, 0.085, 0.038), beamThickness: range(0.045, 0.12, 0.055),
  },
};

type FurnitureProp = keyof typeof proportions;
type NumericSetting = "seed" | keyof typeof proportions.table | "taper" | "splay";
export type FurnitureSettings = Record<NumericSetting, number> & { runner: boolean };
type NumericField = Range & { type: "integer" | "number"; title: string; description?: string };

export function isFurnitureProp(prop: string): prop is FurnitureProp {
  return Object.hasOwn(proportions, prop);
}

export function furnitureFields(prop: FurnitureProp) {
  const form = proportions[prop];
  const numbers = {
    seed: { type: "integer", title: "Timber seed", ...range(0, 0xffffffff, 1402),
      description: "Vary planks and joinery within the selected dimensions." },
    length: { type: "number", title: "Length (m)", ...form.length },
    width: { type: "number", title: "Width (m)", ...form.width },
    height: { type: "number", title: "Height (m)", ...form.height },
    plankCount: { type: "integer", title: "Top planks", ...form.plankCount },
    plankThickness: { type: "number", title: "Plank thickness (m)", ...form.plankThickness },
    beamThickness: { type: "number", title: "Frame thickness (m)", ...form.beamThickness },
    taper: { type: "number", title: "Leg taper", ...range(0.55, 1, 0.82) },
    splay: { type: "number", title: "Feet splay (m)", ...range(0, 0.10, 0.035),
      description: "Spread the feet within the available footprint." },
  } satisfies Record<NumericSetting, NumericField>;
  return { ...numbers, runner: { type: "boolean", title: "Woven runner", default: false,
    description: prop === "table" ? "Drape cloth across the tabletop and over both edges." : "Available on tables." } };
}

export function resolveFurnitureSettings(prop: string, value: unknown): FurnitureSettings {
  if (!isFurnitureProp(prop)) throw new Error("Furniture settings require a table, bench or stool");
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Furniture settings must be an object");
  }
  const fields = furnitureFields(prop);
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(fields, key)) throw new Error(`Unknown furniture setting ${key}`);
  }
  const data = value as Record<string, unknown>;
  const numeric = (key: NumericSetting) => {
    const field = fields[key];
    const entry = Object.hasOwn(data, key) ? data[key] : field.default;
    if (typeof entry !== "number" || !Number.isFinite(entry)
      || (field.type === "integer" && !Number.isSafeInteger(entry)) || entry < field.minimum || entry > field.maximum) {
      throw new Error(`${field.title} must be ${field.type === "integer" ? "an integer" : "a number"} from ${field.minimum} to ${field.maximum}`);
    }
    return entry;
  };
  const runner = Object.hasOwn(data, "runner") ? data.runner : fields.runner.default;
  if (typeof runner !== "boolean" || (runner && prop !== "table")) throw new Error("A woven runner requires a table");
  return {
    seed: numeric("seed"), length: numeric("length"), width: numeric("width"), height: numeric("height"),
    plankCount: numeric("plankCount"), plankThickness: numeric("plankThickness"),
    beamThickness: numeric("beamThickness"), taper: numeric("taper"), splay: numeric("splay"), runner,
  };
}
