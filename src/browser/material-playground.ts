// Material playground (#860, docs/procedural-materials.md#playground): edit a procedural material preset and compare it,
// lit and tiled at its real size, with the current texture of the same family. The generator runs in a worker
// (material-playground-worker.ts) with the same module as the headless build, so a downloaded preset rebuilds to the
// same pixels. Served locally by scripts/material-playground.ts, which adds the current textures (`references/`), the
// fetched character bundles (`bundles/`) and saving presets (`api/`); without them the page still generates and exports.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import {
  MATERIAL_FAMILIES, MATERIAL_FAMILY_SPECS, MATERIAL_SIZES, MaterialPresetError, PROCEDURAL_MATERIALS_VERSION, defaultMaterialPreset, generateMaterial,
  normalizeMaterialPreset, paramApplies, type MaterialFamily, type MaterialMaps, type MaterialPreset,
} from "../procedural-materials.ts";
import {
  MaterialRecipeError, PROCEDURAL_MATERIAL_LAYERS_VERSION, PROCEDURAL_MATERIAL_RECIPE_SCHEMA, normalizeMaterialRecipe, recipeOfPreset, type MaskTerm, type MaterialRecipe, type RecipeLayer,
} from "../procedural-material-layers.ts";
import { MATERIAL_REFERENCES, type MaterialReference } from "../procedural-material-references.ts";
import type { MaterialEvidence } from "../procedural-material-evidence.ts";
import { renderEvidence } from "./material-evidence-panel.ts";
import { renderInheritance, renderSeedSheet } from "./material-presets-panel.ts";
import { derivePresetDocument, isDerivedPreset, presetLibrary, resolveMaterialPreset, type ResolvedPreset } from "../procedural-material-presets.ts";
import { PHYSICAL_PARAMS, paramForPhysicalSize, physicalSize, retileMaterialPreset, texelDensity } from "../procedural-material-scale.ts";
import { seedGroups, type SeedGroup, type SeedSheet } from "../procedural-material-variants.ts";
import { GARMENT_PALETTE, GARMENT_TEXTURES } from "../../scripts/humanoid-clothing-library.ts";
import examples from "../../review/humanoid-clothing/examples.json";

type Shape = "sphere" | "drape" | "plane" | "figure" | "ground" | "crate";
type MapChannel = "look" | "baseColor" | "neutral" | "normal" | "roughness" | "metallic" | "height" | "wearMask";
/** A map, or `mask:<layer id>`: a recipe layer's mask (#877). */
type Channel = MapChannel | `mask:${string}`;
type ComposedMaps = MaterialMaps & { masks: Record<string, Uint8Array> };
interface State {
  preset: MaterialPreset;
  /** A layered recipe over `preset` (#877), or null for a plain preset. Its `base` is always `preset`. */
  recipe: MaterialRecipe | null;
  /** The library preset `preset` extends (#878): it then exports as a derived preset of overrides. */
  parent: string | null;
  /** Changing the tile keeps the generator's feature sizes in metres (#878). */
  keepScale: boolean;
  tint: string;
  albedo: "game" | "albedo";
  reference: string;
  shape: Shape;
  outfit: string;
  channel: Channel;
  azimuth: number; elevation: number; intensity: number;
  camera: "close" | "game";
}
interface Look { map: THREE.Texture | null; normalMap: THREE.Texture | null; orm: THREE.Texture | null; color: THREE.Color; roughness: number; metalness: number; metresPerTile: number }
interface ExampleZone { texture: string; colour: string }
interface ExampleItem { id: string; label: string; meshes: string[]; zones: Record<string, ExampleZone>; perMesh?: Record<string, Record<string, ExampleZone>> }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const query = new URLSearchParams(location.search);
const capture = query.has("capture");
const presets: MaterialPreset[] = await (await fetch("./presets.json")).json();
const recipes: MaterialRecipe[] = await fetch("./recipes.json").then((r) => (r.ok ? r.json() : [])).catch(() => []);
/** Every shipped preset as written (#878): derived ones extend another by id with a pinned hash. Imports and saves join it. */
const library = new Map<string, unknown>(presetLibrary(await fetch("./preset-documents.json").then((r) => (r.ok ? r.json() : presets)).catch(() => presets)));
const server = await fetch("./api/info").then((r) => (r.ok ? r.json() : null)).catch(() => null) as { save: boolean; bundles: boolean; crate?: boolean } | null;
const extracted = await fetch("./references/references.json").then((r) => (r.ok ? r.json() : null)).catch(() => null) as { references: (MaterialReference & { files: { baseColor: string; normal?: string } })[] } | null;
const availableReferences = new Map((extracted?.references ?? []).map((r) => [r.id, r]));
const items = (examples as { items: ExampleItem[] }).items;

const SHAPES: Record<Shape, string> = { sphere: "Sphere", drape: "Draped cloth", plane: "Flat swatch", figure: "On the body (garment library)", ground: "Ground patch, game camera", crate: "Settlement crates (outpost-wood)" };
const CHANNELS: Record<MapChannel, string> = { look: "As drawn (tinted)", baseColor: "Base colour", neutral: "Neutral shading", normal: "Normal", roughness: "Roughness", metallic: "Metallic", height: "Height", wearMask: "Wear mask (unit id, grime, moss; A, the recess, not shown)" };
const FAMILY_TINT: Record<MaterialFamily, string> = { cloth: "undyed", leather: "tan", metal: "iron", wood: "undyed", stone: "undyed", ground: "undyed", roof: "undyed" };
const ZONE_FAMILY: Record<string, "cloth" | "leather" | "metal"> = { cloth: "cloth", trim: "cloth", lining: "cloth", patch: "cloth", leather: "leather", sole: "leather", metal: "metal" };
const isGarment = (family: MaterialFamily) => Boolean(MATERIAL_FAMILY_SPECS[family].garmentFamily);
const shapesFor = (family: MaterialFamily): Shape[] => (isGarment(family) ? ["sphere", "drape", "plane", "figure"] : family === "wood" && server?.crate ? ["crate", "ground", "sphere", "plane"] : ["ground", "sphere", "plane"]);
const channelLabel = (c: Channel) => (c.startsWith("mask:") ? `Mask: ${c.slice(5)} (layer ${(state.recipe?.layers.findIndex((l) => l.id === c.slice(5)) ?? 0) + 1})` : CHANNELS[c as MapChannel]);
const linearColour = (id: string) => { const entry = GARMENT_PALETTE.find((p) => p.id === id); return new THREE.Color().setRGB(...(entry?.rgb ?? [1, 1, 1]) as [number, number, number], THREE.LinearSRGBColorSpace); };

// --- state ------------------------------------------------------------------------------------------------------------

function initialState(): State {
  const fallback: State = {
    preset: presets.find((p) => p.id === "cloth.wool") ?? defaultMaterialPreset("cloth"), recipe: null, parent: null, keepScale: false, tint: "undyed", albedo: "game", reference: "humanoid-clothing.wool",
    shape: "sphere", outfit: "peasant", channel: "look", azimuth: 135, elevation: 40, intensity: 2.5, camera: "close",
  };
  try {
    const raw = location.hash.length > 1 ? JSON.parse(decodeURIComponent(location.hash.slice(1))) : null;
    if (raw) {
      // A shared link carries the whole recipe (#877); its base is the preset.
      const recipe = raw.recipe ? normalizeMaterialRecipe(raw.recipe) : null;
      const parent = typeof raw.parent === "string" && library.has(raw.parent) && !recipe ? raw.parent : null;
      return { ...fallback, ...raw, recipe, parent, preset: recipe ? recipe.base : normalizeMaterialPreset(raw.preset) };
    }
  } catch { /* an invalid hash keeps the defaults */ }
  return fallback;
}
let state = initialState();
const saveHash = () => {
  // With a recipe, its base stands for the preset, so the link holds the preset once.
  const { preset, ...rest } = state;
  history.replaceState(null, "", `${location.pathname}${location.search}#${encodeURIComponent(JSON.stringify(state.recipe ? rest : { ...rest, preset }))}`);
};
/** The library preset the current preset extends (#878), resolved, or null for a root preset or a recipe. */
function parentOf(): ResolvedPreset | null {
  if (!state.parent || state.recipe) return null;
  try { return resolveMaterialPreset(library.get(state.parent), library); } catch { return null; }
}
/** The parent a library preset is written to extend, if it is a derived preset. */
const writtenParent = (id: string) => { const doc = library.get(id); return isDerivedPreset(doc) ? (doc as { extends: { id: string } }).extends.id : null; };

// --- three.js scene ---------------------------------------------------------------------------------------------------

