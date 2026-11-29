// Fitting and cutting the humanoid clothing library's pieces (#846, scripts/build-humanoid-clothing.ts). Per figure,
// the catalogued Quaternius outfits and every armour-recipe garment and plate (adapters/blender/armor.py) are composed
// over the generic body's head and regions on the one humanoid rig, get the body's age, build and physique keys in one
// Blender run, and are cut into one skinned scene per piece. Rigid plates are skinned fully to the joint they ride, so
// every piece is worn alike.
import { Document, Logger, NodeIO, type Material, type Node } from "@gltf-transform/core";
import { copyToDocument, prune } from "@gltf-transform/functions";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import type { ArmorOutfitKit } from "../src/armor-recipes.js";
import { BODY_REGIONS, bodyRegionNode, type BodyRegion } from "../src/humanoid-body-regions.js";
import { applyVarietyKeys, authorVarietyKeys } from "../src/male-variety.js";
import type { AssetOperationResult, AssetRef } from "../src/operations.js";
import { RANGER_FIGURES, RANGER_HEAD_RECIPE, RANGER_PEASANT_OUTFITS, type RangerFigure } from "../src/ranger-figure.js";
import { cachedCompose, cachedSubset } from "./cached-operations.ts";
import { clothingChannel, type ClothingChannel } from "./humanoid-clothing-library.ts";
import { bodyRegionsAsset, buildArmor, rangerSourceImporter } from "./ranger-sources.ts";

type Json = Record<string, any>;
export const CLOTHING_POLICY = { allowedValidatorWarnings: ["NODE_SKINNED_MESH_NON_ROOT", "MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"] };
/** The generic bodies the pieces are fitted to, per figure (docs/humanoid-bodies.md). */
export const CLOTHING_FIGURES = { male: "humanoid.body.male", female: "humanoid.body.female" } as const satisfies Record<RangerFigure, string>;
export const CLOTHING_JOINT_COUNT = 65;
/** An outfit's skin material (its own bare hands and forearms), which the pieces leave to the body. */
const OUTFIT_SKIN = /^MI_Regular_(Male|Female)/;
type Rgb = [number, number, number];

export function single(result: AssetOperationResult, port = "output"): AssetRef {
  const output = result.outputs[port];
  if (!output || Array.isArray(output)) throw new Error(`operation output '${port}' is missing`);
  return output;
}
const read = async (root: string, asset: AssetRef) => {
  const document = await new NodeIO().setAllowNetwork(false).readBinary(new Uint8Array(await resolveAssetObject(root, asset)));
  document.setLogger(new Logger(Logger.Verbosity.ERROR));
  return document;
};
const store = async (root: string, document: Document, from: AssetRef, metadata: Json) =>
  (await storeAssetObject(root, { bytes: await new NodeIO().writeBinary(document), kind: from.kind, mediaType: from.mediaType, metadata })).asset;

/**
 * The figure's sources: the Ranger and Peasant outfits, the generic body's head part and regions, and the fit target
 * the armour recipe dresses (the Peasant outfit with the head). Both outfits' skeletons rest exactly like the generic
 * body's (the Ranger's), so the regions bind to that rest.
 */
export async function clothingSources(root: string, figure: RangerFigure) {
  const shape = RANGER_FIGURES[figure];
  const sources = await rangerSourceImporter(root, figure);
  const ranger = await sources.importGltf(shape.outfit);
  const peasant = await sources.importGltf(RANGER_PEASANT_OUTFITS[figure]);
  const body = await sources.importGltf(shape.body);
  const head = single(await cachedSubset(root, { inputs: { source: body }, parameters: { ...RANGER_HEAD_RECIPE, keepMeshes: [...shape.headMeshes] } }));
  const regions = await bodyRegionsAsset(root, body, shape.headMeshes, ranger);
  const fitTarget = single(await cachedCompose(root, { inputs: { skeleton: peasant, parts: [head] }, parameters: { policy: CLOTHING_POLICY } }));
  return { figure, sources, ranger, peasant, head, regions, fitTarget };
}
export type ClothingSources = Awaited<ReturnType<typeof clothingSources>>;

