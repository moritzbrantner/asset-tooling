// The client of the Animation kit page (src/animation-kit-page.ts, docs/humanoid-animations.md#the-page). It reads a kit's
// catalogue, loads the mannequin and the clip families it plays, and drives an AnimationMixer by hand, so the time under the
// slider, the ground's speed and the feet are one number. Speeds come from the catalogue only.
import {
  AnimationClip, AnimationMixer, CanvasTexture, Color, Fog, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, RepeatWrapping, RingGeometry,
  SRGBColorSpace, Vector3, WebGLRenderer, type AnimationAction, type Object3D,
} from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import type { AnimationCatalogue, CatalogueClip } from "../animation-catalogue.js";
import type { AnimationKitEntry } from "../animation-kit-page.js";
import { viewerScene } from "./three-character.js";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const REPOSITORY = "https://github.com/moritzbrantner/asset-tooling";
const canvas = $<HTMLCanvasElement>("view"), status = $("status");

const { scene, content } = viewerScene();
const background = new Color(0x1c1f24);
scene.background = background;
scene.fog = new Fog(background, 9, 26);
const camera = new PerspectiveCamera(32, 1, 0.05, 60);
const renderer = new WebGLRenderer({ canvas, antialias: true });
renderer.outputColorSpace = SRGBColorSpace;

/** The ground: one metre a square, so a stride can be read off it. */
const TILE = 8, ground = (() => {
  const side = 1024, image = document.createElement("canvas"), draw = image.getContext("2d")!;
  image.width = image.height = side;
  for (let x = 0; x < TILE; x += 1) for (let z = 0; z < TILE; z += 1) {
    draw.fillStyle = (x + z) % 2 ? "#363c45" : "#2f343c";
    draw.fillRect(x * side / TILE, z * side / TILE, side / TILE, side / TILE);
  }
  draw.strokeStyle = "#4a525d"; draw.lineWidth = 2;
  for (let k = 0; k <= TILE; k += 1) { const at = k * side / TILE; draw.beginPath(); draw.moveTo(at, 0); draw.lineTo(at, side); draw.moveTo(0, at); draw.lineTo(side, at); draw.stroke(); }
  const texture = new CanvasTexture(image);
  texture.wrapS = texture.wrapT = RepeatWrapping; texture.colorSpace = SRGBColorSpace; texture.anisotropy = 8; texture.repeat.set(6, 6);
  const plane = new Mesh(new PlaneGeometry(TILE * 6, TILE * 6), new MeshStandardMaterial({ map: texture, roughness: 1 }));
  plane.rotation.x = -Math.PI / 2;
  scene.add(plane);
  return texture;
})();

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), loaded = new Map<string, Promise<GLTF>>();
const load = (url: string) => {
  if (!loaded.has(url)) loaded.set(url, loader.loadAsync(url).catch((error) => { loaded.delete(url); throw error; }));
  return loaded.get(url)!;
};

/** One thing the figure does: an action, how much of it shows, and where in it we are. */
type Voice = { name: string; action: AnimationAction; weight: number; goal: number; seconds: number };
type Kit = { entry: AnimationKitEntry; catalogue: AnimationCatalogue; clips: Map<string, CatalogueClip> };
const state = {
  kits: [] as AnimationKitEntry[], kit: undefined as Kit | undefined, figure: "", family: "", clip: "", speed: undefined as number | undefined,
  time: 0, phase: 0, playing: true, rate: 1, over: false, gone: new Vector3(),
  root: undefined as Object3D | undefined, mixer: undefined as AnimationMixer | undefined, voices: [] as Voice[], rings: [] as { mesh: Mesh; joint: Object3D; foot: string }[],
};
const view = { turn: 0.75, rise: 0.16, far: 4.9 };

const feetOf = (catalogue: AnimationCatalogue) => Object.entries(catalogue.skeleton.feet);
const colourOf = (foot: string) => (/left/.test(foot) ? "var(--left)" : /right/.test(foot) ? "var(--right)" : "var(--accent)");
const readable = (name: string) => name.replaceAll("_", " ").replace(/ Loop$/, "");
const seconds = (value: number) => `${value.toFixed(value < 10 ? 2 : 1)} s`;

