// Build the anatomical humans (docs/anatomical-humans.md): people on MakeHuman's CC0 body, clothed, with everyday clips
// from recorded motion:
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-anatomical-humans.ts --out <directory>
//     [--person man,woman] [--clips Drink,Walk_Loop] [--cloth stored|none] [--keep] [--textures png] [--review]
// Each person is one GLB with every clip, a <id>.clips.json with the props' places in the hands and the measured checks,
// and one GLB per prop. The build fails when a planted foot slides, a joint jerks, food misses the mouth or a loop does
// not close. --review also renders each clip and a crossfaded sequence as MP4. Skirts are simulated with NeDO on the
// GPU; --keep stores the result (Git LFS), --cloth stored builds from it without a GPU, --cloth none leaves it out. Textures are KTX2, which needs the ktx CLI; --textures png leaves them as they are. Install the tools first: bun scripts/install-anatomical-humans.ts --cloth
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { NodeIO } from "@gltf-transform/core";
import { dedup, prune, resample } from "@gltf-transform/functions";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.ts";
import { AUTHORED, HANDHOLD, HANDS, LIBRARIES, NEDO, NEDO_PYTHON, ROOT, TAKES, blenderStep, readClips, run } from "./anatomical-humans.ts";
import { buildWardrobe, encodeDressed } from "./garment-looks.ts";

/** What the review's sequence plays: seconds, or 0 for a clip's own length. */
const SEQUENCE: [string, number][] = [
  ["Hold_Mug_Loop", 2.2], ["Walk_Mug_Loop", 3.4], ["Drink", 0], ["Sit_Down_Mug", 0], ["Sit_Drink", 0], ["Stand_Up_Mug", 0], ["Hold_Mug_Loop", 2],
];

const encode = (frames: string, file: string) =>
  run("ffmpeg", ["-loglevel", "error", "-y", "-framerate", "30", "-i", path.join(frames, "%04d.png"), "-pix_fmt", "yuv420p", "-crf", "20", file]);

/** The exported GLB as a game loads it: KTX2 textures as the kits encode theirs, and keys only where a joint changes course. */
async function compress(work: string, source: string, file: string): Promise<void> {
  const document = await new NodeIO().read(source);
  await document.transform(resample({ tolerance: 1e-4 }), dedup(), prune());
  const { asset } = await storeAssetObject(work, { bytes: await new NodeIO().writeBinary(document), kind: "model", mediaType: "model/gltf-binary" });
  const [small] = await encodeDressed(work, "anatomical-humans", [asset]);
  await writeFile(file, await resolveAssetObject(work, small!));
}

/** The kept simulations (Git LFS): a build from them needs no graphics card, and gives the same clothes every time. */
export const clothStore = (person: string) => path.join(ROOT, "assets/authored/villagers", `${person}.cloth.npz`);

