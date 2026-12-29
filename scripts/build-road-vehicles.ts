// Build the road vehicles (docs/road-vehicles.md) from adapters/blender/road_vehicles.py:
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-road-vehicles.ts [--textures full|half] --out <directory>
// The catalogued CC0 packs under assets/canonical/ must be there (git lfs pull --include="assets/canonical/opengameart.*").
import { extractZipMember } from "../src/catalog-zip.js";
import { runKitCli } from "../src/kit-bundle.js";
import { buildAtlasKit, catalogArchive, type AtlasKit, type AtlasPiece } from "./atlas-kit.js";

const PACK = "opengameart.free-low-poly-vehicles-pack", TRANSPORT = "opengameart.lowpoly-public-transport";
const FOLDER = "Free Low Poly Vehicles Pack by Rgsdev";
/** The file each vehicle is adapted from. */
export const VEHICLE_SOURCES = {
  small: "Hatchback/Hatchback.fbx", saloon: "Sedan/Sedan.fbx", estate: "SUV/SUV.fbx", suv: "SUV/SUV.fbx", taxi: "Taxi/Taxi.fbx", van: "Van/Van.fbx",
  tractor: "Truck/Truck.fbx", trailer: "Truck with trailer/Truck with trailer.fbx", bus: "Bus/Bus.fbx",
} as const;
export type Vehicle = keyof typeof VEHICLE_SOURCES;
export const VEHICLES = Object.keys(VEHICLE_SOURCES) as Vehicle[];
/** Metres; road_vehicles.py's MOTOR. A trailer hangs on a tractor and makes a lorry of eleven metres. */
export const VEHICLE_SIZES: Record<Vehicle, readonly [length: number, width: number, height: number]> = {
  small: [3.95, 1.70, 1.50], saloon: [4.70, 1.80, 1.44], estate: [4.75, 1.80, 1.52], suv: [4.55, 1.88, 1.74], taxi: [4.75, 1.80, 1.64], van: [5.70, 2.00, 2.55],
  tractor: [4.60, 2.50, 3.10], trailer: [8.80, 2.50, 3.70], bus: [12.0, 2.55, 3.15],
};
export const CYCLISTS = ["a", "b", "c"] as const;
export const PEDAL_PHASES = 12;

const pieces: Record<string, AtlasPiece> = {};
for (const vehicle of VEHICLES) {
  pieces[`${vehicle}.paint`] = { ceiling: [900], solid: true };
  pieces[`${vehicle}.trim`] = { ceiling: [560] };
  pieces[`${vehicle}.far`] = { ceiling: [140], solid: true };
}
pieces["wheel.car"] = { ceiling: [200] };
pieces["wheel.heavy"] = { ceiling: [220] };
pieces["wheel.bicycle"] = { ceiling: [260, 130] };
for (const letter of CYCLISTS) pieces[`cyclist.trim-${letter}`] = { ceiling: [1200, 440], solid: true };
pieces["cyclist.coat"] = { ceiling: [240, 100] };
for (let phase = 0; phase < PEDAL_PHASES; phase += 1) pieces[`cyclist.legs-${String(phase).padStart(2, "0")}`] = { ceiling: [400, 200] };
pieces["cyclist.far"] = { ceiling: [140] };
pieces["lamp"] = { ceiling: [100] };

export const ROAD_VEHICLES: AtlasKit = {
  release: "road-vehicles", tar: "road-vehicles.kit.tar", prefix: "road",
  script: "road_vehicles.py", sources: { common: "kit_common.py", base: "railway_kit.py" },
  async extra(piece) {
    const [name, part] = piece.split(".") as [string, string | undefined];
    const member = name === "wheel" ? { car: "Sedan/Sedan.fbx", heavy: "Bus/Bus.fbx" }[part!] : VEHICLE_SOURCES[name as Vehicle];
    if (member) return { source: { name: "source.fbx", bytes: extractZipMember(await catalogArchive(PACK), `${FOLDER}/${member}`) } };
    if (name === "cyclist" && part!.startsWith("trim-")) return { source: { name: "source.fbx", bytes: extractZipMember(await catalogArchive(TRANSPORT), "Public Transport/FBX/SquareFrameBicycle.fbx") } };
    return {};
  },
  pieces,
  distances: [30, 60],
  descriptor: {
    schema: "road-vehicles-descriptor-v1", name: "road-vehicles-descriptor", material: "road-vehicles",
    facing: "+X is ahead, +Z the right.",
    origin: "The ground under the middle of a vehicle; under its coupling for the trailer; the hub of a wheel, whose outer face looks to +Z.",
    parts: "A vehicle is <name>.paint, which a game tints, <name>.trim in its own colours, and a wheel at every place in the trim's `wheels` (scaled to `radius` over the wheel's own, turned half round on the left). <name>.far is all of it at once, to be tinted, for vehicles smaller than about fifty pixels. A cyclist is cyclist.trim-<letter> (bicycle, head and hands), cyclist.coat to be tinted, one of the cyclist.legs-<phase>, twelve to a turn of the cranks, and two bicycle wheels. `lamps` are the middles of the lamps; the piece `lamp` is a ball a metre across, to be scaled and drawn shining there.",
    lorry: "The trailer's origin lies on the tractor's `coupling`; it follows its own wheels.",
    phases: PEDAL_PHASES,
  },
  extras: ["wheels", "lamps", "coupling", "radius", "width", "phases"],
};

export const buildRoadVehicles = (options: { outDir: string; log?: (line: string) => void }) => buildAtlasKit(ROAD_VEHICLES, options);

if (import.meta.main) await runKitCli("scripts/build-road-vehicles.ts", ROAD_VEHICLES.release, buildRoadVehicles, { descriptorFile: true });
