// The generic body's regions (#846), on the real Universal Base Characters bodies: every triangle the Ranger's head
// subset leaves goes to exactly one `body.<region>` node, every region has some, and binding to a rig that rests like
// the body's own moves nothing.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { BODY_REGIONS, bindToRest, bodyRegionNode, splitBodyRegions } from "../../src/humanoid-body-regions.js";
import { RANGER_FIGURES, RANGER_HEAD_RECIPE } from "../../src/ranger-figure.js";

const repository = path.resolve(import.meta.dir, "../..");
const member = (figure: "Male" | "Female", file: string) => path.join(repository,
  `assets/canonical/quaternius.universal-base-characters-standard.superhero-${figure.toLowerCase()}-fullbody-${file.endsWith(".bin") ? "bin" : "gltf"}`, file);
const skip = (await readFile(member("Female", "Superhero_Female_FullBody.gltf"), "utf8")).startsWith("version https://git-lfs") && process.env.ASSET_TOOLING_REQUIRE_HYDRATED_STORAGE !== "1"
  ? "Git LFS payloads are not hydrated; run 'git lfs pull' or set ASSET_TOOLING_REQUIRE_HYDRATED_STORAGE=1" : false;

async function body(figure: "Male" | "Female") {
  const json = JSON.parse(await readFile(member(figure, `Superhero_${figure}_FullBody.gltf`), "utf8"));
  for (const key of ["images", "textures", "samplers"]) delete json[key];
  for (const material of json.materials ?? []) { delete material.normalTexture; delete material.pbrMetallicRoughness?.baseColorTexture; delete material.pbrMetallicRoughness?.metallicRoughnessTexture; }
  const buffer = new Uint8Array(await readFile(member(figure, `Superhero_${figure}_FullBody.bin`)));
  return new NodeIO().readJSON({ json, resources: { [json.buffers[0].uri]: buffer } });
}
const triangleCount = (document: Awaited<ReturnType<typeof body>>) => document.getRoot().listMeshes().filter((mesh) => mesh.getName().startsWith("body."))
  .flatMap((mesh) => mesh.listPrimitives()).reduce((sum, primitive) => sum + primitive.getIndices()!.getCount() / 3, 0);

for (const [figure, key] of [["Male", "male"], ["Female", "female"]] as const) {
  test(`the ${key} body splits into its regions below the head subset`, { skip }, async () => {
    const document = await body(figure);
    const headMeshes = RANGER_FIGURES[key].headMeshes;
    const kept = document.getRoot().listMeshes().filter((mesh) => !(headMeshes as readonly string[]).includes(mesh.getName()))
      .flatMap((mesh) => mesh.listPrimitives()).reduce((sum, primitive) => sum + primitive.getIndices()!.getCount() / 3, 0);
    const counts = splitBodyRegions(document, { headJoints: RANGER_HEAD_RECIPE.keepJoints, headMeshes, minWeight: RANGER_HEAD_RECIPE.minWeight });
    const nodes = document.getRoot().listNodes().filter((node) => node.getMesh()).map((node) => node.getName());
    assert.deepEqual(nodes, BODY_REGIONS.map(({ id }) => bodyRegionNode(id)), "one node per region, in order");
    for (const { id } of BODY_REGIONS) assert.ok(counts[id]! > 0, `${id} has triangles`);
    const split = Object.values(counts).reduce((sum, count) => sum + count, 0);
    assert.equal(triangleCount(document), split);
    assert.ok(split < kept && split > kept * .7, `the head subset takes the head: ${split} of ${kept}`);
    const rest = new Map(document.getRoot().listSkins()[0]!.listJoints().map((joint) => [joint.getName(), [...joint.getWorldMatrix()]]));
    // The body's own binds already match its own rest to within a few millimetres.
    assert.ok(bindToRest(document, rest) < .005);
  });
}
