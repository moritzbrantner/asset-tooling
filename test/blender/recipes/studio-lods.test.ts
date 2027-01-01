import test from "node:test";
import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Matrix4, TorusGeometry, Vector3 } from "three";
import { Document, NodeIO } from "@gltf-transform/core";
import { measureFoliageCoverage, thinLeaves, thinTubes } from "../../../scripts/foliage-lods.ts";
import { buildStudioLods, facesAway, GROUP_PROFILES, groupProfile, materialReduction, onMapsThatFit, packLevel } from "../../../scripts/studio-lods.ts";
import { listGeometryOperations, runGeometryNodeGroup } from "../../../src/geometry-nodes.ts";
import { sha256Bytes } from "../../../src/hash.js";
import { LOD_SILHOUETTE, type LodChain } from "../../../src/kit-lod-policy.js";

test("a stale Studio digest fails before Blender and leaves no kit", async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-digest-"));
  try {
    await writeFile(join(root, "boulder.glb"), "changed");
    await writeFile(join(root, "geometry.json"), JSON.stringify({
      schema: "procgen-studio.geometry-run.v1",
      nodes: [{ id: "rock", outputs: [{
        key: "mesh", summary: { mesh: { triangles: 80 } },
        glb: { path: "boulder.glb", sha256: sha256Bytes(Buffer.from("initial")), byteLength: 7 },
      }] }],
    }));
    const kit = join(root, "kit");
    await assert.rejects(buildStudioLods(root, kit), /Changed Studio mesh: rock/);
    await assert.rejects(access(kit), /ENOENT/);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

// --- Which profile a group's mesh gets (#1410) -------------------------------------------------------------------

/** Each outside tool's group with ours that took over from it, by the profile both must get. */
const TAKEN_OVER = {
  terrain: [["Infinigen Mountain", "Terrain"], ["Infinigen Cliff", "Cliff"], ["Infinigen Mesa", "Mesa"], ["Infinigen River", "River"],
    ["Infinigen Canyon", "Canyon"], ["Infinigen Volcano", "Volcano"]],
  foliage: [["Infinigen Plant", "Plant"], ["Infinigen Flower", "Flower"]],
  "by-materials": [["Infinigen Table", "Table"], ["Infinigen Chair", "Chair"], ["Infinigen Bench", "Bench"], ["Infinigen Sofa", "Sofa"],
    ["Infinigen Boulder", "Boulder"], ["French House", "Town House"]],
} as const;

test("an outside tool's group and ours that took over from it have one LOD profile", () => {
  for (const [row, pairs] of Object.entries(TAKEN_OVER)) {
    for (const [theirs, ours] of pairs) assert.deepEqual([groupProfile(theirs), groupProfile(ours)], [row, row], `${theirs} and ${ours}`);
  }
  assert.deepEqual([groupProfile("MTree"), groupProfile("Rock Field")], ["blade-canopy", "baked"]);
  assert.equal(groupProfile("Table", "Another Mesh"), "by-materials", "a group's row is for every mesh output it has");
  assert.deepEqual([groupProfile("Tree"), groupProfile("Tree", "Leaves")], ["twigs", "leaves"], "but for one with a row of its own");
  assert.equal(groupProfile("A Group Added Later"), undefined);
});

test("a far level whose islands do not fit on its map is baked on a larger one, and any other failure stays one", async () => {
  const tried: number[] = [];
  const bake = (fits: number) => async (size: number) => {
    tried.push(size);
    if (size < fits) throw new Error(`process adapter failed: the islands of Mesh do not fit on a map of ${size} pixels with a margin of 2 between them`);
    return "baked at " + size;
  };
  assert.deepEqual(await onMapsThatFit(64, bake(256)), { size: 256, made: "baked at 256" });
  assert.deepEqual(tried.splice(0), [64, 128, 256]);
  assert.deepEqual(await onMapsThatFit(128, bake(64)), { size: 128, made: "baked at 128" });
  await assert.rejects(onMapsThatFit(64, bake(4096)), /do not fit on a map of 1024 pixels/);
  await assert.rejects(onMapsThatFit(64, async () => { throw new Error("no surface to bake"); }), /no surface/);
});

const blender = (!process.env.ASSET_TOOLING_BLENDER || !process.env.BLENDER_TESTS) && "set BLENDER_TESTS and ASSET_TOOLING_BLENDER";

test("every mesh output of the library has a row in GROUP_PROFILES, and every row names one", { skip: blender, timeout: 300000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-rows-"));
  try {
    const { groups } = await listGeometryOperations({ cacheDirectory: join(root, "cache") });
    // What a Studio run can hold as a triangle mesh: every mesh output of a group, an outside tool or a mesh operation.
    const outputs = groups.filter(group => group.role === "group").flatMap(group => group.outputs
      .filter(socket => socket.type === "GEOMETRY" && (socket.geometryKind === "mesh" || socket.geometryKind === "any"))
      .map(socket => ({ group: group.name, socket: socket.name })));
    const listed = new Set(outputs.flatMap(({ group, socket }) => [group, group + "/" + socket]));
    for (const name of ["Flower", "Infinigen Flower", "Simplify Mesh", "Tree/Leaves"]) assert.ok(listed.has(name), `${name} is listed`);
    assert.deepEqual(outputs.filter(({ group, socket }) => !groupProfile(group, socket)).map(({ group, socket }) => group + "/" + socket), [],
      "a mesh output without a LOD profile: name its group in a row of GROUP_PROFILES in scripts/studio-lods.ts (by-materials when it needs no rule of its own)");
    assert.deepEqual(Object.values(GROUP_PROFILES).flat().filter(name => !listed.has(name)), [], "a row of GROUP_PROFILES names a group or an output the library does not list with a mesh");
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

// --- A plant's leaves and stems (#1426) --------------------------------------------------------------------------

type Triangles = { points: number[][]; uvs?: number[][]; faces: number[] };

/** Triangles as a GLB's document: a primitive for each material, with a UV on every corner. */
function plant(materials: Record<string, Triangles>) {
  const doc = new Document(), buffer = doc.createBuffer(), mesh = doc.createMesh();
  for (const [name, { points, uvs, faces }] of Object.entries(materials)) {
    mesh.addPrimitive(doc.createPrimitive().setMaterial(doc.createMaterial(name))
      .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(new Float32Array(points.flat())).setBuffer(buffer))
      .setAttribute("TEXCOORD_0", doc.createAccessor().setType("VEC2").setArray(new Float32Array((uvs ?? points.map(() => [0, 0])).flat())).setBuffer(buffer))
      .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint32Array(faces)).setBuffer(buffer)));
  }
  doc.createScene().addChild(doc.createNode().setMesh(mesh));
  return doc;
}

/** Every triangle of a document as its three corners. */
const triangles = (doc: Document) => doc.getRoot().listMeshes().flatMap(mesh => mesh.listPrimitives()).flatMap(part => {
  const at = part.getAttribute("POSITION")!, indices = part.getIndices()!.getArray()!;
  return Array.from({ length: indices.length / 3 }, (_, i) => [0, 1, 2].map(k => new Vector3().fromArray(at.getElement(indices[3 * i + k]!, []))));
});
const normal = (face: Vector3[]) => face[1]!.clone().sub(face[0]!).cross(face[2]!.clone().sub(face[0]!));
const middleOf = (points: Vector3[]) => points.reduce((sum, each) => sum.add(each), new Vector3()).divideScalar(points.length);

test("leaves get simpler, then fewer and larger, and show the area they all had", async () => {
  // 200 cards of 10 by 20 cm on a ball, each with a stalk of another material.
  const cards = { points: [] as number[][], uvs: [] as number[][], faces: [] as number[] }, stalks: Triangles = { points: [], faces: [] }, middles: Vector3[] = [];
  for (let i = 0; i < 200; i++) {
    const rise = 1 - (2 * i + 1) / 200, turn = i * 2.4, ring = Math.sqrt(1 - rise * rise), first = 4 * i;
    const [x, y, z] = [2 * ring * Math.cos(turn), 2 * rise, 2 * ring * Math.sin(turn)];
    middles.push(new Vector3(x, y, z));
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) {
      cards.points.push([x + (u - .5) * .1 * Math.cos(turn), y + (v - .5) * .2, z + (u - .5) * .1 * Math.sin(turn)]);
      cards.uvs.push([u, v]);
    }
    cards.faces.push(first, first + 1, first + 2, first, first + 2, first + 3);
    stalks.points.push([x, y, z], [x + .002, y, z], [x, y - .05, z]);
    stalks.faces.push(3 * i, 3 * i + 1, 3 * i + 2);
  }
  for (const [budget, leaves] of [[400, 200], [200, 200], [50, 50], [7, 7]] as const) {
    const doc = plant({ Leaf: cards, Stalk: stalks });
    await thinLeaves(doc, budget);
    const left = triangles(doc), each = left.length / leaves;
    assert.deepEqual([left.length, doc.getRoot().listMaterials().map(material => material.getName())], [budget, ["Leaf"]], "the stalks go first");
    const area = left.reduce((sum, face) => sum + normal(face).length() / 2, 0);
    assert.ok(Math.abs(area / (200 * .02) - 1) < 1e-3, `${budget}: ${area} m² of leaves`);
    // A leaf that stays is where it was, and those that stay are all round the ball.
    const stay = Array.from({ length: leaves }, (_, i) => middleOf(left.slice(each * i, each * (i + 1)).map(middleOf)));
    for (const middle of stay) assert.ok(Math.min(...middles.map(other => other.distanceTo(middle))) < 1e-4, `${budget}: a leaf has moved`);
    assert.equal(new Set(stay.map(middle => middle.toArray().map(value => value.toFixed(3)).join())).size, leaves);
    assert.ok(middleOf(stay).length() < .5, `${budget}: the leaves that stay lean to one side`);
  }
});

/** An open tube along a line, as Curve to Mesh makes it: its seam has two vertices for each place, with U 0 and U 1. */
function tube(line: Vector3[], radius: number, sides: number, into: Required<Triangles>) {
  const first = into.points.length, row = sides + 1;
  line.forEach((middle, ring) => {
    const along = line[Math.min(ring + 1, line.length - 1)]!.clone().sub(line[Math.max(0, ring - 1)]!).normalize();
    const across = new Vector3(0, 0, 1).cross(along).normalize(), up = along.clone().cross(across);
    for (let side = 0; side <= sides; side++) {
      const turn = 2 * Math.PI * (side % sides) / sides;
      into.points.push(middle.clone().addScaledVector(across, radius * Math.cos(turn)).addScaledVector(up, radius * Math.sin(turn)).toArray());
      into.uvs.push([side / sides, ring]);
    }
    if (ring) for (let side = 0; side < sides; side++) {
      const low = first + (ring - 1) * row + side, high = low + row;
      into.faces.push(low, low + 1, high + 1, low, high + 1, high);
    }
  });
}

/** A line `height` metres up from `x`, bowed sideways by `bend`. */
const bow = (rings: number, x: number, bend: number, height: number) => Array.from({ length: rings }, (_, i) => {
  const share = i / (rings - 1);
  return new Vector3(x + bend * Math.sin(Math.PI * share), height * share, 0);
});

test("thin stems keep their width and lose sides, the rings that bend them least, and the smallest stems", async () => {
  const stems: Required<Triangles> = { points: [], uvs: [], faces: [] };
  tube(bow(17, 0, .4, 3), .02, 6, stems);
  tube(bow(17, 1, 0, 3), .02, 4, stems);
  tube(bow(5, 2, 0, .15), .005, 4, stems);
  assert.equal(stems.faces.length / 3, 16 * 12 + 16 * 8 + 4 * 8);
  for (const budget of [176, 88, 44, 8]) {
    const doc = plant({ Stem: stems });
    assert.equal(await thinTubes(doc, budget), true);
    const left = triangles(doc), near = (x: number) => left.filter(face => Math.abs(middleOf(face).x - x) < .5);
    assert.ok(left.length <= budget && left.length > 0, `${left.length} of ${budget}`);
    assert.ok(doc.getRoot().listMaterials().every(material => material.getDoubleSided()), "a trough is seen from both sides");
    // The straight stem needs no ring between its ends, keeps its width, and its faces look outwards as they did.
    const straight = near(1);
    if (budget <= 44) assert.ok(straight.length <= 6, `${budget}: a ring that bends nothing stayed`);
    // How wide it looks, on average from all round: a square tube 4 cm across its corners looks 3.6 cm wide.
    const widths = Array.from({ length: 36 }, (_, i) => {
      const across = straight.flat().map(corner => corner.x * Math.cos(i * Math.PI / 36) + corner.z * Math.sin(i * Math.PI / 36));
      return Math.max(...across) - Math.min(...across);
    });
    const width = widths.reduce((sum, value) => sum + value / 36, 0);
    assert.ok(Math.abs(width - .036) < .001, `${budget}: ${width} m wide`);
    for (const face of straight) assert.ok(normal(face).dot(middleOf(face).sub(new Vector3(1, middleOf(face).y, 0))) > 0, `${budget}: a face looks inwards`);
    if (budget > 8) assert.ok(Math.max(...near(.2).flat().map(corner => corner.x)) > .35, `${budget}: the bow is gone`);
    if (budget <= 44) assert.equal(near(2).length, 0, `${budget}: the twig of 15 cm stayed`);
    // No face runs back over the texture's seam.
    for (const part of doc.getRoot().listMeshes()[0]!.listPrimitives()) {
      const uvs = part.getAttribute("TEXCOORD_0")!, indices = part.getIndices()!.getArray()!;
      for (let i = 0; i < indices.length; i += 3) {
        const u = [0, 1, 2].map(k => uvs.getElement(indices[i + k]!, [])[0]!);
        assert.ok(Math.max(...u) - Math.min(...u) <= .51, `${budget}: a face spans U ${u}`);
      }
    }
  }
  // What is not all tubes is left as it was, for the ordinary reduction.
  const ring = new TorusGeometry(1, .2, 6, 12), at = ring.getAttribute("position");
  const other = plant({ Stem: stems, Ring: { points: Array.from({ length: at.count }, (_, i) => new Vector3().fromBufferAttribute(at, i).toArray()), faces: [...ring.index!.array] } });
  const before = triangles(other).length;
  assert.equal(await thinTubes(other, 10), false);
  assert.equal(triangles(other).length, before);
});

const step = (rise: number) => rise * rise * (3 - 2 * rise);
const within = (value: number) => Math.min(1, Math.max(0, value));

/**
 * A landform as a GLB the way Studio's are: one sheet of `cells` by `cells` squares, 30 m wide and deep, raised to
 * `height`, front faces up. `slot` names a triangle's material by its corners' heights; the materials share the vertices.
 */
async function sheet(cells: number, height: (x: number, z: number) => number, slot: (heights: number[]) => string = () => "Stone") {
  const positions: number[] = [];
  for (let j = 0; j <= cells; j++) {
    for (let i = 0; i <= cells; i++) {
      const x = -15 + 30 * i / cells, z = -15 + 30 * j / cells;
      positions.push(x, height(x, z), z);
    }
  }
  const faces = new Map<string, number[]>();
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const a = j * (cells + 1) + i, b = a + 1, c = a + cells + 1, d = c + 1;
      for (const triangle of [[a, c, b], [b, c, d]]) {
        const name = slot(triangle.map(vertex => positions[vertex * 3 + 1]!));
        faces.set(name, [...faces.get(name) ?? [], ...triangle]);
      }
    }
  }
  const doc = new Document(), buffer = doc.createBuffer();
  const position = doc.createAccessor().setType("VEC3").setArray(new Float32Array(positions)).setBuffer(buffer);
  const mesh = doc.createMesh();
  for (const [name, indices] of faces) {
    mesh.addPrimitive(doc.createPrimitive().setMaterial(doc.createMaterial(name)).setAttribute("POSITION", position)
      .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint32Array(indices)).setBuffer(buffer)));
  }
  doc.createScene().addChild(doc.createNode().setMesh(mesh));
  return new NodeIO().writeBinary(doc);
}

