// Style conformance check (#994, docs/style-conformance.md): scores every shipped kit entry against Greyhaven's art
// direction (palette and values, albedo speckle, LOD0 triangles against the class budget, KTX2 texture limits, the
// #960 LOD chain and normal maps) and writes a ranked scorecard (JSON + Markdown with albedo thumbnails).
//   bun scripts/style-conformance.ts --cache <dir> [--fetch] [--out <dir>] [--releases a,b] [--thresholds <json>] [--thumbnails N]
// --fetch brings each rolling release's tar up to date (gh release download when its digest changed) in <cache>/<release>/, unpacked to
// <cache>/<release>/bundle; without it the check reads what is there. Read-only on the bundles. One entry's LOD0
// document is in memory at a time, and each albedo is decoded alone at a small mip level (KTX2 through three's Basis
// transcoder, PNG through ffmpeg as image.decode does), so memory stays bounded however many kits there are.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { ImageUtils, NodeIO, type Material, type Texture } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import { canonicalJson } from "../src/canonical.ts";
import { checkLodChain, type LodChain } from "../src/kit-lod-policy.ts";
import {
  assetClass, chromaShareAbove, classParams, combine, CRITERIA, downsample, GREYHAVEN_STYLE, materialRole, measureAlbedo, measureColours, roleParams,
  scoreLod, scoreNoise, scoreNormals, scorePalette, scoreTextures, scoreTriangles, STYLE_CONFORMANCE_SCHEMA, uvTexelWeights, weighted,
  type AlbedoMeasure, type Criterion, type Finding, type StyleThresholds, type TextureFact,
} from "../src/style-conformance.ts";
import { ktx2Rgba } from "../src/ktx2-decode.js";
import { auditBundle } from "./audit-lods.ts";
import { encodePngImage } from "./build-procedural-material.ts";
import { ktx2Size } from "./pack-downloads.ts";

const ROOT = path.resolve(import.meta.dir, "..");
const TOOLING_REPO = process.env.GITHUB_REPOSITORY ?? "moritzbrantner/asset-tooling";

