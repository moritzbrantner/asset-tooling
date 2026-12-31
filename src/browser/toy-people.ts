// The client of the Toy people page (src/toy-people-page.ts; the kit's guide is https://github.com/moenarch-games/kit-characters/blob/main/kits/toy-people.md): one person at a time with a mixer, or a park of
// three hundred drawn by src/browser/toy-crowd.ts. Speeds come from the catalogues only.
import {
  AnimationMixer, Bone, Color, DirectionalLight, Fog, Group, HemisphereLight, Mesh, MeshStandardMaterial, PCFShadowMap, PerspectiveCamera, PlaneGeometry, DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace, Scene, Vector3, WebGLRenderer,
  type AnimationClip, type BufferAttribute, type Object3D, type SkinnedMesh,
} from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import type { AnimationCatalogue, CatalogueClip } from "../animation-catalogue.js";
import type { HumanoidSocketDescriptor } from "../humanoid-sockets.js";
import type { ToyPageData } from "../toy-people-page.js";
import { ToyCrowd, bakePoses, type BakedPoses } from "./toy-crowd.js";

type Person = { id: string; label: string; role: string; key: string; skeleton: string; scale?: number; walk: string; idle: string; tool?: string; colours: Record<string, string>; triangles: number[] };
type Descriptor = { people: Person[]; slots: string[]; palette: Record<string, string[]> };
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("view"), status = $("status");
const LEVELS = [["default", "Close"], ["lod1", "Middle"], ["lod2", "Far"]] as const;
const ROLES: Readonly<Record<string, string>> = { visitor: "Visitors", keeper: "Zoo keepers", janitor: "Janitors", mechanic: "Mechanics", vendor: "Sellers", farmer: "On the farm", worker: "Builders and settlers", raider: "Raiders" };
const FAMILIES: Readonly<Record<string, string>> = { everyday: "Everyday", work: "Work and animals", raid: "Raids and fights" };
const readable = (name: string) => name.replaceAll("_", " ").toLowerCase().replace(/^./, (letter) => letter.toUpperCase());

const renderer = new WebGLRenderer({ canvas, antialias: true });
renderer.outputColorSpace = SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = PCFShadowMap;
const sky = new Color(0xb7dcef), scene = new Scene(), camera = new PerspectiveCamera(34, 1, .1, 120), sun = new DirectionalLight(0xfff3dc, 2.6);
scene.background = sky;
scene.fog = new Fog(sky, 30, 80);
scene.add(new HemisphereLight(0xe6f3ff, 0x7c9a5c, 1.5), sun, sun.target);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -.0004; sun.shadow.normalBias = .02;
/** The lawn: one metre a square. */
const lawn = (() => {
  const side = 128, light = [0x8c, 0xc0, 0x69, 255], dark = [0x83, 0xb8, 0x61, 255], texels = new Uint8Array(side * side * 4);
  for (let k = 0; k < side * side; k += 1) texels.set((k % side < side / 2) === (k < side * side / 2) ? dark : light, k * 4);
  const texture = new DataTexture(texels, side, side);
  texture.wrapS = texture.wrapT = RepeatWrapping; texture.colorSpace = SRGBColorSpace; texture.repeat.set(60, 60); texture.anisotropy = 8;
  texture.magFilter = LinearFilter; texture.minFilter = LinearMipmapLinearFilter; texture.generateMipmaps = true; texture.needsUpdate = true;
  const plane = new Mesh(new PlaneGeometry(120, 120), new MeshStandardMaterial({ map: texture, roughness: 1 }));
  plane.rotation.x = -Math.PI / 2; plane.receiveShadow = true;
  scene.add(plane);
  return texture;
})();

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(new KTX2Loader().setTranscoderPath("basis/").detectSupport(renderer)), loaded = new Map<string, Promise<GLTF>>();
let data: ToyPageData, descriptor: Descriptor;
const catalogues = new Map<string, { catalogue: AnimationCatalogue; sockets: HumanoidSocketDescriptor }>();
const load = (id: string) => {
  if (!loaded.has(id)) loaded.set(id, loader.loadAsync(data.base + data.files[id]!).catch((error) => { loaded.delete(id); throw error; }));
  return loaded.get(id)!;
};
const json = async <T>(file: string) => { const answer = await fetch(file); if (!answer.ok) throw new Error(`${file}: ${answer.status}`); return await answer.json() as T; };
async function of(skeleton: string) {
  if (!catalogues.has(skeleton)) catalogues.set(skeleton, { catalogue: await json(data.base + data.catalogues[skeleton]!), sockets: await json(data.base + data.sockets[skeleton]!) });
  return catalogues.get(skeleton)!;
}
const clipsOf = async (skeleton: string) => {
  const { catalogue } = await of(skeleton);
  return (await Promise.all(catalogue.families.map(({ entries }) => load(entries[skeleton]!)))).flatMap(({ animations }) => animations);
};

