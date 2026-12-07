# Beast hit reactions review (#945)

Strips of the wolf's, rat's, boar's, bear's, spider's and marsh lurker's `hit_flinch_left`, `hit_flinch_right`,
`hit_stagger` and `hit_knockback`, rendered in EEVEE under a sun in headless Blender 5.2.2 from the GLBs the
`greyhaven-wildlife` recipe builds on this branch. Each strip has three rows: from the beast's left side, three-quarter
from ahead (where its attacker stands) and the mmorpg game camera's 0.42 rad pitch from 12 m; a column every third frame
at 24 fps, the last frame included, numbered in the corner. Every clip ends on the first idle frame.

- `<beast>-hit-flinch-left.jpg`, `-right.jpg`: the blow lands on the beast's left (right): it is shoved and rolls to its
  right (left), the head whips away, the struck side's foreleg comes up; peak at about 2 frames, settled by the end.
- `<beast>-hit-stagger.jpg`: driven back off its forefeet with the head snapped up, slams down, sways with its head
  shaking, steps back to where it stood.
- `<beast>-hit-knockback.jpg`: thrown onto its side (the spider and lurker onto their backs), down from about a quarter to
  half the clip, scrambling up front first and standing at about 70 %, then a shake-off.

The scripts: `build.py` builds one animal through the recipe's `generate()` (pass the source GLB for the wolf or rat),
`render.py` renders a beast's reactions frame by frame from the three angles (the reel the review videos are made from,
or single frames), `sheet.py` tiles a reel into these strips, and `compare.py` checks that a rebuilt GLB or bundle scene
keeps every older clip, mesh, skin and material identical and only adds clips.

The rat's flinch and knockback strips were replaced for #953: its knockback now stands again by two thirds of the clip
(it used to end crouched, its idle leaving the hips, shoulders, head and feet in the death pose), and its flinch is a
startled jump away from the blow.
