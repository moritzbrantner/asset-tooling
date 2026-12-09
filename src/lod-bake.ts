// Full detail baked onto coarser levels of detail (#1024, docs/levels-of-detail.md#baked-levels). Each chosen level of a
// piece runs adapters/blender/lod_bake.py once: unique UVs, and Cycles bakes of LOD0's object-space normal, base colour
// and ORM onto them. Every baked level of a kit then moves onto one set of atlas pages, so all of them draw with one
// material, marked as reading its normal map in object space.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { crc32, deflateSync, inflateSync } from "node:zlib";
import type { Document, Material, Primitive, Texture } from "@gltf-transform/core";
import { NodeIO } from "@gltf-transform/core";
import { resolveAssetObject, storeAssetObject } from "./asset-store.js";
import { blenderScriptSpec, type BlenderSpecInput } from "./blender-recipe-run.js";
import { readBlenderRecipeSource } from "./blender-recipe-source.js";
import { sha256Bytes } from "./hash.js";
import { buildKitPart, type KitPart } from "./kit-bundle.js";
import type { AssetRef } from "./operations.js";

export const LOD_BAKE_RECIPE = "lod-bake-v1";
/** Cycles samples per texel, and the texels between islands at a level's own size. */
export const LOD_BAKE_SAMPLES = 4;
export const LOD_BAKE_MARGIN = 2;
/** The largest page: the KTX2 pass's cap for UASTC normal maps (KTX2_MAX_EDGE), so no page is ever halved. */
export const LOD_BAKE_PAGE_EDGE = 1024;
/** The page edge for cells of `sizes`: the smallest power of two that holds them all, up to LOD_BAKE_PAGE_EDGE. */
export function lodBakePageEdge(sizes: readonly number[]) {
  const area = sizes.reduce((sum, size) => sum + size * size, 0);
  let edge = Math.max(1, ...sizes);
  while (edge < LOD_BAKE_PAGE_EDGE && edge * edge < area) edge *= 2;
  return edge;
}
/** The glTF material extra a baked level's material carries: its normalTexture is in object space. */
export const LOD_BAKE_EXTRAS = { normalMapSpace: "object" } as const;
/** The bundle variant of a baked level: `lod2.baked`, `slate.lod2.baked`. */
export const lodBakedVariant = (variant: string) => `${variant}.baked`;
/** The descriptor's rule for the baked levels, stated once beside `lodPolicy`. */
export const LOD_BAKE_RULE =
  "A level listed in an asset's lodBake.levels also ships baked: variant `<level variant>.baked`, the same mesh with unique UVs and one material (double-sided where the level's own material is, so an open shell seen from behind still draws) whose maps hold LOD0's base colour, " +
  "object-space normal and occlusion/roughness/metallic (R/G/B), baked from the piece's most detailed source: the sculpt LOD0 is baked from, where the recipe keeps one, else LOD0 (adapters/blender/lod_bake.py). Its normalTexture is in object space: RGB = the mesh's local normal x 0.5 + 0.5, " +
  "linear, in the glTF's +Y-up frame (the material's extras.normalMapSpace is \"object\"; render-engine NormalMapSpace::Object, three-lighting normalMapSpace: 'object'); it needs no tangents. " +
  "A consumer that reads such maps draws the baked variant wherever the chain draws the level; one that does not keeps the level's own variant. Same frame, triangles within the weld and switches.";

/** The bake's settings, as every route receives them. */
export type LodBakeSettings = { size: number; samples: number; margin: number };
/**
 * Where a level is baked from: `high`, a GLB (LOD0, or any detailed source), through lod_bake.py's own route; or a kit
 * `recipe` that rebuilds its denser source (its sculpt) and calls lod_bake.py's `bake_level` on the declared input
 * `level`. A recipe source names its script (a key of `files`), its other declared `inputs` and the `arguments` it takes
 * for the settings; lod_bake.py arrives as the input `lodbake`.
 */
