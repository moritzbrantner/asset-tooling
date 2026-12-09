// Octahedral impostors (#1060, docs/impostors.md): the registered operation, its parameters, the layout it describes
// and the species manifests' `impostor.*`, without Blender (test/blender/recipes/impostor.test.ts bakes one).
import test from "node:test";
import assert from "node:assert/strict";
import { readBlenderRecipeSource } from "../src/blender-recipe-source.js";
import {
  IMPOSTOR_OPERATIONS, OCTAHEDRAL_IMPOSTOR_SCHEMA, createOctahedralImpostorRegistration, impostorWorkflowEntries, normalizeOctahedralImpostorParameters,
  octahedralImpostorDescriptor,
} from "../src/impostor.js";
import { BUILD_PARAMETER_GROUPS, buildParameters, editsFor, recipePieceInput, resolveRecipePiece } from "../src/recipe-manifest.js";
import { PINE_PIECES, pineImpostorParameters, readPinesManifest } from "../scripts/build-greyhaven-pines.ts";
import { TREE_PIECES, readTreesManifest, treeImpostorParameters } from "../scripts/build-greyhaven-trees.ts";

test("the bake is one registered operation on GLBs, in workflow-editor's palette", async () => {
  assert.deepEqual(IMPOSTOR_OPERATIONS.map((operation) => `${operation.id}@${operation.version}`), ["mesh.impostor.octahedral@1"]);
  const [operation] = IMPOSTOR_OPERATIONS;
  assert.deepEqual([operation!.inputs.map((port) => port.id), operation!.outputs.map((port) => port.id)], [["mesh"], ["impostor"]]);
  assert.ok([...operation!.inputs, ...operation!.outputs].every((port) => port.mediaTypes.join() === "model/gltf-binary"));
  assert.equal((operation!.parameterSchema as { additionalProperties: boolean }).additionalProperties, false);
  const { templates, registrations } = await impostorWorkflowEntries();
  assert.equal(templates.length, 1);
  assert.equal(registrations[0]!.operation.id, "mesh.impostor.octahedral");
  // The build identity names lod_impostor.py and the Blender release, so a change to either rebakes.
  const recipe = await readBlenderRecipeSource("lod_impostor.py");
  assert.deepEqual((await createOctahedralImpostorRegistration()).implementation,
    { id: "asset-tooling.impostor", version: "1", recipe: "lod-impostor-octahedral-v1", blender: recipe.blenderVersion, script: recipe.sha256 });
});

test("parameters are checked and their defaults filled, so the build identity never depends on omission", () => {
  assert.deepEqual(normalizeOctahedralImpostorParameters({}), { layout: "hemi-octahedral", frames: 16, cell: 32, samples: 16, dilate: 4, translucency: 1, material: "Impostor" });
  assert.equal(normalizeOctahedralImpostorParameters({ layout: "octahedral", frames: 8, cell: 64 }).layout, "octahedral");
  for (const [parameters, pattern] of [
    [{ frames: 12 }, /frames/], [{ cell: 48 }, /cell/], [{ frames: 32, cell: 256 }, /4096/], [{ layout: "billboard" }, /layout/],
    [{ translucency: 2 }, /translucency/], [{ samples: 0 }, /samples/], [{ planes: 4 }, /no parameter 'planes'/],
  ] as const) assert.throws(() => normalizeOctahedralImpostorParameters(parameters), pattern);
});

test("the descriptor names the layout, the sphere, the depth range and every map", () => {
  const descriptor = octahedralImpostorDescriptor({ layout: "hemi-octahedral", frames: 16, frameSize: 32, atlasSize: 512, center: [0, 6, 0.5], radius: 7.2 });
  assert.equal(descriptor.schema, OCTAHEDRAL_IMPOSTOR_SCHEMA);
  assert.deepEqual(descriptor.depthRange, [-7.2, 7.2]);
  assert.deepEqual(Object.fromEntries(Object.entries(descriptor.maps).map(([name, map]) => [name, `${map.texture}.${map.channels}`])), {
    albedo: "baseColorTexture.rgb a", normal: "normalTexture.rgb", depth: "normalTexture.a", translucency: "metallicRoughnessTexture.r",
  });
  assert.match(descriptor.view, /x = \(u \+ v\) \/ 2, z = \(u - v\) \/ 2, y = 1 - \|x\| - \|z\|/);
  assert.throws(() => octahedralImpostorDescriptor({ layout: "sphere", frames: 8, frameSize: 32, atlasSize: 256, center: [0, 0, 0], radius: 1 }), /layout/);
});

test("the species carry their impostor's parameters, which the recipe never reads", async () => {
  assert.deepEqual(BUILD_PARAMETER_GROUPS, ["impostor"]);
  const trees = await readTreesManifest(), pines = await readPinesManifest();
  // The small trees, under 20 px where the impostor takes over, take 16 px views; the others the default 32 px.
  const small = ["oak-young", "beech-young", "sapling", "spruce-young", "pine-sapling"];
  for (const piece of TREE_PIECES) {
    const resolved = resolveRecipePiece(trees, piece);
    const cell = small.includes(piece) ? 16 : 32;
    assert.deepEqual(buildParameters(resolved, "impostor"), { cell, frames: 16, translucency: 1 }, piece);
    assert.deepEqual(treeImpostorParameters(trees, piece), { cell, frames: 16, translucency: 1, layout: "hemi-octahedral", material: "Greyhaven_Trees_Impostor" });
    normalizeOctahedralImpostorParameters(treeImpostorParameters(trees, piece));
    // The recipe's input leaves them out: an edit to them reruns the impostor, not the tree.
    const input = JSON.parse(new TextDecoder().decode(recipePieceInput(resolved)));
    assert.ok(Object.keys(input.params).every((key) => !key.startsWith("impostor.")), piece);
    assert.ok(Object.keys(input.params).length > 0, piece);
  }
  for (const piece of PINE_PIECES) {
    const resolved = resolveRecipePiece(pines, piece);
    if (piece === "needle-litter") {
      assert.deepEqual(buildParameters(resolved, "impostor"), {}, "the litter has no impostor");
      continue;
    }
    // A view is about the tree's size on screen at 450 m: the giants and the pole spruce (50 to 90 px) take 8 views of
    // 64 px, the young and the sapling (under 20 px) 16 of 16 px, the rest 16 of 32 px.
    const big = ["spruce-giant", "silver-fir-giant", "scots-pine-giant", "spruce-pole"].includes(piece);
    const { frames, cell } = normalizeOctahedralImpostorParameters(pineImpostorParameters(pines, piece));
    assert.deepEqual([frames, cell], big ? [8, 64] : [16, small.includes(piece) ? 16 : 32], piece);
    assert.ok(!new TextDecoder().decode(recipePieceInput(resolved)).includes("impostor."), piece);
  }
  // A component build never hands them to the recipe's stages either.
  assert.deepEqual(editsFor(trees, { "impostor.cell": 64, "grow.cards": 900 }, "assembly"), { "grow.cards": 900 });
});
