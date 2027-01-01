// #988: how deep each two-handed clip's own arm reaches into the wielder's trunk (src/combat-clip-checks.ts
// `checkArmClearance`, the trunk of mmorpg's hurt skeleton), per clip.
//
//   bun scripts/check-arm-clearance.ts <character or clips .glb> [--side l|r] [--sockets <humanoid-sockets.json>] [--json] [clip or prefix ...]
//
// With `--sockets <humanoid-sockets.json>` it also prints how far the left hand is off the shaft (`checkOffHand`). Without names it checks every `Spear_`, `Staff_` and `TwoHand_` clip. A name ending in `_` is a prefix, `*` every clip. Prints one
// line per clip: the deepest point (cm into the trunk; negative is clear of it), the arm part and the trunk capsule, and
// where in the clip.
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import { checkArmClearance, checkOffHand, type ArmReport, type OffHandReport } from "../src/combat-clip-checks.ts";
import { offHandHold } from "../src/ranger-clips.ts";

export const TWO_HANDED_PREFIXES = ["Spear_", "Staff_", "TwoHand_"];

type Sockets = Parameters<typeof checkOffHand>[2];

export async function armClearances(model: string, names: readonly string[] = TWO_HANDED_PREFIXES, side: "l" | "r" = "r", sockets?: Sockets) {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
  const document = await io.read(model);
  const wanted = (clip: string) => names.some((name) => name === "*" || (name.endsWith("_") ? clip.startsWith(name) : clip === name));
  return document.getRoot().listAnimations().map((animation) => animation.getName()).filter(wanted).sort().map((clip) => {
    const hold = sockets && offHandHold(clip);
    return { clip, ...checkArmClearance(document, clip, { side }), ...(hold ? { offHand: checkOffHand(document, clip, sockets, hold) } : {}) };
  });
}

export const formatArm = (report: ArmReport & { clip: string; offHand?: OffHandReport }) =>
  `${report.clip.padEnd(24)} ${report.ok ? "ok  " : "FAIL"} ${(report.deepestMeters * 100).toFixed(1).padStart(6)} cm ${report.part} into the ${report.trunk} at ${Math.round(report.share * 100)} %${
    report.offHand ? ` | off hand ${report.offHand.ok ? "ok  " : "FAIL"} ${(report.offHand.worstMeters * 100).toFixed(1).padStart(5)} cm off the shaft at ${report.offHand.seconds.toFixed(2)} s, ${(report.offHand.betweenMeters * 100).toFixed(1)} between keys` : ""}`;

if (import.meta.main) {
  const { values: { json, side, sockets }, positionals: [model, ...names] } = parseArgs({ allowPositionals: true, options: { json: { type: "boolean", default: false }, side: { type: "string", default: "r" }, sockets: { type: "string" } } });
  if (!model || (side !== "l" && side !== "r")) throw new Error("usage: check-arm-clearance.ts <model> [--side l|r] [--sockets <humanoid-sockets.json>] [--json] [clip or prefix ...]");
  const reports = await armClearances(model, names.length ? names : TWO_HANDED_PREFIXES, side, sockets ? JSON.parse(await readFile(sockets, "utf8")).sockets : undefined);
  if (json) console.log(JSON.stringify(reports, null, 2));
  else for (const report of reports) console.log(formatArm(report));
}
