// Installs what the anatomical humans are built with (scripts/anatomical-humans.ts), each at its pin, under the ignored
// .artifacts/: about 330 MB, and with --cloth about 7 GB more for the NeDO cloth solver (Linux with an NVIDIA GPU):
//
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/install-anatomical-humans.ts [--cloth]
//
// MPFB goes into a Blender profile of its own, so neither your Blender nor any other recipe sees it.
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { HANDHOLD, NEDO, NEDO_PYTHON, PROFILE, TAKES, TOOLS, acquire, readSources, run } from "./anatomical-humans.ts";

const sources = await readSources();
const downloads = path.join(TOOLS, "downloads");
const addon = await acquire(sources.mpfb, path.join(downloads, `mpfb-${sources.mpfb.version}.zip`));
const assets = await acquire(sources["makehuman-system-assets"], path.join(downloads, "makehuman-system-assets.zip"));
const beards = await acquire(sources["makehuman-beards"], path.join(downloads, "makehuman-beards.zip"));
for (const [take, pin] of Object.entries(sources.takes.files)) {
  const url = `https://raw.githubusercontent.com/${sources.takes.repository}/${sources.takes.commit}/data/${take.split("_")[0]!.padStart(3, "0")}/${take}.bvh`;
  await acquire({ url, ...pin }, path.join(TAKES, `${take}.bvh`));
}

const mark = path.join(PROFILE, "installed");
const wanted = `${[sources.mpfb, sources["makehuman-system-assets"], sources["makehuman-beards"]].map((pin) => pin.sha256).join("\n")}\n`;
if (await readFile(mark, "utf8").catch(() => "") !== wanted) {
  const blender = process.env.ASSET_TOOLING_BLENDER;
  if (!blender) throw new Error("set ASSET_TOOLING_BLENDER (mise run setup)");
  await rm(PROFILE, { recursive: true, force: true });
  await mkdir(PROFILE, { recursive: true });
  await run(blender, ["-b", "--command", "extension", "install-file", "-r", "user_default", "--enable", addon], { BLENDER_USER_RESOURCES: PROFILE });
  const data = path.join(PROFILE, "extensions/.user/user_default/mpfb/data");
  await mkdir(data, { recursive: true });
  for (const pack of [assets, beards]) await run("unzip", ["-q", "-o", pack, "-d", data]);
  await writeFile(mark, wanted);
}

if (!existsSync(path.join(HANDHOLD, "node_modules/three"))) {
  await rm(HANDHOLD, { recursive: true, force: true });
  await run("git", ["clone", "-q", sources.handhold.repository, HANDHOLD]);
  await run("git", ["-C", HANDHOLD, "checkout", "-q", sources.handhold.commit]);
  // Its lockfile pins three and three-mesh-bvh by hash; nothing of it is built or run on install.
  await run("npm", ["ci", "--prefix", HANDHOLD, "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"]);
}

if (process.argv.includes("--cloth")) {
  if (!existsSync(NEDO)) await run("git", ["clone", "-q", sources.nedo.repository, NEDO]);
  await run("git", ["-C", NEDO, "checkout", "-q", sources.nedo.commit]);
  if (!existsSync(NEDO_PYTHON)) await run("uv", ["venv", "-q", "--python", sources.nedo.python, path.resolve(NEDO_PYTHON, "../..")]);
  await run("uv", ["pip", "install", "-q", "--python", NEDO_PYTHON, "--extra-index-url", "https://download.pytorch.org/whl/cu126", "--index-strategy", "unsafe-best-match", ...sources.nedo.packages]);
}
console.log(TOOLS);