const view = { turn: .55, rise: .2, far: 4.4 }, state = { person: "farm-woman", clip: "", level: "default", crowd: false, wire: false };
let shown: { root: Object3D; mixer: AnimationMixer; clip?: CatalogueClip; speed: number } | undefined, asked = 0, clock = 0, gone = 0;
const stage = new Group(), park = new Group();
scene.add(stage, park);

/** A person's mesh with its colours by slot changed, and its own colours kept to go back to. */
function recolour(mesh: SkinnedMesh, colours: Record<string, string> | undefined) {
  const geometry = mesh.geometry, slots = geometry.getAttribute("_slot"), colour = geometry.getAttribute("color") as BufferAttribute;
  geometry.userData.own ??= colour.clone();
  const own = geometry.userData.own as BufferAttribute, paint = new Color();
  for (let i = 0; i < colour.count; i += 1) {
    const wanted = colours?.[descriptor.slots[slots.getX(i)]!];
    if (wanted) { paint.set(wanted); colour.setXYZ(i, paint.r, paint.g, paint.b); } else colour.setXYZ(i, own.getX(i), own.getY(i), own.getZ(i));
  }
  colour.needsUpdate = true;
}
const pick = (list: readonly string[], random = Math.random) => list[Math.floor(random() * list.length)]!;
/** Other everyday colours; a uniform stays what it is. */
function otherColours(person: Person, random = Math.random): Record<string, string> {
  const { palette } = descriptor, skin = pick(palette.skin!, random), plain = person.role === "visitor" || person.role === "farmer", out: Record<string, string> = { skin, hair: pick(person.skeleton === "child" ? palette.hair!.slice(0, 6) : palette.hair!, random) }; // the last two are grey and white
  if (person.colours.hands === person.colours.skin) out.hands = skin;
  if (plain) for (const slot of ["top", "trim", "bottom", "shoes", "bag", "hat"]) if (person.colours[slot]) out[slot] = pick(palette[slot]!, random);
  if (person.colours.over === person.colours.bottom && out.bottom) out.over = out.bottom;
  return out;
}

