// Build the street kit (docs/street-kit.md) from adapters/blender/street_kit.py and street_surfaces.py:
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-street-kit.ts [--textures full|half] --out <directory>
import { runKitCli } from "../src/kit-bundle.js";
import { buildAtlasKit, type AtlasKit, type AtlasPiece } from "./atlas-kit.js";

export const SIGN_LIMITS = [20, 30, 40, 50, 60, 70, 80, 100, 120] as const;
export const STREET_SURFACES = ["facades", "roof-tiles", "roof-flat", "asphalt", "paving", "setts", "grass"] as const;
export const STREET_TREES = ["linden", "maple", "birch", "young", "pine", "spruce"] as const;

const pieces: Record<string, AtlasPiece> = {
  "signal.post": { ceiling: [260, 80], solid: true },
  "signal.mast": { ceiling: [460, 140], solid: true },
  "lamp.street": { ceiling: [140, 60], solid: true },
  "lamp.path": { ceiling: [160, 70], solid: true },
};
for (const sign of ["stop", "give-way", "priority", "crossing", "bus-stop", "cycle", ...SIGN_LIMITS.map((limit) => `limit-${limit}`)]) pieces[`sign.${sign}`] = { ceiling: [70, 30], solid: true };
Object.assign(pieces, {
  "bench": { ceiling: [90, 45], solid: true }, "bin": { ceiling: [80, 40], solid: true }, "bollard": { ceiling: [80, 40], solid: true },
  "shelter": { ceiling: [160], solid: true }, "cycle-stand": { ceiling: [160, 100], solid: true },
});
for (const tree of STREET_TREES) pieces[`tree.${tree}`] = { ceiling: [600, 180, 30], solid: true };
Object.assign(pieces, { "bush-1": { ceiling: [140, 40] }, "bush-2": { ceiling: [140, 40] }, "hedge": { ceiling: [24], solid: true } });
for (const surface of STREET_SURFACES) pieces[`surface.${surface}`] = { ceiling: [2] };

export const STREET_KIT: AtlasKit = {
  release: "street-kit", tar: "street.kit.tar", prefix: "street",
  script: "street_kit.py", sources: { common: "kit_common.py", base: "railway_kit.py", painter: "railway_atlas.py", surfaces: "street_surfaces.py" },
  paintsItself: (piece) => piece.startsWith("surface."),
  pieces,
  distances: [60, 180],
  descriptor: {
    schema: "street-kit-descriptor-v1", name: "street-kit-descriptor", material: "street",
    facing: "+X is the way a signal, a sign, a street lamp, a bench and a shelter look. A mast's arm reaches along +Z: over the road, for a mast on the right of those who come towards it.",
    origin: "The ground at the foot; posts, trunks and hedges reach below it.",
    surfaces: "surface.<name> is a quad that carries a material which repeats: a tile every `repeat` metres both ways. surface.facades is a page of storeys: row n of `rows` from the top, each `storey` metres high, and a bay every `bay` metres, `bays` of them to a repeat; it repeats only along the wall. Plaster, the roofs, asphalt, paving and setts are nearly neutral, to be coloured by vertex colours or a tint.",
  },
  extras: ["lenses", "light", "crown", "repeat", "storey", "bay", "bays", "rows"],
};

export const buildStreetKit = (options: { outDir: string; log?: (line: string) => void }) => buildAtlasKit(STREET_KIT, options);

if (import.meta.main) await runKitCli("scripts/build-street-kit.ts", STREET_KIT.release, buildStreetKit, { descriptorFile: true });
