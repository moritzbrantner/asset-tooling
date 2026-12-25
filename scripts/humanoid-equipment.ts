// The humanoid equipment (docs/humanoid-equipment.md): the weapons, the Rogue's throwables, the archery pieces and the
// male headwear, each a recipe preset whose origin is its grip frame, with a `humanoid-item-v2` attachment naming its
// role. The items fit any figure on the Ranger rig through the sockets descriptor, so they build once for the
// `humanoid-equipment` release (scripts/build-humanoid-equipment.ts, #517) and not inside each figure's bundle.
import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { ARCHERY_PRESETS, ARCHERY_ROLES, createArcheryAssetSpec, readArcheryRecipeSource, type ArcheryPiece } from "../src/archery-recipes.js";
import { storeAssetObject } from "../src/asset-store.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { blenderScriptSpec } from "../src/blender-script-spec.js";
import { canonicalJson } from "../src/canonical.js";
import { HEADWEAR_CONTRACT, HEADWEAR_HIDES, HEADWEAR_PRESETS, createHeadwearAssetSpec, readHeadwearRecipeSource, type HeadwearPiece } from "../src/headwear-recipes.js";
import { HUMANOID_ITEM_LOD_METRIC, createHumanoidItemDescriptor, type HumanoidItemDescriptor, type HumanoidItemLods } from "../src/humanoid-sockets.js";
import { generateAsset } from "../src/index.js";
import { KIT_LOD_POLICY, LOD_IRREDUCIBLE_TRIANGLES, checkLodChain, lodChain, type LodChain, type LodLevelName } from "../src/kit-lod-policy.js";
import { measureLodSilhouettes } from "../src/kit-lod-silhouette.js";
import { LOD_LEVELS } from "../src/lod-recipe.js";
import type { AssetOperationResult, AssetRef } from "../src/operations.js";
import { WEAPON_LOD_PRESETS, WEAPON_LOD_SCREEN_SIZES, WEAPON_PRESETS, WEAPON_ROLES, createWeaponAssetSpec, readWeaponRecipeSource, type ThrowablePiece, type WeaponParameters, type WeaponPiece } from "../src/weapon-recipes.js";
import { cachedImport } from "./cached-operations.ts";

type Json = Record<string, any>;
const POLICY = { allowedValidatorWarnings: ["NODE_SKINNED_MESH_NON_ROOT", "MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"] };
const DEFAULT_VARIANT = "default";
function single(result: AssetOperationResult, port = "output"): AssetRef {
  const output = result.outputs[port];
  if (!output || Array.isArray(output)) throw new Error(`operation output '${port}' is missing`);
  return output;
}

/**
 * Weapon entries: weapon-recipe presets, parented at runtime through the sockets descriptor. The dagger and the class
 * staffs (#372) are held in `hand_r.weapon` and `hand_r.staff`.
 */
export const RANGER_WEAPONS: readonly { key: string; piece: WeaponPiece }[] = [
  { key: "equipment.sword.arming", piece: "sword.arming" },
  { key: "equipment.shield.heater", piece: "shield.heater" },
  { key: "equipment.dagger.blackened", piece: "dagger.blackened" },
  { key: "equipment.staff.bone", piece: "staff.bone" },
  { key: "equipment.staff.gilded", piece: "staff.gilded" },
  { key: "equipment.staff.gnarled", piece: "staff.gnarled" },
  // #379: the class starter props: the Arcanist's crystal staff and tome (held in `hand_l.shield`), the Cleric's mace.
  { key: "equipment.staff.crystal", piece: "staff.crystal" },
  { key: "equipment.book.tome", piece: "book.tome" },
  { key: "equipment.mace.flanged", piece: "mace.flanged" },
];
/**
 * #467: the Rogue's throwables, drawn from `belt.throwable` into `hand_r.weapon` during Throw_Knife and Throw_Lob (the
 * knife with Grip_Knife_Pinch_R, the flask and bomb with Grip_Flask_R). Each entry ships `default`, `lod1` and `lod2`
 * variants, listed with their screen-size switch points in its `humanoid-item` descriptor.
 */
export const RANGER_THROWABLES: readonly { key: string; piece: ThrowablePiece }[] = [
  { key: "equipment.throwing-knife", piece: "throwing-knife" },
  { key: "equipment.venom-flask", piece: "venom-flask" },
  { key: "equipment.blasting-bomb", piece: "blasting-bomb" },
];
export const RANGER_ITEM_LOD_REFERENCE_FOV_Y = 60;
/** The #457 selection block every item with levels carries (greyhaven-nature-bundle.md#lod-metadata). */
export const RANGER_ITEM_LOD_SELECTION = {
  metric: HUMANOID_ITEM_LOD_METRIC,
  rule: "Use the first level whose minScreenSize is at most the item's projected bounding-sphere diameter divided by the viewport "
    + "height (radius / (distance * tan(fovY / 2))). referenceMaxDistance is the distance in metres at which that level ends at "
    + "referenceFovYDegrees.",
  referenceFovYDegrees: RANGER_ITEM_LOD_REFERENCE_FOV_Y,
} as const;
/** Archery entries (#113 bow slice): archery-recipe presets, parented at runtime through the sockets descriptor. */
export const RANGER_ARCHERY: readonly { key: string; piece: ArcheryPiece }[] = [
  { key: "equipment.bow.long", piece: "bow.long" },
  { key: "equipment.arrow", piece: "arrow" },
  { key: "equipment.quiver.back", piece: "quiver.back" },
  // #389: the crossbow, held in `hand_r.crossbow`.
  { key: "equipment.crossbow", piece: "crossbow" },
  // #760: the Fenwarden's Bow, a named find from the Eastwater Fen: a dark yew recurve on the same grip and nock.
  { key: "equipment.bow.fenwarden", piece: "bow.recurve" },
];
/**
 * Headwear entries (#336, male only): headwear-recipe presets fitted in the male rest model space, parented at runtime
 * through the `head.armor` socket. The appearance descriptor's `headwear` list names each entry and the parts it hides.
 */