export type LodBakeSource =
  | { high: AssetRef; recipe?: undefined }
  | { high?: undefined; recipe: { script: string; files: Readonly<Record<string, Uint8Array>>; inputs: Readonly<Record<string, BlenderSpecInput>>; arguments: (settings: LodBakeSettings) => Record<string, unknown> } };
/** One level to bake: `low` (the level) from its source, at `size` texels. */
export type LodBakeJob = { key: string; level: string; variant: string; size: number; low: AssetRef; /** GLB route: bake the source's ambient occlusion into the ORM map's R too. */ occlusion?: boolean } & LodBakeSource;
export type LodBakeCell = { page: number; x: number; y: number; edge: number };
/** A baked level, its UVs on its cell; the caller stores its `document` once it is finished (`storeLodBaked`). */
export type LodBaked = LodBakeJob & { document: Document; observations: KitPart["observations"]; bakedVariant: string; cell: LodBakeCell };

/**
 * Bake every job and pack the results onto square pages (`lodBakePageEdge`), one material each: `material`, or
 * `material-<n>` from the second page. Returns each baked level (pre-KTX2, its UVs on its cell) and the pages.
 */
export async function bakeLodLevels(root: string, { jobs, material, workspace, log = () => {} }: {
  jobs: readonly LodBakeJob[]; material: string; workspace: string; log?: (line: string) => void;
}) {
  const script = await readBlenderRecipeSource("lod_bake.py");
  const baked: (LodBakeJob & KitPart)[] = [];
  for (const job of jobs) {
    const settings: LodBakeSettings = { size: job.size, samples: LOD_BAKE_SAMPLES, margin: LOD_BAKE_MARGIN };
    const low = new Uint8Array(await resolveAssetObject(root, job.low));
    const assetId = `${job.key}.${lodBakedVariant(job.variant)}`, output = `${lodBakedVariant(job.variant)}.glb`;
    let files: Record<string, Uint8Array>, spec: ReturnType<typeof blenderScriptSpec>;
    if (job.recipe) {
      log(`bake ${job.key} ${job.variant} from its sculpt (${job.recipe.script} through lod_bake.py, ${job.size} px)`);
      const recipe = job.recipe.files[job.recipe.script]!;
      files = { ...job.recipe.files, "lod_bake.py": script.bytes, "level.glb": low };
      spec = blenderScriptSpec({
        assetId, blenderVersion: script.blenderVersion, output, arguments: job.recipe.arguments(settings),
        inputs: {
          script: { path: job.recipe.script, sha256: sha256Bytes(recipe) }, ...job.recipe.inputs,
          lodbake: { path: "lod_bake.py", sha256: script.sha256 }, level: { path: "level.glb", sha256: sha256Bytes(low) },
        },
      });
    } else {
      log(`bake ${job.key} ${job.variant} from LOD0 (lod_bake.py, ${job.size} px)`);
      const high = new Uint8Array(await resolveAssetObject(root, job.high));
      files = { "lod_bake.py": script.bytes, "high.glb": high, "low.glb": low };
      spec = blenderScriptSpec({
        assetId, blenderVersion: script.blenderVersion, output, arguments: { schemaVersion: 1, ...settings, occlusion: job.occlusion ?? false },
        inputs: { script: { path: "lod_bake.py", sha256: script.sha256 }, high: { path: "high.glb", sha256: sha256Bytes(high) }, low: { path: "low.glb", sha256: sha256Bytes(low) } },
      });
    }
    baked.push({ ...job, ...await buildKitPart(root, {
      workspace: path.join(workspace, assetId), files, spec,
      // The bake writes no tangents: an object-space map needs none, and the validator notes it as a generated tangent space.
      allowedValidatorWarnings: ["MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"],
    }) });
  }

  const pageEdge = lodBakePageEdge(baked.map((job) => job.size));
  const cells = packCells(baked.map((job) => job.size), pageEdge);
  const pageCount = Math.max(0, ...cells.map((cell) => cell.page + 1));
  const pageName = (page: number) => page ? `${material}-${page + 1}` : material;
  const blankPage = () => new Uint8Array(pageEdge * pageEdge * 4);
  const pages = Array.from({ length: pageCount }, () => ({ colour: blankPage(), normal: blankPage(), orm: blankPage(), used: 0, doubleSided: undefined as boolean | undefined }));
  for (const [index, job] of baked.entries()) {
    // A baked level draws from both sides where the level it replaces does: an open shell (a crag face module) seen
    // from behind would otherwise vanish (render-engine#348's review).
    const sided = (await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, job.low)))).getRoot().listMaterials().map((m) => m.getDoubleSided());
    const doubleSided = sided.some(Boolean), page = pages[cells[index]!.page]!;
    if (sided.some((each) => each !== doubleSided)) throw new Error(`${job.key} ${job.variant}: a level to bake mixes single- and double-sided materials`);
    if (page.doubleSided !== undefined && page.doubleSided !== doubleSided) throw new Error(`${material}: levels on one page must all be single- or all double-sided`);
    page.doubleSided = doubleSided;
  }
  baked.forEach((job, index) => {
    const cell = cells[index]!, page = pages[cell.page]!, source = job.document.getRoot().listMaterials()[0]!;
    for (const [kind, texture] of [["colour", source.getBaseColorTexture()], ["normal", source.getNormalTexture()], ["orm", source.getMetallicRoughnessTexture()]] as const) {
      if (!texture) throw new Error(`${job.key} ${job.variant}: the bake wrote no ${kind} map`);
      const image = decodePng(texture.getImage()!);
      if (image.width !== cell.edge || image.height !== cell.edge) throw new Error(`${job.key} ${job.variant}: the ${kind} map is ${image.width} x ${image.height}, not ${cell.edge}`);
      blit(page[kind], pageEdge, image.pixels, cell);
    }
    page.used += cell.edge * cell.edge;
  });
  const pageImages = pages.map((page) => ({ colour: encodePng(pageEdge, page.colour), normal: encodePng(pageEdge, page.normal), orm: encodePng(pageEdge, page.orm) }));

  const levels: LodBaked[] = [];
  for (const [index, job] of baked.entries()) {
    const cell = cells[index]!, document = job.document, images = pageImages[cell.page]!;
    const point = [0, 0];
    for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
      const uv = primitive.getAttribute("TEXCOORD_0")!;
      for (let i = 0; i < uv.getCount(); i += 1) {
        uv.getElement(i, point);
        uv.setElement(i, [(cell.x + point[0]! * cell.edge) / pageEdge, (cell.y + point[1]! * cell.edge) / pageEdge]);
      }
      whiteColour(document, primitive);
    }
    const [only, ...others] = document.getRoot().listMaterials();
    if (!only || others.length) throw new Error(`${job.key} ${job.variant}: a baked level has one material`);
    onPage(only.setName(pageName(cell.page)), images, pages[cell.page]!.doubleSided ?? false);
    const { asset: _, ...level } = job;
    levels.push({ ...level, document, bakedVariant: lodBakedVariant(job.variant), cell });
  }
  return {
    levels,
    pages: pages.map((page, index) => ({ material: pageName(index), edge: pageEdge, used: Math.round((page.used / pageEdge ** 2) * 1000) / 1000, doubleSided: page.doubleSided ?? false })),
    recipe: { script: "adapters/blender/lod_bake.py", sha256: script.sha256, blenderVersion: script.blenderVersion },
  };
}

