// Build the humanoid clothing library (#846, docs/humanoid-clothing.md): every garment and plate the generic bodies
// wear (humanoid-body-male, humanoid-body-female), one entry per piece with a variant per body, published as one rolling
// release:
//   bun scripts/build-humanoid-clothing.ts [--textures full|half] --out <directory>
// Per figure it imports the catalogued CC0 Quaternius Ranger and Peasant outfits and the Universal Base Characters body
// (scripts/ranger-sources.ts; the woman with her rest proportions), fits the armour recipe's garments and plates to the
// Peasant base (adapters/blender/armor.py), composes all of it once over the generic body's head and regions on the one
// humanoid rig, authors the body's age, build and physique keys on it in one Blender run and cuts every piece
// (scripts/humanoid-clothing-library.ts) into its own scene. Starter loadouts are data: lists of pieces and tints.
import path from "node:path";
import { mkdir } from "node:fs/promises";
import { NodeIO, type Document } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { prune } from "@gltf-transform/functions";
import { GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { ARMOR_CLASS_HOODS, ARMOR_KIT_LABELS, type ArmorClassKit } from "../src/armor-recipes.js";
import { canonicalJson } from "../src/canonical.js";
import { splitDyed } from "../src/dyed-atlas.js";
import { BODY_REGIONS, bodyRegionNode, type BodyRegion } from "../src/humanoid-body-regions.js";
import { RANGER_OUTFIT_CHAINS, addSecondaryChains, type SecondaryChain } from "../src/humanoid-secondary.js";
import { encodeRgba8Image, parseRgba8Image, RGBA8_IMAGE_MEDIA_TYPE } from "../src/image-rgba8.js";
import { exportKitBundle, ktx2Asset, runKitCli, triangles, withKtx2Cache } from "../src/kit-bundle.js";
import { slotKtx2Encoding } from "../src/ktx2-encodings.js";
import type { AssetRef } from "../src/operations.js";
import { RANGER_FIGURES, RANGER_PEASANT_OUTFITS, RANGER_TEXTURE_POLICY, type RangerFigure } from "../src/ranger-figure.js";
import { cachedImageDecode, cachedImageEncodePng, cachedTextureResize } from "./cached-operations.ts";
import {
  CLOTHING_FIGURES, CLOTHING_JOINT_COUNT, CLOTHING_POLICY, channelColours, clothingSources, fitArmourKit, foldChannels, keyedLibrary, mergePlates, onlyMeshes,
  orderedRegions, pieceDocument, single,
} from "./clothing-fit.ts";
import {
  CLOTHING_CHANNELS, CLOTHING_LOADOUTS, CLOTHING_PIECE_IDS, HUMANOID_CLOTHING_DESCRIPTOR_ATTACHMENT, HUMANOID_CLOTHING_DESCRIPTOR_SCHEMA, HUMANOID_CLOTHING_RELEASE,
  HUMANOID_CLOTHING_TAR_NAME, OUTFIT_DYES, OUTFIT_MATERIALS, OUTFIT_PIECES, RECIPE_KITS, RECIPE_PIECES, garmentHides, humanoidClothingKey, type ClothingSlot,
} from "./humanoid-clothing-library.ts";

type Json = Record<string, any>;
type Rgb = number[];
type Variant = { figure: RangerFigure; asset: AssetRef; nodes: string[]; hides: string[]; secondary: SecondaryChain[]; dyedTriangles?: number };
type Piece = { id: string; label: string; slot: ClothingSlot; source: string; hidesHair: boolean; materials: Json; tints: Record<string, Rgb>; variants: Variant[] };

/** The recipe's nodes that make each recipe piece (its garments' meshes, its plates and the joints they ride). */
function recipeParts(observed: Json[], nodes: readonly string[]) {
  const pieces = nodes.map((node) => observed.find((piece) => piece.node === node) ?? (() => { throw new Error(`the recipe made no piece ${node}`); })());
  return {
    meshes: pieces.filter((piece) => piece.kind === "skinned").flatMap((piece) => piece.nodes as string[]),
    plates: pieces.filter((piece) => piece.kind === "rigid").map((piece) => ({ node: piece.node as string, joint: piece.joint as string })),
    slot: pieces[0]!.slot as ClothingSlot,
  };
}

/** The positions of the named nodes' meshes, in order: equal for two kits' nodes of the same garment. */
async function positions(root: string, assets: readonly AssetRef[], nodes: readonly string[]) {
  const out: number[] = [];
  for (const name of nodes) {
    let found = false;
    for (const asset of assets) {
      const document = await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, asset)));
      const node = document.getRoot().listNodes().find((candidate) => candidate.getName() === name && candidate.getMesh());
      if (!node) continue;
      for (const primitive of node.getMesh()!.listPrimitives()) out.push(...primitive.getAttribute("POSITION")!.getArray()!);
      found = true;
    }
    if (!found) throw new Error(`no node ${name}`);
  }
  return out;
}

