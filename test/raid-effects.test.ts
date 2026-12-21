// Raid Defense's baked forestry and combat flipbooks (part of #136, docs/raid-effects.md): the deterministic 2D recipe
// bakes power-of-two straight-alpha atlases with transparent cell borders, no near-white texels and shape-distinct
// effects, carries BurstPresets inside the bounds of 3d-lab's compileBurst and a cue mapping onto its own keys,
// packages them as a verified static-glb-png-v1 tar and replays to the same bytes.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { verifyAssetBundleTar } from "../src/asset-bundle-pack.js";
import { readAssetBundleAsset, verifyAssetBundle } from "../src/asset-bundle.js";
import { burstPresetErrors } from "../src/effect-flipbook-raster.ts";
import {
  RAID_EFFECT_CUES, RAID_EFFECT_KINDS, RAID_EFFECT_LAYOUT, RAID_EFFECT_RECIPES, REDUCED_FLASH_LIMIT, rasterizeRaidEffectAtlas, transparentRgb,
  type RaidEffectKind,
} from "../src/raid-effect-flipbooks.ts";
import {
  RAID_EFFECTS_DESCRIPTOR_SCHEMA, RAID_EFFECTS_RELEASE, RAID_EFFECT_VARIANT, buildRaidEffects, raidEffectKey,
} from "../scripts/build-raid-effects.ts";
import { conforms, decodePng } from "./effect-flipbook-helpers.ts";

const schemaUrl = new URL("../schemas/raid-effects-descriptor-v1.schema.json", import.meta.url);
const { width, height, cell, columns, rows, frameCount } = RAID_EFFECT_LAYOUT;
const atlases = new Map(RAID_EFFECT_KINDS.map((kind) => [kind, rasterizeRaidEffectAtlas(kind)]));

const alphaAt = (kind: RaidEffectKind, frame: number, x: number, y: number) =>
  atlases.get(kind)![(((Math.floor(frame / columns) * cell + y) * width) + (frame % columns) * cell + x) * 4 + 3]!;
