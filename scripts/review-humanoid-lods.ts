// Review renders of the humanoid levels of detail (#995) on three dressed figures, assembled from the pieces' own files
// as a client would: the body's level without the regions the garments hide, plus each garment's level, every piece at
// the same level, posed by the body's idle clip.
//   bun scripts/review-humanoid-lods.ts --body <body downloads with levels> --clips <humanoid.body.male.clips.base.glb>
//     --kit <kit with levels entries> --descriptor <descriptor.json> --out <dir> --work <dir>
//     [--before <body downloads> <kit>]
// The figures are the report compositions of scripts/humanoid-lod-chains.ts. Each one gets a contact sheet
// <out>/<id>.jpg (scripts/review-ranger-lod-sheets.py): rows lod0-lod4 and the impostor, columns the true 1080p pixels
// on the browser's 50 degree camera near (3.5 m) and where each level starts, plus each level's silhouette IoU and
// colour difference against lod0 at every distance (<out>/<id>.json). With `--before` (an earlier release's levels,
// lod1-lod3 at BEFORE_DISTANCES) it also gets <out>/<id>.before-after.jpg: at each of these switches, lod0, the level the
// earlier chain drew there and the level this one draws. Review evidence only; needs ASSET_TOOLING_BLENDER and `ktx`.
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { type Document, type Mesh } from "@gltf-transform/core";
import { copyToDocument, dequantize, prune, unpartition } from "@gltf-transform/functions";
import { BROWSER_FOV_Y, HUMANOID_LOD_DISTANCES, HUMANOID_LOD_LEVELS, humanoidIo, humanoidLevelsVariant, LOD_REPORT_COMPOSITIONS, skinnedMeshNodes, toBrowserDistance } from "./humanoid-lods.ts";
import { layering } from "./lod-layering.ts";
import { sampleClip, skinnedPositions, worldMatrices } from "./skinned-lod.ts";

type Json = Record<string, any>;
const ROOT = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const option = (flag: string) => { const i = args.indexOf(flag); if (i < 0) throw new Error(`missing ${flag}`); return path.resolve(args[i + 1]!); };
/** The browser's camera: 50 degrees vertical. */
const FOV = BROWSER_FOV_Y;
const VIEW = { fov: FOV, pitch: 0.12, yaw: 25, res: [1920, 1080], fps: 30 };
/** The levels after lod0, by scene name. */
const LEVELS = HUMANOID_LOD_LEVELS.map(({ level }) => level as string);
const DISTANCES = [
  { label: "a-near", distance: 3.5 },
  ...HUMANOID_LOD_DISTANCES.map((distance, i) => ({ label: `${String.fromCharCode(98 + i)}-from-${LEVELS[i]}`, distance: +toBrowserDistance(distance).toFixed(2) })),
];
/** The earlier chain's (#995) lod0, lod1 and lod2 ends at the 60 degree reference, for the before/after sheet. */
const BEFORE_DISTANCES = [12, 28, 56];
const BEFORE_LEVELS = ["lod1", "lod2", "lod3"];
const POSES = [{ id: "idle", clip: "Idle_Loop", timeSeconds: 0.625 }];
const SKIN: [number, number, number, number] = [0.6, 0.42, 0.33, 1];

/** The posed positions and indices of each layer of a composed figure: `body`, and each garment by its mesh id. */
function layers(document: Document) {
  const clip = document.getRoot().listAnimations().find((animation) => animation.getName() === POSES[0]!.clip)!;
  const world = worldMatrices(document, sampleClip(clip, POSES[0]!.timeSeconds));
  const out = new Map<string, { positions: number[]; indices: number[] }>();
  for (const node of skinnedMeshNodes(document)) {
    const layer = node.getName().includes("/") ? node.getName().split("/")[0]! : "body";
    const entry = out.get(layer) ?? { positions: [], indices: [] };
    for (const primitive of node.getMesh()!.listPrimitives()) {
      const base = entry.positions.length / 3;
      for (const value of skinnedPositions(node, primitive, world)) entry.positions.push(value);
      for (const index of primitive.getIndices()!.getArray()!) entry.indices.push(base + index);
    }
    out.set(layer, entry);
  }
  return new Map([...out].map(([name, { positions, indices }]) => [name, { positions: new Float32Array(positions), indices: new Uint32Array(indices) }]));
}

