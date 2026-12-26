import type { Waypoint } from "./stock-library.ts";
import type { waterfront } from "./stock-waterfront.ts";

type Box = { min: Waypoint; max: Waypoint };
type Piece = {
  key: string;
  contacts: (Box & { role: string; shape: string; boxes?: Box[] })[];
  path?: Waypoint[];
};

export function crossing(parts: Piece[], plan: ReturnType<typeof waterfront>) {
  const stock = new Map(parts.map((p) => [p.key, p]));
  const boxes: Box[] = [];
  const path: Waypoint[] = [];
  const stops = [];
  const lane = plan.width / 2 + plan.walk - 0.62;
  for (const { surface, position, size } of plan.slabs) {
    if (surface === "water") continue;
    const corner = (sign: number) => position.map((x, i) => x + (sign * size[i]!) / 2) as Waypoint;
    boxes.push({ min: corner(-1), max: corner(1) });
  }
  for (const row of [0, 1]) {
    const z = row ? lane : -lane;
    path.push([0, 0, z]);
    for (const item of plan.placements.filter((p) => p.row === row)) {
      const part = stock.get(item.key)!;
      const [x, y, depth] = item.position;
      const cos = Math.round(Math.cos(item.yaw)),
        sin = Math.round(Math.sin(item.yaw));
      const transform = ([a, b, c]: Waypoint): Waypoint => [x + a * cos + c * sin, y + b, depth + c * cos - a * sin];
      for (const contact of part.contacts) {
        if (contact.role !== "collision") continue;
        if (!["compound", "box"].includes(contact.shape)) throw new Error("Unsupported district collider " + item.key);
        for (const box of contact.boxes ?? [contact]) {
          const a = transform(box.min),
            b = transform(box.max);
          boxes.push({
            min: a.map((v, i) => Math.min(v, b[i]!)) as Waypoint,
            max: a.map((v, i) => Math.max(v, b[i]!)) as Waypoint,
          });
        }
      }
      if (!part.path) continue;
      const visit = part.path.map(transform);
      const turn: Waypoint = [visit[0]![0], 0, z];
      stops.push({ key: item.key, index: path.length + 1, row, col: item.col });
      path.push(turn, ...visit, turn);
    }
    if (!row) stops.push({ key: "bridge", index: path.length, row, col: 0 });
    path.push([0, 0, z]);
  }
  // The railing on either side must not prevent crossing in both directions.
  path.push([0, 0, -lane]);
  return { boxes, path, stops };
}