export const RANGER_HEADWEAR: readonly { key: string; piece: HeadwearPiece; label: string }[] = [
  { key: "equipment.cap.ranger", piece: "cap.ranger", label: "Ranger's Cap" },
  { key: "equipment.helm.ironcrest", piece: "helm.ironcrest", label: "Ironcrest Helm" },
  { key: "equipment.hat.straw", piece: "hat.straw", label: "Straw Hat" },
];
/**
 * #661: weapon variety and residents' hand tools from the fixed-design `held_items.py` recipe. Each declares the roles
 * the existing sockets accept (`one-hand-weapon`, `staff`, `shield`, `book`, and #735's `load` on `chest.carry`), plus a
 * descriptive second role where it helps (`two-hand-weapon`, `spear`, `tool`, `carried`), and two-handed pieces a
 * `grip.offhand` frame.
 */
export const RANGER_HELD_ITEMS: readonly { key: string; item: string }[] = [
  "sword.footman", "sword.falchion", "sword.longsword", "sword.bastard", "dagger.plain", "dagger.seax",
  "axe.battle", "axe.bearded", "axe.hand", "mace.studded", "mace.morningstar", "warhammer.horseman", "warhammer.maul",
  "spear.leaf", "spear.boar", "staff.quarter", "staff.crook", "shield.round", "shield.buckler", "shield.kite",
  "tool.lantern", "tool.torch", "tool.pitchfork", "tool.hoe", "tool.shovel", "tool.fishing-rod", "tool.wood-axe",
  "tool.hammer", "tool.bucket", "tool.basket", "tool.tankard", "book.ledger", "tool.broom", "tool.walking-stick",
  // #707: the gathering and craft tools the work clips borrowed stand-ins for.
  "tool.pickaxe", "tool.sickle", "tool.skinning-knife", "tool.hand-saw", "tool.mallet", "tool.rake", "tool.scythe",
  // #719: the heavy weapons for the two-handed and spear clips.
  "sword.great", "axe.great", "hammer.great", "polearm.halberd", "polearm.glaive", "spear.pike",
  // #735: the two-handed loads residents carry on `chest.carry`.
  "load.crate", "load.sack", "load.firewood", "load.hay", "load.basket-large", "load.water-jug",
  // #760: Greyhaven's named finds on their family's sockets: Garrick Redbrand's cleaver, the Hollowpine hunter's spear and
  // the Millbrook smith's mace.
  "sword.garricks-cleaver", "spear.hollowpine-hunter", "mace.millbrook-smith",
  // #773: the Redbrand shield-bearer's battered round shield and the signaler's horn (the guard and signal clips).
  "shield.redbrand", "tool.signal-horn",
].map((item) => ({ key: `equipment.${item}`, item }));
/** The roles the Ranger sockets accept, one of which every held item lists first. */
export const SOCKET_ROLES = ["one-hand-weapon", "staff", "shield", "book", "load"] as const;
/**
 * #775: the Tinker's devices from the same recipe, each one entry whose variants are the device's states: the flask
 * held and thrown (the projectile spawned at the release), the pot bomb and the bomb lit, and the spring trap closed
 * (carried), armed and triggered. Every variant shares the default's frames, so a consumer swaps the mesh in place.
 */
export const RANGER_TINKER_ITEMS: readonly { key: string; variants: readonly { variant: string; item: string }[] }[] = [
  { key: "equipment.tinker.flask", variants: [{ variant: DEFAULT_VARIANT, item: "tinker.flask" }, { variant: "thrown", item: "tinker.flask.thrown" }] },
  { key: "equipment.tinker.bomb", variants: [{ variant: DEFAULT_VARIANT, item: "tinker.bomb" }, { variant: "lit", item: "tinker.bomb.lit" }] },
  { key: "equipment.tinker.trap", variants: [{ variant: DEFAULT_VARIANT, item: "tinker.trap" }, { variant: "armed", item: "tinker.trap.armed" },
    { variant: "triggered", item: "tinker.trap.triggered" }] },
];
/**
 * #857: more silhouettes per weapon family and work tool, from the held-items recipe, each with `strike.base` and
 * `strike.tip` frames where it has a business end. `looks` names the kit's material looks ({@link EQUIPMENT_LOOKS}) the
 * item's `humanoid-item-looks` attachment offers besides `default`.
 */
