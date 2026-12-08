// The humanoid levels of detail (#995, docs/levels-of-detail.md#characters) over the published releases, with the same
// code the release builds run (scripts/humanoid-lods.ts), for review and for trying them in a consumer before a rebuild:
//   bun scripts/humanoid-lod-chains.ts body --dir <body downloads> --key humanoid.body.male --release humanoid-body-male --work <dir>
//     adds the levels files and <release>.lods.json to <body downloads> (a copy of the release's files), as
//     scripts/build-humanoid-body-release.ts does after packing the downloads.
//   bun scripts/humanoid-lod-chains.ts clothing --kit <kit> --descriptor <descriptor.json> --bodies <male .gltf> <female .gltf> --out <dir> [--meshes a,b] --work <dir>
//     exports each garment variant's LOD0 and its levels entry through gltf-resources-v1 (`levelsOf`), as
//     scripts/build-humanoid-clothing.ts does, checks every exported LOD0 scene and resource is byte-identical to the
//     published kit's, and writes <out>/kit (the published kit with these levels entries, replacing any it had, and the
//     descriptor with the chains) and <out>/descriptor.json. The bodies (the body releases' default downloads) are what a
//     garment's standoff is measured from, for the pieces dropped from lod4 on.
//   bun scripts/humanoid-lod-chains.ts report --bodies <male lods.json> <female lods.json> --descriptor <descriptor.json> --out <report.json>
//     triangles per level of each body, each garment variant and the example compositions.
import path from "node:path";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { GLTF_RESOURCES_BUNDLE_PROFILE, exportAssetBundle } from "../src/asset-bundle.js";
import { storeAssetObject } from "../src/asset-store.js";
import { canonicalJson } from "../src/canonical.js";
import { packGlb } from "../src/gltf-index-levels.js";
import type { AssetRef } from "../src/operations.js";
import { HUMANOID_CLOTHING_DESCRIPTOR_ATTACHMENT } from "./humanoid-clothing-library.ts";
import { addBodyLevels, bodySurface, garmentLevels, HUMANOID_LOD_LEVELS, HUMANOID_LOD_POLICY, humanoidIo, humanoidLevelsVariant, LOD_REPORT_COMPOSITIONS, pieceLodFields } from "./humanoid-lods.ts";

type Json = Record<string, any>;
const args = process.argv.slice(2);
const option = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
const required = (flag: string) => option(flag) ?? (() => { throw new Error(`missing ${flag}`); })();
const log = (line: string) => console.error(line);
/** lod0 and every level after it, as the report rows index them. */
const LEVEL_INDICES = [0, ...HUMANOID_LOD_LEVELS.map((_level, index) => index + 1)];

