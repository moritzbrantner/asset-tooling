import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pins from "../adapters/blender/world-sources.json";
import { sha256Bytes } from "../src/hash.js";

const requirements = new URL("../adapters/blender/infinigen-requirements.txt", import.meta.url);
// Infinigen 1.27 and bpy 4.2.0 run on this Python. Every pin has to install on it.
const INFINIGEN_PYTHON = "3.11";

// Hosted CI does not install the environment (2.3 GB), so a pin that needs a newer Python would only fail on a
// developer's machine. Resolving the pins takes their metadata alone and fetches nothing else.
if (process.argv.includes("--check-infinigen-pins")) {
  await Bun.$`uv pip compile ${fileURLToPath(requirements)} --python-version ${INFINIGEN_PYTHON} --python-platform x86_64-manylinux_2_28 --no-deps --quiet --output-file /dev/null`;
  process.exit(0);
}

/** Seconds to wait before each further attempt. */
const PAUSES = [2, 10, 30];

/** The file's bytes. A server error (5xx), a 429 or a dropped connection is tried again; any other answer, or the last failure, throws. */
async function download(url: string): Promise<Uint8Array> {
  for (let attempt = 0; ; attempt++) {
    let failure: string;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (response.ok) return new Uint8Array(await response.arrayBuffer());
      failure = `${url} returned ${response.status}`;
      if (response.status < 500 && response.status !== 429) attempt = PAUSES.length;
    } catch (error) {
      failure = `${url} failed: ${error instanceof Error ? error.message : error}`;
    }
    const pause = PAUSES[attempt];
    if (pause === undefined) throw new Error(failure);
    console.warn(`${failure}; trying again in ${pause} s`);
    await Bun.sleep(pause * 1000);
  }
}

const directory = new URL("../.asset-tooling/world-sources/", import.meta.url);
await mkdir(directory, { recursive: true });
for (const [name, pin] of Object.entries(pins)) {
  if (process.argv.includes("--mtree-only") && name !== "mtree.whl") continue;
  const file = new URL(name, directory);
  const local = await readFile(file).catch(() => undefined);
  if (local && sha256Bytes(local) === pin.sha256) {
    continue;
  }
  const bytes = await download(pin.url);
  if (sha256Bytes(bytes) !== pin.sha256) {
    throw new Error(`Unexpected content for ${name}`);
  }
  await writeFile(file, bytes);
  console.log(name);
}

if (process.argv.includes("--infinigen")) {
  const root = new URL("../", import.meta.url);
  const env = new URL(".asset-tooling/infinigen-env/", root);
  const python = fileURLToPath(new URL("bin/python", env));
  if (!(await Bun.file(python).exists())) {
    await Bun.$`uv venv --python ${INFINIGEN_PYTHON} ${fileURLToPath(env)}`;
  }
  // bpy 4.2.0's Linux cp311 wheel has a stale cp39 tag inside WHEEL, so uv
  // would reinstall it on every sync. Compare the exact installed versions first.
  const installed = await Bun.$`uv pip freeze --python ${python}`.text();
  if (installed.trim() !== (await readFile(requirements, "utf8")).trim()) {
    await Bun.$`uv pip sync --python ${python} ${fileURLToPath(requirements)}`;
  }
  await Bun.$`${python} -I -c "import bpy, infinigen2, procfunc; print(bpy.app.version_string)"`;
}