/** The glTF animation of a catalogue clip on the current figure. */
async function animationOf(name: string): Promise<AnimationClip> {
  const { entry, catalogue, clips } = state.kit!, family = catalogue.families.find((each) => each.family === clips.get(name)!.family)!;
  const file = entry.files[family.entries[state.figure] ?? ""];
  if (!file) throw new Error(`${readable(name)} is not made for the ${state.figure} figure.`);
  const found = (await load(entry.base + file.file)).animations.find((animation) => animation.name === name);
  if (!found) throw new Error(`${file.file} has no ${name}`);
  return found;
}

/** Show these voices and fade the others out. A voice with the same name goes on where it was. */
function sing(next: { name: string; animation: AnimationClip; weight: number }[]) {
  for (const voice of state.voices) voice.goal = 0;
  for (const { name, animation, weight } of next) {
    let voice = state.voices.find((each) => each.name === name && each.action.getClip() === animation);
    if (!voice) {
      voice = { name, action: state.mixer!.clipAction(animation), weight: state.voices.length ? 0 : 1, goal: 0, seconds: animation.duration };
      voice.action.play();
      state.voices.push(voice);
    }
    voice.goal = weight;
  }
}

/** `animation` without the joints another clip keys, to be played under it. */
const without = new Map<string, AnimationClip>();
function under(animation: AnimationClip, over: AnimationClip): AnimationClip {
  const key = `${animation.uuid} ${over.uuid}`;
  if (!without.has(key)) {
    const taken = new Set(over.tracks.map((track) => track.name.split(".")[0]));
    without.set(key, new AnimationClip(`${animation.name} under ${over.name}`, animation.duration, animation.tracks.filter((track) => !taken.has(track.name.split(".")[0]))));
  }
  return without.get(key)!;
}

const standing = () => state.kit!.clips.has("Stand_Easy_Loop") ? "Stand_Easy_Loop" : [...state.kit!.clips.values()].find((clip) => clip.loop && clip.tags.includes("idle"))?.name;
const gaits = () => state.kit!.catalogue.gaits.find(({ id }) => id === "forward") ?? state.kit!.catalogue.gaits[0];

let asked = 0;
/** Bring what the state asks for onto the figure. */
async function perform() {
  const turn = ++asked;
  try {
    if (state.speed !== undefined) {
      const walk = gaits()!, still = standing();
      const names = [...(still ? [still] : []), ...walk.clips.map(({ name }) => name)], animations = await Promise.all(names.map(animationOf));
      if (turn !== asked) return;
      const weights = blend(state.speed);
      sing(names.map((name, k) => ({ name, animation: animations[k]!, weight: weights.get(name) ?? 0 })));
    } else {
      const clip = state.kit!.clips.get(state.clip)!, animation = await animationOf(clip.name);
      const base = clip.layer === "part" ? (state.over ? gaits()?.clips[0]?.name : standing()) : undefined, below = base ? await animationOf(base) : undefined;
      if (turn !== asked) return;
      sing([{ name: clip.name, animation, weight: 1 }, ...(base && below ? [{ name: base, animation: under(below, animation), weight: 1 }] : [])]);
    }
    status.hidden = true;
  } catch (error) {
    if (turn !== asked) return;
    status.hidden = false;
    status.textContent = `${error instanceof Error ? error.message : String(error)} Pick another clip or figure.`;
  }
}

/** How much of each gait shows at `speed`, and of standing below the slowest. */
function blend(speed: number): Map<string, number> {
  const { clips } = gaits()!, still = standing(), out = new Map<string, number>(), first = clips[0]!;
  if (speed <= first.metresPerSecond) {
    const f = speed / first.metresPerSecond;
    out.set(first.name, f);
    if (still) out.set(still, 1 - f);
    return out;
  }
  const above = clips.findIndex(({ metresPerSecond }) => metresPerSecond >= speed), fast = clips[above] ?? clips.at(-1)!, slow = clips[Math.max(0, above - 1)]!;
  const f = fast === slow ? 1 : Math.min(1, (speed - slow.metresPerSecond) / (fast.metresPerSecond - slow.metresPerSecond));
  out.set(slow.name, 1 - f); out.set(fast.name, f);
  return out;
}

