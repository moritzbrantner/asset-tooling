// The Toy people page, dist/pages/toy-people/ from scripts/build-catalog-pages.ts: every person of the toy-people release, playing its clips,
// and a park full of them. It is made from the release's own downloads. The kit is moenarch-games/kit-characters' (https://github.com/moenarch-games/kit-characters/blob/main/kits/toy-people.md#the-page).
import path from "node:path";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { pageHeadTags } from "./pages-head.js";

export const TOY_PAGE_RELEASE = "toy-people";
export type ToyPageData = { base: string; files: Record<string, string>; descriptor: string; catalogues: Record<string, string>; sockets: Record<string, string>; bytes: number };

/**
 * Copy the downloads the page shows from `<source>/toy-people/` into `outDir` and write `data.json`; without a release yet `data.json` is null and the page
 * says so. The wardrobe stays out: the page dresses nobody anew.
 */
export async function writeToyPeopleData({ outDir, source }: { outDir: string; source?: string }): Promise<boolean> {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(path.join(outDir, "kit"), { recursive: true });
  const from = source && path.join(source, TOY_PAGE_RELEASE), index = from ? await readFile(path.join(from, `${TOY_PAGE_RELEASE}.index.json`), "utf8").catch(() => undefined) : undefined;
  if (!from || !index) { await writeFile(path.join(outDir, "data.json"), "null\n"); return false; }
  const { entries } = JSON.parse(index) as { entries: { key: string; variant: string; files: string[]; textures: string[]; bytes: number }[] };
  const data: ToyPageData = { base: "kit/", files: {}, descriptor: "", catalogues: {}, sockets: {}, bytes: 0 }, copied = new Set<string>();
  for (const { key, variant, files, textures } of entries) {
    if (key === `${TOY_PAGE_RELEASE}.wardrobe`) continue;
    for (const file of [...files, ...textures]) {
      if (path.basename(file) !== file) throw new Error(`${TOY_PAGE_RELEASE} lists the file ${file}`);
      if (!copied.has(file)) await copyFile(path.join(from, file), path.join(outDir, "kit", file));
      copied.add(file);
      const skeleton = /\.clips\.(\w+)$/.exec(key)?.[1];
      if (file.endsWith(".glb")) data.files[`${key}/${variant}`] = file;
      else if (file.endsWith(".animation-catalogue.json")) data.catalogues[skeleton!] = file;
      else if (file.endsWith(".humanoid-sockets.json")) data.sockets[skeleton!] = file;
      else if (file.endsWith(`.${TOY_PAGE_RELEASE}.json`)) data.descriptor = file;
    }
  }
  if (!data.descriptor || !Object.keys(data.catalogues).length) throw new Error(`${TOY_PAGE_RELEASE} has no descriptor or no animation-catalogue among its downloads`);
  await writeFile(path.join(outDir, "data.json"), `${JSON.stringify(data)}\n`);
  return true;
}

const DESCRIPTION = "Meet the cartoon people of the zoo, the farm and the raids, watch them work and play, and fill a park with three hundred of them.";

/** Static shell of the page; `src/browser/toy-people.ts` fills it from `data.json`. */
export function renderToyPeopleHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Toy people · asset-tooling</title>
  <meta name="description" content="${DESCRIPTION}">
  ${pageHeadTags({ title: "Toy people · asset-tooling", description: DESCRIPTION, path: "toy-people/" })}
  <style>
    :root { color-scheme: light; --paper: #fbf6e8; --ink: #33291f; --muted: #75685a; --line: #dccfb4; --accent: #c8452f; --leaf: #4f7a4c; font-family: ui-rounded, "Nunito", "Segoe UI", system-ui, sans-serif; }
    * { box-sizing: border-box; }
    html, body { height: 100%; margin: 0; }
    body { background: var(--paper); color: var(--ink); line-height: 1.45; display: grid; grid-template-columns: minmax(0, 1fr) 380px; }
    a { color: var(--accent); }
    [hidden] { display: none !important; }
    #stage { position: relative; min-height: 0; overflow: hidden; background: #b7dcef; }
    canvas { display: block; width: 100%; height: 100%; touch-action: pan-y; cursor: grab; }
    canvas:active { cursor: grabbing; }
    #status { position: absolute; inset: 0; display: grid; place-items: center; padding: 24px; text-align: center; pointer-events: none; font-size: 1.05rem; }
    #now { position: absolute; left: 18px; top: 16px; right: 18px; pointer-events: none; }
    #now strong { display: block; font-size: 1.5rem; line-height: 1.15; }
    #now span { font-size: .95rem; font-variant-numeric: tabular-nums; }
    aside { border-left: 1px solid var(--line); display: flex; flex-direction: column; min-height: 0; }
    header { padding: 14px 18px 4px; }
    h1 { font-size: 1.5rem; line-height: 1.15; margin: 2px 0 6px; }
    h2 { font-size: .9rem; margin: 18px 0 8px; font-weight: 700; }
    .back { font-size: .92rem; display: inline-block; padding: 4px 0; }
    .scroll { overflow-y: auto; padding: 0 18px 24px; flex: 1; min-height: 0; }
    .row { display: flex; flex-wrap: wrap; gap: 6px; }
    button { font: inherit; font-size: .92rem; color: var(--ink); background: #fff; border: 1px solid var(--line); border-radius: 999px; padding: 6px 13px; cursor: pointer; }
    button:hover { border-color: var(--muted); }
    button[aria-pressed="true"] { background: var(--leaf); border-color: var(--leaf); color: #fff; }
    :is(button, canvas, a):focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
    .note { color: var(--muted); font-size: .9rem; margin: 8px 0 0; }
    @media (pointer: coarse) { button { min-height: 42px; } }
    @media (max-width: 820px) {
      html, body { height: auto; } body { display: block; }
      #stage { position: sticky; top: 0; z-index: 2; height: 52vh; height: 52svh; border-bottom: 1px solid var(--line); }
      aside { border-left: 0; } .scroll { overflow: visible; } #now strong { font-size: 1.2rem; }
    }
  </style>
</head>
<body>
  <main id="stage">
    <canvas id="view" tabindex="0" aria-label="A toy person playing a clip. Drag or use the arrow keys to turn the view, plus and minus to zoom."></canvas>
    <div id="status" role="status">Waking everybody up…</div>
    <div id="now" hidden><strong id="name"></strong><span id="line"></span></div>
  </main>
  <aside>
    <header>
      <a class="back" href="../">← Back to gallery</a>
      <h1>Toy people</h1>
      <div class="row">
        <button type="button" id="one" aria-pressed="true">One of them</button>
        <button type="button" id="park" aria-pressed="false">A park with 300</button>
      </div>
    </header>
    <div class="scroll" id="panel" hidden>
      <div id="person">
        <div id="people"></div>
        <h2>Look</h2>
        <div class="row">
          <button type="button" id="dress">Other colours</button>
          <button type="button" id="own">Their own colours</button>
          <button type="button" id="wire" aria-pressed="false">Wireframe</button>
        </div>
        <div class="row" id="levels" style="margin-top:6px"></div>
        <div id="clips"></div>
      </div>
      <div id="crowd" hidden>
        <p class="note">Everybody is a model of the kit with other colours, in one draw call per model. They walk at the speed their feet go.</p>
        <p class="note" id="cost"></p>
      </div>
      <p class="note" id="links"></p>
    </div>
  </aside>
  <script type="module" src="app.js"></script>
</body>
</html>
`;
}