/**
 * A baked level's material on its page: base colour, the object-space normal map, and the ORM map as both
 * metallic-roughness and occlusion; double-sided where the levels it replaces are.
 */
function onPage(material: Material, images: { colour: Uint8Array; normal: Uint8Array; orm: Uint8Array }, doubleSided: boolean) {
  const set = (texture: Texture | null, image: Uint8Array) => texture!.setImage(image).setMimeType("image/png");
  set(material.getBaseColorTexture(), images.colour);
  set(material.getNormalTexture(), images.normal);
  const orm = set(material.getMetallicRoughnessTexture(), images.orm);
  material.setOcclusionTexture(orm).setOcclusionStrength(1).setNormalScale(1)
    .setBaseColorFactor([1, 1, 1, 1]).setRoughnessFactor(1).setMetallicFactor(1).setDoubleSided(doubleSided).setAlphaMode("OPAQUE")
    .setExtras({ ...material.getExtras(), ...LOD_BAKE_EXTRAS });
  const occlusionInfo = material.getOcclusionTextureInfo(), ormInfo = material.getMetallicRoughnessTextureInfo();
  if (occlusionInfo && ormInfo) occlusionInfo.setTexCoord(ormInfo.getTexCoord());
}

/** A white COLOR_0: the colour is in the base colour map; mmorpg reads an absent COLOR_0 from WebGL's shared defaults (withLightingAttributes). */
function whiteColour(document: Document, primitive: Primitive) {
  const position = primitive.getAttribute("POSITION")!;
  primitive.setAttribute("COLOR_0", document.createAccessor().setType("VEC4").setArray(new Uint8Array(position.getCount() * 4).fill(255)).setNormalized(true).setBuffer(position.getBuffer()));
}

