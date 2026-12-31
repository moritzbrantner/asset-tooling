# Toy people

Cartoon people for the zoo, the farm and raid-defense: the rolling release `toy-people`. Forty of them are ready to use, their clothes, hair and tools come apart to make others, and they play the [humanoid animation kit](humanoid-animations.md)'s clips on proportions of their own.

![Everybody](../review/toy-people/people.jpg)

```sh
ASSET_TOOLING_BLENDER=<blender> ASSET_TOOLING_KTX=<ktx> bun scripts/build-toy-people.ts --out <directory>
```

See them move, change their colours and fill a park on [the Toy people page](https://moritzbrantner.github.io/asset-tooling/toy-people/).

## What is in the release

`toy-people.kit.tar` is a `gltf-resources-v1` bundle ([asset bundles](asset-bundles.md)). The same entries are single meshopt GLBs beside it, listed in `toy-people.index.json`. Every GLB names the one atlas, `tex-<hash>.ktx2`, as a file beside it.

| Entry | What | Download |
| --- | --- | --- |
| `toy-people.person.<id>/default`, `/lod1`, `/lod2` | one person, dressed: one skinned mesh, one material | 32 to 45, 20 to 30, 15 to 20 kB |
| `toy-people.clips.<skeleton>/everyday`, `/work`, `/raid` | the clips of a skeleton (`adult`, `broad`, `child`), no mesh | 115 to 365 kB |
| `toy-people.props/default`, `/lod1`, `/lod2` | the tools and loads, a node each | 110 to 140 kB |
| `toy-people.wardrobe/<build>`, `/<build>-lod1`, `/<build>-lod2` | all parts of a build, a mesh each, for [dressing people yourself](#dressing-people-yourself) | 350 to 550 kB |
| the atlas | 2048 × 1024, ETC1S | 183 kB |

`everyday` of each skeleton carries its `animation-catalogue` and its `humanoid-sockets`. The first person carries the kit's descriptor, `toy-people`: the people with their parts, colours, skeleton, clips and triangles, the colour slots, a palette and the tools.

A game loads only what it shows. The zoo's 23 people, close and far, with the everyday and work clips of all three skeletons, the tools and the atlas are 3.4 MB; the farm's share is 2.6 MB and raid-defense's as much.

Metres, +Y up, facing +Z, the figure's left at +X, the origin on the ground between the feet. A grown-up is about 1.6 m tall, a child 1.05 m. The clips are in place; the game moves the figure.

## People

The `role` in the descriptor says what they are for. Each has a `walk` and an `idle` that suit them, and a `tool`.

| Role | Ids (`toy-people.person.<id>`) |
| --- | --- |
| `visitor` | `visitor-mum`, `visitor-dad`, `visitor-girl`, `visitor-boy`, `visitor-grandma`, `visitor-grandpa`, `visitor-student`, `visitor-tourist`, `visitor-woman`, `visitor-runner`, `visitor-beard`, `visitor-teen`, `visitor-uncle`, `visitor-schoolboy` |
| `keeper`, `janitor`, `mechanic`, `vendor` | `keeper-woman`, `keeper-man`, `keeper-old`, `janitor-man`, `janitor-woman`, `mechanic-woman`, `mechanic-man`, `vendor-woman`, `vendor-man` |
| `farmer` | `farm-woman`, `farm-man`, `farm-grandma`, `farm-grandpa`, `farm-girl`, `farm-boy`, `farm-hand` |
| `worker` | `worker-man`, `worker-woman`, `settler-man`, `settler-woman` |
| `raider` | `raider-bandit`, `raider-torch`, `raider-archer`, `raider-shield`, `raider-brute`, `raider-chief` |

A person's `scale` is already in their file. A game that needs a speed or a height multiplies by it.

![Beside the zoo's animals](../review/toy-people/zoo.jpg)

![Faces](../review/toy-people/faces.jpg)

## Using them

### One person

```ts
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx2);
const [person, moves, catalogue] = await Promise.all([
  loader.loadAsync("toy-people.person.farm-woman.default.glb"), loader.loadAsync("toy-people.clips.adult.work.glb"),
  fetch("toy-people.clips.adult.everyday.animation-catalogue.json").then((r) => r.json()),
]);
const mixer = new THREE.AnimationMixer(person.scene);
mixer.clipAction(THREE.AnimationClip.findByName(moves.animations, "Hoe")).play();
```

Take the clips of the person's own `skeleton`: `child` for the children, `broad` for the wide ones, `adult` for everybody else. A second copy of a person is `SkeletonUtils.clone(person.scene)`.

**Walking.** `travel.metresPerSecond` in the catalogue is the speed the clip's feet go at on that skeleton. Play it at `timeScale = speed / (metresPerSecond * scale)`, where `scale` is how large the game draws the person, and the feet stay where they are planted. Children have a rate of their own.

**Eyes.** `Blink` keys nothing but the joint `eyes`, so play it beside any other clip, from another moment for everybody. `Death` and `Death_Forward` shut the eyes themselves: stop `Blink` first.

**Tools.** A clip's `props` name the tool and its socket, for example `{ item: "hoe", socket: "hand_r.staff" }`. Put a clone of that node of `toy-people.props` under the socket's `joint` with the socket's `translation`, `rotation` and, for a child, `scale`. `ground.cart` is no socket: the cart and the wheelbarrow stand at the figure's own origin and go along with it. Turn a `balloon` upright yourself, it floats.

Every tool's handle runs along +Y with its working side along +Z. Other tools of the same kind fit the same clip: a rake for a broom, a pickaxe for an axe, a bucket for a watering can.

**Material.** Every file has its own copy of the one material. Give the meshes the first one's, so the atlas is on the GPU once:

```ts
person.scene.traverse((o) => { if (o.isMesh) { shared ??= o.material; o.material = shared; } });
```

### Other colours

A vertex belongs to a slot: skin, hands (gloves), hair, top, trim, bottom, shoes, over, overtrim, hat, hatband or bag. `_SLOT` (`_slot` in three.js) holds its number in the descriptor's `slots`; slot 0 keeps its colour (eyes, soles, buckles). The atlas only darkens and patterns what the vertex colour says, so writing the colour is all there is to it:

```ts
const slot = geometry.getAttribute("_slot"), colour = geometry.getAttribute("color"), paint = new THREE.Color("#4d8fd1"), top = slots.indexOf("top");
for (let i = 0; i < slot.count; i += 1) if (slot.getX(i) === top) colour.setXYZ(i, paint.r, paint.g, paint.b);
```

Change `hands` with `skin` unless the person wears gloves. The descriptor's `palette` has colours that go together.

### A crowd

[`src/browser/toy-crowd.ts`](../src/browser/toy-crowd.ts) draws any number of one person in one draw call. It needs only three.js and its `WebGLRenderer`, so take the file into the game.

- `bakePoses(person.scene, clips)` writes the joints of the clips into a texture at 15 frames a second. Do it once per skeleton, with a person as it was loaded.
- `new ToyCrowd(person.scene, poses, capacity)` makes one instanced mesh. `set(i, { position, yaw, scale, clip, began, pace })` has figure `i` play a clip, `place` moves it on, `dress(i, colours)` gives it other colours, `update(seconds)` is the clock.
- Give everybody another `began` and a `pace` a few per cent apart, and nobody is in step.

The page's park is 300 people of 30 models from `lod1`, half a million triangles with shadows, in 61 draw calls. It ran at 71 to 77 frames a second at 1920 × 1080 in headless Chrome on an RTX 3060 Ti while another program used the GPU, so that is a lower bound.

Up to some thirty people, plain `SkinnedMesh` clones with a mixer each are simpler and can blend between clips. A figure of `ToyCrowd` changes its clip at once.

### Levels of detail

`lod1` has 40 per cent of the triangles, `lod2` 20 per cent; both keep the outline, the face and the colours. `lod1` is enough from 9 m and `lod2` from 26 m, for a person drawn at their own size with a 60° field of view. A game that draws them smaller divides by its scale: the zoo's people are about 0.45 units tall, so its park camera needs `lod2` only.

![The three levels](../review/toy-people/levels.jpg)

## Clips

The names are the kit's own. The child has all everyday clips and the lighter work.

| Family | Clips |
| --- | --- |
| `everyday` | `Idle`, `Idle_Shift`, `Idle_Look`, `Idle_Hips`, `Idle_Rail`, `Walk`, `Walk_Casual`, `Walk_Happy`, `Walk_Old`, `Walk_Brisk`, `Jog`, `Run`, `Flee`, `Wave`, `Point`, `Cheer`, `Cheer_Jump`, `Clap`, `Laugh`, `Talk`, `Talk_Explain`, `Nod`, `Shake_Head`, `Shrug`, `Sit_Down`, `Sit`, `Sit_Talk`, `Stand_Up`, `Eat`, `Drink`, `Eat_Sit`, `Drink_Sit`, `Take_Photo`, `Read_Map`, `Blink` |
| `work` | `Sweep`, `Hammer`, `Hammer_Bench`, `Repair`, `Carry`, `Carry_Walk`, `Bucket_Walk`, `Lift`, `Push_Cart`, `Wheelbarrow`, `Water`, `Hoe`, `Rake`, `Dig`, `Sow`, `Plant`, `Harvest`, `Pick_Low`, `Feed`, `Pet`, `Pet_Low`, `Milk`, `Chop`, `Mine`, `Use`, `Pick_Up` |
| `raid` | `Guard`, `March`, `Attack`, `Attack_Side`, `Attack_Heavy`, `Hack`, `Throw`, `Shield_Up`, `Bow_Ready`, `Bow_Draw`, `Bow_Aim`, `Bow_Shoot`, `Loot`, `Hit`, `Stunned`, `Death`, `Death_Forward` |

![Clips](../review/toy-people/clips.jpg)

The catalogue says how long each is, whether it loops, how fast it goes, when its feet stand and when the hammer falls ([its format](humanoid-animations.md#the-catalogue)). For a seat, use `anchors.seatHeightMeters`.

[`src/toy-people-clips.ts`](../src/toy-people-clips.ts) names the humanoid clip behind each. [`src/toy-people-fit.ts`](../src/toy-people-fit.ts) puts it on the toys: `retargetClip` turns the joints and stands the feet, and what is left is what a big head and mittens need.

- **Hands and head.** A hand near the recorded head goes to the same place about the toy's own head, told in that head's size. Eating and drinking hands go to the mouth, a camera to the eyes. After that no palm and no forearm stays inside the head or the trunk.
- **Both fists on one shaft.** The second fist follows the first.
- **Looking up.** The chin is lifted some degrees, since these people are seen from above, and a person bent low lifts the head clear of the ground.
- **Ground.** Somebody who lies has the neck lifted, so the head does not sink in.

The build refuses a clip whose planted foot slides by more than 15 mm, whose feet go at another speed than it says, or that does not close.

## Dressing people yourself

`toy-people.wardrobe/<build>` holds every part of a build as a mesh of its name on the build's skeleton, with white slots. A person is one each of `head.*`, `brows.*`, `hands`, `top.*`, `bottom.*` and `shoes.*`, with `hair.*`, `beard.*`, `face.glasses`, `hat.*`, `over.*` and `bag.*` as wanted. The descriptor lists each person's `parts`, which are recipes to vary.

- Under a hat take the flat hair, `hair.<style>.hat`.
- `over.*` lies outside `top.*`: `over.dungarees` with a bottom of the same colour, `over.coat` below a jacket or a tunic, `over.belt` last.
- Colour the slots, then join the meshes with `mergeGeometries` from three.js and make one `SkinnedMesh` on the shared skeleton.

`builds` are `woman`, `man`, `slim`, `elder` (all on `adult`), `broad` and `child`.

## The atlas

Eight faces and 24 cells of cloth, straw, wood, leather and metal, drawn from formulas by [`toy_people_atlas.py`](../adapters/blender/toy_people_atlas.py). It is greyscale but for the faces, and multiplies the vertex colour. There is no normal map: these are smooth toys beside the zoo's [flat-coloured animals](https://github.com/moenarch-games/zoo/blob/main/kits/zoo-animals.md), and a normal map would add only bytes.

## Build

[`toy_people.py`](../adapters/blender/toy_people.py) lays the parts in Blender, original work without imported meshes. Rings of points run along the bones ([`toy_people_shapes.py`](../adapters/blender/toy_people_shapes.py)), with three round each elbow and knee. A shoulder and a hip are balls inside the trunk, as a jointed doll's are, so they cannot collapse. A coarser level leaves out the rings marked for it and takes fewer sides, so its wireframe is as clean.

Joint names and axes are the shared humanoid's ([`toyRig`](../src/toy-people.ts)), less the fingers, which are a mitten (`middle_01`, `middle_02`) and a thumb, and with `eyes`.

The clips come from [`assets/authored/toy-people/motions.glb`](../assets/authored/toy-people/), a pick from the humanoid kit made by [`scripts/pick-toy-people-motions.ts`](../scripts/pick-toy-people-motions.ts), so the build needs no network and not that kit's hours. Run the script again to take over improved clips.

- **A new person** is an entry of [`src/toy-people-cast.ts`](../src/toy-people-cast.ts).
- **A new garment or hairstyle** is a function in [`toy_people_wardrobe.py`](../adapters/blender/toy_people_wardrobe.py), a tool one in [`toy_people_props.py`](../adapters/blender/toy_people_props.py).
- **A new clip** is a line of `TOY_CLIPS`. If the pick lacks its source, run the script above.

The people have 1,600 to 2,350 triangles close up, the chief 2,600: 1,500 for the head, the hands and plain clothes, 150 for short hair, and the rest is hats, beards, bags and what they wear over it.

## The page

[`src/toy-people-page.ts`](../src/toy-people-page.ts) copies the release's downloads into the site and [`src/browser/toy-people.ts`](../src/browser/toy-people.ts) shows them. `?person=<id>&clip=<name>` opens one, `?park` the crowd. Locally: `ASSET_TOOLING_ANIMATION_KITS=<directory with toy-people/> bun run pages:build`.
