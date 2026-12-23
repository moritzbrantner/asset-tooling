// Build the looping CC0 ambience and music bundle for Zoo (zoo #121, asset-tooling #1292, docs/zoo-ambience.md):
//   bun scripts/build-zoo-ambience.ts --out <directory>
import { ZOO_AMBIENCE } from "../src/zoo-ambience.ts";
import { soundBundleCli } from "../src/sound-bundle-build.ts";

if (import.meta.main) await soundBundleCli(ZOO_AMBIENCE);
