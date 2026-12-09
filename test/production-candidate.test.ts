// #895: composable processing profiles and the hash-bound production candidate manifest.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRMeshQuantization } from "@gltf-transform/extensions";
import { stablePrettyJson } from "../src/canonical.js";
import { sha256Bytes } from "../src/hash.js";
import {
  COLLISION_SHAPES,
  COLLISION_SPACES,
  EVIDENCE_KEYS,
  PROCESSING_FACETS,
  TECHNICAL_CHECKS,
  composeProcessingProfile,
  processingProfileSha256,
} from "../src/processing-profiles.js";
import {
  createProductionCandidate,
  productionCandidateInput,
  verifyProductionCandidate,
  type ProductionCandidateInput,
} from "../src/production-candidate.js";
import { FIXTURE_DIRECTORY, buildProductionCandidateFixtures } from "../scripts/build-production-candidate-fixtures.ts";

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, "..");
const FIXTURES = ["static-crate", "skinned-limb"];

/** The JSON Schema subset the candidate schema uses, with oneOf, null and additionalProperties schemas. */
function conforms(schema: any, value: any, root: any, at = "$"): string[] {
  if (schema.$ref) return conforms(root.$defs[schema.$ref.split("/").pop()], value, root, at);
  if (schema.oneOf) {
    const matches = schema.oneOf.filter((option: any) => conforms(option, value, root, at).length === 0).length;
    return matches === 1 ? [] : [`${at} matches ${matches} oneOf options`];
  }
  if ("const" in schema) return value === schema.const ? [] : [`${at} is not ${schema.const}`];
  if (schema.enum) return schema.enum.includes(value) ? [] : [`${at} is not one of ${schema.enum}`];
  if (schema.type === "null") return value === null ? [] : [`${at} is not null`];
  if (schema.type === "number" || schema.type === "integer") {
    const ok = typeof value === "number" && (schema.type === "number" || Number.isInteger(value)) && value >= (schema.minimum ?? -Infinity);
    return ok ? [] : [`${at} is not a matching ${schema.type}`];
  }
  if (schema.type === "string") return typeof value === "string" && (!schema.pattern || new RegExp(schema.pattern).test(value)) ? [] : [`${at} is not a matching string`];
  if (schema.type === "array") {
    if (!Array.isArray(value)) return [`${at} is not an array`];
    if ((schema.minItems ?? 0) > value.length || (schema.maxItems ?? Infinity) < value.length) return [`${at} has the wrong length`];
    return value.flatMap((item, i) => conforms(schema.items, item, root, `${at}[${i}]`));
  }
  if (schema.type === "object") {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [`${at} is not an object`];
    const errors = (schema.required ?? []).filter((key: string) => !(key in value)).map((key: string) => `${at}.${key} is missing`);
    for (const [key, child] of Object.entries(value)) {
      if (schema.properties?.[key]) errors.push(...conforms(schema.properties[key], child, root, `${at}.${key}`));
      else if (schema.additionalProperties === false) errors.push(`${at}.${key} is not allowed`);
      else if (typeof schema.additionalProperties === "object") errors.push(...conforms(schema.additionalProperties, child, root, `${at}.${key}`));
    }
    return errors;
  }
  return [];
}

async function files(directory: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(path.join(directory, prefix), { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? files(directory, relative) : [relative];
  }));
  return nested.flat().sort();
}

async function copyFixture(name: string) {
  const directory = await mkdtemp(path.join(os.tmpdir(), `production-candidate-${name}-`));
  await cp(path.join(FIXTURE_DIRECTORY, name), directory, { recursive: true });
  const manifest = JSON.parse(await readFile(path.join(directory, "candidate.json"), "utf8"));
  return { directory, manifest, input: productionCandidateInput(manifest) };
}

