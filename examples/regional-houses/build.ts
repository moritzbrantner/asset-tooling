import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { writeAtomicIfChanged } from "../../src/asset-bundle-files.ts";
import finish from "./finish.json";
import { terrace } from "./terrace.ts";
import spec from "./houses.json";
import { pitched, type Plan } from "./pitched.ts";

function plan(value: unknown): Plan {
  if (!value || typeof value !== "object") {
    throw new Error("Missing house");
  }
  const { id, name, style, bays, depth, floors, seed = 0, reduction = "stock" } = value as Partial<Plan>;
  if (
    typeof id !== "string" ||
    !/^[a-z][a-z0-9-]*$/.test(id) ||
    id.endsWith("-inside") ||
    Object.hasOwn(Object.prototype, id) ||
    typeof name !== "string" ||
    !name.trim() ||
    (style !== "timber" && style !== "alpine" && style !== "terrace") ||
    !bays ||
    !Number.isInteger(bays) ||
    bays < (style === "terrace" ? 3 : 2) ||
    bays > 4 ||
    !depth ||
    !Number.isInteger(depth) ||
    depth < 5 ||
    depth > 8 ||
    !floors ||
    !Number.isInteger(floors) ||
    floors < (style === "timber" ? 2 : 1) ||
    floors > (style === "timber" ? 3 : 2) ||
    !Number.isInteger(seed) ||
    seed < -2147483648 ||
    seed > 2147483647 ||
    (reduction !== "stock" && reduction !== "stock-fit") ||
    Object.keys(value).some(
      (key) => !["id", "name", "style", "bays", "depth", "floors", "seed", "reduction"].includes(key),
    )
  ) {
    throw new Error("Invalid house plan " + id);
  }
  return { id, name, style, bays, depth, floors, seed, reduction };
}

export function houses(input: { version: number; houses: unknown[] }, view = "outside") {
  if (view !== "outside" && view !== "inside" && view !== "both") {
    throw new Error("Expected outside, inside or both");
  }
  if (
    Object.keys(input).some((k) => k !== "version" && k !== "houses") ||
    input.version !== 1 ||
    !Array.isArray(input.houses) ||
    !input.houses.length
  ) {
    throw new Error("Expected house plans v1");
  }
  const plans = input.houses.map(plan);
  if (new Set(plans.map((p) => p.id)).size !== plans.length) {
    throw new Error("Duplicate house id");
  }
  const lists = plans.map((p) => (p.style === "terrace" ? terrace(p, view) : pitched(p, view)));
  const parts = Object.fromEntries(
    plans.map(({ id, reduction }) => [id, { family: "Architecture", roles: ["collision"], reduction }]),
  );
  const triangles = view === "both" ? 30000 : finish.defaults.triangles;
  return {
    lists,
    profile: { ...finish, defaults: { ...finish.defaults, triangles } },
    library: { version: 1, roots: ["models"], limits: { triangles, materials: 16 }, parts },
  };
}

if (import.meta.main) {
  const out = process.argv[2];
  if (!out) {
    throw new Error("Expected an output directory");
  }
  const { lists, library, profile } = houses(spec, process.argv[3]);
  const root = resolve(out);
  await mkdir(resolve(root, "lists"), { recursive: true });
  const save = (path: string, value: unknown) =>
    writeAtomicIfChanged(root, path, Buffer.from(JSON.stringify(value, null, 2) + "\n"));
  for (const list of lists) {
    await save("lists/" + list.id + ".list.json", list);
  }
  await save("library.json", library);
  await save("finish.json", profile);
}
