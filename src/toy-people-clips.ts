// The clips the toy people play (docs/toy-people.md#clips): each a clip of the humanoid animation kit under a short name, with
// how the mittens close, what the hands must reach and which tool belongs in them. `src/toy-people-fit.ts` carries it out.

/** The toy people's skeletons: grown-ups, broad ones (wider shoulders and hips) and children. */
export const TOY_SKELETONS = ["adult", "broad", "child"] as const;
export type ToySkeleton = (typeof TOY_SKELETONS)[number];
/** How far a mitten is closed. */
export type Grip = "easy" | "flat" | "round" | "fist";
export type Side = "l" | "r";
export type ToyClip = {
  /** The humanoid kit's clip it comes from, and the one whose legs a clip of the upper body stands on. */
  from: string; over?: string;
  what: string;
  /** How each hand holds; both hands are easy when absent. */
  hands?: Partial<Record<Side, Grip>>;
  /** The hand that leads on a tool both hands hold: the other one stays on its shaft. */
  shaft?: Side;
  /** The hands that go to the mouth or the eyes when they come near the face. */
  face?: { to: "mouth" | "eyes"; hands: readonly Side[]; /** How far before the face the palm stays, in metres. */ off: number; /** How far from the face the recorded hand may be and still mean it, in metres. */ from?: number };
  /** Degrees the arms are swung down to the side from above the head; below the shoulder, less than 0 raises them. */
  spread?: Partial<Record<Side, number>>;
  /** Metres the raised hands go further (left, up, ahead of the chest, for a grown-up). */
  shift?: Partial<Record<Side, readonly [number, number, number]>>;
  /** Degrees the head is lifted beyond the others': for work done bent low, where the big head would touch the ground. */
  chin?: number;
  /** Turn the leading hand so its tool lies along both fists, dipped by so many degrees: the recorded person held something else. */
  align?: number;
  /** The things in use, by socket: names of the kit's props. */
  holds?: Partial<Record<string, string>>;
  /** Play it faster or slower than it was recorded. */
  pace?: number;
  /** From this moment on (seconds) the eyes are shut. */
  shut?: number;
};
export type ToyFamily = "everyday" | "work" | "raid";
export const TOY_FAMILIES: readonly { family: ToyFamily; label: string }[] = [
  { family: "everyday", label: "Standing, walking and visiting" }, { family: "work", label: "Work and animals" }, { family: "raid", label: "Raids and fights" },
];

const TOOL = "hand_r.weapon", STAFF = "hand_r.staff";
const bothFists = { l: "fist", r: "fist" } as const, right = { r: "fist" } as const;