/** Builds one person into `out`: the exported GLBs with PNG textures, the clip record and the props. `wardrobe` is `buildWardrobe`'s. */
export async function buildPerson({ person, names, wardrobe, cloth: mode, keep, work, out, simulate: extra = [], log = console.log }: {
  person: string; names: string[]; wardrobe: string; cloth: "nedo" | "stored" | "none"; keep?: boolean; work: string; out: string; simulate?: string[]; log?: (line: string) => void;
}) {
  const blend = path.join(work, `${person}.blend`), cloth = path.join(work, `${person}.cloth`), drape = path.join(work, `${person}.drape`);
  const design = path.join(AUTHORED, "people", `${person}.json`), store = clothStore(person);
  const common = { blend, design, clips: path.join(AUTHORED, "clips.json"), libraries: LIBRARIES, takes: TAKES, names, out, wardrobe, drape, cloth, store,
    hands: [{ bun: process.execPath, script: HANDS, checkout: HANDHOLD }, path.join(work, `${person}.hands`)] };
  for (const directory of [cloth, drape, out]) {
    await rm(directory, { recursive: true, force: true });
    await mkdir(directory, { recursive: true });
  }
  const simulate = async (directory: string) => {
    // ASSET_TOOLING_GPU_LOCK, such as "heavy --gpu", takes a shared machine's GPU for the few minutes this needs.
    const [command, ...before] = [...(process.env.ASSET_TOOLING_GPU_LOCK?.split(" ") ?? []), NEDO_PYTHON] as [string, ...string[]];
    const said = await run(command, [...before, path.join(ROOT, "adapters/python/nedo_simulate.py"), NEDO, directory]);
    for (const line of said.split("\n").filter((line) => line.startsWith("SIMULATED"))) log(`${person} ${line}`);
  };
  if (mode === "stored") await blenderStep("unpack", common, work);
  if (mode === "nedo") {
    // The garments fall once on the resting body; their folds are baked into the finished meshes.
    await blenderStep("person", { ...common, stageOnly: true }, work);
    await simulate(drape);
  }
  const { drape: _drape, cloth: _cloth, ...undressed } = common;
  const dressed = mode === "none" ? undressed : common;
  await blenderStep("person", dressed, work);
  if (mode === "nedo") {
    await blenderStep("stage", { ...common, hands: undefined, names: [...new Set([...names, ...extra])] }, work);
    await simulate(cloth);
    if (keep) {
      await mkdir(path.dirname(store), { recursive: true });
      await blenderStep("pack", { ...common, hands: undefined }, work);
      await blenderStep("unpack", common, work);
    }
  }
  await blenderStep("export", dressed, work);
  return dressed;
}

async function main() {
  const { values } = parseArgs({
    options: { out: { type: "string" }, person: { type: "string" }, clips: { type: "string" }, cloth: { type: "string", default: "nedo" }, textures: { type: "string", default: "ktx2" }, review: { type: "boolean", default: false }, keep: { type: "boolean", default: false } },
  });
  if (!values.out) throw new Error("--out <directory> is required");
  const mode = values.cloth;
  if (mode !== "nedo" && mode !== "stored" && mode !== "none") throw new Error("--cloth is nedo, stored or none");
  if (values.textures !== "ktx2" && values.textures !== "png") throw new Error("--textures is ktx2 or png");
  const out = path.resolve(values.out);
  const work = path.join(out, "work");
  await mkdir(work, { recursive: true });

  const clips = await readClips();
  const known = (await readdir(path.join(AUTHORED, "people"))).map((file) => path.basename(file, ".json")).sort();
  const people = values.person?.split(",") ?? known;
  const names = values.clips?.split(",") ?? Object.keys(clips);
  for (const name of names) if (!clips[name]) throw new Error(`no clip ${name}; there are ${Object.keys(clips).join(", ")}`);
  for (const person of people) if (!known.includes(person)) throw new Error(`no person ${person}; there are ${known.join(", ")}`);
  if (mode === "nedo" && !existsSync(NEDO_PYTHON)) throw new Error("NeDO is not installed: bun scripts/install-anatomical-humans.ts --cloth, or build with --cloth none");

  const wardrobe = await buildWardrobe(work, people);
  for (const person of people) {
    const exported = path.join(work, `${person}.export`);
    const dressed = await buildPerson({ person, names, wardrobe, cloth: mode, keep: values.keep, work, out: exported, ...(values.review ? { simulate: SEQUENCE.map(([name]) => name) } : {}) });
    for (const file of await readdir(exported)) {
      const source = path.join(exported, file), target = path.join(out, file);
      if (values.textures === "ktx2" && file.startsWith("human.") && file.endsWith(".glb")) await compress(work, source, target);
      else await copyFile(source, target);
    }
    if (values.review) {
      const frames = path.join(work, `${person}.frames`);
      await rm(frames, { recursive: true, force: true });
      await blenderStep("review", { ...dressed, frames, size: [420, 560] }, work);
      await blenderStep("review", { ...dressed, frames, size: [540, 640], sequence: SEQUENCE, camera: [-1.9, -3.5, 1.45] }, work);
      for (const name of [...names, "sequence"]) await encode(path.join(frames, name), path.join(out, `${person}.${name}.mp4`));
    }
    console.log(`${person}: ${names.length} clips in ${out}`);
  }
}

if (import.meta.main) await main();
