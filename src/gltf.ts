// glTF-Transform as this repository uses it. A kit built from another repository imports it from here, because its own
// lookup would load a second copy, whose documents these functions do not know.
export * from "@gltf-transform/core";
export * from "@gltf-transform/extensions";
export * from "@gltf-transform/functions";
export { getBounds, type Transform } from "@gltf-transform/core";
// The coder that `EXT_meshopt_compression` needs, for the same reason.
export { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
