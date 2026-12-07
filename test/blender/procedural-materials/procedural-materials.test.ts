// The procedural-materials kit (#866, docs/procedural-materials-kit.md) built end to end: a verified gltf-resources-v1
// bundle of thirteen opaque swatches at 2048 and 1024 px, KTX2 maps whose wrapped mip chains tile, a descriptor whose
// canonical map hashes are pinned, the cost budget, and a byte-identical rebuild. It needs KTX-Software's `ktx`, not
// Blender; like the other kit suites it runs in its own CI job (BLENDER_TESTS=1), so ordinary `bun test` skips it.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { verifyAssetBundleTar } from "../../../src/asset-bundle-pack.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, readAssetBundleAttachment, verifyAssetBundle } from "../../../src/asset-bundle.js";
import { rollRgba8 } from "../../../src/surface-texture-mipmaps.js";
import { ktx2Size, ktxArguments, type MipmapWrap, type TextureEncoding } from "../../../scripts/pack-downloads.ts";
import { encodePng } from "../../../scripts/build-procedural-material.ts";
import { KIT_BUDGETS, kitBudgetViolations, kitCost } from "../../../scripts/report-kit-costs.ts";
import {
  KIT_MAPS, KIT_PRESETS, KIT_VARIANTS, PROCEDURAL_MATERIALS_DESCRIPTOR_ATTACHMENT, PROCEDURAL_MATERIALS_DESCRIPTOR_FILE,
  PROCEDURAL_MATERIALS_RELEASE, buildProceduralMaterials, kitKey, kitMaps, kitPreset, type KitMap,
} from "../../../scripts/build-procedural-materials.ts";
import { generateMaterial } from "../../../src/procedural-materials.ts";
import { checkMaterialDeclaration } from "../../../src/material-sampling.ts";

const ktx = process.env.ASSET_TOOLING_KTX ?? "ktx";
const skip = process.env.BLENDER_TESTS !== "1" ? "runs in its own CI suite (BLENDER_TESTS=1)"
  : !Bun.which(ktx) ? "requires KTX-Software's ktx CLI (ASSET_TOOLING_KTX or ktx on PATH)" : false;

/** First 16 hex digits of each 2048 px map's canonical RGBA8 SHA-256 (the 1024 px pins are in test/procedural-materials-kit.test.ts). */
const PINNED_2048: Record<(typeof KIT_PRESETS)[number], { baseColor: string; orm: string; normal: string }> = {
  "stone.rock": { baseColor: "67d4af946fe5d53e", orm: "5b2ea47d57e646fd", normal: "1febb7d951c0b6c3" },
  "stone.cobble": { baseColor: "72faa74ab92e7d31", orm: "27b9f0227292ed8b", normal: "681e19c4c1f3ff80" },
  "wood.bark.oak": { baseColor: "7f0b11991a700dc7", orm: "5605377271719567", normal: "9f53924e05723ec0" },
  "wood.planks.oak": { baseColor: "c34559950f37b93b", orm: "c590a2754b5d23ab", normal: "f0f936f91892e650" },
  "cloth.linen": { baseColor: "3f4b65c05afb17e9", orm: "bdd4a1bf8a707f93", normal: "120d2c848782fe4d" },
  "cloth.wool": { baseColor: "edd48a473bbfb2f2", orm: "c6f0f40a389763e3", normal: "8fe60c9b09d30bd9" },
  "ground.grass": { baseColor: "bc2e4a9c60c94cbb", orm: "5b4bab872dbcce48", normal: "b9f0740d43235b26" },
  "ground.dirt": { baseColor: "9b5f6f506816f4bf", orm: "7165e27a5101d3fa", normal: "209fec0ea73e5143" },
  "ground.mud": { baseColor: "7f424efbcf3efcc7", orm: "67dd4e8fc531095e", normal: "4d8625d943ed97b7" },
  "ground.moss": { baseColor: "74dbc98c39a45fcb", orm: "9dd112532f74e30d", normal: "3383ae967c4e1417" },
  "ground.sand": { baseColor: "56be12e7a9adb0c9", orm: "152c7e688b410593", normal: "6d69f1464dbe7760" },
  "ground.sand.rippled": { baseColor: "279425536b3191b9", orm: "06d6405e44a97bec", normal: "ca4d4e85b8f70780" },
  "ground.snow": { baseColor: "14318839457b6b2b", orm: "dca8b218bf3fd2ab", normal: "64863bfeb8d54c35" },
};

