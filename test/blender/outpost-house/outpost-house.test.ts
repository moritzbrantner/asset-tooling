// The Outpost house family built as components (#1004, docs/outpost-house-recipe.md): the kit's own recipe still
// lays the compositions the family's composer reproduces and the module geometry the family's modules carry; one
// variant builds cold within its budgets, with a LOD chain that meets the kit policy, every face textured and on UVs;
// the edit sequence keeps the structure under material edits, reruns the plan's dependants under structural ones and
// keeps preserved modules by their evidence. Skips unless ASSET_TOOLING_BLENDER names the pinned Blender (with
// BLENDER_TESTS=1); it reads the authored .blend (suite.json).
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import test from "node:test";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { resolveAssetObject, runAssetOperation } from "../../../src/asset-store.ts";
import { createAssetOperationWorkflowExecutor, createAssetOperationWorkflowNodeTemplate } from "../../../src/workflow-operations.js";
import { readAuthoredBlenderSource, readBlenderRecipeSource } from "../../../src/blender-recipe-source.ts";
import { runBlenderRecipe } from "../../../src/blender-recipe-run.ts";
import { canonicalJson } from "../../../src/canonical.ts";
import { checkLodChain } from "../../../src/kit-lod-policy.ts";
import { OUTPOST_GEOMETRY, createOutpostAssetSpec } from "../../../scripts/build-outpost-kit.ts";
import { HOUSE_BUDGETS, HOUSE_LEVELS, buildOutpostHouse, outpostHouseStages } from "../../../scripts/outpost-house-components.ts";
import { editSequence } from "../../../scripts/build-outpost-house.ts";

const skip = process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to the pinned Blender and BLENDER_TESTS=1";
const io = () => new NodeIO().registerExtensions(ALL_EXTENSIONS);

/** One run of the kit's own recipe (adapters/blender/outpost.py), as scripts/build-outpost-kit.ts runs it. */
async function kitPart(root: string, part: string) {
  const source = await readBlenderRecipeSource("outpost.py"), common = await readBlenderRecipeSource("kit_common.py"), kit = await readAuthoredBlenderSource(OUTPOST_GEOMETRY);
  return runBlenderRecipe(root, {
    workspace: path.join(root, "kit", part), files: { "outpost.py": source.bytes, "kit_common.py": common.bytes, "outpost-kit.blend": kit.bytes },
    spec: createOutpostAssetSpec({ part: part as never, scriptSha256: source.sha256, commonSha256: common.sha256, kitSha256: kit.sha256, blenderVersion: source.blenderVersion }),
  });
}

/** Per primitive, in order: its material's name and every attribute and the indices. */
async function primitives(bytes: Uint8Array) {
  const document = await io().readBinary(bytes);
  return document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives()).map((primitive) => ({
    material: primitive.getMaterial()?.getName() ?? null,
    arrays: Object.fromEntries([["indices", Array.from(primitive.getIndices()!.getArray()!)], ...primitive.listSemantics().map((s) => [s, Array.from(primitive.getAttribute(s)!.getArray()!)])]),
  }));
}

