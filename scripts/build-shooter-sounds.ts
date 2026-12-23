// Build the CC0 sound bundle for Shooter (asset-tooling #1291, docs/shooter-sounds.md):
//   bun scripts/build-shooter-sounds.ts --out <directory>
import { SHOOTER_SOUNDS } from "../src/shooter-sounds.ts";
import { soundBundleCli } from "../src/sound-bundle-build.ts";

if (import.meta.main) await soundBundleCli(SHOOTER_SOUNDS);
