/** Compose local published asset entries into named wrappers of a self-contained review GLB. */
import path from "node:path";
import { readFile, realpath } from "node:fs/promises";
import { Document, Material, MathUtils, Mesh, Node, NodeIO, PropertyType, type Accessor, type Extension, type GLTF, type Property, type vec3, type vec4 } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshGPUInstancing, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { copyToDocument, createDefaultPropertyResolver, dedup, unpartition } from "@gltf-transform/functions";
import { MeshoptDecoder } from "meshoptimizer";
import { Matrix4 } from "three";
import { ASSET_BUNDLE_MEDIA_TYPE, createAssetBundleReadSnapshot, parseGltfResourcesBundleManifest, readAssetBundleAttachment, readAssetBundleGltf } from "../src/asset-bundle.ts";
import { hasCode, readPinned, readRegularNoFollow, writeAtomicIfChanged } from "../src/asset-bundle-files.ts";
import { ASSET_BUNDLE_REF_FILE } from "../src/asset-bundle-pack.ts";
import { canonicalJson } from "../src/canonical.ts";
import { portableGltfUri } from "../src/gltf-processing.ts";
import { sha256Bytes } from "../src/hash.ts";
import { createAssetRef } from "../src/operations.ts";

type Placement = readonly [number, number, number, number, number, number, number];
type Binding = { node: string; path: string } & ({ material: true; placements?: never } | { material?: never; placements?: Placement[] });
type TileSampling = {
  stochastic: "hex" | "none"; rotation: "free" | "flip" | "none"; weight: "height" | "luminance";
  latticeScaleRepeats: number; macroMetres: number; macroStrength: number;
};
type TileScale = { tileMetres: number; descriptorSha256: string; sampling?: TileSampling };
type Source = { document: Document; sha256: string; sceneSha256: string; resources: { path: string; sha256: string }[];
  readTileScale?: () => Promise<TileScale> };
type Transform = { translation: vec3; rotation: vec4; scale: vec3 };

function parseBindings(value: unknown): Binding[] {
  if (!Array.isArray(value)) throw new Error("Bindings must be an array");
  const names = new Set<string>();
  return value.map((row: unknown, i) => {
    if (!row || typeof row !== "object" || Array.isArray(row) || !("node" in row) || !("path" in row)
        || typeof row.node !== "string" || !row.node.trim() || Object.keys(row).some((key) => !["node", "path", "placements", "material"].includes(key))) {
      throw new Error(`Binding ${i} must name a wrapper node and a published glTF path`);
    }
    if (names.has(row.node)) throw new Error(`Binding ${i}: duplicate wrapper '${row.node}'`);
    names.add(row.node);
    const sourcePath = portableGltfUri(row.path);
    if (!sourcePath.endsWith(".gltf")) throw new Error(`Binding ${i}: expected a published .gltf path`);
    if ("material" in row) {
      if (row.material !== true || "placements" in row) throw new Error(`Binding ${i}: material bindings cannot have placements`);
      return { node: row.node, path: sourcePath, material: true };
    }
    if (!("placements" in row)) return { node: row.node, path: sourcePath };
    if (!Array.isArray(row.placements) || !row.placements.length) throw new Error(`Binding ${i}: placements must be nonempty`);
    return { node: row.node, path: sourcePath, placements: row.placements.map((placement: unknown, j: number): Placement => {
      if (!Array.isArray(placement) || placement.length !== 7 || !placement.every((part) => typeof part === "number" && Number.isFinite(part))
          || placement.slice(4).some((part) => part === 0)) {
        throw new Error(`Binding ${i}, placement ${j}: expected seven finite numbers with nonzero scales`);
      }
      return [placement[0], placement[1], placement[2], placement[3], placement[4], placement[5], placement[6]];
    }) };
  });
}

