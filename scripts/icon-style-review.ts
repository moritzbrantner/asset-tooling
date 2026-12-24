// Review sheets for icon sets (docs/icon-kits.md#comparing-styles): one finished set, or several style candidates that draw
// the same icons, shown 1:1 in a game's own slot colours beside reference images. One sheet per candidate, one with all of
// them, and one per mock of the game's own HUD.
//   bun scripts/icon-style-review.ts --review <directory with review.json> --work <build directory>
// Writes <candidate>.jpg, overview.jpg (with several candidates) and <mock>.jpg into the review directory. Needs Chromium (bunx playwright install chromium).
import path from "node:path";
import { mkdir, readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import { buildFrameKit } from "../src/frame-kit.ts";
import { buildIconKit } from "../src/icon-kit.ts";

type Reference = { label: string; images: Record<string, string> };
type StyleReview = {
  title: string;
  /** CSS colours of the game's bar and of one slot in it. */
  colors: { bar: string; slot: string; slotBorder: string };
  sizes: number[];
  /** Further lines at the largest size: another slot colour, such as the selected state, or without colour. */
  variants?: { label: string; slot?: string; grayscale?: boolean }[];
  /** Caption per icon id, in display order. Icons with a `group` get one row per group, so a large set fits a sheet. */
  icons: { id: string; label: string; group?: string }[];
  /**
   * `directory` names the sheet. The icon set is that directory inside the review directory, or `set`, relative to the review directory.
   * `frames` is its frame set (docs/frame-kits.md), also relative.
   */
  candidates: { directory: string; set?: string; frames?: string; title: string }[];
  /** Images already in the repository, by size, relative to the review directory. */
  reference?: { title: string; icons: Reference[] };
  /**
   * HTML fragments of the game's HUD. Each candidate's SVG replaces the content of every [data-icon="<id>"], its frames border
   * every [data-frame="<id>"] and its colour tokens are set as CSS variables. `today` titles a copy left as written.
   */
  mocks?: { name: string; template: string; width: number; deviceScaleFactor: number; today?: string }[];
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

const sheetStyle = `body { margin: 0; padding: 20px; width: max-content; background: #30383f; color: #edf4ee; font: 13px/1.3 "DejaVu Sans", sans-serif; }
    h1 { margin: 0 0 4px; font-size: 17px; } h2 { margin: 16px 0 6px; font-size: 14px; }`;

function page(review: StyleReview, title: string, rows: Row[], sizes: number[]): string {
  const largest = Math.max(...sizes);
  const lines: { label: string; size: number; slot?: string; grayscale?: boolean }[] = [
    ...sizes.map((size) => ({ label: `${size} px`, size })),
    ...(review.variants ?? []).map((variant) => ({ ...variant, size: largest })),
  ];
  const bar = (icons: Row["icons"], { label: name, size, slot, grayscale }: (typeof lines)[number], captions: boolean) => `<div class="line"><span class="size">${escape(name)}</span><div class="bar"${grayscale ? ` style="filter:grayscale(1)"` : ""}>${icons
    .map(({ label, images }) => `<figure style="width:${largest + 4}px"><div class="slot" style="width:${size}px;height:${size}px${slot ? `;background:${slot}` : ""}"><img src="${images[size]}" width="${size}" height="${size}"></div>${captions ? `<figcaption>${escape(label)}</figcaption>` : ""}</figure>`).join("")}</div></div>`;
  return `<!doctype html><meta charset="utf-8"><style>
    ${sheetStyle}
    .line { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; } .size { width: ${review.variants ? 68 : 42}px; text-align: right; }
    .bar { display: flex; gap: 6px; padding: 6px; border-radius: 12px; background: ${review.colors.bar}; }
    figure { margin: 0; } figcaption { margin-top: 4px; font-size: 10px; text-align: center; }
    .slot { margin: auto; overflow: hidden; border: 2px solid ${review.colors.slotBorder}; border-radius: 8px; background: ${review.colors.slot}; }
    img { display: block; }
  </style><h1>${escape(title)}</h1>${rows.map((entry) => `<h2>${escape(entry.title)}</h2>${lines.map((line, index) => bar(entry.icons, line, index === lines.length - 1)).join("")}`).join("")}`;
}

/** The mock once per candidate, side by side. The template's own CSS applies to every copy. */
async function mockPage(review: StyleReview, mock: NonNullable<StyleReview["mocks"]>[number], root: string, work: string, skins: Map<string, string>): Promise<string> {
  const template = await readFile(path.join(root, mock.template), "utf8");
  const copies = mock.today ? [{ title: mock.today, skin: "", html: template }] : [];
  for (const { directory, title } of review.candidates) {
    const svgs = new Map(await Promise.all(review.icons.map(async ({ id }) => [id, `data:image/svg+xml;base64,${(await readFile(path.join(work, directory, `${id}.svg`))).toString("base64")}`] as const)));
    copies.push({ title, skin: directory, html: template.replace(/(<(\w+) data-icon="([^"]+)">)[^<]*(<\/\2>)/g, (_, open: string, _tag: string, id: string, close: string) => {
      if (!svgs.has(id)) throw new Error(`${mock.template}: no icon '${id}' in the review`);
      return `${open}<img src="${svgs.get(id)}">${close}`;
    }) });
  }
  return `<!doctype html><meta charset="utf-8"><style>${sheetStyle} .copies { display: flex; gap: 20px; } .copies > div { width: ${mock.width}px; } ${[...skins.values()].join("")}</style><h1>${escape(review.title)}</h1><div class="copies">${copies.map(({ title, skin, html }) => `<div data-skin="${skin}"><h2>${escape(title)}</h2>${html}</div>`).join("")}</div>`;
}

