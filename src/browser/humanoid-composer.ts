// Composes a generic humanoid body from its `humanoid-appearance-v1` and `humanoid-sockets-v2` attachments and
// dresses it in the humanoid garment library, in plain three.js (#127 humanoid editing journey,
// docs/animation-viewer.md#editing-the-processed-character). The body variant supplies the skinned figure, garments
// bind to its joints by name and hide the regions they cover, and hair is parented under its socket.
// Presentation only: it reads the releases' declarations and never invents a fit.
import { Group, PropertyBinding, Quaternion, RepeatWrapping, Skeleton, type AnimationClip, type Material, type Mesh, type MeshStandardMaterial, type Object3D, type SkinnedMesh, type Texture } from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { characterAsset, type CharacterInstance } from "./three-character.ts";

type Rgba = [number, number, number, number];
export type HumanoidAppearance = {
  schema: "humanoid-appearance-v1";
  character: string;
  skins: { id: string; label: string; variant: string }[];
  hair: { id: string; entry: string; socket: string; textures: { id: string; variant: string }[]; tintMaterials: string[]; requires?: Record<string, boolean> }[];
  tints: { id: string; baseColorFactor: Rgba; texture: string }[];
  eyebrows?: { nodes: string[]; tintMaterials: string[]; followsHairTint: boolean };
  /** #348: face, eyes, nose and mouth options as morph weights on `nodes`, for the character variants in `variants`. */
  face?: {
    nodes: string[]; variants: string[];
    features: { id: string; label: string; default: string; options: { id: string; label: string; morphs: Record<string, number> }[] }[];
  };
};
export type HumanoidSockets = { sockets: { id: string; joint: string; translation: number[]; rotation: number[] }[] };

type ZoneLook = { texture: string; colour: string };
/** An outfit as a game would name it: garment meshes with a texture and a palette colour per material zone. */
export type HumanoidOutfit = { id: string; label: string; meshes: string[]; zones: Record<string, ZoneLook>; perMesh?: Record<string, Record<string, ZoneLook>> };
/** The garment library's descriptor (docs/humanoid-clothing.md), as far as dressing a figure needs it. */
export type GarmentLibrary = {
  schema: string;
  palette: { id: string; label: string; rgb: [number, number, number] }[];
  textures: { id: string; family: string; metresPerTile: number }[];
  zones: { id: string; family: string }[];
  families: { id: string; entry: string; variant: string }[];
  meshes: { id: string; entry: string; slot: string; forcesOff?: string[]; variants: { variant: string; figure: string; hides: string[] }[] }[];
};
export type Wardrobe = { library: GarmentLibrary; outfits: HumanoidOutfit[] };

/** One editable look. `hairColor` is a tint id or, untinted, a hair texture id; `face` maps each face feature to its option.
 *  `outfit` null is the bare body; `cloth` is a palette colour for the outfit's cloth, or null for its own. */
export type HumanoidSelection = {
  skin: string; outfit: string | null; headwear: boolean; hair: string | null; hairColor: string; cloth: string | null; face: Record<string, string>;
};

/** Loads one bundle entry (key + variant) as parsed glTF; the caller caches and declares the files. */
export type EntryLoader = (key: string, variant: string) => Promise<GLTF>;

const HEADWEAR_SLOT = "helm";

export function defaultSelection(appearance: HumanoidAppearance, wardrobe?: Wardrobe): HumanoidSelection {
  return {
    skin: appearance.skins[0]!.id,
    outfit: wardrobe?.outfits[0]?.id ?? null,
    headwear: true,
    hair: null,
    hairColor: appearance.tints[0]?.id ?? "",
    cloth: null,
    face: Object.fromEntries((appearance.face?.features ?? []).map((feature) => [feature.id, feature.default])),
  };
}