/**
 * Square power-of-two cells on pages of `edge`, largest first (a buddy allocator), in the order given. A cell
 * sits at a multiple of its own edge, so every mip level of a cell stays within it down to one texel.
 */
export function packCells(sizes: readonly number[], edge = LOD_BAKE_PAGE_EDGE): LodBakeCell[] {
  for (const size of sizes) if (!(size >= 1 && size <= edge && (size & (size - 1)) === 0)) throw new Error(`a baked level's size must be a power of two up to ${edge}, not ${size}`);
  const order = sizes.map((size, index) => ({ size, index })).sort((a, b) => b.size - a.size || a.index - b.index);
  const free: { page: number; x: number; y: number; edge: number }[][] = [];
  const cells: LodBakeCell[] = [];
  for (const { size, index } of order) {
    let found: LodBakeCell | undefined;
    for (let page = 0; !found; page += 1) {
      free[page] ??= [{ page, x: 0, y: 0, edge }];
      const slots = free[page]!;
      // The smallest free square that holds the cell, topmost then leftmost, split down to the cell's size.
      const candidates = slots.filter((slot) => slot.edge >= size).sort((a, b) => a.edge - b.edge || a.y - b.y || a.x - b.x);
      const slot = candidates[0];
      if (!slot) continue;
      slots.splice(slots.indexOf(slot), 1);
      for (let at = slot.edge; at > size; at /= 2) {
        const half = at / 2;
        slots.push({ page, x: slot.x + half, y: slot.y, edge: half }, { page, x: slot.x, y: slot.y + half, edge: half }, { page, x: slot.x + half, y: slot.y + half, edge: half });
      }
      found = { page, x: slot.x, y: slot.y, edge: size };
    }
    cells[index] = found;
  }
  return cells;
}

/** Copy a cell's RGBA `pixels` onto an RGBA page `edge` texels square, at the cell's place (rows top down). */
export function blit(page: Uint8Array, edge: number, pixels: Uint8Array, cell: Omit<LodBakeCell, "page">) {
  for (let row = 0; row < cell.edge; row += 1) {
    page.set(pixels.subarray(row * cell.edge * 4, (row + 1) * cell.edge * 4), ((cell.y + row) * edge + cell.x) * 4);
  }
}

