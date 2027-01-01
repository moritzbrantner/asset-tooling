import { repairStockUVs } from "./stock-uv.ts";
// Derive a separate render-engine kit from the static meshes in a Studio bake.
import { getBounds, Node, NodeIO, type Document, type Mesh, type Primitive } from "@gltf-transform/core";
import { joinPrimitives, compactPrimitive, simplifyPrimitive, prune } from "@gltf-transform/functions";
import { loosePieces, measureFoliageCoverage, thinLeaves, thinTubes, together, twoSided } from "./foliage-lods.ts";
import { coverageScore, facadeFaces } from "./stock-fit.ts";
import { MeshoptSimplifier, type SimplifierFlags } from "meshoptimizer";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { sha256Bytes } from "../src/hash.js";
import {
  checkLodChain, checkLodChainDocuments, documentTriangles, KIT_LOD_POLICY,
  lodChain, LOD_LEVEL_SHARES, LOD_IRREDUCIBLE_TRIANGLES, LOD_TIER_NAMES, LOD_SILHOUETTE, type LodChain,
} from "../src/kit-lod-policy.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import type { AssetRef } from "../src/operations.js";
import { carriedMeshes } from "../src/mesh-operations.ts";

// These Blender recipes still depend on the untyped generation backend.
const { generateLodLevel }: {
  generateLodLevel(root: string, source: AssetRef, ratio: number, label: string): Promise<{ glb: AssetRef }>;
} = await import(new URL("../src/lod-recipe.js", import.meta.url).href);
const { measureLodSilhouettes }: {
  measureLodSilhouettes(chain: LodChain, glbs: Record<string, Uint8Array>,
    options: { workspace: string; assetId: string }): Promise<{ chain: LodChain }>;
} = await import(new URL("../src/kit-lod-silhouette.js", import.meta.url).href);

const { highToLowMapEdge, surfaceArea }: {
  highToLowMapEdge(area: number, options: { max: number }): number;
  surfaceArea(document: Document): number;
} = await import(new URL("../src/high-to-low.js", import.meta.url).href);
const { bakeLodLevels }: {
  bakeLodLevels(root: string, options: {
    jobs: { key: string; level: string; variant: string; low: AssetRef; high: AssetRef; size: number }[];
    material: string; workspace: string;
  }): Promise<{ levels: { document: Document }[]; recipe: { sha256: string; blenderVersion: string } }>;
} = await import(new URL("../src/lod-bake.js", import.meta.url).href);

const io = new NodeIO();
const json = (data: unknown) => JSON.stringify(data, null, 2) + "\n";

// world_sources.py emits one eight-corner blade per MTree leaf. Keep each
// blade visible at distance where the budget allows. A global collapse erases whole twigs.
async function treeCanopy(bytes: Buffer) {
  const mesh = await io.readBinary(bytes);
  await MeshoptSimplifier.ready;
  const budget = Math.floor(documentTriangles(mesh) * .123);
  const primitives = mesh.getRoot().listMeshes().flatMap(m => m.listPrimitives());
  const leaves = primitives.find(p => p.getMaterial()?.getName() === "Leaves");
  let remaining = budget;
  for (const primitive of primitives) {
    if (primitive === leaves) continue;
    compactPrimitive(primitive);
    simplifyPrimitive(primitive, { simplifier: MeshoptSimplifier, ratio: leaves ? .05 : .10, error: 1 });
    remaining -= primitive.getIndices()!.getCount() / 3;
  }
  if (leaves) {
    if (remaining <= 0) throw new Error("No triangle budget left for MTree leaves");
    const primitive = compactPrimitive(leaves);
    const indices = primitive.getIndices()!;
    const positions = primitive.getAttribute("POSITION")!;
    if (indices.getCount() % 18) throw new Error("Incomplete MTree blade");
    const count = indices.getCount() / 18;
    const centers = new Float32Array(count * 3);
    for (let offset = 0; offset < indices.getCount(); offset += 18) {
      const corners = new Set(indices.getArray()!.slice(offset, offset + 18));
      if (corners.size !== 8) throw new Error("Expected an eight-corner MTree blade");
      const center = [0, 0, 0];
      for (const id of corners) {
        positions.getElement(id, []).forEach((value, i) => { center[i]! += value / 8; });
      }
      centers.set(center, offset / 6);
    }
    // Follow nature_lod.py's thin-and-grow rule. Sample densely foliated
    // trees spatially, then compensate for the lost area on surviving cards.
    const selected = remaining < count ? MeshoptSimplifier.simplifyPoints(centers, 3, remaining)
      : Uint32Array.from({ length: count }, (_, i) => i);
    const scale = 1.53 * Math.sqrt(count / selected.length);
    const cards = [];
    for (const blade of selected) {
      const center = centers.subarray(blade * 3, blade * 3 + 3);
      // The first three ears of Blender's triangulation follow the blade rim.
      for (const corner of [0, 3, 6]) {
        const id = indices.getScalar(blade * 18 + corner);
        cards.push(id);
        const point = positions.getElement(id, []);
        positions.setElement(id, point.map((v, i) => center[i]! + scale * (v - center[i]!)));
      }
    }
    indices.setArray(new Uint32Array(cards));
    compactPrimitive(primitive);
  }
  await mesh.transform(prune());
  return io.writeBinary(mesh);
}

// A generator can declare a profile. Unknown generators and standalone GLBs
// use the same material and topology rules, regardless of the asset name.
// Switch distances in source diagonals at the reference field of view.
// Keep fine, open foliage longer than solid models.
const profiles = {
  facade: { coverage: "solid", switches: [3, 6, 12] },
  "stock-fit": { coverage: "solid", switches: [3, 6, 12] },
  stock: { coverage: "solid", switches: [3, 6, 12] },
  solid: { coverage: "solid", switches: [3, 6, 12] },
  baked: { coverage: "solid", switches: [3, 6, 18] },
  terrain: { coverage: "solid", switches: [3, 6, 18] },
  foliage: { coverage: "cutout", switches: [6, 16, 60] },
  // A plant's loose leaves and its wood, in pieces of their own (scripts/foliage-lods.ts).
  leaves: { coverage: "cutout", switches: [6, 16, 60] },
  twigs: { coverage: "cutout", switches: [6, 16, 60] },
  // Both in one mesh.
  plant: { coverage: "cutout", switches: [6, 16, 60] },
  "blade-canopy": { coverage: "cutout", switches: [3, 6, 12] },
  "bush-cards": { coverage: "cutout", switches: [16, 48, 64] },
} as const;
type Profile = keyof typeof profiles;
/** A profile that can be asked for: a bush of cards over a core is told by its materials. */
const isProfile = (name: string): name is Profile => Object.hasOwn(profiles, name) && name !== "bush-cards";

