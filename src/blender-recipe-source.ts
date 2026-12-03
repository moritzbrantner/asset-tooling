import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { sha256Bytes } from "./hash.js";

const versions = new Map<string, string>();

/** Resolve the installed runtime identity without acquiring or changing anything.
 * Without a runtime, retain the packaged historical fixture identity for offline spec tests.
 * An explicitly configured but unusable executable fails closed. */
export async function readBlenderVersion(executable = process.env.ASSET_TOOLING_BLENDER || undefined): Promise<string> {
  {
    const command = executable ?? "blender";
    const cached = versions.get(command);
    if (cached) return cached;
    const result = spawnSync(command, ["--version"], { encoding: "utf8", timeout: 30_000, maxBuffer: 1024 * 1024 });
    const version = /^Blender (\d+\.\d+\.\d+)(?:\s|$)/.exec(result.stdout ?? "")?.[1];
    if (result.status === 0 && version) {
      versions.set(command, version);
      return version;
    }
    if (executable || (result.error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") throw new Error("Cannot identify configured Blender: " + command);
  }
  const release: unknown = JSON.parse(await readFile(new URL("../adapters/blender/release.json", import.meta.url), "utf8"));
  if (!release || typeof release !== "object" || !("version" in release) || typeof release.version !== "string" || !/^\d+\.\d+\.\d+$/.test(release.version)) throw new Error("packaged Blender release must declare an exact version");
  return release.version;
}

/** Read a packaged Blender authoring source with its exact release identity. */
export async function readBlenderRecipeSource(filename: string) {
  if (!/^[a-z_]+\.py$/.test(filename)) throw new Error("Blender recipe source must be a packaged Python basename");
  const bytes = await readFile(new URL(`../adapters/blender/${filename}`, import.meta.url));
  return { bytes, sha256: sha256Bytes(bytes), blenderVersion: await readBlenderVersion() };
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