test("each facet composes on its own and the profile identity ignores selection order", () => {
  for (const facet of PROCESSING_FACETS) {
    // These two need a companion facet (each the other, or a body for modular-equipment).
    if (facet === "modular-equipment" || facet === "attached-rigid") continue;
    const profile = composeProcessingProfile([facet]);
    assert.deepEqual(profile.facets, [facet]);
    assert.ok(profile.checks.includes("lod-order"));
  }
  const worn = composeProcessingProfile(["skinned", "modular-equipment"]);
  assert.equal(processingProfileSha256(worn), processingProfileSha256(composeProcessingProfile(["modular-equipment", "skinned"])));
  assert.notEqual(processingProfileSha256(worn), processingProfileSha256(composeProcessingProfile(["skinned"])));
});

test("composition takes the strictest requirement in every dimension", () => {
  const worn = composeProcessingProfile(["skinned", "modular-equipment"]);
  assert.equal(worn.lod.strategy, "deformation-aware");
  assert.equal(worn.sockets, "required");
  assert.deepEqual(worn.evidence, ["pose-deformation", "socket-alignment"]);
  assert.deepEqual(worn.animation, ["skinned"]);
  assert.deepEqual(worn.collision.shapes, ["box", "capsule", "sphere"]);
  assert.deepEqual(worn.collision.spaces, ["joint-local", "socket-local"]);

  const tree = composeProcessingProfile(["static-scenery", "vegetation"]);
  assert.equal(tree.lod.strategy, "card-thinning");
  assert.equal(tree.lod.ratios, null);
  assert.deepEqual([tree.materials.maxOpaque, tree.materials.maxCutout], [1, 1]);
  assert.deepEqual(tree.collision.shapes, ["box", "convex-hull"]);
  assert.deepEqual(tree.evidence, ["alpha-coverage"]);
  assert.deepEqual(tree.animation, ["none"]);

  const sword = composeProcessingProfile(["movable-rigid", "modular-equipment"]);
  assert.equal(sword.lod.strategy, "edge-collapse");
  assert.deepEqual(sword.lod.ratios, [0.5, 0.2]);
  assert.equal(sword.collision.requirement, "required");

  const creature = composeProcessingProfile(["articulated", "skinned"]);
  assert.deepEqual(creature.animation, ["node-transform", "skinned"]);
  assert.deepEqual(creature.origins, ["named-pivots", "root-joint"]);
});

test("creatures that carry no equipment need no sockets, while equipped skinned beings still do (#961)", () => {
  const beast = composeProcessingProfile(["creature"]);
  assert.equal(beast.sockets, "none");
  assert.ok(!beast.checks.includes("sockets-present") && !beast.checks.includes("joint-limits"));
  assert.ok(beast.checks.includes("skin-present") && beast.checks.includes("lod-reduction"));
  assert.equal(beast.lod.strategy, "deformation-aware");
  assert.deepEqual(beast.evidence, ["pose-deformation"]);
  assert.deepEqual(beast.animation, ["skinned"]);
  const humanoid = composeProcessingProfile(["skinned"]);
  assert.equal(humanoid.sockets, "required");
  assert.ok(humanoid.checks.includes("sockets-present"));
  assert.throws(() => composeProcessingProfile(["creature", "skinned"]), /cannot be combined/);
  assert.throws(() => composeProcessingProfile(["creature", "modular-equipment"]), /cannot be combined/);
});

test("held and worn rigid equipment declares no collision, while loose movable props still must", () => {
  const held = composeProcessingProfile(["attached-rigid", "modular-equipment"]);
  assert.equal(held.collision.requirement, "none");
  assert.ok(!held.checks.includes("collision-declared") && !held.checks.includes("collision-shapes"));
  assert.ok(held.checks.includes("lod-reduction") && held.checks.includes("sockets-present"));
  assert.equal(held.lod.strategy, "edge-collapse");
  assert.deepEqual(held.lod.ratios, [0.5, 0.2]);
  assert.equal(held.sockets, "required");
  const crate = composeProcessingProfile(["movable-rigid"]);
  assert.equal(crate.collision.requirement, "required");
  assert.ok(crate.checks.includes("collision-declared"));
  assert.ok(composeProcessingProfile(["static-scenery"]).checks.includes("collision-declared"));
  assert.throws(() => composeProcessingProfile(["attached-rigid"]), /needs one of modular-equipment/);
  assert.throws(() => composeProcessingProfile(["attached-rigid", "movable-rigid", "modular-equipment"]), /cannot be combined/);
});

