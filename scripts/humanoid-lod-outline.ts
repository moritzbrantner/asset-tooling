// Projected silhouette loss and source contour vertices for the humanoid index-only simplifier.
type Mesh = { positions: Float32Array; indices: Uint32Array };
type Projection = { x: Float32Array; y: Float32Array; z: Float32Array };
type View = { distance: number; fov: number; yaw: number; pitch: number; aimHeight: number };
type Frame = { left: number; top: number; width: number; height: number };

function project(mesh: Mesh, view: View): Projection {
  const scale = 1080 / Math.tan(view.fov * Math.PI / 360);
  const sine = Math.sin(view.yaw), cosine = Math.cos(view.yaw);
  const tilt = Math.sin(view.pitch), upright = Math.cos(view.pitch);
  const vertices = mesh.positions.length / 3;
  const x = new Float32Array(vertices), y = new Float32Array(vertices), z = new Float32Array(vertices);
  for (let vertex = 0; vertex < vertices; vertex += 1) {
    const px = mesh.positions[vertex * 3]!;
    const py = mesh.positions[vertex * 3 + 1]! - view.aimHeight;
    const pz = mesh.positions[vertex * 3 + 2]!;
    const along = px * sine + pz * cosine;
    const depth = along * upright + py * tilt;
    const pixelScale = scale / (view.distance - depth);
    // Keep an integer principal point so a cropped frame has the same sample grid as the full viewport.
    x[vertex] = (px * cosine - pz * sine) * pixelScale + 704;
    y[vertex] = (py * upright - along * tilt) * pixelScale + 704;
    z[vertex] = depth;
  }
  return { x, y, z };
}

function frameOf(projections: readonly Projection[], meshes: readonly Mesh[]): Frame {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [part, { x, y }] of projections.entries()) {
    for (const vertex of meshes[part]!.indices) {
      left = Math.min(left, x[vertex]!);
      top = Math.min(top, y[vertex]!);
      right = Math.max(right, x[vertex]!);
      bottom = Math.max(bottom, y[vertex]!);
    }
  }
  const x0 = Math.floor(left) - 1, y0 = Math.floor(top) - 1;
  return { left: x0, top: y0, width: Math.ceil(right) - x0 + 2, height: Math.ceil(bottom) - y0 + 2 };
}

function raster(projections: readonly Projection[], indices: readonly Uint32Array[], frame: Frame, owners?: Int32Array): Uint8Array {
  const { left, top, width, height } = frame;
  const mask = new Uint8Array(width * height);
  const depth = owners ? new Float32Array(mask.length).fill(-Infinity) : undefined;
  let triangle = 0;
  for (const [part, { x, y, z }] of projections.entries()) {
    const corners = indices[part]!;
    for (let i = 0; i < corners.length; i += 3, triangle += 1) {
      const a = corners[i]!, b = corners[i + 1]!, c = corners[i + 2]!;
      const ax = x[a]!, ay = y[a]!, bx = x[b]!, by = y[b]!, cx = x[c]!, cy = y[c]!;
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (Math.abs(area) < 1e-5) {
        continue;
      }
      const x0 = Math.floor(Math.min(ax, bx, cx)), x1 = Math.ceil(Math.max(ax, bx, cx));
      const y0 = Math.floor(Math.min(ay, by, cy)), y1 = Math.ceil(Math.max(ay, by, cy));
      for (let py = y0; py <= y1; py += 1) {
        for (let px = x0; px <= x1; px += 1) {
          const sample = (py - top) * width + px - left;
          if (!owners && mask[sample]) {
            continue;
          }
          const u = ((px + 0.5 - ax) * (cy - ay) - (py + 0.5 - ay) * (cx - ax)) / area;
          const v = ((bx - ax) * (py + 0.5 - ay) - (by - ay) * (px + 0.5 - ax)) / area;
          if (u < 0 || v < 0 || u + v > 1) {
            continue;
          }
          mask[sample] = 1;
          if (depth && owners) {
            const elevation = z[a]! * (1 - u - v) + z[b]! * u + z[c]! * v;
            if (elevation > depth[sample]!) {
              depth[sample] = elevation;
              owners[sample] = triangle;
            }
          }
        }
      }
    }
  }
  return mask;
}

/**
 * Measure the outlined piece at the switch scale, including internal gaps.
 * A missing pixel votes for the three source vertices that covered it. The original contour adds a smaller vote
 * to keep narrow edges that the last candidate happened to draw.
 */
export function outlineEvidence(meshes: readonly Mesh[], view: View) {
  const projections = meshes.map((mesh) => project(mesh, view));
  const frame = frameOf(projections, meshes);
  const owners = new Int32Array(frame.width * frame.height).fill(-1);
  const source = meshes.map((mesh) => mesh.indices);
  const original = raster(projections, source, frame, owners);
  const triangles = meshes.flatMap(({ indices }, part) =>
    Array.from({ length: indices.length / 3 }, (_, index) => ({ part, offset: index * 3 })));
  const { width } = frame;

  return (indices: readonly Uint32Array[]) => {
    const current = raster(projections, indices, frame);
    const votes = meshes.map(({ positions }) => new Uint32Array(positions.length / 3));
    let lost = 0, union = 0;
    for (let pixel = width + 1; pixel < original.length - width - 1; pixel += 1) {
      union += original[pixel]! | current[pixel]!;
      lost += original[pixel]! ^ current[pixel]!;
      const owner = owners[pixel]!;
      if (!original[pixel] || owner < 0) {
        continue;
      }
      const edge = !original[pixel - 1] || !original[pixel + 1] || !original[pixel - width] || !original[pixel + width];
      if (current[pixel] && !edge) {
        continue;
      }
      const { part, offset } = triangles[owner]!;
      const weight = current[pixel] ? 1 : 10;
      for (let corner = 0; corner < 3; corner += 1) {
        votes[part]![source[part]![offset + corner]!]! += weight;
      }
    }
    return { lost: lost / Math.max(1, union), votes };
  };
}
