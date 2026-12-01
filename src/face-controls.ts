import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolveAssetObject, storeAssetObject } from "./asset-store.js";
import { readBlenderRecipeSource } from "./blender-recipe-source.js";
import { blenderScriptSpec, type BlenderSpecInput } from "./blender-script-spec.js";
import { canonicalJson } from "./canonical.js";
import { generateAsset } from "./core.js";
import { transferMorphTargets } from "./face-variants.js";
import { withoutTextures } from "./gltf-without-textures.js";
import { sha256Bytes } from "./hash.js";
import type { AssetRef } from "./operations.js";

/**
 * Continuous facial controls of the generic bodies (#854 male, #855 female): one shared vocabulary of normalized 0..1
 * sliders, neutral 0.5, each with a `lower` and an `upper` morph target authored by adapters/blender/face_controls.py
 * on the head, eyes and eyebrows. Below neutral a consumer weights only the lower target `(0.5 - value) * 2`, above it
 * only the upper target `(value - 0.5) * 2`, the contract of the physique controls (#588). Controls combine freely
 * with each other, the #348 face options, the jaw width (`face.broad`/`face.narrow`) and the #380/#588 age, build and
 * jaw projection keys. No control moves the cranium, the ears or the neck seam, so hair, headwear and garments fit.
 * The order is the order of the targets on every face mesh; ids and target names are stable.
 */
export const FACE_CONTROLS = Object.freeze([
  { id: "faceWidth", group: "face", label: "Face width", lower: "face.width.narrow", upper: "face.width.wide" },
  { id: "faceLength", group: "face", label: "Face length", lower: "face.length.short", upper: "face.length.long" },
  { id: "cheekbones", group: "face", label: "Cheekbones", lower: "cheekbones.flat", upper: "cheekbones.high" },
  { id: "cheekFullness", group: "face", label: "Cheeks", lower: "cheeks.hollow", upper: "cheeks.full" },
  { id: "jawAngle", group: "jaw", label: "Jaw angle", lower: "jaw.soft", upper: "jaw.angular" },
  { id: "chinHeight", group: "jaw", label: "Chin height", lower: "chin.short", upper: "chin.long" },
  { id: "chinWidth", group: "jaw", label: "Chin width", lower: "chin.narrow", upper: "chin.wide" },
  { id: "chinProjection", group: "jaw", label: "Chin projection", lower: "chin.recessed", upper: "chin.forward" },
  { id: "browHeight", group: "brows", label: "Brow height", lower: "brows.low", upper: "brows.high" },
  { id: "browRidge", group: "brows", label: "Brow ridge", lower: "browRidge.flat", upper: "browRidge.heavy" },
  { id: "browTilt", group: "brows", label: "Brow angle", lower: "brows.tilt.down", upper: "brows.tilt.up" },
  { id: "browThickness", group: "brows", label: "Brow thickness", lower: "brows.thin", upper: "brows.thick" },
  { id: "eyeSize", group: "eyes", label: "Eye size", lower: "eyes.size.small", upper: "eyes.size.large" },
  { id: "eyeSpacing", group: "eyes", label: "Eye spacing", lower: "eyes.spacing.close", upper: "eyes.spacing.wide" },
  { id: "eyeTilt", group: "eyes", label: "Eye angle", lower: "eyes.tilt.down", upper: "eyes.tilt.up" },
  { id: "eyeDepth", group: "eyes", label: "Eye depth", lower: "eyes.depth.deep", upper: "eyes.depth.shallow" },
  { id: "eyeLids", group: "eyes", label: "Eyelids", lower: "eyes.lids.heavy", upper: "eyes.lids.open" },
  { id: "noseBridge", group: "nose", label: "Nose bridge", lower: "nose.bridge.low", upper: "nose.bridge.high" },
  { id: "noseWidth", group: "nose", label: "Nose width", lower: "nose.width.narrow", upper: "nose.width.wide" },
  { id: "noseLength", group: "nose", label: "Nose length", lower: "nose.length.short", upper: "nose.length.long" },
  { id: "noseTip", group: "nose", label: "Nose tip", lower: "nose.tip.down", upper: "nose.tip.up" },
  { id: "mouthWidth", group: "mouth", label: "Mouth width", lower: "mouth.width.narrow", upper: "mouth.width.wide" },
  { id: "upperLip", group: "mouth", label: "Upper lip", lower: "lips.upper.thin", upper: "lips.upper.full" },
  { id: "lowerLip", group: "mouth", label: "Lower lip", lower: "lips.lower.thin", upper: "lips.lower.full" },
  { id: "mouthCorners", group: "mouth", label: "Mouth corners", lower: "mouth.corners.down", upper: "mouth.corners.up" },
] as const);
export type FaceControlId = typeof FACE_CONTROLS[number]["id"];
/** The control morph target names, in the order the recipe adds them (each control's lower, then its upper). */
export const FACE_CONTROL_TARGETS: readonly string[] = Object.freeze(FACE_CONTROLS.flatMap((control) => [control.lower, control.upper]));
/**
 * The controls the descriptor also lists from the earlier keys, so one face panel offers all of them: jaw width is the
 * #348 face options' `face.narrow`/`face.broad` (the jaw keys), jaw projection the #588 physique control.
 */