const view = $("view");
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: capture });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
view.prepend(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x30332d);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), .04).texture;
scene.environmentIntensity = .35;
const sun = new THREE.DirectionalLight(0xfff4e0, 2.5);
scene.add(sun, sun.target, new THREE.HemisphereLight(0xbfd2ff, 0x3a3025, .45));
const camera = new THREE.PerspectiveCamera(40, 1, .02, 200);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
const content = new THREE.Group();
scene.add(content);
const ktx2 = new KTX2Loader().setTranscoderPath("./basis/").detectSupport(renderer);
const gltfLoader = new GLTFLoader().setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder);

function resize() {
  const { clientWidth: w, clientHeight: h } = view;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(h, 1);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(view);

/** A geometry whose UVs are in metres, so a texture repeats every `metresPerTile` with repeat 1/metresPerTile. */
function metricSphere(r: number) {
  const g = new THREE.SphereGeometry(r, 96, 48);
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) * 2 * Math.PI * r, uv.getY(i) * Math.PI * r);
  return g;
}
function metricPlane(w: number, d = w) {
  const g = new THREE.PlaneGeometry(w, d, 1, 1);
  g.rotateX(-Math.PI / 2);
  const pos = g.getAttribute("position") as THREE.BufferAttribute, uv = g.getAttribute("uv") as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i += 1) uv.setXY(i, pos.getX(i), -pos.getZ(i));
  return g;
}
/** A tunic-like draped shape: a lathe from the shoulders to a flared, folded hem. */
function drape(scale: number) {
  const profile = [[.07, .76], [.17, .72], [.23, .64], [.235, .5], [.22, .38], [.25, .22], [.31, .02]] as const;
  const rings = 60, segments = 96, positions: number[] = [], uvs: number[] = [], index: number[] = [];
  const sample = (t: number) => { const f = t * (profile.length - 1), k = Math.min(Math.floor(f), profile.length - 2), a = profile[k]!, b = profile[k + 1]!, s = f - k; return [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s] as const; };
  let length = 0, prev = sample(0);
  for (let j = 0; j <= rings; j += 1) {
    const [r0, y] = sample(j / rings);
    length += Math.hypot(r0 - prev[0], y - prev[1]); prev = [r0, y];
    const folds = Math.max(0, (.45 - y) / .45);
    for (let i = 0; i <= segments; i += 1) {
      const a = (i / segments) * Math.PI * 2, r = r0 * (1 + .07 * folds * Math.cos(a * 9) + .02 * Math.cos(a * 4));
      positions.push(Math.cos(a) * r * scale, y * scale, Math.sin(a) * r * scale);
      uvs.push((i / segments) * 2 * Math.PI * r0 * scale, -length * scale);
    }
  }
  for (let j = 0; j < rings; j += 1) for (let i = 0; i < segments; i += 1) {
    const a = j * (segments + 1) + i, b = a + segments + 1;
    index.push(a, a + 1, b, a + 1, b + 1, b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

function standard(look: Look, side: THREE.Side = THREE.FrontSide) {
  const m = new THREE.MeshStandardMaterial({ side });
  m.map = look.map; m.normalMap = look.normalMap; m.roughnessMap = look.orm; m.metalnessMap = look.orm;
  m.roughness = look.roughness; m.metalness = look.metalness; m.color.copy(look.color);
  for (const t of [look.map, look.normalMap, look.orm]) if (t) t.repeat.set(1 / look.metresPerTile, 1 / look.metresPerTile);
  return m;
}

// --- textures ---------------------------------------------------------------------------------------------------------

function canvasOf(rgba: Uint8Array, size: number) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.byteLength), size, size), 0, 0);
  return canvas;
}
function textureOf(source: HTMLCanvasElement | HTMLImageElement, colour: boolean) {
  const t = new THREE.Texture(source);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  t.needsUpdate = true;
  return t;
}

let maps: ComposedMaps | null = null;
let procTextures: { base: THREE.Texture; neutral: THREE.Texture | null; normal: THREE.Texture; orm: THREE.Texture; canvases: Record<string, HTMLCanvasElement> } | null = null;
function setMaps(next: ComposedMaps) {
  procTextures?.base.dispose(); procTextures?.neutral?.dispose(); procTextures?.normal.dispose(); procTextures?.orm.dispose();
  maps = next;
  const canvases: Record<string, HTMLCanvasElement> = {};
  for (const key of ["baseColor", "neutral", "normal", "roughness", "metallic", "height", "orm", "wearMask"] as const) {
    // The wear mask's A is the roof units' recess, data rather than coverage: shown opaque.
    const px = key === "wearMask" && next[key] ? next[key].map((x, i) => (i % 4 === 3 ? 255 : x)) : next[key];
    if (px) canvases[key] = canvasOf(px, next.size);
  }
  for (const [layer, mask] of Object.entries(next.masks)) canvases[`mask:${layer}`] = canvasOf(mask, next.size);
  procTextures = {
    base: textureOf(canvases.baseColor!, true), neutral: canvases.neutral ? textureOf(canvases.neutral, true) : null,
    normal: textureOf(canvases.normal!, false), orm: textureOf(canvases.orm!, false), canvases,
  };
}
function proceduralLook(preset: MaterialPreset, tint: THREE.Color): Look {
  const t = procTextures!;
  const garment = isGarment(preset.family) && state.albedo === "game";
  return { map: garment ? t.neutral : t.base, normalMap: t.normal, orm: t.orm, color: garment ? tint.clone() : new THREE.Color(1, 1, 1), roughness: 1, metalness: 1, metresPerTile: preset.metresPerTile };
}

const imageCache = new Map<string, Promise<HTMLImageElement>>();
function image(url: string) {
  if (!imageCache.has(url)) imageCache.set(url, new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error(url)); i.src = url; }));
  return imageCache.get(url)!;
}
const referenceTextures = new Map<string, Promise<{ base: THREE.Texture; normal: THREE.Texture | null; image: HTMLImageElement }>>();
function referenceTexture(id: string) {
  if (!referenceTextures.has(id)) {
    const ref = availableReferences.get(id)!;
    referenceTextures.set(id, (async () => {
      const base = await image(`./references/${ref.files.baseColor}`);
      const normal = ref.files.normal ? await image(`./references/${ref.files.normal}`) : null;
      return { base: textureOf(base, true), normal: normal ? textureOf(normal, false) : null, image: base };
    })());
  }
  return referenceTextures.get(id)!;
}
async function referenceLook(id: string, tint: THREE.Color): Promise<Look | null> {
  const ref = availableReferences.get(id);
  if (!ref) return null;
  const t = await referenceTexture(id);
  const lib = GARMENT_TEXTURES.find((g) => `humanoid-clothing.${g.id}` === id);
  return {
    map: t.base, normalMap: t.normal, orm: null, color: ref.neutral ? tint.clone() : new THREE.Color(1, 1, 1),
    roughness: lib?.roughness ?? .9, metalness: lib?.metallic ?? 0, metresPerTile: ref.metresPerTile,
  };
}

// --- views ------------------------------------------------------------------------------------------------------------

const gltfCache = new Map<string, Promise<GLTF>>();
const gltf = (url: string) => { if (!gltfCache.has(url)) gltfCache.set(url, gltfLoader.loadAsync(url)); return gltfCache.get(url)!; };
let descriptor: Promise<{ meshes: { id: string; entry: string; variants: { variant: string; hides: string[] }[] }[] }> | null = null;
function garmentDescriptor() {
  descriptor ??= (async () => {
    const manifest = await (await fetch("./bundles/characters/humanoid.clothing/manifest.json")).json();
    const attachment = manifest.assets.flatMap((a: { attachments: { name: string; path: string }[] }) => a.attachments).find((a: { name: string }) => a.name === "humanoid-clothing-descriptor");
    return (await fetch(`./bundles/characters/humanoid.clothing/${attachment.path}`)).json();
  })();
  return descriptor;
}

/** The male body dressed in an example item, with the edited family's zones in `override` when given. */
async function figure(item: ExampleItem, override: { family: "cloth" | "leather" | "metal"; look: Look } | null, tint: THREE.Color) {
  const library = await garmentDescriptor();
  const group = new THREE.Group();
  const body = cloneSkinned((await gltf("./bundles/characters/humanoid.body.male/humanoid.body.male.default.gltf")).scene);
  const hidden = new Set<string>();
  // GLTFLoader sanitizes node names (`body.torso` becomes `bodytorso`).
  for (const mesh of item.meshes) for (const v of library.meshes.find((m) => m.id === mesh)?.variants ?? []) if (v.variant === "male") v.hides.forEach((h) => hidden.add(THREE.PropertyBinding.sanitizeNodeName(h)));
  body.traverse((o) => { if (hidden.has(o.name)) o.visible = false; });
  group.add(body);
  for (const mesh of item.meshes) {
    const garment = cloneSkinned((await gltf(`./bundles/characters/humanoid.clothing/scenes/humanoid-clothing.${mesh}/male.gltf`)).scene);
    const looks = new Map<string, THREE.Material>();
    const jobs: Promise<void>[] = [];
    garment.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const zone = (m.material as THREE.Material).name;
      const family = ZONE_FAMILY[zone] ?? "cloth";
      const spec = item.perMesh?.[mesh]?.[zone] ?? item.zones[zone] ?? item.zones[family === "cloth" ? "cloth" : family === "leather" ? "leather" : "metal"];
      const colour = spec ? linearColour(spec.colour) : tint;
      jobs.push((async () => {
        const key = `${zone}`;
        if (!looks.has(key)) {
          const look = override && override.family === family ? { ...override.look, color: colour.clone() } : spec ? await referenceLook(`humanoid-clothing.${spec.texture}`, colour) : null;
          looks.set(key, look ? standard(look, THREE.DoubleSide) : new THREE.MeshStandardMaterial({ color: colour, roughness: .9 }));
        }
        m.material = looks.get(key)!;
      })());
    });
    await Promise.all(jobs);
    group.add(garment);
  }
  return group;
}

