// Build the current Ranger character bundle end to end from its canonical catalog members
// (docs/humanoid-ranger.md):
//   bun scripts/build-ranger-character.ts --processor-checkout <3d-lab checkout> --out <directory> [--figure male|female]
// The 3d-lab checkout must be source-clean at the commit stability/processors.json pins for
// `three-d-animation-retarget`, with its cargo dependencies fetched (the processor runs --offline).
// <directory> becomes the object-store root; the bundle is exported to <directory>/bundle and packed
// to <directory>/humanoid.ranger.male.tar (+ .sha256) with scripts/pack-asset-bundle.ts. There is one
// current recipe and no numbered bundle versions (Atlas Decision 7.1.5); the result replaces the assets of
// the rolling `humanoid-ranger-male` release.
import path from "node:path";
import { availableParallelism } from "node:os";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pLimit from "p-limit";
import { NodeIO, PropertyType, type Animation, type Document, type Node } from "@gltf-transform/core";
import { cloneDocument, dedup, prune } from "@gltf-transform/functions";
import { BODY_REGIONS, bodyRegionNode } from "../src/humanoid-body-regions.js";
import { bodyRegionsAsset, rangerSourceImporter, withoutMeshes } from "./ranger-sources.ts";
import { HUMANOID_BODY_MALE_STATURE, RANGER_FEMALE_PROPORTIONS, RANGER_MALE_STATURE, reproportionSockets, restStature } from "../src/humanoid-proportions.js";
import { GLTF_RESOURCES_BUNDLE_PROFILE, exportAssetBundle } from "../src/asset-bundle.js";
import { ASSET_BUNDLE_REF_FILE, readAssetBundleTar } from "../src/asset-bundle-pack.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { canonicalJson } from "../src/canonical.js";
import { validateHumanoidSocketDescriptor } from "../src/humanoid-sockets.js";
import { combatCheckEntry } from "../src/combat-clip-checks.js";
import { measureFeet } from "../src/foot-contacts.js";
import { HUMANOID_LEGS } from "../src/humanoid-retarget.js";
import { denseClip, rigOf } from "../src/skeletal-clip.js";
import { assertLoopCloses, changeAnimationDocument, steadyClip } from "../src/steady-clip.js";
import { generateAsset } from "../src/index.js";
import { generationCacheStatistics } from "../src/core.js";
import { useSharedGenerationCache } from "./generation-cache.ts";
import {
  cachedCompose, cachedEmbed, cachedExtract, cachedImageDecode, cachedImageEncodePng, cachedImport, cachedRetarget, cachedSubset, cachedTextureResize,
  operationCacheStatistics,
} from "./cached-operations.ts";
import { clipFamilyEntryKey, clipFamilyProblems, keepClips, stripToClips, textureEncoding } from "./pack-downloads.ts";
import {
  RANGER_ARCHERY, RANGER_HEADWEAR, RANGER_ITEM_ATTACHMENT, RANGER_ITEM_LOD_REFERENCE_FOV_Y, RANGER_ITEM_LOD_SELECTION, RANGER_THROWABLES, RANGER_WEAPONS,
  buildHeadwear, rangerHeadwearAppearance, rangerItemDescriptor, rangerItemLods,
} from "./humanoid-equipment.ts";
export {
  RANGER_ARCHERY, RANGER_HEADWEAR, RANGER_ITEM_ATTACHMENT, RANGER_ITEM_LOD_REFERENCE_FOV_Y, RANGER_ITEM_LOD_SELECTION, RANGER_THROWABLES, RANGER_WEAPONS,
  buildHeadwear, rangerHeadwearAppearance, rangerItemDescriptor, rangerItemLods,
};
import { withoutTextures } from "../src/gltf-without-textures.js";
import { ktx2Asset, withKtx2Cache } from "../src/kit-bundle.js";
import { mergeSkinnedParts, variantKeep } from "../src/skinned-part-merge.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { runBlenderRecipe } from "../src/blender-recipe-run.js";
import { RANGER_ARC_CLIPS, RANGER_CLIP_FAMILIES, RANGER_SWORD_CLIPS, offHandHold, rangerLimitOptions, type ClipFamily, type ClipFamilyContext, type RangerSocket } from "../src/ranger-clips.js";
import { encodeRgba8Image, parseRgba8Image, RGBA8_IMAGE_MEDIA_TYPE, type Rgba8Image } from "../src/image-rgba8.js";
import { sha256Bytes } from "../src/hash.js";
import { holdHumanoidOffHand } from "../src/off-hand.js";
import { HUMANOID_JOINT_LIMITS, formatViolation, jointLimitViolations, limitAnimationDocument, readJointLimits } from "../src/humanoid-joint-limits.js";
import { ARMOR_CLASS_HOODS, ARMOR_CLASS_MATERIAL, ARMOR_FACTION, ARMOR_FACTION_KITS, ARMOR_GREY_SKIN_KITS, ARMOR_KIT_LABELS, ARMOR_FEMALE_OUTFIT_KITS, ARMOR_OUTFIT_KITS, createArmorAssetSpec, readArmorRecipeSource, type ArmorKit, type ArmorOutfitKit, type ArmorOutput } from "../src/armor-recipes.js";
import { FACE_MORPH_NODES, addFaceVariants, applyFaceVariants, faceAppearance } from "../src/face-variants.js";
import { FACE_COMPLEXION_ENTRY, applyFaceControls, authorFaceControls, buildFaceComplexion, faceComplexionAppearance, faceControlsAppearance, overlayAgesAppearance } from "../src/face-controls.js";
import { RANGER_OUTFIT_CHAINS, applySecondaryChains, type SecondaryChain } from "../src/humanoid-secondary.js";
import { VARIETY_BEARDS, VARIETY_HAIRSTYLES, VARIETY_HEAD_SKIN_ENTRY, VARIETY_SKIN_MATERIALS, VARIETY_AGES, VARIETY_SKIN_TONES, applyVarietyKeys, authorVarietyKeys, buildHeadSkins, varietyAppearance, physiqueAppearance } from "../src/male-variety.js";
import type { AssetOperationResult, AssetRef } from "../src/operations.js";
import {
  RANGER_APPEARANCE, RANGER_FEMALE_SOCKETS_DESCRIPTOR, RANGER_FIGURES, RANGER_HAIR_TINTS, RANGER_HEAD_RECIPE, RANGER_HIPS, RANGER_MEMBERS,
  RANGER_PEASANT_OUTFITS, RANGER_SOCKETS_DESCRIPTOR, RANGER_TEXTURE_POLICY, UBC, UBC_HAIR_DIR, mergeStaticGltfJson, type RangerFigure,
} from "../src/ranger-figure.js";
export {
  RANGER_APPEARANCE, RANGER_FEMALE_SOCKETS_DESCRIPTOR, RANGER_FIGURES, RANGER_HAIR_TINTS, RANGER_HEAD_RECIPE, RANGER_HIPS, RANGER_MEMBERS,
  RANGER_PEASANT_OUTFITS, RANGER_SOCKETS_DESCRIPTOR, RANGER_TEXTURE_POLICY, mergeStaticGltfJson, type RangerFigure,
};

type Json = Record<string, any>;
const REPOSITORY_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const ALLOWED = ["NODE_SKINNED_MESH_NON_ROOT", "MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"];
const POLICY = { allowedValidatorWarnings: ALLOWED };

export const RANGER_BUNDLE_KEY = "humanoid.ranger.male";
export const RANGER_BUNDLE_VARIANT = "default";
export const RANGER_PROCESSOR_ID = "three-d-animation-retarget";
export const RANGER_PROCESSOR_MANIFEST = "examples/asset-tooling-animation-adapter/Cargo.toml";

/**
 * How many independent build steps run at once (#427): `ASSET_TOOLING_JOBS`, otherwise one less than the available
 * parallelism. A Blender `--background` run is mostly single-threaded.
 */
export function rangerJobs(env: NodeJS.ProcessEnv = process.env) {
  if (env.ASSET_TOOLING_JOBS === undefined) return Math.max(1, availableParallelism() - 1);
  const jobs = Number(env.ASSET_TOOLING_JOBS);
  if (!Number.isInteger(jobs) || jobs < 1) throw new Error("ASSET_TOOLING_JOBS must be a positive integer");
  return jobs;
}

/**
 * Resident appearance presets (#376, for mmorpg#418): one complete look per named Greyhaven resident, as ids of the
 * descriptor's own options. `hair` is omitted under headwear that hides it; `hiddenArmor` lists outfit plates left off
 * (the Marshal shows his face); `faction` overrides the outfit's faction colour (linear RGB).
 */
export const RANGER_GREYHAVEN_FACTION = [0.05, 0.08, 0.15] as const;
export type RangerAppearancePreset = {
  id: string; label: string; outfit: string; skin: "skin.dark" | "skin.light" | "skin.grey"; hair?: string; tint: string; headwear?: string;
  facialHair: string[]; face: Record<"face" | "eyes" | "nose" | "mouth", string>; hiddenArmor?: string[]; faction?: readonly number[];
};
export const RANGER_RESIDENT_PRESETS: readonly RangerAppearancePreset[] = [
  { id: "resident.marshal", label: "Marshal", outfit: "outfit.knight", skin: "skin.light", hair: "hair.simple-parted", tint: "tint.grey",
    facialHair: ["beard.full", "beard.moustache"], face: { face: "face.broad", eyes: "eyes.narrow", nose: "nose.long", mouth: "mouth.thin" },
    hiddenArmor: ["knight.bascinet"], faction: RANGER_GREYHAVEN_FACTION },
  { id: "resident.guard", label: "Gate guard", outfit: "outfit.soldier", skin: "skin.dark", hair: "hair.buzzed", tint: "tint.black",
    facialHair: ["beard.short"], face: { face: "face.broad", eyes: "eyes.base", nose: "nose.broad", mouth: "mouth.base" }, faction: RANGER_GREYHAVEN_FACTION },
  { id: "resident.innkeeper", label: "Innkeeper", outfit: "outfit.innkeeper", skin: "skin.light", hair: "hair.buzzed", tint: "tint.brown",
    facialHair: ["beard.moustache"], face: { face: "face.broad", eyes: "eyes.large", nose: "nose.broad", mouth: "mouth.full" } },
  { id: "resident.farmer", label: "Farmer", outfit: "outfit.farmer", skin: "skin.dark", tint: "tint.blond", headwear: "equipment.hat.straw",
    facialHair: ["beard.short"], face: { face: "face.narrow", eyes: "eyes.base", nose: "nose.long", mouth: "mouth.base" } },
  { id: "resident.healer", label: "Healer", outfit: "outfit.monk", skin: "skin.light", hair: "hair.buzzed", tint: "tint.grey",
    facialHair: ["beard.full"], face: { face: "face.narrow", eyes: "eyes.narrow", nose: "nose.long", mouth: "mouth.thin" } },
];
/**
 * Female resident presets (#378): Tanner Hilda Brook in the tanner outfit (Female_Peasant with a long work skirt and a
 * leather apron), her hair in buns.
 */
export const RANGER_FEMALE_RESIDENT_PRESETS: readonly RangerAppearancePreset[] = [
  { id: "resident.tanner", label: "Tanner", outfit: "outfit.tanner", skin: "skin.light", hair: "hair.buns", tint: "tint.brown",
    facialHair: [], face: { face: "face.broad", eyes: "eyes.base", nose: "nose.broad", mouth: "mouth.base" } },
];
/**
 * Class starter looks (#379): one complete look per mmorpg class in its class outfit. Hooded classes show no hair; the
 * Necromancer has its pale grey skin.
 */
export const RANGER_CLASS_PRESETS: readonly RangerAppearancePreset[] = [
  { id: "class.warden", label: "Warden", outfit: "outfit.class.warden", skin: "skin.light", hair: "hair.simple-parted", tint: "tint.brown",
    facialHair: ["beard.short"], face: { face: "face.broad", eyes: "eyes.base", nose: "nose.broad", mouth: "mouth.base" } },
  { id: "class.ranger", label: "Ranger", outfit: "outfit.class.ranger", skin: "skin.dark", tint: "tint.brown",
    facialHair: ["beard.short"], face: { face: "face.narrow", eyes: "eyes.base", nose: "nose.long", mouth: "mouth.base" } },
  { id: "class.arcanist", label: "Arcanist", outfit: "outfit.class.arcanist", skin: "skin.light", hair: "hair.long", tint: "tint.brown",
    facialHair: ["beard.short", "beard.moustache"], face: { face: "face.narrow", eyes: "eyes.narrow", nose: "nose.long", mouth: "mouth.thin" } },
  { id: "class.necromancer", label: "Necromancer", outfit: "outfit.class.necromancer", skin: "skin.grey", tint: "tint.black",
    facialHair: [], face: { face: "face.narrow", eyes: "eyes.large", nose: "nose.long", mouth: "mouth.thin" } },
  { id: "class.rogue", label: "Rogue", outfit: "outfit.class.rogue", skin: "skin.dark", tint: "tint.black",
    facialHair: [], face: { face: "face.base", eyes: "eyes.narrow", nose: "nose.base", mouth: "mouth.base" } },
  { id: "class.cleric", label: "Cleric", outfit: "outfit.class.cleric", skin: "skin.light", hair: "hair.simple-parted", tint: "tint.brown",
    facialHair: [], face: { face: "face.broad", eyes: "eyes.base", nose: "nose.base", mouth: "mouth.full" } },
  { id: "class.druid", label: "Druid", outfit: "outfit.class.druid", skin: "skin.dark", hair: "hair.long", tint: "tint.brown",
    facialHair: ["beard.full", "beard.moustache"], face: { face: "face.broad", eyes: "eyes.base", nose: "nose.broad", mouth: "mouth.base" } },
  // #775: short hair, so the goggles' strap shows.
  { id: "class.tinker", label: "Tinker", outfit: "outfit.class.tinker", skin: "skin.light", hair: "hair.buzzed", tint: "tint.brown",
    facialHair: ["beard.moustache"], face: { face: "face.base", eyes: "eyes.large", nose: "nose.base", mouth: "mouth.base" } },
];
/** Female class looks (#775): the Tinker, the one class outfit fitted to the female figure. */
export const RANGER_FEMALE_CLASS_PRESETS: readonly RangerAppearancePreset[] = [
  { id: "class.tinker", label: "Tinker", outfit: "outfit.class.tinker", skin: "skin.light", hair: "hair.buns", tint: "tint.brown",
    facialHair: [], face: { face: "face.narrow", eyes: "eyes.large", nose: "nose.base", mouth: "mouth.base" } },
];

/** The appearance presets each figure ships. */
export function rangerPresets(figure: RangerFigure): readonly RangerAppearancePreset[] {
  return figure === "male" ? [...RANGER_RESIDENT_PRESETS, ...RANGER_CLASS_PRESETS] : [...RANGER_FEMALE_RESIDENT_PRESETS, ...RANGER_FEMALE_CLASS_PRESETS];
}

const hairKey = (style: string) => `hair.${style.replace(/^Hair_/, "").replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase()}`;
/**
 * The hair kit's hairstyle and beard ids (scripts/build-hair-kit.ts): the pack styles and the hand-modelled ones, keyed
 * like the Ranger's own options were, so presets name them unchanged (#517).
 */
export const RANGER_HAIR_KIT_OPTIONS = {
  hair: [...RANGER_APPEARANCE.male.hair.map((style) => hairKey(style)), ...VARIETY_HAIRSTYLES],
  beards: Object.keys(VARIETY_BEARDS),
} as const;

