// Turn a built gltf-resources-v1 bundle into per-entry downloads for a rolling release (Atlas Decision 7.1.5; owner
// decisions 2026-10-18: per-variant downloads, EXT_meshopt_compression and KTX2/Basis textures):
//   bun scripts/pack-downloads.ts --bundle <dir> --out <dir> --name <release name> [--clips <key>/<variant>]
// For every manifest entry (key, variant) it writes `<key>.<variant>.gltf` and `<key>.<variant>.bin`. The .bin
// is meshopt-compressed (EXT_meshopt_compression with KHR_mesh_quantization). The textures become shared,
// content-addressed `tex-<hash>.ktx2` files (KHR_texture_basisu): UASTC with Zstandard for normal maps, ETC1S
// (BasisLZ) for colour (sRGB) and for the data maps (ORM, roughness, occlusion), all with mipmaps. With `--clips`,
// that entry's animations go into one shared `<key>.clips.glb` (joints and clips, no meshes), and every download is
// clip-less (with `clipFamilies`, also one `<key>.clips.<family>.glb` per clip family, #733). Characters that share the
// skeleton play the clips by joint name; the clips drop the channels no clip moves
// off the rest pose and use meshopt's quaternion and exponential filters (#683). The bundle's JSON attachments are
// copied as `<key>.<variant>.<attachment>.json`. `<name>.index.json` lists each download's files and bytes, so
// a consumer fetches only what it uses. KTX2 encoding needs KTX-Software's `ktx` CLI (ASSET_TOOLING_KTX, or `ktx`
// on PATH). A bundle may instead carry the clips as `<key>.clips` entries, one per clip family (#775): they are joined
// onto the `--clips` entry's skeleton for the same downloads and are not downloads themselves.
import path from "node:path";
import os from "node:os";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { Logger, NodeIO, PropertyType, type Accessor, type Animation, type AnimationChannel, type AnimationSampler, type Document, type Texture } from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRTextureBasisu } from "@gltf-transform/extensions";
import { cloneDocument, dedup, meshopt, prune } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import { createAssetBundleReadSnapshot, readAssetBundleGltf, type GltfResourcesBundleManifest } from "../src/asset-bundle.js";
import { sha256Bytes } from "../src/hash.js";
import { canonicalJson } from "../src/canonical.js";

type Json = Record<string, any>;
/** `uastc` is linear (normal maps); `uastc-srgb` is colour whose detail ETC1S blurs (the terrain base colours). */
export type TextureEncoding = "uastc" | "uastc-srgb" | "etc1s-srgb" | "etc1s-linear";
export const DOWNLOAD_INDEX_SCHEMA = "asset-downloads-v1";

/** The KTX2 encoding of a texture by the slots that use it: normals UASTC, colour sRGB ETC1S, data linear ETC1S. */
export function textureEncoding(slots: ReadonlySet<string>): TextureEncoding {
  if (slots.has("normalTexture")) return "uastc";
  if (slots.has("baseColorTexture") || slots.has("emissiveTexture")) return "etc1s-srgb";
  return "etc1s-linear";
}

/** Pixel size of a KTX2 file's base level, from its header (identifier, vkFormat, typeSize, pixelWidth, pixelHeight). */
export function ktx2Size(bytes: Uint8Array): { width: number; height: number } {
  const identifier = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 28 || identifier.some((value, index) => bytes[index] !== value)) throw new Error("not a KTX2 file");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(20, true), height: view.getUint32(24, true) };
}

function triangleCount(document: Document): number {
  let triangles = 0;
  for (const node of document.getRoot().listNodes()) {
    for (const primitive of node.getMesh()?.listPrimitives() ?? []) {
      const count = primitive.getIndices()?.getCount() ?? primitive.getAttribute("POSITION")?.getCount() ?? 0;
      triangles += primitive.getMode() === 4 ? count / 3 : 0;
    }
  }
  return triangles;
}

/** The nearest power of two: block-compressed GPU formats and full mip chains need it (#124). */
export function powerOfTwo(value: number): number {
  return 2 ** Math.max(0, Math.round(Math.log2(value)));
}