function below(directory: string, file: string): boolean {
  const relative = path.relative(directory, file);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

async function localReleaseDigests(directory: string): Promise<Map<string, string> | undefined> {
  let content;
  try {
    content = (await readRegularNoFollow(path.join(directory, "DIGESTS"))).toString("utf8");
  } catch (error) {
    if (hasCode(error, "ENOENT")) return undefined;
    throw error;
  }
  const digests = new Map<string, string>();
  for (const line of content.trim().split("\n")) {
    const [file, hash, extra] = line.trim().split(/\s+/);
    if (!file || !hash || extra || !/^[a-f0-9]{64}$/.test(hash) || digests.has(file)) throw new Error("Invalid release DIGESTS entry");
    digests.set(portableGltfUri(file), hash);
  }
  return digests;
}

async function readFlat(directory: string, file: string) {
  const digests = await localReleaseDigests(directory);
  const checkDigest = (name: string, bytes: Buffer) => {
    if (digests && digests.get(name) !== sha256Bytes(bytes)) throw new Error(`Release digest mismatch or missing pin: ${name}`);
    return bytes;
  };
  const gltf = checkDigest(path.basename(file), await readRegularNoFollow(file));
  const json = JSON.parse(gltf.toString("utf8")) as GLTF.IGLTF;
  const resources = new Map<string, Buffer>();
  for (const resource of [...(json.buffers ?? []), ...(json.images ?? [])]) {
    if (resource.uri === undefined) {
      if ("bufferView" in resource) continue;
      const fallback: unknown = resource.extensions?.[EXTMeshoptCompression.EXTENSION_NAME];
      if (fallback && typeof fallback === "object" && "fallback" in fallback && fallback.fallback === true) continue;
      throw new Error(`${file}: a flat glTF resource has no URI`);
    }
    const uri = portableGltfUri(resource.uri);
    if (resources.has(uri)) continue;
    const target = await realpath(path.join(directory, uri));
    if (!below(directory, target)) throw new Error(`${file}: resource leaves its release directory: ${uri}`);
    resources.set(uri, checkDigest(uri, await readRegularNoFollow(target)));
  }
  return { gltf, resources };
}

function checkedTileSampling(value: unknown): TileSampling | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid terrain sampling");
  const { stochastic, rotation, weight, latticeScaleRepeats, macroMetres, macroStrength } = value as Record<string, unknown>;
  if ((stochastic !== "hex" && stochastic !== "none") || (rotation !== "free" && rotation !== "flip" && rotation !== "none")
      || (weight !== "height" && weight !== "luminance") || typeof latticeScaleRepeats !== "number"
      || !Number.isFinite(latticeScaleRepeats) || latticeScaleRepeats <= 0 || typeof macroMetres !== "number"
      || !Number.isFinite(macroMetres) || macroMetres <= 0 || typeof macroStrength !== "number"
      || !Number.isFinite(macroStrength) || macroStrength < 0 || macroStrength > 1) {
    throw new Error("Invalid or unsupported terrain sampling fields");
  }
  return { stochastic, rotation, weight, latticeScaleRepeats, macroMetres, macroStrength };
}