/**
 * Fail the build if a preset names an option the descriptor does not offer. A descriptor whose figure wears the hair
 * kit (`hairKit`) takes its hairstyles and beards from the kit's options.
 */
export function validateAppearancePresets(descriptor: Json, presets: readonly RangerAppearancePreset[]) {
  const ids = (list: Json[] | undefined) => new Set((list ?? []).map((item) => item.id as string));
  const outfits = new Map<string, Json>((descriptor.outfits ?? []).map((outfit: Json) => [outfit.id, outfit]));
  const tints = ids(descriptor.tints), headwear = ids(descriptor.headwear);
  const hair = descriptor.hairKit ? new Set<string>(RANGER_HAIR_KIT_OPTIONS.hair) : ids(descriptor.hair);
  const beards = descriptor.hairKit ? new Set<string>(RANGER_HAIR_KIT_OPTIONS.beards) : ids(descriptor.facialHair?.options);
  const features = new Map<string, Set<string>>((descriptor.face?.features ?? []).map((feature: Json) => [feature.id, ids(feature.options)]));
  for (const preset of presets) {
    const fail = (what: string): never => { throw new Error(`appearance preset ${preset.id}: ${what}`); };
    const outfit = outfits.get(preset.outfit) ?? fail(`unknown outfit ${preset.outfit}`);
    const outfitSkins: Json[] = outfit.skins ?? descriptor.skins;
    // An outfit's own skins (the Necromancer's grey, #379) need not be character skins.
    if (!outfitSkins.some((skin) => skin.id === preset.skin)) fail(`unknown skin ${preset.skin}`);
    if (preset.hair !== undefined && !hair.has(preset.hair)) fail(`unknown hair ${preset.hair}`);
    if (!tints.has(preset.tint)) fail(`unknown tint ${preset.tint}`);
    if (preset.headwear !== undefined && !headwear.has(preset.headwear)) fail(`unknown headwear ${preset.headwear}`);
    if (preset.hair === undefined && preset.headwear === undefined && !outfit.hood) fail("needs hair, headwear or a hooded outfit");
    if (preset.hair !== undefined && outfit.hood) fail(`outfit ${preset.outfit} has a hood, which hides the hair`);
    for (const beard of preset.facialHair) if (!beards.has(beard)) fail(`unknown facial hair ${beard}`);
    for (const [feature, option] of Object.entries(preset.face)) if (!features.get(feature)?.has(option)) fail(`unknown ${feature} option ${option}`);
    const plates = new Set<string>((outfit.armor?.pieces ?? []).map((piece: Json) => piece.node as string));
    for (const node of preset.hiddenArmor ?? []) if (!plates.has(node)) fail(`outfit ${preset.outfit} has no plate ${node}`);
    if (preset.faction !== undefined && !outfit.faction) fail(`outfit ${preset.outfit} has no faction colour`);
  }
}
export const RANGER_APPEARANCE_ATTACHMENT = "humanoid-appearance";
/** The Peasant-based outfit kits per figure (#378: the tanner is the female figure's). */
export const RANGER_OUTFIT_KITS: Record<RangerFigure, readonly ArmorOutfitKit[]> = { male: ARMOR_OUTFIT_KITS, female: ARMOR_FEMALE_OUTFIT_KITS };

export type RangerClip = { name: string; library: "clips" | "clips2"; rootMotion: "in-place" };
/** Idle and walk (#110), retargeted in place: root translation removed, vertical bob kept. */
const BASE_CLIPS: readonly RangerClip[] = [
  { name: "Idle_Loop", library: "clips", rootMotion: "in-place" },
  { name: "Walk_Loop", library: "clips", rootMotion: "in-place" },
];
/** #260, #113: run gaits, sword idle/attack and death from UAL1, the shield guard from UAL2; source names kept. */
const GAIT_COMBAT_CLIPS: readonly RangerClip[] = [
  { name: "Jog_Fwd_Loop", library: "clips", rootMotion: "in-place" },
  { name: "Sprint_Loop", library: "clips", rootMotion: "in-place" },
  { name: "Sword_Idle", library: "clips", rootMotion: "in-place" },
  { name: "Sword_Attack", library: "clips", rootMotion: "in-place" },
  { name: "Death01", library: "clips", rootMotion: "in-place" },
  { name: "Idle_Shield_Loop", library: "clips2", rootMotion: "in-place" },
];
/** #112: jump, crouch, roll, climb and slide clips. */
const TRAVERSAL_CLIPS: readonly RangerClip[] = [
  { name: "Jump_Start", library: "clips", rootMotion: "in-place" },
  { name: "Jump_Loop", library: "clips", rootMotion: "in-place" },
  { name: "Jump_Land", library: "clips", rootMotion: "in-place" },
  { name: "Crouch_Idle_Loop", library: "clips", rootMotion: "in-place" },
  { name: "Crouch_Fwd_Loop", library: "clips", rootMotion: "in-place" },
  { name: "Roll", library: "clips", rootMotion: "in-place" },
  { name: "Roll_RM", library: "clips", rootMotion: "in-place" },
  { name: "ClimbUp_1m_RM", library: "clips2", rootMotion: "in-place" },
  { name: "Slide_Start", library: "clips2", rootMotion: "in-place" },
  { name: "Slide_Loop", library: "clips2", rootMotion: "in-place" },
  { name: "Slide_Exit", library: "clips2", rootMotion: "in-place" },
];
/**
 * #114 (owner picks 2026-10-17): sword strikes, shield, hit reactions and casting. Bow clips are split out (#277).
 * #737: `Sword_Regular_A` (the light strike) is authored full body in the strike family now; its library recovery stays.
 * #738: so are `Sword_Regular_B` (the counter) and `Sword_Regular_C` (the heavy strike); `Sword_Regular_B_Rec` stays.
 */
const COMBAT_CLIPS: readonly RangerClip[] = [
  { name: "Sword_Regular_A_Rec", library: "clips2", rootMotion: "in-place" },
  { name: "Sword_Regular_B_Rec", library: "clips2", rootMotion: "in-place" },
  { name: "Sword_Regular_Combo", library: "clips2", rootMotion: "in-place" },
  { name: "Sword_Block", library: "clips2", rootMotion: "in-place" },
  { name: "Idle_Shield_Break", library: "clips2", rootMotion: "in-place" },
  { name: "Shield_OneShot", library: "clips2", rootMotion: "in-place" },
  { name: "Hit_Chest", library: "clips", rootMotion: "in-place" },
  { name: "Hit_Head", library: "clips", rootMotion: "in-place" },
  { name: "Hit_Knockback", library: "clips2", rootMotion: "in-place" },
  { name: "Spell_Simple_Enter", library: "clips", rootMotion: "in-place" },
  { name: "Spell_Simple_Idle_Loop", library: "clips", rootMotion: "in-place" },
  { name: "Spell_Simple_Shoot", library: "clips", rootMotion: "in-place" },
  { name: "Spell_Simple_Exit", library: "clips", rootMotion: "in-place" },
];
/**
 * Combat roles in `humanoid-clips` (#114 Q1, owner picks after preview): `contact` names the joint whose
 * fastest moment is recorded as `contactSeconds` (presentation data; it never times gameplay).
 */
