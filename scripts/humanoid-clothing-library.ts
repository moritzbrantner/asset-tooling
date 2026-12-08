// The humanoid garment library (#846, mmorpg#1338, docs/humanoid-clothing.md): its three independent axes, as data.
// - Meshes: garment shapes, each fitted once to the one humanoid rig and both generic bodies, with material zones (each
//   in one material family, tinted through one tint channel) and the body regions they hide.
// - Textures: reusable tileable surfaces, one layer each in their family's texture array; any zone of a family can wear
//   any texture of it.
// - Colours: a shared palette of tints, applied through a zone's tint channel.
// What a character wears (a mesh, a texture per zone and colours) is item data in the game, not part of the library.
// scripts/build-humanoid-clothing.ts builds it; nothing here touches Blender.
import type { BodyRegion } from "../src/humanoid-body-regions.js";
import type { RangerFigure } from "../src/ranger-figure.js";
import type { GarmentReshape } from "./garment-reshape.ts";

/** One rolling release (Atlas Decision 7.1.5), never numbered. */
export const HUMANOID_CLOTHING_RELEASE = "humanoid-clothing";
export const HUMANOID_CLOTHING_TAR_NAME = "humanoid-clothing.kit.tar";
export const HUMANOID_CLOTHING_DESCRIPTOR_SCHEMA = "humanoid-garment-library-v1";
export const HUMANOID_CLOTHING_DESCRIPTOR_ATTACHMENT = "humanoid-clothing-descriptor";
export const garmentMeshKey = (mesh: string) => `humanoid-clothing.${mesh}`;
export const familyTexturesKey = (family: string) => `humanoid-clothing.textures.${family}`;
export const TEXTURES_VARIANT = "default";
/** Texture layer edge, in pixels (base colour and normal map). */
export const TEXTURE_SIZE = 512;

/** The equipment slots (docs/armor-recipes.md#equipment-slots-and-tints-820). */
export const GARMENT_SLOTS = ["helm", "chest", "overgarment", "shoulders", "arms", "gloves", "belt", "legs", "boots"] as const;
export type GarmentSlot = (typeof GARMENT_SLOTS)[number];

/**
 * The material families, each one texture array set (base colour and normal map) and one draw once a character's
 * garments are merged (mmorpg#1338).
 */
export const GARMENT_FAMILIES = [
  { id: "cloth" },
  { id: "leather" },
  { id: "metal" },
] as const;
export type GarmentFamily = (typeof GARMENT_FAMILIES)[number]["id"];

/**
 * The material zones a garment mesh's faces are in, each sampling a texture of its family and tinted through its own
 * tint channel, so an item picks a texture and a colour per zone (#846 owner review: trim and lining that vary on their
 * own). The Quaternius meshes have only the first three, read from their painting; the commoner meshes
 * (adapters/blender/commoner_garments.py) model the others. A zone's material is named after it.
 */
export const GARMENT_ZONES = [
  { id: "cloth", family: "cloth", tint: 1, label: "The garment's main cloth" },
  { id: "leather", family: "leather", tint: 2, label: "Leather: straps, laces, uppers" },
  { id: "metal", family: "metal", tint: 3, label: "Metal: buckles, eyelets, studs" },
  { id: "trim", family: "cloth", tint: 4, label: "Trim: collars, cuffs, hem bands, waistbands, ties, seams" },
  { id: "lining", family: "cloth", tint: 5, label: "Lining: the facings turned inside at hems, cuffs and necks, turned-back cuffs" },
  { id: "patch", family: "cloth", tint: 6, label: "Sewn-on patches and pockets" },
  { id: "sole", family: "leather", tint: 7, label: "Soles and welts" },
] as const satisfies readonly { id: string; family: GarmentFamily; tint: number; label: string }[];
export type GarmentZone = (typeof GARMENT_ZONES)[number]["id"];

