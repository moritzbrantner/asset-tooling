// Another kit's live release as an input of a build: fetched once into .artifacts/releases, checked against the checksum the
// release carries beside it, and unpacked. A rolling release moves, so the caller records `sha256` in its lineage.
import path from "node:path";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { readAssetBundleTar } from "./asset-bundle-pack.js";
import { sha256Bytes } from "./hash.js";

/** Shared kits that have moved to a repository of their own (docs/kits-in-games.md). The others are releases of this one. */
const KIT_REPOSITORIES = {
  "kit-characters": [
    "animal-animations", "hair-kit", "humanoid-animations", "humanoid-body-female", "humanoid-body-male", "humanoid-clothing", "humanoid-equipment", "humanoid-ranger-female", "humanoid-ranger-male",
    "mounts", "redbrand-kit", "textured-hair-kit", "toy-people",
  ],
  "kit-effects": ["combat-effects", "combat-sounds", "fire-effects", "nature-sounds", "weather-effects", "work-sounds"],
  "kit-nature": [
    "crag-kit", "greyhaven-deadwood", "greyhaven-forest-floor", "greyhaven-meadow", "greyhaven-nature", "greyhaven-old-growth", "greyhaven-pines", "greyhaven-terrain",
    "greyhaven-trees", "ivy", "limestone-rocks", "moss", "procedural-materials", "river-stones", "surface-detail", "woodland-bushes",
  ],
  "kit-places": ["outpost-kit", "sandstone-kit", "siege-castle", "zoo-scenery"],
};
const REPOSITORIES: Record<string, string> = Object.fromEntries(Object.entries(KIT_REPOSITORIES).flatMap(([repository, kits]) => kits.map((kit) => [kit, `moenarch-games/${repository}`])));
const downloads = (release: string) => `https://github.com/${REPOSITORIES[release] ?? "moritzbrantner/asset-tooling"}/releases/download`;
const STORE = path.resolve(import.meta.dirname, "..", ".artifacts", "releases");

async function fetched(url: string): Promise<Uint8Array> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      return new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      if (attempt === 4) throw new Error(`${url}: ${error instanceof Error ? error.message : String(error)}`);
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
    }
  }
}

/** The directory `release`'s live `tarName` is unpacked in, and the tar's checksum. */
export async function releasedKit(release: string, tarName: string): Promise<{ directory: string; sha256: string }> {
  const listed = new TextDecoder().decode(await fetched(`${downloads(release)}/${release}/${tarName}.sha256`)).trim().split(/\s+/)[0]!;
  if (!/^[0-9a-f]{64}$/.test(listed)) throw new Error(`${release} names no checksum for ${tarName}`);
  const directory = path.join(STORE, `${release}-${listed.slice(0, 16)}`), done = path.join(directory, "manifest.json");
  if (await readFile(done).then(() => true, () => false)) return { directory, sha256: listed };
  const tar = await fetched(`${downloads(release)}/${release}/${tarName}`), sha256 = sha256Bytes(tar);
  if (sha256 !== listed) throw new Error(`${release}/${tarName} is ${sha256}, not the ${listed} it says`);
  const partial = `${directory}.part`;
  await rm(partial, { recursive: true, force: true });
  for (const entry of readAssetBundleTar(tar)) {
    const file = path.join(partial, entry.path);
    if (!file.startsWith(partial + path.sep)) throw new Error(`${release}/${tarName} holds the path ${entry.path}`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, entry.bytes);
  }
  await rm(directory, { recursive: true, force: true });
  await rename(partial, directory);
  return { directory, sha256 };
}
