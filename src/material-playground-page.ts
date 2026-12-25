// Material playground (#860, docs/procedural-materials.md#playground): the page shell and its browser bundles. Written to
// dist/pages/workbench/materials/ by scripts/build-catalog-pages.ts and served locally, with the current textures and
// the fetched bundles beside it, by scripts/material-playground.ts.
import path from "node:path";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { presetLibrary, resolveMaterialPreset } from "./procedural-material-presets.ts";
import { normalizeMaterialRecipe } from "./procedural-material-layers.ts";
import { MATERIAL_STYLE_REFERENCES, styleReferenceFile } from "./procedural-material-style-references.ts";
import { normalizeFitReferenceDescriptor } from "./procedural-material-fit.ts";
import { parseRgba8Image } from "./image-rgba8.ts";
import { sha256Bytes } from "./hash.ts";
import { encodePngImage } from "../scripts/build-procedural-material.ts";
import { pageHeadTags } from "./pages-head.js";

/**
 * Writes `index.html`, `app.js`, `worker.js`, `presets.json` (every shipped preset, effective), `preset-documents.json`
 * (the same presets as written, derived ones with their parent pins and overrides, #878), `recipes.json`, the Basis
 * transcoder and the style references (#879, `style/`) into `outDir`.
 */
export async function writeMaterialPlaygroundPage({ repositoryRoot, outDir }: { repositoryRoot: string; outDir: string }) {
  await mkdir(path.join(outDir, "basis"), { recursive: true });
  await writeFile(path.join(outDir, "index.html"), renderMaterialPlaygroundHtml(), "utf8");
  for (const [entry, naming] of [["material-playground.ts", "app.js"], ["material-playground-worker.ts", "worker.js"]] as const) {
    const build = await Bun.build({
      entrypoints: [path.join(repositoryRoot, "src", "browser", entry)],
      outdir: outDir, target: "browser", format: "esm", splitting: false, minify: true, sourcemap: "none", naming,
    });
    if (!build.success) throw new Error(`material playground ${naming} failed:\n` + build.logs.map((log) => log.message).join("\n"));
  }
  const presetDir = path.join(repositoryRoot, "examples", "procedural-materials", "presets");
  const documents = [];
  for (const file of (await readdir(presetDir)).filter((f) => f.endsWith(".json")).sort()) documents.push(JSON.parse(await readFile(path.join(presetDir, file), "utf8")));
  const library = presetLibrary(documents);
  const presets = documents.map((doc) => resolveMaterialPreset(doc, library).preset);
  await writeFile(path.join(outDir, "presets.json"), JSON.stringify(presets) + "\n", "utf8");
  await writeFile(path.join(outDir, "preset-documents.json"), JSON.stringify(documents) + "\n", "utf8");
  // Layered recipes (#877); a recipe that reads a saved guide needs the CLI, which verifies the guide file.
  const recipeDir = path.join(repositoryRoot, "examples", "procedural-materials", "recipes");
  const recipes = [];
  for (const file of (await readdir(recipeDir)).filter((f) => f.endsWith(".json")).sort()) {
    const recipe = normalizeMaterialRecipe(JSON.parse(await readFile(path.join(recipeDir, file), "utf8")));
    if (!Object.keys(recipe.guides).length) recipes.push(recipe);
  }
  await writeFile(path.join(outDir, "recipes.json"), JSON.stringify(recipes) + "\n", "utf8");
  await writeMaterialFits(repositoryRoot, path.join(outDir, "fits"), library);
  const basis = path.join(repositoryRoot, "node_modules", "three", "examples", "jsm", "libs", "basis");
  for (const file of ["basis_transcoder.js", "basis_transcoder.wasm"]) await copyFile(path.join(basis, file), path.join(outDir, "basis", file));
  // The existing review captures the comparison can show beside it (#879), copied as they are from review/.
  await mkdir(path.join(outDir, "style"), { recursive: true });
  for (const reference of MATERIAL_STYLE_REFERENCES) await copyFile(path.join(repositoryRoot, reference.file), path.join(outDir, "style", styleReferenceFile(reference)));
}

