// Compose repeated nodes referencing a shared mesh. Keep the centre piece adaptive for
// Worldgen's camera flight, with one resident block to either side as a stress case.
import { Document, NodeIO, type Mesh } from "@gltf-transform/core";
import { copyToDocument, dedup, unpartition, join as batch } from "@gltf-transform/functions";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { writeLevel } from "./studio-lods.ts";
import { KIT_LOD_POLICY } from "../src/kit-lod-policy.ts";

type Layout = {
  cell?: number;
  seed: number;
  focus: string;
  rows: number;
  columns: number;
  spacing: [number, number];
  buildings: string[];
  fittings: { key: string; offset: [number, number, number] }[];
};
const io = new NodeIO();

export async function district(root: string, out: string, layout: Layout) {
  const { focus, seed, rows, columns, spacing, buildings, fittings } = layout;
  if (
    ![rows, columns, ...spacing].every((x) => Number.isSafeInteger(x) && x > 0) ||
    !buildings.length ||
    !Number.isSafeInteger(seed) ||
    rows * columns * (1 + fittings.length) > 5000
  )
    throw new Error("Invalid layout");
  const kit = await Bun.file(join(root, "parts.json")).json();
  const pieces = new Map<string, Mesh>();
  const doc = new Document();
  const scene = doc.createScene();
  for (const key of new Set([...buildings, ...fittings.map((f) => f.key)])) {
    if (!/^[a-z0-9_-]+$/.test(key)) throw new Error("Invalid stock ID");
    const source = await io.read(join(root, key + ".default.gltf"));
    const nodes = source.getRoot().listNodes();
    const mesh = nodes[0]?.getMesh();
    if (!mesh || nodes.length !== 1 || !nodes[0]!.getMatrix().every((n, i) => n === Number(i % 5 === 0)))
      throw new Error("Expected stock in local coordinates: " + key);
    pieces.set(key, copyToDocument(doc, source, [mesh]).get(mesh) as Mesh);
  }
  const cells = new Map<string, ReturnType<Document["createNode"]>>();
  const size = layout.cell ?? 0;
  if (!Number.isInteger(size) || size < 0) throw new Error("Invalid cell size");
  let state = seed;
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < columns; col++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const key = buildings[state % buildings.length]!;
      const sign = row % 2 === 0 ? 1 : -1;
      const cell = Math.floor(row / size) + "-" + Math.floor(col / size);
      if (size && !cells.has(cell)) {
        const group = doc.createNode(cell);
        scene.addChild(group);
        cells.set(cell, group);
      }
      const parent = cells.get(cell) ?? scene;
      const place = (id: string, [x, y, z]: number[]) =>
        parent.addChild(
          doc
            .createNode(id)
            .setMesh(pieces.get(id)!)
            .setRotation(sign === 1 ? [0, 0, 0, 1] : [0, 1, 0, 0])
            .setTranslation([col * spacing[0] + x! * sign, y!, row * spacing[1] + z! * sign]),
        );
      place(key, [0, 0, 0]);
      for (const fitting of fittings) place(fitting.key, fitting.offset);
    }
  await doc.transform(dedup(), unpartition());
  if (size) await doc.transform(batch(), dedup());
  const center = kit.parts.find((p: { key: string }) => p.key === focus);
  if (!center?.chain || center.levels.length < 2) throw new Error("Camera focus requires a checked LOD chain");
  await mkdir(out);
  const assets = [];
  for (const key of ["a-block", "z-block"])
    assets.push(await writeLevel(out, key, "default", doc, await io.writeBinary(doc)));
  for (const entry of center.levels) {
    for (const f of [entry, ...entry.resources]) {
      if (!/^[a-zA-Z0-9_.-]+$/.test(f.path)) throw new Error("Invalid kit path");
      await copyFile(join(root, f.path), join(out, f.path));
    }
    assets.push(entry);
  }
  const save = (path: string, data: unknown) => writeFile(join(out, path), JSON.stringify(data, null, 2));
  await save("studio.json", { lodPolicy: KIT_LOD_POLICY, assets: [{ key: focus, lodChain: center.chain }] });
  assets[0].attachments = [{ name: "studio-descriptor", path: "studio.json", mediaType: "application/json" }];
  await save("manifest.json", { assets });
  await save("layout.json", {
    ...layout,
    buildingsPlaced: 2 * rows * columns + 1,
    fittingsPlaced: 2 * rows * columns * fittings.length,
  });
}

if (import.meta.main) {
  const [, , root, out, file] = process.argv;
  if (!root || !out || !file) throw new Error("Expected packaged stock, new district directory and layout");
  await district(root, out, await Bun.file(file).json());
}
