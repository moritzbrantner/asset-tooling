// The humanoid animation kit's contents as data (docs/humanoid-animations.md): which family every clip ships in, the words
// it is found by, which loops travel, which clips belong together, and how a clip's measurements and its recipe's own notes
// become its catalogue entry. scripts/build-humanoid-animations.ts builds from it. Adding a clip is adding its recipe and
// one word here.
import type { CatalogueClip, CatalogueEvent, Span } from "./animation-catalogue.js";
import type { FootMeasure } from "./foot-contacts.js";
import type { ClipFamily } from "./ranger-clips.js";

type Json = Record<string, any>;

export const KIT_RELEASE = "humanoid-animations";
export const KIT_FIGURES = ["male", "female"] as const;
export type KitFigure = (typeof KIT_FIGURES)[number];

/** The clip families, each a download, in the order the catalogue and the page list them. `match` takes a clip's name. */
export const KIT_FAMILIES: readonly { family: string; label: string; tags: readonly string[]; match: RegExp }[] = [
  { family: "locomotion", label: "Walking and running", tags: ["move"], match: /^(Idle_Loop|Zombie_Walk_Fwd_Loop|(Walk|Jog|Run|Sprint|Heavy_Run|Crouch)_.*|Turn_(Left|Right).*)$/ },
  { family: "traversal", label: "Jumping, climbing, rolling", tags: ["move"], match: /^(Jump_.*|Roll|Roll_Bwd|Slide_.*|Climb.*|Mantle_.*|Ladder_.*|Rope_(Idle|Up|Down)_Loop|Leap_.*|Dodge_Back|Sidestep_[LR]|Dash_Lunge)$/ },
  { family: "water", label: "Wading and swimming", tags: ["move", "water"], match: /^(Wade|Swim)_.*/ },
  { family: "idle", label: "Standing and waiting", tags: ["stand"], match: /^((Stand|Wait|Check)_.*|Zombie_Idle_Loop|Idle_(Variant|Talking|TalkingPhone|FoldArms|Lantern|Torch|Rail)_.*|Lean_Wall_Loop|Guard_(Attention_Loop|Salute|LookAround)|Marshal_Inspect_Loop|Pray_Kneel_Loop|Bless)$/ },
  { family: "social", label: "Talking, gestures, doors, sitting", tags: ["people"], match: /^(Emote_.*|(Cheer|Drink|Eat)_.*|Take_Photo|Consume|Dance_Loop|Driving_Loop|Interact|PickUp_Table|Sitting_Talking_Loop|Talk_.*|Door_.*|Loot_.*|Trade_.*|Sit_.*|Sleep_.*|Chest_Open|Signal_.*)$/ },
  { family: "work", label: "Work and carrying", tags: ["work"], match: /^(Carry_.*|(Saw|Hammer|Load|Coil|Pull_Heavy|Crank|Pull_Rope|Wheelbarrow)_.*|Fixing_Kneeling|Sweep_Loop|Bar_Wipe_Loop|Pour|Gather_.*|Repair_Hammer_Loop|Push_.*|Lever_Pull|Trap_(Place|Disarm_Loop)|Tanner_.*|Raid_.*)$/ },
  { family: "farm", label: "Farm, garden, animals, fishing", tags: ["work", "farm"], match: /^(Farm|Dig|Rake|Milk|Pet|Feed|Sow|Fish)_.*/ },
  { family: "reactions", label: "Hits, falls and deaths", tags: ["hurt"], match: /^(Hit_.*|Death.*|Knockdown_Fall|Lie_Loop|GetUp(_.*)?|Stun_Loop|Respawn_Rise|Guard_Broken_Stagger|Fall_Pit|Rooted_.*|Pulled_Drag|Slip_Ice_Loop|Bandage_Self)$/ },
  { family: "throwing", label: "Throwing", tags: ["fight", "throw"], match: /^(OverhandThrow|Throw_.*|Tinker_.*|Grapple_Throw|Pull_Yank|Flourish_Haste)$/ },
  { family: "unarmed", label: "Fists and kicks", tags: ["fight"], match: /^(Zombie_Scratch|Unarmed_.*|Kick_Front)$/ },
  { family: "sword", label: "Sword", tags: ["fight", "blade"], match: /^(Sword_.*|Charge_.*)$/ },
  { family: "shield", label: "Shield", tags: ["fight"], match: /^(Shield_.*|Idle_Shield_.*)$/ },
  { family: "heavy", label: "Mace and two-handed weapons", tags: ["fight", "heavy"], match: /^(Mace_.*|TwoHand_.*)$/ },
  { family: "pole", label: "Staff and spear", tags: ["fight"], match: /^(Staff_.*|Spear_.*)$/ },
  { family: "dagger", label: "Daggers", tags: ["fight", "blade"], match: /^Dagger_.*/ },
  { family: "guns", label: "Pistol and long gun", tags: ["fight", "shoot", "gun"], match: /^(Rifle|Pistol)_.*/ },
  { family: "bow", label: "Bow and crossbow", tags: ["fight", "shoot"], match: /^(Bow_.*|Crossbow_.*)$/ },
  { family: "magic", label: "Casting", tags: ["fight", "magic"], match: /^(Cast_.*|Spell_.*|Warcry|Blink_.*)$/ },
  { family: "riding", label: "Riding", tags: ["horse"], match: /^(Mount_Horse|Dismount_Horse|Ride_.*)$/ },
  { family: "grips", label: "Hands on a handle", tags: ["hand"], match: /^Grip_.*/ },
];
/** Clips the figure releases have that the kit does not, and why. */
export const KIT_LEFT_OUT: Readonly<Record<string, string>> = { Roll_RM: "the same motion as Roll" };

