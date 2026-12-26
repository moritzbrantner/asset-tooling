import { repairStockUVs } from "./stock-uv.ts";
import { NodeIO, getBounds } from "@gltf-transform/core";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { sha256Bytes } from "../src/hash.ts";
import {
  KIT_LOD_POLICY,
  checkLodChain,
  checkLodChainDocuments,
  documentTriangles,
  type LodChain,
} from "../src/kit-lod-policy.ts";
import { checkedLevel } from "./collect-levels.ts";
import { writeLevel } from "./studio-lods.ts";

type Box = { min: number[]; max: number[] };
type Part = Box & { role: string; shape: string; triangles: number; path: string; boxes?: Box[] };
type Socket = { type: string; point: number[]; normal: number[] };
export type Placement = {
  roles?: string[];
  scale?: [number, number];
  sockets?: Socket[];
  door?: number;
  floors?: number;
  clearance?: number[];
  family?: string;
  reduction?: "stock" | "facade" | "stock-fit";
};
type Limits = { triangles: number; materials: number };
type Config = { version: 1; roots: string[]; limits: Limits; parts: Record<string, Placement & { limits?: Limits }> };
const io = new NodeIO();

export type Waypoint = [number, number, number];

// Foot positions in local glTF coordinates along the return trip through the staircase.
export function navigation({ door, floors, scale = [1, 1] }: Placement) {
  if (door === undefined) return undefined;
  if (!Number.isFinite(door) || !floors || !Number.isSafeInteger(floors) || floors < 2 || floors > 5 ||
      scale.length !== 2 || scale.some((n) => !Number.isFinite(n) || n <= 0))
    throw new Error("Invalid stair layout");
  const [sx, sz] = scale;
  const path: Waypoint[] = [[door, 0, 2.4 * sz]];
  const move = (x: number, z: number, y: number) => path.push([x * sx, y, z * sz]);
  move(door / sx, 1, 0);
  for (let i = 0; i < floors - 1; i++) {
    const h = i * 3;
    move(-1.44, 0.36, h);
    move(-1.44, -1.32, h + 0.8);
    move(1.38, -1.32, h + 3);
    move(1.38, -0.36, h + 3);
    move(-0.52, -0.36, h + 3);
    move(-0.52, 0.46, h + 3);
  }
  for (let i = floors - 1; i > 0; i--) {
    const h = i * 3;
    move(-0.52, -0.36, h);
    move(1.38, -0.36, h);
    move(1.38, -1.32, h);
    move(-1.44, -1.32, h - 2.2);
    move(-1.44, 0.36, h - 3);
    move(-0.52, 0.46, h - 3);
  }
  move(door / sx, 1, 0);
  move(door / sx, 2.4, 0);
  return path;
}

export function checkBox(box: Box) {
  if (
    box.min.length !== 3 ||
    box.max.length !== 3 ||
    box.min.some((n, i) => !Number.isFinite(n) || !Number.isFinite(box.max[i]) || n >= box.max[i]!)
  )
    throw new Error("Invalid bounds");
}

export function snap(a: Socket, b: Socket) {
  if (
    [a, b].some((s) => s.point.length !== 3 || [...s.point, ...s.normal].some((n) => !Number.isFinite(n))) ||
    !a.type ||
    a.type !== b.type ||
    a.normal.length !== 3 ||
    b.normal.length !== 3 ||
    Math.abs(Math.hypot(...a.normal) - 1) > 1e-5 ||
    a.normal.some((v, i) => Math.abs(v + b.normal[i]!) > 1e-5)
  )
    throw new Error("Incompatible sockets");
  return a.point.map((v, i) => v - b.point[i]!);
}

