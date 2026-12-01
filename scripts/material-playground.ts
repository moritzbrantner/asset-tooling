// Local material playground (#860, docs/procedural-materials.md#playground):
//
//   bun scripts/material-playground.ts [--from <bundle root>] [--port 4174] [--no-serve]
//
// Builds the playground page into .artifacts/procedural-materials/playground/ and serves it on 127.0.0.1. With --from
// (a consumer's fetched-bundle root laid out like mmorpg's `web/public`), it first extracts the current textures to
// compare with (scripts/procedural-material-references.ts, once) and serves the humanoid bodies and garment library
// read-only under `bundles/` for the "on the body" view. "Save to presets folder" writes
// examples/procedural-materials/presets/<id>.json (a layered recipe, #877: recipes/<id>.json) after validating it; nothing
// else on disk is written. The settlement props are served for the crate view.
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { writeMaterialPlaygroundPage } from "../src/material-playground-page.ts";
import { isDerivedPreset, resolveMaterialPreset } from "../src/procedural-material-presets.ts";
import { loadPresetLibrary } from "./build-procedural-material.ts";
import { normalizeMaterialRecipe } from "../src/procedural-material-layers.ts";
import { REFERENCES_FORMAT } from "./procedural-material-references.ts";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const args = process.argv.slice(2);
const option = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const from = option("--from") ? path.resolve(option("--from")!) : undefined;
const port = Number(option("--port") ?? process.env.PORT ?? "4174");
const artifacts = path.join(root, ".artifacts", "procedural-materials");
const pageDir = path.join(artifacts, "playground");
const referenceDir = path.join(artifacts, "references");
const presetDir = path.join(root, "examples", "procedural-materials", "presets");
const recipeDir = path.join(root, "examples", "procedural-materials", "recipes");

await writeMaterialPlaygroundPage({ repositoryRoot: root, outDir: pageDir });
// An extraction from before the encoder's mip levels (#879) is redone once.
const extractedFormat = () => { try { return JSON.parse(readFileSync(path.join(referenceDir, "references.json"), "utf8")).format; } catch { return undefined; } };
if (from && extractedFormat() !== REFERENCES_FORMAT) {
  const run = spawnSync("bun", [path.join(root, "scripts", "procedural-material-references.ts"), "--from", from, "--out", referenceDir], { stdio: "inherit" });
  if (run.status !== 0) throw new Error("extracting the current textures failed");
}

const MEDIA = new Map([[".html", "text/html; charset=utf-8"], [".js", "text/javascript; charset=utf-8"], [".json", "application/json"], [".png", "image/png"],
  [".wasm", "application/wasm"], [".gltf", "model/gltf+json"], [".bin", "application/octet-stream"], [".ktx2", "image/ktx2"], [".glb", "model/gltf-binary"]]);
/** A file under `base` for a URL path, or null when it would leave `base`. */
function within(base: string, relative: string) {
  const candidate = path.resolve(base, decodeURIComponent(relative) || "index.html");
  return candidate === base || candidate.startsWith(base + path.sep) ? candidate : null;
}
// Only the character kits the body view reads, and the settlement props the crate view reads (#877), are served from the bundle root.
const BUNDLE_PREFIXES = ["characters/humanoid.body.male/", "characters/humanoid.clothing/", "scenery/settlement.props/"];

if (!args.includes("--no-serve")) {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port,
    async fetch(request) {
      const url = new URL(request.url);
      let pathname = url.pathname.replace(/^\/+/, "");
      if (pathname === "api/info") {
        return Response.json({ save: true, bundles: Boolean(from && existsSync(path.join(from, BUNDLE_PREFIXES[1]!))), crate: Boolean(from && existsSync(path.join(from, BUNDLE_PREFIXES[2]!))) });
      }
      const saving = /^api\/(presets|recipes)\//.exec(pathname);
      if (saving && request.method === "PUT") {
        try {
          const kind = saving[1]!, body = await request.json();
          // A derived preset (#878) is saved as written (parent pin and overrides) once it resolves against the library.
          const saved = kind === "recipes" ? normalizeMaterialRecipe(body) : isDerivedPreset(body)
            ? (resolveMaterialPreset(body, await loadPresetLibrary([body])), { schema: body.schema, id: body.id, ...(body.label !== undefined ? { label: body.label } : {}), extends: body.extends, overrides: body.overrides })
            : resolveMaterialPreset(body).preset;
          if (saved.id !== decodeURIComponent(pathname.slice(saving[0].length))) throw new Error(`the id in the path and the ${kind === "recipes" ? "recipe" : "preset"} differ`);
          const dir = kind === "recipes" ? recipeDir : presetDir;
          await mkdir(dir, { recursive: true });
          await writeFile(path.join(dir, `${saved.id}.json`), JSON.stringify(saved) + "\n");
          return new Response("saved");
        } catch (error) {
          return new Response(error instanceof Error ? error.message : String(error), { status: 400 });
        }
      }
      let file: string | null;
      if (pathname.startsWith("references/")) file = within(referenceDir, pathname.slice("references/".length));
      else if (pathname.startsWith("bundles/")) {
        const rest = pathname.slice("bundles/".length);
        file = from && BUNDLE_PREFIXES.some((p) => rest.startsWith(p)) ? within(from, rest) : null;
      } else file = within(pageDir, pathname || "index.html");
      if (!file || !existsSync(file)) return new Response("not found", { status: 404 });
      return new Response(Bun.file(file), { headers: { "content-type": MEDIA.get(path.extname(file)) ?? "application/octet-stream", "cache-control": "no-store" } });
    },
  });
  console.log(`Material playground: http://${server.hostname}:${server.port}/`);
  if (!from) console.log("(no --from: the current textures and the body view are off; pass a fetched-bundle root such as <mmorpg>/web/public)");
}
