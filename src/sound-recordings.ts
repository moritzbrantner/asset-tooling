// The recordings of a sound bundle that no catalog holds (`recordings` of its recipe, docs/sound-bundles.md): fetched
// once into .artifacts/recordings and checked against the recipe's checksum.
import path from "node:path";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { sha256Bytes } from "./hash.js";
import type { SoundRecording } from "./sound-bundle.ts";

const STORE = path.resolve(import.meta.dirname, "..", ".artifacts", "recordings");
const MEDIA_TYPES: Readonly<Record<string, string>> = { flac: "audio/flac", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav" };

export function recordingMediaType(url: string): string {
  const type = MEDIA_TYPES[new URL(url).pathname.split(".").pop()!.toLowerCase()];
  if (!type) throw new Error(`${url} names no flac, mp3, ogg or wav file`);
  return type;
}

/** The recording's bytes, from the store where it holds them. */
export async function fetchRecording(id: string, { url, sha256 }: SoundRecording, store = STORE): Promise<Uint8Array> {
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error(`${id} has no checksum`);
  const file = path.join(store, sha256), stored = await readFile(file).catch(() => undefined);
  if (stored && sha256Bytes(stored) === sha256) return stored;
  let bytes: Uint8Array | undefined;
  for (let attempt = 1; !bytes; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      if (attempt === 4) throw new Error(`${url}: ${error instanceof Error ? error.message : String(error)}`);
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
    }
  }
  const found = sha256Bytes(bytes);
  if (found !== sha256) throw new Error(`${id}: ${url} is ${found}, not the ${sha256} of the recipe`);
  await mkdir(store, { recursive: true });
  await writeFile(`${file}.part`, bytes);
  await rename(`${file}.part`, file);
  return bytes;
}