const CRATE_SCENES = ["settlement.props.crate", "settlement.props.crate-stack", "settlement.props.apple-crate"];
/**
 * The settlement props' crates as released (#868's pilot props), with `look` on their `outpost-wood` material when given:
 * the kit material is cloned and only its textures change, so samplers, factors and the glTF normal convention stay.
 */
async function crates(look: Look | null) {
  const group = new THREE.Group();
  const scenes = await Promise.all(CRATE_SCENES.map((id) => gltf(`./bundles/scenery/settlement.props/scenes/${id}/default.gltf`)));
  const swap = new Map<THREE.Material, THREE.Material>();
  const gl = (t: THREE.Texture | null) => {
    if (!t) return null;
    const c = t.clone();
    c.flipY = false; c.repeat.set(1 / look!.metresPerTile, 1 / look!.metresPerTile); c.needsUpdate = true;
    return c;
  };
  scenes.forEach((s, k) => {
    const scene = s.scene.clone(true);
    scene.position.x = [-.6, .55, -.1][k]!; scene.position.z = [.45, .1, -1.1][k]!; scene.rotation.y = [.25, -.2, .45][k]!;
    // The kit's texel density (#878): its outpost-wood texture's width over the Builder's metre tile.
    if (!look) scene.traverse((o) => {
      const material = (o as THREE.Mesh).isMesh ? (o as THREE.Mesh).material as THREE.MeshStandardMaterial : null;
      const width = (material?.map?.image as { width?: number } | undefined)?.width;
      if (material?.name === "outpost-wood" && width) kitTexelsPerMetre = width / KIT_METRES_PER_TILE;
    });
    if (look) scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const original = mesh.material as THREE.MeshStandardMaterial;
      if (original.name !== "outpost-wood") return;
      if (!swap.has(original)) {
        const m = original.clone();
        m.map = gl(look.map); m.normalMap = gl(look.normalMap); m.roughnessMap = m.metalnessMap = gl(look.orm);
        m.color.set(0xffffff);
        swap.set(original, m);
      }
      mesh.material = swap.get(original)!;
    });
    group.add(scene);
  });
  return group;
}

function standIn() {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(.25, 1.3, 6, 16), new THREE.MeshStandardMaterial({ color: 0x9a8f80, roughness: .8 }));
  m.position.y = .9;
  return m;
}

let buildToken = 0;
async function rebuildView() {
  const token = ++buildToken;
  if (!maps || !procTextures) return;
  const family = state.preset.family;
  const tint = linearColour(state.tint);
  const proc = proceduralLook(state.preset, tint);
  const current = state.reference ? await referenceLook(state.reference, tint) : null;
  const group = new THREE.Group();
  const garment = isGarment(family);
  let note = current ? "" : availableReferences.size ? "No current texture selected." : "Current textures are not extracted: run bun scripts/material-playground.ts --from <bundle root>.";
  if (state.shape === "figure") {
    if (!server?.bundles) note = "The body view needs the fetched bundles: run bun scripts/material-playground.ts --from <mmorpg>/web/public.";
    else {
      const item = items.find((i) => i.id === state.outfit) ?? items[0]!;
      const [left, right] = await Promise.all([figure(item, null, tint), figure(item, { family: MATERIAL_FAMILY_SPECS[family].garmentFamily!, look: proc }, tint)]);
      left.position.x = -.6; right.position.x = .6;
      group.add(left, right);
      note = `Left: the garment library's textures. Right: ${state.preset.id} on every ${family} zone, in the item's own colours.`;
    }
  } else if (state.shape === "crate") {
    if (!server?.crate) note = "The crate view needs the fetched settlement props: run bun scripts/material-playground.ts --from <mmorpg>/web/public.";
    else {
      const [left, right] = await Promise.all([crates(null), crates(proc)]);
      left.position.x = -1.9; right.position.x = 1.9;
      group.add(left, right);
      const density = renderDensity();
      note = `Left: the settlement-props kit as released. Right: ${state.recipe?.id ?? state.preset.id} on the crates' outpost-wood (slats), the timber keeps the kit texture. ${state.preset.metresPerTile} m per tile on the kit's metre UVs.`
        + (density.target ? ` Texel density: kit ${density.target.texelsPerMetre} px/m, material ${density.base.texelsPerMetre} px/m${density.layers.length ? ` (layers ${density.layers.map((l) => `${l.id} ${l.texelsPerMetre}`).join(", ")})` : ""}${density.target.matches && density.uniform ? ", consistent." : ", not consistent."}` : "");
    }
    const floor = new THREE.Mesh(metricPlane(12), new THREE.MeshStandardMaterial({ color: 0x5b5446, roughness: .95 }));
    floor.position.y = -.001;
    group.add(floor);
  } else if (state.shape === "ground") {
    const half = 8;
    if (current) { const a = new THREE.Mesh(metricPlane(half, 2 * half), standard(current)); a.position.x = -half / 2; group.add(a); }
    const b = new THREE.Mesh(metricPlane(half, 2 * half), standard(proc)); b.position.x = half / 2; group.add(b);
    const s1 = standIn(); s1.position.x = -1.5; const s2 = standIn(); s2.position.x = 1.5; group.add(s1, s2);
  } else {
    const k = garment ? 1 : 2.5;
    const geometry = state.shape === "sphere" ? metricSphere(.3 * k) : state.shape === "drape" ? drape(k) : metricPlane(1.1 * k);
    const offset = (state.shape === "plane" ? .65 : .45) * k;
    const lift = state.shape === "sphere" ? .3 * k : 0;
    const side = state.shape === "drape" ? THREE.DoubleSide : THREE.FrontSide;
    if (current) { const a = new THREE.Mesh(geometry, standard(current, side)); a.position.set(-offset, lift, 0); group.add(a); }
    const b = new THREE.Mesh(geometry, standard(proc, side)); b.position.set(current ? offset : 0, lift, 0); group.add(b);
  }
  if (token !== buildToken) return;
  content.clear();
  content.add(group);
  $("tag-current").textContent = state.shape === "crate" ? "Current: settlement-props kit" : current ? `Current: ${availableReferences.get(state.reference)?.label}` : "Current: none";
  $("tag-procedural").textContent = state.recipe ? `Recipe: ${state.recipe.id} (${state.recipe.layers.length} layers over ${state.preset.id})` : `Procedural: ${state.preset.id} (seed ${state.preset.seed})`;
  $("note").textContent = note;
  placeCamera(false);
  drawFlat(current ? state.reference : "");
  if (capture) requestAnimationFrame(() => requestAnimationFrame(() => { document.body.dataset.ready = String(token); }));
}

function placeCamera(keep: boolean) {
  if (keep) return;
  const garment = isGarment(state.preset.family);
  const target = state.shape === "figure" ? new THREE.Vector3(0, .95, 0) : state.shape === "ground" ? new THREE.Vector3(0, 0, 0) : state.shape === "crate" ? new THREE.Vector3(0, .35, -.3)
    : new THREE.Vector3(0, state.shape === "sphere" ? .3 * (garment ? 1 : 2.5) : state.shape === "drape" ? .4 * (garment ? 1 : 2.5) : 0, 0);
  if (state.camera === "game") {
    // The Greyhaven game camera: 12 m from the target, pitched 0.42 rad, 50° vertical field of view.
    camera.fov = 50;
    camera.position.set(target.x, target.y + 12 * Math.sin(.42), target.z + 12 * Math.cos(.42));
  } else {
    camera.fov = 40;
    const distance = state.shape === "figure" ? 3.2 : state.shape === "ground" ? 9 : state.shape === "crate" ? 6 : (garment ? 1.9 : 4.8);
    const pitch = state.shape === "plane" || state.shape === "ground" ? .75 : state.shape === "crate" ? .4 : .25;
    camera.position.set(target.x, target.y + distance * Math.sin(pitch), target.z + distance * Math.cos(pitch));
  }
  controls.target.copy(target);
  camera.updateProjectionMatrix();
  controls.update();
}

