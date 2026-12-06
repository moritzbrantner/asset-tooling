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
import { existsSync, readFileSync, statSync } from "node:fs";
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
const USAGE = "usage: bun scripts/material-playground.ts [--from <bundle root>] [--port <port>] [--no-serve]";

const MEDIA = new Map([[".html", "text/html; charset=utf-8"], [".js", "text/javascript; charset=utf-8"], [".json", "application/json"], [".png", "image/png"],
  [".wasm", "application/wasm"], [".gltf", "model/gltf+json"], [".bin", "application/octet-stream"], [".ktx2", "image/ktx2"], [".glb", "model/gltf-binary"]]);
/** A file under `base` for a URL path, or null when it would leave `base`. */
function within(base: string, relative: string) {
  const candidate = path.resolve(base, decodeURIComponent(relative) || "index.html");
  return candidate === base || candidate.startsWith(base + path.sep) ? candidate : null;
}
/** The regular file a resolved path names: itself, a directory's `index.html` (#873), or null. */
function servable(file: string | null) {
  if (!file) return null;
  const stats = statSync(file, { throwIfNoEntry: false });
  if (stats?.isFile()) return file;
  if (!stats?.isDirectory()) return null;
  const index = path.join(file, "index.html");
  return statSync(index, { throwIfNoEntry: false })?.isFile() ? index : null;
}
// Only the character kits the body view reads, and the settlement props the crate view reads (#877), are served from the bundle root.
const BUNDLE_PREFIXES = ["characters/humanoid.body.male/", "characters/humanoid.clothing/", "scenery/settlement.props/"];

export interface PlaygroundDirectories {
  pageDir: string;
  referenceDir: string;
  presetDir: string;
  recipeDir: string;
  /** A fetched-bundle root, or undefined without `--from`. */
  from?: string;
}

/** The playground server's request handler. */
export function playgroundHandler({ pageDir, referenceDir, presetDir, recipeDir, from }: PlaygroundDirectories) {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/^\/+/, "");
    if (pathname === "api/info") {
      return Response.json({ save: true, bundles: Boolean(from && existsSync(path.join(from, BUNDLE_PREFIXES[1]!))), crate: Boolean(from && existsSync(path.join(from, BUNDLE_PREFIXES[2]!))) });
    }
    const saving = /^api\/(presets|recipes)\//.exec(pathname);
    if (saving && request.method === "PUT") {
      // Only the page itself saves (#873): a browser sends its page's origin with every PUT, so another site's page is
      // refused. A request without an Origin does not come from a browser page.
      const origin = request.headers.get("origin");
      if (origin !== null && origin !== url.origin) return new Response(`saving is only allowed from ${url.origin}`, { status: 403 });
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
    file = servable(file);
    if (!file) return new Response("not found", { status: 404 });
    return new Response(Bun.file(file), { headers: { "content-type": MEDIA.get(path.extname(file)) ?? "application/octet-stream", "cache-control": "no-store" } });
  };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const usage = (message: string): never => { console.error(`${message}\n${USAGE}`); process.exit(2); };
  const option = (name: string) => {
    const i = args.indexOf(name);
    if (i < 0) return undefined;
    const value = args[i + 1];
    return value === undefined || value.startsWith("--") ? usage(`${name} needs a value`) : value;
  };
  const fromOption = option("--from"), portOption = option("--port");
  const from = fromOption ? path.resolve(fromOption) : undefined;
  const port = Number(portOption ?? process.env.PORT ?? "4174");
  if (!Number.isInteger(port) || port < 0 || port > 65535) usage(`--port must be a port number, not ${portOption ?? process.env.PORT}`);
  const artifacts = path.join(root, ".artifacts", "procedural-materials");
  const pageDir = path.join(artifacts, "playground");
  const referenceDir = path.join(artifacts, "references");

  await writeMaterialPlaygroundPage({ repositoryRoot: root, outDir: pageDir });
  // An extraction from before the encoder's mip levels (#879) is redone once.
  const extractedFormat = () => { try { return JSON.parse(readFileSync(path.join(referenceDir, "references.json"), "utf8")).format; } catch { return undefined; } };
  if (from && extractedFormat() !== REFERENCES_FORMAT) {
    const run = spawnSync("bun", [path.join(root, "scripts", "procedural-material-references.ts"), "--from", from, "--out", referenceDir], { stdio: "inherit" });
    if (run.status !== 0) throw new Error("extracting the current textures failed");
  }

  if (!args.includes("--no-serve")) {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port,
      fetch: playgroundHandler({
        pageDir, referenceDir, from,
        presetDir: path.join(root, "examples", "procedural-materials", "presets"),
        recipeDir: path.join(root, "examples", "procedural-materials", "recipes"),
      }),
    });
    console.log(`Material playground: http://${server.hostname}:${server.port}/`);
    if (!from) console.log("(no --from: the current textures and the body view are off; pass a fetched-bundle root such as <mmorpg>/web/public)");
  }
}