/**
 * The textures, in each family's array order: tileable surfaces painted by adapters/blender/garment_textures.py (the
 * resident clothing recipe's tile painters, #560), neutral in colour, with how many metres one tile covers on a garment
 * and the family's roughness and metalness.
 */
export const GARMENT_TEXTURES = [
  { id: "wool", family: "cloth", label: "Twill wool", metresPerTile: .7, roughness: .92, metallic: 0 },
  { id: "wool.poor", family: "cloth", label: "Faded, patched and darned wool", metresPerTile: .7, roughness: .95, metallic: 0 },
  { id: "wool.fine", family: "cloth", label: "Fine wool", metresPerTile: .7, roughness: .88, metallic: 0 },
  { id: "linen", family: "cloth", label: "Plain-woven linen", metresPerTile: .5, roughness: .85, metallic: 0 },
  { id: "linen.poor", family: "cloth", label: "Worn, patched linen", metresPerTile: .5, roughness: .9, metallic: 0 },
  { id: "linen.fine", family: "cloth", label: "Fine linen", metresPerTile: .5, roughness: .8, metallic: 0 },
  { id: "leather", family: "leather", label: "Grained leather", metresPerTile: .5, roughness: .62, metallic: 0 },
  { id: "leather.dark", family: "leather", label: "Dark, scorched leather", metresPerTile: .5, roughness: .66, metallic: 0 },
  { id: "horn", family: "leather", label: "Bone and horn: pale, smooth, fine growth bands", metresPerTile: .2, roughness: .45, metallic: 0 },
  { id: "brass", family: "metal", label: "Brass", metresPerTile: .1, roughness: .38, metallic: 1 },
  { id: "iron", family: "metal", label: "Hammered iron", metresPerTile: .15, roughness: .48, metallic: 1 },
  { id: "steel", family: "metal", label: "Polished plate steel, finely brushed", metresPerTile: .3, roughness: .28, metallic: 1 },
] as const satisfies readonly { id: string; family: GarmentFamily; label: string; metresPerTile: number; roughness: number; metallic: number }[];
export type GarmentTexture = (typeof GARMENT_TEXTURES)[number];

/**
 * The colour palette: linear RGB tints a zone's texture is multiplied by. Plant dyes and undyed cloth after the
 * resident clothing's dyes (#560), the Ranger's and the Peasant's painted colours, leathers and metals.
 */
export const GARMENT_PALETTE = [
  { id: "undyed", label: "Undyed", rgb: [.72, .66, .55] },
  { id: "linen", label: "Linen", rgb: [.62, .56, .42] },
  { id: "madder", label: "Madder red", rgb: [.42, .07, .045] },
  { id: "woad", label: "Woad blue", rgb: [.05, .1, .26] },
  { id: "weld", label: "Weld yellow", rgb: [.6, .44, .08] },
  { id: "forest", label: "Forest green", rgb: [.035, .075, .022] },
  { id: "moss", label: "Moss green", rgb: [.08, .1, .035] },
  { id: "walnut", label: "Walnut brown", rgb: [.11, .065, .035] },
  { id: "charcoal", label: "Charcoal", rgb: [.035, .033, .032] },
  { id: "ash", label: "Ash grey", rgb: [.3, .3, .29] },
  { id: "tan", label: "Tan leather", rgb: [.32, .18, .075] },
  { id: "saddle", label: "Saddle brown", rgb: [.15, .072, .032] },
  { id: "black", label: "Black leather", rgb: [.04, .03, .025] },
  { id: "brass", label: "Brass", rgb: [.9, .68, .3] },
  { id: "iron", label: "Iron", rgb: [.55, .55, .55] },
  { id: "steel", label: "Steel", rgb: [.85, .87, .9] },
  { id: "russet", label: "Russet", rgb: [.24, .07, .03] },
  { id: "woad.pale", label: "Pale woad", rgb: [.2, .3, .48] },
  { id: "madder.pale", label: "Pale madder", rgb: [.55, .22, .16] },
  { id: "straw", label: "Straw", rgb: [.62, .52, .26] },
  { id: "sage", label: "Sage green", rgb: [.2, .26, .14] },
  // The class colours of mmorpg's outfits (armor.py CLASS_TRIM, #379) and their robes and metals (mmorpg#1338 c).
  { id: "teal", label: "Teal (the Warden)", rgb: [.05, .115, .095] },
  { id: "lavender", label: "Lavender (the Arcanist)", rgb: [.16, .145, .305] },
  { id: "indigo", label: "Indigo", rgb: [.044, .047, .125] },
  { id: "violet", label: "Dusk violet (the Necromancer)", rgb: [.07, .048, .112] },
  { id: "oxblood", label: "Oxblood (the Rogue)", rgb: [.147, .023, .019] },
  { id: "ivory", label: "Ivory", rgb: [.67, .61, .48] },
  { id: "white", label: "Bleached white", rgb: [.86, .84, .78] },
  { id: "gold", label: "Gold", rgb: [1, .76, .33] },
  { id: "bone", label: "Bone", rgb: [.72, .66, .51] },
] as const satisfies readonly { id: string; label: string; rgb: readonly [number, number, number] }[];

