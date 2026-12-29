// The animal animation kit (docs/animal-animations.md): rigged animals with their whole clip sets.
//   ASSET_TOOLING_BLENDER=<blender> bun scripts/build-animal-animations.ts [--textures full|half] --out <directory> [--only cow,horse]
// Each animal is one external.blender.script@1 run of adapters/blender/animal_animations.py with the kit's other modules as declared
// inputs, over its hash-pinned CC0 Quaternius model from canonical storage where it has one. Its clips are then measured on the
// finished GLB (src/animal-animations.ts): a sliding foot, a wrong speed, an open loop, a leg bent the wrong way or a body in the
// ground fails the build. The bundle holds one entry per animal, animal.<name>/default, with its animation-catalogue-v1 attached,
// and the kit's descriptor on the first. ANIMAL_BUILD_JOBS runs so many Blenders side by side (default: half the cores, at most 6).
import os from "node:os";
import path from "node:path";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Logger, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { meshopt } from "@gltf-transform/functions";
import { MeshoptEncoder } from "meshoptimizer";
import { ANIMAL_LIMITS, animalCatalogue, measureAnimal, type AnimalCatalogue, type AnimalObservations } from "../src/animal-animations.js";
import { ANIMATION_CATALOGUE_ATTACHMENT } from "../src/animation-catalogue.js";
import { GLTF_RESOURCES_BUNDLE_ALLOWED_VALIDATOR_WARNINGS, GLTF_RESOURCES_BUNDLE_PROFILE } from "../src/asset-bundle.js";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import { blenderScriptSpec, runBlenderRecipe } from "../src/blender-recipe-run.js";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import { canonicalJson } from "../src/canonical.js";
import { createAssetCatalog } from "../src/catalog.js";
import { importAssetCatalogStorageSource } from "../src/catalog-storage.js";
import { executeGltfProductionImportOperation } from "../src/gltf-production-operations.js";
import { sha256Bytes } from "../src/hash.js";
import { exportKitBundle, ktx2Assets, runKitCli, single } from "../src/kit-bundle.js";
import { documentTriangles } from "../src/kit-lod-policy.js";
import type { AssetRef } from "../src/operations.js";
import { assertQuadrupedRigid } from "../src/quadruped-rigid.js";
import { DOWNLOAD_INDEX_SCHEMA } from "./pack-downloads.ts";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
/** One rolling release, never numbered. */
export const ANIMAL_RELEASE = "animal-animations";
export const ANIMAL_TAR_NAME = "animal-animations.tar";
export const ANIMAL_DESCRIPTOR_SCHEMA = "animal-animations-descriptor-v1";
export const ANIMAL_DESCRIPTOR_ATTACHMENT = "animal-animations-descriptor";
export const ANIMAL_DESCRIPTOR_FILE = "animal-animations.descriptor.json";
const RECIPE = { script: "animal_animations.py", rig: "animal_rig.py", clips: "animal_clips.py", behaviours: "animal_behaviours.py", bodies: "animal_bodies.py", birds: "animal_birds.py", skins: "animal_skins.py", species: "animal_species.py", bake: "skinned_bake.py" } as const;
const GAITS = "adapters/blender/animal-gaits.json";

