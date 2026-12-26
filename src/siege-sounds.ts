// The CC0 sound set for Siege (docs/game-sounds.md), as a sound bundle recipe (src/sound-bundle.ts): heavy timber,
// falling stone, bows and people. Cue kinds, voice limits, cooldowns, jitter and attenuation are those of the generated
// tones it replaces (Siege's crates/siege-client/src/audio.rs).
import { breaking, FILES, gameSounds, metalWood, rpgSfx, sfx2, world, own, yell } from "./game-sound-sources.ts";
import { archiveMember, kenneyImpact as impact, kenneySciFi as sciFi, oneShot as one, SOUND_RULES } from "./sound-bundle.ts";

const bow = archiveMember("opengameart.battle-sound-effects", "battle_sound_effects/Bow.wav");
const swing = (name: string) => archiveMember("opengameart.rpg-sound-pack", `RPG Sound Pack/battle/${name}.wav`);

export const SIEGE_SOUNDS = gameSounds({
  release: "siege-sounds",
  recipeSource: "src/siege-sounds.ts",
  rules: { ...SOUND_RULES, cutFadeOutMs: 120 },
  attenuation: { minDistance: 25, maxDistance: 260 },
  cues: [
    {
      kind: "engine.loosed", event: "the trebuchet was let go", sound: "timber creaking under load", ...world,
      maxVoices: 1, gainDb: -3, durationMs: [300, 900],
      clips: [
        { id: "engine.loosed.1", layers: [{ source: FILES.treeCreak, regionMs: [1200, 1950], rate: 0.85 }, { source: metalWood("wood_squeak_01"), rate: 0.7, gain: [1, 3] }] },
        { id: "engine.loosed.2", layers: [{ source: FILES.treeCreak, regionMs: [230, 1000], rate: 0.85 }, { source: metalWood("wood_squeak_02"), rate: 0.7, gain: [1, 3] }] },
      ],
    },
    {
      kind: "engine.released", event: "the stone left the sling", sound: "a long, low whoosh", ...world,
      maxVoices: 1, gainDb: -5, durationMs: [150, 600],
      clips: [
        { id: "engine.released.1", layers: [{ source: swing("swing"), rate: 0.45 }, { source: sfx2("air_03"), rate: 0.6, gain: [1, 4] }] },
        { id: "engine.released.2", layers: [{ source: swing("swing3"), rate: 0.45 }, { source: sfx2("air_03"), rate: 0.55, gain: [1, 4] }] },
      ],
    },
    {
      kind: "engine.adjusted", event: "a setting of the engine was turned", sound: "small wooden click", ...own,
      maxVoices: 2, cooldownMs: 40, pitchJitter: 0.06, gainDb: -10, durationMs: [20, 120],
      clips: [one("engine.adjusted.1", rpgSfx("wood_01")), one("engine.adjusted.2", rpgSfx("wood_02"))],
    },
    {
      kind: "stone.fell", event: "a stone or a block came down", sound: "heavy thud with some grit", ...world,
      maxVoices: 4, cooldownMs: 45, pitchJitter: 0.2, gainDb: -5, durationMs: [80, 450],
      clips: [
        { id: "stone.fell.1", layers: [{ source: impact("impactSoft_heavy_000"), rate: 0.65, gain: [2, 3] }, { source: breaking("rock_falling_07"), rate: 0.7, gain: [1, 4] }] },
        { id: "stone.fell.2", layers: [{ source: impact("impactSoft_heavy_001"), rate: 0.65, gain: [2, 3] }, { source: breaking("rock_falling_04"), rate: 0.7, gain: [1, 4] }] },
        { id: "stone.fell.3", layers: [{ source: impact("impactSoft_heavy_002"), rate: 0.65, gain: [2, 3] }, { source: sfx2("stones_03"), rate: 0.7, gain: [1, 4] }] },
      ],
    },
    {
      kind: "stone.struck", event: "the trebuchet's stone struck the castle", sound: "deep crash with stone breaking away", ...world,
      priority: 70, maxVoices: 2, cooldownMs: 180, pitchJitter: 0.08, gainDb: 0, durationMs: [400, 1200], fades: { cutFadeOutMs: 500 },
      clips: [
        { id: "stone.struck.1", layers: [{ source: sciFi("explosionCrunch_000"), rate: 0.7, gain: [1, 2] }, { source: impact("impactPunch_heavy_000"), rate: 0.5, gain: [1, 2] }, { source: breaking("rock_breaking_02"), rate: 0.75, gain: [2, 5] }] },
        { id: "stone.struck.2", layers: [{ source: sciFi("explosionCrunch_001"), rate: 0.7, gain: [1, 2] }, { source: impact("impactPunch_heavy_001"), rate: 0.5, gain: [1, 2] }, { source: rpgSfx("stones_03"), rate: 0.75, gain: [2, 5] }] },
        { id: "stone.struck.3", layers: [{ source: sciFi("explosionCrunch_003"), rate: 0.7, gain: [1, 2] }, { source: impact("impactPunch_heavy_002"), rate: 0.5, gain: [1, 2] }, { source: rpgSfx("stones_02"), rate: 0.75, gain: [2, 5] }] },
      ],
    },
    {
      kind: "block.broke", event: "a block of the wall broke", sound: "stone cracking", ...world,
      maxVoices: 4, cooldownMs: 50, pitchJitter: 0.3, gainDb: 0, durationMs: [60, 500],
      clips: [
        one("block.broke.1", breaking("rock_breaking_03")), one("block.broke.2", sfx2("stones_01")), one("block.broke.3", sfx2("stones_02")),
        one("block.broke.4", breaking("rock_falling_07")),
      ],
    },
    {
      kind: "gate.rammed", event: "the ram hit the gate", sound: "great wooden boom", ...world,
      priority: 80, maxVoices: 2, pitchJitter: 0.1, gainDb: 0, durationMs: [200, 700],
      clips: [
        { id: "gate.rammed.1", layers: [{ source: impact("impactWood_heavy_000"), rate: 0.45, gain: [2, 3] }, { source: metalWood("wood_slam_01"), rate: 0.6, gain: [1, 2] }] },
        { id: "gate.rammed.2", layers: [{ source: impact("impactWood_heavy_001"), rate: 0.45, gain: [2, 3] }, { source: metalWood("wood_slam_02"), rate: 0.6, gain: [1, 2] }] },
        { id: "gate.rammed.3", layers: [{ source: impact("impactWood_heavy_000"), rate: 0.5, gain: [2, 3] }, { source: metalWood("wood_slam_03"), rate: 0.6, gain: [1, 2] }] },
      ],
    },
    {
      kind: "gate.opened", event: "the gate's doors gave way", sound: "timber splintering and falling, iron fittings clattering", ...world,
      priority: 85, maxVoices: 1, gainDb: 0, durationMs: [600, 1700], fades: { cutFadeOutMs: 500 },
      clips: [{
        id: "gate.opened.1", layers: [
          { source: impact("impactWood_heavy_001"), rate: 0.4, gain: [2, 3] }, { source: metalWood("wood_breaking_01"), rate: 0.7, offsetMs: 40, gain: [1, 2] },
          { source: metalWood("wood_breaking_02"), rate: 0.6, offsetMs: 260, gain: [1, 2] }, { source: metalWood("wood_falling_05"), rate: 0.6, offsetMs: 480, gain: [1, 2] },
          { source: metalWood("metal_falling_02"), rate: 0.8, offsetMs: 620, gain: [1, 5] },
        ],
      }],
    },
    {
      kind: "crew.heaved", event: "the ram's crew heaved together", sound: "men grunting with effort", ...world,
      maxVoices: 1, pitchJitter: 0.08, gainDb: -11, durationMs: [120, 450],
      clips: [
        { id: "crew.heaved.1", layers: [{ source: yell("3grunt1"), gain: [2, 3] }, { source: yell("1yell9"), offsetMs: 300, rate: 0.95, gain: [1, 2] }] },
        { id: "crew.heaved.2", layers: [{ source: yell("3yell4"), gain: [2, 3] }, { source: yell("3grunt4"), rate: 0.9, gain: [1, 2] }] },
      ],
    },
    {
      kind: "bow.shot", event: "an archer shot", sound: "bowstring", ...world,
      maxVoices: 4, cooldownMs: 60, pitchJitter: 0.15, gainDb: -16, durationMs: [80, 320],
      clips: [one("bow.shot.1", bow), { id: "bow.shot.2", layers: [{ source: bow, rate: 1.12 }] }],
    },
    {
      kind: "tower.shot", event: "an engine on a tower shot", sound: "heavy bow and the slam of its arms", ...world,
      priority: 60, maxVoices: 2, pitchJitter: 0.06, gainDb: 0, durationMs: [120, 500],
      clips: [{ id: "tower.shot.1", layers: [{ source: bow, rate: 0.55 }, { source: metalWood("wood_slam_04"), rate: 0.8, gain: [1, 2] }] }],
    },
    {
      kind: "person.hurt", event: "somebody was hurt", sound: "a man's short cry", ...world,
      maxVoices: 3, cooldownMs: 120, pitchJitter: 0.12, gainDb: -17, durationMs: [120, 600],
      clips: [one("person.hurt.1", yell("3yell3")), one("person.hurt.2", yell("1yell1")), one("person.hurt.3", yell("2yell1")), one("person.hurt.4", yell("yell7"))],
    },
    {
      kind: "garrison.mended", event: "the garrison mended something", sound: "mallet on wood", ...world,
      maxVoices: 1, gainDb: -3, durationMs: [60, 320],
      clips: [one("garrison.mended.1", metalWood("wood_hammer_01")), one("garrison.mended.2", metalWood("wood_hammer_02"))],
    },
    {
      kind: "siege.won", event: "the castle fell", sound: "war horn", ...own,
      priority: 90, maxVoices: 1, gainDb: -10, durationMs: [1000, 3300], fades: { cutFadeOutMs: 1200 },
      clips: [one("siege.won.1", FILES.horn)],
    },
    {
      kind: "siege.lost", event: "the siege failed", sound: "war drums dying away", ...own,
      priority: 90, maxVoices: 1, gainDb: -2, durationMs: [1000, 3400], fades: { cutFadeOutMs: 2200 },
      clips: [{ id: "siege.lost.1", layers: [{ source: FILES.warDrums, regionMs: [0, 3600] }] }],
    },
  ],
});
