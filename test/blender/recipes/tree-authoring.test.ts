import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { NodeIO } from "@gltf-transform/core";
import { KHRTextureTransform } from "@gltf-transform/extensions";

const blender = process.env.ASSET_TOOLING_BLENDER;
const root = join(import.meta.dir, "../../..");

test("the seasonal tree workbench saves live groups and exports textured evaluated geometry", {
  skip: !blender && "ASSET_TOOLING_BLENDER is not set", timeout: 240_000,
}, async () => {
  const folder = await mkdtemp(join(tmpdir(), "greyhaven-live-tree-"));
  const blend = join(folder, "oak.blend");
  const glb = join(folder, "oak.glb");
  try {
    const settings = join(folder, "modifier.json");
    await writeFile(settings, JSON.stringify({ "Twig thickness": 0.5, "Crown starts at": 0.125 }));
    const author = spawnSync(process.execPath, ["scripts/author-greyhaven-tree.ts", "--out", blend, "--glb", glb, "--settings", settings], {
      cwd: root, encoding: "utf8",
    });
    assert.ifError(author.error);
    assert.equal(author.status, 0, author.stderr + author.stdout);
    const testScript = join(import.meta.dir, "tree-authoring-controls.py");
    const artist = spawnSync(blender!, ["-b", blend, "--python-exit-code", "1", "-P", testScript], { encoding: "utf8" });
    assert.ifError(artist.error);
    assert.equal(artist.status, 0, artist.stderr + artist.stdout);
    assert.match(artist.stdout, /TREE_CONTROLS/);
    const document = await new NodeIO().registerExtensions([KHRTextureTransform]).read(glb);
    const parts = document.getRoot().listMeshes().flatMap(mesh => mesh.listPrimitives());
    const bark = parts.find(part => part.getMaterial()?.getName().includes("live bark"));
    const leaves = parts.find(part => part.getMaterial()?.getName().includes("Leaves"));
    assert.ok(bark?.getAttribute("TEXCOORD_0") && bark.getMaterial()?.getBaseColorTexture());
    assert.ok(leaves?.getAttribute("TEXCOORD_0") && leaves.getMaterial()?.getBaseColorTexture());
    assert.equal(leaves.getMaterial()?.getAlphaMode(), "MASK");
    const growth = join(folder, "growth-settings.json");
    const exportCrown = spawnSync(process.execPath, ["scripts/author-greyhaven-tree.ts", "--export-crown", blend, "--out", growth], {
      cwd: root, encoding: "utf8",
    });
    assert.ifError(exportCrown.error);
    assert.equal(exportCrown.status, 0, exportCrown.stderr + exportCrown.stdout);
    assert.deepEqual(JSON.parse(await readFile(growth, "utf8")), { crownShape: { oak: {
      "Crown starts at": 0.125, "Crown shift X": 0, "Crown shift Y": 0, "Crown width": 1,
    } } });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