async function show() {
  const turn = ++asked, person = descriptor.people.find(({ id }) => id === state.person)!;
  try {
    const [gltf, { catalogue, sockets }, animations] = await Promise.all([load(`${person.key}/${state.level}`), of(person.skeleton), clipsOf(person.skeleton)]);
    if (turn !== asked) return;
    const clip = catalogue.clips.find(({ name }) => name === state.clip) ?? catalogue.clips.find(({ name }) => name === person.idle)!;
    state.clip = clip.name;
    stage.clear();
    shown?.mixer.stopAllAction();
    const root = gltf.scene, mixer = new AnimationMixer(root);
    root.traverse((node) => { const mesh = node as SkinnedMesh; if (mesh.isSkinnedMesh) { mesh.castShadow = true; mesh.frustumCulled = false; (mesh.material as MeshStandardMaterial).wireframe = state.wire; } if ((node as Bone).isBone) for (const child of [...node.children]) if (child.userData.tool) node.remove(child); });
    mixer.clipAction(animations.find(({ name }) => name === clip.name)!).play();
    const blink = animations.find(({ name }) => name === "Blink");
    if (blink && !/^Death/.test(clip.name)) mixer.clipAction(blink).play();
    stage.add(root);
    const props = await load("toy-people.props/default");
    if (turn !== asked) return;
    for (const { item, socket } of (clip.props ?? []) as { item: string; socket: string }[]) {
      const tool = props.scene.getObjectByName(item)!.clone(), place = sockets.sockets.find(({ id }) => id === socket);
      const hold = new Group();
      hold.userData.tool = true;
      hold.add(tool);
      tool.traverse((node) => { node.castShadow = true; });
      if (place) { hold.position.fromArray(place.translation); hold.quaternion.fromArray(place.rotation); if (place.scale) hold.scale.fromArray(place.scale); root.getObjectByName(place.joint)!.add(hold); } else stage.add(hold);
    }
    shown = { root, mixer, clip, speed: (clip.travel?.metresPerSecond ?? 0) * (person.scale ?? 1) };
    $("now").hidden = false; $("name").textContent = person.label;
    $("line").textContent = `${readable(clip.name)}${clip.travel ? `, ${shown.speed.toFixed(2)} m/s` : ""} · ${person.triangles[LEVELS.findIndex(([level]) => level === state.level)]} triangles`;
    status.hidden = true;
    buttons(catalogue, person);
  } catch (error) {
    if (turn !== asked) return;
    status.hidden = false;
    status.textContent = `${error instanceof Error ? error.message : String(error)} Pick somebody else, or load the page again.`;
  }
}

const chip = (label: string, pressed: boolean, act: () => void) => { const button = document.createElement("button"); button.type = "button"; button.textContent = label; button.setAttribute("aria-pressed", String(pressed)); button.addEventListener("click", act); return button; };
const group = (title: string, chips: HTMLElement[]) => { const head = document.createElement("h2"), row = document.createElement("div"); head.textContent = title; row.className = "row"; row.append(...chips); return [head, row]; };
function buttons(catalogue: AnimationCatalogue, person: Person) {
  $("people").replaceChildren(...Object.entries(ROLES).flatMap(([role, title]) => group(title, descriptor.people.filter((each) => each.role === role).map((each) => chip(each.label, each.id === person.id, () => { state.person = each.id; state.clip = each.idle; void show(); })))));
  $("levels").replaceChildren(...LEVELS.map(([level, label]) => chip(label, level === state.level, () => { state.level = level; void show(); })));
  $("clips").replaceChildren(...catalogue.families.flatMap(({ family }) => group(FAMILIES[family] ?? family, catalogue.clips.filter((clip) => clip.family === family).map((clip) => chip(readable(clip.name), clip.name === state.clip, () => { state.clip = clip.name; void show(); })))));
}
const paint = (colours: Record<string, string> | undefined) => shown?.root.traverse((node) => { if ((node as SkinnedMesh).isSkinnedMesh) recolour(node as SkinnedMesh, colours); });

// -- the park ------------------------------------------------------------------------------------------------------------------

