// Build the anatomical humans (docs/anatomical-humans.md): people on MakeHuman's CC0 body, clothed, with everyday clips
// from recorded motion:
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-anatomical-humans.ts --out <directory>
//     [--person man,woman] [--clips Drink,Walk_Loop] [--cloth none] [--review]
// Each person is one GLB with every clip, a <id>.clips.json with the props' places in the hands and the measured checks,
// and one GLB per prop. The build fails when a planted foot slides, a joint jerks, food misses the mouth or a loop does
// not close. --review also renders each clip and a crossfaded sequence as MP4. Skirts are simulated with NeDO on the
// GPU; --cloth none skips that. Install the tools first: bun scripts/install-anatomical-humans.ts --cloth
import { existsSync } from "node:fs";
import { mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { AUTHORED, LIBRARIES, NEDO, NEDO_PYTHON, ROOT, TAKES, blenderStep, readClips, run } from "./anatomical-humans.ts";

/** What the review's sequence plays: seconds, or 0 for a clip's own length. */
const SEQUENCE: [string, number][] = [
  ["Hold_Mug_Loop", 2.2], ["Walk_Mug_Loop", 3.4], ["Drink", 0], ["Sit_Down_Mug", 0], ["Sit_Drink", 0], ["Stand_Up_Mug", 0], ["Hold_Mug_Loop", 2],
];

const { values } = parseArgs({
  options: { out: { type: "string" }, person: { type: "string" }, clips: { type: "string" }, cloth: { type: "string", default: "nedo" }, review: { type: "boolean", default: false } },
});
if (!values.out) throw new Error("--out <directory> is required");
if (values.cloth !== "nedo" && values.cloth !== "none") throw new Error("--cloth is nedo or none");
const out = path.resolve(values.out);
const work = path.join(out, "work");
await mkdir(work, { recursive: true });

const clips = await readClips();
const known = (await readdir(path.join(AUTHORED, "people"))).map((file) => path.basename(file, ".json")).sort();
const people = values.person?.split(",") ?? known;
const names = values.clips?.split(",") ?? Object.keys(clips);
for (const name of names) if (!clips[name]) throw new Error(`no clip ${name}; there are ${Object.keys(clips).join(", ")}`);
for (const person of people) if (!known.includes(person)) throw new Error(`no person ${person}; there are ${known.join(", ")}`);
if (values.cloth === "nedo" && !existsSync(NEDO_PYTHON)) throw new Error("NeDO is not installed: bun scripts/install-anatomical-humans.ts --cloth, or build with --cloth none");

const encode = (frames: string, file: string) =>
  run("ffmpeg", ["-loglevel", "error", "-y", "-framerate", "30", "-i", path.join(frames, "%04d.png"), "-pix_fmt", "yuv420p", "-crf", "20", file]);

for (const person of people) {
  const blend = path.join(work, `${person}.blend`);
  const cloth = path.join(work, `${person}.cloth`);
  const common = { blend, clips: path.join(AUTHORED, "clips.json"), libraries: LIBRARIES, takes: TAKES, names, out };
  const design = path.join(AUTHORED, "people", `${person}.json`);
  const drape = path.join(work, `${person}.drape`);
  const simulate = async (directory: string, name: string) => {
    const said = await run(NEDO_PYTHON, [path.join(ROOT, "adapters/python/nedo_simulate.py"), NEDO, path.join(directory, `${name}.npz`), path.join(directory, `${name}.cloth.npz`)]);
    console.log(person, said.split("\n").find((line) => line.startsWith("SIMULATED")) ?? "");
    await rm(path.join(directory, `${name}.npz`));
  };
  if (values.cloth === "nedo") {
    // The garments fall once on the resting body; their folds are baked into the finished meshes.
    await rm(drape, { recursive: true, force: true });
    await mkdir(drape, { recursive: true });
    await blenderStep("person", { blend, design, drape, stageOnly: true }, work);
    for (const file of (await readdir(drape)).sort()) await simulate(drape, path.basename(file, ".npz"));
  }
  await blenderStep("person", { blend, design, ...(values.cloth === "nedo" ? { drape } : {}) }, work);
  if (values.cloth === "nedo") {
    await rm(cloth, { recursive: true, force: true });
    await mkdir(cloth, { recursive: true });
    const simulated = values.review ? [...new Set([...names, ...SEQUENCE.map(([name]) => name)])] : names;
    await blenderStep("stage", { ...common, names: simulated, cloth }, work);
    for (const file of (await readdir(cloth)).sort()) await simulate(cloth, path.basename(file, ".npz"));
  }
  const simulated = values.cloth === "nedo" ? { cloth } : {};
  await blenderStep("export", { ...common, ...simulated }, work);
  if (values.review) {
    const frames = path.join(work, `${person}.frames`);
    await rm(frames, { recursive: true, force: true });
    await blenderStep("review", { ...common, ...simulated, frames, size: [420, 560] }, work);
    await blenderStep("review", { ...common, ...simulated, frames, size: [540, 640], sequence: SEQUENCE, camera: [-1.9, -3.5, 1.45] }, work);
    for (const name of [...names, "sequence"]) await encode(path.join(frames, name), path.join(out, `${person}.${name}.mp4`));
  }
  console.log(`${person}: ${names.length} clips in ${out}`);
}