export function familyOf(name: string) {
  const found = KIT_FAMILIES.filter(({ match }) => match.test(name));
  if (found.length !== 1) throw new Error(`${name} is in ${found.length ? found.map(({ family }) => family).join(" and ") : "no family"} (KIT_FAMILIES in src/humanoid-animation-kit.ts)`);
  return found[0]!;
}

/** The loops that go somewhere, and which way: [x, z] with +Z ahead and +X to the figure's left. Their speed is measured. */
export const KIT_TRAVELS: readonly { match: RegExp; direction: [number, number] }[] = [
  { match: /^(Zombie_Walk|Walk|Jog|Run|Sprint|Heavy_Run|Crouch|Wade|Charge_Run|TwoHand_Run|TwoHand_Sword_Run|Push|Wheelbarrow|Sow|Carry_Box_Walk)(_(?!Bwd|Strafe|Idle).*)?_Loop$/, direction: [0, 1] },
  { match: /(_Bwd|^Pull_Heavy)_Loop$/, direction: [0, -1] },
  { match: /_Strafe_Left_Loop$/, direction: [1, 0] },
  { match: /_Strafe_Right_Loop$/, direction: [-1, 0] },
];
export const travelOf = (name: string, full: boolean) => (full && !/^Swim|^Ride/.test(name) ? KIT_TRAVELS.find(({ match }) => match.test(name))?.direction : undefined);

/** Families whose feet are not on level ground, or not on it all the time in a way the ground pass should touch. */
const AIRBORNE = /^(Jump_|Roll|Slide_|Climb|Mantle_|Ladder_|Rope_(Idle|Up|Down)_|Leap_|Swim_|Ride_|Mount_|Dismount_|Sleep_|Blink_|Fall_|Slip_|Pulled_|Death|Knockdown|Lie_|GetUp|Respawn_|Sword_Whirl|Dash_)/;
export const standsOnGround = (name: string) => !AIRBORNE.test(name);