// What each library group's mesh is, which picks its profile in a Studio run. An outside tool's group and ours that
// took over from it stand side by side in one row, so a changeover keeps the reduction, the switch distances and the
// silhouette floor (#1410). "by-materials" is the row of every group with no rule of its own, those that make solid
// things and those that pass a mesh on: profileFor decides as for a standalone GLB. A group's name stands for all its
// mesh outputs; "Group/Output" names one that needs another row. test/blender/recipes/studio-lods.test.ts lists the
// library and fails for a mesh output that no row names, so a new group gets its row with the group and not after a
// failed run.
export const GROUP_PROFILES = {
  terrain: [
    "Infinigen Mountain", "Terrain", "Infinigen Cliff", "Cliff", "Infinigen Mesa", "Mesa",
    "Infinigen River", "River", "Infinigen Canyon", "Canyon", "Infinigen Volcano", "Volcano",
  ],
  foliage: ["Infinigen Plant", "Plant", "Infinigen Flower", "Flower"],
  leaves: ["Tree/Leaves", "Ivy Leaves", "Dress Leaves"],
  twigs: ["Tree", "Climbing Stems"],
  plant: ["Join Plant"],
  "blade-canopy": ["MTree"],
  baked: ["Rock Field"],
  "by-materials": [
    "Infinigen Table", "Table", "Infinigen Chair", "Chair", "Infinigen Bench", "Bench", "Infinigen Sofa", "Sofa",
    "Infinigen Boulder", "Boulder", "Bedded Rock", "French House", "Town House", "Victorian Terrace", "Street Sweep",
    // Town House's parts (docs/geometry-nodes.md#the-parts-of-a-house). Levels are meant for the house Join Parts
    // makes of them; no run has built a part's own levels yet.
    "Door", "Window", "Windows", "Walls", "Timber Frame", "Wall Stones", "Flower Boxes", "Roof", "Dormers", "Chimneys", "Join Parts",
    "Cut Stock", "Chamfered Stock", "Turned Stock", "Bored Stock", "Place Part", "Repeat Part", "Varied Array", "Radial Repeat", "Fit Parts",
    "Part Bounds", "Wheel Bounds",
    "Surface Sides", "Remove Hidden Faces", "Smooth By Angle", "Box Projection UV", "Trim Sheet UV", "Wind Weights",
    "Rain Streaks", "Soot Deposits", "Edge Wear", "Metal Oxidation", "Surface Scratches", "Raised Trim", "Warning Decal",
    "Curve to Mesh", "Boolean Cut", "Instance on Points", "Set Material",
    "Simplify Mesh", "Bake Maps", "Bake Rock Surface", "Collision Mesh", "Levels of Detail", "Check Levels", "Pack Atlas", "Grade Stone",
  ],
} as const satisfies Partial<Record<Profile | "by-materials", readonly string[]>>;

const groupRows = new Map<string, keyof typeof GROUP_PROFILES>();
for (const [row, names] of Object.entries(GROUP_PROFILES)) {
  for (const name of names) {
    if (groupRows.has(name)) throw new Error("Two LOD profiles for " + name);
    groupRows.set(name, row as keyof typeof GROUP_PROFILES);
  }
}

/** The row of GROUP_PROFILES for a group's mesh output (`socket`, the output's name), if one names it or its group. */
export function groupProfile(group: string, socket = "Mesh") {
  return groupRows.get(group + "/" + socket) ?? groupRows.get(group);
}

// The input through which a piece belongs to the plant before it: a surface put on leaves or wood leaves them what they
// are, and leaves grow on stems. Pieces of one plant switch at the same distances, so a crown never stands without its
// twigs.
const GROWN_ON: Record<string, string> = {
  "Set Material": "Mesh", "Wind Weights": "Part", "Smooth By Angle": "Part", "Box Projection UV": "Part", "Dress Leaves": "Mesh",
  "Ivy Leaves": "Stems",
};
// The input whose copies a group sets down. Copies of leaves are leaves and copies of wood are wood, but a whole grove in
// one mesh is a piece of its own: it is larger than the plant it came from and switches at its own distances.
const COPIES_OF: Record<string, string> = { "Instance on Points": "Instance", "Place Part": "Part", "Repeat Part": "Part", "Radial Repeat": "Part" };
/** The plant a piece belongs to: the box round all of it, and the levels of those of its pieces that are built. */
type Plant = { bounds: { min: number[]; max: number[] }; built: Record<string, Uint8Array>[] };
// What a piece of a plant must keep by itself when it is judged with the rest of the plant. Another tree of the same
// kind has .25 to .5.
const ALONE = .5;
const ofPlant = (profile?: string): profile is "leaves" | "twigs" | "plant" => profile === "leaves" || profile === "twigs" || profile === "plant";

function profileFor(document: Document, requested?: Profile): Profile {
  const materials = document.getRoot().listMaterials();
  if ((!requested || requested === "foliage") && materials.some(m => m.getName().startsWith("Leaves_Core"))
    && materials.some(m => m.getName().startsWith("Leaves_Bush"))) return "bush-cards";
  if (requested) return requested;
  if (materials.some(m => m.getAlphaMode() === "MASK")) return "foliage";
  return "solid";
}

// An open sheet has one side, and the silhouette views all stand on one side of a piece: they turn through half a
// circle, which shows every outline of a closed piece. A sheet whose slopes look the other way is seen from behind.
// Its faces are culled there, as a game culls them, and what is left to compare is slivers: a cliff 30 m wide covers
// 0.8 % of the first view's frame, 437 pixels of which 50 differ at lod2 and 33 of which 2 differ at lod3, whatever
// the reduction (#1427). Such a sheet is handed to the measure turned half round about the vertical, so that the same
// views see the side it shows, its face among it. A sheet faces away when, looked at level from where each view
// stands, its faces would show at least this many times the area turned as they show as built. Level, because from
// above a sheet shows the same ground either way round, and what differs is which way its slopes look. A sheet whose
// border lies level all round (a mesa, a volcano) has as much slope looking one way as the other, exactly, and one
// with slopes on both sides (a canyon, a river valley) nearly so: they are measured as built. Studio's cliffs show 10
// to 57 times as much turned.
const FACES_AWAY = 2;

