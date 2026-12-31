// A sound bundle's own recordings (src/sound-recordings.ts): fetched once, checked, then read from the store.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { sha256Bytes } from "../src/hash.js";
import { fetchRecording, recordingMediaType } from "../src/sound-recordings.ts";

test("a recording is fetched once and refused when its bytes are not the recipe's", async () => {
  const bytes = new TextEncoder().encode("a wave"), store = await mkdtemp(path.join(os.tmpdir(), "recordings-"));
  let asked = 0;
  const server = Bun.serve({ port: 0, fetch: () => { asked += 1; return new Response(bytes); } });
  const recording = { title: "Wave", author: "Nobody", page: "https://example.org", url: `${server.url}wave.flac`, sha256: sha256Bytes(bytes) };
  try {
    for (let turn = 0; turn < 2; turn += 1) assert.deepEqual(new Uint8Array(await fetchRecording("wave", recording, store)), bytes);
    assert.equal(asked, 1);
    await assert.rejects(fetchRecording("wave", { ...recording, sha256: "0".repeat(64) }, store), /not the 0{64} of the recipe/);
  } finally {
    await server.stop(true);
    await rm(store, { recursive: true, force: true });
  }
});

test("the address says what kind of file a recording is", () => {
  assert.equal(recordingMediaType("https://example.org/a%20wind.flac"), "audio/flac");
  assert.throws(() => recordingMediaType("https://example.org/page"), /names no flac/);
});
