# Toy zoo scenery

This is the build recipe for Zoo's scenery outside the park fence ([#357](https://github.com/moritzbrantner/asset-tooling/issues/357), consumer [zoo#59](https://github.com/moritzbrantner/zoo/issues/59) slice S2 and [zoo#86](https://github.com/moritzbrantner/zoo/issues/86)). The owner answer of 2026-10-24 on zoo#59 is:

- **Format:** a small, flat-colour, toy-style set in the [`farm-structures`](farm-structures.md) format, loaded through 3d-lab's existing untextured `three-d-renderer/static-glb` adapter with no 3d-lab change.
- **Source:** a reproducible procedural Blender recipe, [`adapters/blender/zoo_scenery.py`](../adapters/blender/zoo_scenery.py). It uses no imported meshes, no third-party assets and no textures.
- **Release:** one rolling release, `zoo-scenery` (Atlas Decision 7.1.5), never a numbered one.

## Build

```sh
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-zoo-scenery.ts --out <directory>
```

[`scripts/build-zoo-scenery.ts`](../scripts/build-zoo-scenery.ts) runs `external.blender.script@1` once per piece and checks each GLB through `scene.import.gltf@2` with no validator exceptions. It writes:

- `<directory>/bundle/`: a `static-glb-png-v1` package (`asset.bundle@1`) of self-contained GLBs;
- `<directory>/zoo-scenery.tar` and `.sha256`: the packed package;
- `<directory>/zoo-scenery.descriptor.json`: the measured descriptor;
- `<directory>/export.ref.json` and `lineage.json`.

The build takes about fifteen seconds and needs no network, no LFS payloads and no GPU. A rebuild packs the same tar bytes. Snap Blender can only read and write under `$HOME`, so set `TMPDIR` to a directory there.

`zoo_scenery.build(kind, variant, collection, location)` also runs in a live Blender session, for example through the Blender MCP, to look at the pieces or lay out a review scene.

## Pieces

The logical keys are `tree.mesh`, `bush.mesh`, `grass.mesh` and `rock.mesh`. `tree.mesh` and `rock.mesh` have three variants each; the others have one. The acacia, grass tuft and boulder were added for Zoo's habitat dressing ([#359](https://github.com/moritzbrantner/asset-tooling/issues/359)), and the flat slab completes the rounded, angular and flat rock family ([#132](https://github.com/moritzbrantner/asset-tooling/issues/132)).

