import { readFile } from "node:fs/promises";
import pins from "../adapters/blender/world-sources.json";
import { sha256Bytes } from "./hash.js";

/**
 * One pinned source by its name in world-sources.json, checked against its SHA-256. It is a module of its own, so a
 * kit that grows trees from the Modular Tree wheel does not depend on the other world sources (#1275).
 */
export async function pinnedWorldSource(key: keyof typeof pins) {
  const bytes = await readFile(
    new URL("../.asset-tooling/world-sources/" + key, import.meta.url),
  ).catch(() => undefined);
  if (!bytes || sha256Bytes(bytes) !== pins[key].sha256) {
    throw new Error(
      `Missing or changed ${key}. Run bun scripts/fetch-world-sources.ts in asset-tooling`,
    );
  }
  return bytes;
}