/** A canyon 8 m deep: walls on the left and the right of a level floor, floor and walls two materials. */
const canyonSheet = (cells: number) => sheet(cells, (x, z) => {
  const rise = within((Math.abs(x) + 1.5 * Math.sin(z * .5) - 4) / 7);
  return 8 * step(rise) + (rise > 0 ? .3 * Math.sin(x * 1.3) * Math.cos(z * .9) * rise : 0);
}, heights => heights.every(value => value === 0) ? "Canyon Floor" : "Canyon Wall");

/**
 * A cliff 8 m high, as Cliff builds it: level ground, a face cut by gullies, a level top. `top` is the side its top
 * lies on: -1 is glTF's -Z, where Cliff has it (Blender's +Y, behind), so the face looks to +Z.
 */
const cliffSheet = (cells: number, top: 1 | -1) => sheet(cells, (x, z) => 8 * step(within((top * z + 2 * Math.sin(x * .8)) / 6 + .5)));

test("a sheet whose face looks away from the silhouette views is told from one that shows it and from one with slopes all round", async () => {
  const io = new NodeIO();
  const away = async (glb: Uint8Array) => facesAway(await io.readBinary(glb));
  // The views stand on glTF's -Z side of a piece (Blender's +Y). Cliff has its top there and its face looking to +Z.
  assert.equal(await away(await cliffSheet(36, -1)), true, "a cliff as Cliff builds it: the views stand behind its face");
  assert.equal(await away(await cliffSheet(36, 1)), false, "the same cliff the other way round shows the views its face");
  assert.equal(await away(await canyonSheet(36)), false, "a canyon has a wall looking each way");
  // Turned by its node and not by its points, the cliff of the second case: what counts is where the faces end up.
  const turned = await io.readBinary(await cliffSheet(36, -1));
  for (const node of turned.getRoot().listNodes()) node.setRotation([0, 1, 0, 0]);
  assert.equal(facesAway(turned), false, "a cliff turned half round by its node");
});

