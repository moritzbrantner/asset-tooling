# asset-tooling

Reproducible, traceable tooling for generating and processing game and application assets.

Visual authoring starts from the existing [style reference index](docs/style-references/README.md) and the consuming game's actual camera, with technical validity and owner visual approval kept separate.

The repository treats generated and processed assets as build artifacts. Generation intent, generator/model identity, declared dependency bytes, execution environment, outputs, processing observations, and replay evidence are recorded so reproducibility can be tested instead of assumed.

The [Greyhaven nature bundle](docs/greyhaven-nature-bundle.md) delivers game-resolution broadleaf, conifer, rock and bush families for the MMORPG.

The [Greyhaven terrain materials](docs/greyhaven-terrain.md) are seven tiling CC0 Poly Haven ground layers (grass, forest floor, path, gravel, rock, mud, sand) for the MMORPG's terrain.

The [Greyhaven ambient animals](docs/greyhaven-ambient-animals.md) are a cat, a dog and a small rodent from CC0 Quaternius sources, each with in-place `Idle` and `Walk` clips, sized for the MMORPG's game camera.
The [Greyhaven mounts](docs/mounts.md) add a tacked riding horse with its rider sockets (`saddle.seat`, `reins.*`, `stirrup.*`) and in-place riding gaits that record their speeds; the Ranger rides it with its `ride` clips.
The [Greyhaven farm animals](docs/greyhaven-farm-animals.md) follow them: a cow, horse, donkey, pig and sheep from CC0 Quaternius sources and an authored goat and chicken, with in-place `Idle`, `Walk` and, where available, `Eat`.
The [Greyhaven monsters](docs/greyhaven-monsters.md) are mmorpg's Mirefin Lurker, Hill Ogre (with its club) and summoned skeleton (with its sword): sculpted, painted and baked by one recipe onto one material each, on humanoid rigs with idle, gaits, attacks with contact times, hit reactions and death (the skeleton also rises from its bones), and four index-only levels of detail.

The [Greyhaven wildlife](docs/greyhaven-wildlife.md) adds a stag, doe, fox and wolf from CC0 Quaternius sources, the Easy Enemy rat and an authored rabbit, wild boar, crow, duck, heron and songbird, with in-place `Idle`, `Walk` and `Eat`, a looping `Fly` on the birds, and `Run`, two attacks with contact times, `Hit`, `Death` and `Alert` on the hostile wolf, boar and rat and on an authored brown bear, giant cave spider and marsh lurker.

The [Zoo animals and the `quadruped-rigid` profile](docs/quadruped-rigid.md) package Zoo's authored low-poly zebra and giraffe as authored, with rig, clip and bounds validation, in the existing animation viewer.

The [undead crypt kit](docs/crypt-kit.md) is a scripted Blender recipe for ARPG's first adventure: 2 m wall and doorway modules, a hinged door, floor tiles, pillars and props.

The [sunken shrine and cave kit](docs/shrine-kit.md) is a scripted Blender recipe for the MMORPG's Sunken Shrine in Stillwater Lake: 4 m limestone wall and arch modules with a carved fish-and-wave frieze, fluted pillars, a relic altar, joinable cave tunnel modules, a wider air-pocket room and props.

The [Greyhaven Outpost building kit](docs/outpost-kit.md) is a scripted Blender recipe for the MMORPG's Outpost house and smithy exteriors: 2 m timber-frame wall modules with windows and a doorway, a hinged plank door, corner posts, a gable, shingle or slate roof sections and a chimney, with compositions for the house, smithy and farmhouse footprints. Slope footings (socles to 4 m and door steps) and a level-of-detail chain per layout down to a baked block impostor (#992) let it stand on hillsides and far away.

The [Outpost house family](docs/outpost-house-recipe.md) composes whole houses from the kit's modules as components (#1004): a typed parameter manifest (footprint, roofline, elevations, chimney, roofing, wear, palette) with a `layout` seed group, steps that are typed asset operations and workflow-editor nodes, and selective rebuilds, so a roofing or paint edit keeps every module and the plan while a structural edit reuses every module it still uses. Three variants are review candidates; nothing is released.

The [woodland bushes](docs/woodland-bushes.md) are six dark woodland-edge shrubs for the MMORPG, in two shapes each, on one leaf atlas.

The [Greyhaven trees](docs/greyhaven-trees.md) are eight broadleaf trees of Greyhaven's woods, field edges and shores for the MMORPG: a wide oak and a young one, a tall smooth-barked beech and a young one, a slender white birch, a dark shore alder, a dead oak snag and a sapling, on one bark atlas and one leaf atlas, each with its normal map (bark relief, every leaf's tilt, fold and veins), with far LODs and trunk collision.

The [Greyhaven pines](docs/greyhaven-pines.md) are six upland conifers for the MMORPG's Bandit Highlands, Greyfang Ridge and Hollowpine Reach: a tall Scots pine with a bare orange upper trunk and a flat crown high up, a windswept crag pine, a dense dark spruce and a young one, a grey dead snag and a pine sapling, and for its cathedral forests four towering old-growth conifers (a 36 m Norway spruce, a 38 m silver fir, a 30 m Scots pine and a 24 m pole spruce) with clean boles and buttress roots, plus a needle-litter scatter, on one bark atlas and one needle atlas, each with its normal map, with far LODs and trunk collision.

The [Greyhaven meadow](docs/greyhaven-meadow.md) is eight walk-through scatter patches of temperate meadow for the MMORPG's Vale meadows, farmland verges and downs: short, tall, tussock and sun-bleached grass, and buttercups, ox-eye daisies and clover, red campion and clover, and a mix, as ragged, wandering patches of cards on one cut-out atlas, 116–228 triangles each, drawn only to 60 m and with no collision.

The [Greyhaven marsh plants](docs/greyhaven-marsh-plants.md) are seven walk-through wetland scatter patches for the MMORPG's Marsh-Lake Wetlands, Eastwater Fen and Stillwater Lake shore: a reed stand with brown plumes and a reed edge thinning towards open water, cattails, a sedge tussock, soft rush, floating water lilies (origin at the water line) and marsh marigold, as ragged patches of cards on one cut-out atlas, 52–296 triangles each, drawn only to 60 m and with no collision.

The [Greyhaven forest floor](docs/greyhaven-forest-floor.md) is seven walk-through scatter patches for the shade under the MMORPG's Vale woods, Wolfrun Woods and Hollowpine Reach, darker than the meadow: low ferns and big fern crowns, a browning bracken stand, bluebell and wood-anemone drifts, a small mushroom cluster and flat leaf litter (floating 1 cm above its origin), as ragged patches on one cut-out atlas, 26–246 triangles each, drawn only to 60 m and with no collision.

The [Greyhaven old growth](docs/greyhaven-old-growth.md) fills the gaps the forest floor and deadwood leave under the MMORPG's woods: three ancient hero trees (a 16 m oak spreading 23 m, a 25 m grey beech, a dense 12.5 m yew) with flared buttress roots and trunk collision, exposed roots for trunk bases, a boulder and open ground, a mossy boulder and stones, pebbles, mossy fallen branches and hart's-tongue and polypody ferns, painted in colour on one opaque and one cut-out atlas, with kit-lod-chain-v1 chains (impostors for the trees) and wind weights in `COLOR_1` for render-engine's foliage wind.