function mask(kind: RaidEffectKind, frame: number): boolean[] {
  const out: boolean[] = [];
  for (let y = 0; y < cell; y += 1) for (let x = 0; x < cell; x += 1) out.push(alphaAt(kind, frame, x, y) > 64);
  return out;
}
function bounds(kind: RaidEffectKind, frame: number) {
  let x0 = cell, x1 = -1, y0 = cell, y1 = -1;
  for (let y = 0; y < cell; y += 1) for (let x = 0; x < cell; x += 1) if (alphaAt(kind, frame, x, y) > 32) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  return { w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

test("every preset stays inside 3d-lab's BurstPreset bounds, subtle is lighter, and every cue names known effects", () => {
  for (const kind of RAID_EFFECT_KINDS) {
    const { presets } = RAID_EFFECT_RECIPES[kind];
    for (const [name, preset] of Object.entries(presets)) assert.deepEqual(burstPresetErrors(preset), [], `${kind}/${name}`);
    assert.ok(presets.subtle.count < presets.standard.count, `${kind} subtle is lighter`);
    assert.ok(presets.subtle.lifetime <= presets.standard.lifetime, `${kind} subtle is no longer`);
  }
  const cued = new Set(Object.values(RAID_EFFECT_CUES).flatMap((cue) => cue.effects));
  assert.deepEqual([...cued].sort(), [...RAID_EFFECT_KINDS].sort(), "every effect belongs to a cue and every cue effect exists");
  assert.equal(RAID_EFFECTS_RELEASE, "raid-effects", "one rolling release, never numbered");
});

test("each atlas is a power-of-two grid of visible, centred frames that fade out, with transparent cell borders", () => {
  assert.ok((width & (width - 1)) === 0 && (height & (height - 1)) === 0, "power-of-two texture");
  assert.equal(width, cell * columns); assert.equal(height, cell * rows);
  for (const kind of RAID_EFFECT_KINDS) {
    const pixels = atlases.get(kind)!, [hr, hg, hb] = transparentRgb(kind);
    assert.deepEqual(pixels, rasterizeRaidEffectAtlas(kind), `${kind} rasterizes deterministically`);
    const coverage: number[] = [];
    for (let frame = 0; frame < frameCount; frame += 1) {
      const ox = (frame % columns) * cell, oy = Math.floor(frame / columns) * cell;
      let sum = 0, cx = 0, cy = 0;
      for (let y = 0; y < cell; y += 1) for (let x = 0; x < cell; x += 1) {
        const i = ((oy + y) * width + ox + x) * 4, a = pixels[i + 3]!;
        if (x < 2 || y < 2 || x >= cell - 2 || y >= cell - 2) assert.equal(a, 0, `${kind} frame ${frame} border (${x}, ${y}) is transparent`);
        if (a === 0) assert.deepEqual([pixels[i], pixels[i + 1], pixels[i + 2]], [hr, hg, hb], `${kind} hidden RGB avoids a dark fringe`);
        else assert.ok(Math.min(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!) < REDUCED_FLASH_LIMIT, `${kind} frame ${frame} has no near-white texel`);
        sum += a; cx += a * x; cy += a * y;
      }
      coverage.push(sum / 255);
      if (frame < frameCount - 1) {
        assert.ok(sum > 0, `${kind} frame ${frame} is visible`);
        assert.ok(Math.abs(cx / sum - cell / 2) < 12 && Math.abs(cy / sum - cell / 2) < 14, `${kind} frame ${frame} stays near the cell centre`);
      }
    }
    assert.ok(coverage[frameCount - 1]! < Math.max(...coverage) * 0.1, `${kind} fades out by its last frame`);
  }
});

test("the effects differ by shape, not only by hue", () => {
  // The arrow's slim hit star and splinters cover far less of the cell than the cannon's smoke cloud once its flash has gone.
  const area = (kind: RaidEffectKind, frame: number) => mask(kind, frame).filter(Boolean).length;
  for (let frame = 6; frame < 13; frame += 1) {
    assert.ok(area("cannonImpact", frame) > 2 * area("arrowImpact", frame), `the cannon cloud outweighs the arrow pop at frame ${frame}`);
  }
  const chip = bounds("woodChips", 4); // edge-on and nearly level
  assert.ok(Math.max(chip.w, chip.h) >= 3 * Math.min(chip.w, chip.h), `the wood chip is elongated (${chip.w}×${chip.h})`);
  const dust = bounds("sawdust", 6);
  assert.ok(dust.w > 1.4 * dust.h, `the sawdust is low and wide (${dust.w}×${dust.h})`);
  assert.ok(RAID_EFFECT_RECIPES.cannonImpact.scale > 2 * RAID_EFFECT_RECIPES.arrowImpact.scale, "the cannon blast is drawn larger than the arrow pop");
});

test("the build packages verified atlases with a schema-conforming descriptor and replays to the same tar", { timeout: 120_000 }, async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "raid-effects-"));
  const replayDir = await mkdtemp(path.join(os.tmpdir(), "raid-effects-replay-"));
  try {
    const built = await buildRaidEffects({ outDir });
    await verifyAssetBundleTar(await readFile(built.tar), { sha256: built.tarSha256, ref: built.exportRef });
    const { manifest } = await verifyAssetBundle(built.bundleDir, built.exportRef);
    assert.deepEqual(manifest.assets.map((entry) => `${entry.key}/${entry.variant}`).sort(), RAID_EFFECT_KINDS.map((kind) => `${raidEffectKey(kind)}/${RAID_EFFECT_VARIANT}`).sort());
    assert.deepEqual(RAID_EFFECT_KINDS.map(raidEffectKey), ["wood-chips.flipbook", "sawdust.flipbook", "arrow-impact.flipbook", "cannon-impact.flipbook"]);

    const d = JSON.parse(await readFile(built.descriptorPath, "utf8"));
    const schema = JSON.parse(await readFile(schemaUrl, "utf8"));
    assert.equal(d.schema, RAID_EFFECTS_DESCRIPTOR_SCHEMA);
    assert.deepEqual(conforms(schema, d, schema), []);
    assert.deepEqual(d.cues.harvest.effects, ["wood-chips.flipbook", "sawdust.flipbook"]);
    for (const [index, effect] of d.effects.entries()) {
      const png = await readAssetBundleAsset(built.bundleDir, manifest, effect.key, effect.variant);
      assert.equal(Buffer.from(png).length, effect.png.byteLength);
      const decoded = decodePng(png);
      assert.deepEqual([decoded.width, decoded.height], [effect.atlas.width, effect.atlas.height]);
      assert.deepEqual(decoded.pixels, atlases.get(RAID_EFFECT_KINDS[index]!), `${effect.key} PNG round-trips the baked pixels`);
    }
    assert.equal(built.lineage.release, RAID_EFFECTS_RELEASE);

    const replay = await buildRaidEffects({ outDir: replayDir });
    assert.equal(replay.tarSha256, built.tarSha256, "an independent rebuild packs the same tar");
  } finally {
    await rm(outDir, { recursive: true, force: true });
    await rm(replayDir, { recursive: true, force: true });
  }
});