/** One armour kit's plates and cloth fitted to the figure's Peasant base (adapters/blender/armor.py). */
export async function fitArmourKit(root: string, fit: ClothingSources, kit: ArmorOutfitKit) {
  const plates = await buildArmor(root, kit, "plates", fit.fitTarget, `${fit.figure}/${kit}-plates`);
  const cloth = await buildArmor(root, kit, "cloth", fit.fitTarget, `${fit.figure}/${kit}-cloth`);
  return { kit, plates, cloth, pieces: [...plates.observations.pieces, ...cloth.observations.pieces] as Json[] };
}

/** `asset` with only the mesh nodes named in `keep` (by node or mesh name) and what they use. */
export async function onlyMeshes(root: string, asset: AssetRef, keep: readonly string[]) {
  const document = await read(root, asset);
  for (const node of document.getRoot().listNodes()) {
    if (node.getMesh() && !keep.includes(node.getName()) && !keep.includes(node.getMesh()!.getName())) node.dispose();
  }
  await document.transform(prune({ keepLeaves: true }));
  return store(root, document, asset, { operation: "clothing-only-meshes-v1", source: asset.sha256, keep: [...keep] });
}

/** One static GLB of the named plate nodes of several plate GLBs, each at its identity transform as the recipe made it. */
export async function mergePlates(root: string, parts: readonly { asset: AssetRef; nodes: readonly string[] }[]) {
  const document = new Document();
  document.setLogger(new Logger(Logger.Verbosity.ERROR));
  const buffer = document.createBuffer();
  const scene = document.createScene();
  for (const { asset, nodes } of parts) {
    const source = await read(root, asset);
    for (const name of nodes) {
      const node = source.getRoot().listNodes().find((candidate) => candidate.getName() === name && candidate.getMesh());
      if (!node) throw new Error(`the plates have no node ${name}`);
      scene.addChild(copyToDocument(document, source, [node]).get(node) as Node);
    }
  }
  for (const accessor of document.getRoot().listAccessors()) accessor.setBuffer(buffer);
  for (const other of document.getRoot().listBuffers()) if (other !== buffer) other.dispose();
  await document.transform(prune({ keepLeaves: true }));
  return (await storeAssetObject(root, { bytes: await new NodeIO().writeBinary(document), kind: parts[0]!.asset.kind, mediaType: parts[0]!.asset.mediaType,
    metadata: { operation: "clothing-merge-plates-v1", parts: parts.map(({ asset, nodes }) => ({ source: asset.sha256, nodes: [...nodes] })) } })).asset;
}

/**
 * Everything the library cuts on one figure, keyed once: the outfits and garments (`parts`) over the generic body's head
 * and regions on the Peasant outfit's skeleton, and the `plates`, with the body's age, build and physique keys authored
 * in one Blender run (adapters/blender/male_variety.py). Every clothing layer samples the same anatomical field, so a
 * piece's keys do not depend on what else was composed with it.
 */
export async function keyedLibrary(root: string, fit: ClothingSources, { parts, plates }: { parts: readonly AssetRef[]; plates: AssetRef }) {
  const dressed = single(await cachedCompose(root, { inputs: { skeleton: fit.peasant, parts: [fit.head, fit.regions, ...parts] }, parameters: { policy: CLOTHING_POLICY } }));
  const label = `humanoid-clothing.${fit.figure}`;
  const authored = await authorVarietyKeys(root, label, { mode: "character", source: dressed, items: plates, figure: fit.figure });
  const keyed = (await applyVarietyKeys(root, dressed, authored.bytes, label)).glb;
  const keyedPlates = (await applyVarietyKeys(root, plates, authored.bytes, `${label}.plates`)).glb;
  return { keyed, plates: keyedPlates, observations: authored.observations as Json };
}

/** Column-major 4×4 product. */
function multiply(a: readonly number[], b: readonly number[]) {
  const out = new Array<number>(16).fill(0);
  for (let column = 0; column < 4; column += 1) for (let row = 0; row < 4; row += 1) {
    for (let k = 0; k < 4; k += 1) out[column * 4 + row]! += a[k * 4 + row]! * b[column * 4 + k]!;
  }
  return out;
}

