#!/usr/bin/env bun
// Builds the two committed production-candidate fixtures (#895) in test/fixtures/production-candidates/: a static
// crate with one reduced level and a box proxy, and a skinned two-joint limb with a socket, a bend clip and pose
// evidence. Both are tiny synthetic GLBs written with glTF-Transform, so a rebuild reproduces their bytes and the
// manifests exactly. The review service (moenarch-games/mmorpg#1432) can use them as its example submissions.
//
//   bun scripts/build-production-candidate-fixtures.ts [outDir]
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { Accessor, Document, NodeIO } from "@gltf-transform/core";
import { hashRepositoryFiles, writeProductionCandidate, type ProductionCandidateInput } from "../src/production-candidate.js";

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, "..");
export const FIXTURE_DIRECTORY = path.join(REPOSITORY_ROOT, "test", "fixtures", "production-candidates");
const RECIPE = "scripts/build-production-candidate-fixtures.ts";
/** A fixed producer revision: fixtures must not change with every commit. Real candidates record the build's HEAD. */
const FIXTURE_REVISION = "0".repeat(40);

type Vec3 = [number, number, number];

/** A unit cube on the ground, each face split into `n`×`n` quads. */
function cube(n: number) {
  const positions: number[] = [], indices: number[] = [];
  const faces: [Vec3, Vec3, Vec3][] = [
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
  ];
  for (const [normal, u, v] of faces) {
    const base = positions.length / 3;
    for (let j = 0; j <= n; j += 1) for (let i = 0; i <= n; i += 1) {
      const s = i / n - 0.5, t = j / n - 0.5;
      positions.push(normal[0] * 0.5 + u[0] * s + v[0] * t, normal[1] * 0.5 + u[1] * s + v[1] * t + 0.5, normal[2] * 0.5 + u[2] * s + v[2] * t);
    }
    for (let j = 0; j < n; j += 1) for (let i = 0; i < n; i += 1) {
      const a = base + j * (n + 1) + i;
      indices.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1);
    }
  }
  return { positions, indices };
}

function meshOf(document: Document, name: string, positions: number[], indices: number[], material: ReturnType<Document["createMaterial"]>) {
  const buffer = document.getRoot().listBuffers()[0] ?? document.createBuffer();
  const primitive = document.createPrimitive()
    .setAttribute("POSITION", document.createAccessor().setType(Accessor.Type.VEC3).setArray(new Float32Array(positions)).setBuffer(buffer))
    .setIndices(document.createAccessor().setType(Accessor.Type.SCALAR).setArray(new Uint16Array(indices)).setBuffer(buffer))
    .setMaterial(material);
  return { mesh: document.createMesh(name).addPrimitive(primitive), primitive, buffer };
}

async function crateGlb(n: number) {
  const document = new Document();
  const material = document.createMaterial("crate-wood").setBaseColorFactor([0.55, 0.38, 0.2, 1]);
  const { positions, indices } = cube(n);
  const { mesh } = meshOf(document, "crate", positions, indices, material);
  document.createScene("crate").addChild(document.createNode("crate").setMesh(mesh));
  return new NodeIO().writeBinary(document);
}

/** A capsule-like limb along +Y, 1 m long, skinned to `upper` (0..0.5 m) and `lower` (0.5..1 m), with a hand socket. */
async function limbGlb(sides: number, segments: number) {
  const document = new Document();
  const material = document.createMaterial("skin").setBaseColorFactor([0.8, 0.62, 0.5, 1]);
  const positions: number[] = [], indices: number[] = [], joints: number[] = [], weights: number[] = [];
  for (let ring = 0; ring <= segments; ring += 1) {
    const y = ring / segments;
    const lower = Math.min(Math.max((y - 0.25) / 0.5, 0), 1);
    for (let side = 0; side < sides; side += 1) {
      const angle = (side / sides) * Math.PI * 2;
      positions.push(Math.cos(angle) * 0.1, y, Math.sin(angle) * 0.1);
      joints.push(0, 1, 0, 0);
      weights.push(1 - lower, lower, 0, 0);
    }
  }
  for (let ring = 0; ring < segments; ring += 1) for (let side = 0; side < sides; side += 1) {
    const a = ring * sides + side, b = ring * sides + ((side + 1) % sides);
    indices.push(a, a + sides, b, b, a + sides, b + sides);
  }
  const { mesh, primitive, buffer } = meshOf(document, "limb", positions, indices, material);
  primitive
    .setAttribute("JOINTS_0", document.createAccessor().setType(Accessor.Type.VEC4).setArray(new Uint16Array(joints)).setBuffer(buffer))
    .setAttribute("WEIGHTS_0", document.createAccessor().setType(Accessor.Type.VEC4).setArray(new Float32Array(weights)).setBuffer(buffer));
  const upper = document.createNode("upper");
  const lower = document.createNode("lower").setTranslation([0, 0.5, 0]);
  const socket = document.createNode("socket.hand").setTranslation([0, 0.5, 0]);
  upper.addChild(lower);
  lower.addChild(socket);
  const inverseBind = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -0.5, 0, 1]);
  const skin = document.createSkin("limb").addJoint(upper).addJoint(lower).setSkeleton(upper)
    .setInverseBindMatrices(document.createAccessor().setType(Accessor.Type.MAT4).setArray(inverseBind).setBuffer(buffer));
  document.createScene("limb").addChild(upper).addChild(document.createNode("limb").setMesh(mesh).setSkin(skin));
  const half = Math.SQRT1_2;
  const sampler = document.createAnimationSampler()
    .setInput(document.createAccessor().setType(Accessor.Type.SCALAR).setArray(new Float32Array([0, 0.5, 1])).setBuffer(buffer))
    .setOutput(document.createAccessor().setType(Accessor.Type.VEC4).setArray(new Float32Array([0, 0, 0, 1, 0, 0, half, half, 0, 0, 0, 1])).setBuffer(buffer));
  const channel = document.createAnimationChannel().setTargetNode(lower).setTargetPath("rotation").setSampler(sampler);
  document.createAnimation("bend").addSampler(sampler).addChannel(channel);
  return new NodeIO().writeBinary(document);
}

