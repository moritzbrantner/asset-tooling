# Ability icon style candidates

Three styles for the mmorpg action bar, each drawing the same eight icons, for the owner to choose from ([#1294](https://github.com/moritzbrantner/asset-tooling/issues/1294)). This is review material. The chosen style becomes the full set in a later issue.

| Candidate | Sheet | Look | How it takes the ability's accent colour |
| --- | --- | --- | --- |
| A, `flat-two-tone/` | [sheet](flat-two-tone.jpg) | Two-tone silhouette on a dark rounded tile | The whole drawing and a light wash on the tile |
| B, `engraved-metal/` | [sheet](engraved-metal.jpg) | Steel, brass and enamel with dark engraved lines in a bevelled bronze frame | The enamel, feathers, fire and ice, and a glow behind the drawing |
| C, `bold-outline/` | [sheet](bold-outline.jpg) | Thick cream outline, transparent background | The fill inside the outline |

[`overview.jpg`](overview.jpg) shows all three above the four approved [Warden raster icons](../warden-icons/export-selection.json), 1:1 at 32, 48 and 64 px.

![All candidates and the Warden reference at 32, 48 and 64 px](overview.jpg)

[`game-bar.jpg`](game-bar.jpg) shows them in the real mmorpg action bar at 1920 × 1080, with the game's icons of today on top. It is a local mmorpg build of 2026-12-19 in its `greyhaven-downs` review scenario. The page's bar was filled with these eight abilities, all ready, because no class has all eight. Slots, key labels and the ready-state brightening are the game's own CSS.

![Today's icons and the three candidates in the mmorpg action bar](game-bar.jpg)

The SVGs are original artwork for this repository, drawn from generic shapes. The accents are those in mmorpg's `ability-presentation.ts`.

After editing an SVG, rebuild the sheets with the command in [Comparing styles](../../docs/icon-kits.md#comparing-styles). `game-bar.jpg` was captured by hand.
