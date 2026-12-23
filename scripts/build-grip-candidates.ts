// The villagers' grips for the owner's review in the Production Studio (docs/anatomical-humans.md#grips):
//
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-grip-candidates.ts [--out review/villager-grips] [--work <dir>] [--prop tankard,axe]
//
// One production candidate per prop, `villager.grip.<prop>`: the prop upright, once for each of PEOPLE, in the hands the clips give
// it. A hand is worked out, never posed: people's measured hands (adapters/blender/measured_grips.py), closed on the prop by handhold.
// So a grip the reviewer sends back is a change to the prop's line in `HOLDS` or to that module, and shows in every clip.
// `gh workflow run production-studio-candidates.yml -f candidates='review/villager-grips/*/candidate.json'` submits them from main.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, copyFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { stablePrettyJson } from "../src/canonical.ts";
import { sha256Bytes } from "../src/hash.ts";
import { hashRepositoryFiles, writeProductionCandidate } from "../src/production-candidate.ts";
import { AUTHORED, HANDHOLD, HANDS, PROFILE, blenderStep, run } from "./anatomical-humans.ts";
import { buildWardrobe } from "./build-anatomical-humans.ts";

const ROOT = path.resolve(import.meta.dir, "..");
/** The smallest, the middle and the largest hand of the villagers. */
export const PEOPLE = ["weaver", "man", "farmhand"];
/** What a grip has to measure, as `LIMITS` in adapters/blender/anatomical_humans_build.py has it for the clips. */
const LEAST_FINGERS = 4, MOST_SKIN_MM = 1.5;
const RECIPES = ["grip_review.py", "hand_grips.py", "hand_poses.py", "measured_grips.py", "human_clips.py"].map((file) => `adapters/blender/${file}`)
  .concat("adapters/blender/anatomical-humans/measured-hands.json", "scripts/hands.ts", "scripts/build-grip-candidates.ts");
const LIKE: Record<string, string> = {
  tankard: "pouring from a jug by its handle", lantern: "pouring from a jug by its handle", spoon: "holding a jug's handle (a whole fist round the spoon)",
  torch: "lifting an iron", broom: "lifting an iron", rake: "lifting an iron", axe: "lifting an iron, the haft aslant", knife: "cutting with a knife",
  loaf: "holding a cup", crate: "wiping a table (a flat hand)", bowl: "wiping a table (a flat hand)", table: "wiping a table (a flat hand)",
};

type Measured = { fingers: number; thumb: boolean; skinInPropMm: number; gapsMm: Record<string, number> };

export async function buildGripCandidates({ out, work, props, log = () => {} }: { out: string; work: string; props?: string[]; log?: (line: string) => void }) {
  await run("bun", [path.join(ROOT, "scripts/install-anatomical-humans.ts")]);
  log(`build ${PEOPLE.join(", ")}`);
  const wardrobe = await buildWardrobe(work, PEOPLE), people: Record<string, string> = {}, blender = process.env.ASSET_TOOLING_BLENDER!;
  for (const person of PEOPLE) {
    people[person] = path.join(work, `${person}.blend`);  // Their clothes need not fall for this: only the hands are looked at.
    await blenderStep("person", { blend: people[person], design: path.join(AUTHORED, "people", `${person}.json`), wardrobe, out: work }, work);
  }
  const made = path.join(work, "grips"), request = path.join(work, "grip-review.json");
  await writeFile(request, JSON.stringify({ people, out: made, hands: [{ bun: process.execPath, script: HANDS, checkout: HANDHOLD }, path.join(work, "hands")], ...(props ? { props } : {}) }));
  log("close every grip and freeze it");
  await run(blender, ["-b", "--python-exit-code", "1", "--python", path.join(ROOT, "adapters/blender/grip_review.py"), "--", request], { BLENDER_USER_RESOURCES: PROFILE });
  const measured = JSON.parse(await readFile(path.join(made, "grips.json"), "utf8")) as Record<string, Record<string, Measured>>;
  const failures = Object.entries(measured).flatMap(([prop, hands]) => Object.entries(hands)
    .filter(([, hand]) => hand.fingers < LEAST_FINGERS || hand.skinInPropMm > MOST_SKIN_MM)
    .map(([who, hand]) => `${prop} in ${who}: ${hand.fingers} fingers on it, ${hand.skinInPropMm} mm of skin in it`));
  if (failures.length) throw new Error(`grips that do not hold: ${failures.join("; ")}`);
  const recipes = await hashRepositoryFiles(ROOT, RECIPES), revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const data = await readFile(path.join(ROOT, "adapters/blender/anatomical-humans/measured-hands.json"));
  for (const [prop, hands] of Object.entries(measured)) {
    const directory = path.join(out, prop);
    await rm(directory, { recursive: true, force: true });
    await mkdir(directory, { recursive: true });
    await copyFile(path.join(made, `${prop}.glb`), path.join(directory, "lod0.glb"));
    await writeFile(path.join(directory, "grip.json"), stablePrettyJson({ prop, like: LIKE[prop] ?? null, people: PEOPLE, hands }));
    await writeProductionCandidate(directory, {
      logicalAssetId: `villager.grip.${prop}`,
      facets: ["modular-equipment", "attached-rigid"],
      config: { shows: `${prop} in the hands of ${PEOPLE.join(", ")}, frozen as the clips hold it` },
      producer: { repository: "moritzbrantner/asset-tooling", revision, processors: [{ id: "handhold", version: "3401ae6" }], receipts: [] },
      recipes, sources: [{ role: "measured-hands", sha256: sha256Bytes(data), mediaType: "application/json" }], baseline: null,
      lods: [{ path: "lod0.glb", switchDistanceM: null }],
      sockets: ["grip"],
      collision: { declaration: "none", reason: "A review model of a grip: the wearer's body owns collision, and no game loads it" },
      evidence: { "socket-alignment": { path: "grip.json", summary: `The hand people have when ${LIKE[prop] ?? "using it"}: every hand's fingers on the prop and the skin inside it, in millimetres` } },
      review: {
        instructions: [
          `Would you hold it like this? From left to right the hands of the ${PEOPLE.join(", the ")}: the smallest, a middle one and the largest.`,
          "Turn it: look at the thumb, at the fingertips and along the handle. Every clip uses this grip, so a change here changes them all.",
        ],
        views: [{ lod: 0, distanceM: 1 }, { lod: 0, distanceM: 3 }],
        poses: [],
      },
    });
    log(`${prop}: ${Object.values(hands).map((hand) => `${hand.fingers}${hand.thumb ? "+1" : ""}/${hand.skinInPropMm.toFixed(1)}`).join(" ")}`);
  }
  return Object.keys(measured);
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { out: { type: "string", default: path.join(ROOT, "review/villager-grips") }, work: { type: "string" }, prop: { type: "string" } } });
  const work = values.work ? path.resolve(values.work) : await mkdtemp(path.join(tmpdir(), "villager-grips-"));
  await mkdir(work, { recursive: true });
  const made = await buildGripCandidates({ out: path.resolve(values.out), work, ...(values.prop ? { props: values.prop.split(",") } : {}), log: (line) => console.error(`[grips] ${line}`) });
  console.log(`${made.length} candidates in ${path.relative(process.cwd(), values.out)}`);
}
