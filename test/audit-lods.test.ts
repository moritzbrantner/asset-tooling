import { describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { auditBundle, auditFacets, finding, measureGltf } from "../scripts/audit-lods.ts";

// One mesh of `triangles` indexed triangles, optionally skinned, with `targets` morph targets.
function gltf(triangles: number, { skinned = false, targets = 0, mask = false } = {}) {
  return {
    asset: { version: "2.0" },
    accessors: [{ count: triangles * 3 }, { count: triangles + 2 }],
    meshes: [{ primitives: [{ indices: 0, attributes: { POSITION: 1 }, targets: Array.from({ length: targets }, () => ({ POSITION: 1 })), material: 0 }] }],
    materials: [{ name: "m", ...(mask ? { alphaMode: "MASK" } : {}) }],
    nodes: [{ mesh: 0, ...(skinned ? { skin: 0 } : {}) }, { name: "root" }],
    ...(skinned ? { skins: [{ joints: [1] }] } : {}),
  };
}

describe("LOD audit (#858)", () => {
  test("measures triangles, vertices, rig and cut-out materials from glTF JSON", () => {
    expect(measureGltf(gltf(100, { skinned: true, targets: 3, mask: true }), "default")).toEqual({
      variant: "default", triangles: 100, vertices: 102, materials: 1, cutoutMaterials: 1,
      normalMaps: 0, primitives: 1, tangentPrimitives: 0, skins: 1, joints: 1, morphTargets: 3, animations: 0,
    });
  });

  test("counts normal-mapped materials and the primitives that carry tangents (#1030)", () => {
    const mapped = gltf(10);
    mapped.materials[0] = { ...mapped.materials[0]!, normalTexture: { index: 0 } } as typeof mapped.materials[0];
    mapped.meshes[0]!.primitives.push({ ...mapped.meshes[0]!.primitives[0]!, attributes: { POSITION: 1, TANGENT: 1 } });
    expect(measureGltf(mapped, "default")).toMatchObject({ triangles: 20, normalMaps: 1, primitives: 2, tangentPrimitives: 1 });
  });

  test("classifies entries with the processing-profile facets", () => {
    const rig = measureGltf(gltf(10, { skinned: true }), "default");
    const rigid = measureGltf(gltf(10), "default");
    expect(auditFacets("humanoid.ranger.male", "humanoid.ranger.male", rig)).toEqual(["skinned"]);
    expect(auditFacets("humanoid.clothing", "humanoid-clothing.ranger.boots", rig)).toEqual(["skinned", "modular-equipment"]);
    expect(auditFacets("humanoid.equipment", "equipment.arrow", rigid)).toEqual(["attached-rigid", "modular-equipment"]);
    expect(auditFacets("greyhaven.nature", "tree", measureGltf(gltf(10, { mask: true }), "default"))).toEqual(["static-scenery", "vegetation"]);
  });

  test("a level must halve the one before it", () => {
    const level = (variant: string, triangles: number) => ({ ...measureGltf(gltf(triangles), variant), ratio: 0 });
    expect(finding([level("default", 1000), level("lod1", 400), level("lod2", 100)], "edge-collapse")).toBe("levels halve");
    expect(finding([level("default", 1000), level("lod1", 1000), level("lod2", 10)], "edge-collapse")).toBe("levels that do not halve: lod1");
    expect(finding([level("default", 5000)], "deformation-aware")).toBe("no LODs");
    expect(finding([level("default", 5000)], "none")).toBe("single level by profile (deformable)");
  });

  test("reads flat release files and their item descriptors", async () => {
    const dir = path.join(await mkdtemp(path.join(os.tmpdir(), "lod-audit-")), "humanoid.equipment");
    await mkdir(dir);
    await writeFile(path.join(dir, "equipment.knife.default.gltf"), JSON.stringify(gltf(600)));
    await writeFile(path.join(dir, "equipment.knife.lod1.gltf"), JSON.stringify(gltf(300)));
    await writeFile(path.join(dir, "equipment.knife.default.humanoid-item.json"), JSON.stringify({
      lods: { levels: [{ variant: "default", minScreenSize: 0.03, referenceMaxDistance: 7.5 }, { variant: "lod1", minScreenSize: 0, referenceMaxDistance: null }] },
    }));
    const [entry] = await auditBundle(dir);
    expect(entry!.key).toBe("equipment.knife");
    expect(entry!.levels.map((level) => [level.variant, level.triangles, level.ratio, level.referenceMaxDistance])).toEqual([
      ["default", 600, 1, 7.5], ["lod1", 300, 0.5, null],
    ]);
    expect(entry!.finding).toBe("levels halve");
  });
});
