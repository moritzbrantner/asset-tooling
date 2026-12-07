// A review sheet of procedural-materials kit presets (#952, docs/procedural-materials-kit.md#review-sheets): one row per
// preset, from the canonical maps the kit ships at `--size` (before KTX2), in five 256 px cells:
//   1. base colour, tiled 2 × 2   2. the same lit by its normal map from the upper left, tiled 2 × 2
//   3. normal   4. roughness (ORM green)   5. height, as the kit ships it in base-colour alpha
// Exact box filtering, no labels: the row order is the preset order given. Written as JPEG through FFmpeg
// (ASSET_TOOLING_FFMPEG or ffmpeg on PATH). Review evidence, not a fixture.
//
//   bun scripts/procedural-materials-sheet.ts --out <sheet.jpg> [--presets id,id,…] [--size 1024]
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { encodePngImage } from "./build-procedural-material.ts";
import { KIT_PRESETS, kitMaps, kitPreset } from "./build-procedural-materials.ts";
import { generateMaterial, type MaterialSize } from "../src/procedural-materials.ts";

const CELL = 256, GAP = 6, COLUMNS = 5, BACKGROUND = [24, 26, 24] as const;
/** The light of the lit cell: towards the upper left of the image and fairly low, so relief shows (+Y up, glTF normals). */
const LIGHT = (() => { const l = [-.55, .55, .63]; const n = Math.hypot(l[0]!, l[1]!, l[2]!); return l.map((c) => c / n); })();

/** A `size`² RGBA map tiled `tiles` × `tiles` and box-filtered down to CELL², as RGB rows into the sheet. */
function cell(sheet: Uint8Array, width: number, left: number, top: number, size: number, tiles: number, texel: (i: number) => [number, number, number]) {
  const span = (size * tiles) / CELL, area = span * span;
  for (let y = 0; y < CELL; y += 1) for (let x = 0; x < CELL; x += 1) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < span; j += 1) for (let i = 0; i < span; i += 1) {
      const sx = (x * span + i) % size, sy = (y * span + j) % size;
      const [tr, tg, tb] = texel(sy * size + sx);
      r += tr; g += tg; b += tb;
    }
    const o = ((top + y) * width + left + x) * 4;
    sheet[o] = Math.round(r / area); sheet[o + 1] = Math.round(g / area); sheet[o + 2] = Math.round(b / area); sheet[o + 3] = 255;
  }
}

export async function proceduralMaterialsSheet(ids: readonly string[], size: MaterialSize): Promise<{ width: number; height: number; rgba: Uint8Array }> {
  const width = COLUMNS * CELL + (COLUMNS + 1) * GAP, height = ids.length * CELL + (ids.length + 1) * GAP;
  const sheet = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) sheet.set([...BACKGROUND, 255], i * 4);
  for (const [row, id] of ids.entries()) {
    const maps = kitMaps(generateMaterial(await kitPreset(id, size)));
    const base = maps.baseColor.rgba, normal = maps.normal.rgba, orm = maps.orm.rgba;
    const lit = (i: number): [number, number, number] => {
      const nx = normal[i * 4]! / 127.5 - 1, ny = normal[i * 4 + 1]! / 127.5 - 1, nz = normal[i * 4 + 2]! / 127.5 - 1;
      const k = .3 + .9 * Math.max(0, nx * LIGHT[0]! + ny * LIGHT[1]! + nz * LIGHT[2]!);
      return [Math.min(255, base[i * 4]! * k), Math.min(255, base[i * 4 + 1]! * k), Math.min(255, base[i * 4 + 2]! * k)];
    };
    const cells: [number, (i: number) => [number, number, number]][] = [
      [2, (i) => [base[i * 4]!, base[i * 4 + 1]!, base[i * 4 + 2]!]],
      [2, lit],
      [1, (i) => [normal[i * 4]!, normal[i * 4 + 1]!, normal[i * 4 + 2]!]],
      [1, (i) => [orm[i * 4 + 1]!, orm[i * 4 + 1]!, orm[i * 4 + 1]!]],
      [1, (i) => [base[i * 4 + 3]!, base[i * 4 + 3]!, base[i * 4 + 3]!]],
    ];
    const top = GAP + row * (CELL + GAP);
    cells.forEach(([tiles, texel], column) => cell(sheet, width, GAP + column * (CELL + GAP), top, size, tiles, texel));
  }
  return { width, height, rgba: sheet };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const option = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const out = option("--out");
  if (!out) throw new Error("usage: bun scripts/procedural-materials-sheet.ts --out <sheet.jpg> [--presets id,id,…] [--size 1024]");
  const ids = option("--presets")?.split(",") ?? [...KIT_PRESETS];
  const { width, height, rgba } = await proceduralMaterialsSheet(ids, Number(option("--size") ?? 1024) as MaterialSize);
  const scratch = await mkdtemp(path.join(os.tmpdir(), "procedural-materials-sheet-"));
  try {
    const png = path.join(scratch, "sheet.png");
    await writeFile(png, encodePngImage(width, height, rgba, true));
    const run = spawnSync(process.env.ASSET_TOOLING_FFMPEG ?? "ffmpeg", ["-loglevel", "error", "-y", "-i", png, "-q:v", "3", path.resolve(out)], { encoding: "utf8" });
    if (run.status !== 0) throw new Error(`ffmpeg: ${run.stderr}`);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  console.log(JSON.stringify({ out: path.resolve(out), presets: ids, size: Number(option("--size") ?? 1024), width, height }));
}
