// Normalize already optimized Studio kits without re-simplifying foliage or destroying rig data.
import { NodeIO, type Document } from "@gltf-transform/core";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { sha256Bytes } from "../src/hash.ts";
import { checkLodChain, checkLodChainDocuments, KIT_LOD_POLICY, type LodChain } from "../src/kit-lod-policy.ts";
import { writeLevel } from "./studio-lods.ts";

type FileRef = { path: string; sha256: string; byteLength: number };
type Level = FileRef & { key: string; variant: string; resources?: FileRef[] };
const io = new NodeIO();

export async function checkedLevel(root: string, entry: Level) {
  async function checked(ref: FileRef) {
    if (!/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*$/.test(ref.path)) throw new Error("Invalid resource path");
    const bytes = await readFile(join(root, ref.path));
    if (bytes.length !== ref.byteLength || sha256Bytes(bytes) !== ref.sha256)
      throw new Error("Stale resource " + ref.path);
    return bytes;
  }
  const bytes = await checked(entry);
  if (entry.path.endsWith(".glb")) return io.readBinary(bytes);
  const resources: Record<string, Uint8Array<ArrayBuffer>> = Object.create(null);
  for (const resource of entry.resources ?? []) resources[resource.path] = new Uint8Array(await checked(resource));
  return io.readJSON({ json: JSON.parse(bytes.toString()), resources });
}

export async function collectLevels(roots: string[], target: string) {
  const stage = await mkdtemp(target + ".stage-");
  try {
    const pieces = [],
      assets = [],
      keys = new Set<string>();
    for (const root of roots) {
      const descriptor: { assets: { key: string; lodChain: LodChain }[] } = await Bun.file(
        join(root, "studio.json"),
      ).json();
      const manifest: { assets: Level[] } = await Bun.file(join(root, "manifest.json")).json();
      for (const piece of descriptor.assets) {
        const { key, lodChain } = piece;
        if (!/^[a-z0-9_-]+$/i.test(key) || keys.has(key)) throw new Error("Duplicate or invalid ID " + key);
        keys.add(key);
        const docs: Record<string, Document> = {};
        for (const { variant } of lodChain.levels) {
          const entry = manifest.assets.find((a) => a.key === key && a.variant === variant);
          if (!entry || !/^[a-z0-9_-]+$/i.test(variant)) throw new Error("Missing level " + key);
          const doc = await checkedLevel(root, entry);
          docs[variant] = doc;
          assets.push(await writeLevel(stage, key, variant, doc, await io.writeBinary(doc)));
        }
        const failures = [...checkLodChain(lodChain), ...checkLodChainDocuments(lodChain, docs)];
        if (failures.length) throw new Error(key + ": " + failures.join(", "));
        pieces.push(piece);
      }
    }
    if (!assets.length) throw new Error("No levels");
    const attachments = [{ name: "studio-descriptor", path: "studio.json", mediaType: "application/json" }];
    await writeFile(join(stage, "studio.json"), JSON.stringify({ lodPolicy: KIT_LOD_POLICY, assets: pieces }, null, 2));
    await writeFile(
      join(stage, "manifest.json"),
      JSON.stringify({ assets: [{ ...assets[0], attachments }, ...assets.slice(1)] }, null, 2),
    );
    await rename(stage, target);
    return { pieces: pieces.length, levels: assets.length };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [, , out, ...roots] = process.argv;
  if (!out || !roots.length) throw new Error("Expected new output directory and Studio kits");
  await mkdir(resolve(out, ".."), { recursive: true });
  console.log(await collectLevels(roots, out));
}