export const RANGER_CLIP_ROLES: Readonly<Record<string, { role: string; contact?: string }>> = {
  Sword_Idle: { role: "sword.ready" },
  Sword_Attack: { role: "sword.strike", contact: "hand_r" },
  Death01: { role: "death" },
  Idle_Shield_Loop: { role: "shield.guard-hold" },
  Sword_Regular_A: { role: "sword.light-strike", contact: "hand_r" },
  Sword_Regular_A_Rec: { role: "sword.light-strike.recovery" },
  Sword_Regular_B: { role: "sword.counter", contact: "hand_r" },
  Sword_Regular_B_Rec: { role: "sword.counter.recovery" },
  Sword_Regular_C: { role: "sword.heavy-strike", contact: "hand_r" },
  Sword_Regular_Combo: { role: "sword.light-chain", contact: "hand_r" },
  Sword_Block: { role: "shield.block-impact" },
  Idle_Shield_Break: { role: "shield.block-break" },
  // #729: Shield_Bash is the bash now; the generic library one-shot keeps a role of its own.
  Shield_OneShot: { role: "shield.bash.library", contact: "hand_l" },
  Hit_Chest: { role: "hit.chest" },
  Hit_Head: { role: "hit.head" },
  Hit_Knockback: { role: "hit.knockback" },
  Spell_Simple_Enter: { role: "cast.enter" },
  Spell_Simple_Idle_Loop: { role: "cast.hold" },
  Spell_Simple_Shoot: { role: "cast.release", contact: "hand_r" },
  Spell_Simple_Exit: { role: "cast.exit" },
  Hit_Shove_Spin: { role: "hit.shove" },
  Hit_Upper_Front: { role: "hit.upper.front" },
  Hit_Upper_Back: { role: "hit.upper.back" },
  Hit_Upper_Left: { role: "hit.upper.left" },
  Hit_Upper_Right: { role: "hit.upper.right" },
  Bow_Aim_Loop: { role: "bow.aim" },
  Bow_Draw: { role: "bow.draw" },
  Bow_Hold_Loop: { role: "bow.hold" },
  Bow_Release: { role: "bow.release", contact: "hand_r" },
  Bow_Recovery: { role: "bow.recovery" },
  Bow_Cancel: { role: "bow.cancel" },
  // #417: the Warden's sword and shield clips and the Redbrand specials (src/ranger-clips.ts RANGER_SWORD_CLIPS).
  ...Object.fromEntries(RANGER_SWORD_CLIPS.filter((name) => name.startsWith("Sword_Slash_")).map((name) => [name, { role: "sword.directed", contact: "hand_r" }])),
  Sword_Heroic: { role: "sword.heroic", contact: "hand_r" },
  Sword_Cleave: { role: "sword.cleave", contact: "hand_r" },
  Charge_Run_Loop: { role: "charge.run" },
  Charge_Impact: { role: "charge.impact", contact: "hand_l" },
  Shield_Guard_High_Loop: { role: "shield.guard-high" },
  Shield_Guard_Mid_Loop: { role: "shield.guard-mid" },
  Shield_Guard_Low_Loop: { role: "shield.guard-low" },
  Stun_Loop: { role: "stun" },
  Respawn_Rise: { role: "respawn" },
  Sword_Whirl: { role: "sword.whirl", contact: "hand_r" },
  Sword_Overhead_Smash: { role: "sword.overhead-smash", contact: "hand_r" },
  // #418: the Rogue's dagger idle, throws, flourish and bandage (src/ranger-clips.ts RANGER_DAGGER_CLIPS).
  Dagger_Idle_Loop: { role: "dagger.idle" },
  Flourish_Haste: { role: "flourish.haste" },
  Throw_Knife: { role: "throw.knife", contact: "hand_r" },
  Throw_Lob: { role: "throw.lob", contact: "hand_r" },
  Bandage_Self: { role: "bandage.self" },
  // #419: the upper-body bow cycle, the rapid and power shots and the crossbow (src/ranger-clips.ts RANGER_BOW_UPPER_CLIPS,
  // RANGER_CROSSBOW_CLIPS). The upper cycle keeps the cycle's roles with `.upper`; the contacts are the releases.
  Bow_Aim_Upper_Loop: { role: "bow.aim.upper" },
  Bow_Draw_Upper: { role: "bow.draw.upper" },
  Bow_Hold_Upper_Loop: { role: "bow.hold.upper" },
  Bow_Release_Upper: { role: "bow.release.upper", contact: "hand_r" },
  Bow_Recovery_Upper: { role: "bow.recovery.upper" },
  Bow_Cancel_Upper: { role: "bow.cancel.upper" },
  Bow_Rapid_Release: { role: "bow.rapid-release", contact: "hand_r" },
  Bow_Power_Draw: { role: "bow.power-draw" },
  Crossbow_Idle_Loop: { role: "crossbow.idle" },
  Crossbow_Aim_Loop: { role: "crossbow.aim" },
  Crossbow_Fire: { role: "crossbow.fire", contact: "hand_r" },
  Crossbow_Reload: { role: "crossbow.reload" },
  Crossbow_Backpedal: { role: "crossbow.backpedal" },
  Crossbow_Reload_Back: { role: "crossbow.reload-back" },
  // #420: the casters' shared casting styles and the war cry (src/ranger-clips.ts
  // RANGER_CAST_CLIPS). The contacts are the authored releases (the spell leaves the palm, the staff stamps).
  Cast_Charge_Loop: { role: "cast.charge" },
  Cast_Release_Push: { role: "cast.release.push", contact: "hand_l" },
  Cast_Release_Overhand: { role: "cast.release.overhand", contact: "hand_l" },
  Cast_Channel_Beam_Loop: { role: "cast.channel.beam" },
  Cast_Channel_Drain_Loop: { role: "cast.channel.drain" },
  Cast_Channel_Sky_Loop: { role: "cast.channel.sky" },
  Cast_Nova: { role: "cast.nova", contact: "hand_r" },
  Cast_Cone: { role: "cast.cone", contact: "hand_l" },
  Cast_Curse_Point: { role: "cast.curse", contact: "hand_l" },
  Cast_Ground_Sweep: { role: "cast.ground", contact: "hand_l" },
  Cast_Self_Ward: { role: "cast.self", contact: "hand_l" },
  Cast_Ally: { role: "cast.ally", contact: "hand_l" },
  Warcry: { role: "warcry" },
  Cast_Summon_Raise: { role: "cast.summon.raise", contact: "hand_l" },
  Cast_Summon_Call: { role: "cast.summon.call" },
  Cast_Raise_Wall: { role: "cast.wall", contact: "hand_l" },
  Cast_Interrupted: { role: "cast.interrupted" },
  // #421: emotes, doors, loot, talk, trade, sitting and sleeping (src/ranger-clips.ts RANGER_SOCIAL_CLIPS). The contacts
  // are the authored moments the hand meets the door (the first knock) or the other hand.
  Emote_Wave: { role: "emote.wave" },
  Emote_Point: { role: "emote.point" },
  Emote_Bow: { role: "emote.bow" },
  Emote_Cheer: { role: "emote.cheer" },
  Emote_Laugh: { role: "emote.laugh" },
  Door_Push: { role: "interact.door.push", contact: "hand_r" },
  Door_Pull: { role: "interact.door.pull", contact: "hand_r" },
  Door_Knock: { role: "interact.door.knock", contact: "hand_r" },
  Loot_Kneel_Enter: { role: "interact.loot.enter" },
  Loot_Kneel_Loop: { role: "interact.loot.loop" },
  Loot_Kneel_Exit: { role: "interact.loot.exit" },
  Talk_Idle_Loop: { role: "talk.idle" },
  Talk_Gesture_A: { role: "talk.gesture.explain" },
  Talk_Gesture_B: { role: "talk.gesture.direct" },
  Talk_Gesture_C: { role: "talk.gesture.shrug" },
  Trade_Handover: { role: "interact.trade", contact: "hand_r" },
  Sit_Chair_Enter: { role: "sit.chair.enter" },
  Sit_Chair_Loop: { role: "sit.chair.loop" },
  Sit_Chair_Exit: { role: "sit.chair.exit" },
  Sit_Ground_Loop: { role: "sit.ground.loop" },
  Sleep_Bed_Enter: { role: "sleep.bed.enter" },
  Sleep_Bed_Loop: { role: "sleep.bed.loop" },
  Sleep_Bed_Wake: { role: "sleep.bed.wake" },
  // #693: the residents' carry and chore loops (src/ranger-clips.ts RANGER_CHORE_CLIPS). The hoe's contact is its strike.
  Carry_Hang_Idle_Loop: { role: "carry.hang.idle" },
  Carry_Hang_Walk_Loop: { role: "carry.hang.walk" },
  Sweep_Loop: { role: "chore.sweep" },
  Bar_Wipe_Loop: { role: "chore.wipe" },
  Pour: { role: "chore.pour" },
  Farm_Hoe_Loop: { role: "chore.hoe", contact: "hand_r" },
  Farm_Water_Loop: { role: "chore.water" },
  // #697: the post idles, devotions and ambient idle breaks (src/ranger-clips.ts RANGER_POST_CLIPS).
  Guard_Attention_Loop: { role: "post.guard.attention" },
  Guard_Salute: { role: "post.guard.salute" },
  Guard_LookAround: { role: "post.guard.look" },
  Marshal_Inspect_Loop: { role: "post.marshal.inspect" },
  Pray_Kneel_Loop: { role: "devotion.pray.kneel" },
  Bless: { role: "devotion.bless" },
  Lean_Wall_Loop: { role: "idle.lean.wall" },
  Idle_Variant_Shift: { role: "idle.variant.shift" },
  Idle_Variant_Stretch: { role: "idle.variant.stretch" },
  Idle_Variant_Yawn: { role: "idle.variant.yawn" },
  // #701: the gathering loops, the chest and the social emotes (src/ranger-clips.ts RANGER_GATHER_CLIPS).
  Gather_Chop_Loop: { role: "gather.chop", contact: "hand_r" },
  Gather_Mine_Loop: { role: "gather.mine", contact: "hand_r" },
  Gather_Herb_Loop: { role: "gather.herb" },
  Gather_Skin_Loop: { role: "gather.skin" },
  Chest_Open: { role: "interact.chest.open" },
  Emote_Yes: { role: "emote.yes" },
  Emote_No: { role: "emote.no" },
  Emote_Shrug: { role: "emote.shrug" },
  Emote_Clap: { role: "emote.clap" },
  Emote_Cheer_Both: { role: "emote.cheer.both" },
  // #705: the raids, the carried load, the repair, pushing, the lever, the traps and the knockdown (src/ranger-clips.ts RANGER_RAID_CLIPS).
  Raid_Torch_Carry_Loop: { role: "raid.torch.carry" },
  Raid_Hack_Structure_Loop: { role: "raid.hack", contact: "hand_r" },
  Carry_Idle_Loop: { role: "carry.load.idle" },
  Carry_Walk_Loop: { role: "carry.load.walk" },
  // #823: the loaded run's upper body, over Heavy_Run_Fwd_Loop.
  Carry_Run_Loop: { role: "carry.load.run" },
  Repair_Hammer_Loop: { role: "repair.hammer", contact: "hand_r" },
  Push_Start: { role: "push.start" },
  Push_Loop: { role: "push.loop" },
  Lever_Pull: { role: "interact.lever.pull" },
  Trap_Place: { role: "trap.place" },
  Trap_Disarm_Loop: { role: "trap.disarm" },
  Knockdown_Fall: { role: "knockdown.fall" },
  Lie_Loop: { role: "knockdown.lie" },
  GetUp: { role: "knockdown.getup" },
  // #709: the movement-state strikes and the standing chain additions (src/ranger-clips.ts RANGER_STRIKE_CLIPS).
  Sword_Run_Strike: { role: "sword.strike.run", contact: "hand_r" },
  Sword_Jump_Strike: { role: "sword.strike.jump", contact: "hand_r" },
  Mace_Run_Strike: { role: "mace.strike.run", contact: "hand_r" },
  Mace_Jump_Strike: { role: "mace.strike.jump", contact: "hand_r" },
  // #738: the mace's overhand and backhand, moved from the cast clips.
  Mace_Swing_A: { role: "mace.strike.overhand", contact: "hand_r" },
  Mace_Swing_B: { role: "mace.strike.backhand", contact: "hand_r" },
  // #738: the staff jab and sweep, moved from the cast clips.
  Staff_Strike_A: { role: "staff.strike.jab", contact: "hand_r" },
  Staff_Strike_B: { role: "staff.strike.sweep", contact: "hand_r" },
  Dagger_Run_Strike: { role: "dagger.strike.run", contact: "hand_r" },
  Dagger_Jump_Strike: { role: "dagger.strike.jump", contact: "hand_r" },
  // #738: the Rogue's dagger attacks, moved from the dagger clips with their roles.
  Dagger_Stab_R: { role: "dagger.stab", contact: "hand_r" },
  Dagger_Slash_L: { role: "dagger.slash", contact: "hand_l" },
  Dagger_Sinister: { role: "dagger.sinister", contact: "hand_r" },
  Dagger_Poison: { role: "dagger.poison", contact: "hand_r" },
  Dagger_Gouge: { role: "dagger.gouge", contact: "hand_r" },
  Staff_Run_Strike: { role: "staff.strike.run", contact: "hand_r" },
  Staff_Jump_Strike: { role: "staff.strike.jump", contact: "hand_r" },
  Spear_Run_Strike: { role: "spear.strike.run", contact: "hand_r" },
  Spear_Jump_Strike: { role: "spear.strike.jump", contact: "hand_r" },
  Mace_Swing_C: { role: "mace.strike.smash", contact: "hand_r" },
  Staff_Strike_C: { role: "staff.strike.overhead", contact: "hand_r" },
  Spear_Thrust_A: { role: "spear.thrust.jab", contact: "hand_r" },
  Spear_Thrust_B: { role: "spear.thrust.high", contact: "hand_r" },
  // #711: the bare-fist, two-handed and bow-in-melee sets (contact: the striking hand, the barging shoulder or the
  // kicking foot) and the hit reactions and deaths (src/ranger-clips.ts RANGER_REACT_CLIPS; no contact).
  Unarmed_Jab: { role: "unarmed.strike.jab", contact: "hand_l" },
  Unarmed_Cross: { role: "unarmed.strike.cross", contact: "hand_r" },
  Unarmed_Hook: { role: "unarmed.strike.hook", contact: "hand_l" },
  Unarmed_Run_Strike: { role: "unarmed.strike.run", contact: "upperarm_r" },
  Unarmed_Jump_Strike: { role: "unarmed.strike.jump", contact: "hand_r" },
  TwoHand_Swing_A: { role: "two-hand.strike.diagonal", contact: "hand_r" },
  TwoHand_Swing_B: { role: "two-hand.strike.backhand", contact: "hand_r" },
  TwoHand_Swing_C: { role: "two-hand.strike.overhead", contact: "hand_r" },
  TwoHand_Run_Strike: { role: "two-hand.strike.run", contact: "hand_r" },
  // #823: the great axe's and the greatsword's heavy running strikes, and the great weapons carried on the heavy run.
  TwoHand_Axe_Run_Strike: { role: "two-hand.strike.run.axe", contact: "hand_r" },
  TwoHand_Sword_Run_Strike: { role: "two-hand.strike.run.sword", contact: "hand_r" },
  TwoHand_Run_Loop: { role: "two-hand.carry.run" },
  TwoHand_Sword_Run_Loop: { role: "two-hand.carry.run.sword" },
  TwoHand_Jump_Strike: { role: "two-hand.strike.jump", contact: "hand_r" },
  Bow_Bash_A: { role: "bow.strike.limb", contact: "hand_l" },
  // #738: a forehand bow strike; it was a push kick (`bow.strike.kick`, contact `foot_r`).
  Bow_Bash_B: { role: "bow.strike.forehand", contact: "hand_l" },
  Bow_Run_Strike: { role: "bow.strike.run", contact: "hand_l" },
  Bow_Jump_Strike: { role: "bow.strike.jump", contact: "hand_l" },
  Hit_Light_L: { role: "hit.light.left" },
  Hit_Light_R: { role: "hit.light.right" },
  Hit_Heavy_Front: { role: "hit.heavy.front" },
  Death_Back: { role: "death.back" },
  Death_Fwd: { role: "death.forward" },
  Death_Spin: { role: "death.spin" },
  // #717: draw, sheathe, combat idle and guard per weapon family (src/ranger-clips.ts RANGER_READY_CLIPS).
  Sword_Draw: { role: "sword.draw" },
  Sword_Sheathe: { role: "sword.sheathe" },
  Mace_Draw: { role: "mace.draw" },
  Mace_Sheathe: { role: "mace.sheathe" },
  Dagger_Draw: { role: "dagger.draw" },
  Dagger_Sheathe: { role: "dagger.sheathe" },
  Staff_Draw: { role: "staff.draw" },
  Staff_Sheathe: { role: "staff.sheathe" },
  Spear_Draw: { role: "spear.draw" },
  Spear_Sheathe: { role: "spear.sheathe" },
  TwoHand_Draw: { role: "two-hand.draw" },
  TwoHand_Sheathe: { role: "two-hand.sheathe" },
  Bow_Draw_Weapon: { role: "bow.draw-weapon" },
  Bow_Stow: { role: "bow.sheathe" },
  Mace_Idle_Loop: { role: "mace.ready" },
  Staff_Idle_Loop: { role: "staff.ready" },
  Spear_Idle_Loop: { role: "spear.ready" },
  TwoHand_Idle_Loop: { role: "two-hand.ready" },
  Unarmed_Idle_Loop: { role: "unarmed.ready" },
  Bow_Idle_Loop: { role: "bow.ready" },
  Mace_Guard_Loop: { role: "mace.guard" },
  Dagger_Guard_Loop: { role: "dagger.guard" },
  Staff_Guard_Loop: { role: "staff.guard" },
  Spear_Guard_Loop: { role: "spear.guard" },
  TwoHand_Guard_Loop: { role: "two-hand.guard" },
  Unarmed_Guard_Loop: { role: "unarmed.guard" },
  Bow_Guard_Loop: { role: "bow.guard" },
  // #729: dodges, parries, ripostes, the shield brace, hit and bash, the push kick (src/ranger-clips.ts RANGER_DEFEND_CLIPS).
  Roll_Bwd: { role: "dodge.roll.back" },
  Sidestep_L: { role: "dodge.side.left" },
  Sidestep_R: { role: "dodge.side.right" },
  Dodge_Back: { role: "dodge.back" },
  Sword_Sidestep_L: { role: "sword.sidestep.left" },
  Sword_Sidestep_R: { role: "sword.sidestep.right" },
  Sword_Hop_Back: { role: "sword.hop-back" },
  Sword_Parry: { role: "sword.parry" },
  Dagger_Parry: { role: "dagger.parry" },
  Staff_Parry: { role: "staff.parry" },
  Spear_Parry: { role: "spear.parry" },
  TwoHand_Parry: { role: "two-hand.parry" },
  Mace_Parry: { role: "mace.parry" },
  Sword_Riposte: { role: "sword.riposte", contact: "hand_r" },
  Dagger_Riposte: { role: "dagger.riposte", contact: "hand_r" },
  Shield_Block_Loop: { role: "shield.block" },
  Shield_Block_Hit: { role: "shield.block-hit" },
  Shield_Bash: { role: "shield.bash", contact: "hand_l" },
  Kick_Front: { role: "kick.front", contact: "foot_r" },
  // #767: the control reactions, the movement spells and the tanner (src/ranger-clips.ts RANGER_MOVE_CLIPS,
  // RANGER_WORK_CLIPS). The slam's contact is the fist meeting the ground, the throw's the hook leaving the hand.
  Rooted_Struggle_Loop: { role: "control.rooted.struggle" },
  Rooted_Struggle_Frozen_Loop: { role: "control.rooted.frozen" },
  Fall_Pit: { role: "control.fall.pit" },
  Blink_Out: { role: "move.blink.out" },
  Blink_In: { role: "move.blink.in" },
  Leap_Launch: { role: "move.leap.launch" },
  Leap_Air_Loop: { role: "move.leap.air" },
  Leap_Slam: { role: "move.leap.slam", contact: "hand_r" },
  Dash_Lunge: { role: "move.dash.lunge" },
  Grapple_Throw: { role: "move.grapple.throw", contact: "hand_r" },
  Pull_Yank: { role: "move.pull.yank" },
  Pulled_Drag: { role: "control.pulled.drag" },
  Slip_Ice_Loop: { role: "control.slip.ice" },
  Tanner_Scrape_Loop: { role: "work.tanner.scrape" },
  Tanner_Stretch_Hide: { role: "work.tanner.stretch" },
  // #769: riding the mounts release's horse (src/ranger-clips.ts RANGER_RIDE_CLIPS).
  Mount_Horse: { role: "ride.mount" },
  Dismount_Horse: { role: "ride.dismount" },
  Ride_Idle_Loop: { role: "ride.idle" },
  Ride_Walk_Loop: { role: "ride.walk" },
  Ride_Trot_Loop: { role: "ride.trot" },
  Ride_Canter_Loop: { role: "ride.canter" },
  Ride_Gallop_Loop: { role: "ride.gallop" },
  Ride_Turn_L: { role: "ride.turn-left" },
  Ride_Turn_R: { role: "ride.turn-right" },
  // #773: the Redbrand shield-bearer's guard and the signaler's horn call (src/ranger-clips.ts RANGER_GUARD_CLIPS,
  // RANGER_SIGNAL_CLIPS). The bash's contact is the shield punched out on the left hand.
  Shield_Guard_Loop: { role: "shield.guard" },
  Shield_Guard_Turn_L: { role: "shield.guard.turn-left" },
  Shield_Guard_Turn_R: { role: "shield.guard.turn-right" },
  Shield_Block_Impact: { role: "shield.guard.impact" },
  Shield_Guard_Bash: { role: "shield.guard.bash", contact: "hand_l" },
  Guard_Broken_Stagger: { role: "shield.guard.broken" },
  Signal_Call_Start: { role: "signal.call.start" },
  Signal_Call_Loop: { role: "signal.call" },
  Signal_Call_Interrupted: { role: "signal.call.interrupted" },
  Signal_Call_End: { role: "signal.call.end" },
  // #775: the Tinker's trap, throws and ready loop (src/ranger-clips.ts RANGER_TINKER_CLIPS). A throw's contact is the
  // right hand letting go.
  Tinker_Place_Trap: { role: "tinker.place-trap" },
  Tinker_Throw_Flask: { role: "tinker.throw-flask", contact: "hand_r" },
  Tinker_Throw_Bomb: { role: "tinker.throw-bomb", contact: "hand_r" },
  Tinker_Ready_Loop: { role: "tinker.ready" },
  // #1062 (mmorpg#1802): the arcade-cleave sword strikes; the directed cuts share a role and name their aim cell.
  Sword_Arc_A: { role: "sword.arc.first", contact: "hand_r" },
  Sword_Arc_B: { role: "sword.arc.second", contact: "hand_r" },
  Sword_Arc_Finisher: { role: "sword.arc.finisher", contact: "hand_r" },
  Sword_Arc_Run: { role: "sword.arc.run", contact: "hand_r" },
  Sword_Arc_Jump: { role: "sword.arc.jump", contact: "hand_r" },
  ...Object.fromEntries(RANGER_ARC_CLIPS.filter((name) => /_(High|Mid|Low)_/.test(name)).map((name) => [name, { role: "sword.arc.directed", contact: "hand_r" }])),
};
/** The gait loops whose ground speed the `humanoid-clips` attachment records. */
export const RANGER_GAITS: ReadonlySet<string> = new Set(["Walk_Loop", "Jog_Fwd_Loop", "Sprint_Loop", "Crouch_Fwd_Loop", "Jog_Bwd_Loop", "Walk_Bwd_Loop", "Wade_Fwd_Loop"]);
/** The library clips the Ranger retargets, in bundle order; the authored families (src/ranger-clips.ts) follow them. */
export const RANGER_CLIPS: readonly RangerClip[] = [...BASE_CLIPS, ...GAIT_COMBAT_CLIPS, ...TRAVERSAL_CLIPS, ...COMBAT_CLIPS];
/** The authored families that ship in the `base` clip download (#733): the back and side gaits and the item grips. */
const BASE_DOWNLOAD_FAMILIES: ReadonlySet<string> = new Set(["gait", "grips"]);
/**
 * The Ranger's clip downloads, one `<key>.clips.<family>.glb` each (#733). `base` is what a character plays from its
 * first frame: the library's idle, gaits, sword and shield idles, death, jumps, crouch, roll, climb and slide, with the
 * authored `gait` and `grips` families. `combat` is the library's sword, shield, hit and spell clips. Every other
 * authored family (src/ranger-clips.ts) is a download of its own under its id, so a new family adds a file.
 */
