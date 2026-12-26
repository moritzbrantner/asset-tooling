import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
const { decodePng }: { decodePng: (png: Uint8Array) => { width: number; height: number; pixels: Uint8Array } } =
  await import(new URL("../src/lod-bake.ts", import.meta.url).href);
import { encodeRgbaPng } from "../src/effect-flipbook-raster.ts";

export function compare(before: Uint8Array, after: Uint8Array) {
  const a = decodePng(before),
    b = decodePng(after);
  if (!a.width || !a.height || a.width !== b.width || a.height !== b.height) throw new Error("Unmatched frames");
  const { width, height } = a;
  const pixels = new Uint8Array(width * height * 8);
  let changed = 0,
    absolute = 0;
  for (let y = 0; y < height; y++) {
    for (const [side, image] of [a, b].entries())
      pixels.set(image.pixels.subarray(y * width * 4, (y + 1) * width * 4), (2 * y + side) * width * 4);
    for (let x = 0; x < width; x++) {
      let difference = 0;
      for (let c = 0; c < 3; c++) {
        const i = (y * width + x) * 4 + c;
        const delta = Math.abs(a.pixels[i]! - b.pixels[i]!);
        absolute += delta;
        difference = Math.max(difference, delta);
      }
      if (difference > 16) changed++;
    }
  }
  return {
    fraction: changed / (width * height),
    mean: absolute / (3 * width * height),
    pair: encodeRgbaPng(width * 2, height, pixels),
  };
}

if (import.meta.main) {
  const [, , baseline, candidate, out, maxChange] = process.argv;
  const limit = Number(maxChange);
  if (!baseline || !candidate || !out || !(limit >= 0 && limit < 1))
    throw new Error("Expected reference flight, candidate flight, output and changed pixel fraction");
  const runs = await Promise.all([baseline, candidate].map((dir) => Bun.file(join(dir, "report.json")).json()));
  const setup = (r: (typeof runs)[number]) => [
    r.source,
    r.seed,
    r.studio.focus,
    r.scene.quality,
    r.scene.light,
    r.scene.hour,
    r.resolution,
    r.routeFrames,
  ];
  if (runs[0].source !== "studioFlight" || JSON.stringify(setup(runs[0])) !== JSON.stringify(setup(runs[1])))
    throw new Error("Mismatched flights");
  await mkdir(out, { recursive: true });
  const results = [];
  for (const name of ["near", "pullback", "far", "return"]) {
    const load = (dir: string) => readFile(join(dir, "stills", name + ".png"));
    const { pair, ...diff } = compare(await load(baseline), await load(candidate));
    await writeFile(join(out, name + ".png"), pair);
    results.push({ name, ...diff });
  }
  const metrics = runs.map((r) => ({
    frame: r.frames.gpuMs,
    cpu: r.frames.cpuMs,
    draws: r.frames.draws,
    triangles: r.frames.submittedTriangles,
    vram: r.memory.processVramPeakMiB,
    load: r.initialLoad,
    fade: r.studio.fadeFramesOverBudget,
  }));
  await writeFile(
    join(out, "comparison.json"),
    JSON.stringify({ setup: setup(runs[0]), limit, results, metrics }, null, 2),
  );
  if (results.some((r) => r.fraction > limit)) throw new Error("Visual regression exceeds limit");
}