| Key / variant | Triangles | Visual W × D × H (m) |
| --- | --- | --- |
| `tree.mesh` / `round` | 368 | 0.830 × 0.760 × 1.510 |
| `tree.mesh` / `pine` | 420 | 0.838 × 0.838 × 1.510 |
| `tree.mesh` / `acacia` | 258 | 1.089 × 0.972 × 1.280 |
| `bush.mesh` / `round` | 416 | 0.850 × 0.631 × 0.465 |
| `grass.mesh` / `tuft` | 15 | 0.258 × 0.276 × 0.230 |
| `rock.mesh` / `round` | 148 | 0.717 × 0.521 × 0.320 |
| `rock.mesh` / `boulder` | 68 | 0.743 × 0.544 × 0.500 |
| `rock.mesh` / `flat` | 92 | 0.937 × 0.679 × 0.171 |
| `fence.mesh` / `wood` | 88 | 1.000 × 0.092 × 0.550 |
| `fence.mesh` / `steel` | 208 | 1.000 × 0.062 × 1.000 |
| `fence.mesh` / `boundary` | 160 | 1.000 × 0.212 × 0.600 |
| `fence.mesh` / `post-wood` | 32 | 0.080 × 0.092 × 0.550 |
| `fence.mesh` / `post-steel` | 32 | 0.050 × 0.062 × 1.000 |
| `fence.mesh` / `post-boundary` | 32 | 0.120 × 0.212 × 0.600 |
| `fence.mesh` / `end-wood` | 48 | 0.546 × 0.092 × 0.550 |
| `fence.mesh` / `straight-wood` | 64 | 1.000 × 0.092 × 0.550 |
| `fence.mesh` / `corner-wood` | 64 | 0.546 × 0.546 × 0.550 |
| `fence.mesh` / `tee-wood` | 80 | 1.000 × 0.546 × 0.550 |
| `fence.mesh` / `cross-wood` | 96 | 1.000 × 1.000 × 0.550 |
| `fence.mesh` / `end-steel` | 94 | 0.531 × 0.062 × 1.000 |
| `fence.mesh` / `straight-steel` | 156 | 1.000 × 0.062 × 1.000 |
| `fence.mesh` / `corner-steel` | 156 | 0.531 × 0.531 × 1.000 |
| `fence.mesh` / `tee-steel` | 218 | 1.000 × 0.531 × 1.000 |
| `fence.mesh` / `cross-steel` | 280 | 1.000 × 1.000 × 1.000 |
| `fence.mesh` / `end-boundary` | 76 | 0.566 × 0.212 × 0.600 |
| `fence.mesh` / `straight-boundary` | 120 | 1.000 × 0.212 × 0.600 |
| `fence.mesh` / `corner-boundary` | 120 | 0.606 × 0.606 × 0.600 |
| `fence.mesh` / `tee-boundary` | 164 | 1.000 × 0.606 × 0.600 |
| `fence.mesh` / `cross-boundary` | 208 | 1.000 × 1.000 × 0.600 |
| `gate.mesh` / `service` | 168 | 0.980 × 0.100 × 0.655 |
| `bench.mesh` / `park` | 156 | 0.720 × 0.290 × 0.400 |
| `sign.mesh` / `education` | 60 | 0.560 × 0.110 × 0.685 |
| `sign.mesh` / `post` | 44 | 0.420 × 0.085 × 0.700 |
| `pond.mesh` / `edge` | 168 | 0.962 × 0.243 × 0.115 |
| `pond.mesh` / `corner` | 84 | 0.233 × 0.255 × 0.110 |
| `pond.mesh` / `reeds` | 53 | 0.286 × 0.254 × 0.396 |
| `arch.mesh` / `entrance` | 292 | 1.000 × 0.340 × 1.860 |
| `planter.mesh` / `small` | 376 | 0.410 × 0.410 × 0.885 |
| `planter.mesh` / `large` | 596 | 0.920 × 0.360 × 0.420 |
| `bin.mesh` / `park` | 336 | 0.330 × 0.330 × 0.545 |
| `frontage.mesh` / `wall` | 76 | 1.000 × 0.420 × 1.040 |
| `frontage.mesh` / `corner` | 208 | 0.780 × 0.780 × 1.385 |
| `frontage.mesh` / `ticket` | 212 | 1.000 × 0.764 × 1.320 |
| `frontage.mesh` / `kiosk` | 444 | 1.000 × 0.843 × 1.170 |

The numbers are from the builds of 2026-10-24, for the park pieces of 2026-11-12 and for the junction and plaza pieces of 2026-12-23; the descriptor carries the measured values of each build. The whole tar is about 456 KB.

- **`tree` / `round`:** a tapered brown trunk with a small root flare, 0.8 m tall, under a chunky crown of three leaf balls, the top one lighter.
- **`tree` / `pine`:** a short trunk under three stacked, rounded dark-green cones (the middle one lighter) and a small ball tip.
- **`bush` / `round`:** three overlapping flat-bottomed leaf domes, one lighter, with four red berries.
- **`tree` / `acacia`:** a thin trunk, 0.12 m across at the base, that forks once at 0.75 m into two leaning branches under a flat, umbrella-shaped crown of drier olive green, about 1.1 m across and 0.3 m thick, with a lighter pad on top. The crown overhangs the 1 m tile a little; the trunk stands on it. It replaces Zoo's code-built acacia (trunk 1 m, crown 1.1 m across) in the savanna habitats.
- **`grass` / `tuft`:** five open, three-sided leaf-green spikes, one upright and four leaning outwards. It is the lightest piece because Zoo repeats it the most.
- **`rock` / `round`:** a lumpy grey boulder with a lighter pebble beside it. The lumpiness is a fixed analytic function, not noise.
- **`rock` / `boulder`:** a taller, more angular six-sided grey boulder with a flat top and a lighter chip beside it.
- **`rock` / `flat`:** a low, wide seven-sided slab with a bevelled rim, tilted 5° so it doesn't read as a paving tile, and a thin lighter chip beside it. It is the widest rock and lower than the grass tuft, for stepping stones, pond edges and the ground between boulders.

