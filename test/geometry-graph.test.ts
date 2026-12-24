// Reading a saved Studio graph as a kit's steps (src/geometry-graph.ts, #1308). Running them needs Blender:
// test/blender/limestone-rocks.
import { expect, test } from "bun:test";
import { geometryGraphSteps, geometryGroupKind, parseGeometryGraph } from "../src/geometry-graph.ts";
import { LIMESTONE_OUTCROPS, limestoneGraph, limestoneOutcropSteps } from "../src/limestone-outcrops.ts";

const node = (id: string, group: string, data = {}) => ({
  id, kind: geometryGroupKind(group), data: { $library: { version: 1 }, ...data },
  inputs: [{ id: "level_1", label: "Level 1" }, { id: "mesh", label: "Mesh" }], outputs: [{ id: "mesh", label: "Mesh" }],
});
const edge = (sourceNodeId: string, targetNodeId: string) => ({ sourceNodeId, sourcePortId: "mesh", targetNodeId, targetPortId: "mesh" });
const saved = (document: unknown) => JSON.stringify({ format: "@moritzbrantner/workflow-editor/document", version: 1, document });

test("a graph's steps run after what they read, by socket name, without the nodes no target needs", () => {
  const graph = parseGeometryGraph(saved({ nodes: [node("c", "Levels of Detail", { level_1: 0.5 }), node("unused", "Pack Atlas"), node("a", "Bedded Rock"), node("b", "Simplify Mesh")], edges: [edge("b", "c"), edge("a", "b"), edge("c", "unused")] }));
  expect(geometryGraphSteps(graph, ["c", "b"])).toEqual([
    { id: "a", kind: "geometry-nodes.group.bedded-rock", values: {}, geometry: {} },
    { id: "b", kind: "geometry-nodes.group.simplify-mesh", values: {}, geometry: { Mesh: { step: "a", output: "Mesh" } } },
    { id: "c", kind: "geometry-nodes.group.levels-of-detail", values: { "Level 1": 0.5 }, geometry: { Mesh: { step: "b", output: "Mesh" } } },
  ]);
});

test("a graph the build cannot run is refused by name", () => {
  const nodes = [node("a", "Bedded Rock"), node("b", "Simplify Mesh")];
  expect(() => parseGeometryGraph("{}")).toThrow("expected a saved graph");
  expect(() => parseGeometryGraph(saved({ nodes: [nodes[0], nodes[0]], edges: [] }))).toThrow("two nodes with one id");
  expect(() => geometryGraphSteps({ nodes, edges: [] }, ["c"])).toThrow("no node c");
  expect(() => geometryGraphSteps({ nodes, edges: [edge("a", "b"), edge("b", "a")] }, ["b"])).toThrow("in a circle: b → a → b");
  expect(() => geometryGraphSteps({ nodes, edges: [edge("a", "b"), edge("a", "b")] }, ["b"])).toThrow("b: Mesh has two connections");
  expect(() => geometryGraphSteps({ nodes: [node("a", "Bedded Rock", { size: 1 })], edges: [] }, ["a"])).toThrow("a has no input size");
  expect(() => geometryGraphSteps({ nodes: [{ id: "a", kind: "geometry.starter" }], edges: [] }, ["a"])).toThrow("a is a geometry.starter");
});

test("the limestone graph sculpts, reduces and bakes each piece on its own", async () => {
  const graph = await limestoneGraph();
  for (const part of LIMESTONE_OUTCROPS) {
    const steps = limestoneOutcropSteps(graph, part);
    expect(steps.map(({ id, kind }) => [id, kind])).toEqual([
      [part, geometryGroupKind("Bedded Rock")], [`${part}-simplified`, geometryGroupKind("Simplify Mesh")], [`${part}-baked`, geometryGroupKind("Bake Rock Surface")],
    ]);
    expect(steps[2]!.geometry).toEqual({ Detailed: { step: part, output: "Mesh" }, Mesh: { step: `${part}-simplified`, output: "Mesh" } });
  }
});