/** Whether an open sheet turns its back on the silhouette views (FACES_AWAY). */
export function facesAway(document: Document) {
  // Where each view's camera stands, level, in glTF's frame: Blender's (x, y, z) is glTF's (x, z, -y).
  const bearings = LOD_SILHOUETTE.views.map(([yaw]) => [Math.cos(yaw * Math.PI / 180), -Math.sin(yaw * Math.PI / 180)] as const);
  let built = 0, turned = 0;
  for (const node of document.getRoot().listNodes()) {
    const matrix = node.getWorldMatrix();
    for (const part of node.getMesh()?.listPrimitives() ?? []) {
      const positions = part.getAttribute("POSITION"), indices = part.getIndices()?.getArray();
      if (!positions || !indices || part.getMode() !== 4) continue;
      const corner = (index: number) => {
        const point = positions.getElement(index, [0, 0, 0]);
        return [0, 1, 2].map(row => matrix[row]! * point[0]! + matrix[4 + row]! * point[1]! + matrix[8 + row]! * point[2]! + matrix[12 + row]!);
      };
      for (let i = 0; i < indices.length; i += 3) {
        const a = corner(indices[i]!), b = corner(indices[i + 1]!), c = corner(indices[i + 2]!);
        const u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!] as const, v = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!] as const;
        // The level part of the face's normal, as long as twice the face's area.
        const x = u[1] * v[2] - u[2] * v[1], z = u[0] * v[1] - u[1] * v[0];
        for (const [alongX, alongZ] of bearings) {
          const shown = x * alongX + z * alongZ;
          if (shown > 0) built += shown;
          else turned -= shown;
        }
      }
    }
  }
  return turned >= FACES_AWAY * built;
}

/** A GLB turned half round about the vertical, for the measure only. */
async function turnHalfRound(glb: Uint8Array) {
  const document = await io.readBinary(glb);
  for (const scene of document.getRoot().listScenes()) {
    const turn = document.createNode("turned").setRotation([0, 1, 0, 0]);
    for (const child of scene.listChildren()) turn.addChild(child);
    scene.addChild(turn);
  }
  return io.writeBinary(document);
}

// Thin the cards over the kept core, then a hull: the two-part core/card convention of nature_lod.py.
// Collapsing both together can leave a bare tetrahedron at close range.
async function bushLevel(work: string, key: string, bytes: Buffer, level: "lod1" | "lod2" | "lod3") {
  const { NATURE_LOD_RECIPES, NATURE_LOD3_RECIPES } = await import(new URL("../src/greyhaven-nature-lods.ts", import.meta.url).href);
  const { runBlenderRecipe } = await import(new URL("../src/blender-recipe-run.js", import.meta.url).href);
  const recipe = await readBlenderRecipeSource("nature_lod.py");
  const parameters = level === "lod3" ? NATURE_LOD3_RECIPES.bush
    : level === "lod1" ? { ...NATURE_LOD_RECIPES.bush[0], keep: 0.33, grow: 0.8 } : { ...NATURE_LOD_RECIPES.bush[1], gain: 0.72 };
  const result = await runBlenderRecipe(work, {
    workspace: join(work, "bushes", key, level),
    files: { "nature_lod.py": recipe.bytes, "source.glb": bytes },
    spec: blenderScriptSpec({
      assetId: "lod." + key + "." + level, blenderVersion: recipe.blenderVersion, output: level + ".glb",
      arguments: { schemaVersion: 1, ...parameters },
      inputs: { script: { path: "nature_lod.py", sha256: recipe.sha256 }, source: { path: "source.glb", sha256: sha256Bytes(bytes) } },
    }),
  });
  return resolveAssetObject(work, result.glb);
}

// What a metre of height costs when a sheet is thinned. The flat plan costs nothing inside the border, so this only
// weighs the relief against the line between two materials.
const HEIGHT_WEIGHT = 1;
// The share of its height a sheet keeps in that net. Without any, three points in one line pass for a face that looks up
// and leave an upright sliver. At .03 faces turn over again.
const NET_HEIGHT = .005;
// The least a sheet's face looks up, as the cosine of its slope: an upright face has no area from above.
const LOOKS_UP = 1e-3;

/** How high each vertex stands along `up`, if every face looks up: the mesh is then a sheet over its plan. */
function sheetHeights(vertices: number[], indices: number[], up: readonly number[]) {
  const along = (x: number, y: number, z: number) => x * up[0]! + y * up[1]! + z * up[2]!;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i]! * 3, indices[i + 1]! * 3, indices[i + 2]! * 3] as const;
    const from = (corner: number) => [0, 1, 2].map(k => vertices[corner + k]! - vertices[a + k]!) as [number, number, number];
    const [ux, uy, uz] = from(b), [vx, vy, vz] = from(c);
    const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx] as const;
    if (along(...normal) <= LOOKS_UP * Math.hypot(...normal)) return;
  }
  return Array.from({ length: vertices.length / 3 }, (_, i) => along(vertices[i * 3]!, vertices[i * 3 + 1]!, vertices[i * 3 + 2]!));
}

/** The scene's up in a mesh's own frame, where a single node shows the mesh. */
function upOf(mesh: Mesh) {
  const nodes = mesh.listParents().filter((parent): parent is Node => parent instanceof Node);
  if (nodes.length !== 1) return;
  const matrix = nodes[0]!.getWorldMatrix(), up = [matrix[1]!, matrix[5]!, matrix[9]!], length = Math.hypot(...up);
  return up.map(part => part / length);
}

