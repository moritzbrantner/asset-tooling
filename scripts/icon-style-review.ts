// Review sheets for icon style candidates (docs/icon-kits.md#comparing-styles): several icon sets that draw the same icons,
// shown 1:1 in a game's own slot colours beside reference images. One sheet per candidate and one with all of them.
//   bun scripts/icon-style-review.ts --review <directory with review.json> --work <build directory>
// Writes <candidate>.jpg and overview.jpg into the review directory. Needs Chromium (bunx playwright install chromium).
import path from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import { buildIconKit } from "../src/icon-kit.ts";

type Reference = { label: string; images: Record<string, string> };
type StyleReview = {
  title: string;
  /** CSS colours of the game's bar and of one slot in it. */
  colors: { bar: string; slot: string; slotBorder: string };
  sizes: number[];
  /** Caption per icon id, in display order. */
  icons: { id: string; label: string }[];
  /** Icon-set directories inside the review directory. */
  candidates: { directory: string; title: string }[];
  /** Images already in the repository, by size, relative to the review directory. */
  reference: { title: string; icons: Reference[] };
};
type Row = { title: string; icons: { label: string; images: Record<string, string> }[] };

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const dataUrl = async (file: string) => {
  const bytes = await readFile(file);
  if (bytes.subarray(1, 4).toString("latin1") !== "PNG") throw new Error(`${file} is not a PNG; an LFS pointer needs 'git lfs pull --include ${path.relative(process.cwd(), file)}'`);
  return `data:image/png;base64,${bytes.toString("base64")}`;
};

async function row(title: string, sizes: number[], icons: Reference[]): Promise<Row> {
  return {
    title,
    icons: await Promise.all(icons.map(async ({ label, images }) => ({
      label,
      images: Object.fromEntries(await Promise.all(sizes.map(async (size) => {
        const file = images[size];
        if (!file) throw new Error(`${title}: ${label} has no ${size} px image`);
        return [size, await dataUrl(file)] as const;
      }))),
    }))),
  };
}

function page(review: StyleReview, title: string, rows: Row[], sizes: number[]): string {
  const largest = Math.max(...sizes);
  const bar = (icons: Row["icons"], size: number, captions: boolean) => `<div class="line"><span class="size">${size} px</span><div class="bar">${icons
    .map(({ label, images }) => `<figure style="width:${largest + 4}px"><div class="slot" style="width:${size}px;height:${size}px"><img src="${images[size]}" width="${size}" height="${size}"></div>${captions ? `<figcaption>${escape(label)}</figcaption>` : ""}</figure>`).join("")}</div></div>`;
  return `<!doctype html><meta charset="utf-8"><style>
    body { margin: 0; padding: 20px; width: max-content; background: #30383f; color: #edf4ee; font: 13px/1.3 "DejaVu Sans", sans-serif; }
    h1 { margin: 0 0 4px; font-size: 17px; } h2 { margin: 16px 0 6px; font-size: 14px; }
    .line { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; } .size { width: 42px; text-align: right; }
    .bar { display: flex; gap: 6px; padding: 6px; border-radius: 12px; background: ${review.colors.bar}; }
    figure { margin: 0; } figcaption { margin-top: 4px; font-size: 10px; text-align: center; }
    .slot { margin: auto; overflow: hidden; border: 2px solid ${review.colors.slotBorder}; border-radius: 8px; background: ${review.colors.slot}; }
    img { display: block; }
  </style><h1>${escape(title)}</h1>${rows.map((entry) => `<h2>${escape(entry.title)}</h2>${sizes.map((size, index) => bar(entry.icons, size, index === sizes.length - 1)).join("")}`).join("")}`;
}

const { values } = parseArgs({ options: { review: { type: "string" }, work: { type: "string" } } });
if (!values.review || !values.work) throw new Error("Usage: bun scripts/icon-style-review.ts --review <directory with review.json> --work <build directory>");
const root = path.resolve(values.review), work = path.resolve(values.work);
const review = JSON.parse(await readFile(path.join(root, "review.json"), "utf8")) as StyleReview;

const candidates: { directory: string; row: Row }[] = [];
for (const { directory, title } of review.candidates) {
  const outDir = path.join(work, directory);
  await mkdir(outDir, { recursive: true });
  await buildIconKit({ setDir: path.join(root, directory), outDir });
  candidates.push({
    directory,
    row: await row(title, review.sizes, review.icons.map(({ id, label }) => ({ label, images: Object.fromEntries(review.sizes.map((size) => [size, path.join(outDir, `${id}-${size}px.png`)])) }))),
  });
}
const reference = await row(review.reference.title, review.sizes, review.reference.icons.map(({ label, images }) => ({ label, images: Object.fromEntries(Object.entries(images).map(([size, file]) => [size, path.join(root, file)])) })));

const browser = await chromium.launch();
try {
  const tab = await browser.newPage({ deviceScaleFactor: 1 });
  const shoot = async (name: string, rows: Row[]) => {
    await tab.setContent(page(review, review.title, rows, review.sizes));
    const file = path.join(root, `${name}.jpg`);
    await tab.locator("body").screenshot({ path: file, type: "jpeg", quality: 95 });
    console.log(file);
  };
  for (const candidate of candidates) await shoot(candidate.directory, [candidate.row, reference]);
  await shoot("overview", [...candidates.map((candidate) => candidate.row), reference]);
} finally {
  await browser.close();
}