/** An 8-bit RGB or RGBA PNG (any filter, not interlaced) as RGBA pixels. */
export function decodePng(bytes: Uint8Array) {
  const buffer = Buffer.from(bytes), idat: Buffer[] = [];
  let width = 0, height = 0, channels = 0;
  for (let at = 8; at < buffer.length;) {
    const length = buffer.readUInt32BE(at), type = buffer.toString("latin1", at + 4, at + 8), data = buffer.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      const [depth, colour, , , interlace] = data.subarray(8, 13);
      channels = colour === 6 ? 4 : colour === 2 ? 3 : 0;
      if (depth !== 8 || !channels || interlace) throw new Error(`a baked map must be an 8-bit, non-interlaced RGB or RGBA PNG (depth ${depth}, colour type ${colour}, interlace ${interlace})`);
    } else if (type === "IDAT") idat.push(data);
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = width * channels, rows = new Uint8Array(stride * height), pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]!, line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? rows[y * stride + x - channels]! : 0, b = y ? rows[(y - 1) * stride + x]! : 0, c = x >= channels && y ? rows[(y - 1) * stride + x - channels]! : 0;
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      const predictor = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
      if (predictor === undefined) throw new Error(`PNG filter ${filter} is not one of 0..4`);
      rows[y * stride + x] = (line[x]! + predictor) & 255;
    }
  }
  for (let i = 0; i < width * height; i += 1) {
    for (let k = 0; k < 3; k += 1) pixels[i * 4 + k] = rows[i * channels + k]!;
    pixels[i * 4 + 3] = channels === 4 ? rows[i * 4 + 3]! : 255;
  }
  return { width, height, pixels };
}

/** A deterministic square 8-bit RGB PNG (filter 0, zlib level 9, no metadata) of RGBA `pixels`; alpha is dropped. */
export function encodePng(edge: number, pixels: Uint8Array) {
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13), stride = edge * 3 + 1, raw = Buffer.alloc(stride * edge);
  header.writeUInt32BE(edge, 0); header.writeUInt32BE(edge, 4); header.set([8, 2, 0, 0, 0], 8);
  for (let i = 0; i < edge * edge; i += 1) raw.set(pixels.subarray(i * 4, i * 4 + 3), Math.floor(i / edge) * stride + 1 + (i % edge) * 3);
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", new Uint8Array())]));
}

/** Store a finished baked level's document as a bundle asset. */
export async function storeLodBaked(root: string, level: LodBaked): Promise<AssetRef> {
  return (await storeAssetObject(root, { bytes: await new NodeIO().writeBinary(level.document), kind: "scene", mediaType: "model/gltf-binary" })).asset;
}

/** The environment variable that makes a kit build write its baked levels' review set (scripts/lod-bake-review.py). */
export const LOD_BAKE_REVIEW_ENV = "ASSET_TOOLING_LOD_BAKE_REVIEW";
export type LodBakeReviewPiece = {
  key: string; lod0: Document; center: readonly number[]; radius: number;
  levels: { level: string; /** where the level starts on the high tier, metres at the 60 degree reference */ distance: number; plain: Document; baked: Document }[];
};

/**
 * Write `pieces` as glTF files sharing one copy of each image (named by its hash), and `review.json` for
 * scripts/lod-bake-review.py: the documents as the kit ships them before KTX2.
 */
export async function writeLodBakeReview(directory: string, pieces: readonly LodBakeReviewPiece[]) {
  await mkdir(directory, { recursive: true });
  const io = new NodeIO();
  const write = async (document: Document, name: string) => {
    for (const texture of document.getRoot().listTextures()) texture.setURI(`${sha256Bytes(texture.getImage()!).slice(0, 16)}.${texture.getMimeType() === "image/jpeg" ? "jpg" : "png"}`);
    for (const buffer of document.getRoot().listBuffers()) buffer.setURI(`${name}.bin`);
    await io.write(path.join(directory, `${name}.gltf`), document);
    return `${name}.gltf`;
  };
  const review = { pieces: [] as unknown[] };
  for (const piece of pieces) {
    const levels = [];
    for (const level of piece.levels) {
      levels.push({ level: level.level, distance: level.distance, plain: await write(level.plain, `${piece.key}.${level.level}`), baked: await write(level.baked, `${piece.key}.${level.level}.baked`) });
    }
    review.pieces.push({ key: piece.key, center: piece.center, radius: piece.radius, lod0: await write(piece.lod0, `${piece.key}.lod0`), levels });
  }
  await writeFile(path.join(directory, "review.json"), `${JSON.stringify(review, null, 1)}\n`);
}
