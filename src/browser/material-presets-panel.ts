// Material Studio's inheritance and seed-variant panels (#878, docs/procedural-materials.md#inherited-presets and
// #seed-variants): the effective value of every preset field with where it comes from, and a seed contact sheet whose
// cells open as variants. The rules live in src/procedural-material-presets.ts and src/procedural-material-variants.ts,
// which the CLI runs too; this module only draws.
import { MATERIAL_FAMILY_SPECS, PROCEDURAL_MATERIALS_VERSION, paramApplies, type MaterialPreset, type ParamValue } from "../procedural-materials.ts";
import type { ResolvedPreset, ValueSource } from "../procedural-material-presets.ts";
import { PHYSICAL_PARAMS, formatMetres, physicalSize } from "../procedural-material-scale.ts";
import type { SeedSheet } from "../procedural-material-variants.ts";

type Child = Node | string;
function h(tag: string, attrs: Record<string, string> = {}, ...children: Child[]) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children);
  return el;
}

/** Every field a preset has, in display order: seed, size, metres per tile and the parameters its pattern uses. */
export function presetFields(preset: MaterialPreset): { field: string; label: string; value: ParamValue }[] {
  const spec = MATERIAL_FAMILY_SPECS[preset.family];
  return [
    { field: "seed", label: "Seed", value: preset.seed }, { field: "size", label: "Size", value: preset.size },
    { field: "metresPerTile", label: "Metres per tile", value: preset.metresPerTile },
    ...spec.params.filter((p) => paramApplies(spec, p, preset.params)).map((p) => ({ field: `params.${p.key}`, label: p.label, value: preset.params[p.key]! })),
  ];
}
const valueOf = (preset: MaterialPreset, field: string): ParamValue => (field.startsWith("params.") ? preset.params[field.slice(7)]! : preset[field as "seed"]);

/**
 * The source of each field of `preset` as edited now: against its `parent` (a value that differs is an override, an
 * equal one keeps the parent's source), or for a root preset, a family default or a value set here.
 */
export function currentSources(preset: MaterialPreset, parent: ResolvedPreset | null): Record<string, ValueSource> {
  const sources: Record<string, ValueSource> = {}, spec = MATERIAL_FAMILY_SPECS[preset.family];
  for (const { field, value } of presetFields(preset)) {
    if (parent) {
      const inherited = valueOf(parent.preset, field), source = parent.sources[field];
      sources[field] = value !== inherited ? { source: "override" }
        : !source || source.source === "override" || source.source === "preset" ? { source: "inherited", from: parent.preset.id } : source;
    } else {
      const fallback = field === "size" ? spec.defaultSize : field === "metresPerTile" ? spec.defaultMetresPerTile : spec.params.find((p) => `params.${p.key}` === field)?.default;
      sources[field] = field !== "seed" && value === fallback ? { source: "default", generatorVersion: PROCEDURAL_MATERIALS_VERSION } : { source: "preset" };
    }
  }
  return sources;
}

const SOURCE_TEXT = (s: ValueSource) => (s.source === "override" ? "override" : s.source === "inherited" ? `from ${s.from}` : s.source === "preset" ? "set here" : `default v${s.generatorVersion}`);

/**
 * Fills the Inheritance fieldset: the parent and its pin, Derive / Detach, and a table of effective values with their
 * sources; an override can be reset to the inherited value.
 */
export function renderInheritance(box: HTMLElement, { preset, parent, recipe, canDerive, onDerive, onDetach, onReset }: {
  preset: MaterialPreset; parent: ResolvedPreset | null; recipe: boolean; canDerive: boolean;
  onDerive: () => void; onDetach: () => void; onReset: (field: string, value: ParamValue) => void;
}) {
  box.replaceChildren(h("legend", {}, "Inheritance"));
  const sources = currentSources(preset, parent);
  const overrides = Object.values(sources).filter((s) => s.source === "override").length;
  box.append(h("p", { class: "hint wide", id: "inherit-summary" }, parent
    ? `Extends ${parent.preset.id} (pinned ${parent.sha256.slice(0, 12)}…${parent.chain.length ? `, which extends ${parent.chain.map((p) => p.id).join(" → ")}` : ""}): ${overrides} override${overrides === 1 ? "" : "s"}. Exports as a derived preset; a later edit of the parent fails its pin until reviewed.`
    : recipe ? "A recipe embeds its complete base preset." : "A root preset: each value is set here or is the family default of the generator version."));
  const actions = h("div", { class: "wide actions" });
  const button = (text: string, title: string, disabled: boolean, run: () => void) => {
    const b = h("button", { type: "button", title }, text) as HTMLButtonElement;
    b.disabled = disabled; b.addEventListener("click", run); actions.append(b);
  };
  button(`Derive from ${preset.id}`, "Start a new preset that extends this one and lists only what it changes", !canDerive || recipe, onDerive);
  if (parent) button("Detach", "Export the complete preset instead of the overrides", recipe, onDetach);
  box.append(actions);
  const rows = presetFields(preset).map(({ field, label, value }) => {
    const source = sources[field]!, metres = field.startsWith("params.") && PHYSICAL_PARAMS[preset.family][field.slice(7)] ? physicalSize(preset, field.slice(7)) : undefined;
    const reset = h("td");
    if (source.source === "override" && parent) {
      const inherited = valueOf(parent.preset, field);
      const b = h("button", { type: "button", title: `Reset to the inherited ${String(inherited)}` }, "↺") as HTMLButtonElement;
      b.addEventListener("click", () => onReset(field, inherited));
      reset.append(b);
    }
    return h("tr", { "data-source": source.source }, h("td", {}, label), h("td", {}, `${String(value)}${metres !== undefined ? ` (${formatMetres(metres)})` : ""}`), h("td", { class: `source source-${source.source}` }, SOURCE_TEXT(source)), reset);
  });
  box.append(h("table", { class: "wide effective" }, h("thead", {}, h("tr", {}, h("th", {}, "Field"), h("th", {}, "Effective"), h("th", {}, "Source"), h("th"))), h("tbody", {}, ...rows)));
}

/** Draws a contact sheet's pixels and a caption per cell; clicking a cell calls `onOpen` with its index. */
export function renderSeedSheet(canvas: HTMLCanvasElement, captions: HTMLElement, sheet: SeedSheet, pixels: Uint8Array, onOpen: (index: number) => void) {
  canvas.width = sheet.width; canvas.height = sheet.height;
  canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(pixels), sheet.width, sheet.height), 0, 0);
  canvas.onclick = (event) => {
    const box = canvas.getBoundingClientRect(), x = (event.clientX - box.left) * sheet.width / box.width, y = (event.clientY - box.top) * sheet.height / box.height;
    const cell = sheet.cells.find((c) => x >= c.x && x < c.x + sheet.cell && y >= c.y && y < c.y + sheet.cell);
    if (cell) onOpen(cell.index);
  };
  captions.replaceChildren(...sheet.cells.map((c) => {
    const seeds = Object.entries(c.seeds).map(([k, v]) => `${k} ${v}`).join(", ");
    const b = h("button", { type: "button", title: `Open ${c.id} (base colour ${c.baseColorSha256.slice(0, 12)}…)` }, `${c.index}`) as HTMLButtonElement;
    b.addEventListener("click", () => onOpen(c.index));
    return h("li", {}, b, " ", c.index === 0 ? `${c.id} (the input)` : `${c.id}: ${seeds}`);
  }));
}