/**
 * One piece: the mesh nodes `meshes` (by node or mesh name) of the keyed library with their skin and morph targets
 * (every other mesh node and the outfits' own skin primitives go), plus the rigid `plates` nodes, each skinned fully to
 * the joint it rides, which is what its `<joint>.armor` socket did: the joint's inverse bind matrix is the inverse of its
 * rest transform, so a plate stays where it was fitted and follows its joint. Every primitive gets a white `COLOR_0`
 * where it has none.
 */
export async function pieceDocument(root: string, { keyed, meshes, plates }: {
  keyed: AssetRef; meshes: readonly string[]; plates?: { asset: AssetRef; nodes: readonly { node: string; joint: string }[] };
}) {
  const document = await read(root, keyed);
  const documentRoot = document.getRoot();
  const wanted = (node: Node) => meshes.includes(node.getName()) || meshes.includes(node.getMesh()?.getName() ?? "");
  // The skin the piece's garments use, or, for a piece of plates only, a skin on the whole rig.
  const kept = documentRoot.listNodes().filter((node) => node.getMesh() && wanted(node));
  if (kept.length !== meshes.length) throw new Error(`expected the meshes ${meshes.join(", ")}, found ${kept.map((node) => node.getName()).join(", ")}`);
  const skin = kept.find((node) => node.getSkin())?.getSkin() ?? documentRoot.listSkins().find((candidate) => candidate.listJoints().length === CLOTHING_JOINT_COUNT);
  if (!skin) throw new Error("the keyed library has no skin on the whole rig");
  if (new Set(kept.map((node) => node.getSkin())).size > 1) throw new Error(`the meshes ${meshes.join(", ")} use different skins`);
  for (const node of documentRoot.listNodes()) if (node.getMesh() && !wanted(node)) node.dispose();
  for (const mesh of documentRoot.listMeshes()) for (const primitive of mesh.listPrimitives()) {
    if (OUTFIT_SKIN.test(primitive.getMaterial()?.getName() ?? "")) primitive.dispose();
  }
  if (plates?.nodes.length) {
    const source = await read(root, plates.asset);
    const joints = skin.listJoints();
    const ibm = skin.getInverseBindMatrices()!;
    const buffer = documentRoot.listBuffers()[0]!;
    const scene = documentRoot.getDefaultScene() ?? documentRoot.listScenes()[0]!;
    const byName = new Map(documentRoot.listMaterials().map((material) => [material.getName(), material]));
    for (const { node: name, joint } of plates.nodes) {
      const sourceNode = source.getRoot().listNodes().find((node) => node.getName() === name && node.getMesh());
      if (!sourceNode) throw new Error(`the plates have no node ${name}`);
      const index = joints.findIndex((candidate) => candidate.getName() === joint);
      if (index < 0) throw new Error(`${name}: the rig has no joint ${joint}`);
      // The plate's vertices are in the character's rest model space: they skin unchanged only if the joint's inverse
      // bind matrix undoes its rest transform.
      const product = multiply(joints[index]!.getWorldMatrix(), ibm.getElement(index, new Array(16)));
      if (product.some((value, k) => Math.abs(value - (k % 5 === 0 ? 1 : 0)) > 1e-4)) throw new Error(`${name}: ${joint}'s bind matrix is not its rest inverse`);
      const node = copyToDocument(document, source, [sourceNode]).get(sourceNode) as Node;
      if (![...node.getTranslation(), ...node.getRotation(), ...node.getScale()].every((value, k) => Math.abs(value - [0, 0, 0, 0, 0, 0, 1, 1, 1, 1][k]!) < 1e-6)) {
        throw new Error(`plate ${name} must sit at the origin, as its socket contract assumes`);
      }
      scene.addChild(node);
      node.setSkin(skin);
      for (const primitive of node.getMesh()!.listPrimitives()) {
        const count = primitive.getAttribute("POSITION")!.getCount();
        const jointIndices = new Uint16Array(count * 4), weights = new Float32Array(count * 4);
        for (let vertex = 0; vertex < count; vertex += 1) { jointIndices[vertex * 4] = index; weights[vertex * 4] = 1; }
        primitive.setAttribute("JOINTS_0", document.createAccessor().setType("VEC4").setArray(jointIndices).setBuffer(buffer));
        primitive.setAttribute("WEIGHTS_0", document.createAccessor().setType("VEC4").setArray(weights).setBuffer(buffer));
        // One material per name: the plates and the garments share the recipe's slot materials.
        const material = primitive.getMaterial();
        if (material) {
          const shared = byName.get(material.getName());
          if (shared) primitive.setMaterial(shared);
          else byName.set(material.getName(), material);
        }
      }
    }
    // A GLB has one buffer: the copied plates' data moves into the library's.
    for (const accessor of documentRoot.listAccessors()) accessor.setBuffer(buffer);
    for (const other of documentRoot.listBuffers()) if (other !== buffer) other.dispose();
  }
  await document.transform(prune({ keepLeaves: true }));
  // Like the Ranger figures: a white COLOR_0 (mmorpg's lit material reads it, docs/kit-standard.md#known-traps).
  for (const mesh of documentRoot.listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const position = primitive.getAttribute("POSITION")!;
    if (!primitive.getAttribute("COLOR_0")) primitive.setAttribute("COLOR_0", document.createAccessor().setType("VEC4")
      .setArray(new Uint8Array(position.getCount() * 4).fill(255)).setNormalized(true).setBuffer(position.getBuffer()));
  }
  const nodes = documentRoot.listNodes().filter((node) => node.getMesh()).map((node) => node.getName()).sort();
  return { document, nodes };
}

