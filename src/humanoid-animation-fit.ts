// The animation kit's clips on a figure of your own (docs/humanoid-animations.md#other-bodies), as a step a kit's build calls:
// a skinned humanoid with other joint names or proportions, or a rigid figure of turning limbs. The clips come from the
// kit's bundle (its unpacked tar), the result is the figure's document with the clips as its animations.
import path from "node:path";
import { readFile } from "node:fs/promises";
import { NodeIO, type Document } from "@gltf-transform/core";
import type { AnimationCatalogue, CatalogueClip } from "./animation-catalogue.js";
import { RIGID_JOINTS, fitRigidFigure, retargetClip, type RigidJoint } from "./humanoid-retarget.js";
import { addFittedClips } from "./rigid-figure.js";
import { denseClip, rigOf, writeClip, type Rig } from "./skeletal-clip.js";

/** The node names of the siege and wasteland kits' people (docs/siege-garrison.md), who face +X and have no hands or feet of their own. */
export const LIMB_NAMES: Readonly<Partial<Record<RigidJoint, string>>> = {
  pelvis: "hips", chest: "chest", head: "head", upperarm_l: "arm.l", lowerarm_l: "hand.l", upperarm_r: "arm.r", lowerarm_r: "hand.r",
  thigh_l: "thigh.l", calf_l: "shin.l", thigh_r: "thigh.r", calf_r: "shin.r",
};

/** The kit in `directory`: an unpacked `humanoid-animations.kit.tar`. */
export async function openAnimationKit(directory: string) {
  const manifest = JSON.parse(await readFile(path.join(directory, "manifest.json"), "utf8")) as { assets: { key: string; variant: string; path: string; attachments?: { name: string; path: string }[] }[] };
  const attachment = manifest.assets.flatMap((asset) => asset.attachments ?? []).find(({ name }) => name === "animation-catalogue");
  if (!attachment) throw new Error(`${directory} is no animation kit: it has no animation-catalogue`);
  const catalogue = JSON.parse(await readFile(path.join(directory, attachment.path), "utf8")) as AnimationCatalogue, io = new NodeIO(), read = new Map<string, Promise<Document>>();
  const entry = (id: string) => {
    if (!read.has(id)) {
      const asset = manifest.assets.find(({ key, variant }) => `${key}/${variant}` === id);
      if (!asset) throw new Error(`the kit has no entry ${id}`);
      read.set(id, io.read(path.join(directory, asset.path)));
    }
    return read.get(id)!;
  };
  return {
    catalogue,
    /** A clip's catalogue entry and its glTF, on the `male`, `female` or `rigid` figure. */
    async clip(name: string, figure: string): Promise<{ entry: CatalogueClip; document: Document }> {
      const found = catalogue.clips.find((clip) => clip.name === name);
      if (!found) throw new Error(`the kit has no clip ${name}`);
      const id = catalogue.families.find(({ family }) => family === found.family)!.entries[figure];
      if (!id) throw new Error(`${name} has no ${figure} version`);
      return { entry: found, document: await entry(id) };
    },
  };
}

export type FitOptions = {
  /** The kit's clips to take, by the names they get on the figure: `{ walk: "Walk_Loop" }`. */
  clips: Readonly<Record<string, string>>;
  /** The figure's own names: per shared joint (skinned) or per part (rigid; `LIMB_NAMES` is the siege kit's). */
  names?: Readonly<Record<string, string>>;
  /** Degrees a rigid figure's front is turned from +Z about +Y: 90 for one that faces +X. */
  facing?: number;
};
/** Speed and length of each fitted clip: play it at `speed / metresPerSecond` to go `speed`. */
export type FitReport = Record<string, { clip: string; seconds: number; loop: boolean; metresPerSecond: number; metresPerLoop: number }>;

/** Put clips of `kit` on `figure`, in place, and say how fast each goes on it. */
export async function fitClips(kit: Awaited<ReturnType<typeof openAnimationKit>>, figure: Document, { clips, names = {}, facing = 0 }: FitOptions): Promise<FitReport> {
  const report: FitReport = {}, skinned = figure.getRoot().listSkins().length > 0;
  let rig: Rig | undefined;
  for (const [as, name] of Object.entries(clips)) {
    const { entry, document } = await kit.clip(name, skinned ? "male" : "rigid");
    const animation = document.getRoot().listAnimations().find((candidate) => candidate.getName() === name)!, travel = entry.travel;
    const velocity: [number, number] = travel ? [travel.direction[0] * travel.metresPerSecond, travel.direction[1] * travel.metresPerSecond] : [0, 0];
    const feet = entry.layer === "full" && entry.contacts !== undefined;
    let speed = 0;
    if (skinned) {
      rig ??= rigOf(figure, names.root ?? "root");
      const from = rigOf(document), dense = denseClip(from, animation);
      const fitted = retargetClip(from, rig, dense, { loop: entry.loop, velocity, joints: names, keepHeight: entry.anchors?.seatHeightMeters !== undefined, feet });
      writeClip(figure, rig, { ...fitted.clip, name: as }, { tolerance: 1e-4 });
      speed = Math.hypot(...fitted.velocity);
    } else {
      const from = rigOf(document, "pelvis"), world = new Map(figure.getRoot().listNodes().map((node) => [node.getName(), node.getWorldTranslation()]));
      const back = -facing * Math.PI / 180, joints: Partial<Record<RigidJoint, [number, number, number]>> = {}, known: Partial<Record<RigidJoint, string>> = {};
      for (const joint of RIGID_JOINTS) {
        const node = names[joint] ?? (Object.keys(names).length ? undefined : joint), at = node === undefined ? undefined : world.get(node);
        if (!node || !at) continue;
        known[joint] = node;
        joints[joint] = [at[0] * Math.cos(back) + at[2] * Math.sin(back), at[1], -at[0] * Math.sin(back) + at[2] * Math.cos(back)];
      }
      const fitted = fitRigidFigure(from, denseClip(from, animation), { joints, names: known, facing }, { loop: entry.loop, velocity, grounded: feet });
      addFittedClips(figure, [{ ...fitted, name: as }]);
      speed = fitted.speed;
    }
    report[as] = { clip: name, seconds: entry.seconds, loop: entry.loop, metresPerSecond: Math.round(speed * 1e4) / 1e4, metresPerLoop: Math.round(speed * entry.seconds * 1e4) / 1e4 };
  }
  return report;
}
