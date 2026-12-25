// A Geometry Nodes graph saved in ProcGen Studio as the definition of a kit's pieces (docs/geometry-nodes.md#a-saved-graph,
// #1308). This reads the document's library steps and gives them, in order, to `runGeometryNodeGroup`, which runs every
// other step too: warm inside `withWarmGeometryNodes`, from the generation cache when a step is unchanged. Only library
// groups run here. A graph that needs Studio's starter or value nodes for a kit's pieces is refused by name.
import path from "node:path";
import { listGeometryNodeGroups, runGeometryNodeGroup, type GeometryInput, type GeometryNodesRunResult, type GeometryNodeValue } from "./geometry-nodes.js";
import { MESH_OPERATIONS } from "./mesh-operations.js";
import { worldSourceNames } from "./world-sources.js";

type Port = { id: string; label: string };
type GraphNode = { id: string; kind: string; data?: Record<string, unknown>; inputs?: Port[]; outputs?: Port[] };
type GraphEdge = { sourceNodeId: string; sourcePortId: string; targetNodeId: string; targetPortId: string };
export type GeometryGraph = { nodes: GraphNode[]; edges: GraphEdge[] };
/** One node as a request: its settings by input socket, and for each connected socket the step and output it reads. */
export type GeometryGraphStep = { id: string; kind: string; values: Record<string, GeometryNodeValue>; geometry: Record<string, { step: string; output: string }> };

const FORMAT = "@moritzbrantner/workflow-editor/document";
/** Where Studio keeps the library version a node was saved against. */
const LIBRARY_KEY = "$library";
const KIND_PREFIX = "geometry-nodes.group.";
/** The node kind Studio gives a library group: `Bedded Rock` is `geometry-nodes.group.bedded-rock`. */
export const geometryGroupKind = (name: string) => KIND_PREFIX + name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** The graph of a saved Studio document. */
export function parseGeometryGraph(text: string): GeometryGraph {
  const file = JSON.parse(text) as { format?: unknown; version?: unknown; document?: Partial<GeometryGraph> } | null;
  const { nodes, edges } = file?.document ?? {};
  if (file?.format !== FORMAT || file.version !== 1 || !Array.isArray(nodes) || !Array.isArray(edges)) throw new Error(`expected a saved graph (${FORMAT}, version 1)`);
  const ids = new Set(nodes.map((node) => node.id));
  if (ids.size !== nodes.length) throw new Error("the graph has two nodes with one id");
  return { nodes, edges };
}

/** The steps that make `targets`, each after the steps it reads. The graph's other nodes are left out. */
export function geometryGraphSteps(graph: GeometryGraph, targets: readonly string[]): GeometryGraphStep[] {
  const steps = new Map<string, GeometryGraphStep>();
  const label = (id: string, side: "inputs" | "outputs", port: string) => {
    const found = graph.nodes.find((node) => node.id === id)?.[side]?.find((entry) => entry.id === port);
    if (!found) throw new Error(`${id} has no ${side === "inputs" ? "input" : "output"} ${port}`);
    return found.label;
  };
  const add = (id: string, readers: readonly string[]) => {
    if (readers.includes(id)) throw new Error(`the graph runs in a circle: ${[...readers, id].join(" → ")}`);
    if (steps.has(id)) return;
    const node = graph.nodes.find((entry) => entry.id === id);
    if (!node) throw new Error(`the graph has no node ${id}`);
    if (!node.kind.startsWith(KIND_PREFIX)) throw new Error(`${id} is a ${node.kind}; a kit build runs only groups of the Geometry Nodes library`);
    const geometry: GeometryGraphStep["geometry"] = {};
    for (const edge of graph.edges.filter((entry) => entry.targetNodeId === id)) {
      const socket = label(id, "inputs", edge.targetPortId);
      if (geometry[socket]) throw new Error(`${id}: ${socket} has two connections`);
      add(edge.sourceNodeId, [...readers, id]);
      geometry[socket] = { step: edge.sourceNodeId, output: label(edge.sourceNodeId, "outputs", edge.sourcePortId) };
    }
    const values = Object.fromEntries(Object.entries(node.data ?? {}).filter(([key]) => key !== LIBRARY_KEY)
      .map(([key, value]) => [label(id, "inputs", key), value as GeometryNodeValue]));
    steps.set(id, { id, kind: node.kind, values, geometry });
  };
  for (const target of targets) add(target, []);
  return [...steps.values()];
}

/** A run's output as another step's input. */
export const geometryFrom = (result: GeometryNodesRunResult, socket = "Mesh"): GeometryInput => ({ glb: result.outputs[socket]!.glb.path, sidecar: result.outputs[socket]!.sidecar.path });

/** Runs `steps` in order and gives each one's result by node id. A step's files land in `<directory>/<folder(id)>`. */
export async function runGeometryGraph(steps: readonly GeometryGraphStep[], options: {
  directory: string; cacheDirectory: string; folder?: (id: string) => string; log?: (line: string) => void;
}): Promise<Record<string, GeometryNodesRunResult>> {
  const { groups } = await listGeometryNodeGroups({ cacheDirectory: options.cacheDirectory });
  const library = [...groups.filter((group) => group.role === "group"), ...MESH_OPERATIONS].map(({ name }) => name).concat(worldSourceNames);
  const names = new Map(library.map((name) => [geometryGroupKind(name), name]));
  const results: Record<string, GeometryNodesRunResult> = {};
  for (const { id, kind, values, geometry } of steps) {
    const group = names.get(kind);
    if (!group) throw new Error(`${id}: the Geometry Nodes library has no group of the kind ${kind}`);
    options.log?.(`${id}: ${group}`);
    results[id] = await runGeometryNodeGroup({
      schemaVersion: 1, group, values, geometry: Object.fromEntries(Object.entries(geometry).map(([socket, { step, output }]) => [socket, geometryFrom(results[step]!, output)])),
    }, { outputDirectory: path.join(options.directory, options.folder?.(id) ?? id), baseDirectory: options.directory, cacheDirectory: options.cacheDirectory });
  }
  return results;
}