/** Extra words for one clip or a group of them, beside its family's. */
const WORDS: readonly (readonly [RegExp, readonly string[]])[] = [
  [/^Walk_(Easy|Brisk|Casual|Relaxed|Tired|Proud|Happy|Old|Hurried|Limp)_Loop/, ["crowd"]], [/^(Wait|Cheer)_/, ["crowd"]], [/Eat|Consume/, ["food"]], [/Drink/, ["food"]], [/Seated|Sitting|Milk/, ["sit", "seat"]], [/Rifle|Pistol/, ["gun"]], [/Panic|Flee/, ["flee", "crowd"]],
  [/^(Idle_|.*_Idle_)/, ["idle", "stand"]], [/^Walk/, ["walk"]], [/^(Jog|Run|Sprint|Heavy_Run)/, ["run"]], [/Strafe/, ["sideways"]], [/_Bwd|Back(_|$|pedal)/, ["backwards"]],
  [/_Start$/, ["start"]], [/_Stop$/, ["stop"]], [/^Turn_/, ["turn"]], [/Crouch/, ["sneak"]], [/^Emote_|^Talk_/, ["gesture"]], [/^Sit_/, ["sit", "seat"]], [/^Sleep_/, ["bed", "lie"]],
  [/^Door_/, ["door"]], [/^Carry_/, ["carry"]], [/^Push_/, ["push"]], [/^Farm_/, ["farm"]], [/Hammer/, ["hammer", "build"]], [/^Gather_/, ["gather"]], [/Chop/, ["axe", "wood"]], [/Mine/, ["pick", "stone"]],
  [/^Death/, ["death"]], [/^Hit_/, ["hit"]], [/Guard|Parry|Block/, ["defend"]], [/Strike|Swing|Slash|Thrust|Stab|Regular|Arc|Cleave|Smash|Bash|Riposte|Jab|Cross$|Hook|Combo|Attack|Heroic|Whirl/, ["strike"]],
  [/_Run_Strike|_Jump_Strike/, ["moving"]], [/Draw|Sheathe|Stow/, ["draw"]], [/Kneel/, ["kneel"]], [/Horse|^Ride_/, ["ride"]], [/^Ladder/, ["ladder"]], [/^Rope/, ["rope"]], [/^Climb|^Mantle/, ["climb"]], [/^Jump/, ["jump"]],
  [/Cheer|Clap/, ["crowd", "happy"]], [/Wave|Point/, ["greet"]], [/Torch/, ["torch"]], [/Reload/, ["reload"]], [/Release|Fire/, ["shoot"]],
];
/** Parts of a name that say nothing to search for. */
const PLAIN = new Set(["loop", "fwd", "bwd", "enter", "exit", "low", "mid", "high", "upper", "variant", "rec"]);
export const tagsOf = (name: string): string[] =>
  [...new Set([...familyOf(name).tags, ...name.toLowerCase().split("_").filter((word) => word.length > 2 && !PLAIN.has(word)), ...WORDS.flatMap(([match, words]) => (match.test(name) ? words : [])), ...(name.endsWith("_Loop") ? ["loop"] : [])])];

