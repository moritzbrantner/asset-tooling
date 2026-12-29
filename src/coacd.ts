// CoACD (https://github.com/SarahWeiii/CoACD, SIGGRAPH 2022): the approximate convex decomposition behind the rocks' and
// the dead wood's `collisionPieces` (docs/kit-standard.md#collision).
//
// The pin is PyPI's official Linux wheel: a small ctypes module over its C++ library, for every CPython from 3.9 on (MIT).
// adapters/blender/convex_pieces.py runs it from there in Blender's own Python; nothing of it is copied into this repository.
// Acquisition is explicit (scripts/install-coacd.ts); a build reads only the local, hash-checked wheel.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sha256Bytes } from "./hash.js";

export const COACD_SOURCE = Object.freeze({
  id: "sarahweiii.coacd", version: "1.0.14", byteLength: 2651838,
  sha256: "6c135b717af096523bbebf1fd8d326e8950c024237fe9806ad46dedd8b4c31f0",
  provider: "https://pypi.org/project/coacd/1.0.14/",
  download: "https://files.pythonhosted.org/packages/88/7c/ec7edfc77c48fe97434ae813eca7614103289105bb546952ed9a0a266ce8/coacd-1.0.14-cp39-abi3-manylinux_2_17_x86_64.manylinux2014_x86_64.whl",
  fileName: "coacd-1.0.14-cp39-abi3-manylinux_2_17_x86_64.manylinux2014_x86_64.whl",
  license: "MIT",
});

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
/** Where scripts/install-coacd.ts puts the wheel by default (ignored, like the managed Blender). */
export const COACD_DEFAULT_PATH = path.join(ROOT, ".artifacts", "toolchain", "coacd", COACD_SOURCE.version, COACD_SOURCE.fileName);

export const isCoacdWheel = (bytes: Uint8Array) => bytes.length === COACD_SOURCE.byteLength && sha256Bytes(bytes) === COACD_SOURCE.sha256;

/** The pinned wheel's bytes, from ASSET_TOOLING_COACD_WHEEL or the default path; fails closed on a mismatch. */
export async function readCoacdWheel(wheelPath = process.env.ASSET_TOOLING_COACD_WHEEL ?? COACD_DEFAULT_PATH): Promise<Uint8Array> {
  const bytes = await readFile(wheelPath).then((read) => new Uint8Array(read), (error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    throw new Error(`CoACD ${COACD_SOURCE.version} is missing at ${wheelPath}: run \`bun scripts/install-coacd.ts\` (or set ASSET_TOOLING_COACD_WHEEL)`);
  });
  if (!isCoacdWheel(bytes)) throw new Error(`${wheelPath} is not the pinned CoACD ${COACD_SOURCE.version} wheel (${COACD_SOURCE.sha256})`);
  return bytes;
}