/**
 * How mip generation samples past the image edge. Omitted, `ktx create` clamps; a tileable surface under a REPEAT
 * sampler needs `wrap`, or its smaller mips stop tiling (#131, docs/procedural-materials.md#wrapped-mip-chains).
 */
export type MipmapWrap = "wrap" | "reflect" | "clamp";

export function ktxArguments(
  encoding: TextureEncoding, input: string, output: string, size?: { width: number; height: number },
  { mipmapWrap }: { mipmapWrap?: MipmapWrap } = {},
): string[] {
  const common = ["create", "--generate-mipmap", ...(mipmapWrap ? ["--mipmap-wrap", mipmapWrap] : []),
    ...(size ? ["--width", String(size.width), "--height", String(size.height)] : [])];
  if (encoding === "uastc" || encoding === "uastc-srgb") {
    const srgb = encoding === "uastc-srgb";
    return [...common, "--format", srgb ? "R8G8B8A8_SRGB" : "R8G8B8A8_UNORM", "--assign-tf", srgb ? "srgb" : "linear",
      "--encode", "uastc", "--uastc-quality", "2", "--zstd", "18", input, output];
  }
  const srgb = encoding === "etc1s-srgb";
  return [...common, "--format", srgb ? "R8G8B8A8_SRGB" : "R8G8B8A8_UNORM", "--assign-tf", srgb ? "srgb" : "linear",
    "--encode", "basis-lz", "--clevel", "2", "--qlevel", "160", input, output];
}

function textureSlots(document: Document): Map<Texture, Set<string>> {
  const slots = new Map<Texture, Set<string>>();
  for (const material of document.getRoot().listMaterials()) {
    for (const [slot, texture] of [
      ["baseColorTexture", material.getBaseColorTexture()], ["normalTexture", material.getNormalTexture()],
      ["metallicRoughnessTexture", material.getMetallicRoughnessTexture()], ["occlusionTexture", material.getOcclusionTexture()],
      ["emissiveTexture", material.getEmissiveTexture()],
    ] as const) {
      if (!texture) continue;
      if (!slots.has(texture)) slots.set(texture, new Set());
      slots.get(texture)!.add(slot);
    }
  }
  return slots;
}

/**
 * Strip a document to the shared clips: the skeleton's nodes and every animation, without meshes, skins, materials
 * or textures. Primitives and their morph targets are disposed with their meshes; otherwise their accessors are
 * written without data, which strict glTF readers (the Rust `gltf` crate) reject.
 */
export function stripToClips(document: Document): Document {
  const root = document.getRoot();
  for (const node of root.listNodes()) { node.setMesh(null); node.setSkin(null); }
  for (const mesh of root.listMeshes()) {
    for (const primitive of mesh.listPrimitives()) { for (const target of primitive.listTargets()) target.dispose(); primitive.dispose(); }
    mesh.dispose();
  }
  for (const skin of root.listSkins()) skin.dispose();
  for (const material of root.listMaterials()) material.dispose();
  for (const texture of root.listTextures()) texture.dispose();
  for (const accessor of root.listAccessors()) if (accessor.listParents().every((parent) => parent === root)) accessor.dispose();
  return document;
}

/** #733: one download of a family's clips, `<key>.clips.<family>.glb`, beside the combined clips. */
export type ClipFamilyFile = { family: string; clips: readonly string[] };

/** What keeps `families` from splitting `names` (the document's clips): a clip in no or two families, a missing clip. */
export function clipFamilyProblems(names: readonly string[], families: readonly ClipFamilyFile[]): string[] {
  const problems: string[] = [], owner = new Map<string, string>(), present = new Set(names);
  for (const { family, clips } of families) {
    if (!/^[a-z0-9-]+$/.test(family)) problems.push(`family '${family}' is not a file-name word`);
    if (clips.length === 0) problems.push(`family '${family}' has no clips`);
    for (const clip of clips) {
      if (owner.has(clip)) problems.push(`'${clip}' is in '${owner.get(clip)}' and '${family}'`);
      else owner.set(clip, family);
      if (!present.has(clip)) problems.push(`'${clip}' (${family}) is not a clip of the entry`);
    }
  }
  if (new Set(families.map((file) => file.family)).size !== families.length) problems.push("a family is listed twice");
  for (const name of names) if (!owner.has(name)) problems.push(`'${name}' is in no family`);
  return problems;
}

