// The rigid figure of the animation kit as glTF (docs/humanoid-animations.md#rigid-figures): fifteen plain limbs on joints
// that rest unturned, for seeing the reduced clips, and the writing of a fitted clip onto a game's own figure.
import { Document, type Node } from "@gltf-transform/core";
import type { FittedClip } from "./humanoid-retarget.js";
import { restPoseOf, worldOf, type Rig, type V3 } from "./skeletal-clip.js";

type Section = [y: number, halfWidth: number, halfDepth: number, ahead?: number];
const LEFT: V3 = [0.27, 0.43, 0.56], RIGHT: V3 = [0.66, 0.42, 0.24], TRUNK: V3 = [0.62, 0.61, 0.58], HIPS: V3 = [0.36, 0.37, 0.39];

/** Sections of each limb from its joint, metres down (-) or up (+) its own axis. `end` is where its child joint sits. */
function sections(name: string, end: number): Section[] {
  const part = name.replace(/_[lr]$/, "");
  if (part === "pelvis") return [[-0.07, 0.10, 0.08], [0.0, 0.165, 0.11], [0.09, 0.145, 0.1]];
  if (part === "chest") return [[-0.02, 0.135, 0.095], [end * 0.45, 0.165, 0.115], [end * 0.8, 0.185, 0.11], [end * 1.0, 0.075, 0.06]];
  if (part === "head") return [[0, 0.055, 0.055], [0.08, 0.06, 0.07, 0.01], [0.13, 0.078, 0.095, 0.02], [0.22, 0.082, 0.1, 0.01], [0.29, 0.045, 0.05]];
  if (part === "hand") return [[0.01, 0.02, 0.03], [-0.07, 0.018, 0.045], [-0.17, 0.012, 0.03]];
  if (part === "foot") return [[0.03, 0.04, 0.05, -0.005], [end * 0.6, 0.045, 0.1, 0.045], [end, 0.047, 0.13, 0.055]];
  const [top, bottom] = { upperarm: [0.055, 0.042], lowerarm: [0.045, 0.03], thigh: [0.085, 0.058], calf: [0.06, 0.038] }[part]!;
  return [[top! * 0.6, top! * 0.6, top! * 0.6], [0, top!, top!], [end * 0.5, (top! + bottom!) / 2, (top! + bottom!) / 2 * 1.05], [end, bottom!, bottom!]];
}

/** One limb: flat-shaded sides between eight-cornered sections, closed at both ends. */
function limb(document: Document, name: string, end: number, colour: V3) {
  const rings = sections(name, end).map(([y, w, d, ahead = 0]) => Array.from({ length: 8 }, (_, k): V3 => {
    const a = (k + 0.5) / 8 * 2 * Math.PI;
    return [Math.cos(a) * w * 1.05, y, Math.sin(a) * d * 1.05 + ahead];
  })).sort((a, b) => a[0]![1] - b[0]![1]);
  const positions: number[] = [], normals: number[] = [], colours: number[] = [];
  const triangle = (a: V3, b: V3, c: V3) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!], size = Math.hypot(...n) || 1;
    for (const p of [a, b, c]) { positions.push(...p); normals.push(...n.map((x) => x / size)); colours.push(...colour, 1); }
  };
  rings.slice(1).forEach((above, r) => above.forEach((_, k) => {
    const below = rings[r]!, j = (k + 1) % 8;
    triangle(below[k]!, above[k]!, above[j]!); triangle(below[k]!, above[j]!, below[j]!);
  }));
  for (let k = 1; k < 7; k += 1) { triangle(rings[0]![0]!, rings[0]![k]!, rings[0]![k + 1]!); triangle(rings.at(-1)![0]!, rings.at(-1)![k + 1]!, rings.at(-1)![k]!); }
  const buffer = document.getRoot().listBuffers()[0]!, accessor = (type: "VEC3" | "VEC4", values: number[]) => document.createAccessor().setType(type).setArray(new Float32Array(values)).setBuffer(buffer);
  const material = document.getRoot().listMaterials()[0]!;
  return document.createMesh(name).addPrimitive(document.createPrimitive().setMaterial(material).setAttribute("POSITION", accessor("VEC3", positions))
    .setAttribute("NORMAL", accessor("VEC3", normals)).setAttribute("COLOR_0", accessor("VEC4", colours)));
}

/** The joints of `rig` as nodes, with a limb on each when `limbs`. */
export function rigidFigureDocument(rig: Rig, { limbs }: { limbs: boolean }): Document {
  const document = new Document(), world = worldOf(rig, restPoseOf(rig)).p, nodes: Node[] = [];
  document.createBuffer();
  if (limbs) document.createMaterial("humanoid-mannequin").setBaseColorFactor([1, 1, 1, 1]).setRoughnessFactor(0.62).setMetallicFactor(0);
  const scene = document.createScene();
  document.getRoot().setDefaultScene(scene);
  rig.names.forEach((name, k) => {
    const node = document.createNode(name).setTranslation(rig.translation[k]!), child = rig.names.findIndex((_, j) => rig.parent[j] === k && (name !== "chest" || rig.names[j] === "head") && (name !== "pelvis"));
    const end = child >= 0 ? world[child]![1] - world[k]![1] : name.startsWith("foot") ? -world[k]![1] : 0;
    if (limbs) node.setMesh(limb(document, name, end, /_l$/.test(name) ? LEFT : /_r$/.test(name) ? RIGHT : name === "pelvis" ? HIPS : TRUNK));
    if (rig.parent[k]! < 0) scene.addChild(node); else nodes[rig.parent[k]!]!.addChild(node);
    nodes.push(node);
  });
  return document;
}

/** Add `clips`, fitted by `fitRigidFigure`, to a figure's own `document` as animations of its nodes. */
export function addFittedClips(document: Document, clips: readonly FittedClip[], fps = 15): void {
  const nodes = new Map(document.getRoot().listNodes().map((node) => [node.getName(), node])), buffer = document.getRoot().listBuffers()[0] ?? document.createBuffer();
  for (const clip of clips) {
    const last = Object.values(clip.nodes)[0]!.rotation.length - 1, step = Math.max(1, Math.round(clip.rate / fps));
    const frames = Array.from({ length: Math.ceil(last / step) }, (_, k) => k * step).concat(last);
    const input = document.createAccessor().setType("SCALAR").setArray(new Float32Array(frames.map((k) => k / clip.rate))).setBuffer(buffer), animation = document.createAnimation(clip.name);
    for (const [name, { rotation, translation }] of Object.entries(clip.nodes)) {
      const node = nodes.get(name);
      if (!node) throw new Error(`the figure has no node '${name}'`);
      const add = (path: "rotation" | "translation", values: readonly (readonly number[])[]) => {
        const output = document.createAccessor().setType(path === "rotation" ? "VEC4" : "VEC3").setArray(new Float32Array(frames.flatMap((k) => [...values[k]!]))).setBuffer(buffer);
        const sampler = document.createAnimationSampler().setInput(input).setOutput(output).setInterpolation("LINEAR");
        animation.addSampler(sampler).addChannel(document.createAnimationChannel().setSampler(sampler).setTargetPath(path).setTargetNode(node));
      };
      const smooth = rotation.map((q) => [...q]);
      for (let k = 1; k < smooth.length; k += 1) if (smooth[k]!.reduce((sum, v, i) => sum + v * smooth[k - 1]![i]!, 0) < 0) smooth[k] = smooth[k]!.map((v) => -v);
      add("rotation", smooth);
      if (translation) add("translation", translation);
    }
  }
}
