# Regional houses

Six buildings with exterior, interior and combined views. Each plan produces a ProcGen Studio list, a textured display GLB and a separate compound collision proxy. The Blender library keeps the node graphs editable. There are no downloaded models, interior routes, working doors or game-specific placement rules. The stock surfaces and graphs are local authoring candidates. They use several tiled PNG materials per house. A game release would need its own material packing, budgets and consumer review.

| Style | Plans | Construction |
| --- | --- | --- |
| Timber | weaver, guildhall | Stone footing, projecting upper floors, braced plaster panels, oriel and steep slate slopes |
| Alpine | forester, lodge | Interlocking log ends, deep eaves, shutters and a gallery on the two-storey plan |
| Terrace | potter, caravan | Shaded arcade, stepped roof, parapets, stair tower and timber pergola |

## Build

Use this checkout and a prepared [ProcGen Studio](https://github.com/moritzbrantner/procgen-studio) checkout with its workflow producers built. Set STUDIO to its absolute path and ASSET_TOOLING_BLENDER to Blender 5.3. Run from the asset-tooling root.

```sh
export GEOMETRY_ASSET_TOOLING="$PWD"
view=outside
out="$PWD/.artifacts/regional-houses/$view"
geometry="$STUDIO/projects/geometry"
profile="$out/finish.json"

bun examples/regional-houses/build.ts "$out" "$view"
bun "$geometry/stock-families.mjs" "$out/links.json" "$out/lists"
STOCK_LINKS="$out/links.json" STOCK_FAMILY="$profile" bun "$geometry/steampunk/build.mjs" "$out"
```

Append one or more plan IDs to the last command to rebuild just those displays. Reuse the same directory while editing. If you remove or rename a plan, use a fresh directory so the list collector cannot pick up a retired file. Build the whole selection before packing.

```sh
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --python-exit-code 1 -P "$STUDIO/scripts/stock-thumbnails.py" -- "$out/models"
"$ASSET_TOOLING_BLENDER" -b --factory-startup --disable-autoexec --python-exit-code 1 -P "$STUDIO/scripts/stock-blend.py" -- "$PWD" "$out/models" "$out/Houses.blend" "$out/graphs"
bun scripts/stock-build.ts "$out/library.json" "$out/kit"
GEOMETRY_RENDER_ENGINE="$STUDIO/.producers/render-engine" bun "$geometry/stock-workshop.mjs" "$out/kit" "$profile" "$out/Houses.html"
```

The [stock packer](../../docs/stock-library.md) takes a new kit path and serializes the silhouette checks. Read fallback.json for models kept at full detail. Open Houses.html to orbit the packed models and compare their distance levels. Use models/ID/display.glb for a self-contained export. The origin is at ground level under the main volume, with the door facing positive Z in glTF and negative Y in Blender. For contact, use the separate boxes in parts.json. One bounding box around all the columns would close the loggia. Roofs, balconies, steps and trim are visual details.

## Choose the camera side

Select one view per output directory. Plan IDs and origins stay the same so the meshes can be exchanged in place.

| View | Display | Contact |
| --- | --- | --- |
| `outside` (default) | Street exterior | Solid building and separate loggia columns |
| `inside` | One inward-facing room per main storey, with fitted windows, floor courses, door and ceiling beams | Four walls plus floor and ceiling per room |
| `both` | Exterior and the same finished rooms | Room boxes plus loggia columns where present |

For a room check, place the eye at glTF `[0, 1.6 + level * 2.85, 0]`, starting with level zero. Turn toward positive Z for the entrance. Leave backface culling on. An outside orbit of the interior alone shows the far wall and the backs of some solid fittings. Inspect it from inside. Doors and panes are closed decorative surfaces. The tower and attic have no rooms, and the floors have no stairs or openings. Contact boxes are authoring proxies.

The combined graph connects the exterior and the finished rooms to [Surface Sides](../../docs/geometry-nodes.md#surface-sides). Each room reverses only its wall shell. Trim keeps its ordinary winding. On pitched houses the lower faces of the gable core would cross the upstairs ceiling, so the combined graph removes those faces. Adjust the room dimensions and finishes in [interior.ts](interior.ts). Keep the clear ceiling below the jetty joists.

Use the generated finish profile for the selected view. The combined authoring limit is 30,000 triangles, while the other views keep the 22,000 limit. Inspect the full-detail GLB first. Exterior silhouette checks alone cannot validate a reduced room.

## Change a plan

Add a distinct lowercase ID and name to [houses.json](houses.json). Width is measured in 2.16 m bays, depth in whole metres. Use 2–4 bays and 5–8 m depth. A terrace needs at least 3 bays to fit the tower and pergola. Timber takes 2–3 floors, the other styles 1–2. The tower is extra. Each floor adds 2.85 m. Check the actual bounds for eaves and balconies. Edit the shared fittings in [details.ts](details.ts), the roof construction in [pitched.ts](pitched.ts) or the loggia in [terrace.ts](terrace.ts). Change the weathering in [finish.json](finish.json) independently.

The default reduction profile is `stock`. Set `"reduction": "stock-fit"` on a plan to try the alternative fitter with the same silhouette checks. The potter’s terrace uses it to retain the arcade outline at the farthest switch.

Inspect one close view and one gameplay view before reducing a new plan. Check whether the entrance reads in shadow, the upper floor has visible support and the eaves break the skyline. Compare the same camera at each switch. A high silhouette score can still hide a missing window frame, a filled arch or a railing reduced to spikes. Keep small grain and staining in the surface maps.

## Vary repeated pieces

Set an optional signed 32-bit integer `seed` on a house in [houses.json](houses.json). It defaults to zero. A different seed changes the [Varied Array](../../docs/geometry-nodes.md#varied-array) placements, finish choices and texture samples without moving the walls or their collision proxies.

The pitched roof alternates two grids of overlapping slates with different joint spacing. A separate chamfered course marks the eaves. Shale and Blue Shale are finishes for individual pieces. Slate retains its painted joints for larger surfaces. The terrace uses one row of laths and another of complete jars. Both jar sizes have their base at the local origin so the rims stay attached as the height changes.

For another assembly, use `varied(part, count, pitch, options, alternate?)` in [stock.ts](stock.ts). For example, `varied(board, 8, [0.2, 0, 0], { seed: 42, stretch: [0, 0, 0.06], grain: 1 })` varies the height and grain of eight upright boards. Build the board with its bottom at Z = 0. Use `row` for exactly spaced joinery.