function placeLight() {
  const az = (state.azimuth * Math.PI) / 180, el = (state.elevation * Math.PI) / 180;
  sun.position.set(Math.cos(el) * Math.sin(az) * 10, Math.sin(el) * 10, Math.cos(el) * Math.cos(az) * 10);
  sun.intensity = state.intensity;
}

// --- flat views -------------------------------------------------------------------------------------------------------

const srgbToLinear = (c: number) => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
const linearToSrgb = (c: number) => (c <= .0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - .055);
function tinted(source: CanvasImageSource, size: number, tint: THREE.Color) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size);
  const lut = Array.from({ length: 256 }, (_, i) => srgbToLinear(i / 255));
  const k = [tint.r, tint.g, tint.b];
  for (let i = 0; i < data.data.length; i += 4) for (let c = 0; c < 3; c += 1) data.data[i + c] = Math.round(linearToSrgb(Math.min(1, lut[data.data[i + c]!]! * k[c]!)) * 255);
  ctx.putImageData(data, 0, 0);
  return canvas;
}
function tile(canvas: HTMLCanvasElement, source: CanvasImageSource | null) {
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!source) return;
  const s = canvas.width / 3;
  for (let y = 0; y < 3; y += 1) for (let x = 0; x < 3; x += 1) ctx.drawImage(source, x * s, y * s, s, s);
}
async function drawFlat(referenceId: string) {
  if (!procTextures || !maps) return;
  const tint = linearColour(state.tint);
  const garment = isGarment(state.preset.family);
  const c = procTextures.canvases;
  const channel = state.channel;
  const procSource = channel === "look" ? (garment && state.albedo === "game" ? tinted(c.neutral!, maps.size, tint) : c.baseColor!) : c[channel] ?? null;
  tile($("flat-procedural"), procSource);
  $("flat-procedural-caption").textContent = `Procedural ${channelLabel(channel).toLowerCase()}, tiled 3×3 (${(3 * state.preset.metresPerTile).toFixed(2)} m across)`;
  if (channel.startsWith("mask:")) {
    // Beside a layer's mask, the composed colour it shaped.
    tile($("flat-current"), c.baseColor!);
    $("flat-current-caption").textContent = `Composed base colour, tiled 3×3 (${(3 * state.preset.metresPerTile).toFixed(2)} m across)`;
    return;
  }
  const ref = availableReferences.get(referenceId);
  let refSource: CanvasImageSource | null = null;
  if (ref) {
    const t = await referenceTexture(referenceId);
    if (channel === "normal" && ref.files.normal) refSource = await image(`./references/${ref.files.normal}`);
    else refSource = ref.neutral && (channel === "look" || channel === "baseColor") ? tinted(t.image, t.image.naturalWidth, tint) : t.image;
  }
  tile($("flat-current"), refSource);
  $("flat-current-caption").textContent = ref ? `${ref.label}, tiled 3×3 (${(3 * ref.metresPerTile).toFixed(2)} m across)` : "No current texture";
}

// --- generation -------------------------------------------------------------------------------------------------------

const worker = new Worker("./worker.js", { type: "module" });
// A preset, or a recipe (#877) composed from its base and layers.
let requested = 0, running = false, pending: { preset: MaterialPreset; recipe: MaterialRecipe | null } | null = null;
function generate(preset: MaterialPreset, recipe: MaterialRecipe | null = state.recipe) {
  pending = { preset, recipe };
  if (!running) next();
}
function next() {
  if (!pending) return;
  running = true;
  const id = ++requested;
  $("status").textContent = `Generating ${pending.recipe?.id ?? pending.preset.id} at ${pending.preset.size}²…`;
  worker.postMessage(pending.recipe ? { id, recipe: pending.recipe } : { id, preset: pending.preset });
  pending = null;
}
worker.onmessage = async (event: MessageEvent<{ id: number; maps?: ComposedMaps; ms?: number; error?: string }>) => {
  running = false;
  const { maps: result, ms, error } = event.data;
  if (pending) { next(); return; }
  if (error || !result) { $("error").textContent = error ?? "generation failed"; return; }
  $("error").textContent = "";
  setMaps(result);
  if (state.channel.startsWith("mask:") && !result.masks[state.channel.slice(5)]) state.channel = "look";
  renderChannels();
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", result.baseColor as Uint8Array<ArrayBuffer>)), (b) => b.toString(16).padStart(2, "0")).join("");
  $("status").textContent = `${state.recipe ? `${state.recipe.id} (${state.recipe.layers.length} layers)` : state.preset.id}: ${result.size}² in ${Math.round(ms ?? 0)} ms · generator v${PROCEDURAL_MATERIALS_VERSION}${state.recipe ? ` · layers v${PROCEDURAL_MATERIAL_LAYERS_VERSION}` : ""} · base colour sha256 ${digest.slice(0, 16)}…${result.meanShade !== undefined ? ` · mean shade ${result.meanShade}` : ""}`;
  scheduleEvidence();
  await rebuildView();
};

// --- evidence (#880) --------------------------------------------------------------------------------------------------

// While the Evidence panel is open, each generated material is measured again in a fresh worker (so the cold timing is
// a cold worker's), off the preview worker, which stays free for the sliders. A newer material cancels an older report.
const evidencePanel = $("evidence") as HTMLDetailsElement;
let evidenceWorker: Worker | null = null, evidenceTimer = 0, lastEvidence: MaterialEvidence | null = null;
function scheduleEvidence() {
  clearTimeout(evidenceTimer);
  evidenceWorker?.terminate(); evidenceWorker = null;
  if (!evidencePanel.open) return;
  evidenceTimer = window.setTimeout(measureEvidence, 300);
}
function measureEvidence() {
  const request = state.recipe ? { recipe: state.recipe } : { preset: state.preset }, label = state.recipe?.id ?? state.preset.id;
  const ktx2Command = $("command").textContent ?? "";
  $("evidence-state").textContent = `Measuring ${label} at ${state.preset.size}² (three generations)…`;
  const started = performance.now(), w = new Worker("./worker.js", { type: "module" });
  evidenceWorker = w;
  w.onmessage = (event: MessageEvent<{ evidence?: MaterialEvidence; error?: string }>) => {
    w.terminate();
    if (evidenceWorker !== w) return;
    evidenceWorker = null;
    const { evidence, error } = event.data;
    if (!evidence) { $("evidence-state").textContent = `Evidence failed: ${error ?? "no report"}`; return; }
    lastEvidence = evidence;
    renderEvidence($("evidence-body"), evidence, ktx2Command);
    ($("evidence-download") as HTMLButtonElement).disabled = false;
    $("evidence-state").textContent = `${evidence.subject.id}: measured in ${Math.round(performance.now() - started)} ms`;
    document.body.dataset.evidence = evidence.evidenceSha256;
  };
  w.postMessage({ id: 1, ...request, evidence: true });
}
evidencePanel.addEventListener("toggle", () => { if (evidencePanel.open) scheduleEvidence(); else { clearTimeout(evidenceTimer); evidenceWorker?.terminate(); evidenceWorker = null; } });
$("evidence-download").addEventListener("click", () => {
  if (!lastEvidence) return;
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([JSON.stringify(lastEvidence, null, 2) + "\n"], { type: "application/json" })), download: `${lastEvidence.subject.id}.evidence.json` });
  a.click(); URL.revokeObjectURL(a.href);
});
if (query.has("evidence")) evidencePanel.open = true;

// --- seed variants (#878) ---------------------------------------------------------------------------------------------