export const RANGER_CLIP_DOWNLOADS: readonly { family: string; clips: readonly string[] }[] = [
  { family: "base", clips: [...[...BASE_CLIPS, ...GAIT_COMBAT_CLIPS, ...TRAVERSAL_CLIPS].map((clip) => clip.name),
    ...RANGER_CLIP_FAMILIES.filter((family) => BASE_DOWNLOAD_FAMILIES.has(family.id)).flatMap((family) => family.clips)] },
  { family: "combat", clips: COMBAT_CLIPS.map((clip) => clip.name) },
  ...RANGER_CLIP_FAMILIES.filter((family) => !BASE_DOWNLOAD_FAMILIES.has(family.id)).map((family) => ({ family: family.id, clips: family.clips })),
];
export const RANGER_CLIPS_ATTACHMENT = "humanoid-clips";
export const RANGER_SOCKETS_ATTACHMENT = "humanoid-sockets";
export const RANGER_SAMPLE_RATE = 30;

/**
 * HumanoidBone id -> UAL1 Rigify `DEF-*` joint (source) and UBC/Outfits joint (target). All three spine joints are
 * mapped exactly once: `upper-chest` (3d-lab 4e69c0f) sits between `chest` and `neck` (#268).
 */
export const RANGER_BONE_MAP: Record<string, { source: string; target: string }> = {
  root: { source: "root", target: "root" },
  hips: { source: "DEF-hips", target: "pelvis" },
  spine: { source: "DEF-spine.001", target: "spine_01" },
  chest: { source: "DEF-spine.002", target: "spine_02" },
  "upper-chest": { source: "DEF-spine.003", target: "spine_03" },
  neck: { source: "DEF-neck", target: "neck_01" },
  head: { source: "DEF-head", target: "Head" },
  "left-shoulder": { source: "DEF-shoulder.L", target: "clavicle_l" },
  "left-upper-arm": { source: "DEF-upper_arm.L", target: "upperarm_l" },
  "left-lower-arm": { source: "DEF-forearm.L", target: "lowerarm_l" },
  "left-hand": { source: "DEF-hand.L", target: "hand_l" },
  "right-shoulder": { source: "DEF-shoulder.R", target: "clavicle_r" },
  "right-upper-arm": { source: "DEF-upper_arm.R", target: "upperarm_r" },
  "right-lower-arm": { source: "DEF-forearm.R", target: "lowerarm_r" },
  "right-hand": { source: "DEF-hand.R", target: "hand_r" },
  "left-upper-leg": { source: "DEF-thigh.L", target: "thigh_l" },
  "left-lower-leg": { source: "DEF-shin.L", target: "calf_l" },
  "left-foot": { source: "DEF-foot.L", target: "foot_l" },
  "left-toes": { source: "DEF-toe.L", target: "ball_l" },
  "right-upper-leg": { source: "DEF-thigh.R", target: "thigh_r" },
  "right-lower-leg": { source: "DEF-shin.R", target: "calf_r" },
  "right-foot": { source: "DEF-foot.R", target: "foot_r" },
  "right-toes": { source: "DEF-toe.R", target: "ball_r" },
};
/** UAL2 shares the UBC/Outfits joint names, so its map binds the same name on both sides. */
const sameName = (map: Record<string, { source: string; target: string }>) =>
  Object.fromEntries(Object.entries(map).map(([bone, { target }]) => [bone, { source: target, target }]));
export const RANGER_UBC_BONE_MAP: Record<string, { source: string; target: string }> = sameName(RANGER_BONE_MAP);
/** The material name of the mesh node `name` (its first primitive's). */
function materialOf(document: Document, name: string): string {
  const material = document.getRoot().listNodes().find((node) => node.getName() === name && node.getMesh())?.getMesh()!.listPrimitives()[0]?.getMaterial()?.getName();
  if (!material) throw new Error(`the character has no material on its '${name}' mesh`);
  return material;
}

function single(result: AssetOperationResult, port = "output"): AssetRef {
  const output = result.outputs[port];
  if (!output || Array.isArray(output)) throw new Error(`operation output '${port}' is missing`);
  return output;
}

async function readJson(file: string): Promise<Json> {
  return JSON.parse(await readFile(path.join(REPOSITORY_ROOT, file), "utf8"));
}

/** The pinned 3d-lab processor, run from an explicit checkout (verified clean at the pinned commit). */
export async function rangerProcessor(checkout: string) {
  if (!path.isAbsolute(checkout)) throw new Error("--processor-checkout must be an absolute path");
  const pins = await readJson("stability/processors.json");
  const pin = pins.processors.find((entry: Json) => entry.id === RANGER_PROCESSOR_ID);
  if (!pin) throw new Error(`stability/processors.json has no '${RANGER_PROCESSOR_ID}' pin`);
  return {
    repository: pin.repository, revision: pin.commit, executable: "cargo", scriptPath: "run",
    prefixArguments: ["--quiet", "--offline", "--manifest-path", path.join(checkout, ...pin.manifestPath.split("/")), "--bin", "animation_retarget", "--"],
    checkoutRoot: checkout,
  };
}

const round4 = (value: number) => Math.round(value * 1e4) / 1e4 + 0;

/** Applies each channel's keyframe `pick(count)` to its node, runs `read`, then restores the rest TRS. */
function atKey<T>(animation: Animation, pick: (count: number) => number, read: () => T): T {
  const saved = new Map<Node, [number[], number[], number[]]>();
  for (const channel of animation.listChannels()) {
    const node = channel.getTargetNode()!, targetPath = channel.getTargetPath(), sampler = channel.getSampler()!;
    if (!saved.has(node)) saved.set(node, [[...node.getTranslation()], [...node.getRotation()], [...node.getScale()]]);
    const value: number[] = [];
    sampler.getOutput()!.getElement(pick(sampler.getInput()!.getCount()), value);
    if (targetPath === "translation") node.setTranslation(value as any);
    else if (targetPath === "rotation") node.setRotation(value as any);
    else if (targetPath === "scale") node.setScale(value as any);
  }
  try { return read(); } finally {
    for (const [node, [t, r, s]] of saved) node.setTranslation(t as any).setRotation(r as any).setScale(s as any);
  }
}

/**
 * The `humanoid-clips` descriptor (docs/humanoid-ranger.md#clip-motion): per clip its source, duration,
 * loop flag, the source hips displacement scaled to the Ranger (x/z removed by in-place, y kept) and,
 * for the gaits, the ground speed at which a planted foot moves backwards in the retargeted clip.
 */
type RangerBuiltClip = {
  name: string; library: string; source: AssetRef; retargeted: AssetRef; observations: Json;
  /** The GLB the clip was extracted from, its source rig, hips joint and the `humanoid-clips` source fields. */
  libraryAsset: AssetRef; sourceRig: AssetRef; hips: string; sourceInfo: Json;
  /** Authored travelling clips: the horizontal travel (glTF x, z) the in-place clip stands for. */
  removedTravel?: [number, number];
  /** Authored bow clips (#277): the string draw per frame for the bow's `nock` joint, and the archery marks. */
  bow?: Json;
  /** Grip poses (#285): the hand socket and the item role the pose holds. */
  grip?: { socket: string; role: string };
  /** Swim clips (#393): `Swim_Fwd_Loop`'s reference stroke speed. */
  swim?: { strokeSpeedMetersPerSecond: number };
  /** Traversal clips (#416): the whole travel (glTF x, y, z) the in-place clip stands for. */
  rootTravel?: [number, number, number];
  /** The clip's own `humanoid-clips` fields (#416 traversal, #417 sword aim). */
  fields?: Json;
  /** The strike or release time the recipe authored (#418): `contact` is measured there instead of at the fastest sample. */
  contactSeconds?: number;
};

export async function rangerClipMotion(root: string, { character, targetRig, clips, roles = false }: {
  character: AssetRef; targetRig: AssetRef; clips: RangerBuiltClip[]; roles?: boolean;
}) {
  const io = new NodeIO();
  const documents = new Map<string, Document>();
  const read = async (asset: AssetRef) => {
    if (!documents.has(asset.sha256)) documents.set(asset.sha256, await io.readBinary(new Uint8Array(await resolveAssetObject(root, asset))));
    return documents.get(asset.sha256)!;
  };
  const target = await read(character);
  const targetNode = (name: string) => target.getRoot().listNodes().find((node) => node.getName() === name)!;
  const rig = rigOf(target);
  const entries: Json[] = [];
  for (const clip of clips) {
    const source = await read(clip.libraryAsset);
    const animation = source.getRoot().listAnimations().find((candidate) => candidate.getName() === clip.name)!;
    const hips = source.getRoot().listNodes().find((node) => node.getName() === clip.hips)!;
    const start = atKey(animation, () => 0, () => hips.getWorldTranslation());
    const end = atKey(animation, (count) => count - 1, () => hips.getWorldTranslation());
    const scale = (targetRig.metadata.referenceHeight as number) / (clip.sourceRig.metadata.referenceHeight as number);
    const entry: Json = {
      name: clip.name,
      source: { ...clip.sourceInfo, clip: clip.name, animationSha256: clip.source.sha256 },
      durationSeconds: round4(clip.observations.endSeconds - clip.observations.startSeconds),
      loop: clip.name.endsWith("_Loop"),
      interpolation: "LINEAR",
      rootMotion: clip.observations.rootMotion,
      sourceRootDisplacement: { x: round4((end[0] - start[0]) * scale), y: round4((end[1] - start[1]) * scale), z: round4((end[2] - start[2]) * scale) },
    };
    if (clip.removedTravel) {
      entry.sourceRootDisplacement.x = round4(clip.removedTravel[0]);
      entry.sourceRootDisplacement.z = round4(clip.removedTravel[1]);
      // Travelling authored clips are made in place; their horizontal travel becomes a reference speed.
      const travel = Math.hypot(entry.sourceRootDisplacement.x, entry.sourceRootDisplacement.z);
      if (travel > 0.05) entry.sourceRootSpeedMetersPerSecond = round4(travel / entry.durationSeconds);
    }
    // #1493: a gait's speed is the one its planted feet go back at (src/foot-contacts.ts), not an average over a run's flight.
    const travels = RANGER_GAITS.has(clip.name) || (entry.loop && clip.fields?.groundSpeedMetersPerSecond !== undefined);
    if (travels) {
      const speed = round4(measureFeet(rig, denseClip(rig, target.getRoot().listAnimations().find((candidate) => candidate.getName() === clip.name)!), HUMANOID_LEGS, { loop: true, travels }).speed);
      const authored = clip.fields?.groundSpeedMetersPerSecond as number | undefined;
      if (!(speed > 0.3) || (authored !== undefined && Math.abs(speed - authored) > 0.03 * authored)) {
        throw new Error(`${clip.name}: its planted feet go at ${speed} m/s${authored === undefined ? "" : `, not the ${authored} m/s it was made for`}`);
      }
      if (authored === undefined) entry.groundSpeedMetersPerSecond = speed;
    }
    if (clip.bow) entry.bow = clip.bow;
    if (clip.swim) Object.assign(entry, clip.swim);
    if (clip.rootTravel) entry.sourceRootDisplacement = { x: round4(clip.rootTravel[0]), y: round4(clip.rootTravel[1]), z: round4(clip.rootTravel[2]) };
    if (clip.fields) Object.assign(entry, clip.fields);
    if (clip.grip) Object.assign(entry, { loop: true, role: "grip", grip: clip.grip });
    const combat = roles ? RANGER_CLIP_ROLES[clip.name] : undefined;
    if (combat) {
      entry.role = combat.role;
      if (combat.contact) {
        // Presentation landmark: the sample where the contact joint moves fastest in model space, or the interval
        // round the recipe's own contact time when it authored one (#418: a dagger's wrist turns fastest in the wind-up).
        const retargeted = target.getRoot().listAnimations().find((candidate) => candidate.getName() === clip.name)!;
        const joint = targetNode(combat.contact);
        const times = Array.from(retargeted.listSamplers()[0]!.getInput()!.getArray()!);
        const positions = times.map((_, index) => atKey(retargeted, () => index, () => joint.getWorldTranslation()));
        const speedAt = (index: number) => Math.hypot(...positions[index + 1]!.map((v, k) => v - positions[index]![k]!)) / (times[index + 1]! - times[index]!);
        let best = 0, fastest = -1;
        if (clip.contactSeconds !== undefined) {
          best = Math.min(Math.max(0, Math.round(clip.contactSeconds * RANGER_SAMPLE_RATE - .5)), positions.length - 2);
          fastest = speedAt(best);
        } else {
          for (let index = 0; index + 1 < positions.length; index += 1) {
            const speed = speedAt(index);
            if (speed > fastest) { fastest = speed; best = index; }
          }
        }
        entry.contact = { joint: combat.contact, seconds: round4((times[best]! + times[best + 1]!) / 2 - times[0]!), speedMetersPerSecond: round4(fastest) };
      }
    }
    entries.push(entry);
  }
  const descriptor = { schema: "humanoid-clips-v1", units: "m", up: "+Y", facing: "+Z", clips: entries };
  return (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: "humanoid-clips", mediaType: "application/json" })).asset;
}

/**
 * Author every clip of one family on the animated Ranger in one Blender run (#425): the recipe gets the family's
 * arguments and `target.glb`, and writes one action per clip into `clips.glb`. Returns the stored GLB and the run's
 * observations.
 */
async function authorClipFamily(root: string, family: ClipFamily, target: AssetRef, context: ClipFamilyContext) {
  const source = await readBlenderRecipeSource(family.script);
  // The recipes export only the armature and its actions, so Blender gets the character without textures (#516).
  const targetBytes = await withoutTextures(new Uint8Array(await resolveAssetObject(root, target)));
  const workspace = path.join(root, "authored", family.id);
  const spec = blenderScriptSpec({
    assetId: `authored.${family.id}`, inputs: { script: { path: family.script, sha256: source.sha256 }, target: { path: "target.glb", sha256: sha256Bytes(targetBytes) } },
    blenderVersion: source.blenderVersion, arguments: family.arguments(context), output: "clips.glb",
  });
  const { glb, observations } = await runBlenderRecipe(root, { workspace, spec, files: { [family.script]: source.bytes, "target.glb": targetBytes }, kind: "animation" });
  if (!family.linear) return { glb, observations };
  const io = new NodeIO();
  const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, glb)));
  for (const animation of document.getRoot().listAnimations()) for (const sampler of animation.listSamplers()) sampler.setInterpolation("LINEAR");
  return { glb: (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: "animation", mediaType: "model/gltf-binary" })).asset, observations };
}