/** Each channel's colour on the given primitives' recipe materials: the brightest per component (linear RGB). */
export function channelColours(materials: readonly Material[]) {
  const colours = new Map<ClothingChannel, Rgb>();
  for (const material of materials) {
    const channel = clothingChannel(material.getName());
    const colour = material.getBaseColorFactor();
    const known = colours.get(channel) ?? [0, 0, 0];
    colours.set(channel, [0, 1, 2].map((c) => Math.max(known[c]!, colour[c]!)) as Rgb);
  }
  return colours;
}
const round4 = (value: number) => Math.round(value * 1e4) / 1e4 + 0;

/**
 * Folds a recipe piece's palette materials into one material per channel (src: CLOTHING_CHANNELS), named after the
 * channel, whose base colour factor is the channel's brightest colour on the piece; faces of a darker palette colour
 * keep it by scaling their `COLOR_0`. Returns the channels' default colours.
 */
export function foldChannels(document: Document) {
  const root = document.getRoot();
  const primitives = root.listMeshes().flatMap((mesh) => mesh.listPrimitives());
  const colours = channelColours([...new Set(primitives.map((primitive) => primitive.getMaterial()!))]);
  const folded = new Map<ClothingChannel, Material>();
  for (const primitive of primitives) {
    const original = primitive.getMaterial()!;
    const channel = clothingChannel(original.getName());
    const target = colours.get(channel)!;
    if (!folded.has(channel)) folded.set(channel, original.clone().setName(channel).setBaseColorFactor([...target.map(round4), 1] as [number, number, number, number]));
    const colour = original.getBaseColorFactor();
    const scale = [0, 1, 2].map((c) => (target[c]! > 0 ? colour[c]! / target[c]! : 1));
    if (scale.some((value) => Math.abs(value - 1) > 1e-6)) {
      const source = primitive.getAttribute("COLOR_0")!;
      const count = source.getCount(), element: number[] = [], out = new Float32Array(count * 4);
      for (let index = 0; index < count; index += 1) {
        source.getElement(index, element);
        out.set([element[0]! * scale[0]!, element[1]! * scale[1]!, element[2]! * scale[2]!, element[3] ?? 1], index * 4);
      }
      primitive.setAttribute("COLOR_0", document.createAccessor().setType("VEC4").setArray(out).setBuffer(source.getBuffer()));
    }
    primitive.setMaterial(folded.get(channel)!);
  }
  for (const material of root.listMaterials()) if (![...folded.values()].includes(material)) material.dispose();
  return Object.fromEntries([...colours.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([channel, colour]) => [channel, colour.map(round4)]));
}

/** The regions in the bodies' own order, as their node names. */
export const orderedRegions = (regions: Iterable<BodyRegion>) => {
  const set = new Set(regions);
  return BODY_REGIONS.map(({ id }) => id).filter((id) => set.has(id)).map((id) => bodyRegionNode(id));
};
