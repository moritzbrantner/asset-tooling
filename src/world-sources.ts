import { readFile } from "node:fs/promises";
import pins from "../adapters/blender/world-sources.json";
import { pinnedWorldSource } from "./pinned-world-source.js";
import type { GeometryNodeGroup, GeometryNodeSocket } from "./geometry-nodes.js";
import { sha256Bytes } from "./hash.js";
import { canonicalJson } from "./canonical.js";

function number(
  name: string,
  value: number,
  min: number,
  max: number,
  description: string,
  type = "FLOAT",
): GeometryNodeSocket {
  return {
    name,
    identifier: name,
    type,
    geometryKind: null,
    description,
    default: value,
    min,
    max,
    subtype: null,
    supported: true,
  };
}

const seed = number("Seed", 42, 0, 1000000, "Variation within the selected generator.", "INT");
const scale = number("Scale", 1, 0.1, 4, "Uniform multiplier on the generated dimensions.");
const objects = [
  { name: "Infinigen Table", description: "Dining table with a procedural base and top.", inputs: [
    number("Length", 1.6, 1, 3, "Table length in metres."),
    number("Depth", 0.9, 0.65, 1.3, "Table depth in metres."),
    number("Height", 0.75, 0.6, 1, "Table height in metres."),
  ] },
  { name: "Infinigen Chair", description: "Dining chair with a seeded seat, back and legs.", inputs: [scale] },
  { name: "Infinigen Bench", description: "Bench with a seeded seat and base.", inputs: [scale] },
  { name: "Infinigen Sofa", description: "Skirted sofa with arms and cushions.", inputs: [scale] },
  { name: "Infinigen Flower", description: "Flower head with radial petals and a central disk.", inputs: [scale] },
  { name: "Infinigen Plant", description: "Basal plant with leaves around a common centre.", inputs: [
    scale, number("Leaves", 12, 4, 32, "Number of leaves.", "INT"),
  ] },
];
const usesInfinigen = (name: string) => objects.some(object => object.name === name);

const definitions = [
  ...objects,
  {
    name: "French House",
    description: "IRCSS GenerateHouse on its HouseOne footprint.",
    inputs: [
      number("Floors", 2, 1, 4, "NumberFloor on the original building.", "INT"),
      number("Roof Curvature", 1.3, 0.5, 2, "Curve of the tiled roof."),
      number("Roof Hue", 0.045, 0, 1, "Hue of the fired roof tiles."),
    ],
  },
  {
    name: "MTree",
    description: "Modular Tree trunk and two branching orders.",
    inputs: [
      number("Height", 8, 2, 16, "Trunk length in metres."),
      number("Spread", 3, 0.5, 6, "Primary branch length in metres."),
      number("Density", 2, 1, 4, "Branches per metre."),
      number("Leaves", 4, 0, 8, "Leaves per twig ring. Zero produces winter branches.", "INT"),
    ],
  },
  ...["Boulder", "Cliff", "River", "Mountain", "Canyon", "Mesa", "Volcano"].map((shape, index) => ({
    name: "Infinigen " + shape,
    description: "Infinigen2 " + shape.toLowerCase() + " relief using A.N.T. Landscape.",
    inputs: [
      number("Width", index === 0 ? 2 : 30, 0.5, 200, "Horizontal extent in metres."),
      number("Height", index === 0 ? 1.3 : 8, 0.1, 100, "Vertical extent in metres."),
      number("Resolution", 64, 16, 256, "Samples per axis.", "INT"),
    ],
  })),
];

type Pin = keyof typeof pins;
function dependencies(name: string): Pin[] {
  if (usesInfinigen(name)) {
    return [];
  }
  if (name === "French House") {
    return ["house.blend"];
  }
  if (name === "MTree") {
    return ["mtree.whl"];
  }
  return (Object.keys(pins) as Pin[]).filter(
    (key) => key.endsWith(".py") && (key !== "boulder.py" || name === "Infinigen Boulder"),
  );
}

// Loaded only for a group that runs Infinigen: scripts/publish-release.ts counts on this module for that (#1275).
const infinigen = () => import("./infinigen-mesh.js");

/** Every world source's name, without reading its files. */
export const worldSourceNames: readonly string[] = definitions.map(({ name }) => name);

/**
 * The world sources as groups, with the files they run. `requested` is the one group a run asks for: the Infinigen
 * object generators and their pinned environment are then read only if it is one of them.
 */
export async function worldSources(requested?: string) {
  const script = await readFile(new URL("../adapters/blender/world_sources.py", import.meta.url));
  const seeded = await readFile(new URL("../adapters/blender/seeded.py", import.meta.url));
  const runtime = requested === undefined || usesInfinigen(requested) ? await (await infinigen()).infinigenSources() : undefined;
  const groups = definitions.filter(({ name }) => runtime || !usesInfinigen(name)).map(({ name, description, inputs }): GeometryNodeGroup => ({
    name,
    description,
    inputs: [seed, ...inputs],
    outputs: [
      {
        name: "Mesh",
        identifier: "Mesh",
        type: "GEOMETRY",
        geometryKind: "mesh",
        description: "Grounded mesh in metres.",
        default: null,
        min: null,
        max: null,
        subtype: null,
        supported: true,
      },
    ],
    role: "group",
    family: "world_sources",
    supported: true,
    diagnostics: [],
    digest: sha256Bytes(
      canonicalJson([
        name,
        inputs,
        seed,
        sha256Bytes(script),
        sha256Bytes(seeded),
        ...(runtime && usesInfinigen(name) ? [sha256Bytes(runtime.script), sha256Bytes(runtime.requirements)] : []),
        dependencies(name).map((key) => pins[key]),
      ]),
    ),
  }));
  return { groups, script, seeded, runtime };
}

export async function worldInputs(name: string, values: Record<string, unknown>, runtime: Awaited<ReturnType<typeof worldSources>>["runtime"]) {
  const files: Record<string, Uint8Array> = {};
  if (usesInfinigen(name)) {
    if (!runtime) throw new Error(`${name} needs the Infinigen sources`);
    const { infinigenInputs } = await infinigen();
    Object.assign(files, await infinigenInputs(runtime, name, values));
  }
  for (const key of dependencies(name)) {
    files[key] = await pinnedWorldSource(key);
  }
  return files;
}
