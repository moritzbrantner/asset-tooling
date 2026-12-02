// Style references Material Studio shows beside a comparison (#879): the existing project-rendered game-camera captures
// that docs/style-references/README.md lists, plus the settlement-crate pilot's own review renders (#868). Pure data,
// shared by the page writer (which copies the files next to the page) and the page. The files stay where they are in
// `review/`; nothing here is a second image store, and a reference is never approval of the material beside it.
import type { MaterialFamily } from "./procedural-materials.ts";

export interface MaterialStyleReference {
  id: string;
  label: string;
  /** Repository-relative path of a committed (non-LFS) JPEG under `review/`. */
  file: string;
  /** Families it is the closest anchor for; listed first for them. */
  families: readonly MaterialFamily[];
  /** What to compare against it, from docs/style-references/README.md. */
  use: string;
  issue: string;
}

const issue = (n: number) => `https://github.com/moritzbrantner/asset-tooling/issues/${n}`;

export const MATERIAL_STYLE_REFERENCES: readonly MaterialStyleReference[] = [
  { id: "procedural-crates-game", label: "Settlement crates pilot, game camera (kit left, procedural right)", file: "review/procedural-crates/game.jpg", families: ["wood"], use: "plank seams and wood contrast on the released crates at the Greyhaven game camera (Cycles, not the game)", issue: issue(868) },
  { id: "procedural-crates-close", label: "Settlement crates pilot, close (kit left, procedural right)", file: "review/procedural-crates/close.jpg", families: ["wood"], use: "board faces and grain close up", issue: issue(868) },
  { id: "fortress-wallwalk", label: "Fortress wall walk, game camera", file: "review/fortress-kit/game-wallwalk.jpg", families: ["wood", "stone"], use: "stone and timber walkways, masonry scale and material cohesion", issue: issue(445) },
  { id: "fortress-gate", label: "Fortress gate, game camera", file: "review/fortress-kit/game-gate.jpg", families: ["stone", "roof"], use: "masonry scale, dark mortar, worn stone and arches", issue: issue(445) },
  { id: "greyhaven-rock-game", label: "Greyhaven rocks, game camera (old and revised)", file: "review/greyhaven-nature/rock-451-game.jpg", families: ["stone", "ground"], use: "edge wear, moss placement and readability beside Greyhaven's trees", issue: issue(451) },
  { id: "greyhaven-rock-close", label: "Greyhaven rocks, close", file: "review/greyhaven-nature/rock-451-close.jpg", families: ["stone"], use: "rock surface detail close up", issue: issue(451) },
  { id: "greyhaven-conifer-game", label: "Greyhaven conifer, game camera", file: "review/greyhaven-nature/conifer-454-game.jpg", families: ["ground"], use: "ground and vegetation contrast at game scale", issue: issue(454) },
];

/** The file name a reference is served under, next to the page (`style/<name>`). */
export const styleReferenceFile = (reference: MaterialStyleReference) => `${reference.id}.jpg`;
