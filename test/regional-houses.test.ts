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

test("every plan can export its room lining alone or fit it inside the exterior", () => {
  expect(() => houses(spec, "invalid")).toThrow(/outside, inside or both/);
  expect(houses(spec, "outside")).toEqual(houses(spec));
  for (const view of ["inside", "both"]) {
    const { lists, library, profile } = houses(spec, view);
    expect(library.limits.triangles).toBe(profile.defaults.triangles);
    for (const { id, nodes, connections } of lists) {
      const plan = spec.houses.find((item) => item.id === id)!;
      const byId = new Map(nodes.map((node) => [node.id, node]));
      const incoming = (target: string) =>
        connections.filter(([, port]) => port === target).map(([source]) => byId.get(source.split(".")[0]!)!);
      const shells = nodes.filter((n) => n.group === "Surface Sides" && n.settings.mode === 1);
      expect(shells).toHaveLength(plan.floors);
      for (const shell of shells) {
        expect(incoming(shell.id + ".part").map((n) => n.label)).toEqual(["Room"]);
      }
      if (view === "both") {
        expect(byId.get("display")?.group).toBe("Surface Sides");
        expect(byId.get("display")?.settings.mode).toBe(2);
        expect(incoming("display.lining")[0]?.label).toBe("Interior");
        expect(incoming("display.part")[0]?.label).toBe(plan.name);
        expect(nodes.some((n) => n.group === "Remove Hidden Faces")).toBe(plan.style !== "terrace");
      } else {
        expect(byId.get("display")?.label).toBe("Interior");
        expect(nodes.some((n) => n.label === "Roof" || n.label === "Loggia")).toBe(false);
      }
      const proxies = nodes.filter((n) => n.group === "Part Bounds");
      const columns = view === "both" && plan.style === "terrace" ? plan.bays + 1 : 0;
      expect(proxies).toHaveLength(6 * plan.floors + columns);
      for (const node of proxies) {
        const part = incoming(node.id + ".part")[0]!;
        if (part.label === "Column") continue;
        const size = part.settings.size as number[],
          centre = part.settings.centre as number[];
        for (let i = 0; i < plan.floors; i++) {
          const eye = [0, 0, 1.6 + i * 2.85];
          expect(eye.some((p, k) => Math.abs(p - centre[k]!) > size[k]! / 2)).toBe(true);
        }
      }
    }
  }
});

test("the bay roof and stone returns stay behind the inner wall", () => {
  for (const { nodes } of houses(spec, "both").lists) {
    const wall = nodes.find((n) => n.label === "End wall")!;
    const thickness = (wall.settings.size as number[])[1]!;
    for (const { label, settings } of nodes) {
      if (!["Bay roof", "Long quoin", "Return quoin"].includes(label)) continue;
      const axis = label === "Return quoin" ? 0 : 1;
      const size = settings.size as number[],
        centre = settings.centre as number[];
      const half = size[axis]! / 2;
      expect(centre[axis]! + half).toBeLessThan(thickness);
      if (label === "Bay roof") {
        expect(centre[axis]! - half).toBeCloseTo(-0.949);
        expect(centre[axis]! + half * (settings.taper as number)).toBeGreaterThan(0);
      }
    }
  }
});
