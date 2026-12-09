// Alpha-coverage evidence (scripts/alpha-coverage.ts): cut-out cards are alpha-tested against their own KTX2 texture,
// each level's coverage is compared with LOD0's, and a texture the measurement cannot read leaves it not captured.
import test from "node:test";
import assert from "node:assert/strict";
import { alphaCoverage, measurableAlphaCoverage } from "../scripts/alpha-coverage.ts";
import { cards, halfAlpha } from "./fixtures/alpha-coverage/cards.ts";

test("cut-out cards are covered where their texture is opaque, and levels compare with LOD0", async () => {
  const ktx2 = await halfAlpha();
  const lod0 = cards([[-1, 1], [0, 1]], ktx2);
  assert.equal(measurableAlphaCoverage([lod0]), false, "LOD0 alone has nothing to compare");
  // The same opaque area as LOD0 (one wide card, half of it opaque), but in a different place.
  const moved = cards([[-1, 2]], ktx2);
  const { content, summary, captured } = await alphaCoverage([lod0, cards([[-1, 1], [0, 1]], ktx2), moved]);
  assert.equal(captured, true);
  const levels = (content as { levels: { ofLod0: number; iou: number[] | null; coverage: number[] }[] }).levels;
  assert.equal(levels[0]!.iou, null);
  assert.deepEqual(levels[1]!.iou, [1, 1, 1], "an identical level overlaps LOD0 exactly");
  assert.equal(levels[1]!.ofLod0, 1);
  // Seen almost face on, both levels cover about half their cards; the moved card overlaps LOD0 by a third.
  assert.ok(Math.abs(levels[2]!.ofLod0 - 1) < 0.1, `moved card covers as much (${levels[2]!.ofLod0})`);
  assert.ok(Math.abs(levels[2]!.iou![0]! - 1 / 3) < 0.08, `and overlaps LOD0 by about a third (${levels[2]!.iou![0]})`);
  assert.ok(levels[0]!.coverage[0]! > 0.05 && levels[0]!.coverage[0]! < 0.5, "only the opaque halves cover");
  assert.match(summary, /^alpha coverage from 3 views at 256 px: LOD0 [0-9.]+ of the frame; lod1 1× LOD0 \(IoU 1\.00–1\.00\), lod2 /);
});

test("a cut-out texture other than KTX2 leaves the evidence not captured, with the reason", async () => {
  const png = { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), mimeType: "image/png" };
  const { captured, summary } = await alphaCoverage([cards([[0, 1]], png), cards([[0, 1]], png)]);
  assert.equal(captured, false);
  assert.match(summary, /Leaves: base colour texture is image\/png, not image\/ktx2/);
});