/** `lod0` drawing level `level` (a scene name; lod0 itself when absent) of its levels file: each mesh's primitives take the indices of `<mesh>.<level>`. */
function atLevel(lod0: Document, levels: Document | undefined, level: string | undefined) {
  if (!level) return lod0;
  const byName = new Map(levels!.getRoot().listMeshes().map((mesh) => [mesh.getName(), mesh]));
  for (const mesh of lod0.getRoot().listMeshes()) {
    const source = byName.get(`${mesh.getName()}.${level}`);
    const kept = (source?.getExtras().lod0Primitives as number[] | undefined) ?? [];
    mesh.listPrimitives().forEach((primitive, p) => {
      const at = kept.indexOf(p);
      if (at < 0) { primitive.dispose(); return; }
      const indices = source!.listPrimitives()[at]!.getIndices()!;
      primitive.setIndices(lod0.createAccessor().setType("SCALAR").setArray(new Uint32Array(indices.getArray()!)).setBuffer(lod0.getRoot().listBuffers()[0]!));
    });
  }
  // A mesh the level leaves nothing of has no node at that level.
  for (const node of lod0.getRoot().listNodes()) if (node.getMesh() && !node.getMesh()!.listPrimitives().length) node.dispose();
  for (const mesh of lod0.getRoot().listMeshes()) if (!mesh.listPrimitives().length) mesh.dispose();
  return lod0;
}

