// Pilot: procedural wood on settlement crates (docs/procedural-materials.md#pilot-settlement-crates). The opt-in
// `procedural-wood` variant swaps only the wood and timber images of the settlement-props GLBs, keeps triangles,
// UVs, samplers and the timber tint, and rebuilds to the same bytes; the crates' plank faces are laid to whole boards. The build skips unless
// ASSET_TOOLING_BLENDER names Blender 5.2.2.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { SETTLEMENT_VARIANT } from "../../../scripts/build-settlement-props.ts";
import { PILOT_PRESETS, PILOT_PROPS, PILOT_VARIANT, buildProceduralCrates, loadPilotPresets } from "../../../scripts/build-procedural-crates.ts";

test("the pilot presets are 1 m wood tiles at the kit's 512 px per metre", async () => {
  const presets = await loadPilotPresets();
  assert.deepEqual(Object.keys(presets).sort(), ["outpost-timber", "outpost-wood"]);
  for (const preset of Object.values(presets)) assert.deepEqual([preset.family, preset.metresPerTile, preset.size], ["wood", 1, 512]);
});

test("the procedural-wood variant swaps only the crates' wood images and rebuilds to the same bytes", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to Blender 5.2.2 (snap Blender: TMPDIR under $HOME)", timeout: 600_000,
}, async () => {
  const dirs = [await mkdtemp(path.join(os.tmpdir(), "procedural-crates-")), await mkdtemp(path.join(os.tmpdir(), "procedural-crates-"))];
  try {
    const [first, second] = [await buildProceduralCrates({ outDir: dirs[0]! }), await buildProceduralCrates({ outDir: dirs[1]! })];
    assert.deepEqual(second.variants.map((v) => v.glbSha256), first.variants.map((v) => v.glbSha256), "same presets and recipe, same GLB bytes");
    const [current, procedural] = first.variants;
    assert.deepEqual([current!.variant, procedural!.variant], [SETTLEMENT_VARIANT, PILOT_VARIANT]);
    for (const prop of PILOT_PROPS) {
      assert.deepEqual(procedural!.props[prop], current!.props[prop], `${prop}: triangles, draws and materials unchanged`);
      assert.deepEqual(first.swappedMaterials[prop], ["outpost-timber", "outpost-wood"]);
    }
    // Wood and timber no longer share one set: three more 512² KTX2 textures, nothing larger.
    assert.deepEqual([current!.textures, procedural!.textures], [3, 6]);
    assert.deepEqual(procedural!.resolutions, ["512x512"]);

    const io = new NodeIO();
    for (const prop of PILOT_PROPS) {
      const [before, after] = await Promise.all(["current", PILOT_VARIANT].map(async (side) => io.readBinary(new Uint8Array(await readFile(path.join(dirs[0]!, side, `${prop}.glb`))))));
      const materials = (doc: typeof before) => Object.fromEntries(doc!.getRoot().listMaterials().map((m) => [m.getName(), m]));
      const [b, a] = [materials(before), materials(after)];
      for (const [name, m] of Object.entries(b)) {
        assert.deepEqual(a[name]!.getBaseColorFactor(), m.getBaseColorFactor(), `${prop}/${name} keeps its factor`);
        assert.equal(a[name]!.getBaseColorTextureInfo()?.getMinFilter(), m.getBaseColorTextureInfo()?.getMinFilter(), `${prop}/${name} keeps its sampler`);
        const swapped = name in PILOT_PRESETS;
        assert.equal(a[name]!.getBaseColorTexture()?.getName() === m.getBaseColorTexture()?.getName(), !swapped, `${prop}/${name}`);
        if (swapped) assert.equal(a[name]!.getBaseColorTexture()!.getName(), `${PILOT_PRESETS[name]}-color`);
      }
      // The recipe lays each plank face to whole 12.5 cm boards (board_faces in settlement_props.py), so every board
      // V coordinate is a multiple of a board: the slats start and end on the face's edges.
      for (const primitive of before!.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives())) {
        if (primitive.getMaterial()?.getName() !== "outpost-wood") continue;
        const uv = primitive.getAttribute("TEXCOORD_0")!.getArray()!;
        for (let i = 1; i < uv.length; i += 2) {
          const boards = uv[i]! / 0.125;
          assert.ok(Math.abs(boards - Math.round(boards)) < 1e-3, `${prop}: board V ${uv[i]} is not on a board edge`);
        }
      }
      // Geometry and UVs are the recipe's own.
      const prims = (doc: typeof before) => doc!.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives());
      prims(before).forEach((p, i) => {
        const q = prims(after)[i]!;
        for (const attribute of ["POSITION", "TEXCOORD_0", "NORMAL", "TANGENT"]) {
          assert.deepEqual(q.getAttribute(attribute)?.getArray(), p.getAttribute(attribute)?.getArray(), `${prop} ${attribute}`);
        }
      });
    }
  } finally {
    for (const dir of dirs) await rm(dir, { recursive: true, force: true });
  }
});
