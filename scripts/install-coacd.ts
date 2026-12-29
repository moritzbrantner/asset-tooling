// Acquires the pinned CoACD wheel (src/coacd.ts) and prints its path. Acquisition is separate from generation: the kit
// builds never download; they read the wheel named by ASSET_TOOLING_COACD_WHEEL, or this script's default location under
// the ignored .artifacts/.
//
//   bun scripts/install-coacd.ts [<wheel-path>]
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { COACD_DEFAULT_PATH, COACD_SOURCE, isCoacdWheel } from "../src/coacd.ts";

const destination = path.resolve(process.argv[2] ?? COACD_DEFAULT_PATH);
const present = await readFile(destination).then((bytes) => new Uint8Array(bytes), () => undefined);
if (!present || !isCoacdWheel(present)) {
  const response = await fetch(COACD_SOURCE.download, { redirect: "follow", signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`CoACD download failed: ${response.status} ${response.statusText}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!isCoacdWheel(bytes)) throw new Error(`the CoACD download does not match its pin (${COACD_SOURCE.sha256}, ${COACD_SOURCE.byteLength} bytes)`);
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(`${destination}.partial`, bytes);
  await rename(`${destination}.partial`, destination);
}
console.log(destination);