/** Chains of clips: each entry's clips follow one another. The recipes' own `from`, `to` and `next` are read as well. */
export const KIT_CHAINS: readonly (readonly string[])[] = [
  ["Idle_Loop", "Walk_Start", "Walk_Loop", "Walk_Stop", "Idle_Loop"],
  ["Jump_Start", "Jump_Loop", "Jump_Land", "Idle_Loop"], ["Slide_Start", "Slide_Loop", "Slide_Exit"], ["Leap_Launch", "Leap_Air_Loop", "Leap_Slam"],
  ["Sit_Chair_Enter", "Sit_Chair_Loop", "Sit_Chair_Exit", "Idle_Loop"], ["Stand_Easy_Loop", "Walk_Easy_Start", "Walk_Easy_Loop", "Walk_Easy_Stop", "Stand_Easy_Loop"], ["Stand_Easy_Loop", "Jog_Easy_Start", "Jog_Easy_Loop", "Jog_Easy_Stop", "Stand_Easy_Loop"], ["Fish_Cast", "Fish_Wait_Loop"], ["Load_Box", "Stand_Easy_Loop"], ["GetUp_Front", "Stand_Easy_Loop"], ["GetUp_Back", "Stand_Easy_Loop"], ["Sit_Chair_Loop", "Drink_Seated", "Sit_Chair_Loop"], ["Sit_Chair_Loop", "Eat_Seated", "Sit_Chair_Loop"], ["Stand_Easy_Loop", "Drink_Standing", "Stand_Easy_Loop"], ["Stand_Easy_Loop", "Eat_Standing", "Stand_Easy_Loop"], ["Stand_Easy_Loop", "Take_Photo", "Stand_Easy_Loop"], ["Sleep_Bed_Enter", "Sleep_Bed_Loop", "Sleep_Bed_Wake"],
  ["Loot_Kneel_Enter", "Loot_Kneel_Loop", "Loot_Kneel_Exit", "Idle_Loop"], ["Push_Start", "Push_Loop"], ["Knockdown_Fall", "Lie_Loop", "GetUp", "Idle_Loop"],
  ["Mount_Horse", "Ride_Idle_Loop", "Dismount_Horse"], ["Bow_Draw", "Bow_Hold_Loop", "Bow_Release", "Bow_Recovery", "Bow_Aim_Loop"],
  ["Bow_Draw_Upper", "Bow_Hold_Upper_Loop", "Bow_Release_Upper", "Bow_Recovery_Upper", "Bow_Aim_Upper_Loop"], ["Spell_Simple_Enter", "Spell_Simple_Idle_Loop", "Spell_Simple_Exit"],
  ["Swim_Enter", "Swim_Idle_Loop", "Swim_Exit"], ["Signal_Call_Start", "Signal_Call_Loop", "Signal_Call_End"], ["Blink_Out", "Blink_In"],
];

/** Loops that blend by speed, per direction. The build orders them by the speed it measures. */
export const KIT_GAITS: readonly { id: string; direction: [number, number]; clips: readonly string[] }[] = [
  { id: "forward", direction: [0, 1], clips: ["Walk_Easy_Loop", "Walk_Brisk_Loop", "Jog_Easy_Loop", "Run_Easy_Loop", "Run_Fwd_Loop", "Sprint_Loop"] },
  { id: "forward-braced", direction: [0, 1], clips: ["Walk_Loop", "Jog_Fwd_Loop", "Sprint_Loop"] },
  { id: "backward", direction: [0, -1], clips: ["Walk_Bwd_Loop", "Jog_Bwd_Loop"] },
  { id: "left", direction: [1, 0], clips: ["Walk_Strafe_Left_Loop", "Jog_Strafe_Left_Loop", "Run_Strafe_Left_Loop"] },
  { id: "right", direction: [-1, 0], clips: ["Walk_Strafe_Right_Loop", "Jog_Strafe_Right_Loop", "Run_Strafe_Right_Loop"] },
];

const round = (value: number, digits = 4) => Math.round(value * 10 ** digits) / 10 ** digits + 0;
/** Notes of the figure releases' `humanoid-clips` entry that are no notes on the motion. */
const NOT_NOTES = new Set(["what", "secondaryPose", "source", "drawMeters", "travelSamples", "contacts", "footPlants", "sampleRate", "contact", "sourceRootDisplacement"]);
/** Marks that say how long or how often, not when. */
const NOT_MOMENTS = new Set(["durationSeconds", "startSeconds", "endSeconds", "windupEnd"]);
const EVENT_NAMES: Readonly<Record<string, string>> = { contact: "strike", swap: "swap", release: "release" };

