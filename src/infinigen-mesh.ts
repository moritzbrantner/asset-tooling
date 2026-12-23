import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { hashValue } from "./seeded.js";

const run = promisify(execFile);
const python = fileURLToPath(new URL("../.asset-tooling/infinigen-env/bin/python", import.meta.url));

export async function infinigenSources() {
  const script = await readFile(new URL("../adapters/blender/infinigen_mesh.py", import.meta.url));
  const requirements = await readFile(new URL("../adapters/blender/infinigen-requirements.txt", import.meta.url));
  return { script, requirements };
}

/** The files the Blender job of an Infinigen group reads: the generator, its pins and the mesh they made. */
export async function infinigenInputs(
  source: Awaited<ReturnType<typeof infinigenSources>>, name: string, values: Record<string, unknown>,
): Promise<Record<string, Uint8Array>> {
  return {
    "infinigen_mesh.py": source.script,
    "infinigen-requirements.txt": source.requirements,
    "mesh.npz": await infinigenMesh(source, name, values),
  };
}

async function infinigenMesh(
  source: Awaited<ReturnType<typeof infinigenSources>>, name: string, values: Record<string, unknown>,
) {
  if (typeof values.Seed !== "number") {
    throw new Error("Missing Infinigen seed");
  }
  const directory = await mkdtemp(join(tmpdir(), "infinigen-"));
  try {
    const path = join(directory, "mesh.npz");
    const seed = hashValue(100, hashValue(0, values.Seed));
    const args = ["-I", "-c", source.script.toString(), name, JSON.stringify(values), String(seed), source.requirements.toString(), path];
    // This is CPU mesh evaluation only. No rendering, simulation or GPU bake.
    await run(python, args, { cwd: directory, timeout: 120000 }).catch((error: NodeJS.ErrnoException & { stderr?: string }) => {
      if (error.code === "ENOENT") {
        throw new Error("Set up Infinigen in asset-tooling with bun scripts/fetch-world-sources.ts --infinigen");
      }
      throw new Error(`${name} generation failed: ${error.stderr || error.message}`, { cause: error });
    });
    return await readFile(path);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
