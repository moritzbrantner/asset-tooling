// The current, hand-made or scanned textures each procedural material family is compared with (#860,
// docs/procedural-materials.md#current-textures). Pure data, shared by the reference extraction script, the playground
// and the contact sheets. Each names the released kit, as a consumer's fetched bundle lays it out (mmorpg's `web/public`:
// `characters/<kit>` and `scenery/<kit>`), and the material whose base colour and normal are the reference.
import type { MaterialFamily } from "./procedural-materials.ts";

export interface MaterialReference {
  id: string;
  family: MaterialFamily;
  label: string;
  /** The kit directory relative to a bundle root. */
  kit: string;
  material: string;
  /** One repeat covers this many metres where the kit says so (garments: their descriptor; terrain: `tileMetres`). */
  metresPerTile: number;
  /** The base colour is the garment library's neutral shading, tinted by a palette colour in the game. */
  neutral: boolean;
}

const garment = (family: MaterialFamily, material: string, label: string, metresPerTile: number): MaterialReference =>
  ({ id: `humanoid-clothing.${material}`, family, label, kit: "characters/humanoid.clothing", material, metresPerTile, neutral: true });
const scenery = (family: MaterialFamily, kit: string, material: string, label: string, metresPerTile: number): MaterialReference =>
  ({ id: `${kit}.${material}`, family, label, kit: `scenery/${kit}`, material, metresPerTile, neutral: false });

export const MATERIAL_REFERENCES: readonly MaterialReference[] = [
  garment("cloth", "wool", "Garment library: twill wool", .7),
  garment("cloth", "wool.poor", "Garment library: poor wool", .7),
  garment("cloth", "wool.fine", "Garment library: fine wool", .7),
  garment("cloth", "linen", "Garment library: linen", .5),
  garment("cloth", "linen.poor", "Garment library: poor linen", .5),
  garment("cloth", "linen.fine", "Garment library: fine linen", .5),
  garment("leather", "leather", "Garment library: leather", .5),
  garment("leather", "leather.dark", "Garment library: dark leather", .5),
  garment("leather", "horn", "Garment library: horn", .2),
  garment("metal", "brass", "Garment library: brass", .1),
  garment("metal", "iron", "Garment library: hammered iron", .15),
  garment("metal", "steel", "Garment library: plate steel", .3),
  scenery("wood", "settlement.props", "outpost-wood", "Settlement props: wood", 2),
  scenery("wood", "settlement.props", "outpost-timber", "Settlement props: timber", 2),
  scenery("wood", "greyhaven.nature", "Bark_NormalTree", "Greyhaven nature: broadleaf bark", 2),
  scenery("stone", "greyhaven.terrain", "rock", "Terrain: rock (Poly Haven scan)", 2.7),
  scenery("stone", "crag.kit", "crag-rock", "Crag kit: rock", 2),
  scenery("stone", "settlement.props", "outpost-stone", "Settlement props: stone", 2),
  scenery("stone", "greyhaven.nature", "rock_stratified_rock", "Greyhaven nature: stratified rock", 2),
  scenery("ground", "greyhaven.terrain", "grass", "Terrain: grass (Poly Haven scan)", 2),
  scenery("ground", "greyhaven.terrain", "forest", "Terrain: forest floor (Poly Haven scan)", 3),
  scenery("ground", "greyhaven.terrain", "path", "Terrain: path (Poly Haven scan)", 2),
  scenery("ground", "greyhaven.terrain", "gravel", "Terrain: gravel (Poly Haven scan)", 2),
  scenery("ground", "greyhaven.terrain", "mud", "Terrain: mud (Poly Haven scan)", 1.3),
  scenery("ground", "greyhaven.terrain", "sand", "Terrain: sand (Poly Haven scan)", 1.5),
];

/** The extracted reference images, as the extraction script writes them under its output directory. */
export const referenceFiles = (reference: MaterialReference) => ({ baseColor: `${reference.id}.baseColor.png`, normal: `${reference.id}.normal.png` });
