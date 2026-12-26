// Build the CC0 sound bundle for Siege (docs/game-sounds.md):
//   bun scripts/build-siege-sounds.ts --out <directory>
import { SIEGE_SOUNDS } from "../src/siege-sounds.ts";
import { soundBundleCli } from "../src/sound-bundle-build.ts";

if (import.meta.main) await soundBundleCli(SIEGE_SOUNDS);
