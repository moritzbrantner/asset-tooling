// The humanoid clothing library (#846, docs/humanoid-clothing.md): every garment and plate the generic bodies wear, one
// piece per item, each fitted once to the one humanoid rig and its two bodies. This module is the library's data: the
// pieces, the shared material channels loot tints, and the starter loadouts (the Ranger figures' outfits as lists of
// pieces and tints). scripts/build-humanoid-clothing.ts builds it; nothing here touches Blender.
import type { ArmorClassKit } from "../src/armor-recipes.js";
import { dyedAtlasOf, hsv } from "../src/dyed-atlas.js";
import type { BodyRegion } from "../src/humanoid-body-regions.js";
import type { Rgba8Image } from "../src/image-rgba8.js";
import type { RangerFigure } from "../src/ranger-figure.js";

/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const HUMANOID_CLOTHING_RELEASE = "humanoid-clothing";
export const HUMANOID_CLOTHING_TAR_NAME = "humanoid-clothing.kit.tar";
export const HUMANOID_CLOTHING_DESCRIPTOR_SCHEMA = "humanoid-clothing-library-descriptor-v1";
export const HUMANOID_CLOTHING_DESCRIPTOR_ATTACHMENT = "humanoid-clothing-descriptor";
export const humanoidClothingKey = (piece: string) => `humanoid-clothing.${piece}`;

/** The equipment slots (docs/armor-recipes.md#equipment-slots-and-tints-820, adapters/blender/armor.py EQUIPMENT_SLOTS). */
export const CLOTHING_SLOTS = ["helm", "chest", "overgarment", "shoulders", "arms", "gloves", "belt", "legs", "boots"] as const;
export type ClothingSlot = (typeof CLOTHING_SLOTS)[number];

/**
 * The shared, factor-only materials of the recipe-fitted pieces: the armour recipe's palette (`MATERIALS` in
 * adapters/blender/armor.py) folded into a few channels, so a colour is item data, not a material. A piece keeps one
 * material per channel it uses, named after the channel; its default base colour factor is the brightest colour the
 * recipe gave that channel on the piece, and a darker one (the Rogue's two-tone wraps, the flasks' two glasses) is
 * kept by scaling `COLOR_0` on its faces. `trim` is the class and faction colour.
 */
export const CLOTHING_CHANNELS = {
  cloth: ["robe.", "sleeve.", "jerkin.", "trousers.", "wool.", "shirt.", "tabard.", "wrap.", "mask", "gambeson", "linen", "smock", "habit", "skirt.", "coat."],
  leather: ["leather", "leather.", "bark", "rope"],
  metal: ["steel", "iron"],
  gold: ["gold", "sash.gold"],
  bone: ["bone", "antler"],
  glass: ["glass."],
  trim: ["class", "faction"],
} as const;
export type ClothingChannel = keyof typeof CLOTHING_CHANNELS;
/** The library channel of a recipe palette material (an exact name, or a family ending in a dot). */
export function clothingChannel(material: string): ClothingChannel {
  let best: [ClothingChannel, number] | undefined;
  for (const [channel, names] of Object.entries(CLOTHING_CHANNELS) as [ClothingChannel, readonly string[]][]) {
    for (const name of names) {
      const hit = name.endsWith(".") ? material.startsWith(name) : material === name;
      if (hit && (!best || name.length > best[1])) best = [channel, name.length];
    }
  }
  if (!best) throw new Error(`recipe material '${material}' has no clothing channel`);
  return best[0];
}

/** The textured outfit atlases' materials: painted as they are (`cloth`) and the tintable cloth (`dyed`). */
export const OUTFIT_MATERIALS = {
  ranger: { cloth: "ranger.cloth", dyed: "ranger.dyed" },
  peasant: { cloth: "peasant.cloth", dyed: "peasant.dyed" },
} as const;
export type OutfitSource = keyof typeof OUTFIT_MATERIALS;

/**
 * Pieces cut from a catalogued Quaternius outfit (docs/humanoid-sources.md): the meshes each figure's outfit makes the
 * piece of and the body regions each figure's piece covers. The Ranger pieces are the #848 Ranger kit's; the Peasant
 * outfit is what the recipe-fitted pieces were fitted over, so a loadout wears it in the slots its own pieces leave.
 */
