// Build one icon set (src/icon-kit.ts, docs/icon-kits.md):
//   bun scripts/build-icon-kit.ts --set <directory with icon-set.json> --out <directory>
import { parseArgs } from "node:util";
import { buildIconKit } from "../src/icon-kit.ts";

try {
  const { values } = parseArgs({ options: { set: { type: "string" }, out: { type: "string" } } });
  if (!values.set || !values.out) throw new Error("Usage: bun scripts/build-icon-kit.ts --set <directory with icon-set.json> --out <directory>");
  const { bundleDir, descriptor, ...result } = await buildIconKit({ setDir: values.set, outDir: values.out, log: (line) => console.error(`[icon-kit] ${line}`) });
  console.log(JSON.stringify({ set: descriptor.set, icons: descriptor.icons.length, bundle: bundleDir, ...result }, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
