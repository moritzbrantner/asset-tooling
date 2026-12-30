# Regional houses

Six buildings with exterior, interior and combined views. Each plan produces a ProcGen Studio list, a textured display GLB and a separate compound collision proxy. The Blender library keeps the node graphs editable. Stairs connect the storeys in the interior and combined views. There are no downloaded models, working doors or game-specific placement rules. The stock surfaces and graphs are local authoring candidates. They use several tiled PNG materials per house. A game release would need its own material packing, budgets and consumer review.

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
bun "$geometry/stock-families.ts" "$out/links.json" "$out/lists"
STOCK_LINKS="$out/links.json" STOCK_FAMILY="$profile" bun "$geometry/steampunk/build.ts" "$out"
```

Append one or more plan IDs to the last command to rebuild just those displays. Reuse the same directory while editing. If you remove or rename a plan, use a fresh directory so the list collector cannot pick up a retired file. Build the whole selection before packing.

```sh
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --python-exit-code 1 -P "$STUDIO/scripts/stock-thumbnails.py" -- "$out/models"
"$ASSET_TOOLING_BLENDER" -b --factory-startup --disable-autoexec --python-exit-code 1 -P "$STUDIO/scripts/stock-blend.py" -- "$PWD" "$out/models" "$out/Houses.blend" "$out/graphs"
bun scripts/stock-build.ts "$out/library.json" "$out/kit"
GEOMETRY_RENDER_ENGINE="$STUDIO/.producers/render-engine" bun "$geometry/stock-workshop.ts" "$out/kit" "$profile" "$out/Houses.html"
```

The [stock packer](../../docs/stock-library.md) takes a new kit path and serializes the silhouette checks. Read fallback.json for models kept at full detail. Open Houses.html to orbit the packed models and compare their distance levels. Use models/ID/display.glb for a self-contained export. The origin is at ground level under the main volume, with the door facing positive Z in glTF and negative Y in Blender. For contact, use the separate boxes in parts.json. One bounding box around all the columns would close the loggia. Roofs, balconies, steps and trim are visual details.

## Choose the camera side

Select one view per output directory. Plan IDs and origins stay the same so the meshes can be exchanged in place.

| View | Display | Contact |
| --- | --- | --- |
| `outside` (default) | Street exterior | Solid building and separate loggia columns |
| `inside` | One inward-facing room per main storey, with fitted windows, floor courses, door, ceiling beams and the stairs between them | Four walls, floor and ceiling per room, each step, the landings and the rails |
| `both` | Exterior and the same finished rooms | Room and stair boxes plus loggia columns where present |

For a room check, place the eye at glTF `[-0.9, 1.6 + level * 2.85, 0]`, starting with level zero. The stairs take up the back of the room on the right. Turn toward positive Z for the entrance. Leave backface culling on. An outside orbit of the interior alone shows the far wall and the backs of some solid fittings. Inspect it from inside. Doors and panes are closed decorative surfaces. The tower on a terrace has no room, and no stairs lead to the terrace. Contact boxes are authoring proxies.

The combined graph connects the exterior and the finished rooms to [Surface Sides](../../docs/geometry-nodes.md#surface-sides). Each room reverses only its wall shell. Trim keeps its ordinary winding. On pitched houses the lower faces of the gable core would cross the upstairs ceiling, so the combined graph removes those faces. It also leaves out the wall ends, floor bands and jetty joists that would cross the stairwell. Adjust the room dimensions and finishes in [interior.ts](interior.ts). Keep the clear ceiling below the jetty joists.

### Stairs between the storeys

![The weaver's house and the guild hall before and after the stairs, from the same cameras and still without attics](../../review/regional-houses/stairs.jpg)

Every plan with two or three floors gets stairs. There is nothing to set. [stairs.ts](stairs.ts) places two flights and a half landing in the back right corner, away from the door. It works from the clear size of a room and the height of a storey, so another building can call `staircase(width, length, rise)` too.

- `hole` is the opening. Pass it to `around` to leave it out of a floor, a ceiling or a contact slab.
- `climb` gives the steps, rails and contact boxes of one storey. Call it for every storey except the top one. The ground floor has a boarded cupboard under the stairs. The storeys above stay open there, because the flight below arrives in that place.
- `guard` gives the rail round the opening on the top storey.
- `route` lists the points a character walks through to climb one storey.

A step is 17.8 cm high and 30 cm deep. That depth keeps the head of a person 1.8 m tall clear of the ceiling's edge. The stairs need 1.2 m of floor beside and in front of them, and a smaller room is refused. The smallest plan has 1.23 m in front. A room leaves out a window that a flight would cut through. The street side keeps it. On the top storey, windows above the stairs get a shallow sill that a head on the upper flight clears.

`bun test ./test/regional-houses.test.ts` moves a box, 56 cm square and 1.8 m tall, up and down through the contact boxes of all 44 plans with more than one floor. The walk must fail with a closed ceiling, a missing step, a missing landing or a barrier, and the rails must close the opening on the top floor. A Rapier character then walks the four such houses in houses.json with a step limit of 21 cm. Rapier's controller can freeze at a riser, even on a bare flight of steps. If a character stops halfway up, check whether it moves on after a small change of direction before you change the stairs.

### Attics

![The loft ladder, the open hatch from below, the attic and a cut through the weaver's house](../../review/regional-houses/attic.jpg)

A house with a pitched roof gets an attic where a person 1.8 m tall can stand under the ridge. That is every timber plan and the alpine ones with four bays. A lower roof keeps its closed ceiling, and nothing else in the house changes. [attic.ts](attic.ts) works from the room below, the roof's span, rise and angle, and the place where the ladder ends.

- The ladder stands below the ridge, because only there is enough room to climb out. Its flat treads are 19 cm apart and 5 cm deep in the climb, so a controller that steps up 20 cm walks up it like stairs. It needs no climbing animation or ladder trigger to work. A game that has them can use `route`.
- The open leaf closes one side of the hatch, and rails close two more.
- The attic has no windows. The purlins and the chimney pass through it. Beside the ridge a person has to stoop.
- The contact boxes follow the slopes in steps, on the inside of the boards. Contacts of the `outside` view are unchanged.

The same test file walks into all 32 attics and back down. The climb must fail with a closed hatch, a missing tread or a low roof.

Use the generated finish profile for the selected view. The combined authoring limit is 30,000 triangles, while the other views keep the 22,000 limit. Inspect the full-detail GLB first. Exterior silhouette checks alone cannot validate a reduced room.

## Change a plan

Add a distinct lowercase ID and name to [houses.json](houses.json). Width is measured in 2.16 m bays, depth in whole metres. Use 2–4 bays and 5–8 m depth. A terrace needs at least 3 bays to fit the tower and pergola. Timber takes 2–3 floors, the other styles 1–2. The tower is extra. Each floor adds 2.85 m. Check the actual bounds for eaves and balconies. Edit the shared fittings in [details.ts](details.ts), the roof construction in [pitched.ts](pitched.ts) or the loggia in [terrace.ts](terrace.ts). Change the weathering in [finish.json](finish.json) independently.

The default reduction profile is `stock`. Set `"reduction": "stock-fit"` on a plan to try the alternative fitter with the same silhouette checks. The potter’s terrace uses it to retain the arcade outline at the farthest switch.

Inspect one close view and one gameplay view before reducing a new plan. Check whether the entrance reads in shadow, the upper floor has visible support and the eaves break the skyline. Compare the same camera at each switch. A high silhouette score can still hide a missing window frame, a filled arch or a railing reduced to spikes. Keep small grain and staining in the surface maps.

## Vary repeated pieces

Set an optional signed 32-bit integer `seed` on a house in [houses.json](houses.json). It defaults to zero. A different seed changes the [Varied Array](../../docs/geometry-nodes.md#varied-array) placements, finish choices and texture samples without moving the walls or their collision proxies.

The pitched roof alternates two grids of overlapping slates with different joint spacing. A separate chamfered course marks the eaves. Shale and Blue Shale are finishes for individual pieces. Slate retains its painted joints for larger surfaces. The terrace uses one row of laths and another of complete jars. Both jar sizes have their base at the local origin so the rims stay attached as the height changes.

For another assembly, use `varied(part, count, pitch, options, alternate?)` in [stock.ts](stock.ts). For example, `varied(board, 8, [0.2, 0, 0], { seed: 42, stretch: [0, 0, 0.06], grain: 1 })` varies the height and grain of eight upright boards. Build the board with its bottom at Z = 0. Use `row` for exactly spaced joinery.
