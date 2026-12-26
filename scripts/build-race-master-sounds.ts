// Build the CC0 sound bundle for Race Master (docs/game-sounds.md):
//   bun scripts/build-race-master-sounds.ts --out <directory>
import { RACE_MASTER_SOUNDS } from "../src/race-master-sounds.ts";
import { soundBundleCli } from "../src/sound-bundle-build.ts";

if (import.meta.main) await soundBundleCli(RACE_MASTER_SOUNDS);