type LookSet = readonly string[];
const METAL_LOOKS: LookSet = ["bronze", "blackened", "ornate", "worn"];
const FOCUS_LOOKS: LookSet = ["glow.frost", "glow.ember", "glow.venom", "glow.moss", "wood.ash", "wood.dark", "ornate"];
const TOOL_LOOKS: LookSet = ["worn", "fine", "blackened"];
const SHIELD_LOOKS: LookSet = ["paint.crimson", "paint.green", "blackened", "worn"];
export const EQUIPMENT_MORE_ITEMS: readonly { key: string; item: string; looks: LookSet }[] = ([
  ["sword.short", METAL_LOOKS], ["sword.sabre", METAL_LOOKS], ["sword.great.broad", METAL_LOOKS], ["axe.great.double", METAL_LOOKS],
  ["axe.double", METAL_LOOKS], ["mace.club", ["blackened", "worn", "wood.dark"]], ["mace.ridged", ["steel", "blackened", "ornate", "worn"]],
  ["spear.winged", METAL_LOOKS], ["spear.fishing", ["worn", "blackened", "wood.dark"]], ["dagger.rondel", METAL_LOOKS], ["dagger.parrying", METAL_LOOKS],
  ["wand.carved", FOCUS_LOOKS], ["wand.bone", ["glow.frost", "glow.ember", "glow.moss", "blackened"]], ["focus.orb", ["glow.frost", "glow.venom", "glow.moss", "ornate", "blackened"]],
  ["staff.forked", ["glow.frost", "glow.ember", "glow.venom", "wood.ash"]], ["staff.ringed", ["bronze", "blackened", "worn", "wood.dark"]],
  ["shield.tower", SHIELD_LOOKS], ["shield.targe", ["blackened", "ornate", "worn"]],
  ["tool.pick.poll", TOOL_LOOKS], ["tool.mattock", TOOL_LOOKS], ["tool.axe.felling", TOOL_LOOKS], ["tool.billhook", TOOL_LOOKS], ["tool.cleaver", TOOL_LOOKS],
  ["tool.knife.flaying", TOOL_LOOKS], ["tool.hammer.smith", TOOL_LOOKS], ["tool.tongs", ["worn", "blackened"]], ["tool.fishing-net", ["worn", "wood.dark"]],
  ["tool.spade", TOOL_LOOKS], ["tool.torch.cage", ["worn", "blackened"]],
] as const).map(([item, looks]) => ({ key: `equipment.${item}`, item, looks }));
/**
 * #857: a short hunting bow and a light crossbow from the archery recipe's own pieces, with other parameters. The bow
 * keeps the longbow's `grip`/`nock` skin and draw contract; the crossbow keeps the prod 0.36 m ahead of the hand where
 * the crossbow has it, so both hands sit where `hand_r.crossbow` and `hand_l.crossbow` put them, on a shorter stock.
 */
export const EQUIPMENT_MORE_ARCHERY: readonly { key: string; piece: ArcheryPiece; label: string; parameters: Record<string, unknown>; looks: LookSet }[] = [
  { key: "equipment.bow.short", piece: "bow.long", label: "bow.short", looks: ["wood.dark", "wood.ash", "worn"],
    parameters: { ...ARCHERY_PRESETS["bow.long"], length: 1.2, braceHeight: .16, limbWidth: .03, limbSegments: 10 } },
  { key: "equipment.crossbow.light", piece: "crossbow", label: "crossbow.light", looks: ["blackened", "worn", "fine"],
    parameters: { ...ARCHERY_PRESETS.crossbow, length: .66, prodSpan: .5 } },
];
/** The per-item attachment listing the item's material looks (#857). */
export const ITEM_LOOKS_ATTACHMENT = "humanoid-item-looks";
export const ITEM_LOOKS_SCHEMA = "humanoid-item-looks-v1";
type MaterialLook = { baseColorFactor: [number, number, number, number]; metallicFactor: number; roughnessFactor: number; emissiveFactor?: [number, number, number] };
const look = (rgb: [number, number, number], metallic: number, roughness: number, glow = false): MaterialLook =>
  ({ baseColorFactor: [...rgb, 1], metallicFactor: metallic, roughnessFactor: roughness, ...(glow ? { emissiveFactor: rgb } : {}) });
const GLOWS = ["crystal.blue", "orb.green", "orb.gold", "orb.moss"];
const glowing = (rgb: [number, number, number]) => Object.fromEntries(GLOWS.map((name) => [name, look(rgb, 0, .2, true)]));
const DARK_WOOD = look([.07, .036, .018], 0, .85);
const DARK_LEATHER = look([.045, .03, .022], 0, .75);
const GOLD = look([.83, .58, .17], 1, .3);
/**
 * #857: the kit's material looks. A look replaces the factors of the materials it lists, by the items' own material
 * names (the weapon recipes' linear colours); an item's other materials keep their own. Item data names a look, so one
 * mesh serves several drops: an item's `humanoid-item-looks` attachment lists `default` (the mesh as built) and each of
 * its looks with only the materials that item has.
 */
export const EQUIPMENT_LOOKS: Record<string, { label: string; materials: Record<string, MaterialLook> }> = {
  steel: { label: "Steel", materials: { bronze: look([.62, .64, .66], 1, .32) } },
  bronze: { label: "Bronze", materials: { steel: look([.5, .26, .09], 1, .4), silver: look([.5, .26, .09], 1, .4), iron: look([.28, .14, .05], 1, .5) } },
  blackened: { label: "Blackened", materials: {
    steel: look([.09, .09, .095], 1, .42), silver: look([.09, .09, .095], 1, .42), bronze: look([.09, .09, .095], 1, .42), iron: look([.03, .03, .032], 1, .55),
    brass: look([.12, .1, .08], 1, .5), leather: DARK_LEATHER, wood: DARK_WOOD, "wood.ash": DARK_WOOD, bone: look([.16, .15, .13], 0, .7),
  } },
  ornate: { label: "Ornate", materials: {
    steel: look([.8, .8, .82], 1, .2), iron: GOLD, brass: GOLD, silver: GOLD, bronze: GOLD, leather: look([.1, .018, .022], 0, .6), wood: DARK_WOOD,
  } },
  worn: { label: "Worn", materials: {
    steel: look([.38, .36, .34], 1, .62), silver: look([.38, .36, .34], 1, .62), iron: look([.25, .12, .06], .6, .82), brass: look([.32, .28, .14], 1, .62),
    bronze: look([.22, .2, .12], .8, .65), wood: look([.3, .26, .21], 0, .9), "wood.ash": look([.36, .33, .28], 0, .9), "wood.dark": look([.12, .1, .08], 0, .9),
    leather: look([.28, .18, .11], 0, .85), paint: look([.1, .12, .17], 0, .85), "paint.red": look([.3, .09, .06], 0, .85),
  } },
  fine: { label: "Fine", materials: { iron: look([.62, .64, .66], 1, .32), wood: DARK_WOOD, leather: DARK_LEATHER, brass: GOLD } },
  "wood.ash": { label: "Pale ash", materials: { wood: look([.52, .4, .25], 0, .74), "wood.dark": look([.52, .4, .25], 0, .74) } },
  "wood.dark": { label: "Dark wood", materials: { wood: DARK_WOOD, "wood.ash": DARK_WOOD } },
  "glow.frost": { label: "Frost glow", materials: glowing([.3, .7, 1]) },
  "glow.ember": { label: "Ember glow", materials: glowing([1, .67, .1]) },
  "glow.venom": { label: "Venom glow", materials: glowing([.2, 1, .25]) },
  "glow.moss": { label: "Moss glow", materials: glowing([.27, .75, .1]) },
  "paint.crimson": { label: "Crimson", materials: { paint: look([.42, .045, .03], 0, .55), "paint.red": look([.7, .62, .45], 0, .7) } },
  "paint.green": { label: "Forest green", materials: { paint: look([.025, .1, .035], 0, .6), "paint.red": look([.62, .44, .1], 0, .6) } },
};
/**
 * An item's `humanoid-item-looks-v1` attachment: `default` and each named look, each look reduced to the item's own
 * `materials`. A look that would change none of them is left out.
 */
