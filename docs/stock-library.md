# Build and verify local libraries

Use a fresh output directory for each build. These commands produce local files and do not update a release.

## Reusable rigid parts

The [regional houses](https://github.com/moenarch-games/kit-places/blob/main/kits/regional-houses/README.md) build six buildings with shared fittings, editable Geometry Nodes graphs and compound contacts.

Start with the Studio steampunk library.json example. Each root is a directory relative to the specification with one folder per stable key. Each folder needs a parts.json and the GLBs it names. Use metres and glTF Y up. Supply default triangle and material ceilings, expected contact roles for each key, optional per-part ceilings and typed sockets with unit normals. For example, pipes meet at opposed bore sockets. An interior needs entrance position, clearance and storey count. The generated family.json carries size and storey overrides.

```sh
bun scripts/stock-build.ts /work/library.json /work/kit
bun scripts/stock-walk.ts /work/kit
```

Set ASSET_TOOLING_BLENDER to the pinned Blender. Install heavy on shared GPU machines. The builder serializes Blender work per piece. It keeps the original when a reduction misses the silhouette threshold and records the reason in fallback.json. Other errors stop the build. To reuse previously measured levels run `bun scripts/stock-library.ts SPEC NEW_OUTPUT CHAINS` with one Studio kit per key under CHAINS. Missing chains retain the original. Check the source and logs before accepting them.

The renderer reads manifest.json and the Studio descriptor. Keep all adjacent content-addressed textures and buffers. Placement and physics clients read parts.json. Use the individual boxes of compound shapes. Keep hit and hurt sensors separate from solid contacts. The Rapier smoke test checks the stair route and a blocked entrance. Game logic owns damage and traversal rules.

Use stock-district.ts with KIT NEW_OUTPUT LAYOUT to generate a disposable renderer fixture. Set cell to zero for the reference and a positive integer to join static surfaces in spatial cells. Batching increases file size and can increase memory. Keep the modular sources. The Studio review.mjs driver compares matched camera captures and records performance for each lighting case.

## Existing categories

```sh
bun scripts/collect-library.ts /work/releases.json /work/verified
bun scripts/library-index.ts /work/verified
bun scripts/collect-levels.ts /work/combined /work/architecture /work/woodland
```

The first input is an array of objects with release and directory fields. Directories are relative to that file and contain extracted bundles. Preserve the verified inputs as immutable files because collection may use hard links. library.json inventories original resources, hashes and measurements. bindings.json resolves descriptor pointers and records differences between declared and delivered counts. Inspect discrepancies before release. Rig checks apply where a level chain declares joints, sockets and clips. Packed scenes are counted separately.

Keep the original category contract for skins, animation, vegetation wind, sprites, maps and sound. An indexed role records the location of existing authored data. It does not generate missing motion, physics or materials. Use collect-levels.ts for compatible Studio level kits only. Add coverage with `bun test test/stock-library.test.ts` before extending the accepted formats.

## Choose a reduction per part

The optional reduction field on a part selects an algorithm. Leave it out to keep the original stock simplifier. Use `stock-fit` on rigid fittings to compare different axis weights, regularization and material weights. A small CPU rasterizer ranks the candidates across five views. It cannot certify coverage, shading or retained detail. Blender still measures each chosen switch and the same chain policy applies. A small piece can finish at 64 triangles when the share and halving requirements allow it.

Use `facade` only for small positive-Z-facing inserts mounted against a wall. It retains front-facing triangles and prioritizes outer edges, then spends the remaining budget on the largest surfaces. The distant version can have open backs. Keep the original display and collision for close inspection and interaction. Check a matching camera in Worldgen before adopting a profile. For example, a grille or a knob can disappear while silhouette coverage stays high.

To check one model, run `heavy --gpu bun scripts/studio-lods.ts door.glb /tmp/door-kit facade`. To package several, use stock-build.ts with parts such as `"door": {"reduction": "facade", "roles": ["collision"]}`. Keep the stock library limits and roots. For cached builds supply the corresponding freshly measured chains.

## Paint and check stock surfaces

The optional `layers` object accepts strengths from zero to one for rain, soot, wear, oxidation, scratches, trim and warning. The default has every additional layer off. Pass these options to `finishStock` with the existing weather amount. The Studio workshop uses [the same raw pixel function](../src/stock-surface.ts) as the GLB encoder. Its mask atlas has four 256-pixel squares stacked vertically. The rows are flange, stud, scratch and caution. The stock shader reads the features baked into colour, tangent normal and packed ORM textures. Only eligible metal finishes take a warning stencil. The masks repeat in the piece's UV space. They do not place a unique sign at a chosen world coordinate.

Stock reduction can collapse the UVs of a surviving triangle across a chart boundary. [UV repair](../scripts/stock-uv.ts) reprojects affected faces at the material's median scale, using unit scale if none survive. It regenerates tangent frames with MikkTSpace, then welds compatible corners. This can add seam vertices. Both new reductions and repacks of previously checked stock levels use the repair. Full detail, placement and contact files are preserved. Degenerate positions are errors. This step assumes tiling stock maps. Keep uniquely baked or skinned surfaces in their own pipeline.

Run `bun test test/stock-library.test.ts` and `bun run typecheck`. Inspect the delivered levels in the Studio workshop and compare matched Worldgen flights. A UV check alone gives no guarantee of seamless shading.

## Check a connected house

An enterable stock part with a door and floor count carries a local route in metres. A connected wing adds named rooms and portals. An optional cellar extends the route below ground and back out. The packing step binds movable leaves to complete connected pieces of the full-detail display, including across UV seams. It rejects missing or welded pieces. The stored primitive and vertex indices belong to this exact level and must be rebuilt after geometry edits. Each travel vector is relative to the exported pose.

Run `bun scripts/stock-walk.ts /work/stock` after packing. The player box must complete the return route. Each negative check closes one opening at a time and requires the route to stop. The checks cover the sampled path and authored contacts. They do not prove reachability of arbitrary positions or alter a game's rules.

## Build and check a waterfront

Pass the [Studio waterfront configuration](https://github.com/moritzbrantner/procgen-studio/blob/main/projects/geometry/steampunk/waterfront.json) in place of a rectangular stress layout. Each bank is an ordered list of lots. Each lot can name several stock keys for seeded selection. Use ground-level pivots, a facade facing positive Z, a bridge spanning local X with its deck at zero, and appropriate box contacts. The generator aligns the front of each measured footprint, reserves space for the door and crossing, and cuts paving around underground rooms. Wet paving and water are textured boxes. The water carries no collision or simulation.

```sh
bun scripts/stock-district.ts /work/kit /work/district /work/waterfront.json
bun scripts/stock-walk.ts /work/kit /work/district/layout.json
```

The layout contains one local block in Y-up metres, with angles in radians. The review kit repeats the block on either side of a separate adaptive focus asset. A positive cell size batches nearby lots. A zero value keeps individual meshes for comparison. Regenerate after changing stock. The walk check reconstructs the plan and verifies the default model hashes. It transforms solid boxes and room routes into block coordinates, then walks to every enterable house and over the bridge both ways. A barrier across the deck must stop the same controller. Each test uses a 0.56 m square, 1.8 m high player box. Cylinders, arbitrary yaw and moving residents are outside this district check.

## Use technique nodes

Connect a mesh to **Part** in the [techniques family](../adapters/blender/geometry_nodes/techniques.py). Each group returns **Mesh**. Take collision, hit and hurt branches from the solid shape before any display processing.

- [**Surface Sides**](geometry-nodes.md#surface-sides) selects the outside, inside or both. Connect an optional finished lining for rooms or reverse the source for thin sheets.
- **Remove Hidden Faces** deletes faces whose normals point in a selected local direction within a tolerance. Use this only against permanent backing. It cannot infer occlusion or tell whether the back of a wall is visible from a room. A zero direction keeps all faces.
- **Smooth By Angle** blends normals through shallow bends and leaves steeper rims sharp. Apply it after the last topology change.
- **Box Projection UV** maps by dominant face axis with a tile size in metres. **Trim Sheet UV** fits the incoming V extent to a horizontal band with a padded border, shifting the band down if it would cross the top of the sheet. Use an existing UV map or project one first.
- **Wind Weights** writes BEND, FLUTTER and GUST_PHASE in local Z before placement. The GLB attributes have a leading underscore. Runtime movement needs a compatible vertex shader.
- **Rain Streaks**, **Soot Deposits**, **Edge Wear**, **Metal Oxidation**, **Surface Scratches**, **Raised Trim** and **Warning Decal** set independent strengths for the stock baker. Hardware accepts the metal effects. The warning stencil uses Teal, Gunmetal, Enamel or Warning. Rebuild with [finish-stock](../scripts/finish-stock.ts) to see new baked maps after editing. Blender's packed textures represent the last build.

Each layer uses the last connected value, including zero, in preference to the finish profile. One named finish maps to one texture set per asset. If two branches share a material, apply the treatment after joining, choose identical values or use distinct finishes. Conflicting strengths fail the build. Private face attributes end at the baker. Material extras keep the requested overrides for repainting in Studio. To extend this family, register the group in GROUPS and the Studio LOD table, update socket coverage and add the effect to the shared stock painter when it needs new texels.