// A contact sheet is drawn in a fresh worker with the CLI's module (`--seeds`), so its sheetSha256 matches the CLI's.
let sheetWorker: Worker | null = null, lastSheet: { sheet: SeedSheet; pixels: Uint8Array; documents: unknown[]; source: { preset: MaterialPreset; recipe: MaterialRecipe | null; parent: string | null } } | null = null;
function makeSheet() {
  sheetWorker?.terminate();
  const source = { preset: state.preset, recipe: state.recipe, parent: state.parent };
  const group = ($("seeds-group") as HTMLSelectElement).value as SeedGroup, count = Number(($("seeds-count") as HTMLSelectElement).value), cell = Number(($("seeds-cell") as HTMLSelectElement).value);
  const w = new Worker("./worker.js", { type: "module" }), started = performance.now();
  sheetWorker = w;
  $("seeds-state").textContent = `Drawing ${count} variants of ${source.recipe?.id ?? source.preset.id} (${group})…`;
  w.onmessage = (event: MessageEvent<{ progress?: [number, number]; sheet?: SeedSheet; pixels?: Uint8Array; documents?: unknown[]; error?: string }>) => {
    if (sheetWorker !== w) return;
    const { progress, sheet, pixels, documents, error } = event.data;
    if (progress) { $("seeds-state").textContent = `Drawing variant ${progress[0]} of ${progress[1]}…`; return; }
    w.terminate(); sheetWorker = null;
    if (!sheet || !pixels) { $("seeds-state").textContent = `Sheet failed: ${error ?? "no sheet"}`; return; }
    lastSheet = { sheet, pixels, documents: documents ?? [], source };
    ($("seeds-canvas") as HTMLCanvasElement).hidden = false;
    renderSeedSheet($("seeds-canvas") as HTMLCanvasElement, $("seeds-cells"), sheet, pixels, openVariant);
    ($("seeds-png") as HTMLButtonElement).disabled = false; ($("seeds-json") as HTMLButtonElement).disabled = false;
    $("seeds-state").textContent = `${sheet.source.id}, ${sheet.group} ×${sheet.count} in ${Math.round(performance.now() - started)} ms · sheet sha256 ${sheet.sheetSha256.slice(0, 16)}…`;
    document.body.dataset.sheet = sheet.sheetSha256;
  };
  w.postMessage({ id: 1, ...(source.recipe ? { recipe: source.recipe } : { preset: source.preset }), sheet: { group, count, cell } });
}
/** Opens a sheet cell: a recipe variant as its recipe, a preset variant as a preset that extends the sheet's input. */
function openVariant(index: number) {
  if (!lastSheet) return;
  const doc = lastSheet.documents[index], { source } = lastSheet;
  if (source.recipe) { state.parent = null; commitRecipe(normalizeMaterialRecipe(doc)); }
  else if (index === 0) commit(source.preset, { recipe: null });
  else {
    // The variant extends the sheet's input when the library holds it as shown, otherwise the input's own parent, if any.
    const derived = doc as { overrides: { seed: number } };
    state.parent = sameAsLibrary(source.preset) ? source.preset.id : source.parent;
    commit({ ...source.preset, id: lastSheet.sheet.cells[index]!.id, label: `${source.preset.label}, seed variant ${index}`, seed: derived.overrides.seed }, { recipe: null });
  }
  renderControls();
}
$("seeds-make").addEventListener("click", makeSheet);
$("seeds-png").addEventListener("click", () => {
  if (!lastSheet) return;
  ($("seeds-canvas") as HTMLCanvasElement).toBlob((blob) => {
    if (!blob) return;
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `${lastSheet!.sheet.source.id}.seeds.png` });
    a.click(); URL.revokeObjectURL(a.href);
  }, "image/png");
});
$("seeds-json").addEventListener("click", () => {
  if (!lastSheet) return;
  const json = JSON.stringify({ ...lastSheet.sheet, documents: lastSheet.documents }, null, 2) + "\n";
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([json], { type: "application/json" })), download: `${lastSheet.sheet.source.id}.seeds.json` });
  a.click(); URL.revokeObjectURL(a.href);
});
if (query.has("seeds")) ($("seeds") as HTMLDetailsElement).open = true;

// --- controls ---------------------------------------------------------------------------------------------------------

function options(select: HTMLSelectElement, entries: [string, string][], value: string) {
  select.replaceChildren(...entries.map(([v, label]) => new Option(label, v, false, v === value)));
}
function rangeRow(input: HTMLInputElement) { const out = input.parentElement?.querySelector("output"); if (out) out.textContent = input.value; }

function renderControls() {
  const p = state.preset, spec = MATERIAL_FAMILY_SPECS[p.family];
  options($("family"), MATERIAL_FAMILIES.map((f) => [f, MATERIAL_FAMILY_SPECS[f].label]), p.family);
  const familyPresets = presets.filter((x) => x.family === p.family), familyRecipes = recipes.filter((r) => r.base.family === p.family);
  const current = state.recipe ? (familyRecipes.some((r) => r.id === state.recipe!.id) ? `recipe:${state.recipe.id}` : "") : familyPresets.some((x) => x.id === p.id) ? p.id : "";
  options($("preset"), [["", "—"], ...familyPresets.map((x): [string, string] => [x.id, `${x.label} (${x.id})`]),
    ...familyRecipes.map((r): [string, string] => [`recipe:${r.id}`, `Recipe: ${r.label} (${r.layers.length} layers)`]), ["defaults", "Family defaults"]], current);
  ($("seed") as HTMLInputElement).value = String(p.seed);
  options($("size"), MATERIAL_SIZES.map((s) => [String(s), `${s}²${s === spec.defaultSize ? " (consumer size)" : ""}`]), String(p.size));
  const mpt = $("metresPerTile") as HTMLInputElement; mpt.value = String(p.metresPerTile); rangeRow(mpt);
  ($("keepScale") as HTMLInputElement).checked = state.keepScale;
  renderDensity();
  const box = $("params");
  box.replaceChildren(Object.assign(document.createElement("legend"), { textContent: `${spec.label} generator` }));
  for (const param of spec.params) {
    if (!paramApplies(spec, param, p.params)) continue;
    const id = `param-${param.key}`;
    const label = Object.assign(document.createElement("label"), { htmlFor: id, textContent: param.label, title: param.help });
    let control: HTMLElement;
    if (param.kind === "number") {
      const input = Object.assign(document.createElement("input"), { id, type: "range", min: String(param.min), max: String(param.max), step: String(param.step), value: String(p.params[param.key]), title: param.help });
      const out = document.createElement("output"); out.textContent = input.value;
      input.addEventListener("input", () => { out.textContent = input.value; setParam(param.key, Number(input.value)); });
      control = Object.assign(document.createElement("div"), { className: "row" }); control.append(input, out);
      const physical = PHYSICAL_PARAMS[p.family][param.key], metres = physicalSize(p, param.key);
      if (physical && metres !== undefined) {
        // The feature's size in centimetres at this tile (#878): an edit takes the parameter's nearest valid value.
        const cm = Object.assign(document.createElement("input"), {
          id: `${id}-cm`, type: "number", className: "physical", min: "0.01", step: "0.01", value: String(Math.round(metres * 1e4) / 100),
          title: `${physical.feature} in cm at ${p.metresPerTile} m per tile; an edit picks the nearest valid ${param.label.toLowerCase()}`,
        });
        cm.setAttribute("aria-label", `${param.label}: ${physical.feature} in cm`);
        cm.addEventListener("change", () => {
          try { setParam(param.key, paramForPhysicalSize(state.preset, param.key, Number(cm.value) / 100)); renderControls(); } catch (error) {
            $("error").textContent = error instanceof Error ? error.message : String(error); cm.setAttribute("aria-invalid", "true");
          }
        });
        control.append(cm, Object.assign(document.createElement("span"), { className: "unit", textContent: "cm" }));
      }
    } else if (param.kind === "choice") {
      const select = Object.assign(document.createElement("select"), { id, title: param.help });
      options(select, param.options.map((o) => [o, o]), String(p.params[param.key]));
      select.addEventListener("change", () => { setParam(param.key, select.value); renderControls(); });
      control = select;
    } else {
      const input = Object.assign(document.createElement("input"), { id, type: "color", value: String(p.params[param.key]), title: param.help });
      input.addEventListener("input", () => setParam(param.key, input.value.toLowerCase()));
      control = Object.assign(document.createElement("div"), { className: "row" }); control.append(input);
    }
    box.append(label, control);
  }
  options($("tint"), GARMENT_PALETTE.map((t) => [t.id, t.label]), state.tint);
  ($("tint") as HTMLSelectElement).disabled = !isGarment(p.family);
  ($("albedo") as HTMLSelectElement).value = state.albedo;
  ($("albedo") as HTMLSelectElement).disabled = !isGarment(p.family);
  const refs = MATERIAL_REFERENCES.filter((r) => r.family === p.family);
  options($("reference"), [["", "Nothing"], ...refs.map((r): [string, string] => [r.id, availableReferences.has(r.id) ? r.label : `${r.label} (not extracted)`])], state.reference);
  if (!shapesFor(p.family).includes(state.shape)) state.shape = shapesFor(p.family)[0]!;
  options($("shape"), shapesFor(p.family).map((s) => [s, SHAPES[s]]), state.shape);
  options($("outfit"), items.map((i) => [i.id, i.label]), state.outfit);
  ($("outfit") as HTMLSelectElement).disabled = state.shape !== "figure";
  renderChannels();
  renderLayers();
  renderInheritance($("inherit"), {
    preset: p, parent: parentOf(), recipe: Boolean(state.recipe), canDerive: !state.recipe && library.has(p.id) && sameAsLibrary(p),
    onDerive: derive, onDetach: () => { state.parent = null; saveHash(); renderControls(); },
    onReset: (field, value) => { commit(field.startsWith("params.") ? { ...state.preset, params: { ...state.preset.params, [field.slice(7)]: value } } : { ...state.preset, [field]: value }); renderControls(); },
  });
  const groups = seedGroups(state.recipe ? { recipe: state.recipe } : { preset: p }), group = ($("seeds-group") as HTMLSelectElement).value as SeedGroup;
  options($("seeds-group"), groups.map((g) => [g, g === "base" ? `base (seed ${p.seed}${state.recipe ? "; masks follow it" : ""})` : `layer ${g.slice(6)}`]), groups.includes(group) ? group : "base");
  for (const key of ["azimuth", "elevation", "intensity"] as const) { const input = $(key) as HTMLInputElement; input.value = String(state[key]); rangeRow(input); }
  $("command").textContent = state.recipe ? `bun scripts/build-procedural-material.ts examples/procedural-materials/recipes/${state.recipe.id}.json --ktx2 --evidence`
    : `bun scripts/build-procedural-material.ts examples/procedural-materials/presets/${p.id}.json --ktx2 --evidence`;
  $("download").textContent = state.recipe ? "Download recipe JSON" : "Download preset JSON";
  $("save").textContent = state.recipe ? "Save to recipes folder" : "Save to presets folder";
  $("save").hidden = !server?.save;
}

