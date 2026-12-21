import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import {
  assetObjectPortablePath,
  createAssetRefFromBytes,
  resolveAssetObject,
  storeAssetObject,
  storeAssetObjectFile,
  verifyAssetObject,
} from "../src/asset-store.js";

async function workspace() {
  return mkdtemp(path.join(os.tmpdir(), "asset-tooling-object-store-test-"));
}

test("asset objects are content-addressed, idempotent, and storage-neutral", async () => {
  const root = await workspace();
  try {
    const bytes = Buffer.from("deterministic intermediate asset\n", "utf8");
    const first = await storeAssetObject(root, {
      bytes,
      kind: "image",
      mediaType: "image/png",
      metadata: { width: 16, height: 8 },
    });
    const second = await storeAssetObject(root, {
      bytes,
      kind: "image",
      mediaType: "image/png",
      metadata: { height: 8, width: 16 },
    });

    assert.equal(first.status, "changed");
    assert.equal(second.status, "unchanged");
    assert.deepEqual(second.asset, first.asset);
    assert.equal(Object.hasOwn(first.asset, "path"), false);

    const portablePath = assetObjectPortablePath(first.asset);
    assert.match(
      portablePath,
      /^\.asset-tooling\/objects\/v1\/sha256\/[0-9a-f]{2}\/[0-9a-f]{64}$/,
    );
    assert.deepEqual(await resolveAssetObject(root, first.asset), bytes);
    assert.deepEqual(
      await readFile(path.join(root, ...portablePath.split("/"))),
      bytes,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("asset object resolution fails closed for missing or corrupted bytes", async () => {
  const root = await workspace();
  try {
    const bytes = Buffer.from("abc", "utf8");
    const asset = createAssetRefFromBytes(bytes, {
      kind: "binary",
      mediaType: "application/octet-stream",
    });

    await assert.rejects(() => resolveAssetObject(root, asset), /asset object .* is missing/);

    await storeAssetObject(root, {
      bytes,
      kind: asset.kind,
      mediaType: asset.mediaType,
    });
    const objectPath = path.join(root, ...assetObjectPortablePath(asset).split("/"));
    await writeFile(objectPath, Buffer.from("abd", "utf8"));

    await assert.rejects(() => resolveAssetObject(root, asset), /asset object .* hash mismatch/);
    await assert.rejects(
      () =>
        storeAssetObject(root, {
          bytes,
          kind: asset.kind,
          mediaType: asset.mediaType,
        }),
      /asset object .* hash mismatch/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("asset object store refuses symbolic-link escapes", async () => {
  if (process.platform === "win32") return;
  const root = await workspace();
  try {
    const outside = await workspace();
    try {
      await mkdir(path.join(root, ".asset-tooling"), { recursive: true });
      await symlink(outside, path.join(root, ".asset-tooling", "objects"));

      await assert.rejects(
        () =>
          storeAssetObject(root, {
            bytes: Buffer.from("must stay inside store", "utf8"),
            kind: "binary",
            mediaType: "application/octet-stream",
          }),
        /asset object path .* must not contain symbolic links/,
      );
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});


test("large local files can be imported and verified without changing object identity", async () => {
  const root = await workspace();
  try {
    const sourcePath = path.join(root, "local-model.zip");
    const bytes = Buffer.alloc(1024 * 1024 + 17, 0x5a);
    await writeFile(sourcePath, bytes);

    const first = await storeAssetObjectFile(root, {
      sourcePath,
      kind: "model",
      mediaType: "application/zip",
      metadata: { id: "fixture.model" },
    });
    const second = await storeAssetObjectFile(root, {
      sourcePath,
      kind: "model",
      mediaType: "application/zip",
      metadata: { id: "fixture.model" },
    });

    assert.equal(first.status, "changed");
    assert.equal(second.status, "unchanged");
    assert.deepEqual(second.asset, first.asset);
    assert.deepEqual(await verifyAssetObject(root, first.asset), first.asset);

    const objectPath = path.join(root, ...assetObjectPortablePath(first.asset).split("/"));
    await writeFile(objectPath, Buffer.alloc(bytes.length, 0x59));
    await assert.rejects(
      () => verifyAssetObject(root, first.asset),
      /asset object .* hash mismatch/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("#427: concurrent stores of one object all succeed, and a reader never sees it partly written", async () => {
  const root = await workspace();
  try {
    const bytes = Buffer.alloc(8 * 1024 * 1024, 7);
    const options = { bytes, kind: "mesh", mediaType: "model/gltf-binary" };
    const results = await Promise.all(Array.from({ length: 8 }, async () => {
      const stored = await storeAssetObject(root, options);
      assert.equal((await resolveAssetObject(root, stored.asset)).byteLength, bytes.byteLength);
      return stored.status;
    }));
    assert.equal(results.filter((status) => status === "changed").length, 1);
    const directory = path.dirname(path.join(root, assetObjectPortablePath(createAssetRefFromBytes(bytes, options))));
    assert.deepEqual((await readdir(directory)).filter((name) => name.endsWith(".partial")), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a source changed after hashing cannot occupy the original object's path", async () => {
  const root = await workspace();
  try {
    const sourcePath = path.join(root, "import.bin");
    const bytes = Buffer.from("original");
    const options = { kind: "model", mediaType: "application/octet-stream" };
    const asset = createAssetRefFromBytes(bytes, options);
    const target = path.join(root, assetObjectPortablePath(asset));
    await writeFile(sourcePath, bytes);

    // AssetRef construction reads metadata after hashing, before copying.
    // Replace the source at that boundary without racing a timer or watcher.
    const metadata = new Proxy({ label: "fixture" }, {
      ownKeys(target) {
        writeFileSync(sourcePath, "modified");
        return Reflect.ownKeys(target);
      },
    });
    await assert.rejects(storeAssetObjectFile(root, { sourcePath, ...options, metadata }), /hash mismatch/);
    assert.deepEqual(await readdir(path.dirname(target)), []);
    await writeFile(sourcePath, bytes);
    const retry = await storeAssetObjectFile(root, { sourcePath, ...options });
    assert.equal(retry.status, "changed");
    assert.deepEqual(await resolveAssetObject(root, retry.asset), bytes);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("byte and file imports share one verified winner even when the caller reuses its buffer", async () => {
  const root = await workspace();
  try {
    const sourcePath = path.join(root, "sample.bin");
    const bytes = Buffer.alloc(1024 * 1024 + 7, 42);
    const options = { kind: "audio", mediaType: "audio/wav" };
    await writeFile(sourcePath, bytes);
    const caller = new Uint8Array(bytes);
    const pending = storeAssetObject(root, { bytes: caller, ...options });
    caller.fill(0);
    const results = await Promise.all([
      pending,
      ...Array.from({ length: 4 }, () => storeAssetObjectFile(root, { sourcePath, ...options })),
    ]);
    assert.equal(results.filter(({ status }) => status === "changed").length, 1);
    const asset = createAssetRefFromBytes(bytes, options);
    for (const result of results) assert.deepEqual(result.asset, asset);
    assert.deepEqual(await resolveAssetObject(root, asset), bytes);
    const directory = path.dirname(path.join(root, assetObjectPortablePath(asset)));
    assert.deepEqual(await readdir(directory), [asset.sha256]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("file imports match byte identities for empty, exact-buffer and partial reads", async () => {
  const root = await workspace();
  try {
    const sourcePath = path.join(root, "sample.bin");
    const options = { kind: "binary", mediaType: "application/octet-stream" };
    for (const length of [0, 1, 256 * 1024, 512 * 1024 + 3]) {
      const bytes = Buffer.alloc(length, 0x7f);
      if (length > 0) bytes[length - 1] = 0xff;
      await writeFile(sourcePath, bytes);
      const { asset } = await storeAssetObjectFile(root, { sourcePath, ...options });
      assert.deepEqual(asset, createAssetRefFromBytes(bytes, options));
      assert.deepEqual(await verifyAssetObject(root, asset), asset);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