async function clothing() {
  const kit = path.resolve(required("--kit")), out = path.resolve(required("--out")), work = path.resolve(required("--work"));
  const only = option("--meshes")?.split(",");
  const descriptor = JSON.parse(await readFile(required("--descriptor"), "utf8")) as Json;
  const manifest = JSON.parse(await readFile(path.join(kit, "manifest.json"), "utf8")) as Json;
  const io = humanoidIo();
  const bodyFiles = args.slice(args.indexOf("--bodies") + 1, args.indexOf("--bodies") + 3);
  if (args.indexOf("--bodies") < 0 || bodyFiles.length !== 2) throw new Error("missing --bodies <male .gltf> <female .gltf>");
  const bodies = { male: bodySurface(await io.read(path.resolve(bodyFiles[0]!))), female: bodySurface(await io.read(path.resolve(bodyFiles[1]!))) };
  await mkdir(work, { recursive: true });
  const selections: Json[] = [], assets: AssetRef[] = [];
  for (const mesh of descriptor.meshes as Json[]) {
    if (only && !only.includes(mesh.id)) continue;
    for (const variant of mesh.variants as Json[]) {
      const entry = (manifest.assets as Json[]).find((asset) => asset.key === mesh.entry && asset.variant === variant.variant);
      if (!entry) throw new Error(`the kit has no ${mesh.entry}/${variant.variant}`);
      const gltf = JSON.parse(await readFile(path.join(kit, entry.path), "utf8")) as Json;
      if (gltf.buffers.length !== 1 || gltf.images) throw new Error(`${mesh.entry}/${variant.variant}: expected one buffer and no images`);
      const bin = await readFile(path.join(kit, entry.resources.find((resource: Json) => resource.uri === gltf.buffers[0].uri).path));
      const { uri: _uri, ...buffer } = gltf.buffers[0];
      const lod0Glb = packGlb({ ...gltf, buffers: [buffer] }, bin);
      const assetId = `${mesh.entry}.${variant.variant}`;
      const figure = variant.figure.split(".").pop() as keyof typeof bodies;
      const { piece, glb } = await garmentLevels(lod0Glb, await io.readBinary(lod0Glb), { figure, assetId, workspace: path.join(work, "silhouettes", assetId), hides: variant.hides, body: bodies[figure] });
      Object.assign(variant, pieceLodFields(piece));
      log(`${assetId}: ${[piece.lod0, ...piece.levels.map((level) => level.triangles)].join(" / ")} triangles, silhouettes ${piece.chain.levels.slice(1).map((level) => level.silhouette?.iou ?? "-").join(" / ")}, `
        + `${(piece.drop!.beyond * 100).toFixed(1)} % beyond ${piece.drop!.limitM} m${piece.floorMisses.length ? `; below the floor: ${piece.floorMisses.join("; ")}` : ""}`);
      for (const [variantName, bytes, levelsOf] of [[variant.variant, lod0Glb, undefined], [humanoidLevelsVariant(variant.variant), glb, variant.variant]] as const) {
        assets.push((await storeAssetObject(work, { bytes, kind: "scene", mediaType: "model/gltf-binary" })).asset);
        selections.push({ key: mesh.entry, variant: variantName, ...(levelsOf ? { levelsOf } : {}) });
      }
    }
  }
  descriptor.lodPolicy = HUMANOID_LOD_POLICY;
  const descriptorBytes = Buffer.from(`${canonicalJson(descriptor)}\n`);
  const descriptorAsset = (await storeAssetObject(work, { bytes: descriptorBytes, kind: "humanoid-clothing-library-descriptor", mediaType: "application/json" })).asset;
  selections[0]!.attachments = [{ name: HUMANOID_CLOTHING_DESCRIPTOR_ATTACHMENT }];
  const exported = path.join(work, "bundle");
  await exportAssetBundle(work, exported, { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets, attachments: [descriptorAsset] } });
  const levels = JSON.parse(await readFile(path.join(exported, "manifest.json"), "utf8")) as Json;

  // LOD0 must come out exactly as published; the levels entries and the new descriptor join a copy of the kit.
  await mkdir(out, { recursive: true });
  await cp(kit, path.join(out, "kit"), { recursive: true });
  const merged = structuredClone(manifest) as Json;
  for (const entry of levels.assets as Json[]) {
    const published = (manifest.assets as Json[]).find((asset) => asset.key === entry.key && asset.variant === entry.variant);
    const files = [entry.path, ...entry.resources.map((resource: Json) => resource.path)];
    // A levels entry the kit already has (an earlier chain's) is replaced.
    if (published && entry.variant.endsWith(".lods")) merged.assets = merged.assets.filter((asset: Json) => asset !== published && !(asset.key === entry.key && asset.variant === entry.variant));
    else if (published) {
      for (const file of files) {
        if (!(await readFile(path.join(exported, file))).equals(await readFile(path.join(kit, file)))) throw new Error(`${entry.key}/${entry.variant}: ${file} differs from the published kit`);
      }
      continue;
    }
    for (const file of files) {
      await mkdir(path.dirname(path.join(out, "kit", file)), { recursive: true });
      await cp(path.join(exported, file), path.join(out, "kit", file));
    }
    merged.assets.push({ ...entry, attachments: [] });
  }
  const attachment = (levels.assets as Json[]).flatMap((entry) => entry.attachments)[0]!;
  await cp(path.join(exported, attachment.path), path.join(out, "kit", attachment.path));
  for (const entry of merged.assets as Json[]) {
    if (entry.attachments.some((item: Json) => item.name === HUMANOID_CLOTHING_DESCRIPTOR_ATTACHMENT)) entry.attachments = [attachment];
  }
  merged.assets.sort((a: Json, b: Json) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.variant < b.variant ? -1 : a.variant > b.variant ? 1 : 0));
  await writeFile(path.join(out, "kit", "manifest.json"), `${canonicalJson(merged)}\n`);
  await writeFile(path.join(out, "descriptor.json"), `${JSON.stringify(descriptor, null, 2)}\n`);
  log(`${out}/kit: ${merged.assets.length} entries (${merged.assets.length - manifest.assets.length} levels entries)`);
}