export const OUTFIT_PIECES = [
  { id: "ranger.hood", label: "Ranger's hood", slot: "helm", source: "ranger", meshes: { male: ["Male_Ranger_Head_Hood"], female: ["Female_Ranger_Head_Hood"] }, hides: { male: [], female: [] }, hidesHair: true },
  { id: "ranger.tunic", label: "Ranger's tunic", slot: "chest", source: "ranger", meshes: { male: ["Male_Ranger_Body", "Male_Ranger_Arms"], female: ["Female_Ranger_Body", "Female_Ranger_Arms"] },
    hides: { male: ["torso", "upperarms", "forearms"], female: ["torso", "upperarms", "forearms"] } },
  { id: "ranger.pauldron", label: "Ranger's pauldron", slot: "shoulders", source: "ranger", meshes: { male: ["Male_Ranger_Acc_Pauldron"], female: ["Female_Ranger_Acc_Pauldrons"] }, hides: { male: [], female: [] } },
  { id: "ranger.bracers", label: "Ranger's bracers", slot: "arms", source: "ranger", meshes: { male: ["Male_Ranger_Arms_Bracer"], female: ["Female_Ranger_Arms_Bracer"] }, hides: { male: [], female: [] } },
  { id: "ranger.belts", label: "Ranger's belts", slot: "belt", source: "ranger", meshes: { male: ["Male_Ranger_Body_Belt_1", "Male_Ranger_Body_Belt_1.001"], female: ["Female_Ranger_Body_Belt_1", "Female_Ranger_Body_Belt_2"] }, hides: { male: [], female: [] } },
  { id: "ranger.trousers", label: "Ranger's trousers", slot: "legs", source: "ranger", meshes: { male: ["Male_Ranger_Legs"], female: ["Female_Ranger_Legs"] }, hides: { male: ["hips", "thighs"], female: ["hips", "thighs"] } },
  { id: "ranger.boots", label: "Ranger's boots", slot: "boots", source: "ranger", meshes: { male: ["Male_Ranger_Feet_Boots"], female: ["Female_Ranger_Feet"] }, hides: { male: ["shins", "feet"], female: ["shins", "feet"] } },
  // The man's Peasant shirt has short sleeves and leather wraps at the elbows over his bare forearms (the outfit's own
  // skin goes, so the body's forearms and hands show); the woman's is a leather bodice over linen sleeves and work gloves.
  { id: "peasant.shirt", label: "Peasant shirt", slot: "chest", source: "peasant", meshes: { male: ["Male_Peasant_Body", "Male_Peasant_Arms"], female: ["Female_Peasant_Body", "Female_Peasant_Arms"] },
    hides: { male: ["torso", "upperarms"], female: ["torso", "upperarms", "forearms", "hands"] } },
  { id: "peasant.trousers", label: "Peasant trousers", slot: "legs", source: "peasant", meshes: { male: ["Male_Peasant_Legs"], female: ["Female_Peasant_Legs"] }, hides: { male: ["hips", "thighs"], female: ["hips", "thighs"] } },
  { id: "peasant.boots", label: "Peasant boots", slot: "boots", source: "peasant", meshes: { male: ["Male_Peasant_Feet"], female: ["Female_Peasant_Feet"] }, hides: { male: ["shins", "feet"], female: ["shins", "feet"] } },
] as const satisfies readonly {
  id: string; label: string; slot: ClothingSlot; source: OutfitSource; meshes: Record<RangerFigure, readonly string[]>; hides: Record<RangerFigure, readonly BodyRegion[]>; hidesHair?: boolean;
}[];

/**
 * Pieces the armour recipe fits (adapters/blender/armor.py, docs/armor-recipes.md#class-starter-outfits-379), each cut
 * once from the recipe nodes of one kit (`from`). `also` names the other kits' nodes that are the same garment (the
 * build checks their geometry is identical), so their loadouts wear this piece with their own tints. A rigid piece
 * that rides a garment (the flasks on the bandolier, the tools on the apron, the sun on the tabard) is in that
 * garment's piece. `slot` defaults to the recipe's (#820).
 */
