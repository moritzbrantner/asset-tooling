// When each gallery entry was added, from the repository's own history: nobody has to write a date down, and none can be
// forgotten. A catalog source counts from the commit that first named its id in catalog/sources.json, a generated entry
// from the commit that added its recipe's module.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const SOURCES = "catalog/sources.json";
/** A commit's day in the log this module asks for. Diff lines start with +, - or @@, so it cannot be one of them. */
const DAY = /^day (\d{4}-\d{2}-\d{2})$/;

/** The day each id was first added, from `git log --reverse` of the sources file with its patches. */
export function firstAddedDays(log: string): Map<string, string> {
  const days = new Map<string, string>();
  let day = "";
  for (const line of log.split("\n")) {
    day = DAY.exec(line)?.[1] ?? day;
    const id = /^\+\s*(?:\{.*?)?"id":\s*"([^"]+)"/.exec(line)?.[1];
    if (id !== undefined && !days.has(id)) days.set(id, day);
  }
  return days;
}

/** The module a recipe's import path stands for, such as `asset-tooling/recipes/fence`. */
function recipeModule(recipe: string, manifest: { name: string; exports: Record<string, unknown> }): string {
  const entry = manifest.exports[recipe.replace(manifest.name, ".")];
  if (typeof entry !== "string") throw new Error(`${manifest.name} exports no ${recipe}`);
  return entry.replace(/^\.\//, "");
}

export interface GalleryEntry { id: string; metadata: { recipe?: unknown }; addedAt?: string }

/**
 * The entries with the day they were added as `addedAt`. A checkout without its history knows no day, and the entries
 * stay as they are. An entry whose addition is not committed yet has no day either.
 */
export async function withAddedDates<Entry extends GalleryEntry>(entries: readonly Entry[], root: string, manifest: { name: string; exports: Record<string, unknown> }): Promise<Entry[]> {
  const git = async (...args: string[]) => (await promisify(execFile)("git", args, { cwd: root, maxBuffer: 1 << 28 })).stdout;
  if ((await git("rev-parse", "--is-shallow-repository")).trim() !== "false") return [...entries];
  const sources = firstAddedDays(await git("log", "--reverse", "--format=day %cs", "-p", "-U0", "--", SOURCES));
  const recipes = new Map<string, string | undefined>();
  for (const recipe of new Set(entries.map(({ metadata }) => metadata.recipe).filter((value) => typeof value === "string"))) {
    recipes.set(recipe, (await git("log", "--follow", "--diff-filter=A", "--format=%cs", "--", recipeModule(recipe, manifest))).trim().split("\n").at(-1) || undefined);
  }
  return entries.map((entry) => {
    const addedAt = sources.get(entry.id) ?? recipes.get(entry.metadata.recipe as string);
    return addedAt ? { ...entry, addedAt } : entry;
  });
}
