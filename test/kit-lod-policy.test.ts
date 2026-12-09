import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Document } from "@gltf-transform/core";
import {
  checkLodChain, checkLodChainDocuments, IMPOSTOR_MAX_TRIANGLES, KIT_LOD_POLICY, LOD_SILHOUETTE, lodChain, silhouettePixels, withSilhouettes,
  type LodChain,
} from "../src/kit-lod-policy.js";

const schema = JSON.parse(await readFile(new URL("../schemas/kit-lod-chain-v1.schema.json", import.meta.url), "utf8"));

/** The subset of JSON Schema kit-lod-chain-v1 uses. */
function conforms(node: any, value: any, at = "$"): string[] {
  if (node.$ref) return conforms(schema.$defs[node.$ref.split("/").pop()], value, at);
  if ("const" in node) return value === node.const ? [] : [`${at} is not ${node.const}`];
  if (node.enum) return node.enum.includes(value) ? [] : [`${at} is not one of ${node.enum}`];
  const types: string[] = [node.type].flat();
  const is = (type: string) => type === "null" ? value === null : type === "integer" ? Number.isInteger(value) : type === "array" ? Array.isArray(value)
    : type === "object" ? value !== null && typeof value === "object" && !Array.isArray(value) : typeof value === type;
  const type = types.find(is);
  if (!type) return [`${at} is not ${types.join(" or ")}`];
  if (type === "array") {
    if ((node.minItems ?? 0) > value.length || (node.maxItems ?? Infinity) < value.length) return [`${at} has the wrong length`];
    return value.flatMap((item: unknown, i: number) => conforms(node.items, item, `${at}[${i}]`));
  }
  if (type !== "object") return [];
  const errors = (node.required ?? []).filter((key: string) => !(key in value)).map((key: string) => `${at}.${key} is missing`);
  for (const [key, child] of Object.entries(value)) {
    if (node.properties?.[key]) errors.push(...conforms(node.properties[key], child, `${at}.${key}`));
    else if (node.additionalProperties === false) errors.push(`${at}.${key} is not allowed`);
  }
  return errors;
}

const bounds = { min: [-3, 0, -3], max: [3, 9, 3] };
/** A tree-like chain: 6000 / 2400 / 900 / 300 triangles and a 16-triangle impostor, measured well. */
function tree(overrides: { triangles?: number[]; ious?: number[] } = {}): LodChain {
  const triangles = overrides.triangles ?? [6000, 2400, 900, 300, 16];
  const chain = lodChain({
    bounds, coverage: "cutout",
    levels: (["lod0", "lod1", "lod2", "lod3", "impostor"] as const).map((level, index) => ({
      level, variant: index ? level : "default", triangles: triangles[index]!, distance: [90, 300, 450, 650][index] ?? null,
    })),
  });
  return withSilhouettes(chain, chain.levels.slice(1).map((_level, index) => ({ iou: overrides.ious?.[index] ?? 0.9, pixels: silhouettePixels(chain, index + 1) })));
}

test("a chain built by lodChain meets the policy and the schema", () => {
  const chain = tree();
  assert.deepEqual(checkLodChain(chain, { impostor: "required" }), []);
  assert.deepEqual(conforms(schema.$defs.chain, chain), []);
  assert.deepEqual(conforms(schema.$defs.policy, KIT_LOD_POLICY), []);
  assert.deepEqual(chain.levels.map((level) => level.share), [1, 0.4, 0.15, 0.05, 0.0027]);
  assert.deepEqual(chain.levels[0]!.tiers, ["high", "mid"], "the low tier starts at lod1");
  assert.deepEqual(chain.levels.at(-1)!.tiers, ["high", "mid", "low"]);
  assert.equal(chain.levels.at(-1)!.minScreenSize, 0);
  // radius 6.18 m: lod0 ends at 90 m, where the sphere is 0.119 of the viewport; the mid tier switches at 1.5 x 1080 px of that.
  assert.equal(chain.levels[0]!.minScreenSize, 0.119);
  assert.equal(silhouettePixels(chain, 1), 193);
  assert.equal(silhouettePixels(chain, 4), 27, "lod3 ends at 650 m: 0.0165 x 1620 px");
  assert.equal(silhouettePixels({ levels: chain.levels.map((level) => ({ ...level, minScreenSize: level.minScreenSize / 10 })) }, 4), LOD_SILHOUETTE.minPixels, "tiny far switches are measured at the policy minimum");
});

