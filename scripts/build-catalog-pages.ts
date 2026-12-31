import path from "node:path";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  createCatalogPagesModel,
  renderCatalogAssetHtml,
  renderCatalogGalleryHtml,
} from "../src/catalog-pages-site.js";
import { renderAnimationViewerHtml, renderRangerComparisonHtml } from "../src/animation-viewer-page.js";
import { writeRangerComparisonData } from "../src/ranger-comparison.js";
import { renderYoungResidentsHtml, writeYoungResidentsData } from "../src/young-residents-page.js";
import { copyBasisTranscoder, renderAnimationKitHtml, writeAnimationKitData } from "../src/animation-kit-page.js";
import { renderToyPeopleHtml, writeToyPeopleData } from "../src/toy-people-page.js";
import { writeSurfaceTrialPage } from "../src/surface-trial-page.js";
import { writeTerrainWorkbenchPage } from "../src/terrain-workbench-page.js";
import { writeMaterialPlaygroundPage } from "../src/material-playground-page.js";
import { writeFeedbackKitsPage } from "../src/feedback-kits-page.ts";
import { withAddedDates } from "../src/catalog-added-dates.ts";
import { attachGeneratedGalleryPreviews, extendCatalogGalleryModel } from "../src/generated-gallery-assets.js";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const outputRoot = path.join(root, "dist", "pages");

async function readJson(relativePath) {
  return JSON.parse(await readFile(path.join(root, relativePath), "utf8"));
}

const [providers, sources, storage] = await Promise.all([
  readJson("catalog/providers.json"),
  readJson("catalog/sources.json"),
  readJson("catalog/storage.json"),
]);
const catalogModel = createCatalogPagesModel({ providers, sources, storage });
let galleryModel = extendCatalogGalleryModel(catalogModel);
galleryModel = { ...galleryModel, assets: await withAddedDates(galleryModel.assets, root, await readJson("package.json")) };
const previewIndex = path.join(outputRoot, "previews", "index.json");
const previewsExist = await stat(previewIndex).then(
  () => true,
  (error) => {
    if (error.code === "ENOENT") return false;
    throw error;
  },
);
if (previewsExist) {
  const previews = JSON.parse(await readFile(previewIndex, "utf8"));
  galleryModel = attachGeneratedGalleryPreviews(galleryModel, previews);
  // Refuse to deploy broken media links even if the preview index itself is present.
  for (const item of Object.values(previews.assets)) {
    const urls = item.previewUrl ? [item.previewUrl] : item.previewMembers.map((member) => member.url);
    for (const url of urls) {
      const media = await stat(path.join(outputRoot, ...url.split("/")));
      if (!media.isFile() || media.size === 0) throw new Error("missing generated Pages media: " + url);
    }
  }
}
const html = renderCatalogGalleryHtml(galleryModel);

await mkdir(outputRoot, { recursive: true });
await writeFile(path.join(outputRoot, "index.html"), html, "utf8");
await writeFile(path.join(outputRoot, "catalog.json"), `${JSON.stringify(catalogModel, null, 2)}\n`, "utf8");
await writeFile(path.join(outputRoot, ".nojekyll"), "", "utf8");

for (const asset of galleryModel.assets) {
  const assetRoot = path.join(outputRoot, "assets", encodeURIComponent(asset.id));
  await mkdir(assetRoot, { recursive: true });
  await writeFile(path.join(assetRoot, "index.html"), renderCatalogAssetHtml(asset), "utf8");
}

// Rigged source animation viewer (#111): a self-contained bundle of the client,
// three.js and the commit-pinned 3d-lab renderer. No CDN at runtime.
const viewerRoot = path.join(outputRoot, "viewer");
await mkdir(viewerRoot, { recursive: true });
await writeFile(path.join(viewerRoot, "index.html"), renderAnimationViewerHtml(), "utf8");
const viewerBuild = await Bun.build({
  entrypoints: [path.join(root, "src", "browser", "animation-viewer.ts")],
  outdir: viewerRoot,
  target: "browser",
  format: "esm",
  splitting: false,
  minify: true,
  sourcemap: "none",
  naming: "app.js",
});
if (!viewerBuild.success) {
  throw new Error(
    "animation viewer bundle failed:\n" +
      viewerBuild.logs.map((entry) => entry.message).join("\n"),
  );
}
// Ranger source-versus-processed comparison (#111). Its data needs the hydrated humanoid payloads and the
// pinned release tar (ASSET_TOOLING_BODY_BUNDLE_TAR); without them the page reports that it has no data,
// unless ASSET_TOOLING_REQUIRE_RANGER_COMPARISON=1 (the Pages workflow) makes that a build failure.
const comparisonRoot = path.join(outputRoot, "compare", "ranger");
const comparison = await writeRangerComparisonData({
  repositoryRoot: root, outDir: comparisonRoot, bundleTar: process.env.ASSET_TOOLING_BODY_BUNDLE_TAR || undefined,
  bundleLabel: process.env.ASSET_TOOLING_BODY_BUNDLE_LABEL || undefined,
  hairKitTar: process.env.ASSET_TOOLING_HAIR_KIT_TAR || undefined, hairKitLabel: process.env.ASSET_TOOLING_HAIR_KIT_LABEL || undefined,
  clothingTar: process.env.ASSET_TOOLING_CLOTHING_TAR || undefined, clothingLabel: process.env.ASSET_TOOLING_CLOTHING_LABEL || undefined,
  require: process.env.ASSET_TOOLING_REQUIRE_RANGER_COMPARISON === "1",
});
await mkdir(comparisonRoot, { recursive: true });
await writeFile(path.join(comparisonRoot, "index.html"), renderRangerComparisonHtml(), "utf8");
const comparisonBuild = await Bun.build({
  entrypoints: [path.join(root, "src", "browser", "ranger-comparison.ts")],
  outdir: comparisonRoot, target: "browser", format: "esm", splitting: false, minify: true, sourcemap: "none", naming: "app.js",
});
if (!comparisonBuild.success) {
  throw new Error("ranger comparison bundle failed:\n" + comparisonBuild.logs.map((entry) => entry.message).join("\n"));
}