/**
 * #913 owner review of the man's Ranger boots (scripts/garment-reshape.ts, rest space, +Y up): of the three buckled
 * straps round each shaft only the lowest and the highest stay, and the knee guard keeps its shape without its studs
 * at 70 % of its height, from where it sits on the shin guard.
 */
const RANGER_BOOTS_MALE_RESHAPE = [
  { op: "drop-parts", within: { min: [-1, .23, -1], max: [1, .29, 1] }, note: "the middle strap and its buckle" },
  { op: "drop-zones", within: { min: [-1, .4, -1], max: [1, .6, 1] }, zones: ["metal", "cloth"], note: "the knee guard's studs" },
  { op: "scale-parts", within: { min: [-1, .4, -1], max: [1, .6, 1] }, scale: [1, .7, 1], note: "a smaller knee guard" },
] as const satisfies readonly GarmentReshape[];

/**
 * The garment meshes, in entry order: their slot, the catalogued outfit meshes each figure's mesh is cut from
 * (docs/humanoid-sources.md), the body regions each figure's mesh covers (hidden while worn) and what else it forces
 * off. Their faces get their material zone from the outfit's painting under them (`zoneOf`); `brownIsCloth` marks a
 * mesh whose browns are wool rather than leather. The Ranger meshes are the #848 Ranger clothing kit's pieces. The man's
 * Peasant shirt has short sleeves and leather wraps at the elbows over his bare forearms (the outfit's own skin goes, so
 * the body's forearms and hands show); the woman's is a leather bodice over linen sleeves and work gloves.
 */
