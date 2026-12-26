/// <reference path="../src/gltf-validator.d.ts" />
import { validateBytes } from "gltf-validator";
// Finish the selected outputs of a Geometry project. Never add proxy meshes to the display scene.
import { NodeIO, getBounds, type Primitive } from "@gltf-transform/core";
import { generateTangents } from "mikktspace";
import { dedup, join, prune, weld, unweld, tangents } from "@gltf-transform/functions";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { encodeRgbaPng } from "../src/effect-flipbook-raster.ts";
import { layerKeys, surfacePixels, finishLayers, type FinishOptions } from "../src/stock-surface.ts";

function surface(...args: Parameters<typeof surfacePixels>) {
  const { edge, orm, colour, normal } = surfacePixels(...args);
  const encode = (rgba: Uint8Array) => encodeRgbaPng(edge, edge, rgba);
  return { orm: orm && encode(orm), colour: encode(colour), normal: encode(normal) };
}

const finishes = new Map<string, ReturnType<typeof surface>>();

const io = new NodeIO();
const roles = ["display", "collision", "hit", "hurt"];
type Step = {
  id: string;
  group: string;
  request: { geometry: Record<string, { glb: string } | null> };
  outputs: { key: string; glb: { path: string } }[];
};

// Keep the named boxes of a fitted proxy. Its overall min/max alone would close every passage.
type ContactBox = { id: string; min: number[]; max: number[] };

async function collectBoxes(step: Step, nodes: Step[], run: string, boxes: ContactBox[], limit: number, ancestors = new Set<string>()) {
  if (ancestors.has(step.id)) throw new Error("Cyclic proxy assembly " + step.id);
  ancestors.add(step.id);
  if (step.group !== "Fit Parts") throw new Error("Unexpected proxy geometry for " + step.id);
  for (const input of Object.values(step.request.geometry)) {
    if (!input) continue;
    const source = nodes.find(node => node.outputs.some(o => o.key === "mesh" && o.glb.path === input.glb));
    if (source?.group === "Fit Parts") {
      await collectBoxes(source, nodes, run, boxes, limit, ancestors);
      continue;
    }
    if (source?.group !== "Part Bounds") throw new Error(step.id + " expects only Part Bounds inputs");
    if (boxes.length >= limit) throw new Error(step.id + " exceeds its box count");
    const doc = await io.read(resolve(run, input.glb));
    const { min, max } = getBounds(doc.getRoot().listScenes()[0]!);
    if (min.some((low, axis) => !(low < max[axis]!))) throw new Error(source.id + " has no volume");
    boxes.push({ id: source.id, min, max });
  }
  ancestors.delete(step.id);
}

async function proxyGeometry(step: Step, nodes: Step[], run: string, triangles: number) {
  if (step.group === "Wheel Bounds" && triangles === 44) return { shape: "cylinder-x" };
  if (step.group === "Part Bounds" && triangles === 12) return { shape: "box" };
  const boxes: ContactBox[] = [];
  await collectBoxes(step, nodes, run, boxes, triangles / 12);
  if (triangles !== 12 * boxes.length) throw new Error(step.id + " does not match its box count");
  return { shape: "compound", boxes };
}

// The Blender interchange carries face attributes on shared vertex buffers.
// Inspect only referenced indices. Zero is an unpainted join, one means explicitly off.
export function stockLayerOverrides(primitives: Primitive[]) {
  const finishes = new Map<string, NonNullable<FinishOptions["layers"]>>();
  for (const primitive of primitives) {
    const name = primitive.getMaterial()!.getName().replace(/\.\d+$/, "");
    const overrides: NonNullable<FinishOptions["layers"]> = {};
    for (const key of layerKeys) {
      const field = "_stock_" + key;
      const values = primitive.getAttribute(field);
      if (!values) continue;
      const indices = primitive.getIndices();
      let encoded: number | undefined;
      for (let i=0; i<(indices?.getCount() ?? values.getCount()); i++) {
        const value = values.getScalar(indices?.getScalar(i) ?? i);
        if (value !== 0 && !(value>=1 && value<=2)) throw new Error("Invalid stock layer " + key);
        if (encoded !== undefined && value !== encoded)
          throw new Error("Conflicting " + key + " for " + name + ". Apply once after joining or use distinct finishes.");
        encoded = value;
      }
      if (encoded) overrides[key] = Math.round((encoded-1)*1e6)/1e6;
      primitive.setAttribute(field, null);
    }
    const previous = finishes.get(name);
    if (previous && JSON.stringify(previous) !== JSON.stringify(overrides))
      throw new Error("Conflicting stock layers for " + name + ". Apply once after joining or use distinct finishes.");
    finishes.set(name, overrides);
  }
  return finishes;
}

