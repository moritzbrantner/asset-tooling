// Recipe parameter manifests (#1042, docs/recipe-manifests.md), with no Blender: the trees' and pines' manifests and
// their fail-closed validation with JSON paths, each piece's own parameter list, the resolved piece a run declares,
// edits routed by component ownership, the parameter listing command, and the gate's cache isolation over every run of
// both kits: an unchanged manifest gives every run the same spec, an edit to one species changes that species' runs
// and no other's. test/blender/recipe-manifests runs it through Blender and counts executed and reused runs.
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { access, readFile } from "node:fs/promises";
import { test } from "bun:test";
import { canonicalJson } from "../src/canonical.ts";
import {
  RECIPE_PIECE_SCHEMA, editsFor, recipeParameters, recipePieceInput, resolveRecipePiece, validateRecipeManifest, type RecipeManifest,
} from "../src/recipe-manifest.ts";
import {
  TREE_INDIVIDUALS, TREE_PIECES, buildGreyhavenTrees, greyhavenTreeRuns, readTreesManifest, validateTreesManifest,
} from "../scripts/build-greyhaven-trees.ts";
import { PINE_PIECES, buildGreyhavenPines, greyhavenPineRuns, readPinesManifest, validatePinesManifest } from "../scripts/build-greyhaven-pines.ts";
import { TREE_SEED_GROUPS } from "../scripts/greyhaven-tree-components.ts";

const read = async (name: string) => JSON.parse(await readFile(new URL(`../assets/recipes/${name}.json`, import.meta.url), "utf8"));
const treesValue = await read("greyhaven-trees"), pinesValue = await read("greyhaven-pines");
const trees = await readTreesManifest(), pines = await readPinesManifest();
const edit = (value: unknown, change: (copy: any) => void) => { const copy = structuredClone(value); change(copy); return copy; };
const TREE_HASHES = {
  scriptSha256: "a".repeat(64), lodSha256: "b".repeat(64), barkSha256: "c".repeat(64), barkNormalSha256: "d".repeat(64), growthSha256: "e".repeat(64), woodSha256: "f".repeat(64),
};
const PINE_HASHES = { script: "a", trees: "b", conifer: "c", lod: "d", bark: "e", barkNormal: "f", needles: "1", needleAlpha: "2" };
const pineHashes = Object.fromEntries(Object.entries(PINE_HASHES).map(([k, v]) => [k, v.repeat(64)])) as typeof PINE_HASHES;
/** The runs whose spec (and so cache key) differs between two manifests, as `<key>#<variant>`. */
function changedRuns(kit: "trees" | "pines", before: unknown, after: unknown) {
  const runs = (value: unknown) => kit === "trees"
    ? greyhavenTreeRuns(validateTreesManifest(value), TREE_HASHES, "5.2.2")
    : greyhavenPineRuns(validatePinesManifest(value), pineHashes, "5.2.2");
  const [a, b] = [runs(before), runs(after)];
  assert.deepEqual(a.map((run) => `${run.key}#${run.variant}`), b.map((run) => `${run.key}#${run.variant}`));
  return a.filter((run, index) => canonicalJson(run.spec as never) !== canonicalJson(b[index]!.spec as never)).map((run) => `${run.key}#${run.variant}`);
}