/** A clip's duration: its latest key. */
export const clipDuration = (animation: Animation) => Math.max(0, ...animation.listSamplers().map((sampler) => sampler.getInput()?.getMax([])[0] ?? 0));

/** Keep only the clips named in `names`, in the document's order; the next prune drops what the others used. */
export function keepClips(document: Document, names: ReadonlySet<string>): Document {
  for (const animation of document.getRoot().listAnimations()) {
    if (names.has(animation.getName())) continue;
    for (const channel of animation.listChannels()) channel.dispose();
    for (const sampler of animation.listSamplers()) sampler.dispose();
    animation.dispose();
  }
  return document;
}

/** #775: the bundle key of `key`'s clip family entries, one per family (the variant), each the skeleton and its clips. */
export const clipFamilyEntryKey = (key: string) => `${key}.clips`;

/**
 * Copy every clip of `sources` onto `target`'s joints by name (#775), in order, with their keys and interpolation, so
 * the bundle's clip family entries play as one document again. Fails on a joint `target` lacks or names twice.
 */
export function addClips(target: Document, sources: readonly Document[]): Document {
  const root = target.getRoot(), buffer = root.listBuffers()[0] ?? target.createBuffer();
  const joints = new Map<string, ReturnType<typeof root.listNodes>[number]>(), twice = new Set<string>();
  for (const node of root.listNodes()) { if (joints.has(node.getName())) twice.add(node.getName()); joints.set(node.getName(), node); }
  for (const source of sources) {
    const accessors = new Map<Accessor, Accessor>(), samplers = new Map<AnimationSampler, AnimationSampler>();
    const copy = (accessor: Accessor) => accessors.get(accessor) ?? accessors.set(accessor, target.createAccessor(accessor.getName())
      .setType(accessor.getType()).setArray(accessor.getArray()!.slice()).setNormalized(accessor.getNormalized()).setBuffer(buffer)).get(accessor)!;
    for (const animation of source.getRoot().listAnimations()) {
      const clip = target.createAnimation(animation.getName());
      for (const channel of animation.listChannels()) {
        const name = channel.getTargetNode()!.getName(), joint = joints.get(name), from = channel.getSampler()!;
        if (!joint || twice.has(name)) throw new Error(`clip '${animation.getName()}' moves '${name}', which the skeleton ${joint ? "names twice" : "lacks"}`);
        let sampler = samplers.get(from);
        if (!sampler) {
          sampler = target.createAnimationSampler().setInterpolation(from.getInterpolation()).setInput(copy(from.getInput()!)).setOutput(copy(from.getOutput()!));
          samplers.set(from, sampler);
        }
        if (!clip.listSamplers().includes(sampler)) clip.addSampler(sampler);
        clip.addChannel(target.createAnimationChannel().setTargetNode(joint).setTargetPath(channel.getTargetPath()!).setSampler(sampler));
      }
    }
  }
  return target;
}

/** How far (per component) a channel's key may sit from its joint's rest value and still count as the rest pose. */
export const CLIP_REST_TOLERANCE = 1e-5;

/**
 * Compact a clips document (#683) without changing what it plays: drop every channel whose joint and path no clip
 * moves off the rest pose (a joint without a channel rests, in three.js's mixer and in mmorpg's native sampler), keep
 * at least one channel per clip so its duration stays, and share identical accessors. Clip names, durations and the
 * remaining keys stay as they are. Returns the channels dropped.
 */