test("the check names each way a chain misses the policy", () => {
  const problems = (chain: LodChain, options?: Parameters<typeof checkLodChain>[1]) => checkLodChain(chain, options).join("\n");
  assert.match(problems(tree({ triangles: [6000, 3600, 900, 300, 16] })), /lod1: 3600 triangles are 60.0 % of lod0, outside 12.5–50 %/);
  assert.match(problems(tree({ triangles: [6000, 2400, 1500, 300, 16] })), /lod2: 1500 triangles, more than half of lod1's 2400/);
  assert.match(problems(tree({ triangles: [6000, 2400, 900, 60, 16] })), /lod3: 60 triangles are 1.0 % of lod0/);
  assert.match(problems(tree({ triangles: [6000, 2400, 900, 300, IMPOSTOR_MAX_TRIANGLES + 2] })), /impostor: 34 triangles, more than 32/);
  assert.match(problems(tree({ ious: [0.9, 0.9, 0.5, 0.9] })), /lod3: silhouette IoU 0.5 at its switch is below 0.65 \(cutout\)/);
  assert.match(problems({ ...tree({ ious: [0.95, 0.95, 0.85, 0.95] }), coverage: "solid" }), /lod3: silhouette IoU 0.85 at its switch is below 0.9 \(solid\)/);
  assert.match(problems(tree(), { impostor: "forbidden" }), /this piece has no impostor/);
  const noImpostor = { ...tree(), levels: tree().levels.slice(0, 4) };
  assert.match(problems(noImpostor, { impostor: "required" }), /ends in an impostor/);
  assert.match(problems(noImpostor), /the last level has minScreenSize 0/);
  const short = tree();
  short.levels = [short.levels[0]!, short.levels[1]!, { ...short.levels[2]!, minScreenSize: 0, referenceMaxDistance: null }];
  assert.match(problems(short), /lod2 has 900 triangles: the chain continues to lod3/);
  const swapped = tree();
  swapped.levels = [swapped.levels[0]!, swapped.levels[4]!, ...swapped.levels.slice(1, 4)];
  assert.match(problems(swapped), /the impostor is the last level/);
  const measuredSmall = tree();
  measuredSmall.levels[1] = { ...measuredSmall.levels[1]!, silhouette: { iou: 0.95, pixels: 64 } };
  assert.match(problems(measuredSmall), /lod1: silhouette measured at 64 px, smaller than its 193 px switch/);
  const moved = tree();
  moved.levels[1] = { ...moved.levels[1]!, minScreenSize: 0.05 };
  assert.match(problems(moved), /lod1: minScreenSize 0.05 does not match 300 m/);
  const gap = tree();
  gap.levels[2] = { ...gap.levels[2]!, tiers: ["high", "mid"] };
  assert.match(problems(gap), /the low tier must draw every level from its first one to the last/);
  const collision = tree() as LodChain & { collisionProxy?: unknown };
  collision.collisionProxy = {};
  assert.match(problems(collision), /unknown field 'collisionProxy'/);
  const rigged = { ...tree(), rig: { joints: 2, sockets: [], clips: [] } };
  assert.match(problems(rigged), /a skinned piece has no impostor/);
});

/** A humanoid piece's chain (#1002): lod1-lod4 and a skinned proxy, measured well where drawn. */
function figurePiece(triangles: number[]): LodChain {
  const names = ["lod0", "lod1", "lod2", "lod3", "lod4", "impostor"] as const;
  const chain = lodChain({
    bounds: { min: [-0.75, 0.15, -0.77], max: [0.75, 1.65, 0.73] }, coverage: "solid", rig: { joints: 65, sockets: [], clips: [] },
    levels: names.map((level, index) => ({ level, variant: index ? "male.lods" : "male", triangles: triangles[index]!, distance: [4, 8, 16, 32, 64][index] ?? null })),
  });
  return { ...chain, levels: chain.levels.map((level, index) => (index && level.triangles ? { ...level, silhouette: { iou: 0.95, pixels: silhouettePixels(chain, index) } } : level)) };
}

test("a skinned piece may end in lod4 and a skinned proxy, and a dropped piece's far levels are empty", () => {
  const problems = (chain: LodChain, options?: Parameters<typeof checkLodChain>[1]) => checkLodChain(chain, options).join("\n");
  assert.deepEqual(checkLodChain(figurePiece([6000, 2900, 1400, 560, 150, 37]), { impostor: "skinned-proxy" }), []);
  assert.deepEqual(conforms(schema.$defs.chain, figurePiece([6000, 2900, 1400, 560, 150, 37])), []);
  assert.deepEqual(checkLodChain(figurePiece([3600, 1780, 870, 290, 0, 0]), { impostor: "skinned-proxy" }), [], "a belt or bracer dropped from lod4 on");
  assert.match(problems(figurePiece([6000, 2900, 1400, 560, 150, 37])), /a skinned piece has no impostor/);
  assert.match(problems(figurePiece([6000, 2900, 1400, 560, 150, 90]), { impostor: "skinned-proxy" }), /impostor: 90 triangles, more than half of lod4's 150/);
  assert.match(problems(figurePiece([6000, 2900, 1400, 560, 0, 37]), { impostor: "skinned-proxy" }), /lod4: a level after an empty one is empty too/);
  assert.match(problems(figurePiece([6000, 2900, 1400, 0, 0, 0]), { impostor: "skinned-proxy" }), /lod3: only a skinned piece's lod4 or impostor may be empty/);
  assert.match(problems(figurePiece([6000, 2900, 1400, 560, 6, 2]), { impostor: "skinned-proxy" }), /lod4: 6 triangles are 0.1 % of lod0, outside 0.2–6.25 %/);
  assert.match(problems({ ...tree(), rig: undefined }, { impostor: "skinned-proxy" }), /a skinned proxy needs the piece's rig/);
});

test("a humanoid's measured far density can take precedence over halving", () => {
  const options = { impostor: "skinned-proxy", skinnedProxyDensity: { lod4: 160, impostor: 80 } } as const;
  assert.deepEqual(checkLodChain(figurePiece([2000, 1000, 500, 220, 160, 80]), options), []);
  assert.match(checkLodChain(figurePiece([2000, 1000, 500, 220, 161, 80]), options).join("\n"), /lod4: .*limit of 160/);
  assert.deepEqual(checkLodChain(figurePiece([2000, 1000, 500, 100, 160, 80]), options), []);
  assert.match(checkLodChain(figurePiece([2000, 1000, 500, 100, 161, 80]), options).join("\n"), /lod4: .*limit of 160/);
  assert.match(checkLodChain(figurePiece([2000, 1000, 600, 220, 160, 80]), options).join("\n"), /lod2: .*more than half/);
  assert.deepEqual(checkLodChain(figurePiece([800, 400, 200, 96, 33, 16]), options), [], "shares at the rounding midpoint remain valid");
  assert.deepEqual(checkLodChain(figurePiece([800, 400, 200, 96, 96, 49]), options), []);
});

test("the document check compares triangles, COLOR_0 and a skinned piece's joints, sockets and clips with the chain", () => {
  const level = (triangles: number, { joints = 2, socket = true, clip = true, colour = true } = {}) => {
    const document = new Document();
    const buffer = document.createBuffer();
    const position = document.createAccessor().setType("VEC3").setArray(new Float32Array(triangles * 9)).setBuffer(buffer);
    const primitive = document.createPrimitive().setAttribute("POSITION", position);
    if (colour) primitive.setAttribute("COLOR_0", document.createAccessor().setType("VEC4").setArray(new Float32Array(triangles * 12)).setBuffer(buffer));
    const node = document.createNode("body").setMesh(document.createMesh().addPrimitive(primitive));
    const skin = document.createSkin();
    for (let i = 0; i < joints; i += 1) skin.addJoint(document.createNode(`joint-${i}`));
    node.setSkin(skin);
    if (socket) document.createNode("socket.hand");
    if (clip) document.createAnimation("walk");
    return document;
  };
  const chain = lodChain({
    bounds, coverage: "solid", rig: { joints: 2, sockets: ["socket.hand"], clips: ["walk"] },
    levels: [{ level: "lod0", variant: "default", triangles: 100, distance: 20 }, { level: "lod1", variant: "lod1", triangles: 50, distance: null }],
  });
  assert.deepEqual(checkLodChainDocuments(chain, { default: level(100), lod1: level(50) }), []);
  assert.deepEqual(checkLodChainDocuments(chain, { default: level(100), lod1: level(48, { joints: 1, socket: false, clip: false, colour: false }) }), [
    "lod1: declares 50 triangles, the mesh has 48",
    "lod1: a primitive without COLOR_0, which lod0 has",
    "lod1: 1 skin joints, not the rig's 2",
    "lod1: socket 'socket.hand' is missing",
    "lod1: clip 'walk' is missing",
  ]);
});
