import { type Document, Primitive, Root } from "@gltf-transform/core";

/** Core glTF encodings understood by both kit readers. Preserve position,
 * tangent frames, wind, tiling UVs and the topology of hinged leaf sprays. */
export function packVegetationStreams(document: Document) {
  const root = document.getRoot();
  for (const mesh of root.listMeshes()) for (const primitive of mesh.listPrimitives()) {
    for (const [semantic, Type] of [["TEXCOORD_0", Uint16Array], ["COLOR_0", Uint8Array]] as const) {
      const accessor = primitive.getAttribute(semantic);
      if (!accessor || accessor.getSparse()) continue;
      const array = accessor.getArray();
      if (!array || array.BYTES_PER_ELEMENT <= Type.BYTES_PER_ELEMENT) continue;
      // A stream can also be bound to a custom attribute such as wind.
      if (accessor.listParents().some((parent) => !(parent instanceof Root) && (
        !(parent instanceof Primitive) || parent.getIndices() === accessor ||
        parent.listSemantics().some((other) => other !== semantic && parent.getAttribute(other) === accessor)
      ))) continue;
      // getElement decodes normalized integers. Never clamp UVs outside
      // the atlas or move a vertex across an alpha-test threshold.
      const values = new Type(array.length);
      const max = Type === Uint16Array ? 65535 : 255;
      const tuple: number[] = [];
      let valid = true;
      for (let i = 0; i < accessor.getCount() && valid; i++) {
        accessor.getElement(i, tuple);
        for (let c = 0; c < accessor.getElementSize(); c++) {
          const value = tuple[c]!;
          if (!(value >= 0 && value <= 1) || (c === 3 && value !== 1)) {
            valid = false;
            break;
          }
          values[i * accessor.getElementSize() + c] = Math.round(value * max);
        }
      }
      if (valid) {
        accessor.setArray(values).setNormalized(true);
      }
    }
  }
}
