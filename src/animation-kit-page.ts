// The Animation kit page, dist/pages/animations/ from scripts/build-catalog-pages.ts: every clip of an animation kit on its
// mannequin, or on the kit's own animals, over moving ground. It is made from a kit's own downloads and catalogue (src/animation-catalogue.ts), so another
// kit is another entry of `ANIMATION_KITS`. Contract: docs/humanoid-animations.md#the-page.
import path from "node:path";
import { copyFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { pageHeadTags } from "./pages-head.js";

/** The kits the page shows, a tab each: the release of moenarch-games/kit-characters, its name on the page and the guide that explains it. */
export const ANIMATION_KITS = [
  { id: "people", label: "People", release: "humanoid-animations", docs: "https://github.com/moritzbrantner/asset-tooling/blob/main/docs/humanoid-animations.md" },
  { id: "animals", label: "Animals", release: "animal-animations", docs: "https://github.com/moenarch-games/kit-characters/blob/main/kits/animal-animations.md" },
] as const;

export type AnimationKitEntry = { id: string; label: string; release: string; docs: string; base: string; files: Record<string, { file: string; bytes: number }>; figures: string[]; catalogue: string;
  /** Per figure the entry that is its model, its name on the page, and its own catalogue where the figures do not share one. */
  models: Record<string, string>; labels: Record<string, string>; catalogues: Record<string, string>;
};

/**
 * Copy the downloads of each kit found under `<source>/<release>/` (its `<release>.index.json` and the files it lists) into
 * `outDir` and write `kits.json`. A kit without a release yet is left out; with none the page says so.
 */
export async function writeAnimationKitData({ outDir, source }: { outDir: string; source?: string }): Promise<string[]> {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  const kits: AnimationKitEntry[] = [];
  for (const kit of source ? ANIMATION_KITS : []) {
    const from = path.join(source!, kit.release), index = await readFile(path.join(from, `${kit.release}.index.json`), "utf8").catch(() => undefined);
    if (!index) continue;
    const { entries } = JSON.parse(index) as { entries: { key: string; variant: string; files: string[]; name?: string; label?: string }[] };
    const cataloguesOf = (entry: { files: string[] }) => entry.files.find((file) => file.endsWith(".animation-catalogue.json"));
    const files: AnimationKitEntry["files"] = {}, base = `kits/${kit.id}/`;
    let catalogue: string | undefined;
    await mkdir(path.join(outDir, base), { recursive: true });
    for (const entry of entries) for (const file of entry.files) {
      if (path.basename(file) !== file) throw new Error(`${kit.release} lists the file ${file}`);
      await copyFile(path.join(from, file), path.join(outDir, base, file));
      if (file.endsWith(".glb")) files[`${entry.key}/${entry.variant}`] = { file, bytes: (await stat(path.join(from, file))).size };
      if (file.endsWith(".animation-catalogue.json")) catalogue = file;
    }
    if (!catalogue) throw new Error(`${kit.release} has no animation-catalogue among its downloads`);
    // A kit's figures are its mannequins, or, where it has none, the entries that bring their own catalogue: the animals.
    const mannequins = entries.filter(({ key }) => key === `${kit.release}.mannequin`), shown = mannequins.length ? mannequins : entries.filter(cataloguesOf);
    const named = shown.map((entry) => ({ entry, name: entry.name ?? entry.variant })), of = (value: (each: (typeof named)[number]) => string) => Object.fromEntries(named.map((each) => [each.name, value(each)]));
    kits.push({ ...kit, base, files, catalogue, figures: named.map(({ name }) => name), models: of(({ entry }) => `${entry.key}/${entry.variant}`),
      labels: of(({ entry, name }) => entry.label ?? name[0]!.toUpperCase() + name.slice(1)), catalogues: mannequins.length ? {} : of(({ entry }) => cataloguesOf(entry)!) });
  }
  await writeFile(path.join(outDir, "kits.json"), `${JSON.stringify(kits)}\n`);
  return kits.map(({ id }) => id);
}

/** three.js's Basis transcoder beside the page: the animals' textures are KTX2. */
export async function copyBasisTranscoder(outDir: string) {
  const from = path.join(path.dirname(fileURLToPath(import.meta.resolve("three"))), "../examples/jsm/libs/basis");
  await mkdir(path.join(outDir, "basis"), { recursive: true });
  for (const file of ["basis_transcoder.js", "basis_transcoder.wasm"]) await copyFile(path.join(from, file), path.join(outDir, "basis", file));
}

const DESCRIPTION = "Play every clip of the animation kits, for people and for animals, over moving ground, blend from standing to full speed, and download what you need.";

/** Static shell of the page; `src/browser/animation-kit.ts` fills it from `kits.json` and the kit's catalogue. */
export function renderAnimationKitHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Animation kit · asset-tooling</title>
  <meta name="description" content="${DESCRIPTION}">
  ${pageHeadTags({ title: "Animation kit · asset-tooling", description: DESCRIPTION, path: "animations/" })}
  <style>
    :root { color-scheme: dark; --bench: #1c1f24; --panel: #25292f; --line: #3b414a; --ink: #e9ebee; --muted: #a4abb5; --left: #6fa8d0; --right: #dd9a5c; --accent: #e0b04b; font-family: ui-sans-serif, system-ui, sans-serif; }
    * { box-sizing: border-box; }
    html, body { height: 100%; margin: 0; }
    body { background: var(--bench); color: var(--ink); line-height: 1.4; display: grid; grid-template-columns: minmax(0, 1fr) 400px; }
    a { color: var(--accent); }
    [hidden] { display: none !important; }
    #stage { position: relative; min-height: 0; overflow: hidden; }
    canvas { display: block; width: 100%; height: 100%; touch-action: pan-y; cursor: grab; }
    canvas:active { cursor: grabbing; }
    #status { position: absolute; inset: 0; display: grid; place-items: center; padding: 24px; text-align: center; pointer-events: none; }
    #now { position: absolute; left: 16px; top: 14px; right: 16px; pointer-events: none; text-shadow: 0 1px 3px #000a; }
    #now strong { display: block; font-size: 1.25rem; overflow-wrap: anywhere; }
    #now span { color: var(--muted); font-size: .92rem; font-variant-numeric: tabular-nums; }
    #transport { position: absolute; left: 0; right: 0; bottom: 0; padding: 12px 16px 14px; display: grid; gap: 8px; background: linear-gradient(transparent, #14161ae0 35%); }
    #contacts { display: grid; grid-template-columns: 44px minmax(0, 1fr); gap: 3px 8px; align-items: center; font-size: .78rem; color: var(--muted); }
    .track { position: relative; height: 9px; border-radius: 3px; background: #ffffff1c; overflow: hidden; }
    .track i { position: absolute; top: 0; bottom: 0; border-radius: 3px; }
    .track.events { height: 15px; overflow: visible; background: none; }
    .track.events b { position: absolute; top: 0; width: 2px; height: 15px; background: var(--accent); }
    .controls { display: flex; gap: 8px; align-items: center; }
    .controls input[type="range"] { flex: 1; min-width: 60px; }
    aside { background: var(--panel); border-left: 1px solid var(--line); display: flex; flex-direction: column; min-height: 0; }
    .scroll { overflow-y: auto; padding: 0 16px 24px; flex: 1; min-height: 0; }
    header { padding: 14px 16px 10px; }
    h1 { font-size: 1.35rem; line-height: 1.15; margin: 2px 0 0; }
    h2 { font-size: .82rem; margin: 18px 0 8px; color: var(--muted); font-weight: 600; }
    .back { font-size: .9rem; display: inline-block; padding: 4px 0; }
    .row { display: flex; flex-wrap: wrap; gap: 6px; }
    button, select, input[type="search"] { font: inherit; font-size: .92rem; color: var(--ink); background: var(--bench); border: 1px solid var(--line); border-radius: 6px; padding: 6px 11px; }
    button { cursor: pointer; }
    button:hover { border-color: var(--muted); }
    button[aria-pressed="true"], button[aria-selected="true"], button[aria-current="true"] { background: var(--accent); border-color: var(--accent); color: #231a05; }
    :is(button, input, select, canvas, a, summary):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    input[type="search"] { width: 100%; }
    input[type="range"] { accent-color: var(--accent); }
    #figures select { width: 100%; }
    #speed { width: 100%; margin: 6px 0 2px; }
    #marks { position: relative; height: 72px; font-size: .74rem; color: var(--muted); }
    #marks span { position: absolute; transform: translateX(-50%); text-align: center; white-space: nowrap; border-top: 5px solid var(--line); padding-top: 1px; }
    #marks span:first-child { transform: none; text-align: left; }
    #marks span:last-child { transform: translateX(-100%); text-align: right; }
    #clips { display: grid; gap: 2px; }
    #clips button { display: flex; justify-content: space-between; gap: 10px; text-align: left; border-color: transparent; background: none; width: 100%; padding: 7px 10px; }
    #clips button:hover { background: var(--bench); }
    #clips button[aria-current="true"] { background: var(--accent); }
    #clips button span { color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
    #clips button[aria-current="true"] span { color: inherit; }
    #clips h3 { font-size: .82rem; font-weight: 600; color: var(--muted); margin: 14px 0 2px; }
    dl { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 4px 10px; margin: 0; font-size: .9rem; }
    dt { color: var(--muted); } dd { margin: 0; overflow-wrap: anywhere; }
    .note { color: var(--muted); font-size: .88rem; margin: 6px 0 0; }
    code { font-family: ui-monospace, monospace; font-size: .86em; }
    .check { display: inline-flex; gap: 8px; align-items: center; font-size: .92rem; }
    @media (pointer: coarse) { button, select, input[type="search"] { min-height: 42px; } input[type="range"] { min-height: 34px; } }
    @media (max-width: 820px) {
      html, body { height: auto; } body { display: block; }
      #stage { position: sticky; top: 0; z-index: 2; height: 52vh; height: 52svh; border-bottom: 1px solid var(--line); background: var(--bench); }
      aside { border-left: 0; } #families { flex-wrap: nowrap; overflow-x: auto; padding-bottom: 6px; } #families button { flex: none; } .scroll { overflow: visible; } header { padding-top: 10px; }
      #now strong { font-size: 1.05rem; }
    }
    @media (prefers-reduced-motion: reduce) { * { scroll-behavior: auto; } }
  </style>
</head>
<body>
  <main id="stage">
    <canvas id="view" tabindex="0" aria-label="The figure playing the clip. Drag or use the arrow keys to turn it, plus and minus to zoom."></canvas>
    <div id="status" role="status">Loading the kit…</div>
    <div id="now" hidden><strong id="clip-name"></strong><span id="clip-line"></span></div>
    <div id="transport" hidden>
      <div id="contacts"></div>
      <div class="controls">
        <button type="button" id="play" aria-pressed="true">Pause</button>
        <input type="range" id="scrub" min="0" max="1" step="0.001" value="0" aria-label="Time in the clip">
        <select id="rate" aria-label="Playback speed"><option value="0.25">¼×</option><option value="0.5">½×</option><option value="1" selected>1×</option><option value="1.5">1½×</option></select>
      </div>
    </div>
  </main>
  <aside>
    <header>
      <a class="back" href="../">← Back to gallery</a>
      <h1>Animation kit</h1>
      <div class="row" id="kits" role="tablist" aria-label="Kits" hidden></div>
    </header>
    <div class="scroll" id="panel" hidden>
      <h2>Figure</h2>
      <div class="row" id="figures"></div>
      <section id="gait-section">
        <h2 id="speed-label">From standing to sprinting</h2>
        <input type="range" id="speed" min="0" max="1" step="0.01" value="0" aria-labelledby="speed-label">
        <div id="marks" aria-hidden="true"></div>
        <p class="note" id="mix"></p>
      </section>
      <section id="detail-section" hidden>
        <h2>This clip</h2>
        <dl id="detail"></dl>
        <p class="note"><label class="check" id="over-label" hidden><input type="checkbox" id="over"> Play it over a walk</label></p>
        <p class="note" id="links"></p>
      </section>
      <h2><label for="search">Find a clip</label></h2>
      <input type="search" id="search" placeholder="walk, dig, sit, hammer…" autocomplete="off">
      <div class="row" id="families" style="margin-top:8px"></div>
      <div id="clips"></div>
      <p class="note" id="none" hidden>No clip has that word. Try another, or pick a family.</p>
    </div>
  </aside>
  <script type="module" src="app.js"></script>
</body>
</html>
`;
}