/** The morph weights of the selected face options, or why they cannot be applied to `variant`. */
export function faceMorphs(appearance: HumanoidAppearance, selection: HumanoidSelection, variant: string): { morphs: Record<string, number> } | { problem: string } {
  const morphs: Record<string, number> = {};
  const features = appearance.face?.features ?? [];
  for (const [id, choice] of Object.entries(selection.face)) {
    const feature = features.find((candidate) => candidate.id === id);
    const option = feature?.options.find((candidate) => candidate.id === choice);
    if (!feature || !option) return { problem: `unknown face option ${id}=${choice}` };
    Object.assign(morphs, option.morphs);
  }
  if (Object.keys(morphs).length && !appearance.face!.variants.includes(variant)) {
    return { problem: `face options need a character variant with the face morph targets; ${variant} has none` };
  }
  return { morphs };
}

/** Hair colour choices: every tint, then each hair texture that no tint is drawn over. */
export function hairColors(appearance: HumanoidAppearance): { id: string; label: string }[] {
  const tinted = new Set(appearance.tints.map((tint) => tint.texture));
  const textures = [...new Set(appearance.hair.flatMap((hair) => hair.textures.map((texture) => texture.id)))].filter((id) => !tinted.has(id));
  return [
    ...appearance.tints.map((tint) => ({ id: tint.id, label: `${tint.id.replace(/^tint\./, "")} tint` })),
    ...textures.map((id) => ({ id, label: `${id} texture, untinted` })),
  ];
}

/** The body variant of a skin. */
export function variantFor(appearance: HumanoidAppearance, selection: HumanoidSelection): string {
  const skin = appearance.skins.find((candidate) => candidate.id === selection.skin);
  if (!skin) throw new Error(`unknown skin ${selection.skin}`);
  return skin.variant;
}

type Worn = { mesh: GarmentLibrary["meshes"][number]; fit: GarmentLibrary["meshes"][number]["variants"][number]; look: (zone: string) => ZoneLook };

/** What the selection wears on `figure`, and whether its outfit has headwear at all. */
export function wornGarments(figure: string, selection: HumanoidSelection, wardrobe?: Wardrobe): { worn: Worn[]; hasHeadwear: boolean } {
  if (selection.outfit === null) return { worn: [], hasHeadwear: false };
  const outfit = wardrobe?.outfits.find((candidate) => candidate.id === selection.outfit);
  if (!wardrobe || !outfit) throw new Error(`unknown outfit ${selection.outfit}`);
  const all = outfit.meshes.map((id): Worn => {
    const mesh = wardrobe.library.meshes.find((candidate) => candidate.id === id);
    if (!mesh) throw new Error(`the garment library has no mesh ${id}`);
    const fit = mesh.variants.find((candidate) => candidate.figure === figure);
    if (!fit) throw new Error(`${id} does not fit ${figure}`);
    return {
      mesh, fit,
      look(zone) {
        const look = outfit.perMesh?.[id]?.[zone] ?? outfit.zones[zone];
        if (!look) throw new Error(`${outfit.id} names no texture and colour for the ${zone} of ${id}`);
        return zone === "cloth" && selection.cloth ? { ...look, colour: selection.cloth } : look;
      },
    };
  });
  return { worn: all.filter(({ mesh }) => selection.headwear || mesh.slot !== HEADWEAR_SLOT), hasHeadwear: all.some(({ mesh }) => mesh.slot === HEADWEAR_SLOT) };
}

/** Why a selection cannot be composed, or null: headwear that forces the hair off does not go with a hairstyle. */
export function incompatibility(appearance: HumanoidAppearance, selection: HumanoidSelection, worn: Worn[]): string | null {
  if (!selection.hair) return null;
  if (!appearance.hair.some((candidate) => candidate.id === selection.hair)) return `unknown hairstyle ${selection.hair}`;
  const cover = worn.find(({ mesh }) => mesh.forcesOff?.includes("hair"));
  return cover ? `${selection.hair} does not fit under ${cover.mesh.id}; turn the headwear off first` : null;
}

export type ComposedCharacter = CharacterInstance & { variant: string; triangles: number; hasHeadwear: boolean };

const sanitized = (name: string) => PropertyBinding.sanitizeNodeName(name);
const byName = (root: Object3D, name: string) => root.getObjectByName(sanitized(name));

function meshes(root: Object3D): Mesh[] {
  const found: Mesh[] = [];
  root.traverse((node) => { if ((node as Mesh).isMesh) found.push(node as Mesh); });
  return found;
}