export async function finishStock(run: string, out: string, options: FinishOptions & {triangles?:number} = {}) {
  const {weather=0, triangles=Infinity} = options;
  const defaults = finishLayers(options);
  if (!Number.isFinite(weather) || weather<0 || weather>1) throw new Error("Weather must be between zero and one");
  const budget=triangles;
  const { nodes }: { nodes: Step[] } = JSON.parse(await readFile(resolve(run, "geometry.json"), "utf8"));
  const files = [];
  for (const role of roles) {
    const step = nodes.find(node => node.id === role);
    const source = step?.outputs.find(o => o.key === "mesh");
    if (!step || !source) {
      if (role === "display") throw new Error("Missing display.mesh");
      continue;
    }
    const doc = await io.read(resolve(run, source.glb.path));
    const root = doc.getRoot();
    const scene = root.listScenes()[0]!;
    const bounds = getBounds(scene);
    const primitives = root.listMeshes().flatMap(mesh => mesh.listPrimitives());
    const triangles = primitives.reduce((total, p) => total + p.getIndices()!.getCount()/3, 0);
    if (!triangles || bounds.min.some((low, axis) => !(low < bounds.max[axis]!))) throw new Error(role + " has no volume");
    if (role === "display") {
      if (triangles>budget) throw new Error("Display exceeds triangle budget: "+triangles+" > "+budget);
      for (const p of primitives) {
        if (!p.getAttribute("TEXCOORD_0") || !p.getMaterial()) throw new Error("Missing UVs or finish");
        p.setAttribute("_sharp_face", null);
      }
      const treatments = stockLayerOverrides(primitives);
      for (const mat of root.listMaterials()) mat.setName(mat.getName().replace(/\.\d+$/, ""));
      for (const mat of root.listMaterials()) {
        const name = mat.getName().replace(/^Stock /, "");
        const overrides = treatments.get(mat.getName());
        const authored = overrides && Object.keys(overrides).length;
        if (authored) mat.setExtras({ ...mat.getExtras(), stockLayers: overrides });
        const layers = authored ? finishLayers({layers:{...defaults,...overrides}}) : defaults;
        const id=JSON.stringify([name,weather,layers]);
        if (!finishes.has(id)) finishes.set(id, surface(name,weather,layers));
        const maps = finishes.get(id)!;
        const texture = (key: keyof typeof maps) => doc.createTexture(name + " " + key).setImage(maps[key]!).setMimeType("image/png");
        mat.setBaseColorTexture(texture("colour")).setNormalTexture(texture("normal"));
        if (maps.orm) {
          const packed=texture("orm");
          mat.setMetallicRoughnessTexture(packed);
          if (weather || layers) mat.setOcclusionTexture(packed);
        }
        if (name === "Amber") mat.setEmissiveTexture(mat.getBaseColorTexture());
      }
      await doc.transform(dedup(), join(), unweld(), tangents({ generateTangents }), weld(), prune());
    }
    const geometry = role === "display" ? { shape: "mesh" } : await proxyGeometry(step, nodes, run, triangles);
    const path = role + ".glb";
    await mkdir(out, { recursive: true });
    const bytes = await io.writeBinary(doc);
    const { issues } = await validateBytes(bytes, {
      format: "glb", writeTimestamp: false, maxIssues: 20,
      externalResourceFunction: async uri => { throw new Error("Expected embedded data, got " + uri); },
    });
    if (issues.numErrors || issues.numWarnings) throw new Error(path + ": " + JSON.stringify(issues.messages));
    await writeFile(resolve(out, path), bytes);
    files.push({ role, path, ...geometry, triangles, ...bounds });
  }
  await writeFile(resolve(out, "parts.json"), JSON.stringify({ files }, null, 2) + "\n");
  return files;
}

if (import.meta.main) {
  const [run, out] = process.argv.slice(2);
  if (!run || !out) throw new Error("Usage: bun scripts/finish-stock.ts STUDIO_RUN OUTPUT");
  console.log(await finishStock(run, out));
}