export function itemLooksDescriptor(key: string, materials: readonly string[], looks: LookSet) {
  return {
    schema: ITEM_LOOKS_SCHEMA, item: key,
    rule: "A look replaces the glTF pbrMetallicRoughness baseColorFactor, metallicFactor and roughnessFactor (and the emissiveFactor where "
      + "given) of each material it lists, by material name; the item's other materials keep their own. `default` is the item as built.",
    looks: [{ id: DEFAULT_VARIANT, label: "Default", materials: {} }, ...looks.flatMap((id) => {
      const entry = EQUIPMENT_LOOKS[id];
      if (!entry) throw new Error(`unknown equipment look ${id}`);
      const own = Object.fromEntries(Object.entries(entry.materials).filter(([name]) => materials.includes(name)));
      return Object.keys(own).length ? [{ id, label: entry.label, materials: own }] : [];
    })],
  };
}
type Vec3 = [number, number, number];
type HeldFrame = Vec3 | { translation: Vec3; rotation: [number, number, number, number]; scale?: Vec3 };
type HeldObservations = { roles: string[]; frames: Record<string, HeldFrame>; triangleCount: number; bounds: { min: number[]; max: number[] }; materials: string[] };

/**
 * A held item's `humanoid-item-v2` descriptor: its roles, the identity `grip` and any further frames it declares (a
 * bare translation, or #775's turned frames with a scale).
 */
export function heldItemDescriptor(key: string, observations: Pick<HeldObservations, "roles" | "frames">): HumanoidItemDescriptor {
  return createHumanoidItemDescriptor({ item: key, roles: observations.roles, frames: [
    { name: "grip", translation: [0, 0, 0], rotation: [0, 0, 0, 1] },
    ...Object.entries(observations.frames).map(([name, frame]) =>
      Array.isArray(frame) ? { name, translation: frame, rotation: [0, 0, 0, 1] as [number, number, number, number] } : { name, ...frame }),
  ] });
}

/** Generate one held item through the pinned Blender backend (ASSET_TOOLING_BLENDER) and import it. */
async function buildHeldItem(root: string, item: string) {
  const source = await readBlenderRecipeSource("held_items.py");
  const workspace = path.join(root, "held", item);
  await mkdir(workspace, { recursive: true });
  await writeFile(path.join(workspace, "held_items.py"), source.bytes);
  const spec = blenderScriptSpec({ assetId: `held.${item}`, inputs: { script: { path: "held_items.py", sha256: source.sha256 } },
    blenderVersion: source.blenderVersion, arguments: { schemaVersion: 1, item }, output: "held.glb" });
  const specPath = path.join(workspace, "asset.json");
  await writeFile(specPath, `${canonicalJson(spec)}\n`);
  const generated = await generateAsset(specPath);
  const observations = generated.receipt.observations.script as HeldObservations;
  const glb = (await storeAssetObject(root, { bytes: await readFile(path.join(workspace, "held.glb")), kind: "mesh", mediaType: "model/gltf-binary" })).asset;
  return { asset: single(await cachedImport(root, { inputs: { source: glb }, parameters: { policy: POLICY } })), observations };
}

/**
 * #969: the provisional pieces players hold in every fight, rebuilt with painted textures (base colour, metallic-roughness
 * and normal maps in one atlas per item) and a kit LOD chain by `textured_equipment.py`. Each keeps its key, roles,
 * frames, node name and size, so it replaces its factor-only build in place: the tome (weapon recipe), the arrow (archery
 * recipe) and the class two-handers and leaf spear (held-items recipe).
 */
export const TEXTURED_EQUIPMENT: Readonly<Record<string, string>> = Object.freeze({
  "equipment.book.tome": "book.tome", "equipment.arrow": "arrow", "equipment.warhammer.maul": "warhammer.maul",
  "equipment.spear.leaf": "spear.leaf", "equipment.sword.great": "sword.great", "equipment.axe.great": "axe.great",
  "equipment.hammer.great": "hammer.great",
});
/**
 * #1300: the residents' hand tools, each a simple mesh with maps baked from a detailed source by `hand_tools.py`. Like
 * #969's items they keep key, roles, frames, node name and length, and take their factor-only builds' places.
 */