export const TOY_CLIPS: Readonly<Record<ToyFamily, Readonly<Record<string, ToyClip>>>> = {
  everyday: {
    Idle: { from: "Stand_Easy_Loop", what: "stands and breathes" },
    Idle_Shift: { from: "Wait_Shift_Loop", what: "waits, shifting from foot to foot" },
    Idle_Look: { from: "Wait_Bus_Loop", over: "Stand_Easy_Loop", what: "waits and looks about" },
    Idle_Hips: { from: "Wait_Hips_Loop", what: "stands with the hands on the hips", hands: { l: "round", r: "round" } },
    Idle_Rail: { from: "Idle_Rail_Loop", what: "leans on a fence and watches", hands: { l: "round", r: "round" } },
    Walk: { from: "Walk_Easy_Loop", what: "walks" },
    Walk_Casual: { from: "Walk_Casual_Loop", what: "strolls" },
    Walk_Happy: { from: "Walk_Happy_Loop", what: "walks with a swing" },
    Walk_Old: { from: "Walk_Old_Loop", what: "walks stooped, in short steps" },
    Walk_Brisk: { from: "Walk_Brisk_Loop", what: "walks fast" },
    Jog: { from: "Jog_Easy_Loop", what: "jogs", hands: { l: "round", r: "round" } },
    Run: { from: "Run_Easy_Loop", what: "runs", hands: { l: "round", r: "round" } },
    Flee: { from: "Run_Panic_Loop", what: "runs away with the arms up", hands: { l: "flat", r: "flat" }, spread: { l: 20, r: 20 } },
    Wave: { from: "Emote_Wave", over: "Stand_Easy_Loop", what: "waves", hands: { r: "flat" }, shift: { r: [-.17, .21, -.04] } },
    Point: { from: "Emote_Point", over: "Stand_Easy_Loop", what: "points at something", hands: { r: "round" }, shift: { r: [0, .20, .06] } },
    Cheer: { from: "Cheer_Arms_Loop", what: "cheers, both arms up", hands: { l: "flat", r: "flat" }, spread: { l: 24, r: 24 } },
    Cheer_Jump: { from: "Cheer_Jump_Loop", what: "cheers and hops" },
    Clap: { from: "Emote_Clap", over: "Stand_Easy_Loop", what: "claps", hands: { l: "flat", r: "flat" } },
    Laugh: { from: "Emote_Laugh", over: "Stand_Easy_Loop", what: "laughs" },
    Talk: { from: "Idle_Talking_Loop", what: "talks with the hands" },
    Talk_Explain: { from: "Talk_Gesture_A", over: "Stand_Easy_Loop", what: "explains something" },
    Nod: { from: "Emote_Yes", over: "Stand_Easy_Loop", what: "nods" },
    Shake_Head: { from: "Emote_No", over: "Stand_Easy_Loop", what: "shakes the head" },
    Shrug: { from: "Emote_Shrug", over: "Stand_Easy_Loop", what: "shrugs" },
    Sit_Down: { from: "Sit_Chair_Enter", what: "sits down" },
    Sit: { from: "Sit_Chair_Loop", what: "sits" },
    Sit_Talk: { from: "Sitting_Talking_Loop", what: "sits and talks" },
    Stand_Up: { from: "Sit_Chair_Exit", what: "gets up from a seat" },
    Eat: { from: "Eat_Standing", what: "eats out of the hand", hands: { l: "round", r: "round" }, face: { to: "mouth", hands: ["l", "r"], off: .055, from: .30 }, holds: { "hand_r.weapon": "ice-cream" } },
    Drink: { from: "Drink_Standing", what: "drinks", hands: { l: "easy", r: "round" }, face: { to: "mouth", hands: ["r"], off: .060 }, holds: { "hand_r.weapon": "cup" } },
    Eat_Sit: { from: "Eat_Seated", what: "eats, sitting", hands: { l: "round", r: "round" }, face: { to: "mouth", hands: ["r"], off: .055 }, holds: { "hand_r.weapon": "bread-roll" } },
    Drink_Sit: { from: "Drink_Seated", what: "drinks, sitting", hands: { l: "easy", r: "round" }, face: { to: "mouth", hands: ["r"], off: .060 }, holds: { "hand_r.weapon": "cup" } },
    Take_Photo: { from: "Take_Photo", what: "raises a camera, takes a picture and lowers it", hands: { l: "round", r: "round" }, face: { to: "eyes", hands: ["l", "r"], off: .075, from: .42 }, holds: { "hand_r.camera": "camera" } },
    Read_Map: { from: "Check_Handheld_Loop", what: "reads a map", hands: { l: "round", r: "easy" }, holds: { "hand_l.map": "map" } },
  },
  work: {
    Sweep: { from: "Sweep_Loop", what: "sweeps with a broom", hands: bothFists, shaft: "r", holds: { [STAFF]: "broom" } },
    Hammer: { from: "Repair_Hammer_Loop", what: "hammers low down", chin: 22, hands: right, holds: { [TOOL]: "hammer" } },
    Hammer_Bench: { from: "Hammer_Nail_Loop", what: "hammers on a bench", chin: 16, hands: right, holds: { [TOOL]: "hammer" } },
    Repair: { from: "Fixing_Kneeling", what: "kneels down, mends something and gets up", chin: 26, hands: right, holds: { [TOOL]: "spanner" } },
    Carry: { from: "Carry_Box_Stand_Loop", what: "stands with a load before the body", hands: { l: "flat", r: "flat" }, holds: { "chest.load": "crate" } },
    Carry_Walk: { from: "Carry_Box_Walk_Loop", what: "walks with a load before the body", hands: { l: "flat", r: "flat" }, holds: { "chest.load": "crate" } },
    Bucket_Walk: { from: "Carry_Hang_Walk_Loop", over: "Walk_Easy_Loop", what: "walks with a bucket or a tool box hanging from the hand", hands: right, holds: { "hand_r.hang": "bucket" } },
    Lift: { from: "Load_Box", what: "lifts a load from the ground and puts it in at chest height", hands: { l: "flat", r: "flat" } },
    Push_Cart: { from: "Push_Cart_Loop", what: "pushes a cart", hands: bothFists, holds: { "ground.cart": "cart" } },
    Wheelbarrow: { from: "Wheelbarrow_Loop", what: "pushes a wheelbarrow", hands: bothFists, holds: { "ground.cart": "wheelbarrow" } },
    Water: { from: "Farm_Water_Loop", what: "waters plants", hands: right, holds: { "hand_r.hang": "watering-can" } },
    Hoe: { from: "Farm_Hoe_Loop", what: "hoes", hands: bothFists, shaft: "r", holds: { [STAFF]: "hoe" } },
    Rake: { from: "Sweep_Loop", what: "rakes", pace: .8, hands: bothFists, shaft: "r", holds: { [STAFF]: "rake" } },
    Dig: { from: "Dig_Loop", what: "digs", hands: bothFists, shaft: "r", align: 26, holds: { [STAFF]: "shovel" } },
    Sow: { from: "Sow_Loop", what: "walks and sows by hand", hands: { l: "round" }, holds: { "pelvis.bag": "seed-bag" } },
    Plant: { from: "Farm_PlantSeed", what: "bends down and plants", chin: 40 },
    Harvest: { from: "Farm_Harvest", what: "bends down, pulls up a crop and holds it", chin: 40, hands: { l: "round", r: "round" } },
    Pick_Low: { from: "Gather_Herb_Loop", what: "picks low plants", chin: 46, hands: { r: "round" } },
    Feed: { from: "Feed_Scatter_Loop", what: "scatters feed out of a bowl", hands: { l: "round" }, holds: { "hand_l.bowl": "feed-bowl" } },
    Pet: { from: "Pet_Loop", what: "strokes an animal as high as the hips", hands: { r: "flat" } },
    Pet_Low: { from: "Pet_Low_Loop", what: "kneels and strokes a small animal", hands: { r: "flat" } },
    Milk: { from: "Milk_Loop", what: "milks, sitting on a low stool", hands: bothFists },
    Chop: { from: "Gather_Chop_Loop", what: "chops wood", hands: bothFists, shaft: "r", holds: { [TOOL]: "axe" } },
    Mine: { from: "Gather_Mine_Loop", what: "breaks stone", hands: bothFists, shaft: "r", holds: { [TOOL]: "pickaxe" } },
    Use: { from: "Interact", what: "does something at waist height" },
    Pick_Up: { from: "PickUp_Table", what: "takes something from a table" },
  },
  raid: {
    Guard: { from: "Mace_Guard_Loop", what: "stands ready with a weapon", hands: right, holds: { [TOOL]: "club" } },
    March: { from: "Raid_Torch_Carry_Loop", over: "Walk_Brisk_Loop", what: "marches with a torch or a weapon held up", hands: right, shift: { r: [-.15, .05, .10] }, holds: { [TOOL]: "torch" } },
    Attack: { from: "Mace_Swing_A", what: "strikes down with a weapon", hands: right, holds: { [TOOL]: "club" } },
    Attack_Side: { from: "Mace_Swing_B", what: "strikes from the side", hands: right, holds: { [TOOL]: "club" } },
    Attack_Heavy: { from: "Mace_Swing_C", what: "winds up and strikes hard", hands: right, holds: { [TOOL]: "club" } },
    Hack: { from: "Raid_Hack_Structure_Loop", over: "Stand_Easy_Loop", what: "hacks at a building", hands: right, holds: { [TOOL]: "axe" } },
    Throw: { from: "OverhandThrow", what: "throws a torch or a stone", hands: right, holds: { [TOOL]: "torch" } },
    Shield_Up: { from: "Shield_Guard_Loop", what: "waits behind the shield", hands: bothFists, holds: { [TOOL]: "sword", "hand_l.shield": "shield" } },
    Bow_Ready: { from: "Bow_Guard_Loop", what: "stands ready with a bow", hands: { l: "fist" }, holds: { "hand_l.bow": "bow" } },
    Bow_Draw: { from: "Bow_Draw", what: "draws a bow", hands: { l: "fist", r: "round" }, holds: { "hand_l.bow": "bow", "hand_r.arrow": "arrow" } },
    Bow_Aim: { from: "Bow_Hold_Loop", what: "aims a drawn bow", hands: { l: "fist", r: "round" }, holds: { "hand_l.bow": "bow", "hand_r.arrow": "arrow" } },
    Bow_Shoot: { from: "Bow_Release", what: "lets the arrow go", hands: { l: "fist" }, holds: { "hand_l.bow": "bow" } },
    Loot: { from: "Loot_Kneel_Loop", what: "kneels and grabs what lies there", hands: { r: "round" } },
    Hit: { from: "Hit_Heavy_Front", what: "is struck", hands: right },
    Stunned: { from: "Stun_Loop", what: "sways, stunned" },
    Death: { from: "Death_Back", what: "falls on the back", shut: .9 },
    Death_Forward: { from: "Death_Fwd", what: "falls on the face", shut: .9 },
  },
};

