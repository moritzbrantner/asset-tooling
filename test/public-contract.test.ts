import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import * as publicApi from "../src/index.js";

const PUBLISHED_SCHEMA_BLOBS = {
  "arena-kit-descriptor-v1.schema.json": "231120922d1db05de997cf7e0feae7979e331856",
  "asset-bundle-v1.schema.json": "2de513d0ca3733eae9d4f5e3c95de87a3db4ac5f",
  "asset-bundle-v2.schema.json": "7dd87542fb9e4d0a03ba2bf1be7f4312ef3eebaa",
  "asset-bundle-v3.schema.json": "caf63ba526ad50fbae3a74e1725e0e1536b1a36f",
  "asset-bundle-v4.schema.json": "66c12b7bbab9dd4b49aad129ac8e86929f144dfa",
  "asset-bundle-v5.schema.json": "a37a3e16cc86dad14ce4019e30355c376b5a8487",
  "asset-bundle-v6.schema.json": "beb047c39826e5a92fce2824b65f3458fe96312f",
  "asset-spec-v1.schema.json": "9e0cd63b4e5d83a02cbb3628e7e1e59aec024588",
  "audio-asset-v1.schema.json": "193934f6128ff2ad94152018d60713b5e0e03b4b",
  "combat-sounds-descriptor-v1.schema.json": "1a76700bb44a639015187c4960a92ce6556ac9b4",
  "crypt-kit-descriptor-v1.schema.json": "c81fb47595a9b94c4db764c151ac7248d122fb7e",
  "feedback-kits-descriptor-v1.schema.json": "68ec669c019d7b79a407e021dd1136b9077b837f",
  "farm-structures-descriptor-v1.schema.json": "7e081372081659fed650dd4210026a1a38bba383",
  "generation-receipt-v1.schema.json": "472719e19daa3373de50cfd54ab52519bcbe60d5",
  "generation-receipt-v2.schema.json": "6503467dfdd69f05e32b3d9ec630939f442d80d1",
  "geometry-nodes-request-v1.schema.json": "e14ba92a63669ca06b2956e87a413e95afd6af34",
  "geometry-nodes-sidecar-v1.schema.json": "d31ab4050b3e0b2b69b7ca3f627aeaed54cd31d4",
  "geometry-nodes-sidecar-v2.schema.json": "1d0443f11aca637472736ab683d4f87ee60b112b",
  "humanoid-item-v1.schema.json": "64f762e846376ceb1d2dad51b73887abf618adb2",
  "humanoid-item-v2.schema.json": "7bfd432969c0bbdd423149978ff54168326e0b7e",
  "humanoid-sockets-v1.schema.json": "4524e391215aabc02bc535e8fc13a9b1f9d63ed5",
  "humanoid-sockets-v2.schema.json": "dd179362a11a5faefea353f557441cb03a768662",
  "model-acquisition-receipt-v1.schema.json": "acf30491a7e44c665b02e773492ee56407751759",
  "outpost-kit-descriptor-v1.schema.json": "5a4c8c263c0f534636cc8e2c22c93514dfcacb99",
  "outpost-kit-descriptor-v2.schema.json": "b160728c3aadf763b64f05cee16209482de87507",
  "processing-handoff-v1.schema.json": "a3786363ec227307207e9331c3257701f01abbc2",
  "processing-receipt-v1.schema.json": "30bbc442c12fbf65f62073fbbec58247f79f6293",
  "processing-receipt-v2.schema.json": "417820551f5033140addac3684a4ed105ede6195",
  "settlement-props-descriptor-v1.schema.json": "92ce800c43d49ea4ce6fddfdcc8ee13e5964b08c",
  "settlement-props-descriptor-v2.schema.json": "57a934c91922e67ff38f3a41fb83fb9640672406",
  "settlement-props-descriptor-v3.schema.json": "cf0e88324e598bd6919e574fed693f4a9728b485",
  "shrine-kit-descriptor-v1.schema.json": "45b2c3f319d8e6b7b8b85b9c74ccdb1415dbf727",
  "shrine-kit-descriptor-v2.schema.json": "4359b9a8ca2ebbb6aec3bf2b89fa941a0ad7fb3d",
  "shrine-kit-descriptor-v3.schema.json": "6fadfdc9030f33b98fc17466793e9e01e2dc384e",
  "socket-grid-kit-descriptor-v1.schema.json": "db8e33297db2d7ed72aadf3624190d83501970da",
  "socket-grid-kit-descriptor-v2.schema.json": "d4b8a0fa57c87d7428ea1ef2fd56d36f046225c4",
  "socket-grid-kit-descriptor-v3.schema.json": "45f9114e007bb9039c087255e35a5e6c957bf524",
  "sound-bundle-descriptor-v1.schema.json": "6bd99b1ec47a7bcce7912dccea0f57d8d19b76f0",
  "sound-bundle-descriptor-v2.schema.json": "bf5df4e57bf9878ba88e7b28d1dda60b879dc08e",
  "zoo-scenery-descriptor-v1.schema.json": "01e41bd30a0945f59e30daf698d644751b6e0bc3",
  "zoo-scenery-descriptor-v2.schema.json": "25948e75f8bf8d54cf403c842d6130309669aeff",
  "zoo-scenery-descriptor-v3.schema.json": "2d9602ae8e97235a7e728dacffa203d7ccbdb283",
};

function repositoryTextBytes(bytes) {
  return Buffer.from(bytes.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
}

function gitBlobSha(bytes) {
  const repositoryBytes = repositoryTextBytes(bytes);
  const header = Buffer.from(`blob ${repositoryBytes.byteLength}\0`, "utf8");
  return createHash("sha1").update(header).update(repositoryBytes).digest("hex");
}

for (const [name, expectedSha] of Object.entries(PUBLISHED_SCHEMA_BLOBS)) {
  test(`published schema ${name} remains byte-for-byte immutable`, async () => {
    const bytes = await readFile(new URL(`../schemas/${name}`, import.meta.url));
    assert.equal(gitBlobSha(bytes), expectedSha);
  });
}

test("root package export remains deliberately small", () => {
  assert.deepEqual(Object.keys(publicApi).sort(), [
    "generateAsset",
    "prepareProcessingHandoff",
    "validateSpec",
    "verifyAsset",
  ]);
});

async function runCli(args) {
  const cliPath = fileURLToPath(new URL("../src/entry.ts", import.meta.url));
  const child = Bun.spawn([process.execPath, cliPath, ...args], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode };
}

test("CLI usage errors exit with code 2", async () => {
  const missingCommand = await runCli([]);
  assert.equal(missingCommand.exitCode, 2);
  assert.match(missingCommand.stderr, /Usage:/);

  const unknownCommand = await runCli(["unknown", "missing.json"]);
  assert.equal(unknownCommand.exitCode, 2);
  assert.match(unknownCommand.stderr, /Usage:/);
});

test("CLI execution failures exit with code 1", async () => {
  const result = await runCli(["fingerprint", "unexpected"]);
  assert.equal(result.exitCode, 1);
  assert.match(result.stderr, /fingerprint does not accept arguments/);
});
