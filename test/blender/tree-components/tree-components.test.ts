// Partial regeneration of a real tree (#139, docs/greyhaven-trees.md#partial-regeneration): the sapling of
// greyhaven_trees.py built as components. With no edits the assemblies are schema 1's GLBs byte for byte; a palette
// edit runs only the assemblies; a bark edit the barks and what reads them; a foliage reseed runs the foliage and the
// assemblies and keeps the structure and bark objects, so the assembled trunk and branches keep their geometry; a
// structure reseed runs everything; an accepted trunk can be preserved across a new cache. Edits are the manifest's
// keys (#1042), routed to the component that owns each and those after it. Skips unless ASSET_TOOLING_BLENDER names
// the pinned Blender (with BLENDER_TESTS=1); it needs the hydrated Quaternius bark and its normal map (suite.json).
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import test from "node:test";
import { resolveAssetObject } from "../../../src/asset-store.ts";
import { readBlenderRecipeSource } from "../../../src/blender-recipe-source.ts";
import { runBlenderRecipe } from "../../../src/blender-recipe-run.ts";
import { stagesWith, type ComponentBuild } from "../../../src/component-builds.ts";
import { sha256Bytes } from "../../../src/hash.ts";
import { createTreeSpec, importTreeBarkSources, readTreesManifest, treeSpecies } from "../../../scripts/build-greyhaven-trees.ts";
import { buildGreyhavenTreeComponents, compareTreePrimitives, normalizeTreeComponentRequest, type TreeComponentRequest } from "../../../scripts/greyhaven-tree-components.ts";

const skip = process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to the pinned Blender and BLENDER_TESTS=1";
const SAPLING: TreeComponentRequest = { piece: "sapling" };
const LEVELS = [0, 1, 2] as const;
const STRUCTURE = ["structure", "bark.lod0", "bark.lod1", "bark.lod2"];
const ASSEMBLIES = ["assembly.lod0", "assembly.lod1", "assembly.lod2"];
/** Which attributes (and the indices) of each material's primitive two builds' assembled `level` share. */
async function compare(root: string, before: ComponentBuild, after: ComponentBuild, level: number) {
  const bytes = async (build: ComponentBuild) => new Uint8Array(await resolveAssetObject(root, build.outputs[`assembly.lod${level}`]!));
  return compareTreePrimitives(await bytes(before), await bytes(after));
}
/** Every attribute identical, but for `changes`. */
const identical = (changes: Record<string, boolean> = {}) => ({
  COLOR_0: true, NORMAL: true, POSITION: true, TANGENT: true, TEXCOORD_0: true, _WIND: true, indices: true, ...changes,
});

