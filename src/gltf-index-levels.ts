// Index-only levels of detail as one glTF beside LOD0 (#995, docs/levels-of-detail.md#characters).
//
// A level is a new index buffer over LOD0's own vertices, so a file of levels needs nothing of LOD0's but its indices:
// its JSON is LOD0's, with every mesh node copied once per level (`<node>.lod1`, ...) onto a mesh whose primitives keep
// LOD0's attribute and morph-target accessors and read their own index accessor, and one scene per level (`lod1`, ...;
// the default scene is the first) holding the rig and that level's mesh nodes. The vertex data stays where LOD0 keeps
// it: the new index views go after LOD0's buffer (a source GLB, whose bundle export shares that prefix with LOD0's
// resource) or into a buffer of their own (a published download beside LOD0's .bin).
type Json = Record<string, any>;

/** One level: its name (the scene and the node suffix) and, per LOD0 mesh index, an index array per primitive. */
export type IndexOnlyLevel = { name: string; meshes: ReadonlyMap<number, readonly Uint32Array[]> };

const ELEMENT_ARRAY_BUFFER = 34963;
const UNSIGNED_SHORT = 5123, UNSIGNED_INT = 5125;
const align4 = (value: number) => (value + 3) & ~3;

/** The skinned mesh nodes a levels file copies, in node order. */
export function skinnedMeshNodes(json: Json): number[] {
  return (json.nodes ?? []).flatMap((node: Json, index: number) => (node.mesh !== undefined && node.skin !== undefined ? [index] : []));
}

/**
 * The levels glTF of `lod0` (glTF JSON whose buffer 0 holds the vertex data): `levels` in order, each a scene. `into`
 * says where the new index views go: `{ append: byteLength }` after buffer 0's `byteLength` bytes (returning the bytes
 * to append, padding first), or `{ uri }` into a new last buffer with that URI. Every skinned mesh node of LOD0 needs
 * indices for each of its primitives in every level; a node without a skin stays where it is and draws in every level.
 */
