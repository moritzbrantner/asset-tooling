// The CC0 sound sets of the December games (docs/game-sounds.md): the cue kinds each game plays, their catalog
// provenance, and (with hydrated LFS members and FFmpeg) the real builds, their bundles and game-audio manifests.
import test from "node:test";
import assert from "node:assert/strict";
import { DUSTLINE_SOUNDS } from "../../src/dustline-sounds.ts";
import { HOUSEHOLD_SOUNDS } from "../../src/household-sounds.ts";
import { ENGINE_NOTES, engineKind, RACE_MASTER_SOUNDS } from "../../src/race-master-sounds.ts";
import { RAILHEAD_SOUNDS } from "../../src/railhead-sounds.ts";
import { SHADE_SOUNDS } from "../../src/shade-sounds.ts";
import { SIEGE_SOUNDS } from "../../src/siege-sounds.ts";
import { assertBundleBuild, assertRecipeCatalog, buildSkipReason } from "../sound-bundle-checks.ts";

const engine = Array.from({ length: ENGINE_NOTES }, (_, index) => engineKind(index));
const games = [
  [SIEGE_SOUNDS, [
    "engine.loosed", "engine.released", "engine.adjusted", "stone.fell", "stone.struck", "block.broke", "gate.rammed", "gate.opened", "crew.heaved",
    "bow.shot", "tower.shot", "person.hurt", "garrison.mended", "siege.won", "siege.lost",
  ]],
  [RAILHEAD_SOUNDS, ["train.depart", "trade.paid", "track.built", "ui.refused", "news.bell"]],
  [DUSTLINE_SOUNDS, [
    "shot.rifle", "shot.gun", "person.fell", "building.destroyed", "building.placed", "news.good", "news.alarm", "ui.click", "ui.order", "ui.refused", "match.won", "match.lost",
  ]],
  [SHADE_SOUNDS, [
    "wall.in", "wall.out", "step.room", "step.wall", "figure.land", "figure.hold", "thing.push", "thing.crank", "thing.shutter", "clock.tick", "thing.roll", "thing.swing", "ui.refused", "figure.back", "room.solved",
  ]],
  [RACE_MASTER_SOUNDS, [...engine, "car.wind", "car.skid", "car.gravel", "car.land", "car.hit", "track.pad", "race.go", "race.split", "race.back", "race.miss", "race.won"]],
  [HOUSEHOLD_SOUNDS, ["ui.click", "ui.order", "ui.refused", "home.money", "home.built", "kitchen.chop", "home.water", "kitchen.sizzle", "talk.murmur", "talk.well", "talk.badly"]],
] as const;

for (const [recipe, kinds] of games) {
  test(`${recipe.release} gives every cue kind of its game CC0, pinned, LFS-stored clips`, () => {
    assert.deepEqual(recipe.cues.map((cue) => cue.kind), kinds);
    assertRecipeCatalog(recipe);
  });

  test(`${recipe.release} packs a verified, deterministic audio-wav-v1 bundle with a game-audio SoundManifest`, {
    skip: await buildSkipReason(recipe), timeout: 240_000,
  }, async () => {
    const { tarByteLength } = await assertBundleBuild(recipe);
    assert.ok(tarByteLength < 3_000_000, `${recipe.release} stays a small download`);
  });
}
