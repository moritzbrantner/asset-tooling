// Material Studio's evidence panel (#880, docs/procedural-materials.md#evidence): renders a report of
// src/procedural-material-evidence.ts as compact tables. Every section carries its basis (measured, estimated or not
// measured here), so a reader never mistakes an estimate for a measurement.
import { MIP_SEAM_ASSESSED, type MaterialEvidence, type SeamStep } from "../procedural-material-evidence.ts";

type Child = Node | string | number;
function h(tag: string, attrs: Record<string, string> = {}, ...children: Child[]) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children.map((c) => (typeof c === "number" ? String(c) : c)));
  return el;
}
const BASIS: Record<string, string> = { measured: "measured", estimated: "estimated", declared: "declared", "not measured here": "not measured here" };
const badge = (basis: string) => h("span", { class: `basis basis-${basis.split(" ")[0]}` }, BASIS[basis] ?? basis);
const ok = (pass: boolean) => h("span", { class: pass ? "ok" : "bad" }, pass ? "✓" : "✗");
const kib = (bytes: number) => bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(2)} MiB` : `${(bytes / 1024).toFixed(1)} KiB`;
const table = (head: string[], rows: Child[][]) => h("table", {}, h("thead", {}, h("tr", {}, ...head.map((c) => h("th", {}, c)))), h("tbody", {}, ...rows.map((r) => h("tr", {}, ...r.map((c) => h("td", {}, c))))));
const section = (title: string, basis: string, ...body: Child[]) => h("section", {}, h("h4", {}, title, " ", badge(basis)), ...body);
const seam = (s: SeamStep) => h("span", { title: `wrap edge ${s.seam}, interior median ${s.interiorMedian}, interior max ${s.interiorMax}` }, `${s.seam} / ${s.interiorMax}`, " ", ok(s.pass));

/** Replaces `container`'s content with the report. `ktx2Command` is the CLI command that adds the measured KTX2 section. */
export function renderEvidence(container: HTMLElement, e: MaterialEvidence, ktx2Command: string) {
  const tiling = Object.entries(e.tiling.channels as Record<string, { periodicity: { maxDiff: number; differing: number; pass: boolean }; seams: { u: SeamStep; v: SeamStep } }>);
  const mips = Object.entries(e.mips.channels as Record<string, { levels: { size: number; u: SeamStep; v: SeamStep; assessed: boolean }[]; pass: boolean }>);
  const n = e.normals;
  container.replaceChildren(
    h("p", { class: "verdict" }, ok(e.pass), ` ${e.pass ? "All checks pass" : "A check failed"} · evidence sha256 `, h("code", { title: e.evidenceSha256 }, `${e.evidenceSha256.slice(0, 16)}…`),
      h("br"), h("span", { class: "hint" }, "The CLI's ", h("code", {}, "--evidence"), " gives the same digest; timings and KTX2 bytes are outside it.")),
    section("Channel hashes", "measured", h("p", { class: "hint" }, e.hashes.algorithm),
      table(["channel", "sha256"], [...Object.entries(e.hashes.channels), ...Object.entries((e.hashes as { masks?: Record<string, string> }).masks ?? {}).map(([k, v]) => [`mask ${k}`, v] as [string, string])]
        .map(([c, v]) => [c, h("code", { class: "hash" }, v)]))),
    section("Tiling", "measured",
      h("p", { class: "hint" }, "Half a tile on, regenerated, against the tile rolled by half (max byte Δ, differing values); seam: the wrap edge's mean step / the largest interior step."),
      table(["channel", "half-tile Δ", "seam u", "seam v"], tiling.map(([c, t]) => [c, h("span", {}, `${t.periodicity.maxDiff} (${t.periodicity.differing})`, " ", ok(t.periodicity.pass)), seam(t.seams.u), seam(t.seams.v)])),
      h("p", { class: "hint" }, "Replay of the same input: ", e.replay.identical ? "identical bytes " : "DIFFERENT bytes ", ok(e.replay.identical))),
    section("Normals", "measured", table(["check", "value", ""], [
      ["unit length error", `mean ${n.unitLengthError.mean}, max ${n.unitLengthError.max} (≤ ${n.unitLengthError.tolerance})`, ok(n.unitLengthError.max <= n.unitLengthError.tolerance)],
      ["z ≤ 0 texels", n.nonPositiveZ, ok(n.nonPositiveZ === 0)],
      ["not opaque", n.translucent, ok(n.translucent === 0)],
      ["Y axis from height", `${n.yAxis.fromHeight} (declared +Y; r x ${n.yAxis.correlationX}, y ${n.yAxis.correlationY})`, ok(n.yAxis.fromHeight !== "negative")],
    ])),
    section("Mean slope", "measured", h("p", { class: "hint" }, e.meanSlope.method),
      table(["mean normal", "mean slope", "|slope| (≤ tolerance)", ""], [[e.meanSlope.meanNormal.join(", "), e.meanSlope.meanSlope.join(", "), `${e.meanSlope.magnitude} (≤ ${e.meanSlope.tolerance})`, ok(e.meanSlope.pass)]])),
    section("Class and sampling", "declared", h("p", { class: "hint" }, `From the ${e.declaration.source}; render-engine#263 reads it from the kit descriptor.`),
      table(["class", "sampling", "layout", ""], [[e.declaration.class, Object.entries(e.declaration.sampling).map(([k, v]) => `${k} ${v}`).join(", "),
        e.declaration.layout ? `${e.declaration.layout.bond} ${e.declaration.layout.elementsPerTile.join("×")} per tile` : "–", h("span", { title: e.declaration.check.problems.join("; ") }, ok(e.declaration.check.pass))]])),
    section("Self-similarity τ", "measured", h("p", { class: "hint" }, e.selfSimilarity.method),
      table(["τ", "median best NCC", "analysis", ""], [[e.selfSimilarity.tau, e.selfSimilarity.medianMaximum, `${e.selfSimilarity.analysisSize} px, ${e.selfSimilarity.probes} patches of ${e.selfSimilarity.patch} px`, "recorded"]])),
    section("Mip seams", "measured", h("p", { class: "hint" }, `2×2 box chain of each consumer texture at its shipped size; levels under ${MIP_SEAM_ASSESSED}² shown without a verdict. The encoder's own chain: CLI with --ktx2 --evidence.`),
      table(["texture", "levels", "worst seam / interior", ""], mips.map(([c, m]) => {
        const judged = m.levels.filter((l) => l.assessed), worst = judged.flatMap((l) => [l.u, l.v]).reduce((a, b) => (b.seam - b.interiorMax > a.seam - a.interiorMax ? b : a), judged[0]!.u);
        return [c, `${m.levels[0]!.size}→${m.levels.at(-1)!.size} (${judged.length} judged)`, `${worst.seam} / ${worst.interiorMax}`, ok(m.pass)];
      }))),
    section("GPU residency", "estimated", h("p", { class: "hint" }, e.residency.note),
      table(["texture", "encoding", "assumed GPU format", "bytes"], e.residency.textures.map((t) => [`${t.channel} ${t.size}²`, t.encoding, t.assumedFormat, kib(t.bytes)])),
      h("p", { class: "hint" }, `Total ${kib(e.residency.totalBytes)} · lower bound ${kib(e.residency.lowerBoundBytes)} (opaque ETC1S as BC1/ETC2 RGB) · ${kib(e.residency.uncompressedBytes)} as uncompressed RGBA8.`)),
    section("KTX2 size", "not measured here", h("p", { class: "hint" }, "The page has no KTX2 encoder. ", h("code", {}, ktx2Command), " writes the measured file sizes and the encoder's mip-chain seams into evidence.json.")),
    section("Resolutions", "measured", h("p", { class: "hint" }, "Detail lost at a smaller size: RMS byte error after box-downsampling and bilinear upsampling back. GPU residency per size is estimated."),
      table(["size", "texels/m", "colour RMSE", "normal RMSE", "GPU (est.)"], e.resolutions.rows.map((r) => [`${r.size}²`, r.texelsPerMetre, r.baseColorRmse, r.normalRmse, kib(r.estimatedResidencyBytes)]))),
    section("Generation time", "measured", h("p", { class: "hint" }, `${e.timings.environment}, a fresh worker: cold ${e.timings.coldMs} ms, warm ${e.timings.warmMs.join(" / ")} ms (shifted, replay). Wall-clock on this machine; not in the digest.`)),
    section("Negative controls", "measured", h("p", { class: "hint" }, "Corrupted copies of this material; each must be rejected by its check."),
      table(["control", "check", "rejected"], e.controls.controls.map((c) => [c.control, c.check, ok(c.rejected)]))),
    section("GPU timings", "not measured here", h("p", { class: "hint" }, "Actual frame and texture costs are render-engine's: ",
      h("a", { href: e.gpu.showcase }, "render-engine#210"), " draws and times the procedural materials, ", h("a", { href: e.gpu.reports }, "#213"),
      ` publishes them as a report (${e.gpu.schema}) keyed by preset sha256 `, h("code", { title: e.subject.presetSha256 }, `${e.subject.presetSha256.slice(0, 12)}…`), ". ",
      e.gpu.published ? h("a", { href: e.gpu.reportUrl }, "Open the report") : "Not published yet.")),
  );
}
