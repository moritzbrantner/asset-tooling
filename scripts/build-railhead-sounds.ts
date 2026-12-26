// Build the CC0 sound bundle for Railhead (docs/game-sounds.md):
//   bun scripts/build-railhead-sounds.ts --out <directory>
import { RAILHEAD_SOUNDS } from "../src/railhead-sounds.ts";
import { soundBundleCli } from "../src/sound-bundle-build.ts";

if (import.meta.main) await soundBundleCli(RAILHEAD_SOUNDS);