/** The release names in scope: one `releases/<name>.json` each, minus the excluded ones. */
async function releaseNames(style: StyleThresholds): Promise<string[]> {
  const names = (await readdir(path.join(ROOT, "releases"))).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5)).sort();
  return names.filter((name) => !(name in style.scope.excluded));
}

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { encoding: "utf8", maxBuffer: 1 << 26 });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed: ${result.stderr || result.error?.message}`);
  return result.stdout;
}

async function fileSha256(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of Bun.file(file).stream()) hash.update(chunk);
  return hash.digest("hex");
}

/**
 * Brings `<cache>/<release>/` to the live release's tar when `download` (re-downloading it when its SHA-256 differs
 * from the live asset's digest) and unpacks it into `bundle/` whenever the tar changed. Returns the tar's SHA-256.
 */
async function fetchRelease(cache: string, release: string, download: boolean): Promise<{ dir: string; tar: string; sha256: string } | null> {
  const dir = path.join(cache, release), bundle = path.join(dir, "bundle"), stamp = path.join(dir, "bundle.sha256");
  if (download) {
    await mkdir(dir, { recursive: true });
    const assets = JSON.parse(run("gh", ["release", "view", release, "--repo", TOOLING_REPO, "--json", "assets"])).assets as { name: string; digest?: string }[];
    const live = assets.find((asset) => asset.name.endsWith(".tar"));
    if (!live) return null;
    const local = path.join(dir, live.name);
    if (!existsSync(local) || `sha256:${await fileSha256(local)}` !== live.digest) {
      for (const name of (await readdir(dir)).filter((name) => name.endsWith(".tar"))) await rm(path.join(dir, name));
      run("gh", ["release", "download", release, "--repo", TOOLING_REPO, "--pattern", live.name, "--dir", dir, "--clobber"]);
    }
  }
  if (!existsSync(dir)) return null;
  const tar = (await readdir(dir)).find((name) => name.endsWith(".tar"));
  if (!tar) return null;
  const sha256 = await fileSha256(path.join(dir, tar));
  if (!existsSync(path.join(bundle, "manifest.json")) || !existsSync(stamp) || (await readFile(stamp, "utf8")) !== sha256) {
    await rm(bundle, { recursive: true, force: true });
    await mkdir(bundle, { recursive: true });
    run("tar", ["xf", path.join(dir, tar), "-C", bundle]);
    await writeFile(stamp, sha256);
  }
  return { dir: bundle, tar, sha256 };
}

/** `key -> lodChain` from every descriptor in the bundle (kit descriptors nest `{key, lodChain}` anywhere). */
async function declaredChains(dir: string): Promise<Map<string, LodChain>> {
  const out = new Map<string, LodChain>();
  const attachments = path.join(dir, "attachments");
  if (!existsSync(attachments)) return out;
  for (const name of (await readdir(attachments)).sort()) {
    if (!name.endsWith(".json")) continue;
    let descriptor: unknown;
    try { descriptor = JSON.parse(await readFile(path.join(attachments, name), "utf8")); } catch { continue; }
    const visit = (value: unknown): void => {
      if (Array.isArray(value)) return value.forEach(visit);
      if (!value || typeof value !== "object") return;
      const entry = value as { key?: unknown; lodChain?: LodChain };
      if (typeof entry.key === "string" && entry.lodChain) out.set(entry.key, entry.lodChain);
      Object.values(value).forEach(visit);
    };
    visit(descriptor);
  }
  return out;
}

/** RGBA8 of an image with its longest edge at most `maxEdge`: a KTX2 mip level, or a PNG/JPEG decoded by ffmpeg and box-averaged. */
async function decodeSmall(bytes: Uint8Array, mediaType: string, maxEdge: number): Promise<{ width: number; height: number; rgba: Uint8Array }> {
  if (mediaType === "image/ktx2") return ktx2Rgba(bytes, maxEdge);
  const size = ImageUtils.getSize(bytes, mediaType);
  if (!size) throw new Error(`unreadable ${mediaType}`);
  const result = spawnSync("ffmpeg", ["-v", "error", "-nostdin", "-i", "pipe:0", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "pipe:1"], { input: bytes, maxBuffer: 1 << 28 });
  if (result.status !== 0) throw new Error(`ffmpeg could not decode a ${mediaType}: ${result.stderr}`);
  return downsample({ width: size[0], height: size[1], rgba: new Uint8Array(result.stdout) }, maxEdge);
}

function textureFact(texture: Texture, normal: boolean): TextureFact {
  const bytes = texture.getImage() ?? new Uint8Array();
  const mediaType = texture.getMimeType() || "unknown";
  const [width, height] = mediaType === "image/ktx2" ? Object.values(ktx2Size(bytes)) as [number, number] : ImageUtils.getSize(bytes, mediaType) ?? [0, 0];
  return { name: texture.getName() || path.basename(texture.getURI()) || "embedded", mediaType, width, height, normal };
}

export type MaterialReport = {
  name: string; role: string; weight: number; normal: boolean; albedo: string | null;
  measure?: { meanLightness: number; meanRgb: string; extremeShare: number; lumaNoise: number; chromaNoise: number; contrast: number; detailShare: number; chromaShareAbove: number };
  palette?: Finding | null; noise?: Finding | null;
};
export type EntryReport = {
  release: string; key: string; scope: "greyhaven" | "geometryOnly"; class: string; triangles: number;
  levels: { variant: string; triangles: number }[]; declaredLodChain: boolean;
  textures: TextureFact[]; materials: MaterialReport[];
  criteria: Record<Criterion, Finding>; score: number; reasons: string[];
};

const hex = (rgb: readonly number[]) => `#${rgb.map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, "0")).join("")}`;

/** One material's triangles, positions, UVs (of its base colour's texCoord) and vertex colours, per primitive. */
type Geometry = { triangles: number; parts: { positions: Float32Array; uvs: Float32Array | null; colours: Float32Array | null; colourSize: number; indices: Uint32Array | null }[] };
function materialGeometry(document: ReturnType<NodeIO["createDocument"]>): Map<Material | null, Geometry> {
  const out = new Map<Material | null, Geometry>();
  for (const node of document.getRoot().listNodes()) for (const primitive of node.getMesh()?.listPrimitives() ?? []) {
    if (primitive.getMode() !== 4) continue;
    const material = primitive.getMaterial();
    const position = primitive.getAttribute("POSITION");
    if (!position) continue;
    const indices = primitive.getIndices();
    const texCoord = material?.getBaseColorTextureInfo()?.getTexCoord() ?? 0;
    const uv = primitive.getAttribute(`TEXCOORD_${texCoord}`), colour = primitive.getAttribute("COLOR_0");
    const read = (accessor: NonNullable<typeof uv>) => {
      const size = accessor.getElementSize(), values = new Float32Array(accessor.getCount() * size), element: number[] = [];
      for (let i = 0; i < accessor.getCount(); i++) { accessor.getElement(i, element); values.set(element, i * size); }
      return values;
    };
    const geometry = out.get(material) ?? { triangles: 0, parts: [] };
    geometry.triangles += (indices ?? position).getCount() / 3;
    geometry.parts.push({ positions: read(position), uvs: uv ? read(uv) : null, colours: colour ? read(colour) : null, colourSize: colour?.getElementSize() ?? 0, indices: indices ? Uint32Array.from(indices.getArray()!) : null });
    out.set(material, geometry);
  }
  return out;
}

