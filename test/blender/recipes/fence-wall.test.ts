// The fence and wall family built as components (#143, docs/fence-wall-kit.md), checked on the GLBs Blender wrote:
// - every piece of every variant stays inside its cell, has no face on a port plane and has exactly the port points an
//   independently written formula gives for its style (rails, or a battered wall under its coping);
// - every joint the grid allows (each piece and quarter turn against each neighbour and quarter turn that faces it:
//   576 per variant) meets in the same points with the same shading normals and the same texture coordinates (modulo
//   the 1 m tile), so geometry, light and texture are continuous across it;
// - the assembled pieces and previews are textured, with tangents and COLOR_0, and the previews evaluate clean;
// - the edit sequence: one piece's edit reruns only that piece (the connection description comes out the same
//   object), a material edit no piece, a reseed every piece but no port, undo nothing, a reversed build in a fresh
//   store the same objects, and preserved pieces are kept by their evidence alone.
// Skips unless ASSET_TOOLING_BLENDER names the pinned Blender (with BLENDER_TESTS=1).
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import test from "node:test";
import { NodeIO } from "@gltf-transform/core";
import { resolveAssetObject } from "../../../src/asset-store.ts";
import { FENCE_WALL_PIECES, resolveFenceWall, type FenceWallPiece } from "../../../src/fence-wall-recipe.ts";
import type { AssetRef } from "../../../src/operations.ts";
import { buildFenceWall, readFenceWallManifest } from "../../../scripts/fence-wall-components.ts";
import { editSequence } from "../../../scripts/build-fence-wall.ts";
import { checkFencePorts, corners, type Corner } from "../../fence-ports.ts";

const skip = process.env.ASSET_TOOLING_BLENDER ? false : "set ASSET_TOOLING_BLENDER to the pinned Blender and BLENDER_TESTS=1";
const io = () => new NodeIO();

/** The port points a style's parameters give, by its own formula here (not the recipe's): (across, up) pairs. */
function expectedSection(params: Record<string, unknown>, style: string): [number, number][] {
  const num = (key: string) => params[key] as number;
  const out: [number, number][] = [];
  if (style === "rail-fence") {
    for (let i = 1; i <= num("rails"); i++) {
      const centre = (num("height") * i) / (num("rails") + 1);
      for (const y of [centre - num("rail.height") / 2, centre + num("rail.height") / 2]) for (const w of [-num("rail.depth") / 2, 0, num("rail.depth") / 2]) out.push([w, y]);
    }
  } else {
    const under = num("height") - num("coping.height");
    out.push([-num("wall.base") / 2, -num("sink")], [num("wall.base") / 2, -num("sink")], [-num("wall.top") / 2, under], [0, under], [num("wall.top") / 2, under],
      [-num("coping.width") / 2, under], [num("coping.width") / 2, under], [-num("coping.width") / 2, num("height")], [0, num("height")], [num("coping.width") / 2, num("height")]);
  }
  return out;
}

test("every piece keeps its cell, leaves its port planes open and has exactly its style's port points", { skip, timeout: 900_000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "fence-wall-pieces-"));
  try {
    const manifest = await readFenceWallManifest();
    let joints = 0;
    // Every variant, and a rail fence whose straights carry no post (its rails run through from port to port).
    const configurations = [...Object.keys(manifest.variants).map((variant) => ({ variant, set: {} })), { variant: "rail-fence", set: { "straight.post": "none" } }];
    for (const { variant: name, set } of configurations) {
      const variant = Object.keys(set).length ? `${name} (${Object.entries(set).map(([k, v]) => `${k} ${v}`).join(", ")})` : name;
      const build = await buildFenceWall(root, { variant: name, set });
      assert.equal(build.totals.executed + build.totals.reused, 15);
      const resolved = resolveFenceWall(manifest, { variant: name, set });
      const cell = resolved.params.cell as number, sink = resolved.params.sink as number;
      const section = expectedSection(resolved.params, resolved.style);
      const pieces = {} as Record<FenceWallPiece, Corner[][]>;
      for (const piece of FENCE_WALL_PIECES) {
        const triangles = corners(await io().readBinary(new Uint8Array(await resolveAssetObject(root, build.outputs[`piece.${piece}`]!))));
        pieces[piece] = triangles;
        assert.ok(triangles.length >= 12 && triangles.length <= 600, `${variant} ${piece}: ${triangles.length} triangles`);
      }
      joints += checkFencePorts({ label: variant, pieces, cell, sink, section });
      // Assembled pieces and previews: textured, with tangents and COLOR_0, every node a piece of the family.
      const assemblies: AssetRef[] = [...FENCE_WALL_PIECES.map((piece) => build.outputs[`assembly.${piece}`]!), build.outputs["preview.run"]!, build.outputs["preview.yard"]!];
      for (const ref of assemblies) {
        const document = await io().readBinary(new Uint8Array(await resolveAssetObject(root, ref)));
        for (const material of document.getRoot().listMaterials()) {
          assert.equal(material.getName(), resolved.style === "rail-fence" ? "fence-wall-wood" : "fence-wall-stone");
          assert.ok(material.getBaseColorTexture() && material.getNormalTexture() && material.getMetallicRoughnessTexture(), `${material.getName()} is textured`);
        }
        for (const primitive of document.getRoot().listMeshes().flatMap((m) => m.listPrimitives())) {
          for (const semantic of ["POSITION", "NORMAL", "TEXCOORD_0", "TANGENT", "COLOR_0"]) assert.ok(primitive.getAttribute(semantic), semantic);
        }
      }
      const descriptor = JSON.parse(Buffer.from(await resolveAssetObject(root, build.outputs.descriptor!)).toString("utf8"));
      for (const entry of descriptor.assets.filter((e: { kind: string }) => e.kind === "preview")) {
        assert.deepEqual([entry.evaluation.mismatches, entry.evaluation.openEnds], [[], []], entry.key);
        assert.ok(entry.evaluation.connections.length >= 7, entry.key);
      }
      assert.equal(descriptor.connection.profile.id, build.record.components.connection!.parameters.connection!.profile.id);
    }
    assert.equal(joints, configurations.length * 4 * 12 * 12);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an edit to one piece keeps the other pieces, the material and every logical connection", { skip, timeout: 900_000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "fence-wall-edits-"));
  try {
    // editSequence checks each step's claims itself and throws on the first broken one.
    const { steps } = await editSequence(root, "stone-wall", () => {});
    const names = steps.map((step) => step.step);
    assert.deepEqual(names, ["cold", "one piece: end.width", "material: weathering", "cope-stone reseed", "undo", "reversed order, fresh store", "one piece, the rest preserved, cache cleared"]);
    const piece = steps[1] as { executed: string[]; reused: string[] };
    assert.deepEqual(piece.executed, ["piece.end", "connection", "assembly.end", "preview.run", "preview.yard", "descriptor"]);
    assert.equal(piece.reused.length, 9);
    // Cold, cached and rebuilt in reverse order in a fresh store: the same component objects.
    assert.deepEqual((steps[5] as { outputs: unknown }).outputs, (steps[0] as { outputs: unknown }).outputs);
    assert.deepEqual((steps[4] as { outputs: unknown }).outputs, (steps[0] as { outputs: unknown }).outputs);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