The [Greyhaven deadwood](docs/greyhaven-deadwood.md) is eight fallen-wood props for the floor of the MMORPG's Greyhaven woods and wetland edges: an oak, a pine and a hollow log, an oak and a pine stump, an upturned root plate and a branch pile and scatter, in `greyhaven-trees`' and `greyhaven-pines`' bark with ragged moss along their tops, on one opaque atlas, with far LODs, step-on collision meshes on the solid pieces and none on the branches.

The [red sandstone building kit](docs/sandstone-kit.md) gives the MMORPG a second architecture beside the plaster-and-timber Outpost: 2 m masonry wall modules with round-arched windows and doorways, a hinged plank door, quoined corners, stepped gables and slate roofs on 6 m and 8 m spans, with six example buildings whose doors stand in long sides or gable ends.

The [Battle Royale fortress kit](docs/fortress-kit.md) is a scripted Blender recipe that dresses every collider box, ramp and lift of the shared Battle Royale fortress (`battle_royale_core::arena`) with textured CC0 stone and timber pieces whose walks and blocking faces match the collision within 5 cm: curtain walls with buttresses, talus and timber hoardings, full-height merlons, a gatehouse with flanking towers and machicolations, corner and central towers with machicolated crowns and pavilion roofs, keep walls, the keep roof with bartizans, bridges, 34° ramps and lift pillars, weathered by vertex colour and moss and streak decals, each with an LOD chain and a composition keyed by body.

The [climbing kit](docs/climbing-kit.md) is a scripted Blender recipe for the MMORPG's climbable surfaces, sized to the Ranger's ladder, rope and climbing clips: timber ladders with rungs exactly 0.30 m apart (whole lengths, a stackable section and a top cap that hooks over a parapet), a knotted 50 mm rope on an iron ring and beam (whole lengths and stackable pieces), and CC0 ivy with cut-out leaf cards in tiling strips and whole covers, each with grip-line metadata, collision proxies and an LOD chain.

The [limestone caves](docs/limestone-caves.md) are modular cave pieces on the game's 4 m grid that join at one fixed arch: a mouth with a low rocky mound, tunnels, a bend, a junction, a ramp that descends 4 m, three sizes of room, caps for unused openings and stalagmite clusters.

The [limestone rocks](docs/limestone-rocks.md) are Greyhaven's level-bedded outcrops, a ledge, fallen blocks and walk-on scree, the first of the rock kits that will come one per geology. The [river stones](docs/river-stones.md) are the second: water-worn boulders, stepping stones, cobbles, bank stones and gravel for Greyhaven's brook.

The [Greyhaven waterside masonry kit](docs/greyhaven-masonry.md) builds the narrow brook of the owner's reference through the Outpost: battered dry-stone channel walls (straight, curved and cornered, 1 to 2 m high) with walkable coping, steps down to the water and a landing, coursed foundations under the Outpost house, smithy and farmhouse footprints, abutments for the footbridge, and riffle, cascade and bed stones, on one stone atlas with snap nodes, LODs and collision.

The [crag kit](docs/crag-kit.md) is a scripted Blender recipe that dresses Greyhaven's box-shaped crags and cliffs: overlapping 3 m rock-face slabs (smooth sheer and stratified climbable variants with ledges and cracks), edge corners, top caps and a documented layout rule, textured with the terrain's CC0 `rock_face_03` rock as shared KTX2 maps, each with the climbing kit's surface metadata, box collision proxies and an LOD chain, plus a tileable rock macro-variation texture for the crags and the terrain, and sculpted freestanding outcrops whose foot and crown blend into the terrain's grass.

The [Redbrand faction kit](docs/redbrand-kit.md) dresses mmorpg's Redbrand bandits as its own rolling release: two complete figures (Dark and Light skin) on the male Ranger rig, with the coat, trousers, faction-red mantle and the socketed belt and bracers. The garments are hand-authored in `assets/authored/redbrand-kit.blend`, every texture is KTX2, and the descriptor carries an outfit record shaped like the Ranger appearance file.