/** Each triangle's mean vertex colour (white without COLOR_0) times `factor`, weighted by its area. */
function triangleColours(geometry: Geometry, factor: readonly number[]): { rgb: number[]; weight: number }[] {
  const out: { rgb: number[]; weight: number }[] = [];
  for (const part of geometry.parts) {
    const count = part.indices ? part.indices.length : part.positions.length / 3;
    for (let t = 0; t + 2 < count; t += 3) {
      const ids = [t, t + 1, t + 2].map((k) => part.indices ? part.indices[k]! : k);
      const p = (i: number, c: number) => part.positions[i * 3 + c]!;
      const e1 = [0, 1, 2].map((c) => p(ids[1]!, c) - p(ids[0]!, c)), e2 = [0, 1, 2].map((c) => p(ids[2]!, c) - p(ids[0]!, c));
      const area = 0.5 * Math.hypot(e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!);
      const rgb = [0, 1, 2].map((c) => (factor[c] ?? 1) * (part.colours ? ids.reduce((sum, i) => sum + part.colours![i * part.colourSize + c]!, 0) / 3 : 1));
      out.push({ rgb, weight: area });
    }
  }
  return out;
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });

/** Scores every entry of one unpacked bundle. */
export async function scoreBundle(dir: string, release: string, style: StyleThresholds): Promise<EntryReport[]> {
  await MeshoptDecoder.ready;
  const manifest = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8")) as { assets?: { key: string; variant: string; path: string }[] };
  const files = new Map((manifest.assets ?? []).filter((asset) => /\.gl(tf|b)$/.test(asset.path)).map((asset) => [`${asset.key}\u0000${asset.variant}`, path.join(dir, asset.path)]));
  const chains = await declaredChains(dir);
  const scope = release in style.scope.geometryOnly ? "geometryOnly" as const : "greyhaven" as const;
  const skip = new RegExp(style.scope.skip);
  const a = style.analysis;
  const reports: EntryReport[] = [];
  for (const entry of await auditBundle(dir)) {
    const lod0 = entry.levels[0]!;
    if (!lod0.triangles || skip.test(entry.key)) continue;
    const file = files.get(`${entry.key}\u0000${lod0.variant}`);
    if (!file) continue;
    const document = await io.read(file);
    const facts = { skinned: lod0.skins > 0, worn: entry.facets.includes("modular-equipment"), animated: lod0.animations > 0, cutout: lod0.cutoutMaterials > 0 };
    const klass = assetClass(release, entry.key, facts, style);
    const params = classParams(klass, style);

    const textures = new Map<Texture, TextureFact>();
    const materials: MaterialReport[] = [];
    const geometries = [...materialGeometry(document)];
    const total = geometries.reduce((sum, [, geometry]) => sum + geometry.triangles, 0);
    for (const [material, geometry] of geometries) {
      const slots: [Texture | null | undefined, boolean][] = [[material?.getBaseColorTexture(), false], [material?.getNormalTexture(), true],
        [material?.getMetallicRoughnessTexture(), false], [material?.getOcclusionTexture(), false], [material?.getEmissiveTexture(), false]];
      for (const [texture, normal] of slots) {
        if (!texture) continue;
        const known = textures.get(texture);
        if (known) known.normal ||= normal; else textures.set(texture, textureFact(texture, normal));
      }
      const base = material?.getBaseColorTexture() ?? null;
      const names = [material?.getName() ?? "", ...slots.flatMap(([texture]) => texture ? [texture.getName(), path.basename(texture.getURI())] : [])];
      const role = materialRole(names, entry.key, params, style);
      const uri = base?.getURI();
      const report: MaterialReport = {
        name: material?.getName() || "(none)", role, weight: geometry.triangles / total, normal: Boolean(material?.getNormalTexture()),
        albedo: uri ? path.relative(dir, path.resolve(path.dirname(file), decodeURIComponent(uri))) : null,
      };
      const rp = roleParams(role, style);
      if (scope === "greyhaven" && rp) {
        const factor = material?.getBaseColorFactor() ?? [1, 1, 1, 1];
        const masked = material?.getAlphaMode() === "MASK" || material?.getAlphaMode() === "BLEND";
        let measure: AlbedoMeasure;
        if (base?.getImage()) {
          const image = await decodeSmall(base.getImage()!, base.getMimeType(), a.maxEdge);
          const coverage = { weights: new Float64Array(image.width * image.height), tint: new Float64Array(image.width * image.height * 3) };
          for (const part of geometry.parts) if (part.uvs) {
            uvTexelWeights(part.positions, part.uvs, part.indices, image.width, image.height, part.colours ? { values: part.colours, size: part.colourSize } : null, coverage);
          }
          const mapped = geometry.parts.some((part) => part.uvs);
          const alphaCutoff = material?.getAlphaMode() === "MASK" ? material.getAlphaCutoff() : a.alphaCutoff;
          measure = measureAlbedo(image, { masked, alphaCutoff, factor, blurRadius: a.blurRadius, hueMinChroma: a.hueMinChroma, black: a.black, white: a.white, ...(mapped ? coverage : {}) });
        } else measure = measureColours(triangleColours(geometry, factor), a);
        report.measure = { meanLightness: Number(measure.meanLightness.toFixed(3)), meanRgb: hex(measure.meanRgb), extremeShare: Number(measure.extremeShare.toFixed(3)), lumaNoise: Number(measure.lumaNoise.toFixed(4)), chromaNoise: Number(measure.chromaNoise.toFixed(4)), contrast: Number(measure.contrast.toFixed(4)), detailShare: Number(measure.detailShare.toFixed(3)), chromaShareAbove: Number(chromaShareAbove(measure, rp.chromaMax).toFixed(3)) };
        report.palette = params.exemptPalette ? null : scorePalette(measure, role, rp, style);
        report.noise = base ? scoreNoise(measure, role, rp, style) : null;
      }
      materials.push(report);
    }
    materials.sort((x, y) => y.weight - x.weight || x.name.localeCompare(y.name));

    const chain = chains.get(entry.key);
    const impostor = facts.skinned ? "forbidden" as const : "allowed" as const;
    const levels = entry.levels.map((level) => ({ variant: level.variant, triangles: level.triangles }));
    const criteria: Record<Criterion, Finding> = {
      palette: weighted("palette", materials.map((material) => ({ weight: material.weight, finding: material.palette ?? null }))),
      noise: weighted("noise", materials.map((material) => ({ weight: material.weight, finding: material.noise ?? null }))),
      triangles: scoreTriangles(lod0.triangles, klass, params),
      textures: scoreTextures([...textures.values()], style),
      lod: scoreLod(levels, chain ? { problems: checkLodChain(chain, { impostor }) } : null, params, style),
      normals: scoreNormals(materials, params, style),
    };
    const { score, reasons } = combine(Object.values(criteria), style);
    reports.push({
      release, key: entry.key, scope, class: klass, triangles: lod0.triangles, levels, declaredLodChain: Boolean(chain),
      textures: [...textures.values()], materials, criteria, score, reasons: reasons.map((finding) => `${finding.criterion}: ${finding.reason}`),
    });
  }
  return reports;
}