export const HAND_TOOLS: Readonly<Record<string, string>> = Object.freeze(Object.fromEntries([
  "basket", "broom", "bucket", "fishing-rod", "hammer", "hoe", "lantern", "pitchfork", "tankard", "walking-stick", "wood-axe",
].map((tool) => [`equipment.tool.${tool}`, `tool.${tool}`])));
/** Every item that ships its own atlas and a LOD chain (#969, #1300), by key. */
export const TEXTURED_ITEMS: Readonly<Record<string, string>> = Object.freeze({ ...TEXTURED_EQUIPMENT, ...HAND_TOOLS });
/** #969: a textured item's levels (the recipe's `level` 0 to 3) and their variants. */
export const TEXTURED_LOD_LEVELS: readonly { level: LodLevelName; variant: string }[] = [
  { level: "lod0", variant: DEFAULT_VARIANT }, { level: "lod1", variant: "lod1" }, { level: "lod2", variant: "lod2" }, { level: "lod3", variant: "lod3" },
];
/**
 * #969: where lod0, lod1 and lod2 end, as the bounding sphere's projected diameter over the viewport height on the high
 * tier, so a small tome switches nearer than a long spear. A chain stops at its first level of at most 64 triangles.
 */
export const TEXTURED_LOD_SWITCHES = [0.12, 0.08, 0.07] as const;
/** #969: the per-item attachment carrying the kit LOD policy and the item's chain (docs/levels-of-detail.md#descriptor-format). */
export const ITEM_LOD_CHAIN_ATTACHMENT = "kit-lod-chain";

type TexturedObservations = HeldObservations & { level: number; texelDensity: number };

/**
 * Generate one level of a textured item through the pinned Blender backend (ASSET_TOOLING_BLENDER) and import it.
 * `recipe` is its script and `sources` the recipe's further inputs by name: Python files or, for a hand tool's coarser
 * level, level 0's GLB, whose maps it embeds.
 */
async function generateTextured(root: string, item: string, level: number, { recipe, sources = {}, reproducibility = "exact" }: {
  recipe: string; sources?: Record<string, { file: string; bytes: Uint8Array; sha256: string }>; reproducibility?: "exact" | "approximate";
}) {
  const source = await readBlenderRecipeSource(recipe);
  const label = level ? `${item}.lod${level}` : item;
  const workspace = path.join(root, "textured", label);
  await mkdir(workspace, { recursive: true });
  await writeFile(path.join(workspace, recipe), source.bytes);
  for (const { file, bytes } of Object.values(sources)) await writeFile(path.join(workspace, file), bytes);
  const spec = blenderScriptSpec({ assetId: `textured.${label}`,
    inputs: { script: { path: recipe, sha256: source.sha256 }, ...Object.fromEntries(Object.entries(sources).map(([name, { file, sha256 }]) => [name, { path: file, sha256 }])) },
    blenderVersion: source.blenderVersion, arguments: { schemaVersion: 1, item, level }, output: "item.glb", reproducibility });
  const specPath = path.join(workspace, "asset.json");
  await writeFile(specPath, `${canonicalJson(spec)}\n`);
  const generated = await generateAsset(specPath);
  const observations = generated.receipt.observations.script as TexturedObservations;
  const bytes = new Uint8Array(await readFile(path.join(workspace, "item.glb")));
  const glb = (await storeAssetObject(root, { bytes, kind: "mesh", mediaType: "model/gltf-binary" })).asset;
  return { asset: single(await cachedImport(root, { inputs: { source: glb }, parameters: { policy: POLICY } })), observations, bytes, sha256: glb.sha256 };
}

/**
 * A hand tool's levels (#1300): level 0 bakes the maps, then the coarser levels embed them from its GLB. The bake is
 * approximate (skinned_bake.py: a few texels may differ between runs), so the coarser levels never bake their own.
 */
async function generateHandTool(root: string, item: string, pool: <T>(task: () => Promise<T>) => Promise<T>) {
  const recipe = "hand_tools.py";
  const python = Object.fromEntries(await Promise.all(([["bake", "skinned_bake.py"], ["noise", "high_to_low.py"]] as const).map(async ([name, file]) => {
    const { bytes, sha256 } = await readBlenderRecipeSource(file);
    return [name, { file, bytes, sha256 }] as const;
  })));
  const lod0 = await pool(() => generateTextured(root, item, 0, { recipe, sources: python, reproducibility: "approximate" }));
  const sources = { ...python, lod0: { file: "lod0.glb", bytes: lod0.bytes, sha256: lod0.sha256 } };
  return [lod0, ...await Promise.all(TEXTURED_LOD_LEVELS.slice(1).map((_level, index) => pool(() => generateTextured(root, item, index + 1, { recipe, sources }))))];
}

/** A textured item's `humanoid-item` `lods`, in the #457 format, from its measured chain. */
export function texturedItemLods(chain: LodChain): HumanoidItemLods {
  const round = (value: number) => Math.round(value * 1e4) / 1e4 + 0;
  return {
    boundingSphere: { center: chain.boundingSphere.center.map(round) as [number, number, number], radius: round(chain.boundingSphere.radius) },
    levels: chain.levels.map(({ variant, triangles, minScreenSize, referenceMaxDistance }) => ({ variant, triangles, minScreenSize, referenceMaxDistance })),
  };
}

/**
 * #969: every level of a textured item, its chain measured (silhouettes at each switch) and checked against the kit LOD
 * policy, and its `humanoid-item` descriptor with the levels. The levels run through `pool`.
 */