type Walker = { crowd: ToyCrowd; index: number; at: Vector3; yaw: number; speed: number; scale: number; clip: string; began: number; still: boolean };
let walkers: Walker[] | undefined;
const crowds: ToyCrowd[] = [];
/** Always the same park. */
const steady = (() => { let seed = 41; return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; })();
async function fillPark(count: number) {
  const people = descriptor.people.filter(({ role }) => role !== "raider" && role !== "worker"), stands = ["Idle", "Idle_Shift", "Idle_Look", "Talk", "Wave", "Take_Photo", "Eat", "Cheer"], poses = new Map<string, BakedPoses>(), made: Walker[] = [];
  const spots: Vector3[] = [];
  for (const skeleton of new Set(people.map((person) => person.skeleton))) {
    const wanted = new Set([...stands, ...people.map(({ walk }) => walk)]), clips = (await clipsOf(skeleton)).filter(({ name }) => wanted.has(name));
    const first = await loader.loadAsync(data.base + data.files[`${people.find((person) => person.skeleton === skeleton)!.key}/lod2`]!);
    // Everything repeats here: a photo is taken again and again.
    poses.set(skeleton, bakePoses(first.scene, clips as AnimationClip[]));
  }
  for (const [k, person] of people.entries()) {
    const baked = poses.get(person.skeleton)!, { catalogue } = await of(person.skeleton), here = Math.floor((k + 1) * count / people.length) - Math.floor(k * count / people.length), gltf = await loader.loadAsync(data.base + data.files[`${person.key}/lod1`]!), crowd = new ToyCrowd(gltf.scene, baked, here, descriptor.slots.length);
    crowd.mesh.castShadow = true;
    for (let index = 0; index < here; index += 1) {
      const still = steady() < .4, clip = still ? pick(stands, steady) : person.walk, scale = (person.scale ?? 1) * (.95 + .1 * steady()), pace = .92 + .16 * steady(), at = new Vector3();
      for (let tries = 0; tries < 30; tries += 1) { at.set((steady() - .5) * 26, 0, (steady() - .5) * 26); if (spots.every((spot) => spot.distanceToSquared(at) > .5)) break; }
      spots.push(at);
      const yaw = steady() * Math.PI * 2, began = -steady() * 20, speed = (catalogue.clips.find(({ name }) => name === clip)!.travel?.metresPerSecond ?? 0) * scale * pace;
      const colours = index === 0 && person.role !== "visitor" ? {} : otherColours(person, steady);
      crowd.set(index, { position: at, yaw, scale, clip, began, pace });
      crowd.dress(index, Object.fromEntries(Object.entries(colours).map(([slot, colour]) => [descriptor.slots.indexOf(slot), colour])));
      made.push({ crowd, index, at, yaw, speed, scale, clip, began, still });
    }
    crowds.push(crowd);
    park.add(crowd.mesh);
  }
  return made;
}
async function openPark(open: boolean) {
  state.crowd = open;
  $("one").setAttribute("aria-pressed", String(!open)); $("park").setAttribute("aria-pressed", String(open));
  $("person").hidden = open; $("crowd").hidden = !open; $("now").hidden = open; stage.visible = !open; park.visible = open;
  Object.assign(view, open ? { turn: .6, rise: .62, far: 24 } : { turn: .55, rise: .2, far: 4.4 });
  if (!open || walkers) return;
  status.hidden = false; status.textContent = "Letting everybody in…";
  try { walkers = await fillPark(300); status.hidden = true; } catch (error) { status.textContent = `${error instanceof Error ? error.message : String(error)} Load the page again to try once more.`; }
}
function walk(seconds: number) {
  for (const walker of walkers ?? []) {
    if (walker.still) continue;
    walker.at.x += Math.sin(walker.yaw) * walker.speed * seconds; walker.at.z += Math.cos(walker.yaw) * walker.speed * seconds;
    // At the fence they turn round, a little at a time.
    const out = Math.hypot(walker.at.x, walker.at.z) > 14 && Math.sin(walker.yaw) * walker.at.x + Math.cos(walker.yaw) * walker.at.z > 0;
    if (out) walker.yaw += 1.8 * seconds;
    walker.crowd.place(walker.index, walker.at, walker.yaw, walker.scale);
  }
}

// -- the view ------------------------------------------------------------------------------------------------------------------------

