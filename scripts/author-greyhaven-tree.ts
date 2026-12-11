/** Open a resolved seasonal Greyhaven tree as a live Blender Geometry Nodes project. */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { blenderExecutable } from "../src/blender-script-backend.js";
import { readTreeRecipeInputs, readTreesManifest, treeSpecies, validateTreesManifest } from "./build-greyhaven-trees.ts";

const { values } = parseArgs({ options: {
  piece: { type: "string", default: "oak" }, individual: { type: "string", default: "1" },
  recipe: { type: "string" }, settings: { type: "string" }, out: { type: "string" }, glb: { type: "string" }, help: { type: "boolean" },
  "export-crown": { type: "string" },
  "export-foliage": { type: "string" },
} });

if (values.help) {
  console.log("bun scripts/author-greyhaven-tree.ts --out <tree.blend> [--piece oak|beech] [--individual 1|2|3] [--recipe <manifest.json>] [--settings <modifier.json>] [--glb <tree.glb>]");
  console.log("bun scripts/author-greyhaven-tree.ts --export-crown <tree.blend> --out <growth-settings.json>");
  console.log("bun scripts/author-greyhaven-tree.ts --export-foliage <tree.blend> --out <growth-settings.json>");
  process.exit(0);
}
const { piece, out, glb } = values;
const builder = join(import.meta.dir, "author-greyhaven-tree.py");

async function runBlender(load: string[], args: string[]) {
  const process = Bun.spawn([blenderExecutable(), "--background", "--factory-startup", "--disable-autoexec", ...load,
    "--python-exit-code", "1", "--python", builder, "--", ...args], { stdout: "inherit", stderr: "inherit" });
  const code = await process.exited;
  if (code !== 0) throw new Error(`Blender tree authoring exited with code ${code}`);
}

const exports = (["export-crown", "export-foliage"] as const).filter((option) => values[option] !== undefined);
if (exports.length > 1) {
  throw new Error("Choose either --export-crown or --export-foliage");
}
const exportOption = exports[0];
if (exportOption) {
  const project = values[exportOption];
  if (!project?.endsWith(".blend") || !out?.endsWith(".json") || values.settings || values.recipe || glb) {
    throw new Error(`Use --${exportOption} <tree.blend> --out <growth-settings.json>`);
  }
  await runBlender([resolve(project)], [`--${exportOption}`, "--out", resolve(out)]);
  console.log(resolve(out));
  process.exit(0);
}

const individual = Number(values.individual);
if (piece !== "oak" && piece !== "beech") throw new Error("Choose oak or beech for seasonal tree authoring");
if (!Number.isInteger(individual) || individual < 1 || individual > 3) throw new Error("Choose individual 1, 2 or 3");
if (!out?.endsWith(".blend")) throw new Error("--out must name a .blend file");
if (glb && !glb.endsWith(".glb")) throw new Error("--glb must name a .glb file");

const manifest = values.recipe ? validateTreesManifest(JSON.parse(await readFile(values.recipe, "utf8"))) : await readTreesManifest();
if (manifest.pieces[piece]?.form !== "simulated") throw new Error(`${piece} must use seasonal growth`);
const work = await mkdtemp(join(tmpdir(), "greyhaven-tree-author-"));
try {
  const { files } = await readTreeRecipeInputs(work);
  const species = join(work, "species.json");
  const bark = join(work, "bark.png");
  await Promise.all([writeFile(species, treeSpecies(manifest, [piece])[piece].bytes), writeFile(bark, files["bark.png"])]);
  const output = resolve(out);
  await runBlender([], ["--species", species, "--individual", String(individual), "--bark", bark, "--out", output,
    ...(values.settings ? ["--settings", resolve(values.settings)] : []),
    ...(glb ? ["--glb", resolve(glb)] : [])]);
  console.log(output);
} finally {
  await rm(work, { recursive: true, force: true });
}