/** The moments (`…Seconds`) and measures (`…Meters`, `…At`, …) an entry of `humanoid-clips` holds, at any depth. */
export function recipeNotes(entry: Json): { events: CatalogueEvent[]; anchors: Json; props: Json[]; from: string[]; to: string[] } {
  const events: CatalogueEvent[] = [], anchors: Json = {}, props: Json[] = [], from: string[] = [], to: string[] = [];
  const visit = (value: Json, top: boolean) => {
    if (typeof value.item === "string" || typeof value.socket === "string") props.push(value);
    for (const [key, inner] of Object.entries(value)) {
      if (NOT_NOTES.has(key)) continue;
      const moment = /^(.*)Seconds$/.exec(key)?.[1];
      if (moment && !NOT_MOMENTS.has(key)) {
        for (const at of Array.isArray(inner) ? inner.flat(3) : [inner]) if (typeof at === "number") events.push({ at, type: EVENT_NAMES[moment] ?? moment });
      } else if (/^(from|startsFrom|startsIn)$/.test(key) && typeof inner === "string") from.push(inner);
      else if (/^(to|next|endsIn)$/.test(key) && typeof inner === "string") to.push(inner);
      else if (/(Meters|MetersPerSecond|Degrees|At|Point|Pelvis|Facing)$/.test(key) && !(top && /^(source|ground)/.test(key))) anchors[key] = inner;
      else if (inner && typeof inner === "object" && !Array.isArray(inner)) visit(inner, false);
    }
  };
  visit(entry, true);
  if (entry.contact) events.push({ at: entry.contact.seconds, type: "strike", joint: entry.contact.joint });
  return { events, anchors, props, from, to };
}

/** `clip`'s catalogue entry from what the build measured and what the recipe noted. */
export function catalogueClip({ name, entry, seconds, loop, layer, feet, source, names, path, joins }: {
  name: string; entry: Json; seconds: number; loop: boolean; layer: { layer: "full" } | { layer: "part"; from: string };
  /** Measured on the shipped clip; absent when its feet are not on the ground. */
  feet?: FootMeasure; source: string; names: ReadonlySet<string>;
  /** The way a start or a stop goes (x, z), and the gaits it joins. */
  path?: readonly (readonly [number, number])[]; joins?: CatalogueClip["joins"];
}): CatalogueClip {
  const notes = recipeNotes(entry), events = [...notes.events];
  const contacts = feet && Object.fromEntries(Object.entries(feet.contacts).map(([foot, spans]) => [foot, spans.map(([a, b]): Span => [round(a), round(b)])]));
  if (feet && contacts) for (const [foot, spans] of Object.entries(contacts)) for (const [at] of spans) {
    // A foot that stands from the start of a clip that does not loop, or all through one that does, does not fall.
    if (at > 0 || (loop && spans.some(([, end]) => end < seconds - 1e-3) && !spans.some(([from, end]) => from > 0 && end >= seconds - 1e-3))) events.push({ at, type: "footfall", joint: foot });
  }
  // The recipe's own strike or release and the measured one are the same moment.
  const near = (a: CatalogueEvent, b: CatalogueEvent) => Math.abs(a.at - b.at) < 0.04;
  const told = events.filter((event, k) => !events.some((other, j) => j !== k && near(event, other)
    && (event.type === "strike" && other.type === "release" || event.type === other.type && event.type !== "footfall" && (event.joint === other.joint ? j < k : other.joint !== undefined))));
  const sorted = told.map((event) => ({ ...event, at: round(Math.min(event.at, seconds)) })).sort((a, b) => a.at - b.at || a.type.localeCompare(b.type));
  const chained = (step: 1 | -1) => KIT_CHAINS.flatMap((chain) => chain.flatMap((other, k) => (other === name && chain[k + step] ? [chain[k + step]!] : [])));
  const partners = (list: string[]) => [...new Set(list)].filter((other) => names.has(other) && other !== name);
  const after = partners([...notes.from, ...(joins?.from ? [joins.from.clip] : []), ...chained(-1)]), before = partners([...notes.to, ...(joins?.to ? [joins.to.clip] : []), ...chained(1)]);
  const end = path?.at(-1), gone = end ? { x: end[0], y: 0, z: end[1] } : entry.sourceRootDisplacement as { x: number; y: number; z: number } | undefined;
  const travelled = feet && feet.speed > 0 ? { metresPerSecond: round(feet.speed), direction: feet.direction.map((v) => round(v)) as [number, number], metresPerLoop: round(feet.speed * seconds) } : undefined;
  return {
    name, family: familyOf(name).family, tags: tagsOf(name), seconds: round(seconds), loop, ...layer,
    ...(travelled ? { travel: travelled } : {}),
    ...(!travelled && gone && Math.hypot(gone.x, gone.y, gone.z) > 0.05 && !loop ? { removedTravel: [gone.x, gone.y, gone.z].map((v) => round(v)) as [number, number, number] } : {}),
    ...(path ? { removedPath: path.map(([x, z]) => round(Math.hypot(x, z), 3)) } : {}),
    ...(contacts && Object.values(contacts).some((spans) => spans.length) ? { contacts, footSlideMetres: round(feet!.slide) } : {}),
    ...(sorted.length ? { events: sorted } : {}), ...(after.length ? { after } : {}), ...(before.length ? { before } : {}), ...(joins ? { joins: Object.fromEntries(Object.entries(joins).map(([end, { clip, at }]) => [end, { clip, at: round(at) }])) } : {}),
    ...(Object.keys(notes.anchors).length ? { anchors: notes.anchors } : {}), ...(notes.props.length ? { props: notes.props } : {}), source,
  };
}