export function indexOnlyLevelsGltf(lod0: Json, levels: readonly IndexOnlyLevel[], into: { append: number } | { uri: string }): { json: Json; bin: Buffer } {
  if (!levels.length) throw new Error("a levels file needs at least one level");
  if (new Set(levels.map(({ name }) => name)).size !== levels.length) throw new Error("level names repeat");
  const json = structuredClone(lod0) as Json;
  const nodes: Json[] = json.nodes ?? [], meshes: Json[] = json.meshes ?? [], accessors: Json[] = json.accessors ?? [];
  const views: Json[] = json.bufferViews ?? (json.bufferViews = []), buffers: Json[] = json.buffers ?? [];
  if (!buffers.length) throw new Error("LOD0 has no buffer");
  const meshNodes = skinnedMeshNodes(json);
  if (!meshNodes.length) throw new Error("LOD0 has no skinned mesh node");
  const scene = (json.scenes ?? [])[json.scene ?? 0];
  if (!scene) throw new Error("LOD0 has no default scene");

  // The rig stays; the mesh nodes leave their parents (a skinned mesh ignores its node's transform) and every scene.
  const moved = new Set(meshNodes);
  for (const node of nodes) {
    if (!node.children) continue;
    node.children = node.children.filter((child: number) => !moved.has(child));
    if (!node.children.length) delete node.children;
  }
  const roots: number[] = scene.nodes.filter((index: number) => !moved.has(index));

  const parts: Buffer[] = [];
  let offset = "append" in into ? align4(into.append) : 0;
  const start = offset;
  if ("append" in into && offset > into.append) parts.push(Buffer.alloc(offset - into.append));
  const bufferIndex = "append" in into ? 0 : buffers.length;
  const indexAccessor = (indices: Uint32Array, vertexCount: number) => {
    const wide = vertexCount > 65535;
    const bytes = wide ? Buffer.from(new Uint32Array(indices).buffer) : Buffer.from(new Uint16Array(indices).buffer);
    for (const index of indices) if (index >= vertexCount) throw new Error(`index ${index} is past the primitive's ${vertexCount} vertices`);
    views.push({ buffer: bufferIndex, byteOffset: offset, byteLength: bytes.byteLength, target: ELEMENT_ARRAY_BUFFER });
    parts.push(bytes);
    offset += bytes.byteLength;
    const padding = align4(offset) - offset;
    if (padding) { parts.push(Buffer.alloc(padding)); offset += padding; }
    accessors.push({ bufferView: views.length - 1, componentType: wide ? UNSIGNED_INT : UNSIGNED_SHORT, count: indices.length, type: "SCALAR" });
    return accessors.length - 1;
  };

  const scenes = levels.map((level) => {
    const levelNodes: number[] = [];
    for (const nodeIndex of meshNodes) {
      const node = nodes[nodeIndex]!, mesh = meshes[node.mesh]!;
      const indices = level.meshes.get(node.mesh);
      if (!indices || indices.length !== mesh.primitives.length) throw new Error(`${level.name}: mesh ${node.mesh} ('${mesh.name}') needs indices for its ${mesh.primitives.length} primitive(s)`);
      // A primitive the level leaves no triangle of (a small loose part let go) is left out; `extras.lod0Primitives`
      // names the LOD0 primitive each kept one draws, and a mesh with none left gets no node at this level.
      const kept = mesh.primitives.flatMap((primitive: Json, p: number) => {
        if ((primitive.mode ?? 4) !== 4) throw new Error(`mesh '${mesh.name}' primitive ${p} is not a triangle list`);
        if (indices[p]!.length % 3) throw new Error(`${level.name}: mesh '${mesh.name}' primitive ${p} has a partial triangle`);
        return indices[p]!.length ? [p] : [];
      });
      if (!kept.length) continue;
      const primitives = kept.map((p: number) => {
        const primitive = mesh.primitives[p], vertexCount = accessors[primitive.attributes.POSITION]!.count as number;
        return { ...structuredClone(primitive), indices: indexAccessor(indices[p]!, vertexCount) };
      });
      const clone = structuredClone(mesh);
      meshes.push({ ...clone, name: `${mesh.name ?? `mesh${node.mesh}`}.${level.name}`, primitives, extras: { ...(clone.extras ?? {}), lod0Primitives: kept } });
      const { children: _children, mesh: _mesh, ...rest } = structuredClone(node);
      nodes.push({ ...rest, name: `${node.name ?? `node${nodeIndex}`}.${level.name}`, mesh: meshes.length - 1 });
      levelNodes.push(nodes.length - 1);
    }
    return { name: level.name, nodes: [...roots, ...levelNodes] };
  });

  // LOD0's mesh nodes and meshes go: drop them and renumber what points at nodes and meshes.
  const keptNodes = nodes.map((_node, index) => !moved.has(index));
  const nodeMap = new Map<number, number>();
  keptNodes.forEach((kept, index) => { if (kept) nodeMap.set(index, nodeMap.size); });
  const lod0Meshes = new Set(meshNodes.map((index) => nodes[index]!.mesh as number));
  const stillUsed = new Set(nodes.flatMap((node, index) => (keptNodes[index] && node.mesh !== undefined ? [node.mesh as number] : [])));
  const meshMap = new Map<number, number>();
  meshes.forEach((_mesh, index) => { if (!lod0Meshes.has(index) || stillUsed.has(index)) meshMap.set(index, meshMap.size); });
  const node = (index: number) => {
    const mapped = nodeMap.get(index);
    if (mapped === undefined) throw new Error(`node ${index} is a LOD0 mesh node that something else still points at`);
    return mapped;
  };
  json.nodes = nodes.filter((_node, index) => keptNodes[index]).map((entry) => ({
    ...entry, ...(entry.children ? { children: entry.children.map(node) } : {}), ...(entry.mesh !== undefined ? { mesh: meshMap.get(entry.mesh) } : {}),
  }));
  json.meshes = meshes.filter((_mesh, index) => meshMap.has(index));
  for (const skin of json.skins ?? []) {
    skin.joints = skin.joints.map(node);
    if (skin.skeleton !== undefined) skin.skeleton = node(skin.skeleton);
  }
  for (const animation of json.animations ?? []) for (const channel of animation.channels ?? []) {
    if (channel.target?.node !== undefined) channel.target.node = node(channel.target.node);
  }
  json.scenes = scenes.map((entry) => ({ name: entry.name, nodes: entry.nodes.map(node) }));
  json.scene = 0;

  // LOD0's index accessors are no longer drawn: point nothing at them, keep their views (the shared vertex data's
  // layout), and give their slots the level accessors' bookkeeping only through renumbering.
  const used = new Set<number>();
  for (const mesh of json.meshes) for (const primitive of mesh.primitives) {
    for (const accessor of Object.values(primitive.attributes ?? {}) as number[]) used.add(accessor);
    for (const target of primitive.targets ?? []) for (const accessor of Object.values(target) as number[]) used.add(accessor);
    if (primitive.indices !== undefined) used.add(primitive.indices);
  }
  for (const skin of json.skins ?? []) if (skin.inverseBindMatrices !== undefined) used.add(skin.inverseBindMatrices);
  for (const animation of json.animations ?? []) for (const sampler of animation.samplers ?? []) { used.add(sampler.input); used.add(sampler.output); }
  const accessorMap = new Map<number, number>();
  accessors.forEach((_accessor, index) => { if (used.has(index)) accessorMap.set(index, accessorMap.size); });
  const accessor = (index: number) => accessorMap.get(index)!;
  json.accessors = accessors.filter((_accessor, index) => used.has(index));
  for (const mesh of json.meshes) for (const primitive of mesh.primitives) {
    primitive.attributes = Object.fromEntries(Object.entries(primitive.attributes).map(([name, index]) => [name, accessor(index as number)]));
    if (primitive.targets) primitive.targets = primitive.targets.map((target: Json) => Object.fromEntries(Object.entries(target).map(([name, index]) => [name, accessor(index as number)])));
    if (primitive.indices !== undefined) primitive.indices = accessor(primitive.indices);
  }
  for (const skin of json.skins ?? []) if (skin.inverseBindMatrices !== undefined) skin.inverseBindMatrices = accessor(skin.inverseBindMatrices);
  for (const animation of json.animations ?? []) for (const sampler of animation.samplers ?? []) { sampler.input = accessor(sampler.input); sampler.output = accessor(sampler.output); }

  const bin = Buffer.concat(parts);
  if ("append" in into) buffers[0]!.byteLength = into.append + bin.byteLength;
  else buffers.push({ byteLength: offset - start, uri: into.uri });
  return { json, bin };
}

