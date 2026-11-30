// Fitting and cutting the humanoid garment library's meshes (#846, mmorpg#1338, scripts/build-humanoid-clothing.ts).
// Per figure, the catalogued Quaternius outfits are composed over the generic body's head and regions on the one
// humanoid rig, get the body's age, build and physique keys in one Blender run, and are cut into one skinned scene per
// garment mesh.
import { Logger, NodeIO, type Node } from "@gltf-transform/core";
import { prune } from "@gltf-transform/functions";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { BODY_REGIONS, bodyRegionNode, type BodyRegion } from "../src/humanoid-body-regions.js";
import { applyVarietyKeys, authorVarietyKeys } from "../src/male-variety.js";
import type { AssetOperationResult, AssetRef } from "../src/operations.js";
import { RANGER_FIGURES, RANGER_HEAD_RECIPE, RANGER_PEASANT_OUTFITS, type RangerFigure } from "../src/ranger-figure.js";
import { cachedCompose, cachedSubset } from "./cached-operations.ts";
import { bodyRegionsAsset, rangerSourceImporter } from "./ranger-sources.ts";

export const CLOTHING_POLICY = { allowedValidatorWarnings: ["NODE_SKINNED_MESH_NON_ROOT", "MESH_PRIMITIVE_GENERATED_TANGENT_SPACE"] };
/** The generic bodies the meshes are fitted to, per figure (docs/humanoid-bodies.md). */
export const CLOTHING_FIGURES = { male: "humanoid.body.male", female: "humanoid.body.female" } as const satisfies Record<RangerFigure, string>;
export const CLOTHING_JOINT_COUNT = 65;
/** An outfit's skin material (its own bare hands and forearms), which the meshes leave to the body. */
const OUTFIT_SKIN = /^MI_Regular_(Male|Female)/;

export function single(result: AssetOperationResult, port = "output"): AssetRef {
  const output = result.outputs[port];
  if (!output || Array.isArray(output)) throw new Error(`operation output '${port}' is missing`);
  return output;
}

/**
 * The figure's sources: the Ranger and Peasant outfits and the generic body's head part and regions. Both outfits'
 * skeletons rest exactly like the generic body's (the Ranger's), so the regions bind to that rest.
 */
export async function clothingSources(root: string, figure: RangerFigure) {
  const shape = RANGER_FIGURES[figure];
  const sources = await rangerSourceImporter(root, figure);
  const outfits = { ranger: await sources.importGltf(shape.outfit), peasant: await sources.importGltf(RANGER_PEASANT_OUTFITS[figure]) };
  const body = await sources.importGltf(shape.body);
  const head = single(await cachedSubset(root, { inputs: { source: body }, parameters: { ...RANGER_HEAD_RECIPE, keepMeshes: [...shape.headMeshes] } }));
  const regions = await bodyRegionsAsset(root, body, shape.headMeshes, outfits.ranger);
  return { figure, sources, outfits, head, regions };
}
export type ClothingSources = Awaited<ReturnType<typeof clothingSources>>;

/**
 * Every garment of the figure, keyed once: the outfits over the generic body's head and regions on the Ranger outfit's
 * skeleton, with the body's age, build and physique keys authored in one Blender run (adapters/blender/male_variety.py).
 * Every clothing layer samples the same anatomical field, so a mesh's keys do not depend on what else was composed.
 */
export async function keyedGarments(root: string, fit: ClothingSources, modelled?: (dressed: AssetRef) => Promise<AssetRef | AssetRef[]>) {
  let dressed = single(await cachedCompose(root, { inputs: { skeleton: fit.outfits.ranger, parts: [fit.head, fit.regions, fit.outfits.peasant] }, parameters: { policy: CLOTHING_POLICY } }));
  // Garments modelled over this composition (the commoner and class recipes) join it before the keys, so they get the
  // same keys.
  if (modelled) for (const garments of [await modelled(dressed)].flat()) dressed = await withModelledGarments(root, dressed, garments);
  const label = `humanoid-clothing.${fit.figure}`;
  const authored = await authorVarietyKeys(root, label, { mode: "character", source: dressed, figure: fit.figure });
  return (await applyVarietyKeys(root, dressed, authored.bytes, label)).glb;
}

/**
 * The composition with the skinned meshes of `garments` (a recipe's output on the same rig at rest, exported from
 * Blender) added on the composition's own skin: their joints are matched by name, their vertices are already at the
 * rig's rest, so they take the skeleton's inverse bind matrices. Their materials (named after zones) and UVs come along.
 */
