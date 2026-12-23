import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { Document, NodeIO } from "@gltf-transform/core";
import { resolveAssetObject, storeAssetObject } from "../src/asset-store.js";
import {
  WORLD_GENERATE_OPERATION,
  WORLD_GENERATION_PROVIDERS,
  createWorldGenerateOperationBuildIdentity,
  createWorldGenerateOperationExecutor,
  defineWorldGenerationProvider,
} from "../src/world-generate-operation.js";

async function workspace() {
  return mkdtemp(path.join(os.tmpdir(), "asset-tooling-world-generate-"));
}

/** `placed: false` keeps the mesh out of every scene. */
async function triangleGlb({ placed = true } = {}) {
  const document = new Document();
  const buffer = document.createBuffer();
  const position = document
    .createAccessor()
    .setType("VEC3")
    .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))
    .setBuffer(buffer);
  const mesh = document.createMesh("world").addPrimitive(document.createPrimitive().setAttribute("POSITION", position));
  document.createScene("scene").addChild(document.createNode("world").setMesh(placed ? mesh : null));
  return Buffer.from(await new NodeIO().writeBinary(document));
}

const PLY = Buffer.from(
  "ply\nformat binary_little_endian 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nend_header\n" +
    "\0".repeat(24),
  "latin1",
);