export async function buildHumanoidClothing({ outDir, log = () => {} }: { outDir: string; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const pieces = new Map<string, Piece>();
  const kitTints = new Map<string, Record<string, Record<string, Rgb>>>();
  const fits: Json = {};
  const outfitDefaults: Json = {};
  for (const figure of ["male", "female"] as const) {
    log(`${figure}: import the Ranger and Peasant outfits and the body (scene.import.gltf@2${figure === "female" ? ", her rest proportions" : ""})`);
    const fit = await clothingSources(root, figure);
    const fitted = new Map<ArmorClassKit, Awaited<ReturnType<typeof fitArmourKit>>>();
    for (const kit of RECIPE_KITS) {
      log(`${figure}: fit ${kit} (external.blender.script@1 armor recipe)`);
      fitted.set(kit, await fitArmourKit(root, fit, kit));
    }
    // Each recipe piece is cut once, from its own kit; the same garment in another kit must be identical.
    const recipe = RECIPE_PIECES.map((piece) => {
      const kit = fitted.get(piece.from)!;
      const parts = recipeParts(kit.pieces, piece.nodes);
      return { piece, kit, parts };
    });
    for (const { piece, kit } of recipe) for (const alias of ("also" in piece ? piece.also : [])) {
      const other = fitted.get(alias.kit)!;
      const [a, b] = await Promise.all([positions(root, [kit.cloth.glb, kit.plates.glb], piece.nodes), positions(root, [other.cloth.glb, other.plates.glb], alias.nodes)]);
      if (a.length !== b.length || a.some((value, index) => Math.abs(value - b[index]!) > 1e-6)) throw new Error(`${piece.id} (${figure}): ${alias.kit}'s ${alias.nodes} is not the same garment`);
    }
    // The loadouts' tints: each kit's own colours of the pieces it wears.
    for (const kit of RECIPE_KITS) {
      const tints = kitTints.get(kit) ?? {};
      const { cloth, plates } = fitted.get(kit)!;
      const documents = [await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, cloth.glb))), await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, plates.glb)))];
      for (const piece of RECIPE_PIECES) {
        const nodes = piece.from === kit ? piece.nodes : ("also" in piece ? piece.also : []).find((alias) => alias.kit === kit)?.nodes;
        if (!nodes) continue;
        const { meshes, plates: plateNodes } = recipeParts(fitted.get(kit)!.pieces, nodes);
        const names = [...meshes, ...plateNodes.map(({ node }) => node)];
        const materials = documents.flatMap((document) => document.getRoot().listNodes().filter((node) => node.getMesh() && names.includes(node.getName()))
          .flatMap((node) => node.getMesh()!.listPrimitives().map((primitive) => primitive.getMaterial()!)));
        tints[piece.id] ??= Object.fromEntries([...channelColours(materials).entries()].map(([channel, colour]) => [channel, colour.map((value) => Math.round(value * 1e4) / 1e4 + 0)]));
      }
      kitTints.set(kit, tints);
    }

    log(`${figure}: compose every piece over the body and author its age, build and physique keys once (adapters/blender/male_variety.py)`);
    const garments = await Promise.all(RECIPE_KITS.map(async (kit) => {
      const meshes = recipe.filter(({ piece }) => piece.from === kit).flatMap(({ parts }) => parts.meshes);
      return onlyMeshes(root, fitted.get(kit)!.cloth.glb, meshes);
    }));
    const plates = await mergePlates(root, RECIPE_KITS.map((kit) => ({
      asset: fitted.get(kit)!.plates.glb, nodes: recipe.filter(({ piece }) => piece.from === kit).flatMap(({ parts }) => parts.plates.map(({ node }) => node)),
    })).filter(({ nodes }) => nodes.length));
    const keyed = await keyedLibrary(root, fit, { parts: [fit.ranger, ...garments], plates });

    // The outfits' painted atlases: their dyed cloth as neutral shading under its own material.
    const atlases = new Map<string, { mask: Uint8Array; png: Uint8Array; size: { width: number; height: number }; factor: number[]; texels: number }>();
    for (const source of Object.keys(OUTFIT_DYES) as (keyof typeof OUTFIT_DYES)[]) {
      const outfit = source === "ranger" ? RANGER_FIGURES[figure].outfit : RANGER_PEASANT_OUTFITS[figure];
      const { atlas, dye } = OUTFIT_DYES[source];
      const reference = await fit.sources.member(fit.sources.resourceId(outfit.archive, fit.sources.memberId(outfit), atlas));
      const image = (await storeAssetObject(root, { bytes: await resolveAssetObject(root, reference), kind: "image", mediaType: "image/png" })).asset;
      const decoded = parseRgba8Image(await resolveAssetObject(root, single(await cachedImageDecode(root, { inputs: { source: image }, parameters: {} }))));
      const dyed = dye(decoded);
      const rgba = (await storeAssetObject(root, { bytes: encodeRgba8Image(dyed.atlas), kind: "image", mediaType: RGBA8_IMAGE_MEDIA_TYPE })).asset;
      const png = new Uint8Array(await resolveAssetObject(root, single(await cachedImageEncodePng(root, { inputs: { source: rgba }, parameters: { compressionLevel: 9 } }))));
      atlases.set(source, { mask: dyed.mask, png, size: { width: decoded.width, height: decoded.height }, factor: dyed.factor, texels: dyed.texels });
      outfitDefaults[source] ??= dyed.factor;
    }

    const io = new NodeIO();
    const add = (id: string, init: Omit<Piece, "variants">, variant: Variant) => {
      const piece = pieces.get(id) ?? { ...init, variants: [] };
      piece.variants.push(variant);
      pieces.set(id, piece);
    };
    for (const piece of OUTFIT_PIECES) {
      log(`${figure}: cut ${piece.id}`);
      const { document, nodes } = await pieceDocument(root, { keyed: keyed.keyed, meshes: piece.meshes[figure] });
      const prefix = piece.source === "ranger" ? "MI_Ranger" : "MI_Peasant";
      const painted = document.getRoot().listMaterials().find((material) => material.getName().startsWith(prefix));
      if (!painted?.getBaseColorTexture()) throw new Error(`${piece.id} (${figure}): no textured ${prefix} material`);
      const atlas = atlases.get(piece.source)!;
      painted.getBaseColorTexture()!.setImage(atlas.png).setMimeType("image/png").setURI(OUTFIT_DYES[piece.source].atlas);
      const names = OUTFIT_MATERIALS[piece.source];
      painted.setName(names.cloth);
      const dyedMaterial = painted.clone().setName(names.dyed).setBaseColorFactor([...atlas.factor, 1] as [number, number, number, number]);
      const dyedTriangles = splitDyed(document, painted, painted, dyedMaterial, atlas.mask, atlas.size, OUTFIT_DYES[piece.source].votes);
      await document.transform(prune({ keepLeaves: true }));
      const glb = (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: keyed.keyed.kind, mediaType: keyed.keyed.mediaType,
        metadata: { operation: "humanoid-clothing-piece-v1", piece: piece.id, figure, source: keyed.keyed.sha256 } })).asset;
      const resized = single(await cachedTextureResize(root, { inputs: { source: glb }, parameters: { ...RANGER_TEXTURE_POLICY, policy: CLOTHING_POLICY } }));
      add(piece.id, { id: piece.id, label: piece.label, slot: piece.slot, source: piece.source === "ranger" ? "Male_Ranger / Female_Ranger" : "Male_Peasant / Female_Peasant",
        hidesHair: "hidesHair" in piece && piece.hidesHair, materials: { [names.dyed]: [...atlas.factor] }, tints: { [names.dyed]: [...atlas.factor] } },
      { figure, asset: resized, nodes, hides: orderedRegions(piece.hides[figure]), secondary: [], dyedTriangles });
    }
    for (const { piece, parts } of recipe) {
      log(`${figure}: cut ${piece.id}`);
      const { document, nodes } = await pieceDocument(root, { keyed: keyed.keyed, meshes: parts.meshes, ...(parts.plates.length ? { plates: { asset: keyed.plates, nodes: parts.plates } } : {}) });
      const defaults = foldChannels(document);
      await document.transform(prune({ keepLeaves: true }));
      // #391: the man's loose garments carry the Ranger outfits' accessory chains, restricted to the piece's own meshes.
      const chains = figure === "male" ? (RANGER_OUTFIT_CHAINS[piece.from] ?? []).flatMap((spec) => {
        const own = spec.nodes.filter((node) => nodes.includes(node));
        if (!own.length) return [];
        const anchor = spec.anchor?.filter((node) => own.includes(node));
        return [{ ...spec, nodes: own, anchor: anchor?.length ? anchor : undefined }];
      }) : [];
      const secondary = chains.length ? addSecondaryChains(document, chains) : [];
      const glb = (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: keyed.keyed.kind, mediaType: keyed.keyed.mediaType,
        metadata: { operation: "humanoid-clothing-piece-v1", piece: piece.id, figure, source: keyed.keyed.sha256 } })).asset;
      const hides = [...new Set(parts.meshes.length ? piece.nodes.flatMap((node) => garmentHides(node)) : [])] as BodyRegion[];
      add(piece.id, { id: piece.id, label: piece.label, slot: ("slot" in piece ? piece.slot : undefined) ?? parts.slot, source: `adapters/blender/armor.py ${piece.from}`,
        hidesHair: piece.nodes.some((node) => ARMOR_CLASS_HOODS.includes(node)), materials: defaults, tints: defaults },
      { figure, asset: glb, nodes, hides: orderedRegions(hides), secondary });
    }
    fits[figure] = {
      figure: CLOTHING_FIGURES[figure], body: RANGER_FIGURES[figure].body.path.split("/").pop(),
      outfits: [RANGER_FIGURES[figure].outfit.path.split("/").pop(), RANGER_PEASANT_OUTFITS[figure].path.split("/").pop()], recipeFittedOver: RANGER_PEASANT_OUTFITS[figure].path.split("/").pop(),
      dyedTexels: Object.fromEntries([...atlases.entries()].map(([source, atlas]) => [source, atlas.texels])),
    };
  }
  if ([...pieces.keys()].join() !== CLOTHING_PIECE_IDS.join()) throw new Error("the library's pieces are out of order");
  for (const [id, piece] of pieces) if (piece.variants.map(({ figure }) => figure).join() !== "male,female") throw new Error(`${id} is not fitted to both bodies`);

  log("encode every texture as KTX2");
  const delivered = await withKtx2Cache(HUMANOID_CLOTHING_RELEASE, async (cache) => {
    const out = new Map<string, AssetRef>();
    for (const piece of pieces.values()) for (const { asset } of piece.variants) {
      if (!out.has(asset.sha256)) out.set(asset.sha256, await ktx2Asset(root, asset, cache, { slotEncoding: slotKtx2Encoding }));
    }
    return out;
  });
  const shipped = (asset: AssetRef) => delivered.get(asset.sha256)!;
  const reader = new NodeIO().registerExtensions([KHRTextureBasisu]);
  const documents = new Map<string, Document>();
  for (const asset of delivered.values()) documents.set(asset.sha256, await reader.readBinary(new Uint8Array(await resolveAssetObject(root, asset))));

  log("write the humanoid-clothing descriptor");
  const pieceList = [...pieces.values()].map((piece) => ({
    id: piece.id, entry: humanoidClothingKey(piece.id), label: piece.label, slot: piece.slot, source: piece.source,
    ...(piece.hidesHair ? { hidesAppearance: ["hair"] } : {}), tints: piece.tints,
    variants: piece.variants.map(({ figure, asset, nodes, hides, secondary, dyedTriangles }) => {
      const document = documents.get(shipped(asset).sha256)!;
      return { variant: figure, figure: CLOTHING_FIGURES[figure], nodes, hides, triangles: triangles(document), ...(dyedTriangles !== undefined ? { dyedTriangles } : {}),
        materials: document.getRoot().listMaterials().map((material) => material.getName()).sort(), joints: document.getRoot().listSkins()[0]!.listJoints().length,
        ...(secondary.length ? { secondary } : {}) };
    }),
  }));
  const slotOf = new Map(pieceList.map((piece) => [piece.id, piece.slot]));
  const loadouts = CLOTHING_LOADOUTS.map((loadout) => {
    if (!("kit" in loadout)) return { id: loadout.id, label: loadout.label, pieces: loadout.pieces.map((id) => ({ piece: id, entry: humanoidClothingKey(id), tints: pieces.get(id)!.tints })) };
    const tints = kitTints.get(loadout.kit)!;
    const own = RECIPE_PIECES.filter((piece) => piece.from === loadout.kit || ("also" in piece && piece.also.some((alias) => alias.kit === loadout.kit))).map(({ id }) => id);
    const slots = new Set(own.map((id) => slotOf.get(id)));
    // The Peasant pieces the kit was fitted over, in the slots its own pieces leave.
    const under = OUTFIT_PIECES.filter((piece) => piece.source === "peasant" && !slots.has(piece.slot)).map(({ id }) => id);
    return {
      id: loadout.id, label: ARMOR_KIT_LABELS[loadout.kit], kit: loadout.kit,
      pieces: [...own.map((id) => ({ piece: id, entry: humanoidClothingKey(id), tints: tints[id]! })), ...under.map((id) => ({ piece: id, entry: humanoidClothingKey(id), tints: pieces.get(id)!.tints }))],
    };
  });
  const descriptor = {
    schema: HUMANOID_CLOTHING_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", facing: "+Z", handedness: "right",
    rig: {
      joints: CLOTHING_JOINT_COUNT,
      rule: "Each variant is one skinned glTF scene on its figure's 65-joint rig at rest: the one humanoid rig the generic bodies share. Rigid plates are skinned fully to the joint they ride. Bind its joints to the worn body's by name and play the body's clips. Stop drawing the body nodes the variant lists in `hides`; with `hidesAppearance: [\"hair\"]` hide the hair. Wear any pieces together; a loot item is one piece in one slot.",
      morphs: "Every piece carries the body's age, build and physique morph targets under the same names; set them to the body's weights.",
      secondary: "Some of the man's skirts, mantles, cloaks and capes carry the #391 accessory chains (`secondary`, the Ranger's `{ id, kind, parent, joints, swingLimitDegrees, nodes }` shape): their joints come with the piece beyond the 65 and spring on top of the clips; left at rest they deform nothing.",
    },
    fits,
    regions: BODY_REGIONS.map(({ id }) => bodyRegionNode(id)),
    slots: ["helm", "chest", "overgarment", "shoulders", "arms", "gloves", "belt", "legs", "boots"],
    materials: {
      rule: "A colour is item data. To tint a worn piece, give its meshes their own copy of the material and set the copy's base colour factor (linear RGB); `COLOR_0` still multiplies it. Each piece's `tints` are its defaults; a loadout's are what it wears.",
      outfits: { ...OUTFIT_MATERIALS, defaultDyed: outfitDefaults, note: "The Ranger and Peasant pieces share their outfit's painted atlas: `*.cloth` shows it as painted, `*.dyed` is its cloth as neutral shading, tinted by the base colour factor." },
      channels: { names: Object.keys(CLOTHING_CHANNELS), recipePalette: CLOTHING_CHANNELS, note: "The recipe-fitted pieces have no textures: one factor-only material per channel they use. `trim` is the class or faction colour." },
    },
    pieces: pieceList,
    loadouts,
    collision: "None: garments ride the figure's character capsule.",
  };
  const descriptorAsset = (await storeAssetObject(root, { bytes: Buffer.from(`${canonicalJson(descriptor)}\n`), kind: "humanoid-clothing-library-descriptor", mediaType: "application/json" })).asset;

  const selections: Json[] = [], assets: AssetRef[] = [];
  for (const [index, piece] of [...pieces.values()].entries()) for (const [variantIndex, { figure, asset }] of piece.variants.entries()) {
    selections.push({ key: humanoidClothingKey(piece.id), variant: figure, ...(index === 0 && variantIndex === 0 ? { attachments: [{ name: HUMANOID_CLOTHING_DESCRIPTOR_ATTACHMENT }] } : {}) });
    assets.push(shipped(asset));
  }
  const packed = await exportKitBundle(root, {
    tarName: HUMANOID_CLOTHING_TAR_NAME, log,
    invocation: { parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: selections }, inputs: { assets, attachments: [descriptorAsset] } },
  });
  const variants = new Map([...pieces.entries()].map(([id, piece]) => [id, piece.variants]));
  const variantDocuments = new Map([...pieces.entries()].flatMap(([id, piece]) => piece.variants.map(({ figure, asset }) => [`${id}/${figure}`, documents.get(shipped(asset).sha256)!] as const)));
  return {
    ...packed, descriptor, documents: variantDocuments, variants,
    lineage: {
      release: HUMANOID_CLOTHING_RELEASE, descriptor: descriptorAsset,
      parts: Object.fromEntries([...pieces.entries()].flatMap(([id, piece]) => piece.variants.map(({ figure, asset }) => [`${id}/${figure}`, shipped(asset)]))),
    },
  };
}

if (import.meta.main) await runKitCli("scripts/build-humanoid-clothing.ts", HUMANOID_CLOTHING_RELEASE, buildHumanoidClothing, { descriptorFile: true });