const UAA = (name: string) => `quaternius.ultimate-animated-animals-${name}-glb`;
/** Every animal, its CC0 source (null: original) and its texture size (docs/kit-standard.md#creatures-and-characters). */
export const ANIMALS = [
  { animal: "cow", label: "Cow", sourceId: UAA("cow"), textureSize: 512 },
  { animal: "cow-brown", label: "Brown cow", sourceId: UAA("cow"), textureSize: 512 },
  { animal: "calf", label: "Calf", sourceId: UAA("cow"), textureSize: 512 },
  { animal: "horse", label: "Horse", sourceId: UAA("horse"), textureSize: 512 },
  { animal: "donkey", label: "Donkey", sourceId: UAA("donkey"), textureSize: 512 },
  { animal: "sheep", label: "Sheep", sourceId: "quaternius.farm-animals-sheep-blend", textureSize: 512 },
  { animal: "lamb", label: "Lamb", sourceId: "quaternius.farm-animals-sheep-blend", textureSize: 256 },
  { animal: "camel", label: "Dromedary", sourceId: UAA("horse"), textureSize: 512 },
  { animal: "goat", label: "Goat", sourceId: UAA("deer"), textureSize: 512 },
  { animal: "pig", label: "Pig", sourceId: "quaternius.farm-animals-pig-blend", textureSize: 512 },
  { animal: "dog", label: "Village dog", sourceId: UAA("shibainu"), textureSize: 512 },
  { animal: "dog-shepherd", label: "Shepherd's dog", sourceId: UAA("wolf"), textureSize: 512 },
  { animal: "dog-small", label: "Small dog", sourceId: UAA("shibainu"), textureSize: 256 },
  { animal: "cat", label: "Cat", sourceId: "quaternius.animal-pack-vol2.cat-blend", textureSize: 256 },
  { animal: "chicken", label: "Hen", sourceId: null, textureSize: 256 },
  { animal: "chick", label: "Chick", sourceId: null, textureSize: 256 },
  { animal: "goose", label: "Goose", sourceId: null, textureSize: 256 },
  { animal: "crow", label: "Crow", sourceId: null, textureSize: 256 },
  { animal: "deer", label: "Hind", sourceId: UAA("deer"), textureSize: 512 },
  { animal: "stag", label: "Stag", sourceId: UAA("deer"), textureSize: 512 },
  { animal: "wolf", label: "Wolf", sourceId: UAA("wolf"), textureSize: 512 },
  { animal: "fox", label: "Fox", sourceId: UAA("fox"), textureSize: 256 },
] as const satisfies readonly { animal: string; label: string; sourceId: string | null; textureSize: number }[];
export type AnimalName = (typeof ANIMALS)[number]["animal"];
export const animalKey = (animal: AnimalName) => `animal.${animal}`;
/** Zoo's expressive cartoon animals (docs/zoo-animals.md) with the kit's gaits, on their own rigid joints: `zoo.animal.<name>`, variant `gaits`. */
export const ZOO_GAITED = [
  { animal: "zebra", label: "Cartoon zebra" }, { animal: "giraffe", label: "Cartoon giraffe" }, { animal: "tiger", label: "Cartoon tiger" }, { animal: "elephant", label: "Cartoon elephant" }, { animal: "capybara", label: "Cartoon capybara" },
] as const;
export const ZOO_GAITS_VARIANT = "gaits";
const ZOO_RECIPE = { script: "animal_zoo.py", zoo: "zoo_animals.py" } as const;
const POLICY = { allowedValidatorWarnings: [...GLTF_RESOURCES_BUNDLE_ALLOWED_VALIDATOR_WARNINGS] };

/** The kit's recipe files with their hashes, as every animal's run declares them. */
export async function animalRecipe() {
  const modules = Object.fromEntries(await Promise.all(Object.entries(RECIPE).map(async ([input, file]) => [input, { file, ...(await readBlenderRecipeSource(file)) }] as const)));
  const gaits = await readFile(path.join(ROOT, GAITS));
  return { modules, gaits: { file: path.basename(GAITS), bytes: gaits, sha256: sha256Bytes(gaits) }, blenderVersion: modules.script!.blenderVersion };
}
type Recipe = Awaited<ReturnType<typeof animalRecipe>>;

export function createAnimalSpec(entry: (typeof ANIMALS)[number], recipe: Recipe, source: { file: string; sha256: string } | null) {
  const inputs = { ...Object.fromEntries(Object.entries(recipe.modules).map(([input, { file, sha256 }]) => [input, { path: file, sha256 }])), gaits: { path: recipe.gaits.file, sha256: recipe.gaits.sha256 },
    ...(source ? { source: { path: source.file, sha256: source.sha256 } } : {}) } as Parameters<typeof blenderScriptSpec>[0]["inputs"];
  return blenderScriptSpec({ assetId: animalKey(entry.animal), blenderVersion: recipe.blenderVersion, inputs, output: `${entry.animal}.glb`,
    arguments: { schemaVersion: 1, animal: entry.animal, textureSize: entry.textureSize, bakeSamples: 8 }, reproducibility: "approximate" }); // a few baked texels may differ by some levels between runs (skinned_bake.py)
}

export function createZooGaitsSpec(animal: (typeof ZOO_GAITED)[number]["animal"], recipe: Recipe, own: Record<keyof typeof ZOO_RECIPE, { file: string; sha256: string }>) {
  const inputs = { ...Object.fromEntries(Object.entries({ ...own, rig: recipe.modules.rig!, clips: recipe.modules.clips! }).map(([input, { file, sha256 }]) => [input, { path: file, sha256 }])),
    gaits: { path: recipe.gaits.file, sha256: recipe.gaits.sha256 } } as Parameters<typeof blenderScriptSpec>[0]["inputs"];
  return blenderScriptSpec({ assetId: `zoo.animal.${animal}.${ZOO_GAITS_VARIANT}`, blenderVersion: recipe.blenderVersion, inputs, output: `${animal}.glb`, arguments: { schemaVersion: 1, animal } });
}

