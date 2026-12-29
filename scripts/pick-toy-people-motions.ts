// Take the clips the toy people need out of an unpacked humanoid animation kit into the one file their build reads
// (docs/toy-people.md#build), so that build needs neither the network nor the kit's own hours:
//   gh release download humanoid-animations -p '*.kit.tar' && tar xf humanoid-animations.kit.tar -C <directory>
//   bun scripts/pick-toy-people-motions.ts --kit <directory>
// Run it again when `src/toy-people-clips.ts` names another clip or the kit's clips got better, and commit the file (Git LFS)
// with the new `TOY_MOTIONS_SHA256` it prints.
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { Logger, NodeIO } from "@gltf-transform/core";
import { cloneDocument } from "@gltf-transform/functions";
import { openAnimationKit } from "../src/humanoid-animation-fit.js";
import { sha256Bytes } from "../src/hash.js";
import { denseClip, rigOf, writeClip } from "../src/skeletal-clip.js";
import { toySourceClips } from "../src/toy-people-clips.js";
import { TOY_MOTIONS } from "../src/toy-people-fit.js";
import { skeletonDocument } from "./build-humanoid-animations.ts";
import { compactClips } from "./pack-downloads.ts";

/** The toy people have mittens. */
const FINGERS = /^(index|middle|ring|pinky|thumb)_/;

if (import.meta.main) {
  const at = process.argv.indexOf("--kit");
  if (at < 0) { console.error("Usage: bun scripts/pick-toy-people-motions.ts --kit <unpacked humanoid-animations.kit.tar>"); process.exit(2); }
  const kit = await openAnimationKit(path.resolve(process.argv[at + 1]!)), names = toySourceClips(), entries = [];
  const first = await kit.clip(names[0]!, "male"), out = cloneDocument(skeletonDocument(first.document)).setLogger(new Logger(Logger.Verbosity.WARN)), rig = rigOf(out);
  for (const name of names) {
    const { entry, document } = await kit.clip(name, "male"), from = rigOf(document);
    const clip = denseClip(from, document.getRoot().listAnimations().find((animation) => animation.getName() === name)!);
    writeClip(out, rig, { ...clip, turns: new Set([...clip.turns].filter((j) => !FINGERS.test(rig.names[j]!))) }, { tolerance: 2e-4 });
    entries.push(entry);
  }
  await compactClips(out);
  out.getRoot().getAsset().extras = { kit: kit.catalogue.kit, clips: entries, sources: kit.catalogue.sources };
  const bytes = await new NodeIO().writeBinary(out), file = path.resolve(import.meta.dir, "..", TOY_MOTIONS);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, bytes);
  console.log(JSON.stringify({ file: TOY_MOTIONS, clips: names.length, bytes: bytes.byteLength, sha256: sha256Bytes(bytes) }, null, 2));
}
