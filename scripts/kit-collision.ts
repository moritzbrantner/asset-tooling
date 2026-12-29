// Compile kit-declared proxies and static Studio scenes into local-space
// collision meshes. Consumers place the result without reconstructing solids.
import { EXTMeshGPUInstancing, KHRTextureBasisu } from "@gltf-transform/extensions";
import { getBounds, NodeIO, type Scene } from "@gltf-transform/core";
import { ConvexGeometry } from "three/addons/geometries/ConvexGeometry.js";
import { Matrix4, Vector3 } from "three";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, dirname, sep } from "node:path";
import { sha256Bytes } from "../src/hash.js";
import assert from "node:assert/strict";
import { collisionPieces, convexSolid, downTo, joinedSolids, partSolids } from "./kit-solids.ts";
import type { Part } from "./kit-solids.ts";
import type { CollisionPieces } from "./tree-collision.ts";

type Point = [number, number, number];
type Mesh = { vertices: Point[]; triangles: Point[] };
type Proxy = { name: string; tag: string; center: Point; size: Point };
type Pose = { translation: Point; yawDegrees: number };
type Module = {
  key: string;
  collisionProxies: Proxy[];
  steps?: { treads: number; front: number; width: number };
  roof?: { wallTop: number; ridgeTop: number };
};
type Plan = {
  items: (Pose & { key: string })[];
  foundations: (Pose & { module: string })[];
  steps: Pose[];
};
type Descriptor = {
  assets: Module[];
  compositions: Record<string, Plan>;
  footings: { foundationHeights: number[] };
};
type Resource = { path: string; sha256: string; uri?: string };
type Entry = Resource & { key: string; variant: string; resources?: Resource[] };
type Recipe = {
  version: 1;
  poses: Record<string, number>;
  /** What a module's solids are instead of all its proxies: those named, and hulls of what it draws. */
  modules?: Record<string, { proxies?: string[]; parts: Part[] }>;
  models: Record<
    string,
    {
      strategy: "box" | "none" | "trimesh" | "convex";
      yawDegrees: number;
      variant?: string;
      /** Its solids where one box or hull is too rough. */
      parts?: Part[];
      /** Its solids reach straight down to this height above the model's foot (metres). */
      fillTo?: number;
    }
  >;
};
/** A module's solids in its own frame, by key. */
type ModuleSolids = Record<string, Vector3[][]>;

function mesh(): Mesh {
  return { vertices: [], triangles: [] };
}
function vector(v: Point): Vector3 {
  assert(v.length === 3 && v.every(Number.isFinite), "expected finite xyz");
  return new Vector3(...v);
}
function transform(pose: Pose, offset = 0) {
  assert(Number.isFinite(pose.yawDegrees) && Number.isFinite(offset));
  return new Matrix4()
    .makeRotationY(((pose.yawDegrees + offset) * Math.PI) / 180)
    .setPosition(vector(pose.translation));
}

// Weld the hull's non-indexed triangles within each solid. Keep adjacent
// solids independent, even when they share an edge at a module boundary.
function hull(out: Mesh, points: Vector3[], matrix: Matrix4) {
  const geometry = new ConvexGeometry(points);
  const attr = geometry.getAttribute("position");
  const ids = new Map<string, number>();
  const edges = new Set<string>();
  const index = (i: number) => {
    const xyz = new Vector3()
      .fromBufferAttribute(attr, i)
      .applyMatrix4(matrix)
      .toArray()
      .map((n) => Math.round(n * 1e6) / 1e6) as Point;
    assert(xyz.every(Number.isFinite));
    const key = xyz.join(",");
    if (!ids.has(key)) ids.set(key, out.vertices.push(xyz) - 1);
    return ids.get(key)!;
  };
  assert(attr.count >= 12 && attr.count % 3 === 0);
  for (let i = 0; i < attr.count; i += 3) {
    const face: Point = [index(i), index(i + 1), index(i + 2)];
    for (let j = 0; j < 3; j++) {
      const a = face[j],
        b = face[(j + 1) % 3];
      assert(a !== b && !edges.has(a + "," + b), "degenerate collision hull");
      edges.add(a + "," + b);
    }
    out.triangles.push(face);
  }
  for (const edge of edges)
    assert(edges.has(edge.split(",").reverse().join(",")), "open collision hull");
  geometry.dispose();
}

