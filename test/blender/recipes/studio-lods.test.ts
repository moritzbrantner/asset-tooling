import test from "node:test";
import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TorusGeometry } from "three";
import { Document, NodeIO } from "@gltf-transform/core";
import { buildStudioLods, facesAway, GROUP_PROFILES, groupProfile, packLevel } from "../../../scripts/studio-lods.ts";
import { listGeometryOperations, runGeometryNodeGroup } from "../../../src/geometry-nodes.ts";
import { sha256Bytes } from "../../../src/hash.js";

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
  assert.equal(groupProfile("Tree", "Leaves"), groupProfile("Tree"), "a group's row is for every mesh output it has");
  assert.equal(groupProfile("A Group Added Later"), undefined);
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