// Young resident faces (#556): sliders over the rolling young-residents release. Without its tar the page says it has no data.
const youngRoot = path.join(outputRoot, "compare", "young");
const young = await writeYoungResidentsData({ repositoryRoot: root, outDir: youngRoot, bundleTar: process.env.ASSET_TOOLING_YOUNG_BUNDLE_TAR || undefined });
await mkdir(youngRoot, { recursive: true });
await writeFile(path.join(youngRoot, "index.html"), renderYoungResidentsHtml(), "utf8");
const youngBuild = await Bun.build({
  entrypoints: [path.join(root, "src", "browser", "young-residents.ts")],
  outdir: youngRoot, target: "browser", format: "esm", splitting: false, minify: true, sourcemap: "none", naming: "app.js",
});
if (!youngBuild.success) {
  throw new Error("young residents bundle failed:\n" + youngBuild.logs.map((entry) => entry.message).join("\n"));
}

// Animation kit: every clip of the animation kits on a mannequin, from the releases' downloads under ASSET_TOOLING_ANIMATION_KITS.
const animationsRoot = path.join(outputRoot, "animations");
const animationKits = await writeAnimationKitData({ outDir: animationsRoot, ...(process.env.ASSET_TOOLING_ANIMATION_KITS ? { source: process.env.ASSET_TOOLING_ANIMATION_KITS } : {}) });
await copyBasisTranscoder(animationsRoot);
await writeFile(path.join(animationsRoot, "index.html"), renderAnimationKitHtml(), "utf8");
const animationsBuild = await Bun.build({
  entrypoints: [path.join(root, "src", "browser", "animation-kit.ts")],
  outdir: animationsRoot, target: "browser", format: "esm", splitting: false, minify: true, sourcemap: "none", naming: "app.js",
});
if (!animationsBuild.success) {
  throw new Error("animation kit bundle failed:\n" + animationsBuild.logs.map((entry) => entry.message).join("\n"));
}

// Toy people: everybody of the toy-people release, one by one and as a crowd, from the same directory of downloads.
const toyRoot = path.join(outputRoot, "toy-people");
const toyPeople = await writeToyPeopleData({ outDir: toyRoot, ...(process.env.ASSET_TOOLING_ANIMATION_KITS ? { source: process.env.ASSET_TOOLING_ANIMATION_KITS } : {}) });
await copyBasisTranscoder(toyRoot);
await writeFile(path.join(toyRoot, "index.html"), renderToyPeopleHtml(), "utf8");
const toyBuild = await Bun.build({
  entrypoints: [path.join(root, "src", "browser", "toy-people.ts")],
  outdir: toyRoot, target: "browser", format: "esm", splitting: false, minify: true, sourcemap: "none", naming: "app.js",
});
if (!toyBuild.success) {
  throw new Error("toy people bundle failed:\n" + toyBuild.logs.map((entry) => entry.message).join("\n"));
}

// Terrain workbench (#127): one terrain patch recipe, rebuilt component by component like the CLI (#139).
await writeTerrainWorkbenchPage({ repositoryRoot: root, outDir: path.join(outputRoot, "workbench", "terrain") });
// Feedback kits preview (#144): every kit of the feedback-kits release at an exact time, freshly built from its recipe.
const feedbackKits = await writeFeedbackKitsPage({ repositoryRoot: root, outDir: path.join(outputRoot, "workbench", "feedback-kits") });
// Material playground (#860): procedural material presets, compared with the current textures when served locally.
await writeMaterialPlaygroundPage({ repositoryRoot: root, outDir: path.join(outputRoot, "workbench", "materials") });

// Limestone surface trial (#567): baked versus layered rocks. Without both tars the page shows the committed results.
const surfaceTrial = await writeSurfaceTrialPage({
  repositoryRoot: root, outDir: path.join(outputRoot, "compare", "limestone-surface"),
  bakedTar: process.env.ASSET_TOOLING_LIMESTONE_BAKED_TAR || undefined, layeredTar: process.env.ASSET_TOOLING_LIMESTONE_LAYERED_TAR || undefined,
});

console.log(JSON.stringify({
  status: "built",
  limestoneSurfaceTrial: surfaceTrial.status === "built" ? "built" : `results only: ${surfaceTrial.reason}`,
  rangerComparison: comparison.status === "built" ? "built" : `unavailable: ${comparison.reason}`,
  youngResidents: young.status === "built" ? "built" : `unavailable: ${young.reason}`,
  toyPeople: toyPeople ? "built" : "no release given (ASSET_TOOLING_ANIMATION_KITS)",
  animationKits: animationKits.length ? animationKits : "no kit given (ASSET_TOOLING_ANIMATION_KITS)",
  assets: galleryModel.assets.length,
  detailPages: galleryModel.assets.length,
  animationViewer: true,
  materialStudio: true,
  terrainWorkbench: true,
  feedbackKits: feedbackKits.kits,
  output: "dist/pages",
}));
