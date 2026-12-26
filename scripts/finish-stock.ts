/// <reference path="../src/gltf-validator.d.ts" />
import { validateBytes } from "gltf-validator";
// Finish the selected outputs of a Geometry project. Never add proxy meshes to the display scene.
import { NodeIO, getBounds } from "@gltf-transform/core";
import { generateTangents } from "mikktspace";
import { dedup, join, prune, weld, unweld, tangents } from "@gltf-transform/functions";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { encodeRgbaPng } from "../src/effect-flipbook-raster.ts";

const finishes = new Map<string, ReturnType<typeof surface>>();

// Periodic value noise. Stretch the frequency along U for vertical rain tracks.
function noise(u: number, v: number, width: number, height = width) {
  const x = u * width, y = v * height;
  const smooth = (f: number) => f * f * (3 - 2 * f);
  const a = smooth(fract(x)), b = smooth(fract(y));
  const cell = (i: number, j: number) => fract(Math.sin(
    ((Math.floor(x) + i) % width) * 127.1 + ((Math.floor(y) + j) % height) * 311.7 + width
  ) * 43758.5453) - .5;
  return (cell(0, 0) * (1 - a) + cell(1, 0) * a) * (1 - b) + (cell(0, 1) * (1 - a) + cell(1, 1) * a) * b;
}
const tau = Math.PI * 2;
const byte = (value: number) => Math.round(Math.max(0, Math.min(255, value)));
const fract = (value: number) => value - Math.floor(value);

