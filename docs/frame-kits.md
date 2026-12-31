# Frame kits

A frame set is the part of a HUD skin that CSS cannot draw: 9-slice borders for panels, buttons and tabs as hand-editable SVGs, plus the colours that go with them. It ships in the release of the [icon set](icon-kits.md) with the same name.

```sh
bun scripts/build-icon-kit.ts --set assets/icon-sets/<set> --frames assets/frame-sets/<set> --out <directory>
```

The code is [`src/frame-kit.ts`](../src/frame-kit.ts). It knows no skin by name. [`zoo-hud`](https://github.com/moenarch-games/zoo/blob/main/kits/zoo-hud.md) in the zoo is the first one.

## The manifest

`frame-set.json` lies beside the SVGs:

```json
{
  "schema": "frame-set-v1",
  "set": "zoo-hud",
  "provenance": "Original artwork for this repository.",
  "scales": [1, 2, 3],
  "tokens": { "--primary": "#2f7a66", "--primary-foreground": "#fdf8e6" },
  "frames": [
    { "id": "button", "source": "button.svg", "slice": [14, 14, 16, 14], "inset": [4, 4, 7, 4] }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `set` | The icon set's name. |
| `provenance` | As in an icon set. Only original or CC0 artwork is allowed. |
| `scales` | Pixels per SVG unit of each PNG. One SVG unit is one CSS pixel, so `2` is for a double-density phone. |
| `tokens` | CSS custom properties and their colours, lowercase `#rrggbb`. Use the token names of `@moritzbrantner/ui`. The build doesn't know that list. |
| `frames[].slice` | Where the corners end, as top, right, bottom, left in SVG units. Everything between them stretches. |
| `frames[].inset` | How far content stays from each edge, in the same order. It is smaller than the slice where a corner reaches further in than the straight border. |

The SVGs follow the [icon rules](icon-kits.md#the-svg-sources), except that a frame need not be square and has no accent.

**The build refuses a frame that would show a seam.** Between the slices, every row and every column must be one colour in the direction it stretches. Lines along an edge are fine; a leaf, a peg or the end of a rounded corner must lie inside the slice. The check runs on the rendered pixels at each scale.

## Output

These files join the icon kit's. They are not in its tar.

| File | Content |
| --- | --- |
| `<set>.frame-<id>.svg` | The source, byte for byte. |
| `<set>.frame-<id>-<scale>x.png` | The frame at that scale, straight-alpha sRGB. |
| `<set>.frames.json` | Size, slice, inset and files of every frame, each with its sha256 ([schema](../schemas/frame-kit-descriptor-v1.schema.json)). |
| `<set>.tokens.json` | The `tokens` object. |

## Using a frame

```css
.button {
  border: solid transparent;
  border-width: 4px 4px 7px 4px; /* inset */
  border-image: url("zoo-hud.frame-button.svg") 14 14 16 14 fill / 14px 14px 16px 14px stretch; /* slice, twice */
}
```

With a PNG, multiply the first slice by its scale and leave the lengths in `px`: `url("zoo-hud.frame-button-2x.png") 28 28 32 28 fill / 14px 14px 16px 14px stretch`. An element should be at least as large as its slices together (28 × 30 px here); below that the browser shrinks the corners.

`<set>.tokens.json` goes straight into the theme helper of `@moritzbrantner/ui`:

```tsx
<div data-ui-theme="custom" style={createUiTheme(tokens)}>
```

## Tests

`bun test test/frame-kit.test.ts` covers the builder.