export async function compactClips(document: Document): Promise<number> {
  const root = document.getRoot();
  const key = (channel: AnimationChannel) => `${root.listNodes().indexOf(channel.getTargetNode()!)}.${channel.getTargetPath()}`;
  const moved = new Set<string>();
  for (const animation of root.listAnimations()) {
    for (const channel of animation.listChannels()) {
      const node = channel.getTargetNode(), path = channel.getTargetPath(), output = channel.getSampler()?.getOutput();
      if (!node || !output || moved.has(key(channel))) continue;
      if (path !== "translation" && path !== "rotation" && path !== "scale") { moved.add(key(channel)); continue; }
      const rest = path === "translation" ? node.getTranslation() : path === "rotation" ? node.getRotation() : node.getScale();
      const value: number[] = [];
      for (let index = 0; index < output.getCount(); index += 1) {
        output.getElement(index, value);
        // q and -q are the same rotation.
        const sign = path === "rotation" && value.reduce((sum, component, k) => sum + component * rest[k]!, 0) < 0 ? -1 : 1;
        if (value.some((component, k) => Math.abs(sign * component - rest[k]!) > CLIP_REST_TOLERANCE)) { moved.add(key(channel)); break; }
      }
    }
  }
  let dropped = 0;
  for (const animation of root.listAnimations()) {
    const channels = animation.listChannels();
    const kept = channels.filter((channel) => moved.has(key(channel)));
    for (const channel of channels) {
      if (kept.includes(channel) || (kept.length === 0 && channel === channels[0])) continue;
      const sampler = channel.getSampler();
      channel.dispose();
      if (sampler && sampler.listParents().every((parent) => parent === root || parent === animation)) sampler.dispose();
      dropped += 1;
    }
  }
  await document.transform(prune({ keepLeaves: true }), dedup({ propertyTypes: [PropertyType.ACCESSOR] }));
  return dropped;
}

/**
 * With `clipFamilies` (#733), the `--clips` entry's clips are also split into one `<key>.clips.<family>.glb` per family,
 * the same joints and the same compaction as the combined file, so a consumer fetches a family when it first plays one
 * of its clips. Every clip must be in exactly one family. A family file over `clipFamilyLimitBytes` fails the pack.
 */
