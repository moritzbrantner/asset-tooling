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
import { MATERIAL_REFERENCES, type MaterialReference } from "../procedural-material-references.ts";
import { GARMENT_PALETTE, GARMENT_TEXTURES } from "../../scripts/humanoid-clothing-library.ts";
import examples from "../../review/humanoid-clothing/examples.json";

type Shape = "sphere" | "drape" | "plane" | "figure" | "ground";
type Channel = "look" | "baseColor" | "neutral" | "normal" | "roughness" | "metallic" | "height" | "wearMask";
interface State {
  preset: MaterialPreset;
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
const server = await fetch("./api/info").then((r) => (r.ok ? r.json() : null)).catch(() => null) as { save: boolean; bundles: boolean } | null;
const extracted = await fetch("./references/references.json").then((r) => (r.ok ? r.json() : null)).catch(() => null) as { references: (MaterialReference & { files: { baseColor: string; normal?: string } })[] } | null;
const availableReferences = new Map((extracted?.references ?? []).map((r) => [r.id, r]));
const items = (examples as { items: ExampleItem[] }).items;

const SHAPES: Record<Shape, string> = { sphere: "Sphere", drape: "Draped cloth", plane: "Flat swatch", figure: "On the body (garment library)", ground: "Ground patch, game camera" };
const CHANNELS: Record<Channel, string> = { look: "As drawn (tinted)", baseColor: "Base colour", neutral: "Neutral shading", normal: "Normal", roughness: "Roughness", metallic: "Metallic", height: "Height", wearMask: "Wear mask (unit id, grime, moss; A, the recess, not shown)" };
const FAMILY_TINT: Record<MaterialFamily, string> = { cloth: "undyed", leather: "tan", metal: "iron", wood: "undyed", stone: "undyed", ground: "undyed" };
const ZONE_FAMILY: Record<string, "cloth" | "leather" | "metal"> = { cloth: "cloth", trim: "cloth", lining: "cloth", patch: "cloth", leather: "leather", sole: "leather", metal: "metal" };
const isGarment = (family: MaterialFamily) => Boolean(MATERIAL_FAMILY_SPECS[family].garmentFamily);
const shapesFor = (family: MaterialFamily): Shape[] => (isGarment(family) ? ["sphere", "drape", "plane", "figure"] : ["ground", "sphere", "plane"]);
const linearColour = (id: string) => { const entry = GARMENT_PALETTE.find((p) => p.id === id); return new THREE.Color().setRGB(...(entry?.rgb ?? [1, 1, 1]) as [number, number, number], THREE.LinearSRGBColorSpace); };

// --- state ------------------------------------------------------------------------------------------------------------

function initialState(): State {
  const fallback: State = {
    preset: presets.find((p) => p.id === "cloth.wool") ?? defaultMaterialPreset("cloth"), tint: "undyed", albedo: "game", reference: "humanoid-clothing.wool",
    shape: "sphere", outfit: "peasant", channel: "look", azimuth: 135, elevation: 40, intensity: 2.5, camera: "close",
  };
  try {
    const raw = location.hash.length > 1 ? JSON.parse(decodeURIComponent(location.hash.slice(1))) : null;
    if (raw) return { ...fallback, ...raw, preset: normalizeMaterialPreset(raw.preset) };
  } catch { /* an invalid hash keeps the defaults */ }
  return fallback;
}
let state = initialState();
const saveHash = () => history.replaceState(null, "", `${location.pathname}${location.search}#${encodeURIComponent(JSON.stringify(state))}`);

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

let maps: MaterialMaps | null = null;
let procTextures: { base: THREE.Texture; neutral: THREE.Texture | null; normal: THREE.Texture; orm: THREE.Texture; canvases: Record<string, HTMLCanvasElement> } | null = null;
function setMaps(next: MaterialMaps) {
  procTextures?.base.dispose(); procTextures?.neutral?.dispose(); procTextures?.normal.dispose(); procTextures?.orm.dispose();
  maps = next;
  const canvases: Record<string, HTMLCanvasElement> = {};
  for (const key of ["baseColor", "neutral", "normal", "roughness", "metallic", "height", "orm", "wearMask"] as const) {
    // The wear mask's A is the roof units' recess, data rather than coverage: shown opaque.
    const px = key === "wearMask" && next[key] ? next[key].map((x, i) => (i % 4 === 3 ? 255 : x)) : next[key];
    if (px) canvases[key] = canvasOf(px, next.size);
  }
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
  $("tag-current").textContent = current ? `Current: ${availableReferences.get(state.reference)?.label}` : "Current: none";
  $("tag-procedural").textContent = `Procedural: ${state.preset.id} (seed ${state.preset.seed})`;
  $("note").textContent = note;
  placeCamera(false);
  drawFlat(current ? state.reference : "");
  if (capture) requestAnimationFrame(() => requestAnimationFrame(() => { document.body.dataset.ready = String(token); }));
}

function placeCamera(keep: boolean) {
  if (keep) return;
  const garment = isGarment(state.preset.family);
  const target = state.shape === "figure" ? new THREE.Vector3(0, .95, 0) : state.shape === "ground" ? new THREE.Vector3(0, 0, 0)
    : new THREE.Vector3(0, state.shape === "sphere" ? .3 * (garment ? 1 : 2.5) : state.shape === "drape" ? .4 * (garment ? 1 : 2.5) : 0, 0);
  if (state.camera === "game") {
    // The Greyhaven game camera: 12 m from the target, pitched 0.42 rad, 50° vertical field of view.
    camera.fov = 50;
    camera.position.set(target.x, target.y + 12 * Math.sin(.42), target.z + 12 * Math.cos(.42));
  } else {
    camera.fov = 40;
    const distance = state.shape === "figure" ? 3.2 : state.shape === "ground" ? 9 : (garment ? 1.9 : 4.8);
    const pitch = state.shape === "plane" || state.shape === "ground" ? .75 : .25;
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
  $("flat-procedural-caption").textContent = `Procedural ${CHANNELS[channel].toLowerCase()}, tiled 3×3 (${(3 * state.preset.metresPerTile).toFixed(2)} m across)`;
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
let requested = 0, running = false, pending: MaterialPreset | null = null;
function generate(preset: MaterialPreset) {
  pending = preset;
  if (!running) next();
}
function next() {
  if (!pending) return;
  running = true;
  const id = ++requested;
  $("status").textContent = `Generating ${pending.id} at ${pending.size}²…`;
  worker.postMessage({ id, preset: pending });
  pending = null;
}
worker.onmessage = async (event: MessageEvent<{ id: number; maps?: MaterialMaps; ms?: number; error?: string }>) => {
  running = false;
  const { maps: result, ms, error } = event.data;
  if (pending) { next(); return; }
  if (error || !result) { $("error").textContent = error ?? "generation failed"; return; }
  $("error").textContent = "";
  setMaps(result);
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", result.baseColor as Uint8Array<ArrayBuffer>)), (b) => b.toString(16).padStart(2, "0")).join("");
  $("status").textContent = `${state.preset.id}: ${result.size}² in ${Math.round(ms ?? 0)} ms · generator v${PROCEDURAL_MATERIALS_VERSION} · base colour sha256 ${digest.slice(0, 16)}…${result.meanShade !== undefined ? ` · mean shade ${result.meanShade}` : ""}`;
  await rebuildView();
};

// --- controls ---------------------------------------------------------------------------------------------------------

function options(select: HTMLSelectElement, entries: [string, string][], value: string) {
  select.replaceChildren(...entries.map(([v, label]) => new Option(label, v, false, v === value)));
}
function rangeRow(input: HTMLInputElement) { const out = input.parentElement?.querySelector("output"); if (out) out.textContent = input.value; }

function renderControls() {
  const p = state.preset, spec = MATERIAL_FAMILY_SPECS[p.family];
  options($("family"), MATERIAL_FAMILIES.map((f) => [f, MATERIAL_FAMILY_SPECS[f].label]), p.family);
  const familyPresets = presets.filter((x) => x.family === p.family);
  options($("preset"), [["", "—"], ...familyPresets.map((x): [string, string] => [x.id, `${x.label} (${x.id})`]), ["defaults", "Family defaults"]], familyPresets.some((x) => x.id === p.id) ? p.id : "");
  ($("seed") as HTMLInputElement).value = String(p.seed);
  options($("size"), MATERIAL_SIZES.map((s) => [String(s), `${s}²${s === spec.defaultSize ? " (consumer size)" : ""}`]), String(p.size));
  const mpt = $("metresPerTile") as HTMLInputElement; mpt.value = String(p.metresPerTile); rangeRow(mpt);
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
  options($("channel"), (Object.keys(CHANNELS) as Channel[]).filter((c) => (c !== "neutral" || isGarment(p.family)) && (c !== "wearMask" || p.family === "roof")).map((c) => [c, CHANNELS[c]]), state.channel);
  for (const key of ["azimuth", "elevation", "intensity"] as const) { const input = $(key) as HTMLInputElement; input.value = String(state[key]); rangeRow(input); }
  $("command").textContent = `bun scripts/build-procedural-material.ts examples/procedural-materials/presets/${p.id}.json --ktx2`;
  $("save").hidden = !server?.save;
}

function commit(preset: unknown, { regenerate = true } = {}) {
  try {
    state.preset = normalizeMaterialPreset(preset);
    $("error").textContent = "";
  } catch (error) {
    $("error").textContent = error instanceof MaterialPresetError ? error.message : String(error);
    return;
  }
  saveHash();
  if (regenerate) generate(state.preset);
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
  commit(first); renderControls();
}

$("family").addEventListener("change", (e) => pickFamily((e.target as HTMLSelectElement).value as MaterialFamily));
$("preset").addEventListener("change", (e) => {
  const v = (e.target as HTMLSelectElement).value;
  if (!v) return;
  commit(v === "defaults" ? defaultMaterialPreset(state.preset.family) : presets.find((p) => p.id === v)!);
  renderControls();
});
$("seed").addEventListener("change", (e) => commit({ ...state.preset, id: customId(), seed: Number((e.target as HTMLInputElement).value) }));
$("reseed").addEventListener("click", () => { commit({ ...state.preset, id: customId(), seed: crypto.getRandomValues(new Uint32Array(1))[0]! }); renderControls(); });
$("size").addEventListener("change", (e) => commit({ ...state.preset, size: Number((e.target as HTMLSelectElement).value) }));
$("metresPerTile").addEventListener("input", (e) => { const input = e.target as HTMLInputElement; rangeRow(input); commit({ ...state.preset, metresPerTile: Number(input.value) }, { regenerate: false }); void rebuildView(); });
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

const presetJson = () => JSON.stringify(state.preset, null, 2) + "\n";
$("download").addEventListener("click", () => {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([presetJson()], { type: "application/json" })), download: `${state.preset.id}.json` });
  a.click(); URL.revokeObjectURL(a.href);
});
$("save").addEventListener("click", async () => {
  const id = prompt("Preset id (lowercase letters, digits, dots and dashes)", state.preset.id);
  if (!id) return;
  const preset = { ...state.preset, id, label: state.preset.id === id ? state.preset.label : id };
  const response = await fetch(`./api/presets/${encodeURIComponent(id)}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(preset, null, 2) + "\n" });
  $("status").textContent = response.ok ? `Saved examples/procedural-materials/presets/${id}.json` : `Saving failed: ${await response.text()}`;
  if (response.ok) { commit(preset, { regenerate: false }); renderControls(); }
});
$("copy").addEventListener("click", () => navigator.clipboard.writeText($("command").textContent ?? ""));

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
    setMaps(generateMaterial(preset));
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