function spz(points: number) {
  const header = Buffer.alloc(16);
  header.writeUInt32LE(0x5053474e, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(points, 8);
  return gzipSync(header);
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function fakeProvider(overrides: Record<string, unknown> = {}, bundle?: (request: any) => unknown) {
  const calls: any[] = [];
  const provider = {
    id: "fake-world",
    kind: "cloud",
    conditioning: ["image", "multi-image", "video"],
    sourceMediaTypes: ["image/png", "video/mp4"],
    maxSources: 4,
    representations: ["splat", "visual-mesh", "collider-mesh"],
    prompt: true,
    seed: "optional",
    exactCapable: false,
    async generate(request: any) {
      calls.push(request);
      if (bundle) return bundle(request);
      return {
        modelVersion: "fake-world-2026-12",
        representations: {
          splat: { mediaType: "application/x-spz", bytes: spz(3) },
          "visual-mesh": { mediaType: "model/gltf-binary", bytes: await triangleGlb() },
          "collider-mesh": { mediaType: "model/gltf-binary", bytes: await triangleGlb() },
        },
        frame: {
          coordinateSystem: { up: "-y", handedness: "right", cameraConvention: "opencv" },
          cameras: [
            {
              id: "cam-0",
              sourceId: request.conditioning.sources[0].id,
              cameraToWorld: IDENTITY,
              intrinsics: { fx: 500, fy: 500, cx: 0.5, cy: 0.5, width: 1, height: 1 },
            },
          ],
          transforms: { "world-to-floor": IDENTITY },
        },
        metadata: { jobId: "job-1", region: "eu" },
      };
    },
    ...overrides,
  };
  return { provider, calls };
}

async function storeSource(root: string, kind: string, mediaType: string, text: string) {
  return (await storeAssetObject(root, { bytes: Buffer.from(text), kind, mediaType })).asset;
}

function request(overrides: Record<string, unknown> = {}) {
  return {
    provider: { id: "fake-world", modelId: "fake/world", modelVersion: "2026-12", parameters: { detail: 2 } },
    conditioning: { mode: "image", sources: [{ id: "front" }] },
    prompt: "a quiet harbour at dusk",
    quality: "standard",
    representations: { splat: "required", "visual-mesh": "optional", "collider-mesh": "omit" },
    ...overrides,
  };
}

async function objectCount(root: string) {
  try {
    return (await readdir(path.join(root, ".asset-tooling", "objects"), { recursive: true })).length;
  } catch {
    return 0;
  }
}

test("world.generate@1 descriptor keeps every representation independently optional", () => {
  assert.equal(WORLD_GENERATE_OPERATION.id, "world.generate");
  assert.equal(WORLD_GENERATE_OPERATION.version, "1");
  const outputs = Object.fromEntries(WORLD_GENERATE_OPERATION.outputs.map((port: any) => [port.id, port.required]));
  assert.deepEqual(outputs, { splat: false, "visual-mesh": false, "collider-mesh": false, "provider-frame": true });
  assert.deepEqual(WORLD_GENERATION_PROVIDERS, []);
});

test("generation stores requested representations with source, provider and provider-frame provenance", async () => {
  const root = await workspace();
  try {
    const { provider, calls } = fakeProvider();
    const source = await storeSource(root, "image", "image/png", "png-bytes");
    const execute = createWorldGenerateOperationExecutor({ providers: [provider] });
    const result = await execute(root, { parameters: request(), inputs: { sources: [source] } });

    assert.deepEqual(Object.keys(result.outputs).sort(), ["provider-frame", "splat", "visual-mesh"]);
    assert.deepEqual(result.observations.discarded, ["collider-mesh"]);
    assert.equal(result.observations.reproducibility, "approximate");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].conditioning.sources[0].sha256, source.sha256);
    assert.equal(Buffer.from(calls[0].conditioning.sources[0].bytes).toString(), "png-bytes");

    const splat = result.outputs.splat as any;
    assert.equal(splat.kind, "splat");
    assert.equal(splat.mediaType, "application/x-spz");
    assert.equal(splat.metadata.provider.requestedModelVersion, "2026-12");
    assert.equal(splat.metadata.provider.reportedModelVersion, "fake-world-2026-12");
    assert.equal(splat.metadata.conditioning.sources[0].sha256, source.sha256);
    assert.equal(splat.metadata.coordinates, "provider");
    assert.equal(splat.metadata.reproducibility, "approximate");

    const frame = JSON.parse((await resolveAssetObject(root, result.outputs["provider-frame"])).toString());
    assert.equal(frame.authority, "provider");
    assert.deepEqual(frame.coordinateSystem, { up: "-y", handedness: "right", cameraConvention: "opencv" });
    assert.equal(frame.cameras[0].sourceId, "front");
    assert.equal(frame.representations.splat.points, 3);
    assert.deepEqual(frame.providerMetadata, { jobId: "job-1", region: "eu" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("build identity binds source bytes and is stable; exact-capable providers stay unverified", async () => {
  const root = await workspace();
  try {
    const { provider } = fakeProvider({ exactCapable: true });
    const a = await storeSource(root, "image", "image/png", "a");
    const b = await storeSource(root, "image", "image/png", "b");
    const identity = (source: unknown) =>
      createWorldGenerateOperationBuildIdentity(root, { parameters: request(), inputs: { sources: [source] } }, { providers: [provider] });
    assert.deepEqual(identity(a), identity(a));
    assert.notDeepEqual(identity(a), identity(b));
    assert.equal(identity(a).implementation.reproducibility, "unverified-exact-capable");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("conditioning modes, provider capabilities and requests fail closed before generation", async () => {
  const root = await workspace();
  try {
    const { provider, calls } = fakeProvider({ prompt: false, seed: "none", representations: ["splat"] });
    const image = await storeSource(root, "image", "image/png", "i");
    const image2 = await storeSource(root, "image", "image/png", "j");
    const jpeg = await storeSource(root, "image", "image/jpeg", "k");
    const execute = createWorldGenerateOperationExecutor({ providers: [provider] });
    const run = (parameters: Record<string, unknown>, sources: unknown[]) => execute(root, { parameters, inputs: { sources } });
    const base = { prompt: undefined, representations: { splat: "required", "visual-mesh": "omit", "collider-mesh": "omit" } };
    const clean = (value: Record<string, unknown>) => JSON.parse(JSON.stringify(request({ ...base, ...value })));

    await assert.rejects(run(clean({ conditioning: { mode: "image", sources: [{ id: "a" }, { id: "b" }] } }), [image, image2]), /exactly one image/);
    await assert.rejects(run(clean({ conditioning: { mode: "multi-image", sources: [{ id: "a" }] } }), [image]), /two or more/);
    await assert.rejects(run(clean({ conditioning: { mode: "video", sources: [{ id: "a" }] } }), [image]), /exactly one video/);
    await assert.rejects(run(clean({}), [jpeg]), /cannot read source 0 as image\/jpeg/);
    await assert.rejects(run(clean({ conditioning: { mode: "image", sources: [{ id: "a" }, { id: "b" }] } }), [image]), /describe each/);
    await assert.rejects(run(clean({ prompt: "x" }), [image]), /does not accept a prompt/);
    await assert.rejects(run(clean({ seed: "4" }), [image]), /no user-controlled seed/);
    await assert.rejects(run(clean({ representations: { splat: "omit", "visual-mesh": "required", "collider-mesh": "omit" } }), [image]), /required visual-mesh/);
    await assert.rejects(run(clean({ representations: { splat: "omit", "visual-mesh": "omit", "collider-mesh": "omit" } }), [image]), /at least one/);
    await assert.rejects(run(clean({ provider: { id: "other", modelId: "m", modelVersion: "1", parameters: {} } }), [image]), /not registered/);
    await assert.rejects(run(clean({ provider: { id: "fake-world", modelId: "m", modelVersion: "1", parameters: { apiKey: "x" } } }), [image]), /credential/);
    assert.equal(calls.length, 0);
    assert.throws(() => defineWorldGenerationProvider({ ...provider, kind: "remote" }), /kind/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("invalid or incomplete provider bundles store nothing", async () => {
  const root = await workspace();
  try {
    const source = await storeSource(root, "image", "image/png", "p");
    const before = await objectCount(root);
    const glb = await triangleGlb();
    const cases: Array<[unknown, RegExp]> = [
      [{ modelVersion: "v", representations: { "visual-mesh": { mediaType: "model/gltf-binary", bytes: glb } } }, /missing the required splat/],
      [{ modelVersion: "v", representations: { splat: { mediaType: "application/x-spz", bytes: Buffer.from("not gzip") } } }, /not a gzip-compressed SPZ/],
      [{ modelVersion: "v", representations: { splat: { mediaType: "application/x-spz", bytes: spz(0) } } }, /no splat points/],
      [{ modelVersion: "v", representations: { splat: { mediaType: "application/x-ply", bytes: PLY }, "visual-mesh": { mediaType: "model/gltf-binary", bytes: Buffer.from("glTF") } } }, /visual-mesh/],
      [{ modelVersion: "v", representations: { splat: { mediaType: "application/x-ply", bytes: PLY }, "collider-mesh": { mediaType: "model/gltf-binary", bytes: Buffer.from("x") } } }, /collider-mesh/],
      [{ modelVersion: "v", representations: { splat: { mediaType: "application/x-ply", bytes: PLY }, "visual-mesh": { mediaType: "model/gltf-binary", bytes: await triangleGlb({ placed: false }) } } }, /visual-mesh contains no rendered geometry/],
      [{ modelVersion: "v", representations: { splat: { mediaType: "image/png", bytes: PLY } } }, /mediaType/],
      [{ modelVersion: "v", representations: { splat: { mediaType: "application/x-ply", bytes: PLY } }, frame: { cameras: [{ id: "c", sourceId: "nope", cameraToWorld: IDENTITY }] } }, /names no conditioning source/],
      [{ modelVersion: "v", representations: { splat: { mediaType: "application/x-ply", bytes: PLY } }, frame: { cameras: [{ id: "c", cameraToWorld: [1, 2] }] } }, /16 numbers/],
      [{ modelVersion: "v", representations: { splat: { mediaType: "application/x-ply", bytes: PLY } }, metadata: { auth: { accessToken: "x" } } }, /credential/],
      [{ representations: { splat: { mediaType: "application/x-ply", bytes: PLY } } }, /modelVersion/],
    ];
    for (const [bundle, pattern] of cases) {
      const { provider } = fakeProvider({}, () => bundle);
      const execute = createWorldGenerateOperationExecutor({ providers: [provider] });
      await assert.rejects(execute(root, { parameters: request(), inputs: { sources: [source] } }), pattern);
    }
    assert.equal(await objectCount(root), before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("video conditioning with a PLY splat and no declared coordinate system records it as undeclared", async () => {
  const root = await workspace();
  try {
    const { provider } = fakeProvider({}, () => ({
      modelVersion: "v",
      representations: { splat: { mediaType: "application/x-ply", bytes: PLY } },
    }));
    const video = await storeSource(root, "video", "video/mp4", "mp4");
    const execute = createWorldGenerateOperationExecutor({ providers: [provider] });
    const result = await execute(root, {
      parameters: request({ conditioning: { mode: "video", sources: [{ id: "walkthrough" }] } }),
      inputs: { sources: [video] },
    });
    assert.deepEqual(Object.keys(result.outputs).sort(), ["provider-frame", "splat"]);
    const frame = JSON.parse((await resolveAssetObject(root, result.outputs["provider-frame"])).toString());
    assert.equal(frame.coordinateSystem, "undeclared");
    assert.deepEqual(frame.cameras, []);
    assert.equal(frame.representations.splat.points, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
