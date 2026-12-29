// A Blender-readable copy of a game-ready glTF (#142). Shipped kits compress for the game: meshopt geometry, quantized
// attributes and KTX2 (Basis) textures. Blender's importer reads none of those, so a render derivative (a portrait or a
// sprite of the shipped Ranger) needs the same figure as a self-contained core-glTF GLB first. The copy decodes, never
// re-authors: geometry is dequantized, each KTX2 texture becomes a PNG of its stored RGBA8 values, and two optional,
// declared steps are reported. Nothing else about the source changes.
import { type Animation, type Document, type Node, NodeIO, PropertyType } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dequantize, prune, unpartition } from "@gltf-transform/functions";
import { MeshoptDecoder } from "meshoptimizer";
import { encodeRgbaPng } from "./effect-flipbook-raster.js";
import { ktx2Rgba } from "./ktx2-decode.js";

/** The game-delivery extensions the copy decodes and then drops. */
export const BLENDER_DECODED_EXTENSIONS = Object.freeze(["EXT_meshopt_compression", "KHR_mesh_quantization", "KHR_texture_basisu"]);

export type BlenderReadableOptions = {
  /**
   * Attach these named clips from another document (a kit's clip library), bound by node name. Each name must occur
   * once in `document`; channels whose target node the figure lacks are skipped and counted.
   */
  clips?: { document: Document; names: readonly string[] };
  /**
   * "drop-neutral" removes morph targets (counted per primitive) whose mesh and node weights are all zero (the base
   * shape is what renders, so the appearance is unchanged); a nonzero weight or a weights animation fails instead.
   * Absent keeps them.
   */
  morphTargets?: "drop-neutral";
};
export type BlenderReadableReport = {
  transcodedTextures: number; droppedExtensions: string[]; droppedMorphTargets: number;
  attachedClips: { name: string; channels: number; skippedChannels: number }[];
};

/** A reader for shipped kit files (.gltf with resources, or .glb) that decodes meshopt. */
export async function kitGltfIO() {
  await MeshoptDecoder.ready;
  return new NodeIO().setAllowNetwork(false).registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
}

/** Turn `document` into its Blender-readable copy in place and report what changed. */
export async function makeBlenderReadable(document: Document, options: BlenderReadableOptions = {}): Promise<BlenderReadableReport> {
  const root = document.getRoot();
  const droppedExtensions = root.listExtensionsUsed().map((extension) => extension.extensionName)
    .filter((name) => BLENDER_DECODED_EXTENSIONS.includes(name)).sort();
  await document.transform(dequantize());
  let transcodedTextures = 0;
  for (const texture of root.listTextures()) {
    if (texture.getMimeType() !== "image/ktx2") continue;
    const { width, height, rgba, level } = await ktx2Rgba(texture.getImage()!, Number.POSITIVE_INFINITY);
    if (level !== 0) throw new Error(`texture '${texture.getName()}' did not transcode at full resolution`);
    texture.setImage(new Uint8Array(encodeRgbaPng(width, height, rgba))).setMimeType("image/png");
    if (texture.getURI()) texture.setURI("");
    transcodedTextures++;
  }
  for (const extension of root.listExtensionsUsed()) {
    if (BLENDER_DECODED_EXTENSIONS.includes(extension.extensionName)) extension.dispose();
  }
  const droppedMorphTargets = options.morphTargets === "drop-neutral" ? dropNeutralMorphTargets(document) : 0;
  const attachedClips = options.clips ? attachClips(document, options.clips.document, options.clips.names) : [];
  // Only orphaned accessors (dropped targets, decoded originals) go; nodes, materials, textures and UVs no texture reads yet stay as shipped.
  await document.transform(prune({ propertyTypes: [PropertyType.ACCESSOR], keepAttributes: true }), unpartition());
  root.listBuffers()[0]?.setURI("");
  return { transcodedTextures, droppedExtensions, droppedMorphTargets, attachedClips };
}

function dropNeutralMorphTargets(document: Document) {
  const root = document.getRoot();
  const zero = (weights: number[]) => weights.every((weight) => weight === 0);
  for (const animation of root.listAnimations()) {
    if (animation.listChannels().some((channel) => channel.getTargetPath() === "weights")) {
      throw new Error(`animation '${animation.getName()}' animates morph weights; they cannot be dropped`);
    }
  }
  let dropped = 0;
  for (const mesh of root.listMeshes()) {
    const targets = mesh.listPrimitives().flatMap((primitive) => primitive.listTargets());
    if (targets.length === 0) continue;
    const nodes = mesh.listParents().filter((parent) => parent.propertyType === "Node") as Node[];
    if (!zero(mesh.getWeights()) || nodes.some((node) => !zero(node.getWeights()))) {
      throw new Error(`mesh '${mesh.getName()}' has nonzero morph weights; dropping its targets would change its shape`);
    }
    for (const primitive of mesh.listPrimitives()) {
      for (const target of primitive.listTargets()) {
        primitive.removeTarget(target);
        for (const attribute of target.listAttributes()) if (attribute.listParents().length <= 1) attribute.dispose();
        target.dispose();
      }
    }
    mesh.setWeights([]);
    for (const node of nodes) node.setWeights([]);
    dropped += targets.length;
  }
  return dropped;
}

function attachClips(document: Document, library: Document, names: readonly string[]) {
  const root = document.getRoot();
  const buffer = root.listBuffers()[0] ?? document.createBuffer();
  const nodes = new Map<string, Node>();
  for (const node of root.listNodes()) {
    if (nodes.has(node.getName())) throw new Error(`node name '${node.getName()}' is not unique; clips bind by name`);
    nodes.set(node.getName(), node);
  }
  return [...names].map((name) => {
    if (root.listAnimations().some((animation) => animation.getName() === name)) throw new Error(`the figure already has a clip '${name}'`);
    const found = library.getRoot().listAnimations().filter((animation) => animation.getName() === name);
    if (found.length !== 1) throw new Error(`clip '${name}' must occur exactly once in the clip library`);
    const source: Animation = found[0]!;
    const animation = document.createAnimation(name);
    let channels = 0, skippedChannels = 0;
    for (const channel of source.listChannels()) {
      const path = channel.getTargetPath();
      if (path === "weights") throw new Error(`clip '${name}' animates morph weights`);
      const node = nodes.get(channel.getTargetNode()?.getName() ?? "");
      if (!node) { skippedChannels++; continue; }
      const sampler = channel.getSampler()!;
      // Float copies: a library may store normalized integer rotations, which getElement decodes.
      const copy = (accessor: ReturnType<typeof sampler.getInput>) => {
        const size = accessor!.getElementSize(), array = new Float32Array(accessor!.getCount() * size), element: number[] = [];
        for (let i = 0; i < accessor!.getCount(); i++) array.set(accessor!.getElement(i, element), i * size);
        return document.createAccessor().setType(accessor!.getType()).setArray(array).setBuffer(buffer);
      };
      const target = document.createAnimationSampler().setInput(copy(sampler.getInput())).setOutput(copy(sampler.getOutput())).setInterpolation(sampler.getInterpolation());
      animation.addSampler(target).addChannel(document.createAnimationChannel().setTargetNode(node).setTargetPath(path!).setSampler(target));
      channels++;
    }
    if (channels === 0) throw new Error(`clip '${name}' targets no node of the figure`);
    return { name, channels, skippedChannels };
  });
}
