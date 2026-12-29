// Who the toy people are (docs/toy-people.md#people): each person a build, the parts they wear and the colours of its slots. The
// build makes one model of each from the parts of adapters/blender/toy_people_wardrobe.py; a game can put others together the same way.
import type { ToySkeleton } from "./toy-people-clips.js";

export const TOY_BUILDS = ["woman", "man", "slim", "elder", "broad", "child"] as const;
export type ToyBuild = (typeof TOY_BUILDS)[number];
export const TOY_SKELETON_OF: Readonly<Record<ToyBuild, ToySkeleton>> = { woman: "adult", man: "adult", slim: "adult", elder: "adult", broad: "broad", child: "child" };
/** The colours a person has, as `SLOTS` of toy_people_shapes.py numbers them. Slot 0 is a fixed colour. */
export const TOY_SLOTS = ["fixed", "skin", "hands", "hair", "top", "trim", "bottom", "shoes", "over", "overtrim", "hat", "hatband", "bag"] as const;
export type ToySlot = Exclude<(typeof TOY_SLOTS)[number], "fixed">;
export type ToyColours = Partial<Record<ToySlot, string>>;

export type ToyLook = {
  build: ToyBuild;
  /** The parts by name, without their kind: `face: "smile"` is `head.smile`. */
  face: "smile" | "grin" | "calm" | "old" | "freckles" | "stubble" | "gruff" | "laugh"; brows: "soft" | "thick" | "stern" | "raised";
  hair?: string; beard?: "full" | "long" | "moustache"; glasses?: "glasses" | "sunglasses"; hat?: string;
  top: string; bottom: string; shoes: string; over?: readonly string[]; bag?: readonly string[];
  colours: ToyColours;
};
export type ToyRole = "visitor" | "keeper" | "janitor" | "mechanic" | "vendor" | "farmer" | "worker" | "raider";
export type ToyPerson = ToyLook & {
  id: string; label: string; role: ToyRole;
  /** How tall they stand beside others of their build. */
  scale?: number;
  /** The walk and the standing clip that suit them. */
  walk: string; idle: string;
  /** What they hold at work: the kit's prop. */
  tool?: string;
};

/** The names of the parts a look is made of, from the skin out. A head of hair under a hat is its flat version. */
export function toyParts({ face, brows, hair, beard, glasses, hat, top, bottom, shoes, over = [], bag = [] }: Omit<ToyLook, "build" | "colours">): string[] {
  return [
    `head.${face}`, `brows.${brows}`, ...(hair ? [`hair.${hair}${hat ? ".hat" : ""}`] : []), ...(beard ? [`beard.${beard}`] : []), ...(glasses ? [`face.${glasses}`] : []), ...(hat ? [`hat.${hat}`] : []),
    "hands", `top.${top}`, `bottom.${bottom}`, `shoes.${shoes}`, ...over.map((name) => `over.${name}`), ...bag.map((name) => `bag.${name}`),
  ];
}

/** Colours that go together, for giving a crowd of the same few models different ones. */
export const TOY_PALETTE = {
  skin: ["#f6d3b3", "#f0c19a", "#e0a578", "#c98a5e", "#a56c45", "#7d4f34", "#5b3828"],
  hair: ["#2a1d1a", "#4a2e20", "#7a4a29", "#a8642f", "#d9a14f", "#c4542a", "#9a948c", "#ece8e0"],
  top: ["#e4604e", "#4d8fd1", "#f2c14e", "#57b39a", "#b07fd1", "#f08a3e", "#5bb7d6", "#e67fa2", "#f4efe2", "#6f9a4f"],
  trim: ["#f4efe2", "#d8503f", "#2f5d8a", "#f2c14e", "#3d6b57"],
  bottom: ["#3f5f92", "#5b6b7a", "#7a6248", "#4c7a5c", "#8a5f86", "#2f3d55", "#b89a68"],
  shoes: ["#e4604e", "#f1ede2", "#4a3527", "#3f5f92", "#57b39a", "#f2c14e"],
  bag: ["#e4604e", "#3f77b5", "#6f9a4f", "#f2c14e", "#8a5f86"],
  hat: ["#e4604e", "#f1ddb0", "#4d8fd1", "#57b39a", "#f2c14e"],
} as const;

