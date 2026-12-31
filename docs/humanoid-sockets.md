# humanoid-sockets-v2 and humanoid-item-v2

A `humanoid-sockets-v2` descriptor declares the attachment frames of one humanoid character. It ships with the character bundle. Weapons, shields and other items are separate bundle entries that a consumer parents to the character at runtime (owner answer Q3 on [#113](https://github.com/moritzbrantner/asset-tooling/issues/113)). Each item entry ships a `humanoid-item-v2` descriptor with its roles and named attach frames ([#264](https://github.com/moritzbrantner/asset-tooling/issues/264)), and optionally its levels of detail (#467; v2 adds them to `humanoid-item-v1`). Games keep loadouts, equip legality, combat reach and blocking regions. A socket only says where an item frame sits.

```json
{
  "schema": "humanoid-sockets-v2",
  "character": "humanoid.ranger.male",
  "unit": "meter",
  "axes": "right-handed-y-up",
  "sockets": [
    {"id": "hand_r.weapon", "joint": "hand_r",
     "translation": [-0.0365, 0.0839, -0.0043], "rotation": [0.415728, 0.576917, 0.446029, 0.543503],
     "attachFrame": "grip", "accepts": ["one-hand-weapon"], "mirror": "hand_l.weapon"}
  ]
}
```

- **`joint`** names a joint of the character's skin. Joint names in this rig are UE-style: `hand_r`, `hand_l`, `spine_03`, `pelvis` and so on.
- **`translation`, `rotation` (x, y, z, w) and optional `scale`** form the socket's local transform in that joint's glTF frame, in metres. The item frame the socket holds is placed at `jointWorld × T × R × S`.
- **`attachFrame`** names the item frame that lands on the socket, for example `grip`, `grip.offhand` or `strap`. Each socket names its own frame, so one two-handed sword can be held by `grip` in `hand_r.weapon` while a consumer uses its `grip.offhand` frame as the IK target for the other hand.
- **`accepts`** lists the item roles the socket takes. The recipes declare `one-hand-weapon` (`sword.arming`, `dagger.blackened`, `mace.flanged`), `staff` (`staff.bone`, `staff.gilded`, `staff.gnarled`, `staff.crystal`), `shield` (`shield.heater`), `book` (`book.tome`, #379), `throwing-knife` (`throwing-knife`, #467), `flask` (`venom-flask` and `blasting-bomb`, #467), `bow`, `arrow`, `quiver` and `armor` (headwear).
- **`mirror`** (optional) names the counterpart socket on the other side, for example `hand_r.weapon` ↔ `hand_l.weapon`. A left-handed character then uses the same loadout data through the mirrored sockets. Both sockets of a pair must name each other, hold the same frame and accept the same roles.
- **`id`** is `<joint-ish>.<purpose>`, for example `hand_l.shield` or `back.stowed`, and is unique within the descriptor.

```json
{
  "schema": "humanoid-item-v2",
  "item": "equipment.sword.arming",
  "unit": "meter",
  "axes": "right-handed-y-up",
  "roles": ["one-hand-weapon"],
  "frames": [{"name": "grip", "translation": [0, 0, 0], "rotation": [0, 0, 0, 1]}]
}
```

- **`roles`** are the roles the item can fill. A socket can hold the item when it accepts one of them.
- **`frames`** are named transforms in the item's glTF scene frame. A socket holding frame `F` puts the item's scene root at `jointWorld × socket × inverse(F)`. Every recipe GLB's origin is its grip frame (the `grip` node, see [style-humanlike.md](style-humanlike.md#conventions)), so the recipe items declare one identity `grip` frame. A consumer can then parent the scene root under the joint with exactly the socket's TRS. Hair entries are described by the appearance descriptor instead and attach by their scene root.

[`schemas/humanoid-sockets-v2.schema.json`](../schemas/humanoid-sockets-v2.schema.json) and [`schemas/humanoid-item-v2.schema.json`](../schemas/humanoid-item-v2.schema.json) are the JSON schemas. Ranger builds before #467 shipped `humanoid-item-v1` descriptors ([`schemas/humanoid-item-v1.schema.json`](../schemas/humanoid-item-v1.schema.json)), which are v2 descriptors without levels apart from the schema name. Published Ranger releases keep the `humanoid-sockets-v1` descriptors they shipped. In those, a top-level `"attachFrame": "grip"` applies to every socket. `asset-tooling/humanoid/sockets` provides the following helpers:

- `validateHumanoidSocketDescriptor(value, {joints})` rejects the following:
  - unknown fields;
  - joints that are not in `joints`, for example a skin's joint names;
  - duplicate ids;
  - non-finite or out-of-range values, non-unit quaternions and non-positive scales;
  - empty or duplicate roles;
  - malformed frame names;
  - one-sided mirror pairs, and pairs that differ in frame or roles.
- `validateHumanoidItemDescriptor(value)` checks an item descriptor in the same way and also rejects duplicate frame names.
- `createHumanoidSocketDescriptor` and `createHumanoidItemDescriptor` build validated descriptors in canonical field order.
- `humanoidSocketsAccepting` lists the sockets that accept a role.
- `humanoidSocketMirror` returns a socket's mirrored counterpart.
- `humanoidSocketMatrix` and `humanoidItemFrameMatrix` return column-major 4 × 4 matrices.
- `humanoidAttachmentMatrix(socket, item)` returns `socket × inverse(frame)`: the item root's transform in the joint frame. It throws when the item has none of the socket's roles, or lacks the socket's frame.

The Ranger bundle attaches each equipment entry's descriptor as `humanoid-item` (`rangerItemDescriptor` in `scripts/build-ranger-character.ts`). The sword, shield, bow, arrow, quiver and headwear entries each get one.

### Item levels of detail

An item entry with levels of detail (#467: the throwables) ships them as bundle variants of the entry (`default`, `lod1`, `lod2`) in the same frame. Its `default` descriptor then carries the optional `lodSelection` and `lods` fields together, in the [#457 screen-size format](https://github.com/moenarch-games/kit-nature/blob/main/kits/greyhaven-nature.md#lod-metadata):

```json
"lodSelection": {"metric": "projected-bounding-sphere-height-fraction", "rule": "...", "referenceFovYDegrees": 60},
"lods": {"boundingSphere": {"center": [0, 0.03, 0], "radius": 0.0825}, "levels": [
  {"variant": "default", "triangles": 798, "minScreenSize": 0.03, "referenceMaxDistance": 4.76},
  {"variant": "lod1", "triangles": 384, "minScreenSize": 0.012, "referenceMaxDistance": 11.91},
  {"variant": "lod2", "triangles": 222, "minScreenSize": 0, "referenceMaxDistance": null}]}
```

Use the first level whose `minScreenSize` is at most the bounding sphere's projected diameter over the viewport height, `radius / (distance × tan(fovY / 2))`. The last level's `minScreenSize` is 0. `validateHumanoidItemDescriptor` checks that both fields are present or absent together, that the variants are unique, and that `minScreenSize` falls level by level to 0. Items without levels omit both fields.

## Ranger sockets

[`assets/descriptors/humanoid.ranger.male.sockets.json`](../assets/descriptors/humanoid.ranger.male.sockets.json) is the descriptor for `humanoid.ranger.male` ([humanoid-ranger.md](humanoid-ranger.md)). The Ranger bundle ships it as the `humanoid-sockets` attachment of the character entry, next to the equipment entries. The numbered releases keep the descriptors they shipped. The recipe no longer rebuilds them (Atlas Decision 7.1.5).

| Socket | Joint | Accepts | Placement |
| --- | --- | --- | --- |
| `hand_r.weapon` | `hand_r` | `one-hand-weapon`, `throwing-knife`, `flask`, `crank` | The grip centre is in the palm, 3 cm below the knuckle plane and 80 % of the way from the hand joint to the knuckles. The grip runs along the knuckle line and the blade leaves the fist on the thumb side. The edges point along the fingers, and the flats face the palm and the back of the hand. |
| `hand_l.shield` | `hand_l` | `shield`, `book` | The handle centre is at the same grip point of the left hand. The face points out of the back of the hand and the top toward the thumb, so the point hangs below the little finger and the forearm crosses the board. The Arcanist's tome is carried the same way (#379). |
| `hand_l.weapon` | `hand_l` | `one-hand-weapon`, `throwing-knife`, `flask`, `crank` | The left-handed mirror of `hand_r.weapon` (`mirror` pair, #264). A throwing knife or flask drawn from the belt is held here too (#418), and the crossbow's crank handle on the reload (`Grip_Crank_L`, #419). |
| `hand_r.shield` | `hand_r` | `shield`, `book` | The left-handed mirror of `hand_l.shield` (`mirror` pair, #264). |
| `back.stowed` | `spine_03` | `shield` | The shield is centred between the shoulder blades, face out and point down. |
| `hip_l.stowed`, `hip_r.stowed` | `pelvis` | `one-hand-weapon` | The hilt is at the front left hip, with the flats facing outward and the blade running down and back. `hip_r.stowed` (#418) is its mirror at the right hip (`mirror` pair), where the Rogue sheathes its second dagger. |
| `belt.throwable` | `pelvis` | `throwing-knife`, `flask` | Where knives, flasks and bombs hang until a throw draws them (#418): the front right of the belt, just below the belt line. The item stands upright in its own frame (#470): +Y (the cork, the fuse, the knife's handle) points up, leaning 20° toward the figure's right like a sheathed knife, and +Z points out of the belt. At `drawSeconds` the hand's grip origin is this socket's origin, but the hand holds the item in its own draw frame (turned 45° out of the belt), so the item turns as it moves from the belt into `hand_r.weapon`. |
| `hand_r.staff`, `hand_l.staff` | `hand_r`, `hand_l` | `staff` | A mirrored pair (#372) at the weapon grip point. The shaft rises from the palm past the wrist, turned 34° from the forearm line toward the thumb side and leaning out of the back of the hand (`STAFF_GRIP`), so in the hanging-arm `Idle_Loop` the staff stands nearly upright beside the leg with its foot just above the ground. In the sword clips it swings orb first. +Z faces the back of the hand. |
| `hand_r.crossbow`, `hand_l.crossbow` | `hand_r`, `hand_l` | `crossbow` | A mirrored pair (#389) at the weapon grip point. The stock (+Z, the bolt's flight) runs along the knuckle line out of the thumb side of the fist, like a sword's grip, and the top of the stock (+Y) faces the fingertips, away from the wrist (#419; it faced the wrist before): the hand holds the stock from below, the forearm hangs under it and the fingers curl over it, so at the shoulder the elbow drops. The crossbow clips (#419) carry it in both hands at the hip and aim it from the right shoulder; `hand_l.crossbow` is also the left hand's grip on the fore-stock there. |
| `hand_r.carry`, `hand_l.carry` | `hand_r`, `hand_l` | `carried` | A mirrored pair (#687) for hanging items (the lantern, bucket, basket and tankard) at the weapon grip point, the handle (+Y) along the knuckle line as for `hand_r.weapon`. `hand_r.carry` is `hand_r.weapon`'s frame. `hand_l.carry` is `hand_l.weapon` turned 180° about +Y, the true mirror for an item symmetric about its XY plane, so the body (+X) hangs below the fist in either hand where `hand_l.weapon` raises it (#679). On the figure it is `hand_r.carry` reflected across the body's YZ plane with +Z flipped, so its quaternion is not `hand_r.carry`'s with y and z negated, as the weapon pair's is (mmorpg#804; `test/humanoid-sockets.test.ts` checks the reflection on both figures). The grip point and handle axis are the weapon sockets', so play `Grip_Weapon_R` and `Grip_Weapon_L`. |
| `chest.carry` | `spine_03` | `load` | A two-handed load (#705: a crate or a sack) held against the chest. The origin is the middle of the load's face against the chest, 0.12 m below and 0.15 m ahead of the joint's rest position (`CHEST_CARRY`), +Y up and +Z out of the chest; the frame is upright at rest, so it leans with the chest. `Carry_Idle_Loop` and `Carry_Walk_Loop` hold the sides of a 0.36 × 0.26 × 0.26 m crate there (`raid.load`); give a load item its `grip` frame at the middle of that face. The [humanoid-equipment kit](humanoid-equipment.md#held-items) ships six loads for it (#735). `deriveChestCarrySocket` derives it for either figure. |

| Socket | Translation (before → after) | Rotation x, y, z, w (before → after) |
| --- | --- | --- |
| `hand_r.weapon` | `[-0.035, 0.09, -0.005]` → `[-0.0365, 0.0839, -0.0043]` | `[0.298837, 0.640856, 0.298837, 0.640856]` → `[0.415728, 0.576917, 0.446029, 0.543503]` |
| `hand_l.shield` | `[0.03, 0.085, -0.005]` → `[0.0365, 0.0839, -0.0043]` | `[0.707107, 0, -0.707107, 0]` → `[0.415728, -0.576917, -0.446029, 0.543503]` |

### Archery sockets

The descriptor declares four archery sockets (#113 bow slice).

| Socket | Joint | Accepts | Placement |
| --- | --- | --- | --- |
| `hand_l.bow` | `hand_l` | `bow` | The riser sits at the grip point of the left hand. The limbs (+Y) run along the knuckle line and the arrow direction (+Z) along the fingers. |
| `hand_r.arrow` | `hand_r` | `arrow` | The nock sits at the grip point of the right hand, and the shaft (+Z) runs along the knuckle line toward the index finger. |
| `back.quiver` | `spine_03` | `quiver` | The quiver sits on the back with its mouth over the right shoulder, from the rest-pose world intent: centre `[-0.07, 1.3, -0.22]`, mouth along `[-0.35, 1, 0]`, back against the body. |
| `back.bow.stowed` | `spine_03` | `bow` | The bow is slung diagonally across the back outside the quiver, its upper limb over the left shoulder and its string toward the body: centre `[0.02, 1.22, -0.3]`, limbs along `[0.75, 1, 0]`. |

`stowedSocket` in `examples/weapons/derive-sockets.ts` converts such a rest-pose world intent into the joint's frame. The held and stowed archery socket sheets are attached to the `humanoid-ranger-male-v7` release.

### Armour sockets

The descriptor declares one `<joint>.armor` socket for each joint that a rigid [armour piece](armor-recipes.md) rides: `head.armor`, `spine_03.armor`, `pelvis.armor`, and the `clavicle`, `upperarm`, `lowerarm`, `hand`, `thigh`, `calf` and `foot` sockets on both sides. Each accepts the role `armor`. The Ranger's [headwear entries](humanoid-ranger.md) (#336) also ride `head.armor`. Armour is fitted in the character's rest model space, so each socket is the inverse of its joint's rest-world transform, like `head.hair` (`deriveArmorSockets` in `examples/weapons/derive-sockets.ts`). The female descriptor declares the same sockets, derived from her own rig.

### How the hand sockets are derived

The first hand sockets (numbered releases v2 and v3) were tuned for a hanging arm. The blade leaned 40° toward the fingers so that it looked right at rest, and the shield's vertical axis followed the forearm. In the combat clips, the sword then pointed sideways at hip height in `Sword_Idle`, and the shield lay on its side in the `Idle_Shield_Loop` guard. The current hand sockets are not tuned for any pose. [`examples/weapons/derive-sockets.ts`](../examples/weapons/derive-sockets.ts) derives them from the rig's rest pose in each hand joint's own frame:

```sh
bun examples/weapons/derive-sockets.ts            # writes assets/descriptors/humanoid.ranger.male.sockets.json
bun examples/weapons/derive-sockets.ts --check    # exits 1 if the committed file differs
bun examples/weapons/derive-sockets.ts --rig <rig.gltf> --out <sockets.json> --weapon-hand l
```

1. **Hand frame.** From the rest positions of `index_01`, `middle_01`, `ring_01`, `pinky_01` and `thumb_03`, expressed in the `hand_*` joint frame, the script takes three directions:
   - **fingers:** the direction from the hand joint to `middle_01`;
   - **knuckle line:** the direction from `pinky_01` to `index_01`, which points toward the thumb side;
   - **palm normal:** the direction perpendicular to both, on the side where the thumb tip lies.

   For the Ranger the fingers run along +Y and the knuckle line along +Z, leaning about 15° toward the fingers. The palm faces −X on the right hand and +X on the left.
2. **Grip point.** The grip point is 80 % of the way from the hand joint to the knuckle centroid, then 3 cm toward the palm (`GRIP` in the script). That is where a fist's finger rings close around a grip.
3. **One-hand weapon.** In the weapon's grip frame ([weapon-recipes.md](weapon-recipes.md)), +Y runs along the knuckle line, +Z (the flats) faces the back of the hand, and +X = Y × Z (the edges) runs along the fingers. A closed fist holds a grip along its knuckle line. In UAL1's fist poses, the circle centres of the curled fingers lie on a line within 1° of the knuckle line. That is why the blade leans with the knuckle line, not 40°.
4. **Shield.** The handle centre is at the shield hand's grip point. +Z (the face) points out of the back of the hand, +Y (the top) points along the knuckle line toward the thumb, and +X = Y × Z. In the `Idle_Shield_Loop` guard, the fist is held thumb up in front of the chest, so the shield stands upright with its face forward and its point down. The forearm crosses the board as on enarmes.
5. **Output.** The script writes both handednesses of the hand sockets as mirror pairs (`deriveMirroredHandSockets`), followed by the unchanged stowed sockets of `RANGER_STOWED_SOCKETS`, validates the descriptor against the rig's skin joints, and writes it in the committed layout. Translations are rounded to 0.1 mm and quaternions to six decimals. `deriveHandSockets(gltf, {weaponHand})` and `handFrame(worlds, side)` take any rig with UE-style `hand_*`, `*_01_*` and `thumb_03_*` joint names. `--weapon-hand l` derives `hand_l.weapon` and `hand_r.shield` for a left-handed character.
6. **Staff sockets (#372).** A staff along the knuckle line would stick out forward like a lance from the hanging arm of `Idle_Loop`, the clip the imported characters stand in. So `deriveStaffSockets` is the one hand socket chosen for a pose: from the same grip point, the shaft runs `-fingers·cos 34° + knuckles·sin 34° − 0.15·palm` (`STAFF_GRIP`), which stands it upright beside the leg in the idle, the walk and the cast hold. It was picked by eye on the live Ranger at 6 m and 12 m.

`test/humanoid-sockets.test.ts` checks the following:

- the derived axes of the committed sockets;
- that the derivation does not depend on where the rig is placed in the world;
- that the script reproduces the committed file byte for byte from the canonical `Male_Ranger.gltf` (skipped without Git LFS);

The sockets were checked visually in Blender with `examples/weapons/socket-sheets.py` (or `bun examples/weapons/build.ts --sheets <default.gltf>`). The script does the following:

- It imports the bundle's `default.gltf` and recovers each glTF joint's world transform through the importer's bone correction.
- It places the weapon GLBs with the socket TRS.
- It renders front, side, back and close-up sheets at rest, at the middle of `Idle_Loop`, and at a quarter and the middle of `Walk_Loop`.
- `--poses=<clip>@<fraction>,…` renders other poses instead, one `sheet-<clip>-<percent>.png` per pose.

The per-pose findings for v4 are in [humanoid-ranger.md](humanoid-ranger.md#visual-check-of-the-v4-sockets).

Known limits:

- The Ranger's fingers keep their open rest pose because finger retargeting is #115. The fingers therefore lie along the grip and do not wrap it.
- The shield recipe's forearm strap sits 16 cm along the shield's +Y, because the recipe assumes the forearm runs along the shield's vertical axis. With the enarmes-style socket, the forearm crosses the board instead, so the strap floats beside the wrist behind the board. Only the back and close-up views show it. A strap placed for a crossing forearm is a weapon-recipe change.
- With a hanging arm (`Idle_Loop`, `Walk_Loop`), the shield's top tilts forward with the thumb, and the sword points forward from the hip.
- The stowed sockets are unchanged. During `Walk_Loop` the left hand brushes the stowed sword's hilt, and the shield's top corner comes close to the left pauldron.
- Two-handed poses are follow-up work.