/**
 * The entry's thumbnail at `edge` px: its main albedo (the textured material with the most triangles) over mid grey,
 * or for an untextured entry its materials' mean colours as bands by triangle share.
 */
async function thumbnail(cache: string, entry: EntryReport, edge: number): Promise<Uint8Array | null> {
  const out = new Uint8Array(edge * edge * 4).fill(255);
  const material = entry.materials.find((m) => m.albedo);
  const file = material ? path.join(cache, entry.release, "bundle", material.albedo!) : "";
  const mediaType = file.endsWith(".ktx2") ? "image/ktx2" : file.endsWith(".png") ? "image/png" : null;
  if (material && mediaType && existsSync(file)) {
    const image = await decodeSmall(new Uint8Array(await readFile(file)), mediaType, edge);
    for (let y = 0; y < edge; y++) for (let x = 0; x < edge; x++) {
      const sx = Math.min(image.width - 1, Math.floor(x * image.width / edge)), sy = Math.min(image.height - 1, Math.floor(y * image.height / edge));
      const i = (sy * image.width + sx) * 4, o = (y * edge + x) * 4, alpha = image.rgba[i + 3]! / 255;
      for (let c = 0; c < 3; c++) out[o + c] = Math.round(image.rgba[i + c]! * alpha + 128 * (1 - alpha));
    }
    return encodePngImage(edge, edge, out, true);
  }
  const bands = entry.materials.filter((m) => m.measure);
  if (!bands.length) return null;
  const weight = bands.reduce((sum, m) => sum + m.weight, 0);
  let row = 0;
  bands.forEach((band, index) => {
    const rows = index === bands.length - 1 ? edge - row : Math.round(edge * band.weight / weight);
    const rgb = [1, 3, 5].map((at) => Number.parseInt(band.measure!.meanRgb.slice(at, at + 2), 16));
    for (let y = row; y < Math.min(edge, row + rows); y++) for (let x = 0; x < edge; x++) out.set(rgb, (y * edge + x) * 4);
    row += rows;
  });
  return encodePngImage(edge, edge, out, true);
}