async function packPart(root: string, key: string, stage: string, chains: string, options: Placement, limits: Limits) {
  const { files }: { files: Part[] } = JSON.parse(await readFile(join(root, "parts.json"), "utf8"));
  if (files.filter((f) => f.role === "display").length !== 1 || new Set(files.map((f) => f.role)).size !== files.length)
    throw new Error("Expected one display and unique roles for " + key);
  if (
    options.roles &&
    [...options.roles].sort().join() !==
      files
        .map((f) => f.role)
        .filter((r) => r !== "display")
        .sort()
        .join()
  )
    throw new Error("Missing or unexpected gameplay geometry for " + key);
  for (const socket of options.sockets ?? []) {
    snap(socket, { ...socket, normal: socket.normal.map((v) => -v) });
  }
  const contacts = [];
  const levels = [];
  let chain: LodChain | undefined;
  for (const file of files) {
    if (!["display", "hit", "hurt", "collision"].includes(file.role) || file.path !== file.role + ".glb")
      throw new Error("Invalid contact path");
    checkBox(file);
    const bytes = await readFile(join(root, file.path));
    const document = await io.readBinary(bytes);
    const bounds = getBounds(document.getRoot().listScenes()[0]!);
    if (
      documentTriangles(document) !== file.triangles ||
      (["min", "max"] as const).some((end) => bounds[end].some((v, i) => Math.abs(v - file[end][i]!) > 1e-5))
    )
      throw new Error("Geometry disagrees with manifest: " + key);
    if (file.role !== "display") {
      if (
        !["box", "compound", "cylinder-x"].includes(file.shape) ||
        (file.shape === "compound" && file.boxes?.length !== file.triangles / 12)
      )
        throw new Error("Invalid proxy " + key);
      file.boxes?.forEach((box) => {
        checkBox(box);
        if (box.min.some((n, i) => n < file.min[i]! - 0.0001 || box.max[i]! > file.max[i]! + 0.0001))
          throw new Error("Proxy exceeds mesh bounds");
      });
      const path = key + "." + file.path;
      await writeFile(join(stage, path), bytes);
      contacts.push({ ...file, path, sha256: sha256Bytes(bytes) });
      continue;
    }
    const materials = document.getRoot().listMaterials();
    if (
      !limits ||
      !Number.isSafeInteger(limits.triangles) ||
      !Number.isSafeInteger(limits.materials) ||
      file.triangles > limits.triangles ||
      materials.length > limits.materials ||
      !materials.length ||
      materials.some((m) => !m.getBaseColorTexture() || !m.getNormalTexture())
    )
      throw new Error("Surface or budget failure " + key);
    levels.push(await writeLevel(stage, key, "default", document, bytes));
    const kit = join(chains, key);
    if (await Bun.file(join(kit, "studio.json")).exists()) {
      const descriptor = await Bun.file(join(kit, "studio.json")).json();
      const manifest = await Bun.file(join(kit, "manifest.json")).json();
      if (options.reduction && options.reduction !== descriptor.assets[0].profile)
        throw new Error("Stale reduction profile " + key);
      const candidate: LodChain = descriptor.assets[0].lodChain;
      const docs: Record<string, typeof document> = { default: document };
      for (const level of candidate.levels) {
        const variant = level.variant;
        if (!/^(default|lod[1-3])$/.test(variant)) throw new Error("Invalid level");
        const path = key + "." + variant + ".gltf";
        const entry = manifest.assets.find((a: { path: string }) => a.path === path);
        if (!entry || entry.key !== key || entry.variant !== variant) throw new Error("Missing level " + path);
        const checked = await checkedLevel(kit, entry);
        if (variant === "default") {
          if (entry.sha256 !== levels[0]!.sha256) throw new Error("Stale chain " + key);
        } else {
          await repairStockUVs(checked);
          docs[variant] = checked;
          levels.push(await writeLevel(stage, key, variant, checked, await io.writeBinary(checked)));
        }
      }
      const errors = [...checkLodChain(candidate), ...checkLodChainDocuments(candidate, docs)];
      if (errors.length) throw new Error(errors.join(", "));
      chain = candidate;
    }
  }
  const { min, max, triangles } = files.find((f) => f.role === "display")!;
  return {
    key,
    min,
    max,
    triangles,
    pivot: [0, 0, 0],
    footprint: [min[0], min[2], max[0], max[2]],
    options,
    path: navigation(options),
    contacts,
    levels,
    chain,
  };
}

export async function packStock(spec: string, output: string, chains: string) {
  const config: Config = await Bun.file(spec).json();
  if (config.version !== 1 || !Array.isArray(config.roots) || !config.parts)
    throw new Error("Unknown stock library version");
  const stage = await mkdtemp(output + ".stage-");
  try {
    const parts: Awaited<ReturnType<typeof packPart>>[] = [];
    for (const base of config.roots) {
      const root = resolve(spec, "..", base);
      for (const key of (await readdir(root)).sort()) {
        if (!/^[a-z0-9_-]+$/.test(key) || parts.some((p) => p.key === key))
          throw new Error("Invalid or duplicate ID " + key);
        const options = structuredClone(config.parts[key] ?? {});
        const family = Bun.file(join(root, key, "family.json"));
        if (await family.exists()) {
          const metadata = await family.json();
          if (metadata.version !== 1 || metadata.key !== key.replace(/-inside$/, ""))
            throw new Error("Unmatched family " + key);
          const controls = metadata.options;
          if (options.door !== undefined) {
            const x = (controls.width ?? 4) / 4,
              z = (controls.depth ?? 4) / 4;
            const door = controls.style ? (controls.style === "merchant" ? -1.055 : -0.65) : options.door;
            options.scale = [x, z];
            options.floors = controls.floors ?? options.floors!;
            options.door = door * x;
            options.clearance = [1.22 * x, 2.38];
            options.sockets = [{ type: "entrance", point: [door * x, 0, 2 * z], normal: [0, 0, 1] }];
          }
        }
        parts.push(await packPart(join(root, key), key, stage, chains, options, options.limits ?? config.limits));
      }
    }
    if (!parts.length || Object.keys(config.parts).some((key) => !parts.some((p) => p.key === key)))
      throw new Error("Unresolved stock IDs");
    const save = (file: string, data: unknown) => writeFile(join(stage, file), JSON.stringify(data, null, 2) + "\n");
    const assets = parts.flatMap((p) => p.levels);
    const adaptive = parts.filter((p) => p.chain);
    if (adaptive.length) {
      await save("studio.json", {
        lodPolicy: KIT_LOD_POLICY,
        assets: adaptive.map((p) => ({ key: p.key, profile: p.options.reduction ?? "stock", lodChain: p.chain })),
      });
      Object.assign(assets[0]!, {
        attachments: [{ name: "studio-descriptor", path: "studio.json", mediaType: "application/json" }],
      });
    }
    await save("manifest.json", { assets });
    await save("parts.json", { version: 1, units: "m", up: "Y", parts });
    await rename(stage, output);
    return { parts: parts.length, adaptive: parts.filter((p) => p.levels.length > 1).length };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  const [, , spec, output, chains] = process.argv;
  if (!spec || !output || !chains) throw new Error("Expected library.json NEW_DIRECTORY CHAINS");
  await mkdir(resolve(output, ".."), { recursive: true });
  console.log(await packStock(resolve(spec), resolve(output), resolve(chains)));
}
