// The report's dressed figures (LOD_REPORT_COMPOSITIONS) at every level, measured on the CPU (#1026): each figure's
// triangles (the body without the regions its garments hide, plus every garment) and its composed silhouette IoU against
// lod0 where each level starts, in the idle pose on the browser's 50 degree camera at 1080p, as review-humanoid-lods.ts
// frames it. The levels are built in-process from the kit's LOD0 by this revision's humanoidPieceLevels, so two
// revisions compare on the same LOD0 without a release build; no Blender and no GPU.
//   bun scripts/humanoid-lod-coverage.ts --kit <kit bundle> --descriptor <descriptor.json> --body <male body downloads>
//     [--pieces] [--json <out>] [figure ids...]
// Coverage: 4x4 samples per pixel, a Blackman-Harris pixel filter of radius 0.75 px, covered above alpha 0.5. It reads
// #1002's chains within about 0.01 of the review renders up to lod4 and a little higher at the proxy (0.788 against
// 0.774 for the Ranger), where the renderer's softer edges lose more of a 25 px figure. `--pieces` adds each piece's
// loss alone (only that piece at the level).
import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import type { Document } from "@gltf-transform/core";
import { bodySurface, garmentDrop, HUMANOID_LOD_DISTANCES, HUMANOID_LOD_LEVELS, humanoidIo, humanoidPieceLevels, LOD_REPORT_COMPOSITIONS, skinnedMeshNodes, toBrowserDistance, BROWSER_FOV_Y } from "./humanoid-lods.ts";
import { sampleClip, skinnedPositions, worldMatrices } from "./skinned-lod.ts";

type Json = Record<string, any>;
const ROOT = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const option = (flag: string) => { const i = args.indexOf(flag); return i < 0 ? undefined : path.resolve(args[i + 1]!); };
const required = (flag: string) => option(flag) ?? (() => { throw new Error(`missing ${flag}`); })();
const VALUED = new Set(["--kit", "--descriptor", "--body", "--json"]);
const ids = args.filter((arg, i) => !arg.startsWith("--") && !VALUED.has(args[i - 1] ?? ""));
const LEVELS = ["lod0", ...HUMANOID_LOD_LEVELS.map(({ level }) => level as string)];
/** Where each level after lod0 starts on the browser camera (metres), and its framing, as the review sheets. */
const DISTANCES = HUMANOID_LOD_DISTANCES.map((distance) => toBrowserDistance(distance));
const VIEW = { pitch: 0.12, yawDegrees: 25, height: 1080, pose: { clip: "Idle_Loop", timeSeconds: 0.625 } };
const SAMPLES = 4, FILTER_RADIUS = 0.75;

type Built = ReturnType<typeof humanoidPieceLevels>;
/** A piece's posed triangles (flat xyz) at level `l` (0 = lod0), leaving out the mesh nodes named in `skip`. */
function posed(document: Document, built: Built, l: number, skip: Set<string>, pose: ReturnType<typeof sampleClip>) {
  const world = worldMatrices(document, pose), meshes = document.getRoot().listMeshes();
  const triangles: number[] = [];
  let count = 0;
  for (const node of skinnedMeshNodes(document)) {
    if (skip.has(node.getName())) continue;
    const mesh = meshes.indexOf(node.getMesh()!);
    node.getMesh()!.listPrimitives().forEach((primitive, p) => {
      const positions = skinnedPositions(node, primitive, world);
      const indices = l === 0 ? primitive.getIndices()!.getArray()! : built.levels[l - 1]!.meshes.get(mesh)![p]!;
      count += indices.length / 3;
      for (const index of indices) triangles.push(positions[index * 3]!, positions[index * 3 + 1]!, positions[index * 3 + 2]!);
    });
  }
  return { triangles, count };
}