export const GARMENT_MESHES = [
  { id: "ranger.hood", label: "Ranger's hood", slot: "helm", outfit: "ranger", meshes: { male: ["Male_Ranger_Head_Hood"], female: ["Female_Ranger_Head_Hood"] },
    hides: { male: [], female: [] }, forcesOff: ["hair"] },
  { id: "ranger.tunic", label: "Ranger's tunic", slot: "chest", outfit: "ranger", meshes: { male: ["Male_Ranger_Body", "Male_Ranger_Arms"], female: ["Female_Ranger_Body", "Female_Ranger_Arms"] },
    hides: { male: ["torso", "upperarms", "forearms"], female: ["torso", "upperarms", "forearms"] } },
  { id: "ranger.pauldron", label: "Ranger's pauldron", slot: "shoulders", outfit: "ranger", meshes: { male: ["Male_Ranger_Acc_Pauldron"], female: ["Female_Ranger_Acc_Pauldrons"] },
    hides: { male: [], female: [] } },
  { id: "ranger.bracers", label: "Ranger's bracers", slot: "arms", outfit: "ranger", meshes: { male: ["Male_Ranger_Arms_Bracer"], female: ["Female_Ranger_Arms_Bracer"] },
    hides: { male: [], female: [] } },
  // #913 owner review: the man wears one belt, the outfit's upper one (the lower, `Male_Ranger_Body_Belt_1.001`, goes).
  { id: "ranger.belts", label: "Ranger's belts", slot: "belt", outfit: "ranger",
    meshes: { male: ["Male_Ranger_Body_Belt_1"], female: ["Female_Ranger_Body_Belt_1", "Female_Ranger_Body_Belt_2"] }, hides: { male: [], female: [] } },
  { id: "ranger.trousers", label: "Ranger's trousers", slot: "legs", outfit: "ranger", meshes: { male: ["Male_Ranger_Legs"], female: ["Female_Ranger_Legs"] },
    hides: { male: ["hips", "thighs"], female: ["hips", "thighs"] } },
  { id: "ranger.boots", label: "Ranger's boots", slot: "boots", outfit: "ranger", meshes: { male: ["Male_Ranger_Feet_Boots"], female: ["Female_Ranger_Feet"] },
    hides: { male: ["shins", "feet"], female: ["shins", "feet"] }, reshape: { male: RANGER_BOOTS_MALE_RESHAPE } },
  { id: "peasant.shirt", label: "Peasant shirt", slot: "chest", outfit: "peasant", meshes: { male: ["Male_Peasant_Body", "Male_Peasant_Arms"], female: ["Female_Peasant_Body", "Female_Peasant_Arms"] },
    hides: { male: ["torso", "upperarms"], female: ["torso", "upperarms", "forearms", "hands"] } },
  { id: "peasant.trousers", label: "Peasant trousers", slot: "legs", outfit: "peasant", meshes: { male: ["Male_Peasant_Legs"], female: ["Female_Peasant_Legs"] },
    hides: { male: ["hips", "thighs"], female: ["hips", "thighs"] }, brownIsCloth: true },
  { id: "peasant.boots", label: "Peasant boots", slot: "boots", outfit: "peasant", meshes: { male: ["Male_Peasant_Feet"], female: ["Female_Peasant_Feet"] },
    hides: { male: ["shins", "feet"], female: ["shins", "feet"] } },
  ...commoner("commoner.shirt", "Linen shirt: collar band, laced neck slit, long sleeves into cuffs", "chest", ["torso", "upperarms", "forearms"]),
  ...commoner("commoner.tunic.short", "Short tunic to mid-thigh: elbow sleeves, trimmed neck and hem, patches", "chest", ["torso", "upperarms", "hips"]),
  ...commoner("commoner.tunic.long", "Long tunic to mid-calf: long trimmed sleeves, embroidered hem band, lined", "chest", ["torso", "upperarms", "forearms", "hips", "thighs"]),
  ...commoner("commoner.dress", "Kirtle: laced bodice, gathered skirt to the ankle, elbow sleeves with turned-back cuffs", "chest", ["torso", "upperarms", "hips", "thighs", "shins"]),
  ...commoner("commoner.skirt", "Gathered skirt to the ankle: waistband, patch, lined hem", "legs", ["hips", "thighs", "shins"]),
  ...commoner("commoner.vest", "Vest over a shirt or tunic: laced front, collar, lined armholes, seams", "overgarment", ["torso"]),
  ...commoner("commoner.bodice", "Laced bodice over a shirt or dress: shoulder straps, trimmed edge, boned seams", "overgarment", ["torso"]),
  ...commoner("commoner.apron", "Half-apron tied at the waist: pocket, hanging ties", "belt", []),
  ...commoner("commoner.coif", "Linen coif tied under the chin, crown seam, turned-back edge", "helm", [], ["hair"]),
  ...commoner("commoner.cap", "Wool cap: soft crown, rolled brim, button", "helm", [], ["hair"]),
  ...commoner("footwear.shoes", "Turnshoes: low leather shoes, instep strap with a buckle, heel seam", "boots", []),
  ...commoner("footwear.ankleboots", "Ankle boots: laced through eyelets, turned-down cuff, heel seam", "boots", ["feet"]),
  ...commoner("footwear.wraps", "Leg wraps wound to the knee over soft shoes, tied off", "boots", ["shins", "feet"]),
  ...commoner("footwear.sandals", "Sandals: toe, instep and ankle straps, heel strap, buckle", "boots", []),
  ...classPiece("plate.helm", "Bascinet: pointed crown open at the face, rolled rim, crown ridge, riveted brow band", "helm", [], ["hair"]),
  ...classPiece("plate.cuirass", "Breast- and backplate with a ridge and three faulds over a quilted arming coat with long sleeves", "chest", ["torso", "upperarms", "forearms", "hips"]),
  ...classPiece("plate.pauldrons", "Spaulders: a domed cap over each shoulder and three lames down the arm, strapped", "shoulders", []),
  ...classPiece("plate.vambraces", "Rerebraces, couters with fans and vambraces over the sleeves, strapped", "arms", []),
  ...classPiece("plate.gauntlets", "Leather gloves under a flared steel cuff and a plate over the back of the hand", "gloves", ["hands"]),
  ...classPiece("plate.legs", "Padded hose under cuisses, knee cops with fans and closed greaves", "legs", ["hips", "thighs", "shins"]),
  ...classPiece("plate.sabatons", "Leather shoes under steel sabatons: instep lames, toe and heel caps, sole", "boots", ["feet"]),
  ...classPiece("tabard", "Tabard to below the knee over plate or a robe: edged all round, a badge front and back, a buckled girdle", "overgarment", []),
  ...classPiece("robe", "Long robe without sleeves: standing collar, a broad and a narrow hem band, lined", "chest", ["torso", "hips", "thighs"]),
  ...classPiece("robe.tattered", "Long robe without sleeves, its hem torn unevenly and patched", "chest", ["torso", "hips", "thighs"]),
  ...classPiece("sleeves.bell", "Bell sleeves widening to a lined cuff turned back", "arms", ["upperarms"]),
  ...classPiece("sleeves.fitted", "Fitted sleeves with a deep trimmed cuff and a metal band", "arms", ["upperarms", "forearms"]),
  ...classPiece("sleeves.tattered", "Loose sleeves torn at the cuff", "arms", ["upperarms"]),
  ...classPiece("mantle", "Shoulder mantle to the chest: tall standing collar, hem band, lined, a clasp at the throat", "overgarment", []),
  ...classPiece("mantle.tattered", "Torn shoulder mantle with a bone-bead collar, bone spikes over the shoulders and a clasp", "overgarment", []),
  ...classPiece("mantle.leaves", "Shoulder mantle covered in overlapping leaf cards", "overgarment", []),
  ...classPiece("hood", "Deep peaked hood with a lined face edge and a capelet over the shoulders", "helm", [], ["hair"]),
  ...classPiece("cowl", "Close cowl with a short capelet and a leather half-mask over the nose and mouth", "helm", [], ["hair"]),
  ...classPiece("circlet.antler", "Woven brow band with antlers rising from the temples", "helm", []),
  ...classPiece("jerkin", "Fitted jerkin to the hip with long sleeves: laced front, standing collar, quilted, bound edges", "chest", ["torso", "upperarms", "forearms", "hips"]),
  ...classPiece("wraps.forearm", "Two-tone strips wound round the forearms over the sleeves, knotted", "arms", []),
  ...classPiece("cape.shoulder", "Cape over the left shoulder: torn hem, edged in trim, a brooch at the front", "overgarment", []),
  ...classPiece("belt", "Leather belt: buckle, hanging strap end, studs and a pouch", "belt", []),
  ...classPiece("belt.sash", "Broad cloth sash wound round the waist, knotted, two fringed tails", "belt", []),
  ...classPiece("belt.rope", "Twisted rope belt knotted at the front, two hanging ends with knots", "belt", []),
  // #928: headwear for Greyhaven's residents, built after every other class piece.
  ...classPiece("hat.straw", "Farmer's straw hat: low flat crown, leather band, wide brim drooping at the edge, plaited rows", "helm", [], ["hair"]),
  ...classPiece("helm.kettle", "Kettle hat: iron skull with a ridge and riveted band, broad sloping brim, leather chin strap", "helm", [], ["hair"]),
  ...classPiece("helm.ironcrest", "Ironcrest helm: iron skull with a riveted brow band and nasal bar, a horsehair crest on a ridge from brow to nape", "helm", [], ["hair"]),
  // #929: the tanner's and smiths' leather work apron, in the belt slot like the linen half-apron it replaces for them.
  ...classPiece("leather.apron", "Heavy leather work apron: bib on a neck strap through iron rings, skirt to below the knee, bound edges, riveted pocket, waist straps buckled behind", "belt", []),
] as const satisfies readonly {
  id: string; label: string; slot: GarmentSlot; outfit: "ranger" | "peasant" | "commoner" | "class"; meshes: Record<RangerFigure, readonly string[]>; hides: Record<RangerFigure, readonly BodyRegion[]>;
  forcesOff?: readonly string[]; brownIsCloth?: boolean;
}[];

