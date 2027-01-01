# Village · modular Blender architecture

![Cottage, guildhall and stair opening in Blender](../review/village/assemblies.jpg)

Open the generated **Village.blend** in Blender 5.3. Select a wall and change **Modifiers → Facade → Bay**. Try **Stone Portal** and **Lime Arch** on the same socket. Each choice swaps the opening, surround and infill together. The doorways are open. Use Material Preview or F12 to see the packed textures.

- Choose **Cloister**, **Gatehouse**, **Wayside**, **Cottage**, **Guildhall** or **Parts** in the scene selector. Leave camera view with Numpad 0 and frame all with Home in Parts. The Outliner separates each deck and envelope. Hide Roof to inspect the stairwell. Exclude Review when copying architecture.
- For a new building, point Preferences → File Paths → Asset Libraries at the output directory. In the Asset Browser choose that library, use **Append (Reuse Data)** and drag **Adjustable bay** into your scene. Duplicate with Shift D. Use a 2 m grid, rotate in 90° steps and place the origin at the exterior midpoint at floor height. Local −Y faces out. Use one corner post at each turn. Floor origins sit at tile centres. Storeys rise 3 m.
- Edit a display mesh in Parts in **Edit Mode** to propagate changes to all users of that part in the file. Object transforms in Parts only reposition the display copy. For an independent variant duplicate the bay, apply its modifier and edit the result. Save custom work outside the generated directory. Regeneration replaces Village.blend.
- The [editable Geometry Nodes source](../assets/authored/village-bay.blend) contains the node group without third-party geometry. The builder binds each named Object Info node to one compound module. To add an option, extend the menu and its Object Info link, update the rig SHA-256, add a matching recipe and plan character, and exercise the new opening in the saved-file check.

## Resize a house in the viewport

![Dragging the courtyard wall in Blender](../review/village/resize.jpg)

Generate a fresh file with the commands below. Earlier files lack the wall layout and alternate roof sizes. The builder writes **Village.blend**, **village_resize.zip** and **open_village.py** into the same folder.

- For one session, run `blender Village.blend --python open_village.py` from that folder. This leaves preferences alone.
- For regular use, choose Preferences → Add-ons → menu → Install from Disk, select **village_resize.zip** and enable **Village Resize**. Open the generated file. No archive or checkout is needed to edit it.
- In Object Mode keep viewport gizmos on. Drag a blue handle perpendicular to a wall, or an orange one at the end of a wing. The wall follows the pointer continuously. The header shows live travel and the dimensions you will keep. Release to snap to the nearest valid 2 m bay, press Esc or right-click to cancel, or use Ctrl Z after release. **N → Village** lists dimensions and toggles the handles. The generated review camera reframes on release. Turn off **Fit review camera** before composing your own shot. Use Numpad 7 for a top view.
- Try **Cottage** first. Pull the right wall out one step to make a 6 × 6 m shell. To widen it again, first deepen it to 8 m. Resize **Wayside** to move an attached wing with its wall. The **Gatehouse** spire has a fixed footprint, so its two wing ends are the available handles.

The opposite edge stays fixed. Village Resize 1.2 uses a temporary Blender lattice for the distance between bay sizes. Outline roofs recalculate their ridges from the moving eaves. If an intermediate intersection cannot be solved, the roof follows the lattice. Window count and other module choices can change at the midpoint. The preview may stretch trim during a drag. Release removes the deformation and keeps only whole modules. For an existing workspace update its add-on and restart Blender. Keep the optional solver bundled for outline scenes.

The tool inserts or removes bays, refits floors, roof and gables, and shifts attachment indices when a row grows at the start. Only supported roof sizes are selectable. It keeps required doorways and protects wing connections. A dormer that reaches a gable on shortening is removed. Expanding generates fresh bays. Use undo to recover an exact earlier arrangement.

Resize before individual mesh detailing. Each step replaces the generated pieces. Bay menu edits on surviving sockets carry over. Separate props stay in world space. Manual transforms and object-specific edits on generated parts are outside the plan. Keep them separate. The tool needs the generated collections and source assets in the same file. It does not infer a floor plan from loose modules. Save a working copy to retain the resized scene. Resizing does not write back to the input JSON.