function runKtx(args: string[]) {
  const result = Bun.spawnSync([ktx, ...args], { stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(`ktx ${args[0]} failed: ${result.stderr.toString().trim()}`);
}

/** Every mip level of a square KTX2 file as RGBA8, a Basis payload transcoded. */
async function levels(scratch: string, file: string): Promise<{ width: number; pixels: Uint8Array }[]> {
  const out = [], bytes = new Uint8Array(await readFile(file));
  const basis = new DataView(bytes.buffer, bytes.byteOffset).getUint32(12, true) === 0; // vkFormat UNDEFINED: Basis
  for (let level = 0, width = ktx2Size(bytes).width; ; level += 1, width = Math.max(1, width >> 1)) {
    const raw = path.join(scratch, `level-${level}.raw`);
    runKtx(["extract", "--level", String(level), ...(basis ? ["--transcode", "rgba8"] : []), "--raw", file, raw]);
    const pixels = new Uint8Array(await readFile(raw));
    assert.equal(pixels.length, width * width * 4, `${file} level ${level}`);
    out.push({ width, pixels });
    if (width === 1) return out;
  }
}

type CanonicalMap = { size: number; rgba: Uint8Array };
/** `raw` is RGBA8 without a codec, mip-filtered the same way: the chain a Basis encoder is handed. */
type ChainEncoding = TextureEncoding | "raw";

/**
 * One canonical map, rolled by half a tile if `rolled`, written as the kit writes it (`alpha` keeps the base colour's
 * height alpha, #951) and made into a KTX2 file with a generated mip chain.
 */
async function encodeMap(scratch: string, name: string, map: CanonicalMap, encoding: ChainEncoding, { srgb, alpha, mipmapWrap = "wrap", rolled = false }: { srgb: boolean; alpha: boolean; mipmapWrap?: MipmapWrap; rolled?: boolean }) {
  const png = path.join(scratch, `${name}.png`), ktx2 = path.join(scratch, `${name}.ktx2`);
  const pixels = rolled ? rollRgba8({ width: map.size, height: map.size, pixels: map.rgba }, map.size / 2, map.size / 2).pixels : map.rgba;
  await writeFile(png, encodePng(map.size, pixels, srgb, alpha));
  runKtx(encoding === "raw"
    ? ["create", "--generate-mipmap", "--mipmap-wrap", mipmapWrap, "--format", srgb ? "R8G8B8A8_SRGB" : "R8G8B8A8_UNORM", "--assign-tf", srgb ? "srgb" : "linear", png, ktx2]
    : ktxArguments(encoding, png, ktx2, undefined, { mipmapWrap }));
  return ktx2;
}

/**
 * The largest byte error per level of 16 px and up of a KTX2 map's chain against the chain of the same canonical map
 * rolled by half a tile (encoded the same way), rolled back. Wrapped mip filtering of a periodic map gives exactly the
 * rolled chain, and a block-local encoding (UASTC, or none) keeps it exact; clamped filtering breaks the texels next to
 * the tile's edges and centre lines. ETC1S shares one codebook across the image, so two ETC1S encodes of the same chain
 * differ a little everywhere, more where the content has more contrast: its maps are checked on the codec-free chain.
 */
async function rolledChainErrors(scratch: string, file: string, map: CanonicalMap, encoding: ChainEncoding, options: { srgb: boolean; alpha: boolean; mipmapWrap?: MipmapWrap }) {
  const rolled = await encodeMap(scratch, "rolled", map, encoding, { ...options, rolled: true });
  const a = await levels(scratch, file), b = await levels(scratch, rolled);
  // Levels of 16 px and up: whole 4x4 blocks on both sides of every seam.
  return a.map((level, index) => ({ level, index })).filter(({ level }) => level.width >= 16).map(({ level, index }) => {
    const w = level.width, back = rollRgba8({ width: w, height: w, pixels: b[index]!.pixels }, -w / 2, -w / 2).pixels;
    let max = 0;
    for (let k = 0; k < back.length; k += 1) max = Math.max(max, Math.abs(level.pixels[k]! - back[k]!));
    return { width: w, max };
  });
}

test("the kit builds a verified, tiling, pinned and reproducible bundle within its budget", { skip, timeout: 2_700_000 }, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "procedural-materials-"));
  const rebuildDir = await mkdtemp(path.join(os.tmpdir(), "procedural-materials-rebuild-"));
  const scratch = await mkdtemp(path.join(os.tmpdir(), "procedural-materials-mips-"));
  try {
    const built = await buildProceduralMaterials({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: GLTF_RESOURCES_BUNDLE_PROFILE });
    assert.deepEqual(manifest.assets.map((entry) => `${entry.key}#${entry.variant}`).sort(),
      KIT_PRESETS.flatMap((id) => KIT_VARIANTS.map(({ variant }) => `${kitKey(id)}#${variant}`)).sort());
    // render-engine's kit showcase loads each entry's `default.gltf`, with external buffers.
    for (const entry of manifest.assets) assert.match(entry.path, new RegExp(`^scenes/${kitKey("").replace(".", "\\.")}[a-z.]+/(default|2048-normal|1024)\\.gltf$`));

    // The descriptor ships as an attachment and next to the tar, and pins every shipped map.
    const attached = JSON.parse((await readAssetBundleAttachment(built.bundleDir, manifest, kitKey(KIT_PRESETS[0]), "default", PROCEDURAL_MATERIALS_DESCRIPTOR_ATTACHMENT)).toString("utf8"));
    assert.deepEqual(attached, JSON.parse(await readFile(path.join(outDir, PROCEDURAL_MATERIALS_DESCRIPTOR_FILE), "utf8")));
    assert.deepEqual(attached.materials.map((m: any) => m.material), [...KIT_PRESETS]);
    assert.equal(attached.encoding.mipmapWrap, "wrap");
    for (const m of attached.materials) {
      const pin = PINNED_2048[m.material as (typeof KIT_PRESETS)[number]];
      const large = m.variants.default.canonicalRgba8Sha256, full = m.variants["2048-normal"].canonicalRgba8Sha256, small = m.variants["1024"].canonicalRgba8Sha256;
      assert.deepEqual({ baseColor: large.baseColor.slice(0, 16), orm: large.orm.slice(0, 16), normal: full.normal.slice(0, 16) }, pin, m.material);
      assert.equal(large.normal, small.normal, `${m.material}: default ships the 1024 normal`);
      assert.deepEqual([full.baseColor, full.orm], [large.baseColor, large.orm], `${m.material}: 2048-normal differs from default only in its normal`);
      assert.match(m.presetSha256, /^[0-9a-f]{64}$/);
      // #951: the declared class and sampling, the generated normals' mean slope and τ.
      assert.deepEqual(checkMaterialDeclaration(m), { pass: true, problems: [] }, m.material);
      assert.deepEqual(Object.keys(m.normalMeanSlope), ["1024", "2048"]);
      assert.ok(m.selfSimilarityTau > 0 && m.selfSimilarityTau <= 1, `${m.material}: τ ${m.selfSimilarityTau}`);
    }

    // Every texture is KTX2 at the variant's size (normals at most 1024), REPEAT-sampled, in one opaque material per preset.
    for (const entry of manifest.assets) {
      const gltf = JSON.parse(await readFile(path.join(built.bundleDir, entry.path), "utf8"));
      assert.deepEqual(gltf.extensionsRequired, ["KHR_texture_basisu"]);
      assert.equal(gltf.materials.length, 1);
      const [material] = gltf.materials;
      assert.equal(material.name, entry.key.slice(kitKey("").length));
      assert.ok(!material.alphaMode || material.alphaMode === "OPAQUE", `${entry.key} is opaque`);
      assert.deepEqual(gltf.samplers, [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }]);
      assert.deepEqual(Object.keys(gltf.meshes[0].primitives[0].attributes).sort(), ["COLOR_0", "NORMAL", "POSITION", "TANGENT", "TEXCOORD_0"]);
      const { size, normalSize } = KIT_VARIANTS.find(({ variant }) => variant === entry.variant)!;
      const image = (slot: any) => path.join(path.dirname(path.join(built.bundleDir, entry.path)), gltf.images[gltf.textures[slot.index].extensions.KHR_texture_basisu.source].uri);
      const expected: [any, number][] = [[material.pbrMetallicRoughness.baseColorTexture, size], [material.pbrMetallicRoughness.metallicRoughnessTexture, size], [material.normalTexture, normalSize]];
      for (const [slot, edge] of expected) assert.deepEqual(ktx2Size(new Uint8Array(await readFile(image(slot)))), { width: edge, height: edge }, `${entry.key}#${entry.variant}`);
    }

    const cost = await kitCost(built.bundleDir);
    assert.deepEqual(cost.materials, [...KIT_PRESETS].sort());
    assert.equal(cost.textures, KIT_PRESETS.length * 6, "per preset: colour and ORM at 2048 and 1024, normals at 1024 and 2048");
    assert.deepEqual(kitBudgetViolations(cost, KIT_BUDGETS[PROCEDURAL_MATERIALS_RELEASE]!), []);

    // The shipped 1024 px maps' mip chains tile, which covers every map the `default` variant shares with them.
    for (const id of KIT_PRESETS) {
      const entry = manifest.assets.find((asset) => asset.key === kitKey(id) && asset.variant === "1024")!;
      const gltf = JSON.parse(await readFile(path.join(built.bundleDir, entry.path), "utf8"));
      const [material] = gltf.materials;
      const file = (slot: any) => path.join(path.dirname(path.join(built.bundleDir, entry.path)), gltf.images[gltf.textures[slot.index].extensions.KHR_texture_basisu.source].uri);
      const maps = kitMaps(generateMaterial(await kitPreset(id, 1024)));
      const slots: Record<KitMap, any> = { baseColor: material.pbrMetallicRoughness.baseColorTexture, normal: material.normalTexture, orm: material.pbrMetallicRoughness.metallicRoughnessTexture };
      for (const map of Object.keys(KIT_MAPS) as KitMap[]) {
        const shipped = file(slots[map]), encoding = KIT_MAPS[map], options = { srgb: map === "baseColor", alpha: map === "baseColor" };
        if (encoding === "uastc") {
          for (const level of await rolledChainErrors(scratch, shipped, maps[map], encoding, options)) assert.equal(level.max, 0, `${id} ${map} ${level.width} px`);
          continue;
        }
        // ETC1S: the shipped file is the wrapped encode of its canonical map, and that map's codec-free wrapped chain tiles exactly.
        const fresh = await encodeMap(scratch, "fresh", maps[map], encoding, options);
        assert.ok(Buffer.from(await readFile(shipped)).equals(await readFile(fresh)), `${id} ${map}: the shipped file is the wrapped ${encoding} encode of its canonical map`);
        const chain = await encodeMap(scratch, "chain", maps[map], "raw", options);
        for (const level of await rolledChainErrors(scratch, chain, maps[map], "raw", options)) assert.equal(level.max, 0, `${id} ${map} ${level.width} px chain`);
      }
    }
    // The uncapped 2048 px normal of `2048-normal` tiles too (checked on one material: a 2048 px UASTC encode is slow).
    {
      const entry = manifest.assets.find((asset) => asset.key === kitKey("stone.cobble") && asset.variant === "2048-normal")!;
      const gltf = JSON.parse(await readFile(path.join(built.bundleDir, entry.path), "utf8"));
      const uri = gltf.images[gltf.textures[gltf.materials[0].normalTexture.index].extensions.KHR_texture_basisu.source].uri;
      const normal = kitMaps(generateMaterial(await kitPreset("stone.cobble", 2048))).normal;
      for (const level of await rolledChainErrors(scratch, path.join(path.dirname(path.join(built.bundleDir, entry.path)), uri), normal, "uastc", { srgb: false, alpha: false })) {
        assert.equal(level.max, 0, `stone.cobble 2048 normal ${level.width} px`);
      }
    }
    // The checks can fail: clamped chains of the same normal, and of a base colour without a codec, do not tile.
    const rockMaps = kitMaps(generateMaterial(await kitPreset("stone.rock", 1024)));
    for (const [map, encoding, options] of [["normal", "uastc", { srgb: false, alpha: false }], ["baseColor", "raw", { srgb: true, alpha: true }]] as const) {
      const clamped = await encodeMap(scratch, "clamped", rockMaps[map], encoding, { ...options, mipmapWrap: "clamp" });
      assert.ok((await rolledChainErrors(scratch, clamped, rockMaps[map], encoding, { ...options, mipmapWrap: "clamp" })).some((level) => level.max > 0), `clamped ${map} mips break tiling`);
    }

    const rebuilt = await buildProceduralMaterials({ outDir: rebuildDir });
    assert.equal(rebuilt.tarSha256, built.tarSha256, "two builds give identical tars");
  } finally {
    for (const dir of [outDir, rebuildDir, scratch]) await rm(dir, { recursive: true, force: true });
  }
});
