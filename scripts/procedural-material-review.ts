// Review images for the procedural materials (#860, docs/procedural-materials.md#review-images):
//
//   bun scripts/procedural-material-review.ts --from <bundle root> [--out review/procedural-materials]
//
// Starts the material playground (scripts/material-playground.ts) on a free port with the current textures and the
// character bundles of <bundle root>, then captures it in Chromium (Playwright): a contact sheet per family (`?sheet=`,
// every current texture of the family beside every shipped preset, lit on a sphere and tiled flat) and the game-scale
// shots below, as JPEG through FFmpeg. Needs a WebGL-capable Chromium; the shots are review evidence, not fixtures.
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { MATERIAL_FAMILIES } from "../src/procedural-materials.ts";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const args = process.argv.slice(2);
const option = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const from = option("--from");
if (!from) throw new Error("usage: bun scripts/procedural-material-review.ts --from <bundle root> [--out <dir>]");
const out = path.resolve(option("--out") ?? path.join(root, "review", "procedural-materials"));
const port = 4300 + Math.floor(Math.random() * 500);

const preset = async (id: string) => JSON.parse(await readFile(path.join(root, "examples", "procedural-materials", "presets", `${id}.json`), "utf8"));
/** Game-scale shots: a garment preset on the body in an example outfit, or a ground preset beside a terrain scan. */
const SHOTS = [
  { name: "body-cloth-close", state: { preset: "cloth.wool", shape: "figure", outfit: "commoner.labourer", reference: "humanoid-clothing.wool", camera: "close" } },
  { name: "body-cloth-game", state: { preset: "cloth.wool", shape: "figure", outfit: "commoner.labourer", reference: "humanoid-clothing.wool", camera: "game" } },
  { name: "body-leather-close", state: { preset: "leather.worn", shape: "figure", outfit: "ranger", reference: "humanoid-clothing.leather", camera: "close" } },
  { name: "body-metal-close", state: { preset: "metal.steel.brushed", shape: "figure", outfit: "drop.steel", reference: "humanoid-clothing.steel", camera: "close" } },
  { name: "body-metal-game", state: { preset: "metal.steel.brushed", shape: "figure", outfit: "drop.steel", reference: "humanoid-clothing.steel", camera: "game" } },
  { name: "ground-grass-game", state: { preset: "ground.grass", shape: "ground", reference: "greyhaven.terrain.grass", camera: "game" } },
  { name: "ground-gravel-game", state: { preset: "ground.gravel", shape: "ground", reference: "greyhaven.terrain.gravel", camera: "game" } },
  { name: "ground-cobble-game", state: { preset: "stone.cobble", shape: "ground", reference: "greyhaven.terrain.path", camera: "game" } },
] as const;

function jpeg(png: string, jpg: string) {
  const run = spawnSync(process.env.ASSET_TOOLING_FFMPEG ?? "ffmpeg", ["-loglevel", "error", "-y", "-i", png, "-q:v", "3", jpg], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`ffmpeg ${png}: ${run.stderr}`);
}

const server = spawn("bun", [path.join(root, "scripts", "material-playground.ts"), "--from", path.resolve(from), "--port", String(port)], { stdio: ["ignore", "pipe", "inherit"] });
try {
  await new Promise<void>((resolve, reject) => {
    server.stdout!.on("data", (chunk: Buffer) => { if (chunk.toString().includes("Material playground:")) resolve(); });
    server.on("exit", (code) => reject(new Error(`playground exited with ${code}`)));
  });
  await mkdir(out, { recursive: true });
  const scratch = path.join(root, ".artifacts", "procedural-materials", "review-png");
  await mkdir(scratch, { recursive: true });
  const browser = await chromium.launch({ args: ["--use-angle=gl", "--enable-gpu", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.on("pageerror", (error) => console.error("page error:", error.message));
  const base = `http://127.0.0.1:${port}/`;
  for (const family of MATERIAL_FAMILIES) {
    await page.goto(`${base}?sheet=${family}`);
    await page.waitForFunction(() => document.body.dataset.ready === "sheet", null, { timeout: 300_000 });
    const png = path.join(scratch, `sheet-${family}.png`);
    await page.locator("#sheet-canvas").screenshot({ path: png });
    jpeg(png, path.join(out, `sheet-${family}.jpg`));
    console.log(`sheet-${family}.jpg`);
  }
  for (const shot of SHOTS) {
    const state = { ...shot.state, preset: await preset(shot.state.preset), azimuth: 135, elevation: 40, intensity: 2.5 };
    await page.goto(`${base}?capture=1&shot=${shot.name}#${encodeURIComponent(JSON.stringify(state))}`);
    await page.waitForFunction(() => Boolean(document.body.dataset.ready), null, { timeout: 300_000 });
    await page.waitForTimeout(500);
    const png = path.join(scratch, `${shot.name}.png`);
    // Game-camera body shots keep their pixels 1:1 but crop to the figures in the middle of the 1600×1000 view.
    await page.screenshot({ path: png, ...(shot.name.startsWith("body-") && shot.name.endsWith("-game") ? { clip: { x: 500, y: 300, width: 600, height: 400 } } : {}) });
    jpeg(png, path.join(out, `${shot.name}.jpg`));
    console.log(`${shot.name}.jpg`);
  }
  await browser.close();
  await rm(scratch, { recursive: true, force: true });
} finally {
  server.kill();
}
