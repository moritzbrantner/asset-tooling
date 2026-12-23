// Build the CC0 combat sound bundle for arpg #67 (asset-tooling #297, docs/combat-sounds.md):
//   bun scripts/build-combat-sounds.ts --out <directory>
import { COMBAT_SOUNDS } from "../src/combat-sounds.ts";
import { soundBundleCli } from "../src/sound-bundle-build.ts";

if (import.meta.main) await soundBundleCli(COMBAT_SOUNDS);
