// Material Studio's reference-fit panel (#882, docs/procedural-materials.md#reference-guided-fitting): shows each committed
// fit report of scripts/fit-procedural-material.ts (the start preset as shipped, the manual tuning and the fit, each
// measured on the reference's training and held-out halves), its cost, and on request the same metrics for the
// candidate on screen, measured with src/procedural-material-fit.ts against the same reference images.
import type { FitDistances, FitReferenceDescriptor, FitWeights } from "../procedural-material-fit.ts";

type Child = Node | string | number;
function h(tag: string, attrs: Record<string, string> = {}, ...children: Child[]) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children.map((c) => (typeof c === "number" ? String(c) : c)));
  return el;
}

type Distances = FitDistances;
export interface FitReport {
  id: string;
  approval: string;
  inputs: {
    reference: { id: string; label: string; metresPerTile: number; size: number; sources: { map: string; id: string; spdx: string }[] };
    start: { id: string };
    manual: { id: string; iterations: number; minutes: number; note: string };
    params: Record<string, { min: number; max: number }>;
    budget: Record<string, number>;
    weights: FitWeights;
  };
  /** Each half's statistics; the Studio reads the reference's mean roughness for its baseline. */
  statistics?: { reference?: { train?: { roughness?: number } } };
  metrics: { key: keyof Distances; label: string; measures: string; distance: string; limits: string }[];
  result: { document: { id: string; label?: string; overrides: { seed?: number; params?: Record<string, number | string> } }; presetFileSha256: string };
  comparison: { role: "untuned" | "manual" | "fitted"; label: string; train: Distances; heldOut: Distances }[];
  seeds: { seed: number; train: number; heldOut: number }[];
  cost: { evaluations: Record<string, number> };
  reportSha256: string;
  timings?: { searchMs: number; perEvaluationMs: number; environment: string };
}
export interface FitIndex { references: { descriptor: FitReferenceDescriptor; family: string | null; files: { baseColor: string; normal: string } }[]; reports: FitReport[] }
export interface FitHandlers {
  open(presetId: string): void;
  baseline(referenceId: string): void;
  measure(report: FitReport): Promise<{ train: Distances; heldOut: Distances; id: string } | null>;
}

const ROWS: (keyof Distances)[] = ["colour", "tone", "chroma", "bands", "relief", "tilt", "roughness", "structure", "total"];
const fmt = (v: number) => v.toFixed(3);

function table(report: FitReport, half: "train" | "heldOut", onScreen: { train: Distances; heldOut: Distances; id: string } | undefined) {
  const columns = [...report.comparison.map((c) => ({ head: c.role, values: c[half] })), ...(onScreen ? [{ head: `on screen`, values: onScreen[half] }] : [])];
  return h("table", {},
    h("thead", {}, h("tr", {}, h("th", {}, half === "train" ? "training half" : "held-out half"), ...columns.map((c) => h("th", {}, c.head)))),
    h("tbody", {}, ...ROWS.map((key) => {
      const best = Math.min(...columns.map((c) => c.values[key]));
      const label = report.metrics.find((m) => m.key === key)?.label ?? (key === "structure" ? "Structure (searched)" : "Total (weighted)");
      return h("tr", {}, h("th", {}, label), ...columns.map((c) => h("td", c.values[key] === best ? { class: "best" } : {}, fmt(c.values[key]))));
    })));
}

/** Replaces `container`'s content with every report; `onScreen` holds the candidate's measurement per report id. */
export function renderFits(container: HTMLElement, index: FitIndex, handlers: FitHandlers, onScreen: Map<string, { train: Distances; heldOut: Distances; id: string }>, rerender: () => void) {
  if (!index.reports.length) { container.replaceChildren(h("p", { class: "hint" }, "No fit reports are committed.")); return; }
  container.replaceChildren(...index.reports.map((report) => {
    const ref = report.inputs.reference, fitted = report.result.document, e = report.cost.evaluations;
    const seeds = report.seeds.map((s) => s.heldOut), trains = report.seeds.map((s) => s.train);
    const measure = h("button", { type: "button" }, "Measure candidate on screen");
    measure.addEventListener("click", async () => {
      measure.setAttribute("disabled", "");
      const result = await handlers.measure(report).catch(() => null);
      if (result) onScreen.set(report.id, result);
      rerender();
    });
    const buttons = [
      ["Open the fit", () => handlers.open(fitted.id)], ["Open the manual tuning", () => handlers.open(report.inputs.manual.id)],
      ["Reference as baseline", () => handlers.baseline(`fit.${ref.id}`)],
    ].map(([label, action]) => { const b = h("button", { type: "button" }, label as string); b.addEventListener("click", action as () => void); return b; });
    const searched = Object.entries(report.inputs.params).map(([k, b]) => `${k} ${b.min}–${b.max}`).join(", ");
    const overrides = Object.entries({ seed: fitted.overrides.seed, ...fitted.overrides.params }).filter(([, v]) => v !== undefined).map(([k, v]) => `${k} ${v}`).join(", ");
    return h("section", {},
      h("h4", {}, fitted.label ?? fitted.id),
      h("dl", {},
        h("dt", {}, "Reference"), h("dd", {}, `${ref.label}, ${ref.metresPerTile} m per tile at ${ref.size}² (${[...new Set(ref.sources.map((s) => s.spdx))].join(", ")}: ${ref.sources.map((s) => s.map).join(", ")} maps)`),
        h("dt", {}, "Searched"), h("dd", {}, `${searched}; then seed, colour, normal strength and roughness from ${report.inputs.start.id}`),
        h("dt", {}, "Result"), h("dd", {}, h("code", {}, fitted.id), ` overrides ${overrides} · preset file `, h("code", { title: report.result.presetFileSha256 }, report.result.presetFileSha256.slice(0, 12))),
        h("dt", {}, "Cost"), h("dd", {}, `${e.total} evaluations (structure ${e.structure}, seeds ${e.seeds}, colour ${e.colour}, normal ${e.normal}; ${e.cacheHits} repeats cached)`,
          report.timings ? `, ${(report.timings.searchMs / 1000).toFixed(1)} s (${report.timings.perEvaluationMs} ms each, ${report.timings.environment}; measured)` : "",
          `. Manual: ${report.inputs.manual.iterations} iterations, ${report.inputs.manual.minutes} min. ${report.inputs.manual.note}`),
        h("dt", {}, "Seed spread"), h("dd", {}, `structure over ${seeds.length} seeds: training ${fmt(Math.min(...trains))}–${fmt(Math.max(...trains))}, held-out ${fmt(Math.min(...seeds))}–${fmt(Math.max(...seeds))} (the noise floor of a comparison)`)),
      table(report, "train", onScreen.get(report.id)), table(report, "heldOut", onScreen.get(report.id)),
      onScreen.get(report.id) ? h("p", { class: "hint" }, `On screen: ${onScreen.get(report.id)!.id}, at the reference's tile and fit size.`) : "",
      h("div", { class: "actions" }, ...buttons, measure),
      h("details", {}, h("summary", {}, "What each metric measures, and its limits"),
        h("dl", {}, ...report.metrics.flatMap((m) => [h("dt", {}, m.label), h("dd", {}, `${m.measures}. Distance: ${m.distance}. Limits: ${m.limits}.`)]))),
      h("p", { class: "hint" }, `Approval: ${report.approval}. Report sha256 `, h("code", { title: report.reportSha256 }, `${report.reportSha256.slice(0, 16)}…`)));
  }));
}
