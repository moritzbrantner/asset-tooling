// The anatomical humans' pinned outside sources and tools (adapters/blender/anatomical-humans/sources.json,
// docs/anatomical-humans.md): the MPFB add-on, MakeHuman's CC0 assets, the CMU motion capture takes and the NeDO cloth
// solver. Acquisition is explicit (scripts/install-anatomical-humans.ts); a build only reads what is installed.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { sha256Bytes } from "../src/hash.ts";

export const ROOT = path.resolve(import.meta.dir, "..");
export const AUTHORED = path.join(ROOT, "adapters/blender/anatomical-humans");
/** The recipes, each by name: CI runs this suite for a change to these, not to every file beside them. */
export const RECIPES = [
  "anatomical_humans_build.py", "anatomical_human.py", "human_clips.py", "hand_grips.py", "hand_poses.py", "measured_grips.py", "grip_review.py", "limb_joints.py", "library_motion.py", "nedo_cloth.py", "skirt_motion.py", "draped_garments.py", "garment_patterns.py", "garment_looks.py", "head_cloths.py", "resident_clothing.py",
].map((name) => path.join(path.dirname(AUTHORED), name));
/** Ignored, like the managed Blender. */
export const TOOLS = path.join(ROOT, ".artifacts/toolchain/anatomical-humans");
export const PROFILE = path.join(TOOLS, "profile");
export const TAKES = path.join(TOOLS, "takes");
export const NEDO = path.join(TOOLS, "nedo");
export const NEDO_PYTHON = path.join(TOOLS, "nedo-env/bin/python");
/** handhold, which closes the hands and solves the arms (scripts/hands.ts). */
export const HANDHOLD = path.join(TOOLS, "handhold");
export const HANDS = path.join(ROOT, "scripts/hands.ts");
/** The CC0 clip libraries, from the repository's own canonical payloads. */
export const LIBRARIES = [
  "assets/canonical/quaternius.universal-animation-library-2-standard.ual2-standard-glb/UAL2_Standard.glb",
  "assets/canonical/quaternius.universal-animation-library-standard.animationlibrary-godot-standard-glb/AnimationLibrary_Godot_Standard.glb",
].map((file) => path.join(ROOT, file));

type Pin = { url: string; sha256: string; byteLength: number };
export type Sources = {
  mpfb: Pin & { version: string }; "makehuman-system-assets": Pin; "makehuman-beards": Pin;
  takes: { repository: string; commit: string; files: Record<string, { what: string; sha256: string; byteLength: number }> };
  nedo: { repository: string; commit: string; python: string; packages: string[] };
  handhold: { repository: string; commit: string };
};
export type ClipPart = { clip: string };
export type Clip = { base: ClipPart; layers?: ClipPart[]; after?: string; seat?: boolean; props?: { prop: string }[] };

export const readSources = async (): Promise<Sources> => JSON.parse(await readFile(path.join(AUTHORED, "sources.json"), "utf8"));
export const readClips = async (): Promise<Record<string, Clip>> => JSON.parse(await readFile(path.join(AUTHORED, "clips.json"), "utf8"));

/** The capture takes a clip table plays; library clips have names, takes are `subject_trial`. */
export const takesOf = (clips: Record<string, Clip>): string[] =>
  [...new Set(Object.values(clips).flatMap((clip) => [clip.base, ...(clip.layers ?? [])].map((part) => part.clip)).filter((clip) => /^\d+_\d+$/.test(clip)))].sort();

/** Downloads `pin` to `file` unless it is already there; fails closed on any other bytes. */
export async function acquire(pin: Pin, file: string): Promise<string> {
  const matches = (bytes: Uint8Array) => bytes.length === pin.byteLength && sha256Bytes(bytes) === pin.sha256;
  const present = await readFile(file).then((bytes) => new Uint8Array(bytes), () => undefined);
  if (present && matches(present)) return file;
  const response = await fetch(pin.url, { redirect: "follow", signal: AbortSignal.timeout(600_000) });
  if (!response.ok) throw new Error(`${pin.url}: ${response.status} ${response.statusText}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!matches(bytes)) throw new Error(`${pin.url} does not match its pin (${pin.sha256}, ${pin.byteLength} bytes)`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(`${file}.partial`, bytes);
  await rename(`${file}.partial`, file);
  return file;
}

/** Runs a tool to its end; its output is shown only when it fails. */
export async function run(command: string, args: string[], env: Record<string, string> = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (data) => { output += data; });
    child.stderr.on("data", (data) => { output += data; });
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve(output) : reject(new Error(`${path.basename(command)} ${args.at(-1)} failed (${code}):\n${output.split("\n").filter((line) => /^\w*Error: |^error: /.test(line)).join("\n")}\n${output.slice(-4000)}`)));
  });
}

/** One Blender step of adapters/blender/anatomical_humans_build.py, in the add-on's own profile. */
export async function blenderStep(step: "wardrobe" | "person" | "stage" | "pack" | "unpack" | "export" | "review", request: Record<string, unknown>, work: string): Promise<void> {
  const blender = process.env.ASSET_TOOLING_BLENDER;
  if (!blender) throw new Error("set ASSET_TOOLING_BLENDER (mise run setup)");
  if (!existsSync(path.join(PROFILE, "installed"))) throw new Error("run `bun scripts/install-anatomical-humans.ts` first");
  const file = path.join(work, `${step}-${crypto.randomUUID()}.json`);
  await writeFile(file, JSON.stringify({ step, request }));
  try {
    await run(blender, ["-b", "--python-exit-code", "1", "--python", RECIPES[0]!, "--", file], { BLENDER_USER_RESOURCES: PROFILE });
  } finally {
    await rm(file, { force: true });
  }
}