/**
 * Re-index an extracted clip's channels from its carrier GLB's joint order to the target rig's joint order. `keep`
 * limits the clip to those joints' rotation channels (the grip poses).
 */
async function reindexClip(root: string, extracted: AssetOperationResult, targetRig: AssetRef, clip: string, keep?: readonly string[]) {
  const fromRig = JSON.parse((await resolveAssetObject(root, single(extracted, "rig"))).toString("utf8")).jointNames as string[];
  const toRig = JSON.parse((await resolveAssetObject(root, targetRig)).toString("utf8")).jointNames as string[];
  const document = JSON.parse((await resolveAssetObject(root, single(extracted, "animation"))).toString("utf8"));
  if (keep) document.channels = document.channels.filter((channel: Json) => channel.kind === "rotation" && keep.includes(fromRig[channel.node]!));
  for (const channel of document.channels) {
    const index = toRig.indexOf(fromRig[channel.node]!);
    if (index < 0) throw new Error(`${clip}: joint '${fromRig[channel.node]}' is not in the Ranger rig`);
    channel.node = index;
  }
  document.channels.sort((a: Json, b: Json) => a.node - b.node || ["translation", "rotation", "scale"].indexOf(a.kind) - ["translation", "rotation", "scale"].indexOf(b.kind));
  return (await storeAssetObject(root, {
    bytes: Buffer.from(`${JSON.stringify(document)}\n`), kind: "animation", mediaType: single(extracted, "animation").mediaType,
    metadata: { operation: "clip-reindex-v1", clip, rigSha256: targetRig.sha256 },
  })).asset;
}

/** A strike, as the combat checks know it (src/combat-clip-checks.ts): its weapon keeps the recipe's path. */
const isStrike = ({ name, fields }: RangerBuiltClip) => {
  const role = RANGER_CLIP_ROLES[name];
  return combatCheckEntry({ name, ...fields, ...(role ? { role: role.role } : {}), ...(role?.contact ? { contact: { seconds: 0 } } : {}) } as never) !== undefined;
};

/** #1501: arms that swing over instead of flipping, and loops that close (src/steady-clip.ts), as the animation kit ships them. The grips hold still, and a strike keeps its arms for the limits to solve. */
async function steadyClips(root: string, clips: RangerBuiltClip[], targetRig: AssetRef) {
  const rig = JSON.parse((await resolveAssetObject(root, targetRig)).toString("utf8"));
  for (const clip of clips) {
    if (clip.grip) continue;
    const document = JSON.parse((await resolveAssetObject(root, clip.retargeted)).toString("utf8"));
    const options = { loop: clip.name.endsWith("_Loop"), strike: isStrike(clip) };
    clip.retargeted = (await storeAssetObject(root, {
      bytes: Buffer.from(`${JSON.stringify(changeAnimationDocument(clip.name, document, rig, RANGER_SAMPLE_RATE, (of, raw) => steadyClip(of, raw, options)))}\n`), kind: "animation", mediaType: clip.retargeted.mediaType,
      metadata: { operation: "steady-clip-v1", clip: clip.name, ...options, rigSha256: targetRig.sha256 },
    })).asset;
  }
}

/**
 * #914: keep every clip inside the shared humanoid rig's joint limits before it ships (src/humanoid-joint-limits.ts,
 * assets/descriptors/humanoid.ranger.joint-limits.json): first the lossless transfers (a wrist's excess twist to the
 * forearm, an elbow's or knee's sideways bend to the upper arm's or thigh's twist), then the clamp. Replaces each
 * changed clip's `retargeted` document; the library clips, the authored families and the grip poses alike.
 */
async function limitClipJoints(root: string, clips: RangerBuiltClip[], targetRig: AssetRef, log: (line: string) => void) {
  const table = readJointLimits();
  const tableSha256 = sha256Bytes(await readFile(path.join(fileURLToPath(new URL("..", import.meta.url)), HUMANOID_JOINT_LIMITS)));
  const rig = JSON.parse((await resolveAssetObject(root, targetRig)).toString("utf8"));
  let transferred = 0, clamped = 0, changed = 0;
  for (const clip of clips) {
    const document = JSON.parse((await resolveAssetObject(root, clip.retargeted)).toString("utf8"));
    // #988: a two-handed clip's right arm also kept out of the trunk.
    const options = { ...rangerLimitOptions(clip.name), ...(isStrike(clip) ? { strike: true } : {}) };
    const { document: limited, reports } = limitAnimationDocument(clip.name, document, rig, table, options);
    if (!reports.length) continue;
    changed += 1;
    for (const report of reports) { transferred += report.resolved; clamped += report.clamped; }
    clip.retargeted = (await storeAssetObject(root, {
      bytes: Buffer.from(`${JSON.stringify(limited)}\n`), kind: "animation", mediaType: clip.retargeted.mediaType,
      metadata: { operation: "joint-limits-v1", clip: clip.name, limitsSha256: tableSha256, rigSha256: targetRig.sha256, ...(Object.keys(options).length ? { options } : {}) },
    })).asset;
  }
  log(`joint limits: ${changed} of ${clips.length} clips changed (${transferred} joint keys transferred to a parent's twist, ${clamped} clamped)`);
}

/** #988: the left hand on the shaft of a two-handed weapon, where the recipe or the limits left it off (src/off-hand.ts). */
async function holdOffHands(root: string, clips: RangerBuiltClip[], targetRig: AssetRef, sockets: Json[], log: (line: string) => void) {
  const table = readJointLimits(), rig = JSON.parse((await resolveAssetObject(root, targetRig)).toString("utf8"));
  let changed = 0;
  for (const clip of clips) {
    if (!offHandHold(clip.name)) continue;
    let held = false;
    const document = changeAnimationDocument(clip.name, JSON.parse((await resolveAssetObject(root, clip.retargeted)).toString("utf8")), rig, RANGER_SAMPLE_RATE, (of, raw) => {
      const out = holdHumanoidOffHand(of, raw, sockets as never, table, { loop: clip.name.endsWith("_Loop") });
      held = out !== raw;
      return out;
    });
    if (!held) continue;
    changed += 1;
    clip.retargeted = (await storeAssetObject(root, {
      bytes: Buffer.from(`${JSON.stringify(document)}\n`), kind: "animation", mediaType: clip.retargeted.mediaType,
      metadata: { operation: "off-hand-v1", clip: clip.name, rigSha256: targetRig.sha256 },
    })).asset;
  }
  log(`off hand: put back on the shaft in ${changed} clips`);
}

/** #914, #1501: fail the build when a shipped clip still turns a joint past the limits table (joint, clip and frame), or a loop does not close. */
async function assertShippedClips(root: string, glb: AssetRef) {
  const document = await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, glb)));
  const rig = rigOf(document);
  for (const animation of document.getRoot().listAnimations()) if (animation.getName().endsWith("_Loop")) assertLoopCloses(denseClip(rig, animation, RANGER_SAMPLE_RATE));
  const violations = jointLimitViolations(document, readJointLimits());
  if (violations.length) {
    throw new Error(`${violations.length} clip keys exceed the humanoid joint limits (${HUMANOID_JOINT_LIMITS}):\n${violations.slice(0, 20).map(formatViolation).join("\n")}`);
  }
}

/** Fit one armour kit's plates or cloth to the base character (adapters/blender/armor.py) and import the GLB. */
async function buildArmor(root: string, kit: ArmorKit, output: ArmorOutput, target: AssetRef) {
  const source = await readArmorRecipeSource();
  const workspace = path.join(root, "armor", `${kit}-${output}`);
  await mkdir(workspace, { recursive: true });
  await writeFile(path.join(workspace, "armor.py"), source.bytes);
  // The recipe fits to the target's geometry and exports only its own pieces and materials: no target textures (#516).
  const targetBytes = await withoutTextures(new Uint8Array(await resolveAssetObject(root, target)));
  await writeFile(path.join(workspace, "target.glb"), targetBytes);
  const spec = createArmorAssetSpec({ assetId: `armor.${kit}.${output}`, parameters: { schemaVersion: 1, kit, output },
    scriptSha256: source.sha256, targetSha256: sha256Bytes(targetBytes), blenderVersion: source.blenderVersion });
  const specPath = path.join(workspace, "asset.json");
  await writeFile(specPath, `${canonicalJson(spec)}\n`);
  const generated = await generateAsset(specPath);
  const glb = (await storeAssetObject(root, { bytes: await readFile(path.join(workspace, "armor.glb")), kind: "mesh", mediaType: "model/gltf-binary" })).asset;
  return { glb: single(await cachedImport(root, { inputs: { source: glb }, parameters: { policy: POLICY } })),
    observations: (generated.receipt.observations as Json).script as Json };
}

/** A figure's sockets descriptor. The woman's follow her changed rest pose (#561). */
export async function figureSockets(figure: RangerFigure, { restChange }: Awaited<ReturnType<typeof rangerSourceImporter>>) {
  const bytes = await readFile(path.join(REPOSITORY_ROOT, figure === "female" ? RANGER_FEMALE_SOCKETS_DESCRIPTOR : RANGER_SOCKETS_DESCRIPTOR));
  if (figure !== "female") return bytes;
  return Buffer.from(`${canonicalJson(reproportionSockets(JSON.parse(bytes.toString("utf8")), restChange()!, RANGER_FEMALE_PROPORTIONS))}\n`);
}

/**
 * Every clip of a figure on its rig: the library clips retargeted, then the authored families (one Blender run each),
 * all steadied and inside the joint limits. `composed` is the plain figure the clips are authored on, `embedInto` the one that ships
 * with them (the same rig). The figure releases pass nothing else; the animation kit (scripts/build-humanoid-animations.ts)
 * adds its own library clips and families after them, so both ship the same recipes' output.
 */
export async function buildFigureClips(root: string, { composed, embedInto = composed, figure, processor, sources, library = RANGER_CLIPS, more = [], families = RANGER_CLIP_FAMILIES, limited = true, log }: {
  composed: AssetRef; embedInto?: AssetRef; figure: RangerFigure; processor: Awaited<ReturnType<typeof rangerProcessor>>;
  sources: Awaited<ReturnType<typeof rangerSourceImporter>>; library?: readonly RangerClip[]; more?: readonly RangerClip[]; families?: readonly ClipFamily[];
  /** Steady every clip and hold it to the joint limits (#914, #1501). The animation kit takes the recipes as they are and steadies them itself. */
  limited?: boolean; log: (line: string) => void;
}) {
  const { member, memberId } = sources;
  log("extract target rig and source clips (scene.extract.animation.gltf@1)");
  const targetRig = single(await cachedExtract(root, { inputs: { source: composed }, parameters: { hipsJoint: RANGER_HIPS.target, policy: POLICY } }), "rig");
  const boneMaps = { clips: RANGER_BONE_MAP, clips2: RANGER_UBC_BONE_MAP };
  const libraries = {
    clips: { hips: RANGER_HIPS.source, bindings: boneMaps.clips, member: () => member(memberId(RANGER_MEMBERS.clips)) },
    clips2: { hips: RANGER_HIPS.source2, bindings: boneMaps.clips2, member: () => member(memberId(RANGER_MEMBERS.clips2)) },
  } as const;
  const loaded: Partial<Record<string, AssetRef>> = {};
  const sourceRigs: Partial<Record<string, AssetRef>> = {};
  const catalogIds = { clips: memberId(RANGER_MEMBERS.clips), clips2: memberId(RANGER_MEMBERS.clips2) };
  const clips: RangerBuiltClip[] = [];
  const takeLibraryClip = async (clip: RangerClip) => {
    const lib = libraries[clip.library];
    const libraryAsset = loaded[clip.library] ??= await lib.member();
    const sourceInfo = { catalogId: catalogIds[clip.library] };
    const extracted = await cachedExtract(root, {
      inputs: { source: libraryAsset }, parameters: { hipsJoint: lib.hips, clip: clip.name, policy: POLICY },
    });
    const sourceRig = sourceRigs[clip.library] = single(extracted, "rig");
    const source = single(extracted, "animation");
    log(`retarget ${clip.name} (animation.retarget@1, rootMotion ${clip.rootMotion})`);
    const retargeted = await cachedRetarget(root, {
      inputs: { animation: source, "source-rig": sourceRig, "target-rig": targetRig },
      parameters: { bindings: lib.bindings, sampleRate: RANGER_SAMPLE_RATE, rootMotion: clip.rootMotion },
    }, processor);
    clips.push({ name: clip.name, library: clip.library, source, retargeted: single(retargeted), observations: retargeted.observations as Json,
      libraryAsset, sourceRig, hips: lib.hips, sourceInfo });
  };
  for (const clip of library) await takeLibraryClip(clip);

  log("embed clips (scene.embed.animation.gltf@1)");
  let animated = single(await cachedEmbed(root, {
    inputs: { source: composed, animations: clips.map((clip) => clip.retargeted) },
    parameters: { clips: clips.map((clip) => ({ name: clip.name })), policy: POLICY },
  }));
  {
    // Authored from the retargeted library clips on this rig, then embedded with the other clips: one Blender run per
    // family (src/ranger-clips.ts), then each clip is extracted by name and re-indexed to the rig.
    const socketsDescriptor = JSON.parse((await figureSockets(figure, sources)).toString("utf8"));
    const context: ClipFamilyContext = {
      socket: (id) => {
        const found = (socketsDescriptor.sockets as Json[]).find((candidate) => candidate.id === id);
        if (!found) throw new Error(`the sockets descriptor has no ${id}`);
        return found as RangerSocket & { id: string };
      },
    };
    for (const family of families) {
      log(`author the ${family.id} clips in Blender (adapters/blender/${family.script})`);
      const run = await authorClipFamily(root, family, animated, context);
      for (const name of family.clips) {
        const { keep, authored, basedOn, extra } = family.clip(name, run.observations, context);
        const extracted = await cachedExtract(root, {
          inputs: { source: run.glb }, parameters: { hipsJoint: RANGER_HIPS.target, clip: name, policy: POLICY },
        });
        const retargeted = await reindexClip(root, extracted, targetRig, name, keep);
        const times = JSON.parse((await resolveAssetObject(root, retargeted)).toString("utf8")).channels
          .flatMap((channel: Json) => channel.keyframes.map((key: Json) => key.time as number));
        clips.push({ name, library: "authored", source: single(extracted, "animation"), retargeted, libraryAsset: run.glb,
          observations: { rootMotion: "in-place", startSeconds: Math.min(...times), endSeconds: Math.max(...times), authored },
          sourceRig: single(extracted, "rig"), hips: RANGER_HIPS.target,
          sourceInfo: {
            authored: `adapters/blender/${family.script}`,
            // The seed's library: Idle_Shield_Loop is UAL2's (#417), the other seeds UAL1's.
            ...(basedOn ? { basedOn: { catalogId: catalogIds[library.find((clip) => clip.name === basedOn)?.library ?? "clips"], clip: basedOn } } : {}),
          },
          ...extra });
      }
    }
    // The kit's own library clips come last: the recipes above are given the same figure as ever, so they make the same clips.
    for (const clip of more) await takeLibraryClip(clip);
    // #914: the shipped clips stay inside the rig's joint limits; the authored families above were made from the
    // library clips as retargeted, and every clip is limited once, here.
    if (limited) {
      await steadyClips(root, clips, targetRig);
      await limitClipJoints(root, clips, targetRig, log);
      await holdOffHands(root, clips, targetRig, JSON.parse((await figureSockets(figure, sources)).toString("utf8")).sockets, log);
    }
    animated = single(await cachedEmbed(root, {
      inputs: { source: embedInto, animations: clips.map((clip) => clip.retargeted) },
      parameters: { clips: clips.map((clip) => ({ name: clip.name })), policy: POLICY },
    }));
    if (limited) await assertShippedClips(root, animated);
  }
  return { targetRig, sourceRigs, loaded, clips, animated };
}

