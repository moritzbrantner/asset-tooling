// Pose-deformation evidence for a skinned candidate's levels of detail (asset-tooling #961), measured from the levels'
// own bytes: in the rest pose and in each of LOD0's clips at its middle, every LOD0 vertex skinned into the pose, to the
// nearest triangle of each level skinned into the same pose (`surfaceDistances`, as the Ranger LOD pilot measures it),
// in metres and in pixels at the level's switch distance on the 50° camera at 1080p. Every level must carry LOD0's clips
// by name; a level without one is reported, never skipped.
import type { Animation, Document } from "@gltf-transform/core";
import { surfaceDistances } from "./lod-layering.ts";
import { sampleClip, skinnedPositions, worldMatrices } from "./skinned-lod.ts";

/** Distances are capped here: a level that strays further is already plainly wrong. */
const CAP_M = 0.05;
const FOV_Y_DEGREES = 50;
const VIEWPORT_HEIGHT_PX = 1080;

export function pixelSizeAtM(distanceM: number) {
  return (2 * distanceM * Math.tan((FOV_Y_DEGREES * Math.PI) / 360)) / VIEWPORT_HEIGHT_PX;
}

const round = (value: number, digits = 6) => Number(value.toFixed(digits));

function duration(animation: Animation) {
  return Math.max(0, ...animation.listSamplers().map((sampler) => sampler.getInput()!.getMax([])[0]!));
}

/** Every skinned primitive of `document` skinned into `clip` at `timeSeconds` (the rest pose for `null`), merged. */
function posedSurface(document: Document, clip: string | null, timeSeconds: number) {
  let pose = new Map();
  if (clip !== null) {
    const animation = document.getRoot().listAnimations().find((candidate) => candidate.getName() === clip);
    if (!animation) return null;
    pose = sampleClip(animation, timeSeconds);
  }
  const world = worldMatrices(document, pose);
  const positions: number[] = [];
  const indices: number[] = [];
  for (const node of document.getRoot().listNodes()) {
    if (!node.getMesh() || !node.getSkin()) continue;
    for (const primitive of node.getMesh()!.listPrimitives()) {
      const offset = positions.length / 3;
      for (const value of skinnedPositions(node, primitive, world)) positions.push(value);
      const corners = primitive.getIndices()?.getArray() ?? Uint32Array.from({ length: primitive.getAttribute("POSITION")!.getCount() }, (_, i) => i);
      for (const corner of corners) indices.push(corner + offset);
    }
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}

/** Whether `levels` can be measured: more than LOD0, a skin and at least one clip on LOD0. */
export function measurablePoseDeformation(levels: Document[]) {
  const root = levels[0]?.getRoot();
  return levels.length > 1 && !!root && root.listSkins().length > 0 && root.listAnimations().length > 0;
}

/**
 * The evidence file's content and its one-line summary. `switchDistancesM[i]` is where level i + 1 takes over.
 */
export function poseDeformation(levels: Document[], switchDistancesM: readonly number[]) {
  const clips = levels[0]!.getRoot().listAnimations().map((animation) => [animation.getName(), duration(animation)] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const poses = [{ clip: null as string | null, timeSeconds: 0 }, ...clips.map(([clip, seconds]) => ({ clip, timeSeconds: round(seconds / 2, 5) }))];
  const sources = poses.map((pose) => posedSurface(levels[0]!, pose.clip, pose.timeSeconds)!);
  let worst = { px: 0, level: 0, clip: null as string | null };
  const missing: string[] = [];
  const measured = levels.slice(1).map((document, l) => {
    const switchDistanceM = switchDistancesM[l] ?? switchDistancesM.at(-1)!;
    const pixel = pixelSizeAtM(switchDistanceM);
    return {
      level: l + 1,
      switchDistanceM,
      pixelAtSwitchM: round(pixel),
      poses: poses.map((pose, p) => {
        const level = posedSurface(document, pose.clip, pose.timeSeconds);
        if (!level) {
          missing.push(`lod${l + 1} ${pose.clip}`);
          return { clip: pose.clip, timeSeconds: pose.timeSeconds, missing: true };
        }
        const source = sources[p]!;
        const ids = Uint32Array.from({ length: source.positions.length / 3 }, (_, i) => i);
        const distances = surfaceDistances(source.positions, ids, level.positions, level.indices, CAP_M);
        let max = 0, sum = 0;
        for (const distance of distances) {
          max = Math.max(max, distance);
          sum += distance;
        }
        const px = max / pixel;
        if (px > worst.px) worst = { px, level: l + 1, clip: pose.clip };
        return { clip: pose.clip, timeSeconds: pose.timeSeconds, maxM: round(max), maxPx: round(px, 2), meanM: round(sum / distances.length) };
      }),
    };
  });
  const content = {
    key: "pose-deformation",
    method: "every LOD0 vertex skinned into the pose, to the nearest triangle of the level skinned into the same pose; capped",
    capM: CAP_M,
    camera: { fovYDegrees: FOV_Y_DEGREES, viewportHeightPx: VIEWPORT_HEIGHT_PX },
    poses: poses.length,
    levels: measured,
    ...(missing.length ? { missing } : {}),
  };
  const where = worst.px > 0 ? ` (worst: lod${worst.level} in ${worst.clip ?? "the rest pose"})` : "";
  const summary = missing.length
    ? `${missing.length} level pose(s) lack LOD0's clip: ${missing.slice(0, 4).join(", ")}`
    : `Over ${poses.length} poses (rest and each clip at its middle), each of ${levels.length - 1} level(s) stays within ${round(worst.px, 2)} px of LOD0 at its switch distance on the ${FOV_Y_DEGREES}° camera${where}`;
  return { content, summary, captured: missing.length === 0 };
}
