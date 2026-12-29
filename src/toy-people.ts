// Putting toy people together (docs/toy-people.md): the parts of adapters/blender/toy_people.py merged into one skinned mesh, coloured by
// slot, on the shared humanoid's joints. Blender writes the parts on bones of its own; here they get the joint axes of the humanoid
// contract, so its clips turn them as they are.
import { Accessor, Document, type Material, type Node, type Primitive } from "@gltf-transform/core";
import { TOY_SLOTS, toyParts, type ToyColours, type ToyPerson, type ToySlot } from "./toy-people-cast.js";
import { add, jointIndex, qinv, qmul, restPoseOf, rotate, scale, sub, worldOf, type Q4, type Rig, type V3 } from "./skeletal-clip.js";

/** One joint as the recipe reports it: where it rests, in the glTF frame. */
export type ToyJoint = { name: string; parent: string | null; at: V3 };

/**
 * The toy skeleton: the recipe's places with the shared humanoid's axes. `humanoid` is the rig the clips are on. A joint only the
 * toys have (`eyes`) rests unturned.
 */
export function toyRig(joints: readonly ToyJoint[], humanoid: Rig): Rig {
  const rest = worldOf(humanoid, restPoseOf(humanoid)), names = joints.map(({ name }) => name), index = new Map(names.map((name, k) => [name, k]));
  const world: Q4[] = joints.map(({ name }) => (humanoid.index.has(name) ? rest.r[jointIndex(humanoid, name)]! : [0, 0, 0, 1]));
  const parent = joints.map((joint) => (joint.parent === null ? -1 : index.get(joint.parent)!));
  return {
    names, parent, index,
    translation: joints.map((joint, k) => (parent[k]! < 0 ? joint.at : rotate(qinv(world[parent[k]!]!), sub(joint.at, joints[parent[k]!]!.at)))),
    rotation: joints.map((_, k) => (parent[k]! < 0 ? world[k]! : qmul(qinv(world[parent[k]!]!), world[k]!))),
  };
}

/** One part at one level: plain arrays, its joints by name. */
export type ToyPart = { position: Float32Array; normal: Float32Array; uv: Float32Array; colour: Float32Array; slot: Uint8Array; joints: Uint16Array; weights: Float32Array; jointNames: string[]; indices: Uint32Array };

const floats = (accessor: Accessor | null, size: number): Float32Array => {
  if (!accessor) throw new Error("a part lacks an attribute");
  const out = new Float32Array(accessor.getCount() * size), value: number[] = [];
  for (let i = 0; i < accessor.getCount(); i += 1) { accessor.getElement(i, value); for (let k = 0; k < size; k += 1) out[i * size + k] = value[k] ?? 0; }
  return out;
};

/** The parts a run of the recipe wrote, by name and level. */
export function readToyParts(document: Document): Map<string, ToyPart[]> {
  const parts = new Map<string, ToyPart[]>();
  for (const node of document.getRoot().listNodes()) {
    const mesh = node.getMesh(), [name, level] = node.getName().split("@");
    if (!mesh || level === undefined) continue;
    const primitives = mesh.listPrimitives();
    if (primitives.length !== 1) throw new Error(`${node.getName()} has ${primitives.length} primitives`);
    const primitive = primitives[0]!, rgba = floats(primitive.getAttribute("COLOR_0"), 4), count = rgba.length / 4;
    const colour = new Float32Array(count * 3), slot = new Uint8Array(count);
    for (let i = 0; i < count; i += 1) { slot[i] = Math.round(rgba[i * 4 + 3]! * 16); for (let k = 0; k < 3; k += 1) colour[i * 3 + k] = rgba[i * 4 + k]!; }
    const skin = node.getSkin(), list = parts.get(name!) ?? [];
    list[Number(level)] = {
      position: floats(primitive.getAttribute("POSITION"), 3), normal: floats(primitive.getAttribute("NORMAL"), 3), uv: floats(primitive.getAttribute("TEXCOORD_0"), 2), colour, slot,
      joints: skin ? Uint16Array.from(floats(primitive.getAttribute("JOINTS_0"), 4)) : new Uint16Array(), weights: skin ? floats(primitive.getAttribute("WEIGHTS_0"), 4) : new Float32Array(),
      jointNames: skin?.listJoints().map((joint) => joint.getName()) ?? [], indices: Uint32Array.from(primitive.getIndices()!.getArray()!),
    };
    parts.set(name!, list);
  }
  return parts;
}