/**
 * What a figure build makes (#846): `ranger`, the Ranger figure with its outfits, armour and presets; or `body`, the
 * generic body in underwear (`humanoid.body.<figure>`) with the same rig, clips, sockets, face, physique and hair, and
 * no clothes, which the clothing kits dress.
 */
export type RangerProduct = "ranger" | "body";
export const HUMANOID_BODY_KEYS = { male: "humanoid.body.male", female: "humanoid.body.female" } as const satisfies Record<RangerFigure, string>;

/** A figure's sources on one rig: the outfit (the rig), the body, the head part and `onRig`, which puts a head and a body on it. */
export async function figureParts(root: string, { figure, product, sources, log }: {
  figure: RangerFigure; product: RangerProduct; sources: Awaited<ReturnType<typeof rangerSourceImporter>>; log: (line: string) => void;
}) {
  const shape = RANGER_FIGURES[figure];
  log("import body and outfit (scene.import.gltf@2)");
  const outfit = await sources.importGltf(shape.outfit);
  const body = await sources.importGltf(shape.body);
  log("subset body to head/face (scene.subset.skinned.gltf@1)");
  const head = single(await cachedSubset(root, { inputs: { source: body }, parameters: { ...RANGER_HEAD_RECIPE, keepMeshes: [...shape.headMeshes] } }));
  // #846: the generic body is the UBC body in its underwear: the same head part, and the rest of the body split into
  // `body.<region>` nodes, on the outfit's skeleton (so the rig, clips and sockets are the Ranger's) without its meshes.
  const outfitMeshes = (await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, outfit)))).getRoot().listMeshes().map((mesh) => mesh.getName());
  /** The figure on the outfit's skeleton: the Ranger wears the outfit, the generic body only borrows its rig. */
  const onRig = async (skeleton: AssetRef, headPart: AssetRef, bodySource: AssetRef) => {
    if (product === "ranger") return single(await cachedCompose(root, { inputs: { skeleton, parts: [headPart] }, parameters: { policy: POLICY } }));
    const regions = await bodyRegionsAsset(root, bodySource, shape.headMeshes, skeleton);
    return withoutMeshes(root, single(await cachedCompose(root, { inputs: { skeleton, parts: [headPart, regions] }, parameters: { policy: POLICY } })), outfitMeshes);
  };
  return { outfit, body, head, onRig };
}