/** A mesh's open edges as its sorted border points, and the points both of two materials use. */
function outline(document: Document) {
  const edges = new Map<string, number>();
  const users = new Map<string, Set<number>>();
  const parts = document.getRoot().listMeshes().flatMap(mesh => mesh.listPrimitives());
  for (const [slot, part] of parts.entries()) {
    const positions = part.getAttribute("POSITION")!, indices = part.getIndices()!.getArray()!;
    for (let i = 0; i < indices.length; i += 3) {
      const corners = [0, 1, 2].map(corner => positions.getElement(indices[i + corner]!, []).join(","));
      for (const [index, corner] of corners.entries()) {
        users.set(corner, (users.get(corner) ?? new Set()).add(slot));
        const edge = [corner, corners[(index + 1) % 3]!].sort().join("|");
        edges.set(edge, (edges.get(edge) ?? 0) + 1);
      }
    }
  }
  const border = new Set([...edges].filter(([, faces]) => faces === 1).flatMap(([edge]) => edge.split("|")));
  return {
    border: [...border].sort(), seam: [...users.values()].filter(slots => slots.size > 1).length,
    materials: parts.map(part => part.getMaterial()!.getName()).sort(),
  };
}

/** The triangles of a scene whose front does not look up. */
function lookingDown(document: Document) {
  let count = 0;
  for (const node of document.getRoot().listNodes()) {
    const matrix = new Matrix4().fromArray(node.getWorldMatrix());
    for (const part of node.getMesh()?.listPrimitives() ?? []) {
      const positions = part.getAttribute("POSITION")!, indices = part.getIndices()!.getArray()!;
      for (let i = 0; i < indices.length; i += 3) {
        const [a, b, c] = [0, 1, 2].map(corner => new Vector3().fromArray(positions.getElement(indices[i + corner]!, [])).applyMatrix4(matrix)) as [Vector3, Vector3, Vector3];
        if (b.sub(a).cross(c.sub(a)).y <= 0) count++;
      }
    }
  }
  return count;
}

