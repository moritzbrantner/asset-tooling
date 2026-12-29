// The Animation kit page's data (docs/humanoid-animations.md#the-page): a tab per kit that has a release, from its own index.
import assert from "node:assert/strict";
import test from "node:test";
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { ANIMATION_KITS, renderAnimationKitHtml, writeAnimationKitData } from "../src/animation-kit-page.js";

test("each released kit becomes a tab with its files, figures and catalogue; one without a release is left out", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "animation-kits-"));
  try {
    const source = path.join(root, "kits"), outDir = path.join(root, "animations"), [people] = ANIMATION_KITS, from = path.join(source, people.release);
    await mkdir(from, { recursive: true });
    const entries = [
      { key: `${people.release}.mannequin`, variant: "male", files: ["man.glb", "man.animation-catalogue.json"] }, { key: `${people.release}.clips.male`, variant: "locomotion", files: ["moves.glb"] },
    ];
    for (const file of entries.flatMap((entry) => entry.files)) await writeFile(path.join(from, file), file);
    await writeFile(path.join(from, `${people.release}.index.json`), JSON.stringify({ entries }));
    assert.deepEqual(await writeAnimationKitData({ outDir, source }), [people.id]);
    const [kit] = JSON.parse(await readFile(path.join(outDir, "kits.json"), "utf8"));
    assert.deepEqual(kit.figures, ["male"]);
    assert.deepEqual([kit.models, kit.labels, kit.catalogues], [{ male: `${people.release}.mannequin/male` }, { male: "Male" }, {}]);
    assert.equal(kit.catalogue, "man.animation-catalogue.json");
    assert.deepEqual(kit.files[`${people.release}.clips.male/locomotion`], { file: "moves.glb", bytes: 9 });
    assert.deepEqual((await readdir(path.join(outDir, kit.base))).sort(), ["man.animation-catalogue.json", "man.glb", "moves.glb"]);
    assert.deepEqual(await writeAnimationKitData({ outDir }), [], "without the downloads the page has no kit");
    assert.equal(await readFile(path.join(outDir, "kits.json"), "utf8"), "[]\n");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a kit without a mannequin shows its animals, each with its own model and catalogue", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "animation-kits-"));
  try {
    const source = path.join(root, "kits"), outDir = path.join(root, "animations"), animals = ANIMATION_KITS.find(({ id }) => id === "animals")!, from = path.join(source, animals.release);
    await mkdir(from, { recursive: true });
    const entries = [["horse", "Horse", "animal.horse", "default"], ["zoo-zebra", "Zebra (cartoon)", "zoo.animal.zebra", "gaits"]].map(([name, label, key, variant]) => ({ name, label, key, variant, files: [`${name}.glb`, `${name}.animation-catalogue.json`] }));
    for (const file of entries.flatMap((entry) => entry.files)) await writeFile(path.join(from, file), file);
    await writeFile(path.join(from, `${animals.release}.index.json`), JSON.stringify({ entries }));
    assert.deepEqual(await writeAnimationKitData({ outDir, source }), [animals.id]);
    const [kit] = JSON.parse(await readFile(path.join(outDir, "kits.json"), "utf8"));
    assert.deepEqual(kit.figures, ["horse", "zoo-zebra"]);
    assert.deepEqual(kit.labels, { horse: "Horse", "zoo-zebra": "Zebra (cartoon)" });
    assert.equal(kit.files[kit.models["zoo-zebra"]].file, "zoo-zebra.glb");
    assert.deepEqual(kit.catalogues, { horse: "horse.animation-catalogue.json", "zoo-zebra": "zoo-zebra.animation-catalogue.json" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the page has every element its client looks up", async () => {
  const html = renderAnimationKitHtml(), client = await readFile(new URL("../src/browser/animation-kit.ts", import.meta.url), "utf8");
  const wanted = [...client.matchAll(/\$(?:<\w+>)?\("([\w-]+)"\)/g)].map((match) => match[1]!);
  assert.ok(wanted.length > 20);
  for (const id of wanted) assert.ok(html.includes(`id="${id}"`), id);
});