The [hair and beard kit](docs/hair-kit.md) ships hairstyles and beards as attachable skinned pieces on the Ranger head joints, as its own rolling release: 15 hairstyles (13 of them also fitted to the female head as the `female` variant), 14 facial hair styles that follow the face controls, and 11 tints (#517, #856). The hand-modelled pieces are authored in `assets/authored/hair-kit.blend`, the pack hairstyles stay recipe-built from the catalog, every texture is KTX2, and a descriptor names each piece's fits, socket, joints, chains, tint materials and what it hides.

The [textured hair kit](docs/textured-hair-kit.md) adds curly, coily and braided hairstyles (short coils, a rounded afro, cornrows, loose and tied-back box braids, loose curls and a curly bun) on the same `Head` joint and `head.hair` socket, each fitted to the male and the female head, with a scale for every young resident.

The [humanoid equipment kit](docs/humanoid-equipment.md) ships the weapons, throwables, archery pieces and headwear of the Ranger figures once, as the rolling `humanoid-equipment` release, with a tar and per-entry downloads. Each item's origin is its grip frame, and its `humanoid-item` attachment names its role. The #857 items add strike frames and a `humanoid-item-looks` attachment of material looks.

The [monuments](docs/monuments.md) are in the same weathered limestone as the gravestones: an obelisk, a broken column, an urn, a hooded statue, a memorial wall, a sealed mausoleum and a walk-in one whose roof is a separate piece, laid as dressed courses, fluted drums and moulded cornices on three atlas pages (#975).

The [gravestones](docs/gravestones.md) are weathered limestone headstones, a cross, a ledger, a chest tomb and a footstone on one atlas, matched to the limestone rocks for Greyhaven's graveyards.

The [wolf den](docs/wolf-den.md) is a rocky den mouth over a dark hollow, dug into a mossy bank, with flattened bedding and scattered bones, plus a bone scatter and a bedding patch to dress the ground around it, for mmorpg's Wolfrun Den.

The [ivy](docs/ivy.md) is seven generic pieces of dark, sparse English ivy to lay over stone: patches, a curtain over a wall's top, a ground creeper, column and corner wraps and a single runner, on one leaf atlas.

The [moss](docs/moss.md) is seven generic pieces of thin, ragged-edged cushion moss to lay over stone and shady ground: a top cap, an edge drape, a foot ring, two strips for a block's foot, a ground mat and a broken scatter, on one atlas.

The [surface detail](docs/surface-detail.md) release is eight seamless tiling detail normal maps generated from procedural height fields (stone coursed and rough, bark broadleaf and conifer, ground soil-litter and gravel, plaster, wood planks), with recommended tile sizes and strengths for render-engine's `DetailNormal`; kits that use them (the monuments and the shrine) carry per-vertex moss masks and `surfaceDetail` descriptor fields (#1007).

The [procedural-materials kit](docs/procedural-materials-kit.md) is thirteen opaque PBR materials from the seeded [procedural material](docs/procedural-materials.md) generators (oak bark and planks, rough rock, cobbles, linen and wool, and the ground family: grass, dirt, mud, moss, sand, rippled sand and snow), each a tiling swatch with KTX2 maps whose mips tile, in three texture sizes (2048 with a 1024 normal, 2048 with a 2048 normal, and 1024), for render-engine's material showcase.

Both material kits, the procedural materials and the Greyhaven terrain, declare each material's [class and sampling policy](docs/material-sampling.md) (stochastic, directional, structured or periodic weave) for render-engine's non-repetitive sampling, ship height in base-colour alpha, and keep their normal maps free of a mean tilt.

The [young residents](docs/young-residents.md) are children and teenagers on the adults' rig, always dressed, with 21 face morph targets and a slider page.

The [generic human bodies](docs/humanoid-bodies.md) (`humanoid-body-male`, `humanoid-body-female`) are the Ranger figures without clothes: the Universal Base Characters bodies in underwear on the Ranger's rig, split into body regions, with its clips, sockets, face, physique and hair. The [humanoid garment library](docs/humanoid-clothing.md) (`humanoid-clothing`) dresses them: garment meshes fitted once to their one rig and both bodies, with material zones (the Ranger and Peasant outfits so far), reusable tileable textures per material family and a colour palette, three independent axes an item combines.

The [resident clothing kit](docs/resident-clothing.md) dresses the adult and young residents in everyday garments (smocks, smock dress and pinafore, shirt and jerkin, chemise and kirtle, work tunic, work aprons and belts), skinned to each figure's rig with authored folds, #391 skirt and apron chains, poor and better-off finishes and one shared cloth atlas.

The [Shooter combat robot parts](docs/combat-robot-kit.md) are socket-grid robot parts for the Shooter on one metal atlas: three chassis sections and two beams with a coupling on every 20 cm surface cell, a sensor head, a battery, an armor plate with a damaged variant, a hinge and a rotor joint, and a self-contained leg with reference walk clips. Their descriptor defines the socket, frame, origin and joint-axis convention the Shooter's weapon and locomotion kits share.

The [Shooter weapons](docs/shooter-weapons.md) are the eight socket-grid weapons of the Shooter (energy rifle, shotgun, laser, flamethrower, grapple hook, energy blade, rail gun and rocket launcher) and its four weapon mods, on one atlas in the robot kit's style: each weapon points out of its socket, with muzzle and mod anchors, two emissive channel nodes, its fire, charge, swing, launch and reload states as glTF animations, and LODs. It ships as its own rolling release, `shooter-weapons`, with a `socket-grid-kit-descriptor-v2` descriptor.

The [Shooter robot locomotion](docs/robot-locomotion.md) is the driven wheel (`robot.wheel`) and the track module (`robot.track`) of the Shooter's socket-grid robots, on one atlas in the robot kit's style: each turns about its mount normal on the axles where Shooter's mechanics put its wheel bodies, the track's 25 links scroll round its sprocket, road wheels and idler, and both have a damaged variant, a looping roll clip and LODs. It ships as its own rolling release, `shooter-robot-locomotion`, with a `socket-grid-kit-descriptor-v3` descriptor.

The [Shooter arena kit](docs/shooter-arena.md) is the Shooter's modular clean-futuristic arena set on one atlas in the robot kit's palette: floor and ceiling plates, 4 m and 5 m wall modules with corner posts, a doorway with sliding doors, low and high cover and crates (each with a broken variant on the same placement), platform blocks, 14° ramps, a walkway on supports, a pillar, a jump pad, a container, a generator and pipes, and exterior ship-hull plates, shoulders, ribs and a grapple mast. Each module carries the Block, Ramp or JumpPad collision proxies Shooter composes its arenas from. It ships as its own rolling release, `shooter-arena`, with an `arena-kit-descriptor-v1` descriptor.

The [Greyhaven discoveries](docs/discoveries.md) are three optional discovery sites on one atlas: the Wolfrun hunter's cache (a hide lean-to, a lashed chest open and closed, a skinning rack, a cold fire ring and a snapped bow), the Greyfang lookout (a Redbrand watch platform, ladder, signal brazier unlit and lit, tattered banner and weapon rack) and the Eastwater Fen supply cache (a half-sunk punt, oilcloth crates open and closed and a red-ragged marker pole), with collision proxies and site layouts.

The [wooden spike traps](docs/spike-traps.md) are six static hazard pieces on one wood atlas: a stake cluster, a tiling stake row, a cheval-de-frise, a pit bed, a studded board and a hanging spiked log.

The [Greyhaven gatherables](docs/gatherables.md) are the materials of the first crafting loop on one atlas: a ridge ore vein in its full and depleted states, with convex collision, and iron ore, boar hide and boar tusk drops, each with an inventory icon.

The [strike effect meshes](docs/strike-effects.md) are thirteen small animated meshes a game spawns at a strike's contact point or along a move: a cut arc, a heavy arc, a cleave sweep, a combo glint for the weapon, a thrust streak, an impact burst, a ground-slam ring, lunge dust, a leap slam, a dash trail, dash dust, the Tinker's bomb blast and trap snap, each under 200 triangles with one `Play` clip, shipped as the `strike-effects` rolling release.

The [Greyhaven settlement props](docs/settlement-props.md) are a scripted Blender prop set in the same style for an Outpost public space: a market stall, handcart, crate and barrel, a signpost, lantern post and bench, and a fence segment, planter and woodpile, with a market-square composition.

[Marshal Elden Greywatch's house](docs/greyhaven-marshal-house.md) is an enterable, furnished private home on the MMORPG's west Outpost house footprint: the kit's house exterior with a hinged door, a floor, a hideable ceiling and roof, a bed, chest, table, bench, chair, hearth, the Marshal's weapon rack and shield, box colliders, and spots for the knock, the doorway and the bed.

The [toy-like farm structures](docs/farm-structures.md) are a scripted Blender recipe for My Farm: a chunky red-and-white Farmhouse with a dark roof and a pale domed Silo, sized for 2 × 2 tile footprints.

The [expressive Zoo animals](docs/zoo-animals.md) are a scripted Blender recipe for cartoon rigid-part animals, starting with a striped zebra with idle, walk, feed and rest clips, released in `zoo-animals` beside Zoo's own models.

The [toy zoo scenery](docs/zoo-scenery.md) is a scripted Blender recipe for Zoo: flat-colour, untextured round and pine trees, a berry bush and round, angular and flat rocks, each fitting one 1 m tile, plus the park pieces: wood, steel and boundary fences, a service gate, a bench, two signs and pond rim stones and reeds.

The [Zoo particle flipbooks](docs/zoo-effects.md) are baked 16-frame dust, leaf and splash atlases with matching `BurstPreset`s for 3d-lab's seeded bursts, from a deterministic 2D recipe.

The [ARPG combat flipbooks](docs/combat-effects.md) are baked 16-frame hit-spark, block-spark, impact-dust and weapon-trail atlases with matching `BurstPreset`s for arpg's strike feedback, from the same deterministic 2D rasterizer.

The [reward-feedback flipbooks](docs/reward-effects.md) are baked 16-frame sparkle, ring, burst and confetti strips in `subtle` and `strong` variants for ui's Pop/Pulse rewards. They are white alpha masks the UI tints with its own theme tokens, from the same rasterizer.

The [spell effect meshes](docs/spell-effects.md) are twenty-six small meshes for mmorpg's spells, shots and movement spells: four looping school bolts, five school impacts, a frost nova, a tileable beam segment, heal motes, blink out and in, rooted-feet vine and ice holds with their end clips, an ice-slip scrape and the Tinker's flask pool and its fire with emissive vertex-alpha glow and `Loop` or `Play` clips, plus static arrow, crossbow-bolt, throwing-knife, grapple-rope and grapple-hook models, each under 240 triangles, shipped as the `spell-effects` rolling release.

The [coordinated feedback kits](docs/feedback-kits.md) pair a short authored effect atlas, a reduced-motion still and a synthesized 48 kHz WAV cue per intensity for a UI reward, a Farm harvest, a shield impact and a solved puzzle, shipped as the `feedback-kits` rolling release.

The [combat sounds](docs/combat-sounds.md) are 35 CC0 mono WAV clips (Kenney and OpenGameArt) for arpg's combat, pickup, encounter and UI cues, trimmed and normalised, with a game-audio `SoundManifest`.

## Review current assets

Start with the [asset gallery](https://moritzbrantner.github.io/asset-tooling/). It links directly to the [Ranger animation comparison](https://moritzbrantner.github.io/asset-tooling/compare/ranger/), the [Warden icon review](https://moritzbrantner.github.io/asset-tooling/review/warden-icons/), and the [browser 3D studio](https://moritzbrantner.github.io/asset-tooling/generate/). Compare at the intended camera, animation frame and action-bar size before requesting a new generator or foundation capability.

During experimentation, generated outputs are replaceable **current** work, not a series of required release versions. Each experimental bundle has one rolling release named after it (for example `humanoid-ranger-male`) whose assets are replaced in place (Decision 7.1.5). The public Ranger comparison shows that release at Pages build time and identifies it in the caption by its tar hash; a local build can supply any working Ranger tar. It does not automatically inspect uncommitted local candidates. Once a consumer accepts an artifact, that consumer deliberately updates its input. Source licenses and the checks needed to load compatible assets remain separate from disposable-output history. See [Decision 7.1.4](docs/decisions/atlas.md).

## Publishing a rolling release

Rolling releases publish themselves from CI (#397). Merging a change starts the [`Publish rolling releases`](.github/workflows/publish-releases.yml) workflow on `main`. It rebuilds every release whose sources the push changed and replaces that release's assets in place with `gh release upload --clobber`, under the release's one name, then deletes any asset of that release the build did not produce, so a rolling release always matches its latest build. It creates numbered `<release>-v<N>` releases only for a consumer that follows the release with Renovate (below). Workers do not hand the owner upload commands for these releases.

- **Which releases.** Each release has its own [`releases/<release>.json`](releases/), which [`scripts/publish-release.ts`](scripts/publish-release.ts) reads into `ROLLING_RELEASES`: its build script, what its job needs (Blender, LFS, a pinned 3d-lab processor, KTX-Software and a longer timeout for the two Ranger figures, #399). A release's sources are its own `releases/<release>.json`, its build script and that script's local imports, the repository files they name (for example `adapters/blender/outpost.py` or `catalog/storage.json`), Blender's pin and the LFS payloads when the build needs them, and `package.json`, `bun.lock` and `scripts/pack-asset-bundle.ts`. The workflow installs Blender from the official tarball pinned in `adapters/blender/release.json`, caches the archive, keeps each Blender release's generation cache between runs so unchanged Blender steps are reused ([docs/cache.md](docs/cache.md#shared-cache-directory)), and hydrates `assets/canonical/` for the builds that read catalog payloads.
- **What it uploads.** Every top-level file of the build output: the tar, its `.sha256`, `export.ref.json`, `lineage.json`, descriptors and the flipbook PNGs. `export.ref.json` goes last, so a consumer keyed on it never sees a new ref beside the old tar. Then it dispatches `pages.yml`. Beside an unchanged tar it uploads only the files whose bytes changed, and keeps the live `lineage.json`: a new one would only record that another source revision built the same bytes (#874).
- **Checks first.** It verifies the tar against its `export.ref.json`. When the live release already holds the same tar, it uploads only the files whose bytes differ from the live ones (by GitHub's asset digest), such as re-encoded download textures or clips; with none, it uploads nothing. A consumer that pins the release (below) must already pin the new build, on its default branch or on its open `agent/repin-<release>` branch. Otherwise the job fails and publishes nothing, so a known consumer is never handed content it cannot load.
- **The game's loaders.** Before any upload, [`scripts/check-game-loaders.ts`](scripts/check-game-loaders.ts) loads every entry whose files differ from the live release (#691): through three's `GLTFLoader` with the meshopt decoder and a `KTX2Loader` in real Chromium, as moenarch-games/mmorpg's web client configures them, and through mmorpg's native path ([`consumers/mmorpg-native`](consumers/mmorpg-native), the game's meshopt/quantization decoder, `basisu` transcoder and `gltf` crate at its versions). An entry the game could not decode fails the job and nothing is published. A pull request that changes a release's own sources (not only the shared lockfile or packer) runs the same build and check as `release-consumer` in Validate. Run it locally with `bun scripts/check-game-loaders.ts <out> [--live <release>]` (needs Cargo and `bunx playwright install chromium`).
- **Production Studio review.** After the publish, the workflow's `review` job submits every new or changed entry of the published release to the owner's hosted Production Studio as a new task or a revision of the asset's task, with the release's processing-profile facets; unchanged bytes are a no-op, unsupported releases are listed in the job summary, and nothing is approved automatically ([docs/production-studio-submission.md](docs/production-studio-submission.md), #906). A manual dispatch takes `-f review_entries='*'` to submit every entry of the release.
- **Manual rebuild.** Run `gh workflow run publish-releases.yml -f release=<release>`, or use **Run workflow** in the Actions tab. Use it to retry a release or to publish a build that merged but was never uploaded. Dispatches publish only from `main`.
- **Not yet in CI.** `MANUAL_RELEASES` names the releases CI cannot build, and why: `greyhaven-starter` and `farm-crops`. Their publishing still ends with the owner's upload commands, which `prepare-release.ts` prints.

Some consumers pin a rolling release, either by their own copy of its `export.ref.json` or by its tar sha256. A pinned consumer fails as soon as the release assets are replaced. [`consumers.json`](consumers.json) lists the consumers of each release: the repo, the pinned files, and how each file pins the release. A `tar-sha256` pin replaces the first sha256 after its `after` anchor. An `export-ref` or `file` pin is a copy of that release file. An optional `format` command runs in the consumer checkout after the rewrite. An entry with `"pinned": false` reads the live release and needs no re-pin. Update the list when a consumer adds or drops a pin.

When the publish job refuses a release because of a pinned consumer, it keeps the exact build as a workflow artifact named after the release. Download it with `gh run download <run id> -n <release> -D <dir>` and prepare the re-pins:

```sh
bun scripts/prepare-release.ts <release> <artifactsDir> [--downloads <dir>] [--dry-run]
```

`<artifactsDir>` holds the build: one `<name>.tar` with its `.sha256`, `export.ref.json`, and any other top-level release JSON such as `lineage.json` or `<name>.descriptor.json`. `--downloads` defaults to `<artifactsDir>/downloads`. The script:

1. verifies the tar against its `export.ref.json` with `pack-asset-bundle.ts --verify`;
2. finds the release's pinned consumers in `consumers.json`;
3. clones each one to `~/.cache/agent-work/<repo>-repin-<release>`, rewrites its pins on `agent/repin-<release>`, pushes, and opens (or updates) a **draft** PR titled `Re-pin <release>`;
4. prints how to publish, then one line that marks the re-pin PRs ready and lands them. For a release CI builds, that is a re-run of the refused job or `gh workflow run publish-releases.yml -f release=<release>`. The re-run rebuilds the same commit and now finds the re-pin branch pinning it. For a release in `MANUAL_RELEASES`, it prints the owner's `gh release upload … --clobber` commands for the bundle files and the downloads, and `gh workflow run pages.yml`.

It never uploads. Once the release is replaced, the coordinator runs the land line, so a consumer is red only between the publish and its re-pin landing. `--dry-run` verifies the build and prints the commands without cloning or opening PRs.

### Following a release with Renovate

A consumer can avoid re-pins entirely (Atlas Decision 7.1.8). Its `consumers.json` entry says `"updates": "renovate"` and names its `pinFile`, and nothing else. For such a release, every publish that brings a new tar also creates an immutable `<release>-v<N>` release with the same files (`--latest=false`). A dispatch whose build is already live creates the first version if none exists. Publishing never waits for these consumers. Retention deletes versions past the newest five unless a consumer's pin file on its default branch still downloads them; when a pin file cannot be read, nothing is deleted.

The consumer pins one version in its `<release>.pin.json`, with these three keys in this order:

```json
{
  "release": "zoo-scenery",
  "tarUrl": "https://github.com/moritzbrantner/asset-tooling/releases/download/zoo-scenery-v1/zoo-scenery.tar",
  "tarSha256": "<sha256 of the tar>"
}
```

It reads any other release file it needs (`lineage.json`, descriptors) from the same versioned release and checks it against the tar, so it commits no copies. Its Renovate config extends `github>moritzbrantner/asset-tooling//renovate/asset-releases`. Renovate then finds the newer `<release>-v<N>`, reads the new sha256 from its `<release>.tar.sha256`, rewrites the URL and hash, and merges the PR when the consumer's CI is green.

## Stability

The reusable core has completed its first stabilization milestone. Published schema versions are immutable compatibility contracts, CLI exit semantics and the deliberately small root programmatic API are protected by deterministic tests, generation cache reuse is fail-closed and content-addressed, and the package shape is validated without publishing it.

The same public CLI/spec boundary is proven by merged Zoo and Medieval consumers. `bun run stability:check` exercises the local compatibility/package/reproducibility gate, while the hosted `Stability` workflow reruns the current `asset-tooling` head against exact accepted consumer commits, external processor revisions, and the pinned workflow-editor/workflow-runner conformance pair recorded under `stability/`.

The package remains `0.1.0` until a stable release is intentionally cut; stabilization readiness does not publish or tag a release by itself. See `docs/stability.md`.

## Local tool setup

[`mise.toml`](mise.toml) lists the tools at their latest stable releases (Bun, Python with uv, Git LFS, gh, jq, ripgrep): `mise install && mise run setup` installs them, the Bun and Python dependencies into the repository's `.venv`, and the managed Blender, which it exports as `ASSET_TOOLING_BLENDER`; `mise run setup:ffmpeg` adds FFmpeg. Run `python3 scripts/setup-tools.py doctor --profile all --json` to inspect repository tool readiness. The idempotent `setup` command prepares the chosen `core`, `previews`, or `comfyui` profile, with an explicit NVIDIA or CPU backend for ComfyUI. See [local tool setup](docs/local-tool-setup.md) for pinned versions, host prerequisites and model-acquisition boundaries.

## Generation

The generation architecture supports the same provenance model across:

- deterministic/seeded procedural generators;
- consumer-owned Blender scripts declare the exact version of the configured Blender (`external.blender.script`, see `docs/blender-script.md`);
- one reusable finishing recipe that inspects an editable source (a catalog glTF or an authored `.blend`), applies only declared Blender repairs, records them with the source lineage and promotes the finished GLB only when every step passes (`asset-tooling/recipes/finishing`, see `docs/finishing-recipe.md`);
- local model-backed generators such as Stable Diffusion, TRELLIS.2, Stable Fast 3D, and TripoSR;
- utility backends used to prove contracts.

`builtin.procedural.svg-scatter` is the deterministic procedural reference backend. `model.stable-diffusion.diffusers` consumes a hash-pinned local Diffusers pipeline bundle. `model.trellis2` consumes a prepared RGBA image plus separately pinned TRELLIS.2 source, 4B model, legacy sparse decoder, and DINOv3 encoder bundles and emits a PBR GLB. `model.stable-fast-3d` remains the lighter textured image-to-3D path with separately pinned source/model/DINOv2 bundles, while `model.triposr` is the lower-resource geometry fallback. `mesh.image-to-3d.generate@1` is the provider-neutral operation over all three.

Model generation is offline and fail-closed: model acquisition is separate from generation, and undeclared cache/network dependencies are not accepted as reproducibility evidence. A seed is an input, not proof of deterministic output. For local game-asset reconstruction, TRELLIS.2 is the high-fidelity PBR path when its Linux/CUDA runtime fits; Stable Fast 3D is the lighter textured path and TripoSR remains the lower-resource fallback.

For unattended local batches, choose either the Stable Fast 3D example or the TRELLIS.2 example, point it at the desired Markdown queue, run `bun run weekend:3d:doctor`, then start `bun run weekend:3d`. The same sequential runner checkpoints each expensive stage, pins only the selected reconstruction backend, and resumes verified work after interruption; see `docs/local-3d-weekend-batch.md`.

For acquisition, `scripts/acquire-huggingface-model.py` resolves a requested Hugging Face revision to an immutable commit, downloads that exact complete snapshot, records license and per-file evidence, and emits a deterministic hash-pinned ZIP plus an independently verifiable receipt. The manually dispatched `Hugging Face model acquisition evidence` workflow provides the same boundary in hosted CI without promoting model bytes automatically.

The [GitHub Pages asset gallery](https://moritzbrantner.github.io/asset-tooling/) contains real previews of the built-in recipes, including rotating generated GLBs, surface/2D PNGs, effect-frame galleries, and playable feedback-kit WAV cues. These files are **presentation-only generated samples**, not canonical catalog sources, license evidence, or output-replay receipts. Pages CI uses the managed Blender release and hash-checked Sapling input for 3D, and the existing procedural operations plus FFmpeg PNG codec for 2D. The static gallery consumes `dist/pages/previews/index.json`; missing media or missing recipes fail the Pages build rather than silently reverting to generic icons.

For a local preview build, use Bun, a configured Blender, such as the managed release from `bun scripts/install-blender.ts <directory>`, the latest stable FFmpeg/FFprobe via `export PATH="$(bun scripts/install-ffmpeg.ts):$PATH"`, and the pinned Sapling ZIP referenced in `src/tree-recipes.ts`. Set `ASSET_TOOLING_BLENDER` and `ASSET_TOOLING_SAPLING_ARCHIVE`, then run `bun run pages:previews && bun run pages:build`. Ordinary `bun run check` does not require these optional native tools and can build the catalog-only fallback. Tests that spawn Blender run only with `BLENDER_TESTS=1` (as well as `ASSET_TOOLING_BLENDER`); iterate with `bun test <file>`. See [local tool setup](docs/local-tool-setup.md) for the idempotent FFmpeg installer and its approved-byte constraints.

For zero-Python browser use, the same static 3D studio runs locally and on GitHub Pages. Run `bun run studio` from a checkout or open `/generate/` on the deployed Pages site. **Prepare model** is an explicit acquisition step: it downloads the immutable, hash-pinned Stable Fast 3D WebGPU artifacts, re-verifies cached bytes, and then enables local WebGPU generation. Source images and generated GLBs stay in the browser. TRELLIS.2 remains local CUDA-only and is intentionally not exposed by Pages. See `docs/browser-3d-studio.md`.

See `docs/generation.md`, `docs/model-acquisition.md`, `docs/stable-diffusion.md`, `docs/trellis2.md`, `docs/stable-fast-3d.md`, `docs/triposr.md`, `docs/image-to-3d.md`, and `docs/cache.md`.

## Processing

`asset-tooling/operations/processing/scene` exposes `scene.normalize@1` and `scene.export.glb@1` for renderer-neutral scene documents. The pinned `3d-lab` processors own canonical hierarchy/geometry normalization and GLB serialization; asset-tooling verifies their identity, validates transport and observations, and stores outputs with source lineage. This is the static scene/export foundation for the broader production GLB profile tracked in #104.

`asset-tooling/operations/processing/gltf` adds `scene.import.gltf@1` for static glTF 2.0 with PBR materials and resources. `asset-tooling/operations/processing/gltf-production` adds `scene.import.gltf@2` for supported skins/animations and non-mutating `scene.analyze.gltf@1` with explicit production policy. These use glTF Transform and the Khronos validator over hash-verified inputs. See [the import contract](docs/gltf-import.md) for supported features, resource bindings and pinned Avocado/Rigged Figure proofs. Approved-character, visual and consumer acceptance remain tracked in #104/#109.

The versioned 3D processing receipt contracts cover mesh simplification, source-based LOD chains, animation resampling, animation reduction, and production humanoid rig validation while keeping the authoritative algorithms and semantics in their domain repositories. Cross-field validators check request/result consistency and replay evidence without copying those algorithms into `asset-tooling`.

Rigged-character preparation now follows the same boundary: `mesh.rigged-collision.fit@1` consumes a content-addressed bind-pose position/skeleton/skin document, invokes the exact accepted `three-d-rigged-assets` processor from `3d-lab`, and stores the resulting joint-local primitive collision proxies as a content-addressed collision asset. `asset-tooling` owns invocation and provenance; fitting and physics semantics remain outside this repository.

Generated artifacts feed processing through a content-addressed handoff: the processing receipt input SHA-256 is exactly the generation receipt output SHA-256. The supplemental handoff lineage records which generation receipt supplied those bytes without modifying the published processing receipt v1/v2 schemas.

See `docs/3d-processing.md` and `docs/generation-processing-handoff.md`.

Production review candidates (#895) compose processing profiles from capability facets (static scenery, movable rigid, articulated, skinned, vegetation, modular equipment, deformable) and bind one submitted revision to its exact bytes in a versioned `candidate.json` for the Production Studio review service. See [production candidates](docs/production-candidates.md). The first real candidates are the [Ranger LOD pilot](docs/ranger-lod-pilot.md) (#896, #907): deformation-aware, index-only levels of the male body and each Ranger garment, one candidate per part. Published releases submit their new and changed entries to the hosted studio automatically ([automatic submission](docs/production-studio-submission.md), #906).

The [published LOD audit](docs/lod-audit.md) (#858) records which consumed entries ship levels, their ratios, switch distances and look at the game camera, and ranks the gaps; `bun scripts/audit-lods.ts <bundle>...` re-measures any built or fetched bundle.

The [style conformance check](docs/style-conformance.md) (#994) scores every shipped kit entry against Greyhaven's art direction (palette and values, albedo speckle, triangle budgets, texture limits, the #960 LOD chain, normal maps) and ranks the worst; `bun scripts/style-conformance.ts --cache <dir> --fetch` reruns it into `review/style-conformance/`, with every threshold in `src/style-conformance-greyhaven.json`.

The [high-to-low audit](docs/high-to-low.md) (#1030, epic #1029) records how every static kit gets its detail: its source, triangles, normal maps and their space, tangents and budgets. It estimates what an object-space bake from a detailed source would buy and orders the kits for the migration. The [kit standard](docs/kit-standard.md#high-to-low) makes high to low the rule for new and rebuilt static kits. `scripts/review-triptych.py` and `scripts/review-triptych-sheet.py` render a piece's source, its game mesh and its game mesh with its maps side by side, at the game camera and at eye level. The [high-to-low module](docs/high-to-low.md#the-module) (#1038, `asset-tooling/operations/mesh/high-to-low`) makes detailed sources, budget meshes and object-space bakes on `TEXCOORD_1` as registered operations (`mesh.high-to-low.source@1`, `.simplify@1`, `.bake@1`) on the managed Blender.

[Octahedral impostors](docs/impostors.md) (#1060, `asset-tooling/operations/mesh/impostor`) end the `greyhaven-trees`, `greyhaven-pines` and `woodland-bushes` chains: `mesh.impostor.octahedral@1` bakes a piece from a grid of directions (16 × 16 by default) over the upper hemisphere (or the whole sphere, for rocks) into one atlas of albedo and coverage, object-space normals with depth, and translucency, and `scripts/review-impostor.py` scores it against the mesh at its switch distance from 8 views with FLIP.

## Canonical asset catalog and durable storage

The focused catalog boundary manages reusable third-party assets without conflating source discovery with trusted bytes. Provider policy, source identity, per-asset license evidence, exact byte pinning, durable storage, and downstream processing remain explicit stages.

Catalog/provider/storage manifests and provenance stay in normal Git. Approved payload bytes live under `assets/canonical/`, which is reserved for Git LFS through `.gitattributes`; this tree is intentionally outside the published npm package. `catalog/storage.json` is the closed-world mapping from a pinned catalog source to its one canonical LFS path.

A Git LFS pointer is not accepted as content evidence. `Validate / canonical-storage` checks out with LFS hydration, runs `git lfs fsck`, verifies that the payload tree exactly matches `catalog/storage.json`, and compares every hydrated payload's SHA-256 and byte length with the corresponding source pin. The ordinary cross-platform `bun run check` validates storage-manifest structure without downloading the full media corpus.

The `asset-tooling/catalog/storage` subpath is the consumer boundary for durable payloads. `readAssetCatalogStorageSource(...)` resolves only manifest-declared sources, rejects missing, drifted, symbolic-link, or pointer-only payloads, and verifies hydrated bytes against the catalog pin. `importAssetCatalogStorageSource(...)` then feeds those exact bytes through the existing canonical import into the consumer's disposable `.asset-tooling/objects` store, preserving the same provenance-bearing `AssetRef` and remaining idempotent on repeated imports. Network acquisition is never part of this consumer path.

The manually dispatched `Catalog Git LFS promotion` workflow acquires a registered shared source, measures or re-verifies its bytes, updates the source pin and storage manifest, places the payload under its deterministic `assets/canonical/<source-id>/...` path, stages it through Git LFS, and pushes a review branch. It never pushes canonical bytes directly to `main`; the resulting branch must still pass normal PR-triggered exact-head validation before integration.

CC0 is preferred; non-CC0 shared sources must retain explicit attribution, and providers such as Mixamo that should not be raw-redistributed remain project-local.

See `docs/catalog.md`.

## Unified asset operations

Milestone A introduces a runtime-neutral operation contract so generation, processing, analysis, composition, and export capabilities can share one small typed workflow vocabulary without replacing their authoritative algorithms or existing receipt contracts.

The focused `asset-tooling/operations` package subpath provides runtime `AssetRef` values, versioned operation descriptors, a deterministic operation registry, typed input/result validation, and canonical build/cache identities. `asset-tooling/operations/store` provides verified content-addressed intermediate objects. The root package API remains deliberately small.

The generator proof lives under `asset-tooling/operations/generation`: `procedural.svg.scatter@1` reuses the existing `builtin.procedural.svg-scatter@1` backend, maps its seed into operation build identity, writes through the object store, and is tested for byte/hash/observation parity with `generateAsset(...)`.

The processor proof lives under `asset-tooling/operations/processing`: `mesh.simplify@1` consumes a verified mesh `AssetRef`, invokes the exact accepted `three-d-lod` implementation from `moritzbrantner/3d-lab` through the shared process-adapter protocol, validates receipt-compatible observations, and stores the derived mesh as another content-addressed `AssetRef`. The processor algorithm and mesh semantics remain owned by `3d-lab`; `stability/processors.json` pins the accepted external revision.

The workflow bridge lives under `asset-tooling/operations/workflow`. It derives workflow-editor node templates from the same operation descriptors and provides one generic `asset.operation` workflow-runner executor. Asset-tooling owns this projection; workflow-editor and workflow-runner remain asset-agnostic. Operation observations are delivered through an external evidence callback instead of becoming workflow graph outputs.

See `docs/operations.md` and `ROADMAP.md`.

## CLI

```text
asset-tooling validate <asset-spec.json>
asset-tooling generate <asset-spec.json> [--receipt <relative-path>]
asset-tooling verify <asset-spec.json> [--receipt <relative-path>]
asset-tooling processing-input <asset-spec.json> --media-type <media-type> [--receipt <relative-path>]
asset-tooling fingerprint
```

Repository maintenance helpers include:

```text
bun run catalog:pin -- <catalog-source-id> <local-file>
bun run catalog:acquire -- <catalog-source-id> [destination-root]
bun run catalog:storage:check
bun run catalog:storage:verify
bun run catalog:lfs:promote -- <catalog-source-id>
python scripts/acquire-huggingface-model.py acquire --repo-id <owner/model> --revision <ref> --expected-license <license> --destination <dir>
python scripts/acquire-huggingface-model.py verify --bundle <model.zip> --receipt <receipt.json>
```

Exact reproducibility is established by replayed output bytes. Backend kind, absence or presence of a seed, deterministic runtime switches, cache presence, Git LFS pointer identity, or a familiar model family are never accepted as proof on their own.

## Programmatic API

Consumers importing the package root receive only the high-level operations `validateSpec`, `generateAsset`, `verifyAsset`, and `prepareProcessingHandoff`. Versioned schemas are separately available through the `./schemas/*` package export. Backend, cache, hashing, environment, acquisition/promotion maintenance, and receipt-construction internals are deliberately not part of the public package API.

The additive `asset-tooling/operations`, `asset-tooling/operations/store`, `asset-tooling/operations/generation`, `asset-tooling/operations/processing`, `asset-tooling/operations/workflow`, `asset-tooling/catalog`, and `asset-tooling/catalog/storage` subpaths contain focused operation/catalog surfaces; they do not widen the root export.

Seeded [procedural materials](docs/procedural-materials.md) (woven cloth, leather, metal, wood, stone, ground, roof and paper) build tileable PBR maps from JSON presets, including the soil, ploughed, rock, grain, bark, grass, sand and paper presets that replaced the surface-texture recipes in #955 and that the operation pipeline takes as [asset objects](docs/procedural-materials.md#as-asset-objects), and [layered recipes](docs/procedural-materials.md#layered-recipes) stack dirt, moss and wear over them through procedural masks (`bun scripts/build-procedural-material.ts`); `bun scripts/material-playground.ts --from <bundle root>` opens the local Material Studio that compares them, lit, on the body and on the settlement crates, with the current textures and exports presets and recipes; split and wipe layouts draw baseline and candidate through one camera and light (exposure, tone mapping, review light setups), a tiled field shows them to 100 m, flat maps show each mip level, and *Capture matched pair* saves both frames ([compare](docs/procedural-materials.md#real-asset-comparison)). `--evidence` and the Studio's Evidence panel report texture validation and cost: literal hashes, tiling, normals, mip seams, estimated GPU residency, KTX2 size and timings ([evidence](docs/procedural-materials.md#evidence)). Presets can [extend another](docs/procedural-materials.md#inherited-presets) with pinned parents and explicit overrides, per-tile parameters read in metres with the texel density beside them ([physical scale](docs/procedural-materials.md#physical-scale)), and `--seeds` and the Studio draw the same [seed contact sheet](docs/procedural-materials.md#seed-variants). An experiment fits a preset to a licensed scan with a bounded search and explicit metrics (`bun scripts/fit-procedural-material.ts`), compared with manual tuning on a held-out half and in the Studio ([reference-guided fitting](docs/procedural-materials.md#reference-guided-fitting)).

A pinned Blender [rock recipe](docs/rock-recipes.md) produces grounded rounded, angular, flat and boulder GLBs with ordinary generation-cache and exact-verification evidence. Run `bun examples/rocks/build.ts` to exercise the family.

See [deterministic sprite atlases](docs/sprite-atlases.md) for selected-image packing, trim/pivot metadata and the actual PNG puzzle-art fixture.

[Editable vector artwork](docs/vector-artwork.md) authors tiles, rings, stars/bursts and tokens as SVG and derives transparent rasters at explicit sizes through the pinned resvg rasterizer. Run `bun examples/vector-artwork/build.ts`.

[Static GLB material finishing](docs/gltf-materials.md) applies generated PNG colors to existing named slots. Run `bun examples/rock-materials/build.ts` after the rock master example to inspect gray/warm families without regenerating geometry.

[Static GLB render derivatives](docs/render-derivatives.md) declare transparent icons and thumbnails through the pinned Blender backend, preserving source identity and camera/framing evidence.

[Saved terrain masks](docs/terrain-masks.md) flatten a verified height field with explicit same-grid guide weights. Run `bun examples/terrain-mask/build.ts` for height bytes, unchanged-topology meshes and before/after renders.

[Terrain patches](docs/terrain-patches.md) sample heights, slope/exclusion/paint masks, meshes and cosmetic detail from one world-space recipe, so adjacent patches share their edges and rebuild in any order. Run `bun examples/terrain-patches/build.ts` for a 2×2 grid. [Material transitions](docs/terrain-patches.md#material-transitions) weight grass, dirt and rock from Material Studio presets by slope and by authored road and settlement masks (`bun examples/terrain-patches/build-materials.ts`); the [terrain workbench](docs/terrain-workbench.md) edits both and previews them from the game camera.

[Offline tree recipes](docs/tree-recipes.md) invoke a separately acquired hash-pinned Sapling source through Blender, with broadleaf/conifer families and independent trunk, branch and foliage GLBs.

[Partial regeneration](docs/partial-regeneration.md) (`./recipes/components`) builds an asset as components through the existing operation identities and object store, so an edit reruns only what depends on it: a palette edit keeps a material's relief, and a new crown or palette keeps a Greyhaven tree's accepted trunk and branches. Run `bun examples/partial-regeneration/build.ts` for the reuse evidence.

[Recipe parameter manifests](docs/recipe-manifests.md) (`./recipes/manifests`, #1042) hold a Blender recipe's species as data: typed descriptors with ranges and help, each piece's own parameter list, seed groups and the components a workbench locks, validated with JSON paths before Blender starts. The Greyhaven trees and pines are built from theirs (`assets/recipes/greyhaven-trees.json`, `greyhaven-pines.json`), each run declaring only its piece, so an edit to one species reruns that species' runs and reuses every other's; `bun scripts/recipe-params.ts <recipe>` lists the parameters as JSON.

The [recipe server](docs/recipe-server.md) (`bun scripts/recipe-server.ts`, #1067) is what a workbench previews edits through: on localhost, it lists the recipes with manifests (trees, pines, the Outpost house, fences and walls, field paths) and the registered operations, runs a piece or variant with edits, seeds and pinned components through the component builds (a tree's skeleton while a slider drags, its full LOD0 on release), saves validated manifest edits and cancels runs. The server keeps the configured Blender running and restores its factory startup before every run, using the cold backend's cache keys and receipts. The server checks each recipe's first run in a session byte for byte against a cold run and reports why it switches to cold execution if the results differ. On Blender 5.2.2, a tree skeleton preview took 3.4 s warm and 4.6 s cold. A full LOD0 preview after an edit took 11.1 s warm and 18.3 s cold.

Static puff/ring ingredients with explicit alpha, geometry and intensity controls are available through [`./recipes/effect-artwork`](docs/effect-artwork.md).

See [leaf alpha artwork](docs/leaf-artwork.md) for independently generated masks, preserved recoloring, standalone PNG packaging and optional native tree-material inspection.

Selected static GLB/PNG and sprite-atlas/PNG handoff with original frame metadata, content-addressed resource closure, source lineage and recoverable export is available through [`./operations/bundle`](docs/asset-bundles.md). `bun examples/atlas-bundle/build.ts` proves package-only loading after deleting an independent source store.

See [complete static GLB PBR finishing](docs/gltf-pbr-materials.md) for applying existing normal/ORM material sets.

For ploughed soil rows and directional wood grain on a PBR review quad, see the [tilled-soil](examples/tilled-soil/build.ts) and [wood-surface](examples/wood-surfaces/build.ts) examples, with independent pixel inspection and optional native renders.

[Saved instance exclusion masks](docs/instance-exclusion.md) remove cosmetic detail from an accepted candidate set while preserving retained IDs, order and XYZ positions. The native rock-field example compares a path mask with a localized edit under identical camera framing.

[Authored effect frame sequences](docs/authored-effect-sequences.md) compose explicit puff/ring poses and millisecond schedules into the existing atlas format, with preserved frame IDs/pivots, transparent one-shot endings and cancellation between stages.

[Feedback kits](docs/feedback-kits.md) pair an authored effect sequence with a synthesized, clip-free WAV cue per strong/subtle intensity, a reduced-motion still and declared onsets/concurrency in one content-addressed manifest.

The [selected-bundle adoption example](examples/selected-bundle/README.md) consumes the installed public package, verifies real recipe pixels and distribution provenance, and documents a clean consumer setup using the existing native generator.

[Native-ground tree appearances](docs/tree-appearances.md) derive explicit summer/autumn/winter foliage states from one accepted master, preserving bark, geometry and placement while supporting isolated material edits.

[Material appearance families](docs/material-appearances.md) derive dry/damp/wet-style states from one procedural material. Height and normal stay shared and verified, and only each state's color and roughness are rebuilt.

[Authored Wheat appearances](examples/wheat/README.md) provide bounded early/mature/harvested-looking static meshes, isolated leaf palettes and derived icons through the existing Blender, material and bundle contracts. [Corn appearances](examples/corn/README.md) reuse the same native authoring and selected-package path in the same bright-toy style (asset-tooling#355): a golden Wheat sheaf and a tall green Corn stalk with a big yellow cob and an orange tassel.

[Grass/soil corner tiles](docs/transition-tiles.md) provide a complete sixteen-piece 2D transition family, ordered edge ports, selected atlas bundles and independently checked pixel seams. [Field path tiles](docs/field-path-tiles.md) (#143) add the edge family a path network needs: ends, straights, bends, tees and a crossroads. They are textured, with patterns that repeat once per tile in world space, so tiles that agree on an edge continue each other's pixels. Turned pieces are redrawn with the world's furrows and light, mirroring is refused, and a typed manifest and component builds go with them.

[Modular fence pieces](docs/fence-kit.md) supply native end/straight/corner/tee GLBs, declared edge ports with quarter-turn rotation, and a reference layout evaluator for connection checks. The [fence and wall kit](docs/fence-wall-kit.md) (#143) builds rail fences and a stone wall in end, straight, corner, tee and cross pieces. Their ports share one cross-section with an identity, so every joint meets in the same edge loop with matching normals and UVs at any quarter turn. It has a typed manifest, component builds that keep the other pieces when one changes, and a review kit that render-engine draws.

[Weapon recipes](docs/weapon-recipes.md) author an original arming sword and heater shield in the [humanlike style](docs/style-humanlike.md), each with a `grip` node at its origin. The [humanoid-sockets-v1](docs/humanoid-sockets.md) descriptor attaches them to the Ranger's hands, back and hip.

For Maps' bounded, licensed real-world MVT/PMTiles candidates, see
[the Shortbread recipe](docs/maps-shortbread.md). Generation uses pinned local
inputs and the existing asset receipts; ordinary tests use a tiny owned fixture.
