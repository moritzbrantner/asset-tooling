// Compose repeated nodes referencing a shared mesh. Keep the centre piece adaptive for
// Worldgen's camera flight, with one resident block to either side as a stress case.
import { Document, NodeIO, type Mesh } from "@gltf-transform/core";
import { copyToDocument, dedup, unpartition, join as batch } from "@gltf-transform/functions";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { checkedLevel } from "./collect-levels.ts";
import { writeLevel } from "./studio-lods.ts";
import { KIT_LOD_POLICY } from "../src/kit-lod-policy.ts";

import { addQuay } from "./stock-quay.ts";
import { waterfront, type Waterfront } from "./stock-waterfront.ts";

type Layout =
  | { cell?: number; seed: number; focus: string; waterfront: Waterfront }
  | {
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
  const { focus, seed } = layout;
  const kit = await Bun.file(join(root, "parts.json")).json();
  const plan = "waterfront" in layout ? waterfront(kit.parts, seed, layout.waterfront) : undefined;
  const keys = plan ? plan.placements.map((p) => p.key) : [];
  if (!("waterfront" in layout)) {
    const { rows, columns, spacing, buildings, fittings } = layout;
    if (
      ![rows, columns, ...spacing].every((x) => Number.isSafeInteger(x) && x > 0) ||
      !buildings.length ||
      !Number.isSafeInteger(seed) ||
      rows * columns * (1 + fittings.length) > 5000
    )
      throw new Error("Invalid layout");
    keys.push(...buildings, ...fittings.map((f) => f.key));
  }
  const pieces = new Map<string, Mesh>();
  const doc = new Document();
  const scene = doc.createScene();
  for (const key of new Set(keys)) {
    if (!/^[a-z0-9_-]+$/.test(key)) throw new Error("Invalid stock ID");
    const level = kit.parts.find((p: { key: string }) => p.key === key)?.levels[0];
    if (level?.key !== key || level.variant !== "default") throw new Error("Missing stock " + key);
    const source = await checkedLevel(root, level);
    const nodes = source.getRoot().listNodes();
    const mesh = nodes[0]?.getMesh();
    if (!mesh || nodes.length !== 1 || !nodes[0]!.getMatrix().every((n, i) => n === Number(i % 5 === 0)))
      throw new Error("Expected stock in local coordinates: " + key);
    pieces.set(key, copyToDocument(doc, source, [mesh]).get(mesh) as Mesh);
  }
  const cells = new Map<string, ReturnType<Document["createNode"]>>();
  const size = layout.cell ?? 0;
  if (!Number.isInteger(size) || size < 0) throw new Error("Invalid cell size");
  function place(id: string, row: number, col: number, position: [number, number, number], yaw: number) {
    const cell = size ? Math.floor(row / size) + "-" + Math.floor(col / size) : "";
    if (size && !cells.has(cell)) {
      const group = doc.createNode(cell);
      scene.addChild(group);
      cells.set(cell, group);
    }
    const parent = cells.get(cell) ?? scene;
    parent.addChild(
      doc
        .createNode(id)
        .setMesh(pieces.get(id)!)
        .setRotation([0, Math.sin(yaw / 2), 0, yaw === Math.PI ? 0 : Math.cos(yaw / 2)])
        .setTranslation(position),
    );
  }
  let buildingsPlaced = 0,
    fittingsPlaced = 0;
  if ("waterfront" in layout) {
    for (const { key, role, row, col, position, yaw } of plan!.placements) {
      place(key, row, col, position, yaw);
      if (role === "building") buildingsPlaced++;
      else fittingsPlaced++;
    }
  } else {
    const { rows, columns, spacing, buildings, fittings } = layout;
    let state = seed;
    for (let row = 0; row < rows; row++)
      for (let col = 0; col < columns; col++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        const sign = row % 2 === 0 ? 1 : -1;
        const yaw = sign === 1 ? 0 : Math.PI;
        place(buildings[state % buildings.length]!, row, col, [col * spacing[0], 0, row * spacing[1]], yaw);
        for (const {
          key,
          offset: [x, y, z],
        } of fittings)
          place(key, row, col, [col * spacing[0] + x * sign, y, row * spacing[1] + z * sign], yaw);
      }
    buildingsPlaced = rows * columns;
    fittingsPlaced = buildingsPlaced * fittings.length;
  }
  if (plan) addQuay(doc, scene, plan.slabs);
  await doc.transform(dedup(), unpartition());
  if (size) await doc.transform(batch(), dedup());
  const center = kit.parts.find((p: { key: string }) => p.key === focus);
  if (!center?.chain || center.levels.length < 2) throw new Error("Camera focus requires a checked LOD chain");
  await mkdir(out);
  const assets = [];
  for (const key of ["a-block", "z-block"])
    assets.push(await writeLevel(out, key, "default", doc, await io.writeBinary(doc)));
  for (const entry of center.levels) {
    await checkedLevel(root, entry);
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
    plan,
    buildingsPlaced: 2 * buildingsPlaced + 1,
    fittingsPlaced: 2 * fittingsPlaced,
  });
}

if (import.meta.main) {
  const [, , root, out, file] = process.argv;
  if (!root || !out || !file) throw new Error("Expected packaged stock, new district directory and layout");
  await district(root, out, await Bun.file(file).json());
}