test("deformable objects declare their missing levels of detail explicitly", () => {
  const banner = composeProcessingProfile(["deformable", "modular-equipment", "skinned"]);
  assert.equal(banner.lod.strategy, "none");
  assert.deepEqual(banner.lod.ratios, []);
  assert.equal(banner.lod.unsupported.length, 1);
  assert.equal(banner.lod.unsupported[0]!.facet, "deformable");
  assert.ok(banner.checks.includes("lod-unsupported"));
});

test("contradictory, incomplete or unknown selections are rejected", () => {
  assert.throws(() => composeProcessingProfile(["static-scenery", "skinned"]), /cannot be combined/);
  assert.throws(() => composeProcessingProfile(["movable-rigid", "deformable"]), /cannot be combined/);
  assert.throws(() => composeProcessingProfile(["modular-equipment"]), /needs one of/);
  assert.throws(() => composeProcessingProfile(["vegetation", "vegetation"]), /must not repeat/);
  assert.throws(() => composeProcessingProfile([]), /at least one facet/);
  assert.throws(() => composeProcessingProfile(["hovercraft"]), /unknown processing facet/);
});

test("the committed fixtures conform to the schema, whose enums follow the code", async () => {
  const schema = JSON.parse(await readFile(path.join(REPOSITORY_ROOT, "schemas", "production-candidate-v1.schema.json"), "utf8"));
  assert.deepEqual(schema.$defs.facet.enum, [...PROCESSING_FACETS]);
  assert.deepEqual(schema.$defs.technicalCheck.enum, [...TECHNICAL_CHECKS]);
  assert.deepEqual(schema.$defs.collisionShape.enum, [...COLLISION_SHAPES]);
  assert.deepEqual(schema.$defs.collisionSpace.enum, [...COLLISION_SPACES]);
  assert.deepEqual(schema.$defs.evidenceKey.enum, [...EVIDENCE_KEYS]);
  for (const name of FIXTURES) {
    const manifest = JSON.parse(await readFile(path.join(FIXTURE_DIRECTORY, name, "candidate.json"), "utf8"));
    assert.deepEqual(conforms(schema, manifest, schema), [], name);
  }
});

