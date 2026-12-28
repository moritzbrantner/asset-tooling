import { expect, test } from "bun:test";
import { houses } from "../examples/regional-houses/build.ts";
import spec from "../examples/regional-houses/houses.json";

test("each house connects its entire stock graph to a display or a separate collision proxy", () => {
  const { lists, library } = houses(spec);
  expect(lists.map((list) => list.id)).toEqual(Object.keys(library.parts));
  expect(lists.length).toBe(6);
  expect(library.parts["potter"]?.reduction).toBe("stock-fit");
  expect(library.parts["caravan"]?.reduction).toBe("stock");
  for (const { nodes, connections } of lists) {
    const groups = new Map(nodes.map((node) => [node.id, node.group]));
    expect(groups.size).toBe(nodes.length);
    expect(groups.get("display")).toBe("Fit Parts");
    const reachable = new Set(["display", "collision"]);
    for (const [source, target] of connections.toReversed()) {
      expect(reachable.has(target.split(".")[0]!)).toBe(true);
      reachable.add(source.split(".")[0]!);
    }
    expect(reachable).toEqual(new Set(groups.keys()));
    const contacts = connections.filter(([, target]) => target.startsWith("collision."));
    expect(contacts.length).toBeGreaterThan(1);
    for (const [source] of contacts) {
      expect(groups.get(source.split(".")[0]!)).toBe("Part Bounds");
    }
  }
});

test("reject invalid layouts and duplicate file names before writing lists", () => {
  const first = spec.houses[0]!;
  for (const edit of [
    { style: "unknown" },
    { reduction: "unknown" },
    { id: "../test" },
    { bays: 1 },
    { seed: 1.2 },
    { seed: 2147483648 },
    { floors: 2.5 },
    { depth: -1 },
  ]) {
    expect(() => houses({ version: 1, houses: [{ ...first, ...edit }] })).toThrow();
  }
  expect(() => houses({ version: 1, houses: [first, first] })).toThrow();
  expect(() => houses({ ...spec, version: 2 })).toThrow();
});

test("the arcade leaves a gap between every pair of columns and shares its contacts with the display", () => {
  for (const plan of spec.houses.filter((item) => item.style === "terrace")) {
    const { nodes, connections } = houses({ version: 1, houses: [plan] }).lists[0]!;
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const solids = connections
      .filter(([, target]) => byId.get(target.split(".")[0]!)?.group === "Part Bounds")
      .map(([source]) => source.split(".")[0]!);
    expect(solids.length).toBe(plan.bays + 2);
    const columns = solids.slice(1).map((id) => byId.get(id)!);
    for (const column of columns) {
      expect(
        connections.some(
          ([source, target]) =>
            source === column.id + ".mesh" && byId.get(target.split(".")[0]!)?.group === "Fit Parts",
        ),
      ).toBe(true);
    }
    const xs = columns.map((column) => (column.settings.offset as number[])[0]!);
    for (let i = 1; i < xs.length; i++) {
      expect(xs[i]! - xs[i - 1]!).toBeCloseTo(2.16);
    }
  }
});

test("larger frames add repeated supports without scaling the fittings", () => {
  const weaver = spec.houses.find((item) => item.id === "weaver")!;
  const build = (bays: number) => houses({ version: 1, houses: [{ ...weaver, bays }] }).lists[0]!.nodes;
  const small = build(2),
    large = build(4);
  const sizes = (nodes: typeof small, label: string) =>
    nodes.filter((n) => n.label === label).map((n) => n.settings.size);
  expect(sizes(small, "Jamb")).toEqual(sizes(large, "Jamb"));
  expect(sizes(small, "Storey")).not.toEqual(sizes(large, "Storey"));
  for (const nodes of [small, large]) {
    expect(nodes.some((n) => n.group === "Chamfered Stock" && n.label === "Sill")).toBe(true);
    expect(nodes.some((n) => n.group === "Varied Array" && n.label === "Eaves")).toBe(true);
  }
});

test("rerolling a house changes only the arrays, leaving structural parts and contacts fixed", () => {
  for (const plan of spec.houses) {
    const build = (seed: number) => houses({ version: 1, houses: [{ ...plan, seed }] }).lists[0]!;
    const original = build(plan.seed);
    const changed = build(-73);
    const arrays = original.nodes.filter((node) => node.group === "Varied Array");
    const labels = plan.style === "terrace" ? ["Shade lath", "Water jar"] : ["Slates", "Eaves"];
    expect(new Set(arrays.map((node) => node.label))).toEqual(new Set(labels));
    expect(changed.connections).toEqual(original.connections);
    for (const [i, node] of original.nodes.entries()) {
      const other = changed.nodes[i]!;
      if (node.group !== "Varied Array") {
        expect(other).toEqual(node);
        continue;
      }
      expect(other.settings.seed).not.toEqual(node.settings.seed);
      expect(node.settings).toEqual({ ...other.settings, seed: node.settings.seed! });
      if (node.settings.chance) {
        expect(original.connections.some(([, to]) => to === node.id + ".alternate")).toBe(true);
      }
    }
  }
});
