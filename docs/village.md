# Village · modular Blender architecture

![Cottage, guildhall and stair opening in Blender](../review/village/assemblies.jpg)

Open the generated **Village.blend** in Blender 5.3. Select a wall and change **Modifiers → Facade → Bay**. Try **Stone Portal** and **Lime Arch** on the same socket. Each choice swaps the opening, surround and infill together. The doorways are open. Use Material Preview or F12 to see the packed textures.

- Choose **Cottage**, **Guildhall** or **Parts** in the scene selector. Leave camera view with Numpad 0 and frame all with Home in Parts. The Outliner separates each deck and envelope. Hide Roof to inspect the stairwell. Exclude Review when copying architecture.
- For a new building, point Preferences → File Paths → Asset Libraries at the output directory. In the Asset Browser choose that library, use **Append (Reuse Data)** and drag **Adjustable bay** into your scene. Duplicate with Shift D. Use a 2 m grid, rotate in 90° steps and place the origin at the exterior midpoint at floor height. Local −Y faces out. Use one corner post at each turn. Floor origins sit at tile centres. Storeys rise 3 m.
- Edit a display mesh in Parts in **Edit Mode** to propagate changes to all users of that part in the file. Object transforms in Parts only reposition the display copy. For an independent variant duplicate the bay, apply its modifier and edit the result. Save custom work outside the generated directory. Regeneration replaces Village.blend.
- The [editable Geometry Nodes source](../assets/authored/village-bay.blend) contains the node group without third-party geometry. The builder binds each named Object Info node to one compound module. To add an option, extend the menu and its Object Info link, update the rig SHA-256, add a matching recipe and plan character, and exercise the new opening in the saved-file check.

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

On machines without the shared GPU lease, omit the heavy wrapper. The first check exercises the default saved scenes, textures, thumbnails, all fourteen menu choices, opening rays and stair elevations. The Bun suite needs only the rig and checks wiring and invalid layouts. Omit --render to skip street and open-roof captures.

## Author another plan

Copy [village.json](../adapters/blender/village.json) and pass --spec followed by the copy's path after the output directory. Each scene lists its storeys from the ground up. Read each side left to right from outside. Each character spans one bay.

| Code | Module |
| --- | --- |
| . | Solid wall |
| C / X | Casement / closed shutters |
| A / S | Arched window / open shutters |
| D / P | Flat / arched entrance |

Choose Lime or Stone per storey. Keep open shutters clear of neighbouring trim. Both ends must have the same span and both flanks the same length. Supported roofs span 4 m at lengths 4, 6 or 8 m, 6 m at lengths 6–14 m and 8 m at lengths 8–14 m in 2 m steps. Two storeys require at least 6 × 8 m. The stair runs along the left wall from 2 to 6 m behind the front. Keep its landing free. Only the ground floor accepts exterior entrances.

This is an authoring library for rectangular shells. Fine trim intersections require visual inspection. It does not publish runtime LODs, collision, interactive doors or furnishings. The captures show Blender, with no Worldgen placement or gameplay approval.
