// The Toy people page (src/toy-people-page.ts). The kit itself is made and tested in moenarch-games/kit-characters.
import assert from "node:assert/strict";
import test from "node:test";
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { renderToyPeopleHtml, writeToyPeopleData } from "../src/toy-people-page.js";

const read = (file: string) => readFile(new URL(`../${file}`, import.meta.url), "utf8");

test("the page has every element its client looks up, and says so when there is no release", async () => {
  const html = renderToyPeopleHtml(), client = await read("src/browser/toy-people.ts"), wanted = [...client.matchAll(/\$(?:<\w+>)?\("([\w-]+)"\)/g)].map((match) => match[1]!);
  assert.ok(wanted.length > 10);
  for (const id of wanted) assert.ok(html.includes(`id="${id}"`), id);
  const root = await mkdtemp(path.join(os.tmpdir(), "toy-people-page-"));
  try {
    const outDir = path.join(root, "page"), from = path.join(root, "kits", "toy-people");
    assert.equal(await writeToyPeopleData({ outDir }), false);
    assert.equal(await readFile(path.join(outDir, "data.json"), "utf8"), "null\n");
    const entries = [
      { key: "toy-people.person.a", variant: "default", files: ["a.glb", "a.toy-people.json"], textures: ["t.ktx2"], bytes: 1 },
      { key: "toy-people.clips.adult", variant: "everyday", files: ["c.glb", "c.animation-catalogue.json", "c.humanoid-sockets.json"], textures: [], bytes: 1 },
      { key: "toy-people.wardrobe", variant: "man", files: ["w.glb"], textures: ["t.ktx2"], bytes: 1 },
    ];
    await mkdir(from, { recursive: true });
    for (const file of new Set(entries.flatMap(({ files, textures }) => [...files, ...textures]))) await writeFile(path.join(from, file), file);
    await writeFile(path.join(from, "toy-people.index.json"), JSON.stringify({ entries }));
    assert.equal(await writeToyPeopleData({ outDir, source: path.join(root, "kits") }), true);
    const data = JSON.parse(await readFile(path.join(outDir, "data.json"), "utf8"));
    assert.deepEqual([data.descriptor, data.catalogues, data.sockets, data.files], ["a.toy-people.json", { adult: "c.animation-catalogue.json" }, { adult: "c.humanoid-sockets.json" }, { "toy-people.person.a/default": "a.glb", "toy-people.clips.adult/everyday": "c.glb" }]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
