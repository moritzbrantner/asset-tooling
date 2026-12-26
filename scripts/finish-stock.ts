/// <reference path="../src/gltf-validator.d.ts" />
import { validateBytes } from "gltf-validator";
// Finish the selected outputs of a Geometry project. Never add proxy meshes to the display scene.
import { NodeIO, getBounds } from "@gltf-transform/core";
import { generateTangents } from "mikktspace";
import { dedup, join, prune, weld, unweld, tangents } from "@gltf-transform/functions";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { encodeRgbaPng } from "../src/effect-flipbook-raster.ts";

const edge = 128;
const tau = Math.PI * 2;
const byte = (value: number) => Math.round(Math.max(0, Math.min(255, value)));
const fract = (value: number) => value - Math.floor(value);

// Tileable height and colour share the same features. Wrap differences at the tile boundaries.
function surface(name: string) {
  const height = new Float32Array(edge * edge);
  const colour = new Uint8Array(edge * edge * 4);
  const normal = new Uint8Array(colour.length);
  const at = (x: number, y: number) => ((y + edge) % edge) * edge + (x + edge) % edge;
  for (let y = 0; y < edge; y++) for (let x = 0; x < edge; x++) {
    const u = x / edge, v = y / edge, i = at(x, y);
    const grain = fract(Math.sin(13 * x + 157 * y) * 43758.5453);
    const patina = Math.sin(tau * (u * 3 + v * 2)) * Math.cos(tau * (v * 5 - u));
    let relief = grain * .11 + patina * .06;
    let tint = 211 + grain * 29 + patina * 14;
    if (name === "Oak") {
      // Long fibres bend round a knot. Integer wave counts keep opposite edges continuous.
      const distance = Math.hypot(Math.sin(Math.PI * (u - .36)), .42 * Math.sin(Math.PI * (v - .58)));
      const knot = Math.exp(-56 * distance * distance);
      const fibre = u + .009 * Math.sin(tau * (v + 2 * u)) + .003 * patina + .04 * knot;
      const bands = Math.sin(tau * (11 * fibre + .27 * Math.sin(3 * tau * fibre)));
      const streak = Math.pow(.5 + .5 * Math.sin(tau * 28 * fibre + bands), 6);
      relief += .04 * bands - .09 * streak - .11 * knot;
      tint += 9 * bands - 33 * streak - 55 * knot - 4;
    } else if (name === "Stone") {
      const course = Math.floor(v * 6);
      if (fract(v * 6) < .075 || fract(u * 3 + course / 2) < .04) {
        relief -= .85;
        tint -= 89;
      } else tint += 16 * Math.sin(72 * course + Math.floor(u * 3 + course / 2));
    } else if (name === "Warning") {
      if (fract(u + v) < .48) tint *= .13;
    } else if (name === "Leather") {
      const wrap = fract(6 * v + u);
      relief += .32 * Math.sin(tau * wrap);
      if (wrap < .12) tint -= 65;
    } else if (name === "Iron" || name === "Teal" || name === "Enamel") {
      const radius = Math.hypot(u - .5, v - .5);
      if (radius < .037) {
        relief += .8;
        tint += 30;
      } else if (radius < .05 || (name === "Iron" && u < .012)) {
        relief -= .38;
        tint -= 54;
      }
    }
    height[i] = relief;
    colour.fill(byte(tint), i * 4, i * 4 + 3);
    colour[i * 4 + 3] = 255;
  }
  for (let y = 0; y < edge; y++) for (let x = 0; x < edge; x++) {
    const dx = height[at(x-1,y)]! - height[at(x+1,y)]!;
    const dy = height[at(x,y+1)]! - height[at(x,y-1)]!;
    const scale = 127 / Math.hypot(dx, dy, 1);
    normal.set([byte(128 + dx * scale), byte(128 + dy * scale), byte(128 + scale), 255], at(x,y)*4);
  }
  return { colour: encodeRgbaPng(edge, edge, colour), normal: encodeRgbaPng(edge, edge, normal) };
}

const io = new NodeIO();
const roles = ["display", "collision", "hit", "hurt"];
type Step = {
  id: string;
  group: string;
  request: { geometry: Record<string, { glb: string } | null> };
  outputs: { key: string; glb: { path: string } }[];
};

// Keep the named boxes of a fitted proxy. Its overall min/max alone would close every passage.
async function proxyGeometry(step: Step, nodes: Step[], run: string, triangles: number) {
  if (step.group === "Wheel Bounds" && triangles === 44) return { shape: "cylinder-x" };
  if (step.group === "Part Bounds" && triangles === 12) return { shape: "box" };
  if (step.group !== "Fit Parts") throw new Error("Unexpected proxy geometry for " + step.id);

  const boxes = [];
  for (const input of Object.values(step.request.geometry)) {
    if (!input) continue;
    const source = nodes.find(node => node.outputs.some(o => o.key === "mesh" && o.glb.path === input.glb));
    if (source?.group !== "Part Bounds") throw new Error(step.id + " expects only Part Bounds inputs");
    const doc = await io.read(resolve(run, input.glb));
    const { min, max } = getBounds(doc.getRoot().listScenes()[0]!);
    if (min.some((low, axis) => !(low < max[axis]!))) throw new Error(source.id + " has no volume");
    boxes.push({ id: source.id, min, max });
  }
  if (triangles !== 12 * boxes.length) throw new Error(step.id + " does not match its box count");
  return { shape: "compound", boxes };
}

export async function finishStock(run: string, out: string) {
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
      for (const p of primitives) {
        if (!p.getAttribute("TEXCOORD_0") || !p.getMaterial()) throw new Error("Missing UVs or finish");
        p.setAttribute("_sharp_face", null);
      }
      for (const mat of root.listMaterials()) mat.setName(mat.getName().replace(/\.\d+$/, ""));
      for (const mat of root.listMaterials()) {
        const name = mat.getName().replace(/^Stock /, "");
        const maps = surface(name);
        const texture = (key: keyof typeof maps) => doc.createTexture(name + " " + key).setImage(maps[key]).setMimeType("image/png");
        mat.setBaseColorTexture(texture("colour")).setNormalTexture(texture("normal"));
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
