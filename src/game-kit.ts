// Kits that live in another repository, a game or a moenarch-games/kit-* one (Decision 9.1.3, docs/kits-in-games.md): their
// recipes are read from there, and the finished models are written back into it.
import path from "node:path";
import pLimit from "p-limit";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { kitBudget, kitBudgetViolations, kitCost } from "../scripts/report-kit-costs.ts";
import { packDownloads } from "../scripts/pack-downloads.ts";
import type { ReleaseBudgetData } from "../scripts/release-data.ts";
import { ASSET_BUNDLE_REF_FILE } from "./asset-bundle-pack.js";
import { configuredBlenderVersion, readBlenderRecipeSource } from "./blender-recipe-source.js";
import { sha256Bytes } from "./hash.js";
import { takeKitTextureMode } from "./kit-bundle.js";

export { kitBudget, kitBudgetViolations, kitCost, pLimit };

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

const LINEAGE = "lineage.json";
const checksums = async (folder: string) => new Map(await Promise.all((await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []))
  .filter((entry) => entry.isFile() && entry.name !== LINEAGE)
  .map(async (entry) => { const file = path.join(entry.parentPath, entry.name); return [path.relative(folder, file), sha256Bytes(await readFile(file))] as const; })));

type Built = { bundleDir: string; exportRefPath: string; lineage: object };

/**
 * Replaces `finished` with the bundle and what it was made from (`lineage.json`), or, for a game that loads single files,
 * with those of `files` that the build wrote beside the bundle. A bundle names its files by their contents, so what has not
 * changed stays the same file.
 */
export async function writeFinishedKit({ bundleDir, exportRefPath, lineage }: Built, finished: string, files?: readonly string[]) {
  const before = await checksums(finished);
  await rm(finished, { recursive: true, force: true });
  await mkdir(finished, { recursive: true });
  if (files) {
    for (const file of files) await cp(path.join(path.dirname(bundleDir), file), path.join(finished, file));
  } else {
    await cp(bundleDir, finished, { recursive: true });
    await cp(exportRefPath, path.join(finished, ASSET_BUNDLE_REF_FILE));
  }
  await writeFile(path.join(finished, LINEAGE), `${JSON.stringify(lineage, null, 2)}\n`);
  const after = await checksums(finished);
  return { files: after.size, changed: [...after].filter(([name, sum]) => before.get(name) !== sum).length };
}

/** The files that `packDownloads` wrote for a page, the index among them: for `files` of `runGameKit`. */
export function downloadFiles({ index, indexFile }: Awaited<ReturnType<typeof packDownloads>>): string[] {
  const listed = index.entries.flatMap(({ files, textures, clips }) => [...files, ...textures, ...(clips ? [clips] : [])]);
  return [...new Set([path.basename(indexFile), ...listed])];
}

/**
 * The command line of a kit's build script in another repository, `[--textures full|half]`: builds in
 * `<repository>/target/kits/<name>`, holds the kit against its `budget`, if it has one, and writes it to
 * `<repository>/assets/kits/<name>`: the whole bundle, or only `files` (see `writeFinishedKit`).
 */
export async function runGameKit<B extends Built>({ repository, name, budget, files: wanted, build }: {
  repository: string; name: string; budget?: ReleaseBudgetData; files?: readonly string[] | ((built: B) => readonly string[]);
  build: (options: { outDir: string; log: (line: string) => void }) => Promise<B>;
}) {
  const textures = takeKitTextureMode(process.argv);
  if (process.argv.length > 2) {
    console.error(`Usage: ASSET_TOOLING_BLENDER=<blender> bun ${path.relative(process.cwd(), process.argv[1]!)} [--textures full|half]`);
    process.exit(2);
  }
  const log = (line: string) => console.error(`[${name}] ${line}`);
  const built = await build({ outDir: path.join(repository, "target/kits", name), log });
  const over = budget ? kitBudgetViolations(await kitCost(built.bundleDir), kitBudget(budget)) : [];
  if (over.length) throw new Error(`${name} is over its budget: ${over.join("; ")}`);
  if (textures !== "full") return log(`${textures} textures: left in ${built.bundleDir}, not written to the repository`);
  const finished = path.join(repository, "assets/kits", name);
  const { files, changed } = await writeFinishedKit(built, finished, typeof wanted === "function" ? wanted(built) : wanted);
  log(`${changed} of ${files} files new, in ${path.relative(process.cwd(), finished)}`);
}