const skin = (colour: string) => ({ skin: colour, hands: colour });
const [PORCELAIN, FAIR, TAN, OLIVE, BROWN, DARK, DEEP] = TOY_PALETTE.skin;
const [BLACK, ESPRESSO, CHESTNUT, COPPER, BLOND, GINGER, GREY, WHITE] = TOY_PALETTE.hair;
const KEEPER = { top: "#c9a862", bottom: "#8f7a48", shoes: "#5d4128", hat: "#b08f52", hatband: "#4f7a4c", overtrim: "#5d4128" };
const JANITOR = { top: "#3f8f7a", trim: "#f2e9cf", bottom: "#2f6658", shoes: "#3c3a3a", hat: "#2f6658", hatband: "#f2e9cf", hands: "#f2c14e" };
const MECHANIC = { top: "#e6e0d0", trim: "#e6e0d0", over: "#e0873a", bottom: "#e0873a", shoes: "#4a3a30", hat: "#f2c14e", hatband: "#f2c14e", overtrim: "#5d4128" };
const BUILDER = { shoes: "#5d4128", hat: "#f2b83a", hatband: "#f2b83a", overtrim: "#5d4128" };

export const TOY_PEOPLE: readonly ToyPerson[] = [
  // -- visitors ---------------------------------------------------------------------------------------------------------
  { id: "visitor-mum", label: "Mum with a shoulder bag", role: "visitor", build: "woman", walk: "Walk", idle: "Idle", face: "smile", brows: "soft", hair: "bob", top: "stripes", bottom: "jeans", shoes: "trainers", bag: ["shoulder"],
    colours: { ...skin(FAIR), hair: CHESTNUT, top: "#f4efe2", trim: "#d8503f", bottom: "#3f5f92", shoes: "#e4604e", bag: "#b5743c" } },
  { id: "visitor-dad", label: "Dad with a camera", role: "visitor", build: "man", walk: "Walk_Casual", idle: "Idle_Shift", face: "grin", brows: "thick", hair: "short", top: "tee", bottom: "shorts", shoes: "trainers", bag: ["camera"],
    colours: { ...skin(BROWN), hair: BLACK, top: "#f2b63f", trim: "#f2b63f", bottom: "#4c7a5c", shoes: "#f1ede2" } },
  { id: "visitor-girl", label: "Girl with bunches and a backpack", role: "visitor", build: "child", walk: "Walk_Happy", idle: "Idle_Look", face: "laugh", brows: "raised", hair: "bunches", top: "paw", bottom: "shorts", shoes: "trainers", bag: ["backpack"],
    colours: { ...skin(PORCELAIN), hair: GINGER, top: "#57b39a", trim: "#f2c14e", bottom: "#3f5f92", shoes: "#e4604e", bag: "#e4604e" } },
  { id: "visitor-boy", label: "Boy in a cap", role: "visitor", build: "child", walk: "Walk_Happy", idle: "Idle_Shift", face: "freckles", brows: "soft", hair: "tousled", hat: "cap", top: "stripes", bottom: "shorts", shoes: "trainers",
    colours: { ...skin(FAIR), hair: COPPER, top: "#f4efe2", trim: "#4d8fd1", bottom: "#b8553f", shoes: "#3f5f92", hat: "#4d8fd1", hatband: "#f2c14e" } },
  { id: "visitor-grandma", label: "Grandma in a sun hat", role: "visitor", build: "elder", scale: .95, walk: "Walk_Old", idle: "Idle", face: "old", brows: "soft", hair: "bob", hat: "sun", glasses: "glasses", top: "blouse", bottom: "floral", shoes: "shoes", bag: ["shoulder"],
    colours: { ...skin(PORCELAIN), hair: WHITE, top: "#b98fd1", trim: "#f4efe2", bottom: "#7f6aa8", shoes: "#6b4a30", hat: "#f1ddb0", hatband: "#b07fd1", bag: "#8a5f86" } },
  { id: "visitor-grandpa", label: "Grandpa in a flat cap", role: "visitor", build: "elder", walk: "Walk_Old", idle: "Idle_Hips", face: "old", brows: "thick", hair: "ring", hat: "flat", beard: "moustache", top: "jumper", bottom: "trousers", shoes: "shoes",
    colours: { ...skin(FAIR), hair: WHITE, top: "#6f9a6a", trim: "#4f7a50", bottom: "#8a7455", shoes: "#4a3527", hat: "#9a8a68" } },
  { id: "visitor-student", label: "Student with a big backpack", role: "visitor", build: "slim", walk: "Walk_Casual", idle: "Idle_Look", face: "calm", brows: "soft", hair: "quiff", glasses: "glasses", top: "jacket", bottom: "jeans", shoes: "trainers", bag: ["backpack"],
    colours: { ...skin(TAN), hair: BLACK, top: "#4d8fd1", trim: "#2f4f7a", bottom: "#5b6b7a", shoes: "#f1ede2", bag: "#f08a3e" } },
  { id: "visitor-tourist", label: "Tourist with sunglasses", role: "visitor", build: "broad", walk: "Walk", idle: "Idle_Hips", face: "smile", brows: "thick", hair: "buzz", hat: "sun", glasses: "sunglasses", top: "shirt", bottom: "shorts", shoes: "shoes", bag: ["camera"],
    colours: { ...skin("#eab18c"), hair: ESPRESSO, top: "#5bb7d6", trim: "#5bb7d6", bottom: "#d9c18a", shoes: "#7a5a3c", hat: "#f4efe2", hatband: "#2f5d8a" } },
  { id: "visitor-woman", label: "Woman in a long skirt", role: "visitor", build: "woman", walk: "Walk_Happy", idle: "Idle_Shift", face: "grin", brows: "raised", hair: "curls", top: "blouse", bottom: "skirt", shoes: "shoes",
    colours: { ...skin(DARK), hair: BLACK, top: "#f2c14e", trim: "#f4efe2", bottom: "#d8604a", shoes: "#4a3527" } },
  { id: "visitor-runner", label: "Woman with a ponytail", role: "visitor", build: "slim", walk: "Walk_Brisk", idle: "Idle", face: "smile", brows: "soft", hair: "ponytail", top: "tee", bottom: "trousers", shoes: "trainers",
    colours: { ...skin(OLIVE), hair: ESPRESSO, top: "#e67fa2", trim: "#f4efe2", bottom: "#3a4666", shoes: "#57b39a" } },
  { id: "visitor-beard", label: "Man with a beard and a beanie", role: "visitor", build: "man", walk: "Walk_Casual", idle: "Idle", face: "stubble", brows: "thick", hair: "short", hat: "beanie", beard: "full", top: "plaid", bottom: "turned", shoes: "boots",
    colours: { ...skin(FAIR), hair: COPPER, top: "#c9483b", trim: "#c9483b", bottom: "#3d5078", shoes: "#6b4a30", hat: "#4c7a78", hatband: "#f1ddb0" } },
  { id: "visitor-teen", label: "Girl with long hair", role: "visitor", build: "slim", scale: .92, walk: "Walk_Happy", idle: "Idle_Look", face: "freckles", brows: "raised", hair: "long", top: "jumper", bottom: "jeans", shoes: "trainers",
    colours: { ...skin(PORCELAIN), hair: BLOND, top: "#b07fd1", trim: "#f4efe2", bottom: "#4a6a9c", shoes: "#f1ede2" } },
  { id: "visitor-uncle", label: "Man in a scarf", role: "visitor", build: "broad", walk: "Walk", idle: "Idle_Shift", face: "grin", brows: "thick", hair: "curls", beard: "moustache", top: "jacket", bottom: "trousers", shoes: "shoes", over: ["scarf"],
    colours: { ...skin(DEEP), hair: BLACK, top: "#4c7a5c", trim: "#33543f", bottom: "#7a6248", shoes: "#3a2a20", overtrim: "#f2c14e" } },
  { id: "visitor-schoolboy", label: "Schoolboy with a backpack", role: "visitor", build: "child", scale: 1.12, walk: "Walk", idle: "Idle", face: "grin", brows: "thick", hair: "curls", top: "tee", bottom: "jeans", shoes: "trainers", bag: ["backpack"],
    colours: { ...skin(DARK), hair: BLACK, top: "#f08a3e", trim: "#f4efe2", bottom: "#4a6a9c", shoes: "#f1ede2", bag: "#3f77b5" } },
  // -- the zoo's staff -------------------------------------------------------------------------------------------------------
  { id: "keeper-woman", label: "Keeper with a ponytail", role: "keeper", build: "woman", walk: "Walk", idle: "Idle", tool: "feed-bucket", face: "smile", brows: "soft", hair: "ponytail", hat: "keeper", top: "keeper", bottom: "trousers", shoes: "boots", over: ["belt"],
    colours: { ...skin(TAN), hair: CHESTNUT, ...KEEPER } },
  { id: "keeper-man", label: "Keeper in shorts", role: "keeper", build: "man", walk: "Walk", idle: "Idle_Hips", tool: "bucket", face: "grin", brows: "thick", hair: "short", hat: "keeper", top: "keeper", bottom: "shorts", shoes: "boots", over: ["belt"],
    colours: { ...skin(DARK), hair: BLACK, ...KEEPER } },
  { id: "keeper-old", label: "Head keeper", role: "keeper", build: "elder", walk: "Walk_Casual", idle: "Idle_Look", tool: "broom", face: "old", brows: "thick", hair: "short", hat: "keeper", beard: "full", top: "keeper", bottom: "trousers", shoes: "wellies", over: ["vest", "belt"],
    colours: { ...skin(FAIR), hair: GREY, ...KEEPER, shoes: "#4f7a4c", over: "#7a5c38" } },
  { id: "janitor-man", label: "Janitor with a moustache", role: "janitor", build: "man", walk: "Walk_Casual", idle: "Idle_Shift", tool: "broom", face: "calm", brows: "thick", hair: "short", hat: "cap", beard: "moustache", top: "work", bottom: "trousers", shoes: "boots",
    colours: { ...skin(OLIVE), hair: ESPRESSO, ...JANITOR } },
  { id: "janitor-woman", label: "Janitor in dungarees", role: "janitor", build: "woman", walk: "Walk", idle: "Idle_Hips", tool: "broom", face: "smile", brows: "soft", hair: "bun", hat: "bandana", top: "tee", bottom: "wide", shoes: "trainers", over: ["dungarees"],
    colours: { ...skin(BROWN), hair: BLACK, ...JANITOR, top: "#f2e9cf", over: "#3f8f7a", bottom: "#3f8f7a", hat: "#e4604e" } },
  { id: "mechanic-woman", label: "Mechanic with a cap", role: "mechanic", build: "woman", walk: "Walk_Brisk", idle: "Idle_Hips", tool: "spanner", face: "grin", brows: "raised", hair: "bun", hat: "cap", top: "shirt", bottom: "turned", shoes: "boots", over: ["dungarees", "toolbelt"],
    colours: { ...skin(PORCELAIN), hair: GINGER, ...MECHANIC } },
  { id: "mechanic-man", label: "Mechanic with a hard hat", role: "mechanic", build: "broad", walk: "Walk", idle: "Idle", tool: "toolbox", face: "stubble", brows: "thick", hair: "buzz", hat: "hard", top: "shirt", bottom: "jeans", shoes: "boots", over: ["dungarees", "toolbelt"],
    colours: { ...skin(TAN), hair: ESPRESSO, ...MECHANIC } },
  { id: "vendor-woman", label: "Ice-cream seller", role: "vendor", build: "slim", walk: "Walk", idle: "Idle", tool: "ice-cream", face: "laugh", brows: "raised", hair: "bun", hat: "cap", top: "stripes", bottom: "trousers", shoes: "trainers", over: ["apron"],
    colours: { ...skin(BROWN), hair: BLACK, top: "#f4efe2", trim: "#e67fa2", bottom: "#5b6b7a", shoes: "#f1ede2", over: "#e67fa2", overtrim: "#f4efe2", hat: "#e67fa2", hatband: "#f4efe2" } },
  { id: "vendor-man", label: "Food seller", role: "vendor", build: "broad", walk: "Walk_Casual", idle: "Idle_Shift", tool: "bread-roll", face: "smile", brows: "thick", hair: "side", beard: "moustache", top: "shirt", bottom: "trousers", shoes: "shoes", over: ["apron"],
    colours: { ...skin("#eab18c"), hair: ESPRESSO, top: "#f4efe2", trim: "#f4efe2", bottom: "#3d4a5c", shoes: "#3a2a20", over: "#d8503f", overtrim: "#f4efe2" } },
  // -- the farm ----------------------------------------------------------------------------------------------------------------
  { id: "farm-woman", label: "Farmer in a straw hat", role: "farmer", build: "woman", walk: "Walk", idle: "Idle", tool: "hoe", face: "freckles", brows: "soft", hair: "plait", hat: "straw", top: "plaid", bottom: "turned", shoes: "wellies", over: ["dungarees"],
    colours: { ...skin(FAIR), hair: COPPER, top: "#e4604e", trim: "#f2c14e", over: "#4a74ad", bottom: "#4a74ad", shoes: "#5f9a55", hat: "#efc968", hatband: "#d8503f" } },
  { id: "farm-man", label: "Farmer with a beard", role: "farmer", build: "man", walk: "Walk_Casual", idle: "Idle_Hips", tool: "rake", face: "stubble", brows: "thick", hair: "short", beard: "full", hat: "flat", top: "shirt", bottom: "trousers", shoes: "boots", over: ["vest"],
    colours: { ...skin(TAN), hair: CHESTNUT, top: "#f4efe2", trim: "#f4efe2", over: "#6f8a4a", bottom: "#7a6248", shoes: "#5d4128", hat: "#8f8a5c" } },
  { id: "farm-grandma", label: "Baker in an apron", role: "farmer", build: "elder", scale: .94, walk: "Walk_Old", idle: "Idle", tool: "mixing-bowl", face: "old", brows: "soft", hair: "bun", glasses: "glasses", top: "blouse", bottom: "skirt", shoes: "shoes", over: ["apron"],
    colours: { ...skin(PORCELAIN), hair: GREY, top: "#5b9ab5", trim: "#f4efe2", bottom: "#7a4a5c", shoes: "#4a3527", over: "#f7f1e0", overtrim: "#d8503f" } },
  { id: "farm-grandpa", label: "Old farmer", role: "farmer", build: "elder", walk: "Walk_Old", idle: "Idle_Look", tool: "watering-can", face: "old", brows: "thick", hair: "ring", beard: "long", hat: "straw", top: "plaid", bottom: "trousers", shoes: "wellies", over: ["dungarees"],
    colours: { ...skin(FAIR), hair: WHITE, top: "#4d8fd1", trim: "#4d8fd1", over: "#8a6a48", bottom: "#8a6a48", shoes: "#3d6b57", hat: "#d9b45c", hatband: "#6b4a30" } },
  { id: "farm-girl", label: "Farm girl", role: "farmer", build: "child", walk: "Walk_Happy", idle: "Idle_Shift", tool: "feed-bowl", face: "grin", brows: "soft", hair: "plait", top: "tee", bottom: "turned", shoes: "wellies", over: ["dungarees"],
    colours: { ...skin(OLIVE), hair: ESPRESSO, top: "#f2c14e", trim: "#e4604e", over: "#c25a7c", bottom: "#c25a7c", shoes: "#4d8fd1" } },
  { id: "farm-boy", label: "Farm boy", role: "farmer", build: "child", scale: 1.06, walk: "Walk_Happy", idle: "Idle_Look", tool: "bucket", face: "laugh", brows: "raised", hair: "tousled", hat: "straw", top: "plaid", bottom: "jeans", shoes: "wellies",
    colours: { ...skin(PORCELAIN), hair: BLOND, top: "#6f9a4f", trim: "#6f9a4f", bottom: "#4a6a9c", shoes: "#e4604e", hat: "#efc968", hatband: "#4d8fd1" } },
  { id: "farm-hand", label: "Farm hand with a bandana", role: "farmer", build: "broad", walk: "Walk", idle: "Idle_Shift", tool: "shovel", face: "smile", brows: "thick", hair: "buzz", hat: "bandana", top: "tee", bottom: "jeans", shoes: "boots", over: ["belt"],
    colours: { ...skin(DEEP), hair: BLACK, hands: "#d9b45c", top: "#e08a3e", trim: "#e08a3e", bottom: "#46689a", shoes: "#5d4128", hat: "#d8503f", overtrim: "#5d4128" } },
  // -- the settlement's builders and workers ------------------------------------------------------------------------------------------
  { id: "worker-man", label: "Builder with a hammer", role: "worker", build: "man", walk: "Walk_Brisk", idle: "Idle_Hips", tool: "hammer", face: "stubble", brows: "thick", hair: "short", hat: "hard", top: "tee", bottom: "jeans", shoes: "boots", over: ["hivis", "toolbelt"],
    colours: { ...skin(TAN), hair: CHESTNUT, top: "#4c7a78", trim: "#4c7a78", bottom: "#46587a", over: "#f08a3e", ...BUILDER } },
  { id: "worker-woman", label: "Builder with a plait", role: "worker", build: "woman", walk: "Walk", idle: "Idle", tool: "hammer", face: "calm", brows: "soft", hair: "plait", hat: "hard", top: "work", bottom: "turned", shoes: "boots", over: ["toolbelt"],
    colours: { ...skin(BROWN), hair: BLACK, top: "#6f8a4a", trim: "#f2c14e", bottom: "#6b5a48", ...BUILDER } },
  { id: "settler-man", label: "Settler with an axe", role: "worker", build: "broad", walk: "Walk", idle: "Idle_Shift", tool: "axe", face: "smile", brows: "thick", hair: "short", beard: "full", top: "tunic", bottom: "trousers", shoes: "boots", over: ["belt"],
    colours: { ...skin(FAIR), hair: GINGER, top: "#5a8a5c", trim: "#d9c18a", bottom: "#6b5a48", shoes: "#4a3527", overtrim: "#5d4128" } },
  { id: "settler-woman", label: "Settler with a basket", role: "worker", build: "woman", walk: "Walk", idle: "Idle", tool: "basket", face: "smile", brows: "soft", hair: "long", top: "tunic", bottom: "skirt", shoes: "boots", over: ["belt"],
    colours: { ...skin(OLIVE), hair: ESPRESSO, top: "#e0d2b0", trim: "#8a4a3a", bottom: "#4f6f8a", shoes: "#4a3527", overtrim: "#6b4a30" } },
  // -- raiders, from the common bandit to the chief ---------------------------------------------------------------------------------------
  { id: "raider-bandit", label: "Bandit with a club", role: "raider", build: "man", walk: "Walk_Brisk", idle: "Guard", tool: "club", face: "gruff", brows: "stern", hair: "tousled", hat: "bandana", beard: "moustache", top: "rags", bottom: "trousers", shoes: "boots", over: ["vest", "belt"],
    colours: { ...skin(TAN), hair: BLACK, top: "#8a3a34", trim: "#5c2824", bottom: "#4b4038", shoes: "#3a2a20", over: "#5a4232", overtrim: "#2f2621", hat: "#b03a34" } },
  { id: "raider-torch", label: "Hooded raider with a torch", role: "raider", build: "slim", walk: "March", idle: "Guard", tool: "torch", face: "gruff", brows: "stern", hat: "hood", top: "tunic", bottom: "trousers", shoes: "boots", over: ["coat", "belt"],
    colours: { ...skin(FAIR), hair: ESPRESSO, top: "#6b3a34", trim: "#3f2622", bottom: "#3f3a36", shoes: "#2f2621", over: "#4a2f2c", overtrim: "#2a211d", hat: "#4a2f2c" } },
  { id: "raider-archer", label: "Raider with a bow", role: "raider", build: "woman", walk: "Walk_Brisk", idle: "Bow_Ready", tool: "bow", face: "calm", brows: "stern", hair: "ponytail", top: "tunic", bottom: "trousers", shoes: "boots", over: ["vest", "belt"], bag: ["quiver"],
    colours: { ...skin(BROWN), hair: "#8a2f24", top: "#7a4a3a", trim: "#d9b45c", bottom: "#3f3a36", shoes: "#3a2a20", over: "#4a3a2e", overtrim: "#2a211d", bag: "#7a5433" } },
  { id: "raider-shield", label: "Raider with a sword and a shield", role: "raider", build: "man", walk: "Walk", idle: "Shield_Up", tool: "sword", face: "stubble", brows: "stern", hair: "short", hat: "helmet", beard: "full", top: "tunic", bottom: "trousers", shoes: "boots", over: ["armour", "belt"],
    colours: { ...skin(FAIR), hair: CHESTNUT, top: "#5c3030", trim: "#3a2222", bottom: "#453c36", shoes: "#2f2621", over: "#8d949c", overtrim: "#3a2a20", hat: "#8d949c", hatband: "#6b5a48" } },
  { id: "raider-brute", label: "Armoured brute", role: "raider", build: "broad", scale: 1.12, walk: "Walk", idle: "Guard", tool: "axe", face: "gruff", brows: "stern", hat: "helmet", hair: "buzz", beard: "long", top: "tunic", bottom: "trousers", shoes: "boots", over: ["armour", "belt"],
    colours: { ...skin(OLIVE), hair: BLACK, top: "#2f2a33", trim: "#1f1b22", bottom: "#2f2a33", shoes: "#241c18", over: "#4e5663", overtrim: "#6b3a2a", hat: "#4e5663", hatband: "#b8913f" } },
  { id: "raider-chief", label: "Chief with horns", role: "raider", build: "broad", scale: 1.25, walk: "Walk", idle: "Guard", tool: "axe", face: "gruff", brows: "stern", hair: "long", hat: "horns", beard: "long", top: "rags", bottom: "trousers", shoes: "boots", over: ["armour", "fur", "belt"],
    colours: { ...skin("#d9a27c"), hair: "#9a3f1e", top: "#6a2a2a", trim: "#4a2020", bottom: "#3a3230", shoes: "#2f2118", over: "#b8913f", overtrim: "#8d7a62", hat: "#b8913f", hatband: "#6b5a48" } },
];