test("the family reproduces the kit's compositions and carries the kit's module geometry", { skip, timeout: 600_000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "outpost-house-kit-"));
  try {
    const fixture = JSON.parse(await readFile(new URL("../../fixtures/outpost-house/kit-compositions.json", import.meta.url), "utf8")).compositions;
    const wall = await kitPart(root, "wall");
    for (const name of ["house", "smithy", "farmhouse"]) {
      const live = wall.observations.compositions[name];
      assert.equal(canonicalJson({ footprint: live.footprint, items: live.items, foundations: live.foundations, steps: live.steps }), canonicalJson(fixture[name]),
        `${name}: the kit's live composition is the fixture test/outpost-house-recipe.test.ts checks the family's composer against`);
    }
    // A module component is the kit's module with untextured placeholders: the same faces, vertices, UVs, normals and
    // tangents, its stone coursed and its roof tiles numbered alike.
    const house = await buildOutpostHouse(root, { variant: "long-house" }, {});
    for (const part of ["wall-window", "roof", "chimney"]) {
      const kit = await primitives(new Uint8Array(await resolveAssetObject(root, (await kitPart(root, part)).glb)));
      const own = await primitives(new Uint8Array(await resolveAssetObject(root, house.outputs[`module.${part}`]!)));
      assert.equal(own.length, kit.length, part);
      own.forEach((primitive, index) => {
        assert.equal(primitive.material, kit[index]!.material, `${part} #${index}: the placeholder is named as the kit's pristine material`);
        assert.equal(canonicalJson(primitive.arrays), canonicalJson(kit[index]!.arrays), `${part} #${index}: the kit's geometry`);
      });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a variant builds within its budgets, its chain meets the kit policy, every face textured on UVs", { skip, timeout: 900_000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "outpost-house-variant-"));
  try {
    const build = await buildOutpostHouse(root, { variant: "hall-house", key: "outpost.house.hall-house" });
    assert.equal(build.totals.reused, 0);
    const descriptor = JSON.parse((await resolveAssetObject(root, build.outputs.descriptor!)).toString("utf8"));
    const model = Bun.spawnSync([process.execPath, "scripts/build-outpost-house.ts", "model", "--out", root], {
      cwd: path.join(import.meta.dir, "../../.."),
      stdin: Buffer.from(JSON.stringify({ variant: "hall-house" })), stdout: "pipe", stderr: "pipe",
    });
    assert.equal(model.exitCode, 0, model.stderr.toString());
    const preview = JSON.parse(model.stdout.toString());
    assert.deepEqual(preview.executed, []);
    assert.ok(preview.reused.includes("assembly.lod0"));
    assert.equal(preview.sha256, build.outputs["assembly.lod0"]!.sha256);
    assert.equal(preview.byteLength, build.outputs["assembly.lod0"]!.byteLength);
    assert.deepEqual(await readFile(preview.path), await resolveAssetObject(root, build.outputs["assembly.lod0"]!));
    assert.deepEqual(preview.plan, JSON.parse((await resolveAssetObject(root, build.outputs.plan!)).toString("utf8")));
    assert.equal(preview.triangles, descriptor.levels[0].triangles);
    assert.deepEqual(preview.materials, descriptor.levels[0].materials);
    assert.equal(preview.blenderVersion, build.record.components.materials!.implementation.blenderVersion);
    if (preview.producerRevision !== null) assert.match(preview.producerRevision, /^[0-9a-f]{40,64}$/);
    assert.deepEqual(checkLodChain(descriptor.lodChain, { impostor: "required" }), []);
    assert.deepEqual(descriptor.lodChain.levels.map((level: { level: string }) => level.level), [...HOUSE_LEVELS]);
    for (const [name, { value, max }] of Object.entries(descriptor.budgets as Record<string, { value: number; max: number }>)) assert.ok(value <= max, `${name} ${value} <= ${max}`);
    assert.equal(descriptor.budgets.lod0Triangles.max, HOUSE_BUDGETS.lod0Triangles);
    assert.equal(descriptor.items.filter((item: { variant: string }) => item.variant === "slate").length, 7, "the slate roofing on the five roof sections and two verges");
    assert.equal(descriptor.doorway, "open");
    assert.ok(!descriptor.items.some((item: { key: string }) => item.key === "outpost.kit.door"), "an open doorway hangs no leaf");
    // The open doorway hangs no leaf, so nothing draws the iron of its straps.
    const library = ["outpost-glass", "outpost-plaster", "outpost-slate", "outpost-soot", "outpost-stone", "outpost-timber", "outpost-wood"];
    const expected: Record<string, string[]> = { lod0: library, lod1: library, lod2: ["outpost-far"], lod3: ["outpost-far"], impostor: ["outpost-impostor", "outpost-slate"] };
    for (const level of HOUSE_LEVELS) {
      const document = await io().readBinary(new Uint8Array(await resolveAssetObject(root, build.outputs[`assembly.${level}`]!)));
      const materials = document.getRoot().listMaterials();
      assert.deepEqual(materials.map((m) => m.getName()).sort(), expected[level], `${level}: its materials are the library's (closure)`);
      for (const material of materials) if (!["outpost-glass", "outpost-iron", "outpost-soot"].includes(material.getName())) assert.ok(material.getBaseColorTexture(), `${level}: ${material.getName()} is textured`);
      for (const mesh of document.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
        for (const semantic of ["POSITION", "NORMAL", "TEXCOORD_0", "TANGENT"]) assert.ok(primitive.getAttribute(semantic), `${level}: ${mesh.getName()} has ${semantic}`);
      }
      assert.equal(descriptor.levels.find((l: { level: string }) => l.level === level).triangles, descriptor.lodChain.levels.find((l: { level: string }) => l.level === level).triangles, `${level}: the assembly draws what the chain measured`);
    }
    // A real descriptor node must produce the same descriptor even when the editor changes edge ordering.
    const stage = (await outpostHouseStages({ variant: "hall-house", key: "outpost.house.hall-house" })).find((s) => s.id === "descriptor")!;
    const levels = HOUSE_LEVELS.map((level) => build.outputs[`assembly.${level}`]!);
    const inputs = { plan: build.outputs.plan!, chain: build.outputs.chain!, proxies: build.outputs.proxies!, levels: [...levels].reverse() };
    const reversed = await runAssetOperation(root, stage.registration, { parameters: stage.parameters, inputs });
    assert.deepEqual(reversed.result.outputs.output, build.outputs.descriptor);
    await assert.rejects(runAssetOperation(root, stage.registration, { parameters: stage.parameters, inputs: { ...inputs, levels: [levels[0]!, ...levels.slice(0, 4)] } }), /duplicate level 'lod0'/);
    const executor = createAssetOperationWorkflowExecutor({
      root, registrations: [{ operation: stage.registration.descriptor, execute: stage.registration.execute as never }], onOperationResult: undefined,
    });
    const template = createAssetOperationWorkflowNodeTemplate(stage.registration.descriptor, { parameters: stage.parameters });
    const executed = await executor({ runId: "descriptor-order", node: { id: "descriptor", label: template.label, kind: template.kind, data: template.data }, inputs, workflowInput: {}, context: {} });
    assert.deepEqual(executed.outputs.output, build.outputs.descriptor);
    const proxies = descriptor.collisionProxies as { key: string }[];
    assert.ok(proxies.length >= descriptor.items.length - 1, "every module's proxies, in the house's frame");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("material edits keep the structure, structural edits rerun the plan's dependants, preserved modules are kept", { skip, timeout: 1_200_000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "outpost-house-edits-"));
  try {
    // editSequence checks every step's claims itself and throws on the first it misses.
    const { steps } = await editSequence(root, "gable-house", () => {});
    const byName = Object.fromEntries(steps.map((step) => [step.step as string, step as Record<string, any>]));
    assert.deepEqual(byName.roofing!.executed, ["materials", "far-bake", ...HOUSE_LEVELS.map((level) => `assembly.${level}`), "descriptor"]);
    assert.ok(byName.roofing!.reused.includes("plan") && byName.roofing!.reused.includes("chain") && byName.roofing!.reused.includes("module.wall-window"));
    assert.ok(byName["open doorway"]!.executed.includes("plan") && byName["open doorway"]!.reused.includes("materials"));
    assert.equal(byName.undo!.totals.executed, 0);
    assert.ok(byName["paint, modules preserved, cache cleared"]!.preserved.length > 10);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
