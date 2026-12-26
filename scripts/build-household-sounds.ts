// Build the CC0 sound bundle for Household (docs/game-sounds.md):
//   bun scripts/build-household-sounds.ts --out <directory>
import { HOUSEHOLD_SOUNDS } from "../src/household-sounds.ts";
import { soundBundleCli } from "../src/sound-bundle-build.ts";

if (import.meta.main) await soundBundleCli(HOUSEHOLD_SOUNDS);
