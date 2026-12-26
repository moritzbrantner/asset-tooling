// The CC0 sound set for Shade (docs/game-sounds.md), as a sound bundle recipe (src/sound-bundle.ts): a quiet workshop of
// wooden floors, clockwork and lamps, and a breath of air for the step into the wall. Voice limits, cooldowns, jitter and
// attenuation are those of the generated tones it replaces (Shade's crates/shade-client/src/audio.rs). A single clip now
// carries both layers of the step into the wall and of the solved room, where the tones needed two cues each.
import { FILES, gameSounds, jingle, loops, metalWood, own, scrape, sfx, sfx2, tickingClock, world } from "./game-sound-sources.ts";
import { kenneyImpact as impact, kenneyRpg as rpg, oneShot as one, SOUND_RULES } from "./sound-bundle.ts";

const step = (name: string) => impact(`footstep_concrete_${name}`);

export const SHADE_SOUNDS = gameSounds({
  release: "shade-sounds",
  recipeSource: "src/shade-sounds.ts",
  rules: SOUND_RULES,
  attenuation: { minDistance: 12, maxDistance: 60 },
  cues: [
    {
      kind: "wall.in", event: "the figure stepped into the wall", sound: "air drawn in over a deep, soft gong", ...own,
      priority: 80, maxVoices: 1, gainDb: -3, durationMs: [500, 1500], fades: { fadeInMs: 30, cutFadeOutMs: 700 },
      clips: [{ id: "wall.in.1", layers: [{ source: sfx2("air_02"), rate: 0.45, gain: [1, 3] }, { source: sfx("gong_01"), rate: 0.4, gain: [1, 3] }] }],
    },
    {
      kind: "wall.out", event: "the figure stepped out of the wall", sound: "a shorter breath and a brighter gong", ...own,
      priority: 80, maxVoices: 1, gainDb: -5, durationMs: [400, 1200], fades: { fadeInMs: 20, cutFadeOutMs: 600 },
      clips: [{ id: "wall.out.1", layers: [{ source: sfx2("air_03"), rate: 0.4, gain: [1, 3] }, { source: sfx("gong_01"), rate: 0.6, gain: [1, 3] }] }],
    },
    {
      kind: "step.room", event: "a step on the workshop's floor", sound: "shoe on floorboards", ...world,
      maxVoices: 2, pitchJitter: 0.16, gainDb: -14, durationMs: [40, 260],
      clips: (["01", "02"] as const).flatMap((name, index) => [1, 0.9].map((rate, slower) => ({ id: `step.room.${index * 2 + slower + 1}`, layers: [{ source: sfx2(`footstep_wood_${name}`), rate }] }))),
    },
    {
      kind: "step.wall", event: "a step inside the wall", sound: "light, dry step on plaster", ...own,
      maxVoices: 2, pitchJitter: 0.16, gainDb: -14, durationMs: [30, 180],
      clips: ["000", "001", "002", "003"].map((name, index) => ({ id: `step.wall.${index + 1}`, layers: [{ source: step(name), rate: 1.25 }] })),
    },
    {
      kind: "figure.land", event: "the figure landed", sound: "soft thud on boards", ...own,
      maxVoices: 1, pitchJitter: 0.1, gainDb: -4, durationMs: [60, 350],
      clips: [
        { id: "figure.land.1", layers: [{ source: impact("impactPlank_medium_000"), rate: 0.8, gain: [1, 2] }, { source: impact("impactSoft_medium_000"), rate: 0.8, gain: [2, 3] }] },
        { id: "figure.land.2", layers: [{ source: impact("impactPlank_medium_004"), rate: 0.8, gain: [1, 2] }, { source: impact("impactSoft_medium_001"), rate: 0.8, gain: [2, 3] }] },
      ],
    },
    {
      kind: "figure.hold", event: "the figure took hold of something or let go", sound: "leather on a handle", ...own,
      maxVoices: 1, pitchJitter: 0.05, gainDb: -11, durationMs: [60, 340],
      clips: [one("figure.hold.1", rpg("handleSmallLeather"))],
    },
    {
      // Retriggered every 130 ms while something is pushed: the edges cross over.
      kind: "thing.push", event: "something is pushed (retriggered)", sound: "wood dragged over boards", ...world,
      maxVoices: 2, cooldownMs: 130, pitchJitter: 0.12, gainDb: -19, durationMs: [120, 240], fades: { fadeInMs: 50, fadeOutMs: 100, cutFadeOutMs: 100 },
      clips: [[100, 340], [340, 580], [580, 820]].map(([start, end], index) => ({ id: `thing.push.${index + 1}`, layers: [{ source: scrape(1), regionMs: [start!, end!] as const }] })),
    },
    {
      kind: "thing.crank", event: "a crank is turned (retriggered)", sound: "clockwork ratchet", ...world,
      maxVoices: 2, cooldownMs: 70, pitchJitter: 0.04, gainDb: -18, durationMs: [30, 165],
      clips: [one("thing.crank.1", FILES.clockWind)],
    },
    {
      kind: "thing.shutter", event: "a shutter closed, or a moving thing arrived", sound: "wooden flap falling shut", ...own,
      maxVoices: 1, gainDb: -1, durationMs: [100, 450],
      clips: [one("thing.shutter.1", metalWood("wood_close_01")), one("thing.shutter.2", metalWood("wood_close_02"))],
    },
    {
      // Two clips in turn: tick, tock.
      kind: "clock.tick", event: "a clockwork runs", sound: "clock tick and tock", ...world,
      maxVoices: 2, pitchJitter: 0.02, gainDb: -25, durationMs: [10, 150],
      clips: [
        { id: "clock.tick.1", layers: [{ source: tickingClock, regionMs: [120, 320] }] },
        { id: "clock.tick.2", layers: [{ source: tickingClock, regionMs: [1150, 1350] }] },
      ],
    },
    {
      // Retriggered every 150 ms.
      kind: "thing.roll", event: "something rolls along its rail (retriggered)", sound: "small wheels on a rail", ...world,
      maxVoices: 2, pitchJitter: 0.06, gainDb: -26, durationMs: [150, 260], fades: { fadeInMs: 50, fadeOutMs: 100, cutFadeOutMs: 100 },
      clips: [[50, 310], [310, 570], [570, 830]].map(([start, end], index) => ({ id: `thing.roll.${index + 1}`, layers: [{ source: loops("rolling"), regionMs: [start!, end!] as const }] })),
    },
    {
      kind: "thing.swing", event: "a hanging thing passed its lowest point", sound: "slow creak of a hook", ...world,
      maxVoices: 1, gainDb: -14, durationMs: [150, 700],
      clips: [{ id: "thing.swing.1", layers: [{ source: metalWood("wood_squeak_01"), rate: 0.7 }] }, { id: "thing.swing.2", layers: [{ source: metalWood("wood_squeak_02"), rate: 0.7 }] }],
    },
    {
      kind: "ui.refused", event: "that can't be done here", sound: "dull knock", ...own,
      maxVoices: 1, cooldownMs: 200, gainDb: -13, durationMs: [40, 250],
      clips: [{ id: "ui.refused.1", layers: [{ source: impact("impactWood_medium_000"), rate: 0.7 }] }],
    },
    {
      kind: "figure.back", event: "the figure fell and is put back", sound: "two falling steel notes", ...own,
      maxVoices: 1, gainDb: -11, durationMs: [200, 1000],
      clips: [one("figure.back.1", jingle("STEEL06"))],
    },
    {
      kind: "room.solved", event: "the room is solved", sound: "three rising steel notes, echoed an octave up", ...own,
      priority: 90, maxVoices: 1, gainDb: -6, durationMs: [500, 2200],
      clips: [{ id: "room.solved.1", layers: [{ source: jingle("STEEL10"), gain: [2, 3] }, { source: jingle("STEEL10"), rate: 2, offsetMs: 420, gain: [1, 5] }] }],
    },
  ],
});
