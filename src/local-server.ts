// What the local tool servers share (the Material Studio's playground, #873; the recipe server, #1067): they listen on
// 127.0.0.1 only, and a request that changes anything (saves a file, starts a run) is accepted only from the server's
// own page.
import { statSync } from "node:fs";
import path from "node:path";

/** Methods that change something: a page of another origin must not use them. */
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * The refusal for a request that changes something from another site's page, or null when it may proceed. A browser
 * sends its page's origin with every such request, so another site's page (or a sandboxed one, `null`) is refused; a
 * request without an Origin does not come from a browser page (a script or test on this machine).
 */
export function crossOriginRefusal(request: Request, url = new URL(request.url)): Response | null {
  if (!MUTATING.has(request.method)) return null;
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== url.origin) return new Response(`only ${url.origin}'s own page may change anything here`, { status: 403 });
  return null;
}

/** Media types of the files a local page serves. */
export const LOCAL_MEDIA = new Map([[".html", "text/html; charset=utf-8"], [".js", "text/javascript; charset=utf-8"], [".json", "application/json"], [".png", "image/png"],
  [".wasm", "application/wasm"], [".gltf", "model/gltf+json"], [".bin", "application/octet-stream"], [".ktx2", "image/ktx2"], [".glb", "model/gltf-binary"]]);

/** A file under `base` for a URL path, or null when it would leave `base`. */
export function within(base: string, relative: string) {
  const candidate = path.resolve(base, decodeURIComponent(relative) || "index.html");
  return candidate === base || candidate.startsWith(base + path.sep) ? candidate : null;
}

/** The regular file a resolved path names: itself, a directory's `index.html` (#873), or null. */
export function servable(file: string | null) {
  if (!file) return null;
  const stats = statSync(file, { throwIfNoEntry: false });
  if (stats?.isFile()) return file;
  if (!stats?.isDirectory()) return null;
  const index = path.join(file, "index.html");
  return statSync(index, { throwIfNoEntry: false })?.isFile() ? index : null;
}