export async function withModelledGarments(root: string, dressed: AssetRef, garments: AssetRef): Promise<AssetRef> {
  const io = new NodeIO().setAllowNetwork(false);
  const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, dressed)));
  const source = await io.readBinary(new Uint8Array(await resolveAssetObject(root, garments)));
  document.setLogger(new Logger(Logger.Verbosity.ERROR));
  const target = document.getRoot().listSkins()[0]!;
  const targetJoints = new Map(target.listJoints().map((joint, index) => [joint.getName(), index]));
  // The recipe's rig must rest where the composition's does: compare every joint's rest position.
  for (const skin of source.getRoot().listSkins()) for (const joint of skin.listJoints()) {
    const own = target.listJoints()[targetJoints.get(joint.getName()) ?? -1];
    if (!own) throw new Error(`modelled garments: no joint ${joint.getName()} on the composition`);
    const a = joint.getWorldTranslation(), b = own.getWorldTranslation();
    if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 5e-4) throw new Error(`modelled garments: joint ${joint.getName()} rests elsewhere`);
  }
  const buffer = document.getRoot().listBuffers()[0]!;
  const materials = new Map<string, ReturnType<typeof document.createMaterial>>();
  const scene = document.getRoot().listScenes()[0]!;
  for (const node of source.getRoot().listNodes()) {
    const mesh = node.getMesh(), skin = node.getSkin();
    if (!mesh) continue;
    if (!skin) throw new Error(`modelled garment ${node.getName()} is not skinned`);
    const remap = skin.listJoints().map((joint) => targetJoints.get(joint.getName())!);
    const out = document.createMesh(mesh.getName() || node.getName());
    for (const primitive of mesh.listPrimitives()) {
      const copy = document.createPrimitive();
      for (const semantic of ["POSITION", "NORMAL", "TEXCOORD_0", "WEIGHTS_0"]) {
        const accessor = primitive.getAttribute(semantic);
        if (accessor) copy.setAttribute(semantic, document.createAccessor().setType(accessor.getType()).setArray(accessor.getArray()!.slice()).setNormalized(accessor.getNormalized()).setBuffer(buffer));
      }
      const joints = primitive.getAttribute("JOINTS_0")!, list = joints.getArray()!;
      const mapped = new Uint16Array(list.length);
      for (let index = 0; index < list.length; index += 1) mapped[index] = remap[list[index]!]!;
      copy.setAttribute("JOINTS_0", document.createAccessor().setType("VEC4").setArray(mapped).setBuffer(buffer));
      copy.setIndices(document.createAccessor().setType("SCALAR").setArray(new Uint32Array(primitive.getIndices()!.getArray()!)).setBuffer(buffer));
      const name = primitive.getMaterial()?.getName() ?? "cloth";
      if (!materials.has(name)) materials.set(name, document.createMaterial(name).setBaseColorFactor([1, 1, 1, 1]));
      copy.setMaterial(materials.get(name)!);
      out.addPrimitive(copy);
    }
    scene.addChild(document.createNode(node.getName()).setMesh(out).setSkin(target));
  }
  return (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: dressed.kind, mediaType: dressed.mediaType,
    metadata: { operation: "humanoid-garments-modelled-v1", dressed: dressed.sha256, garments: garments.sha256 } })).asset;
}

/**
 * One garment mesh: the mesh nodes `meshes` (by node or mesh name) of the keyed garments with their skin, UVs and morph
 * targets; every other mesh node and the outfits' own skin primitives go. Every primitive gets a white `COLOR_0`
 * where it has none (mmorpg's lit material reads it, docs/kit-standard.md#known-traps).
 */
export async function garmentDocument(root: string, keyed: AssetRef, meshes: readonly string[], { keepAttributes = false } = {}) {
  const document = await new NodeIO().setAllowNetwork(false).readBinary(new Uint8Array(await resolveAssetObject(root, keyed)));
  document.setLogger(new Logger(Logger.Verbosity.ERROR));
  const documentRoot = document.getRoot();
  const wanted = (node: Node) => meshes.includes(node.getName()) || meshes.includes(node.getMesh()?.getName() ?? "");
  const kept = documentRoot.listNodes().filter((node) => node.getMesh() && wanted(node));
  if (kept.length !== meshes.length) throw new Error(`expected the meshes ${meshes.join(", ")}, found ${kept.map((node) => node.getName()).join(", ")}`);
  if (new Set(kept.map((node) => node.getSkin())).size !== 1) throw new Error(`the meshes ${meshes.join(", ")} must share one skin`);
  for (const node of documentRoot.listNodes()) if (node.getMesh() && !wanted(node)) node.dispose();
  for (const mesh of documentRoot.listMeshes()) for (const primitive of mesh.listPrimitives()) {
    if (OUTFIT_SKIN.test(primitive.getMaterial()?.getName() ?? "")) primitive.dispose();
  }
  await document.transform(prune({ keepLeaves: true, keepAttributes }));
  for (const mesh of documentRoot.listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const position = primitive.getAttribute("POSITION")!;
    if (!primitive.getAttribute("COLOR_0")) primitive.setAttribute("COLOR_0", document.createAccessor().setType("VEC4")
      .setArray(new Uint8Array(position.getCount() * 4).fill(255)).setNormalized(true).setBuffer(position.getBuffer()));
  }
  const nodes = documentRoot.listNodes().filter((node) => node.getMesh()).map((node) => node.getName()).sort();
  return { document, nodes };
}

/** The regions in the bodies' own order, as their node names. */
export const orderedRegions = (regions: Iterable<BodyRegion>) => {
  const set = new Set(regions);
  return BODY_REGIONS.map(({ id }) => id).filter((id) => set.has(id)).map((id) => bodyRegionNode(id));
};