/** Gives every mesh of `root` whose material is named in `names` its own copy of that material, and returns the copies. */
function ownMaterials(root: Object3D, names: string[], owned: { dispose(): void }[]): MeshStandardMaterial[] {
  const copies: MeshStandardMaterial[] = [];
  for (const mesh of meshes(root)) {
    const material = mesh.material as Material;
    if (Array.isArray(material) || !names.includes(material.name)) continue;
    const copy = material.clone() as MeshStandardMaterial;
    owned.push(copy);
    copies.push(copy);
    mesh.material = copy;
  }
  return copies;
}

/** Dresses `root` in `worn`: every garment mesh is bound to the body's own joints, so the body's clips drive it. */
async function dress(root: Object3D, worn: Worn[], library: GarmentLibrary, load: EntryLoader, owned: { dispose(): void }[]): Promise<void> {
  const materials = new Map<string, MeshStandardMaterial>();
  const zoneMaterial = async (zone: string, look: ZoneLook, vertexColors: boolean) => {
    const id = [zone, look.texture, look.colour, vertexColors].join("/");
    const known = materials.get(id);
    if (known) return known;
    const family = library.families.find((candidate) => candidate.id === library.zones.find((item) => item.id === zone)?.family);
    const texture = library.textures.find((candidate) => candidate.id === look.texture && candidate.family === family?.id);
    const colour = library.palette.find((candidate) => candidate.id === look.colour);
    if (!family || !texture || !colour) throw new Error(`the garment library has no ${look.colour} ${look.texture} for the zone ${zone}`);
    const layer = meshes((await load(family.entry, family.variant)).scene).map((mesh) => mesh.material as MeshStandardMaterial).find((material) => material.name === texture.id);
    if (!layer) throw new Error(`${family.entry} has no layer ${texture.id}`);
    const material = layer.clone();
    material.name = `garment.${zone}`;
    material.color.setRGB(...colour.rgb);
    material.vertexColors = vertexColors;
    // Garment UVs are in metres; the texture repeats every `metresPerTile`.
    const tiled = (source: Texture | null) => {
      if (!source) return null;
      const copy = source.clone();
      copy.wrapS = copy.wrapT = RepeatWrapping;
      copy.repeat.setScalar(1 / texture.metresPerTile);
      owned.push(copy);
      return copy;
    };
    material.map = tiled(layer.map);
    material.normalMap = tiled(layer.normalMap);
    owned.push(material);
    materials.set(id, material);
    return material;
  };
  for (const { mesh, fit, look } of worn) {
    const garment = await load(mesh.entry, fit.variant);
    garment.scene.updateMatrixWorld(true);
    for (const source of meshes(garment.scene) as SkinnedMesh[]) {
      const bones = source.skeleton.bones.map((bone) => {
        const joint = root.getObjectByName(bone.name);
        if (!joint) throw new Error(`the body has no joint ${bone.name} for ${mesh.id}`);
        return joint as SkinnedMesh["skeleton"]["bones"][number];
      });
      const zone = (source.material as Material).name;
      const piece = source.clone();
      piece.name = `garment.${mesh.id}.${source.name}`;
      piece.material = await zoneMaterial(zone, look(zone), source.geometry.hasAttribute("color"));
      const skeleton = new Skeleton(bones, source.skeleton.boneInverses);
      owned.push(skeleton);
      root.add(piece);
      piece.bind(skeleton, source.bindMatrix);
    }
    for (const region of fit.hides) {
      const node = byName(root, region);
      if (!node) throw new Error(`the body has no region ${region} for ${mesh.id} to hide`);
      node.visible = false;
    }
  }
}