// A material split is not a terrain border. Follow meshoptimizer's multi-material
// guidance: split vertices by material, simplify all faces together, then recover
// each triangle's material from its surviving corners. Studio GLBs share attributes.
type Fit = { axes: number[]; flags: SimplifierFlags[]; weight: number };
function reduceTerrain(primitives: Primitive[], ratio: number, lock = true, fit?: Fit, up?: readonly number[]) {
  const first = primitives[0]!;
  const positions = first.getAttribute("POSITION")?.getArray();
  const semantics = first.listSemantics();
  if (!(positions instanceof Float32Array) ||
      !primitives.every(p => p.getIndices() && p.listSemantics().length === semantics.length &&
        semantics.every(key => p.getAttribute(key) === first.getAttribute(key)))) return false;
  const vertices: number[] = [];
  const slots: number[] = [];
  const corners: number[] = [];
  const indices: number[] = [];
  for (const [slot, primitive] of primitives.entries()) {
    const lookup = new Map<number, number>();
    for (const original of primitive.getIndices()!.getArray()!) {
      let vertex = lookup.get(original);
      if (vertex === undefined) {
        vertex = corners.length;
        lookup.set(original, vertex);
        corners.push(original);
        slots.push(slot);
        vertices.push(positions[original * 3]!, positions[original * 3 + 1]!, positions[original * 3 + 2]!);
      }
      indices.push(vertex);
    }
  }
  const heights = lock && up ? sheetHeights(vertices, indices, up) : undefined;
  if (primitives.length < 2 && !fit && !heights) return false;
  if (fit) for (let i=0; i<vertices.length; i++) vertices[i] = vertices[i]! * fit.axes[i%3]!;
  // From above, a sheet is a flat net. It is thinned as that net, with its heights as an attribute, and then no triangle
  // turns over: in space one may tip a little further with every collapse until it looks down (#1447).
  if (heights) for (let i = 0; i < vertices.length; i++) vertices[i] = vertices[i]! - (1 - NET_HEIGHT) * heights[Math.floor(i / 3)]! * up![i % 3]!;
  const attributes = heights ? slots.flatMap((slot, i) => [slot, heights[i]!]) : slots;
  const [cut] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(indices), new Float32Array(vertices), 3,
    new Float32Array(attributes), heights ? 2 : 1, [fit?.weight ?? .02, ...(heights ? [HEIGHT_WEIGHT] : [])], null, 3 * Math.max(1, Math.floor(indices.length * ratio / 3)), 1,
    lock ? ["Permissive", "LockBorder"] : fit?.flags ?? ["Permissive", "Prune"]);
  const faces = primitives.map((): number[] => []);
  for (let i = 0; i < cut.length; i += 3) {
    const a = cut[i]!, b = cut[i + 1]!, c = cut[i + 2]!;
    const slot = slots[b] === slots[c] ? slots[b]! : slots[a]!;
    faces[slot]!.push(corners[a]!, corners[b]!, corners[c]!);
  }
  for (const [slot, primitive] of primitives.entries()) {
    if (!faces[slot]!.length) {
      primitive.dispose();
      continue;
    }
    primitive.getIndices()!.setArray(new Uint32Array(faces[slot]!));
    compactPrimitive(primitive);
  }
  return true;
}

// A collapsed pocket can leave two coincident, oppositely wound faces.
// Blender's weld keeps one, creating three spurious open edges. Cancel both
// before unwrapping. Compare positions across split material/normal seams.
function removeCollapsedPairs(parts: Primitive[]) {
  const pending = new Map<string, { indices: Set<number>; offset: number }>();
  const kept = parts.map(() => new Set<number>());
  for (const [slot, part] of parts.entries()) {
    const indices = part.getIndices()!.getArray()!;
    const positions = part.getAttribute("POSITION")!;
    const keys = new Map<number, string>();
    const point = (index: number) => {
      if (!keys.has(index)) keys.set(index, positions.getElement(index, []).join(","));
      return keys.get(index)!;
    };
    for (let i = 0; i < indices.length; i += 3) {
      const corners = [point(indices[i]!), point(indices[i + 1]!), point(indices[i + 2]!)];
      const first = corners.indexOf([...corners].sort()[0]!);
      const a = corners[first], b = corners[(first + 1) % 3], c = corners[(first + 2) % 3];
      const opposite = [a, c, b].join("/");
      const pair = pending.get(opposite);
      if (pair) {
        pair.indices.delete(pair.offset);
        pending.delete(opposite);
      } else {
        kept[slot]!.add(i);
        pending.set([a, b, c].join("/"), { indices: kept[slot]!, offset: i });
      }
    }
  }
  for (const [slot, part] of parts.entries()) {
    const indices = part.getIndices()!;
    const array = indices.getArray()!;
    const offsets = kept[slot]!;
    if (offsets.size * 3 === array.length) continue;
    if (!offsets.size) {
      part.dispose();
      continue;
    }
    indices.setArray(new Uint32Array([...offsets].flatMap(i => [array[i]!, array[i + 1]!, array[i + 2]!])));
    compactPrimitive(part);
  }
}

// Stock fittings vary by orders of magnitude in size. Allocate the budget over the whole
// surface so a bolt does not receive the same reduction ratio as the building behind it.
async function stockReduction(bytes: Uint8Array, ratio:number, fit?: Fit) {
  const document = await io.readBinary(bytes);
  await MeshoptSimplifier.ready;
  for (const mesh of document.getRoot().listMeshes()) {
    const parts = mesh.listPrimitives();
    if (parts.length === 1) {
      if (!fit) return materialReduction(bytes,ratio);
      if (!reduceTerrain(parts,ratio,false,fit)) throw new Error("Cannot reduce stock surface");
      continue;
    }
    const semantics = parts[0]!.listSemantics();
    if (parts.some(p => !p.getIndices() || p.listTargets().length || p.getMode()!==4 ||
      p.listSemantics().length!==semantics.length || semantics.some(s=>p.getAttribute(s)?.getType()!==parts[0]!.getAttribute(s)!.getType())))
      throw new Error("Stock needs compatible indexed triangles");
    const joined = joinPrimitives(parts,{skipValidation:true});
    let start=0;
    for (const p of parts) {
      const count=p.getIndices()!.getCount();
      p.getIndices()!.setArray(new Uint32Array(joined.getIndices()!.getArray()!.slice(start,start+count)));
      for (const s of semantics) p.setAttribute(s,joined.getAttribute(s));
      start+=count;
    }
    joined.dispose();
    if (!reduceTerrain(parts,ratio,false,fit)) throw new Error("Cannot combine stock surfaces");
  }
  await document.transform(prune());
  return {glb:await io.writeBinary(document),document};
}

// Compare unscaled and cross-section-aware simplification. Only the cost metric
// is stretched. Published coordinates, normals and UVs come from the source mesh.
export async function fitStock(bytes: Uint8Array, original: Document, budget: number, minimum: number) {
  const count = documentTriangles(original);
  const score = coverageScore(original);
  const {min,max} = getBounds(original.getRoot().listScenes()[0]!);
  const dimensions = max.map((n,i)=>n-min[i]!);
  const longest = Math.max(...dimensions);
  let best = await stockReduction(bytes,budget/count);
  let quality = score(best.document);
  for (const stretch of [0, .5, 1]) {
    const axes = dimensions.map(n=>Math.pow(longest/Math.max(longest/16,n),stretch));
    for (const regular of [false,true]) for (const weight of [0,.02]) {
      const flags: SimplifierFlags[] = ["Permissive","Prune"];
      if (regular) flags.push("Regularize");
      const next = await stockReduction(bytes,budget/count,{axes,flags,weight});
      const size = documentTriangles(next.document);
      if (size > budget || size < minimum) continue;
      const fit = score(next.document);
      if (fit > quality) { quality = fit; best = next; }
    }
  }
  return {...best, quality};
}

