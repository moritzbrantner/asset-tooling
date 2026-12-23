// The CC0 combat sound set for arpg #67 (67c audio), asset-tooling #297 (docs/combat-sounds.md), as a sound bundle
// recipe (src/sound-bundle.ts, docs/sound-bundles.md). arpg 67c maps its 67a cue events onto the cue kinds.
import {
  archiveMember, kenneyImpact as impact, kenneyInterface as ui, kenneyJingle as jingle, kenneyRpg as rpg, oneShot as one, SOUND_RULES,
  type SoundBundleRecipe, type SoundSource,
} from "./sound-bundle.ts";

const artisticdude = (folder: string, name: string) => archiveMember("opengameart.rpg-sound-pack", `RPG Sound Pack/${folder}/${name}.wav`);
const ogrebane = (name: string) => archiveMember("opengameart.battle-sound-effects", `battle_sound_effects/${name}.wav`);

const S = {
  swing: artisticdude("battle", "swing"), swing2: artisticdude("battle", "swing2"), swing3: artisticdude("battle", "swing3"),
  swish2: ogrebane("swish_2"), bow: ogrebane("Bow"),
  punchMedium0: impact("impactPunch_medium_000"), punchMedium1: impact("impactPunch_medium_001"), punchMedium2: impact("impactPunch_medium_002"),
  punchHeavy0: impact("impactPunch_heavy_000"), punchHeavy1: impact("impactPunch_heavy_001"), punchHeavy2: impact("impactPunch_heavy_002"),
  softHeavy0: impact("impactSoft_heavy_000"), softHeavy1: impact("impactSoft_heavy_001"), softHeavy2: impact("impactSoft_heavy_002"),
  softMedium0: impact("impactSoft_medium_000"), softMedium1: impact("impactSoft_medium_001"), softMedium2: impact("impactSoft_medium_002"),
  metalMedium0: impact("impactMetal_medium_000"), metalMedium1: impact("impactMetal_medium_001"), metalMedium3: impact("impactMetal_medium_003"),
  metalHeavy0: impact("impactMetal_heavy_000"), metalHeavy1: impact("impactMetal_heavy_001"), metalHeavy3: impact("impactMetal_heavy_003"),
  metalLight1: impact("impactMetal_light_001"),
  woodHeavy0: impact("impactWood_heavy_000"), woodHeavy1: impact("impactWood_heavy_001"),
  woodMedium0: impact("impactWood_medium_000"), woodLight0: impact("impactWood_light_000"),
  mining0: impact("impactMining_000"), mining1: impact("impactMining_001"),
  coin: artisticdude("inventory", "coin"), coin3: artisticdude("inventory", "coin3"),
  creak1: rpg("creak1"),
  error8: ui("error_008"), glass1: ui("glass_001"), click1: ui("click_001"), confirm1: ui("confirmation_001"), back1: ui("back_001"),
  sax1: jingle("Sax jingles", "jingles_SAX01"), steel2: jingle("Steel jingles", "jingles_STEEL02"),
  horn: { id: "opengameart.their-coming-horn-ogg", path: "theircoming.ogg" },
} satisfies Record<string, SoundSource>;

const effects = { bus: "effects" as const, spatial: true };