type Camera = { eye: number[]; forward: number[]; right: number[]; up: number[]; focal: number; size: number };
/** The camera where a level starts: looking at the figure's lod0 bounds centre from `distance`, a square crop around it. */
function camera(lo: number[], hi: number[], distance: number): Camera {
  const yaw = (VIEW.yawDegrees * Math.PI) / 180, toward = [Math.sin(yaw) * Math.cos(VIEW.pitch), Math.sin(VIEW.pitch), Math.cos(yaw) * Math.cos(VIEW.pitch)];
  const centre = lo.map((value, k) => (value + hi[k]!) / 2), forward = toward.map((value) => -value);
  const rightLength = Math.hypot(forward[2]!, forward[0]!), right = [-forward[2]! / rightLength, 0, forward[0]! / rightLength];
  const up = [right[1]! * forward[2]! - right[2]! * forward[1]!, right[2]! * forward[0]! - right[0]! * forward[2]!, right[0]! * forward[1]! - right[1]! * forward[0]!];
  const focal = VIEW.height / 2 / Math.tan((BROWSER_FOV_Y / 2) * Math.PI / 180);
  return { eye: centre.map((value, k) => value + toward[k]! * distance), forward, right, up, focal, size: Math.ceil(((hi[1]! - lo[1]!) * focal / distance) * 1.3) + 8 };
}

/** Coverage of `triangles` through `view`: one byte per pixel, set where the filtered alpha is above 0.5. */
function coverage(triangles: number[], view: Camera) {
  const size = view.size, fine = size * SAMPLES, samples = new Uint8Array(fine * fine);
  const project = (i: number) => {
    const d = [0, 1, 2].map((k) => triangles[i + k]! - view.eye[k]!);
    const dot = (axis: number[]) => d[0]! * axis[0]! + d[1]! * axis[1]! + d[2]! * axis[2]!;
    const z = dot(view.forward);
    return [(size / 2 + (view.focal * dot(view.right)) / z) * SAMPLES, (size / 2 - (view.focal * dot(view.up)) / z) * SAMPLES];
  };
  for (let t = 0; t < triangles.length; t += 9) {
    const [a, b, c] = [project(t), project(t + 3), project(t + 6)] as [number[], number[], number[]];
    const area = (b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!);
    if (!area) continue;
    const x0 = Math.max(0, Math.floor(Math.min(a[0]!, b[0]!, c[0]!))), x1 = Math.min(fine - 1, Math.ceil(Math.max(a[0]!, b[0]!, c[0]!)));
    const y0 = Math.max(0, Math.floor(Math.min(a[1]!, b[1]!, c[1]!))), y1 = Math.min(fine - 1, Math.ceil(Math.max(a[1]!, b[1]!, c[1]!)));
    for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
      const px = x + 0.5, py = y + 0.5;
      const w0 = ((b[0]! - px) * (c[1]! - py) - (b[1]! - py) * (c[0]! - px)) / area, w1 = ((c[0]! - px) * (a[1]! - py) - (c[1]! - py) * (a[0]! - px)) / area;
      if (w0 >= 0 && w1 >= 0 && 1 - w0 - w1 >= 0) samples[y * fine + x] = 1;
    }
  }
  // A separable Blackman-Harris pixel filter, as a renderer softens edges, sampled at each pixel's centre.
  const reach = Math.ceil(FILTER_RADIUS * SAMPLES), kernel: number[] = [];
  for (let i = -reach; i <= reach; i += 1) {
    const x = 0.5 + i / SAMPLES / (2 * FILTER_RADIUS);
    kernel.push(x < 0 || x > 1 ? 0 : 0.35875 - 0.48829 * Math.cos(2 * Math.PI * x) + 0.14128 * Math.cos(4 * Math.PI * x) - 0.01168 * Math.cos(6 * Math.PI * x));
  }
  const total = kernel.reduce((sum, weight) => sum + weight, 0), rows = new Float32Array(fine * fine), out = new Uint8Array(size * size);
  for (let y = 0; y < fine; y += 1) for (let x = 0; x < fine; x += 1) {
    let sum = 0;
    for (let i = -reach; i <= reach; i += 1) if (x + i >= 0 && x + i < fine) sum += samples[y * fine + x + i]! * kernel[i + reach]!;
    rows[y * fine + x] = sum / total;
  }
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const cx = x * SAMPLES + (SAMPLES >> 1), cy = y * SAMPLES + (SAMPLES >> 1);
    let sum = 0;
    for (let j = -reach; j <= reach; j += 1) if (cy + j >= 0 && cy + j < fine) sum += rows[(cy + j) * fine + cx]! * kernel[j + reach]!;
    out[y * size + x] = sum / total > 0.5 ? 1 : 0;
  }
  return out;
}