export async function materialReduction(bytes: Uint8Array, ratio: number, lockBorder = false, forBake = false) {
  const document = await io.readBinary(bytes);
  await MeshoptSimplifier.ready;
  const remaining = document.getRoot().listMeshes().flatMap(mesh => {
    const parts = mesh.listPrimitives();
    return lockBorder && reduceTerrain(parts, ratio, true, undefined, upOf(mesh)) ? [] : parts;
  });
  for (const primitive of remaining) {
    compactPrimitive(primitive);
    const indices = primitive.getIndices()!;
    const positions = primitive.getAttribute("POSITION")!.getArray();
    if (!indices || !(positions instanceof Float32Array)) throw new Error("Mesh simplification needs indexed float positions");
    const budget = Math.max(3, 3 * Math.floor(indices.getCount() * ratio / 3));
    // Flat shading splits vertices at every face. Allow seam collapse
    // inside a material, keeping the original per-corner attributes.
    const [reduced] = MeshoptSimplifier.simplify(new Uint32Array(indices.getArray()!), positions, 3,
      budget, 1, lockBorder ? ["Permissive", "LockBorder"] : ["Permissive"]);
    indices.setArray(new Uint32Array(reduced));
    compactPrimitive(primitive);
  }
  if (forBake) for (const mesh of document.getRoot().listMeshes()) removeCollapsedPairs(mesh.listPrimitives());
  await document.transform(prune());
  return { glb: await io.writeBinary(document), document };
}

// Welding can remove substantially more triangles than Decimate requested.
// Correct the requested ratio against the measured count, always starting
// from LOD0. Keep the candidate closest to the target inside the budget.
async function reduce(work: string, source: AssetRef, label: string, ratio: number, original: number, previous: number) {
  const cap = Math.floor(previous / 2);
  const target = Math.min(cap, Math.floor(original * ratio));
  let best;
  for (let attempt = 0; attempt < 4; attempt++) {
    const generated = await generateLodLevel(work, source, ratio, label);
    const glb = await resolveAssetObject(work, generated.glb);
    const document = await io.readBinary(glb);
    const count = documentTriangles(document);
    if (count <= cap && count > 0 && (!best || Math.abs(target - count) < Math.abs(target - best.count))) {
      best = { glb, document, count };
      if (count >= target * .8) break;
    }
    const next = Math.max(.05, Math.min(.95, ratio + (target - count) / original));
    if (next === ratio) break;
    ratio = next;
  }
  return best ?? materialReduction(await resolveAssetObject(work, source), target / original);
}

// render-engine resolves images by URI. Share identical textures and buffers
// by digest across the kit. Untextured sources can remain byte-exact GLBs.
export async function writeLevel(dir: string, key: string, variant: string, document: Document, glb: Uint8Array) {
  const resources = [];
  let bytes = glb;
  let path = key + "." + variant + ".glb";
  if (document.getRoot().listTextures().length) {
    const data = await io.writeJSON(document);
    for (const resource of [...(data.json.images ?? []), ...(data.json.buffers ?? [])]) {
      const uri = resource.uri;
      if (!uri || !data.resources[uri]) throw new Error("Unresolved texture or geometry buffer");
      const content = data.resources[uri];
      const sha256 = sha256Bytes(content);
      const extension = uri.split(".").at(-1)!.toLowerCase();
      if (!["png", "jpg", "jpeg", "bin"].includes(extension)) throw new Error("Unsupported kit resource: " + uri);
      resource.uri = sha256 + "." + extension;
      await writeFile(join(dir, resource.uri), content);
      resources.push({ path: resource.uri, uri: resource.uri, sha256, byteLength: content.length });
    }
    bytes = Buffer.from(json(data.json));
    path = key + "." + variant + ".gltf";
  }
  await writeFile(join(dir, path), bytes);
  return { key, variant, path, sha256: sha256Bytes(bytes), byteLength: bytes.length, resources };
}

class CoverageError extends Error {}

const LARGEST_MAP = 1024;

/**
 * Bake at `size`, or at the next size on which the mesh's UV islands fit. A field of many stones has so many islands that
 * the gaps between them alone fill a far level's small map. The baker refuses that (#1579); before, such a level kept
 * islands off its map and showed other stones' texels.
 */
export async function onMapsThatFit<Made>(size: number, bake: (size: number) => Promise<Made>): Promise<{ size: number; made: Made }> {
  for (;;) {
    try {
      return { size, made: await bake(size) };
    } catch (error) {
      if (!(error instanceof Error) || !/do not fit on a map of \d+ pixels/.test(error.message) || 2 * size > LARGEST_MAP) throw error;
      size *= 2;
    }
  }
}

// Leaves are loose and small: a card has 2 triangles, a folded one 4, ivy's lobed leaf 11 and a stalk 6. A tree's wood
// hangs together by the hundred, and a stem has some twenty.
const LEAF_TRIANGLES = 12;

/** A joined plant as its wood and its leaves again, told apart by how large a slot's loose pieces are. */
async function plantParts(bytes: Uint8Array) {
  const part = async (leafy: boolean) => {
    const document = await io.readBinary(bytes);
    for (const primitive of document.getRoot().listMeshes().flatMap(mesh => mesh.listPrimitives())) {
      if (primitive.getIndices()!.getCount() / 3 / loosePieces(primitive).pieces.length <= LEAF_TRIANGLES !== leafy) primitive.dispose();
    }
    await document.transform(prune({ keepAttributes: true }));
    if (!document.getRoot().listMeshes().length) throw new Error(`A joined plant without ${leafy ? "leaves" : "wood"} has the profile ${leafy ? "twigs" : "leaves"}`);
    return document;
  };
  const wood = await part(false), leaves = await part(true);
  // The triangles are those of the level before, which each part halves.
  return { leaves, leafTriangles: documentTriangles(leaves), woodGlb: await io.writeBinary(wood), woodTriangles: documentTriangles(wood), wood: undefined as AssetRef | undefined };
}

