import { parseAnyAssetBundleManifest } from "../src/asset-bundle-manifest.ts";
// Copy the complete dependency closure of installed bundles before validating it.
// Keep consumer-relative URIs intact, sharing only byte-identical immutable files.
import { cp, link, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { ASSET_BUNDLE_MEDIA_TYPE, listAssetBundleFiles, verifyAssetBundle } from "../src/asset-bundle.ts";
import { sha256Bytes } from "../src/hash.ts";
import { kitCost, kitBudgetViolations, KIT_BUDGETS } from "./report-kit-costs.ts";

async function collectMaps(directory: string, destination: string) {
  const {
    verifyMapsShortbreadRelease,
  }: { verifyMapsShortbreadRelease: (path: string) => Promise<{ sha256: string }> } = await import(
    new URL("./build-maps-shortbread-release.ts", import.meta.url).href
  );
  const stage = await mkdtemp(resolve(destination, ".maps-"));
  try {
    await cp(directory, stage, { recursive: true });
    const { sha256 } = await verifyMapsShortbreadRelease(stage);
    const index = await Bun.file(join(stage, "maps-shortbread.json")).json();
    const assets = index.tilesets.map((tile: { archiveRef: { path: string; sha256: string } }) => ({
      key: tile.archiveRef.path.split("-" + tile.archiveRef.sha256)[0],
      variant: "default",
      path: tile.archiveRef.path,
      sha256: tile.archiveRef.sha256,
    }));
    await rename(stage, join(destination, sha256));
    return { sha256, release: "maps-shortbread", profile: index.schema, count: assets.length, assets };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

export async function collectBundle(directory: string, destination: string, release?: string) {
  const root = await realpath(directory);
  const bytes = await readFile(join(root, "manifest.json"));
  const manifest = parseAnyAssetBundleManifest(bytes);
  const sha256 = sha256Bytes(bytes);
  const target = join(destination, sha256);
  const stage = await mkdtemp(resolve(destination, ".building-"));
  const hashes: Record<string, string> = {};
  try {
    for (const path of listAssetBundleFiles(manifest)) {
      const file = await realpath(join(root, path));
      if (!file.startsWith(root + sep)) throw new Error("External bundle dependency " + path);
      const data = await readFile(file);
      hashes[path] = sha256Bytes(data);
      await mkdir(dirname(join(stage, path)), { recursive: true });
      await writeFile(join(stage, path), data);
    }
    const ref = { kind: "asset-bundle", mediaType: ASSET_BUNDLE_MEDIA_TYPE, sha256, byteLength: bytes.length };
    const pinned = Bun.file(join(root, "export.ref.json"));
    const pin = await pinned.exists() ? await pinned.bytes() : undefined;
    const expected = pin ? JSON.parse(new TextDecoder().decode(pin)) : ref;
    // The verifier has a distinct overload for each manifest profile.
    switch (manifest.schemaVersion) {
      case 1: await verifyAssetBundle(stage, expected, { profile: manifest.profile }); break;
      case 2: await verifyAssetBundle(stage, expected, { profile: manifest.profile }); break;
      case 3: await verifyAssetBundle(stage, expected, { profile: manifest.profile }); break;
      case 4: await verifyAssetBundle(stage, expected, { profile: manifest.profile }); break;
      case 5: await verifyAssetBundle(stage, expected, { profile: manifest.profile }); break;
      case 6: await verifyAssetBundle(stage, expected, { profile: manifest.profile }); break;
      default: throw new Error("Unsupported bundle schema " + (manifest satisfies never));
    }
    if (pin) {
      await writeFile(join(stage, "export.ref.json"), pin);
      hashes["export.ref.json"] = sha256Bytes(pin);
    }
    const cost = manifest.schemaVersion === 4 ? await kitCost(stage) : undefined;
    const budget = release && KIT_BUDGETS[release];
    const violations = cost && budget ? kitBudgetViolations(cost, budget) : [];
    if (violations.length) throw new Error(violations.join(", "));
    for (const [path, hash] of Object.entries(hashes)) {
      const file = join(stage, path);
      const shared = join(destination, "resources", hash);
      await link(file, shared).catch(async (error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
        if (sha256Bytes(await readFile(shared)) !== hash) throw new Error("Changed shared payload " + hash);
        await rm(file);
        await link(shared, file);
      });
    }
    await rename(stage, target);
    return {
      sha256,
      release,
      profile: manifest.profile,
      count: manifest.assets.length,
      cost,
      assets: manifest.assets.map((a) => ({
        key: a.key,
        variant: a.variant,
        path: a.path,
        ...("observations" in a ? a.observations : {}),
      })),
      hashes,
    };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [, , list, output] = process.argv;
  if (!list || !output) throw new Error("Expected input list and new destination");
  const sources: { directory: string; release?: string }[] = await Bun.file(list).json();
  if (!sources.length) throw new Error("Empty library");
  await mkdir(output);
  await mkdir(join(output, "resources"));
  const bundles = [],
    rejected = [];
  for (const source of sources) {
    try {
      const directory = resolve(dirname(list), source.directory);
      const bundle =
        source.release === "maps-shortbread"
          ? await collectMaps(directory, output)
          : await collectBundle(directory, output, source.release);
      bundles.push({ name: basename(directory), ...bundle });
      console.log(directory, bundle.count);
    } catch (error) {
      rejected.push({ ...source, error: String(error) });
      console.error(source.directory, String(error).slice(0, 200));
    }
  }
  await writeFile(join(output, "library.json"), JSON.stringify({ version: 1, bundles, rejected }, null, 2));
  if (rejected.length) process.exitCode = 1;
}