// -- the figure -------------------------------------------------------------------------------------------------------

async function showFigure() {
  const { entry, catalogue } = state.kit!, file = entry.files[`${entry.release}.mannequin/${state.figure}`]!, { scene: model } = await load(entry.base + file.file);
  state.mixer?.stopAllAction();
  state.voices = [];
  for (const { mesh } of state.rings) scene.remove(mesh);
  content.clear();
  content.add(model);
  model.traverse((node) => { if ((node as Mesh).isMesh) node.frustumCulled = false; });
  state.root = model; state.mixer = new AnimationMixer(model);
  state.rings = feetOf(catalogue).flatMap(([foot, joints]) => {
    const joint = [...joints].reverse().map((name) => model.getObjectByName(name)).find(Boolean);
    if (!joint) return [];
    const mesh = new Mesh(new RingGeometry(0.075, 0.1, 28), new MeshBasicMaterial({ color: /left/.test(foot) ? 0x6fa8d0 : /right/.test(foot) ? 0xdd9a5c : 0xe0b04b, transparent: true }));
    mesh.rotation.x = -Math.PI / 2; mesh.position.y = 0.004;
    scene.add(mesh);
    return [{ mesh, joint, foot }];
  });
  await perform();
}

const planted = (clip: CatalogueClip, foot: string, at: number) => (clip.contacts?.[foot] ?? []).some(([from, to]) => (at >= from && at <= to) || (clip.loop && at + clip.seconds <= to));

// -- one frame --------------------------------------------------------------------------------------------------------

let last = performance.now();
function frame(now: number) {
  requestAnimationFrame(frame);
  const step = Math.min(0.1, (now - last) / 1000), dt = state.playing ? step * state.rate : 0;
  last = now;
  resize();
  if (state.kit && state.mixer) {
    const clips = state.kit.clips;
    let lead: CatalogueClip | undefined, at = 0;
    if (state.speed !== undefined) {
      const weights = blend(state.speed), walking = [...weights].filter(([name]) => clips.get(name)?.travel);
      const share = walking.reduce((sum, [, w]) => sum + w, 0) || 1, stride = walking.reduce((sum, [name, w]) => sum + clips.get(name)!.travel!.metresPerLoop * w, 0) / share;
      // Everybody is at the same share of their stride; the slowest gait slows down to a stand with the speed.
      const slow = Math.max(state.speed, 0.35 * gaits()!.clips[0]!.metresPerSecond);
      state.phase = (state.phase + dt * slow / stride) % 1;
      state.gone.z += state.speed * dt;
      for (const voice of state.voices) {
        const clip = clips.get(voice.name), gait = gaits()!.clips.find(({ name }) => name === voice.name);
        voice.goal = weights.get(voice.name) ?? 0;
        voice.action.time = gait && clip ? (state.phase * clip.seconds + gait.phaseSeconds) % clip.seconds : (now / 1000) % voice.seconds;
      }
      lead = clips.get([...weights].sort((a, b) => b[1] - a[1])[0]![0]);
      at = lead?.travel ? state.phase * lead.seconds : 0;
    } else if (state.clip) {
      lead = clips.get(state.clip)!;
      const before = state.time, rest = lead.loop ? 0 : 0.7;
      state.time += dt;
      if (state.time > lead.seconds + rest) state.time = lead.loop ? state.time % lead.seconds : 0;
      at = Math.min(state.time, lead.seconds);
      for (const voice of state.voices) voice.action.time = voice.name === lead.name ? at : (voice.action.time + dt) % voice.seconds;
      const base = state.over && lead.layer === "part" ? gaits()?.clips[0] : undefined;
      if (lead.travel) { state.gone.x += lead.travel.direction[0] * lead.travel.metresPerSecond * dt; state.gone.z += lead.travel.direction[1] * lead.travel.metresPerSecond * dt; }
      else if (base) state.gone.z += base.metresPerSecond * dt;
      else if (lead.removedPath && lead.removedTravel && state.time >= before) {
        const path = lead.removedPath, step = (time: number) => { const k = Math.min(path.length - 1, time * state.kit!.catalogue.framesPerSecond), a = Math.floor(k); return path[a]! + (path[Math.min(path.length - 1, a + 1)]! - path[a]!) * (k - a); };
        const way = Math.hypot(lead.removedTravel[0], lead.removedTravel[2]) || 1, by = step(at) - step(Math.min(before, lead.seconds));
        state.gone.x += lead.removedTravel[0] / way * by; state.gone.z += lead.removedTravel[2] / way * by;
      }
      if (document.activeElement !== scrub || state.playing) scrub.value = String(at / lead.seconds);
    }
    const fade = 1 - Math.exp(-step / 0.07);
    for (const voice of state.voices) { voice.weight += (voice.goal - voice.weight) * fade; if (Math.abs(voice.goal - voice.weight) < 0.004) voice.weight = voice.goal; voice.action.setEffectiveWeight(voice.weight); }
    state.voices = state.voices.filter((voice) => { if (voice.goal > 0 || voice.weight > 0 || state.speed !== undefined) return true; voice.action.stop(); return false; });
    state.mixer.update(0);
    ground.offset.set(state.gone.x / TILE % 1, -(state.gone.z / TILE % 1));
    playhead(lead, at);
    for (const { mesh, joint, foot } of state.rings) {
      joint.getWorldPosition(place);
      mesh.position.set(place.x, 0.004, place.z);
      (mesh.material as MeshBasicMaterial).opacity = lead && lead.contacts && planted(lead, foot, at) ? 0.95 : 0;
    }
  }
  const height = 0.92, flat = Math.cos(view.rise) * view.far;
  camera.position.set(Math.sin(view.turn) * flat, height + Math.sin(view.rise) * view.far, Math.cos(view.turn) * flat);
  camera.lookAt(0, height, 0);
  renderer.render(scene, camera);
}
const place = new Vector3();