/**
 * A mesh built by adapters/blender/commoner_garments.py (#846 owner review): one node of that name per figure, its
 * zones modelled (materials named after them) instead of read from a painting, the same regions hidden on both bodies.
 */
function commoner<const Id extends string, const Slot extends GarmentSlot, const Hides extends readonly BodyRegion[], const Off extends readonly string[] = []>(
  id: Id, label: string, slot: Slot, hides: Hides, forcesOff?: Off,
) {
  return [{ id, label, slot, outfit: "commoner" as const, meshes: { male: [id] as const, female: [id] as const }, hides: { male: hides, female: hides },
    ...(forcesOff ? { forcesOff } : {}) }] as const;
}
/**
 * A mesh built by adapters/blender/class_garments.py (mmorpg#1338 c): the class outfits, the knight's plates and the
 * drop armour, modelled like the commoner meshes (one node of that name per figure, zones modelled, the same regions
 * hidden on both bodies).
 */
function classPiece<const Id extends string, const Slot extends GarmentSlot, const Hides extends readonly BodyRegion[], const Off extends readonly string[] = []>(
  id: Id, label: string, slot: Slot, hides: Hides, forcesOff?: Off,
) {
  return [{ id, label, slot, outfit: "class" as const, meshes: { male: [id] as const, female: [id] as const }, hides: { male: hides, female: hides },
    ...(forcesOff ? { forcesOff } : {}) }] as const;
}
/**
 * The full-detail budgets (#1003, owner decision 2026-12-08): a dressed figure at LOD0, its body without the regions
 * its garments hide plus every garment, is about 15k triangles for a player and about 8k for townsfolk and NPCs.
 */
