# Provisional model inventory (#966)

Evidence for [`docs/provisional-models.md`](../../docs/provisional-models.md), measured on 2026-12-07 from the releases
mmorpg `07d4393` fetches and Shooter `6bd4ad0` pins.

- `contact-sheet.jpg`: the 24 worst entries at the Greyhaven game camera's angle (12 m, 0.42 rad pitch), zoomed onto
  each, in EEVEE in headless Blender 5.3.0 (not the recipes' pinned 5.2.2; nothing here is built, only rendered).
- `inventory.json`: all 637 rated entries, ranked: kit, measurements, signals, screen presence, studio state, score.
- `analyze.py`: measures every glTF scene under the fetched bundle directories
  (`python3 analyze.py out.json <mmorpg>/web/public=mmorpg <shooter kits>=shooter`).
- `render.py` renders `shots.json` from mmorpg's fetched `web/public`
  (`blender -b --factory-startup -P render.py -- shots.json <out_dir> <mmorpg>/web/public`); `sheet.py` tiles the
  stills (`python3 sheet.py shots.json inventory.json <out_dir> contact-sheet.jpg`).