export async function buildRangerCharacter({ processorCheckout, outDir, figure = "male", product = "ranger", log: emit = () => {} }: {
  processorCheckout: string; outDir: string; figure?: RangerFigure; product?: RangerProduct; log?: (line: string) => void;
}) {
  // #427: every line carries the elapsed build time, so a log is a step profile.
  const started = performance.now();
  const cacheAtStart = generationCacheStatistics();
  const operationsAtStart = operationCacheStatistics();
  const log = (line: string) => {
    const seconds = Math.round((performance.now() - started) / 1000);
    emit(`[${String(Math.floor(seconds / 60)).padStart(3, "0")}:${String(seconds % 60).padStart(2, "0")}] ${line}`);
  };
  // #427: independent Blender-bound groups (the outfit kits, the held items, the hand-modelled hairstyles) run through
  // a bounded pool. Results are collected first and added in their declared order, so the bundle stays the same.
  const pool = pLimit(rangerJobs());
  const shape = RANGER_FIGURES[figure];
  const bundleKey = product === "body" ? HUMANOID_BODY_KEYS[figure] : shape.key;
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const processor = await rangerProcessor(path.resolve(processorCheckout));
  const sources = await rangerSourceImporter(root, figure);
  const { memberId, resourceId, member, importGltf } = sources;
  const { outfit, body, head, onRig } = await figureParts(root, { figure, product, sources, log });
  log(`compose on the outfit skeleton (scene.compose.skinned.gltf@1)${product === "body" ? ", the body's regions instead of the outfit (#846)" : ""}`);
  const composed = await onRig(outfit, head, body);
  // #846: the figure's standing height at rest, hood off, declared as `stature` so a consumer keeps the woman shorter.
  const statureMeters = restStature(await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, composed))), [RANGER_APPEARANCE[figure].hood]);
  const maleStature = product === "body" ? HUMANOID_BODY_MALE_STATURE : RANGER_MALE_STATURE;
  if (figure === "male" && Math.abs(statureMeters - maleStature) > .005) throw new Error(`the man stands ${statureMeters} m, not ${maleStature} m`);
  // #348: the facial variants are morph targets on the head part. The plain composition stays the clip-authoring
  // rig, armour fit target and level-of-detail source; the shipped characters carry the morph targets.
  log("face variants: shape keys in Blender (adapters/blender/face_variants.py), morph targets onto the head part (#348)");
  const face = await addFaceVariants(root, head, bundleKey);
  // #854/#855: the generic bodies add the continuous facial controls after the face options, and the complexion entry.
  const faceCustomization = product === "body";
  let faceControls: Awaited<ReturnType<typeof authorFaceControls>> | undefined;
  if (faceCustomization) {
    log("face controls: paired shape keys in Blender (adapters/blender/face_controls.py), morph targets after the face options (#854)");
    faceControls = await authorFaceControls(root, head, bundleKey, figure);
    face.glb = (await applyFaceControls(root, face.glb, faceControls.authored)).glb;
  }
  const composedFace = await onRig(outfit, face.glb, body);

  const { targetRig, sourceRigs, loaded, clips, animated } = await buildFigureClips(root, { composed, embedInto: composedFace, figure, processor, sources, log });

  // The same GLB with game-resolution textures; nothing but image bytes changes.
  const textures: Record<string, Json> = {};
  const resizeTextures = async (key: string, glb: AssetRef) => {
    const json = await new NodeIO().binaryToJSON(await resolveAssetObject(root, glb));
    if (!json.json.images?.length) { textures[key] = { images: 0 }; return glb; }
    log(`resize ${key} textures (scene.textures.resize.gltf@1)`);
    const result = await cachedTextureResize(root, { inputs: { source: glb }, parameters: { ...RANGER_TEXTURE_POLICY, policy: POLICY } });
    const { images, imageBytes } = result.observations as Json;
    textures[key] = { source: glb, output: single(result), imageBytes, images };
    return single(result);
  };
  let character = await resizeTextures(bundleKey, animated);
  // #380: the age and build morph targets, authored in Blender on the clip-less composition and copied onto the
  // shipped character (and the Light skin, which has the same geometry).
  const variety: Json = { transfers: {} };
  let defaultKeys: Uint8Array | undefined;
  {
    log("age, build and physique keys on the archer (adapters/blender/male_variety.py, #380)");
    const authored = await authorVarietyKeys(root, "character.default", { mode: "character", source: composedFace, figure });
    defaultKeys = authored.bytes;
    variety.default = authored.observations;
    const keyed = await applyVarietyKeys(root, character, defaultKeys, RANGER_BUNDLE_VARIANT);
    character = keyed.glb;
    variety.transfers[RANGER_BUNDLE_VARIANT] = keyed.transfer;
  }

  // Clips ship once, for `default` (round 4; since #775 in its `<key>.clips` family entries): every other character
  // variant has the same joints (by name) at the same rest pose, which the build checks, so a consumer plays the
  // default's clips on it by joint name. The characters
  // ship no levels of detail (#516 supersedes #123 answer A for characters); items keep theirs.
  const targetRigDocument = JSON.parse((await resolveAssetObject(root, targetRig)).toString("utf8"));
  /** Fails unless `rig` has exactly the target rig's joints, by name, with the same rest TRS (within 1e-4). */
  const assertSameSkeleton = async (rig: AssetRef, label: string) => {
    const other = JSON.parse((await resolveAssetObject(root, rig)).toString("utf8"));
    const rest = (document: Json) => new Map<string, Json>((document.jointNames as string[]).map((name, index) => [name, document.nodes[index]]));
    const mine = rest(targetRigDocument), theirs = rest(other);
    if (mine.size !== theirs.size || [...mine.keys()].some((name) => !theirs.has(name))) throw new Error(`${label}: its joints differ from the Ranger rig`);
    for (const [name, node] of mine) {
      const a = [...(node.translation ?? [0, 0, 0]), ...(node.rotation ?? [0, 0, 0, 1])], b = [...(theirs.get(name)!.translation ?? [0, 0, 0]), ...(theirs.get(name)!.rotation ?? [0, 0, 0, 1])];
      const sign = a.slice(3).reduce((sum, value, k) => sum + value * b[3 + k]!, 0) < 0 ? -1 : 1;
      if (a.some((value, k) => Math.abs(value - (k >= 3 ? sign : 1) * b[k]!) > 1e-4)) throw new Error(`${label}: joint '${name}' rests differently from the Ranger rig`);
    }
  };

  const selections: Json[] = [{ key: bundleKey, variant: RANGER_BUNDLE_VARIANT }];
  const assets: AssetRef[] = [character];
  const attachments: AssetRef[] = [];

  let sockets: AssetRef | undefined;
  let clipMotion: AssetRef | undefined;
  let appearance: Awaited<ReturnType<typeof buildAppearance>> | undefined;
  // #116: the Light skin character (same geometry and clips, other base colours), hair items and descriptor.
  const buildAppearance = async () => {
    const look = RANGER_APPEARANCE[figure];
    const textureMember = (memberPath: string) => member(memberId({ archive: UBC, path: memberPath }));
    const decode = async (texture: AssetRef) => {
      // Catalog textures are `texture` assets; the codec takes the same PNG bytes as an `image`.
      const image = (await storeAssetObject(root, { bytes: await resolveAssetObject(root, texture), kind: "image", mediaType: "image/png" })).asset;
      return parseRgba8Image(await resolveAssetObject(root, single(await cachedImageDecode(root, { inputs: { source: image }, parameters: {} }))));
    };
    // Q13 = A: the outfit's skin texture gets the body Dark -> Light per-channel mean/deviation transfer.
    const bodyDark = await member(resourceId(UBC, memberId(shape.body), look.skinLight.body.uri));
    const bodyLight = await textureMember(look.skinLight.body.member);
    const regularDark = await member(resourceId(shape.outfit.archive, memberId(shape.outfit), look.skinLight.outfitUri));
    const [dark, light, regular] = [await decode(bodyDark), await decode(bodyLight), await decode(regularDark)];
    const stats = (image: Rgba8Image) => [0, 1, 2].map((channel) => {
      let sum = 0, square = 0, count = 0;
      for (let index = 0; index < image.pixels.length; index += 4) {
        if (image.pixels[index + 3]! === 0) continue;
        const value = image.pixels[index + channel]!;
        sum += value; square += value * value; count += 1;
      }
      const mean = sum / count;
      return { mean, deviation: Math.sqrt(Math.max(square / count - mean * mean, 1e-6)) };
    });
    const from = stats(dark), to = stats(light);
    const pixels = Uint8Array.from(regular.pixels, (value, index) => {
      const channel = index % 4;
      if (channel === 3) return value;
      return Math.max(0, Math.min(255, Math.round((value - from[channel]!.mean) / from[channel]!.deviation * to[channel]!.deviation + to[channel]!.mean)));
    });
    const rgba = (await storeAssetObject(root, { bytes: encodeRgba8Image({ width: regular.width, height: regular.height, pixels }), kind: "image", mediaType: RGBA8_IMAGE_MEDIA_TYPE })).asset;
    const regularLight = single(await cachedImageEncodePng(root, { inputs: { source: rgba }, parameters: { compressionLevel: 9 } }));
    const transfer = { from: bodyDark.sha256, to: bodyLight.sha256, source: regularDark.sha256, output: regularLight.sha256,
      channels: [0, 1, 2].map((c) => ({ darkMean: round4(from[c]!.mean), darkDeviation: round4(from[c]!.deviation), lightMean: round4(to[c]!.mean), lightDeviation: round4(to[c]!.deviation) })) };

    const outfitLight = await importGltf(shape.outfit, { [look.skinLight.outfitUri]: regularLight });
    const bodyLightGlb = await importGltf(shape.body, { [look.skinLight.body.uri]: bodyLight });
    const headLightBase = single(await cachedSubset(root, { inputs: { source: bodyLightGlb }, parameters: { ...RANGER_HEAD_RECIPE, keepMeshes: [...shape.headMeshes] } }));
    let headLight = (await applyFaceVariants(root, headLightBase, face.authored)).glb;
    if (faceControls) headLight = (await applyFaceControls(root, headLight, faceControls.authored)).glb;
    const composedLight = await onRig(outfitLight, headLight, bodyLightGlb);
    // Clips ship once, in `default`; the Light character shares its skeleton and plays them by joint name.
    let lightCharacter = await resizeTextures(`${bundleKey}/skin.light`, composedLight);
    if (defaultKeys) {
      const keyed = await applyVarietyKeys(root, lightCharacter, defaultKeys, "skin.light");
      lightCharacter = keyed.glb;
      variety.transfers["skin.light"] = keyed.transfer;
    }

    // Hair: static items on the `head.hair` socket. #336: T_Hair_1 and T_Hair_2 are per-mesh bakes with different UV
    // layouts, so a style only ever uses its own pack; both variant names (D2) stay and carry it. A style with a crown
    // (`look.crowns`) gets that style's cap merged into the same entry, each part with its own pack.
    const hairEntry = (style: string) => ({ archive: UBC, path: `${UBC_HAIR_DIR}/${style}.gltf` });
    const importHair = async (style: string) => {
      const crown = (look.crowns as Record<string, string>)[style];
      if (!crown) return importGltf(hairEntry(style));
      const entries = [hairEntry(style), hairEntry(crown)];
      const sources = await Promise.all(entries.map(async (entry) => {
        const gltfId = memberId(entry), first = await member(gltfId);
        const json = JSON.parse((await resolveAssetObject(root, first)).toString("utf8"));
        const buffer = new Uint8Array(await resolveAssetObject(root, await member(resourceId(UBC, gltfId, json.buffers[0].uri))));
        const images = await Promise.all(json.images.map((image: Json) => member(resourceId(UBC, gltfId, image.uri))));
        return { first, json, buffer, images, imageUris: json.images.map((image: Json) => image.uri as string) };
      }));
      const bufferUri = `${style}_${crown}.bin`;
      const merged = mergeStaticGltfJson(sources, bufferUri);
      const { first } = sources[0]!;
      const source = (await storeAssetObject(root, { bytes: Buffer.from(JSON.stringify(merged.json)), kind: first.kind, mediaType: first.mediaType })).asset;
      const buffer = (await storeAssetObject(root, { bytes: Buffer.from(merged.buffer), kind: "buffer", mediaType: "application/octet-stream" })).asset;
      return single(await cachedImport(root, { inputs: { source, resources: [buffer, ...sources.flatMap(({ images }) => images)] },
        parameters: { resourceUris: [bufferUri, ...sources.flatMap(({ imageUris }) => imageUris)], policy: POLICY } }));
    };
    const hair: { key: string; style: string; variants: Record<string, AssetRef>; chains?: SecondaryChain[] }[] = [];
    // #517: the male figure's hair and beards are the hair kit's pieces (hair-kit, docs/hair-kit.md), which mmorpg
    // wears (mmorpg#677); his bundle no longer carries its own. The female figure keeps her pack hairstyles.
    for (const style of figure === "male" ? [] : look.hair) {
      const imported = await importHair(style);
      const variants: Record<string, AssetRef> = {};
      for (const number of [1, 2] as const) variants[`hair-${number}`] = await resizeTextures(`${hairKey(style)}/hair-${number}`, imported);
      hair.push({ key: hairKey(style), style, variants });
    }
    const hairMaterials = async (asset: AssetRef) => (await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, asset)))).getRoot().listMaterials().map((material) => material.getName());
    // #117: the soldier and knight outfit variants and their rigid armour entries; #376: the resident outfits.
    // #846: the generic body wears no outfit; the clothing kits dress it.
    const outfits: Json[] = product === "body" ? [] : [{ id: "outfit.archer", variant: RANGER_BUNDLE_VARIANT, label: "Archer" }];
    const kits: { kit: ArmorOutfitKit; variants: { variant: string; character: AssetRef }[]; plates: AssetRef; cloth: AssetRef; fitTarget: AssetRef; observations: Json[] }[] = [];
    let headSkins: AssetRef | undefined;
    // The Peasant-based outfits: male kits (#117 Q8 onward) and female tanner (#378), both with fitted physique keys.
    // Grey skin and painted head skins stay male-only.
    const male = figure === "male";
    {
      log("outfits: Peasant base and fitted armour (#117)");
      const peasantOutfit = RANGER_PEASANT_OUTFITS[figure];
      const peasant = await importGltf(peasantOutfit);
      // #301: the Light skin too; the Peasant outfit's skin texture is the same derived Light texture as the Ranger's.
      // (The female Peasant outfit shows no skin, so only its head changes.)
      const peasantLight = await importGltf(peasantOutfit, { [look.skinLight.outfitUri]: regularLight });
      // The generic body (#846) is its own fit target: its hair keys follow the body itself.
      const fitTarget = product === "body" ? composed : single(await cachedCompose(root, { inputs: { skeleton: peasant, parts: [head] }, parameters: { policy: POLICY } }));
      const peasantMeshes = (await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, peasant)))).getRoot().listMeshes().map((mesh) => mesh.getName());
      const { jointNames } = JSON.parse((await resolveAssetObject(root, targetRig)).toString("utf8"));
      // #379: the Necromancer's pale grey skin: the Light body and outfit skin textures desaturated and lifted toward a
      // cool grey (luminance only, so the painted shading stays).
      let peasantGrey: AssetRef | undefined, headGrey: AssetRef | undefined;
      if (male && product === "ranger") {
      log("grey skin textures for the Necromancer (#379)");
      const greyed = async (image: Rgba8Image) => {
        const grey = new Uint8Array(image.pixels.length);
        for (let index = 0; index < image.pixels.length; index += 4) {
          const luminance = 0.299 * image.pixels[index]! + 0.587 * image.pixels[index + 1]! + 0.114 * image.pixels[index + 2]!;
          const lifted = 46 + luminance * 0.74;
          grey[index] = Math.round(lifted * 0.96);
          grey[index + 1] = Math.round(lifted * 0.99);
          grey[index + 2] = Math.min(255, Math.round(lifted * 1.05));
          grey[index + 3] = image.pixels[index + 3]!;
        }
        const raw = (await storeAssetObject(root, { bytes: encodeRgba8Image({ width: image.width, height: image.height, pixels: grey }), kind: "image", mediaType: RGBA8_IMAGE_MEDIA_TYPE })).asset;
        return single(await cachedImageEncodePng(root, { inputs: { source: raw }, parameters: { compressionLevel: 9 } }));
      };
      peasantGrey = await importGltf(peasantOutfit, { [look.skinLight.outfitUri]: await greyed({ width: regular.width, height: regular.height, pixels }) });
      const bodyGreyGlb = await importGltf(shape.body, { [look.skinLight.body.uri]: await greyed(light) });
      const headGreyBase = single(await cachedSubset(root, { inputs: { source: bodyGreyGlb }, parameters: { ...RANGER_HEAD_RECIPE, keepMeshes: [...shape.headMeshes] } }));
      headGrey = (await applyFaceVariants(root, headGreyBase, face.authored)).glb;
      }
      // A parallel step (#427) records its variety observations and transfers in its own part; the parts merge in
      // declared order, so lineage.json keeps its key order.
      const mergeVariety = ({ transfers, ...observations }: Json) => {
        Object.assign(variety, observations);
        Object.assign(variety.transfers, transfers);
      };
      const fitKit = async (kit: ArmorOutfitKit) => {
        const kitVariety: Json = { transfers: {} };
        const bodyMorphScale = figure === "female" && kit === "knight" ? 0.35 : 1;
        log(`fit ${kit} armour (external.blender.script@1 armor recipe)`);
        const plates = await buildArmor(root, kit, "plates", fitTarget);
        const cloth = await buildArmor(root, kit, "cloth", fitTarget);
        const pieces: Json[] = [...plates.observations.pieces, ...cloth.observations.pieces];
        const hidden = [...new Set(pieces.flatMap((piece) => piece.hides as string[]))].sort();
        // The hidden-body-region list (Q12): base nodes a garment fully covers are left out of the variant.
        const variants: { variant: string; character: AssetRef; skin: string }[] = [];
        let kitKeys: Uint8Array | undefined;
        let kitChains: SecondaryChain[] = [];
        const skins: (readonly [string, AssetRef, AssetRef])[] = [["skin.dark", peasant, face.glb], ["skin.light", peasantLight, headLight],
          ...(ARMOR_GREY_SKIN_KITS.includes(kit) ? [["skin.grey", peasantGrey!, headGrey!] as const] : [])];
        for (const [skin, outfitSource, headPart] of skins) {
          const base = hidden.length === 0 ? outfitSource : single(await cachedSubset(root, {
            inputs: { source: outfitSource }, parameters: { keepJoints: ["root"], minWeight: 1, keepMeshes: peasantMeshes.filter((name) => !hidden.includes(name)), policy: POLICY },
          }));
          const composedKit = single(await cachedCompose(root, { inputs: { skeleton: base, parts: [headPart, cloth.glb] }, parameters: { policy: POLICY } }));
          const kitRig = single(await cachedExtract(root, { inputs: { source: composedKit }, parameters: { hipsJoint: RANGER_HIPS.target, policy: POLICY } }), "rig");
          if (JSON.stringify(JSON.parse((await resolveAssetObject(root, kitRig)).toString("utf8")).jointNames) !== JSON.stringify(jointNames)) {
            throw new Error(`the ${kit} outfit's joints differ from the Ranger rig, so the clips cannot be shared`);
          }
          const variant = skin === "skin.dark" ? `outfit.${kit}` : `outfit.${kit}.${skin}`;
          await assertSameSkeleton(kitRig, variant);
          // Clips ship once, in `default`; the outfit plays them by joint name.
          let outfitCharacter = await resizeTextures(`${bundleKey}/${variant}`, composedKit);
          // #380: the outfit and its plates follow the age and build keys, authored once per kit (the skins share
          // the geometry).
          {
            if (!kitKeys) {
              log(`age and build keys on the ${kit} outfit and plates (adapters/blender/male_variety.py, #380)`);
              const authored = await authorVarietyKeys(root, `kit.${kit}`, { mode: "character", source: composedKit, items: plates.glb, figure,
                bodyMorphScale });
              kitKeys = authored.bytes;
              kitVariety[`kit.${kit}`] = authored.observations;
            }
            const keyed = await applyVarietyKeys(root, outfitCharacter, kitKeys, variant);
            outfitCharacter = keyed.glb;
            kitVariety.transfers[variant] = keyed.transfer;
            // #391: accessory chains on the loose garments; at rest they deform exactly as before.
            if (male && RANGER_OUTFIT_CHAINS[kit]) {
              const chained = await applySecondaryChains(root, outfitCharacter, RANGER_OUTFIT_CHAINS[kit]!);
              outfitCharacter = chained.glb;
              kitChains = chained.chains;
            }
          }
          variants.push({ variant, character: outfitCharacter, skin });
        }
        const variant = variants[0]!.variant;
        let keyedPlates = plates.glb;
        {
          const keyed = await applyVarietyKeys(root, plates.glb, kitKeys!, `armor.${kit}`);
          kitVariety.transfers[`armor.${kit}`] = keyed.transfer;
          keyedPlates = keyed.glb;
        }
        const garments = (cloth.observations.pieces as Json[]).map((piece) => ({ id: piece.node, slot: piece.slot, nodes: piece.nodes, hides: piece.hides }));
        const hood = garments.find((garment) => ARMOR_CLASS_HOODS.includes(garment.id));
        const outfit: Json = {
          id: variant, variant, label: ARMOR_KIT_LABELS[kit],
          skins: variants.map(({ variant: skinVariant, skin }) => ({ id: skin, variant: skinVariant })),
          base: { outfit: male ? "Male_Peasant" : "Female_Peasant", hidden },
          // #820: each piece names its equipment slot (adapters/blender/armor.py EQUIPMENT_SLOTS), so a loot item maps to its pieces.
          armor: { entry: `armor.${kit}`, pieces: (plates.observations.pieces as Json[]).map((piece) => ({ node: piece.node, socket: `${String(piece.joint).toLowerCase()}.armor`, slot: piece.slot, hides: piece.hides })) },
          garments,
          // #630: the armored exterior remains continuous without adding every full-strength body field at corners.
          ...(bodyMorphScale !== 1 ? { physiqueFit: { mode: "bounded-exterior", bodyMorphScale, headMorphScale: 1 } } : {}),
          // #379: a class hood is part of the outfit; it shows as the `outfit.hood` part and hides the hair.
          ...(hood ? { hood: hood.id } : {}),
          ...(kitChains.length ? { secondary: kitChains } : {}),
          ...(ARMOR_FACTION_KITS.includes(kit) ? { faction: { materials: [ARMOR_FACTION.material], defaultBaseColorFactor: [...ARMOR_FACTION.default, 1] } } : {}),
          ...(cloth.observations.classTrim ? { classTrim: { materials: [ARMOR_CLASS_MATERIAL], defaultBaseColorFactor: cloth.observations.classTrim } } : {}),
        };
        return { record: { kit, variants, plates: keyedPlates, cloth: cloth.glb, fitTarget, observations: pieces }, outfit, variety: kitVariety };
      };
      // The kits fit in parallel (#427); their entries and outfits keep the declared kit order.
      for (const fitted of await Promise.all((product === "body" ? [] : RANGER_OUTFIT_KITS[figure]).map((kit) => pool(() => fitKit(kit))))) {
        kits.push(fitted.record);
        outfits.push(fitted.outfit);
        mergeVariety(fitted.variety);
      }
      // #380: the pack hairstyles follow the build keys (their textures share the geometry, so one authoring each).
      {
      // Each pack hairstyle is keyed on its own (in parallel, #427); its variants keep their order.
      const hairKeys = await Promise.all(hair.map((item) => pool(async () => {
        log(`build keys on ${item.key} (adapters/blender/male_variety.py, #380)`);
        const authored = await authorVarietyKeys(root, item.key, { mode: "item", source: item.variants["hair-1"]!, body: fitTarget, figure });
        const part: Json = { [item.key]: authored.observations, transfers: {} };
        for (const [name, asset] of Object.entries(item.variants)) {
          const keyed = await applyVarietyKeys(root, asset, authored.bytes, `${item.key}/${name}`);
          item.variants[name] = keyed.glb;
          part.transfers[`${item.key}/${name}`] = keyed.transfer;
        }
        return part;
      })));
      hairKeys.forEach(mergeVariety);
      }
      if (male) {
      // #380: the painted head skins (middle-aged, aged, weathered, stubble) of the Dark and Light heads.
      log("paint the head skins (external.blender.script@1 skin overlays recipe, #380)");
      const skins = await buildHeadSkins(root, composedFace, composedLight);
      variety.headSkins = skins.observations;
      const importedSkins = single(await cachedImport(root, { inputs: { source: skins.glb }, parameters: { policy: POLICY } }));
      headSkins = await resizeTextures(VARIETY_HEAD_SKIN_ENTRY, importedSkins);
      }
    }
    // #854: iris colours and overlay marks (freckles, wrinkles, scars) for every skin, in the head's UV layout.
    let complexion: AssetRef | undefined;
    if (faceCustomization) {
      log("paint the iris colours and complexion overlays (adapters/blender/face_complexion.py, #854)");
      const painted = await buildFaceComplexion(root, head, bundleKey);
      variety.complexion = painted.observations;
      complexion = await resizeTextures(FACE_COMPLEXION_ENTRY, single(await cachedImport(root, { inputs: { source: painted.glb }, parameters: { policy: POLICY } })));
    }
    const characterDocument = await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, character)));
    const eyebrowMaterials = characterDocument.getRoot().listNodes().filter((node) => node.getName() === look.eyebrows && node.getMesh())
      .flatMap((node) => node.getMesh()!.listPrimitives().map((primitive) => primitive.getMaterial()?.getName() ?? ""));
    const descriptor = {
      schema: "humanoid-appearance-v1", character: bundleKey,
      skins: [
        { id: "skin.dark", variant: RANGER_BUNDLE_VARIANT, label: "Dark" },
        { id: "skin.light", variant: "skin.light", label: "Light", ...(product === "body" ? {} : { derived: { "outfit-skin": transfer } }) },
      ],
      // #379: the class hoods are the same part, so a hairstyle that needs the hood off hides under them too.
      parts: product === "body" ? [] : [{ id: "outfit.hood", nodes: [look.hood, ...(figure === "male" ? ARMOR_CLASS_HOODS : [])], defaultVisible: true }],
      // #846: the generic body's regions, one node each, so a garment hides the ones it covers.
      ...(product === "body" ? { bodyRegions: BODY_REGIONS.map(({ id }) => ({ id, node: bodyRegionNode(id) })), clothingKits: [{ release: "humanoid-clothing" }] } : {}),
      // #517: the male figure wears the hair kit's hairstyles and beards (their ids are the option ids the presets use).
      ...(figure === "male" ? { hairKit: { release: "hair-kit", provides: ["hair", "facialHair"] } } : {}),
      // #517: the held items and the headwear entries the `headwear` list names are the humanoid-equipment kit's.
      equipmentKit: { release: "humanoid-equipment" },
      ...(hair.length ? { hair: await Promise.all(hair.map(async ({ key, style, variants, chains }) => ({
        id: key, entry: key, socket: "head.hair", source: style,
        ...(chains?.length ? { secondary: chains } : {}),
        textures: Object.keys(variants).map((id) => ({ id, variant: id })),
        // #380: the tied style's leather tie keeps its colour.
        tintMaterials: (await hairMaterials(variants["hair-1"]!)).filter((name) => name.startsWith("MI_Hair")),
        ...(product === "body" ? {} : { requires: { "outfit.hood": false } }),
      }))) } : {}),
      tints: Object.entries(RANGER_HAIR_TINTS).map(([id, color]) => ({ id: `tint.${id}`, baseColorFactor: [...color, 1], texture: "hair-1" })),
      eyebrows: { nodes: [look.eyebrows], tintMaterials: [...new Set(eyebrowMaterials)].sort(), followsHairTint: true },
      outfits,
      ...(figure === "male" ? { headwear: rangerHeadwearAppearance() } : {}),
      // #376: one complete look per named Greyhaven resident (mmorpg#418).
      // #379: and one starter look per mmorpg class.
      // #378: the female figure's resident (Tanner Hilda Brook).
      presets: (product === "body" ? [] : rangerPresets(figure)).map((preset) => ({ ...preset, ...(preset.faction ? { faction: [...preset.faction, 1] } : {}) })),
      // #348: face, eyes, nose and mouth options as morph weights on every full-detail character variant.
      face: {
        ...faceAppearance({
          nodes: FACE_MORPH_NODES[figure],
          variants: [RANGER_BUNDLE_VARIANT, "skin.light", ...kits.flatMap((kit) => kit.variants.map(({ variant }) => variant))],
        }),
        // #854: the continuous controls (paired targets on the same nodes) and the whole-face presets.
        ...(faceCustomization ? faceControlsAppearance(figure) : {}),
      },
      // #854: continuous skin tone, iris colours and the overlay marks of the `skin.complexion` entry.
      ...(complexion ? { complexion: faceComplexionAppearance({
        eyeMaterial: materialOf(characterDocument, "Eyes"), headMaterial: materialOf(characterDocument, FACE_MORPH_NODES[figure][0]),
        skinTones: { skin: "skin.light", materials: figure === "male" ? VARIETY_SKIN_MATERIALS : [materialOf(characterDocument, FACE_MORPH_NODES.female[0])], tones: VARIETY_SKIN_TONES },
      }) } : {}),
      // #380: ages, builds, heights, skin tones and the painted head skins.
      ...(figure === "male" ? varietyAppearance({
        variants: [RANGER_BUNDLE_VARIANT, "skin.light", ...kits.flatMap((kit) => kit.variants.map(({ variant }) => variant))],
        entries: [...kits.map((kit) => `armor.${kit.kit}`), ...hair.map((item) => item.key)],
        head: FACE_MORPH_NODES.male[0], eyebrows: look.eyebrows,
      }) : {}),
      ...(figure === "female" ? {
        builds: varietyAppearance({ variants: [RANGER_BUNDLE_VARIANT, "skin.light", ...kits.flatMap((kit) => kit.variants.map(({ variant }) => variant))],
          entries: [...kits.map((kit) => `armor.${kit.kit}`), ...hair.map((item) => item.key)],
          head: FACE_MORPH_NODES.female[0], eyebrows: look.eyebrows }).builds,
        heights: { min: .91, max: 1.09, default: 1, apply: "uniform root scale" },
        // #855: her skin tones and ages (the age keys she carries, with the wrinkle overlay instead of painted skins).
        ...(complexion ? {
          skinTones: { skin: "skin.light", materials: [materialOf(characterDocument, FACE_MORPH_NODES.female[0])], tones: VARIETY_SKIN_TONES.map((tone) => ({ ...tone, baseColorFactor: [...tone.baseColorFactor] })) },
          ages: overlayAgesAppearance({ ages: VARIETY_AGES, variants: [RANGER_BUNDLE_VARIANT, "skin.light"], head: FACE_MORPH_NODES.female[0], eyebrows: look.eyebrows }),
        } : {}),
      } : {}),
      stature: { meters: round4(statureMeters), ofMale: round4(statureMeters / maleStature),
        apply: "the rest height, hood off; fit every figure with one scale (collision height over the man's stature) so ofMale is kept" },
      physique: physiqueAppearance(figure,
        [RANGER_BUNDLE_VARIANT, "skin.light", ...kits.flatMap((kit) => kit.variants.map(({ variant }) => variant))],
        [...kits.map((kit) => `armor.${kit.kit}`), ...hair.map((item) => item.key)]),
      // #391: accessory chains are listed under `outfits[].secondary`, `hair[].secondary` and
      // `facialHair.options[].secondary`.
    };
    validateAppearancePresets(descriptor, product === "body" ? [] : rangerPresets(figure));
    const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: "humanoid-appearance", mediaType: "application/json" })).asset;
    return { light: lightCharacter, hair, descriptor: descriptorAsset, transfer, composedLight, kits, headSkins, complexion };
  };
  const descriptorPath = figure === "female" ? RANGER_FEMALE_SOCKETS_DESCRIPTOR : RANGER_SOCKETS_DESCRIPTOR;
  if (descriptorPath) {
    log(`attach ${descriptorPath} as '${RANGER_SOCKETS_ATTACHMENT}'`);
    const socketBytes = await figureSockets(figure, sources);
    // The generic body (#846) has the Ranger's sockets under its own character key.
    const descriptor = product === "body"
      ? Buffer.from(`${canonicalJson({ ...JSON.parse(socketBytes.toString("utf8")), character: bundleKey })}\n`) : socketBytes;
    const { jointNames } = JSON.parse((await resolveAssetObject(root, targetRig)).toString("utf8"));
    validateHumanoidSocketDescriptor(JSON.parse(descriptor.toString("utf8")), { joints: jointNames });
    sockets = (await storeAssetObject(root, { bytes: descriptor, kind: "humanoid-sockets", mediaType: "application/json" })).asset;
    selections[0]!.attachments = [{ name: RANGER_SOCKETS_ATTACHMENT }];
    attachments.push(sockets);
    {
      log("appearance: Light skin variant, hairstyles and the appearance descriptor (#116)");
      appearance = await buildAppearance();
      selections.push({ key: bundleKey, variant: "skin.light" });
      assets.push(appearance.light);
      for (const hair of appearance.hair) for (const [variant, asset] of Object.entries(hair.variants)) {
        selections.push({ key: hair.key, variant });
        assets.push(asset);
      }
      for (const kit of appearance.kits) {
        for (const { variant, character: outfitCharacter } of kit.variants) {
          selections.push({ key: bundleKey, variant });
          assets.push(outfitCharacter);
        }
        selections.push({ key: `armor.${kit.kit}`, variant: RANGER_BUNDLE_VARIANT });
        assets.push(kit.plates);
      }
      if (appearance.headSkins) {
        selections.push({ key: VARIETY_HEAD_SKIN_ENTRY, variant: RANGER_BUNDLE_VARIANT });
        assets.push(appearance.headSkins);
      }
      if (appearance.complexion) {
        selections.push({ key: FACE_COMPLEXION_ENTRY, variant: RANGER_BUNDLE_VARIANT });
        assets.push(appearance.complexion);
      }
      selections[0]!.attachments.push({ name: RANGER_APPEARANCE_ATTACHMENT });
      attachments.push(appearance.descriptor);
    }
    {
      log(`measure clip motion and attach '${RANGER_CLIPS_ATTACHMENT}'`);
      clipMotion = await rangerClipMotion(root, { character, targetRig, clips, roles: true });
      selections[0]!.attachments.push({ name: RANGER_CLIPS_ATTACHMENT });
      attachments.push(clipMotion);
    }
  }

  log(`export gltf-resources-v1 bundle (asset.bundle@4, ${selections.map((selection) => `${selection.key}/${selection.variant}`).join(", ")})`);
  // #517: fewer draw calls. Each character variant's parts that share a material and that the appearance never
  // addresses by name (src/skinned-part-merge.ts) join into one primitive, keeping their skinning, colours and morph
  // targets: the archer draws 6 times instead of 13, a Peasant-based outfit 1–3 times fewer.
  const partMerges: Record<string, string[][]> = {};
  if (appearance) {
    const descriptor = JSON.parse((await resolveAssetObject(root, appearance.descriptor)).toString("utf8"));
    const io = new NodeIO();
    for (const [index, selection] of selections.entries()) {
      if (selection.key !== bundleKey) continue;
      const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, assets[index]!)));
      const { merged } = await mergeSkinnedParts(document, { keep: variantKeep(descriptor, selection.variant) });
      if (!merged.length) continue;
      partMerges[`${bundleKey}/${selection.variant}`] = merged;
      assets[index] = (await storeAssetObject(root, { bytes: Buffer.from(await io.writeBinary(document)), kind: assets[index]!.kind, mediaType: "model/gltf-binary" })).asset;
    }
    log(`merge same-material parts (${Object.keys(partMerges).length} character variants)`);
  }
  // #775: the clips ship as one entry per clip download family, `<key>.clips/<family>` (the skeleton and that family's
  // clips), and `default` carries none. With every clip on `default`, its glTF JSON grew with each family until it
  // outgrew the bundle's 8 MiB budget (a structural limit of gltf-resources-v1); one family stays far below it.
  // pack-downloads joins the families onto the skeleton again for the same `<key>.clips.glb` and family downloads.
  // #711: within a family, one accessor per repeated key-time or rest-pose track. Lossless: same channels and keys.
  {
    const io = new NodeIO();
    const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, assets[0]!)));
    const problems = clipFamilyProblems(document.getRoot().listAnimations().map((animation) => animation.getName()), RANGER_CLIP_DOWNLOADS);
    if (problems.length) throw new Error(`the clip downloads do not split the Ranger's clips: ${problems.join("; ")}`);
    for (const { family, clips: names } of RANGER_CLIP_DOWNLOADS) {
      const clips = keepClips(stripToClips(cloneDocument(document)), new Set(names));
      await clips.transform(prune({ keepLeaves: true }), dedup({ propertyTypes: [PropertyType.ACCESSOR] }));
      log(`clip family entry ${clipFamilyEntryKey(bundleKey)}/${family} (${names.length} clips, ${clips.getRoot().listAccessors().length} accessors)`);
      selections.push({ key: clipFamilyEntryKey(bundleKey), variant: family });
      assets.push((await storeAssetObject(root, { bytes: Buffer.from(await io.writeBinary(clips)), kind: assets[0]!.kind, mediaType: "model/gltf-binary" })).asset);
    }
    for (const animation of document.getRoot().listAnimations()) {
      for (const channel of animation.listChannels()) channel.dispose();
      for (const sampler of animation.listSamplers()) sampler.dispose();
      animation.dispose();
    }
    await document.transform(prune({ propertyTypes: [PropertyType.ACCESSOR] }));
    assets[0] = (await storeAssetObject(root, { bytes: Buffer.from(await io.writeBinary(document)), kind: assets[0]!.kind, mediaType: "model/gltf-binary" })).asset;
  }
  // #517: the bundle ships KTX2 textures like every kit (docs/kit-standard.md#textures). They are encoded per slot
  // exactly as the per-entry downloads always were (`textureEncoding`, pack-downloads.ts), which pass them through.
  log("encode every texture as KTX2 (ktx create, the per-entry download encodings)");
  const delivered = await withKtx2Cache("ranger", async (cache) => {
    const out: AssetRef[] = [];
    for (const asset of assets) out.push(await ktx2Asset(root, asset, cache, { slotEncoding: textureEncoding }));
    return out;
  });
  const bundleDir = path.join(root, "bundle");
  await exportAssetBundle(root, bundleDir, {
    parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections },
    inputs: { assets: delivered, attachments },
  });
  const tarPath = path.join(root, `${bundleKey}.tar`);
  // #516: a merge that leaves the Blender backend, recipes and their inputs alone reuses every Blender step.
  const cacheNow = generationCacheStatistics();
  log(`generation cache: ${cacheNow.hits - cacheAtStart.hits} generation steps reused, ${cacheNow.misses - cacheAtStart.misses} run (${process.env.ASSET_TOOLING_GENERATION_CACHE_DIR ?? "per-step workspaces"})`);
  const operationsNow = operationCacheStatistics();
  log(`operation cache: ${operationsNow.hits - operationsAtStart.hits} operations reused, ${operationsNow.misses - operationsAtStart.misses} run`);
  log("pack release tar (scripts/pack-asset-bundle.ts)");
  const pack = Bun.spawnSync(["bun", path.join(REPOSITORY_ROOT, "scripts/pack-asset-bundle.ts"), bundleDir, tarPath], { stdout: "pipe", stderr: "pipe" });
  if (pack.exitCode !== 0) throw new Error(`pack-asset-bundle failed: ${pack.stderr.toString()}`);
  const packed = JSON.parse(pack.stdout.toString());
  // The consumer pin is the tar's own content-only export.ref.json (docs/asset-bundles.md).
  const refEntry = readAssetBundleTar(await readFile(tarPath)).find((entry) => entry.path === ASSET_BUNDLE_REF_FILE);
  if (!refEntry) throw new Error(`packed tar has no ${ASSET_BUNDLE_REF_FILE}`);
  const exportRefPath = path.join(root, ASSET_BUNDLE_REF_FILE);
  await writeFile(exportRefPath, refEntry.bytes);
  return {
    bundleDir, tar: tarPath, tarSha256: packed.sha256 as string, tarByteLength: packed.byteLength as number,
    exportRef: JSON.parse(Buffer.from(refEntry.bytes).toString("utf8")) as Json, exportRefPath,
    lineage: {
      figure,
      processor: { repository: processor.repository, revision: processor.revision },
      outfit, body, head, composed, targetRig, sourceRigs, libraries: loaded, animated,
      clips: clips.map(({ name, library, source, retargeted, observations }) => ({ name, library, source, retargeted, observations })),
      sockets, socketsDescriptor: descriptorPath, partMerges,
      // The parallel steps (#427) resize in the order they finish; sorted, lineage.json repeats (#440).
      character, textures: Object.fromEntries(Object.entries(textures).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))), texturePolicy: RANGER_TEXTURE_POLICY,
      clipMotion,
      face: { head: face.glb, composed: composedFace, observations: face.observations },
      appearance: appearance && { light: appearance.light, composedLight: appearance.composedLight, transfer: appearance.transfer, hair: appearance.hair, descriptor: appearance.descriptor, kits: appearance.kits, headSkins: appearance.headSkins },
      variety,
    },
  };
}

