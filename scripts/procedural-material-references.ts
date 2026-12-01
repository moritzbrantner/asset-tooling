// Extracts the current textures the procedural materials are compared with (#860, docs/procedural-materials.md):
//
//   bun scripts/procedural-material-references.ts --from <bundle root> [--out <dir>]
//
// <bundle root> is a consumer's fetched-bundle directory laid out like mmorpg's `web/public` (`characters/<kit>`,
// `scenery/<kit>`; mmorpg's scripts/fetch-bundles.sh fills it). For each reference in src/procedural-material-references.ts
// the script finds the material in the kit's glTF scenes, transcodes its base-colour and normal KTX2 with KTX-Software's
// `ktx extract` and writes opaque RGB PNGs (the terrain keeps height in the base colour's alpha) plus `references.json`:
// level 0 as `<id>.<map>.png` and, for Material Studio's mip inspection (#879), the encoder's own smaller levels as
// `<id>.<map>.mip<N>.png`, listed under `mips`. Missing kits are skipped and listed. Read-only on the bundle root.
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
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

/** The format of `references.json`: 2 adds the encoder's mip levels (#879). The playground re-extracts an older one. */
export const REFERENCES_FORMAT = 2;

/**
 * Transcodes every level of `input` and writes level 0 to `output` and each smaller level beside it as
 * `<output without .png>.mip<N>.png`. Returns those levels' file names, level 1 first.
 */
function extract(ktx: string, input: string, output: string, scratch: string): string[] {
  const levels = path.join(scratch, "levels");
  rmSync(levels, { recursive: true, force: true });
  mkdirSync(scratch, { recursive: true });
  const run = spawnSync(ktx, ["extract", "--level", "all", "--transcode", "rgba8", input, levels], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`ktx extract ${input}: ${run.stderr}`);
  // `ktx extract --level all` makes the output a directory of `output_level<N>.png`, one per level (KTX-Software 4.4).
  const files = (statSync(levels).isDirectory() ? readdirSync(levels) : []).map((f) => ({ f, level: Number(/_level(\d+)\.png$/.exec(f)?.[1] ?? Number.NaN) }))
    .filter((x) => Number.isInteger(x.level)).sort((a, b) => a.level - b.level);
  if (files[0]?.level !== 0) throw new Error(`ktx extract ${input}: no level 0`);
  const mips: string[] = [];
  for (const { f, level } of files) {
    const target = level === 0 ? output : output.replace(/\.png$/, `.mip${level}.png`);
    const ff = spawnSync(process.env.ASSET_TOOLING_FFMPEG ?? "ffmpeg", ["-loglevel", "error", "-y", "-i", path.join(levels, f), "-pix_fmt", "rgb24", target], { encoding: "utf8" });
    if (ff.status !== 0) throw new Error(`ffmpeg ${f}: ${ff.stderr}`);
    if (level > 0) mips.push(path.basename(target));
  }
  return mips;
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
  type Files = { baseColor: string; normal?: string };
  const written: (MaterialReference & { files: Files; mips: { baseColor: string[]; normal?: string[] }; source: string })[] = [];
  const skipped: string[] = [];
  for (const reference of MATERIAL_REFERENCES) {
    const kitDir = path.join(path.resolve(from), reference.kit);
    if (!existsSync(path.join(kitDir, "scenes"))) { skipped.push(`${reference.id} (no ${reference.kit})`); continue; }
    const found = await findMaterial(kitDir, reference.material);
    if (!found) { skipped.push(`${reference.id} (no textured material ${reference.material})`); continue; }
    const names = referenceFiles(reference);
    const files: Files = { baseColor: names.baseColor };
    const mips: { baseColor: string[]; normal?: string[] } = {
      baseColor: extract(ktx, imagePath(found.gltfPath, found.gltf, found.mat.pbrMetallicRoughness.baseColorTexture.index), path.join(out, names.baseColor), scratch),
    };
    if (found.mat.normalTexture) {
      mips.normal = extract(ktx, imagePath(found.gltfPath, found.gltf, found.mat.normalTexture.index), path.join(out, names.normal), scratch);
      files.normal = names.normal;
    }
    written.push({ ...reference, files, mips, source: path.relative(path.resolve(from), found.gltfPath) });
    console.log(`${reference.id}: ${Object.values(files).join(", ")} (${mips.baseColor.length + 1} levels)`);
  }
  await rm(scratch, { recursive: true, force: true });
  await writeFile(path.join(out, "references.json"), JSON.stringify({ format: REFERENCES_FORMAT, references: written, skipped }, null, 2) + "\n");
  if (skipped.length) console.log(`skipped: ${skipped.join("; ")}`);
}