const iou = (a: Uint8Array, b: Uint8Array) => {
  let both = 0, either = 0;
  for (let k = 0; k < a.length; k += 1) { both += a[k]! & b[k]!; either += a[k]! | b[k]!; }
  return either ? both / either : 1;
};

async function main() {
  const kit = required("--kit"), bodyDir = required("--body"), io = humanoidIo();
  const manifest = JSON.parse(await readFile(path.join(kit, "manifest.json"), "utf8")) as Json;
  const descriptor = JSON.parse(await readFile(required("--descriptor"), "utf8")) as Json;
  const examples = JSON.parse(await readFile(path.join(ROOT, "review/humanoid-clothing/examples.json"), "utf8")) as Json;
  const body = await io.read(path.join(bodyDir, "humanoid.body.male.default.gltf"));
  const clips = await io.read(path.join(bodyDir, "humanoid.body.male.clips.base.glb"));
  const pose = sampleClip(clips.getRoot().listAnimations().find((animation) => animation.getName() === VIEW.pose.clip)!, VIEW.pose.timeSeconds);
  const surface = bodySurface(body), bodyLevels = humanoidPieceLevels(body);
  const report: Json = {};
  for (const { id, figure } of LOD_REPORT_COMPOSITIONS) {
    if (figure !== "male" || (ids.length && !ids.includes(id))) continue;
    const item = (examples.items as Json[]).find((entry) => entry.id === id)!;
    const meshes = (item.meshes as string[]).map((mesh) => (descriptor.meshes as Json[]).find((entry) => entry.id === mesh)!);
    const hidden = new Set<string>(meshes.flatMap((mesh) => mesh.variants.find((variant: Json) => variant.variant === figure).hides as string[]));
    const pieces = [{ name: "body", document: body, built: bodyLevels, skip: hidden }];
    for (const mesh of meshes) {
      const entry = (manifest.assets as Json[]).find((asset) => asset.key === mesh.entry && asset.variant === figure)!;
      const document = await io.read(path.join(kit, entry.path));
      const { dropFrom } = garmentDrop(document, { hides: mesh.variants.find((variant: Json) => variant.variant === figure).hides, body: surface });
      pieces.push({ name: mesh.id, document, built: humanoidPieceLevels(document, { dropFrom }), skip: new Set() });
    }
    const at = LEVELS.map((_level, l) => pieces.map((piece) => posed(piece.document, piece.built, l, piece.skip, pose)));
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const { triangles } of at[0]!) for (let i = 0; i < triangles.length; i += 3) for (let k = 0; k < 3; k += 1) {
      lo[k] = Math.min(lo[k]!, triangles[i + k]!); hi[k] = Math.max(hi[k]!, triangles[i + k]!);
    }
    const flat = (list: { triangles: number[] }[]) => list.flatMap(({ triangles }) => triangles);
    const levels = LEVELS.map((level, l) => {
      const row: Json = { level, triangles: at[l]!.reduce((sum, piece) => sum + piece.count, 0), pieces: Object.fromEntries(pieces.map((piece, p) => [piece.name, at[l]![p]!.count])) };
      if (!l) return row;
      const view = camera(lo, hi, DISTANCES[l - 1]!), reference = coverage(flat(at[0]!), view);
      row.fromM = +DISTANCES[l - 1]!.toFixed(2);
      row.silhouetteIoU = +iou(reference, coverage(flat(at[l]!), view)).toFixed(3);
      if (args.includes("--pieces")) row.lossAlone = Object.fromEntries(pieces.map((piece, p) => [piece.name,
        +(1 - iou(reference, coverage(flat(at[0]!.map((other, q) => (q === p ? at[l]![p]! : other))), view))).toFixed(3)]));
      return row;
    });
    report[id] = levels;
    console.log(`${id}: ${levels.map((row) => `${row.level} ${row.triangles}${row.silhouetteIoU === undefined ? "" : ` (${row.silhouetteIoU})`}`).join(" | ")}`);
  }
  const out = option("--json");
  if (out) await writeFile(out, `${JSON.stringify(report, null, 2)}\n`);
}

await main();