/** Where the clips come from: every one is the kit's own. */
const SOURCES: AnimalCatalogue["sources"] = {
  "animal-animations": { title: "Original: gait tables and behaviours of the animal animation kit", licence: "original", url: "https://github.com/moritzbrantner/asset-tooling/blob/main/docs/animal-animations.md" },
};

/** Blender writes a zero tangent where the tangents round a vertex cancel out (a fold in the wool): give it one across its normal. */
async function withWholeTangents(root: string, glb: AssetRef): Promise<AssetRef> {
  const io = new NodeIO(), document = await io.readBinary(new Uint8Array(await resolveAssetObject(root, glb)));
  let mended = 0;
  for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
    const tangent = primitive.getAttribute("TANGENT"), normal = primitive.getAttribute("NORMAL");
    if (!tangent || !normal) continue;
    const t = [0, 0, 0, 0], n = [0, 0, 0];
    for (let i = 0; i < tangent.getCount(); i += 1) {
      tangent.getElement(i, t);
      if (Math.hypot(t[0]!, t[1]!, t[2]!) > 0.5) continue;
      normal.getElement(i, n);
      const across = Math.abs(n[1]!) < 0.9 ? [n[2]!, 0, -n[0]!] : [0, -n[2]!, n[1]!], long = Math.hypot(...across);
      tangent.setElement(i, [across[0]! / long, across[1]! / long, across[2]! / long, 1]);
      mended += 1;
    }
  }
  return mended ? (await storeAssetObject(root, { bytes: await io.writeBinary(document), kind: glb.kind, mediaType: "model/gltf-binary" })).asset : glb;
}

/** Run `work` over `items`, `jobs` at a time, keeping their order. */
async function pooled<T, R>(items: readonly T[], jobs: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(jobs, items.length)) }, async () => { while (next < items.length) { const at = next++; out[at] = await work(items[at]!); } }));
  return out;
}

/** One GLB per animal (meshopt, KTX2 inside) with its catalogue beside it, and the index a browser game picks from. The release publishes them beside the tar. */
async function writeDownloads(root: string, animals: readonly { key: string; variant: string; name: string; label: string; catalogue: AnimalCatalogue; asset: AssetRef }[], log: (line: string) => void) {
  const out = path.join(root, "downloads"), io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder }), entries = [];
  await MeshoptEncoder.ready;
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  for (const { key, variant, name, label, catalogue, asset } of animals) {
    const document = (await io.readBinary(new Uint8Array(await resolveAssetObject(root, asset)))).setLogger(new Logger(Logger.Verbosity.WARN));
    await document.transform(meshopt({ encoder: MeshoptEncoder, level: "high" }));
    const bytes = await io.writeBinary(document), files = [`${key}.${variant}.glb`, `${key}.${variant}.${ANIMATION_CATALOGUE_ATTACHMENT}.json`];
    await writeFile(path.join(out, files[0]!), bytes);
    await writeFile(path.join(out, files[1]!), `${canonicalJson(catalogue as never)}\n`);
    entries.push({ key, variant, name, label, files, textures: [], bytes: bytes.byteLength, animations: catalogue.clips.map((clip) => ({ name: clip.name, durationSeconds: clip.seconds })) });
  }
  log(`${entries.length} downloads, ${(entries.reduce((sum, { bytes }) => sum + bytes, 0) / 1e6).toFixed(1)} MB`);
  await writeFile(path.join(out, `${ANIMAL_RELEASE}.index.json`), `${canonicalJson({
    schema: DOWNLOAD_INDEX_SCHEMA, release: ANIMAL_RELEASE,
    decoders: { mesh: "EXT_meshopt_compression and KHR_mesh_quantization (three.js: GLTFLoader.setMeshoptDecoder(MeshoptDecoder))", textures: "KHR_texture_basisu (three.js: GLTFLoader.setKTX2Loader(...)); the tar holds the same entries with plain meshes" }, entries,
  } as never)}\n`);
}

