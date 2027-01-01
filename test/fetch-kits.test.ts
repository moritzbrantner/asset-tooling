// The script every game copies to fetch its pinned shared kits (docs/kits-in-games.md, "A game that uses a shared kit").
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";

const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const run = (cwd: string, ...args: string[]) => spawnSync("bash", ["scripts/fetch-kits.sh", ...args], { cwd, encoding: "utf8" });

/** A game with the script in `scripts/`, and a folder that stands for a kit repository's releases. */
const game = async (work: (game: string, releases: string) => Promise<void>) => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "fetch-kits-"));
  try {
    for (const made of ["game/scripts", "game/assets/kits", "releases"]) await mkdir(path.join(folder, made), { recursive: true });
    await copyFile(new URL("../consumers/fetch-kits.sh", import.meta.url), path.join(folder, "game/scripts/fetch-kits.sh"));
    await work(path.join(folder, "game"), path.join(folder, "releases"));
  } finally { await rm(folder, { recursive: true, force: true }); }
};

test("a pinned tar is unpacked beside itself, left alone while whole, and refused when it is another build", () => game(async (game, releases) => {
  await mkdir(path.join(releases, "huts/resources"), { recursive: true });
  await writeFile(path.join(releases, "huts/manifest.json"), "{}");
  await writeFile(path.join(releases, "huts/resources/wall.bin"), "wall");
  assert.equal(spawnSync("tar", ["-cf", "../huts.kit.tar", "manifest.json", "resources"], { cwd: path.join(releases, "huts") }).status, 0);
  const tar = path.join(releases, "huts.kit.tar"), pin = path.join(game, "assets/kits/huts.pin.json");
  const write = (tarSha256: string) => writeFile(pin, JSON.stringify({ release: "huts", tarUrl: pathToFileURL(tar).href, tarSha256 }));
  await write(sha256(await readFile(tar)));

  const first = run(game);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /kit huts in target\/kits\/huts/);
  const kit = path.join(game, "target/kits/huts");
  assert.deepEqual((await readdir(kit)).sort(), [".pin", ".sha256sums", "kit.tar", "manifest.json", "resources"]);
  assert.equal(await readFile(path.join(kit, "resources/wall.bin"), "utf8"), "wall");
  assert.equal(run(game).stdout, "");

  // A file that went missing from the tar's copy is not noticed, but a damaged tar is: the page reads the tar.
  await writeFile(path.join(kit, "kit.tar"), "damaged");
  assert.match(run(game).stdout, /kit huts/);

  await write("0".repeat(64));
  const refused = run(game);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /huts: .* names 0{64}/);
  assert.equal(await readFile(path.join(kit, "manifest.json"), "utf8"), "{}");
  assert.equal(run(game, "barns").status, 1);
}));

test("single files come from the build's list, all but its archives or the ones the pin names, into the pin's folder", () => game(async (game, releases) => {
  const files = { "body.glb": "body", "clips.glb": "clips", "skin.ktx2": "skin", "people.kit.tar": "archive", "people.kit.tar.sha256": "sum" };
  for (const [name, text] of Object.entries(files)) await writeFile(path.join(releases, name), text);
  const sums = Object.entries(files).map(([name, text]) => `${sha256(text)}  ${name}\n`).join("");
  await writeFile(path.join(releases, "SHA256SUMS"), sums);
  const pin = { release: "people", filesUrl: pathToFileURL(path.join(releases, "SHA256SUMS")).href, filesSha256: sha256(sums) };
  await writeFile(path.join(game, "assets/kits/people.pin.json"), JSON.stringify(pin));

  assert.equal(run(game, "--into", "public/kits").status, 0);
  assert.deepEqual((await readdir(path.join(game, "public/kits/people"))).sort(), [".pin", ".sha256sums", "body.glb", "clips.glb", "skin.ktx2"]);

  await writeFile(path.join(game, "assets/kits/people.pin.json"), JSON.stringify({ ...pin, files: ["clips.glb", "people.kit.tar"], into: "web/people" }));
  const some = run(game);
  assert.equal(some.status, 0, some.stderr);
  assert.deepEqual((await readdir(path.join(game, "web/people"))).sort(), [".pin", ".sha256sums", "clips.glb", "people.kit.tar"]);

  await writeFile(path.join(game, "assets/kits/people.pin.json"), JSON.stringify({ ...pin, files: ["hat.glb"] }));
  assert.match(run(game).stderr, /does not list every file/);

  await writeFile(path.join(releases, "body.glb"), "another body");
  await writeFile(path.join(game, "assets/kits/people.pin.json"), JSON.stringify({ ...pin, files: ["body.glb"] }));
  const changed = run(game);
  assert.equal(changed.status, 1);
  assert.match(changed.stderr, /not the one/);

  const archives = sums.split("\n").filter((line) => line.includes(".tar")).join("\n") + "\n";
  await writeFile(path.join(releases, "SHA256SUMS"), archives);
  await writeFile(path.join(game, "assets/kits/people.pin.json"), JSON.stringify({ ...pin, filesSha256: sha256(archives) }));
  assert.match(run(game).stderr, /lists archives only/);

  const outside = `${sha256("x")}  ../outside\n`;
  await writeFile(path.join(releases, "SHA256SUMS"), outside);
  await writeFile(path.join(game, "assets/kits/people.pin.json"), JSON.stringify({ ...pin, filesSha256: sha256(outside) }));
  assert.match(run(game).stderr, /lists the path \.\.\/outside/);
}));