### Park pieces

The park pieces ([#625](https://github.com/moritzbrantner/asset-tooling/issues/625), consumer [zoo#190](https://github.com/moenarch-games/zoo/issues/190)) replace Zoo's code-built habitat fences, park boundary, service gates, benches, signs and pond edges. Their keys are `fence.mesh`, `gate.mesh`, `bench.mesh`, `sign.mesh` and `pond.mesh`. Zoo still draws its own previews, highlights, badges and glyphs over them.

- **Fence segments** (`wood`, `steel`, `boundary`) span exactly one 1 m tile edge along X, from x = −0.5 to 0.5, centred on the edge. Each one carries **half a post at each end**, so neighbouring segments share one whole post and two segments meeting at a corner close it. Zoo turns them by 90° for east and west edges.
  - `wood`: two warm-brown rails at about 0.2 and 0.42 m, between square posts with pointed caps, 0.55 m tall.
  - `steel`: grey galvanised low, mid and top rails with nine thin vertical bars between them, 1 m tall. The bars are opaque but thin, so the animals stay visible through the fence.
  - `boundary`: the park perimeter, a 0.2 m stone wall with a lighter coping under a hedge-green railing with four balusters, between stone posts with lighter caps, 0.6 m tall.
- **Full posts** (`post-wood`, `post-steel`, `post-boundary`) are the whole post of each fence, for the open end of a run. Two segments already close a turned corner on their own, so these are optional.
- **`gate` / `service`:** a keeper gate that takes one segment's place: two wooden posts under a lintel and a closed leaf of dark planks with two ledges, a diagonal brace and steel hinges, 0.98 m wide and 0.655 m tall.
- **`bench` / `park`:** three seat slats and two back slats in wood on dark metal side frames, 0.72 × 0.29 × 0.4 m, facing +Z.
- **`sign` / `education`:** a plain cream board, about 0.47 × 0.25 m in a dark wooden frame, on two posts under a small top rail at 0.685 m, facing +Z.
- **`sign` / `post`:** a small signpost with a plain yellow 0.42 × 0.24 m board, its top at 0.7 m, facing +Z.
- **`pond` / `edge`:** four rounded rim stones, grey and lighter grey, along one water-tile edge, centred on that edge, at most 0.115 m tall.
- **`pond` / `corner`:** a rim stone and a small pebble, about 0.25 m across, that close an outer corner.
- **`pond` / `reeds`:** five open three-sided reed blades and two cattails on thin stalks, about 0.29 m across and 0.4 m tall, for dressing the water at a seeded, bounded density.

### Fence junctions

The segments above leave a gap or a doubled post where habitat boundaries meet. The junction pieces ([#1301](https://github.com/moritzbrantner/asset-tooling/issues/1301), consumer [zoo#258](https://github.com/moenarch-games/zoo/issues/258)) replace a run of segments with real corners, tees and crosses. Each style has five: `end-<style>`, `straight-<style>`, `corner-<style>`, `tee-<style>` and `cross-<style>`. They follow the ports of the [fence and wall kit](fence-wall-kit.md#the-connection-description) on a 1 m cell.

**Placing them.** A piece stands on a tile **corner**, and each arm reaches half way along one tile edge. For every tile corner, collect the edges at it that carry a fence, then take the piece and the quarter turn whose ports match:

| Piece | Ports at turn 0 | Use |
| --- | --- | --- |
| `end` | east | one fenced edge: an open end, or the post beside a gate |
| `straight` | east, west | a run passing through |
| `corner` | east, north | a habitat's corner |
| `tee` | east, north, west | a boundary meeting another |
| `cross` | all four | four habitats meeting |

East is +X, north −Z, west −X and south +Z. A turn is a counter-clockwise quarter turn about +Y (yaw +90°), which takes east to north. The descriptor repeats the ports at turn 0 in each piece's `piece.ports`, beside `piece.style` and `piece.junction`. In TypeScript, `fenceWallPorts(piece, turns)` and `evaluateFenceWallLayout` ([`src/fence-wall-recipe.ts`](../src/fence-wall-recipe.ts)) evaluate the same table; pass the style as the profile.

- **Service gate.** The gate still takes one tile edge, centred on it. Leave that edge out when picking the pieces at its two corners: a gate in a straight run stands between two `end` pieces, whose posts meet the gate's own posts and stay clear of its leaf. A corner with no fenced edge takes the full post.
- **Same fence as the segments.** Rails, walls, bars and balusters have the segments' sections, heights, spacing and colours, so a finished run looks the same as before. Posts are the segments' too, except that the boundary's corner, tee and cross stand on a square 0.2 m post instead of the 0.12 × 0.2 m one. The cap overhangs its post by 6 mm on all four sides.
- **Don't join a segment to a junction piece.** A segment runs from corner to corner and carries its own half posts, a junction arm ends in the middle of an edge.
- **Ports.** A port is open: it has no face on its plane, so a piece on its own shows into its rails. In the steel fence the port cuts the edge's middle bar in half, and the two pieces each carry one half. Points on a port plane, as (across, up) in metres, with ± both sides:
  - `wood`: rails ±0.0225 at 0.17, 0.23 and at 0.39, 0.45;
  - `steel`: rails ±0.016 at 0.062, 0.098, at 0.492, 0.528 and at 0.922, 0.958; the bar ±0.008 at 0.08, 0.94;
  - `boundary`: wall ±0.075 at 0, 0.2; coping ±0.085 at 0.2, 0.235; rails ±0.02 at 0.318, 0.362 and at 0.528, 0.572.

### Visitor plaza

The plaza pieces ([#1302](https://github.com/moritzbrantner/asset-tooling/issues/1302), consumer [zoo#252](https://github.com/moenarch-games/zoo/issues/252)) are Zoo's second scenery theme: cream walls, terracotta roofs, dark green and gold, the colours of Zoo's own code-built entrance gate, with clipped greenery instead of the savanna's loose shapes. The theme reuses `bench` / `park` and both signs from the park pieces.

![A small plaza at Zoo's default camera angle](../review/zoo-scenery/plaza.jpg)

- **`arch` / `entrance`:** two pillars at the tile's left and right edges under a dark green round arch, with a blank gold-framed board on top that shows on both sides. Guests walk through along Z; the clear opening is 0.58 m wide and 1.1 m tall at its sides (`piece.opening`), with the arch above it.
- **`planter` / `small`:** a round terracotta tub with a two-ball topiary.
- **`planter` / `large`:** a cream stone trough along X with three clipped mounds and seven pink and gold flowers. Troughs on neighbouring tiles leave 8 cm between them.
- **`bin` / `park`:** a round dark green litter bin with a gold band and a domed lid.
- **`frontage` / `wall`:** a plain wall on a stone plinth under a low terracotta roof, with two pilasters on each face.
- **`frontage` / `corner`:** a square pier under a pyramid roof with a short arm to the east and one to the north.
- **`frontage` / `ticket`:** a ticket booth under a gable: a window over a counter and a blank gold board on the front (+Z), a staff door on the back.
- **`frontage` / `kiosk`:** a snack kiosk: an open hatch with jars on the counter under a striped awning on the front (+Z), a staff door on the back and a flat roof.

**Snapping.** Each piece stands on one tile, with its origin at the tile's centre, and turns by quarter turns. A frontage run follows the tiles' **centre line**, not their edges like a fence: every module ends at x = −0.5 and 0.5 (the corner at its east and north arms) in the same section, symmetric about that line, so any two modules on neighbouring tiles meet flush. `piece.ports` lists those sides at turn 0, with the compass and turns of the [fence junctions](#fence-junctions). The arch's pillars reach the same two sides, so it stands in a run as well. The ends are closed, so a module also stands on its own and a run needs no end piece. Points of the end section, as (across, up) in metres: plinth ±0.15 at 0 and 0.12; wall ±0.13 at 0.12 and 0.82; cornice ±0.16 at 0.82 and 0.88; roof ±0.21 at 0.88 and 0.91, and its ridge at 1.04.

## Look and materials

- The natural pieces are lathes of a rounded profile with 3 to 12 segments, smooth-shaded with sharp edges above 48°, so they read as chunky toy miniatures at the park camera. A lathe may lean (the acacia's branches, the grass and reed blades); any vertex that would dip below the ground is set on it. The fences, gate, bench and signs are flat-shaded blocks, and the pond stones and reeds reuse the lathes.
- Plain colours only, one `zoo-<name>` material per colour: `trunk`, `leaf`, `leaf-light`, `pine`, `pine-light`, `bush`, `bush-light`, `berry`, `rock`, `rock-light`, `acacia`, `acacia-light`, and for the park pieces `wood`, `wood-dark`, `steel`, `iron` (the bench frames), `hedge`, `board`, `sign-yellow`, `reed` and `cattail`; the stone parts reuse `rock` and `rock-light`. The visitor plaza adds `plaza-wall`, `plaza-trim`, `plaza-roof`, `plaza-green`, `plaza-gold`, `glass` (opaque), `soil` and `flower-pink`. The palette follows Zoo's code-built scenery in `apps/web/src/park-scene.ts`, a touch brighter. There are no textures and no vertex colours; every material is opaque and factor-only.
- Each piece is one mesh node, `zoo.<kind>.<variant>.mesh`, under an empty root `zoo.<kind>.<variant>`.
- **Determinism:** there is no randomness; the geometry is built in a fixed order.
- **Shared with Raid Defense:** the [`raid-forest`](https://github.com/moenarch-games/raid-defense/blob/main/kits/raid-forest.md) kit has its own copy of this recipe and places its `round` and `pine` trees on its forest tiles, so a change here does not reach those tiles.

## Conventions

- **Units and axes:** metres, one Zoo tile is 1 m, +Y up, right-handed, front +Z. The natural pieces are nearly round, so Zoo may turn and scale them freely. Fence, gate and pond-edge pieces run along X on the tile edge and are turned only by multiples of 90°; benches, signs, the ticket booth and the kiosk face +Z. Its default camera looks from yaw −38°, pitch 46°.
- **Origin:** the centre of the 1 × 1 footprint on the ground (y = 0). For a fence junction piece that is the tile corner it stands on. Zoo's current code-built scenery is placed at the tile point with a per-instance scale of 0.75 to 1.6, which these pieces take as they are.

## Descriptor `zoo-scenery-descriptor-v3`

The descriptor is canonical JSON next to the tar, and [`schemas/zoo-scenery-descriptor-v3.schema.json`](../schemas/zoo-scenery-descriptor-v3.schema.json) is its schema. Version 2 added the park roles to the `role` enum and version 3 the visitor plaza roles; the older schemas stay as published.

| Field | Meaning |
| --- | --- |
| `schema`, `units`, `tile`, `up`, `facing`, `handedness`, `origin` | `"zoo-scenery-descriptor-v3"`, `"metre"`, `1`, `"+Y"`, `"+Z"`, `"right"`, `"footprint-ground-center"` |
| `footprint` | `{ "width": 1, "depth": 1 }`: the tile every piece stands on; only the acacia's crown overhangs it |
| `assets[]` | Each has `key`, `variant`, `role` (`tree`, `bush`, `grass`, `rock`, `fence`, `gate`, `bench`, `sign`, `pond`, `arch`, `planter`, `bin` or `frontage`), `triangles`, the measured `visual` size and `bounds`, and the recipe's `piece` observations. |

## Consumer use

Zoo downloads the rolling `zoo-scenery` release, pins it by the tar's SHA-256 and verifies it at build time with `bun scripts/pack-asset-bundle.ts --verify zoo-scenery.tar --ref export.ref.json` ([asset-bundles.md](asset-bundles.md#release-distribution-and-consumer-pinning)). It then replaces its procedural trees, bushes and rocks outside the fence (`apps/web/src/park-scene.ts::sceneryNodes`) with the package entries, and its code-built fences, gates, benches, signs and pond edges with the park pieces (zoo#190). CI publishes it when a change to its recipe merges ([Publishing a rolling release](../README.md#publishing-a-rolling-release)).

## Review images

`review/zoo-scenery/game.jpg` shows the park pieces from Zoo's default camera (yaw −38°, pitch 46°) beside the existing scenery: a wood habitat with a service gate, a steel habitat, a boundary run, a bench, both signs and a pond with rim stones and reeds. `close.jpg` is a close-up of the gate, the education sign, the bench and the boundary.

`junctions.jpg` shows the junction pieces from the same camera angle: four wood habitats and four steel ones meeting in a cross, with tees and corners round them and a service gate each, and a boundary run with two corners, a tee and ends. `junctions-close.jpg` is the steel cross, a tee, a corner and the gate from nearer by. Both are EEVEE renders of `zoo_scenery.build` in Blender, not captures of Zoo.

![Habitat corners, tees and crosses at Zoo's default camera angle](../review/zoo-scenery/junctions.jpg)

`plaza.jpg` ([above](#visitor-plaza)) shows the visitor plaza from the same camera angle: the arch between a ticket booth and a kiosk, walls and two corners, planters, bins, the bench and the education sign, with savanna pieces around it for comparison. It is an EEVEE render of `zoo_scenery.build` too.

## Tests

`test/blender/kits/zoo-scenery.test.ts` runs in the hosted `blender-script` job. It checks:

- the tar and the package verify, and each entry is a self-contained GLB;
- each GLB has no textures, skins, animations or morph targets, and every material is opaque;
- the descriptor conforms to the schema;
- each piece stands on y = 0, centred on its footprint, fits one tile (the acacia within 1.2 m) and has fewer than 1,000 triangles, and each natural piece is at least 0.5 m wide (the grass tuft 0.2 m);
- trees are taller than bushes, bushes taller than the standing rocks and those taller than grass; the grass tuft has the fewest triangles and the acacia a wide, flat crown;
- the rocks have distinct silhouettes: height to width rises from the flat slab through the round rock to the boulder, and the slab is the widest;
- each park piece has its size range and a triangle budget near the round rock's; fence segments and the pond edge span x −0.5 to 0.5, and each full post is as tall as its fence;
- the junction pieces declare the fence-wall kit's ports, are as tall as their segment, and leave a gate's edge clear on every side without a port;
- every joint of every fence style, each piece and turn against each facing neighbour and turn (576 per style, 1,728 in all), meets in the same points with the same materials and normals. No piece has a face on a port plane, and the port points equal the sections listed above. The check is [`test/fence-ports.ts`](../test/fence-ports.ts), shared with the fence-wall kit's own test;
- each plaza piece has its size range and triangle budget, every frontage module ends in the section listed above on each side it declares a port and on no other, and the arch's opening is clear;
- an independent rebuild packs the same tar.

Without `BLENDER_TESTS=1` and `ASSET_TOOLING_BLENDER` it skips.

## Not covered here

- the owner's visual acceptance in the real Zoo park (zoo#59, zoo#190);
- publishing the `zoo-scenery` release;
- the Zoo side: pinning the release and replacing its code-built scenery and park pieces (zoo#59 S2, zoo#190), and choosing a junction piece per tile corner (zoo#258).