function parseArguments(args: string[]) {
  const options: Record<string, string> = {};
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index], value = args[index + 1];
    if (!["--processor-checkout", "--out", "--figure", "--cache-dir"].includes(flag!) || !value) return undefined;
    options[flag!.slice(2)] = value;
  }
  if (options.figure !== undefined && !Object.hasOwn(RANGER_FIGURES, options.figure)) return undefined;
  const figure = (options.figure ?? "male") as RangerFigure;
  return options["processor-checkout"] && options.out
    ? { processorCheckout: options["processor-checkout"], outDir: options.out, figure, cacheDir: options["cache-dir"] }
    : undefined;
}

if (import.meta.main) {
  const parsed = parseArguments(process.argv.slice(2));
  if (!parsed) {
    console.error("Usage: bun scripts/build-ranger-character.ts --processor-checkout <absolute 3d-lab checkout> --out <directory> [--figure male|female] [--cache-dir <directory>]");
    process.exit(2);
  }
  const { cacheDir, ...options } = parsed;
  // #516: the generation cache outlives --out (default .asset-tooling/cache, or ASSET_TOOLING_GENERATION_CACHE_DIR).
  useSharedGenerationCache(cacheDir);
  try {
    const result = await buildRangerCharacter({ ...options, log: (line) => console.error(`[ranger] ${line}`) });
    await writeFile(path.join(path.resolve(options.outDir), "lineage.json"), `${JSON.stringify(result.lineage, null, 2)}\n`);
    console.log(JSON.stringify({ bundle: result.bundleDir, tar: result.tar, tarSha256: result.tarSha256, tarByteLength: result.tarByteLength, exportRef: result.exportRef, exportRefPath: result.exportRefPath }, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
