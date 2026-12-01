// Pilot: procedural shingle roof on the Outpost kit (docs/procedural-materials.md#pilot-outpost-roof). The opt-in
// procedural variants swap only the shingle images of the unchanged outpost-kit GLBs (and the shingle wear mask), keep
// triangles, UVs, samplers and texel density, and rebuild to the same bytes. The build skips unless
// ASSET_TOOLING_BLENDER names Blender 5.2.2.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { OUTPOST_VARIANT } from "../../../scripts/build-outpost-kit.ts";
import { PILOT_PARTS, PILOT_VARIANTS, REVIEW_SWAPS, buildProceduralRoof, loadRoofPreset } from "../../../scripts/build-procedural-roof.ts";

test("the pilot presets are 1 m roof tiles at the kit's 512 px per metre", async () => {
  for (const id of [...Object.values(PILOT_VARIANTS), ...Object.values(REVIEW_SWAPS.worn), ...Object.values(REVIEW_SWAPS.slate)]) {
    const preset = await loadRoofPreset(id);
    assert.deepEqual([preset.family, preset.metresPerTile, preset.size, preset.params.courses], ["roof", 1, 512, 4], id);
  }
});

test("the procedural roof variants swap only the shingle images and rebuild to the same bytes", {
  skip: process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to Blender 5.2.2 (snap Blender: TMPDIR under $HOME)", timeout: 600_000,
}, async () => {
  const dirs = [await mkdtemp(path.join(os.tmpdir(), "procedural-roof-")), await mkdtemp(path.join(os.tmpdir(), "procedural-roof-"))];
  try {
    const [first, second] = [await buildProceduralRoof({ outDir: dirs[0]! }), await buildProceduralRoof({ outDir: dirs[1]! })];
    assert.deepEqual(second.variants.map((v) => v.glbSha256), first.variants.map((v) => v.glbSha256), "same presets and recipe, same GLB bytes");
    assert.equal(second.slateGlbSha256, first.slateGlbSha256);
    const [current, ...procedural] = first.variants;
    assert.deepEqual(first.variants.map((v) => v.variant), [OUTPOST_VARIANT, ...Object.keys(PILOT_VARIANTS)]);
    for (const variant of procedural) {
      // Triangles, draws and materials unchanged; the same number of 512² textures (the shingle set and its mask replaced).
      assert.deepEqual(variant.entries, current!.entries, `${variant.variant}: entries unchanged`);
      assert.deepEqual([variant.textures, variant.resolutions, variant.textureMemoryBytes], [current!.textures, current!.resolutions, current!.textureMemoryBytes]);
      for (const part of PILOT_PARTS) assert.deepEqual(first.swappedMaterials[`${variant.variant}/${part}`], ["outpost-shingle"]);
    }

    const io = new NodeIO();
    const read = async (side: string, name: string) => io.readBinary(new Uint8Array(await readFile(path.join(dirs[0]!, side, `${name}.glb`))));
    for (const [side, id] of Object.entries(PILOT_VARIANTS)) for (const name of [...PILOT_PARTS, "roof.worn"]) {
      const [before, after] = [await read("current", name), await read(side, name)];
      const materials = (doc: typeof before) => Object.fromEntries(doc.getRoot().listMaterials().map((m) => [m.getName(), m]));
      const [b, a] = [materials(before), materials(after)];
      assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort());
      for (const [materialName, m] of Object.entries(b)) {
        const swapped = materialName.startsWith("outpost-shingle");
        assert.deepEqual(a[materialName]!.getBaseColorFactor(), m.getBaseColorFactor(), `${side}/${name}/${materialName} keeps its factor`);
        assert.equal(a[materialName]!.getBaseColorTextureInfo()?.getMinFilter(), m.getBaseColorTextureInfo()?.getMinFilter(), `${side}/${name}/${materialName} keeps its sampler`);
        assert.equal(a[materialName]!.getBaseColorTexture()?.getName() === m.getBaseColorTexture()?.getName(), !swapped, `${side}/${name}/${materialName}`);
        if (swapped) {
          const expected = name === "roof.worn" ? REVIEW_SWAPS.worn[side as keyof typeof REVIEW_SWAPS.worn] : id;
          assert.equal(a[materialName]!.getBaseColorTexture()!.getName(), `${expected}-color`);
          // Same texel density: 512² over the kit's 1 m tile.
          assert.deepEqual(a[materialName]!.getBaseColorTexture()!.getSize(), m.getBaseColorTexture()!.getSize());
        }
      }
      const prims = (doc: typeof before) => doc.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives());
      prims(before).forEach((p, i) => {
        const q = prims(after)[i]!;
        for (const attribute of ["POSITION", "TEXCOORD_0", "NORMAL", "TANGENT"]) {
          assert.deepEqual(q.getAttribute(attribute)?.getArray(), p.getAttribute(attribute)?.getArray(), `${side}/${name} ${attribute}`);
        }
      });
    }
  } finally {
    for (const dir of dirs) await rm(dir, { recursive: true, force: true });
  }
});