/**
 * Reference-guided fits (#882): `fits/fits.json` lists each fit reference (its descriptor, the family of the presets
 * fitted to it and the files below) and each committed fit report; the reference images go beside it as the pinned
 * `rgba8+json` files the fit read (the Studio measures the candidate on screen with them) and as PNGs for the baseline
 * view (`<id>.baseColor.png`, `<id>.normal.png`). Every image is checked against its pin first.
 */
async function writeMaterialFits(repositoryRoot: string, outDir: string, library: ReadonlyMap<string, unknown>) {
  const fitDir = path.join(repositoryRoot, "examples", "procedural-materials", "fits");
  const files = (await readdir(fitDir).catch(() => [] as string[])).sort();
  const reports = [];
  for (const file of files.filter((f) => f.endsWith(".report.json"))) reports.push(JSON.parse(await readFile(path.join(fitDir, file), "utf8")));
  await mkdir(outDir, { recursive: true });
  const references = [];
  const referenceDir = path.join(fitDir, "references");
  for (const file of (await readdir(referenceDir).catch(() => [] as string[])).filter((f) => f.endsWith(".json") && !f.endsWith(".rgba8.json")).sort()) {
    const descriptor = normalizeFitReferenceDescriptor(JSON.parse(await readFile(path.join(referenceDir, file), "utf8")));
    const images: Record<"surface" | "detail", Uint8Array> = { surface: new Uint8Array(), detail: new Uint8Array() };
    for (const key of ["surface", "detail"] as const) {
      const pin = descriptor[key], bytes = await readFile(path.join(referenceDir, pin.file));
      if (bytes.length !== pin.byteLength || sha256Bytes(bytes) !== pin.sha256) throw new Error(`fit reference ${pin.file} does not match its pin`);
      images[key] = parseRgba8Image(bytes, { width: descriptor.size, height: descriptor.size }).pixels;
      await writeFile(path.join(outDir, pin.file), bytes);
    }
    const colour = Uint8Array.from(images.surface), normal = Uint8Array.from(images.detail);
    for (let i = 3; i < colour.length; i += 4) colour[i] = normal[i] = 255;
    await writeFile(path.join(outDir, `${descriptor.id}.baseColor.png`), encodePngImage(descriptor.size, descriptor.size, colour, true));
    await writeFile(path.join(outDir, `${descriptor.id}.normal.png`), encodePngImage(descriptor.size, descriptor.size, normal, false));
    const fitted = reports.filter((r) => r.inputs.reference.id === descriptor.id);
    const start = fitted[0] ? resolveMaterialPreset(library.get(fitted[0].inputs.start.id), library).preset : undefined;
    references.push({ descriptor, family: start?.family ?? null, files: { baseColor: `${descriptor.id}.baseColor.png`, normal: `${descriptor.id}.normal.png` } });
  }
  await writeFile(path.join(outDir, "fits.json"), JSON.stringify({ references, reports }) + "\n", "utf8");
}

