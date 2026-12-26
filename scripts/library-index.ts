// Expose asset families without flattening descriptors or guessing combat semantics.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sha256Bytes } from "../src/hash.ts";

type Entry = { key: string; variant: string; path: string; triangles?: number; animations?: string[]; skins?: number };
type Bundle = { release: string; profile: string; sha256: string; assets: Entry[]; hashes: Record<string, string> };
type Chain = {
  levels: { level?: string; variant: string; triangles: number; minScreenSize: number }[];
  rig?: { joints: number; sockets: string[]; clips: string[] };
};
type Scene = {
  scenes?: { name?: string; nodes?: number[] }[];
  meshes?: { primitives: { indices?: number; attributes: { POSITION: number } }[] }[];
  accessors?: { count: number }[];
  nodes?: { name?: string; mesh?: number; children?: number[] }[];
  skins?: { joints: number[] }[];
  animations?: { name?: string }[];
};

export function sceneTriangles(scene: Scene, name: string) {
  const view = scene.scenes?.find((s) => s.name === name);
  if (!view) throw new Error("Missing scene " + name);
  const seen = new Set<number>();
  function count(index: number): number {
    if (seen.has(index)) throw new Error("Repeated scene node");
    seen.add(index);
    const node = scene.nodes![index]!;
    const mesh = node.mesh === undefined ? [] : scene.meshes![node.mesh]!.primitives;
    return (
      mesh.reduce((n, p) => n + scene.accessors![p.indices ?? p.attributes.POSITION]!.count / 3, 0) +
      (node.children ?? []).reduce((n, i) => n + count(i), 0)
    );
  }
  return (view.nodes ?? []).reduce((n, i) => n + count(i), 0);
}

export function checkRig(scene: Scene, rig: NonNullable<Chain["rig"]>) {
  const joints = new Set(scene.skins?.flatMap((s) => s.joints.map((i) => scene.nodes?.[i]?.name)));
  if (joints.has(undefined) || joints.size !== rig.joints) throw new Error("Missing or changed skin joints");
  for (const name of rig.sockets)
    if (!scene.nodes?.some((n) => n.name === name)) throw new Error("Missing socket " + name);
  for (const name of rig.clips)
    if (!scene.animations?.some((n) => n.name === name)) throw new Error("Missing clip " + name);
}

async function indexBundle(root: string, bundle: Bundle) {
  const { release, sha256, assets, hashes } = bundle;
  const variants = new Map(assets.map((a) => [a.key + "/" + a.variant, a]));
  if (variants.size !== assets.length) throw new Error("Duplicate variant in " + release);
  async function read(path: string) {
    if (!hashes[path] || path.includes("..") || path.startsWith("/")) throw new Error("Unknown dependency " + path);
    const bytes = await readFile(join(root, sha256, path));
    if (sha256Bytes(bytes) !== hashes[path]) throw new Error("Changed " + path);
    return JSON.parse(bytes.toString());
  }
  const discrepancies: { key: string; variant: string; declared: number; delivered: number }[] = [];
  const bindings: {
    key: string;
    path: string;
    pointer: string;
    roles: string[];
    levels: { variant: string; scene?: string }[];
  }[] = [];
  async function visit(value: unknown, path: string, pointer: string, parent: string): Promise<void> {
    if (!value || typeof value !== "object") return;
    const node = value as Record<string, unknown>;
    const id = [node.key, node.entry, node.item].find((k) => typeof k === "string");
    const key = typeof id === "string" ? id : parent;
    const chain = (node.lodChain ?? node.lods) as Chain | undefined;
    const roles = [
      "collision",
      "collisionMesh",
      "collisionProxy",
      "collisionProxies",
      "hurt",
      "hit",
      "combat",
      "sockets",
      "footprint",
      "wind",
      "placement",
      "rig",
    ].filter((k) => Object.hasOwn(node, k));
    const levels = [];
    if (key && Array.isArray(chain?.levels)) {
      let size = Infinity;
      for (const level of chain.levels) {
        const entry = variants.get(key + "/" + level.variant);
        if (!entry) throw new Error("Missing " + key + "/" + level.variant);
        const packed = chain.levels.filter((l) => l.variant === level.variant).length > 1;
        const scene = packed || chain.rig ? await read(entry.path) : undefined;
        const triangles = packed ? sceneTriangles(scene, level.level!) : entry.triangles;
        if (triangles === undefined || !(level.minScreenSize >= 0 && level.minScreenSize <= size))
          throw new Error("Invalid level " + release + " " + key + "/" + level.variant + " at " + pointer);
        if (triangles !== level.triangles)
          discrepancies.push({ key, variant: level.variant, declared: level.triangles, delivered: triangles });
        size = level.minScreenSize;
        if (chain.rig) checkRig(scene, chain.rig);
        levels.push({ variant: level.variant, triangles, ...(packed && level.level ? { scene: level.level } : {}) });
      }
    }
    if (levels.length || roles.length) bindings.push({ key, path, pointer, roles, levels });
    for (const [name, child] of Object.entries(node)) {
      if (!child || typeof child !== "object" || (Array.isArray(child) && typeof child[0] !== "object")) continue;
      await visit(child, path, pointer + "/" + name.replaceAll("~", "~0").replaceAll("/", "~1"), key);
    }
  }
  for (const path of Object.keys(hashes ?? {})) {
    if (path.startsWith("attachments/") && path.endsWith(".json")) await visit(await read(path), path, "", "");
  }
  return { release, sha256, bindings, discrepancies };
}

if (import.meta.main) {
  const root = process.argv[2]!;
  const library: { bundles: Bundle[]; rejected: unknown[] } = await Bun.file(join(root, "library.json")).json();
  if (!library.bundles.length || library.rejected.length) throw new Error("Incomplete library");
  const index = [];
  for (const bundle of library.bundles) index.push(await indexBundle(root, bundle));
  await writeFile(join(root, "bindings.json"), JSON.stringify({ version: 1, index }, null, 2));
  console.log(
    index.length,
    "releases",
    index.flatMap((b) => b.bindings).filter((b) => b.levels.length).length,
    "level groups",
  );
}