/** The corners of the solid a proxy stands for, in its module's frame. */
function proxyCorners(asset: Module, proxy: Proxy) {
  const c = vector(proxy.center),
    h = vector(proxy.size).multiplyScalar(0.5);
  assert(Math.min(h.x, h.y, h.z) > 0, "empty collision box");
  const points: Vector3[] = [];
  for (const sign of [-1, 1]) {
    const x = c.x + sign * h.x,
      z = c.z + sign * h.z;
    if (proxy.tag === "roof" && asset.roof) {
      points.push(
        new Vector3(x, asset.roof.wallTop, c.z - h.z),
        new Vector3(x, asset.roof.wallTop, c.z + h.z),
        new Vector3(x, asset.roof.ridgeTop, c.z),
      );
    } else if (proxy.name === "gable") {
      points.push(
        new Vector3(c.x - h.x, c.y - h.y, z),
        new Vector3(c.x + h.x, c.y - h.y, z),
        new Vector3(c.x, c.y + h.y, z),
      );
    } else {
      for (const dy of [-h.y, h.y])
        for (const dz of [-h.z, h.z]) points.push(new Vector3(x, c.y + dy, c.z + dz));
    }
  }
  return points;
}

export function appendModule(out: Mesh, asset: Module, pose: Pose, yaw = 0) {
  const matrix = transform(pose, yaw);
  assert(asset.collisionProxies?.length, asset.key + " lacks collision proxies");
  for (const proxy of asset.collisionProxies) hull(out, proxyCorners(asset, proxy), matrix);
}

/** Modules placed as solids: `own` where the recipe gives a module its own, else its proxies. */
function placedSolids(items: { asset: Module; pose: Pose; yaw: number }[], own: ModuleSolids) {
  return joinedSolids(
    items.flatMap(({ asset, pose, yaw }) => {
      const matrix = transform(pose, yaw);
      const solids = own[asset.key] ?? asset.collisionProxies.map((p) => proxyCorners(asset, p));
      return solids.map((solid) => solid.map((p) => p.clone().applyMatrix4(matrix)));
    }),
  );
}

// A flight's width and run come from the kit. Unit drop lets the placement
// fit its toe below the terrain without changing the horizontal footprint.
function stairRamp(steps: NonNullable<Module["steps"]>) {
  const out = mesh(),
    points: Vector3[] = [];
  assert(steps.width > 0 && steps.front > 0 && Number.isInteger(steps.treads) && steps.treads > 0);
  for (const x of [-steps.width / 2, steps.width / 2]) {
    points.push(new Vector3(x, 0, 0), new Vector3(x, -1, 0), new Vector3(x, -1, steps.front));
  }
  hull(out, points, new Matrix4());
  return out;
}

export function compilePlans(
  descriptor: Descriptor,
  poses: Record<string, number>,
  own: ModuleSolids = {},
) {
  const byKey = new Map(descriptor.assets.map((a) => [a.key, a]));
  assert.equal(byKey.size, descriptor.assets.length, "duplicate module key");
  for (const [key, degrees] of Object.entries(poses))
    assert(byKey.has(key) && Number.isFinite(degrees), "bad module pose " + key);
  const plans = Object.fromEntries(
    Object.entries(descriptor.compositions).map(([name, plan]) => {
      const compiled = (items: { asset: Module; pose: Pose; yaw: number }[]) => {
        const body = mesh();
        for (const { asset, pose, yaw } of items) appendModule(body, asset, pose, yaw);
        return { body, solids: collisionPieces(placedSolids(items, own)) };
      };
      const shell = compiled(
        plan.items.map((pose) => {
          const asset = byKey.get(pose.key);
          assert(asset, "unknown module " + pose.key);
          return { asset, pose, yaw: poses[pose.key] ?? 0 };
        }),
      );
      const foundations = descriptor.footings.foundationHeights.map((height) => {
        const suffix = String(Math.round(height * 100)).padStart(3, "0");
        const socles = plan.foundations.map((pose) => {
          const key = pose.module + "-" + suffix;
          const asset = byKey.get(key) ?? descriptor.assets.find((a) => a.key.endsWith("." + key));
          assert(asset, "missing footing " + key);
          return { asset, pose, yaw: 0 };
        });
        return { height, ...compiled(socles) };
      });
      assert(shell.body.triangles.length > 0, "empty assembly " + name);
      for (const entrance of plan.steps) transform(entrance);
      const { body, solids } = shell;
      return [name, { shell: body, solids, foundations, entrances: plan.steps }];
    }),
  );
  const ramps = Object.fromEntries(
    descriptor.assets.flatMap((a) => (a.steps ? [[a.steps.treads, stairRamp(a.steps)]] : [])),
  );
  return { plans, ramps };
}

async function verified(root: string, r: Resource) {
  const path = resolve(root, r.path);
  assert(path.startsWith(resolve(root) + sep), "path outside kit");
  const bytes = await readFile(path);
  assert.equal(sha256Bytes(bytes), r.sha256, "changed resource " + r.path);
  return bytes;
}

