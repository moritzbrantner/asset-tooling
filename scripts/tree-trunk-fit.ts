import type { Document } from "@gltf-transform/core";

type Point = [number, number];
type Triangle = number[][];

// Cross-sections in the delivered +Y-up mesh. Keep attachment measurements
// separate from collision padding, so ivy and moss sit against the bark.
function section(triangles: Triangle[], height: number) {
  const points: Point[] = [];
  for (const tri of triangles) {
    for (let i = 0; i < 3; i++) {
      const a = tri[i]!, b = tri[(i + 1) % 3]!;
      if ((a[1]! - height) * (b[1]! - height) >= 0) continue;
      const t = (height - a[1]!) / (b[1]! - a[1]!);
      const at = (axis: number) => a[axis]! + (b[axis]! - a[axis]!) * t;
      const point: Point = [at(0), at(2)];
      if (Math.hypot(...point) < 1.2) points.push(point);
    }
  }
  if (points.length < 6) throw new Error(`No trunk cross-section at ${height} m`);
  function centre(samples: Point[]): Point {
    function mid(axis: 0 | 1) {
      const values = samples.map(p => p[axis]);
      return (Math.min(...values) + Math.max(...values)) / 2;
    }
    return [mid(0), mid(1)];
  }
  function ordered(samples: Point[], [x, z]: Point) {
    return samples.map(p => ({ p, r: Math.hypot(p[0] - x, p[1] - z) })).sort((a, b) => a.r - b.r);
  }
  // Reject outlying roots and low limbs, then refit to the remaining loop.
  const sorted = ordered(points, centre(points));
  const cut = sorted[Math.round(.9 * (sorted.length - 1))]!.r;
  const kept = sorted.filter(item => item.r <= cut).map(item => item.p);
  const [x, z] = centre(kept);
  return { x, z, radius: ordered(kept, [x, z])[Math.round(.5 * (kept.length - 1))]!.r };
}

function barkTriangles(document: Document) {
  const triangles: Triangle[] = [];
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    if (primitive.getMaterial()?.getAlphaMode() !== "OPAQUE") continue;
    const indices = primitive.getIndices()!, positions = primitive.getAttribute("POSITION")!;
    for (let i = 0; i < indices.getCount(); i += 3) {
      const tri = [0, 1, 2].map(j => positions.getElement(indices.getScalar(i + j), []));
      if (tri.some(p => p[1]! <= 1.6)) triangles.push(tri);
    }
  }
  return triangles;
}

/** Every sampled section of the bark, for review: its height, radius and centre. */
export function trunkSections(document: Document) {
  const triangles = barkTriangles(document);
  return [.15, .25, .8, 1.2, 1.6].map(height => ({ height, ...section(triangles, height) }));
}

export function treeTrunkFit(document: Document) {
  const triangles = barkTriangles(document);
  const foot = [.15, .25].map(y => section(triangles, y));
  const middle = [.8, 1.2, 1.6].map(y => section(triangles, y));
  const mean = (samples: typeof foot, field: keyof typeof foot[number]) =>
    Number((samples.reduce((sum, item) => sum + item[field], 0) / samples.length).toFixed(5));
  return { foot: mean(foot, "radius"), middle: mean(middle, "radius"), centre: [mean(middle, "x"), mean(middle, "z")] };
}

/**
 * The trunk fit where the bark is one tapering trunk through every section, else undefined (the model declares no trunk and a
 * consumer measures its own): no section may be missing, no breast-height section wider than the foot (a limb or a low whorl
 * cuts it), and the foot's and breast height's sections each centred within half their radius of their mean (roots or limbs
 * pull a section's centre off the axis). A sapling, a young spruce and a spruce whose whorls reach the ground declare none.
 */
export function cleanTrunkFit(document: Document) {
  let sections: ReturnType<typeof trunkSections>;
  try {
    sections = trunkSections(document);
  } catch {
    return undefined;
  }
  const foot = sections.slice(0, 2), middle = sections.slice(2);
  const radius = (samples: typeof sections) => samples.reduce((sum, s) => sum + s.radius, 0) / samples.length;
  const centred = (samples: typeof sections) => {
    const [x, z] = [samples.reduce((sum, s) => sum + s.x, 0) / samples.length, samples.reduce((sum, s) => sum + s.z, 0) / samples.length];
    return samples.every(s => Math.hypot(s.x - x, s.z - z) <= .5 * radius(samples));
  };
  if (middle.some(s => s.radius > radius(foot)) || !centred(foot) || !centred(middle)) return undefined;
  return treeTrunkFit(document);
}
