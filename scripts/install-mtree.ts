// Acquires the pinned MTree archive (src/mtree.ts, #1138) and prints its path. Acquisition is separate from
// generation: the tree kit builds never download; they read the archive named by ASSET_TOOLING_MTREE_ARCHIVE, or this
// script's default location under the ignored .artifacts/.
//
//   bun scripts/install-mtree.ts [<archive-path>]
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { sha256Bytes } from "../src/hash.ts";
import { MTREE_DEFAULT_PATH, MTREE_SOURCE, readMtreeArchive } from "../src/mtree.ts";

const destination = path.resolve(process.argv[2] ?? MTREE_DEFAULT_PATH);
const present = await readFile(destination).then((bytes) => new Uint8Array(bytes), () => undefined);
if (!present || present.length !== MTREE_SOURCE.byteLength || sha256Bytes(present) !== MTREE_SOURCE.sha256) {
  const response = await fetch(MTREE_SOURCE.download, { redirect: "follow", signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`MTree download failed: ${response.status} ${response.statusText}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== MTREE_SOURCE.byteLength || sha256Bytes(bytes) !== MTREE_SOURCE.sha256) {
    throw new Error(`the MTree download does not match its pin (${MTREE_SOURCE.sha256}, ${MTREE_SOURCE.byteLength} bytes)`);
  }
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(`${destination}.partial`, bytes);
  await rename(`${destination}.partial`, destination);
}
await readMtreeArchive(destination);
console.log(destination);
