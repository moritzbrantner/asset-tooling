#!/usr/bin/env bun
// Review evidence for the Ranger LOD parts (#907): the composed look (the dressed male Ranger as the clients draw it,
// every part at the same level) assembled from the part candidates, rendered in the sampled gameplay poses at the game
// camera's close, near and switch distances, as contact sheets with silhouette metrics. It goes beside the candidates
// in <parts>/composed/; it is evidence for the reviewer, not a candidate, and it never approves one (Atlas Decision
// 7.1.9).
//
//   bun scripts/review-ranger-lod-parts.ts --parts review/ranger-lod-parts --work <dir>
//
// The poses play from the body candidate's own clip libraries (its clips/, kept inside the humanoid joint limits,
// #914). --work receives the Blender-readable copies and full-size renders (keep it outside the repository). Blender runs headless
// (ASSET_TOOLING_BLENDER) only when the parts' level GLBs differ from the ones the existing evidence rendered.
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { type Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { copyToDocument, dequantize, prune, unpartition } from "@gltf-transform/functions";
import { MeshoptDecoder } from "meshoptimizer";
import { canonicalJson, stablePrettyJson } from "../src/canonical.js";
import { hashRepositoryFiles, verifyProductionCandidate } from "../src/production-candidate.js";
import { BODY, CAMERA, CONFIG, GARMENTS, garmentPart, LEVEL_FILES } from "./build-ranger-lod-parts.js";

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, "..");
/** The audit's (#858) view of the dressed Ranger: slightly above, from the front-left quarter. */
const VIEW = { fov: CAMERA.fovDegrees, pitch: 0.12, yaw: 25, res: [1920, CAMERA.heightPx], fps: 30 };
const DISTANCES = [
  { label: "a-close", distance: 1.5, focusHeight: 0.62 },
  { label: "b-near", distance: CAMERA.nearM },
  ...CONFIG.levels.map((level, i) => ({ label: `${String.fromCharCode(99 + i)}-switch${level.level}`, distance: level.switchDistanceM })),
];
/** Review-only colours for the garments' material zones (the game tints them at run time from texture arrays). */
const ZONE_TINTS: Record<string, [number, number, number, number]> = {
  cloth: [0.28, 0.36, 0.22, 1],
  leather: [0.34, 0.21, 0.11, 1],
  metal: [0.62, 0.62, 0.64, 1],
};

function parseArgs(argv: string[]) {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!["--parts", "--work"].includes(argv[i]!)) throw new Error(`unknown argument '${argv[i]}'`);
    args[argv[i]!.slice(2)] = path.resolve(argv[i + 1]!);
  }
  if (!args.parts || !args.work) throw new Error("usage: review-ranger-lod-parts.ts --parts <dir> --work <dir>");
  return args as { parts: string; work: string };
}

/**
 * One level of the composed look, as the clients assemble it: the body's level without the regions the garments hide,
 * and each garment's level with its skin rebound to the body's joints by name (the rigs match at rest, which the build
 * checks).
 */
async function compose(io: NodeIO, parts: string, file: string, hidden: Set<string>) {
  const body = await io.read(path.join(parts, BODY.id, file));
  const root = body.getRoot();
  const scene = root.listScenes()[0]!;
  for (const node of root.listNodes()) {
    if (node.getMesh() && hidden.has(node.getName())) {
      node.getSkin()?.dispose();
      node.getMesh()!.dispose();
      node.dispose();
    }
  }
  const joints = new Map(root.listNodes().map((node) => [node.getName(), node]));
  for (const garment of GARMENTS) {
    const source = await io.read(path.join(parts, garmentPart(garment).id, file));
    const meshNodes = source.getRoot().listNodes().filter((node) => node.getMesh() && node.getSkin());
    const sourceSkin = meshNodes[0]!.getSkin()!;
    const map = copyToDocument(body, source, [...meshNodes.map((node) => node.getMesh()!), sourceSkin.getInverseBindMatrices()!]);
    const skin = body.createSkin(`ranger.${garment}`).setInverseBindMatrices(map.get(sourceSkin.getInverseBindMatrices()!) as never);
    for (const joint of sourceSkin.listJoints()) skin.addJoint(joints.get(joint.getName())!);
    for (const node of meshNodes) {
      const name = `ranger.${garment}/${node.getName()}`;
      scene.addChild(body.createNode(name).setMesh((map.get(node.getMesh()!) as never as import("@gltf-transform/core").Mesh).setName(name)).setSkin(skin));
    }
  }
  await body.transform(prune({ keepAttributes: true, keepIndices: true, keepLeaves: true }), unpartition());
  return body;
}