/** An sRGB colour, #rrggbb, as linear light. */
export const toyColour = (hex: string): V3 => [1, 3, 5].map((k) => { const v = Number.parseInt(hex.slice(k, k + 2), 16) / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }) as V3;

/** The atlas and the one material everything is drawn with. */
export function toyMaterial(document: Document, atlas: Uint8Array): Material {
  const texture = document.createTexture("toy-people-atlas").setImage(atlas).setMimeType("image/png");
  return document.createMaterial("toy-people").setBaseColorTexture(texture).setRoughnessFactor(.75).setMetallicFactor(0);
}

/** The skeleton of `rig` as nodes, with what binds a mesh to it. */
export function toySkin(document: Document, rig: Rig) {
  const nodes = rig.names.map((name, k) => document.createNode(name).setTranslation(rig.translation[k]!).setRotation(rig.rotation[k]!));
  rig.parent.forEach((above, k) => { if (above >= 0) nodes[above]!.addChild(nodes[k]!); });
  const rest = worldOf(rig, restPoseOf(rig)), inverse = new Float32Array(rig.names.length * 16);
  rig.names.forEach((_, k) => {
    const r = qinv(rest.r[k]!), columns = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((axis) => rotate(r, axis)), t = scale(rotate(r, rest.p[k]!), -1);
    inverse.set([...columns.flatMap((column) => [...column, 0]), ...t, 1], k * 16);
  });
  const buffer = document.getRoot().listBuffers()[0] ?? document.createBuffer();
  const skin = document.createSkin("toy-people").setSkeleton(nodes[0]!).setInverseBindMatrices(document.createAccessor().setType("MAT4").setArray(inverse).setBuffer(buffer));
  for (const node of nodes) skin.addJoint(node);
  return { root: nodes[0]!, skin };
}

/**
 * One primitive of `parts`, skinned to `rig` when it is given. Vertices whose slot is in `colours` get that colour, others keep white; the
 * slots stay as the attribute `_SLOT`, so a game can colour the person anew.
 */
export function toyPrimitive(document: Document, parts: readonly ToyPart[], { rig, colours = {}, material }: { rig?: Rig; colours?: ToyColours; material: Material }): Primitive {
  const buffer = document.getRoot().listBuffers()[0] ?? document.createBuffer(), count = parts.reduce((sum, part) => sum + part.slot.length, 0);
  const position = new Float32Array(count * 3), normal = new Float32Array(count * 3), uv = new Float32Array(count * 2), colour = new Uint16Array(count * 3), slots = new Uint8Array(count), joints = new Uint8Array(rig ? count * 4 : 0), weights = new Float32Array(rig ? count * 4 : 0), indices: number[] = [];
  const tint = TOY_SLOTS.map((slot, k) => (k && colours[slot as ToySlot] ? toyColour(colours[slot as ToySlot]!) : undefined));
  let at = 0;
  for (const part of parts) {
    const n = part.slot.length;
    position.set(part.position, at * 3); normal.set(part.normal, at * 3); uv.set(part.uv, at * 2); slots.set(part.slot, at);
    for (let i = 0; i < n; i += 1) for (let k = 0; k < 3; k += 1) colour[(at + i) * 3 + k] = Math.round((tint[part.slot[i]!]?.[k] ?? part.colour[i * 3 + k]!) * 65535);
    if (rig) {
      const own = part.jointNames.map((name) => jointIndex(rig, name));
      for (let i = 0; i < n * 4; i += 1) if (part.weights[i]! > 0) { joints[at * 4 + i] = own[part.joints[i]!]!; weights[at * 4 + i] = part.weights[i]!; }
    }
    for (const index of part.indices) indices.push(index + at);
    at += n;
  }
  const attribute = (type: "SCALAR" | "VEC2" | "VEC3" | "VEC4", array: Float32Array | Uint16Array | Uint8Array, normalized = false) => document.createAccessor().setType(type).setArray(array as Float32Array<ArrayBuffer>).setNormalized(normalized).setBuffer(buffer);
  const primitive = document.createPrimitive().setMaterial(material).setIndices(attribute("SCALAR", (count < 65536 ? Uint16Array.from(indices) : Uint32Array.from(indices)) as Uint16Array))
    .setAttribute("POSITION", attribute("VEC3", position)).setAttribute("NORMAL", attribute("VEC3", normal)).setAttribute("TEXCOORD_0", attribute("VEC2", uv)).setAttribute("COLOR_0", attribute("VEC3", colour, true)).setAttribute("_SLOT", attribute("SCALAR", slots));
  return rig ? primitive.setAttribute("JOINTS_0", attribute("VEC4", joints)).setAttribute("WEIGHTS_0", attribute("VEC4", weights)) : primitive;
}