/** The Builder's metres per tile on the settlement props' metre UVs (`TILE` in adapters/blender/outpost.py). */
const KIT_METRES_PER_TILE = 1;
/** The released crates' outpost-wood texel density, read from the loaded kit texture's width (crate view only). */
let kitTexelsPerMetre: number | null = null;
/** Texel density (#878): the base's and every material layer's texels per metre, and in the crate view the kit's. */
function renderDensity() {
  const report = texelDensity(state.recipe ? { recipe: state.recipe } : { preset: state.preset }, state.shape === "crate" && kitTexelsPerMetre ? kitTexelsPerMetre : undefined);
  const layers = report.layers.map((l) => `${l.id} ${l.texelsPerMetre}`).join(", ");
  $("density").textContent = `${report.base.texelsPerMetre} px/m${layers ? ` · layers ${layers} ${report.uniform ? "(uniform)" : "(differs)"}` : ""}`
    + (report.target ? ` · kit ${report.target.texelsPerMetre} px/m ${report.target.matches ? "✓ same" : `(material ×${report.target.ratio})`}` : "");
  return report;
}
/** The library's effective preset of this id equals `preset`: it is saved as shown, so another preset may extend it. */
function sameAsLibrary(preset: MaterialPreset) {
  try { return JSON.stringify(resolveMaterialPreset(library.get(preset.id), library).preset) === JSON.stringify(preset); } catch { return false; }
}
/** Starts a new preset that extends the current library preset (#878); it exports as overrides once a value changes. */
function derive() {
  const taken = (id: string) => library.has(id) || presets.some((x) => x.id === id);
  let id = `${state.preset.id}.variant`;
  for (let n = 2; taken(id); n += 1) id = `${state.preset.id}.variant-${n}`;
  state.parent = state.preset.id;
  commit({ ...state.preset, id, label: `${state.preset.label}, variant` }, { regenerate: false });
  renderControls();
}

function renderChannels() {
  const family = state.preset.family;
  const mapChannels = (Object.keys(CHANNELS) as MapChannel[]).filter((c) => (c !== "neutral" || isGarment(family)) && (c !== "wearMask" || family === "roof"));
  const maskChannels = (state.recipe?.layers ?? []).map((l): Channel => `mask:${l.id}`);
  if (![...mapChannels, ...maskChannels].includes(state.channel)) state.channel = "look";
  options($("channel"), [...mapChannels, ...maskChannels].map((c) => [c, channelLabel(c)]), state.channel);
}

/**
 * Takes a new base preset and, with `recipe`, the recipe over it (#877): both are validated as the CLI validates them, and
 * an invalid edit shows its message and changes nothing. A shipped recipe that is edited is renamed `<id>.custom`.
 */
function commit(preset: unknown, { regenerate = true, recipe = state.recipe }: { regenerate?: boolean; recipe?: MaterialRecipe | null } = {}) {
  try {
    const base = normalizeMaterialPreset(preset);
    let next = recipe ? normalizeMaterialRecipe({ ...recipe, base }) : null;
    const shipped = next && recipes.find((r) => r.id === next!.id);
    if (next && shipped && JSON.stringify(shipped) !== JSON.stringify(next)) next = { ...next, id: `${next.id}.custom` };
    state.preset = base; state.recipe = next;
    $("error").textContent = "";
  } catch (error) {
    $("error").textContent = error instanceof MaterialPresetError || error instanceof MaterialRecipeError ? error.message : String(error);
    return;
  }
  saveHash();
  if (regenerate) generate(state.preset);
}
const commitRecipe = (recipe: MaterialRecipe, options: { regenerate?: boolean } = {}) => commit(recipe.base, { ...options, recipe });

// --- layers (#877) ----------------------------------------------------------------------------------------------------

