# Stone grade

[#1000](https://github.com/moritzbrantner/asset-tooling/issues/1000): one colour grade for Greyhaven's stone, so the rock and ruin kits read as one stone family, as the bark regrade (#974) did for bark. The [style conformance check](style-conformance.md) found 41–100 % of the stone surface of the crag, limestone-rock and shrine kits above the art direction's stone chroma (OKLCh 0.035; mmorpg `docs/ART_DIRECTION.md`: stone is "warm grey in sun and cool grey in shade, never saturated", with no coloured speckle at play distance).

The grade is [`adapters/blender/stone_grade.py`](../adapters/blender/stone_grade.py), a declared recipe input (`grade`) of the kits that use it. It works in OKLab on linear RGB:

| Step | Value | Effect |
| --- | --- | --- |
| Lightness | untouched | value structure, joints, strata, streaks and large shapes stay |
| Speckle | a/b box-blurred over 1/128 of the texture edge (wrapping) | colour noise softens; lightness detail stays |
| Tint | a/b keeps 35 % of itself, the rest moves to the warm-stone hue (85°) at chroma 0.012 | every stone leans the same warm grey; moss still leans olive |
| Ceiling | chroma → 0.03 · tanh(C / 0.03) | nothing passes 0.035 |

Multipliers (vertex colours and tint textures over a graded texture) take the same grade without the tint and under half the ceiling (0.015), so their product with a graded texture stays under the limit.

| Kit | What goes through the grade |
| --- | --- |
| [Crag](https://github.com/moenarch-games/kit-nature/blob/main/kits/crag-kit.md) | the face texture (`rock_face_03`, graded in Blender and re-encoded before the KTX2 step), the `COLOR_0` moss, drift and streak multipliers, the macro texture, and the outcrops' baked colour atlas (the `outcrop-atlas` part of `crag.py` packs `cliff_outcrop.py`'s atlas with the grade) |
| [Limestone rocks](https://github.com/moenarch-games/kit-nature/blob/main/kits/limestone-rocks.md) | the baked colour atlas (`limestone_rocks.py`'s atlas step) |
| [Shrine](https://github.com/moenarch-games/mmorpg/blob/develop/kits/shrine-kit.md) | the generated limestone and cave-rock textures, the mortar, shell and barnacle colours and the algae and silt multipliers; the inlay, weed and light shaft keep their colour |

`cliff_outcrop.py` and `kit_common.py` stay unchanged, so the other kits that read them don't change. The baked outcrops' grass and gravel at the foot and crown go through the grade with the rock: they lean olive and earth but no longer match the terrain's grass chroma exactly.

`farm-structures` (the farmhouse and silo) is My Farm's bright toy set (Atlas Decision 1.2.2) and nothing in Greyhaven draws it, so the style check now scores it on geometry only instead of regrading it.