export async function buildAnimalAnimations({ outDir, only, log = () => {} }: { outDir: string; only?: readonly string[]; log?: (line: string) => void }) {
  const root = path.resolve(outDir);
  await mkdir(root, { recursive: true });
  const read = async (file: string) => JSON.parse(await readFile(path.join(ROOT, file), "utf8"));
  const [providers, sources, storage] = await Promise.all(["catalog/providers.json", "catalog/sources.json", "catalog/storage.json"].map(read));
  const catalog = createAssetCatalog({ providers: providers.providers, sources: sources.sources });
  const recipe = await animalRecipe();
  const chosen = ANIMALS.filter(({ animal }) => !only || only.includes(animal)), cartoons = ZOO_GAITED.filter(({ animal }) => !only || only.includes(`zoo-${animal}`));
  if (!(chosen.length + cartoons.length) || (only && chosen.length + cartoons.length !== only.length)) throw new Error(`no such animals: ${only?.join(", ")}`);
  const fetched = new Map<string, AssetRef>();
  for (const { sourceId } of chosen) if (sourceId && !fetched.has(sourceId)) fetched.set(sourceId, (await importAssetCatalogStorageSource({ catalog, storage, sourceId, storageRoot: ROOT, objectStoreRoot: root })).asset as AssetRef);
  const jobs = Number(process.env.ANIMAL_BUILD_JOBS) || Math.min(6, Math.max(1, Math.floor(os.availableParallelism() / 2)));
  const files = Object.fromEntries([...Object.values(recipe.modules), recipe.gaits].map(({ file, bytes }) => [file, bytes]));
  const real = await pooled(chosen, jobs, async (entry) => {
    const source = entry.sourceId ? fetched.get(entry.sourceId)! : null;
    const file = entry.sourceId ? `source.${entry.sourceId.endsWith("-blend") ? "blend" : "glb"}` : null;
    log(`make ${animalKey(entry.animal)}${entry.sourceId ? ` from ${entry.sourceId}` : ""}`);
    const { glb, observations } = await runBlenderRecipe(root, {
      workspace: path.join(root, "animals", entry.animal), files: { ...files, ...(source ? { [file!]: await resolveAssetObject(root, source) } : {}) },
      spec: createAnimalSpec(entry, recipe, source ? { file: file!, sha256: source.sha256 } : null),
    });
    const asset = single(await executeGltfProductionImportOperation(root, { inputs: { source: await withWholeTangents(root, glb) }, parameters: { policy: POLICY } }));
    const document = await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, asset)));
    const facts = observations as unknown as AnimalObservations;
    const measured = measureAnimal(document, facts);
    const key: string = animalKey(entry.animal), variant = "default";
    const catalogue = animalCatalogue({ entry: `${key}/${variant}`, facts, measured, kit: ANIMAL_RELEASE, sources: SOURCES });
    return { key, variant, name: entry.animal as string, label: entry.label as string, textureSize: entry.textureSize as number, sourceId: entry.sourceId as string | null, source, asset, document, facts, measured, catalogue };
  });
  const own = Object.fromEntries(await Promise.all(Object.entries(ZOO_RECIPE).map(async ([input, file]) => [input, { file, ...(await readBlenderRecipeSource(file)) }] as const))) as Record<keyof typeof ZOO_RECIPE, { file: string; bytes: Buffer; sha256: string }>;
  const drawn = await pooled(cartoons, jobs, async ({ animal, label }) => {
    log(`make zoo.animal.${animal}/${ZOO_GAITS_VARIANT}`);
    const { glb, observations } = await runBlenderRecipe(root, {
      workspace: path.join(root, "animals", `zoo-${animal}`), spec: createZooGaitsSpec(animal, recipe, own),
      files: Object.fromEntries([...Object.values(own), recipe.modules.rig!, recipe.modules.clips!, recipe.gaits].map(({ file, bytes }) => [file, bytes])),
    });
    const asset = single(await executeGltfProductionImportOperation(root, { inputs: { source: glb }, parameters: { policy: POLICY } }));
    const document = await new NodeIO().readBinary(new Uint8Array(await resolveAssetObject(root, asset)));
    assertQuadrupedRigid(document, `zoo.animal.${animal}/${ZOO_GAITS_VARIANT}`);
    const facts = observations as unknown as AnimalObservations, measured = measureAnimal(document, facts), key = `zoo.animal.${animal}`;
    const catalogue = animalCatalogue({ entry: `${key}/${ZOO_GAITS_VARIANT}`, facts, measured, kit: ANIMAL_RELEASE, sources: SOURCES });
    return { key, variant: ZOO_GAITS_VARIANT as string, name: `zoo-${animal}`, label: label as string, textureSize: 0, sourceId: null, source: null, asset, document, facts, measured, catalogue };
  });
  const built = [...real, ...drawn];
  const problems = built.flatMap(({ measured }) => Object.values(measured).flatMap((clip) => clip.problems));
  if (problems.length) throw new Error(`a viewer would notice:\n${problems.join("\n")}`);

  log("encode the textures");
  const delivered = await ktx2Assets(root, ANIMAL_RELEASE, built.map(({ asset }) => asset));
  const descriptor = {
    schema: ANIMAL_DESCRIPTOR_SCHEMA, units: "metre", up: "+Y", facing: "+Z", handedness: "right", origin: "footprint-ground-center",
    placement: "Rigged animals with their clips. The consumer owns where they go, how fast, what they do and their collision; nothing here implies it.",
    rootMotion: "in place: a gait's travel.metresPerSecond, or a clip's root rows, say how the consumer moves the root",
    limits: { slideMetres: "0.003 + 0.004 x hip height, twice that for contacts under 0.2 s", speedShare: ANIMAL_LIMITS.speedShare, seamDegrees: ANIMAL_LIMITS.seamDegrees },
    gaits: JSON.parse(Buffer.from(recipe.gaits.bytes).toString("utf8")).sources,
    animals: built.map(({ key, variant, name, label, textureSize, sourceId, source, document, facts, measured }) => ({
      key, variant, animal: name, label, ...(facts.facing ? { facing: facts.facing } : {}), profile: facts.profile, heightMetres: facts.height, hipHeightMetres: facts.hipHeight, ...(facts.massKg === undefined ? {} : { massKg: facts.massKg }),
      triangles: documentTriangles(document), joints: facts.joints.length, textureSize, ...(facts.sockets ? { sockets: facts.sockets } : {}), animations: Object.keys(facts.clips),
      worstSlideMetres: +Math.max(...Object.values(measured).map((clip) => clip.slideMetres)).toFixed(4),
      provenance: source ? { catalogSource: sourceId, license: "CC0-1.0", source, clips: "original" } : { authored: "original scripted model, rig and clips", license: "original" },
    })),
    recipe: Object.fromEntries([...Object.values(recipe.modules), ...Object.values(own), recipe.gaits].map(({ file, sha256 }) => [`adapters/blender/${file}`, sha256])),
  };
  const descriptorBytes = Buffer.from(`${canonicalJson(descriptor)}\n`);
  await writeFile(path.join(root, ANIMAL_DESCRIPTOR_FILE), descriptorBytes);
  const attach = async (bytes: Buffer, schema: string) => (await storeAssetObject(root, { bytes, kind: "descriptor", mediaType: "application/json", metadata: { schema } })).asset;
  const attachments = [await attach(descriptorBytes, ANIMAL_DESCRIPTOR_SCHEMA)];
  await mkdir(path.join(root, "catalogues"), { recursive: true });
  for (const { name, catalogue } of built) {
    const bytes = Buffer.from(`${canonicalJson(catalogue)}\n`);
    await writeFile(path.join(root, "catalogues", `${name}.json`), bytes);
    attachments.push(await attach(bytes, catalogue.schema));
  }
  const packed = await exportKitBundle(root, { tarName: ANIMAL_TAR_NAME, log, invocation: {
    parameters: { profile: GLTF_RESOURCES_BUNDLE_PROFILE, assets: built.map(({ key, variant }, index) => ({ key, variant,
      attachments: [...(index === 0 ? [{ name: ANIMAL_DESCRIPTOR_ATTACHMENT }] : []), { name: ANIMATION_CATALOGUE_ATTACHMENT }] })) },
    inputs: { assets: delivered, attachments },
  } });
  const lineage = { release: ANIMAL_RELEASE, recipe: { ...descriptor.recipe, blenderVersion: recipe.blenderVersion },
    animals: Object.fromEntries(built.map(({ key, variant, name, sourceId, source, asset, facts }) => [name, { key, variant, catalogSource: sourceId, source, imported: asset, observations: facts }])) };
  await writeDownloads(root, built.map(({ key, variant, name, label, catalogue }, i) => ({ key, variant, name, label, catalogue, asset: delivered[i]! })), log);
  return { ...packed, descriptor, lineage, built, delivered };
}

if (import.meta.main) {
  const at = process.argv.indexOf("--only");
  const only = at < 0 ? undefined : process.argv.splice(at, 2)[1]?.split(",");
  await runKitCli("scripts/build-animal-animations.ts", "animals", (options) => buildAnimalAnimations({ ...options, only }), { extraUsage: " [--only <animal>,<animal>]" });
}
