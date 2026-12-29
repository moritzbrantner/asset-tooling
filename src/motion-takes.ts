// The recordings the everyday clips are made from (docs/humanoid-animations.md#recorded-motion): which takes they name, and the
// pinned files behind them (assets/descriptors/motion-takes.json). Fetching is a step of its own (scripts/fetch-motion-takes.ts).
import type { EverydayClip, Motion } from "./motion-composer.js";

export const MOTION_TAKES = "assets/descriptors/motion-takes.json";
export type TakePins = {
  repository: string; commit: string; licence: string; evidence: string; acknowledgement: string;
  files: Record<string, { sha256: string; byteLength: number }>;
};
export const motionsOf = (clip: EverydayClip): Motion[] => [clip.base, ...(clip.layers ?? []).map(({ of }) => of)];
export const takesOf = (clips: Readonly<Record<string, EverydayClip>>): string[] =>
  [...new Set(Object.values(clips).flatMap(motionsOf).flatMap((motion) => ("take" in motion ? [motion.take] : [])))].sort();
export const takeUrl = ({ repository, commit }: TakePins, take: string) =>
  `https://raw.githubusercontent.com/${repository}/${commit}/data/${take.split("_")[0]!.padStart(3, "0")}/${take}.bvh`;