export const HUMANOID_FIGURE_BUDGETS = { player: 15_000, townsfolk: 8_000 } as const;

/**
 * Each garment mesh's LOD0 ceiling, in triangles per variant (#1003), by slot, so any outfit of one piece per slot
 * stays near the figure budgets: the Warden's plate (the body's head and neck, 4,630 triangles on the man, and eight
 * pieces) and the Ranger (head and hands, 7,976) at about 15k, a townsperson's three to five garments at about 4k
 * (the rest of the 8k is the body's head and hands, which the body release owns). The recipes are authored near these
 * (adapters/blender/class_garments.py, commoner_garments.py); the build simplifies what is still over, and the cut
 * Quaternius meshes, with scripts/humanoid-lods.ts `budgetPiece`.
 */
export const GARMENT_LOD0_TRIANGLES = {
  "ranger.hood": 1000, "ranger.tunic": 1700, "ranger.pauldron": 700, "ranger.bracers": 700, "ranger.belts": 500, "ranger.trousers": 800, "ranger.boots": 1400,
  "peasant.shirt": 1600, "peasant.trousers": 900, "peasant.boots": 800,
  "commoner.shirt": 1200, "commoner.tunic.short": 1200, "commoner.tunic.long": 1400, "commoner.dress": 1800, "commoner.skirt": 900, "commoner.vest": 900,
  "commoner.bodice": 900, "commoner.apron": 500, "commoner.coif": 600, "commoner.cap": 600,
  "footwear.shoes": 600, "footwear.ankleboots": 700, "footwear.wraps": 1000, "footwear.sandals": 600,
  "plate.helm": 1000, "plate.cuirass": 2400, "plate.pauldrons": 800, "plate.vambraces": 1000, "plate.gauntlets": 1100, "plate.legs": 1800, "plate.sabatons": 900,
  tabard: 1200, robe: 1600, "robe.tattered": 1800, "sleeves.bell": 900, "sleeves.fitted": 900, "sleeves.tattered": 900,
  mantle: 1000, "mantle.tattered": 1200, "mantle.leaves": 1600, hood: 1000, cowl: 1000, "circlet.antler": 800, jerkin: 1400, "wraps.forearm": 800,
  "cape.shoulder": 800, belt: 600, "belt.sash": 600, "belt.rope": 400,
  "hat.straw": 700, "helm.kettle": 900, "helm.ironcrest": 1000, "leather.apron": 1400,
} as const satisfies Record<(typeof GARMENT_MESHES)[number]["id"], number>;