export const FACE_CONTROLS_ELSEWHERE = Object.freeze([
  { id: "jawWidth", group: "jaw", label: "Jaw width", lower: "face.narrow", upper: "face.broad", source: "face.features" },
  { id: "jawProjection", group: "jaw", label: "Jaw projection", lower: "jaw.receding", upper: "jaw.projected", source: "physique.controls" },
] as const);

/**
 * Whole-face presets as control values (0..1, absent = neutral 0.5) over a #348 option set, so a character creator can
 * offer named starting faces. The `legacy` presets reproduce the #348 options exactly (their controls are all neutral),
 * so a save that names only feature options keeps its face.
 */
export const FACE_PRESETS = Object.freeze([
  { id: "face.preset.base", label: "Base", features: {}, controls: {} },
  { id: "face.preset.stern", label: "Stern", features: { face: "face.broad" },
    controls: { browRidge: .85, browTilt: .25, browHeight: .3, eyeLids: .3, jawAngle: .85, chinProjection: .7, mouthCorners: .35, lowerLip: .4 } },
  { id: "face.preset.gentle", label: "Gentle", features: {},
    controls: { cheekFullness: .7, jawAngle: .25, browTilt: .6, eyeSize: .65, eyeLids: .6, noseTip: .6, upperLip: .65, lowerLip: .65, mouthCorners: .65 } },
  { id: "face.preset.gaunt", label: "Gaunt", features: { face: "face.narrow" },
    controls: { faceWidth: .25, faceLength: .75, cheekbones: .85, cheekFullness: .1, eyeDepth: .2, noseBridge: .75, noseLength: .7, upperLip: .3, lowerLip: .35 } },
  { id: "face.preset.round", label: "Round", features: {},
    controls: { faceWidth: .8, faceLength: .25, cheekFullness: .9, jawAngle: .2, chinHeight: .35, chinWidth: .7, noseLength: .35, noseTip: .7, eyeSize: .6 } },
  { id: "face.preset.angular", label: "Angular", features: { face: "face.broad", nose: "nose.long" },
    controls: { cheekbones: .9, jawAngle: 1, chinWidth: .75, chinProjection: .75, browRidge: .7, noseBridge: .8, eyeTilt: .65, mouthWidth: .6 } },
  { id: "face.preset.youthful", label: "Youthful", features: { eyes: "eyes.large" },
    controls: { faceLength: .35, cheekFullness: .65, browRidge: .25, eyeSize: .7, noseLength: .3, noseTip: .7, noseBridge: .35, chinHeight: .4, upperLip: .6 } },
  { id: "face.preset.weathered", label: "Weathered", features: { mouth: "mouth.thin" },
    controls: { cheekbones: .75, cheekFullness: .25, browRidge: .8, browHeight: .35, eyeLids: .15, eyeDepth: .3, noseWidth: .7, noseBridge: .7, mouthCorners: .2 } },
] as const);