let covers = -1;
function resize() {
  const { clientWidth: w, clientHeight: h } = canvas, ratio = Math.min(2, devicePixelRatio);
  const covered = $("transport").offsetHeight;
  if (canvas.width === Math.round(w * ratio) && canvas.height === Math.round(h * ratio) && covered === covers) return;
  covers = covered;
  renderer.setPixelRatio(ratio);
  renderer.setSize(w, h, false);
  // The controls cover the foot of the stage: the figure stands in what is left above them.
  const free = Math.max(120, h - ($("transport").offsetHeight || 0) * 0.8);
  camera.aspect = w / free;
  // A narrow stage still shows the arms' reach, a flat one the head and the feet between the captions.
  camera.fov = 2 * Math.atan(Math.max(0.235, 0.19 / camera.aspect)) * 180 / Math.PI;
  camera.setViewOffset(w, free, 0, 0, w, h);
  camera.updateProjectionMatrix();
}

// -- the panel --------------------------------------------------------------------------------------------------------

const scrub = $<HTMLInputElement>("scrub"), speed = $<HTMLInputElement>("speed"), search = $<HTMLInputElement>("search");
const button = (label: string, pressed: boolean, click: () => void) => { const made = document.createElement("button"); made.type = "button"; made.textContent = label; made.setAttribute("aria-pressed", String(pressed)); made.addEventListener("click", click); return made; };

let shown = "";
/** The contact bars and events of the clip that leads, drawn once per clip, and the line over them. */
function playhead(clip: CatalogueClip | undefined, at: number) {
  const box = $("contacts");
  if (clip?.name !== shown) {
    shown = clip?.name ?? "";
    box.replaceChildren();
    for (const [foot, spans] of Object.entries(clip?.contacts ?? {})) {
      const label = document.createElement("span"), track = document.createElement("div");
      label.textContent = foot; track.className = "track";
      for (const [from, to] of spans) for (const shift of clip!.loop ? [0, -clip!.seconds] : [0]) {
        const a = Math.max(0, from + shift), b = Math.min(clip!.seconds, to + shift);
        if (b <= a) continue;
        const bar = document.createElement("i");
        bar.style.cssText = `left:${a / clip!.seconds * 100}%;width:${(b - a) / clip!.seconds * 100}%;background:${colourOf(foot)}`;
        track.append(bar);
      }
      box.append(label, track);
    }
    const events = (clip?.events ?? []).filter(({ type }) => type !== "footfall");
    if (events.length) {
      const label = document.createElement("span"), track = document.createElement("div");
      label.textContent = "events"; track.className = "track events";
      for (const { at: when, type } of events) { const mark = document.createElement("b"); mark.style.left = `${when / clip!.seconds * 100}%`; mark.title = `${type} at ${seconds(when)}`; track.append(mark); }
      box.append(label, track);
    }
  }
  if (state.speed !== undefined && clip) scrub.value = String(at / clip.seconds);
}

