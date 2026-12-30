// Kits that live in another repository, a game or a moenarch-games/kit-* one (Decision 9.1.3, docs/kits-in-games.md): their
// recipes are read from there, and the finished models are written back into it.
import path from "node:path";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { kitBudget, kitBudgetViolations, kitCost } from "../scripts/report-kit-costs.ts";
import type { ReleaseBudgetData } from "../scripts/release-data.ts";
import { ASSET_BUNDLE_REF_FILE } from "./asset-bundle-pack.js";
import { configuredBlenderVersion, readBlenderRecipeSource } from "./blender-recipe-source.js";
import { sha256Bytes } from "./hash.js";
import { takeKitTextureMode } from "./kit-bundle.js";

export { kitBudget, kitBudgetViolations, kitCost };

/** Where this repository is, for a script that reads its catalogue or its canonical sources. */
export const TOOLING = path.resolve(import.meta.dirname, "..");

/** A finished kit of `repository` as the input of another one, in the form `releasedKit` gives a released one. */
export async function finishedKit(repository: string, name: string): Promise<{ directory: string; sha256: string }> {
  const directory = path.join(repository, "assets/kits", name);
  return { directory, sha256: sha256Bytes(await readFile(path.join(directory, "manifest.json"))) };
}

/** Reads a recipe from `folder`, or, when it is not there, the one of this repository that kits share. */
export async function readKitRecipe(folder: string, filename: string): ReturnType<typeof readBlenderRecipeSource> {
  if (!/^[a-z_]+\.py$/.test(filename)) throw new Error("a kit's recipe must be a Python basename");
  const bytes = await readFile(path.join(folder, filename)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  return bytes ? { bytes, sha256: sha256Bytes(bytes), blenderVersion: await configuredBlenderVersion() } : readBlenderRecipeSource(filename);
}

/** Replaces `finished` with the bundle and what it was made from (`lineage.json`). The bundle's files are named by their contents, so what has not changed stays the same file. */
export async function writeFinishedKit({ bundleDir, exportRefPath, lineage }: { bundleDir: string; exportRefPath: string; lineage: object }, finished: string) {
  const resources = (folder: string) => readdir(path.join(folder, "resources")).catch(() => [] as string[]);
  const before = new Set(await resources(finished));
  await rm(finished, { recursive: true, force: true });
  await mkdir(path.dirname(finished), { recursive: true });
  await cp(bundleDir, finished, { recursive: true });
  await cp(exportRefPath, path.join(finished, ASSET_BUNDLE_REF_FILE));
  await writeFile(path.join(finished, "lineage.json"), `${JSON.stringify(lineage, null, 2)}\n`);
  const after = await resources(finished);
  return { files: after.length, changed: after.filter((name) => !before.has(name)).length };
}

/**
 * The command line of a kit's build script in another repository, `[--textures full|half]`: builds in
 * `<repository>/target/kits/<name>`, holds the kit against `budget`, and writes it to `<repository>/assets/kits/<name>`.
 */
export async function runGameKit({ repository, name, budget, build }: {
  repository: string; name: string; budget: ReleaseBudgetData;
  build: (options: { outDir: string; log: (line: string) => void }) => Promise<{ bundleDir: string; exportRefPath: string; tarByteLength: number; lineage: object }>;
}) {
  const textures = takeKitTextureMode(process.argv);
  if (process.argv.length > 2) {
    console.error(`Usage: ASSET_TOOLING_BLENDER=<blender> bun ${path.relative(process.cwd(), process.argv[1]!)} [--textures full|half]`);
    process.exit(2);
  }
  const log = (line: string) => console.error(`[${name}] ${line}`);
  const built = await build({ outDir: path.join(repository, "target/kits", name), log });
  const over = kitBudgetViolations(await kitCost(built.bundleDir), kitBudget(budget));
  if (over.length) throw new Error(`${name} is over its budget: ${over.join("; ")}`);
  if (textures !== "full") return log(`${textures} textures: left in ${built.bundleDir}, not written to the repository`);
  const finished = path.join(repository, "assets/kits", name);
  const { files, changed } = await writeFinishedKit(built, finished);
  log(`${(built.tarByteLength / 1e6).toFixed(1)} MB, ${changed} of ${files} resources new, in ${path.relative(process.cwd(), finished)}`);
}