test("the trees' and pines' manifests declare every species with its own parameter list", () => {
  assert.deepEqual(Object.keys(trees.pieces), [...TREE_PIECES]);
  assert.deepEqual(Object.keys(pines.pieces), [...PINE_PIECES]);
  const listing = recipeParameters(trees);
  assert.equal(listing.schema, "recipe-parameters-v1");
  const keys = (piece: string, from = listing) => from.pieces[piece]!.parameters.map((spec) => spec.key);
  // A grown crown reads its growth and palette, a bare snag its broken limbs and second branch level, never the other's.
  assert.ok(keys("alder").includes("grow.cards") && !keys("alder").includes("broken") && !keys("alder").some((key) => key.startsWith("branches.")));
  assert.ok(keys("dead-oak").includes("branches.count") && keys("dead-oak").includes("broken") && !keys("dead-oak").some((key) => key.startsWith("grow.")));
  // A simulated tree (#1039) reads its growth model, its wood and a grown crown's cards and palette, but no scaffold,
  // envelope or space colonization; no other form reads the growth model.
  assert.ok(keys("oak").includes("growth.apical") && keys("oak").includes("wood.collar") && keys("oak").includes("grow.cards"));
  assert.ok(!keys("oak").some((key) => key.startsWith("limbs.") || key.startsWith("trunk.") && key !== "trunk.radius" || key === "grow.profile" || key === "leader"));
  assert.ok(!keys("alder").some((key) => key.startsWith("growth.") || key.startsWith("wood.")));
  const divergence = (piece: string) => listing.pieces[piece]!.parameters.find((spec) => spec.key === "growth.divergence")?.value;
  assert.equal(divergence("beech"), 180, "the beech's distichous sprays");
  assert.equal(divergence("oak"), 144, "the oak keeps the family's spiral");
  // Values: the piece's own, else the family default; an optional group only where a piece sets it.
  const value = (piece: string, key: string, from = listing) => from.pieces[piece]!.parameters.find((spec) => spec.key === key)?.value;
  assert.equal(value("oak", "grow.cards"), 1250);
  assert.equal(value("beech", "grow.cards"), 1250);
  assert.equal(value("beech", "growth.vigour"), 2, "the beech keeps the family's default");
  assert.equal(value("birch", "twigBark.cell"), "furrowed");
  assert.equal(value("oak", "twigBark.cell"), undefined);
  for (const piece of Object.values(listing.pieces)) for (const spec of piece.parameters) assert.ok(spec.help.length > 20 && spec.label.length > 2, spec.key);
  // The pines: five forms, each with its own crown.
  const conifers = recipeParameters(pines);
  assert.ok(keys("spruce", conifers).includes("crown.whorls") && !keys("spruce", conifers).includes("grow.pads"));
  assert.ok(keys("scots-pine", conifers).includes("grow.pads") && keys("scots-pine", conifers).includes("sway"));
  assert.ok(keys("pine-sapling", conifers).includes("clump.cards"));
  assert.deepEqual(keys("needle-litter", conifers), ["litter.length", "litter.width", "litter.quads", "litter.size"]);
  assert.equal(conifers.pieces["needle-litter"]!.individuals, 1);
  assert.deepEqual(conifers.pieces["needle-litter"]!.levels, [0, 1]);
});

test("the trees' components are the component build's stages, and each parameter names the component that reads it", () => {
  assert.deepEqual(trees.components.map((component) => [component.id, component.stages]), [
    ["structure", ["structure"]], ["bark", ["bark.lod0", "bark.lod1", "bark.lod2"]], ["foliage", ["foliage"]], ["assembly", ["assembly.lod0", "assembly.lod1", "assembly.lod2"]],
  ]);
  assert.deepEqual(trees.seedGroups.map((group) => [group.id, group.components]), [["structure", ["structure", "bark"]], ["foliage", ["foliage", "assembly"]], ["palette", ["assembly"]]]);
  assert.deepEqual(trees.seedGroups.map((group) => group.id), [...TREE_SEED_GROUPS]);
  const owned = (component: string) => trees.parameters.filter((spec) => spec.component === component).map((spec) => spec.key).sort();
  // #139's foliage and palette controls, now descriptors owned by their components.
  assert.deepEqual(owned("foliage"), [
    "foliage.density", "foliage.droop", "foliage.droopVariation", "foliage.spread", "foliage.spreadVariation",
    "grow.card", "grow.cards", "grow.clumpSize", "grow.clumping", "grow.cull", "grow.foliage", "grow.inner", "grow.leaf", "grow.lift", "grow.outward", "grow.roll",
  ]);
  // The impostor (#1060) is baked from the assembled full detail, by the kit build rather than the recipe.
  assert.deepEqual(owned("assembly"), ["grow.hull", "grow.shade", "grow.sun", "impostor.cell", "impostor.frames", "impostor.translucency"]);
  assert.deepEqual(owned("bark"), ["bark.cell", "bark.tint", "grow.tube", "twigBark.cell", "twigBark.radius", "twigBark.tint",
    "wood.adaptivity", "wood.buttress", "wood.collar", "wood.flare", "wood.least", "wood.relief", "wood.reliefAge", "wood.rootRadius", "wood.roots",
    "wood.scar", "wood.tile", "wood.triangles", "wood.voxel"]);
  // The growth model (#1039) is the structure.
  assert.ok(trees.parameters.filter((spec) => spec.key.startsWith("growth.")).every((spec) => spec.component === "structure"));
  // An edit reaches its owner and every component after it, nothing before.
  const set = { height: 11, "bark.tint": "#5a4a3c", "grow.cards": 900, "grow.sun": "#c08a32" };
  assert.deepEqual(Object.keys(editsFor(trees, set, "structure")), ["height"]);
  assert.deepEqual(Object.keys(editsFor(trees, set, "bark")), ["bark.tint", "height"]);
  assert.deepEqual(Object.keys(editsFor(trees, set, "foliage")), ["bark.tint", "grow.cards", "height"]);
  assert.deepEqual(Object.keys(editsFor(trees, set, "assembly")), ["bark.tint", "grow.cards", "grow.sun", "height"]);
  // The pines build no components yet (#1045): none declared, no owners.
  assert.deepEqual([pines.components, pines.seedGroups], [[], []]);
  assert.ok(pines.parameters.every((spec) => spec.component === undefined));
});