/** A Blender-readable copy: float attributes, PNG textures, tinted garment zones and the review clips attached. */
async function reviewCopy(io: NodeIO, document: Document, clipDir: string, out: string) {
  await document.transform(dequantize());
  const temporary = await mkdtemp(path.join(process.env.TMPDIR ?? "/tmp", "ranger-lod-ktx-"));
  for (const [n, texture] of document.getRoot().listTextures().entries()) {
    if (texture.getMimeType() !== "image/ktx2") continue;
    const source = path.join(temporary, `${n}.ktx2`), target = path.join(temporary, `${n}.png`);
    await writeFile(source, texture.getImage()!);
    execFileSync("ktx", ["extract", "--transcode", "rgba8", source, target]);
    texture.setImage(new Uint8Array(await readFile(target))).setMimeType("image/png");
  }
  await rm(temporary, { recursive: true, force: true });
  for (const extension of document.getRoot().listExtensionsUsed()) {
    if (["KHR_mesh_quantization", "KHR_texture_basisu"].includes(extension.extensionName)) extension.dispose();
  }
  for (const material of document.getRoot().listMaterials()) {
    const tint = ZONE_TINTS[material.getName()];
    if (tint) material.setBaseColorFactor(tint).setMetallicFactor(material.getName() === "metal" ? 0.6 : 0).setRoughnessFactor(0.7);
  }
  const nodes = new Map(document.getRoot().listNodes().map((node) => [node.getName(), node]));
  const buffer = document.getRoot().listBuffers()[0]!;
  const wanted = new Set(CONFIG.poses.map((pose) => pose.clip));
  for (const library of ["base", "strike", "bow"]) {
    const clips = await io.read(path.join(clipDir, `humanoid.body.male.clips.${library}.glb`));
    for (const source of clips.getRoot().listAnimations()) {
      if (!wanted.has(source.getName())) continue;
      const animation = document.createAnimation(source.getName());
      for (const channel of source.listChannels()) {
        const node = nodes.get(channel.getTargetNode()?.getName() ?? "");
        const sampler = channel.getSampler()!;
        if (!node) continue;
        const copy = (accessor: ReturnType<typeof sampler.getInput>) =>
          document.createAccessor().setType(accessor!.getType()).setArray(accessor!.getArray()!.slice()).setBuffer(buffer);
        const target = document.createAnimationSampler().setInput(copy(sampler.getInput())).setOutput(copy(sampler.getOutput())).setInterpolation(sampler.getInterpolation());
        animation.addSampler(target).addChannel(document.createAnimationChannel().setTargetNode(node).setTargetPath(channel.getTargetPath()!).setSampler(target));
      }
    }
  }
  await io.write(out, document);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const ids = [BODY.id, ...GARMENTS.map((garment) => garmentPart(garment).id)];
  const rendered: Record<string, Record<string, string>> = {};
  const hidden = new Set<string>();
  for (const id of ids) {
    const { manifest } = await verifyProductionCandidate(path.join(args.parts, id), { repositoryRoot: REPOSITORY_ROOT });
    // The level GLBs and (#914) the clip libraries the poses play from: a change of either renders again.
    rendered[id] = Object.fromEntries(manifest.artifacts.filter((artifact) => artifact.role === "lod" || (id === BODY.id && artifact.role === "clip-library")).map((artifact) => [artifact.path, artifact.sha256]));
    if (id !== BODY.id) {
      const alignment = JSON.parse(await readFile(path.join(args.parts, id, "evidence", "socket-alignment.json"), "utf8"));
      for (const region of alignment.garment.hides) hidden.add(region);
    }
  }
  const composedDir = path.join(args.parts, "composed");
  const existing = await readFile(path.join(composedDir, "silhouette-review.json"), "utf8").then(JSON.parse).catch(() => null);
  if (existing && canonicalJson(existing.levels) === canonicalJson(rendered)) {
    console.log(JSON.stringify({ status: "unchanged", reason: "the evidence already renders these exact level GLBs" }));
    return;
  }
  const blender = process.env.ASSET_TOOLING_BLENDER;
  if (!blender) throw new Error("set ASSET_TOOLING_BLENDER to the pinned Blender (mise run setup:blender)");

  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
  const glbDir = path.join(args.work, "glb"), renderDir = path.join(args.work, "render"), sheetDir = path.join(composedDir, "review");
  await rm(renderDir, { recursive: true, force: true });
  await mkdir(glbDir, { recursive: true });
  const levels = [];
  for (const file of LEVEL_FILES) {
    const out = path.join(glbDir, `composed.${file}`);
    await reviewCopy(io, await compose(io, args.parts, file, hidden), path.join(args.parts, BODY.id, "clips"), out);
    levels.push({ label: path.basename(file, ".glb"), glb: out });
  }
  const job = { ...VIEW, levels, poses: CONFIG.poses, distances: DISTANCES };
  await writeFile(path.join(args.work, "job.json"), JSON.stringify(job, null, 1));
  execFileSync(blender, ["-b", "--factory-startup", "-P", path.join(REPOSITORY_ROOT, "scripts", "review-ranger-lod-render.py"), "--", path.join(args.work, "job.json"), renderDir], { stdio: ["ignore", "ignore", "inherit"] });
  await writeFile(path.join(args.work, "distances.json"), JSON.stringify(DISTANCES));
  await rm(sheetDir, { recursive: true, force: true });
  const metrics = JSON.parse(execFileSync("python3", [path.join(REPOSITORY_ROOT, "scripts", "review-ranger-lod-sheets.py"), renderDir, sheetDir, path.join(args.work, "distances.json")], { encoding: "utf8", maxBuffer: 1 << 26 }));

  const worst = (level: string, label: string) => Math.min(...Object.values(metrics).map((pose: any) => pose[label]?.[level]?.silhouetteIoU ?? 1));
  const summary = CONFIG.levels.map((level, i) => `lod${level.level} IoU ≥ ${worst(`lod${level.level}`, DISTANCES[2 + i]!.label).toFixed(3)} at its ${level.switchDistanceM} m switch`).join(", ");
  await writeFile(path.join(composedDir, "silhouette-review.json"), stablePrettyJson({
    schema: "asset-tooling-silhouette-review-v1",
    look: "The composed dressed male Ranger: the body's level without the regions the seven garments hide plus each garment's level, every part at the same level, assembled from the part candidates.",
    renderer: `Blender ${JSON.parse(await readFile(path.join(REPOSITORY_ROOT, "adapters", "blender", "release.json"), "utf8")).version} EEVEE, headless`,
    tools: await hashRepositoryFiles(REPOSITORY_ROOT, ["scripts/review-ranger-lod-parts.ts", "scripts/review-ranger-lod-render.py", "scripts/review-ranger-lod-sheets.py"]),
    view: { ...VIEW, note: "pitch in radians, yaw in degrees from the figure's front; 1080p crops of the true pixels" },
    zoneTints: ZONE_TINTS,
    hiddenBodyRegions: [...hidden].sort(),
    levels: rendered,
    poses: CONFIG.poses,
    distances: DISTANCES,
    summary,
    metrics,
    sheets: Object.keys(metrics).sort().map((pose) => `review/${pose}.jpg`),
  }));
  console.log(JSON.stringify({ status: "rendered", summary }, null, 1));
}

if (import.meta.main) await main();