function drawDetail() {
  const now = $("now"), line = $("clip-line"), clip = state.kit!.clips.get(state.clip);
  now.hidden = $("transport").hidden = false;
  if (state.speed !== undefined) {
    const weights = [...blend(state.speed)].filter(([, w]) => w > 0.005);
    $("clip-name").textContent = `${state.speed.toFixed(1)} m/s`;
    line.textContent = `${(state.speed * 3.6).toFixed(0)} km/h`;
    $("mix").textContent = weights.map(([name, w]) => `${readable(name)} ${Math.round(w * 100)} %`).join(", ");
  } else if (clip) {
    $("clip-name").textContent = clip.name;
    line.textContent = [seconds(clip.seconds), clip.loop ? "loop" : "once", clip.travel ? `${clip.travel.metresPerSecond.toFixed(2)} m/s` : "", clip.layer === "part" ? "upper body" : ""].filter(Boolean).join(" · ");
    $("mix").textContent = "Move the slider to blend standing, walking, jogging and running by speed.";
  }
  $("detail-section").hidden = state.speed !== undefined;
  if (state.speed !== undefined || !clip) return;
  const rows: [string, (string | Node)[]][] = [], link = (name: string) => { const made = document.createElement("a"); made.href = `#clip=${name}`; made.textContent = name; made.addEventListener("click", (event) => { event.preventDefault(); void choose(name); }); return made; };
  const list = (names: string[]) => names.flatMap((name, k) => (k ? [", ", link(name)] : [link(name)]));
  if (clip.travel) rows.push(["Stride", [`${clip.travel.metresPerLoop.toFixed(2)} m a loop`]]);
  if (clip.removedTravel) rows.push(["Goes", [`${Math.hypot(...clip.removedTravel).toFixed(2)} m; the game moves the figure`]]);
  if (clip.after) rows.push(["Follows", list(clip.after)]);
  if (clip.before) rows.push(["Leads to", list(clip.before)]);
  const events = (clip.events ?? []).filter(({ type }) => type !== "footfall");
  if (events.length) rows.push(["Events", [events.map(({ at, type }) => `${type} ${seconds(at)}`).join(", ")]]);
  const seat = clip.anchors?.seatHeightMeters;
  if (typeof seat === "number") rows.push(["Seat", [`${seat} m high`]]);
  const held = (clip.props ?? []).flatMap((prop) => (typeof prop.item === "string" && typeof prop.socket === "string" ? [`${prop.item} on ${prop.socket}`] : []));
  if (held.length) rows.push(["Holds", [held.join(", ")]]);
  rows.push(["Tags", [clip.tags.join(", ")]], ["From", [state.kit!.catalogue.sources[clip.source]?.title.split(",")[0] ?? clip.source]]);
  $("detail").replaceChildren(...rows.flatMap(([term, parts]) => { const dt = document.createElement("dt"), dd = document.createElement("dd"); dt.textContent = term; dd.append(...parts); return [dt, dd]; }));
  $("over-label").hidden = clip.layer !== "part";
  const { entry, catalogue } = state.kit!, file = entry.files[catalogue.families.find(({ family }) => family === clip.family)!.entries[state.figure] ?? ""];
  const a = (href: string, text: string) => { const made = document.createElement("a"); made.href = href; made.textContent = text; return made; };
  $("links").replaceChildren(...(file ? [a(`${REPOSITORY}/releases/download/${entry.release}/${file.file}`, `Download ${clip.family} (${Math.round(file.bytes / 1000)} kB)`), " · "] : []),
    a(`${REPOSITORY}/releases/tag/${entry.release}`, "The whole kit"), " · ", a(`${REPOSITORY}/blob/main/${entry.docs}`, "How to use it"));
}

