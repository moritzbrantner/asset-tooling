// Build the CC0 sound bundle for Dustline (docs/game-sounds.md):
//   bun scripts/build-dustline-sounds.ts --out <directory>
import { DUSTLINE_SOUNDS } from "../src/dustline-sounds.ts";
import { soundBundleCli } from "../src/sound-bundle-build.ts";

if (import.meta.main) await soundBundleCli(DUSTLINE_SOUNDS);