export async function buildTexturedItem(root: string, key: string, item: string, pool: <T>(task: () => Promise<T>) => Promise<T>) {
  const built = HAND_TOOLS[key] ? await generateHandTool(root, item, pool)
    : await Promise.all(TEXTURED_LOD_LEVELS.map((_level, index) => pool(() => generateTextured(root, item, index, { recipe: "textured_equipment.py" }))));
  const stop = built.findIndex(({ observations }) => observations.triangleCount <= LOD_IRREDUCIBLE_TRIANGLES);
  const levels = stop < 0 ? built : built.slice(0, stop + 1);
  const first = levels[0]!.observations;
  const radius = Math.hypot(...[0, 1, 2].map((axis) => first.bounds.max[axis]! - first.bounds.min[axis]!)) / 2;
  const tan = Math.tan((KIT_LOD_POLICY.referenceFovYDegrees / 2) * Math.PI / 180);
  const unmeasured = lodChain({ bounds: first.bounds, coverage: "solid",
    levels: levels.map(({ observations }, index) => ({ ...TEXTURED_LOD_LEVELS[index]!, triangles: observations.triangleCount,
      distance: index < levels.length - 1 ? Number((radius / (TEXTURED_LOD_SWITCHES[index]! * tan)).toFixed(1)) : null })) });
  const glbs = Object.fromEntries(levels.map(({ bytes }, index) => [TEXTURED_LOD_LEVELS[index]!.variant, bytes]));
  const measured = await pool(() => measureLodSilhouettes(unmeasured, glbs, { workspace: path.join(root, "textured", `${item}-silhouette`), assetId: key }));
  const problems = checkLodChain(measured.chain, { impostor: "forbidden" });
  if (problems.length) throw new Error(`${key}: the LOD chain misses the policy (docs/levels-of-detail.md#kit-lod-policy):\n${problems.join("\n")}`);
  const descriptor = createHumanoidItemDescriptor({
    item: key, roles: first.roles,
    frames: heldItemDescriptor(key, first).frames, lodSelection: RANGER_ITEM_LOD_SELECTION, lods: texturedItemLods(measured.chain),
  });
  return { levels: levels.map(({ asset, observations }, index) => ({ variant: TEXTURED_LOD_LEVELS[index]!.variant, asset, observations })),
    descriptor, chain: measured.chain };
}

/** Each equipment entry's `humanoid-item-v2` attachment (#264): its role and its `grip` frame. */
export const RANGER_ITEM_ATTACHMENT = "humanoid-item";
/** Every recipe GLB's origin is its grip frame, so `grip` is the identity in the item's scene frame. */
export function rangerItemDescriptor(item: string, role: string, lods?: HumanoidItemLods): HumanoidItemDescriptor {
  return createHumanoidItemDescriptor({ item, roles: [role], frames: [{ name: "grip", translation: [0, 0, 0], rotation: [0, 0, 0, 1] }],
    ...(lods ? { lodSelection: RANGER_ITEM_LOD_SELECTION, lods } : {}) });
}
/** An item's `lods` from its LOD0 bounds and its levels' triangle counts, at the `WEAPON_LOD_SCREEN_SIZES` switch points. */
export function rangerItemLods(bounds: { min: number[]; max: number[] }, levels: readonly { variant: string; triangles: number }[]): HumanoidItemLods {
  const round = (value: number) => Math.round(value * 1e4) / 1e4 + 0;
  const radius = round(Math.hypot(...[0, 1, 2].map((axis) => bounds.max[axis]! - bounds.min[axis]!)) / 2);
  const tan = Math.tan((RANGER_ITEM_LOD_REFERENCE_FOV_Y / 2) * Math.PI / 180);
  return {
    boundingSphere: { center: [0, 1, 2].map((axis) => round((bounds.min[axis]! + bounds.max[axis]!) / 2)) as [number, number, number], radius },
    levels: levels.map(({ variant, triangles }, index) => {
      const minScreenSize = index < levels.length - 1 ? WEAPON_LOD_SCREEN_SIZES[index]! : 0;
      return { variant, triangles, minScreenSize, referenceMaxDistance: minScreenSize ? Number((radius / (minScreenSize * tan)).toFixed(2)) : null };
    }),
  };
}

/** Generate one weapon-recipe preset through the pinned Blender backend (ASSET_TOOLING_BLENDER) and store it. */
async function generateWeapon(root: string, piece: WeaponPiece, parameters: WeaponParameters = WEAPON_PRESETS[piece], label: string = piece) {
  const source = await readWeaponRecipeSource();
  const workspace = path.join(root, "weapons", label);
  await mkdir(workspace, { recursive: true });
  await writeFile(path.join(workspace, "weapon.py"), source.bytes);
  const spec = createWeaponAssetSpec({ assetId: `weapon.${label}`, parameters, scriptSha256: source.sha256, blenderVersion: source.blenderVersion });
  const specPath = path.join(workspace, "asset.json");
  await writeFile(specPath, `${canonicalJson(spec)}\n`);
  const generated = await generateAsset(specPath);
  const observations = generated.receipt.observations.script as { triangleCount: number; bounds: { min: number[]; max: number[] } };
  const glb = (await storeAssetObject(root, { bytes: await readFile(path.join(workspace, "weapon.glb")), kind: "mesh", mediaType: "model/gltf-binary" })).asset;
  return { asset: single(await cachedImport(root, { inputs: { source: glb }, parameters: { policy: POLICY } })), observations };
}

async function buildWeapon(root: string, piece: WeaponPiece) {
  return (await generateWeapon(root, piece)).asset;
}

/** #467: a throwable's `default`, `lod1` and `lod2` (fewer lathe segments, the same frame) and its descriptor `lods`. */
async function buildThrowable(root: string, piece: ThrowablePiece) {
  const levels = [
    { variant: DEFAULT_VARIANT, ...await generateWeapon(root, piece) },
    ...await Promise.all(LOD_LEVELS.map(async (level) =>
      ({ variant: level, ...await generateWeapon(root, piece, WEAPON_LOD_PRESETS[piece][level], `${piece}.${level}`) }))),
  ];
  const lods = rangerItemLods(levels[0]!.observations.bounds, levels.map(({ variant, observations }) => ({ variant, triangles: observations.triangleCount })));
  return { levels: levels.map(({ variant, asset }) => ({ variant, asset })), lods };
}