export const RECIPE_PIECES = [
  { id: "hood.deep", label: "Deep hood", from: "class.ranger", nodes: ["class.ranger.hood"] },
  { id: "hood.cowl", label: "Cowl hood", from: "class.rogue", nodes: ["class.rogue.hood"] },
  { id: "hood.peaked", label: "Peaked hood", from: "class.necromancer", nodes: ["class.necromancer.hood"] },
  { id: "mask.half", label: "Cloth half-mask", from: "class.rogue", nodes: ["class.rogue.mask"] },
  { id: "circlet.antler", label: "Antler circlet", from: "class.druid", nodes: ["class.druid.antler-circlet"] },
  { id: "goggles", label: "Goggles", from: "class.tinker", nodes: ["class.tinker.goggles"] },
  { id: "jerkin", label: "Jerkin", from: "class.ranger", nodes: ["class.ranger.jerkin"], also: [{ kit: "class.rogue", nodes: ["class.rogue.jerkin"] }] },
  { id: "robe", label: "Robe", from: "class.arcanist", nodes: ["class.arcanist.robe"],
    also: [{ kit: "class.cleric", nodes: ["class.cleric.robe"] }, { kit: "class.druid", nodes: ["class.druid.robe"] }] },
  { id: "robe.tattered", label: "Tattered robe", from: "class.necromancer", nodes: ["class.necromancer.robe"] },
  { id: "shirt.work", label: "Work shirt", from: "class.tinker", nodes: ["class.tinker.shirt"] },
  { id: "collar.high", label: "High collar", from: "class.arcanist", nodes: ["class.arcanist.collar"] },
  { id: "collar.beads", label: "Bone-bead collar", from: "class.necromancer", nodes: ["class.necromancer.bone-collar"] },
  { id: "cloak", label: "Hooded cloak, open at the chest", from: "class.ranger", nodes: ["class.ranger.cloak"] },
  { id: "sash", label: "Sash over the left shoulder", from: "class.ranger", nodes: ["class.ranger.sash"] },
  { id: "sash.right", label: "Sash over the right shoulder", from: "class.rogue", nodes: ["class.rogue.sash"] },
  { id: "cape", label: "One-shoulder cape", from: "class.rogue", nodes: ["class.rogue.cape"] },
  { id: "mantle", label: "Mantle", from: "class.arcanist", nodes: ["class.arcanist.mantle"] },
  { id: "mantle.tattered", label: "Tattered mantle", from: "class.necromancer", nodes: ["class.necromancer.mantle"] },
  { id: "mantle.leaves", label: "Bark mantle with leaves", from: "class.druid", nodes: ["class.druid.mantle"] },
  { id: "tabard.sun", label: "Sun tabard", from: "class.cleric", nodes: ["class.cleric.tabard", "class.cleric.sun"], slot: "overgarment" },
  { id: "apron.split", label: "Split work apron with hammer and tongs", from: "class.tinker", nodes: ["class.tinker.apron", "class.tinker.tools_l", "class.tinker.tools_r"], slot: "overgarment" },
  { id: "bandolier", label: "Bandolier with corked flasks", from: "class.tinker", nodes: ["class.tinker.bandolier", "class.tinker.flasks"], slot: "overgarment" },
  { id: "spikes.bone", label: "Bone shoulder spikes", from: "class.necromancer", nodes: ["class.necromancer.bone-spikes_l", "class.necromancer.bone-spikes_r"] },
  { id: "spaulders.gold", label: "Gold spaulders", from: "class.cleric", nodes: ["class.cleric.spaulder_l", "class.cleric.spaulder_r"] },
  { id: "sleeves", label: "Long sleeves", from: "class.ranger", nodes: ["class.ranger.sleeves"], also: [{ kit: "class.rogue", nodes: ["class.rogue.sleeves"] }] },
  { id: "sleeves.bell", label: "Bell sleeves", from: "class.arcanist", nodes: ["class.arcanist.sleeves"] },
  { id: "sleeves.tattered", label: "Tattered sleeves", from: "class.necromancer", nodes: ["class.necromancer.sleeves"] },
  { id: "sleeves.fitted", label: "Fitted sleeves", from: "class.cleric", nodes: ["class.cleric.sleeves"] },
  { id: "sleeves.frayed", label: "Frayed sleeves", from: "class.druid", nodes: ["class.druid.sleeves"] },
  { id: "sleeves.rolled", label: "Sleeves rolled to the elbow", from: "class.tinker", nodes: ["class.tinker.sleeves"] },
  { id: "bracers", label: "Leather bracers", from: "class.ranger", nodes: ["class.ranger.bracer_l", "class.ranger.bracer_r"] },
  { id: "wraps", label: "Two-tone forearm wraps", from: "class.rogue", nodes: ["class.rogue.wraps_l", "class.rogue.wraps_r"] },
  { id: "cuffs.gold", label: "Gold cuffs", from: "class.cleric", nodes: ["class.cleric.cuff_l", "class.cleric.cuff_r"] },
  { id: "belt", label: "Belt over a jerkin", from: "class.ranger", nodes: ["class.ranger.belt"], also: [{ kit: "class.rogue", nodes: ["class.rogue.belt"] }] },
  { id: "belt.robe", label: "Belt over a robe", from: "class.necromancer", nodes: ["class.necromancer.belt"], also: [{ kit: "class.druid", nodes: ["class.druid.belt"] }] },
  { id: "belt.robe.gold", label: "Gold belt over a robe", from: "class.cleric", nodes: ["class.cleric.belt"], also: [{ kit: "class.arcanist", nodes: ["class.arcanist.belt"] }] },
  { id: "clasp.skull", label: "Skull clasp", from: "class.necromancer", nodes: ["class.necromancer.skull-clasp"] },
  { id: "belt.satchel", label: "Belt with a satchel", from: "class.tinker", nodes: ["class.tinker.belt"] },
  { id: "trousers", label: "Straight work trousers", from: "class.ranger", nodes: ["class.ranger.trousers"],
    also: [{ kit: "class.rogue", nodes: ["class.rogue.trousers"] }, { kit: "class.tinker", nodes: ["class.tinker.trousers"] }] },
] as const satisfies readonly { id: string; label: string; from: ArmorClassKit; nodes: readonly string[]; also?: readonly { kit: ArmorClassKit; nodes: readonly string[] }[]; slot?: ClothingSlot }[];