test("a run declares its piece, resolved: every value its form reads and its form's settings, no labels or help", () => {
  const resolved = resolveRecipePiece(trees, "alder");
  const input = JSON.parse(new TextDecoder().decode(recipePieceInput(resolved)));
  assert.deepEqual(Object.keys(input).sort(), ["form", "levels", "params", "piece", "recipe", "schema", "seed", "settings", "version"]);
  assert.equal(input.schema, RECIPE_PIECE_SCHEMA);
  assert.deepEqual([input.piece, input.form, input.seed, input.version, input.levels], ["alder", "grown", 5686, 1, [0, 1, 2]]);
  assert.deepEqual(Object.keys(input.params), Object.keys(input.params).sort(), "keys sorted");
  assert.equal(input.params["grow.cards"], 1350);
  assert.equal(input.params["grow.tropism"], 0.05, "a default the alder does not set");
  assert.deepEqual(input.settings["variation.height"], [0.86, 1.12]);
  assert.equal(input.settings["lod1.tube"], 0.045);
  // A simulated oak (#1039): its growth model and wood, its own levels' settings, no grown crown's.
  const oak = resolveRecipePiece(trees, "oak");
  assert.deepEqual([oak.form, oak.params["growth.years"], oak.params["growth.apical"], oak.params["wood.collar"]], ["simulated", 38, 0.44, 1]);
  assert.ok(!("lod1.tube" in oak.settings) && !("variation.lean" in oak.settings) && oak.settings["lod1.wood"] === 0.08);
  // A snag reads neither a grown crown's levels of detail nor its crown.
  const snag = resolveRecipePiece(trees, "dead-oak");
  assert.ok(!("lod1.tube" in snag.settings) && !Object.keys(snag.params).some((key) => key.startsWith("grow.")));
  assert.equal(snag.params["trunk.taper"], 0.35);
  // Edits over the piece, each checked; the resolved bytes never carry a label.
  assert.equal(resolveRecipePiece(trees, "oak", { set: { "grow.cards": 900 } }).params["grow.cards"], 900);
  assert.ok(!new TextDecoder().decode(recipePieceInput(oak)).includes("A broad oak"));
});