/**
 * Runs one face recipe in Blender: `inputs` maps a declared input to GLB bytes (`<name>.glb`) or to another packaged
 * recipe source it loads with `inputs.load_source`.
 */
async function runFaceRecipe(root: string, { script, label, inputs, parameters, output }: {
  script: string; label: string; inputs: Record<string, Uint8Array | string>; parameters: unknown; output: string;
}) {
  const source = await readBlenderRecipeSource(script);
  const workspace = path.join(root, "face-recipes", label);
  await mkdir(workspace, { recursive: true });
  await writeFile(path.join(workspace, script), source.bytes);
  const declared: { script: BlenderSpecInput } & Record<string, BlenderSpecInput> = { script: { path: script, sha256: source.sha256 } };
  for (const [name, value] of Object.entries(inputs)) {
    const bytes = typeof value === "string" ? (await readBlenderRecipeSource(value)).bytes : value;
    const file = typeof value === "string" ? value : `${name}.glb`;
    await writeFile(path.join(workspace, file), bytes);
    declared[name] = { path: file, sha256: sha256Bytes(bytes) };
  }
  const spec = blenderScriptSpec({ assetId: label, inputs: declared, blenderVersion: source.blenderVersion, arguments: parameters, output });
  const specPath = path.join(workspace, "asset.json");
  await writeFile(specPath, `${canonicalJson(spec)}\n`);
  const generated = await generateAsset(specPath);
  return {
    bytes: new Uint8Array(await readFile(path.join(workspace, output))),
    observations: (generated.receipt.observations as Record<string, any>).script as Record<string, any>,
  };
}

/**
 * The female body's whole-face presets (#855): her own starting faces over the same controls and #348 options, tuned
 * on her head; the man's are `FACE_PRESETS`.
 */
export const FEMALE_FACE_PRESETS = Object.freeze([
  { id: "face.preset.base", label: "Base", features: {}, controls: {} },
  { id: "face.preset.soft", label: "Soft", features: {},
    controls: { cheekFullness: .65, jawAngle: .3, chinWidth: .4, eyeSize: .62, eyeLids: .6, noseWidth: .4, noseTip: .62, upperLip: .65, lowerLip: .7, mouthCorners: .6 } },
  { id: "face.preset.elegant", label: "Elegant", features: {},
    controls: { faceLength: .62, cheekbones: .8, cheekFullness: .35, jawAngle: .4, chinHeight: .58, noseBridge: .62, noseWidth: .35, eyeTilt: .65, browTilt: .62, browThickness: .35, lowerLip: .62 } },
  { id: "face.preset.fierce", label: "Fierce", features: { face: "face.narrow" },
    controls: { browTilt: .25, browHeight: .35, browRidge: .65, eyeTilt: .7, eyeLids: .35, cheekbones: .85, jawAngle: .6, mouthCorners: .35, noseBridge: .65 } },
  { id: "face.preset.round", label: "Round", features: {},
    controls: { faceWidth: .75, faceLength: .3, cheekFullness: .85, chinHeight: .4, noseLength: .35, noseTip: .65, eyeSize: .62 } },
  { id: "face.preset.regal", label: "Regal", features: { nose: "nose.long" },
    controls: { faceLength: .6, cheekbones: .7, noseBridge: .7, eyeLids: .4, browHeight: .6, chinProjection: .62, mouthWidth: .45, upperLip: .55 } },
  { id: "face.preset.youthful", label: "Youthful", features: { eyes: "eyes.large" },
    controls: { faceLength: .35, cheekFullness: .65, eyeSize: .7, noseLength: .3, noseTip: .7, browRidge: .2, upperLip: .62, lowerLip: .62 } },
  { id: "face.preset.weathered", label: "Weathered", features: { mouth: "mouth.thin" },
    controls: { cheekbones: .72, cheekFullness: .3, eyeLids: .2, eyeDepth: .35, browHeight: .4, mouthCorners: .25, noseBridge: .62 } },
] as const);

