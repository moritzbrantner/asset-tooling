// One normal-from-height kernel (#952): a periodic height field to an RGBA8 tangent-space normal map in the glTF
// convention, +Y up the image (OpenGL: green is bright where the surface faces the top of the image). Pure and exact
// across JavaScript engines (IEEE arithmetic, Math.sqrt and Math.round only), so the procedural-materials generator
// gives the same bytes in Bun and in the browser.

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const byte = (x: number) => Math.round(clamp01(x) * 255);

/**
 * The normal map of a square, periodic height field (`size` × `size`, rows top first, heights 0..1). Slopes are
 * central differences that wrap at the edges, so a tiling height gives a tiling normal; `strength` scales them (a
 * height step of 1 between neighbours is a slope of `strength`). For texel (x, y) with slopes
 * `dx = (h[x + 1] − h[x − 1]) · strength / 2` and `dy = (h[y − 1] − h[y + 1]) · strength / 2` (towards the top of the
 * image), the normal is `(−dx, −dy, 1)` normalised and stored as `round(255 · (0.5 + 0.5 · n))`, alpha 255.
 */
export function normalFromHeight(height: ArrayLike<number>, size: number, strength: number, out = new Uint8Array(size * size * 4)): Uint8Array {
  const k = strength * .5;
  for (let y = 0; y < size; y += 1) {
    const up = ((y + size - 1) % size) * size, down = ((y + 1) % size) * size, row = y * size;
    for (let x = 0; x < size; x += 1) {
      const o = (row + x) * 4;
      const left = row + (x + size - 1) % size, right = row + (x + 1) % size;
      const dx = (height[right]! - height[left]!) * k, dyUp = (height[up + x]! - height[down + x]!) * k;
      const len = Math.sqrt(dx * dx + dyUp * dyUp + 1);
      out[o] = byte(.5 - .5 * dx / len); out[o + 1] = byte(.5 - .5 * dyUp / len); out[o + 2] = byte(.5 + .5 / len); out[o + 3] = 255;
    }
  }
  return out;
}