/** A GLB of glTF JSON and its one binary chunk. */
export function packGlb(json: Json, bin: Uint8Array): Buffer {
  const text = Buffer.from(JSON.stringify(json));
  const jsonChunk = Buffer.concat([text, Buffer.alloc(align4(text.byteLength) - text.byteLength, 0x20)]);
  const binChunk = Buffer.concat([Buffer.from(bin), Buffer.alloc(align4(bin.byteLength) - bin.byteLength)]);
  const header = Buffer.alloc(12), jsonHeader = Buffer.alloc(8), binHeader = Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + jsonChunk.byteLength + 8 + binChunk.byteLength, 8);
  jsonHeader.writeUInt32LE(jsonChunk.byteLength, 0); jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  binHeader.writeUInt32LE(binChunk.byteLength, 0); binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]);
}

/** A GLB's JSON and binary chunk. */
export function unpackGlb(bytes: Uint8Array): { json: Json; bin: Buffer } {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buffer.readUInt32LE(0) !== 0x46546c67) throw new Error("not a GLB");
  const jsonLength = buffer.readUInt32LE(12);
  const json = JSON.parse(buffer.subarray(20, 20 + jsonLength).toString("utf8")) as Json;
  const binStart = 20 + jsonLength;
  const bin = binStart < buffer.byteLength ? buffer.subarray(binStart + 8, binStart + 8 + buffer.readUInt32LE(binStart)) : Buffer.alloc(0);
  return { json, bin: Buffer.from(bin) };
}

/**
 * The levels GLB of a LOD0 GLB: LOD0's JSON and binary chunk unchanged at the front, the level index views appended,
 * so a bundle export can keep LOD0's resource for the vertex data (asset-bundle-gltf.ts `levelsOf`).
 */
export function indexOnlyLevelsGlb(lod0Glb: Uint8Array, levels: readonly IndexOnlyLevel[]): Buffer {
  const { json, bin } = unpackGlb(lod0Glb);
  const declared = json.buffers?.[0]?.byteLength;
  if (typeof declared !== "number" || declared > bin.byteLength) throw new Error("LOD0's GLB does not hold its declared buffer");
  const levelsFile = indexOnlyLevelsGltf(json, levels, { append: declared });
  return packGlb(levelsFile.json, Buffer.concat([bin.subarray(0, declared), levelsFile.bin]));
}
