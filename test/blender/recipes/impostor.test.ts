// The octahedral impostor (#1060, docs/impostors.md) on the managed Blender: a woodland hazel (woodland_bushes.py, no
// LFS input) baked by mesh.impostor.octahedral@1 into its atlas, rebuilt byte for byte, and scored by the gate
// (scripts/review-impostor.py) against the mesh at the switch distance from 8 views, beside the old crossed planes.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { resolveAssetObject } from "../../../src/asset-store.js";
import { blenderScriptSpec, runBlenderRecipe } from "../../../src/blender-recipe-run.js";
import { readBlenderRecipeSource } from "../../../src/blender-recipe-source.js";
import { sha256Bytes } from "../../../src/hash.js";
import { OCTAHEDRAL_IMPOSTOR_SCHEMA, impostorGate, readOctahedralImpostor, runOctahedralImpostor } from "../../../src/impostor.js";
import { buildKitPart } from "../../../src/kit-bundle.js";
import { decodePng } from "../../../src/lod-bake.js";
import { createWoodlandBushSpec } from "../../../scripts/build-woodland-bushes.ts";

test("a bush bakes into an octahedral atlas that beats the crossed planes at the switch distance", {
  skip: !process.env.ASSET_TOOLING_BLENDER && "ASSET_TOOLING_BLENDER is not set", timeout: 900_000,
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "asset-impostor-"));
  try {
    const [bushes, bush] = await Promise.all([readBlenderRecipeSource("woodland_bushes.py"), readBlenderRecipeSource("nature_bush.py")]);
    const hazel = await buildKitPart(root, {
      workspace: path.join(root, "hazel"), files: { "woodland_bushes.py": bushes.bytes, "nature_bush.py": bush.bytes },
      spec: createWoodlandBushSpec({ kind: "hazel", variant: 1, scriptSha256: bushes.sha256, bushSha256: bush.sha256, blenderVersion: bushes.blenderVersion }),
    });
    const parameters = { frames: 8, cell: 32, samples: 8 } as const;
    const baked = await runOctahedralImpostor(root, { parameters, mesh: hazel.asset });
    assert.equal(baked.status, "miss");
    const bytes = new Uint8Array(await resolveAssetObject(root, baked.asset));
    const document = await new NodeIO().readBinary(bytes);

    // One node, the fallback's four single-sided quads, one material carrying the layout and the three maps.
    const primitives = document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives());
    assert.equal(primitives.length, 1);
    assert.equal(primitives[0]!.getIndices()!.getCount() / 3, 8);
    const [material] = document.getRoot().listMaterials();
    assert.equal(material!.getAlphaMode(), "MASK");
    const layout = readOctahedralImpostor(material!)!;
    assert.equal(layout.schema, OCTAHEDRAL_IMPOSTOR_SCHEMA);
    assert.deepEqual([layout.layout, layout.frames, layout.frameSize, layout.atlasSize], ["hemi-octahedral", 8, 32, 256]);
    assert.deepEqual(baked.descriptor, layout);
    assert.equal((material!.getExtras() as { normalMapSpace?: string }).normalMapSpace, "object");
    const albedo = decodePng(material!.getBaseColorTexture()!.getImage()!);
    const normal = decodePng(material!.getNormalTexture()!.getImage()!);
    const data = decodePng(material!.getMetallicRoughnessTexture()!.getImage()!);
    assert.deepEqual([albedo.width, normal.width, data.width], [256, 256, 128], "the translucency at half the atlas's size");
    let covered = 0, depths = new Set<number>(), leafy = 0;
    for (let i = 0; i < 256 * 256; i += 1) {
      if (albedo.pixels[i * 4 + 3]! < 128) continue;
      covered += 1;
      depths.add(normal.pixels[i * 4 + 3]!);
      // A covered texel's normal is a unit vector.
      const n = [0, 1, 2].map((k) => normal.pixels[i * 4 + k]! / 127.5 - 1);
      assert.ok(Math.abs(Math.hypot(...n) - 1) < 0.08, `texel ${i}: |n| = ${Math.hypot(...n)}`);
    }
    for (let i = 0; i < 128 * 128; i += 1) if (data.pixels[i * 4]! > 200) leafy += 1;
    assert.ok(covered > 256 * 256 * 0.15, `the bush covers ${covered} texels`);
    assert.ok(depths.size > 40, `the depth varies over ${depths.size} values`);
    assert.ok(leafy > 128 * 128 * 0.1, `the leaf cards are translucent on ${leafy} texels`);

    // The bake is exact: a second run of the recipe on the same mesh writes the same bytes.
    const again = await runOctahedralImpostor(root, { parameters, mesh: hazel.asset }, { cacheDirectory: path.join(root, "fresh-cache") });
    assert.equal(again.status, "miss");
    assert.equal(again.asset.sha256, baked.asset.sha256);

    // The gate: 8 views at 60 m (the hazel's sphere about 50 px high), against the planes the kit used to end in.
    const recipe = await readBlenderRecipeSource("lod_impostor.py");
    const meshBytes = new Uint8Array(await resolveAssetObject(root, hazel.asset));
    const planes = await runBlenderRecipe(root, {
      workspace: path.join(root, "planes"), files: { "lod_impostor.py": recipe.bytes, "source.glb": meshBytes },
      spec: blenderScriptSpec({
        assetId: "hazel.planes", blenderVersion: recipe.blenderVersion, output: "planes.glb",
        arguments: { schemaVersion: 1, planes: 4, cell: 128, samples: 8, dilate: 8, crown: 0.4, material: "Impostor" },
        inputs: { script: { path: "lod_impostor.py", sha256: recipe.sha256 }, source: { path: "source.glb", sha256: sha256Bytes(meshBytes) } },
      }),
    });
    const file = async (name: string, content: Uint8Array) => {
      await writeFile(path.join(root, name), content);
      return path.join(root, name);
    };
    const source = await file("hazel.glb", meshBytes);
    const gate = await impostorGate({
      out: path.join(root, "gate"), name: "hazel", source, impostor: await file("impostor.glb", bytes), distance: 60,
      baseline: await file("planes.glb", new Uint8Array(await resolveAssetObject(root, planes.glb))),
    });
    assert.equal(gate.views.length, 8);
    assert.ok(gate.flip < 0.08, `impostor FLIP ${gate.flip}`);
    assert.ok(gate.flip < gate.baselineFlip! * 0.6, `impostor FLIP ${gate.flip} against the planes' ${gate.baselineFlip}`);

    // The full octahedral layout (rocks seen from above) also frames the views below the horizon.
    const sphere = await runOctahedralImpostor(root, { parameters: { ...parameters, layout: "octahedral" }, mesh: hazel.asset });
    assert.equal(sphere.descriptor.layout, "octahedral");
    const full = await impostorGate({
      out: path.join(root, "gate-octahedral"), name: "hazel", source, distance: 60,
      impostor: await file("octahedral.glb", new Uint8Array(await resolveAssetObject(root, sphere.asset))),
    });
    assert.ok(full.flip < 0.1, `octahedral FLIP ${full.flip}`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
