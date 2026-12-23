// Icon kits (docs/icon-kits.md): the fixture set builds into PNGs, atlases, SVGs and a review sheet; the manifest's icon
// order never matters; broken sources are reported together before anything is written; and a rebuild gives the same bytes.
import { afterAll, expect, test } from "bun:test";
import os from "node:os";
import path from "node:path";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { SPRITE_ATLAS_BUNDLE_PROFILE, readAssetBundleSpriteAtlas, verifyAssetBundle, type SpriteAtlasBundleManifest } from "../src/asset-bundle.js";
import { verifyAssetBundleTar } from "../src/asset-bundle-pack.js";
import { sha256Bytes } from "../src/hash.js";
import { ICON_SET_FILE, buildIconKit, parseIconSet } from "../src/icon-kit.ts";
import { releaseSources, touches } from "../scripts/publish-release.ts";
import { conforms, decodePng } from "./effect-flipbook-helpers.ts";

const FIXTURE = path.join(import.meta.dir, "fixtures", "icon-kit");
const work = await mkdtemp(path.join(os.tmpdir(), "icon-kit-"));
afterAll(() => rm(work, { recursive: true, force: true }));

const fixtureSet = async () => JSON.parse(await readFile(path.join(FIXTURE, ICON_SET_FILE), "utf8"));
const svg = (inner: string, size = 64) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${inner}</svg>`;

/** A set directory of its own: the given manifest and SVG texts. */
async function writeSet(name: string, manifest: unknown, sources: Record<string, string>) {
  const directory = path.join(work, name);
  await mkdir(directory);
  await writeFile(path.join(directory, ICON_SET_FILE), JSON.stringify(manifest));
  for (const [file, text] of Object.entries(sources)) await writeFile(path.join(directory, file), text);
  return directory;
}

async function topLevelHashes(directory: string) {
  const names = (await readdir(directory, { withFileTypes: true })).filter((entry) => entry.isFile() && entry.name !== "lineage.json").map((entry) => entry.name).sort();
  return Promise.all([...names, "review/sheet.png"].map(async (name) => `${name} ${sha256Bytes(await readFile(path.join(directory, name)))}`));
}

test("the fixture set builds into PNGs, atlases, SVGs and a review sheet, in id order and with the same bytes each time", async () => {
  const outDir = path.join(work, "fixture");
  const built = await buildIconKit({ setDir: FIXTURE, outDir });
  const descriptor = JSON.parse(await readFile(built.descriptorPath, "utf8"));
  const schema = await Bun.file(new URL("../schemas/icon-kit-descriptor-v1.schema.json", import.meta.url)).json();
  expect(conforms(schema, descriptor, schema)).toEqual([]);
  expect(descriptor.icons.map((icon: { id: string }) => icon.id)).toEqual(["bolt", "heart", "plus", "shield", "target"]);

  const read = async (pin: { file: string; sha256: string; byteLength: number }) => {
    const bytes = await readFile(path.join(outDir, pin.file));
    expect([sha256Bytes(bytes), bytes.byteLength]).toEqual([pin.sha256, pin.byteLength]);
    return bytes;
  };
  const pngs = new Map<string, ReturnType<typeof decodePng>>();
  for (const icon of descriptor.icons) {
    const text = (await read(icon.svg)).toString("utf8");
    const source = await readFile(path.join(FIXTURE, `${icon.id}.svg`), "utf8");
    // The shipped SVG stands alone: the source itself, or the source with its accent in place of currentColor.
    expect(text).toBe(source.replaceAll("currentColor", icon.accent));
    for (const png of icon.png) {
      const image = decodePng(await read(png));
      expect([image.width, image.height]).toEqual([png.size, png.size]);
      const alpha = (x: number, y: number) => image.pixels[(y * png.size + x) * 4 + 3];
      for (let i = 0; i < png.size; i += 1) expect([alpha(i, 0), alpha(0, i), alpha(i, png.size - 1), alpha(png.size - 1, i)]).toEqual([0, 0, 0, 0]);
      pngs.set(`${icon.id}/${png.size}`, image);
    }
  }
  const heart = pngs.get("heart/64")!;
  expect([...heart.pixels.subarray((32 * 64 + 32) * 4, (32 * 64 + 32) * 4 + 4)]).toEqual([0xd8, 0x43, 0x3f, 255]);

  // Every atlas cell holds the icon's own PNG pixels, both in the package and in the files beside it.
  const { manifest } = await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
  expect(manifest.profile).toBe(SPRITE_ATLAS_BUNDLE_PROFILE);
  await verifyAssetBundle(built.bundleDir, built.exportRef, { profile: SPRITE_ATLAS_BUNDLE_PROFILE });
  expect(descriptor.atlases.map((atlas: { size: number }) => atlas.size)).toEqual([32, 48, 64, 128]);
  for (const entry of descriptor.atlases) {
    const packed = await readAssetBundleSpriteAtlas(built.bundleDir, manifest as SpriteAtlasBundleManifest, entry.key, entry.variant);
    expect(Buffer.from(packed.png).equals(await read(entry.png))).toBe(true);
    expect(JSON.parse((await read(entry.manifest)).toString("utf8"))).toEqual(JSON.parse(JSON.stringify(packed.atlas)));
    const image = decodePng(packed.png);
    expect(packed.atlas.sprites.map((sprite) => sprite.id)).toEqual(["bolt", "heart", "plus", "shield", "target"]);
    for (const { id, rect } of packed.atlas.sprites) {
      const icon = pngs.get(`${id}/${entry.size}`)!;
      expect([rect.width, rect.height]).toEqual([entry.size, entry.size]);
      for (let y = 0; y < rect.height; y += 1) {
        const from = ((rect.y + y) * image.width + rect.x) * 4;
        expect(Buffer.from(image.pixels.subarray(from, from + rect.width * 4)).equals(Buffer.from(icon.pixels.subarray(y * rect.width * 4, (y + 1) * rect.width * 4)))).toBe(true);
      }
    }
  }
  const sheet = decodePng(await readFile(built.review));
  expect([...sheet.pixels.subarray(0, 3)]).not.toEqual([...sheet.pixels.subarray((sheet.width - 1) * 4, (sheet.width - 1) * 4 + 3)]);

  // The same icons listed the other way round, built in a fresh store.
  const reversed = path.join(work, "reversed-set"), set = await fixtureSet();
  await cp(FIXTURE, reversed, { recursive: true });
  await writeFile(path.join(reversed, ICON_SET_FILE), JSON.stringify({ ...set, icons: set.icons.toReversed() }));
  await buildIconKit({ setDir: reversed, outDir: path.join(work, "reversed") });
  expect(await topLevelHashes(path.join(work, "reversed"))).toEqual(await topLevelHashes(outDir));
});

test("a second set is only data: its own canvas and sizes, and one drawing in two accents", async () => {
  const setDir = await writeSet("shots-set", {
    schema: "icon-set-v1", set: "shots", provenance: "Test drawing.", canvas: 24, sizes: [24, 40], padding: 0,
    icons: [{ id: "frost_shot", source: "arrow.svg", accent: "#4080ff" }, { id: "fire_shot", source: "arrow.svg", accent: "#ff6020" }],
  }, { "arrow.svg": svg('<path d="M3 19 15 7 13 5 21 3 19 11 17 9 5 21Z" fill="currentColor"/>', 24) });
  const { descriptor, tar } = await buildIconKit({ setDir, outDir: path.join(work, "shots") });
  expect(path.basename(tar)).toBe("shots.tar");
  expect(descriptor.icons.map((icon) => icon.id)).toEqual(["fire_shot", "frost_shot"]);
  expect(descriptor.icons[0]!.png.map((png) => png.sha256)).not.toEqual(descriptor.icons[1]!.png.map((png) => png.sha256));
});

test("missing, unsupported and wrongly sized sources are reported together and nothing is written", async () => {
  const setDir = await writeSet("broken-set", {
    schema: "icon-set-v1", set: "broken", provenance: "Test drawings.", canvas: 64, sizes: [32], padding: 0,
    icons: [
      { id: "good", source: "good.svg" }, { id: "gone", source: "gone.svg" }, { id: "text", source: "text.svg" }, { id: "small", source: "small.svg" },
      { id: "wide", source: "wide.svg" }, { id: "tint", source: "tint.svg" }, { id: "unused", source: "good.svg", accent: "#ff0000" },
    ],
  }, {
    "good.svg": svg('<circle cx="32" cy="32" r="20" fill="#ffffff"/>'),
    "text.svg": svg("<text>A</text>"),
    "small.svg": svg('<circle cx="12" cy="12" r="8" fill="#ffffff"/>', 24),
    "wide.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><rect width="64" height="32" fill="#ffffff"/></svg>',
    "tint.svg": svg('<circle cx="32" cy="32" r="20" fill="currentColor"/>'),
  });
  const outDir = path.join(work, "broken");
  const error = await buildIconKit({ setDir, outDir }).then(() => undefined, (reason: Error) => reason);
  expect(error?.message).toContain("6 icon(s) cannot be built");
  for (const expected of [
    "gone: gone.svg does not exist", "text: text.svg element <text> is not supported", "small: small.svg is 24x24, but the set's canvas is 64x64",
    "wide: wide.svg is 64x32, but the set's canvas is 64x64", "tint: tint.svg uses currentColor, but the icon has no accent", "unused: good.svg never uses currentColor",
  ]) expect(error?.message).toContain(expected);
  expect(await readdir(outDir).catch(() => "absent")).toBe("absent");
});

test("the manifest is checked", async () => {
  const set = await fixtureSet(), [icon] = set.icons;
  const cases: [object, RegExp][] = [
    [{ schema: "icon-set-v2" }, /schema must be/], [{ colour: 1 }, /unknown field 'colour'/], [{ set: "Icons" }, /set must be a lowercase token/],
    [{ provenance: " " }, /provenance/], [{ sizes: [] }, /at least one size/], [{ sizes: [64, 32] }, /ascending/], [{ sizes: [32, 32] }, /ascending/],
    [{ padding: 16 }, /leaves no room/], [{ icons: [] }, /1\.\.512/], [{ icons: [icon, icon] }, /'target' is listed twice/],
    [{ icons: [{ ...icon, id: "fixture-icons.atlas" }] }, /would collide/], [{ icons: [{ ...icon, source: "../target.svg" }] }, /relative \.svg path/],
    [{ icons: [{ ...icon, accent: "red" }] }, /#rrggbb/],
  ];
  for (const [change, expected] of cases) expect(() => parseIconSet({ ...set, ...change })).toThrow(expected);
});

test("a set's release follows its directory, so an edited SVG republishes it", () => {
  const directory = "test/fixtures/icon-kit";
  const sources = releaseSources({ name: "fixture-icons", script: "scripts/build-icon-kit.ts", args: ["--set", directory] });
  expect(sources).toContain("src/icon-kit.ts");
  expect(touches(sources, `${directory}/heart.svg`)).toBe(true);
});