async function report() {
  const bodyFiles = args.slice(args.indexOf("--bodies") + 1, args.indexOf("--bodies") + 3);
  const descriptor = JSON.parse(await readFile(required("--descriptor"), "utf8")) as Json;
  const examples = JSON.parse(await readFile(path.join(import.meta.dir, "../review/humanoid-clothing/examples.json"), "utf8")) as Json;
  const levelsOf = (chain: Json) => chain.levels.map((level: Json) => level.triangles) as number[];
  const bodies: Json = {};
  for (const file of bodyFiles) {
    const lods = JSON.parse(await readFile(file, "utf8")) as Json;
    bodies[lods.key] = { triangles: levelsOf(lods.variants.default.lodChain), silhouettes: lods.variants.default.lodChain.levels.slice(1).map((level: Json) => level.silhouette?.iou ?? null), regions: lods.variants.default.regions };
  }
  const garments: Json = {};
  for (const mesh of descriptor.meshes as Json[]) for (const variant of mesh.variants as Json[]) {
    if (variant.lodChain) garments[`${mesh.id}/${variant.variant}`] = { triangles: levelsOf(variant.lodChain), silhouettes: variant.lodChain.levels.slice(1).map((level: Json) => level.silhouette?.iou ?? null) };
  }
  const compositions = LOD_REPORT_COMPOSITIONS.map(({ id, label, figure }) => {
    const item = (examples.items as Json[]).find((entry) => entry.id === id)!;
    const body = bodies[`humanoid.body.${figure}`];
    const hidden = new Set((item.meshes as string[]).flatMap((mesh) => descriptor.meshes.find((entry: Json) => entry.id === mesh).variants.find((v: Json) => v.variant === figure).hides as string[]));
    const shown = Object.entries(body.regions as Record<string, number[]>).filter(([name]) => !hidden.has(name));
    const parts = [{ part: `body without ${[...hidden].join(", ")}`, triangles: LEVEL_INDICES.map((l) => shown.reduce((sum, [, row]) => sum + row[l]!, 0)) },
      ...(item.meshes as string[]).map((mesh) => ({ part: mesh, triangles: garments[`${mesh}/${figure}`].triangles as number[] }))];
    return { id, label, figure, parts, triangles: LEVEL_INDICES.map((l) => parts.reduce((sum, part) => sum + part.triangles[l]!, 0)) };
  });
  await writeFile(required("--out"), `${JSON.stringify({ bodies, garments, compositions }, null, 2)}\n`);
  for (const composition of compositions) log(`${composition.label}: ${composition.triangles.join(" / ")}`);
}

const command = args[0];
if (command === "body") {
  await addBodyLevels({ dir: path.resolve(required("--dir")), key: required("--key"), release: required("--release"), workspace: path.resolve(required("--work")), log });
} else if (command === "clothing") await clothing();
else if (command === "report") await report();
else {
  console.error("Usage: bun scripts/humanoid-lod-chains.ts body|clothing|report ... (see the header)");
  process.exit(2);
}