/** Composes one posable character for `selection`. Fails, without side effects, on a missing entry, node or socket. */
export async function composeHumanoid({ appearance, sockets, wardrobe, selection, clips, load }: {
  appearance: HumanoidAppearance; sockets: HumanoidSockets; wardrobe?: Wardrobe; selection: HumanoidSelection; clips: AnimationClip[]; load: EntryLoader;
}): Promise<ComposedCharacter> {
  const { worn, hasHeadwear } = wornGarments(appearance.character, selection, wardrobe);
  const problem = incompatibility(appearance, selection, worn);
  if (problem) throw new Error(problem);
  const variant = variantFor(appearance, selection);
  const face = faceMorphs(appearance, selection, variant);
  if ("problem" in face) throw new Error(face.problem);
  const body = await load(appearance.character, variant);
  const hair = selection.hair ? appearance.hair.find((candidate) => candidate.id === selection.hair) : undefined;
  if (selection.hair && !hair) throw new Error(`unknown hairstyle ${selection.hair}`);
  const tint = appearance.tints.find((candidate) => candidate.id === selection.hairColor);
  const textureId = tint ? tint.texture : selection.hairColor;
  // #380: the hand-modelled styles have one texture (hair-1); an untinted choice of another pack texture falls back to it.
  const hairTexture = hair?.textures.find((texture) => texture.id === textureId) ?? (tint ? undefined : hair?.textures[0]);
  if (hair && !hairTexture) throw new Error(`${hair.id} has no ${textureId} texture`);
  const hairGltf = hair && hairTexture ? await load(hair.entry, hairTexture.variant) : undefined;

  const instance = characterAsset(body, clips).createInstance();
  const { root } = instance;
  const owned: { dispose(): void }[] = [];
  if (appearance.face && appearance.face.variants.includes(variant)) {
    for (const name of appearance.face.nodes) {
      const node = byName(root, name);
      if (!node) throw new Error(`${variant} has no face node ${name}`);
      for (const mesh of meshes(node)) {
        const dictionary = mesh.morphTargetDictionary, influences = mesh.morphTargetInfluences;
        if (!dictionary || !influences) throw new Error(`${variant} face node ${name} has no morph targets`);
        influences.fill(0);
        for (const [target, weight] of Object.entries(face.morphs)) {
          const index = dictionary[target];
          if (index === undefined) throw new Error(`${variant} face node ${name} lacks the morph target ${target}`);
          influences[index] = weight;
        }
      }
    }
  }
  if (wardrobe) await dress(root, worn, wardrobe.library, load, owned);

  const socketGroup = (id: string) => {
    const socket = sockets.sockets.find((candidate) => candidate.id === id);
    if (!socket) throw new Error(`socket ${id} is not declared in humanoid-sockets`);
    const joint = byName(root, socket.joint);
    if (!joint) throw new Error(`socket ${id} names joint ${socket.joint}, which ${variant} lacks`);
    const group = new Group();
    group.name = `socket:${id}`;
    group.position.fromArray(socket.translation);
    group.quaternion.copy(new Quaternion().fromArray(socket.rotation));
    joint.add(group);
    return group;
  };

  if (hair && hairGltf) {
    // A hair kit piece is skinned to its own Head joint (#517), so it is cloned with its skeleton.
    const attached = cloneSkinned(hairGltf.scene);
    socketGroup(hair.socket).add(attached);
    if (tint) {
      for (const material of ownMaterials(attached, hair.tintMaterials, owned)) material.color.setRGB(tint.baseColorFactor[0], tint.baseColorFactor[1], tint.baseColorFactor[2]);
      const brows = appearance.eyebrows;
      if (brows?.followsHairTint) {
        for (const name of brows.nodes) {
          const node = byName(root, name);
          if (!node) continue;
          for (const material of ownMaterials(node, brows.tintMaterials, owned)) material.color.setRGB(tint.baseColorFactor[0], tint.baseColorFactor[1], tint.baseColorFactor[2]);
        }
      }
    }
  }

  let triangles = 0;
  root.traverse((node) => {
    const mesh = node as Mesh;
    if (!mesh.isMesh || !node.visible) return;
    let ancestor: Object3D | null = node;
    while (ancestor) { if (!ancestor.visible) return; ancestor = ancestor.parent; }
    const geometry = mesh.geometry;
    triangles += (geometry.index ? geometry.index.count : geometry.getAttribute("position").count) / 3;
  });
  return {
    root, variant, hasHeadwear, triangles,
    seek: instance.seek,
    dispose() { instance.dispose(); for (const item of owned) item.dispose(); },
  };
}