/** Runs face_controls.py on the head part (geometry only, #516) and returns the authored GLB to transfer from. */
export async function authorFaceControls(root: string, head: AssetRef, label: string, figure: "male" | "female" = "male") {
  const { bytes, observations } = await runFaceRecipe(root, { script: "face_controls.py", label: `face-controls.${label}`, output: "controls.glb",
    // The man's run declares no figure, so its spec (and cached output) stays the #854 one.
    parameters: figure === "female" ? { schemaVersion: 1, figure } : { schemaVersion: 1 },
    inputs: { source: await withoutTextures(new Uint8Array(await resolveAssetObject(root, head))), face: "face_variants.py" } });
  return { authored: bytes, observations };
}

/** The complexion entry: iris colours and overlay marks, one small quad per material (adapters/blender/face_complexion.py). */
export const FACE_COMPLEXION_ENTRY = "skin.complexion";
export const FACE_COMPLEXION_SIZE = 1024;
export const FACE_IRISES = Object.freeze([
  { id: "iris.brown", label: "Brown" }, { id: "iris.dark", label: "Dark brown" }, { id: "iris.hazel", label: "Hazel" },
  { id: "iris.amber", label: "Amber" }, { id: "iris.green", label: "Green" }, { id: "iris.blue", label: "Blue" }, { id: "iris.grey", label: "Grey" },
] as const);
export const FACE_OVERLAYS = Object.freeze([
  { id: "overlay.freckles", group: "freckles", label: "Freckles" },
  { id: "overlay.wrinkles", group: "age", label: "Wrinkles" },
  { id: "overlay.scar.cheek", group: "scar", label: "Cheek scar" },
  { id: "overlay.scar.brow", group: "scar", label: "Brow scar" },
  { id: "overlay.scar.lip", group: "scar", label: "Lip scar" },
  { id: "overlay.scar.nose", group: "scar", label: "Nose scar" },
] as const);
/** The linear value of sRGB 128 grey: an overlay texel's linear colour over it is its multiply factor. */
export const FACE_OVERLAY_NEUTRAL = 0.21404;

/** Paints the iris colours and the overlays on the head part (with its textures) in Blender. */
export async function buildFaceComplexion(root: string, head: AssetRef, label: string) {
  const { bytes, observations } = await runFaceRecipe(root, { script: "face_complexion.py", label: `face-complexion.${label}`, output: "complexion.glb",
    parameters: { schemaVersion: 1, size: FACE_COMPLEXION_SIZE },
    inputs: { source: new Uint8Array(await resolveAssetObject(root, head)), face: "face_variants.py", skins: "skin_overlays.py" } });
  const expected = [...FACE_IRISES, ...FACE_OVERLAYS].map(({ id }) => id).sort();
  if (JSON.stringify(observations.materials) !== JSON.stringify(expected)) throw new Error(`face complexion made ${JSON.stringify(observations.materials)}, not ${JSON.stringify(expected)}`);
  const glb = (await storeAssetObject(root, { bytes: Buffer.from(bytes), kind: "mesh", mediaType: "model/gltf-binary" })).asset;
  return { glb, observations };
}

/**
 * The `complexion` section of the `humanoid-appearance-v1` descriptor: continuous skin tone over the tone stops, iris
 * colours and overlay marks from the `skin.complexion` entry. `eyeMaterial` and `headMaterial` are the figure's own.
 */