test("a sheet's levels keep every face looking up, its border and its materials, however it is laid (#1447)", async () => {
  const io = new NodeIO();
  // Steep faces cut by gullies with fine relief on them: thinned in space, triangles of these turn over.
  const relief = (x: number, z: number) => .5 * Math.sin(x * 2.9 + z) * Math.cos(z * 3.7 - x) + .25 * Math.sin(x * 7.1) * Math.sin(z * 6.3);
  const rough = (x: number, z: number) => 8 * step(within((-z + 2 * Math.sin(x * .8)) / 3 + .5)) + relief(x, z);
  const plain = await sheet(63, rough), split = await sheet(63, rough, heights => Math.min(...heights) > 4 ? "Top" : "Foot");
  // The same sheet with its points turned on their side and its node turning them back.
  const laid = await io.readBinary(plain);
  for (const node of laid.getRoot().listNodes()) {
    const position = node.getMesh()!.listPrimitives()[0]!.getAttribute("POSITION")!, points = position.getArray()!;
    for (let i = 0; i < points.length; i += 3) [points[i + 1], points[i + 2]] = [-points[i + 2]!, points[i + 1]!];
    node.setRotation([-Math.SQRT1_2, 0, 0, Math.SQRT1_2]);
  }
  for (const [name, bytes] of Object.entries({ plain, split, laid: await io.writeBinary(laid) })) {
    const source = await io.readBinary(bytes), before = outline(source);
    assert.equal(lookingDown(source), 0, `${name} looks up as built`);
    for (const ratio of [.498, .248, .123]) {
      const { document } = await materialReduction(bytes, ratio, true), after = outline(document);
      assert.equal(lookingDown(document), 0, `${name} at ${ratio}`);
      assert.deepEqual([after.border, after.materials], [before.border, before.materials], `${name} at ${ratio} keeps its border and materials`);
    }
  }
});