/** A frame set as a page uses it: the tokens as CSS variables and each frame as a border-image. */
async function skinStyle(directory: string, work: string, { tokens, descriptor }: Awaited<ReturnType<typeof buildFrameKit>>): Promise<string> {
  const scope = `[data-skin="${directory}"]`, px = (sides: number[]) => sides.map((side) => `${side}px`).join(" ");
  const rules = [`${scope} { ${Object.entries(tokens).map(([name, color]) => `${name}: ${color};`).join(" ")} }`];
  for (const { id, slice, inset, svg } of descriptor.frames) {
    const image = `data:image/svg+xml;base64,${(await readFile(path.join(work, directory, svg.file))).toString("base64")}`;
    rules.push(`${scope} [data-frame="${id}"] { border: solid transparent; border-width: ${px(inset)}; border-image: url("${image}") ${slice.join(" ")} fill / ${px(slice)} stretch; }`);
  }
  return rules.join(" ");
}

const { values } = parseArgs({ options: { review: { type: "string" }, work: { type: "string" } } });
if (!values.review || !values.work) throw new Error("Usage: bun scripts/icon-style-review.ts --review <directory with review.json> --work <build directory>");
const root = path.resolve(values.review), work = path.resolve(values.work);
const review = JSON.parse(await readFile(path.join(root, "review.json"), "utf8")) as StyleReview;

const candidates: { directory: string; rows: Row[] }[] = [], skins = new Map<string, string>();
for (const { directory, set, frames, title } of review.candidates) {
  const outDir = path.join(work, directory);
  await mkdir(outDir, { recursive: true });
  await buildIconKit({ setDir: path.join(root, set ?? directory), outDir });
  if (frames) skins.set(directory, await skinStyle(directory, work, await buildFrameKit({ setDir: path.join(root, frames), outDir })));
  const rows: Row[] = [];
  for (const [group, icons] of Map.groupBy(review.icons, (icon) => icon.group)) {
    rows.push(await row(group ? `${title}: ${group}` : title, review.sizes, icons.map(({ id, label }) => ({ label, images: Object.fromEntries(review.sizes.map((size) => [size, path.join(outDir, `${id}-${size}px.png`)])) }))));
  }
  candidates.push({ directory, rows });
}
const reference = review.reference
  ? [await row(review.reference.title, review.sizes, review.reference.icons.map(({ label, images }) => ({ label, images: Object.fromEntries(Object.entries(images).map(([size, file]) => [size, path.join(root, file)])) })))]
  : [];

const browser = await chromium.launch();
try {
  const shoot = async (name: string, html: string, deviceScaleFactor = 1) => {
    const tab = await browser.newPage({ deviceScaleFactor, viewport: { width: 1600, height: 900 } });
    try {
      await tab.setContent(html);
      const file = path.join(root, `${name}.jpg`);
      await tab.locator("body").screenshot({ path: file, type: "jpeg", quality: 95 });
      console.log(file);
    } finally {
      await tab.close();
    }
  };
  const sheet = (rows: Row[]) => page(review, review.title, rows, review.sizes);
  for (const candidate of candidates) await shoot(candidate.directory, sheet([...candidate.rows, ...reference]));
  if (candidates.length > 1) {
    await shoot("overview", sheet([...candidates.flatMap((candidate) => candidate.rows), ...reference]));
  }
  for (const mock of review.mocks ?? []) await shoot(mock.name, await mockPage(review, mock, root, work, skins), mock.deviceScaleFactor);
} finally {
  await browser.close();
}
