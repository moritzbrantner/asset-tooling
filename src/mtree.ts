// MTree (Modular Tree, https://github.com/GoodPie/modular_tree), the tree kits' golden standard (#1138).
//
// The pin is the official 5.6.0 Linux add-on archive. It holds MTree's C++ core as Python wheels (`modular-tree` on
// PyPI, MIT, cp311 and cp313) and the add-on's Python (GPL-3.0-or-later). adapters/blender/mtree_tree.py imports the
// core from the wheel matching Blender's Python and runs two add-on modules from the archive as they are: its mesh
// conversion and its leaf distribution. Neither is copied into this repository, and the meshes MTree generates are
// not GPL. Acquisition is explicit (scripts/install-mtree.ts); a build reads only the local, hash-checked archive.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sha256Bytes } from "./hash.js";

export const MTREE_SOURCE = Object.freeze({
  id: "goodpie.modular-tree", version: "5.6.0", byteLength: 3783912,
  sha256: "698cf57c2fc9e695d241aea7d232493f48027b5930538e6062a6e9e320c9044a",
  provider: "https://github.com/GoodPie/modular_tree/releases/tag/5.6.0",
  download: "https://github.com/GoodPie/modular_tree/releases/download/5.6.0/modular_tree-5.6.0-linux_x64.zip",
  fileName: "modular_tree-5.6.0-linux_x64.zip",
  /** The add-on: GPL-3.0-or-later. The core (the archive's wheels, PyPI `modular-tree`): MIT. */
  license: { addon: "GPL-3.0-or-later", core: "MIT" },
  /** The core's cp313 wheel inside the archive, identical to PyPI's `modular_tree-5.6.0-cp313-cp313-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl`. */
  coreWheelSha256: "89e0f4a6065216e45800d48e57c761ea6bf2ffbf4b2e56466fb6a364af3c541d",
});

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
/** Where scripts/install-mtree.ts puts the archive by default (ignored, like the managed Blender). */
export const MTREE_DEFAULT_PATH = path.join(ROOT, ".artifacts", "toolchain", "mtree", MTREE_SOURCE.version, MTREE_SOURCE.fileName);

/** The pinned archive's bytes, from ASSET_TOOLING_MTREE_ARCHIVE or the default path; fails closed on a mismatch. */
export async function readMtreeArchive(archivePath = process.env.ASSET_TOOLING_MTREE_ARCHIVE ?? MTREE_DEFAULT_PATH): Promise<Uint8Array> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await readFile(archivePath));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(`MTree ${MTREE_SOURCE.version} is missing at ${archivePath}: run \`bun scripts/install-mtree.ts\` (or set ASSET_TOOLING_MTREE_ARCHIVE)`);
    }
    throw error;
  }
  if (bytes.length !== MTREE_SOURCE.byteLength || sha256Bytes(bytes) !== MTREE_SOURCE.sha256) {
    throw new Error(`${archivePath} is not the pinned MTree ${MTREE_SOURCE.version} archive (${MTREE_SOURCE.sha256})`);
  }
  return bytes;
}
