// Data for the Ranger source-versus-processed comparison page (#111, owner answers Q1 = A and
// Q2 = A, 2026-10-17), written to dist/pages/compare/ranger/ by scripts/build-catalog-pages.ts.
// It copies canonical source and clip-library bytes, a selected working body bundle tar and the garment library
// that dresses it (#1285: the generic body wears the garments cut from the same Ranger outfit),
// plus the primitive-built archer OBJ. Original third-party sources retain catalog pins;
// experimental processed outputs can be replaced without changing a stored release hash.
// Contract: docs/animation-viewer.md#ranger-comparison.
import path from "node:path";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { readAssetBundleTar } from "./asset-bundle-pack.js";
import { sha256Bytes } from "./hash.js";
import { generateMedievalCharacterObj } from "./medieval-character-kit.js";

type Json = Record<string, any>;
export type PinnedFile = { path: string; sha256: string; byteLength: number };
export type PinnedGltf = { document: PinnedFile; resources: Record<string, PinnedFile> };

/** Logical selection in a working body output. No release or content pin is required for preview. */
export const RANGER_COMPARISON_BUNDLE = {
  key: "humanoid.body.male",
  variant: "default",
} as const;

/** Original Ranger source members (docs/humanoid-ranger.md) and the clip libraries the bundle retargets. */
export const RANGER_COMPARISON_SOURCES = {
  body: { archive: "quaternius.universal-base-characters-standard", path: "Universal Base Characters[Standard]/Base Characters/Godot - UE/Superhero_Male_FullBody.gltf" },
  outfit: { archive: "quaternius.modular-character-outfits-fantasy-standard", path: "Modular Character Outfits - Fantasy[Standard]/Exports/glTF (Godot-Unreal)/Outfits/Male_Ranger.gltf" },
  libraries: [
    { archive: "quaternius.universal-animation-library-standard", path: "Animation Library[Standard]/Godot/AnimationLibrary_Godot_Standard.glb", label: "UAL1 mannequin" },
    { archive: "quaternius.universal-animation-library-2-standard", path: "Universal Animation Library 2 [Standard]/Unreal-Godot/UAL2_Standard.glb", label: "UAL2 mannequin" },
  ],
} as const;

const LFS_POINTER_PREFIX = "version https://git-lfs.github.com/spec/v1";

export type RangerComparisonData = {
  schema: "ranger-comparison-v1";
  ranger: { body: PinnedGltf; outfit: PinnedGltf; bodyId: string; outfitId: string };
  libraries: { catalogId: string; label: string; file: PinnedFile }[];
  bundle: { label: string; key: string; variant: string; manifest: string };
  /** #517: the hair kit the male figure wears (`hairKit` in its appearance), when its tar was given. */
  hairKit?: { label: string; manifest: string };
  /** The garment library and the example outfits made of it, when its tar was given; the Ranger outfit is first. */
  clothing?: { label: string; manifest: string; outfits: Json[] };
  archer: { file: PinnedFile; unitScale: number };
};

/**
 * Clips the compared entry declares in `humanoid-clips` that neither it nor its clip family entries animate. The page
 * would show the character at rest for them, as it did for every clip once the clips became entries of their own.
 */
export function missingAnimations(manifest: Json, read: (file: string) => Json): string[] {
  const { key, variant } = RANGER_COMPARISON_BUNDLE;
  const entry = manifest.assets.find((asset: Json) => asset.key === key && asset.variant === variant);
  const clips = entry.attachments.find((item: Json) => item.name === "humanoid-clips");
  const animated = new Set([entry, ...manifest.assets.filter((asset: Json) => asset.key === `${key}.clips`)]
    .flatMap((asset: Json) => (read(asset.path).animations ?? []).map((animation: Json) => animation.name)));
  return read(clips.path).clips.map((clip: Json) => clip.name).filter((name: string) => !animated.has(name));
}

/**
 * Writes the comparison data into `outDir`. Returns `{status: "unavailable", reason}` without writing
 * anything when the canonical payloads are LFS pointers or no bundle tar is given, unless `require` is
 * set, in which case it throws. Any pin mismatch always throws.
 */
