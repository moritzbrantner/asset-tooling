# Surface textures → procedural materials (#955)

Each row is one retired `surface-textures` preset (left: colour tiled 2 × 2, then lit by its normal from the upper left; its normal was −Y and is lit as such) beside its procedural-materials successor (right: the same two cells, +Y normal). Rows follow [docs/procedural-materials.md#surface-presets](../../docs/procedural-materials.md#surface-presets):

- `before-after-1.jpg`: soil fine, coarse, raked; tilled shallow, deep, crosswise; rock smooth, grainy, layered; wood long, short, cross grain.
- `before-after-2.jpg`: paper fine, coarse, fibres; bark ridged, deep, fine; grass short, dense, windswept; sand fine, rippled, coarse.

The successors are new generators with equivalent controls, not pixel copies: grass is drawn as blades and bark as furrowed ridges where the surface recipes had stretched value noise. Review evidence, not a fixture.
