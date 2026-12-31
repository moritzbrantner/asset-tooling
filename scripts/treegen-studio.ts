// TreeGen Studio (ProcThreeTree, MIT) at one pinned release: the oracle of Climbing Stems and Ivy Leaves
// (docs/geometry-nodes.md#climbing-stems) and the reference scripts/tree-species.ts reads species from. It is fetched
// into .asset-tooling/ and never imported by anything that builds an asset.
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { sha256Bytes } from "../src/hash.ts";

export const TREEGEN_STUDIO = {
  version: "2.33.0",
  url: "https://github.com/SamG-Coder/ProcThreeTree/releases/download/v2.33.0/threejs-tree-gen-2.33.0.tgz",
  sha256: "d6a410f168bc891411dc2a7af4732668f30a33eab719c694dd2ea2ce6ea833f2",
} as const;

const HOME = path.resolve(import.meta.dirname, "../.asset-tooling/treegen-studio");

/** The pinned package's `src` directory, downloaded, checked and unpacked on the first call. */
export async function treegenStudio(): Promise<string> {
  const { version, url, sha256 } = TREEGEN_STUDIO, target = path.join(HOME, `${version}-${sha256.slice(0, 12)}`), sources = path.join(target, "package", "src");
  if (existsSync(sources)) return sources;
  const archive = path.join(HOME, "package.tgz"), unpacked = `${target}.${process.pid}`;
  await mkdir(unpacked, { recursive: true });
  let bytes = await readFile(archive).catch(() => undefined);
  if (!bytes || sha256Bytes(bytes) !== sha256) {
    for (let attempt = 1; ; attempt += 1) {
      const response = await fetch(url, { signal: AbortSignal.timeout(120_000) }).catch((error: unknown) => String(error));
      if (typeof response !== "string" && response.ok) { bytes = Buffer.from(await response.arrayBuffer()); break; }
      if (attempt === 4) throw new Error(`${url}: ${typeof response === "string" ? response : response.status}`);
      await Bun.sleep(attempt * 5000);
    }
    if (sha256Bytes(bytes) !== sha256) throw new Error(`${url} is not the pinned file (SHA-256 ${sha256Bytes(bytes)})`);
    await writeFile(archive, bytes);
  }
  await Bun.$`tar -xzf ${archive} -C ${unpacked}`;
  await rename(unpacked, target).catch(async (error: unknown) => {
    await rm(unpacked, { recursive: true, force: true });
    if (!existsSync(sources)) throw error;
  });
  return sources;
}

if (import.meta.main) console.log(await treegenStudio());