/** Clips that follow one another. */
export const TOY_CHAINS: readonly (readonly string[])[] = [
  ["Idle", "Sit_Down", "Sit", "Stand_Up", "Idle"], ["Sit", "Eat_Sit", "Sit"], ["Sit", "Drink_Sit", "Sit"], ["Idle", "Take_Photo", "Idle"], ["Idle", "Eat", "Idle"], ["Idle", "Drink", "Idle"], ["Bow_Ready", "Bow_Draw", "Bow_Aim", "Bow_Shoot", "Bow_Ready"],
];
/** Loops that blend by speed; the build orders them by the speed it measures. */
export const TOY_GAITS = ["Walk", "Walk_Brisk", "Jog", "Run"] as const;
/** A child takes quicker steps than a grown-up. */
export const CHILD_PACE = 1.2;
/** The clips a child needs: no work with heavy tools and no fights. */
export const CHILD_WORK = ["Carry", "Carry_Walk", "Bucket_Walk", "Water", "Pick_Low", "Feed", "Pet", "Pet_Low", "Sow", "Pick_Up", "Use"] as const;

export type NamedToyClip = ToyClip & { name: string; family: ToyFamily };
/** Every clip of a skeleton, in order. */
export function toyClips(skeleton: ToySkeleton): NamedToyClip[] {
  return TOY_FAMILIES.flatMap(({ family }) => Object.entries(TOY_CLIPS[family]).filter(([name]) => skeleton !== "child" || family === "everyday" || (CHILD_WORK as readonly string[]).includes(name))
    .map(([name, clip]) => ({ ...clip, name, family })));
}
/** The humanoid kit's clips all of them come from. */
export const toySourceClips = (): string[] => [...new Set(Object.values(TOY_CLIPS).flatMap((clips) => Object.values(clips).flatMap(({ from, over }) => [from, ...(over ? [over] : [])])))].sort();
