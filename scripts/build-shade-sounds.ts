// Build the CC0 sound bundle for Shade (docs/game-sounds.md):
//   bun scripts/build-shade-sounds.ts --out <directory>
import { SHADE_SOUNDS } from "../src/shade-sounds.ts";
import { soundBundleCli } from "../src/sound-bundle-build.ts";

if (import.meta.main) await soundBundleCli(SHADE_SOUNDS);
