// The feedback kits preview (#144), dist/pages/workbench/feedback-kits/ from scripts/build-catalog-pages.ts: every kit of
// the rolling feedback-kits release played at an exact time, with restart, stop, intensity, reduced-motion, visual and
// audio controls. The data is a fresh build of that release (about two seconds, no third-party tool), so the page shows
// the current recipe. Semantics: src/feedback-kit-preview.ts; contract: docs/feedback-kits.md#preview.
import path from "node:path";
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { buildFeedbackKits, FEEDBACK_KITS_DESCRIPTOR_FILE } from "../scripts/build-feedback-kits.ts";
import { pageHeadTags } from "./pages-head.js";

/** Writes the page shell, its client bundle (`app.js`), the descriptor and every kit's atlas, still and cue (`kits/`). */
export async function writeFeedbackKitsPage({ repositoryRoot, outDir }: { repositoryRoot: string; outDir: string }) {
  const work = await mkdtemp(path.join(tmpdir(), "feedback-kits-page-"));
  try {
    const built = await buildFeedbackKits({ outDir: work });
    await rm(outDir, { recursive: true, force: true });
    await mkdir(path.join(outDir, "kits"), { recursive: true });
    await copyFile(path.join(work, FEEDBACK_KITS_DESCRIPTOR_FILE), path.join(outDir, "kits", FEEDBACK_KITS_DESCRIPTOR_FILE));
    for (const file of await readdir(path.join(work, "review"))) {
      if (file !== "sheet.png") await copyFile(path.join(work, "review", file), path.join(outDir, "kits", file));
    }
    await writeFile(path.join(outDir, "index.html"), renderFeedbackKitsHtml(), "utf8");
    const build = await Bun.build({
      entrypoints: [path.join(repositoryRoot, "src", "browser", "feedback-kits.ts")],
      outdir: outDir, target: "browser", format: "esm", splitting: false, minify: true, sourcemap: "none", naming: "app.js",
    });
    if (!build.success) throw new Error("feedback kits preview bundle failed:\n" + build.logs.map((log) => log.message).join("\n"));
    return { kits: built.descriptor.kits.length };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Static shell of the page; `src/browser/feedback-kits.ts` fills it from `kits/feedback-kits.descriptor.json`. */
export function renderFeedbackKitsHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Feedback kits · asset-tooling</title>
  <meta name="description" content="Play the coordinated feedback kits at an exact time, with their sounds, intensities and reduced-motion stills.">
  ${pageHeadTags({ title: "Feedback kits · asset-tooling", description: "Play the coordinated feedback kits at an exact time, with their sounds, intensities and reduced-motion stills.", path: "workbench/feedback-kits/" })}
  <style>
    :root { color-scheme: dark; --bench: #1d1f24; --panel: #272a31; --line: #3d414b; --ink: #e9e6dc; --muted: #a3a29a; --accent: #d9a441; font-family: ui-sans-serif, system-ui, sans-serif; }
    * { box-sizing: border-box; }
    html, body { height: 100%; margin: 0; }
    body { background: var(--bench); color: var(--ink); line-height: 1.35; display: grid; grid-template-columns: minmax(0, 1fr) 380px; }
    a { color: var(--accent); }
    #stage { position: relative; min-height: 0; display: grid; grid-template-rows: minmax(0, 1fr) auto; }
    canvas { display: block; width: 100%; height: 100%; image-rendering: pixelated; }
    #accepted { position: absolute; left: 16px; top: 16px; font-size: .95rem; color: var(--muted); }
    #timeline { display: grid; grid-template-columns: auto minmax(0, 1fr) 84px; align-items: center; gap: 10px; padding: 12px 16px; border-top: 1px solid var(--line); background: var(--panel); }
    #timeline input { width: 100%; accent-color: var(--accent); margin: 0; }
    #timeline output { text-align: right; font-variant-numeric: tabular-nums; color: var(--muted); }
    aside { background: var(--panel); border-left: 1px solid var(--line); overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 18px; }
    h1 { font-size: 1.4rem; line-height: 1.1; margin: 0; }
    h2 { font-size: .95rem; margin: 0 0 8px; color: var(--accent); }
    .note { color: var(--muted); font-size: .875rem; margin: 4px 0 0; }
    .row { display: flex; flex-wrap: wrap; gap: 6px; }
    button { font: inherit; font-size: .9rem; color: var(--ink); background: var(--panel); border: 1px solid var(--line); border-radius: 4px; padding: 5px 10px; cursor: pointer; }
    button:hover:not(:disabled) { border-color: var(--muted); }
    button:disabled { opacity: .5; cursor: default; }
    button[aria-pressed="true"] { background: var(--accent); border-color: var(--accent); color: #221a08; }
    button:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 10px; margin: 0; font-size: .85rem; }
    dt { color: var(--muted); } dd { margin: 0; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
    .back { display: inline-block; margin-bottom: 6px; padding: 8px 0; }
    @media (pointer: coarse) { button, select, input:not([type="checkbox"]) { min-height: 40px; } }
    @media (max-width: 760px) { body { grid-template-columns: minmax(0, 1fr); grid-template-rows: 50vh minmax(0, 1fr); } aside { border-left: 0; border-top: 1px solid var(--line); } }
  </style>
</head>
<body>
  <main id="stage">
    <canvas id="view" aria-label="Feedback kit preview"></canvas>
    <p id="accepted" role="status">Loading the kits…</p>
    <div id="timeline" role="group" aria-label="Time after the accepted event">
      <label for="time">Time</label>
      <input id="time" type="range" min="0" max="1000" step="1" value="0">
      <output id="time-value" for="time">0 ms</output>
    </div>
  </main>
  <aside>
    <header>
      <a class="back" href="../../">← Back to gallery</a>
      <h1>Feedback kits</h1>
      <p class="note">Each kit is a cosmetic response to an event the game or UI has already accepted. Trigger one, scrub to an exact time, or fire a burst to see the kit's concurrency limit.</p>
    </header>
    <section><h2>Kit</h2><div class="row" id="kits"></div><p class="note" id="consumer"></p></section>
    <section>
      <h2>Playback</h2>
      <div class="row">
        <button type="button" id="trigger">Trigger</button>
        <button type="button" id="restart">Restart</button>
        <button type="button" id="stop">Stop</button>
        <button type="button" id="play">Play from here</button>
        <button type="button" id="burst">Burst of 8</button>
      </div>
      <p class="note">Restart replays one event from 0 ms. Stop silences and holds the current time; the slider then shows any exact time without sound, and Play from here continues from it.</p>
    </section>
    <section>
      <h2>Options</h2>
      <div class="row">
        <button type="button" id="intensity-strong" aria-pressed="true">Strong</button>
        <button type="button" id="intensity-subtle" aria-pressed="false">Subtle</button>
      </div>
      <div class="row" style="margin-top:6px">
        <button type="button" id="visual" aria-pressed="true">Visual</button>
        <button type="button" id="reduced-motion" aria-pressed="false">Reduced motion</button>
        <button type="button" id="audio" aria-pressed="false">Sound</button>
      </div>
      <p class="note">Sound stays off until you turn it on. With every option off, the line at the top left still reports each accepted event.</p>
      <div class="row" style="margin-top:6px">
        <button type="button" id="zoom-2" aria-pressed="false">2×</button>
        <button type="button" id="zoom-4" aria-pressed="true">4×</button>
        <button type="button" id="zoom-8" aria-pressed="false">8×</button>
      </div>
    </section>
    <section><h2>Variant</h2><dl id="facts"></dl>
      <p class="note">The kits are deterministic and use no randomness, so there is no seed; the recipe hash identifies the build.</p>
    </section>
  </aside>
  <script type="module" src="app.js"></script>
</body>
</html>
`;
}
