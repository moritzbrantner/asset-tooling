// The CC0 combat sound set (#297, docs/combat-sounds.md): its cue list and catalog provenance, and (with hydrated LFS
// members and FFmpeg) the real build, its bundle and its game-audio manifest.
import test from "node:test";
import assert from "node:assert/strict";
import { COMBAT_SOUNDS } from "../../src/combat-sounds.ts";
import { assertBundleBuild, assertRecipeCatalog, buildSkipReason } from "../sound-bundle-checks.ts";

test("the recipe covers #297's cue list with CC0, pinned, LFS-stored catalog members", () => {
  assert.equal(COMBAT_SOUNDS.cues.length, 22);
  assert.equal(COMBAT_SOUNDS.cues.flatMap((cue) => cue.clips).length, 35);
  assert.deepEqual(Object.fromEntries(COMBAT_SOUNDS.cues.map((cue) => [cue.kind, cue.clips.length])), {
    "combat.swing": 3, "combat.hit": 3, "combat.hit.defeated": 2, "combat.blocked": 3, "combat.guardBroken": 2, "combat.obstructed": 2,
    "combat.whiff": 1, "combat.hurt": 3, "combat.defeat": 1, "combat.arrowRelease": 1, "combat.arrowLanded": 2, "combat.arrowBlocked": 1,
    "combat.counterOpen": 1, "combat.counterUsed": 1, "world.pickedUp.gold": 2, "world.opened": 1, "world.refused": 1,
    "encounter.start": 1, "encounter.clear": 1, "ui.click": 1, "ui.confirm": 1, "ui.back": 1,
  });
  assertRecipeCatalog(COMBAT_SOUNDS);
});

test("the build packs a verified, deterministic audio-wav-v1 bundle with a game-audio SoundManifest", {
  skip: await buildSkipReason(COMBAT_SOUNDS), timeout: 120_000,
}, async () => {
  await assertBundleBuild(COMBAT_SOUNDS);
});