test("a run that names our groups builds the levels of a run that names the tools': a sheet's whole border, a flower's cutout floor", {
  skip: blender, timeout: 900000,
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-groups-"));
  try {
    const io = new NodeIO();
    // The flower of the issue: Studio's garden with its flower changed to Flower, at the graph's seed and scale.
    const grown = await runGeometryNodeGroup({ schemaVersion: 1, group: "Flower", values: { Seed: 42, Scale: 1 }, geometry: {} },
      { outputDirectory: join(root, "flower"), baseDirectory: root, cacheDirectory: join(root, "cache") });
    const meshes: Record<string, Uint8Array> = {
      "sheet.glb": await canyonSheet(36), "flower.glb": await readFile(grown.outputs.Mesh!.glb.path),
      // Too few triangles for a second level: the control costs no Blender run.
      "top.glb": await canyonSheet(4),
    };
    for (const [file, bytes] of Object.entries(meshes)) await writeFile(join(root, file), bytes);
    const node = (id: string, group: string, file: string) => ({ id, group, outputs: [{
      socket: "Mesh", key: "mesh", summary: { mesh: { triangles: 1 } },
      glb: { path: file, sha256: sha256Bytes(meshes[file]!), byteLength: meshes[file]!.length },
    }] });
    await writeFile(join(root, "geometry.json"), JSON.stringify({ schema: "procgen-studio.geometry-run.v1", nodes: [
      node("canyon", "Canyon", "sheet.glb"), node("infinigen-canyon", "Infinigen Canyon", "sheet.glb"),
      node("infinigen-flower", "Flower", "flower.glb"), node("table", "Table", "top.glb"),
    ] }));
    const kit = await buildStudioLods(root, join(root, "lods"));
    const { assets } = JSON.parse(await readFile(join(kit, "studio.json"), "utf8"));
    const piece = (key: string) => assets.find((asset: { key: string }) => asset.key === key);
    const ends = ({ lodChain }: { lodChain: { boundingSphere: { radius: number }; levels: { referenceMaxDistance: number | null }[] } }) =>
      lodChain.levels.map(level => level.referenceMaxDistance === null ? null : Math.round(level.referenceMaxDistance / lodChain.boundingSphere.radius / 2));

    const ours = piece("canyon"), theirs = piece("infinigen-canyon");
    assert.deepEqual([ours.profile, ours.lodChain.coverage, ends(ours)], ["terrain", "solid", [3, 6, 18, null]]);
    assert.deepEqual([theirs.profile, theirs.lodChain], [ours.profile, ours.lodChain], "the same sheet under either name");
    assert.equal(ours.silhouettesMeasured, undefined, "a canyon shows the views a wall and is measured as built");
    const source = outline(await io.readBinary(meshes["sheet.glb"]!));
    assert.deepEqual([source.border.length, source.materials], [4 * 36, ["Canyon Floor", "Canyon Wall"]]);
    let seam = source.seam;
    for (const level of ["lod1", "lod2", "lod3"]) {
      assert.deepEqual(await readFile(join(kit, `canyon.${level}.glb`)), await readFile(join(kit, `infinigen-canyon.${level}.glb`)), level);
      const reduced = outline(await io.read(join(kit, `canyon.${level}.glb`)));
      assert.deepEqual(reduced.border, source.border, `${level} keeps every point of the sheet's border, and opens no edge inside it`);
      assert.deepEqual(reduced.materials, source.materials, `${level} keeps both materials`);
      // A seam taken for a border would keep every one of its points.
      assert.ok(reduced.seam < seam, `${level}: the line between floor and wall thins with the sheet, ${reduced.seam} of ${seam} points`);
      seam = reduced.seam;
    }

    const flower = piece("infinigen-flower");
    assert.deepEqual([flower.profile, flower.lodChain.coverage, ends(flower)], ["foliage", "cutout", [6, 16, 60, null]]);
    // What Worldgen's interior kit takes from a garden run.
    await access(join(kit, "infinigen-flower.lod2.glb"));
    const table = piece("table");
    assert.deepEqual([table.profile, table.lodChain.coverage, table.lodChain.levels.length], ["solid", "solid", 1], "a group with no rule of its own stays solid");
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("a Cliff builds its levels as a sheet, measured from the side its face shows", { skip: blender, timeout: 600000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-cliff-"));
  try {
    const io = new NodeIO();
    // The cliff of Studio's landforms graph, which stopped the graph's levels (#1427): from behind its face a view saw
    // 0.8 % of its frame, and lod2 had 0.8938 there.
    const built = await runGeometryNodeGroup({ schemaVersion: 1, group: "Cliff", values: { Seed: 42, Width: 30, Depth: 30, Height: 8, Detail: .4762 }, geometry: {} },
      { outputDirectory: join(root, "cliff"), baseDirectory: root, cacheDirectory: join(root, "cache") });
    const bytes = await readFile(built.outputs.Mesh!.glb.path);
    await writeFile(join(root, "cliff.glb"), bytes);
    await writeFile(join(root, "geometry.json"), JSON.stringify({ schema: "procgen-studio.geometry-run.v1", nodes: [{ id: "cliff", group: "Cliff", outputs: [{
      socket: "Mesh", key: "mesh", summary: { mesh: { triangles: 1 } }, glb: { path: "cliff.glb", sha256: sha256Bytes(bytes), byteLength: bytes.length },
    }] }] }));
    const kit = await buildStudioLods(root, join(root, "lods"));
    const { assets: [cliff] } = JSON.parse(await readFile(join(kit, "studio.json"), "utf8"));
    assert.deepEqual([cliff.profile, cliff.lodChain.coverage, cliff.silhouettesMeasured], ["terrain", "solid", "turned half round"]);
    // The triangles Infinigen's cliff had at this size, and every silhouette within 0.01 of the full mesh's (0.9997, 0.9967 and
    // 0.9971 when this was written), which from behind the face none could be held to.
    assert.deepEqual(cliff.lodChain.levels.map((level: { triangles: number }) => level.triangles), [7938, 3952, 1968, 976]);
    for (const level of cliff.lodChain.levels.slice(1)) assert.ok(level.silhouette.iou >= .99, `${level.level}: ${level.silhouette.iou}`);
    const source = outline(await io.readBinary(bytes));
    assert.equal(source.border.length, 252);
    for (const level of ["lod1", "lod2", "lod3"]) {
      assert.deepEqual(outline(await io.read(join(kit, `cliff.${level}.glb`))).border, source.border, `${level} keeps every point of the sheet's border`);
    }
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("a tree and an ivy build their levels, all of a plant at the same distances, and another tree is no level of this one", {
  skip: blender, timeout: 1200000,
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-plants-"));
  try {
    const io = new NodeIO(), nodes: object[] = [];
    const grow = async (id: string, group: string, values: Record<string, number | boolean | number[]>, geometry: Record<string, { glb: string; sidecar?: string }> = {}) => {
      const { outputs } = await runGeometryNodeGroup({ schemaVersion: 1, group, values, geometry },
        { outputDirectory: join(root, id), baseDirectory: root, cacheDirectory: join(root, "cache") });
      nodes.push({ id, group, request: { geometry }, outputs: Object.entries(outputs).map(([socket, { glb, summary }]) => ({ socket, key: socket.toLowerCase(), glb, summary })) });
      return Object.fromEntries(Object.entries(outputs).map(([socket, { glb, sidecar }]) => [socket, { glb: glb.path, sidecar: sidecar.path }]));
    };
    const tree = await grow("tree", "Tree", { Seed: 42 });
    // A step that leaves the leaves as they are leaves them their profile.
    await grow("swaying", "Wind Weights", {}, { Part: tree.Leaves! });
    await io.write(join(root, "wall.glb"), plant({ Wall: { points: [[-3, 0, 0], [3, 0, 0], [3, 4, 0], [-3, 4, 0]], faces: [0, 1, 2, 0, 2, 3] } }));
    const stems = await grow("stems", "Climbing Stems", { Seed: 3, Foot: [0, 0, 0], Height: 3 }, { Surface: { glb: join(root, "wall.glb") } });
    await grow("ivy", "Ivy Leaves", { Seed: 3 }, { Stems: stems.Stems! });
    // So few leaves that half of them, enlarged, are no longer where the leaves were. They are judged with their tree.
    await grow("sparse", "Tree", { Seed: 9, "Leaves per Point": 1 });
    // The crowns of a grove in one mesh, as Instance on Points gives them beside its instances.
    await io.write(join(root, "ground.glb"), plant({ Ground: { points: [[-6, 0, 6], [6, 0, 6], [6, 0, -6], [-6, 0, -6]], faces: [0, 1, 2, 0, 2, 3] } }));
    const grove = await grow("grove", "Scatter on Surface", { Density: .03, Seed: 2 }, { Surface: { glb: join(root, "ground.glb") } });
    await grow("crowns", "Instance on Points", {}, { Points: grove.Points!, Instance: tree.Leaves! });
    await writeFile(join(root, "geometry.json"), JSON.stringify({ schema: "procgen-studio.geometry-run.v1", nodes }));

    const kit = await buildStudioLods(root, join(root, "lods"));
    const { assets } = JSON.parse(await readFile(join(kit, "studio.json"), "utf8")) as { assets: { key: string; profile: string; silhouettesMeasured: string; silhouettesAlone?: number[]; lodChain: LodChain }[] };
    assert.deepEqual(Object.fromEntries(assets.map(asset => [asset.key, asset.profile])),
      { tree: "twigs", "tree-leaves": "leaves", swaying: "leaves", stems: "twigs", ivy: "leaves", sparse: "twigs", "sparse-leaves": "leaves", crowns: "leaves" });
    const chain = (key: string) => assets.find(asset => asset.key === key)!.lodChain, ends = (key: string) => chain(key).levels.map(level => level.referenceMaxDistance);
    assert.deepEqual([ends("tree-leaves"), ends("swaying"), ends("ivy")], [ends("tree"), ends("tree"), ends("stems")]);
    assert.ok(ends("crowns")[0]! > 1.2 * ends("tree")[0]!, "a grove in one mesh switches farther out than its tree");
    for (const { key, lodChain: { levels }, silhouettesMeasured, silhouettesAlone } of assets) {
      const together = key === "sparse-leaves";
      assert.deepEqual([levels.length, silhouettesMeasured, silhouettesAlone?.length], [4, "by the covered share of each pixel" + (together ? ", with the rest of the plant" : ""), together ? 3 : undefined], key);
      // Every level is above the floor or there would be no kit. The least when this was written: .68, the last level of the stems.
      for (const level of levels.slice(1)) assert.ok(level.silhouette!.iou >= .66, `${key} ${level.level}: ${level.silhouette!.iou}`);
    }
    const near = await io.read(join(kit, "tree-leaves.default.glb"));
    assert.ok(near.getRoot().listMaterials().every(material => material.getDoubleSided()), "leaves are seen from both sides from the first level on");

    // What the floor is for: another tree of the kind is no level of this one, nor is what a collapse leaves of its leaves.
    const other = await readFile((await grow("other", "Tree", { Seed: 7 })).Leaves!.glb), own = await readFile(tree.Leaves!.glb);
    const wrong = await measureFoliageCoverage(chain("tree-leaves"), { default: own, lod1: other, lod2: other, lod3: other }, { workspace: join(root, "wrong"), assetId: "studio.wrong" });
    for (const level of wrong.levels.slice(1)) assert.ok(level.silhouette!.iou < LOD_SILHOUETTE.minIoU.cutout - .1, `another tree at ${level.level}: ${level.silhouette!.iou}`);
    await assert.rejects(buildStudioLods(tree.Leaves!.glb, join(root, "collapsed"), "foliage"), /silhouette IoU/);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

const run = process.env.STUDIO_HAMLET;
test("real Studio hamlet keeps its source, material slots and repeatable reduced meshes", {
  skip: !run && "set STUDIO_HAMLET to the Geometry hamlet bake", timeout: 900000,
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-kit-"));
  try {
    const io = new NodeIO();
    const geometry = JSON.parse(await readFile(join(run!, "geometry.json"), "utf8"));
    const first = await buildStudioLods(run!, join(root, "first"));
    const second = await buildStudioLods(run!, join(root, "second"));
    for (const file of ["manifest.json", "studio.json"]) {
      assert.deepEqual(await readFile(join(first, file)), await readFile(join(second, file)));
    }
    const manifest = JSON.parse(await readFile(join(first, "manifest.json"), "utf8"));
    assert.equal(manifest.assets.length, 12);
    for (const node of geometry.nodes) {
      const original = await readFile(join(run!, node.outputs[0].glb.path));
      let previous = Infinity;
      let materials: string[] | undefined;
      for (const variant of ["default", "lod1", "lod2", "lod3"]) {
        const path = node.id + "." + variant + ".glb";
        const bytes = await readFile(join(first, path));
        if (variant === "default") assert.deepEqual(bytes, original);
        else assert.ok(bytes.length < original.length);
        assert.deepEqual(bytes, await readFile(join(second, path)));
        const document = await io.readBinary(bytes);
        const primitives = document.getRoot().listMeshes().flatMap(m => m.listPrimitives());
        const triangles = primitives.reduce((n, p) => n + p.getIndices()!.getCount() / 3, 0);
        const slots = primitives.map(p => p.getMaterial()?.getName() ?? "").sort();
        materials ??= slots;
        assert.deepEqual(slots, materials);
        assert.ok(triangles > 0 && triangles <= previous / 2);
        previous = triangles;
      }
    }
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

const bush = process.env.STUDIO_BUSH;
test("a standalone textured bush retains its core and masked cards before changing to hulls", {
  skip: !bush && "set STUDIO_BUSH to the GLB of a bush of leaf cards over a closed core", timeout: 600000,
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-bush-"));
  try {
    const source = join(root, "unrelated-name.glb");
    await writeFile(source, await readFile(bush!));
    const kit = await buildStudioLods(source, join(root, "kit"));
    const descriptor = JSON.parse(await readFile(join(kit, "studio.json"), "utf8"));
    assert.equal(descriptor.assets[0].profile, "bush-cards");
    const packed = await packLevel(kit, join(root, "fixed"), 1);
    const manifest = JSON.parse(await readFile(join(packed, "manifest.json"), "utf8"));
    assert.equal(manifest.assets.length, 1);
    const asset = manifest.assets[0];
    const mesh = await new NodeIO().read(join(packed, asset.path));
    const primitives = mesh.getRoot().listMeshes()[0]!.listPrimitives();
    assert.equal(primitives.length, 2);
    const core = primitives.find(p => p.getMaterial()?.getAlphaMode() === "OPAQUE")!;
    const cards = primitives.find(p => p.getMaterial()?.getAlphaMode() === "MASK")!;
    assert.ok(core.getIndices()!.getCount() / 3 >= 100, "a collapsed core can pass silhouette checks");
    assert.ok(cards.getAttribute("COLOR_0"));
    assert.ok(cards.getMaterial()!.getBaseColorTexture()!.getImage()!.length);
    const texture = asset.resources.find((file: { path: string }) => file.path.endsWith(".png"));
    await writeFile(join(kit, texture.path), "changed");
    await assert.rejects(packLevel(kit, join(root, "tampered"), 1), /Changed kit mesh/);
    await assert.rejects(access(join(root, "tampered")), /ENOENT/);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});

test("baked static prop keeps a mapped surface in every package and refuses cutouts", {
  skip: !process.env.ASSET_TOOLING_BLENDER || !process.env.BLENDER_TESTS, timeout: 300000,
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "studio-bake-"));
  try {
    const io = new NodeIO();
    const source = join(root, "ring.glb");
    const ring = new TorusGeometry(.3, .075, 24, 64);
    const doc = new Document(), buffer = doc.createBuffer();
    const material = doc.createMaterial("metal").setRoughnessFactor(.45);
    const primitive = doc.createPrimitive().setMaterial(material)
      .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint32Array(ring.index!.array)).setBuffer(buffer));
    for (const name of ["position", "normal"]) {
      primitive.setAttribute(name.toUpperCase(), doc.createAccessor().setType("VEC3")
        .setArray(new Float32Array(ring.getAttribute(name).array)).setBuffer(buffer));
    }
    doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(primitive)));
    await io.write(source, doc);
    const kit = await buildStudioLods(source, join(root, "kit"), "baked");
    const { assets } = JSON.parse(await readFile(join(kit, "studio.json"), "utf8"));
    assert.equal(assets[0].bake.originalCount, ring.index!.count / 3);
    assert.ok(assets[0].bake.silhouette.iou >= .9);
    assert.equal(assets[0].bake.maps.length, 4);
    for (const index of [0, 1, 2, 3]) {
      const packed = await packLevel(kit, join(root, "fixed-" + index), index);
      const manifest = JSON.parse(await readFile(join(packed, "manifest.json"), "utf8"));
      const item = manifest.assets[0];
      for (const resource of item.resources) assert.equal(resource.uri, resource.path);
      const mesh = await io.read(join(packed, item.path));
      const part = mesh.getRoot().listMeshes()[0]!.listPrimitives()[0]!;
      const surface = part.getMaterial()!;
      assert.ok(part.getAttribute("TEXCOORD_0"));
      assert.equal(surface.getExtras().normalMapSpace, "object");
      assert.ok(surface.getNormalTexture()!.getImage()!.length);
      assert.ok(surface.getBaseColorTexture()!.getImage()!.length);
      assert.ok(surface.getMetallicRoughnessTexture()!.getImage()!.length);
      assert.ok(part.getIndices()!.getCount() < ring.index!.count);
    }
    material.setAlphaMode("MASK");
    await io.write(source, doc);
    await assert.rejects(buildStudioLods(source, join(root, "masked"), "baked"), /opaque static/);
    await assert.rejects(access(join(root, "masked")), /ENOENT/);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