/** Every layer of every shipped recipe, to add to the current material. */
const LAYER_TEMPLATES = recipes.flatMap((r) => r.layers.map((layer) => ({ key: `${r.id}/${layer.id}`, label: `${layer.label} (${layer.kind === "material" ? layer.preset.id : "adjust"}, from ${r.label})`, layer })));
/** Edge wear sized to the current tile: a 1/64-tile neighbourhood, at least one texel. */
const plainWear = (): RecipeLayer => ({
  id: "wear", label: "Wear", kind: "adjust", opacity: 1, tint: "#808080", tintAmount: 0, desaturate: .4, lighten: .3, roughness: .05, height: 0, flatten: .3,
  mask: [{ source: "cavity", op: "multiply", range: [.3, .45], invert: true, radiusMetres: Math.max(state.preset.metresPerTile / 64, state.preset.metresPerTile / state.preset.size) }],
});
function editLayers(change: (layers: RecipeLayer[]) => RecipeLayer[], { structural = false } = {}) {
  const recipe = state.recipe ?? { ...recipeOfPreset(state.preset), id: `${state.preset.id}.layered`, label: `${state.preset.label}, layered` };
  commitRecipe({ ...recipe, layers: change(recipe.layers.map((l) => ({ ...l, mask: l.mask.map((t) => ({ ...t, range: [...t.range] as [number, number] })) }))) });
  if (structural) renderControls();
}
function slider(box: HTMLElement, label: string, min: number, max: number, step: number, value: number, help: string, apply: (v: number) => void) {
  const id = `layer-control-${box.childElementCount}-${Math.round(Math.random() * 1e9)}`;
  const input = Object.assign(document.createElement("input"), { id, type: "range", min: String(min), max: String(max), step: String(step), value: String(value), title: help });
  const out = document.createElement("output"); out.textContent = input.value;
  input.addEventListener("input", () => { out.textContent = input.value; apply(Number(input.value)); });
  const row = Object.assign(document.createElement("div"), { className: "row" }); row.append(input, out);
  box.append(Object.assign(document.createElement("label"), { htmlFor: id, textContent: label, title: help }), row);
}
function choiceControl(box: HTMLElement, label: string, values: readonly string[], value: string, apply: (v: string) => void) {
  const select = document.createElement("select");
  options(select, values.map((v) => [v, v]), value);
  select.addEventListener("change", () => apply(select.value));
  box.append(Object.assign(document.createElement("label"), { textContent: label }), select);
}
const TERM_HELP: Record<string, string> = {
  constant: "A constant value.", noise: "Fractal noise; scale is the feature size in metres.", cells: "Random cells; each cell is on or off by the range.",
  height: "The height the layers below left, optionally averaged over a radius so a low gap reaches its neighbours.",
  cavity: "How far the stack lies below its neighbourhood: high in crevices, low on convex edges (invert for edge wear).", slope: "How tilted the normal is.", guide: "A saved mask guide.",
};
function layerCard(layer: RecipeLayer, index: number, count: number) {
  const card = Object.assign(document.createElement("div"), { className: "layer" });
  const head = document.createElement("h3");
  head.append(Object.assign(document.createElement("span"), { textContent: `${index + 1}. ${layer.label} · ${layer.kind === "material" ? layer.preset.id : "adjust"}` }));
  const button = (text: string, title: string, disabled: boolean, run: () => void) => {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: text, title, disabled });
    b.addEventListener("click", run); head.append(b);
  };
  button("mask", "Show this layer's mask as the flat channel", false, () => { state.channel = `mask:${layer.id}`; renderChannels(); saveHash(); void drawFlat(state.reference); });
  button("↑", "Apply earlier", index === 0, () => editLayers((ls) => { [ls[index - 1], ls[index]] = [ls[index]!, ls[index - 1]!]; return ls; }, { structural: true }));
  button("↓", "Apply later", index === count - 1, () => editLayers((ls) => { [ls[index], ls[index + 1]] = [ls[index + 1]!, ls[index]!]; return ls; }, { structural: true }));
  button("✕", "Remove the layer", false, () => editLayers((ls) => ls.filter((_, i) => i !== index), { structural: true }));
  card.append(head);
  const set = (patch: Partial<RecipeLayer>) => editLayers((ls) => ls.map((l, i) => (i === index ? { ...l, ...patch } as RecipeLayer : l)));
  slider(card, "Opacity", 0, 1, .01, layer.opacity, "The layer's strength: its mask is multiplied by this.", (v) => set({ opacity: v }));
  if (layer.kind === "adjust") {
    const tint = Object.assign(document.createElement("input"), { type: "color", value: layer.tint });
    tint.addEventListener("input", () => set({ tint: tint.value.toLowerCase() }));
    const row = Object.assign(document.createElement("div"), { className: "row" }); row.append(tint);
    card.append(Object.assign(document.createElement("label"), { textContent: "Tint" }), row);
    slider(card, "Tint amount", 0, 1, .01, layer.tintAmount, "Mix the colour towards the tint.", (v) => set({ tintAmount: v }));
    slider(card, "Desaturate", 0, 1, .01, layer.desaturate, "Mix the colour towards its luminance (bleaching).", (v) => set({ desaturate: v }));
    slider(card, "Lighten", -1, 1, .01, layer.lighten, "Scale the linear colour by 1 + this.", (v) => set({ lighten: v }));
    slider(card, "Roughness", -1, 1, .01, layer.roughness, "Added to roughness (polish below 0).", (v) => set({ roughness: v }));
    slider(card, "Height", -1, 1, .01, layer.height, "Added to height.", (v) => set({ height: v }));
    slider(card, "Flatten", 0, 1, .01, layer.flatten, "Lerp the normal towards flat (worn smooth).", (v) => set({ flatten: v }));
  } else {
    choiceControl(card, "Colour blend", ["mix", "multiply"], layer.colour, (v) => set({ colour: v as "mix" }));
    choiceControl(card, "Normal blend", ["mix", "detail", "keep"], layer.normal, (v) => set({ normal: v as "mix" }));
    choiceControl(card, "Height blend", ["mix", "add", "keep"], layer.height, (v) => set({ height: v as "mix" }));
  }
  layer.mask.forEach((term, t) => {
    card.append(Object.assign(document.createElement("div"), { className: "term", title: TERM_HELP[term.source] ?? "", textContent: `${t ? `${term.op} ` : "mask: "}${term.source}${term.invert ? " (inverted)" : ""}` }));
    // Patches read the term as it is now, not as it was when the card was drawn.
    const setTerm = (patch: (x: MaskTerm) => Partial<MaskTerm>) => editLayers((ls) => ls.map((l, i) => (i === index ? { ...l, mask: l.mask.map((x, k) => (k === t ? { ...x, ...patch(x) } : x)) } : l)));
    slider(card, "From", 0, 1, .01, term.range[0], "Below this the term is 0 (a smoothstep to the end).", (v) => setTerm((x) => ({ range: [Math.min(v, x.range[1]), x.range[1]] })));
    slider(card, "To", 0, 1, .01, term.range[1], "Above this the term is 1.", (v) => setTerm((x) => ({ range: [x.range[0], Math.max(v, x.range[0])] })));
    if (term.scaleMetres !== undefined) slider(card, "Scale (m)", .01, state.preset.metresPerTile, .01, term.scaleMetres, "Feature size in metres (a whole number per tile).", (v) => setTerm(() => ({ scaleMetres: v })));
    if (term.radiusMetres !== undefined) slider(card, "Radius (m)", Math.ceil(state.preset.metresPerTile / state.preset.size * 1000) / 1000, state.preset.metresPerTile / 4, .001, term.radiusMetres, "Neighbourhood radius in metres.", (v) => setTerm(() => ({ radiusMetres: v })));
  });
  return card;
}
function renderLayers() {
  const box = $("layers"), layers = state.recipe?.layers ?? [];
  box.replaceChildren(Object.assign(document.createElement("legend"), { textContent: layers.length ? `Layers (${layers.length}), applied in order` : "Layers" }));
  layers.forEach((layer, i) => box.append(layerCard(layer, i, layers.length)));
  const add = document.createElement("select");
  options(add, [["", layers.length ? "Add a layer…" : "No layers: add one…"], ["plain-wear", "Wear (adjust, edges)"], ...LAYER_TEMPLATES.map((t): [string, string] => [t.key, t.label])], "");
  add.addEventListener("change", () => {
    const template = add.value === "plain-wear" ? plainWear() : LAYER_TEMPLATES.find((t) => t.key === add.value)?.layer;
    if (!template) return;
    const taken = new Set(layers.map((l) => l.id));
    let id = template.id;
    for (let n = 2; taken.has(id); n += 1) id = `${template.id}-${n}`;
    editLayers((ls) => [...ls, { ...template, id }], { structural: true });
  });
  box.append(Object.assign(document.createElement("label"), { textContent: "Add" }), add);
}
function setParam(key: string, value: number | string) {
  commit({ ...state.preset, id: customId(), params: { ...state.preset.params, [key]: value } });
}
const customId = () => (state.preset.id.endsWith(".custom") || presets.every((p) => p.id !== state.preset.id) ? state.preset.id : `${state.preset.id}.custom`);
function pickFamily(family: MaterialFamily) {
  const first = presets.find((p) => p.family === family) ?? defaultMaterialPreset(family);
  state.tint = FAMILY_TINT[family];
  state.reference = MATERIAL_REFERENCES.find((r) => r.family === family && availableReferences.has(r.id))?.id ?? "";
  state.shape = shapesFor(family)[0]!;
  state.parent = writtenParent(first.id);
  commit(first, { recipe: null }); renderControls();
}

$("family").addEventListener("change", (e) => pickFamily((e.target as HTMLSelectElement).value as MaterialFamily));
$("preset").addEventListener("change", (e) => {
  const v = (e.target as HTMLSelectElement).value;
  if (!v) return;
  const recipe = v.startsWith("recipe:") ? recipes.find((r) => r.id === v.slice(7))! : null;
  state.parent = recipe || v === "defaults" ? null : writtenParent(v);
  if (recipe) { commitRecipe(recipe); if (shapesFor(recipe.base.family).includes("crate")) state.shape = "crate"; }
  else commit(v === "defaults" ? defaultMaterialPreset(state.preset.family) : presets.find((p) => p.id === v)!, { recipe: null });
  renderControls();
});
$("keepScale").addEventListener("change", (e) => { state.keepScale = (e.target as HTMLInputElement).checked; saveHash(); });
/** The preset when the tile slider was grabbed: retiling always starts from it, so dragging does not accumulate snapping. */
let retileFrom: MaterialPreset | null = null;
$("metresPerTile").addEventListener("change", () => { retileFrom = null; renderControls(); });
$("seed").addEventListener("change", (e) => commit({ ...state.preset, id: customId(), seed: Number((e.target as HTMLInputElement).value) }));
$("reseed").addEventListener("click", () => { commit({ ...state.preset, id: customId(), seed: crypto.getRandomValues(new Uint32Array(1))[0]! }); renderControls(); });
$("size").addEventListener("change", (e) => commit({ ...state.preset, size: Number((e.target as HTMLSelectElement).value) }));
$("metresPerTile").addEventListener("input", (e) => {
  const input = e.target as HTMLInputElement, metresPerTile = Number(input.value);
  rangeRow(input);
  if (!state.keepScale) { commit({ ...state.preset, metresPerTile }, { regenerate: false }); renderDensity(); void rebuildView(); return; }
  // Keep feature sizes (#878): the per-tile parameters move to keep boards, threads or stones their size in metres.
  retileFrom ??= state.preset;
  try {
    const { preset, drift } = retileMaterialPreset(retileFrom, metresPerTile);
    commit({ ...preset, id: customId() });
    const moved = Object.entries(drift).filter(([, d]) => d !== 0).map(([k, d]) => `${k} ${d > 0 ? "+" : ""}${(d * 100).toFixed(1)} %`);
    $("status").textContent = `Kept feature sizes at ${metresPerTile} m per tile${moved.length ? `; nearest valid sizes off by ${moved.join(", ")}` : ""}.`;
  } catch (error) {
    $("error").textContent = `Keeping feature sizes at ${metresPerTile} m per tile: ${error instanceof Error ? error.message : String(error)}`;
  }
  renderDensity();
});
const viewSetting = (id: string, apply: (value: string) => void, rebuild = true) => $(id).addEventListener("change", (e) => { apply((e.target as HTMLSelectElement).value); saveHash(); renderControls(); if (rebuild) void rebuildView(); });
viewSetting("tint", (v) => { state.tint = v; });
viewSetting("albedo", (v) => { state.albedo = v as State["albedo"]; });
viewSetting("reference", (v) => { state.reference = v; });
viewSetting("shape", (v) => { state.shape = v as Shape; });
viewSetting("outfit", (v) => { state.outfit = v; });
viewSetting("channel", (v) => { state.channel = v as Channel; void drawFlat(state.reference); }, false);
for (const key of ["azimuth", "elevation", "intensity"] as const) {
  $(key).addEventListener("input", (e) => { const input = e.target as HTMLInputElement; state[key] = Number(input.value); rangeRow(input); placeLight(); saveHash(); });
}
$("camera-close").addEventListener("click", () => { state.camera = "close"; saveHash(); placeCamera(false); });
$("camera-game").addEventListener("click", () => { state.camera = "game"; saveHash(); placeCamera(false); });

