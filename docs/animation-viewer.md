# Rigged source animation viewer

First slice of [#111](https://github.com/moritzbrantner/asset-tooling/issues/111) under Decisions 1.2.1 and 2.1.1 of the [Decision Atlas](decisions/atlas.md): a Pages route for inspecting a pinned rigged catalog source and its asset-owned animation clips. It replaces the auto-rotating static preview for these sources. This route shows the **original source only**. The synchronized source-versus-processed comparison of the Ranger is its own route, described in [Ranger comparison](#ranger-comparison). Appearance swapping is the later workbench slice (#127).

The viewer is presentation and evidence. It never decides asset identity, animation math or approval. It uses plain three.js (Atlas Decision 7.1.1, #281): `GLTFLoader` parses the source, `SkeletonUtils.clone` makes a posable copy and an `AnimationMixer` seeks the selected clip; the shared helpers are in `src/browser/three-character.ts`. Before parsing, the viewer checks the fetched bytes' SHA-256 and byte length against the catalog pin, because the source is an external third-party file. The viewer bundles three.js into `viewer/`, so it needs no CDN or WASM. It adds no glTF, skin or clip-sampling implementation of its own.

## Route and eligible assets

- Route: `viewer/?asset=<catalog source id>` in the built Pages site (`dist/pages/viewer/index.html`), including on the deployed site at `https://moritzbrantner.github.io/asset-tooling/viewer/?asset=…`.
- Eligible sources are catalog `mesh` sources whose media type is `model/gltf-binary` or `model/gltf+json`, which carry the `animation` tag and exactly one rig tag (`skinning`, or `quadruped-rigid` for the rigid-part animals of [#128](quadruped-rigid.md)), and which pin `sha256` and `byteLength`. Today these are `khronos.riggedfigure-glb`, `khronos.simpleskin-embedded-gltf`, `zoo.zebra-glb` and `zoo.giraffe-glb`. The viewer lists the rig kind with the identification rows. The Zoo animals face +X, so **Front** shows their profile and **Side** shows them head-on.
- Each eligible asset page links to its viewer as **Inspect animation**. The gallery and other asset pages are unchanged.
- The page loads the source from its catalog URL and checks the fetched bytes' SHA-256 and byte length against the catalog pin **before** rendering. A mismatch never renders.

## Controls

All controls are operable by keyboard, with visible labels and focus.

- **Clip:** a labelled select listing every clip by name, or `Clip N` for an unnamed clip, together with its duration. The first clip is selected by default.
- **Play / Pause:** a single toggle button. Playback loops the selected clip.
- **Time:** a labelled numeric input in seconds (step 0.001) and a range slider over `[0, duration]`, kept in sync. Entering a time pauses playback and shows exactly that time: the renderer is seeked to it, and the displayed time equals the input. Out-of-range input clamps to `[0, duration]`, and the clamped value is displayed.
- **Rest pose:** a toggle that pauses playback and shows the bind pose without the clip applied. Turning it off restores the previous clip time.
- **Camera presets:** buttons **Front**, **Side**, **Back** and **Gameplay**. Gameplay is a farther, elevated three-quarter view at approximate game distance. All presets frame the asset's bounds.
- **Orbit and zoom:** drag to orbit and use the wheel to zoom. Keyboard equivalents are the arrow keys to orbit and `+`/`-` to zoom while the canvas has focus. The canvas is focusable and labelled.

The page URL keeps `asset`, `clip` (index), `t` (seconds, when paused) and `view` (preset), updated with `history.replaceState`. Reloading restores the same paused frame, clip and preset. Playback runs in a `requestAnimationFrame` loop, not in per-frame DOM re-rendering. The time display updates at most once per animation frame.

## Information shown

- The displayed artifact is always identified: catalog id, title, `Original source`, the short SHA-256 and the license/attribution.
- Clip name and duration, the current time, and the model bounds in metres from the renderer's root object.
- Full provenance (catalog entry and URL) sits inside a collapsed `<details>`.
- A note links to the [Ranger comparison](#ranger-comparison).

## Failures

Each failure shows a `role="alert"` message, renders no model, and offers a **Retry** button where retrying makes sense:

- unknown or ineligible `asset` id;
- network failure or HTTP error;
- hash or length mismatch, which is never rendered;
- renderer parse failure;
- a source with no animation clips. This one is reported as unsupported for this viewer, and the rest pose is not shown either.

Navigating to another asset, or reloading, disposes the previous renderer asset and instance and cancels any in-flight load. A late response from a previous asset can never replace the current one.

## Layout

At widths of 900px and above, the canvas sits beside a control panel. At narrow phone widths (390px), the controls stack below the canvas. The page has no horizontal scrolling at either width. The page follows the existing Pages theme and supports light and dark color schemes.

## Evidence

- Real Chromium (Playwright) tests against the built Pages site cover:
  - selecting a clip;
  - play and pause, checking that the time advances only while playing;
  - exact seek: the canvas pixels differ between distinct times of an animated clip and are identical when the same time is re-entered;
  - the rest pose;
  - the camera presets;
  - keyboard-only operation;
  - URL restore after reload;
  - repeated navigation between the two eligible assets without errors;
  - each failure case;
  - normal and narrow layouts.

  Network sources are served from local copies of the pinned files in tests, and hash checks still apply.
- Screenshots of the normal and narrow layouts accompany the PR.
- The ordinary gate (`bun run check`) still passes, and the Pages build produces the viewer.

## Ranger comparison

Route: `compare/ranger/` (`dist/pages/compare/ranger/index.html`). It follows the owner answers on #111 from 2026-10-17 (Q1 = A, Q2 = A). Four views share one clip, one time and one camera, so poses can be compared directly:

1. **Original source, rest pose:** the canonical Universal Base Characters body and the Male_Ranger outfit `.gltf` files with every referenced buffer and texture, exactly as promoted in #109, including the two [declared substitutions](humanoid-sources.md#declared-substitution). The source ships no clips, so this view always shows the rest pose, and its caption says so. Two checkboxes show or hide the body and the outfit.
2. **Source motion:** the mannequin of the clip's library (UAL1 or UAL2 GLB) playing the selected clip under its source name, before retargeting. For an authored clip (gait, bow, grip, swim and hit clips) there is no library source, so this view is hidden and the other three widen (owner answer, 2026-10-17).
3. **Processed:** the `humanoid.body.male/default` entry from the currently supplied bundle, dressed in the garment library's Ranger pieces, which are cut from the outfit in view 1 ([#1285](https://github.com/moritzbrantner/asset-tooling/issues/1285)), and playing the same clip. Pages reads the rolling `humanoid-body-male`, `humanoid-clothing` and `hair-kit` releases when it builds (Decision 7.1.5); a local build can supply any working tars. The clip list comes from its `humanoid-clips` attachment, and the animations from its `humanoid.body.male.clips` entries, one per family. A declared clip without an animation fails the Pages build.
4. **Primitive-built archer:** the `archer` OBJ of the [medieval character kit](medieval-character-kit.md) (scale 0.001), as the static debug fallback it replaces.

Every view uses the same camera framing (a human-sized volume centred 0.9 m up), the same presets (Front, Side, Back, Gameplay), and the same orbit and zoom from any view. Controls are Clip, Play/Pause, Rest pose (views 2 and 3 show their rest pose), the numeric time and the slider. The URL keeps `clip` (by name), `t` (when paused) and `view`. Each caption identifies its artifact: catalog ids and short SHA-256s for external sources, the chosen working bundle label and entry, and the OBJ reference for the archer.

**Preview checks:** the page uses the same plain three.js loading as the viewer (`GLTFLoader` and an `AnimationMixer` per view; no 3d-lab renderer). The original third-party source resources are checked against their catalog pins when the Pages build copies them (`writeRangerComparisonData`); the browser does not hash them again. The working processed tar is checked for valid archive structure, a manifest and its intended logical body entry; the browser loads only declared resources, but does not hash each generated file. Missing/invalid files show a failure, not a misleading preview. Consumer distribution has its own acceptance.

**Data:** `scripts/build-catalog-pages.ts` writes `data.json` and the pinned files with `writeRangerComparisonData` (`src/ranger-comparison.ts`). It copies the hydrated canonical members after checking each against its catalog pin. It also unpacks the supplied body tar without requiring a historical tar hash and writes the archer OBJ. An ordinary build without hydrated payloads or `ASSET_TOOLING_BODY_BUNDLE_TAR` skips the data; a local build can pass `ASSET_TOOLING_BODY_BUNDLE_LABEL` to identify its working candidate. The male figure wears the [hair kit](hair-kit.md) (#517), so `ASSET_TOOLING_HAIR_KIT_TAR` supplies its tar (unpacked under `hairkit/`); the Pages workflow downloads the rolling `hair-kit` release. Without it the processed character offers no hairstyles. `ASSET_TOOLING_CLOTHING_TAR` supplies the garment library (unpacked under `clothing/`); its outfits are the example combinations in `review/humanoid-clothing/examples.json`. Without it the body wears no clothes. The Pages workflow hydrates only required source members, reads the rolling releases, and requires usable comparison data. The page loads about 79 MB, mostly the source's 4096 px textures.

**Evidence:** `test/browser/ranger-comparison.spec.ts` (real Chromium; it skips when the build has no data) checks the four identified views and the 43 clips, the inspect toggles, and that one clip and time move the source-motion and processed views while the source and archer stay unchanged. It also checks the UAL2 mannequin for a UAL2 clip, presets across views, URL restore after a reload, play and pause, and normal and narrow layouts without horizontal scrolling. `test/ranger-comparison.test.ts` covers unavailable, required and malformed-tar cases. Matching poses are presentation, not visual approval. The owner judges #108 and #110 here.

**Inspect toggles:** the default view shows each artifact's own materials.
- **Wireframe** draws every view's triangles as lines.
- **Skeleton** overlays three.js `SkeletonHelper` lines on the source-motion and processed characters. It only draws the joints the `AnimationMixer` has already posed, and it is not a second skinning path.
- **Sockets** shows a 12 cm axis gizmo at each socket of the bundle's `humanoid-sockets` attachment, parented to its joint with the socket's translation and rotation.

The browser test checks that each toggle changes only the views it applies to, and that turning wireframe off restores the original pixels.

### Editing the processed character

The **Processed character** controls compose the processed view from the same releases (#127 humanoid editing journey). `src/browser/humanoid-composer.ts` reads the body's `humanoid-appearance` and `humanoid-sockets` attachments, the garment library's descriptor and the example outfits; the page has no list of its own.

- **Outfit** is one of the example outfits, or no clothes. Each garment mesh is bound to the body's joints by name, and the body regions its descriptor lists under `hides` are not drawn. Each material zone gets the outfit's texture and palette colour, repeated at the texture's `metresPerTile`.
- **Skin** picks the body variant. The characters ship no levels of detail ([#516](https://github.com/moritzbrantner/asset-tooling/issues/516)), so there is no level control.
- **Headwear** wears or leaves off the outfit's piece in the `helm` slot. It is disabled for an outfit without one.
- **Cloth colour** is a palette colour for the outfit's cloth zones, in place of its own.
- **Hair** parents a hair kit piece under `head.hair` (cloned with its own skeleton). **Hair colour** is a tint over its `hair-1` texture or the untinted `hair-2` texture. Tinted eyebrows follow the hair tint.
- **Face shape**, **Eyes**, **Nose** and **Mouth** (#348) set the morph weights of the options in `humanoid-appearance.face`. Each changes only its own feature. A non-base face option is refused on a variant not listed in `face.variants`.
- The clips ship once, in entries of their own. Every composed variant plays them through the shared joint names, so the clip and time stay in step with the other views after any change.

The look is kept in the URL (`outfit`, `skin`, `headwear`, `hair`, `color`, `cloth`, `face`, `eyes`, `nose`, `mouth`; defaults are omitted), so a reload restores it.

An incompatible choice is refused. For example, a hairstyle is refused while the worn headwear lists `hair` under `forcesOff`. The previous character and controls stay, and the reason appears under the controls. A URL look that cannot be composed falls back to the default look and shows the reason. Each change is a new request, so a slower earlier composition never replaces a newer one.

**Export GLB** writes the shown composition with three.js `GLTFExporter` as one binary glTF with every clip, for example `humanoid.body.male.commoner.farmer.glb`. The page downloads it, parses it back with `GLTFLoader` and shows the reloaded file in the processed view, captioned with its name, size and clip count. Any later edit, or **Reset**, composes from the bundle again. The export is a preview of the composed look, not a release artifact; consumers keep loading the bundle entries.

Approval is not part of this page. Matching poses and a successful export do not mean visual approval.
