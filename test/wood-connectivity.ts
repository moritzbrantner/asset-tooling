// glTF duplicates positions at bark UV and tangent seams. Only shared geometric
// edges join faces. A tube touching another tube at one vertex is still separate.
export function barkIslands(points: string[], indices: ArrayLike<number>) {
  const edges = new Map<string, number>();
  const parents = Array.from({ length: indices.length / 3 }, (_, i) => i);
  function root(face: number) {
    while (parents[face] !== face) face = parents[face]!;
    return face;
  }
  for (let i = 0; i < indices.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = points[indices[i + j]!]!;
      const b = points[indices[i + (j + 1) % 3]!]!;
      const edge = a < b ? `${a}|${b}` : `${b}|${a}`;
      const previous = edges.get(edge);
      if (previous === undefined) edges.set(edge, i / 3);
      else parents[root(i / 3)] = root(previous);
    }
  }
  return new Set(parents.map((_, face) => root(face))).size;
}