// The recipe when there is one (#877); a preset with a parent as the derived preset of its overrides (#878), else the
// complete preset. Each rebuilds headless to the same pixels.
function exported(id = state.recipe?.id ?? state.preset.id) {
  if (state.recipe) return { ...state.recipe, id };
  const preset = { ...state.preset, id, label: state.preset.id === id ? state.preset.label : id }, parent = parentOf();
  return parent ? derivePresetDocument(parent.preset, preset) : preset;
}
function presetJson() {
  try { return JSON.stringify(exported(), null, 2) + "\n"; } catch (error) {
    $("error").textContent = `${error instanceof Error ? error.message : String(error)} (change a value or detach first)`;
    return null;
  }
}
$("download").addEventListener("click", () => {
  const json = presetJson();
  if (!json) return;
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([json], { type: "application/json" })), download: `${state.recipe?.id ?? state.preset.id}.json` });
  a.click(); URL.revokeObjectURL(a.href);
});
$("save").addEventListener("click", async () => {
  const kind = state.recipe ? "recipes" : "presets", currentId = state.recipe?.id ?? state.preset.id;
  const id = prompt(`${state.recipe ? "Recipe" : "Preset"} id (lowercase letters, digits, dots and dashes)`, currentId);
  if (!id) return;
  let saved: ReturnType<typeof exported>;
  try { saved = exported(id); } catch (error) { $("error").textContent = error instanceof Error ? error.message : String(error); return; }
  const response = await fetch(`./api/${kind}/${encodeURIComponent(id)}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(saved, null, 2) + "\n" });
  $("status").textContent = response.ok ? `Saved examples/procedural-materials/${kind}/${id}.json` : `Saving failed: ${await response.text()}`;
  if (response.ok) {
    if (state.recipe) commitRecipe(saved as MaterialRecipe, { regenerate: false });
    else { library.set(id, saved); commit(resolveMaterialPreset(saved, library).preset, { regenerate: false }); }
    renderControls();
  }
});
$("copy").addEventListener("click", () => navigator.clipboard.writeText($("command").textContent ?? ""));
$("open").addEventListener("click", () => $("open-file").click());
$("open-file").addEventListener("change", async (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  try {
    const raw = JSON.parse(await file.text());
    // A recipe that reads a saved guide is built by the CLI, which verifies the guide file; the page has no guide files.
    if (raw?.schema === PROCEDURAL_MATERIAL_RECIPE_SCHEMA) { state.parent = null; commitRecipe(normalizeMaterialRecipe(raw)); } else {
      // A derived preset (#878) resolves against the library, which must hold its parent at the pinned hash.
      const resolved = resolveMaterialPreset(raw, library);
      library.set(resolved.preset.id, raw);
      state.parent = resolved.extends?.id ?? null;
      commit(resolved.preset, { recipe: null });
    }
  } catch (error) {
    $("error").textContent = `${file.name}: ${error instanceof Error ? error.message : String(error)}`;
  }
  renderControls();
  (e.target as HTMLInputElement).value = "";
});

// --- contact sheets ---------------------------------------------------------------------------------------------------

/** `?sheet=<family>`: every current texture of the family and every shipped preset, each lit on a sphere and tiled flat. */
async function renderSheet(family: MaterialFamily) {
  document.body.className = "sheet";
  document.querySelector("main")!.hidden = true;
  document.querySelector("aside")!.hidden = true;
  const tint = linearColour(query.get("tint") ?? FAMILY_TINT[family]);
  const refs = MATERIAL_REFERENCES.filter((r) => r.family === family && availableReferences.has(r.id));
  const procs = presets.filter((p) => p.family === family);
  const cell = 260, cols = Math.min(6, Math.max(refs.length, procs.length)), header = 34, caption = 40;
  const rowHeight = cell + cell / 2 + caption;
  const canvas = Object.assign(document.createElement("canvas"), { id: "sheet-canvas", width: cols * cell, height: header * 2 + rowHeight * (Math.ceil(refs.length / cols) + Math.ceil(procs.length / cols)) });
  document.body.append(canvas);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#20221e"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  r.setSize(cell, cell, false); r.toneMapping = THREE.ACESFilmicToneMapping;
  const s = new THREE.Scene(); s.background = new THREE.Color(0x30332d);
  s.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), .04).texture; s.environmentIntensity = .35;
  const light = new THREE.DirectionalLight(0xfff4e0, 2.5); light.position.set(7, 6.4, -2.5).normalize().multiplyScalar(10);
  s.add(light, new THREE.HemisphereLight(0xbfd2ff, 0x3a3025, .45));
  const radius = isGarment(family) ? .3 : 1;
  const cam = new THREE.PerspectiveCamera(30, 1, .01, 50); cam.position.set(0, radius * .8, radius * 4.2); cam.lookAt(0, 0, 0);
  const geometry = metricSphere(radius);
  let y = 0;
  const section = async (title: string, entries: { label: string; sub: string; look: Look; flat: CanvasImageSource }[]) => {
    ctx.fillStyle = "#d9a441"; ctx.font = "600 18px system-ui, sans-serif"; ctx.fillText(title, 10, y + 23); y += header;
    entries.forEach((e, i) => {
      const x = (i % cols) * cell, top = y + Math.floor(i / cols) * rowHeight;
      const mesh = new THREE.Mesh(geometry, standard(e.look)); s.add(mesh); r.render(s, cam); s.remove(mesh);
      ctx.drawImage(r.domElement, x, top, cell, cell);
      ctx.drawImage(e.flat, x, top + cell, cell / 2, cell / 2); ctx.drawImage(e.flat, x + cell / 2, top + cell, cell / 2, cell / 2);
      ctx.fillStyle = "#ece7d8"; ctx.font = "13px system-ui, sans-serif"; ctx.fillText(e.label, x + 6, top + cell * 1.5 + 16, cell - 12);
      ctx.fillStyle = "#a6a492"; ctx.font = "11px ui-monospace, monospace"; ctx.fillText(e.sub, x + 6, top + cell * 1.5 + 32, cell - 12);
    });
    y += Math.ceil(entries.length / cols) * rowHeight;
  };
  const currentEntries = [];
  for (const ref of refs) {
    const t = await referenceTexture(ref.id);
    currentEntries.push({ label: ref.label, sub: `${ref.metresPerTile} m per tile`, look: (await referenceLook(ref.id, tint))!, flat: ref.neutral ? tinted(t.image, 256, tint) : t.image });
  }
  await section(`Current ${MATERIAL_FAMILY_SPECS[family].label.toLowerCase()} textures`, currentEntries);
  const procEntries = [];
  for (const preset of procs) {
    setMaps({ ...generateMaterial(preset), masks: {} });
    const c = procTextures!.canvases;
    procEntries.push({ label: preset.label, sub: `${preset.id} · seed ${preset.seed} · ${preset.metresPerTile} m`, look: proceduralLook(preset, tint), flat: isGarment(family) ? tinted(c.neutral!, preset.size, tint) : c.baseColor! });
    procTextures = null; // keep this preset's textures alive for its sphere; the next setMaps must not dispose them
  }
  await section(`Procedural presets (generator v${PROCEDURAL_MATERIALS_VERSION})${isGarment(family) ? `, tinted ${query.get("tint") ?? FAMILY_TINT[family]} like the current layers` : ""}`, procEntries);
  document.body.dataset.ready = "sheet";
}

// --- start ------------------------------------------------------------------------------------------------------------

const sheetFamily = query.get("sheet");
if (sheetFamily && (MATERIAL_FAMILIES as readonly string[]).includes(sheetFamily)) {
  await renderSheet(sheetFamily as MaterialFamily);
} else {
  if (capture) { document.querySelector("aside")!.hidden = true; ($("flat") as HTMLElement).hidden = true; document.body.style.gridTemplateColumns = "1fr"; }
  if (!availableReferences.has(state.reference)) state.reference = MATERIAL_REFERENCES.find((r) => r.family === state.preset.family && availableReferences.has(r.id))?.id ?? "";
  renderControls();
  resize();
  placeLight();
  generate(state.preset);
  renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
}
