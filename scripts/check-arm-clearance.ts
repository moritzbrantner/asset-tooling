// #988: how deep each two-handed clip's own arm reaches into the wielder's trunk (src/combat-clip-checks.ts
// `checkArmClearance`, the trunk of mmorpg's hurt skeleton), per clip.
//
//   bun scripts/check-arm-clearance.ts <character or clips .glb> [--side l|r] [--json] [clip or prefix ...]
//
// Without names it checks every `Spear_`, `Staff_` and `TwoHand_` clip. A name ending in `_` is a prefix, `*` every clip. Prints one
// line per clip: the deepest point (cm into the trunk; negative is clear of it), the arm part and the trunk capsule, and
// where in the clip.
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import { checkArmClearance, type ArmReport } from "../src/combat-clip-checks.ts";

export const TWO_HANDED_PREFIXES = ["Spear_", "Staff_", "TwoHand_"];

export async function armClearances(model: string, names: readonly string[] = TWO_HANDED_PREFIXES, side: "l" | "r" = "r") {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
  const document = await io.read(model);
  const wanted = (clip: string) => names.some((name) => name === "*" || (name.endsWith("_") ? clip.startsWith(name) : clip === name));
  return document.getRoot().listAnimations().map((animation) => animation.getName()).filter(wanted).sort()
    .map((clip) => ({ clip, ...checkArmClearance(document, clip, { side }) }));
}

export const formatArm = (report: ArmReport & { clip: string }) =>
  `${report.clip.padEnd(24)} ${report.ok ? "ok  " : "FAIL"} ${(report.deepestMeters * 100).toFixed(1).padStart(6)} cm ${report.part} into the ${report.trunk} at ${Math.round(report.share * 100)} %`;

if (import.meta.main) {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const sideAt = args.indexOf("--side");
  const side = sideAt >= 0 ? args[sideAt + 1] as "l" | "r" : "r";
  const rest = args.filter((arg, index) => arg !== "--json" && (sideAt < 0 || (index !== sideAt && index !== sideAt + 1)));
  const [model, ...names] = rest;
  if (!model || (side !== "l" && side !== "r")) throw new Error("usage: check-arm-clearance.ts <model> [--side l|r] [--json] [clip or prefix ...]");
  const reports = await armClearances(model, names.length ? names : TWO_HANDED_PREFIXES, side);
  if (json) console.log(JSON.stringify(reports, null, 2));
  else for (const report of reports) console.log(formatArm(report));
}
