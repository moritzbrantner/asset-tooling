// Writes a launcher that starts a Blender executable with the settings its results would otherwise take from the machine
// (#1282, docs/blender-script.md#the-same-bytes-on-every-runner) and prints its path:
//   bun scripts/repeatable-blender.ts <blender> <launcher>
// The release builds point ASSET_TOOLING_BLENDER at it. It has to be a launcher: a recipe's Blender gets a fixed
// environment (src/process-adapter.ts), and numpy reads these settings when Blender starts.
import { access, chmod, constants, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

/** The processor threads of a hosted runner. Blender's Decimate gives other triangles for another number of threads. */
export const THREADS = 4;

/** numpy's and OpenBLAS's AVX-512 code rounds differently from their AVX2 code, which every runner can run. */
export const ENVIRONMENT = {
  NPY_DISABLE_CPU_FEATURES: "AVX512F AVX512CD AVX512_SKX AVX512_CLX AVX512_CNL AVX512_ICL AVX512_SPR",
  OPENBLAS_CORETYPE: "Haswell",
} as const;

const quoted = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

/** The launcher's text for the Blender at `blender`. */
export function launcher(blender: string): string {
  return [
    "#!/bin/sh",
    "# Written by asset-tooling's scripts/repeatable-blender.ts.",
    ...Object.entries(ENVIRONMENT).map(([name, value]) => `export ${name}=${quoted(value)}`),
    `exec ${quoted(blender)} --threads ${THREADS} "$@"`,
    "",
  ].join("\n");
}

export async function writeLauncher(blender: string, destination: string): Promise<string> {
  const executable = path.resolve(blender), file = path.resolve(destination);
  if (executable === file) throw new Error("the launcher must not replace the Blender it starts");
  await access(executable, constants.X_OK);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, launcher(executable));
  await chmod(file, 0o755);
  return file;
}

if (import.meta.main) {
  const [blender, destination, ...rest] = process.argv.slice(2);
  if (!blender || !destination || rest.length) {
    console.error("Usage: bun scripts/repeatable-blender.ts <blender> <launcher>");
    process.exit(2);
  }
  console.log(await writeLauncher(blender, destination));
}