async function buildPiece(work: string, dir: string, key: string, bytes: Buffer, requested?: Profile, nearShare = .65, plant?: Plant) {
  const input = await io.binaryToJSON(bytes);
  if (input.json.extensionsUsed?.includes("EXT_mesh_gpu_instancing")) {
    throw new Error(key + " requires realized geometry before simplification");
  }
  const original = await io.readJSON(input);
  if (original.getRoot().listMaterials().some(m => m.getNormalTexture() && m.getExtras().normalMapSpace === "object")) {
    throw new Error(key + " is already baked in object space; build its levels from the detailed mesh, not from the baked one");
  }
  const profile = profileFor(original, requested);
  const { coverage, switches } = profiles[profile];
  const canopy = profile === "blade-canopy";
  const bake = profile === "baked";
  if (bake && (original.getRoot().listMaterials().some(m => m.getAlphaMode() !== "OPAQUE")
    || original.getRoot().listSkins().length || original.getRoot().listAnimations().length
    || original.getRoot().listMeshes().some(m => m.listPrimitives().some(p => p.listTargets().length)))) {
    throw new Error(key + " needs opaque static geometry for baking");
  }
  const maps = [];
  const originalCount = documentTriangles(original);
  const firstEdge = bake ? highToLowMapEdge(surfaceArea(original), { max: 512 }) : 0;
  const source = (await storeAssetObject(work, { bytes, kind: "mesh", mediaType: "model/gltf-binary" })).asset;
  const whole = profile === "plant" ? await plantParts(bytes) : undefined;
  if (whole) {
    twoSided(whole.leaves);
    whole.wood = (await storeAssetObject(work, { bytes: whole.woodGlb, kind: "mesh", mediaType: "model/gltf-binary" })).asset;
  }
  const documents: Record<string, Document> = {};
  const glbs: Record<string, Uint8Array> = {};
  const levels: Parameters<typeof lodChain>[0]["levels"] = [];
  const ratios = [
    ["lod0", 1], ["lod1", profile !== "solid" ? .498 : .48],
    ["lod2", profile !== "solid" ? .248 : .23], ["lod3", profile !== "solid" ? .123 : LOD_LEVEL_SHARES.lod3.target],
  ] as const;
  for (const [level, ratio] of ratios) {
    const variant = level === "lod0" ? "default" : level;
    let glb: Uint8Array = bytes;
    let document = original;
    // Half of the level before, a quarter, an eighth of the source: as many as the policy lets a level have.
    const half = level === "lod0" ? originalCount : Math.floor(Math.min(originalCount / 2 ** levels.length, levels.at(-1)!.triangles / 2));
    if (bake) {
      // Preserve the silhouette and open boundaries. Each level sees the original
      // source, never a texture resampled from the previous reduction.
      const reduced = await materialReduction(bytes, ratio * nearShare, true, true);
      const low = (await storeAssetObject(work, { bytes: reduced.glb, kind: "mesh", mediaType: "model/gltf-binary" })).asset;
      const { size, made: result } = await onMapsThatFit(Math.max(64, firstEdge >> levels.length), edge => bakeLodLevels(work, {
        jobs: [{ key, level, variant, low, high: source, size: edge }],
        material: key + "-" + level, workspace: join(work, "bakes", String(edge)),
      }));
      document = result.levels[0]!.document;
      glb = await io.writeBinary(document);
      const material = document.getRoot().listMaterials()[0]!;
      if (!material.getNormalTexture() || material.getExtras().normalMapSpace !== "object"
          || !material.getBaseColorTexture() || !material.getMetallicRoughnessTexture()) {
        throw new Error(key + " incomplete surface bake at " + level);
      }
      maps.push({ level, size, recipe: result.recipe, rgba8Bytes: 3 * size * size * 4 });
    } else if (whole) {
      // Leaves and wood each lose their own half, so that neither pays for the other.
      const leaves = await io.readBinary(await io.writeBinary(whole.leaves)), wood = await io.readBinary(whole.woodGlb);
      let woodGlb: Uint8Array = whole.woodGlb;
      if (level !== "lod0") {
        const share = (count: number, last: number) => Math.floor(Math.min(count / 2 ** levels.length, last / 2));
        await thinLeaves(leaves, share(documentTriangles(whole.leaves), whole.leafTriangles));
        whole.leafTriangles = documentTriangles(leaves);
        const count = documentTriangles(wood);
        if (await thinTubes(wood, share(count, whole.woodTriangles))) woodGlb = await io.writeBinary(wood);
        else ({ glb: woodGlb } = await reduce(work, whole.wood!, key + ".wood." + level, ratio, count, whole.woodTriangles));
        whole.woodTriangles = documentTriangles(await io.readBinary(woodGlb));
      }
      glb = await together([woodGlb, await io.writeBinary(leaves)]);
      document = await io.readBinary(glb);
    } else if (profile === "leaves") {
      document = await io.readBinary(bytes);
      twoSided(document);
      if (level !== "lod0") await thinLeaves(document, half);
      glb = await io.writeBinary(document);
    } else if (profile === "bush-cards" && level !== "lod0") {
      glb = await bushLevel(work, key, bytes, level);
      document = await io.readBinary(glb);
    } else if (profile === "facade" && level !== "lod0") {
      document = await io.readBinary(bytes);
      facadeFaces(document, Math.min(LOD_IRREDUCIBLE_TRIANGLES, Math.floor(originalCount/2)));
      for (const p of document.getRoot().listMeshes()[0]!.listPrimitives()) compactPrimitive(p);
      await document.transform(prune());
      glb = await io.writeBinary(document);
    } else if (profile === "stock-fit" && level !== "lod0") {
      const budget = Math.floor(levels.at(-1)!.triangles / 2);
      const minimum = Math.ceil(LOD_LEVEL_SHARES[level].min * originalCount);
      const cap = budget > 64 && budget < 128 ? LOD_IRREDUCIBLE_TRIANGLES : budget;
      ({ glb, document } = await fitStock(bytes,original,cap,minimum));
    } else if (profile === "stock" && level !== "lod0") {
      const target = Math.min(Math.floor(levels.at(-1)!.triangles / 2), Math.floor(originalCount * ratio));
      ({ glb, document } = await stockReduction(bytes, target / originalCount));
    } else if (profile === "terrain" && level !== "lod0") {
      ({ glb, document } = await materialReduction(bytes, ratio, true));
    } else if (canopy && level === "lod3") {
      glb = await treeCanopy(bytes);
      document = await io.readBinary(glb);
    } else if (level !== "lod0") {
      // Wood that forks in one mesh is no set of tubes. It collapses well.
      const thin = profile === "twigs" ? await io.readBinary(bytes) : undefined;
      if (thin && await thinTubes(thin, half)) {
        document = thin;
        glb = await io.writeBinary(document);
      } else ({ glb, document } = await reduce(work, source, key + "." + level, ratio, levels[0]!.triangles, levels.at(-1)!.triangles));
    }
    if (level !== "lod0" && (profile === "stock" || profile === "stock-fit" || profile === "facade")) {
      if (await repairStockUVs(document)) glb = await io.writeBinary(document);
    }
    const root = document.getRoot();
    if (root.listScenes().length !== 1 || root.listSkins().length || root.listAnimations().length || root.listMeshes().some(mesh =>
      mesh.listPrimitives().some(p => p.getMode() !== 4 || p.listTargets().length))) {
      throw new Error(`${key} requires a static triangle mesh`);
    }
    const triangles = documentTriangles(document);
    if (!Number.isSafeInteger(triangles) || triangles <= 0) {
      throw new Error(`${key} has invalid geometry at ${level}`);
    }
    documents[variant] = document;
    glbs[variant] = glb;
    levels.push({ level, variant, triangles, distance: null });
    if (triangles <= LOD_IRREDUCIBLE_TRIANGLES) {
      break;
    }
  }
  const bounds = getBounds(documents.default!.getRoot().listScenes()[0]!), { min, max } = plant?.bounds ?? bounds;
  const diagonal = Math.hypot(...max.map((v, i) => v - min[i]!));
  for (const [i, level] of levels.entries()) {
    if (i + 1 < levels.length) {
      level.distance = diagonal * switches[i]!;
    } else {
      level.tiers = [...LOD_TIER_NAMES];
    }
  }

  let chain = lodChain({ bounds, coverage, levels });
  const turned = profile === "terrain" && levels.length > 1 && facesAway(original);
  let measured = turned ? "turned half round" : ofPlant(profile) ? "by the covered share of each pixel" : undefined, alone: number[] | undefined;
  if (levels.length > 1) {
    const seen = turned ? Object.fromEntries(await Promise.all(Object.entries(glbs).map(async ([variant, glb]) => [variant, await turnHalfRound(glb)]))) : glbs;
    const options = { workspace: join(work, key), assetId: "studio." + key };
    // Leaves and twigs are thinner than a pixel at their switches, where a silhouette of whole pixels has none of them.
    chain = ofPlant(profile) ? await measureFoliageCoverage(chain, glbs, options) : (await measureLodSilhouettes(chain, seen, options)).chain;
    const overlaps = chain.levels.flatMap(level => level.silhouette?.iou ?? []);
    // A few loose leaves can miss by themselves on a tree that still looks as it did, for they are drawn with its wood.
    if (plant?.built.length && overlaps.some(iou => iou < LOD_SILHOUETTE.minIoU[coverage]) && overlaps.every(iou => iou >= ALONE)) {
      const whole: Record<string, Uint8Array> = {};
      for (const { variant } of levels) whole[variant] = await together([glbs[variant]!, ...plant.built.map(piece => piece[variant] ?? Object.values(piece).at(-1)!)]);
      const { levels: seenWhole } = await measureFoliageCoverage(lodChain({ bounds: plant.bounds, coverage, levels }), whole, { ...options, workspace: join(work, key + "-plant") });
      chain = { ...chain, levels: chain.levels.map((level, i) => ({ ...level, ...(seenWhole[i]!.silhouette ? { silhouette: seenWhole[i]!.silhouette } : {}) })) };
      measured = "by the covered share of each pixel, with the rest of the plant";
      alone = overlaps;
    }
  }
  const errors = [...checkLodChain(chain), ...checkLodChainDocuments(chain, documents)];
  console.error(key, chain.levels.map(l => [l.triangles, l.silhouette?.iou]), ...(turned ? ["measured turned half round: the sheet faces away from the silhouette views"] : []));
  if (bake && chain.levels.some(l => l.silhouette && l.silhouette.iou < LOD_SILHOUETTE.minIoU.solid)) {
    throw new CoverageError(key + ": " + errors.join(", "));
  }
  if (errors.length) throw new Error(key + ": " + errors.join(", "));
  const publish = async () => {
    const files = [];
    for (const { variant } of levels) {
      files.push(await writeLevel(dir, key, variant, documents[variant]!, glbs[variant]!));
    }
    return files;
  };
  plant?.built.push(glbs);
  if (!bake) return { files: await publish(), chain, profile, measured, alone };
  // Normal maps cannot repair a lost silhouette. Compare the delivered near
  // mesh with the authoring mesh as well as checking intra-chain switches.
  const comparison = lodChain({ bounds, coverage, levels: [
    { level: "lod0", variant: "source", triangles: originalCount, distance: diagonal * 1.5 },
    { level: "lod1", variant: "default", triangles: levels[0]!.triangles, distance: null },
  ] });
  const near = await measureLodSilhouettes(comparison, { source: bytes, default: glbs.default! },
    { workspace: join(work, "source-review", key), assetId: "source." + key });
  const silhouette = near.chain.levels[1]!.silhouette!;
  if (silhouette.iou < LOD_SILHOUETTE.minIoU.solid) throw new CoverageError(key + " failed source silhouette");
  if (levels[0]!.triangles >= originalCount) throw new Error(key + " failed triangle reduction");
  return { files: await publish(), chain, profile, bake: { source: sha256Bytes(bytes), originalCount, nearShare, silhouette, maps } };
}