/** Library clips the kit takes beside the figures' own (scripts/build-ranger-character.ts `RANGER_CLIPS`). */
export const KIT_LIBRARY_CLIPS: readonly { name: string; library: "clips" | "clips2"; rootMotion: "in-place" }[] = [
  ...["Idle_Talking_Loop", "Idle_Torch_Loop", "Dance_Loop", "Driving_Loop", "Fixing_Kneeling", "Interact", "PickUp_Table", "Walk_Formal_Loop", "Pistol_Idle_Loop", "Pistol_Aim_Neutral", "Pistol_Aim_Up", "Pistol_Aim_Down",
    "Pistol_Shoot", "Pistol_Reload", "Sitting_Talking_Loop"].map((name) => ({ name, library: "clips" as const, rootMotion: "in-place" as const })),
  ...["Idle_FoldArms_Loop", "Idle_Lantern_Loop", "Idle_Rail_Loop", "Idle_Rail_Call", "Idle_TalkingPhone_Loop", "Walk_Carry_Loop", "Consume", "Farm_Harvest", "Farm_PlantSeed", "Farm_Watering", "OverhandThrow",
    "Zombie_Idle_Loop", "Zombie_Walk_Fwd_Loop", "Zombie_Scratch"].map((name) => ({ name, library: "clips2" as const, rootMotion: "in-place" as const })),
];
/** What the libraries do not say about their clips: measured on them, or read off their motion. */
export const KIT_LIBRARY_NOTES: Readonly<Record<string, Json>> = {
  Sitting_Talking_Loop: { seatHeightMeters: 0.5 }, Driving_Loop: { seatHeightMeters: 0.5 }, OverhandThrow: { releaseSeconds: 0.38 }, Pistol_Shoot: { releaseSeconds: 0.03 },
};
/** Recipe families the kit authors beside the figures' own (src/ranger-clips.ts). */
export const KIT_CLIP_FAMILIES: readonly ClipFamily[] = [];

export const KIT_SOURCES: Readonly<Record<string, { title: string; licence: string; url: string }>> = {
  "ual-1": { title: "Universal Animation Library (Quaternius), retargeted", licence: "CC0-1.0", url: "https://quaternius.com/packs/universalanimationlibrary.html" },
  "ual-2": { title: "Universal Animation Library 2 (Quaternius), retargeted", licence: "CC0-1.0", url: "https://quaternius.com/packs/universalanimationlibrary2.html" },
  "cmu-mocap": { title: "CMU Graphics Lab Motion Capture Database, in Bruce Hahne's BVH conversion, retargeted. The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.", licence: "free to copy, change, share and use in products that are sold; the recordings may not be sold themselves, even converted", url: "http://mocap.cs.cmu.edu" },
  "asset-tooling": { title: "authored in asset-tooling, over the Universal Animation Library's standing pose or gaits", licence: "original work", url: "https://github.com/moritzbrantner/asset-tooling" },
};
/** Which of `KIT_SOURCES` an entry of `humanoid-clips` comes from. */
export const sourceOf = (entry: Json): string => (typeof entry.source === "string" ? entry.source : entry.source.authored ? "asset-tooling" : /library-2/.test(entry.source.catalogId) ? "ual-2" : "ual-1");