async function readSource(io: NodeIO, publicDirectory: string, sourcePath: string, wantsMaterial: boolean): Promise<Source> {
  const file = path.join(publicDirectory, sourcePath);
  const selected = /(?:^|\/)scenes\/([^/]+)\/([^/]+)\.gltf$/.exec(sourcePath);
  let closure;
  let readTileScale: Source["readTileScale"];
  if (selected) {
    const bundle = await realpath(path.dirname(path.dirname(path.dirname(file))));
    const ref = createAssetRef(JSON.parse((await readRegularNoFollow(path.join(bundle, ASSET_BUNDLE_REF_FILE))).toString("utf8")));
    if (ref.kind !== "asset-bundle" || ref.mediaType !== ASSET_BUNDLE_MEDIA_TYPE) throw new Error(`${bundle}: invalid bundle export identity`);
    const manifest = parseGltfResourcesBundleManifest(await readPinned(bundle, "manifest.json", ref));
    const snapshot = createAssetBundleReadSnapshot(manifest);
    const [key, variant] = [selected[1]!, selected[2]!];
    closure = await readAssetBundleGltf(bundle, snapshot, key, variant);
    if (wantsMaterial) readTileScale = async () => {
      const carriers = manifest.assets.filter((entry) => entry.attachments.some((attachment) => attachment.name === "terrain-descriptor"));
      if (carriers.length !== 1) throw new Error(`Expected one pinned terrain-descriptor in ${bundle}`);
      const carrier = carriers[0]!;
      const bytes = await readAssetBundleAttachment(bundle, snapshot, carrier.key, carrier.variant, "terrain-descriptor");
      const descriptor = JSON.parse(bytes.toString("utf8")) as { schema?: unknown; layers?: unknown };
      if (descriptor?.schema !== "greyhaven-terrain-descriptor-v1" || !Array.isArray(descriptor.layers)) {
        throw new Error(`Unsupported terrain-descriptor in ${bundle}`);
      }
      const layer = descriptor.layers.filter((entry) => entry?.key === key && entry.variant === variant);
      const tileMetres: unknown = layer[0]?.tileMetres;
      if (layer.length !== 1 || typeof tileMetres !== "number" || !Number.isFinite(tileMetres) || tileMetres <= 0) {
        throw new Error(`Invalid tileMetres for '${key}/${variant}' in ${bundle}`);
      }
      const sampling = checkedTileSampling(layer[0]?.sampling);
      return { tileMetres, descriptorSha256: sha256Bytes(bytes), ...(sampling ? { sampling } : {}) };
    };
  } else {
    const directory = await realpath(path.dirname(file));
    closure = await readFlat(directory, path.join(directory, path.basename(file)));
  }
  const json = JSON.parse(closure.gltf.toString("utf8")) as GLTF.IGLTF;
  const resourceBytes = Object.fromEntries([...closure.resources].map(([uri, bytes]) => [uri, new Uint8Array(bytes)]));
  const document = await io.readJSON({ json, resources: resourceBytes });
  document.getRoot().listExtensionsUsed().find((ext) => ext.extensionName === EXTMeshoptCompression.EXTENSION_NAME)?.dispose();
  const resources = [...closure.resources].map(([resource, bytes]) => ({ path: resource, sha256: sha256Bytes(bytes) }))
    .sort((a, b) => a.path < b.path ? -1 : Number(a.path !== b.path));
  const sceneSha256 = sha256Bytes(closure.gltf);
  const sha256 = sha256Bytes(Buffer.from(canonicalJson({ gltf: sceneSha256, resources })));
  return { document, sha256, sceneSha256, resources, ...(readTileScale ? { readTileScale } : {}) };
}

function placementTransform([x, y, z, yaw, sx, sy, sz]: Placement): Transform {
  return { translation: [x, y, z], rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], scale: [sx, sy, sz] };
}