const aim = new Vector3();
let last = performance.now(), frames = 0, since = last;
function frame(now: number) {
  requestAnimationFrame(frame);
  const seconds = Math.min(.1, (now - last) / 1000), wide = canvas.clientWidth, tall = canvas.clientHeight, dense = Math.min(2, devicePixelRatio);
  last = now; clock += seconds;
  if (canvas.width !== Math.round(wide * dense) || canvas.height !== Math.round(tall * dense)) { renderer.setPixelRatio(dense); renderer.setSize(wide, tall, false); camera.aspect = wide / Math.max(1, tall); camera.updateProjectionMatrix(); }
  if (state.crowd) { walk(seconds); for (const crowd of crowds) crowd.update(clock); } else if (shown) { shown.mixer.update(seconds); gone += shown.speed * seconds; }
  lawn.offset.y = state.crowd ? 0 : (gone / 2) % 1;
  aim.set(0, state.crowd ? .4 : .78, 0);
  camera.position.set(Math.sin(view.turn) * Math.cos(view.rise), Math.sin(view.rise), Math.cos(view.turn) * Math.cos(view.rise)).multiplyScalar(view.far * Math.max(1, .95 / camera.aspect)).add(aim);
  camera.lookAt(aim);
  const reach = state.crowd ? 17 : 2.2, box = sun.shadow.camera;
  if (box.right !== reach) { box.left = box.bottom = -reach; box.right = box.top = reach; box.near = 1; box.far = 60; box.updateProjectionMatrix(); }
  sun.position.set(9, 18, 11);
  renderer.render(scene, camera);
  frames += 1;
  if (state.crowd && walkers && now - since > 1000) { $("cost").textContent = `${walkers.length} people, ${renderer.info.render.calls} draw calls with shadows, ${(renderer.info.render.triangles / 1000).toFixed(0)} thousand triangles, ${Math.round(frames * 1000 / (now - since))} frames a second here.`; frames = 0; since = now; }
}
const turnBy = (across: number, up: number) => { view.turn -= across; view.rise = Math.max(.02, Math.min(1.35, view.rise + up)); }, zoom = (by: number) => { view.far = Math.max(1.4, Math.min(45, view.far * by)); };
canvas.addEventListener("pointerdown", (event) => { canvas.setPointerCapture(event.pointerId); });
canvas.addEventListener("pointermove", (event) => { if (canvas.hasPointerCapture(event.pointerId)) turnBy(event.movementX * .008, event.movementY * .006); });
canvas.addEventListener("wheel", (event) => { event.preventDefault(); zoom(Math.exp(event.deltaY * .001)); }, { passive: false });
canvas.addEventListener("keydown", (event) => {
  const act: Record<string, () => void> = { ArrowLeft: () => turnBy(.12, 0), ArrowRight: () => turnBy(-.12, 0), ArrowUp: () => turnBy(0, .08), ArrowDown: () => turnBy(0, -.08), "+": () => zoom(.88), "=": () => zoom(.88), "-": () => zoom(1.14) };
  if (act[event.key]) { event.preventDefault(); act[event.key]!(); }
});
$("one").addEventListener("click", () => void openPark(false));
$("park").addEventListener("click", () => void openPark(true));
$("dress").addEventListener("click", () => paint(otherColours(descriptor.people.find(({ id }) => id === state.person)!)));
$("own").addEventListener("click", () => paint(undefined));
$("wire").addEventListener("click", (event) => { state.wire = !state.wire; (event.currentTarget as HTMLElement).setAttribute("aria-pressed", String(state.wire)); void show(); });

try {
  const found = await json<ToyPageData | null>("data.json");
  if (!found) status.textContent = "The toy-people release is not published yet. Come back when it is.";
  else {
    data = found;
    descriptor = await json<Descriptor>(data.base + data.descriptor);
    const query = new URLSearchParams(location.search);
    state.person = descriptor.people.find(({ id }) => id === query.get("person"))?.id ?? state.person;
    state.clip = query.get("clip") ?? "";
    $("panel").hidden = false;
    $("links").innerHTML = `<a href="https://github.com/moenarch-games/kit-characters/releases/tag/toy-people">Download the kit</a> · <a href="https://github.com/moenarch-games/kit-characters/blob/main/kits/toy-people.md">How to use it</a>`;
    await show();
    if (query.has("park")) await openPark(true);
    requestAnimationFrame(frame);
  }
} catch (error) { status.textContent = `${error instanceof Error ? error.message : String(error)} Load the page again to try once more.`; }
