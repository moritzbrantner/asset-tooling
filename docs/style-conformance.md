# Style conformance check

[#994](https://github.com/moritzbrantner/asset-tooling/issues/994) scores every shipped kit entry against Greyhaven's art direction (mmorpg `docs/ART_DIRECTION.md`, Atlas 6.3.i1727, mmorpg #1727) and ranks what fits worst, so the roll-out of the new look starts from a list instead of a review of every asset by hand. It is a planning snapshot, not a gate: nothing fails on it, and fixes follow as their own kit issues ([kit standard](kit-standard.md#one-issue-one-kit)).

```sh
bun scripts/style-conformance.ts --cache <dir> --fetch   # writes review/style-conformance/
```

`--fetch` brings each rolling release's tar into `<dir>/<release>/` (`gh release download`, again whenever its SHA-256 differs from the live asset's digest) and unpacks it beside; without it the check reads what is already there. `--releases a,b` limits the run, `--thresholds <json>` scores with another data file and `--out` writes elsewhere. Every `releases/<name>.json` is in scope except the ones the thresholds exclude. The check is read-only: it holds one entry's LOD0 document at a time and decodes one albedo at a time at a small mip level. The full run (879 entries in 58 releases) took about 4 minutes and peaked at about 330 MB.

## Output

[`review/style-conformance/`](../review/style-conformance/report.md) holds the latest run:

- `scorecard.json` (`style-conformance-v1`): the releases with their tar SHA-256s, the thresholds' SHA-256, the ranking, and per entry its class, LOD0 triangles, levels, textures, every material's role and measures, each criterion's score and reason.
- `report.md`: the worst 50 Greyhaven entries with an albedo thumbnail each (the main textured material over grey, or an untextured entry's material colours as bands), the per-kit and per-class means.
- `thumbs/`: those thumbnails (PNG, Git LFS like every PNG under `review/`).

## Criteria

Each criterion scores 0 (conforms) to 1 (far off). An entry's score is their weighted sum (weights in the thresholds), and the ranking orders by it. Per-material criteria are weighted by each material's share of LOD0's triangles.

| Criterion | Method |
| --- | --- |
| Palette and values | The albedo (base colour texture times the linear factor and vertex colour, in glTF's linear maths) in OKLCh. Each texel weighs the LOD0 surface its UVs cover, so atlas padding and unused swatches count for nothing. Per material role: the share of surface above the role's chroma limit, the share of chromatic surface more than 30° from every guide swatch the role may use, the share of near-black or near-white surface, and the mean lightness against the role's band. The worst of the four counts. |
| Texture noise | Over the used texels of the albedo at its 256 px mip (what a player sees at play distance), the RMS of OKLab lightness and of a/b chroma minus a 5×5 wrapping box blur. Speckle also counts when that lightness detail is visible (RMS at least 0.02) and holds more of the albedo's contrast than the role allows; this tells fine noise from large shapes of the same contrast. |
| Triangles | LOD0 triangles against the guide's per-class budget: 0 at or under it, 1 at twice it. Characters have no number yet (the humanoid LOD review, mmorpg #1468, sets it), so they are reported but not scored. |
| Textures | Every texture LOD0 uses: KTX2, power-of-two, at most 2048 px (normal maps 1024 px). A third per problem. |
| LOD chain | The [#960 policy](levels-of-detail.md#kit-lod-policy): no levels at all scores 1. Otherwise each missing mesh level (lod1 to lod3, ground cover one), each level keeping more than half of the one before, a chain not declared in the descriptor's `lodChain` (tiers and switches), and the problems `checkLodChain` finds in a declared chain add up. Pieces of at most 300 triangles need none. |
| Normal maps | The share of surface whose material role the class wants a normal map on (rock, modular and hero pieces, props: every role; trees: bark) that has none. |

**Classes** come from the guide's budget table: character, creature, tree, bush, rock, small prop, modular piece, hero object, ground cover, interactable, terrain material and effect, by rules on `<release>/<key>`, else by the measured rig. **Roles** (leaf, bark, stone, ground, wood, metal, prop, creature) come from material and texture names, else the key, else the class. Characters, dyed and painted accents, flowers and effects are exempt from palette and noise, since their colour is meant to stand out; characters' equipment and interactables skip the palette too. Creatures are judged on chroma and lightness only, not hue (pink pigs and red-brown foxes are natural). Other games' kits (shooter, zoo) are scored on triangles, textures and levels only.

## Thresholds

Every number and rule lives in one data file, [`src/style-conformance-greyhaven.json`](../src/style-conformance-greyhaven.json): scope, the guide's swatches, the analysis parameters, role rules and limits, class rules and budgets, the LOD policy's weights and the criterion weights. Each section carries a note. The first values come from the guide (swatches, budget table, texture limits, #960) and from the distribution of the first run (noise and detail allowances sit above most shipped textures, so they flag outliers). Tune them there and rerun; the scorecard records the thresholds' hash.

## Limits

- The palette compares albedo with the guide's frame colours by hue family and chroma, not by lightness, because the frame adds the light. It does not render the frame; the lighting and grade can still move a borderline asset either way.
- Roles come from names. A shared atlas named after its main content (the pines' needle atlas also carries dead litter) needs a `byKey` rule.
- Vertex colours are averaged per triangle; textured materials use the mean vertex colour of the triangles covering each texel. `KHR_texture_transform` is not applied (no shipped bundle uses it).
- A material's noise is measured only on its textured albedo; untextured materials have none.

## First run (2026-12-08)

879 entries in 58 releases (788 in Greyhaven scope, 50 releases). The [report](../review/style-conformance/report.md) has the ranking; in short:

- **Stone too warm or saturated:** the crag, limestone-rock and shrine kits' stone sits above the guide's "never saturated" stone (chroma above 0.035 on most of the surface), and the crag outcrops, limestone outcrops and shrine pieces are also over their triangle budgets without full chains.
- **Speckle:** the procedural grass, the pines' needles (sapling, litter) and the terrain's grass and path carry most of their contrast as fine detail.
- **Flat-coloured props:** settlement props (pottery, beehive skeps, loom) and the farm structures (pure-white walls) use saturated or extreme flat colours without normal maps or levels.
- **Levels:** creatures and characters have no levels (the #960 slices for creatures and characters), and most static kits miss lod3 and the declared `lodChain`. The shrine kit's altar, shells and silt drift still ship one level each.
