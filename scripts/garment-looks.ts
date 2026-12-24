// The anatomical humans' shared garments and their looks (docs/anatomical-humans.md#one-garment-many-looks): one sewing
// pattern per garment, and pictures on it that every body wears. A picture's alpha is a cut, as a distance to its edge,
// so ETC1S holds it where the kits' own rule keeps cut-outs in UASTC.
import { mkdir, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { Document, NodeIO } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.ts";
import { ktx2Asset, withKtx2Cache } from "../src/kit-bundle.ts";
import type { AssetRef } from "../src/operations.ts";
import { AUTHORED, blenderStep } from "./anatomical-humans.ts";

export type Look = { cut?: Record<string, unknown> } & Record<string, unknown>;
export type Garment = { reference: string; pieces: { name: string; cut: "top" | "skirt" | "trousers" }[]; looks: Record<string, Look> };
export type Design = { id: string; garments: ({ garment: string; look: string } | { name: string; cut: string })[] };

export async function readGarments(): Promise<Record<string, Garment>> {
  const directory = path.join(AUTHORED, "garments"), files = (await readdir(directory)).sort();
  return Object.fromEntries(await Promise.all(files.map(async (file) => [path.basename(file, ".json"), JSON.parse(await readFile(path.join(directory, file), "utf8"))])));
}

export const readDesign = async (person: string): Promise<Design> => JSON.parse(await readFile(path.join(AUTHORED, "people", `${person}.json`), "utf8"));

/** What of the body, or of the hose, a look's cuts lay bare: the `under.<region>` nodes to draw with it. `shows` in garment_looks.py. */
export function lookShows(look: Look): string[] {
  const cut = look.cut ?? {};
  return [
    ...("sleeve" in cut ? ["under.arms"] : []),
    ...("vee" in cut || Number(cut.neck ?? 0) > 0.03 ? ["under.chest"] : []),
    ...(["hem", "dags", "slit", "leg"].some((name) => name in cut) ? ["under.legs"] : []),
  ];
}

/** Draws the patterns of what `people` wear and paints their looks, or `every` look there is, into `<work>/wardrobe`. */
export async function buildWardrobe(work: string, people: readonly string[], every = false): Promise<string> {
  const wardrobe = path.join(work, "wardrobe"), garments = await readGarments();
  const wanted: Record<string, string[]> = every ? Object.fromEntries(Object.entries(garments).map(([name, { looks }]) => [name, Object.keys(looks)])) : {};
  for (const person of people) {
    for (const worn of (await readDesign(person)).garments) {
      if (!("garment" in worn)) continue;
      if (!garments[worn.garment]?.looks[worn.look]) throw new Error(`${person}: no look ${worn.look} of a garment ${worn.garment}`);
      const looks = (wanted[worn.garment] ??= []);
      if (!looks.includes(worn.look)) looks.push(worn.look);
    }
  }
  await mkdir(wardrobe, { recursive: true });
  await blenderStep("wardrobe", { wardrobe, wanted }, work);
  return wardrobe;
}

/** `assets` with KTX2 textures as the kits encode theirs, except that a look's cut stays in ETC1S. */
export async function encodeDressed(root: string, label: string, assets: readonly AssetRef[]): Promise<AssetRef[]> {
  const pieces = new Set(Object.values(await readGarments()).flatMap((garment) => garment.pieces.map((piece) => piece.name)));
  const io = new NodeIO().registerExtensions([KHRTextureBasisu]);
  return withKtx2Cache(label, async (cache) => {
    const out: AssetRef[] = [];
    for (const asset of assets) {
      const cut = new Set<string>();
      const small = await ktx2Asset(root, asset, cache, {
        prepare: (document) => {
          for (const material of document.getRoot().listMaterials()) {
            if (material.getAlphaMode() !== "MASK" || !pieces.has(material.getName())) continue;
            cut.add(material.getName());
            material.setAlphaMode("OPAQUE");
          }
        },
      });
      if (!cut.size) {
        out.push(small);
        continue;
      }
      const document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, small)));
      for (const material of document.getRoot().listMaterials()) if (cut.has(material.getName())) material.setAlphaMode("MASK").setAlphaCutoff(0.5);
      out.push((await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: asset.kind, mediaType: asset.mediaType })).asset);
    }
    return out;
  });
}

/** One look as an ordinary scene: a small quad per piece, whose material has the piece's name and the look's picture. */
export async function lookScene(wardrobe: string, garment: string, look: string, { pieces, looks }: Garment): Promise<Uint8Array> {
  const document = new Document(), buffer = document.createBuffer(), scene = document.createScene(`${garment}.${look}`);
  for (const [index, piece] of pieces.entries()) {
    const image = new Uint8Array(await readFile(path.join(wardrobe, `${garment}.${look}.${piece.cut}.png`)));
    const material = document.createMaterial(piece.name).setMetallicFactor(0).setRoughnessFactor(0.92).setDoubleSided(true)
      .setBaseColorTexture(document.createTexture(`${garment}.${look}.${piece.cut}`).setImage(image).setMimeType("image/png"));
    if (looks[look]!.cut) material.setAlphaMode("MASK").setAlphaCutoff(0.5);
    const x = index * 1.1;
    const primitive = document.createPrimitive().setMaterial(material)
      .setAttribute("POSITION", document.createAccessor().setType("VEC3").setBuffer(buffer).setArray(new Float32Array([x, 0, 0, x + 1, 0, 0, x + 1, 1, 0, x, 1, 0])))
      .setAttribute("NORMAL", document.createAccessor().setType("VEC3").setBuffer(buffer).setArray(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1])))
      .setAttribute("TEXCOORD_0", document.createAccessor().setType("VEC2").setBuffer(buffer).setArray(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0])))
      .setIndices(document.createAccessor().setType("SCALAR").setBuffer(buffer).setArray(new Uint16Array([0, 1, 2, 0, 2, 3])));
    scene.addChild(document.createNode(piece.name).setMesh(document.createMesh(piece.name).addPrimitive(primitive)));
  }
  return new NodeIO().writeBinary(document);
}