export function faceComplexionAppearance({ eyeMaterial, headMaterial, skinTones }: {
  eyeMaterial: string; headMaterial: string; skinTones?: { skin: string; materials: readonly string[]; tones: readonly { id: string; label: string; baseColorFactor: readonly number[] }[] };
}) {
  return {
    entry: FACE_COMPLEXION_ENTRY,
    ...(skinTones ? { skinTone: {
      skin: skinTones.skin, materials: [...skinTones.materials], stops: skinTones.tones.map(({ id }) => id),
      min: 0, max: 1, default: round4(skinTones.tones.findIndex(({ id }) => id === "tone.light") / (skinTones.tones.length - 1)),
      apply: "value v picks the base-colour factor between the stops (skinTones.tones) at v * (stops - 1), linearly between neighbours",
    } } : {}),
    irises: {
      material: eyeMaterial, default: FACE_IRISES[0].id,
      apply: "put the option material's base-colour texture on the eye material; iris.brown is the eye's own texture",
      options: FACE_IRISES.map(({ id, label }) => ({ id, label, material: id })),
    },
    overlays: {
      material: headMaterial, neutral: FACE_OVERLAY_NEUTRAL, min: 0, max: 1, default: 0,
      apply: "in the head's UV layout, multiply the head base colour (any skin, tone or painted age skin) by mix(1, overlay / neutral, weight), overlay the option material's sampled linear base colour; overlays multiply together",
      options: FACE_OVERLAYS.map(({ id, group, label }) => ({ id, group, label, material: id })),
    },
  };
}

const round4 = (value: number) => Math.round(value * 1e4) / 1e4;

/** `part` (the head part, e.g. with its face options or another skin) with the control targets after its own. */
export async function applyFaceControls(root: string, part: AssetRef, authored: Uint8Array) {
  const { glb, transfer } = await transferMorphTargets(new Uint8Array(await resolveAssetObject(root, part)), authored, FACE_CONTROL_TARGETS, { label: "the head part" });
  for (const [node, entry] of Object.entries(transfer)) {
    const missing = FACE_CONTROL_TARGETS.filter((name) => !(name in entry.movedVertices));
    if (missing.length) throw new Error(`${node} took no ${missing.join(", ")}`);
  }
  const asset = (await storeAssetObject(root, { bytes: glb, kind: "scene", mediaType: "model/gltf-binary",
    metadata: { operation: "face-controls-v1", source: part.sha256, authored: sha256Bytes(authored) } })).asset;
  return { glb: asset, transfer };
}

/** The `face.controls`, `face.controlOrder` and `face.presets` fields of the `humanoid-appearance-v1` descriptor. */
export function faceControlsAppearance(figure: "male" | "female" = "male") {
  const entry = ({ group, label, lower, upper }: { group: string; label: string; lower: string; upper: string }, source?: string) =>
    ({ group, label, min: 0, max: 1, default: 0.5, lower, upper, ...(source ? { source } : {}) });
  return {
    controls: Object.fromEntries([
      ...FACE_CONTROLS.map((control) => [control.id, entry(control)]),
      ...FACE_CONTROLS_ELSEWHERE.map((control) => [control.id, entry(control, control.source)]),
    ]),
    controlOrder: [...FACE_CONTROLS.map((control) => control.id), ...FACE_CONTROLS_ELSEWHERE.map((control) => control.id)],
    presets: (figure === "female" ? FEMALE_FACE_PRESETS : FACE_PRESETS)
      .map(({ id, label, features, controls }) => ({ id, label, features: { ...features }, controls: { ...controls } })),
  };
}

/**
 * The woman's `ages` section (#855): the age morph targets her head and eyebrows already carry (#380/#588), each age
 * with the `overlay.wrinkles` weight it pairs with instead of a painted head skin, so ages need no texture per skin.
 */
export const FEMALE_AGE_OVERLAYS: Readonly<Record<string, Record<string, number>>> = Object.freeze({
  "age.base": {}, "age.young": {}, "age.middle": { "overlay.wrinkles": .45 }, "age.old": { "overlay.wrinkles": 1 }, "age.weathered": { "overlay.wrinkles": .85 },
});
export function overlayAgesAppearance({ ages, variants, head, eyebrows }: {
  ages: readonly { id: string; label: string; morphs: Readonly<Record<string, number>> }[]; variants: readonly string[]; head: string; eyebrows: string;
}) {
  return {
    default: "age.base", nodes: [head, eyebrows], followers: [], variants: [...variants],
    options: ages.map(({ id, label, morphs }) => ({ id, label, morphs: { ...morphs }, overlays: { ...FEMALE_AGE_OVERLAYS[id] } })),
  };
}