test("an invalid manifest fails with the offending JSON path", () => {
  const trees_ = (change: (copy: any) => void, message: RegExp) => assert.throws(() => validateTreesManifest(edit(treesValue, change)), message);
  trees_((m) => { m.colour = "green"; }, /^RecipeManifestError: \$\.colour: is not a known field/);
  trees_((m) => { m.schema = "recipe-manifest-v2"; }, /\$\.schema: must be recipe-manifest-v1/);
  trees_((m) => { m.version = 2; }, /\$\.version: is 2; the recipe builds version 1/);
  trees_((m) => { m.recipe = "greyhaven-pines"; }, /\$\.recipe: must be greyhaven-trees/);
  trees_((m) => { m.pieces.oak.params["grow.cards"] = 6000; }, /\$\.pieces\.oak\.params\['grow\.cards'\]: 6000 is above the maximum 5000/);
  trees_((m) => { m.pieces.oak.params["grow.cards"] = 12.5; }, /\$\.pieces\.oak\.params\['grow\.cards'\]: must be an integer/);
  trees_((m) => { m.pieces.oak.params["grow.bark"] = 1; }, /\$\.pieces\.oak\.params\['grow\.bark'\]: is not a parameter of greyhaven-trees/);
  trees_((m) => { m.pieces.alder.params.broken = true; }, /\$\.pieces\.alder\.params\['broken'\]: is not a parameter of the grown form/);
  trees_((m) => { delete m.pieces.alder.params["grow.base"]; }, /\$\.pieces\.alder\.params\['grow\.base'\]: is required for the grown form and has no default/);
  trees_((m) => { delete m.pieces.birch.params["twigBark.tint"]; }, /\$\.pieces\.birch\.params\['twigBark\.tint'\]: is needed with 'twigBark\.cell'/);
  trees_((m) => { m.pieces.oak.params["bark.cell"] = "flaky"; }, /\$\.pieces\.oak\.params\['bark\.cell'\]: must be one of furrowed, beech, birch/);
  trees_((m) => { m.pieces.oak.params["grow.shade"] = "#1F3D18"; }, /\$\.pieces\.oak\.params\['grow\.shade'\]: must be a lowercase #rrggbb sRGB colour/);
  trees_((m) => { m.pieces.alder.params["limbs.span"] = [1.0, 0.86]; }, /\$\.pieces\.alder\.params\['limbs\.span'\]: must be \[least, most\]: 1 is above 0\.86/);
  trees_((m) => { m.pieces.alder.params["limbs.angle"] = [58.5, 72]; }, /\$\.pieces\.alder\.params\['limbs\.angle'\]\[0\]: must be an integer/);
  trees_((m) => { m.pieces.alder.params["grow.profile"] = [[0, 0.4], [0.6, 1], [0.5, 0.8], [1, 0]]; }, /\$\.pieces\.alder\.params\['grow\.profile'\]\[2\]\[0\]: t must rise from point to point/);
  trees_((m) => { m.pieces.oak.form = "whorled"; }, /\$\.pieces\.oak\.form: must be one of grown, bare, simulated/);
  // A simulated tree's (#1039) growth model and wood, checked as any other piece's values.
  trees_((m) => { m.pieces.oak.params["limbs.count"] = 5; }, /\$\.pieces\.oak\.params\['limbs\.count'\]: is not a parameter of the simulated form/);
  trees_((m) => { m.pieces.oak.params["growth.apical"] = 0.95; }, /\$\.pieces\.oak\.params\['growth\.apical'\]: 0\.95 is above the maximum 0\.9/);
  trees_((m) => { m.pieces.beech.params["growth.years"] = 12.5; }, /\$\.pieces\.beech\.params\['growth\.years'\]: must be an integer/);
  trees_((m) => { m.pieces.alder.params["wood.collar"] = 1; }, /\$\.pieces\.alder\.params\['wood\.collar'\]: is not a parameter of the grown form/);
  trees_((m) => { m.pieces.oak.seed = -1; }, /\$\.pieces\.oak\.seed: must be an integer seed/);
  trees_((m) => { m.parameters.find((p: any) => p.key === "grow.tropism").max = 0.01; }, /\$\.parameters\[\d+\]\.default: 0\.05 is above the maximum 0\.01/);
  trees_((m) => { m.parameters.push({ ...m.parameters[0] }); }, /\$\.parameters\[\d+\]\.key: declares 'height' twice/);
  trees_((m) => { m.parameters[0].component = "crown"; }, /\$\.parameters\[0\]\.component: must be one of structure, bark, foliage, assembly/);
  trees_((m) => { m.seedGroups[0].components = ["roots"]; }, /\$\.seedGroups\[0\]\.components\[0\]: must be one of structure, bark, foliage, assembly/);
  trees_((m) => { m.components[1].after = ["foliage"]; }, /\$\.components\[1\]\.after\[0\]: must name an earlier component/);
  trees_((m) => { m.settings[0].default = [0.86, 2]; }, /\$\.settings\[0\]\.default\[1\]: 2 is above the maximum 1\.5/);
  trees_((m) => { delete m.pieces.sapling; }, /\$\.pieces: must be the kit's pieces .*; missing sapling/);
  trees_((m) => { m.individuals = 4; }, /\$\.individuals: must be 3, the kit's individuals per piece/);
  const pines_ = (change: (copy: any) => void, message: RegExp) => assert.throws(() => validatePinesManifest(edit(pinesValue, change)), message);
  pines_((m) => { m.pieces.spruce.params["crown.shade"] = [0.016, 0.044]; }, /\$\.pieces\.spruce\.params\['crown\.shade'\]: must be three linear values/);
  pines_((m) => { m.pieces.spruce.params["crown.profile"] = null; m.pieces.spruce.params["crown.arms"] = [5, 7.5]; }, /\$\.pieces\.spruce\.params\['crown\.arms'\]\[1\]: must be an integer/);
  pines_((m) => { m.pieces["needle-litter"].params.height = 1; }, /\$\.pieces\.needle-litter\.params\['height'\]: is not a parameter of the litter form/);
  pines_((m) => { m.forms.litter.individuals = 2; }, /\$\.forms\.litter: must give needle-litter the kit's 1 individual/);
  pines_((m) => { m.parameters[0].component = "structure"; }, /\$\.parameters\[0\]\.component: names a component, but the manifest declares none/);
});

test("an invalid manifest fails before Blender starts: nothing is imported, written or run", async () => {
  const outDir = path.join(os.tmpdir(), `recipe-manifest-never-${process.pid}`);
  const invalid = edit(treesValue, (m) => { m.pieces.oak.params["grow.cards"] = 0; });
  await assert.rejects(buildGreyhavenTrees({ outDir, manifest: invalid }), /\$\.pieces\.oak\.params\['grow\.cards'\]: 0 is below the minimum 1/);
  await assert.rejects(buildGreyhavenPines({ outDir, manifest: edit(pinesValue, (m) => { m.pieces.spruce.params["crown.whorls"] = 99; }) }),
    /\$\.pieces\.spruce\.params\['crown\.whorls'\]: 99 is above the maximum 40/);
  await assert.rejects(access(outDir), /ENOENT/, "the build created nothing");
});

test("an unchanged manifest gives every run of both kits the same spec; an edit to one species changes only its runs", () => {
  // Unchanged, or changed only in what no run reads (labels, help, descriptions): no run changes.
  assert.deepEqual(changedRuns("trees", treesValue, structuredClone(treesValue)), []);
  assert.deepEqual(changedRuns("trees", treesValue, edit(treesValue, (m) => {
    m.pieces.oak.label = "English oak"; m.parameters[0].help = "The height the tree is fitted to."; m.description = "Trees.";
  })), []);
  assert.deepEqual(changedRuns("pines", pinesValue, structuredClone(pinesValue)), []);
  // One species: its three individuals' three levels, nothing else (72 runs in all).
  const birch = changedRuns("trees", treesValue, edit(treesValue, (m) => { m.pieces.birch.params["grow.cards"] = 1100; }));
  assert.equal(birch.length, TREE_INDIVIDUALS * 3);
  assert.ok(birch.every((run) => /^greyhaven-trees\.kit\.birch(-\d)?#/.test(run)), birch.join(", "));
  // The same value written as the default (a piece that sets what it would get anyway) changes nothing.
  assert.deepEqual(changedRuns("trees", treesValue, edit(treesValue, (m) => { m.pieces.beech.params["growth.vigour"] = 2.0; })), []);
  // A family default changes every piece that takes it: the oak and beech keep growth.vigour's default; every piece
  // sets its own grow.cards, so its default reruns nothing.
  const defaults = changedRuns("trees", treesValue, edit(treesValue, (m) => { m.parameters.find((p: any) => p.key === "growth.vigour").default = 2.2; }));
  assert.deepEqual([...new Set(defaults.map((run) => run.replace(/^greyhaven-trees\.kit\.|(-\d)?#.*$/g, "")))].sort(), ["beech", "oak"]);
  assert.deepEqual(changedRuns("trees", treesValue, edit(treesValue, (m) => { m.parameters.find((p: any) => p.key === "grow.cards").default = 1400; })), []);
  // A setting reaches the forms that read it: a grown crown's level of detail never reruns the bare snag.
  const lods = changedRuns("trees", treesValue, edit(treesValue, (m) => { m.settings.find((s: any) => s.key === "lod1.tube").default = 0.05; }));
  assert.equal(lods.length, 5 * TREE_INDIVIDUALS * 3);
  assert.ok(!lods.some((run) => /\.(dead-oak|oak|beech)(-\d)?#/.test(run)));
  // A simulated piece (#1039) is known by its wood stage, the run its levels follow from: one per individual.
  const oak = changedRuns("trees", treesValue, edit(treesValue, (m) => { m.pieces.oak.params["growth.apical"] = 0.45; }));
  assert.deepEqual(oak, ["greyhaven-trees.kit.oak#wood", "greyhaven-trees.kit.oak-2#wood", "greyhaven-trees.kit.oak-3#wood"]);
  const growth = changedRuns("trees", treesValue, edit(treesValue, (m) => { m.settings.find((s: any) => s.key === "lod1.wood").default = 0.07; }));
  assert.equal(growth.length, 2 * TREE_INDIVIDUALS);
  // The pines: one species, the litter (one individual, two levels), and the trees' manifest never touches them.
  const spruce = changedRuns("pines", pinesValue, edit(pinesValue, (m) => { m.pieces.spruce.params["crown.cards"] = 1600; }));
  assert.deepEqual(spruce.map((run) => run.replace(/#.*$/, "")).filter((key, index, all) => all.indexOf(key) === index), ["greyhaven-pines.kit.spruce", "greyhaven-pines.kit.spruce-2", "greyhaven-pines.kit.spruce-3"]);
  assert.equal(spruce.length, 9);
  assert.deepEqual(changedRuns("pines", pinesValue, edit(pinesValue, (m) => { m.pieces["needle-litter"].params["litter.quads"] = 12; })),
    ["greyhaven-pines.kit.needle-litter#default", "greyhaven-pines.kit.needle-litter#lod1"]);
});

test("bun scripts/recipe-params.ts lists the recipes and one recipe's parameters as JSON", () => {
  const run = (...args: string[]) => Bun.spawnSync(["bun", "scripts/recipe-params.ts", ...args], { cwd: path.resolve(import.meta.dir, "..") });
  const listed = run();
  assert.equal(listed.exitCode, 0, listed.stderr.toString());
  assert.deepEqual(JSON.parse(listed.stdout.toString()).recipes.map((entry: { recipe: string; path: string }) => [entry.recipe, entry.path]),
    [["greyhaven-pines", "assets/recipes/greyhaven-pines.json"], ["greyhaven-trees", "assets/recipes/greyhaven-trees.json"]]);
  const one = run("greyhaven-trees");
  assert.equal(one.exitCode, 0, one.stderr.toString());
  const listing = JSON.parse(one.stdout.toString());
  assert.equal(canonicalJson(listing), canonicalJson(recipeParameters(trees) as never));
  assert.deepEqual(listing.components.map((component: { stages: string[] }) => component.stages).flat(),
    ["structure", "bark.lod0", "bark.lod1", "bark.lod2", "foliage", "assembly.lod0", "assembly.lod1", "assembly.lod2"]);
  const missing = run("no-such-recipe.json");
  assert.equal(missing.exitCode, 1);
});

test("the published schema names the manifest's fields and kinds", async () => {
  const schema = JSON.parse(await readFile(new URL("../schemas/recipe-manifest-v1.schema.json", import.meta.url), "utf8"));
  for (const value of [treesValue, pinesValue]) assert.deepEqual(Object.keys(value).sort(), [...schema.required].sort());
  assert.deepEqual(Object.keys(schema.properties).sort(), [...schema.required].sort());
  const kinds = schema.$defs.common.properties.kind.enum;
  for (const manifest of [trees, pines] as RecipeManifest[]) for (const spec of [...manifest.parameters, ...manifest.settings]) assert.ok(kinds.includes(spec.kind), spec.key);
  assert.equal(validateRecipeManifest(treesValue).recipe, "greyhaven-trees");
});
