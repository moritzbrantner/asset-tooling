// Put clips of the humanoid animation kit on a figure of your own (docs/humanoid-animations.md#other-bodies):
//   bun scripts/fit-humanoid-clips.ts --kit <unpacked humanoid-animations.kit.tar> --figure <figure.glb> --out <file.glb> \
//     --clips walk=Walk_Loop,run=Run_Fwd_Loop [--names limbs|<names.json>] [--facing 90]
// A figure with a skin is retargeted joint by joint; one without is taken as rigid limbs. It prints each clip's speed.
import { readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { LIMB_NAMES, fitClips, openAnimationKit } from "../src/humanoid-animation-fit.js";

const args = process.argv.slice(2), option = (flag: string) => { const at = args.indexOf(flag); return at >= 0 ? args[at + 1] : undefined; };
const [kit, figure, out, clips, names, facing] = ["--kit", "--figure", "--out", "--clips", "--names", "--facing"].map(option);
if (!kit || !figure || !out || !clips) {
  console.error("Usage: bun scripts/fit-humanoid-clips.ts --kit <directory> --figure <figure.glb> --out <file.glb> --clips <name>=<Clip>,… [--names limbs|<names.json>] [--facing <degrees>]");
  process.exit(2);
}
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS), document = await io.read(figure);
const report = await fitClips(await openAnimationKit(kit), document, {
  clips: Object.fromEntries(clips.split(",").map((pair) => { const [as, name] = pair.split("="); return [as!, name ?? as!]; })),
  ...(names ? { names: names === "limbs" ? LIMB_NAMES as Record<string, string> : JSON.parse(await readFile(names, "utf8")) as Record<string, string> } : {}),
  ...(facing ? { facing: Number(facing) } : {}),
});
await io.write(out, document);
console.log(JSON.stringify(report, null, 2));
