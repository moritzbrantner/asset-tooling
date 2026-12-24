# Zoo HUD icon style candidates

Two styles for Zoo's build toolbar and top bar, each drawing the same eight icons, for the owner to choose from ([#1296](https://github.com/moritzbrantner/asset-tooling/issues/1296)). The owner picked A on 2026-12-24, and it became the [`zoo-hud`](../../docs/zoo-hud.md) release. This is review material and is never published.

| Candidate | Sheet | Look | Strength | Weakness |
| --- | --- | --- | --- | --- |
| A, `painted-toy/` | [sheet](painted-toy.jpg) | Bright toy-like objects with a thick dark outline, transparent background | Matches Zoo's rounded, colourful 3D props; larger drawing, because there is no tile | The dark outline is faint on the dark green buttons, so the fill colours carry the shape |
| B, `trail-sign/` | [sheet](trail-sign.jpg) | One cream pictogram on a wooden park sign | One calm look with the same contrast on every button | The board takes space, so the drawing is smaller; every icon has the same outer shape and brown |

[`overview.jpg`](overview.jpg) shows both 1:1 at 32 and 48 px on Zoo's button green, on its yellow selected button, and without colour.

![Both candidates at 32 and 48 px on Zoo's HUD colours](overview.jpg)

[`phone.jpg`](phone.jpg) puts them in a mock of the HUD at phone width (390 px, drawn at double density) beside today's symbols. The mock, [`phone.html`](phone.html), copies the rules of Zoo's `styles.css` and `mobile.css` of 2026-12-23. It is not a capture of the running game. The icons are 32 px, where today's symbols are 17 px, and they fit the 48 px buttons. Money and guest icons beside the numbers are new. The faded tools have no candidate icon yet.

![Today's symbols and both candidates in a phone-width mock of Zoo's HUD](phone.jpg)

The SVGs are original artwork for this repository. After editing one, rebuild the sheets with `bun scripts/icon-style-review.ts --review review/zoo-hud-icon-styles --work .artifacts/zoo-hud-icon-styles` ([Comparing styles](../../docs/icon-kits.md#comparing-styles)).