async function put(directory: string, portable: string, content: Uint8Array | string) {
  const target = path.join(directory, ...portable.split("/"));
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

/** Write both fixture candidates under `root` and return their manifests. */
export async function buildProductionCandidateFixtures(root: string = FIXTURE_DIRECTORY) {
  const recipes = await hashRepositoryFiles(REPOSITORY_ROOT, [RECIPE]);
  const producer = { repository: "moritzbrantner/asset-tooling", revision: FIXTURE_REVISION, processors: [{ id: "gltf-transform", version: "4.5.1" }] };
  const crate = path.join(root, "static-crate");
  await put(crate, "lod0.glb", await crateGlb(2));
  await put(crate, "lod1.glb", await crateGlb(1));
  await put(crate, "receipts/build.json", json({ fixture: true, recipe: RECIPE, levels: ["lod0.glb", "lod1.glb"] }));
  const crateInput: ProductionCandidateInput = {
    logicalAssetId: "fixture.static-crate",
    facets: ["static-scenery"],
    config: { lodRatios: [1, 0.25] },
    producer: { ...producer, receipts: [{ kind: "build-observations", path: "receipts/build.json" }] },
    recipes,
    sources: [],
    baseline: null,
    lods: [{ path: "lod0.glb", switchDistanceM: null }, { path: "lod1.glb", switchDistanceM: 60 }],
    sockets: [],
    collision: {
      declaration: "proxies",
      path: null,
      proxies: [{ id: "body", shape: "box", space: "asset-local", target: "crate", geometry: { center: [0, 0.5, 0], halfExtents: [0.5, 0.5, 0.5] } }],
    },
    evidence: {},
    review: {
      instructions: ["Compare lod0 and lod1 at the game camera; the reduced level must keep the crate's silhouette at 60 m."],
      views: [{ lod: 0, distanceM: 12 }, { lod: 1, distanceM: 60 }],
      poses: [],
    },
  };
  const limb = path.join(root, "skinned-limb");
  await put(limb, "lod0.glb", await limbGlb(8, 4));
  await put(limb, "lod1.glb", await limbGlb(4, 2));
  await put(limb, "evidence/pose-deformation.json", json({
    fixture: true,
    note: "Synthetic fixture evidence; a real candidate records the deformation processor's measurements.",
    samples: [{ clip: "bend", timeSeconds: 0, lod: 1, maxDeviationM: 0.03 }, { clip: "bend", timeSeconds: 0.5, lod: 1, maxDeviationM: 0.04 }],
  }));
  const limbInput: ProductionCandidateInput = {
    logicalAssetId: "fixture.skinned-limb",
    facets: ["skinned"],
    config: { lodRatios: [1, 0.25], poseSamples: [{ clip: "bend", timeSeconds: 0 }, { clip: "bend", timeSeconds: 0.5 }] },
    producer: { ...producer, receipts: [] },
    recipes,
    sources: [],
    baseline: { source: "candidate", id: "fixture.skinned-limb@previous", sha256: null },
    lods: [{ path: "lod0.glb", switchDistanceM: null }, { path: "lod1.glb", switchDistanceM: 15 }],
    sockets: ["socket.hand"],
    collision: {
      declaration: "proxies",
      path: null,
      proxies: [
        { id: "upper", shape: "capsule", space: "joint-local", target: "upper", geometry: { radius: 0.1, halfHeight: 0.15, center: [0, 0.25, 0] } },
        { id: "lower", shape: "capsule", space: "joint-local", target: "lower", geometry: { radius: 0.1, halfHeight: 0.15, center: [0, 0.25, 0] } },
      ],
    },
    evidence: { "pose-deformation": { path: "evidence/pose-deformation.json", summary: "lod1 stays within 4 cm of lod0 at the sampled bend poses" } },
    review: {
      instructions: ["Play 'bend' at lod0 and lod1 side by side; check the elbow keeps its volume and the hand socket stays on the wrist."],
      views: [{ lod: 0, distanceM: 4 }, { lod: 1, distanceM: 15 }],
      poses: [{ clip: "bend", timeSeconds: 0 }, { clip: "bend", timeSeconds: 0.5 }],
    },
  };
  return {
    crate: await writeProductionCandidate(crate, crateInput),
    limb: await writeProductionCandidate(limb, limbInput),
  };
}

if (import.meta.main) {
  const out = process.argv[2] ? path.resolve(process.argv[2]) : FIXTURE_DIRECTORY;
  const built = await buildProductionCandidateFixtures(out);
  console.log(JSON.stringify({ crate: built.crate.manifestSha256, limb: built.limb.manifestSha256 }, null, 2));
}
