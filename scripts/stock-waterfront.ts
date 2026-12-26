// Plan in the same Y-up metres as the stock kit. A block can be instanced in a
// renderer or reconstructed with its original editable collections in Blender.
export type Waterfront = {
  width: number;
  walk: number;
  gap: number;
  bridge: string;
  banks: [string[][], string[][]];
  furniture: string[];
};
type Part = {
  levels?: { sha256: string }[];
  plan?: { rooms: { min: number[]; max: number[] }[] };
  key: string;
  footprint: [number, number, number, number];
  options: { door?: number };
};
type Placement = {
  key: string;
  role: "building" | "fitting" | "crossing";
  row: number;
  col: number;
  position: [number, number, number];
  yaw: number;
};

export function waterfront(parts: Part[], seed: number, config: Waterfront) {
  const { width, walk, gap, bridge, banks, furniture } = config;
  if (
    !Number.isSafeInteger(seed) ||
    ![width, walk, gap].every(Number.isFinite) ||
    width < 1 ||
    walk < 2 ||
    walk > 1000 ||
    gap < 0 ||
    gap > 1000 ||
    banks.length !== 2 ||
    !furniture.length ||
    furniture.length > 64 ||
    banks.some((bank) => !bank.length || bank.length > 100 || bank.some((lot) => !lot.length || lot.length > 64))
  )
    throw new Error("Invalid waterfront");
  const stock = new Map(parts.map((p) => [p.key, p]));
  const get = (key: string) => {
    const part = stock.get(key);
    if (
      !part ||
      !/^[a-z0-9_-]+$/.test(key) ||
      part.footprint.length !== 4 ||
      !part.footprint.every((v) => Number.isFinite(v) && Math.abs(v) <= 1000)
    )
      throw new Error("Invalid stock " + key);
    const [left, back, right, front] = part.footprint;
    const door = part.options.door ?? 0;
    if (!(left < right && back < front && door >= left && door <= right)) throw new Error("Invalid bounds " + key);
    return { key, left, right, front, back, rooms: part.plan?.rooms, depth: front - back, span: right - left, door };
  };
  const crossing = get(bridge);
  if (Math.min(-crossing.left, crossing.right) < width / 2 || crossing.span > width + walk)
    throw new Error("Bridge does not fit the banks");
  const decorations = furniture.map(get);
  if (decorations.some((item) => item.depth + 1.4 > walk)) throw new Error("Promenade too narrow");
  let state = seed;
  function choose<T>(pool: T[]) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return pool[Math.floor((state / 4294967296) * pool.length)]!;
  }
  const placements: Placement[] = [];
  const approaches = [];
  const holes: { row: number; x0: number; x1: number; near: number; far: number }[] = [];
  let length = 0,
    depth = 0;
  for (const [row, bank] of banks.entries()) {
    const sign = row === 0 ? 1 : -1;
    const yaw = row * Math.PI;
    const lots = bank.map((pool) => choose(pool.map(get)));
    const run = lots.reduce((total, lot) => total + lot.span + gap, -gap);
    if (run < crossing.depth + 1) throw new Error("Short bank");
    length = Math.max(length, run);
    let cursor = -run / 2;
    for (const [col, lot] of lots.entries()) {
      const end = cursor + lot.span;
      const x = cursor - (sign === 1 ? lot.left : -lot.right);
      const entry = x + sign * lot.door;
      placements.push({
        key: lot.key,
        role: "building",
        row,
        col,
        yaw,
        position: [x, 0, -sign * (width / 2 + walk + lot.front)],
      });
      approaches.push({ row, col, x: entry });
      for (const room of lot.rooms ?? []) {
        if (room.min[1]! >= 0) continue;
        const a = x + sign * room.min[0]!,
          b = x + sign * room.max[0]!;
        const centre = width / 2 + walk + lot.front;
        const near = centre - room.max[2]!,
          far = centre - room.min[2]!;
        if (
          !(
            room.min[0]! >= lot.left &&
            room.max[0]! <= lot.right &&
            room.min[2]! >= lot.back &&
            room.max[2]! <= lot.front &&
            room.min[0]! < room.max[0]! &&
            near < far
          )
        )
          throw new Error("Invalid basement");
        holes.push({ row, x0: Math.min(a, b), x1: Math.max(a, b), near, far });
      }
      depth = Math.max(depth, lot.depth);
      // The central bridge landing and a 1.4 m approach to every door stay clear.
      let at = cursor + 0.12;
      while (at < end) {
        const item = choose(decorations);
        const limit = at + item.span;
        if (limit > end - 0.1) break;
        if (at < entry + 0.7 && limit > entry - 0.7) at = entry + 0.7;
        else if (at < crossing.front + 0.4 && limit > crossing.front - crossing.depth - 0.4) at = crossing.front + 0.4;
        else {
          const pivot = at - (sign === 1 ? item.left : -item.right);
          placements.push({
            key: item.key,
            role: "fitting",
            row,
            col,
            yaw,
            position: [pivot, 0, -sign * (width / 2 + 0.15 + item.front)],
          });
          at = limit + 0.35;
        }
        if (placements.length > 4900) throw new Error("Waterfront too large");
      }
      cursor = end + gap;
    }
  }
  placements.push({ key: bridge, role: "crossing", position: [0, 0, 0], yaw: Math.PI / 2, row: 0, col: 0 });
  const slabs: Slab[] = [];
  const edge = length / 2 + 1.5;
  const inner = width / 2,
    outer = inner + walk + depth + 1.8;
  // Split the quay around basement walls. A single ground plane would seal the staircase.
  for (const row of [0, 1]) {
    const sign = row === 0 ? -1 : 1;
    function pave(x0: number, x1: number, z0: number, z1: number) {
      if (x1 <= x0 || z1 <= z0) return;
      slabs.push({
        surface: "quay",
        size: [x1 - x0, 3.3, z1 - z0],
        position: [(x0 + x1) / 2, -1.653, (sign * (z0 + z1)) / 2],
      });
    }
    let start = -edge;
    for (const hole of holes.filter((h) => h.row === row).sort((a, b) => a.x0 - b.x0)) {
      if (hole.x0 < start) throw new Error("Overlapping cellar cuts");
      pave(start, hole.x0, inner, outer);
      pave(hole.x0, hole.x1, inner, hole.near);
      pave(hole.x0, hole.x1, hole.far, outer);
      start = hole.x1;
    }
    pave(start, edge, inner, outer);
    slabs.push({ surface: "coping", size: [edge * 2, 0.31, 0.24], position: [0, -0.165, sign * (inner + 0.09)] });
  }
  slabs.push({ surface: "water", size: [edge * 2, 2.57, width], position: [0, -2.015, 0] });
  const sources = Object.fromEntries(
    [...new Set(placements.map((p) => p.key))].map((key) => [key, stock.get(key)?.levels?.[0]?.sha256]),
  );
  return { length, depth, width, walk, placements, approaches, slabs, sources };
}

export type Slab = {
  surface: "water" | "quay" | "coping";
  position: [number, number, number];
  size: [number, number, number];
};
