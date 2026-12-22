import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp } from "node:fs/promises";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import {
  IMAGE_EDIT_OPERATION,
  IMAGE_EDIT_PROVIDERS,
  createImageEditOperationBuildIdentity,
  executeImageEditOperation,
} from "../src/image-edit-operation.js";
import { RGBA8_IMAGE_MEDIA_TYPE, encodeRgba8Image, parseRgba8Image } from "../src/image-rgba8.js";

const KEEP = [0, 0, 0, 0];
const EDIT = [255, 255, 255, 255];

async function store(root, width, height, pixels) {
  const stored = await storeAssetObject(root, {
    bytes: encodeRgba8Image({ width, height, pixels: Uint8Array.from(pixels.flat()) }),
    kind: "image",
    mediaType: RGBA8_IMAGE_MEDIA_TYPE,
    metadata: {},
  });
  return stored.asset;
}

/** A horizontal ramp with a bright "object" in the middle of a 5x3 image. */
async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "asset-tooling-image-edit-"));
  const width = 5;
  const height = 3;
  const sourcePixels = [];
  const maskPixels = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const object = x === 2 && y === 1;
      sourcePixels.push(object ? [250, 10, 10, 255] : [x * 40, 100, 200, 255]);
      maskPixels.push(object ? EDIT : KEEP);
    }
  }
  return {
    root,
    source: await store(root, width, height, sourcePixels),
    mask: await store(root, width, height, maskPixels),
    empty: await store(root, width, height, maskPixels.map(() => KEEP)),
    full: await store(root, width, height, maskPixels.map(() => EDIT)),
    soft: await store(root, width, height, maskPixels.map((pixel, index) => (index === 0 ? [0, 0, 0, 128] : pixel))),
    small: await store(root, 1, 1, [EDIT]),
  };
}

const removal = { intent: "remove", emptyMask: "reject", provider: { id: "harmonic-fill", parameters: {} } };

test("image.edit@1 is a versioned provider-neutral descriptor", () => {
  assert.equal(IMAGE_EDIT_OPERATION.id, "image.edit");
  assert.equal(IMAGE_EDIT_OPERATION.version, "1");
  assert.deepEqual(
    IMAGE_EDIT_OPERATION.inputs.map((port) => port.id),
    ["source", "mask", "references"],
  );
  assert.deepEqual(IMAGE_EDIT_PROVIDERS.map((provider) => provider.id), ["harmonic-fill"]);
});

test("removal fills the masked object from its surroundings and labels the output as edited appearance", async () => {
  const { root, source, mask } = await fixture();
  const result = await executeImageEditOperation(root, { parameters: removal, inputs: { source, mask } });
  const output = parseRgba8Image(await resolveAssetObject(root, result.outputs.output));
  const at = (x, y) => Array.from(output.pixels.slice((y * 5 + x) * 4, (y * 5 + x) * 4 + 4));
  // The hole sits on a linear ramp, so the harmonic fill reproduces it exactly.
  assert.deepEqual(at(2, 1), [80, 100, 200, 255]);
  assert.deepEqual(at(0, 0), [0, 100, 200, 255]);

  const metadata = result.outputs.output.metadata;
  assert.equal(metadata.evidence, "edited-appearance");
  assert.equal(metadata.cameraObservation, false);
  assert.equal(metadata.sourceSha256, source.sha256);
  assert.equal(metadata.maskSha256, mask.sha256);
  assert.equal(metadata.provider.id, "harmonic-fill");
  assert.equal(metadata.provider.model.revision, "onion-peel-gauss-seidel-v1");
  assert.deepEqual(metadata.providerParameters, { iterations: 256 });
  assert.equal(metadata.reproducibility, "unverified-exact-capable");
  assert.equal(metadata.editedPixelCount, 1);
  assert.equal(result.observations.evidence, "edited-appearance");
});

test("build identity binds exact source and mask hashes and is stable", async () => {
  const { root, source, mask, empty } = await fixture();
  const first = await createImageEditOperationBuildIdentity(root, { parameters: removal, inputs: { source, mask } });
  const second = await createImageEditOperationBuildIdentity(root, { parameters: removal, inputs: { source, mask } });
  assert.deepEqual(first, second);
  assert.equal(first.inputs.source.sha256, source.sha256);
  assert.equal(first.inputs.mask.sha256, mask.sha256);
  const passthrough = { ...removal, emptyMask: "passthrough" };
  const withMask = await createImageEditOperationBuildIdentity(root, { parameters: passthrough, inputs: { source, mask } });
  const withEmpty = await createImageEditOperationBuildIdentity(root, { parameters: passthrough, inputs: { source, mask: empty } });
  assert.notDeepEqual(withMask, withEmpty);
});

test("empty masks follow the declared policy", async () => {
  const { root, source, empty } = await fixture();
  await assert.rejects(
    executeImageEditOperation(root, { parameters: removal, inputs: { source, mask: empty } }),
    /selects no pixels/,
  );
  const result = await executeImageEditOperation(root, {
    parameters: { ...removal, emptyMask: "passthrough" },
    inputs: { source, mask: empty },
  });
  const output = parseRgba8Image(await resolveAssetObject(root, result.outputs.output));
  const original = parseRgba8Image(await resolveAssetObject(root, source));
  assert.deepEqual(output.pixels, original.pixels);
  assert.equal(result.outputs.output.metadata.noOp, true);
  assert.equal(result.outputs.output.metadata.evidence, "edited-appearance");
});

test("invalid masks fail closed", async () => {
  const { root, source, soft, full, small } = await fixture();
  await assert.rejects(
    executeImageEditOperation(root, { parameters: removal, inputs: { source, mask: soft } }),
    /must be binary/,
  );
  await assert.rejects(
    executeImageEditOperation(root, { parameters: removal, inputs: { source, mask: small } }),
    /mask is 1x1 but the source is 5x3/,
  );
  await assert.rejects(
    executeImageEditOperation(root, { parameters: removal, inputs: { source, mask: full } }),
    /selects every pixel/,
  );
});

test("requests the provider cannot honor fail closed", async () => {
  const { root, source, mask } = await fixture();
  const run = (parameters, inputs = { source, mask }) => executeImageEditOperation(root, { parameters, inputs });
  await assert.rejects(run({ ...removal, intent: "masked-edit", prompt: "a stone" }), /not supported by provider/);
  await assert.rejects(run({ ...removal, prompt: "a stone" }), /prompt is not supported/);
  await assert.rejects(run({ ...removal, seed: "7" }), /unseeded provider/);
  await assert.rejects(run(removal, { source, mask, references: [source] }), /at most 0 reference images/);
  await assert.rejects(
    run({ ...removal, provider: { id: "harmonic-fill", parameters: { iterations: -1 } } }),
    /iterations must be an integer/,
  );
  await assert.rejects(run({ ...removal, provider: { id: "comfyui", parameters: {} } }), /provider.id must be one of/);
});