async function main() {
  const body = option("--body"), kit = option("--kit"), out = option("--out"), work = option("--work");
  const descriptor = JSON.parse(await readFile(option("--descriptor"), "utf8")) as Json;
  const examples = JSON.parse(await readFile(path.join(ROOT, "review/humanoid-clothing/examples.json"), "utf8")) as Json;
  const palette = new Map((descriptor.palette as Json[]).map((colour) => [colour.id, colour.rgb as number[]]));
  const blender = process.env.ASSET_TOOLING_BLENDER;
  if (!blender) throw new Error("set ASSET_TOOLING_BLENDER to the pinned Blender (mise run setup:blender)");
  const io = humanoidIo();
  const beforeAt = args.indexOf("--before");
  const sources = [{ prefix: "", body, kit }, ...(beforeAt >= 0 ? [{ prefix: "before.", body: path.resolve(args[beforeAt + 1]!), kit: path.resolve(args[beforeAt + 2]!) }] : [])];
  const manifests = new Map<string, Json>();
  for (const source of sources) manifests.set(source.kit, JSON.parse(await readFile(path.join(source.kit, "manifest.json"), "utf8")) as Json);
  const scene = (kitDir: string, key: string, variant: string) => {
    const entry = (manifests.get(kitDir)!.assets as Json[]).find((asset) => asset.key === key && asset.variant === variant);
    if (!entry) throw new Error(`${kitDir} has no ${key}/${variant}`);
    return io.read(path.join(kitDir, entry.path));
  };
  const clips = await io.read(option("--clips"));
  await mkdir(out, { recursive: true });
  for (const { id, figure } of LOD_REPORT_COMPOSITIONS) {
    const item = (examples.items as Json[]).find((entry) => entry.id === id)!;
    const meshes = (item.meshes as string[]).map((mesh) => (descriptor.meshes as Json[]).find((entry) => entry.id === mesh)!);
    const hidden = new Set(meshes.flatMap((mesh) => mesh.variants.find((variant: Json) => variant.variant === figure).hides as string[]));
    const key = `humanoid.body.${figure}`;
    const levels: { label: string; glb: string }[] = [], posed = new Map<string, ReturnType<typeof layers>>();
    const dir = path.join(work, id);
    await mkdir(dir, { recursive: true });
    // The dressed figure at one level of one source (this chain, or the earlier one with --before): the body's level
    // without the hidden regions and every garment's level, posed by the idle clip.
    const compose = async (source: (typeof sources)[number], level: string | undefined) => {
      const composed = atLevel(await io.read(path.join(source.body, `${key}.default.gltf`)), level ? await io.read(path.join(source.body, `${key}.${humanoidLevelsVariant("default")}.gltf`)) : undefined, level);
      const root = composed.getRoot(), main = root.listScenes()[0]!;
      for (const node of root.listNodes()) if (node.getMesh() && hidden.has(node.getName())) { node.getMesh()!.dispose(); node.dispose(); }
      for (const material of root.listMaterials()) if (!material.getBaseColorTexture()) material.setBaseColorFactor(SKIN);
      const joints = new Map(root.listNodes().map((node) => [node.getName(), node]));
      for (const mesh of meshes) {
        const garment = atLevel(await scene(source.kit, mesh.entry, figure), level ? await scene(source.kit, mesh.entry, humanoidLevelsVariant(figure)) : undefined, level);
        for (const material of garment.getRoot().listMaterials()) {
          const zone = item.perMesh?.[mesh.id]?.[material.getName()] ?? item.zones?.[material.getName()];
          const rgb = palette.get(zone?.colour) ?? [0.5, 0.5, 0.5];
          material.setBaseColorFactor([rgb[0]!, rgb[1]!, rgb[2]!, 1]).setMetallicFactor(material.getName() === "metal" ? 0.6 : 0).setRoughnessFactor(0.7);
        }
        const meshNodes = garment.getRoot().listNodes().filter((node) => node.getMesh() && node.getSkin());
        if (!meshNodes.length) continue; // dropped at this level
        const sourceSkin = meshNodes[0]!.getSkin()!;
        const map = copyToDocument(composed, garment, [...meshNodes.map((node) => node.getMesh()!), sourceSkin.getInverseBindMatrices()!]);
        const skin = composed.createSkin(mesh.id).setInverseBindMatrices(map.get(sourceSkin.getInverseBindMatrices()!) as never);
        for (const joint of sourceSkin.listJoints()) skin.addJoint(joints.get(joint.getName())!);
        for (const node of meshNodes) main.addChild(composed.createNode(`${mesh.id}/${node.getName()}`).setMesh(map.get(node.getMesh()!) as Mesh).setSkin(skin));
      }
      await composed.transform(prune({ keepAttributes: true, keepIndices: true, keepLeaves: true }), unpartition(), dequantize());
      // Blender reads PNG, not KTX2.
      const temporary = await mkdtemp(path.join(process.env.TMPDIR ?? "/tmp", "humanoid-lods-ktx-"));
      for (const [n, texture] of root.listTextures().entries()) {
        if (texture.getMimeType() !== "image/ktx2") continue;
        await writeFile(path.join(temporary, `${n}.ktx2`), texture.getImage()!);
        execFileSync("ktx", ["extract", "--transcode", "rgba8", path.join(temporary, `${n}.ktx2`), path.join(temporary, `${n}.png`)]);
        texture.setImage(new Uint8Array(await readFile(path.join(temporary, `${n}.png`)))).setMimeType("image/png");
      }
      await rm(temporary, { recursive: true, force: true });
      for (const extension of root.listExtensionsUsed()) {
        if (["KHR_mesh_quantization", "KHR_texture_basisu", "EXT_meshopt_compression"].includes(extension.extensionName)) extension.dispose();
      }
      // The idle clip, by joint name.
      const buffer = root.listBuffers()[0]!;
      for (const clip of clips.getRoot().listAnimations().filter((animation) => POSES.some((pose) => pose.clip === animation.getName()))) {
        const animation = composed.createAnimation(clip.getName());
        for (const channel of clip.listChannels()) {
          const node = joints.get(channel.getTargetNode()?.getName() ?? ""), sampler = channel.getSampler()!;
          if (!node) continue;
          const copy = (accessor: ReturnType<typeof sampler.getInput>) => composed.createAccessor().setType(accessor!.getType()).setArray(accessor!.getArray()!.slice()).setBuffer(buffer);
          const target = composed.createAnimationSampler().setInput(copy(sampler.getInput())).setOutput(copy(sampler.getOutput())).setInterpolation(sampler.getInterpolation());
          animation.addSampler(target).addChannel(composed.createAnimationChannel().setTargetNode(node).setTargetPath(channel.getTargetPath()!).setSampler(target));
        }
      }
      const label = `${source.prefix}${level ?? "lod0"}`;
      posed.set(label, layers(composed));
      const file = path.join(dir, `${label}.glb`);
      await io.write(file, composed);
      levels.push({ label, glb: file });
    };
    await compose(sources[0]!, undefined);
    for (const level of LEVELS) await compose(sources[0]!, level);
    if (sources[1]) for (const level of BEFORE_LEVELS) await compose(sources[1], level);

    const render = path.join(dir, "render"), sheets = path.join(dir, "sheets");
    await rm(render, { recursive: true, force: true });
    await writeFile(path.join(dir, "job.json"), JSON.stringify({ ...VIEW, levels, poses: POSES, distances: DISTANCES }, null, 1));
    execFileSync(blender, ["-b", "--factory-startup", "-t", "6", "-P", path.join(ROOT, "scripts/review-ranger-lod-render.py"), "--", path.join(dir, "job.json"), render], { stdio: ["ignore", "ignore", "inherit"] });
    await writeFile(path.join(dir, "distances.json"), JSON.stringify(DISTANCES));
    // Rows: this chain's levels; with --before, a second sheet of lod0, the earlier chain's level and this one's at each switch.
    const beforeAt = (distance: number) => BEFORE_LEVELS[BEFORE_DISTANCES.filter((end) => toBrowserDistance(end) <= distance + 1e-6).length - 1] ?? "lod0";
    const layout = {
      levels: ["lod0", ...LEVELS],
      ...(sources[1] ? { beforeAfter: { distances: DISTANCES.slice(1).map(({ label }) => label), rows: [
        { label: "lod0", cells: Object.fromEntries(DISTANCES.slice(1).map(({ label }) => [label, "lod0"])) },
        { label: "before (#995)", cells: Object.fromEntries(DISTANCES.slice(1).map(({ label, distance }) => [label, beforeAt(distance) === "lod0" ? "lod0" : `before.${beforeAt(distance)}`])) },
        { label: "after (#1002)", cells: Object.fromEntries(DISTANCES.slice(1).map(({ label }, i) => [label, LEVELS[i]!])) },
      ] } } : {}),
    };
    await writeFile(path.join(dir, "layout.json"), JSON.stringify(layout));
    const metrics = JSON.parse(execFileSync("python3", [path.join(ROOT, "scripts/review-ranger-lod-sheets.py"), render, sheets, path.join(dir, "distances.json"), path.join(dir, "layout.json")], { encoding: "utf8", maxBuffer: 1 << 26 }));
    execFileSync("cp", [path.join(sheets, "idle.jpg"), path.join(out, `${id}.jpg`)]);
    if (sources[1]) execFileSync("cp", [path.join(sheets, "idle.before-after.jpg"), path.join(out, `${id}.before-after.jpg`)]);
    // Each garment over the body, both at the same level (a figure switches as a whole), in the idle pose: how far the
    // body comes out through the garment beyond where LOD0 has it, in metres and in pixels where the level starts.
    // A garment the level drops has nothing to poke through.
    const lod0 = posed.get("lod0")!;
    const pokes = LEVELS.map((level, l) => {
      const pixelM = (2 * DISTANCES[l + 1]!.distance * Math.tan((FOV / 2) * Math.PI / 180)) / VIEW.res[1]!;
      const at = posed.get(level)!;
      const layer = (name: string) => ({ positions: lod0.get(name)!.positions, lod0: lod0.get(name)!.indices, level: at.get(name)!.indices });
      return { level, fromM: DISTANCES[l + 1]!.distance, garments: Object.fromEntries(meshes.filter((mesh) => at.has(mesh.id)).map((mesh) => {
        const result = layering(layer("body"), layer(mesh.id), 0.05, pixelM / 2);
        return [mesh.id, { maxPokeM: +result.maxPokeM.toFixed(4), maxPokePx: +(result.maxPokeM / pixelM).toFixed(2), poked: result.poked, samples: result.samples }];
      })), dropped: meshes.filter((mesh) => !at.has(mesh.id)).map((mesh) => mesh.id) };
    });
    await writeFile(path.join(out, `${id}.json`), `${JSON.stringify({ composition: id, figure, distances: DISTANCES, metrics: metrics.idle ?? metrics, pokes }, null, 2)}\n`);
    console.error(`${id}: ${path.join(out, `${id}.jpg`)}`);
  }
}

await main();
