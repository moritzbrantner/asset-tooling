// A smaller copy of a KTX2 (Basis Universal) texture without encoding it again: its finest mip levels are left out and
// the next one becomes the first. A kit that derives from another's release (docs/siege-field.md) takes its textures so.
const IDENTIFIER = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
const HEADER = 80, LEVEL = 24, BASIS_LZ = 1;
/** BasisLZ global data: a header of 20 bytes, then 20 bytes for each image of each level. */
const GLOBAL_HEADER = 20, IMAGE = 20;

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Width, height and the number of levels of a KTX2 file. */
export function ktx2Size(bytes: Uint8Array): { width: number; height: number; levels: number } {
  if (bytes.byteLength < HEADER || IDENTIFIER.some((byte, i) => bytes[i] !== byte)) throw new Error("not a KTX2 file");
  const head = view(bytes);
  return { width: head.getUint32(20, true), height: head.getUint32(24, true), levels: head.getUint32(40, true) };
}

/** `bytes` halved until its longer edge is at most `edge`; itself where it is already, or has no smaller level. */
export function ktx2AtMost(bytes: Uint8Array, edge: number): Uint8Array {
  const { width, height, levels } = ktx2Size(bytes);
  let drop = 0;
  while (drop < levels - 1 && Math.max(width, height) >> drop > edge) drop += 1;
  if (drop === 0) return bytes;
  const head = view(bytes);
  if (head.getUint32(28, true) !== 0 || head.getUint32(32, true) > 1 || head.getUint32(36, true) !== 1) throw new Error("only plain 2D KTX2 textures lose levels");
  const [dfdAt, dfdLength, kvdAt, kvdLength] = [48, 52, 56, 60].map((at) => head.getUint32(at, true)) as [number, number, number, number];
  const [sgdAt, sgdLength] = [64, 72].map((at) => Number(head.getBigUint64(at, true))) as [number, number];
  const kept = Array.from({ length: levels - drop }, (_, i) => {
    const at = HEADER + (i + drop) * LEVEL;
    const [offset, length, whole] = [0, 8, 16].map((field) => Number(head.getBigUint64(at + field, true))) as [number, number, number];
    return { bytes: bytes.subarray(offset, offset + length), whole };
  });
  let global = bytes.subarray(sgdAt, sgdAt + sgdLength);
  if (head.getUint32(44, true) === BASIS_LZ && sgdLength > 0) {
    global = new Uint8Array([...global.subarray(0, GLOBAL_HEADER), ...global.subarray(GLOBAL_HEADER + drop * IMAGE)]);
  } else if (sgdLength > 0) throw new Error("supercompression global data of an unknown kind");

  // The header, the index, the descriptor, the key values, the global data, then the levels, the smallest first.
  const aligned = (at: number, to: number) => Math.ceil(at / to) * to;
  const newDfd = HEADER + kept.length * LEVEL, newKvd = newDfd + dfdLength;
  const newSgd = global.byteLength > 0 ? aligned(newKvd + kvdLength, 8) : 0;
  let end = newSgd > 0 ? newSgd + global.byteLength : newKvd + kvdLength;
  // A level that is not supercompressed starts at a multiple of its 16 byte blocks.
  const step = head.getUint32(44, true) === 0 ? 16 : 1;
  const offsets = new Array<number>(kept.length);
  for (let i = kept.length - 1; i >= 0; i -= 1) {
    offsets[i] = aligned(end, step);
    end = offsets[i]! + kept[i]!.bytes.byteLength;
  }
  const out = new Uint8Array(end), write = view(out);
  out.set(bytes.subarray(0, HEADER));
  write.setUint32(20, Math.max(1, width >> drop), true);
  write.setUint32(24, Math.max(1, height >> drop), true);
  write.setUint32(40, kept.length, true);
  write.setUint32(48, newDfd, true);
  write.setUint32(56, kvdLength > 0 ? newKvd : 0, true);
  write.setBigUint64(64, BigInt(newSgd), true);
  write.setBigUint64(72, BigInt(global.byteLength), true);
  kept.forEach((level, i) => {
    const at = HEADER + i * LEVEL;
    [offsets[i]!, level.bytes.byteLength, level.whole].forEach((value, field) => write.setBigUint64(at + field * 8, BigInt(value), true));
    out.set(level.bytes, offsets[i]!);
  });
  out.set(bytes.subarray(dfdAt, dfdAt + dfdLength), newDfd);
  out.set(bytes.subarray(kvdAt, kvdAt + kvdLength), newKvd);
  if (newSgd > 0) out.set(global, newSgd);
  return out;
}