/** Generate one headwear-recipe preset through the pinned Blender backend and store it. */
export async function buildHeadwear(root: string, piece: HeadwearPiece) {
  const source = await readHeadwearRecipeSource();
  const workspace = path.join(root, "headwear", piece);
  await mkdir(workspace, { recursive: true });
  await writeFile(path.join(workspace, "headwear.py"), source.bytes);
  const spec = createHeadwearAssetSpec({ assetId: `headwear.${piece}`, parameters: HEADWEAR_PRESETS[piece], scriptSha256: source.sha256, blenderVersion: source.blenderVersion });
  const specPath = path.join(workspace, "asset.json");
  await writeFile(specPath, `${canonicalJson(spec)}\n`);
  await generateAsset(specPath);
  const glb = (await storeAssetObject(root, { bytes: await readFile(path.join(workspace, "headwear.glb")), kind: "mesh", mediaType: "model/gltf-binary" })).asset;
  return single(await cachedImport(root, { inputs: { source: glb }, parameters: { policy: POLICY } }));
}

/** The appearance descriptor's `headwear` list (#336): each piece's entry, socket and the appearance parts it hides. */
export function rangerHeadwearAppearance() {
  return RANGER_HEADWEAR.map(({ key, piece, label }) => ({
    id: key, entry: key, label, socket: HEADWEAR_CONTRACT.socket, hides: [...HEADWEAR_HIDES[piece]],
  }));
}

/** Generate one archery-recipe preset through the pinned Blender backend and import it (the bow keeps its skin). */
async function generateArchery(root: string, piece: ArcheryPiece, parameters: Record<string, unknown> = ARCHERY_PRESETS[piece], label: string = piece) {
  const source = await readArcheryRecipeSource();
  const workspace = path.join(root, "archery", label);
  await mkdir(workspace, { recursive: true });
  await writeFile(path.join(workspace, "archery.py"), source.bytes);
  const spec = createArcheryAssetSpec({ assetId: `archery.${label}`, parameters, scriptSha256: source.sha256, blenderVersion: source.blenderVersion });
  const specPath = path.join(workspace, "asset.json");
  await writeFile(specPath, `${canonicalJson(spec)}\n`);
  const generated = await generateAsset(specPath);
  const observations = generated.receipt.observations.script as { materials: string[]; triangleCount: number };
  const glb = (await storeAssetObject(root, { bytes: await readFile(path.join(workspace, "archery.glb")), kind: "mesh", mediaType: "model/gltf-binary" })).asset;
  return { asset: single(await cachedImport(root, { inputs: { source: glb }, parameters: { policy: POLICY } })), observations };
}

async function buildArchery(root: string, piece: ArcheryPiece) {
  return (await generateArchery(root, piece)).asset;
}

/** The bundle selections, assets and `humanoid-item` attachments of the equipment, and each item's LOD0 asset. */
export type EquipmentItems = { selections: Json[]; assets: AssetRef[]; attachments: AssetRef[]; items: Record<string, AssetRef> };

/**
 * Build every equipment item in its declared order: the weapons, the archery pieces, the headwear when `headwear` is
 * set (male figures only), then the throwables with their `lod1` and `lod2` variants. The Blender steps run through
 * `pool` (#427). `resize` brings an item's textures to game resolution; it is the identity unless the caller records its
 * resizes. #969's and #1300's textured items (`TEXTURED_ITEMS`) take their factor-only builds' places with their levels as
 * further variants; their atlases are already at game resolution, so `resize` leaves them alone.
 */