function drawList() {
  const words = search.value.toLowerCase().split(/\s+/).filter(Boolean), { catalogue } = state.kit!, box = $("clips");
  const fits = (clip: CatalogueClip) => (words.length ? true : clip.family === state.family) && words.every((word) => clip.name.toLowerCase().includes(word) || clip.tags.some((tag) => tag.startsWith(word)) || clip.family.startsWith(word));
  box.replaceChildren();
  let count = 0;
  for (const family of catalogue.families) {
    const clips = catalogue.clips.filter((clip) => clip.family === family.family && fits(clip));
    if (!clips.length) continue;
    count += clips.length;
    const title = document.createElement("h3");
    title.textContent = `${family.label}, ${clips.length}`;
    box.append(title, ...clips.map((clip) => {
      const made = document.createElement("button"), length = document.createElement("span");
      made.type = "button"; made.dataset.clip = clip.name; made.textContent = readable(clip.name);
      length.textContent = clip.travel ? `${clip.travel.metresPerSecond.toFixed(1)} m/s` : seconds(clip.seconds);
      made.append(length);
      if (state.speed === undefined && clip.name === state.clip) made.setAttribute("aria-current", "true");
      made.addEventListener("click", () => void choose(clip.name));
      return made;
    }));
  }
  $("none").hidden = count > 0;
  $("families").replaceChildren(...catalogue.families.map((family) => button(family.label, !words.length && family.family === state.family, () => { state.family = family.family; search.value = ""; drawList(); })));
}

function drawGaits() {
  const set = gaits();
  $("gait-section").hidden = !set;
  if (!set) return;
  const top = set.clips.at(-1)!.metresPerSecond;
  speed.max = String(top);
  // A name that would run into the one before it goes one row down.
  const free = [0, 0];
  $("marks").replaceChildren(...[{ name: "stand", metresPerSecond: 0 }, ...set.clips].flatMap(({ name, metresPerSecond }, k, all) => {
    const share = metresPerSecond / top * 100;
    const row = k && share < free[0]! + (k === all.length - 1 ? 10 : 0) ? 1 : 0;
    free[row] = share + 14;
    const mark = document.createElement("span");
    mark.style.left = `${share}%`; mark.style.top = `${row * 36}px`;
    mark.append(readable(name).replace(/ (Easy|Fwd)|^Walk (?=Brisk)/, "").toLowerCase(), document.createElement("br"), metresPerSecond.toFixed(1));
    return [mark];
  }));
}

function remember() {
  const at = new URLSearchParams();
  if (state.kits.length > 1) at.set("kit", state.kit!.entry.id);
  if (state.speed !== undefined) at.set("speed", state.speed.toFixed(2)); else at.set("clip", state.clip);
  at.set("figure", state.figure);
  history.replaceState(null, "", `#${at}`);
}

async function choose(name: string) {
  const clip = state.kit?.clips.get(name);
  if (!clip) return;
  state.clip = name; state.speed = undefined; state.time = 0; state.family = clip.family;
  drawDetail(); drawList(); remember();
  await perform();
}

function drawFigures() {
  const { entry } = state.kit!;
  $("figures").replaceChildren(...entry.figures.map((figure) => button(figure[0]!.toUpperCase() + figure.slice(1), figure === state.figure, () => { state.figure = figure; drawFigures(); drawDetail(); remember(); void showFigure().catch(fail); })));
}