test("a tree component request names seed groups and edits the manifest's parameters within their descriptors", async () => {
  const manifest = await readTreesManifest();
  assert.deepEqual(normalizeTreeComponentRequest(manifest, { piece: "alder", seeds: { foliage: 3 } }).seeds, { structure: null, foliage: 3, palette: null });
  assert.deepEqual(normalizeTreeComponentRequest(manifest, { piece: "alder", set: { "grow.cards": 900, "grow.sun": "#c08a32" } }).set, { "grow.cards": 900, "grow.sun": "#c08a32" });
  assert.throws(() => normalizeTreeComponentRequest(manifest, { piece: "alder", set: { "grow.cards": 0 } }), /\$\.request\.set\['grow\.cards'\]: 0 is below the minimum 1/);
  assert.throws(() => normalizeTreeComponentRequest(manifest, { piece: "alder", set: { "grow.sun": "orange" } }), /\$\.request\.set\['grow\.sun'\]: must be a lowercase #rrggbb/);
  assert.throws(() => normalizeTreeComponentRequest(manifest, { piece: "alder", set: { "grow.bark": 1 } }), /is not a parameter of greyhaven-trees/);
  assert.throws(() => normalizeTreeComponentRequest(manifest, { piece: "alder", set: { broken: true } }), /is not a parameter of the grown form/);
  assert.throws(() => normalizeTreeComponentRequest(manifest, { piece: "alder", seeds: { bark: 1 } as never }), /seeds may set only structure, foliage, palette/);
  assert.throws(() => normalizeTreeComponentRequest(manifest, { piece: "dead-oak" as never }), /bare piece, which does not build as components/);
  // The oak and beech grow season by season (#1039) and build no components yet.
  assert.throws(() => normalizeTreeComponentRequest(manifest, { piece: "oak" }), /simulated piece, which does not build as components/);
  assert.throws(() => normalizeTreeComponentRequest(manifest, { piece: "alder", individual: 4 }), /individual/);
});

test("the sapling's components assemble schema 1, and edits rebuild only what depends on them", { skip, timeout: 1_500_000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "tree-components-"));
  try {
    // Schema 1, one run per level: the reference the components must reproduce.
    const script = await readBlenderRecipeSource("greyhaven_trees.py"), lod = await readBlenderRecipeSource("nature_lod.py");
    const barks = await importTreeBarkSources(root);
    const [barkBytes, barkNormalBytes] = [new Uint8Array(await resolveAssetObject(root, barks.bark)), new Uint8Array(await resolveAssetObject(root, barks.barkNormal))];
    const species = treeSpecies(await readTreesManifest(), ["sapling"]).sapling;
    const files = { "greyhaven_trees.py": script.bytes, "nature_lod.py": lod.bytes, "bark.png": barkBytes, "bark-normal.png": barkNormalBytes, "species.json": species.bytes };
    const first = await buildGreyhavenTreeComponents(root, SAPLING);
    assert.deepEqual(stagesWith(first, "executed"), [...STRUCTURE, "foliage", ...ASSEMBLIES]);
    for (const level of LEVELS) {
      const { glb } = await runBlenderRecipe(root, {
        workspace: path.join(root, "schema-1", String(level)), files,
        spec: createTreeSpec({
          piece: "sapling", level, scriptSha256: script.sha256, lodSha256: lod.sha256, barkSha256: sha256Bytes(barkBytes), barkNormalSha256: sha256Bytes(barkNormalBytes),
          speciesSha256: species.sha256, blenderVersion: script.blenderVersion,
        }),
      });
      assert.equal(first.outputs[`assembly.lod${level}`]!.sha256, glb.sha256, `level ${level}: the components assemble schema 1's GLB`);
    }

    // A palette edit: only the three assemblies run. Every attribute of the bark and of the cards keeps its bytes except
    // the leaves' colour (lod2: the hull's, drawn with the bark material in the bark's primitive).
    const recoloured = await buildGreyhavenTreeComponents(root, { ...SAPLING, set: { "grow.sun": "#c9a23e", "grow.shade": "#5a3b12" } });
    assert.deepEqual(stagesWith(recoloured, "executed"), ASSEMBLIES);
    assert.deepEqual(stagesWith(recoloured, "reused"), [...STRUCTURE, "foliage"]);
    for (const level of [0, 1]) {
      assert.deepEqual(await compare(root, first, recoloured, level), { bark: identical(), leaves: identical({ COLOR_0: false }) }, `level ${level}`);
    }
    assert.deepEqual(await compare(root, first, recoloured, 2), { bark: identical({ COLOR_0: false }) }, "lod2: only the hull's colour");

    // A bark edit (#1042: any parameter, by the component that owns it): the barks and everything after them run, the
    // structure is reused; the cards keep their geometry.
    const rebarked = await buildGreyhavenTreeComponents(root, { ...SAPLING, set: { "bark.tint": "#5a4a3c" } });
    assert.deepEqual(stagesWith(rebarked, "executed"), ["bark.lod0", "bark.lod1", "bark.lod2", "foliage", ...ASSEMBLIES]);
    assert.deepEqual(stagesWith(rebarked, "reused"), ["structure"]);
    assert.deepEqual(await compare(root, first, rebarked, 0), { bark: identical({ COLOR_0: false }), leaves: identical() }, "full detail: only the bark's tint");

    // A foliage reseed: the foliage and the assemblies run; the structure and bark components are the same objects, and
    // the assembled trunk and branches keep their geometry, their colour taking the new crown's shade. lod2's bark shares
    // its primitive with the hull and loses the faces the hull hides, so it follows the crown (declared).
    const reseeded = await buildGreyhavenTreeComponents(root, { ...SAPLING, seeds: { foliage: 4242 } });
    assert.deepEqual(stagesWith(reseeded, "executed"), ["foliage", ...ASSEMBLIES]);
    for (const id of STRUCTURE) assert.deepEqual(reseeded.outputs[id], first.outputs[id], `${id} is the same object`);
    for (const level of [0, 1]) {
      const changed = await compare(root, first, reseeded, level);
      assert.deepEqual(changed.bark, identical({ COLOR_0: false }), `level ${level}: the trunk and branches keep their geometry`);
      assert.equal(changed.leaves!.POSITION, false, `level ${level}: new cards`);
    }
    for (const id of ASSEMBLIES) {
      assert.deepEqual(reseeded.record.components[id]!.inputs.structure, first.record.components[id]!.inputs.structure);
    }
    // What each run generated, by the recipe's own counters: the foliage placed cards and cast rays but grew no
    // skeleton or tube (it read the stored ones); an assembly generates none of these.
    const generated = (id: string) => reseeded.stages.find((stage) => stage.id === id)!.observations.generated as Record<string, number>;
    assert.deepEqual({ ...generated("foliage"), lightRays: 0 }, { skeletons: 0, cardSets: 1, barkMeshes: 0, lightRays: 0 });
    assert.ok(generated("foliage").lightRays > 0);
    for (const id of ASSEMBLIES) assert.deepEqual(generated(id), { skeletons: 0, cardSets: 0, barkMeshes: 0, lightRays: 0 }, id);
    assert.ok(reseeded.stages.find((stage) => stage.id === "foliage")!.elements > 0, "the foliage placed cards");
    const crown = reseeded.stages.find((stage) => stage.id === "foliage")!.observations;
    assert.ok(Math.abs(crown.heightDeviation as number) < 0.25, `the reseeded crown's top stays near the species' height (${crown.heightDeviation} m)`);
    assert.equal(reseeded.stages.filter((stage) => STRUCTURE.includes(stage.id)).reduce((sum, stage) => sum + stage.elements + stage.bytesWritten, 0), 0, "nothing of the structure was generated or written");

    // The partial build matches a cold build of the same request.
    const coldRoot = await mkdtemp(path.join(os.tmpdir(), "tree-components-cold-"));
    try {
      const cold = await buildGreyhavenTreeComponents(coldRoot, { ...SAPLING, seeds: { foliage: 4242 } });
      assert.deepEqual(cold.outputs, reseeded.outputs);
      assert.deepEqual(cold.record, reseeded.record);
    } finally { await rm(coldRoot, { recursive: true, force: true }); }

    // A structure reseed changes the skeleton, so everything runs again.
    const regrown = await buildGreyhavenTreeComponents(root, { ...SAPLING, seeds: { structure: 77 } });
    assert.deepEqual(stagesWith(regrown, "executed"), [...STRUCTURE, "foliage", ...ASSEMBLIES]);
    assert.notEqual(regrown.outputs.structure!.sha256, first.outputs.structure!.sha256);

    // Preserving the accepted trunk and branches: with the result cache gone, a foliage reseed neither runs nor looks
    // up the structure and bark, and gives the same tree as before.
    const preserve = Object.fromEntries(STRUCTURE.map((id) => [id, first.record.components[id]!]));
    await rm(path.join(root, ".asset-tooling/cache"), { recursive: true, force: true });
    const kept = await buildGreyhavenTreeComponents(root, { ...SAPLING, seeds: { foliage: 4242 } }, { preserve });
    assert.deepEqual(stagesWith(kept, "preserved"), STRUCTURE);
    assert.deepEqual(stagesWith(kept, "executed"), ["foliage", ...ASSEMBLIES]);
    assert.deepEqual(kept.outputs, reseeded.outputs);
    await assert.rejects(buildGreyhavenTreeComponents(root, { ...SAPLING, seeds: { structure: 5 } }, { preserve }), /cannot preserve component 'structure': this build changes its parameters \(seeds\)/);
    await assert.rejects(buildGreyhavenTreeComponents(root, SAPLING, { preserve: { "bark.lod0": preserve["bark.lod0"]! } }), /comes from structure, which this build would not preserve/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