export async function buildEquipmentItems(root: string, { headwear, pool, log, resize = async (_key, asset) => asset }: {
  headwear: boolean; pool: <T>(task: () => Promise<T>) => Promise<T>; log: (line: string) => void;
  resize?: (key: string, asset: AssetRef) => Promise<AssetRef>;
}): Promise<EquipmentItems> {
  const out: EquipmentItems = { selections: [], assets: [], attachments: [], items: {} };
  const selectItem = async (key: string, role: string, asset: AssetRef, lods?: HumanoidItemLods, descriptor?: HumanoidItemDescriptor) => {
    out.selections.push({ key, variant: DEFAULT_VARIANT, attachments: [{ name: RANGER_ITEM_ATTACHMENT }] });
    out.assets.push(asset);
    const bytes = Buffer.from(`${canonicalJson(descriptor ?? rangerItemDescriptor(key, role, lods))}\n`);
    out.attachments.push((await storeAssetObject(root, { bytes, kind: RANGER_ITEM_ATTACHMENT, mediaType: "application/json" })).asset);
  };
  // The held items build in parallel (#427) and are selected in their declared order.
  const items: { key: string; role: string; build: () => Promise<AssetRef>; resize: boolean }[] = [
    ...RANGER_WEAPONS.map(({ key, piece }) => ({ key, role: WEAPON_ROLES[piece], resize: true, build: () => {
      log(`generate ${piece} (external.blender.script@1 weapon recipe, scene.import.gltf@2)`);
      return buildWeapon(root, piece);
    } })),
    ...RANGER_ARCHERY.map(({ key, piece }) => ({ key, role: ARCHERY_ROLES[piece], resize: true, build: () => {
      log(`generate ${piece} (external.blender.script@1 archery recipe, scene.import.gltf@2)`);
      return buildArchery(root, piece);
    } })),
    ...(headwear ? RANGER_HEADWEAR : []).map(({ key, piece }) => ({ key, role: HEADWEAR_CONTRACT.role, resize: false, build: () => {
      log(`generate ${piece} (external.blender.script@1 headwear recipe, scene.import.gltf@2)`);
      return buildHeadwear(root, piece);
    } })),
  ];
  // #969, #1300: the textured items build their levels and chains alongside, and take their factor-only builds' places.
  const texturing = Object.fromEntries(Object.entries(TEXTURED_ITEMS).map(([key, item]) => {
    log(`generate ${item} lod0-lod3 (external.blender.script@1 ${HAND_TOOLS[key] ? "hand-tools" : "textured-equipment"} recipe, scene.import.gltf@2) and its LOD chain`);
    return [key, buildTexturedItem(root, key, item, pool)];
  }));
  const selectTextured = async (key: string) => {
    const { levels, descriptor, chain } = await texturing[key]!;
    out.items[key] = levels[0]!.asset;
    out.selections.push({ key, variant: DEFAULT_VARIANT, attachments: [{ name: RANGER_ITEM_ATTACHMENT }, { name: ITEM_LOD_CHAIN_ATTACHMENT }] });
    out.assets.push(levels[0]!.asset);
    for (const [kind, value] of [[RANGER_ITEM_ATTACHMENT, descriptor], [ITEM_LOD_CHAIN_ATTACHMENT, { lodPolicy: KIT_LOD_POLICY, assets: [{ key, lodChain: chain }] }]] as const) {
      out.attachments.push((await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(value)}\n`), kind, mediaType: "application/json" })).asset);
    }
    for (const { variant, asset } of levels.slice(1)) {
      out.selections.push({ key, variant });
      out.assets.push(asset);
    }
  };
  const throwing = RANGER_THROWABLES.map(({ piece }) => pool(() => {
    log(`generate ${piece} and its lod1/lod2 (external.blender.script@1 weapon recipe, scene.import.gltf@2)`);
    return buildThrowable(root, piece);
  }));
  const holding = RANGER_HELD_ITEMS.map(({ key, item }) => TEXTURED_ITEMS[key] ? undefined : pool(() => {
    log(`generate ${item} (external.blender.script@1 held-items recipe, scene.import.gltf@2)`);
    return buildHeldItem(root, item);
  }));
  const tinkering = RANGER_TINKER_ITEMS.map(({ variants }) => variants.map(({ item }) => pool(() => {
    log(`generate ${item} (external.blender.script@1 held-items recipe, scene.import.gltf@2)`);
    return buildHeldItem(root, item);
  })));
  const built = await Promise.all(items.map((item) => TEXTURED_ITEMS[item.key] ? undefined : pool(item.build)));
  for (const [index, { key, role, resize: resized }] of items.entries()) {
    if (TEXTURED_ITEMS[key]) {
      await selectTextured(key);
      continue;
    }
    out.items[key] = built[index]!;
    await selectItem(key, role, resized ? await resize(key, out.items[key]!) : out.items[key]!);
  }
  // #467: the throwables are factor-only (no textures to resize); each level is a variant of its entry.
  for (const [index, { key, piece }] of RANGER_THROWABLES.entries()) {
    const { levels, lods } = await throwing[index]!;
    out.items[key] = levels[0]!.asset;
    await selectItem(key, WEAPON_ROLES[piece], levels[0]!.asset, lods);
    for (const { variant, asset } of levels.slice(1)) {
      out.selections.push({ key, variant });
      out.assets.push(asset);
    }
  }
  // #661: the held items follow every earlier entry, so those keep their order.
  for (const [index, { key }] of RANGER_HELD_ITEMS.entries()) {
    if (TEXTURED_ITEMS[key]) {
      await selectTextured(key);
      continue;
    }
    const { asset, observations } = await holding[index]!;
    out.items[key] = asset;
    await selectItem(key, observations.roles[0]!, asset, undefined, heldItemDescriptor(key, observations));
  }
  // #775: the Tinker's devices follow, the default state with the descriptor and each further state a variant.
  for (const [index, { key, variants }] of RANGER_TINKER_ITEMS.entries()) {
    const states = await Promise.all(tinkering[index]!);
    const { asset, observations } = states[0]!;
    out.items[key] = asset;
    await selectItem(key, observations.roles[0]!, asset, undefined, heldItemDescriptor(key, observations));
    for (const [state, { variant }] of variants.slice(1).entries()) {
      out.selections.push({ key, variant });
      out.assets.push(states[state + 1]!.asset);
    }
  }
  // #857: the further silhouettes follow every earlier entry, each with its `humanoid-item` descriptor and its looks.
  const selectWithLooks = async (key: string, asset: AssetRef, descriptor: HumanoidItemDescriptor, materials: readonly string[], looks: LookSet) => {
    out.items[key] = asset;
    out.selections.push({ key, variant: DEFAULT_VARIANT, attachments: [{ name: RANGER_ITEM_ATTACHMENT }, { name: ITEM_LOOKS_ATTACHMENT }] });
    out.assets.push(asset);
    for (const [kind, value] of [[RANGER_ITEM_ATTACHMENT, descriptor], [ITEM_LOOKS_ATTACHMENT, itemLooksDescriptor(key, materials, looks)]] as const) {
      out.attachments.push((await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(value)}\n`), kind, mediaType: "application/json" })).asset);
    }
  };
  const more = await Promise.all(EQUIPMENT_MORE_ITEMS.map(({ item }) => pool(() => {
    log(`generate ${item} (external.blender.script@1 held-items recipe, scene.import.gltf@2)`);
    return buildHeldItem(root, item);
  })));
  for (const [index, { key, looks }] of EQUIPMENT_MORE_ITEMS.entries()) {
    const { asset, observations } = more[index]!;
    await selectWithLooks(key, asset, heldItemDescriptor(key, observations), observations.materials, looks);
  }
  const moreArchery = await Promise.all(EQUIPMENT_MORE_ARCHERY.map(({ piece, parameters, label }) => pool(() => {
    log(`generate ${label} (external.blender.script@1 archery recipe, scene.import.gltf@2)`);
    return generateArchery(root, piece, parameters, label);
  })));
  for (const [index, { key, piece, looks }] of EQUIPMENT_MORE_ARCHERY.entries()) {
    const { asset, observations } = moreArchery[index]!;
    await selectWithLooks(key, asset, rangerItemDescriptor(key, ARCHERY_ROLES[piece]), observations.materials, looks);
  }
  return out;
}
