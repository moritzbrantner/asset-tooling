// One serialized Blender job per model. Keep the checked full mesh when a reduction
// fails the silhouette test. Any other error stops the build and leaves no output kit.
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { packStock } from "./stock-library.ts";

export function silhouetteFailure(id: string, log: string) {
  const prefix = "error: " + id + ": ";
  const errors = log.split("\n").filter((line) => line.startsWith("error: "));
  const message = errors[0];
  if (
    errors.length !== 1 ||
    !message?.startsWith(prefix) ||
    !message
      .slice(prefix.length)
      .split(", ")
      .every((issue) => /^lod[1-3]: silhouette IoU [0-9.]+ at its switch is below [0-9.]+ \(solid\)$/.test(issue))
  )
    throw new Error(log);
  return message;
}

export function stockProfile(profile: unknown = "stock") {
  if (profile !== "stock" && profile !== "stock-fit" && profile !== "facade")
    throw new Error("Unsupported stock reduction profile");
  return profile;
}

export async function buildStock(spec: string, out: string) {
  const config: { version: number; roots: string[]; parts: Record<string, { reduction?: string }> } =
    await Bun.file(spec).json();
  if (config.version !== 1 || !config.roots?.length) throw new Error("Missing stock roots");
  const work = await mkdtemp(out + ".work-");
  try {
    const chains = join(work, "levels");
    const fallback = [];
    for (const dir of config.roots) {
      const root = resolve(spec, "..", dir);
      for (const id of (await readdir(root)).sort()) {
        if (!/^[a-z0-9_-]+$/.test(id)) throw new Error("Invalid stock ID " + id);
        const src = join(work, id + ".glb");
        await copyFile(join(root, id, "display.glb"), src);
        const command = [
          process.execPath,
          join(import.meta.dir, "studio-lods.ts"),
          src,
          join(chains, id),
          stockProfile(config.parts[id]?.reduction),
        ];
        const proc = Bun.spawn(Bun.which("heavy") ? ["heavy", "--gpu", ...command] : command, {
          stderr: "pipe",
          stdout: "inherit",
        });
        const log = await new Response(proc.stderr).text();
        if (await proc.exited) {
          const message = silhouetteFailure(id, log);
          fallback.push({ id, message });
          console.warn(message);
        }
      }
    }
    const result = await packStock(spec, out, chains);
    await writeFile(join(out, "fallback.json"), JSON.stringify(fallback, null, 2));
    return result;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [, , spec, out] = process.argv;
  if (!spec || !out) throw new Error("Expected stock library specification and new output directory");
  await mkdir(resolve(out, ".."), { recursive: true });
  console.log(await buildStock(resolve(spec), resolve(out)));
}