export async function packDownloads({ bundleDir, outDir, name, clips, clipFamilies, clipFamilyLimitBytes, log = () => {} }: {
  bundleDir: string; outDir: string; name: string; clips?: string; clipFamilies?: readonly ClipFamilyFile[]; clipFamilyLimitBytes?: number;
  log?: (line: string) => void;
}) {
  const ktx = process.env.ASSET_TOOLING_KTX ?? "ktx";
  await MeshoptEncoder.ready;
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });
  const manifest = JSON.parse(await readFile(path.join(bundleDir, "manifest.json"), "utf8")) as GltfResourcesBundleManifest;
  // This release invocation owns a fixed manifest. Validate and index it once; each scene read still checks file pins.
  const readSnapshot = createAssetBundleReadSnapshot(manifest);
  await mkdir(outDir, { recursive: true });
  const scratch = await mkdtemp(path.join(os.tmpdir(), "pack-downloads-"));
  const encoded = new Map<string, string>(); // `${png sha256}:${encoding}` -> ktx2 file name
  const encodings: Record<string, TextureEncoding> = {};
  const written = async (file: string, bytes: Uint8Array | Buffer) => { await writeFile(path.join(outDir, file), bytes); return file; };
  const size = async (file: string) => (await stat(path.join(outDir, file))).size;
  const entries: Json[] = [];
  let clipsFile: string | undefined;
  const families: Json[] = [];
  const read = async (key: string, variant: string) => {
    const { gltf, resources } = await readAssetBundleGltf(bundleDir, readSnapshot, key, variant);
    return io.readJSON({ json: JSON.parse(gltf.toString("utf8")), resources: Object.fromEntries([...resources].map(([uri, bytes]) => [uri, new Uint8Array(bytes)])) });
  };
  // #775: clips the bundle carries as one entry per family, beside the `--clips` entry.
  const familyEntries = clips ? manifest.assets.filter((asset) => asset.key === clipFamilyEntryKey(clips.split("/")[0]!)) : [];
  try {
    for (const asset of manifest.assets) {
      if (familyEntries.includes(asset)) continue;
      const id = `${asset.key}/${asset.variant}`;
      const document = await read(asset.key, asset.variant);
      const root = document.getRoot();
      if (clips === id && (familyEntries.length > 0 || root.listAnimations().length > 0)) {
        // The shared clips: the skeleton's nodes and every animation, without meshes, skins or materials.
        const clipDocument = addClips(stripToClips(await read(asset.key, asset.variant)),
          await Promise.all(familyEntries.map((entry) => read(entry.key, entry.variant))));
        const clipCount = clipDocument.getRoot().listAnimations().length;
        if (clipFamilies) {
          const problems = clipFamilyProblems(clipDocument.getRoot().listAnimations().map((animation) => animation.getName()), clipFamilies);
          if (problems.length) throw new Error(`the clip families do not split ${id}'s clips: ${problems.join("; ")}`);
          const over: string[] = [];
          for (const { family, clips: names } of clipFamilies) {
            const familyDocument = keepClips(cloneDocument(clipDocument), new Set(names)).setLogger(new Logger(Logger.Verbosity.WARN));
            const durations = new Map(familyDocument.getRoot().listAnimations().map((animation) => [animation.getName(), clipDuration(animation)]));
            await compactClips(familyDocument);
            await familyDocument.transform(meshopt({ encoder: MeshoptEncoder, level: "high" }));
            const file = await written(`${asset.key}.clips.${family}.glb`, await io.writeBinary(familyDocument));
            const bytes = await size(file);
            families.push({ family, file, bytes, clips: names.map((clip) => ({ name: clip, durationSeconds: Math.round(durations.get(clip)! * 1e4) / 1e4 })) });
            if (clipFamilyLimitBytes !== undefined && bytes > clipFamilyLimitBytes) over.push(`${file} ${(bytes / 1e6).toFixed(2)} MB`);
            log(`clip family ${file} (${names.length} clips, ${(bytes / 1e6).toFixed(2)} MB)`);
          }
          if (over.length) throw new Error(`clip family files over the ${(clipFamilyLimitBytes! / 1e6).toFixed(2)} MB limit: ${over.join(", ")}; split the family`);
        }
        const dropped = await compactClips(clipDocument);
        // `high` adds meshopt's filters (#683): 16-bit quaternions and 12-bit-mantissa translations and scales.
        await clipDocument.transform(meshopt({ encoder: MeshoptEncoder, level: "high" }));
        clipsFile = await written(`${asset.key}.clips.glb`, await io.writeBinary(clipDocument));
        log(`clips ${clipsFile} (${clipCount} clips, ${dropped} rest-pose channels dropped)`);
      }
      if (clips) {
        for (const animation of root.listAnimations()) {
          for (const channel of animation.listChannels()) channel.dispose();
          for (const sampler of animation.listSamplers()) { sampler.getInput()?.dispose(); sampler.getOutput()?.dispose(); sampler.dispose(); }
          animation.dispose();
        }
        // Empty named leaves include equipment grip frames used by real consumers.
        await document.transform(prune({ keepLeaves: true }));
      }
      // Textures: shared KTX2 files, encoded once per source image and encoding.
      const textureFiles: string[] = [];
      const slots = textureSlots(document);
      if (root.listTextures().length > 0) document.createExtension(KHRTextureBasisu).setRequired(true);
      for (const texture of root.listTextures()) {
        const png = texture.getImage()!;
        const encoding = textureEncoding(slots.get(texture) ?? new Set());
        const cacheKey = `${sha256Bytes(png)}:${encoding}`;
        let file = encoded.get(cacheKey);
        if (!file && texture.getMimeType() === "image/ktx2") {
          // A bundle that already ships KTX2 (the Ranger since #517, encoded with these same settings) passes through.
          file = await written(`tex-${sha256Bytes(png).slice(0, 16)}.ktx2`, png);
          encoded.set(cacheKey, file);
          encodings[file] = encoding;
        }
        if (!file) {
          const input = path.join(scratch, `${encoded.size}.png`), output = path.join(scratch, `${encoded.size}.ktx2`);
          await writeFile(input, png);
          // Non-power-of-two images (for example a 1008 x 981 flower sheet) are resampled to the nearest power of two:
          // they otherwise decode black on WebGL's block-compressed path.
          const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
          const [width, height] = [view.getUint32(16), view.getUint32(20)];
          const target = { width: powerOfTwo(width), height: powerOfTwo(height) };
          const resize = target.width !== width || target.height !== height ? target : undefined;
          const run = Bun.spawnSync([ktx, ...ktxArguments(encoding, input, output, resize)], { stdout: "pipe", stderr: "pipe" });
          if (run.exitCode !== 0) throw new Error(`ktx create failed for ${id} texture '${texture.getName()}': ${run.stderr.toString()}`);
          const bytes = await readFile(output);
          file = await written(`tex-${sha256Bytes(bytes).slice(0, 16)}.ktx2`, bytes);
          encoded.set(cacheKey, file);
          encodings[file] = encoding;
        }
        texture.setImage(await readFile(path.join(outDir, file))).setMimeType("image/ktx2").setURI(file);
        textureFiles.push(file);
      }
      await document.transform(meshopt({ encoder: MeshoptEncoder, level: "medium" }));
      const base = `${asset.key}.${asset.variant}`;
      for (const buffer of root.listBuffers()) buffer.setURI(`${base}.bin`);
      const { json, resources: out } = await io.writeJSON(document);
      const files = [await written(`${base}.gltf`, Buffer.from(JSON.stringify(json)))];
      for (const [uri, bytes] of Object.entries(out)) if (uri.endsWith(".bin")) files.push(await written(uri, bytes));
      for (const attachment of asset.attachments ?? []) {
        files.push(await written(`${base}.${attachment.name}.json`, await readFile(path.join(bundleDir, attachment.path))));
      }
      const unique = [...new Set(textureFiles)].sort();
      const bytes = (await Promise.all([...files, ...unique].map(size))).reduce((sum, value) => sum + value, 0);
      // #124: what the entry costs at runtime, separately from its download bytes. GPU memory is estimated from the
      // KTX2 headers: Basis transcodes to a 1-byte-per-texel block format (BC7/ETC2/ASTC 4x4), and an RGBA8 fallback
      // would take 4 bytes per texel; a full mip chain adds a third.
      const gpu = { compressedBytes: 0, rgba8FallbackBytes: 0 };
      for (const file of unique) {
        const { width, height } = ktx2Size(await readFile(path.join(outDir, file)));
        gpu.compressedBytes += Math.round(width * height * 4 / 3);
        gpu.rgba8FallbackBytes += Math.round(width * height * 4 * 4 / 3);
      }
      const drawCalls = root.listNodes().reduce((sum, node) => sum + (node.getMesh()?.listPrimitives().length ?? 0), 0);
      entries.push({ key: asset.key, variant: asset.variant, files, textures: unique, bytes,
        runtime: { textureMemoryEstimate: gpu, materials: root.listMaterials().length, drawCalls, triangles: triangleCount(document) },
        ...(clips && asset.key === clips.split("/")[0] && clipsFile ? { clips: clipsFile } : {}) });
      log(`${id}: ${(bytes / 1e6).toFixed(2)} MB (${files.length} files, ${unique.length} textures)`);
    }
    const index = {
      schema: DOWNLOAD_INDEX_SCHEMA, release: name,
      decoders: { mesh: "EXT_meshopt_compression (three.js: GLTFLoader.setMeshoptDecoder(MeshoptDecoder))", textures: "KHR_texture_basisu (three.js: GLTFLoader.setKTX2Loader(new KTX2Loader().setTranscoderPath(...).detectSupport(renderer)))" },
      ...(clipsFile ? { clips: { file: clipsFile, bytes: await size(clipsFile), binding: "play on any entry of the same key by joint name", ...(families.length ? { families } : {}) } } : {}),
      textureEncodings: Object.fromEntries(Object.entries(encodings).sort()),
      entries,
    };
    const indexFile = await written(`${name}.index.json`, Buffer.from(`${canonicalJson(index)}\n`));
    return { index, indexFile };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2), option = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const bundleDir = option("--bundle"), outDir = option("--out"), name = option("--name");
  if (!bundleDir || !outDir || !name) {
    console.error("Usage: bun scripts/pack-downloads.ts --bundle <dir> --out <dir> --name <release name> [--clips <key>/<variant>]");
    process.exit(2);
  }
  const clips = option("--clips");
  const { index, indexFile } = await packDownloads({ bundleDir: path.resolve(bundleDir), outDir: path.resolve(outDir), name, ...(clips ? { clips } : {}), log: (line) => console.error(`[downloads] ${line}`) });
  console.log(JSON.stringify({ index: indexFile, entries: index.entries.length }, null, 2));
}