const slug = (entry: EntryReport) => `${entry.release}--${entry.key}`.replace(/[^a-z0-9.-]+/gi, "_");
const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;

function markdown(card: { entries: EntryReport[]; releases: { release: string; sha256: string; scope: string }[] }, thumbs: Set<string>, rows: number): string {
  const ranked = card.entries.filter((entry) => entry.scope === "greyhaven");
  const pct = (finding: Finding) => finding.score ? finding.score.toFixed(2) : "·";
  const lines = [
    "# Style conformance scorecard (Greyhaven)",
    "",
    "Generated by `bun scripts/style-conformance.ts` ([#994](https://github.com/moritzbrantner/asset-tooling/issues/994); method and thresholds in [docs/style-conformance.md](../../docs/style-conformance.md) and [src/style-conformance-greyhaven.json](../../src/style-conformance-greyhaven.json)) over the live rolling releases listed in `scorecard.json`. Each criterion scores 0 (conforms) to 1 (far off); the score is their weighted sum. A snapshot for planning, not a gate.",
    "",
    `${ranked.length} entries in ${new Set(ranked.map((entry) => entry.release)).size} Greyhaven-scope releases; ${card.entries.length - ranked.length} more in other games' kits scored on geometry only (in the JSON).`,
    "",
    `## Worst ${rows}`,
    "",
    "| # | Albedo | Entry | Class | Score | Palette | Noise | Tris | Tex | LOD | Normals | Main reasons |",
    "| ---: | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  ];
  ranked.slice(0, rows).forEach((entry, index) => {
    const c = entry.criteria;
    const thumb = thumbs.has(slug(entry)) ? `![](thumbs/${slug(entry)}.png)` : "";
    lines.push(`| ${index + 1} | ${thumb} | \`${entry.release}\` ${entry.key} | ${entry.class} | ${entry.score.toFixed(2)} | ${pct(c.palette)} | ${pct(c.noise)} | ${pct(c.triangles)} | ${pct(c.textures)} | ${pct(c.lod)} | ${pct(c.normals)} | ${entry.reasons.slice(0, 2).join("<br>").replaceAll("|", "\\|")} |`);
  });
  lines.push("", "## By kit", "", "Mean score and mean of each criterion over the kit's scored entries, worst kit first.", "",
    "| Kit | Entries | Mean | Palette | Noise | Tris | Tex | LOD | Normals | Worst entry |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |");
  const kits = [...new Set(card.entries.map((entry) => entry.release))].map((release) => {
    const group = card.entries.filter((entry) => entry.release === release);
    return { release, group, score: mean(group.map((entry) => entry.score)) };
  }).sort((x, y) => y.score - x.score || x.release.localeCompare(y.release));
  for (const { release, group, score } of kits) {
    const m = (criterion: Criterion) => mean(group.map((entry) => entry.criteria[criterion].score)).toFixed(2);
    const scope = group[0]!.scope === "geometryOnly" ? " (geometry only)" : "";
    lines.push(`| \`${release}\`${scope} | ${group.length} | ${score.toFixed(2)} | ${CRITERIA.map(m).join(" | ")} | ${group[0]!.key} (${group[0]!.score.toFixed(2)}) |`);
  }
  lines.push("", "## By class", "", "| Class | Entries | Mean | Palette | Noise | Tris | Tex | LOD | Normals |", "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const klass of [...new Set(ranked.map((entry) => entry.class))].sort()) {
    const group = ranked.filter((entry) => entry.class === klass);
    const m = (criterion: Criterion) => mean(group.map((entry) => entry.criteria[criterion].score)).toFixed(2);
    lines.push(`| ${klass} | ${group.length} | ${mean(group.map((entry) => entry.score)).toFixed(2)} | ${CRITERIA.map(m).join(" | ")} |`);
  }
  return `${lines.join("\n")}\n`;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const option = (name: string) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined; };
  const cache = option("--cache");
  if (!cache) {
    console.error("Usage: bun scripts/style-conformance.ts --cache <dir> [--fetch] [--out <dir>] [--releases a,b] [--thresholds <json>] [--thumbnails N]");
    process.exit(2);
  }
  const style = option("--thresholds") ? JSON.parse(await readFile(option("--thresholds")!, "utf8")) as StyleThresholds : GREYHAVEN_STYLE;
  const out = path.resolve(option("--out") ?? path.join(ROOT, "review/style-conformance"));
  const thumbnails = Number(option("--thumbnails") ?? 40);
  const names = option("--releases")?.split(",") ?? await releaseNames(style);
  const entries: EntryReport[] = [];
  const releases: { release: string; tar: string; sha256: string; scope: string; entries: number }[] = [];
  for (const release of names) {
    const fetched = await fetchRelease(path.resolve(cache), release, args.includes("--fetch"));
    if (!fetched) { console.error(`${release}: no tar in the cache (run with --fetch)`); continue; }
    if (!existsSync(path.join(fetched.dir, "manifest.json"))) { console.error(`${release}: not a gltf-resources-v1 bundle`); continue; }
    const scored = await scoreBundle(fetched.dir, release, style);
    entries.push(...scored);
    releases.push({ release, tar: fetched.tar, sha256: fetched.sha256, scope: release in style.scope.geometryOnly ? "geometryOnly" : "greyhaven", entries: scored.length });
    console.error(`${release}: ${scored.length} entries, rss ${(process.memoryUsage().rss / 2 ** 20).toFixed(0)} MiB`);
  }
  entries.sort((x, y) => y.score - x.score || x.release.localeCompare(y.release) || x.key.localeCompare(y.key));
  await mkdir(path.join(out, "thumbs"), { recursive: true });
  for (const name of await readdir(path.join(out, "thumbs"))) await rm(path.join(out, "thumbs", name));
  const thumbs = new Set<string>();
  const thumbnailFiles: Record<string, string> = {};
  for (const entry of entries.filter((e) => e.scope === "greyhaven").slice(0, thumbnails)) {
    const png = await thumbnail(path.resolve(cache), entry, style.analysis.thumbnailEdge);
    if (!png) continue;
    await writeFile(path.join(out, "thumbs", `${slug(entry)}.png`), png);
    thumbs.add(slug(entry));
    thumbnailFiles[`thumbs/${slug(entry)}.png`] = createHash("sha256").update(png).digest("hex");
  }
  const thresholdsSha256 = createHash("sha256").update(canonicalJson(style)).digest("hex");
  const card = {
    schema: STYLE_CONFORMANCE_SCHEMA, direction: style.direction, thresholdsSha256, repository: TOOLING_REPO, thumbnails: thumbnailFiles,
    releases, ranking: entries.map((entry, index) => ({ rank: index + 1, release: entry.release, key: entry.key, scope: entry.scope, class: entry.class, score: entry.score, reasons: entry.reasons })),
    entries,
  };
  // One line per release, ranking row and entry, so a rerun diffs entry by entry.
  const lines = (values: unknown[]) => `[\n${values.map((value) => JSON.stringify(value)).join(",\n")}\n]`;
  const { releases: rows, ranking, entries: all, ...header } = card;
  const json = `${JSON.stringify(header, null, 1).slice(0, -2)},\n "releases": ${lines(rows)},\n "ranking": ${lines(ranking)},\n "entries": ${lines(all)}\n}\n`;
  JSON.parse(json);
  await writeFile(path.join(out, "scorecard.json"), json);
  await writeFile(path.join(out, "report.md"), markdown(card, thumbs, 50));
  console.error(`${entries.length} entries scored; wrote ${path.relative(ROOT, out)}/scorecard.json, report.md and ${thumbs.size} thumbnails`);
}