// Tileable height and colour share the same features. Wrap differences at the tile boundaries.
function surface(name: string, weather:number) {
  const aged = ["Brick", "Smut", "Granite", "Plaster", "Copper", "Oxide", "Pitch", "Tarnish", "Pewter", "Gunmetal",
    "Amber", "Glass", "Walnut", "Slate", "Wine", "Porcelain"].includes(name);
  const metal = ["Copper", "Oxide", "Pitch", "Tarnish", "Pewter", "Gunmetal"].includes(name);
  const edge = aged ? 256 : 128;
  const height = new Float32Array(edge * edge);
  const colour = new Uint8Array(edge * edge * 4);
  const normal = new Uint8Array(colour.length);
  const orm = new Uint8Array(colour.length);
  const at = (x: number, y: number) => ((y + edge) % edge) * edge + (x + edge) % edge;
  for (let y = 0; y < edge; y++) for (let x = 0; x < edge; x++) {
    const u = x / edge, v = y / edge, i = at(x, y);
    const grain = fract(Math.sin(13 * x + 157 * y) * 43758.5453);
    const patina = Math.sin(tau * (u * 3 + v * 2)) * Math.cos(tau * (v * 5 - u));
    let relief = grain * .11 + patina * .06;
    let tint = 211 + grain * 29 + patina * 14;
    const cloud = aged ? noise(u, v, 4) + .57 * noise(u, v, 13) + .31 * noise(u, v, 49) : 0;
    const streak = aged ? noise(u, v, 31, 3) + .57 * noise(u, v, 87, 5) : 0;
    let red = 0, blue = 0, roughness = 1, metallic = 1;
    if (aged) {
      tint = 211 + 53 * cloud + 27 * streak + 22 * (grain - .5);
      relief = .08 * cloud + .028 * streak + .04 * grain;
      roughness = .89 + .12 * cloud + .05 * grain;
    }
    if (name === "Oak" || name === "Walnut") {
      // Long fibres bend round a knot. Integer wave counts keep opposite edges continuous.
      const distance = Math.hypot(Math.sin(Math.PI * (u - .36)), .42 * Math.sin(Math.PI * (v - .58)));
      const knot = Math.exp(-56 * distance * distance);
      const fibre = u + .009 * Math.sin(tau * (v + 2 * u)) + .003 * patina + .04 * knot;
      const bands = Math.sin(tau * (11 * fibre + .27 * Math.sin(3 * tau * fibre)));
      const streak = Math.pow(.5 + .5 * Math.sin(tau * 28 * fibre + bands), 6);
      relief += .04 * bands - .09 * streak - .11 * knot;
      tint += 9 * bands - 33 * streak - 55 * knot - 4;
    } else if (name === "Brick" || name === "Smut") {
      const row = Math.floor(v * 18), course = u * 6 + row / 2;
      const seam = Math.min(fract(v * 18), fract(course) * 3) + .039 * (grain - .5);
      const firing = Math.sin(row * 82 + Math.floor(course) * 31);
      tint += firing * 26 - 12;
      red = 18 * firing;
      blue = -9 * firing;
      relief += .29 * grain + .22 * firing;
      if (seam < .135) {
        tint = 154 + grain * 32 + 34 * cloud;
        red = name === "Brick" ? -48 : -15;
        blue = name === "Brick" ? 29 : 14;
        relief -= .44 * (1 - seam / .135);
      }
    } else if (metal) {
      const oxide = Math.max(0, .39 * grain + .72 * cloud + .37 * streak - .32);
      const scratch = fract(u + v * 3 + .003 * cloud) < .004 && grain > .25;
      const brass = name === "Copper" || name === "Tarnish";
      red = oxide * (brass ? -105 : 73);
      blue = oxide * (brass ? 31 : -57);
      tint += 16 + (scratch ? 29 : 0) - 96 * oxide;
      roughness = .69 + .21 * grain + .23 * cloud + .57 * oxide;
      metallic = 1 - oxide;
      relief += .067 * grain - .25 * oxide - (scratch ? .14 : 0);
    } else if (name === "Granite" || name === "Plaster") {
      relief += grain * .22;
      tint -= Math.max(0, streak) * 32;
    } else if (name === "Slate") {
      const course = Math.floor(v * 9);
      if (fract(v * 9) < .05 || fract(u * 6 + course * .5) < .033) {
        relief -= .64;
        tint -= 84;
      } else tint -= 31 * fract(v * 9);
    } else if (name === "Amber" || name === "Glass") {
      relief = .137 * noise(u, v, 26, 4) + .032 * grain;
      tint = 213 + 39 * cloud + 31 * streak + 13 * grain;
      roughness = .54 + .27 * grain + .3 * streak;
    } else if (name === "Lamp") {
      relief *= .12;
      tint = 239 + 14 * Math.cos(tau * (u + v));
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
    // A repeating metal trim with recessed joints, a raised lip and flush screw decals.
    // Encode the bevel in the height field so the fitting costs no geometry.
    if (metal && weather) {
      const border = Math.min(v,1-v);
      const screw = Math.hypot((fract(u*4)-.5)/4,border-.048);
      relief += border<.008 ? -.43 : border<.02 ? .14 : 0;
      if (screw<.019) {
        relief += screw<.014 ? .29 : -.17;
        tint -= screw<.014 ? 10 : 55;
      }
    }
    height[i] = relief;
    colour.set([byte(tint + red), byte(tint), byte(tint + blue)], i * 4);
    orm.set([255, byte(roughness * 255), byte(metallic * 255), 255], i * 4);
    colour[i * 4 + 3] = 255;
  }
  for (let y = 0; y < edge; y++) for (let x = 0; x < edge; x++) {
    const dx = height[at(x-1,y)]! - height[at(x+1,y)]!;
    const dy = height[at(x,y+1)]! - height[at(x,y-1)]!;
    if (weather) {
      const i = at(x,y)*4;
      // Signed curvature of the wrapping relief separates convex wear from grime in seams.
      const curvature = 4*height[at(x,y)]!-height[at(x-1,y)]!-height[at(x+1,y)]!-height[at(x,y-1)]!-height[at(x,y+1)]!;
      const dirt = weather*(Math.max(0,-curvature)*.24 + Math.max(0,noise(x/edge,y/edge,47,3))*.22);
      const wear = weather*Math.max(0,curvature)*.16;
      for(let channel=0;channel<3;channel++) colour[i+channel]=byte(colour[i+channel]!*(1-dirt)+wear*100);
      orm[i]=byte(255*(1-dirt));
      orm[i+1]=byte(orm[i+1]! + 32*dirt - 46*wear);
    }
    const scale = 127 / Math.hypot(dx, dy, 1);
    normal.set([byte(128 + dx * scale), byte(128 + dy * scale), byte(128 + scale), 255], at(x,y)*4);
  }
  return { orm: aged || weather ? encodeRgbaPng(edge, edge, orm) : null, colour: encodeRgbaPng(edge, edge, colour), normal: encodeRgbaPng(edge, edge, normal) };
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

export async function finishStock(run: string, out: string, {weather=0, triangles=Infinity}={}) {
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
      for (const mat of root.listMaterials()) mat.setName(mat.getName().replace(/\.\d+$/, ""));
      for (const mat of root.listMaterials()) {
        const name = mat.getName().replace(/^Stock /, "");
        const id=name+"/"+weather;
        if (!finishes.has(id)) finishes.set(id, surface(name,weather));
        const maps = finishes.get(id)!;
        const texture = (key: keyof typeof maps) => doc.createTexture(name + " " + key).setImage(maps[key]!).setMimeType("image/png");
        mat.setBaseColorTexture(texture("colour")).setNormalTexture(texture("normal"));
        if (maps.orm) {
          const packed=texture("orm");
          mat.setMetallicRoughnessTexture(packed);
          if (weather) mat.setOcclusionTexture(packed);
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
