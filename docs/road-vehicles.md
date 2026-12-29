# Road vehicles

Cars, a van, a taxi, a lorry, a bus and people on bicycles for games that look down on traffic, first of all [Green Wave](https://github.com/moenarch-games/greenwave), built to the [kit standard](kit-standard.md). It is one rolling release, `road-vehicles` (`road-vehicles.kit.tar`): 48 pieces on one opaque material and a 128 px atlas of plain paints. The recipe is [`road_vehicles.py`](../adapters/blender/road_vehicles.py); it uses the mesh and occlusion tools of [`railway_kit.py`](../adapters/blender/railway_kit.py).

![Every vehicle, and in front of it what is drawn of it from afar](../review/road-vehicles/vehicles.jpg)

## Sources

Both are CC0 and catalogued whole, so that a later kit can use the rest of them:

- **[Free Low Poly Vehicles Pack](https://opengameart.org/content/free-low-poly-vehicles-pack)** by Rgsdev (Raphael Gonçalves), `opengameart.free-low-poly-vehicles-pack`: all motor vehicles. It also has police cars, an ambulance, a fire engine, a pickup and sports cars.
- **[LowPoly Public Transport](https://opengameart.org/content/lowpoly-public-transport)** by Quaternius, `opengameart.lowpoly-public-transport`: the bicycle.

The recipe turns a source into the kit's frame, brings it to real measures (the pack's cars are wider and higher than real ones), and takes it apart. The riders are made here.

## Build

```sh
git lfs pull --include="assets/canonical/opengameart.free-low-poly-vehicles-pack/**,assets/canonical/opengameart.lowpoly-public-transport/**"
ASSET_TOOLING_BLENDER=<blender> bun scripts/build-road-vehicles.ts [--textures full|half] --out <directory>
```

## Pieces

Each key is `road.<piece>`. Metres, +Y up; **+X** is ahead, **+Z** the right. The origin is on the ground under the middle of a vehicle.

| Piece | What it is |
| --- | --- |
| `<name>.paint` | the painted body, white, for the game to tint |
| `<name>.trim` | glass, lamps, bumpers, plates and mirrors in their own colours |
| `<name>.far` | the whole vehicle in 36 to 122 triangles, to be tinted, for when it is smaller than about fifty pixels |
| `wheel.car`, `wheel.heavy`, `wheel.bicycle` | a wheel about its hub, its outer face to +Z |
| `cyclist.trim-a`, `-b`, `-c` | bicycle, head and hands of three riders: with a helmet, grey-haired, with a backpack |
| `cyclist.coat` | back and sleeves, for the game to tint |
| `cyclist.legs-00` to `-11` | hips, legs, shoes and cranks at twelve steps of one turn |
| `cyclist.far` | rider and bicycle as one shape |
| `lamp` | a ball a metre across, to be scaled and drawn shining where a lamp is on |

`<name>` is `small`, `saloon`, `estate`, `suv`, `taxi`, `van`, `bus`, `tractor` or `trailer`.

The descriptor (`road-vehicles-descriptor`, on the first piece) says for each `.trim`:

- `wheels`: where a wheel stands (`at`), its `radius` and whether it `steers`. Scale the wheel piece by `radius` over its own, and turn it half round on the left.
- `lamps`: the middles of `tail-left`, `tail-right`, `head-left` and `head-right`. Indicators fit beside them.
- `coupling`, on the tractor: where the trailer's origin lies. Tractor and trailer make a lorry of eleven metres.

## Motion

- **Wheels** turn by the way gone over their radius.
- **A body** follows its front axle: keep the point under the rear axle, and in every picture pull it after the front one at the wheelbase's distance. The rear then cuts corners as on a road, and the angle between the body and the road's heading is how far the front wheels steer. The trailer follows its coupling the same way.
- **Legs**: a turn of the cranks is about 4.6 m of way; draw the step it has got to. At 5 m/s that is 65 turns a minute.

## Style

A player looks from 60 m to a few kilometres. So a vehicle is told by its outline, its glass and its colour, panels are plain, and there is no texture but the paints. Pieces are not baked [high to low](high-to-low.md): at the closest camera a pixel covers 2 to 4 cm. Occlusion ships in `COLOR_0`. The bodies have no levels between full detail and `.far`, because at 600 to 1,150 triangles a car is cheaper than the switch would be to look at.

The riders, behind; their wireframe, in the middle; and their coarser level, in front. A rider with the bicycle has 1,932 triangles (2,028 with the backpack): head, hands and frame 1,048, coat 184, legs 340 and two wheels of 180. The coarser level has about 900, and `cyclist.far` 116.

![Three riders with their wireframe and their coarser level](../review/road-vehicles/cyclists.jpg)