async function* sources(run: string, requested?: Profile) {
  const root = await realpath(run);
  if (root.toLowerCase().endsWith(".glb")) {
    const key = basename(root).slice(0, -4).replace(/[^a-zA-Z0-9_-]+/g, "-");
    yield { key, bytes: await readFile(root), profile: requested };
    return;
  }
  const geometry = JSON.parse(await readFile(join(root, "geometry.json"), "utf8"));
  if (geometry.schema !== "procgen-studio.geometry-run.v1" || !Array.isArray(geometry.nodes)) {
    throw new Error("Expected a Studio Geometry run");
  }
  type Output = { socket?: string; key: string; glb: { path: string; sha256: string; byteLength: number }; summary?: { mesh?: { triangles: number } | null } };
  type Node = { id: string; group: string; outputs: Output[]; request?: { geometry?: Record<string, { glb: string } | null> } };
  const nodes: Node[] = geometry.nodes;
  // A mesh that lives on in a later step is no piece of its own: the plain leaves under the dressed ones, say.
  const carried = carriedMeshes(nodes);
  const pieces = nodes.flatMap(node => node.outputs.filter(output => (output.summary?.mesh?.triangles ?? 0) > 0 && !carried.has(output.glb.path))
    .map(output => ({ node, output, key: output.key === "mesh" ? node.id : node.id + "-" + output.key })));
  const load = async (key: string, { glb }: Output) => {
    const path = await realpath(resolve(root, glb.path));
    if (!path.startsWith(root + sep)) throw new Error("Mesh outside Studio run");
    const bytes = await readFile(path);
    if (sha256Bytes(bytes) !== glb.sha256 || bytes.length !== glb.byteLength) throw new Error("Changed Studio mesh: " + key);
    return bytes;
  };
  const madeBy = new Map(nodes.flatMap(node => node.outputs.map(output => [output.glb.path, { node, output }] as const)));
  const given = ({ request }: Node, input = "") => madeBy.get(request?.geometry?.[input]?.glb ?? "");
  /** What a node's piece was grown on or made from, if both belong to one plant. */
  const before = (node: Node) => given(node, GROWN_ON[node.group]);
  const rowOf = (node: Node, socket?: string): ReturnType<typeof groupProfile> => {
    const row = groupProfile(node.group, socket), source = row === "by-materials" ? before(node) ?? given(node, COPIES_OF[node.group]) : undefined;
    const made = source && rowOf(source.node, source.output.socket);
    return ofPlant(made) ? made : row;
  };
  const rootOf = (node: Node): Node => {
    const source = before(node);
    return source ? rootOf(source.node) : node;
  };
  const plants = new Map<Node, Plant>();
  for (const { node, output, key } of requested ? [] : pieces) {
    if (!ofPlant(rowOf(node, output.socket))) continue;
    const { min, max } = getBounds((await io.readBinary(await load(key, output))).getRoot().listScenes()[0]!), before = plants.get(rootOf(node))?.bounds;
    plants.set(rootOf(node), { built: [], bounds: { min: min.map((v, i) => Math.min(v, before?.min[i] ?? v)), max: max.map((v, i) => Math.max(v, before?.max[i] ?? v)) } });
  }
  for (const { node, output, key } of pieces) {
    const bytes = await load(key, output), row = rowOf(node, output.socket), plant = ofPlant(row) ? plants.get(rootOf(node)) : undefined;
    if (!requested && !row && typeof node.group === "string") {
      console.error(key + ": the group " + node.group + " has no row in GROUP_PROFILES; its profile is picked by its materials");
    }
    yield { key, bytes, profile: requested ?? (row === "by-materials" ? undefined : row), plant };
  }
}