## Rebuild

From the repository root, hydrate the rig with Git LFS. Use the managed Blender from setup. Reuse an existing Standard archive or acquire the [catalogued Quaternius source](https://quaternius.com/packs/medievalvillagemegakit.html) once. The builder checks the archive against the catalog and runs offline. No existing house scenes are inputs.

```bash
git lfs pull --include=assets/authored/village-bay.blend
archive=.artifacts/catalog-lfs-promotion/quaternius.medieval-village-megakit-standard/medieval_village_megakitstandard.zip
test -f "$archive" || curl --create-dirs -fL --retry 2 --max-time 600 -o "$archive" https://opengameart.org/sites/default/files/medieval_village_megakitstandard.zip
out=.artifacts/village
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --python-exit-code 1 -P adapters/blender/village.py -- "$archive" "$out" --render
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup "$out/Village.blend" --python-exit-code 1 -P test/blender/village/verify.py
heavy --gpu env BLENDER_TESTS=1 bun test ./test/blender/village
```

On machines without the shared GPU lease, omit the heavy wrapper. The first check exercises the default saved scenes, textures, thumbnails, the fourteen masonry and plaster choices, arcade clearances, wing connections, ridge directions, tile finishes and stair elevations. The Bun suite needs only the rig and checks wiring and invalid layouts. Omit --render to skip street and open-roof captures.

To exercise actual viewport input on Linux with Xvfb, run this from the same directory as the rebuild. The script drives Cloister through a wing preview, Escape, a wall drag, release and undo. It writes viewport screenshots under inspection and closes the isolated Blender process.

```bash
heavy --gpu timeout 60s xvfb-run -a -s '-screen 0 1280x900x24' env -u WAYLAND_DISPLAY LIBGL_ALWAYS_SOFTWARE=1 "$ASSET_TOOLING_BLENDER" --factory-startup --enable-event-simulate -p 0 0 1280 900 "$out/Village.blend" --python-exit-code 1 -P "$out/open_village.py" -P test/blender/village/drag.py -- "$out/inspection"
```

## Author another plan

Copy [village.json](../adapters/blender/village.json) and pass --spec followed by the copy's path after the output directory. Each scene lists its storeys from the ground up. Read each side left to right from outside. Each character spans one bay.

| Code | Module |
| --- | --- |
| . | Solid wall |
| C / X | Casement / closed shutters |
| A / S | Arched window / open shutters |
| D / P | Flat / arched entrance |
| O | Open timber arcade, ground level only |

Choose Lime or Stone per storey. Keep open shutters clear of neighbouring trim. Both ends must have the same span and both flanks the same length. Supported roofs span 4 m at lengths 4, 6 or 8 m, 6 m at lengths 6–14 m and 8 m at lengths 8–14 m in 2 m steps. Two walkable storeys require at least 6 × 8 m. The stair runs along the left wall from 2 to 6 m behind the front. Keep its landing free. Only the ground floor accepts exterior entrances.

## Build a connected plan

![Wayside, Gatehouse and Cloister with ground plans](../review/village/wings.jpg)

Start with **Wayside** in the plan file. The simple array form still describes a rectangular building. To attach features, put the array under `levels` and add the following fields alongside it.

- **wings** takes a list. Each wing has a host `side`, zero-based `start`, `finish` and three exterior rows. Use two characters for `front`, then two to four for each flank. The wing's front faces away from the host. Read its rows as if standing outside that wing. A 4 m wide wing extends 4, 6 or 8 m. The outer wall belongs to the host at the joint. Give it one D or P beside a solid bay and two solid upper bays above them. Keep a separate exterior entrance. Leave a spare bay between wings, avoid the stair run and keep adjacent wings clear of shared corners.
- **roof** defaults to `gable`. Use `spire` for a 4 × 4 m tower. The two wall tiers of **Gatehouse** enclose one double-height space. Its unequal wings share the same doorway rule. Each wing has a shallow gable trimmed at the host. There is no automatic valley cut for equal-height roof intersections.
- **dormers** maps left and right flanks to zero-based bay indices. Leave one empty bay at each end and between dormers. These are exterior details. They do not cut through the roof to light the interior.
- **tiles** selects Clay, Blue or Verdigris for the whole assembly. The latter two tint the tile texture through a material override, preserving the original tile asset and surface relief. Use Material Preview to see the finish.

For **Cloister**, the inner sides of the wings use O bays to open onto the court. Hide Roof and the two second-level collections to inspect all ground connections. The open renders do that automatically for compound plans. The saved Blender file retains the intact buildings.

Imported glTF objects can use quaternion rotation. The builder sets XYZ mode before applying quarter turns. After editing placement, check the actual ridge vertices and rear gable orientation with the saved-file test above.

This is a Blender authoring library. Fine trim intersections require visual inspection. It does not publish runtime LODs, collision, interactive doors or furnishings. The captures show Blender, with no Worldgen placement or gameplay approval.

## Draw a footprint and generate the roof

![Orchard, Exchange and Crossing with roofs on and off](../review/village/footprints.jpg)

Use the archive and Blender executable above. Give the outline workspace its own directory. Download the [straight skeleton solver](https://pypi.org/project/py_straight_skeleton/0.1.0/) once. The builder checks its SHA-256 and packages the wheel, including its BSD license, with the add-on. The add-on runs offline without modifying Blender's Python installation.

```bash
out=.artifacts/village-outlines
wheel=.artifacts/village/skeleton.whl
test -f "$wheel" || curl --create-dirs -fL --retry 2 -o "$wheel" https://files.pythonhosted.org/packages/db/02/eabf98188445e1864e1589b1c8fdc658de688fff92b7ddb77550ef4aa281/py_straight_skeleton-0.1.0-py3-none-any.whl
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --python-exit-code 1 -P adapters/blender/village.py -- "$archive" "$out" --spec adapters/blender/village-outlines.json --skeleton "$wheel" --render
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup "$out/Village.blend" --python-exit-code 1 -P test/blender/village/verify.py
```

Open this workspace with its adjacent launcher. Disable older installed Village Resize versions first. Try the blue handle inside **Orchard**. One return shortens while the other grows. The roof valleys move with the recess. The viewport test above also runs against this output. **Exchange** has a courtyard open to the street and a stair. **Crossing** has an asymmetric T plan.

1. In a building scene draw one horizontal mesh face with right angle turns. Snap its world X and Y coordinates to multiples of 2 m. Dissolve intermediate straight vertices. Apply modifiers first.
2. Select the sketch in Object Mode. In **N → Village → Build from footprint**, choose the wall finish, tiles and roof pitch. The new scene uses the sketch's XY coordinates at ground level. The sketch stays in its original scene.
3. Edit the new single-storey house with the handles and bay selectors. For two storeys use the [plan examples](../adapters/blender/village-outlines.json). Hide the roof collection to inspect the deck.

In JSON each point is in 2 m bays. Walk counterclockwise, without repeating the first point. Row "0" starts at the first corner and runs to the next one. Use the same opening codes as above. The stair coordinate is the lower landing. Reserve four cells running along +Y. The middle two become the opening upstairs.

The footprint must be a single simple loop, with 4–64 corners within ±64 bays of the origin, at most 128 perimeter bays and 256 floor tiles per storey. Keep at least a bay between opposing walls. The equal-pitch roof uses 20–60 degrees with a 40 cm overhang. Its ridges follow the inward wavefront of the eaves. A failed solve or invalid next step stops the drag. Enclosed holes, diagonal walls and mixed roof heights are outside this mode. The roof shell and raised caps are separate closed components of one editable mesh.

## Compare modular and top-down construction

![Matching L-shaped plans above a lodge and courtyard](../review/village/modes.jpg)

Build the [two-mode workspace](../adapters/blender/village-modes.json) with the same archive, wheel and Blender variables as above.

```bash
out=.artifacts/village-modes
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --python-exit-code 1 -P adapters/blender/village.py -- "$archive" "$out" --spec adapters/blender/village-modes.json --skeleton "$wheel" --render
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup "$out/Village.blend" --python-exit-code 1 -P test/blender/village/verify.py
```

Open the file with its adjacent launcher. Disable older installed Village add-ons. The scene selector contains two versions of the same 12 × 10 m footprint.

- **Orchard** uses the modular kit. Change wall bays individually. Release snaps to 2 m.
- **OrchardFree** builds a continuous shell, slab, joinery and hipped roof from the perimeter. The kit supplies materials only for this house. Drag the right wall and release anywhere valid. For an exact move, open **N → Village → Move a wall by distance**, choose **2 · +X** and enter **0.75 m**. The resulting width is 12.75 m. Enter a negative offset to move inward. Try an inside wall in **Court**, or start from **Lodge** for a rectangular stone house.

To build both from your own sketch, select a single horizontal, right-angled mesh face and choose **Build from footprint**. Choose **Top-down** for free dimensions, eave height and window spacing. The longest edge receives the entrance. Return to the original sketch and choose **Modular** to compare if the corners are on the 2 m grid. Each build creates its own scene.

In a top-down plan, `footprint` is a counterclockwise list of XY pairs in **metres**, unlike modular `outline` coordinates in bays. `entry` is a zero-based edge index. `height` ranges from 2.7 to 4.5 m and `spacing` from 1.8 to 5 m. The [envelope generator](../adapters/blender/village_envelope.py) centres the entrance and redistributes fixed-width windows as the available frontage changes. Edit `openings` to change this placement policy. The wall returns, reveals, glazing and frames all follow those openings. A window can appear or disappear when the count changes.

The default is one open storey with one entrance. Rectangles can also use the room planner below. Keep at least 2.2 m for its edge and 1.25 m for other edges and gaps. Stay within ±128 m, 64 corners, 256 m of perimeter and 1024 m². Invalid mouse positions retain the last valid shape. Complete resizing before hand-editing generated mesh data. A resize regenerates the house meshes. Extra props are independent. The viewport test above exercises a fractional release, cancellation and Undo with this workspace too.

## Plan rooms, floors and stairs

![Weavers and Watch with floor cutaways](../review/village/storeys.jpg)

Use the archive, wheel and Blender variables from the outline workflow.

```bash
out=.artifacts/village-storeys
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup --python-exit-code 1 -P adapters/blender/village.py -- "$archive" "$out" --spec adapters/blender/village-storeys.json --skeleton "$wheel" --render
heavy --gpu "$ASSET_TOOLING_BLENDER" -b --factory-startup "$out/Village.blend" --python-exit-code 1 -P test/blender/village/verify.py
```

Open with the adjacent launcher. In **N → Village**, choose **1** to expose the ground floor. Move wall 2 in **Weavers** by 0.75 m. Choose **2** to inspect the opening and **Roof** to restore the complete house. These buttons hide higher collections in the viewport. The build's render option writes separate exterior and floor views.

For a new plan select a rectangular face, choose **Build from footprint → Top-down**, then set storeys, rooms per floor, floor height and stair side. The sketch starts with the longest edge as the entrance and tries the adjacent edge if depth is insufficient. Use the [JSON examples](../adapters/blender/village-storeys.json) for an explicit entrance. Stand outside looking in to interpret left and right.

- Set `storeys` and `rooms` from 1 to 4. Each floor has the same number of equal-depth rooms connected by centred doorways. Each room needs 2.8 m of depth. The exterior entrance stays on the ground floor. Windows follow room spans and the stair wall stays solid.
- Stacked flights are 1.5 m wide, with 28 cm treads, a maximum 19 cm rise and 1.55 m of clear landing at each end. At 3 m floor height allow at least 8.02 m deep by 6.14 m wide. Increasing the height can require a longer flight. Invalid resizes preserve the last valid layout.
- Extend [floorplan.py](../adapters/blender/floorplan.py) for circulation rules and [village_interior.py](../adapters/blender/village_interior.py) for stair and partition geometry. The [Shooter's halls](https://github.com/moenarch-games/shooter/blob/main/kits/arena.md) uses the same landing solver with ramps. The house checks probe actual mesh clearance and tread elevations. They do not simulate a game character.

These plans provide connected unfurnished rooms. Arbitrary orthogonal outlines still support one open storey. The modular kit workflow remains available.