/** The armour kits the recipe-fitted pieces come from, in mmorpg's class order. */
export const RECIPE_KITS = ["class.ranger", "class.arcanist", "class.necromancer", "class.rogue", "class.cleric", "class.druid", "class.tinker"] as const satisfies readonly ArmorClassKit[];

/** Every library piece id, in entry order. */
export const CLOTHING_PIECE_IDS: readonly string[] = [...OUTFIT_PIECES.map(({ id }) => id), ...RECIPE_PIECES.map(({ id }) => id)];

/**
 * The starter loadouts: the Ranger figures' outfits as lists of pieces (their tints come from what each was built
 * with). `outfit.archer` is the Ranger outfit; each class loadout is its kit's pieces and, in the slots the kit
 * leaves empty, the Peasant pieces it was fitted over.
 */
export const CLOTHING_LOADOUTS = [
  { id: "outfit.archer", label: "Archer", pieces: OUTFIT_PIECES.filter(({ source }) => source === "ranger").map(({ id }) => id) },
  { id: "outfit.peasant", label: "Peasant", pieces: OUTFIT_PIECES.filter(({ source }) => source === "peasant").map(({ id }) => id) },
  ...RECIPE_KITS.map((kit) => ({ id: `outfit.${kit}`, label: kit, kit })),
] as const;

/** The body regions a recipe garment covers, by what it is (`node` is the recipe's garment name). */
export function garmentHides(node: string): BodyRegion[] {
  const part = node.split(".").pop()!;
  if (node === "class.tinker.sleeves") return ["upperarms"];
  if (/^(robe|jerkin|shirt|gambeson|smock|habit|coat)$/.test(part)) return ["torso"];
  if (part === "sleeves") return ["upperarms", "forearms"];
  if (part === "trousers") return ["hips", "thighs"];
  return [];
}

/**
 * The green cloth of the Ranger atlas: texels whose hue is green (75°–170°) and that are saturated (HSV saturation over
 * 0.3) and not black, as neutral shading (src/dyed-atlas.ts), with the factor that gives the painted green back.
 */
export function rangerDyedAtlas(image: Rgba8Image) {
  return dyedAtlasOf(image, (r, g, b) => {
    const { hue, saturation, value } = hsv(r, g, b);
    return value >= .04 && saturation >= .3 && hue >= 75 && hue <= 170;
  }, "Ranger");
}

/**
 * The undyed linen of the Peasant atlas (the man's shirt, the woman's sleeves): light, warm and barely saturated texels
 * (HSV value over 0.45, saturation 0.06–0.35, hue 25°–75°), as neutral shading, with the factor that gives the painted
 * linen back.
 */
export function peasantDyedAtlas(image: Rgba8Image) {
  return dyedAtlasOf(image, (r, g, b) => {
    const { hue, saturation, value } = hsv(r, g, b);
    return value > .45 && saturation >= .06 && saturation <= .35 && hue >= 25 && hue <= 75;
  }, "Peasant");
}
/** Each atlas's dye rule and how many of a triangle's centroid and corners must be on the dyed cloth to dye it. */
export const OUTFIT_DYES = {
  // #848: ties go to the cloth as painted.
  ranger: { atlas: "T_Ranger_BaseColor.png", dye: rangerDyedAtlas, votes: 3 },
  // Any corner on the linen: a triangle left painted over the neutral texels would show them white.
  peasant: { atlas: "T_Peasant_BaseColor.png", dye: peasantDyedAtlas, votes: 1 },
} as const;
