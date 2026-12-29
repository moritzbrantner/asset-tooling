# Tidefall kit

Heroes, lane soldiers, towers, cores, an island and spell effects for Tidefall, a three-lane battle seen from 27 m above at an angle of 56 degrees. The game shows two teams, Tide (sea, blue) and Ember (fire, red), and everything that belongs to one has its colours and its own outline.

One rolling release, `tidefall-kit` (`tidefall-kit.kit.tar`), built to the [kit standard](kit-standard.md) with the exceptions [below](#where-it-departs-from-the-standard).

![The figures of both teams](../review/tidefall-kit/figures.jpg)
![Towers and cores: whole, broken, down](../review/tidefall-kit/buildings.jpg)
![In the game](../review/tidefall-kit/game.jpg)

## Build

```sh
git lfs pull --include="assets/canonical/quaternius.stylized-nature-megakit-standard.*/**"
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-tidefall-kit.ts --out <directory>
```

It takes about two minutes. It needs KTX-Software's `ktx` and, for the movements, the network: [`src/released-kit.ts`](../src/released-kit.ts) fetches the live [`humanoid-animations`](humanoid-animations.md) release and checks it against its checksum. `ASSET_TOOLING_HUMANOID_ANIMATIONS=<unpacked kit>` uses a local one.

| Recipe | Makes |
| --- | --- |
| [`tidefall_shapes.py`](../adapters/blender/tidefall_shapes.py) | what the others share: tubes, lathes, plates and cloth on named bones, the paint and its bake |
| [`tidefall_figures.py`](../adapters/blender/tidefall_figures.py) | `figure.<vale, orin, guard, archer>.<tide, ember>` |
| [`tidefall_structures.py`](../adapters/blender/tidefall_structures.py) | `building.<tower, core>.<tide, ember>` with their movements |
| [`tidefall_scenery.py`](../adapters/blender/tidefall_scenery.py) | `prop.*`, `nature.*`, `ground.*`, `effect.*` |

Keys are `tidefall-kit.<entry>`. Metres, +Y up, a figure looks along +Z.

## Figures

| Figure | Who | Triangles |
| --- | --- | --- |
| `vale` | a hunter with a bow as long as they are tall: pointed hood, long coat, forked cape, a scarf that flies | 3,360 |
| `orin` | a broad fighter who swings a ship's anchor: horned helm, braided beard, plates, a heavy cape | 4,070 |
| `guard` | the wave's shield: Tide's has a finned helm and a round shield, Ember's horns and a pointed one | 1,300 |
| `archer` | the wave's crossbow: Tide's hood falls back like a wave, Ember's stands up like a flame | 1,550 |

A figure is one low surface built along the shared humanoid's joints, with the head, the hands and the weapons large enough for the camera. Rivets, seams, faces, straps and strands are `detail` shapes that only the bake sees. The paint is baked into a colour map (1024 px for a hero, 512 for a soldier) and a tangent-space normal map of half that: the flat colour, darker creases, light on worn edges, lighter from above.

Joints beyond the shared ones: `cape_*`, `scarf_*`, `tail_*` and `beard_*` hang and are the game's to swing. `bow`, `string`, `limb_up`, `limb_low` and `arrow` are Vale's, `weapon` holds what is in the right hand, `shield` the guard's.

### Movements

`clips.<figure>` holds them, in place, for both teams. [`src/tidefall-clips.ts`](../src/tidefall-clips.ts) says which clips of the humanoid animation kit each is cut from, in which order, over which legs; then `retargetClip` fits it to the figure and the left hand is put back on the haft. The descriptor (`figures.<figure>.movements`) has each one's length, the speed its feet go at and `at`, the moment it hits or shoots.

| Figure | Movements |
| --- | --- |
| `vale` | `idle`, `run`, `shoot` (from one shot to drawn for the next), `pierce`, `blink-out`, `blink-in`, `mend`, `starfall`, `hit`, `death`, `respawn`, `victory` |
| `orin` | `idle`, `run`, `swing-a`, `swing-b`, `cleave`, `crash`, `mend`, `rupture`, `hit`, `death`, `respawn`, `victory` |
| `guard`, `archer` | `idle`, `run`, `swing-a` and `swing-b` or `shoot`, `hit`, `death`, `death-b`, `victory` |

## Buildings

A tower or a core is 18 to 29 blocks, each on its own joint. `idle` moves what floats or burns. `wound` breaks some blocks off: play it once when the building is half destroyed. `collapse` begins where `wound` ends and leaves the rubble lying. Both falls are Blender's rigid bodies, recorded onto the joints, so nothing is simulated in the game.

Tide's tower is a pale lighthouse whose three waves hold a drop of the sea; its core is a shell with a pearl. Ember's tower is a basalt brazier with iron tusks; its core is a crown of rock round a burning heart. `effect.dome` is the core's shield.

## Island

- `nature.*`: a tree, a pine, a flowering bush and three rocks of the CC0 [Stylized Nature MegaKit](greyhaven-starter-sources.md) by Quaternius, with fewer and larger leaf cards and smaller textures. Leaves and needles have materials of their own, which the game tints by season.
- `prop.*`: bridge, lanterns and banners for each team, ruins, crates, fence, mushrooms, reeds, lilies, stump, and what is shot (`arrow`, `bolt`, `shot`, `star`) or bursts out of the ground (`shard`). One painted atlas; what shines is a second material, `glow-<team>`.
- `ground.*`: grass, worn earth, paving and river bed, colour 512 px and normals 256 px, repeating every 4 m. The squares carry the textures; the game lays its own ground with them.
- `effect.*`: shapes of light with their opacity in `COLOR_0`, white for the game to tint, and three sprites for particles. The descriptor says how each lies.

## Where it departs from the standard

- **About thirty materials.** Every figure and building has its own atlas, because a team is told apart by its colours at once. A match draws each many times.
- **No levels of detail.** The camera keeps its distance, and everything is modelled for it.
- **Normals in tangent space on buildings**, not object space: their blocks turn on joints.

## Adding one

- Another hero: a function in `tidefall_figures.py` that returns its joints, low surface, `detail` and `glow`, an entry in `FIGURES`, its movements in `TIDEFALL_MOVEMENTS` and a triangle limit in the build script.
- Another movement: a line in `TIDEFALL_MOVEMENTS`. Look at it as motion before you keep it.
- Another prop: a function and a line in `PROPS`.

## Tests

[`test/blender/tidefall-kit`](../test/blender/tidefall-kit/tidefall-kit.test.ts) builds the kit and checks its budget, that both teams share their joints, that feet stay on the ground, and that buildings break and come down without going through it.