export async function buildStudioLods(run: string, destination: string, requested?: Profile) {
  const target = resolve(destination);
  await mkdir(dirname(target), { recursive: true });
  const stage = await mkdtemp(target + ".stage-");
  const work = await mkdtemp(join(tmpdir(), "studio-lod-"));
  try {
    const pieces: { key: string; profile: Profile; lodChain: LodChain }[] = [];
    const assets = [];
    for await (const { key, bytes, profile, plant } of sources(run, requested)) {
      if (typeof key !== "string" || !/^[a-z0-9][a-z0-9_-]*$/i.test(key) || pieces.some(p => p.key === key)) {
        throw new Error("Invalid or duplicate mesh key: " + key);
      }
      // Thin shapes can need more geometry. Retain the same acceptance
      // threshold and rebuild from the authoring source before publishing.
      let piece;
      try {
        piece = await buildPiece(work, stage, key, bytes, profile, undefined, plant);
      } catch (error) {
        if (!(error instanceof CoverageError)) throw error;
        piece = await buildPiece(await mkdtemp(join(work, "detail-")), stage, key, bytes, profile, .85);
      }
      pieces.push({
        key, profile: piece.profile, lodChain: piece.chain, ...("bake" in piece ? { bake: piece.bake } : {}),
        // Said only of a piece that was not measured as built and by whole pixels, so every other piece's entry stays as it was.
        ...("measured" in piece && piece.measured ? { silhouettesMeasured: piece.measured } : {}),
        ...("alone" in piece && piece.alone ? { silhouettesAlone: piece.alone } : {}),
      });
      assets.push(...piece.files);
    }
    if (!assets.length) {
      throw new Error("Studio run has no triangle meshes");
    }
    const descriptor = "studio.json";
    const attachments = [{ name: "studio-descriptor", path: descriptor, mediaType: "application/json" }];
    await writeFile(join(stage, descriptor), json({ lodPolicy: KIT_LOD_POLICY, assets: pieces }));
    await writeFile(join(stage, "manifest.json"), json({ assets: [{ ...assets[0], attachments }, ...assets.slice(1)] }));
    await rename(stage, target);
    return target;
  } finally {
    await rm(work, { recursive: true, force: true });
    await rm(stage, { recursive: true, force: true });
  }
}

// A smaller application may want one level per piece and no transition
// machinery. Copy only the selected meshes and their resources, checking the recorded bytes again.
export async function packLevel(kit: string, destination: string, level: number) {
  if (!Number.isInteger(level) || level < 0 || level > 3) throw new Error("Expected a level from 0 to 3");
  const root = await realpath(kit);
  const descriptor = JSON.parse(await readFile(join(root, "studio.json"), "utf8"));
  const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
  const target = resolve(destination);
  await mkdir(dirname(target), { recursive: true });
  const stage = await mkdtemp(target + ".stage-");
  try {
    const assets = [];
    for (const { key, lodChain } of descriptor.assets) {
      const variant = (lodChain.levels[level] ?? lodChain.levels.at(-1)).variant;
      const asset = manifest.assets.find((entry: { key: string; variant: string }) => entry.key === key && entry.variant === variant);
      const path = asset?.path;
      if (!/^[a-z0-9][a-z0-9_-]*\.(default|lod[1-3])\.(glb|gltf)$/i.test(path) || !path.startsWith(key + "." + variant + ".")) {
        throw new Error("Missing kit mesh for " + key);
      }
      const resources = asset.resources ?? [];
      for (const file of [asset, ...resources]) {
        if (file !== asset && !/^[a-f0-9]{64}\.(png|jpe?g|bin)$/.test(file.path)) throw new Error("Invalid resource path");
        const source = await realpath(join(root, file.path));
        if (!source.startsWith(root + sep)) throw new Error("Mesh outside kit");
        const bytes = await readFile(source);
        if (bytes.length !== file.byteLength || sha256Bytes(bytes) !== file.sha256) throw new Error("Changed kit mesh: " + file.path);
        await writeFile(join(stage, file.path), bytes);
      }
      assets.push({ key, variant, path, sha256: asset.sha256, byteLength: asset.byteLength, resources });
    }
    if (!assets.length) throw new Error("Empty kit");
    await writeFile(join(stage, "manifest.json"), json({ assets }));
    await rename(stage, target);
    return target;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [, , run, target, profile, level] = process.argv;
  if (run && target && profile === "--fixed" && level && process.argv.length === 6) {
    console.log(await packLevel(run, target, Number(level)));
  } else if (run && target && process.argv.length <= 5 && (profile === undefined || isProfile(profile))) {
    console.log(await buildStudioLods(run, target, profile));
  } else {
    throw new Error("Usage: bun scripts/studio-lods.ts RUN_DIR|MODEL.glb NEW_KIT_DIR [solid|stock|stock-fit|facade|terrain|baked|foliage|leaves|twigs|plant|blade-canopy] or KIT_DIR NEW_DIR --fixed 0..3");
  }
}
