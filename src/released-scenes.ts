// Pieces of other kits' live releases for a kit that shows them from farther away (docs/railway-country.md): a scene as it was
// released, its textures without their finest mip levels and without the maps nobody sees from there.
import path from "node:path";
import { readFile } from "node:fs/promises";
import { Logger, NodeIO, type Document } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { prune } from "@gltf-transform/functions";
import { ktx2AtMost } from "./ktx2-levels.js";
import { releasedKit } from "./released-kit.js";

/** A kit's release, the name of its tar and what its keys begin with. */
export type KitSource = { release: string; tar: string; prefix: string };
type Entry = Record<string, unknown> & { key: string };
/** `catalogues` are the clips of a kit of movements, by key. */
export type OpenKit = { source: KitSource; sha256: string; scenes: Map<string, string>; described: Map<string, Entry>; catalogues: Map<string, { clips: Record<string, unknown>[] }> };

const io = new NodeIO().registerExtensions([KHRTextureBasisu]);

/** Fetches a release and lists its scenes, by key and variant, and what its descriptor says of each. */
export async function openKit(source: KitSource): Promise<OpenKit> {
  const { directory, sha256 } = await releasedKit(source.release, source.tar);
  const manifest = JSON.parse(await readFile(path.join(directory, "manifest.json"), "utf8")) as { assets: { key: string; variant: string; path: string; attachments?: { name: string; path: string }[] }[] };
  const attached = new Set(manifest.assets.flatMap(({ attachments = [] }) => attachments).map((each) => each.path).filter((file) => file.endsWith(".json")));
  const descriptors = await Promise.all([...attached].map(async (file) => JSON.parse(await readFile(path.join(directory, file), "utf8")) as { assets?: Entry[] }));
  const catalogues = await Promise.all(manifest.assets.flatMap(({ key, attachments = [] }) => attachments.filter(({ name }) => name === "animation-catalogue")
    .map(async ({ path: file }) => [key, JSON.parse(await readFile(path.join(directory, file), "utf8")) as { clips: Record<string, unknown>[] }] as const)));
  return {
    source, sha256, catalogues: new Map(catalogues), scenes: new Map(manifest.assets.map(({ key, variant, path: file }) => [`${key}/${variant}`, path.join(directory, file)])),
    described: new Map(descriptors.flatMap(({ assets = [] }) => assets).map((entry) => [entry.key, entry])),
  };
}

/**
 * The scene of `piece` with every texture at most `edge` pixels long. `maps: "colour"` leaves out all maps but the colour, for what is
 * never seen near; `"relief"` keeps the normal map too, at most `relief` pixels long.
 */
export async function sceneOf(kit: OpenKit, piece: string, variant: string, { edge, maps, relief = edge }: { edge: number; maps: "colour" | "relief"; relief?: number }): Promise<Document> {
  const file = kit.scenes.get(`${kit.source.prefix}${piece}/${variant}`);
  if (!file) throw new Error(`${kit.source.release} has no ${piece} ${variant}`);
  const document = (await io.read(file)).setLogger(new Logger(Logger.Verbosity.WARN)), root = document.getRoot();
  for (const material of root.listMaterials()) {
    material.setMetallicRoughnessTexture(null).setOcclusionTexture(null).setMetallicFactor(0);
    if (maps === "colour") material.setNormalTexture(null);
  }
  const reliefs = new Set(root.listMaterials().map((material) => material.getNormalTexture()));
  if (reliefs.size === 1 && reliefs.has(null)) {
    // Tangents are for normal maps alone.
    for (const mesh of root.listMeshes()) for (const primitive of mesh.listPrimitives()) primitive.setAttribute("TANGENT", null);
  }
  await document.transform(prune({ keepAttributes: true }));
  for (const texture of root.listTextures()) texture.setImage(ktx2AtMost(texture.getImage()!, reliefs.has(texture) ? relief : edge) as Uint8Array<ArrayBuffer>);
  return document;
}
