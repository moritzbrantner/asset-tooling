// What a tree species looks like in numbers, as a start for a new species of a tree kit (docs/trees.md#a-new-species).
// It grows the species in the pinned TreeGen Studio (MIT), measures it and prints it in the terms of our tree recipes
// (assets/recipes/greyhaven-trees.json). MTree still grows the kit's tree: nothing of TreeGen Studio's goes into it.
//   bun scripts/tree-species.ts "European Hornbeam" [--height 9]
//   bun scripts/tree-species.ts --find oak
import path from "node:path";
import { pathToFileURL } from "node:url";
import { treegenStudio } from "./treegen-studio.ts";

const SEEDS = 4;

/** A tree's crown from its height and its leaves' points (x, y, z, …, +Y up, in metres), as shares of the height. */
export function measureCrown(height: number, leaves: ArrayLike<number>) {
  const points = Array.from({ length: leaves.length / 3 }, (_, i) => ({ up: leaves[i * 3 + 1]! / height, out: Math.hypot(leaves[i * 3]!, leaves[i * 3 + 2]!) / height }));
  const at = (values: number[], share: number) => values.sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))]!;
  // A few stray leaves don't make a crown wider or lower.
  const base = at(points.map(({ up }) => up), .01), radius = at(points.map(({ out }) => out), .98);
  const bands = Array.from({ length: 5 }, (_, i) => points.filter(({ up }) => up >= base + ((1 - base) * i) / 5 && up < base + ((1 - base) * (i + 1)) / 5).map(({ out }) => out));
  /** The crown's reach in fifths of its own height, from the lowest up. */
  return { base, radius, reach: bands.map((band) => (band.length ? at(band, .98) : 0)) };
}

if (import.meta.main) {
  const sources = await treegenStudio(), load = (file: string) => import(pathToFileURL(path.join(sources, file)).href);
  const [{ speciesCatalog }, { rules }, { grow }] = await Promise.all([load("catalog.js"), load("rules.js"), load("grow.js")]);
  type Entry = { name: string; botanicalName: string; kind: string; isTree: boolean };
  const args = process.argv.slice(2), entries = (speciesCatalog as Entry[]).filter((each) => each.isTree || each.kind === "shrub");
  const matching = (text: string) => entries.filter((each) => `${each.name} ${each.botanicalName}`.toLowerCase().includes(text.toLowerCase())).map((each) => `${each.name} (${each.botanicalName})`);
  const option = (name: string) => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1]; };
  const find = option("--find"), asked = option("--height"), height = asked === undefined ? undefined : Number(asked);
  if (find !== undefined) { console.log(matching(find).join("\n") || `no tree or shrub is called ${find}`); process.exit(); }
  const stop = (why: string): never => { console.error(why); process.exit(1); };
  if (args.length !== 1 || (height !== undefined && !(height > 0))) stop("usage: bun scripts/tree-species.ts <species> [--height <metres>] | --find <text>");
  const species = entries.find((each) => each.name.toLowerCase() === args[0]!.toLowerCase())
    ?? stop(`${args[0]} is no tree or shrub of TreeGen Studio. Close: ${matching(args[0]!.split(" ").at(-1)!).slice(0, 12).join(", ") || "none"}`);

  const own = { species: species.name, ...(height ? { height } : {}) }, rule = rules(own);
  const grown = Array.from({ length: SEEDS }, (_, i) => {
    const { wood, foliage } = grow({ ...own, seed: rule.seed + i }), leaves = foliage.attributes.position.array as Float32Array, stems = wood.attributes.position.array as Float32Array;
    let top = 0;
    for (const points of [leaves, stems]) for (let k = 1; k < points.length; k += 3) top = Math.max(top, points[k]!);
    return { top, ...measureCrown(top, leaves) };
  });
  const mean = (value: (tree: (typeof grown)[number]) => number, digits = 2) => Number((grown.reduce((sum, tree) => sum + value(tree), 0) / SEEDS).toFixed(digits));
  console.log(JSON.stringify({
    species: `${species.name} (${species.botanicalName})`,
    params: { height: mean(({ top }) => top, 1), "trunk.radius": Number(rule.radius.toFixed(3)), "bark.tint": rule.bark, "grow.base": mean(({ base }) => base), "grow.radius": mean(({ radius }) => radius) },
    crownReach: Array.from({ length: 5 }, (_, i) => mean(({ reach }) => reach[i]!)), bark: rule.barkType, leaf: rule.shape, leafColour: rule.leaf, youngLeafColour: rule.tips,
  }, null, 2));
}