async function open(entry: AnimationKitEntry, wanted: URLSearchParams) {
  status.hidden = false; status.textContent = "Loading the kit…";
  const catalogue = await (await fetch(entry.base + entry.catalogue)).json() as AnimationCatalogue;
  state.kit = { entry, catalogue, clips: new Map(catalogue.clips.map((clip) => [clip.name, clip])) };
  state.figure = entry.figures.includes(wanted.get("figure") ?? "") ? wanted.get("figure")! : entry.figures[0]!;
  const clip = state.kit.clips.get(wanted.get("clip") ?? "") ?? state.kit.clips.get(gaits()?.clips[0]?.name ?? "") ?? catalogue.clips[0]!;
  state.clip = clip.name; state.family = clip.family; state.time = 0;
  const top = gaits()?.clips.at(-1)?.metresPerSecond, asked = Number(wanted.get("speed") ?? NaN);
  state.speed = top !== undefined && Number.isFinite(asked) ? Math.max(0, Math.min(top, asked)) : undefined;
  $("panel").hidden = false;
  drawGaits(); drawFigures(); drawDetail(); drawList();
  if (state.speed !== undefined) speed.value = String(state.speed);
  $("kits").hidden = state.kits.length < 2;
  $("kits").replaceChildren(...state.kits.map((kit) => { const made = button(kit.label, false, () => void open(kit, new URLSearchParams()).catch(fail)); made.removeAttribute("aria-pressed"); made.setAttribute("role", "tab"); made.setAttribute("aria-selected", String(kit.id === entry.id)); return made; }));
  await showFigure();
  remember();
  document.body.dataset.ready = "true";
}

function fail(error: unknown) {
  status.hidden = false;
  status.textContent = `The kit could not be loaded: ${error instanceof Error ? error.message : String(error)}. Reload the page to try again.`;
}

speed.addEventListener("input", () => { const from = state.speed; state.speed = Number(speed.value); drawDetail(); if (from === undefined) { drawList(); void perform(); } remember(); });
search.addEventListener("input", drawList);
$<HTMLInputElement>("over").addEventListener("change", (event) => { state.over = (event.target as HTMLInputElement).checked; void perform(); });
$<HTMLSelectElement>("rate").addEventListener("change", (event) => { state.rate = Number((event.target as HTMLSelectElement).value); });
const play = $<HTMLButtonElement>("play"), setPlaying = (on: boolean) => { state.playing = on; play.textContent = on ? "Pause" : "Play"; play.setAttribute("aria-pressed", String(on)); };
play.addEventListener("click", () => setPlaying(!state.playing));
scrub.addEventListener("input", () => {
  setPlaying(false);
  if (state.speed !== undefined) state.phase = Number(scrub.value) % 1;
  else state.time = Number(scrub.value) * state.kit!.clips.get(state.clip)!.seconds;
});

const orbit = (dx: number, dy: number) => { view.turn -= dx; view.rise = Math.max(-0.05, Math.min(1.35, view.rise + dy)); };
const zoom = (by: number) => { view.far = Math.max(1.6, Math.min(12, view.far * by)); };
let held: { x: number; y: number } | undefined;
canvas.addEventListener("pointerdown", (event) => { held = { x: event.clientX, y: event.clientY }; canvas.setPointerCapture(event.pointerId); });
canvas.addEventListener("pointermove", (event) => { if (!held) return; orbit((event.clientX - held.x) * 0.009, event.pointerType === "touch" ? 0 : (event.clientY - held.y) * 0.006); held = { x: event.clientX, y: event.clientY }; });
for (const end of ["pointerup", "pointercancel"]) canvas.addEventListener(end, () => { held = undefined; });
canvas.addEventListener("wheel", (event) => { event.preventDefault(); zoom(Math.exp(event.deltaY * 0.001)); }, { passive: false });
canvas.addEventListener("keydown", (event) => {
  const move = { ArrowLeft: () => orbit(0.12, 0), ArrowRight: () => orbit(-0.12, 0), ArrowUp: () => orbit(0, 0.08), ArrowDown: () => orbit(0, -0.08), "+": () => zoom(0.9), "=": () => zoom(0.9), "-": () => zoom(1.1), " ": () => setPlaying(!state.playing) }[event.key];
  if (move) { event.preventDefault(); move(); }
});

try {
  state.kits = await (await fetch("kits.json")).json() as AnimationKitEntry[];
  const wanted = new URLSearchParams(location.hash.slice(1)), kit = state.kits.find(({ id }) => id === wanted.get("kit")) ?? state.kits[0];
  requestAnimationFrame(frame);
  if (kit) await open(kit, wanted); else status.textContent = "This build of the site has no animation kit. The published site shows it.";
} catch (error) { fail(error); }