const chosen = (parts: ReadonlyMap<string, ToyPart[]>, names: readonly string[], level: number) => names.flatMap((name) => { const levels = parts.get(name); if (!levels) throw new Error(`no part is called ${name}`); return levels[level] ? [levels[level]] : []; });

/** A person as one skinned mesh in a document of its own. */
export function toyPersonDocument(person: ToyPerson, parts: ReadonlyMap<string, ToyPart[]>, rig: Rig, atlas: Uint8Array, level = 0): Document {
  const document = new Document(), { root, skin } = toySkin(document, rig);
  const mesh = document.createMesh(person.id).addPrimitive(toyPrimitive(document, chosen(parts, toyParts(person), level), { rig, colours: person.colours, material: toyMaterial(document, atlas) }));
  const top = document.createNode(`toy-${person.id}`).addChild(root).addChild(document.createNode(person.id).setMesh(mesh).setSkin(skin));
  if (person.scale) top.setScale([person.scale, person.scale, person.scale]);
  document.getRoot().setDefaultScene(document.createScene(person.id).addChild(top));
  return document;
}

/** All parts of a build, a mesh each on one skeleton, their slots white: what a game dresses its own people from. */
export function toyWardrobeDocument(parts: ReadonlyMap<string, ToyPart[]>, rig: Rig, atlas: Uint8Array, level = 0): Document {
  const document = new Document(), { root, skin } = toySkin(document, rig), material = toyMaterial(document, atlas), top = document.createNode("toy-wardrobe").addChild(root);
  for (const [name, levels] of parts) if (levels[level]) top.addChild(document.createNode(name).setSkin(skin).setMesh(document.createMesh(name).addPrimitive(toyPrimitive(document, [levels[level]], { rig, material }))));
  document.getRoot().setDefaultScene(document.createScene("toy-wardrobe").addChild(top));
  return document;
}

/** The things to hold, a node each at the origin. */
export function toyPropsDocument(parts: ReadonlyMap<string, ToyPart[]>, atlas: Uint8Array, level = 0): Document {
  const document = new Document(), material = toyMaterial(document, atlas), scene = document.createScene("toy-props");
  for (const [name, levels] of parts) if (levels[level]) scene.addChild(document.createNode(name).setMesh(document.createMesh(name).addPrimitive(toyPrimitive(document, [levels[level]], { material, colours: { trim: "#e4604e" } }))));
  document.getRoot().setDefaultScene(scene);
  return document;
}

/** The skeleton alone, for the clips. */
export function toySkeletonDocument(rig: Rig): Document {
  const document = new Document();
  document.createBuffer();
  const nodes: Node[] = rig.names.map((name, k) => document.createNode(name).setTranslation(rig.translation[k]!).setRotation(rig.rotation[k]!));
  rig.parent.forEach((above, k) => { if (above >= 0) nodes[above]!.addChild(nodes[k]!); });
  document.getRoot().setDefaultScene(document.createScene("toy-skeleton").addChild(nodes[0]!));
  return document;
}

/** Where a thing sits on a joint: its place and turn in the joint's own frame. */
export type ToySocket = { id: string; joint: string; translation: V3; rotation: Q4 };
/** A socket from the place and turn it has in the world while `joint` stands at `p` turned by `r`. */
export const socketAt = (id: string, joint: string, p: V3, r: Q4, place: V3, turn: Q4): ToySocket => ({ id, joint, translation: rotate(qinv(r), sub(place, p)), rotation: qmul(qinv(r), turn) });
export const socketPlace = (socket: ToySocket, p: V3, r: Q4): { p: V3; r: Q4 } => ({ p: add(p, rotate(r, socket.translation)), r: qmul(r, socket.rotation) });