export const COMBAT_SOUNDS: SoundBundleRecipe = {
  release: "combat-sounds",
  recipeSource: "src/combat-sounds.ts",
  descriptorSchema: "combat-sounds-descriptor-v1",
  rules: SOUND_RULES,
  origins: [
    "kenney.impact-sounds", "kenney.interface-sounds", "kenney.rpg-audio", "kenney.music-jingles",
    "opengameart.rpg-sound-pack", "opengameart.battle-sound-effects", "opengameart.their-coming-horn-ogg",
  ],
  cues: [
    {
      kind: "combat.swing", event: "melee active phase starts (sword / heavy)", sound: "sword swing / whoosh", ...effects,
      priority: 50, maxVoices: 4, cooldownMs: 40, pitchJitter: 0.06, durationMs: [150, 350],
      clips: [one("combat.swing.1", S.swing), one("combat.swing.2", S.swing2), one("combat.swing.3", S.swing3)],
    },
    {
      kind: "combat.hit", event: "hit", sound: "blade-on-flesh / leather impact", ...effects,
      priority: 80, maxVoices: 4, cooldownMs: 30, pitchJitter: 0.05, durationMs: [100, 300],
      clips: [one("combat.hit.1", S.punchMedium0), one("combat.hit.2", S.punchMedium1), one("combat.hit.3", S.punchMedium2)],
    },
    {
      kind: "combat.hit.defeated", event: "hit with defeated (monster)", sound: "heavier impact + body fall", ...effects,
      priority: 85, maxVoices: 3, cooldownMs: 0, pitchJitter: 0.04, durationMs: [400, 800],
      clips: [
        { id: "combat.hit.defeated.1", layers: [{ source: S.punchHeavy0 }, { source: S.softHeavy0, offsetMs: 160, gain: [3, 4] }] },
        { id: "combat.hit.defeated.2", layers: [{ source: S.punchHeavy1 }, { source: S.softHeavy2, offsetMs: 140, gain: [3, 4] }] },
      ],
    },
    {
      kind: "combat.blocked", event: "blocked", sound: "sword on shield clank", ...effects,
      priority: 75, maxVoices: 4, cooldownMs: 30, pitchJitter: 0.05, durationMs: [100, 300],
      clips: [one("combat.blocked.1", S.metalMedium0), one("combat.blocked.2", S.metalMedium1), one("combat.blocked.3", S.metalMedium3)],
    },
    {
      kind: "combat.guardBroken", event: "guardBroken", sound: "shield crack / heavy clang", ...effects,
      priority: 90, maxVoices: 2, cooldownMs: 0, pitchJitter: 0.03, durationMs: [300, 600],
      clips: [
        { id: "combat.guard-broken.1", layers: [{ source: S.metalHeavy1 }, { source: S.woodHeavy0, offsetMs: 20, gain: [4, 5] }] },
        { id: "combat.guard-broken.2", layers: [{ source: S.metalHeavy3 }, { source: S.woodHeavy1, offsetMs: 20, gain: [4, 5] }] },
      ],
    },
    {
      kind: "combat.obstructed", event: "obstructed", sound: "blade on stone", ...effects,
      priority: 60, maxVoices: 2, cooldownMs: 40, pitchJitter: 0.05, durationMs: [100, 250],
      clips: [one("combat.obstructed.1", S.mining0), one("combat.obstructed.2", S.mining1)],
    },
    {
      kind: "combat.whiff", event: "whiff (optional; the swing covers it)", sound: "lighter whoosh", ...effects,
      priority: 30, maxVoices: 2, cooldownMs: 60, pitchJitter: 0.08, durationMs: [150, 350],
      gainDb: -6, clips: [one("combat.whiff.1", S.swish2)],
    },
    {
      kind: "combat.hurt", event: "hit on the player", sound: "non-verbal body / armour impact", ...effects,
      priority: 95, maxVoices: 2, cooldownMs: 60, pitchJitter: 0.05, durationMs: [150, 400],
      clips: [one("combat.hurt.1", S.softMedium0), one("combat.hurt.2", S.softMedium1), one("combat.hurt.3", S.softMedium2)],
    },
    {
      kind: "combat.defeat", event: "defeat (player)", sound: "low thud + falling sting", bus: "effects", spatial: false,
      priority: 100, maxVoices: 1, cooldownMs: 0, pitchJitter: 0, durationMs: [600, 1200],
      clips: [{ id: "combat.defeat.1", layers: [{ source: S.softHeavy1 }, { source: S.sax1, offsetMs: 120, gain: [3, 5] }] }],
    },
    {
      kind: "combat.arrowRelease", event: "arrowRelease", sound: "bowstring twang", ...effects,
      priority: 55, maxVoices: 3, cooldownMs: 30, pitchJitter: 0.06, durationMs: [150, 350],
      clips: [one("combat.arrow-release.1", S.bow)],
    },
    {
      kind: "combat.arrowLanded", event: "arrowLanded (world)", sound: "arrow thunk into wood / ground", ...effects,
      priority: 45, maxVoices: 3, cooldownMs: 30, pitchJitter: 0.06, durationMs: [100, 300],
      clips: [one("combat.arrow-landed.1", S.woodMedium0), one("combat.arrow-landed.2", S.woodLight0)],
    },
    {
      kind: "combat.arrowBlocked", event: "blocked from an arrow", sound: "arrow on shield tick", ...effects,
      priority: 70, maxVoices: 3, cooldownMs: 30, pitchJitter: 0.05, durationMs: [100, 200],
      gainDb: -3, clips: [one("combat.arrow-blocked.1", S.metalLight1)],
    },
    {
      kind: "combat.counterOpen", event: "counterOpen", sound: "short bright opportunity ping", bus: "effects", spatial: false,
      priority: 90, maxVoices: 1, cooldownMs: 100, pitchJitter: 0, durationMs: [150, 300],
      clips: [one("combat.counter-open.1", S.glass1)],
    },
    {
      kind: "combat.counterUsed", event: "counterUsed", sound: "crisp heavy impact", ...effects,
      priority: 90, maxVoices: 2, cooldownMs: 0, pitchJitter: 0.03, durationMs: [200, 400],
      clips: [{ id: "combat.counter-used.1", layers: [{ source: S.punchHeavy2 }, { source: S.metalHeavy0, gain: [3, 5] }] }],
    },
    {
      kind: "world.pickedUp.gold", event: "pickedUp (gold)", sound: "coin pickup jingle", ...effects,
      priority: 60, maxVoices: 2, cooldownMs: 50, pitchJitter: 0.05, durationMs: [200, 500],
      clips: [one("world.picked-up-gold.1", S.coin3), one("world.picked-up-gold.2", S.coin)],
    },
    {
      kind: "world.opened", event: "opened (crate / chest)", sound: "wooden chest open", ...effects,
      priority: 60, maxVoices: 2, cooldownMs: 100, pitchJitter: 0.04, durationMs: [300, 800],
      clips: [one("world.opened.1", S.creak1)],
    },
    {
      kind: "world.refused", event: "refused interaction", sound: "soft UI deny", bus: "ui", spatial: false,
      priority: 40, maxVoices: 1, cooldownMs: 150, pitchJitter: 0, durationMs: [100, 200],
      gainDb: -6, clips: [one("world.refused.1", S.error8)],
    },
    {
      kind: "encounter.start", event: "encounter start", sound: "low horn stinger", bus: "effects", spatial: false,
      priority: 100, maxVoices: 1, cooldownMs: 500, pitchJitter: 0, durationMs: [800, 1500],
      clips: [one("encounter.start.1", S.horn)],
    },
    {
      kind: "encounter.clear", event: "encounter clear", sound: "short resolve chime", bus: "effects", spatial: false,
      priority: 100, maxVoices: 1, cooldownMs: 500, pitchJitter: 0, durationMs: [800, 1500],
      clips: [one("encounter.clear.1", S.steel2)],
    },
    {
      kind: "ui.click", event: "UI click", sound: "interface click", bus: "ui", spatial: false, gainDb: -6,
      priority: 20, maxVoices: 2, cooldownMs: 20, pitchJitter: 0, durationMs: [50, 200],
      clips: [one("ui.click.1", S.click1)],
    },
    {
      kind: "ui.confirm", event: "UI confirm", sound: "interface confirm", bus: "ui", spatial: false, gainDb: -6,
      // 300 ms rather than #297's 200 ms: the two-note confirmation chime would otherwise be cut mid-note.
      priority: 20, maxVoices: 2, cooldownMs: 20, pitchJitter: 0, durationMs: [50, 300],
      clips: [one("ui.confirm.1", S.confirm1)],
    },
    {
      kind: "ui.back", event: "UI back", sound: "interface cancel", bus: "ui", spatial: false, gainDb: -6,
      priority: 20, maxVoices: 2, cooldownMs: 20, pitchJitter: 0, durationMs: [50, 200],
      clips: [one("ui.back.1", S.back1)],
    },
  ],
};