export async function writeRangerComparisonData({ repositoryRoot, outDir, bundleTar, bundleLabel = "current working bundle", hairKitTar, hairKitLabel = "current hair kit", clothingTar, clothingLabel = "current garment library", require = false }: {
  repositoryRoot: string; outDir: string; bundleTar?: string; bundleLabel?: string; hairKitTar?: string; hairKitLabel?: string; clothingTar?: string; clothingLabel?: string; require?: boolean;
}): Promise<{ status: "built"; data: RangerComparisonData } | { status: "unavailable"; reason: string }> {
  const sources: Json[] = JSON.parse(await readFile(path.join(repositoryRoot, "catalog/sources.json"), "utf8")).sources;
  const storage: Json[] = JSON.parse(await readFile(path.join(repositoryRoot, "catalog/storage.json"), "utf8")).entries;
  const unavailable = (reason: string) => {
    if (require) throw new Error(`Ranger comparison data unavailable: ${reason}`);
    return { status: "unavailable" as const, reason };
  };
  const memberId = ({ archive, path: memberPath }: { archive: string; path: string }) => {
    const matches = sources.filter((source) => source.archiveMember?.archive === archive && source.archiveMember?.path === memberPath);
    if (matches.length !== 1) throw new Error(`'${memberPath}' must be registered exactly once in '${archive}'`);
    return matches[0]!.id as string;
  };
  const resourceId = (archive: string, gltfId: string, uri: string) => {
    const substitutes = sources.filter((source) => source.metadata?.substitutesFor?.some((entry: Json) => entry.member === gltfId && entry.uri === uri));
    if (substitutes.length === 1) return substitutes[0]!.id as string;
    const matches = sources.filter((source) => source.archiveMember?.archive === archive && path.posix.basename(source.archiveMember.path) === uri);
    if (matches.length !== 1) throw new Error(`URI '${uri}' must resolve to exactly one member of '${archive}'`);
    return matches[0]!.id as string;
  };
  // Reads one hydrated member, checked against its catalog pin; undefined while it is an LFS pointer.
  const readMember = async (sourceId: string) => {
    const source = sources.find((candidate) => candidate.id === sourceId)!;
    const entry = storage.find((candidate) => candidate.sourceId === sourceId);
    if (!entry) throw new Error(`'${sourceId}' has no storage entry`);
    const bytes = await readFile(path.join(repositoryRoot, entry.path));
    if (bytes.subarray(0, 128).toString("utf8").startsWith(LFS_POINTER_PREFIX)) return undefined;
    const pin = source.source;
    if (bytes.byteLength !== pin.byteLength || sha256Bytes(bytes) !== pin.sha256) throw new Error(`'${sourceId}' bytes do not match its catalog pin`);
    return { bytes, name: path.posix.basename(entry.path) };
  };

  const files = new Map<string, Uint8Array>();
  const add = (bytes: Uint8Array, name: string): PinnedFile => {
    const sha256 = sha256Bytes(bytes);
    const file = `sources/${sha256}${path.posix.extname(name)}`;
    files.set(file, bytes);
    return { path: file, sha256, byteLength: bytes.byteLength };
  };
  const gltf = async (member: { archive: string; path: string }): Promise<PinnedGltf | undefined> => {
    const id = memberId(member);
    const document = await readMember(id);
    if (!document) return undefined;
    const json = JSON.parse(Buffer.from(document.bytes).toString("utf8"));
    const resources: Record<string, PinnedFile> = {};
    for (const item of [...(json.buffers ?? []), ...(json.images ?? [])]) {
      if (typeof item.uri !== "string") continue;
      const resource = await readMember(resourceId(member.archive, id, item.uri));
      if (!resource) return undefined;
      resources[item.uri] = add(resource.bytes, resource.name);
    }
    return { document: add(document.bytes, document.name), resources };
  };

  const body = await gltf(RANGER_COMPARISON_SOURCES.body);
  const outfit = await gltf(RANGER_COMPARISON_SOURCES.outfit);
  const libraries: RangerComparisonData["libraries"] = [];
  for (const library of RANGER_COMPARISON_SOURCES.libraries) {
    const catalogId = memberId(library);
    const member = await readMember(catalogId);
    if (!member) return unavailable("the canonical humanoid payloads are Git LFS pointers; run 'git lfs pull'");
    libraries.push({ catalogId, label: library.label, file: add(member.bytes, member.name) });
  }
  if (!body || !outfit) return unavailable("the canonical humanoid payloads are Git LFS pointers; run 'git lfs pull'");
  if (!bundleTar) return unavailable("no working body bundle tar given (ASSET_TOOLING_BODY_BUNDLE_TAR)");

  const entries = readAssetBundleTar(await readFile(bundleTar));
  const manifestBytes = entries.find((entry) => entry.path === "manifest.json")?.bytes;
  if (!manifestBytes) throw new Error("Ranger comparison bundle has no manifest.json");
  const manifest: Json = JSON.parse(manifestBytes.toString("utf8"));
  if (!Array.isArray(manifest.assets) || !manifest.assets.some((entry: Json) =>
    entry.key === RANGER_COMPARISON_BUNDLE.key && entry.variant === RANGER_COMPARISON_BUNDLE.variant)) {
    throw new Error("Ranger comparison bundle has no humanoid.body.male/default entry");
  }
  for (const entry of entries) files.set(`bundle/${entry.path}`, entry.bytes);
  const missing = missingAnimations(manifest, (file) => JSON.parse(Buffer.from(files.get(`bundle/${file}`) ?? "null").toString("utf8")));
  if (missing.length) throw new Error(`Ranger comparison bundle declares clips without an animation: ${missing.slice(0, 5).join(", ")}`);
  // #517: the male figure's hair and beards are the hair kit's pieces; the page offers them when the kit is given.
  if (hairKitTar) for (const entry of readAssetBundleTar(await readFile(hairKitTar))) files.set(`hairkit/${entry.path}`, entry.bytes);

  if (clothingTar) for (const entry of readAssetBundleTar(await readFile(clothingTar))) files.set(`clothing/${entry.path}`, entry.bytes);
  const { items: outfits } = JSON.parse(await readFile(path.join(repositoryRoot, "review/humanoid-clothing/examples.json"), "utf8")) as { items: Json[] };

  const archer = add(Buffer.from(generateMedievalCharacterObj("archer").bytes), "archer.obj");
  const data: RangerComparisonData = {
    schema: "ranger-comparison-v1",
    ranger: { body, outfit, bodyId: memberId(RANGER_COMPARISON_SOURCES.body), outfitId: memberId(RANGER_COMPARISON_SOURCES.outfit) },
    libraries,
    bundle: {
      label: bundleLabel,
      key: RANGER_COMPARISON_BUNDLE.key, variant: RANGER_COMPARISON_BUNDLE.variant, manifest: "bundle/manifest.json",
    },
    archer: { file: archer, unitScale: 0.001 },
    ...(hairKitTar ? { hairKit: { label: hairKitLabel, manifest: "hairkit/manifest.json" } } : {}),
    ...(clothingTar ? { clothing: { label: clothingLabel, manifest: "clothing/manifest.json", outfits } } : {}),
  };
  await rm(outDir, { recursive: true, force: true });
  for (const [file, bytes] of files) {
    await mkdir(path.dirname(path.join(outDir, file)), { recursive: true });
    await writeFile(path.join(outDir, file), bytes);
  }
  // The bundle ships KTX2 textures (#517); the page decodes them with three.js's Basis transcoder from basis/.
  await mkdir(path.join(outDir, "basis"), { recursive: true });
  for (const name of ["basis_transcoder.js", "basis_transcoder.wasm"]) {
    await copyFile(path.join(repositoryRoot, "node_modules/three/examples/jsm/libs/basis", name), path.join(outDir, "basis", name));
  }
  await writeFile(path.join(outDir, "data.json"), `${JSON.stringify(data, null, 2)}\n`);
  return { status: "built", data };
}