function composedTransform(placement: Transform, leaf: Node): Transform | undefined {
  const matrix = new Matrix4().fromArray(MathUtils.compose(placement.translation, placement.rotation, placement.scale,
    [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
  matrix.multiply(new Matrix4().fromArray(leaf.getWorldMatrix()));
  const transform: Transform = { translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  MathUtils.decompose(matrix.elements, transform.translation, transform.rotation, transform.scale);
  const rebuilt = MathUtils.compose(transform.translation, transform.rotation, transform.scale,
    [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  // A nonuniform placement outside a rotated model can produce shear. A hierarchy
  // preserves that transform, while a single instanced TRS would change the model.
  return rebuilt.every((value, i) => Math.abs(value - matrix.elements[i]!) < 1e-6) ? transform : undefined;
}

function addBatch(output: Document, wrapper: Node, mesh: Mesh, name: string, values: Transform[]) {
  const extension = output.createExtension(EXTMeshGPUInstancing).setRequired(true);
  const batch = extension.createInstancedMesh();
  const buffer = output.getRoot().listBuffers()[0] ?? output.createBuffer();
  for (const [attribute, key, type] of [
    ["TRANSLATION", "translation", "VEC3"], ["ROTATION", "rotation", "VEC4"], ["SCALE", "scale", "VEC3"],
  ] as const) {
    batch.setAttribute(attribute, output.createAccessor().setBuffer(buffer).setType(type)
      .setArray(new Float32Array(values.flatMap((value) => value[key]))));
  }
  wrapper.addChild(output.createNode(name).setMesh(mesh).setExtension("EXT_mesh_gpu_instancing", batch));
}

function composer(output: Document, source: Document) {
  for (const extension of source.getRoot().listExtensionsUsed()) {
    const composed = output.createExtension(extension.constructor as new (doc: Document) => Extension);
    if (extension.isRequired()) composed.setRequired(true);
  }
  const root = source.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  if (!scene || !scene.listChildren().length) throw new Error("Published glTF has no scene roots");
  const roots = scene.listChildren();
  const shared = createDefaultPropertyResolver(output, source);
  const independent = new Set<string>([PropertyType.NODE, PropertyType.SKIN, PropertyType.ANIMATION,
    PropertyType.ANIMATION_CHANNEL, PropertyType.ANIMATION_SAMPLER]);
  const attach = (wrapper: Node, placement?: Transform) => {
    const local = createDefaultPropertyResolver(output, source);
    const copies = copyToDocument(output, source, [...roots, ...root.listAnimations()],
      (property: Property) => independent.has(property.propertyType) ? local(property) : shared(property));
    const parent = placement === undefined ? wrapper : output.createNode("Placement").setTranslation(placement.translation)
      .setRotation(placement.rotation).setScale(placement.scale);
    if (placement) wrapper.addChild(parent);
    for (const child of roots) {
      const clone = copies.get(child);
      if (!(clone instanceof Node)) throw new Error("Failed to copy a source scene root");
      parent.addChild(clone);
    }
  };
  const leaves: Node[] = [];
  let canInstance = root.listAnimations().length === 0;
  scene.traverse((node) => {
    if (node.getSkin() || node.getCamera() || node.listExtensions().length || node.getWeights().length) canInstance = false;
    const mesh = node.getMesh();
    if (mesh?.listPrimitives().some((primitive) => primitive.getMaterial()?.getExtension("KHR_materials_volume"))) canInstance = false;
    if (mesh) leaves.push(node);
  });
  const meshes = new Map<Mesh, Mesh>();
  const place = (wrapper: Node, placements?: Placement[]) => {
    if (!placements) return attach(wrapper);
    const transforms = placements.map(placementTransform);
    if (placements.length < 2 || !canInstance || transforms.some((transform) => transform.scale.some((scale) => scale < 0))) {
      for (const transform of transforms) attach(wrapper, transform);
      return;
    }
    const batches = leaves.map((leaf) => transforms.map((transform) => composedTransform(transform, leaf)));
    if (batches.some((batch) => batch.some((transform) => transform === undefined))) {
      for (const transform of transforms) attach(wrapper, transform);
      return;
    }
    for (const [i, leaf] of leaves.entries()) {
      const mesh = leaf.getMesh()!;
      let copied = meshes.get(mesh);
      if (!copied) {
        const property = copyToDocument(output, source, [mesh], shared).get(mesh);
        if (!(property instanceof Mesh)) throw new Error("Failed to copy an instanced mesh");
        meshes.set(mesh, copied = property);
      }
      addBatch(output, wrapper, copied, leaf.getName() || mesh.getName(), batches[i]!.filter((item) => item !== undefined));
    }
  };
  let transferredMaterial: Material | undefined;
  const material = (node: Node, tileMetres: number) => {
    if (!transferredMaterial) {
      const materials = root.listMaterials();
      if (materials.length !== 1 || !materials[0]!.getBaseColorTexture()) {
        throw new Error("A terrain material carrier must publish exactly one textured material");
      }
      const copied = copyToDocument(output, source, materials, shared).get(materials[0]!);
      if (!(copied instanceof Material)) throw new Error("Failed to copy the published terrain material");
      transferredMaterial = copied;
    }
    const mesh = node.getMesh()!;
    const world = node.getWorldMatrix();
    const uvs = new Map<Accessor, Accessor>();
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute("POSITION");
      if (!position || position.getType() !== "VEC3") throw new Error(`Terrain node '${node.getName()}' lacks VEC3 positions`);
      let accessor = uvs.get(position);
      if (!accessor) {
        const coords = new Float32Array(position.getCount() * 2);
        const xyz: vec3 = [0, 0, 0];
        for (let i = 0; i < position.getCount(); i++) {
          const [x, y, z] = position.getElement(i, xyz);
          coords[i * 2] = (world[0] * x + world[4] * y + world[8] * z + world[12]) / tileMetres;
          coords[i * 2 + 1] = (world[2] * x + world[6] * y + world[10] * z + world[14]) / tileMetres;
        }
        accessor = output.createAccessor("World XZ UVs").setType("VEC2").setBuffer(position.getBuffer()).setArray(coords);
        uvs.set(position, accessor);
      }
      // A receiver may derive the normal-map tangent frame from these UVs. Any
      // previous TANGENT stream belongs to the old projection and no longer applies.
      primitive.setAttribute("TEXCOORD_0", accessor).setAttribute("TANGENT", null).setMaterial(transferredMaterial);
    }
  };
  return { place, material };
}

export async function composePublishedScene(basePath: string, publicDirectory: string, bindingsPath: string, outputPath: string, receiptPath: string) {
  if (new Set([basePath, bindingsPath, outputPath, receiptPath].map((file) => path.resolve(file))).size !== 4) {
    throw new Error("Base, bindings, output and receipt paths must be distinct");
  }
  const bindings = parseBindings(JSON.parse(await readFile(bindingsPath, "utf8")));
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
  const output = await io.readBinary(await readFile(basePath));
  output.getRoot().listExtensionsUsed().find((ext) => ext.extensionName === EXTMeshoptCompression.EXTENSION_NAME)?.dispose();
  const wrappers = new Map<string, Node>();
  for (const binding of bindings) {
    const nodes = output.getRoot().listNodes().filter((node) => node.getName() === binding.node);
    const node = nodes[0];
    const mesh = node?.getMesh();
    if (nodes.length !== 1 || !node || node.getSkin() || node.getCamera() || (binding.material ? !mesh : !!mesh)) {
      throw new Error(`Expected one ${binding.material ? "terrain mesh node" : "empty wrapper"} named '${binding.node}'`);
    }
    if (binding.material && (node.getExtension("EXT_mesh_gpu_instancing") ||
        output.getRoot().listNodes().some((other) => other !== node && other.getMesh() === mesh))) {
      throw new Error(`Material binding '${binding.node}' requires a uniquely owned, non-instanced mesh`);
    }
    wrappers.set(binding.node, node);
  }
  const sources = new Map<string, { source: Source; apply: ReturnType<typeof composer>; instances: number;
    materialBindings: number; tileScale?: TileScale }>();
  const materialPaths = new Set(bindings.filter((binding) => binding.material).map((binding) => binding.path));
  for (const binding of bindings) {
    let cached = sources.get(binding.path);
    if (!cached) {
      try {
        const source = await readSource(io, publicDirectory, binding.path, materialPaths.has(binding.path));
        cached = { source, apply: composer(output, source.document), instances: 0, materialBindings: 0 };
        sources.set(binding.path, cached);
      } catch (error) {
        throw new Error(`Unable to load published glTF '${binding.path}': ${String(error)}`, { cause: error });
      }
    }
    const wrapper = wrappers.get(binding.node)!;
    wrapper.setExtras({ ...wrapper.getExtras(), publishedScene: binding.path });
    if (binding.material) {
      if (!cached.source.readTileScale) throw new Error(`Material binding '${binding.path}' requires a checked terrain bundle`);
      const scale = cached.tileScale ??= await cached.source.readTileScale();
      cached.apply.material(wrapper, scale.tileMetres);
      wrapper.setExtras({ ...wrapper.getExtras(), publishedMaterial: { ...scale, projection: "world-xz" } });
      cached.materialBindings++;
    } else {
      cached.apply.place(wrapper, binding.placements);
      cached.instances += binding.placements?.length ?? 1;
    }
  }
  await output.transform(dedup({ propertyTypes: [PropertyType.TEXTURE] }), unpartition());
  const assets = [...sources.keys()].sort().map((sourcePath) => {
    const { source, instances, materialBindings, tileScale } = sources.get(sourcePath)!;
    return { path: sourcePath, sha256: source.sha256, sceneSha256: source.sceneSha256, resources: source.resources, instances,
      ...(tileScale ? { materialBindings, materialDescriptorSha256: tileScale.descriptorSha256 } : {}) };
  });
  const glb = Buffer.from(await io.writeBinary(output));
  const receipt = { sha256: sha256Bytes(glb), assets, nodes: output.getRoot().listNodes().length, meshes: output.getRoot().listMeshes().length };
  await writeAtomicIfChanged(path.resolve(path.dirname(outputPath)), path.basename(outputPath), glb);
  await writeAtomicIfChanged(path.resolve(path.dirname(receiptPath)), path.basename(receiptPath), Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`));
  return receipt;
}

if (import.meta.main) {
  const [base, publicDirectory, bindings, output, receipt, ...extra] = process.argv.slice(2);
  if (!base || !publicDirectory || !bindings || !output || !receipt || extra.length) {
    throw new Error("Usage: bun scripts/compose-published-scene.ts BASE.glb PUBLIC_DIR BINDINGS.json OUT.glb RECEIPT.json");
  }
  await composePublishedScene(base, publicDirectory, bindings, output, receipt);
}
