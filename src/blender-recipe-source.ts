import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { sha256Bytes } from "./hash.js";

const EXACT_VERSION = /^\d+\.\d+\.\d+$/;

const configuredVersions = new Map<string, Promise<string>>();

/** The managed Blender release (`adapters/blender/release.json`) that CI and `mise run setup:blender` install. */
export async function managedBlenderVersion(): Promise<string> {
  const release: unknown = JSON.parse(await readFile(new URL("../adapters/blender/release.json", import.meta.url), "utf8"));
  if (!release || typeof release !== "object" || !("version" in release) || typeof release.version !== "string" || !EXACT_VERSION.test(release.version)) throw new Error("the managed Blender release must declare an exact version");
  return release.version;
}

/**
 * The exact version of the Blender recipes run with (#993): `ASSET_TOOLING_BLENDER`'s, read from its
 * `--version`, else the managed release's. There is no required Blender version; a recipe declares
 * this one and the script backend fails closed when the Blender it runs differs.
 */
export function configuredBlenderVersion(): Promise<string> {
  const executable = process.env.ASSET_TOOLING_BLENDER ?? "";
  const known = configuredVersions.get(executable);
  if (known) return known;
  const version = (async () => {
    if (!executable) return managedBlenderVersion();
    const probe = spawnSync(executable, ["--version"], { encoding: "utf8", timeout: 60_000 });
    // Not installed yet (mise names the managed path before `mise run setup:blender`): the managed release.
    if (probe.error && (probe.error as NodeJS.ErrnoException).code === "ENOENT") return managedBlenderVersion();
    const version = /^Blender (\d+\.\d+\.\d+)/m.exec(probe.stdout ?? "")?.[1];
    if (probe.status !== 0 || !version) throw new Error(`cannot read the version of ASSET_TOOLING_BLENDER (${executable}): ${probe.error?.message ?? probe.stderr}`);
    return version;
  })();
  configuredVersions.set(executable, version);
  return version;
}

/** Read a packaged Blender authoring source with the exact version of the Blender it runs with. */
export async function readBlenderRecipeSource(filename: string) {
  if (!/^[a-z_]+\.py$/.test(filename)) throw new Error("Blender recipe source must be a packaged Python basename");
  const bytes = await readFile(new URL(`../adapters/blender/${filename}`, import.meta.url));
  return { bytes, sha256: sha256Bytes(bytes), blenderVersion: await configuredBlenderVersion() };
}

/**
 * Read a hand-authored first-party Blender file under `assets/authored/` (Git LFS) with its exact identity. An
 * unhydrated LFS pointer fails here rather than inside Blender.
 */
export async function readAuthoredBlenderSource(relative: string) {
  if (!/^assets\/authored\/[a-z0-9-]+\.blend$/.test(relative)) throw new Error("authored Blender source must be an assets/authored/<name>.blend path");
  const bytes = await readFile(new URL(`../${relative}`, import.meta.url));
  if (bytes.subarray(0, 24).toString("latin1").startsWith("version https://git-lfs")) {
    throw new Error(`${relative} is a Git LFS pointer: run git lfs pull --include="assets/authored/**"`);
  }
  return { bytes, sha256: sha256Bytes(bytes) };
}
