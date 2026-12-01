// Extracts the current textures the procedural materials are compared with (#860, docs/procedural-materials.md):
//
//   bun scripts/procedural-material-references.ts --from <bundle root> [--out <dir>]
//
// <bundle root> is a consumer's fetched-bundle directory laid out like mmorpg's `web/public` (`characters/<kit>`,
// `scenery/<kit>`; mmorpg's scripts/fetch-bundles.sh fills it). For each reference in src/procedural-material-references.ts
// the script finds the material in the kit's glTF scenes, transcodes its base-colour and normal KTX2 level 0 with
// KTX-Software's `ktx extract` and writes opaque RGB PNGs (the terrain keeps height in the base colour's alpha) plus
// `references.json`. Missing kits are skipped and listed. Read-only on the bundle root.
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MATERIAL_REFERENCES, referenceFiles, type MaterialReference } from "../src/procedural-material-references.ts";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
type Json = Record<string, any>;

async function findMaterial(kitDir: string, material: string): Promise<{ gltfPath: string; gltf: Json; mat: Json } | undefined> {
  const scenes = path.join(kitDir, "scenes");
  for (const entry of (await readdir(scenes)).sort()) {
    for (const file of (await readdir(path.join(scenes, entry))).filter((f) => f.endsWith(".gltf")).sort()) {
      const gltfPath = path.join(scenes, entry, file);
      const gltf = JSON.parse(await readFile(gltfPath, "utf8")) as Json;
      const mat = (gltf.materials ?? []).find((m: Json) => m.name === material && m.pbrMetallicRoughness?.baseColorTexture);
      if (mat) return { gltfPath, gltf, mat };
    }
  }
  return undefined;
}

function imagePath(gltfPath: string, gltf: Json, textureIndex: number): string {
  const texture = gltf.textures[textureIndex];
  const source = texture.extensions?.KHR_texture_basisu?.source ?? texture.source;
  return path.resolve(path.dirname(gltfPath), decodeURIComponent(gltf.images[source].uri));
}

function extract(ktx: string, input: string, output: string, scratch: string) {
  const raw = path.join(scratch, "raw.png");
  const run = spawnSync(ktx, ["extract", "--transcode", "rgba8", input, raw], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`ktx extract ${input}: ${run.stderr}`);
  const ff = spawnSync(process.env.ASSET_TOOLING_FFMPEG ?? "ffmpeg", ["-loglevel", "error", "-y", "-i", raw, "-pix_fmt", "rgb24", output], { encoding: "utf8" });
  if (ff.status !== 0) throw new Error(`ffmpeg ${raw}: ${ff.stderr}`);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const option = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const from = option("--from");
  if (!from) throw new Error("usage: bun scripts/procedural-material-references.ts --from <bundle root> [--out <dir>]");
  const out = path.resolve(option("--out") ?? path.join(root, ".artifacts", "procedural-materials", "references"));
  const ktx = process.env.ASSET_TOOLING_KTX ?? "ktx";
  await mkdir(out, { recursive: true });
  const scratch = path.join(out, ".scratch");
  await mkdir(scratch, { recursive: true });
  const written: (MaterialReference & { files: { baseColor: string; normal?: string }; source: string })[] = [];
  const skipped: string[] = [];
  for (const reference of MATERIAL_REFERENCES) {
    const kitDir = path.join(path.resolve(from), reference.kit);
    if (!existsSync(path.join(kitDir, "scenes"))) { skipped.push(`${reference.id} (no ${reference.kit})`); continue; }
    const found = await findMaterial(kitDir, reference.material);
    if (!found) { skipped.push(`${reference.id} (no textured material ${reference.material})`); continue; }
    const names = referenceFiles(reference);
    extract(ktx, imagePath(found.gltfPath, found.gltf, found.mat.pbrMetallicRoughness.baseColorTexture.index), path.join(out, names.baseColor), scratch);
    const files: { baseColor: string; normal?: string } = { baseColor: names.baseColor };
    if (found.mat.normalTexture) {
      extract(ktx, imagePath(found.gltfPath, found.gltf, found.mat.normalTexture.index), path.join(out, names.normal), scratch);
      files.normal = names.normal;
    }
    written.push({ ...reference, files, source: path.relative(path.resolve(from), found.gltfPath) });
    console.log(`${reference.id}: ${Object.values(files).join(", ")}`);
  }
  await rm(scratch, { recursive: true, force: true });
  await writeFile(path.join(out, "references.json"), JSON.stringify({ references: written, skipped }, null, 2) + "\n");
  if (skipped.length) console.log(`skipped: ${skipped.join("; ")}`);
}
