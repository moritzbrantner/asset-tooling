// Build one icon set (src/icon-kit.ts, docs/icon-kits.md), and beside it a HUD skin's frames (src/frame-kit.ts, docs/frame-kits.md):
//   bun scripts/build-icon-kit.ts --set <directory with icon-set.json> [--frames <directory with frame-set.json>] --out <directory>
import { parseArgs } from "node:util";
import { buildFrameKit } from "../src/frame-kit.ts";
import { buildIconKit } from "../src/icon-kit.ts";

try {
  const { values } = parseArgs({ options: { set: { type: "string" }, frames: { type: "string" }, out: { type: "string" } } });
  if (!values.set || !values.out) throw new Error("Usage: bun scripts/build-icon-kit.ts --set <directory with icon-set.json> [--frames <directory with frame-set.json>] --out <directory>");
  const log = (line: string) => console.error(`[icon-kit] ${line}`);
  const { bundleDir, descriptor, ...result } = await buildIconKit({ setDir: values.set, outDir: values.out, log });
  const skin = values.frames ? await buildFrameKit({ setDir: values.frames, outDir: values.out, log }) : undefined;
  // One release, one name: a consumer finds the icons and the frames under the same prefix.
  if (skin && skin.descriptor.set !== descriptor.set) throw new Error(`the frame set '${skin.descriptor.set}' must be named like the icon set '${descriptor.set}'`);
  console.log(JSON.stringify({ set: descriptor.set, icons: descriptor.icons.length, ...(skin ? { frames: skin.descriptor.frames.length } : {}), bundle: bundleDir, ...result }, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
