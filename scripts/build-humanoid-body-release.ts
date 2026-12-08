// Build one generic body's rolling release (#846) for the Publish rolling releases workflow:
//   bun scripts/build-humanoid-body-release.ts --out <out> --figure male|female
// The generic body is the Ranger figure build's `body` product (scripts/build-ranger-character.ts): the Universal Base
// Characters body in its underwear on the Ranger's rig, split into `body.<region>` nodes, with the Ranger's clips, sockets,
// face, physique, hair and skins and no clothes. The humanoid garment library (humanoid-clothing) dresses it. Like the Ranger release it
// writes the tar, its export.ref.json and lineage.json, and the per-entry downloads (scripts/pack-downloads.ts) to <out>,
// then the body's levels of detail beside them (#995, scripts/humanoid-lods.ts addBodyLevels): `<key>.<variant>.lods.gltf`
// reading the download's own .bin, its index-only `.lods.bin` and `<release>.lods.json` with the measured chains.
// The 3d-lab checkout of the pinned `three-d-animation-retarget` processor is ASSET_TOOLING_PROCESSOR_CHECKOUT_3DLAB;
// KTX2 encoding needs KTX-Software's `ktx` (ASSET_TOOLING_KTX or on PATH).
import path from "node:path";
import { writeFile } from "node:fs/promises";
import { HUMANOID_BODY_KEYS, RANGER_CLIP_DOWNLOADS, RANGER_FIGURES, buildRangerCharacter, type RangerFigure } from "./build-ranger-character.ts";
import { RANGER_CLIP_FAMILY_LIMIT_MB } from "./build-ranger-release.ts";
import { packDownloads } from "./pack-downloads.ts";
import { addBodyLevels } from "./humanoid-lods.ts";
import { useSharedGenerationCache } from "./generation-cache.ts";

/** The rolling release name of a generic body (`humanoid.body.male` -> `humanoid-body-male`). */
export const humanoidBodyReleaseName = (figure: RangerFigure) => HUMANOID_BODY_KEYS[figure].replaceAll(".", "-");

export async function buildHumanoidBodyRelease({ outDir, figure, processorCheckout, log = () => {} }: {
  outDir: string; figure: RangerFigure; processorCheckout: string; log?: (line: string) => void;
}) {
  const out = path.resolve(outDir);
  const result = await buildRangerCharacter({ processorCheckout, outDir: out, figure, product: "body", log: (line) => log(`[body] ${line}`) });
  await writeFile(path.join(out, "lineage.json"), `${JSON.stringify(result.lineage, null, 2)}\n`);
  const { indexFile } = await packDownloads({
    bundleDir: result.bundleDir, outDir: out, name: humanoidBodyReleaseName(figure), clips: `${HUMANOID_BODY_KEYS[figure]}/default`,
    clipFamilies: RANGER_CLIP_DOWNLOADS, clipFamilyLimitBytes: RANGER_CLIP_FAMILY_LIMIT_MB * 1e6, log: (line) => log(`[downloads] ${line}`),
  });
  // #995: the body's index-only levels beside its downloads, reading their .bin (scripts/humanoid-lods.ts).
  const lods = await addBodyLevels({ dir: out, key: HUMANOID_BODY_KEYS[figure], release: humanoidBodyReleaseName(figure),
    workspace: path.join(out, "lod-silhouettes"), log: (line) => log(`[levels] ${line}`) });
  return { tar: result.tar, tarSha256: result.tarSha256, exportRefPath: result.exportRefPath, index: indexFile, levels: Object.keys(lods.variants) };
}

if (import.meta.main) {
  const args = process.argv.slice(2), option = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const outDir = option("--out"), figure = option("--figure"), processorCheckout = process.env.ASSET_TOOLING_PROCESSOR_CHECKOUT_3DLAB;
  if (!outDir || !figure || !Object.hasOwn(RANGER_FIGURES, figure) || !processorCheckout) {
    console.error("Usage: ASSET_TOOLING_PROCESSOR_CHECKOUT_3DLAB=<absolute 3d-lab checkout> bun scripts/build-humanoid-body-release.ts --out <out> --figure male|female");
    process.exit(2);
  }
  useSharedGenerationCache();
  try {
    console.log(JSON.stringify(await buildHumanoidBodyRelease({ outDir, figure: figure as RangerFigure, processorCheckout, log: (line) => console.error(line) }), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
