// Frame kits (docs/frame-kits.md): a set builds into SVGs, PNGs per scale, a descriptor and the colour tokens; a frame that
// would show a seam when stretched is refused with every other broken source; the manifest is checked.
import { afterAll, expect, test } from "bun:test";
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { FRAME_SET_FILE, buildFrameKit, parseFrameSet } from "../src/frame-kit.ts";
import { sha256Bytes } from "../src/hash.js";
import { conforms, decodePng } from "./effect-flipbook-helpers.ts";

const work = await mkdtemp(path.join(os.tmpdir(), "frame-kit-"));
afterAll(() => rm(work, { recursive: true, force: true }));

const svg = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24">${inner}</svg>`;
/** Rounded corners of 6 units, and an ornament in the top left one. */
const FRAME = svg('<rect width="32" height="24" rx="6" fill="#204060"/><circle cx="5" cy="5" r="3" fill="#ff0000"/>');
const frame = { id: "panel", source: "panel.svg", slice: [8, 6, 6, 8], inset: [2, 2, 2, 2] };
const set = { schema: "frame-set-v1", set: "skin", provenance: "Test drawing.", scales: [1, 2], tokens: { "--primary": "#204060" }, frames: [frame] };

async function writeSet(name: string, manifest: unknown, sources: Record<string, string>) {
  const directory = path.join(work, name);
  await mkdir(directory);
  await writeFile(path.join(directory, FRAME_SET_FILE), JSON.stringify(manifest));
  for (const [file, text] of Object.entries(sources)) await writeFile(path.join(directory, file), text);
  return directory;
}

test("a set builds into its SVGs, one PNG per scale, a descriptor with the slices and the tokens", async () => {
  const outDir = path.join(work, "out");
  const { descriptorPath } = await buildFrameKit({ setDir: await writeSet("set", set, { "panel.svg": FRAME }), outDir });
  const descriptor = JSON.parse(await readFile(descriptorPath, "utf8"));
  const schema = await Bun.file(new URL("../schemas/frame-kit-descriptor-v1.schema.json", import.meta.url)).json();
  expect(conforms(schema, descriptor, schema)).toEqual([]);

  const read = async (pin: { file: string; sha256: string; byteLength: number }) => {
    const bytes = await readFile(path.join(outDir, pin.file));
    expect([sha256Bytes(bytes), bytes.byteLength]).toEqual([pin.sha256, pin.byteLength]);
    return bytes;
  };
  const [panel] = descriptor.frames;
  expect([panel.id, panel.width, panel.height, panel.slice, panel.inset]).toEqual(["panel", 32, 24, frame.slice, frame.inset]);
  expect((await read(panel.svg)).toString("utf8")).toBe(FRAME);
  for (const png of panel.png) {
    const image = decodePng(await read(png));
    expect([image.width, image.height]).toEqual([32 * png.scale, 24 * png.scale]);
  }
  expect(JSON.parse((await read(descriptor.tokens)).toString("utf8"))).toEqual(set.tokens);
});

test("frames that change where they stretch, and other broken sources, are reported together and nothing is written", async () => {
  const outDir = path.join(work, "broken");
  const setDir = await writeSet("broken-set", {
    ...set,
    frames: [
      { ...frame, id: "good" },
      { ...frame, id: "corner", slice: [8, 6, 4, 8] },
      { ...frame, id: "wide", slice: [8, 24, 6, 8] },
      { ...frame, id: "gone", source: "gone.svg" },
      { ...frame, id: "text", source: "text.svg" },
      { ...frame, id: "row", source: "row.svg" },
    ],
  }, {
    "panel.svg": FRAME, "text.svg": svg("<text>A</text>"),
    // An ornament on the top edge, right of the left slice.
    "row.svg": svg('<rect width="32" height="24" fill="#204060"/><circle cx="16" cy="3" r="2" fill="#ff0000"/>'),
  });
  const error = await buildFrameKit({ setDir, outDir }).then(() => undefined, (reason: Error) => reason);
  expect(error?.message).toContain("5 frame(s) cannot be built");
  for (const expected of [
    "corner: panel.svg changes inside the stretched middle at 1x, 2x", "row: row.svg changes inside the stretched middle",
    "wide: the slice leaves no middle", "gone: gone.svg does not exist", "text: text.svg element <text> is not supported",
  ]) expect(error?.message).toContain(expected);
  expect((await readdir(outDir)).filter((file) => file.startsWith("skin."))).toEqual([]);
});

test("the manifest is checked", () => {
  const cases: [object, RegExp][] = [
    [{ schema: "frame-set-v2" }, /schema must be/], [{ colour: 1 }, /unknown field 'colour'/], [{ provenance: "" }, /provenance/],
    [{ scales: [2, 1] }, /ascending/], [{ tokens: { primary: "#204060" } }, /custom property/], [{ tokens: { "--primary": "green" } }, /#rrggbb/],
    [{ frames: [] }, /at least one frame/], [{ frames: [frame, frame] }, /'panel' is listed twice/], [{ frames: [{ ...frame, slice: [8] }] }, /top, right, bottom and left/],
    [{ frames: [{ ...frame, source: "../panel.svg" }] }, /relative \.svg path/],
  ];
  for (const [change, expected] of cases) expect(() => parseFrameSet({ ...set, ...change })).toThrow(expected);
});
