# Kits, from recipe to game

A kit lives with the game that uses it, or in a `moenarch-games/kit-*` repository when several games share it (Decision 9.1.3). This repository is the tool that builds it. There is one way for each step between a recipe and a game, and this guide holds all of them (#1570). [The kit standard](kit-standard.md) says what a kit must be.

| Step | The one way | More |
| --- | --- | --- |
| Home | The game, when one game uses the kit. A `moenarch-games/kit-*` repository, when several do | [below](#where-a-kit-lives) |
| Layout | `kits/<name>.ts`, `kits/recipes/*.py`, `kits/<name>.md`, `kits/test/<name>.test.ts` | [below](#the-files) |
| Build | `bun kits/<name>.ts`, which ends in `runGameKit` | [below](#building) |
| Hand over | A game's own kit is committed in `assets/kits/<name>`. A shared kit is a release `<name>-v<N>` of its repository | [below](#kits-that-several-games-share) |
| Pin and fetch | `assets/kits/<release>.pin.json`, moved by Renovate, and `scripts/fetch-kits.sh` | [below](#a-game-that-uses-a-shared-kit) |
| Read | `render-engine-kits` in Rust, the `kits` module of three-lighting in a page | [below](#reading-a-kit-in-a-game) |
| Look | The kit's review sheet for the author, the game's own camera, the Production Studio for the owner | [below](#looking-at-a-kit) |
| Edit | An editor writes a file that the kit's build reads | [below](#editing-a-kit) |

## Where a kit lives

| The kit is for | It lives in | Example to copy |
| --- | --- | --- |
| one game | that game's `kits/` | [railhead](https://github.com/moenarch-games/railhead/tree/main/kits) |
| people and animals that several games share, with their clothes, equipment and movements | [kit-characters](https://github.com/moenarch-games/kit-characters) | `toy-people` |
| trees, plants, rocks, terrain and ground materials that several games share | [kit-nature](https://github.com/moenarch-games/kit-nature) | `river-stones` |
| buildings, castles and props that several games share | [kit-places](https://github.com/moenarch-games/kit-places) | `siege-castle` |
| effects, sounds and icons that several games share | [kit-effects](https://github.com/moenarch-games/kit-effects) | `nature-sounds` |
| houses one can walk into | [kit-houses](https://github.com/moenarch-games/kit-houses), which is built from ProcGen Studio's house families and has no release yet | |

A kit that a second game starts to use moves to the kit repository of its kind. A game does not download another game's kit.

## The files

| In the repository | What it is |
| --- | --- |
| `kits/<name>.ts` | the build script |
| `kits/recipes/*.py` | the Blender recipes; `<name>_review.py` renders the review sheet |
| `kits/sources/` | what a recipe starts from and a person edits: a `.blend`, a clip file |
| `kits/README.md`, `kits/<name>.md` | what the models are, how they are placed and how to edit them |
| `kits/test/<name>.test.ts` | what the finished kit must hold |
| `kits/tsconfig.json` | where asset-tooling is |
| `assets/kits/<name>/` | the finished models and `lineage.json`, what they were made from. Committed in a game; every resource is named by its contents, so a changed piece adds only itself. Ignored by Git in a kit repository, whose finished models are releases |
| `assets/kits/<release>.pin.json` | in a game: the build of a shared kit that it uses |

## Building

A checkout of asset-tooling lies beside the repository, with `bun install` done. The build needs Blender (`mise run setup:blender` here) and KTX-Software's `ktx`:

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
- It reads recipes with `readKitRecipe(folder, name)` ([`src/game-kit.ts`](../src/game-kit.ts)). A recipe that is not in the repository's folder is taken from `adapters/blender/`, so shared ones such as `kit_common.py` are not copied.
- What it takes from another kit of the same repository comes from `finishedKit(repository, name)`, from a shared kit from `releasedKit`. The catalogue and the canonical sources are under `TOOLING`.
- A flipbook or sound recipe names its own file: `recipeSource` with `recipeRoot`, the repository's root.
- A recipe that it borrows from another game's kit is copied along, so that the two games can change theirs without each other.
- It ends in `runGameKit({ repository, name, budget, build })`, which holds the kit against its `budget` (`materials`, `textureMemoryMB`, `downloadMB`, set just above what the kit costs) and writes the finished models. A game that loads single files, such as one compressed `.glb`, names them in `files` and gets those instead of the bundle; `files: (built) => downloadFiles(built.downloads)` takes what `packDownloads` wrote for a page, with its index.
- What it needs from `scripts/` here comes from `asset-tooling/scripts/…`.

CI does not build kits: a game's finished models are committed and its own tests load them. Do not commit pictures of the models or the `target/kits` folder.

## Kits that several games share

A shared kit has the same files in a `moenarch-games/kit-*` repository, but its finished models are not committed: they are releases of that repository, and the games download them.

1. The script names the files of the release in `files` of `runGameKit`: the archive (`<name>.kit.tar` for a new kit), its `.sha256`, `export.ref.json` and the descriptor. They land in `assets/kits/<name>`, which Git ignores there.
2. Merge the recipe, then run `../asset-tooling/scripts/publish-kit.sh <name>` on `main` there. It makes `<name>-v<N>`, which never changes, and puts the same files into `<name>`, the newest build under one address. What is new or changed in it goes to the [Production Studio](production-studio-submission.md), if the kit has a profile in `review/production-studio/releases.json` here. This is the only way a shared kit is published; the workflow here publishes only what is [still here](#not-moved-yet).
3. A new kit is added to its repository's list in [`src/released-kit.ts`](../src/released-kit.ts), so that other kits' builds find it.
4. `<name>` is for a person who wants the newest build, and for a kit's build that takes another kit in (`releasedKit`; the script writes the checksum of the build it took into `lineage.json`). A game pins `<name>-v<N>`.

## A game that uses a shared kit

One file per kit says which build the game uses, `assets/kits/<release>.pin.json`, with these keys in this order:

```json
{
  "release": "siege-castle",
  "tarUrl": "https://github.com/moenarch-games/kit-places/releases/download/siege-castle-v1/siege-castle.kit.tar",
  "tarSha256": "<sha256 of the tar>"
}
```

A game that loads single files pins the build's list of them instead, and may name the ones it wants. Without `files` it gets all but the archives (`*.tar` and `*.tar.sha256`), which `tarUrl` is for:

```json
{
  "release": "toy-people",
  "filesUrl": "https://github.com/moenarch-games/kit-characters/releases/download/toy-people-v3/SHA256SUMS",
  "filesSha256": "<sha256 of SHA256SUMS>",
  "files": ["toy-people.person.farm-man.default.glb"]
}
```

- **Fetching.** `scripts/fetch-kits.sh` is [`consumers/fetch-kits.sh`](../consumers/fetch-kits.sh) of this repository, copied as it is; a change to it is made here and copied again. It checks every download against its pin and puts a kit into `target/kits/<release>`: a tar unpacked, with the tar beside it as `kit.tar` for a page, which reads a kit in one request. `"into"` in a pin names another folder, from the repository's root, for a page that serves the files from its own. A kit that is there and whole is left alone, so a build can run the script every time; CI runs it as one step.
- **Following.** The game's `renovate.json` extends `github>moritzbrantner/asset-tooling//renovate/asset-releases`. Renovate finds the newer `<release>-v<N>`, reads its checksum from the `.tar.sha256` or `SHA256SUMS.sha256` there, moves the pin and merges when the game's CI is green. It finds a pin only with the keys in the order above. So a game gets a new build soon after it is published, and never one that breaks it.
- **No moving release.** A game does not read `<name>` itself, with or without a checksum: its builds would change, or stop, when the kit is published.
- A game keeps no copy of a kit's descriptor or of its `export.ref.json`. Whatever it reads comes out of the fetched kit.

## Reading a kit in a game

A bundle is `manifest.json` (every entry in its variants, each a glTF scene with its buffers and KTX2 textures under `resources/`) and the kit's descriptor, an attachment of one entry ([asset bundles](asset-bundles.md)).

- **Rust:** [`render-engine-kits`](https://github.com/moritzbrantner/render-engine/tree/main/kits), the `kits` crate of render-engine, reads the manifest, the descriptor, scenes, skins and clips, textures and levels of detail into render-engine's types. It reads from any source of files by their path in the kit (`Files`), so a game reads its own kit and a fetched one the same way: `Dir` over `assets/kits/<name>` or `target/kits/<release>`, and in a page what it fetched.
- **A page with three.js:** the `kits` module of render-engine's `three-lighting` package reads the same descriptors the same way; both are checked against the same fixtures. [Release downloads](release-downloads.md) has the loaders for single files.
- A game writes only what its own descriptor adds, such as the sockets of a robot's parts. A convention that a second game needs goes into the shared reader.

## Looking at a kit

Three looks, each with one place (Decisions 7.1.4, 7.1.6 and 7.1.9):

| Who | Where | How |
| --- | --- | --- |
| The author, while building | a review sheet | `kits/recipes/<name>_review.py`, on quick single renders. A static piece built high to low shows [the triptych](kit-standard.md#high-to-low) (`ASSET_TOOLING_HIGH_TO_LOW_REVIEW=<folder>`), a creature [its wireframe](kit-standard.md#creatures-and-characters) (`scripts/review-creature.py`). `bun scripts/report-kit-costs.ts --bundle <folder>/bundle` gives what the kit costs |
| Everyone, before it merges | the game | the game's own camera, drawn offscreen by the game (its `--screenshot` or its example), beside what the game has now |
| The owner | the [Production Studio](production-studio-submission.md) | what a publish hands in. A verdict there is the approval; a kit that follows the written rules does not wait for it (#1290) |

The pictures go into the pull request, not into Git. A kit repository may keep one picture per kit, `kits/<name>.jpg`, for its guide. `review/` here is for what a test or a page still reads (Decision 7.1.11).

Today the Production Studio gets only the releases that this repository publishes; `publish-kit.sh` hands in nothing yet (#1570).

## Editing a kit

The recipe is the kit. Every editor writes a file that the kit's build reads, and that file is committed beside the recipe. Nobody changes a finished model.

| What is edited | With | The file the build reads |
| --- | --- | --- |
| shapes and their numbers | a text editor, or a live Blender through its MCP add-on (Decision 5.1.7): shape there, then write the result into the recipe | `kits/recipes/<name>.py`, with its tables at the top |
| geometry made by hand | Blender | a `.blend` in `kits/sources/` |
| a recipe's parameters, with a preview | [the recipe server](recipe-server.md) | the kit's recipe manifest |
| a Geometry Nodes graph | [ProcGen Studio](https://github.com/moritzbrantner/procgen-studio) | the saved graph, `<name>.workflow.json` ([geometry nodes](geometry-nodes.md)) |
| a material | Material Studio (`bun scripts/material-playground.ts`) | its preset |

1. The script names the files of the release in `files` of `runGameKit`: the archive, its `.sha256`, `export.ref.json` and the descriptor. They land in `assets/kits/<name>`, which Git ignores there.
2. Merge the recipe, then run `../asset-tooling/scripts/publish-kit.sh <name>` on `main` there. It makes `<name>-v<N>`, which never changes, and puts the same files into `<name>`, the newest build under one address.
3. A game pins `<name>-v<N>`, and [Renovate moves the pin](#a-game-that-uses-a-shared-kit). A game that reads `<name>` without a pin gets the new build at once: look at the change there first.

## Moving a kit out of this repository

1. Copy its script, recipes, docs and test to the game, and commit the models that the game uses now, unchanged. Build once to see that the script works there.
2. Switch the game from the download to `assets/kits/<name>` and merge that.
3. Then remove the kit here: script, recipes, docs, test, review pictures, `releases/<name>.json`, its `consumers.json` entries, and add it to the list [below](#moved). A recipe that another kit here still takes tools from stays until that kit moves as well.
4. A shared kit goes the same way. Its first release there is a copy of the one here, with the same number, so that a game changes only the address.
5. Leave the published release alone. Old versions of the game download it, and deleting a release is the owner's decision.

## Moved

Every kit that a game uses has moved (#1570). What this repository still builds and publishes, with `scripts/publish-release.ts`, is `maps-shortbread`, which is map data, and the [releases that no game uses](../README.md#releases-no-active-consumer-fetches).

| Game | Kits |
| --- | --- |
| [shooter](https://github.com/moenarch-games/shooter/tree/main/kits) | `robot`, `weapons`, `locomotion`, `arena`, `sounds` and the halls of its large maps |
| [shade](https://github.com/moenarch-games/shade/tree/main/kits) | `shade-workshop` |
| [race-master](https://github.com/moenarch-games/race-master/tree/main/kits) | `stunt-track-kit` |
| [my-farm](https://github.com/moenarch-games/my-farm/tree/main/kits) | `toy-farm`, `farm-art` |
| [household](https://github.com/moenarch-games/household/tree/main/kits) | `household-kit` |
| [railhead](https://github.com/moenarch-games/railhead/tree/main/kits) | `railway`, `railway-country`, `railway-people` |
| [siege](https://github.com/moenarch-games/siege/tree/main/kits) | `siege-field`, `siege-garrison`, `siege-tower` |
| [raid-defense](https://github.com/moenarch-games/raid-defense/tree/main/kits) | `raid-settlement`, `raid-nature`, `raid-effects` |
| [dustline](https://github.com/moenarch-games/dustline/tree/main/kits) | `wasteland-kit`, `wasteland-field` |
| [medieval](https://github.com/moritzbrantner/medieval/tree/main/kits) | `battle-army` |
| [crusader](https://github.com/moritzbrantner/crusader/tree/main/kits) | `levant-mounts` |
| [arpg](https://github.com/moenarch-games/arpg/tree/main/kits) | `crypt-undead`, `crypt-halls` |
| [zoo](https://github.com/moenarch-games/zoo/tree/main/kits) | `zoo-animals`, `zoo-buildings`, `zoo-effects`, `zoo-sounds`, `zoo-ambience`, `zoo-hud` |
| [arcania](https://github.com/moritzbrantner/arcania/tree/main/kits) | `arcania-board` |
| [greenwave](https://github.com/moenarch-games/greenwave/tree/main/kits) | `road-vehicles`, `street-kit` |
| [mmorpg](https://github.com/moenarch-games/mmorpg/tree/develop/kits) | `ability-icons`, `climbing-kit`, `discoveries`, `fortress-kit`, `gatherables`, `limestone-caves`, `monuments`, `settlement-props`, `shrine-kit`, `spell-effects`, `strike-effects`, `wolf-den` and the `greyhaven-*` kits: ambient animals, farm animals, wildlife, monsters, inn, marshal's house, masonry, marsh plants, workings |
| moba (not on GitHub) | `tidefall-kit` |

The shared kits are in [kit-characters](https://github.com/moenarch-games/kit-characters), [kit-effects](https://github.com/moenarch-games/kit-effects), [kit-nature](https://github.com/moenarch-games/kit-nature) and [kit-places](https://github.com/moenarch-games/kit-places); [`src/released-kit.ts`](../src/released-kit.ts) lists them. The regional houses are in [kit-houses](https://github.com/moenarch-games/kit-houses).

Still here, although their kits have moved, since something else uses them:

- **Whole build scripts with their recipes and tests**, which the kit repository calls: `greyhaven-trees` and `greyhaven-pines` (the tree editor), `limestone-rocks` and `woodland-bushes` (the rock and impostor steps are tested on them), `outpost-kit` (other kits are made from it), and all of `kit-characters` but the animals and the toy people: the figures, their clothes, equipment, hair and movements are built from the same parts, and the riding clips share `src/mounts.ts` with `mounts`. `settlement-props`, which mmorpg calls, is here because other kits use its pieces.
- **Recipes and modules** that kits elsewhere read: `src/tidefall-clips.ts` (moba, arpg, arcania), `crypt_halls.py` and `crypt_undead.py` (mmorpg), `farm_structures.py` and the Wheat, Corn and feedback examples (my-farm), `floorplan.py` and `village.py` (shooter), `kit_common.py` (most kits), `skinned_bake.py`, `quadruped.py` and `cliff_outcrop.py` (mmorpg), `greyhaven_marsh.py` (`kit-nature` and mmorpg), `animal_bodies.py` and `animal_skins.py` (crusader), `zoo_animals.py` and the other `animal_*.py` (`animal-animations`, `toy-farm`), the clip modules (`foot-contacts.ts`, `humanoid-retarget.ts`, `skeletal-clip.ts` and others, for `toy-people` and games), and what several kits of a `kit-*` repository share with kits here.