// A static terrain keeps its concavities. Weld exact positions across normal,
// UV and material splits so physics sees shared edges, including at ledges.
function staticSurface(scene: Scene) {
  const out = mesh();
  const ids = new Map<string, number>();
  scene.traverse((node) => {
    const model = node.getMesh();
    if (!model) return;
    const matrix = new Matrix4().fromArray(node.getWorldMatrix());
    const determinant = matrix.determinant();
    assert(Number.isFinite(determinant) && determinant !== 0, "invalid collision transform");
    for (const primitive of model.listPrimitives()) {
      assert(
        primitive.getMode() === 4 && !primitive.listTargets().length,
        "expected static triangles",
      );
      const positions = primitive.getAttribute("POSITION");
      assert(positions?.getType() === "VEC3", "missing collision positions");
      const indices = primitive.getIndices();
      const count = indices?.getCount() ?? positions.getCount();
      assert(count > 0 && count % 3 === 0, "incomplete triangles");
      const corner = (offset: number) => {
        const index = indices ? indices.getScalar(offset) : offset;
        assert(
          Number.isInteger(index) && index >= 0 && index < positions.getCount(),
          "bad triangle index",
        );
        const xyz = vector(positions.getElement(index, [0, 0, 0] as Point))
          .applyMatrix4(matrix)
          .toArray();
        assert(xyz.every(Number.isFinite));
        const key = xyz.join(",");
        if (!ids.has(key)) ids.set(key, out.vertices.push(xyz) - 1);
        return ids.get(key)!;
      };
      for (let i = 0; i < count; i += 3) {
        const a = corner(i),
          b = corner(i + 1),
          c = corner(i + 2);
        const origin = vector(out.vertices[a]!);
        const area = vector(out.vertices[b]!)
          .sub(origin)
          .cross(vector(out.vertices[c]!).sub(origin));
        // A simplifier may leave three distinct collinear samples on a flat bed.
        if (area.lengthSq() === 0) continue;
        out.triangles.push(determinant < 0 ? [a, c, b] : [a, b, c]);
      }
    }
  });
  assert(out.triangles.length, "empty collision mesh");
  return out;
}

/** The one static scene of a kit's entry; without `variant` the key must have a single one. */
async function readScene(root: string, entries: Entry[], key: string, variant?: string) {
  const matches = entries.filter(
    (a) => a.key === key && (variant === undefined || a.variant === variant),
  );
  assert(matches.length === 1, "select exactly one variant for " + key);
  const a = matches[0]!;
  const bytes = await verified(root, a);
  const resources: Record<string, Uint8Array<ArrayBuffer>> = {};
  for (const r of a.resources ?? []) {
    const uri = r.uri;
    assert(uri, "missing resource URI");
    resources[uri] = new Uint8Array(await verified(root, r));
  }
  const io = new NodeIO().registerExtensions([KHRTextureBasisu, EXTMeshGPUInstancing]);
  const doc = a.path.endsWith(".glb")
    ? await io.readBinary(bytes)
    : await io.readJSON({ json: JSON.parse(bytes.toString()), resources });
  const scenes = doc.getRoot().listScenes();
  assert(
    scenes.length === 1 &&
      doc.getRoot().listSkins().length === 0 &&
      doc.getRoot().listAnimations().length === 0,
    "expected one static scene",
  );
  return { doc, scene: scenes[0]!, variant: a.variant };
}

/** The solids the drawn triangles of a scene make in each of `parts`. */
function drawnSolids(key: string, scene: Scene, parts: Part[]) {
  const { vertices, triangles } = staticSurface(scene);
  const corners = vertices.map(vector);
  return partSolids(
    key,
    triangles.map((t) => t.map((i) => corners[i]!)),
    parts,
  );
}

/** The solids the recipe gives modules of the kit at `root`, whose manifest names their scenes. */
async function moduleSolids(root: string, assets: Module[], rules: Recipe["modules"] = {}) {
  const result: ModuleSolids = {};
  const keys = Object.keys(rules);
  if (!keys.length) return result;
  const { assets: entries } = JSON.parse(await readFile(resolve(root, "manifest.json"), "utf8"));
  for (const key of keys) {
    const { proxies = [], parts } = rules[key]!;
    const asset = assets.find((a) => a.key === key);
    assert(asset, "unknown module " + key);
    const { scene } = await readScene(root, entries, key, "default");
    const kept = proxies.map((name) => {
      const proxy = asset.collisionProxies.find((p) => p.name === name);
      assert(proxy, key + " has no proxy " + name);
      return proxyCorners(asset, proxy);
    });
    result[key] = [...kept, ...drawnSolids(key, scene, parts)];
  }
  return result;
}