/** The commoner meshes' recipe nodes, in recipe order. */
export const COMMONER_MESHES = GARMENT_MESHES.filter((mesh) => mesh.outfit === "commoner").map(({ id }) => id);
/** The class meshes' recipe nodes, in recipe order. */
export const CLASS_MESHES = GARMENT_MESHES.filter((mesh) => mesh.outfit === "class").map(({ id }) => id);
/** Meshes modelled by a recipe (zones and UVs in metres come with them) rather than cut from a Quaternius outfit. */
export const isModelled = (mesh: { outfit: string }) => mesh.outfit === "commoner" || mesh.outfit === "class";
export type GarmentMesh = (typeof GARMENT_MESHES)[number];
/** The outfits' painted atlases the zones are read from. */
export const OUTFIT_ATLASES = { ranger: "T_Ranger_BaseColor.png", peasant: "T_Peasant_BaseColor.png" } as const;

/**
 * A painted texel's material zone: the Ranger's greens and the Peasant's undyed linen are cloth; light, unsaturated
 * greys are metal (buckles, rings, studs); every other colour, the browns, is leather, or cloth on a mesh whose browns
 * are wool (`brownIsCloth`). Channels are 0–1 sRGB.
 */
export function zoneOf(r: number, g: number, b: number, brownIsCloth = false): GarmentFamily {
  const { hue, saturation, value } = hsv(r, g, b);
  if (saturation >= .25 && hue >= 60 && hue <= 170) return "cloth";
  if (value > .45 && saturation >= .06 && saturation <= .35 && hue >= 25 && hue <= 75) return "cloth";
  if (saturation < .2 && value > .35) return "metal";
  return brownIsCloth ? "cloth" : "leather";
}

/** A texel's HSV hue (degrees), saturation and value, from 0–1 sRGB channels. */
export function hsv(r: number, g: number, b: number) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const chroma = max - min;
  const hue = chroma === 0 ? 0 : max === r ? 60 * (((g - b) / chroma) % 6) : max === g ? 60 * ((b - r) / chroma + 2) : 60 * ((r - g) / chroma + 4);
  return { hue: hue < 0 ? hue + 360 : hue, saturation: max === 0 ? 0 : chroma / max, value: max };
}