test("a rebuild reproduces both fixtures byte for byte and they verify", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "production-candidate-rebuild-"));
  try {
    const built = await buildProductionCandidateFixtures(directory);
    for (const name of FIXTURES) {
      const expected = await files(path.join(FIXTURE_DIRECTORY, name));
      assert.deepEqual(await files(path.join(directory, name)), expected, name);
      for (const file of expected) {
        const [left, right] = await Promise.all([readFile(path.join(FIXTURE_DIRECTORY, name, file)), readFile(path.join(directory, name, file))]);
        assert.equal(sha256Bytes(right), sha256Bytes(left), `${name}/${file}`);
      }
      const verified = await verifyProductionCandidate(path.join(FIXTURE_DIRECTORY, name), { repositoryRoot: REPOSITORY_ROOT });
      assert.equal(verified.manifestSha256, sha256Bytes(await readFile(path.join(FIXTURE_DIRECTORY, name, "candidate.json"))));
    }
    assert.equal(built.crate.manifest.technicalChecks.every((check) => check.status === "pass"), true);
    assert.equal(built.limb.manifest.rig.skins, 1);
    assert.equal(built.limb.manifest.rig.joints, 2);
    assert.deepEqual(built.limb.manifest.rig.animations, ["bend"]);
    assert.deepEqual(built.crate.manifest.lods.map((lod) => lod.triangles), [48, 12]);
    assert.deepEqual(built.limb.manifest.lods.map((lod) => lod.triangles), [64, 16]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("verification rejects tampered bytes, edited facts and missing files", async () => {
  const { directory, manifest } = await copyFixture("skinned-limb");
  try {
    await verifyProductionCandidate(directory);
    const lod1 = path.join(directory, "lod1.glb");
    const original = await readFile(lod1);
    const tampered = Buffer.from(original);
    tampered[tampered.length - 1] ^= 1;
    await writeFile(lod1, tampered);
    await assert.rejects(() => verifyProductionCandidate(directory), /artifact 'lod1.glb' does not match/);
    await writeFile(lod1, original);

    const write = (value: unknown) => writeFile(path.join(directory, "candidate.json"), stablePrettyJson(value));
    await write({ ...manifest, lods: manifest.lods.map((lod: any, index: number) => (index === 1 ? { ...lod, triangles: 32 } : lod)) });
    await assert.rejects(() => verifyProductionCandidate(directory), /\$\.lods\.1\.triangles does not match/);

    await write({ ...manifest, profile: { ...manifest.profile, facets: ["articulated", "skinned"] } });
    await assert.rejects(() => verifyProductionCandidate(directory), /requires evidence pivot-frames/);

    const loosened = { ...manifest.profile.constraints, lod: { ...manifest.profile.constraints.lod, minReductionPerLevel: 1 } };
    await write({ ...manifest, profile: { ...manifest.profile, constraints: loosened } });
    await assert.rejects(() => verifyProductionCandidate(directory), /\$\.profile\.constraints\.lod\.minReductionPerLevel does not match/);

    await write({ ...manifest, candidateSha256: "0".repeat(64) });
    await assert.rejects(() => verifyProductionCandidate(directory), /\$\.candidateSha256 does not match/);

    await writeFile(path.join(directory, "candidate.json"), JSON.stringify(manifest));
    await assert.rejects(() => verifyProductionCandidate(directory), /not in canonical form/);

    await write(manifest);
    await rm(path.join(directory, "evidence", "pose-deformation.json"));
    await assert.rejects(() => verifyProductionCandidate(directory), /'evidence\/pose-deformation.json' is missing/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("recipe drift is caught when the repository is at hand", async () => {
  const { directory, manifest } = await copyFixture("static-crate");
  try {
    const recipes = manifest.recipes.map((recipe: any) => ({ ...recipe, sha256: "f".repeat(64) }));
    await writeFile(path.join(directory, "candidate.json"), stablePrettyJson({ ...manifest, recipes }));
    await assert.rejects(() => verifyProductionCandidate(directory, { repositoryRoot: REPOSITORY_ROOT }), /recipe '.*' does not match/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("technical checks fail closed and an explicit waiver is recorded", async () => {
  const crate = await copyFixture("static-crate");
  const limb = await copyFixture("skinned-limb");
  const crateInput = (change: Partial<ProductionCandidateInput>) => ({ ...crate.input, ...change });
  try {
    const flat = crateInput({ lods: [{ path: "lod0.glb", switchDistanceM: null }, { path: "lod0.glb", switchDistanceM: 60 }] });
    await assert.rejects(() => createProductionCandidate(crate.directory, flat), /listed twice/);
    await cp(path.join(crate.directory, "lod0.glb"), path.join(crate.directory, "lod0-copy.glb"));
    const unreduced = crateInput({ lods: [{ path: "lod0.glb", switchDistanceM: null }, { path: "lod0-copy.glb", switchDistanceM: 60 }] });
    await assert.rejects(() => createProductionCandidate(crate.directory, unreduced), /'lod-reduction' failed/);
    const waived = await createProductionCandidate(crate.directory, { ...unreduced, config: { waivers: { "lod-reduction": "fixture keeps a full copy" } } });
    assert.deepEqual(waived.technicalChecks.find((check) => check.id === "lod-reduction"), { id: "lod-reduction", status: "waived", reason: "fixture keeps a full copy" });
    await assert.rejects(() => createProductionCandidate(crate.directory, crateInput({ config: { waivers: { "skin-present": "no" } } })), /not one of this profile's checks/);

    await assert.rejects(
      () => createProductionCandidate(crate.directory, crateInput({ facets: ["movable-rigid"], collision: { declaration: "none", reason: "no proxy" } })),
      /'collision-declared' failed/,
    );
    await assert.rejects(() => createProductionCandidate(crate.directory, crateInput({ facets: ["skinned"] })), /requires evidence pose-deformation/);
    await assert.rejects(() => createProductionCandidate(limb.directory, { ...limb.input, sockets: [] }), /'sockets-present' failed/);
    await assert.rejects(() => createProductionCandidate(limb.directory, { ...limb.input, sockets: ["socket.foot"] }), /no socket node 'socket.foot'/);
    await assert.rejects(
      () => createProductionCandidate(limb.directory, { ...limb.input, facets: ["deformable", "modular-equipment", "skinned"] }),
      /requires evidence deformation-range, socket-alignment/,
    );
    await assert.rejects(() => createProductionCandidate(crate.directory, crateInput({ facets: ["skinned"], evidence: limb.input.evidence })), /missing/);
  } finally {
    await rm(crate.directory, { recursive: true, force: true });
    await rm(limb.directory, { recursive: true, force: true });
  }
});

test("a deformable candidate ships only lod0", async () => {
  const limb = await copyFixture("skinned-limb");
  try {
    await writeFile(path.join(limb.directory, "evidence", "range.json"), "{}\n");
    await writeFile(path.join(limb.directory, "evidence", "socket.json"), "{}\n");
    const input = {
      ...limb.input,
      facets: ["deformable", "modular-equipment", "skinned"],
      evidence: {
        ...limb.input.evidence,
        "deformation-range": { path: "evidence/range.json", summary: "fixture" },
        "socket-alignment": { path: "evidence/socket.json", summary: "fixture" },
      },
    };
    await assert.rejects(() => createProductionCandidate(limb.directory, input), /'lod-unsupported' failed/);
    const single = await createProductionCandidate(limb.directory, { ...input, lods: [input.lods[0]!] });
    assert.equal(single.profile.constraints.lod.strategy, "none");
    assert.equal(single.lods.length, 1);
  } finally {
    await rm(limb.directory, { recursive: true, force: true });
  }
});

test("skinned levels are measured as drawn: quantisation folded into the inverse binds and required extensions", async () => {
  // #896: a real skinned candidate stores quantised positions whose scale lives in the inverse bind matrices and
  // declares KHR_mesh_quantization as required. Its bounds must be the skinned bind pose, not the raw attribute range.
  const limb = await copyFixture("skinned-limb");
  try {
    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
    for (const lod of limb.input.lods) {
      const file = path.join(limb.directory, lod.path);
      const document = await io.read(file);
      document.createExtension(KHRMeshQuantization).setRequired(true);
      for (const primitive of document.getRoot().listMeshes().flatMap((mesh) => mesh.listPrimitives())) {
        const position = primitive.getAttribute("POSITION")!;
        position.setArray(position.getArray()!.map((value) => value / 2) as Float32Array);
      }
      for (const skin of document.getRoot().listSkins()) {
        const binds = skin.getInverseBindMatrices()!;
        const scaled = binds.getArray()!.slice() as Float32Array;
        for (let joint = 0; joint < binds.getCount(); joint += 1) for (let k = 0; k < 12; k += 1) scaled[joint * 16 + k]! *= 2;
        binds.setArray(scaled);
      }
      await writeFile(file, await io.writeBinary(document));
    }
    const measured = await createProductionCandidate(limb.directory, limb.input);
    assert.deepEqual(measured.lods.map((level) => level.bounds), limb.manifest.lods.map((level: { bounds: unknown }) => level.bounds));
  } finally {
    await rm(limb.directory, { recursive: true, force: true });
  }
});
