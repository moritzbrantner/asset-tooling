import { expect, setDefaultTimeout, test } from "bun:test";
import RAPIER from "@dimforge/rapier3d-compat";
import { houses } from "../examples/regional-houses/build.ts";
import spec from "../examples/regional-houses/houses.json";
import { atticOf, room, stairsOf } from "../examples/regional-houses/interior.ts";
import type { Plan } from "../examples/regional-houses/pitched.ts";
import { traverse } from "../scripts/stock-walk.ts";

// The walks take seconds on a busy machine.
setDefaultTimeout(60_000);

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
        expect(nodes.some((n) => n.group === "Remove Hidden Faces" && n.label === "Gable")).toBe(plan.style !== "terrace");
      } else {
        expect(byId.get("display")?.label).toBe("Interior");
        expect(nodes.some((n) => n.label === "Roof" || n.label === "Loggia")).toBe(false);
      }
      const proxies = nodes.filter((n) => n.group === "Part Bounds");
      const columns = view === "both" && plan.style === "terrace" ? plan.bays + 1 : 0;
      const labels = proxies.map((node) => incoming(node.id + ".part")[0]!.label);
      const count = (label: string) => labels.filter((l) => l === label).length;
      expect(count("Column")).toBe(columns);
      expect(count("End wall") + count("Side wall")).toBe(4 * plan.floors);
      expect(count("Half landing")).toBe(plan.floors - 1);
      if (plan.floors === 1) expect(proxies).toHaveLength(6 + columns);
      for (const node of proxies) {
        const part = incoming(node.id + ".part")[0]!;
        if (part.label === "Column") continue;
        const size = part.settings.size as number[],
          centre = part.settings.centre as number[];
        for (let i = 0; i < plan.floors; i++) {
          const eye = [-0.9, 0, 1.6 + i * 2.85];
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

type Box = Parameters<typeof traverse>[0][number] & { label: string };
type Point = [number, number, number];
const storey = 2.85,
  finished = 0.352;
const multi = (["timber", "alpine", "terrace"] as const).flatMap((style) =>
  [2, 3, 4].flatMap((bays) =>
    [5, 6, 7, 8].flatMap((depth) =>
      (style === "timber" ? [2, 3] : [2]).map((floors) => ({ style, bays, depth, floors })),
    ),
  ),
).filter(({ style, bays }) => style !== "terrace" || bays > 2);

/** The delivered contact boxes in glTF axes, with the ground floor's boards at zero. */
function contactsOf(shape: (typeof multi)[number], view: string): Box[] {
  const plan = { ...shape, id: "sample", name: "Sample" };
  const { nodes, connections } = houses({ version: 1, houses: [plan] }, view).lists[0]!;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return connections
    .filter(([, target]) => byId.get(target.split(".")[0]!)?.group === "Part Bounds")
    .map(([source]) => byId.get(source.split(".")[0]!)!)
    .filter(({ label }) => label !== "Column")
    .map(({ label, settings }) => {
      const [x, y, z] = settings.centre as Point,
        [w, d, h] = settings.size as Point;
      return {
        label,
        min: [x - w / 2, z - h / 2 - finished, -y - d / 2],
        max: [x + w / 2, z + h / 2 - finished, -y + d / 2],
      };
    });
}

/** From the front left corner of the ground floor to the same corner of the top floor. */
function climb(shape: Pick<Plan, "style" | "bays" | "depth" | "floors">): Point[] {
  const path = [along(shape, 0, 0.5 - room(shape, 0).width / 2)];
  for (let level = 0; level < shape.floors - 1; level++) {
    path.push(...stairsOf(shape)!.route.map(([x, y, z]): Point => [x, z + level * storey, -y]));
    // Round the foot of the loft ladder, which stands in the middle of the top floor.
    path.push(along(shape, level + 1, path.at(-1)![0]), along(shape, level + 1, 0.5 - room(shape, 0).width / 2));
  }
  return path;
}

/** A point beside the front wall of a storey. */
function along(shape: Pick<Plan, "style" | "bays" | "depth">, level: number, x: number): Point {
  return [x, level * storey, room(shape, level).length / 2 - 0.33];
}

/**
 * Move an upright box, 56 cm square and 1.8 m tall, along a path in 2 cm steps. It climbs at most 20 cm
 * at a time and needs a floor under it throughout. This is exact, where a character controller freezes
 * at a riser in about one run in fifty even on a bare flight of steps.
 */
function sweep(boxes: Box[], path: Point[]) {
  let [x, height, z] = path[0]!;
  for (const [u, expected, w] of path.slice(1)) {
    const count = Math.ceil(Math.hypot(u - x, w - z) / 0.02);
    for (let i = 1; i <= count; i++) {
      const px = x + ((u - x) * i) / count,
        pz = z + ((w - z) * i) / count;
      const near = boxes.filter(
        ({ min, max }) => min[0] < px + 0.28 && max[0] > px - 0.28 && min[2] < pz + 0.28 && max[2] > pz - 0.28,
      );
      const top = Math.max(...near.map((b) => b.max[1]).filter((y) => y <= height + 0.2));
      if (top < height - 0.2) throw new Error("No floor at " + [px, height, pz]);
      const hit = near.find((b) => b.max[1] > top + 0.001 && b.min[1] < top + 1.8);
      if (hit) throw new Error("Blocked by " + hit.label + " at " + [px, top, pz]);
      height = top;
    }
    [x, z] = [u, w];
    if (Math.abs(height - expected) > 0.001) throw new Error("Arrived at " + height + ", not " + expected);
  }
}

test("a person can walk up and down between all floors of every plan the generator accepts", () => {
  expect(multi).toHaveLength(44);
  for (const shape of multi) {
    const up = climb(shape);
    for (const view of ["inside", "both"]) {
      sweep(contactsOf(shape, view), [...up, ...up.toReversed()]);
    }
  }
});

test("a physics character climbs the delivered houses and comes back down", async () => {
  await RAPIER.init();
  const delivered = spec.houses.filter((house) => house.floors > 1) as (typeof multi)[number][];
  expect(delivered).toHaveLength(4);
  for (const { style, bays, depth, floors } of delivered) {
    const shape = { style, bays, depth, floors },
      up = climb(shape);
    for (const view of ["inside", "both"]) {
      const boxes = contactsOf(shape, view);
      expect(traverse(boxes, [...up, ...up.toReversed()])).toBeGreaterThan(0);
      expect(() => traverse(closed(shape, boxes), up)).toThrow("Cannot reach");
    }
  }
});

/** The floor without an opening, as the houses had it before they had stairs. */
function closed(shape: (typeof multi)[number], boxes: Box[]): Box[] {
  const { width, length } = room(shape, 0);
  return [
    ...boxes,
    { label: "Closed ceiling", min: [-width / 2, 2.298, -length / 2], max: [width / 2, storey, length / 2] },
  ];
}

test("a closed ceiling, a missing step, a missing landing and a rail across the stairs each stop the climb", () => {
  for (const shape of multi) {
    const boxes = contactsOf(shape, "both"),
      up = climb(shape);
    const third = boxes.filter((b) => b.label === "Stair tread" && b.max[1] < storey / 2)[2]!;
    expect(() => sweep(closed(shape, boxes), up)).toThrow("Blocked by Closed ceiling");
    expect(() => sweep(boxes.filter((b) => b !== third), up)).toThrow(/No floor|Blocked by Stair tread/);
    expect(() => sweep(boxes.filter((b) => b.label !== "Half landing"), up)).toThrow(/No floor|Blocked/);
    const [x, y, z] = up[1]!;
    const gate: Box = { label: "Gate", min: [x - 0.4, y, z - 0.6], max: [x + 0.4, y + 1, z - 0.55] };
    expect(() => sweep([...boxes, gate], up)).toThrow("Blocked by Gate");
  }
});

test("rails close every edge of the stairwell on the top floor", () => {
  for (const shape of multi) {
    // In a narrow house the loft ladder stands in front of the rail and would stop the walk first.
    const boxes = contactsOf(shape, "both").filter((b) => b.label !== "Ladder tread"),
      up = climb(shape);
    const { hole, route } = stairsOf(shape)!;
    const top = (shape.floors - 1) * storey,
      lane = route[0]![0],
      beside = -0.65;
    const over = (z: number): Point => [lane, top, z - hole.front];
    for (const path of [
      [along(shape, shape.floors - 1, lane), over(-0.6)],
      ...[-0.4, -1.2, -2.2].map((z): Point[] => [
        along(shape, shape.floors - 1, beside),
        [beside, top, z - hole.front],
        over(z),
      ]),
    ]) {
      expect(() => sweep(boxes, [...up, ...path])).toThrow("Blocked by Stair guard");
      const open = boxes.filter((b) => b.label !== "Stair guard" || b.max[1] < top + 0.8);
      expect(() => sweep(open, [...up, ...path])).toThrow("No floor");
    }
  }
});

test("only shallow window sills reach over the stairs", () => {
  for (const shape of multi) {
    const plan = { ...shape, id: "sample", name: "Sample" };
    const { nodes, connections } = houses({ version: 1, houses: [plan] }, "inside").lists[0]!;
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const inputs = (id: string) =>
      connections.filter(([, to]) => to.startsWith(id + ".")).map(([from]) => byId.get(from.split(".")[0]!)!);
    const { hole } = stairsOf(shape)!;
    // Each wall is placed on the room with the X axis of its windows along it.
    const walls = nodes.filter((n) => n.group === "Place Part" && n.label === "Wall finish");
    expect(walls).toHaveLength(4 * shape.floors);
    let shallow = 0;
    for (const wall of walls) {
      const yaw = (wall.settings.rotation as Point)[2];
      const range = yaw > 3 ? [-hole.right, -hole.left] : yaw > 1 ? [hole.front, hole.back] : undefined;
      if (!range) continue;
      for (const window of inputs(inputs(wall.id)[0]!.id).filter((n) => n.label === "Inner casement")) {
        const x = (window.settings.offset as Point)[0];
        if (x + 0.645 <= range[0]! || x - 0.645 >= range[1]!) continue;
        const sill = inputs(inputs(window.id)[0]!.id).find((n) => n.label === "Sill")!;
        const [, depth] = sill.settings.size as Point,
          [, centre] = sill.settings.centre as Point;
        expect(centre + depth / 2).toBeLessThan(0.16);
        shallow++;
      }
    }
    expect(shallow).toBeGreaterThan(1);
  }
});

test("nothing in the display crosses the stairwell between two floors", () => {
  for (const shape of multi) {
    const { hole } = stairsOf(shape)!;
    for (const view of ["inside", "both"]) {
      const { nodes } = houses({ version: 1, houses: [{ ...shape, id: "sample", name: "Sample" }] }, view).lists[0]!;
      const layers = nodes.filter((n) => /^(Floor layer|Ceiling layer|Floor course|Ceiling joist)$/.test(n.label) && n.settings.size);
      expect(layers.length).toBeGreaterThan(8);
      const [x, y] = [(hole.left + hole.right) / 2, (hole.front + hole.back) / 2];
      const across = layers.filter(({ settings }) => {
        const [w, d] = settings.size as Point,
          [cx, cy] = settings.centre as Point;
        return Math.abs(x - cx) < w / 2 && Math.abs(y - cy) < d / 2;
      });
      // The whole boards of the ground floor and the whole ceiling of the top floor remain. The layer
      // below an attic ends lower than one between two storeys.
      const loft = (n: (typeof nodes)[number]) =>
        n.label === "Ceiling layer" && (n.settings.centre as Point)[2] + (n.settings.size as Point)[2] / 2 < storey - 0.01;
      expect(across.every((n) => ["Floor course", "Ceiling joist"].includes(n.label) || loft(n))).toBe(true);
      const open = nodes.filter((n) => n.label === "Room" && n.group === "Remove Hidden Faces");
      expect(open).toHaveLength(2 * (shape.floors - 1) + (atticOf(shape) ? 1 : 0));
    }
  }
});

const every = [
  ...multi,
  ...[2, 3, 4].flatMap((bays) => [5, 6, 7, 8].map((depth) => ({ style: "alpine" as const, bays, depth, floors: 1 }))),
];
const attics = every.filter((shape) => atticOf(shape));

/** From the ground floor up the loft ladder and along the ridge to the back gable. */
function toAttic(shape: (typeof every)[number]): Point[] {
  const top = shape.floors - 1,
    up = shape.floors > 1 ? climb(shape) : [along(shape, 0, 0.5 - room(shape, 0).width / 2)];
  const ladder = atticOf(shape)!.route.map(([x, y, z]): Point => [x, z + storey * (top + 1) - finished, -y]);
  return [...up, along(shape, top, 0), ...ladder, [0, ladder[1]![1], 0.31 - room(shape, top).length / 2]];
}

test("a person can climb into every attic with standing room and back down", () => {
  // All timber plans, and the alpine ones whose low roof is wide enough.
  expect(attics.map(({ style, bays }) => style + bays).filter((v, i, all) => all.indexOf(v) === i)).toEqual([
    "timber2",
    "timber3",
    "timber4",
    "alpine4",
  ]);
  expect(attics).toHaveLength(32);
  for (const shape of attics) {
    expect(atticOf(shape)!.head).toBeGreaterThanOrEqual(1.8);
    const up = toAttic(shape);
    for (const view of ["inside", "both"]) {
      sweep(contactsOf(shape, view), [...up, ...up.toReversed()]);
    }
  }
});

test("a closed hatch, a missing tread and a low roof each stop the climb into an attic", () => {
  for (const shape of attics) {
    const boxes = contactsOf(shape, "both"),
      up = toAttic(shape),
      { hole, top, head } = atticOf(shape)!;
    const roof = shape.floors * storey - finished;
    const hatch: Box = {
      label: "Closed hatch",
      min: [hole.left, roof + top - 0.04, -hole.back],
      max: [hole.right, roof + top, -hole.front],
    };
    const sixth = boxes.filter((b) => b.label === "Ladder tread").sort((a, b) => a.min[1] - b.min[1])[5]!;
    const low: Box = { label: "Low roof", min: [-1, roof + top + head - 0.4, -9], max: [1, roof + top + head, 9] };
    expect(() => sweep([...boxes, hatch], up)).toThrow("Blocked by Closed hatch");
    expect(() => sweep(boxes.filter((b) => b !== sixth), up)).toThrow(/No floor|Blocked by Ladder tread/);
    if (head < 2.1) expect(() => sweep([...boxes, low], up)).toThrow("Blocked by Low roof");
  }
});

test("a physics character climbs into the delivered attics and comes back down", async () => {
  await RAPIER.init();
  const delivered = spec.houses.filter(({ id }) => ["weaver", "guildhall", "lodge"].includes(id));
  for (const { style, bays, depth, floors } of delivered as (typeof multi)[number][]) {
    const shape = { style, bays, depth, floors },
      up = toAttic(shape);
    for (const view of ["inside", "both"]) {
      expect(traverse(contactsOf(shape, view), [...up, ...up.toReversed()])).toBeGreaterThan(0);
    }
  }
});

test("rails and the open leaf keep a person in the attic out of the hatch", () => {
  for (const shape of attics) {
    const boxes = contactsOf(shape, "both"),
      up = toAttic(shape),
      { hole } = atticOf(shape)!;
    const y = up.at(-1)![1],
      middle = -(hole.front + hole.back) / 2;
    for (const side of [-1, 1]) {
      const path: Point[] = [
        [0, y, -hole.back - 0.4],
        [side * 0.75, y, -hole.back - 0.4],
        [side * 0.75, y, middle],
        [0, y, middle],
      ];
      // Beside the hatch a person has to stoop under the slope. Check the rails with the roof away.
      const open = boxes.filter((b) => b.label !== "Slope" && b.label !== "Chimney breast");
      expect(() => sweep(open, [...up, ...path])).toThrow(side < 0 ? "Blocked by Hatch leaf" : "Blocked by Hatch rail");
      const bare = open.filter((b) => !/^Hatch (rail|leaf)$/.test(b.label));
      expect(() => sweep(bare, [...up, ...path])).toThrow(/No floor|Arrived/);
    }
  }
});
