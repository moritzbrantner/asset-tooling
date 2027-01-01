// The per-release data files under releases/, one `<release>.json` per rolling release (#574). The rolling-release
// publisher (scripts/publish-release.ts) and the kit cost budgets (scripts/report-kit-costs.ts) read them, so adding
// or changing one kit edits only its own file, and CI plans only that kit's tests and release (scripts/ci-plan.ts).
// Beside them, what a built release holds (`readArtifacts`) and who reads the published ones (`loadConsumers`).
import path from "node:path";
import { readdirSync, readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";

/** The repository directory holding one `<release>.json` per rolling release. */
export const RELEASES_DIR = "releases";

/** A kit's cost limits as written in its release file, with sizes in MiB. */
export type ReleaseBudgetData = { note?: string; materials: number; textureMemoryMB: number; downloadMB: number; maxTriangles?: number; maxDrawCalls?: number };

/** One `releases/<name>.json`: the release's build and runner needs, and its kit cost limits when it has them. */
export type ReleaseData = {
  note?: string;
  script: string;
  args?: string[];
  blender?: boolean;
  lfs?: boolean;
  processor?: string;
  ktx?: boolean;
  timeoutMinutes?: number;
  /** The Temurin JDK (actions/setup-java `java-version`) the build needs, if any. */
  java?: string;
  budget?: ReleaseBudgetData;
};

const KEYS = new Set(["note", "script", "args", "blender", "lfs", "processor", "ktx", "timeoutMinutes", "java", "budget"]);
const BUDGET_KEYS = ["materials", "textureMemoryMB", "downloadMB"];

function parse(name: string, text: string): ReleaseData {
  const file = `${RELEASES_DIR}/${name}.json`;
  const data = JSON.parse(text) as ReleaseData;
  const unknown = Object.keys(data).filter((key) => !KEYS.has(key));
  if (unknown.length) throw new Error(`${file}: unknown keys ${unknown.join(", ")}`);
  if (typeof data.script !== "string" || !data.script.startsWith("scripts/")) throw new Error(`${file}: script must be a path under scripts/`);
  if (data.budget && !BUDGET_KEYS.every((key) => typeof data.budget![key as keyof ReleaseBudgetData] === "number")) {
    throw new Error(`${file}: budget needs numeric ${BUDGET_KEYS.join(", ")}`);
  }
  for (const key of ["maxTriangles", "maxDrawCalls"] as const) {
    const limit = data.budget?.[key];
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1)) {
      throw new Error(`${file}: ${key} must be a positive integer`);
    }
  }
  return data;
}

/** Every release file, by release name in alphabetical order. */
export function readReleaseData(root: string): [string, ReleaseData][] {
  return readdirSync(path.join(root, RELEASES_DIR))
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => {
      const name = file.slice(0, -".json".length);
      return [name, parse(name, readFileSync(path.join(root, RELEASES_DIR, file), "utf8"))];
    });
}

/** One entry of consumers.json: a repository that reads a rolling release as it is, and what a publish means for it. */
export type Consumer = { repo: string; release: string; note: string };

export async function loadConsumers(root = path.resolve(import.meta.dirname, "..")): Promise<Consumer[]> {
  const file = path.join(root, "consumers.json"), parsed = JSON.parse(await readFile(file, "utf8"));
  if (parsed.schema !== "release-consumers-v2" || !Array.isArray(parsed.consumers)) throw new Error(`${file} is not release-consumers-v2`);
  return parsed.consumers;
}

/** The tar of a built release's directory and its sha256, from the sidecar beside it. */
export async function readArtifacts(dir: string): Promise<{ dir: string; tar: string; sha256: string }> {
  const names = (await readdir(dir, { withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => entry.name);
  const tars = names.filter((name) => name.endsWith(".tar")), tar = tars[0];
  if (!tar || tars.length > 1) throw new Error(`${dir} must hold exactly one .tar, found ${tars.length}`);
  if (!names.includes(`${tar}.sha256`) || !names.includes("export.ref.json")) throw new Error(`${dir} must hold ${tar}.sha256 and export.ref.json`);
  const sidecar = /^([0-9a-f]{64}) {2}/.exec(await readFile(path.join(dir, `${tar}.sha256`), "utf8"));
  if (!sidecar) throw new Error(`${tar}.sha256 is not a sha256sum line`);
  return { dir, tar, sha256: sidecar[1]! };
}