export async function compileModels(root: string, entries: Entry[], rules: Recipe["models"]) {
  const result: Record<
    string,
    {
      variant: string;
      bounds: { min: Point; max: Point };
      yawDegrees: number;
      body: Mesh;
      solids?: CollisionPieces;
    }
  > = {};
  for (const [key, rule] of Object.entries(rules)) {
    const { doc, scene, variant } = await readScene(root, entries, key, rule.variant);
    const bounds = getBounds(scene);
    const min = vector(bounds.min),
      max = vector(bounds.max),
      size = max.clone().sub(min);
    const dimensions = size.toArray();
    assert(dimensions.every(Number.isFinite) && Number.isFinite(rule.yawDegrees));
    assert(
      dimensions.filter((length) => length > 0).length >= (rule.strategy === "trimesh" ? 2 : 3),
    );
    const body = mesh();
    if (rule.strategy === "box") {
      appendModule(
        body,
        {
          key,
          collisionProxies: [
            { name: key, center: min.lerp(max, 0.5).toArray(), size: size.toArray(), tag: "solid" },
          ],
        },
        { translation: [0, 0, 0], yawDegrees: 0 },
      );
    } else if (rule.strategy === "trimesh" || rule.strategy === "convex") {
      assert(
        !doc
          .getRoot()
          .listExtensionsUsed()
          .some((ext) => ext.extensionName === "EXT_mesh_gpu_instancing"),
        "realize instances before collision",
      );
      const surface = staticSurface(scene);
      if (rule.strategy === "convex") hull(body, surface.vertices.map(vector), new Matrix4());
      else Object.assign(body, surface);
    } else assert.equal(rule.strategy, "none");
    result[key] = { variant, bounds, yawDegrees: rule.yawDegrees, body };
    // A box or a hull is a solid as it is. A relief has only its surface.
    const whole = rule.strategy === "box" || rule.strategy === "convex";
    const own = rule.parts
      ? drawnSolids(key, scene, rule.parts)
      : whole
        ? [convexSolid(body.vertices.map(vector))!]
        : [];
    if (!own.length) continue;
    const { fillTo } = rule;
    assert(fillTo === undefined || Number.isFinite(fillTo), "bad fill of " + key);
    const filled = own.map((s) => (fillTo === undefined ? s : downTo(s, bounds.min[1] + fillTo)));
    result[key].solids = collisionPieces(joinedSolids(filled));
  }
  return result;
}

export async function bakeCollision(
  recipePath: string,
  descriptorPath: string,
  modelsRoot: string,
  out: string,
) {
  const spec = await readFile(recipePath);
  const recipe: Recipe = JSON.parse(spec.toString());
  assert.equal(recipe.version, 1);
  const descriptor = descriptorPath === "-" ? null : await readFile(descriptorPath);
  const manifest = modelsRoot === "-" ? null : await readFile(resolve(modelsRoot, "manifest.json"));
  assert(descriptor || manifest, "provide a descriptor, models or both");
  assert(descriptor || Object.keys(recipe.poses).length === 0, "poses need a descriptor");
  assert(manifest || Object.keys(recipe.models).length === 0, "model rules need a kit");
  const models = manifest
    ? await compileModels(modelsRoot, JSON.parse(manifest.toString()).assets, recipe.models)
    : {};
  const kit: Descriptor | null = descriptor && JSON.parse(descriptor.toString());
  assert(kit || !recipe.modules, "module rules need a descriptor");
  const compiled = kit
    ? compilePlans(
        kit,
        recipe.poses,
        await moduleSolids(dirname(descriptorPath), kit.assets, recipe.modules),
      )
    : { plans: {}, ramps: {} };
  assert(
    Object.keys(models).length + Object.keys(compiled.plans).length > 0,
    "empty collision catalog",
  );
  const data = {
    schema: "kit-collision-v1",
    recipeSha256: sha256Bytes(spec),
    descriptorSha256: descriptor && sha256Bytes(descriptor),
    manifestSha256: manifest && sha256Bytes(manifest),
    poses: recipe.poses,
    models,
    ...compiled,
  };
  const text = JSON.stringify(data) + "\n";
  await mkdir(dirname(out), { recursive: true });
  if ((await Bun.file(out).exists()) && (await Bun.file(out).text()) === text) return;
  await writeFile(out, text);
}
if (import.meta.main) {
  const args = Bun.argv.slice(2);
  assert(args.length === 4, "kit-collision.ts RECIPE DESCRIPTOR MODEL_KIT OUTPUT");
  await bakeCollision(args[0]!, args[1]!, args[2]!, args[3]!);
}
