# Kits in games

A kit lives with the game that uses it, or in a `moenarch-games/kit-*` repository when several games share it (Decision 9.1.3). This repository is the tool that builds it. [railhead's `kits/`](https://github.com/moenarch-games/railhead/tree/main/kits) is the example to copy.

| In the game | What it is |
| --- | --- |
| `kits/<name>.ts` | the build script |
| `kits/recipes/*.py` | the Blender recipes |
| `kits/README.md`, `kits/<name>.md` | what the models are, how they are placed and how to edit them |
| `kits/tsconfig.json` | where asset-tooling is |
| `assets/kits/<name>/` | the finished models and `lineage.json`, what they were made from; committed; every resource is named by its contents, so a changed piece adds only itself |

A checkout of asset-tooling lies beside the game, with `bun install` done. The build needs Blender (`mise run setup:blender` here) and KTX-Software's `ktx`:

```sh
ASSET_TOOLING_BLENDER=<blender> bun kits/<name>.ts                  # builds in target/kits, writes assets/kits/<name>
ASSET_TOOLING_BLENDER=<blender> bun kits/<name>.ts --textures half  # a quick look, stays in target/kits
```

`kits/tsconfig.json` lets the script import this repository's modules by name:

```json
{
  "extends": "../../asset-tooling/tsconfig.json",
  "compilerOptions": { "typeRoots": ["../../asset-tooling/node_modules/@types"], "paths": { "asset-tooling/scripts/*": ["../../asset-tooling/scripts/*"], "asset-tooling/*": ["../../asset-tooling/src/*"], "*": ["../../asset-tooling/node_modules/@types/*"] } },
  "include": ["*.ts"]
}
```

The script is an ordinary kit builder ([kit standard](kit-standard.md)) with these differences:

- It imports from `asset-tooling/…`, and glTF-Transform from `asset-tooling/gltf.ts`. Its own lookup would load a second copy, whose documents the functions here do not know.
- It reads recipes with `readKitRecipe(folder, name)` ([`src/game-kit.ts`](../src/game-kit.ts)). A recipe that is not in the game's folder is taken from `adapters/blender/`, so shared ones such as `kit_common.py` are not copied.
- What it takes from another kit of the same game comes from `finishedKit(repository, name)`, from a shared kit still from `releasedKit`. The catalogue and the canonical sources are under `TOOLING`.
- A flipbook or sound recipe names its own file: `recipeSource` with `recipeRoot`, the game's root.
- A recipe that it borrows from another game's kit is copied along, so that the two games can change theirs without each other.
- It ends in `runGameKit({ repository, name, budget, build })`, which holds the kit against its budget and writes the finished models. A game that loads single files, such as one compressed `.glb`, names them in `files` and gets those instead of the bundle; `files: (built) => downloadFiles(built.downloads)` takes what `packDownloads` wrote for a page, with its index.
- What it needs from `scripts/` here comes from `asset-tooling/scripts/…`.

CI does not build kits: the finished models are committed and the game's own tests load them. Do not commit pictures of the models or the `target/kits` folder.

## Kits that several games share

A shared kit has the same files in a `moenarch-games/kit-*` repository, but its finished models are not committed: they are releases of that repository, and the games download them.

1. The script names the files of the release in `files` of `runGameKit`: the archive, its `.sha256`, `export.ref.json` and the descriptor. They land in `assets/kits/<name>`, which Git ignores there.
2. Merge the recipe, then run `../asset-tooling/scripts/publish-kit.sh <name>` on `main` there. It makes `<name>-v<N>`, which never changes, and puts the same files into `<name>`, the newest build under one address.
3. A game pins `<name>-v<N>`, and [Renovate moves the pin](../README.md#following-a-release-with-renovate). A game that reads `<name>` without a pin gets the new build at once: look at the change there first.

## Moving a kit out of this repository

1. Copy its script, recipes, docs and test to the game, and commit the models that the game uses now, unchanged. Build once to see that the script works there.
2. Switch the game from the download to `assets/kits/<name>` and merge that.
3. Then remove the kit here: script, recipes, docs, test, review pictures, `releases/<name>.json` and its `consumers.json` entries. A recipe that another kit here still takes tools from stays until that kit moves as well.
4. A shared kit goes the same way. Its first release there is a copy of the one here, with the same number, so that a game changes only the address.
5. Leave the published release alone. Old versions of the game download it, and deleting a release is the owner's decision.

## Moved

| Game | Kits |
| --- | --- |
| [railhead](https://github.com/moenarch-games/railhead/tree/main/kits) | `railway`, `railway-country`, `railway-people` |
| [siege](https://github.com/moenarch-games/siege/tree/main/kits) | `siege-field`, `siege-garrison`, `siege-tower` |
| [raid-defense](https://github.com/moenarch-games/raid-defense/tree/main/kits) | `raid-settlement`, `raid-forest`, `raid-effects` |
| [dustline](https://github.com/moenarch-games/dustline/tree/main/kits) | `wasteland-kit`, `wasteland-field` |
| [medieval](https://github.com/moritzbrantner/medieval/tree/main/kits) | `battle-army` |
| [crusader](https://github.com/moritzbrantner/crusader/tree/main/kits) | `levant-mounts` |
| [arpg](https://github.com/moenarch-games/arpg/tree/main/kits) | `crypt-undead`, `crypt-halls` |
| [zoo](https://github.com/moenarch-games/zoo/tree/main/kits) | `zoo-animals`, `zoo-buildings`, `zoo-effects`, `zoo-sounds`, `zoo-ambience`, `zoo-hud` |
| [arcania](https://github.com/moritzbrantner/arcania/tree/main/kits) | `arcania-board` |
| [greenwave](https://github.com/moenarch-games/greenwave/tree/main/kits) | `road-vehicles`, `street-kit` |
| [mmorpg](https://github.com/moenarch-games/mmorpg/tree/develop/kits) | `ability-icons`, `climbing-kit`, `discoveries`, `fortress-kit`, `gatherables`, `limestone-caves`, `monuments`, `settlement-props`, `shrine-kit`, `spell-effects`, `strike-effects`, `wolf-den` and the `greyhaven-*` kits: ambient animals, farm animals, wildlife, monsters, inn, marshal's house, masonry, marsh plants, workings |
| moba (not on GitHub) | `tidefall-kit` |

The shared kits are in [kit-characters](https://github.com/moenarch-games/kit-characters), [kit-effects](https://github.com/moenarch-games/kit-effects), [kit-nature](https://github.com/moenarch-games/kit-nature) and [kit-places](https://github.com/moenarch-games/kit-places); [`src/released-kit.ts`](../src/released-kit.ts) lists them.

Still here, although their kits have moved, since something else uses them:

- **Whole build scripts with their recipes and tests**, which the kit repository calls: `greyhaven-trees` and `greyhaven-pines` (the tree editor), `limestone-rocks` and `woodland-bushes` (the rock and impostor steps are tested on them), `outpost-kit` (other kits are made from it), and all of `kit-characters` but the animals and the toy people: the figures, their clothes, equipment, hair and movements are built from the same parts. `settlement-props`, which mmorpg calls, is here because other kits use its pieces.
- **Recipes and modules** that kits elsewhere read: `src/tidefall-clips.ts` (moba, arpg, arcania), `raid_settlement_shapes.py` (`toy-farm`), `crypt_halls.py` and `crypt_undead.py` (mmorpg), `skinned_bake.py`, `quadruped.py`, `cliff_outcrop.py` and `kit_common.py` (mmorpg), `greyhaven_marsh.py` (`kit-nature` and mmorpg), `animal_bodies.py` and `animal_skins.py` (crusader), `zoo_animals.py` and the other `animal_*.py` (`animal-animations`, `toy-farm`), the clip modules (`foot-contacts.ts`, `humanoid-retarget.ts`, `skeletal-clip.ts` and others, for `toy-people` and games), and what several kits of a `kit-*` repository share with kits here.