/** Static shell; `src/browser/material-playground.ts` fills the controls. */
export function renderMaterialPlaygroundHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Material Studio · asset-tooling</title>
  <meta name="description" content="Seeded procedural material textures: adjust a generator, compare it lit beside the current texture and export its preset.">
  ${pageHeadTags({ title: "Material Studio · asset-tooling", description: "Seeded procedural material textures: adjust a generator, compare it lit beside the current texture and export its preset.", path: "workbench/materials/" })}
  <style>
    :root { color-scheme: dark; --bench: #1b1d1a; --panel: #252722; --line: #3d4038; --ink: #ece7d8; --muted: #a6a492; --accent: #d9a441; --bad: #ef8a6f; font-family: ui-sans-serif, system-ui, sans-serif; }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    html, body { margin: 0; height: 100%; background: var(--bench); color: var(--ink); }
    body { display: grid; grid-template-columns: minmax(0, 1fr) 380px; height: 100vh; }
    body.sheet { display: block; height: auto; background: #20221e; }
    #stage { display: grid; grid-template-rows: minmax(0, 1fr) auto; min-width: 0; min-height: 0; }
    #view { position: relative; min-height: 0; }
    #view canvas { display: block; width: 100%; height: 100%; }
    .tag { position: absolute; top: 10px; padding: 3px 8px; border-radius: 4px; background: rgb(0 0 0 / .55); font-size: .82rem; pointer-events: none; }
    #tag-current { left: 10px; } #tag-procedural { right: 10px; }
    #note { position: absolute; bottom: 10px; left: 10px; right: 10px; font-size: .82rem; color: var(--muted); pointer-events: none; text-shadow: 0 1px 2px #000; }
    #flat { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; padding: 10px; border-top: 1px solid var(--line); background: var(--panel); }
    #flat figure { margin: 0; } #flat figcaption { font-size: .78rem; color: var(--muted); padding-bottom: 4px; }
    #divider { position: absolute; top: 0; bottom: 0; width: 14px; margin-left: -7px; cursor: ew-resize; touch-action: none; }
    #divider::after { content: ""; position: absolute; top: 0; bottom: 0; left: 6px; width: 2px; background: var(--accent); box-shadow: 0 0 3px #000; }
    #style-ref { position: absolute; right: 10px; bottom: 34px; width: min(34%, 420px); margin: 0; background: rgb(0 0 0 / .6); border: 1px solid var(--line); border-radius: 4px; padding: 4px; }
    #style-ref.large { width: min(70%, 960px); } #style-ref img { display: block; width: 100%; cursor: zoom-in; } #style-ref.large img { cursor: zoom-out; }
    #style-ref figcaption { font-size: .72rem; color: var(--muted); padding-top: 3px; }
    #flat canvas.texels { image-rendering: pixelated; }
    #flat canvas { display: block; width: 100%; height: 180px; object-fit: cover; image-rendering: auto; border: 1px solid var(--line); background: #000; }
    aside { background: var(--panel); border-left: 1px solid var(--line); padding: 14px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; }
    h1 { font-size: 1.2rem; margin: 0; } nav { font-size: .85rem; display: flex; gap: 12px; } a { color: var(--accent); }
    fieldset { border: 0; border-top: 1px solid var(--line); margin: 0; padding: 8px 0 0; display: grid; grid-template-columns: 8.5rem minmax(0, 1fr); gap: 5px 8px; align-items: center; }
    legend { color: var(--accent); font-weight: 650; font-size: .88rem; padding: 0 0 4px; }
    label { font-size: .82rem; color: var(--muted); }
    .row { display: flex; gap: 6px; align-items: center; min-width: 0; }
    .row input[type="range"] { flex: 1; min-width: 0; accent-color: var(--accent); }
    .row output { font: .78rem ui-monospace, monospace; min-width: 3.2rem; text-align: right; color: var(--ink); }
    input, select, button { font: inherit; font-size: .86rem; color: var(--ink); background: var(--bench); border: 1px solid var(--line); border-radius: 4px; padding: 3px 6px; }
    input[type="number"], select { width: 100%; min-width: 0; } input[type="color"] { width: 44px; height: 26px; padding: 1px; }
    input[aria-invalid="true"] { border-color: var(--bad); }
    button { cursor: pointer; background: var(--panel); } button:hover { border-color: var(--muted); } button.primary { border-color: var(--accent); }
    .wide { grid-column: 1 / -1; } .actions { display: flex; flex-wrap: wrap; gap: 6px; }
    #status, .hint { font-size: .8rem; color: var(--muted); margin: 0; } #error { color: var(--bad); font-size: .8rem; margin: 0; }
    code { font: .76rem ui-monospace, monospace; word-break: break-all; }
    #sheet-canvas { display: block; }
    .layer { grid-column: 1 / -1; display: grid; grid-template-columns: 8.5rem minmax(0, 1fr); gap: 4px 8px; align-items: center; padding: 6px; border: 1px solid var(--line); border-radius: 4px; }
    .layer h3 { grid-column: 1 / -1; margin: 0; font-size: .84rem; display: flex; gap: 6px; align-items: center; } .layer h3 span { flex: 1; }
    .layer h3 button { padding: 0 5px; font-size: .78rem; } .layer .term { grid-column: 1 / -1; font-size: .76rem; color: var(--muted); border-top: 1px dashed var(--line); padding-top: 3px; }
    #evidence { border-top: 1px solid var(--line); padding-top: 8px; } #evidence summary { color: var(--accent); font-weight: 650; font-size: .88rem; cursor: pointer; }
    #evidence section { margin-top: 10px; } #evidence h4 { margin: 0 0 3px; font-size: .82rem; display: flex; gap: 6px; align-items: center; }
    #evidence table { width: 100%; border-collapse: collapse; font-size: .72rem; } #evidence th, #evidence td { text-align: left; padding: 1px 6px 1px 0; border-bottom: 1px solid var(--line); vertical-align: top; }
    #evidence th { color: var(--muted); font-weight: 500; } #evidence .hash { font-size: .64rem; } #evidence .verdict { font-size: .8rem; margin: 6px 0 0; } #evidence .hint { margin: 2px 0; }
    .basis { font-size: .66rem; font-weight: 500; padding: 0 6px; border-radius: 8px; } .basis-measured { background: #2f4a2c; color: #b9e0a5; } .basis-estimated { background: #4d3d1d; color: #ecc77a; } .basis-not { background: #3a3a3a; color: #c8c8c8; }
    .ok { color: #8fd27a; } .bad { color: var(--bad); font-weight: 700; }
    table.effective { width: 100%; border-collapse: collapse; font-size: .72rem; } table.effective th, table.effective td { text-align: left; padding: 1px 6px 1px 0; border-bottom: 1px solid var(--line); }
    table.effective th { color: var(--muted); font-weight: 500; } table.effective button { padding: 0 4px; font-size: .72rem; }
    .source-override { color: var(--accent); font-weight: 650; } .source-inherited { color: #9fc3e6; } .source-default { color: var(--muted); }
    input[type="number"].physical { width: 3.9rem; flex: none; padding: 2px 4px; } .unit { font-size: .72rem; color: var(--muted); } .check { display: flex; gap: 6px; align-items: center; } #density { font: .78rem ui-monospace, monospace; }
    #seeds { border-top: 1px solid var(--line); padding-top: 8px; } #seeds summary { color: var(--accent); font-weight: 650; font-size: .88rem; cursor: pointer; }
    #seeds-canvas { display: block; width: 100%; height: auto; margin-top: 6px; cursor: pointer; image-rendering: pixelated; } #seeds-cells { font-size: .74rem; color: var(--muted); padding-left: 0; list-style: none; margin: 6px 0; }
    #fit { border-top: 1px solid var(--line); padding-top: 8px; } #fit summary { color: var(--accent); font-weight: 650; font-size: .88rem; cursor: pointer; }
    #fit section { margin-top: 10px; } #fit h4 { margin: 0 0 3px; font-size: .82rem; } #fit table { width: 100%; border-collapse: collapse; font-size: .7rem; }
    #fit th, #fit td { text-align: left; padding: 1px 5px 1px 0; border-bottom: 1px solid var(--line); vertical-align: top; } #fit th { color: var(--muted); font-weight: 500; }
    #fit td.best { color: #8fd27a; font-weight: 650; } #fit .actions { margin-top: 4px; } #fit dl { font-size: .72rem; margin: 4px 0; } #fit dt { color: var(--muted); } #fit dd { margin: 0 0 3px; }
    #seeds-cells button { padding: 0 5px; font-size: .72rem; } #seeds .controls { display: grid; grid-template-columns: 5.5rem minmax(0, 1fr); gap: 4px 8px; align-items: center; margin-top: 6px; }
    @media (pointer: coarse) { button, select, input:not([type="checkbox"]) { min-height: 40px; } }
    @media (max-width: 760px) {
      body:not(.sheet) { grid-template-columns: minmax(0, 1fr); grid-template-rows: 50vh minmax(0, 1fr); }
      aside { border-left: 0; border-top: 1px solid var(--line); }
      nav a { padding: 8px 0; }
      #stage { grid-template-columns: minmax(0, 1fr); } #flat { grid-template-columns: repeat(2, minmax(0, 1fr)); padding: 6px 10px; } #flat canvas { height: 72px; }
      #flat figcaption { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .tag { max-width: calc(50% - 14px); }
    }
  </style>
</head>
<body>
  <main id="stage">
    <div id="view"><span class="tag" id="tag-current">Baseline</span><span class="tag" id="tag-procedural">Candidate</span><div id="divider" hidden></div><p id="note"></p>
      <figure id="style-ref" hidden><img id="style-img" alt="" title="Enlarge or shrink"><figcaption id="style-caption"></figcaption></figure></div>
    <div id="flat">
      <figure><figcaption id="flat-current-caption">Baseline, tiled 3×3</figcaption><canvas id="flat-current" width="768" height="768"></canvas></figure>
      <figure><figcaption id="flat-procedural-caption">Candidate, tiled 3×3</figcaption><canvas id="flat-procedural" width="768" height="768"></canvas></figure>
    </div>
  </main>
  <aside>
    <div><h1>Material Studio</h1><nav><a href="../../">← Back to gallery</a><a href="../terrain/">Terrain workbench</a></nav></div>
    <p class="hint">Pick a family and a preset or a layered recipe, move the sliders, and compare the procedural texture with the current one under the same light. Layers stack dirt, moss or wear over the base through masks you can inspect as a flat channel. Nothing here changes a released texture.</p>
    <fieldset id="material"><legend>Material</legend>
      <label for="family">Family</label><select id="family"></select>
      <label for="preset">Start from</label><select id="preset"></select>
      <label for="seed">Seed</label><div class="row"><input id="seed" type="number" min="0" max="4294967295" step="1"><button id="reseed" type="button" title="New random seed">🎲</button></div>
      <label for="size">Size</label><select id="size"></select>
      <label for="turn">Turn</label><select id="turn" title="Quarter turns of the pattern: rows along u become columns along v"></select>
      <label for="metresPerTile">Metres per tile</label><div class="row"><input id="metresPerTile" type="range" min="0.05" max="6" step="0.05"><output for="metresPerTile"></output></div>
      <label for="keepScale">Feature sizes</label><label class="check"><input id="keepScale" type="checkbox"> keep in metres when the tile changes</label>
      <label for="density">Texel density</label><output id="density"></output>
    </fieldset>
    <fieldset id="inherit"><legend>Inheritance</legend></fieldset>
    <fieldset id="params"><legend>Generator</legend></fieldset>
    <fieldset id="layers"><legend>Layers</legend></fieldset>
    <fieldset id="look"><legend>Look</legend>
      <label for="tint">Garment tint</label><select id="tint"></select>
      <label for="albedo">Colour</label><select id="albedo"><option value="game">As the game draws it</option><option value="albedo">Generator colour</option></select>
    </fieldset>
    <fieldset id="scene"><legend>Compare</legend>
      <label for="reference">Baseline</label><select id="reference"></select>
      <label for="shape">Shape</label><select id="shape"></select>
      <label for="outfit">Outfit</label><select id="outfit"></select>
      <label for="asset">Asset</label><select id="asset"><option value="all">All three crates</option><option value="crate">Crate</option><option value="crate-stack">Crate stack</option><option value="apple-crate">Apple crate</option></select>
      <label for="slots">Candidate on</label><select id="slots"><option value="wood">Boards (outpost-wood)</option><option value="timber">Frame (outpost-timber)</option><option value="both">Boards and frame</option></select>
      <label for="layout">Layout</label><select id="layout"><option value="scene">Side by side in one scene</option><option value="split">Split: same camera, each centred</option><option value="wipe">Wipe: same camera, one frame</option></select>
      <label for="wipe">Wipe position</label><div class="row"><input id="wipe" type="range" min="0" max="100" step="1"><output for="wipe"></output></div>
      <label for="style">Style reference</label><select id="style"></select>
      <div class="wide actions"><button id="capture-pair" type="button" class="primary">Capture matched pair</button></div>
      <p class="hint wide" id="capture-state" aria-live="polite"></p>
    </fieldset>
    <fieldset id="camera"><legend>Camera (shared by both sides)</legend>
      <div class="wide actions"><button id="camera-close" type="button">Close camera</button><button id="camera-game" type="button">Game camera (12 m)</button></div>
      <label for="cam-distance">Distance</label><div class="row"><input id="cam-distance" class="physical" type="number" min="0.3" max="150" step="0.1"><span class="unit">m</span><input id="cam-pitch" class="physical" type="number" min="-10" max="89" step="0.5" title="Pitch above the horizon"><span class="unit">° pitch</span></div>
      <label for="cam-yaw">Yaw · field of view</label><div class="row"><input id="cam-yaw" class="physical" type="number" min="-180" max="180" step="1"><span class="unit">°</span><input id="cam-fov" class="physical" type="number" min="10" max="90" step="1" title="Vertical field of view"><span class="unit">° fov</span></div>
    </fieldset>
    <fieldset id="light"><legend>Light (shared by both sides)</legend>
      <label for="light-preset">Setup</label><select id="light-preset"></select>
      <label for="azimuth">Sun direction</label><div class="row"><input id="azimuth" type="range" min="0" max="360" step="1"><output for="azimuth"></output></div>
      <label for="elevation">Sun height</label><div class="row"><input id="elevation" type="range" min="5" max="90" step="1"><output for="elevation"></output></div>
      <label for="intensity">Sun strength</label><div class="row"><input id="intensity" type="range" min="0" max="6" step="0.1"><output for="intensity"></output></div>
      <label for="environment">Environment</label><div class="row"><input id="environment" type="range" min="0" max="2" step="0.05"><output for="environment"></output></div>
      <label for="ambient">Sky fill</label><div class="row"><input id="ambient" type="range" min="0" max="2" step="0.05"><output for="ambient"></output></div>
      <label for="exposure">Exposure (EV)</label><div class="row"><input id="exposure" type="range" min="-3" max="3" step="0.1"><output for="exposure"></output></div>
      <label for="tone">Tone mapping</label><select id="tone"><option value="aces">ACES filmic</option><option value="agx">AgX</option><option value="neutral">Khronos neutral</option><option value="linear">None (linear, clipped)</option></select>
    </fieldset>
    <fieldset id="maps"><legend>Maps</legend>
      <label for="channel">Flat channel</label><select id="channel"></select>
      <label for="mip">Mip level</label><select id="mip"></select>
      <label for="tiles">Tiled</label><select id="tiles"><option value="3">3×3</option><option value="8">8×8</option><option value="16">16×16</option></select>
    </fieldset>
    <fieldset id="export"><legend>Export</legend>
      <div class="wide actions"><button id="download" class="primary" type="button">Download preset JSON</button><button id="save" type="button" hidden>Save to presets folder</button><button id="copy" type="button">Copy build command</button><button id="open" type="button">Open JSON…</button><input id="open-file" type="file" accept="application/json,.json" hidden></div>
      <code class="wide" id="command"></code>
    </fieldset>
    <details id="seeds"><summary>Seed variants: contact sheet</summary>
      <p class="hint">Reproducible variants that differ in one seed group only; variant 0 is the material itself. <code>build-procedural-material.ts --seeds</code> draws the same sheet to the same bytes. Click a cell to open it.</p>
      <div class="controls">
        <label for="seeds-group">Seed group</label><select id="seeds-group"></select>
        <label for="seeds-count">Variants</label><select id="seeds-count"><option>4</option><option selected>8</option><option>12</option><option>16</option></select>
        <label for="seeds-cell">Cell</label><select id="seeds-cell"><option>64</option><option selected>128</option><option>256</option></select>
      </div>
      <div class="actions"><button id="seeds-make" type="button" class="primary">Make sheet</button><button id="seeds-png" type="button" disabled>Download sheet PNG</button><button id="seeds-json" type="button" disabled>Download sheet JSON</button></div>
      <p id="seeds-state" class="hint" aria-live="polite"></p>
      <canvas id="seeds-canvas" width="1" height="1" hidden></canvas>
      <ol id="seeds-cells"></ol>
    </details>
    <details id="evidence"><summary>Evidence: validation and cost</summary>
      <p class="hint">Measures this material as <code>build-procedural-material.ts --evidence</code> does: channel hashes, tiling, normals, mip seams, negative controls and generation time are measured; GPU residency is estimated under the stated formats. Actual GPU timings are render-engine's.</p>
      <p id="evidence-state" class="hint" aria-live="polite"></p>
      <div id="evidence-body"></div>
      <div class="actions"><button id="evidence-download" type="button" disabled>Download evidence JSON</button></div>
    </details>
    <details id="fit"><summary>Reference fit: parameters fitted to a scan</summary>
      <p class="hint">A bounded, deterministic parameter search fitted a shipped preset to a licensed reference scan with explicit metrics (<code>fit-procedural-material.ts</code>). Each fit is an ordinary derived preset for review beside the manual tuning; nothing is approved automatically. Lower distances are closer; the search saw only the training half.</p>
      <p id="fit-state" class="hint" aria-live="polite"></p>
      <div id="fit-body"></div>
    </details>
    <p id="status" aria-live="polite"></p><p id="error" aria-live="polite"></p>
  </aside>
  <script type="module" src="./app.js"></script>
</body>
</html>
`;
}
