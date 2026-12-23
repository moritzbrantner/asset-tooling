// Build the CC0 zoo sound bundle for Zoo (zoo #121, asset-tooling #1229, docs/zoo-sounds.md):
//   bun scripts/build-zoo-sounds.ts --out <directory>
import { ZOO_SOUNDS } from "../src/zoo-sounds.ts";
import { soundBundleCli } from "../src/sound-bundle-build.ts";

if (import.meta.main) await soundBundleCli(ZOO_SOUNDS);
