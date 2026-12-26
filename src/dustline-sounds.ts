// The CC0 sound set for Dustline (docs/game-sounds.md), as a sound bundle recipe (src/sound-bundle.ts): recorded rifles,
// scrap-metal explosions, a hand-cranked siren. Voice limits, cooldowns, jitter and attenuation are those of
// the generated tones it replaces (Dustline's crates/dustline-client/src/audio.rs).
import { FILES, gameSounds, gunshot, jingle, metalWood, own, world } from "./game-sound-sources.ts";
import { kenneyImpact as impact, kenneyInterface as ui, kenneySciFi as sciFi, oneShot as one, SOUND_RULES } from "./sound-bundle.ts";

const mosin = gunshot("mosin"), sks = gunshot("sks");

export const DUSTLINE_SOUNDS = gameSounds({
  release: "dustline-sounds",
  recipeSource: "src/dustline-sounds.ts",
  rules: { ...SOUND_RULES, cutFadeOutMs: 200 },
  attenuation: { minDistance: 35, maxDistance: 230 },
  cues: [
    {
      kind: "shot.rifle", event: "somebody shot a rifle", sound: "single rifle shot", ...world,
      maxVoices: 6, cooldownMs: 35, pitchJitter: 0.18, gainDb: -14, durationMs: [80, 380],
      clips: [
        { id: "shot.rifle.1", layers: [{ source: mosin, regionMs: [415, 900] }] },
        { id: "shot.rifle.2", layers: [{ source: mosin, regionMs: [3545, 4030] }] },
        { id: "shot.rifle.3", layers: [{ source: mosin, regionMs: [8825, 9310] }] },
        { id: "shot.rifle.4", layers: [{ source: mosin, regionMs: [12155, 12640] }] },
      ],
    },
    {
      kind: "shot.gun", event: "a mounted gun shot", sound: "heavier, shorter shot", ...world,
      maxVoices: 4, cooldownMs: 45, pitchJitter: 0.1, gainDb: -9, durationMs: [80, 280],
      clips: [
        { id: "shot.gun.1", layers: [{ source: sks, regionMs: [2265, 2600], rate: 0.85, gain: [2, 3] }, { source: impact("impactPunch_heavy_000"), rate: 0.9, gain: [1, 3] }] },
        { id: "shot.gun.2", layers: [{ source: sks, regionMs: [7685, 8020], rate: 0.85, gain: [2, 3] }, { source: impact("impactPunch_heavy_001"), rate: 0.9, gain: [1, 3] }] },
        { id: "shot.gun.3", layers: [{ source: sks, regionMs: [11435, 11770], rate: 0.85, gain: [2, 3] }, { source: impact("impactPunch_heavy_002"), rate: 0.9, gain: [1, 3] }] },
      ],
    },
    {
      kind: "person.fell", event: "somebody fell", sound: "body on dry ground", ...world,
      maxVoices: 3, cooldownMs: 90, pitchJitter: 0.2, gainDb: -5, durationMs: [80, 400],
      clips: [
        { id: "person.fell.1", layers: [{ source: impact("impactSoft_heavy_000"), gain: [2, 3] }, { source: impact("impactSoft_medium_000"), offsetMs: 110, gain: [1, 3] }] },
        { id: "person.fell.2", layers: [{ source: impact("impactSoft_heavy_001"), gain: [2, 3] }, { source: impact("impactSoft_medium_001"), offsetMs: 90, gain: [1, 3] }] },
        { id: "person.fell.3", layers: [{ source: impact("impactSoft_heavy_002"), gain: [2, 3] }, { source: impact("impactSoft_medium_002"), offsetMs: 130, gain: [1, 3] }] },
      ],
    },
    {
      kind: "building.destroyed", event: "a building or vehicle was destroyed", sound: "explosion with sheet metal coming down", ...world,
      priority: 70, maxVoices: 2, cooldownMs: 180, pitchJitter: 0.08, gainDb: 0, durationMs: [500, 1500], fades: { cutFadeOutMs: 800 },
      clips: [
        { id: "building.destroyed.1", layers: [{ source: sciFi("explosionCrunch_003"), rate: 0.85, gain: [2, 3] }, { source: sciFi("lowFrequency_explosion_001"), gain: [1, 2] }, { source: metalWood("metal_falling_01"), rate: 0.8, offsetMs: 260, gain: [1, 6] }] },
        { id: "building.destroyed.2", layers: [{ source: sciFi("explosionCrunch_001"), rate: 0.85, gain: [2, 3] }, { source: sciFi("lowFrequency_explosion_000"), gain: [1, 2] }, { source: metalWood("metal_falling_02"), rate: 0.8, offsetMs: 320, gain: [1, 6] }] },
      ],
    },
    {
      kind: "building.placed", event: "a building was placed", sound: "hammer on scrap metal", ...world,
      maxVoices: 2, pitchJitter: 0.2, gainDb: -4, durationMs: [50, 300],
      clips: [one("building.placed.1", metalWood("hammer_01")), one("building.placed.2", metalWood("hammer_02")), one("building.placed.3", metalWood("hammer_03"))],
    },
    {
      kind: "news.good", event: "good news", sound: "two rising steel notes", ...own,
      maxVoices: 1, cooldownMs: 900, gainDb: -16, durationMs: [200, 950],
      clips: [one("news.good.1", jingle("STEEL00"))],
    },
    {
      kind: "news.alarm", event: "the player is under attack", sound: "siren winding up", ...own,
      priority: 80, maxVoices: 1, cooldownMs: 4000, gainDb: -13, durationMs: [700, 1800], fades: { fadeInMs: 20, cutFadeOutMs: 500 },
      clips: [{ id: "news.alarm.1", layers: [{ source: FILES.siren, regionMs: [140, 2100] }] }],
    },
    {
      kind: "ui.click", event: "a button was pressed", sound: "small click", ...own,
      maxVoices: 2, cooldownMs: 40, gainDb: -9, durationMs: [10, 100],
      clips: [one("ui.click.1", ui("click_001"))],
    },
    {
      kind: "ui.order", event: "an order was given", sound: "soft tap", ...own,
      maxVoices: 2, cooldownMs: 60, gainDb: -13, durationMs: [30, 200],
      clips: [one("ui.order.1", ui("drop_002"))],
    },
    {
      kind: "ui.refused", event: "an order can't be followed", sound: "short low denial", ...own,
      maxVoices: 1, cooldownMs: 150, gainDb: -6, durationMs: [40, 200],
      clips: [one("ui.refused.1", ui("error_008"))],
    },
    {
      kind: "match.won", event: "the player's tribe is the last standing", sound: "war horn", ...own,
      priority: 90, maxVoices: 1, gainDb: -11, durationMs: [1000, 3300], fades: { cutFadeOutMs: 1200 },
      clips: [one("match.won.1", FILES.horn)],
    },
    {
      kind: "match.lost", event: "the player's tribe is beaten", sound: "war drums dying away", ...own,
      priority: 90, maxVoices: 1, gainDb: -2, durationMs: [1000, 3400], fades: { cutFadeOutMs: 2200 },
      clips: [{ id: "match.lost.1", layers: [{ source: FILES.warDrums, regionMs: [0, 3600] }] }],
    },
  ],
});
