# Decision Atlas

This is the owner-controlled source of **what asset-tooling should let users produce, inspect, customize and export**. Its only semantic entries are **Decisions** (explicit owner choices) and **Questions** (consequential choices not yet settled). IDs are stable: preserve Questions after answering them, append Decisions with an `Answers` link, and retain historical intent when revising a Decision. A Decision records desired behavior, **not** proof that it is implemented or visually approved.

Engineering boundaries and reproducibility rules remain in [AGENTS.md](../../AGENTS.md); issues track execution, not another product-intent authority. Other asset families may have different visual styles.

## 1. Humanoid characters

### 1.1. Character visual identity

#### Decision 1.1.1 — Move beyond block-built humanoids

**Approved by owner:** 2026-10-14. **Revises** the 2026-09-30 Quaternius-based direction recorded in [issue #107](https://github.com/moritzbrantner/asset-tooling/issues/107).

~~Use Quaternius Universal Base Characters as the reference and make them only a little less cartoony.~~ Produce recognizably **humanlike, properly modeled fantasy humanoids** rather than Roblox/Minecraft/Lego-like collections of rectangular primitives. Natural-looking body, head, hand and joint shapes; credible clothing, footwear and materials; and convincing movement matter more than merely adding polygons or bones.

Contemporary *World of Warcraft* characters are an **intermediate quality and presentation reference**: recognizable articulated people, shaped bodies, readable garments and equipment, and usable fantasy stylization. This is not a commitment to duplicate Blizzard models, a fixed polygon/bone count, or photorealism. Existing primitive-built characters may remain debug fallbacks but do not meet the intended visual result. Judge real model candidates in motion and at their intended gameplay camera distance, not only through validation results.

**Scope (owner, 2026-10-17):** this humanlike direction applies to characters for **mmorpg and arpg**. My Farm uses a cartoony family instead (Decision 1.1.4).


#### Question 1.1.2 — First real humanoid source candidate

In [issue #108](https://github.com/moritzbrantner/asset-tooling/issues/108), the owner compared three candidates for the **first** humanlike clothed, skinned fantasy character: (A) Quaternius Universal Base Characters (Standard) plus Modular Character Outfits – Fantasy (Standard), `Male_Ranger`; (B) KayKit Adventurers 2.0 Ranger; or (C) MPFB/MakeHuman CC0 character. This selects the source direction for a verified baseline; it is not by itself a passed animation/appearance inspection.

**Answered by Decision 1.1.3.**

#### Decision 1.1.3 — Start the humanoid baseline with Quaternius Ranger (candidate A)

**Approved by owner:** 2026-10-15. **Answers 1.1.2 (option A).**

Use the **Quaternius Universal Base Characters (Standard)** and **Modular Character Outfits – Fantasy (Standard), Male_Ranger** as the selected **first character source/baseline** for the actual rigged, clothed archer comparison and production candidate. The freely licensed Standard variants and matching source identities evaluated in [issue #108](https://github.com/moritzbrantner/asset-tooling/issues/108) are the starting point, not permission to import unverified assets, discard source provenance or expand a whole library now. Other candidates remain comparison references, not equal defaults.

**Preserve Decision 1.1.1's humanlike quality requirement and Decision 1.2.1's real skinned animation requirement.** The source outfit/body do not come with suitable plain idle/walk clips; the evaluation used third-party Universal Animation Library clips without proper rest-pose correction. Production use therefore requires a licensed, pinned animation source, authoritative retargeting where necessary, and independently inspectable rest/idle/walk deformation, materials, equipment fit and actual gameplay-distance comparison. Record outstanding material/normal-map dependencies and source/rig mismatches rather than hiding them. **Selecting A does not claim the scratch renders, finished GLB, exact rebuild, visual quality or MMORPG/ARPG consumer use have passed acceptance.** Canonical source promotion and the usable bundle remain owned by #109 and #110, with inspection under #108/#111.

#### Decision 1.1.4 — Character style depends on the consuming game

**Approved by owner:** 2026-10-17 (live steering session).

asset-tooling produces **two character style families**:

- **Realistic / humanlike** for **mmorpg** and **arpg**, following Decision 1.1.1.
- **Cartoony** for **My Farm**.

Earlier wording treated a single "less cartoony" direction as universal; that was a misconception. Each family is judged against its own target; neither is a degraded version of the other.

#### Decision 1.1.5 — My Farm's cartoony family starts from Quaternius toy packs

**Approved by owner:** 2026-10-17 (live steering session).

The cartoony family for My Farm starts from Quaternius' free, toy-like character packs (for example Ultimate Animated Character), promoted through the normal source catalog. Other free sources are added when the owner judges that better models exist elsewhere; Quaternius is a starting point, not an exclusive dependency.

#### Decision 1.1.6 — Humanlike family: keep the base body, author original gear, evaluate MPFB

**Approved by owner:** 2026-10-17 (live steering session).

For mmorpg and arpg, keep the Universal Base Characters body and head as the base for now and **author original outfits, armour and equipment in Blender** on that rig. A switch to MPFB/MakeHuman is decided by a side-by-side comparison: one MPFB character with an equivalent outfit and the same idle/walk clips, rendered next to the Ranger at the gameplay camera. Switch only if MPFB is clearly better for Decision 1.1.1's target and the transition is smooth.

#### Decision 1.1.7 — Original gear: scripted Blender recipes, image-to-3D as an experiment

**Approved by owner:** 2026-10-17 (live steering session).

Original weapons, shields, armour and hard-surface props are authored as **scripted Blender recipes**: agent-written, versioned and rebuildable through the normal pipeline, following a written style spec per family. Image-to-3D from local FLUX/Z-Image concepts plus Blender cleanup is allowed **as an experiment** for ornate or organic pieces; it does not replace the scripted path and its outputs go through the same review as any other source.

#### Question 1.1.8 — Our own stylized humanoids at a WoW-comparable level

**Raised by owner:** 2026-10-17 (live session). How far should asset-tooling go toward generating **its own** stylized humanoid characters comparable to World of Warcraft characters, rather than relying on the Quaternius base body and outfits? Inputs: the Quaternius sources as a structural oracle (bone names, rest pose, polycount, sockets, clip compatibility), Blender automation and local free tools/models.

Assessment given with the question (not a Decision):

- **Base body + rig — low effort.** Start from a CC0 base (MPFB/MakeHuman or Universal Base Characters) instead of modelling topology, skinning and skeleton; Decision 1.1.6's MPFB comparison (#259) informs this.
- **Proportions / stylization — medium.** WoW's look comes from exaggerated silhouettes (hands, shoulders, heads, per-race proportions): scripted shape keys/morph targets over the CC0 base, plus one creative sculpt pass per race or silhouette.
- **Gear and armour — high (the long tail).** Many hard-surface pieces, each fitted and weight-transferred to the body and checked for clipping across clips. Fitting can be automated (Decision 1.1.7 scripted recipes); authoring each piece cannot be fully automated.
- **Textures — medium to high.** Hand-painted look rather than PBR, using procedural recipes plus local FLUX/Z-Image candidates with curation on consistent UV layouts.
- **Animation — medium.** UAL clips retarget today; WoW-like snappy, exaggerated motion needs per-class hand-tuned keyframes for a small set (idle, walk, run, attacks, cast).
- **Faces / customization — medium.** Face/hair mesh swaps, texture variants and shape-key sliders (#116) once the base is ours.
- **Oracle limits.** The Quaternius sources can check structure automatically; artistic quality is judged by the owner, e.g. in the #111 viewer.

Candidate path: (A) MPFB/UBC base plus one scripted stylization morph for one race silhouette, fitting existing free outfits by Blender automation and generated hand-painted texture candidates, judged at the gameplay camera before expanding; (B) stay on Quaternius bodies/outfits and only author original gear (Decision 1.1.6 as is); (C) full in-house character authoring per race from the start.

**Open.** To be decided after the #259 MPFB comparison and the #111 viewer exist.

### 1.2. Animation as character content

#### Decision 1.2.1 — Rigged, moving humanoids with inspectable animation clips

**Approved by owner:** 2026-10-14.

Game-ready humanoid assets include a genuine articulated skeleton, skin/deformation relationships, and animation clips. Arms, hands, legs, shoulders and other relevant joints should **bend and move as parts of a character**, not behave like rigid block assemblies. A raw increase in bone count is not the acceptance criterion.

Users can select an asset, view its rest pose, play and inspect its available animations, and judge how the geometry and garments deform across poses. Animation is part of the reusable character asset/bundle rather than an unrelated demo effect. The asset viewer must make movement observable before an entire character family is accepted.

### 1.3. Appearance and part replacement

#### Decision 1.3.1 — Interchangeable visible character parts

**Approved by owner:** 2026-10-14.

A user can modify a humanoid's visible appearance by selecting **different heads, shoes/boots and shirts/tops**, with further compatible body, hair, clothing and armor variants able to use the same family workflow. The assembled result must remain a coherent **animatable character**: parts do not float, tear apart, or silently clip through the body during representative motion. Unsupported combinations are surfaced instead of being presented as successful.

These are editable, reusable visual-asset compositions that can be inspected and exported through asset-tooling; the consuming game retains ownership of inventory rules, equipment legality and gameplay state.

#### Question 1.3.2 — First supported source of replacement parts

For the first usable Pages-based humanoid customization experience, should users initially (A) choose from a curated library of pre-compatible heads/tops/footwear, (B) also import outside parts with explicit compatibility checks and failure feedback but no automatic refit, or (C) expect arbitrary imported parts to be automatically fitted and rigged? The chosen initial boundary materially changes what a successful first live edit proves. The longer-term scope can expand separately.

#### Decision 1.3.3 — Start customization with a curated compatible parts library

**Answers:** 1.3.2. **Approved by owner:** 2026-10-14, option A.

The first usable character-customization experience offers a **curated library of pre-compatible heads, shirts/tops and shoes/boots**. A user selects alternatives on the same rigged character, previews the changes during actual animation, and exports/reopens the assembled animated asset. Preserve fitting, attachment, skin deformation and declared source/rig compatibility instead of presenting incompatible parts as successful.

Importing arbitrary third-party replacement parts or automatically fitting/rigging them is **not required for this first release**; those are possible later extensions, not currently approved commitments. The curated approach is a staged delivery boundary, not a limit on the intended realistic character quality or other asset-workbench capabilities.

### 1.4. Levels of detail

#### Decision 1.4.1 — Source-derived levels of detail (#123 answer A)

**Approved by owner:** 2026-10-18, answer A on [#123](https://github.com/moritzbrantner/asset-tooling/issues/123). Recorded here retroactively on 2026-11-08. **Superseded for characters** by Decision 1.4.2.

Assets get source-derived `lod1` and `lod2` variants of the same bundle entry, decimated in Blender from LOD0 (about 50 % and 20 % of the triangles), with switch-distance hints that consumers may ignore. As first applied, this covered every Ranger character variant (with a 25 % `lod2`) as well as props and vegetation. See [levels-of-detail.md](../levels-of-detail.md).

#### Decision 1.4.2 — Characters ship no levels of detail

**Approved by owner:** 2026-11-08, on [#516](https://github.com/moritzbrantner/asset-tooling/issues/516). **Supersedes** Decision 1.4.1 for characters. **Superseded for the dressed male Ranger pilot** by Decision 1.4.3.

The Ranger character variants (the default character and every outfit and skin variant) ship only at full detail: no `lod1`/`lod2`. No consumer loaded them, and they made up a large share of the Ranger build's Blender runs. Items keep their levels: the throwables' and any other weapon, prop or item levels built from their own recipes are unchanged, as are the static kit and nature levels. The currently unused character variants (`hair-2`, the unused outfit and skin combinations, `redbrand`, `staff.gilded`, the default `skin.light`) are kept for now.

#### Decision 1.4.3 — Ranger LOD pilot: deformation-aware, index-only character levels

**Approved by owner:** 2026-12-02, owner request on [#896](https://github.com/moritzbrantner/asset-tooling/issues/896) (campaign [moenarch-games/mmorpg#1431](https://github.com/moenarch-games/mmorpg/issues/1431)), planned by the [#858 LOD audit](https://github.com/moritzbrantner/asset-tooling/issues/858). **Supersedes** Decision 1.4.2 for this pilot only. **Superseded for the candidate's shape** (one welded figure) by Decision 1.4.4.

The dressed male Ranger as both mmorpg clients draw it (the generic male body without the regions the garments hide, plus the seven Ranger garments of the garment library) gets meaningful levels of detail as a Production Studio candidate (Decision 7.1.9). The garments are first welded losslessly. `lod1` and `lod2` are **index-only** levels over LOD0's own vertices, so skin weights, UVs, colours and every morph target (build, face, age) stay exactly LOD0's and a look never snaps at a switch; they aim at about 50 % and 20 % of the triangles, but each part stops where its error, including its skinned positions in sampled gameplay poses and its strongest morph targets, would pass about one pixel at the level's switch distance on the game camera. `adapters/blender/lod.py` stays the recipe for static kits; it is not used for characters because it drops morph targets. Every other character (the female body and her garments, the other outfits, the legacy composed figures, the Redbrand kit) keeps Decision 1.4.2 until its own issue, and nothing is rebuilt for them. The levels reach a game only after a human reviewer approves the exact candidate in the Production Studio and the game integrates it; technical checks and review evidence never approve it.

#### Decision 1.4.4 — Ranger LOD pilot, decomposed: per-part candidates

**Approved by owner:** 2026-12-04, recorded on [moenarch-games/mmorpg#1436](https://github.com/moenarch-games/mmorpg/issues/1436) and [#907](https://github.com/moritzbrantner/asset-tooling/issues/907). **Supersedes** Decision 1.4.3's single welded candidate; its index-only, deformation-aware levels stay.

The Ranger is decomposable: the male body and each of the seven Ranger garments get their own levels on the shared humanoid rig, each its own Production Studio candidate under its existing release identity (`humanoid.body.male`, `humanoid-clothing.ranger.<garment>.male`), reviewed and approved separately, so any loot combination reuses them. Each part keeps its skin weights, morph targets (face, build), sockets and joint-local frames, and reaches the `LOD_RATIOS` (about 50 % and 20 %) on its own. A garment's levels must hold over every level of the body: no gaps (hems and region cuts stay locked) and no poke-through at the switch distances, with recorded pose-deformation evidence per part and for the composed look. There are no welded duplicates and no prebuilt per-outfit combinations; composing parts belongs to the consumer and to the studio viewer ([moenarch-games/mmorpg#1541](https://github.com/moenarch-games/mmorpg/issues/1541)).

#### Decision 1.4.i995 — Every humanoid piece ships a kit LOD chain

**Approved by owner:** 2026-12-08, style rollout step 2 on [#995](https://github.com/moritzbrantner/asset-tooling/issues/995). **Supersedes** Decision 1.4.2 for the generic bodies and the garment library; extends Decision 1.4.4 from the Ranger's parts to every piece, under the kit LOD policy (#960) instead of `LOD_RATIOS`.

Both generic bodies and every garment variant of the garment library ship index-only, deformation-aware `lod1`–`lod3` (about 50, 25 and 10 %, each at most half the level before) in their own rolling releases, with a measured `kit-lod-chain-v1` chain each, so any equipped composition assembles its distance levels from its pieces: one rig, shared clips, garments as data, no prebuilt outfits. LOD0 stays byte for byte as published; the levels only add index data that reads LOD0's vertex buffer. Every piece of a figure declares the figure's bounding sphere, so a dressed figure switches as a whole. Skin, morph targets, sockets and clips are LOD0's on every level and no level changes gameplay geometry. The Ranger pilot's Production Studio candidates (Decision 1.4.4) stay as they are; the hair kits and the socket-worn items keep their own decisions.

#### Decision 1.4.i1002 — Humanoid pieces switch early and end in lod4 and a skinned proxy

**Approved by owner:** 2026-12-08, on [#1002](https://github.com/moritzbrantner/asset-tooling/issues/1002) (step 1 of 2, after Decision 1.4.i995). **Amends** Decision 1.4.i995's switches and levels; its index-only route, figure sphere and LOD0 identity stay.

A dressed figure switches at about 5, 10, 20, 40 and 80 m on the browser's 50° camera (4, 8, 16, 32 and 64 m at the policy's 60° reference), guided by mmorpg's frame-study budget of about one front-facing triangle per 10 px². After `lod3` every piece has a `lod4` of about 600 triangles per dressed figure, sized by the piece's rest surface (200 per m², at most 4.5 % of its LOD0), and a far **skinned proxy** (`impostor`) half of that. The proxy is the same index-only route rather than a camera-facing card: it animates with the shared clips at no extra cost, keeps each garment's own materials (the outfit's palette) for any loot composition without a per-body-and-palette atlas, switches without a pose or colour pop, and needs no new draw path. A garment that hides no body region and stands within a pixel of the body where `lod4` starts (bracers, a belt, shoes) is dropped from `lod4` on; the proxy keeps exactly `lod4`'s pieces. The silhouette check stays a floor that is reported, not a reason to move a switch back: a level below it at its switch is marked `belowSilhouetteFloor` for review.

#### Decision 1.4.i1003 — A dressed figure's full detail is about 15k triangles for a player and 8k for townsfolk

**Approved by owner:** 2026-12-08, on [#1003](https://github.com/moritzbrantner/asset-tooling/issues/1003) (step 2 of 2, after Decision 1.4.i1002). **Amends** Decisions 1.4.i995 and 1.4.i1002: LOD0 is no longer left untouched; the levels are built from the budgeted LOD0.

A dressed figure at full detail, its body without the regions its garments hide plus every garment, is about 15k triangles for a player and about 8k for townsfolk and NPCs. Every garment mesh declares a LOD0 ceiling by slot, so any outfit of one piece per slot stays near the figure budget. The recipes are re-authored near those ceilings (rims and small tubes four-sided at about 2 cm, plates one surface under their rolled rims, fewer rings), and fine relief (quilting, plaits, a rope's twist) is the zone textures' normal maps rather than geometry. What a recipe or a cut Quaternius mesh still leaves over its ceiling is simplified by the levels' deformation-aware simplifier at one error bound for the piece, borders and small parts (buckles, rivets, eyelets) kept, up to an error ceiling; then its vertex streams are compacted. The body's head and hands belong to the body release, so townsfolk reach about 8k only once those shrink too.

#### Decision 1.4.i1026 — The far humanoid levels keep a minimum density

**Approved by owner:** 2026-12-08, on [#1026](https://github.com/moritzbrantner/asset-tooling/issues/1026) (after Decision 1.4.i1003). **Amends** Decision 1.4.i1002's lod4 and proxy sizing and the #960 halving rule for the humanoid pieces; LOD0, the switches and the index-only route stay.

A dressed figure keeps about 600 triangles at lod4 (about 40 m) and about 300 at the skinned proxy (about 80 m) however lean its full detail is, distributed by each piece's rest surface (150 and 75 per m², no share cap). Each level halves the one before where it can and keeps a floor where it cannot: no level under lod4's density (the proxy under its own), and lod1–lod3 no coarser than about 1.5 px where they start. A level the floor holds above half the level before records it, and the chain check accepts it up to there. Every level is simplified from LOD0, not from the level before. The whole figure's silhouette at each switch is at or above Decision 1.4.i1002's (the Ranger's lod4 at least 0.88).

## 2. Character inspection and editing

### 2.1. Asset workbench

#### Decision 2.1.1 — Inspect, animate, alter and export from one asset-tooling experience

**Approved by owner:** 2026-10-14.

The asset-tooling experience must make humanoid content **visually inspectable and modifiable**, not only generate files behind a CLI. Users should be able to open a real character, inspect its skeleton-influenced movement and animations, change supported appearance components, compare the resulting character, and produce a reusable asset. Animation playback and part changes belong to that same understandable workflow, without requiring gameplay or a separate game's character editor.

This complements other procedural, 2D, environment and effect capabilities rather than replacing them. It does not authorize a competing 3D renderer, rigging algorithm, animation engine or workflow system: those stay with their established owners. Technical correctness, owner visual approval and consumer readiness remain distinct.


## 3. Greyhaven environment assets

### 3.1. Initial sources and future originals

#### Decision 3.1.1 — Start with Medieval Village and Fantasy Props MegaKits

**Approved by owner:** 2026-10-14. **Resolves** the environment-source/style question in [issue #118](https://github.com/moritzbrantner/asset-tooling/issues/118).

Use **Quaternius Medieval Village MegaKit** and **Fantasy Props MegaKit** as the initial source kits for the reusable Greyhaven environment bundle, beginning with a building, a tree and an everyday prop. Apply the existing license/provenance, catalog, material and packaging requirements; assess the assembled scene at the actual gameplay camera. The kits' stylization is acceptable for this first environment slice even though humanoid characters follow the more humanlike direction in Decision 1.1.1.

Use these kits as **inspiration for our own original environment assets in the future**; their adoption does not establish them as a permanent asset dependency or mandate their exact visual style for future content. Creating original replacements is not a prerequisite for delivering [#118](https://github.com/moritzbrantner/asset-tooling/issues/118), and existing game/physics ownership boundaries remain unchanged.

#### Decision 3.1.2 — Environments and props split by game like characters

**Approved by owner:** 2026-10-17 (live steering session).

Environment and prop style follows the consuming game, as Decision 1.1.4 does for characters: **cartoony** environments and props for **My Farm**, and the **humanlike-world** direction for **arpg and mmorpg**. The Quaternius MegaKits stay the Greyhaven starting point (Decision 3.1.1) and the inspiration for original scripted replacements (Decision 1.1.7).

#### Decision 3.1.3 — Building kits: geometry authored in Blender, textures and wear in Python

**Approved by owner:** 2026-11-07 (live session). **Narrows Decision 1.1.7** for modular building kits, starting with the Outpost kit; other families keep their scripted recipes.

A building kit's **geometry is a hand-editable `.blend`** (first-party, under `assets/authored/` in Git LFS, pinned by SHA-256 in the builds that read it), so its frame can be shaped directly in Blender (Decision 5.1.6). Its **textures and wear stay in the Python recipe**: generated, parametric and remixable, with wear changing **textures only** (grime, moss, greyed timber, plaster fallen to wattle and daub, missing shingles as dark patches) over the shared geometry, so every wear variant reuses the pristine meshes. The kit's export checks (grid, openings, budgets, compositions) keep guarding the hand-edited geometry. Third-party payloads stay in the catalog under `assets/canonical/`; first-party authored sources do not join it.

## 4. Production-quality 2D game icons

### 4.1. Generated, reviewed ability artwork

#### Decision 4.1.1 — Curated ComfyUI MCP generation through asset-tooling

**Approved by owner:** 2026-10-16. **Chooses B — curated asset-tooling pipeline using local ComfyUI MCP, not fal.**

`asset-tooling` owns a reusable **generate candidates → compare → explicitly approve → process → export** workflow for original, high-quality **painted raster fantasy game icons**. A coding agent may drive a locally installed ComfyUI instance through its existing [Comfy-Org MCP server](https://github.com/Comfy-Org/comfy-mcp), but **ComfyUI owns image inference only**; the MCP connection is authoring-time tooling and never a game-runtime service. The pipeline must accept and verify externally produced images using existing content-addressed assets, image-processing operations, receipts/provenance and selected PNG bundle exports, not build a parallel generation engine, workflow runner, approval database or PNG packer.

Versioned per-icon briefs describe semantic subject, intended ability, original visual style, composition/contrast, reference permissions and chosen export sizes. Keep the exact ComfyUI workflow/model/checkpoint/seed/node or dependency revisions, candidate/input/output hashes and license evidence needed to explain a run; **a seed does not establish byte-identical replay**, and externally generated candidate bytes are not declared reproducible without actual verification. Approval is explicit and tied to **selected asset bytes**, with candidate and approved states distinguishable; regenerate/replace never silently inherits approval. Preserve the source master and practical game-size outputs. Generated, paid-partner or cloud-model outputs must not be silently used; an approved local workflow can run offline from declared prepared inputs, and an unavailable ComfyUI/MCP/model must fail visibly rather than emit a fabricated success.

**MCP is optional to consumers**: games load only stable, approved exports and do not need ComfyUI, a coding agent, network access or model weights at runtime. Do not regenerate artwork automatically when a Decision Atlas entry or ability code changes. Existing asset-tooling 2D operations, review surface and bundle contract remain canonical; 3D-to-icon derivation is an optional separate capability. ([asset-tooling #135](https://github.com/moritzbrantner/asset-tooling/issues/135); [#142](https://github.com/moritzbrantner/asset-tooling/issues/142); [#125](https://github.com/moritzbrantner/asset-tooling/issues/125); [#127](https://github.com/moritzbrantner/asset-tooling/issues/127))

#### Decision 4.1.2 — First coherent Warden ability-icon set

**Approved by owner:** 2026-10-16. **First consumer: MMORPG Warden.**

Prove the pipeline with **Heroic Strike, Shield Bash, Rallying Cry and Cleave** (MMORPG stable ability IDs **1–4**), not an entire speculative ability library. The quality reference is the small-size readability, class identity and painterly polish of established fantasy games such as *World of Warcraft* and *Dota 2*, **never their copyrighted image content, characters or distinctive copied compositions**. Design original square, expressive ability illustrations with immediately recognizable silhouettes, restrained clutter, appropriate steel/impact/defense/healing cues and a **coherent set-wide treatment**. Prefer a square high-resolution raster master (initially around 512×512) with derived browser/native-use PNGs (initially 64, 48 and 32 pixels) where useful; exact sizes are consumer export tuning, not a universal asset schema.

**Acceptance:** In asset-tooling's real published preview/gallery, compare actual candidate images and inspect four explicitly selected approved masters as a set, including their real **32–64 px appearance**. The chosen outputs must be distinguishable without relying only on hue and must retain their identity when adjacent in a compact action bar. Export a content-verified four-ability PNG package with stable `warden.ability.<id>` keys and source/provenance evidence. Only then may MMORPG consume it. No false approval from a prompt, generator exit status or passing pixel hash alone. Future Ranger, Arcanist, item or aura icon families may reuse the pipeline but are **not** required by this first slice. ([MMORPG Decision Atlas](https://github.com/moritzbrantner/mmorpg/blob/main/docs/decisions/atlas.md))

#### Decision 4.1.3 — Approval is the exact selection in a bundle export

**Approved by owner:** 2026-10-17 ("I want the method that has the least overhead"), during the #223 preflight. This chose the bundle-selection option over a committed approval manifest or a catalog "generated" source.

A human approves generated images by **naming the exact approved bytes (sha256) in a bundle export's selection**. Exporting is the approval act; there is no separate approval manifest, review commit or approval database. The export admits only selections whose source bytes match the named sha. A regenerated image has new bytes and is therefore never approved implicitly. Candidates that are not selected stay candidates. Approval does not exist outside an export, so a preview or gallery cannot show "approved but not yet exported" unless a later Decision adds that. Keep existing bundle versions compatible by using a new bundle version or profile. Decision 4.1.2's visual acceptance (comparing candidates, judging at 32–64 px) still applies before the owner names the selected bytes.

#### Decision 4.1.4 — FLUX.2 [klein] 4B and Z-Image Turbo replace SD 1.5 for icon generation

**Approved by owner:** 2026-10-17 ("SD 1.5 can be deprecated or removed entirely"), on [#211](https://github.com/moritzbrantner/asset-tooling/issues/211). **Supersedes** the model choice of the 2026-10-16 owner decision recorded in [#212](https://github.com/moritzbrantner/asset-tooling/issues/212) (Stable Diffusion 1.5 for the first real ComfyUI run). Decisions 4.1.1–4.1.3 and 5.1.1 are unchanged.

The supported local image models for ability-icon generation through ComfyUI are **FLUX.2 [klein] 4B** (Black Forest Labs) and **Z-Image Turbo** (Tongyi-MAI). Both are Apache-2.0 according to their official Hugging Face model cards. Use them as prepared, revision-pinned and hash-verified local files, never as hosted or partner models, and compare their candidates side by side before the owner selects a master. **Stable Diffusion 1.5 is deprecated**: do not generate new candidates with it. Its existing review candidates, workflow and pins stay as provenance history and are marked deprecated. This Decision does not withdraw an approval the owner already gave to SD 1.5 bytes, and a new model's image never inherits it (Decision 4.1.3). This chooses models; it does not claim that any candidate is visually accepted.

#### Decision 4.1.5 — The Warden set uses FLUX.2 [klein] 4B with tight, margin-free framing

**Approved by owner:** 2026-10-17 ("we shall go with the FLUX.2 options. Each icon needs to be a bit more zoomed in. We can't waste pixels on margins."), on [#211](https://github.com/moritzbrantner/asset-tooling/issues/211), after comparing the candidates of Decision 4.1.4. **Narrows** Decision 4.1.4 for this set only; Decisions 4.1.1–4.1.4 are otherwise unchanged.

**FLUX.2 [klein] 4B** is the selected model for the Warden ability-icon set (Decision 4.1.2). Z-Image Turbo stays a supported model under Decision 4.1.4, but it is not used for this set. Every Warden icon is a **tight close-up whose subject fills the square**: the subject may run off the edges, and there is no empty background border, vignette margin or frame. A small icon must not spend pixels on margins. Earlier FLUX.2 [klein] and Z-Image Turbo candidates for this set stay as superseded history. If a kept render still shows a margin, a tighter square crop through the existing image operations is allowed when it is recorded as a derivation from the original master (both hashes) and is never upscaled beyond the master's detail. This chooses model and framing; it does not approve any candidate (Decision 4.1.3).

## Related execution coverage

Existing issues already cover the main outcomes: [#108](https://github.com/moritzbrantner/asset-tooling/issues/108) visual baseline, [#109](https://github.com/moritzbrantner/asset-tooling/issues/109) approved source, [#110](https://github.com/moritzbrantner/asset-tooling/issues/110) first skinned bundle, [#111](https://github.com/moritzbrantner/asset-tooling/issues/111) animation viewer, [#116](https://github.com/moritzbrantner/asset-tooling/issues/116) appearance variants, [#117](https://github.com/moritzbrantner/asset-tooling/issues/117) garments and armor, and [#127](https://github.com/moritzbrantner/asset-tooling/issues/127) editable workbench. Those issues are implementation scope, not alternate product Decisions. The open Question 1.3.2 should not block the independently settled visual or animation work.

## 5. ComfyUI-first production and capability convergence

### 5.1. External golden reference and selective internal implementations

#### Decision 5.1.1 — Wrap ComfyUI first, then selectively match and improve its capabilities

**Approved by owner:** 2026-10-16. **Extends** Decision 4.1.1 beyond ability icons; it does not replace that decision's review/approval requirements.

Use **ComfyUI as the golden reference for supported generative-media capabilities**, with `asset-tooling` as the reusable, project-facing wrapper. Initially call real prepared ComfyUI workflows through supported external interfaces instead of rebuilding ComfyUI's native graph editor, model loaders, inference engine, queue, or internal caching. Preserve native ComfyUI workflow identity while exposing stable versioned asset operations, verifiable input/output identities, provenance, inspectable candidates, explicit approval, and game/application-ready exports. ComfyUI and its models are **authoring/production dependencies only**; consuming applications run without them.

Over time, `asset-tooling` may **reimplement, refine and replace individual frequently used ComfyUI capabilities** where a real consumer demonstrates a meaningful advantage. For each capability, compare a pinned ComfyUI reference and the proposed first-party implementation with actual functional/visual acceptance, performance and failure/recovery evidence. Preserve compatible asset-facing contracts and an **explicit, versioned external-versus-internal provider choice** so adoption and rollback never silently change past builds or approved outputs. A seed alone does not establish byte reproducibility; do not require identical pixels of nondeterministic generation as a false proxy for quality. Do not clone ComfyUI wholesale or copy external code/assets without honoring their licenses.

Keep generic workflow ownership separate: `workflow-editor` authors higher-level typed workflows, `workflow-runner` executes generic operations and hands an entire ComfyUI graph to ComfyUI as one external job, and `workflow-engine` handles workflow registration, schedules, and top-level dispatch. Do not add a second ComfyUI graph authority or inference queue. Current deterministic procedural tools and authoritative Blender/3d-lab processors continue to work independently. This is approved direction, **not evidence of a working ComfyUI adapter or visually approved artwork**.

Implementation boundary and evidence: [ComfyUI-first architecture](../comfyui-first.md), [first provider slice #212](https://github.com/moritzbrantner/asset-tooling/issues/212), and [Warden consumer acceptance #211](https://github.com/moritzbrantner/asset-tooling/issues/211).


#### Decision 5.1.2 — One evolved image-generation operation with an explicit provider

**Approved by owner:** 2026-10-17 ("we will use flux and zimage turbo, but yea. That option."), on [#222](https://github.com/moritzbrantner/asset-tooling/issues/222). **Applies** Decision 5.1.1's explicit provider choice to prompt-level image generation.

Where an internal (Diffusers) and a ComfyUI path both generate images, they sit behind **one evolved, versioned operation with prompt-level inputs and a required `provider` choice** (`diffusers` or `comfyui`). The ComfyUI provider fills a **repository-owned, hash-pinned template workflow** and runs it through the existing ComfyUI transport. The provider is part of the build identity. There is no implicit fallback, and an unavailable provider fails visibly. The existing `image.stable-diffusion.generate@1` stays unchanged and Diffusers-only, so past builds never switch provider. The target models are FLUX.2 [klein] 4B and Z-Image Turbo (Decision 4.1.4), not only SD 1.5. The operation's exact name and its model-specific parameters (for example guidance, scheduler, precision and text encoders) are an implementation question for #222 and still need owner confirmation. They are not settled by this Decision.

#### Decision 5.1.3 — Local tool setup is idempotent and converges managed state

**Approved by owner:** 2026-10-17 ("There should be idempotent scripts to set up the environment."), on [#220](https://github.com/moritzbrantner/asset-tooling/issues/220). **Replaces** the earlier setup rule that an inconsistent managed installation always fails closed instead of being upgraded.

Re-running repository setup on a managed installation under `.artifacts/toolchain` brings it to the pinned, declared state. Re-running it on a correct installation changes nothing. `doctor` stays read-only and reports any mismatch until setup is re-run. Convergence only touches tool-managed state; user-owned or unmanaged installations are never modified. The first case is the ComfyUI CPU profile: an existing install with a CUDA torch build, or no torch record, converges to the hash-pinned `+cpu` torch and torchvision wheels (Linux x86_64, cp310–cp315 only; other platforms fail closed before installing). Other kinds of drift keep failing closed until they gain an explicit convergence step.

#### Decision 5.1.4 — `image.generate@1`: provider plus pinned model profiles

**Approved by owner:** 2026-10-17, answering the #222 pre-implementation questions. **Refines** Decision 5.1.2, settling the operation name and parameters that 5.1.2 left open.

- **Operation:** the evolved operation is **`image.generate@1`** with a required `provider`.
- **Model profile:** a required `model` id (initially `flux2-klein-4b` and `z-image-turbo`) pins the model files (diffusion model, text encoder, VAE), a newly authored, repository-owned template workflow and the default settings.
- **Recipe parameters:** recipes set `prompt`, `seed`, `width` and `height`, plus an optional `steps`. The sampler settings (`sampler`, `scheduler`, `guidance`/cfg, `shift`) are **optional overrides with sensible profile defaults** ("like that but also the sampler knobs as optional parameters (with sane defaults)").
- **Negative prompts:** `negativePrompt` is rejected by profiles that don't use one.
- **Providers:** ComfyUI is the first provider for both models. Diffusers support for these models is a follow-up, and selecting a provider that doesn't support the chosen model fails visibly.
- **Unchanged:** `image.stable-diffusion.generate@1`, and the #211 review workflows, which stay review provenance.

#### Decision 5.1.5 — Cancelling a ComfyUI job only touches that job

**Approved by owner:** 2026-10-17, answering the #224 pre-implementation questions.

- **Signal:** cancellation reaches an asset operation as an `AbortSignal` passed to `runAssetOperation(..., { signal })`. The workflow executor forwards the runner's signal into it.
- **Queued prompt:** a queued prompt of this operation is deleted.
- **Running prompt:** it is **never interrupted**, neither globally nor by a targeted interrupt. The run is reported as ambiguous ("may still finish on the server"), and nothing is stored or cached.
- **Completion race:** the cancel wins. An output that completed meanwhile is neither imported nor cached.
- **Cancel during submission:** the operation looks up its own `client_id` in the queue and deletes the prompt if it is queued. Otherwise it reports an ambiguous submission and never resubmits.


#### Decision 5.1.6 — Blender is the authoring and finishing tool; optimise for model quality

**Approved by owner:** 2026-10-18 (live session, on [#120](https://github.com/moritzbrantner/asset-tooling/issues/120)): "The option that gives us the best results when it comes to models. I guess we should make use of the whole Blender tool as long as we can't replace it."

Until something demonstrably replaces it, **Blender is the authoring and finishing tool** for 3D assets. Asset-tooling drives Blender directly through the pinned script backend, with no custom runtime wrapped around it. It uses Blender's full toolset wherever that measurably improves model quality:

- modifiers: bevel, subdivision, weighted normals, decimate/remesh for LODs;
- proper UV unwrap and packing;
- texture baking, such as ambient occlusion or normals from high-poly;
- geometry nodes for variation;
- material clean-up.

Each step is proven on real kit assets, such as the starter kit's props and the soldier and knight armour, with before/after review at the gameplay camera, not built as an abstract framework. Real forks (which maps to bake, LOD targets) go to the owner. Model quality, not minimal tooling, is the optimisation target. Review-first output rules (Decision 7.1.4) still apply.

#### Decision 5.1.7 — Fast asset authoring: adapt CC0 first, iterate in live Blender

**Approved by owner:** 2026-10-18 (live session): model creation "should be much faster". **Refines** Decision 5.1.6; Decisions 6.1.4 and 7.1.4 still apply.

Blind geometry scripts plus full rebuilds of every Blender job per tweak made each iteration take 20–30 minutes and still produced blocky results. Asset work therefore follows four rules:

1. **Adapt an existing free/CC0 model first.** Before authoring an asset, look for a fitting CC0 source (Kenney, Quaternius, Poly Haven and similar) and adapt it. Author from scratch in Blender only when nothing fits. Paid sources stay out (Decision 6.1.4); raw Mixamo stays out of the catalog (Decision 6.1.7).
2. **Incremental builds.** Rebuild only what changed: Blender step outputs are reused by spec hash (the generation cache, [cache.md](../cache.md)), so rebuild into the same output directory instead of a fresh one. A review build may limit itself to the one variant under review.
3. **Live Blender for shaping.** Shape and inspect interactively in a running Blender through the Blender MCP add-on (the owner starts Blender and its MCP server). The scripted recipe stays the reproducible build; changes found interactively go back into the recipe.
4. **Light review loop.** Iterate with quick single renders. Run the full browser suite and the review sheets only before merge.
## 6. Shared source acquisition

### 6.1. Sources without a stable download URL

#### Decision 6.1.1 — Promote itch.io-only CC0 sources from an owner-downloaded local file

**Approved by owner:** 2026-10-17, on [#109](https://github.com/moritzbrantner/asset-tooling/issues/109). It chose local-file promotion over an itch.io signed-URL resolver or an owner-hosted mirror.

Some selected sources, such as the Quaternius Universal Base Characters and Modular Character Outfits packs, are distributed only through itch.io's short-lived signed download URLs. The owner downloads such an archive once. A **local-file mode of canonical LFS promotion** (`catalog:lfs:promote -- <id> --from <file>`) then pins and stores it. The **SHA-256 and byte-length pin is authoritative**. The source record keeps the itch.io page and upload id as provenance, along with the license evidence. Archive-member selection, license policy and the review-branch/PR validation are unchanged. The LFS object becomes the durable copy, so hosted re-acquisition of such a source is not expected.

#### Decision 6.1.2 — First humanoid source set from Universal Base Characters

**Approved by owner:** 2026-10-17, answering the #109 pre-implementation questions. **Applies** Decisions 1.1.3 and 6.1.1.

The first humanoid source is the **Quaternius Universal Base Characters** pack (<https://quaternius.com/packs/universalbasecharacters.html>), not the Ultimate Animated Character pack that mmorpg picked up by mistake (corrected in mmorpg#210).

- **Members promoted:** the **Male Ranger** outfit from Modular Character Outfits – Fantasy and the **matching male base body**, together with every buffer and texture they reference, stored as archive members in canonical LFS.
- **Missing normal maps:** ~~two normal maps that the base body references but the archive does not contain are left out, and that is recorded as a known import gap. No data is invented. Whether they can be derived deterministically (for example by a Blender bake) is investigated separately.~~ Superseded by Decision 6.1.3: the known gap is replaced by a declared substitution.
- **Clips:** the **UAL1 Standard `Idle_Loop` and `Walk_Loop`** clips are promoted as source members. Retargeting stays with #110/#115.

#### Decision 6.1.3 — Declared substitution for the two misnamed normal maps

**Approved by owner:** 2026-10-17, on [#109](https://github.com/moritzbrantner/asset-tooling/issues/109). **Supersedes** the known gap in Decision 6.1.2.

`Superhero_Male_FullBody.gltf` references two normal maps under names the archive does not contain. This is a Blender glTF exporter `_png.png` naming artifact, not a missing bake. The two URIs are bound to the textures in the same folder:

- `T_Hair_1_Normal_png.png` → `T_Hair_1_Normal.png`
- `T_Eye_Normal_png.png` → `T_Eye_Normal.png`

The substitutes are the archive's +Y (OpenGL) normal maps. They are promoted as ordinary archive members, and each record names the URI it stands in for in `metadata.substitutesFor`. **No bytes are invented or edited:** the source glTF and both textures stay exactly as the archive ships them. A minimal idempotent re-import is the provenance proof: importing again into the same object store changes nothing.

#### Decision 6.1.4 — Only free sources; paid tiers are out of scope

**Approved by owner:** 2026-10-17 ("I won't have paid sources"), on [#246](https://github.com/moritzbrantner/asset-tooling/issues/246).

The shared catalog uses **only free sources**. Paid tiers of a pack, such as the full/Source edition of Quaternius Modular Character Outfits – Fantasy, are out of scope even when their license would allow redistribution. When a free tier lacks a needed asset, use what the free tier provides as an interim, or author an original asset. Never acquire a paid edition.

#### Decision 6.1.5 — ARPG's armored knight look uses the Male Ranger outfit for now

**Approved by owner:** 2026-10-17, on [#246](https://github.com/moritzbrantner/asset-tooling/issues/246). **Applies** Decision 6.1.4.

The free Standard Modular Character Outfits – Fantasy archive has no knight or plate armor; it offers only Peasant and Ranger outfits. ARPG's interim armored knight is the **Male_Ranger outfit with its pauldron** on the Universal Base Characters male body, using the members already promoted in #109. Proper knight armor will be authored later under [#117](https://github.com/moritzbrantner/asset-tooling/issues/117). Swords and shields stay with [#113](https://github.com/moritzbrantner/asset-tooling/issues/113).

#### Decision 6.1.6 — Mixamo is an allowed free clip source

**Approved by owner:** 2026-10-17 (live session). **Refines** Decision 6.1.4.

Mixamo is free (no payment), so it is allowed as an **animation clip source** even though its license is not open: clips may be used royalty-free inside games but raw Mixamo files must never be redistributed. Mixamo clips therefore ship only retargeted inside consumer game bundles, never as raw catalog members or standalone downloads. It is the intended source for the gaits missing from UAL Standard (backward, strafe, start/stop, turning — #112) and for bow draw/aim/hold/release (#277).

#### Decision 6.1.7 — Mixamo is inspiration; we author our own characters and animations

**Approved by owner:** 2026-10-18 (live session, answer on #20). **Refines** Decision 6.1.6.

Raw Mixamo files stay out of the shared catalog, Git LFS and releases because of their license. The long-term direction is **our own models with our own animations**: Mixamo clips serve as motion reference and inspiration for original clips authored in Blender, not as the content foundation. Mixamo-retargeted clips that already ship in consumer bundles, and gap clips the owner explicitly downloads (for example for #112), may ship as interim content under Decision 6.1.6 until original clips replace them. New animation work (#112, #117, #277 and related) should prefer original authoring wherever practical.

## 7. Delivery and runtime

### 7.1. Use off-the-shelf runtimes; keep bundles light

#### Decision 7.1.1 — Games load characters with plain three.js, not a custom character runtime

**Approved by owner:** 2026-10-17 (live session).

Stop extending 3d-lab's own Rust/WASM character runtime (skeletons, clip sampling, retargeting, skinned characters/items). Browser consumers load asset-tooling bundles with off-the-shelf three.js (`GLTFLoader`, `AnimationMixer`, `SkeletonUtils`); native consumers use standard glTF libraries. Retargeting happens at authoring time in Blender / asset-tooling. 3d-lab keeps only what is not off-the-shelf. Limits of the custom runtime (finger bones, skinned items, clipless sources) are solved by switching, not by extending it.

#### Decision 7.1.2 — No byte-for-byte rebuild or per-file hash-pin rules for bundles

**Approved by owner:** 2026-10-17 (live session). Applies the owner's "no verification ceremony" principle.

Bundles carry a version, their sources and licenses — nothing more. Old bundle versions are not required to rebuild byte for byte, builds are not repeated to prove determinism, and consumers do not verify per-file SHA-256 pins. Existing pins and reproducibility checks may be removed when touched.

#### Decision 7.1.3 — Use three.js and real characters as references for optional 3d-lab parity

**Approved by owner:** 2026-10-17, during cross-repository 3d-lab issue reconciliation. **Refines** Decision 7.1.1; it does not reverse the off-the-shelf consumer runtime choice.

Plain three.js playing actual versioned asset-tooling character bundles, authored clips and equipment (initially the Ranger v7), is the **behavioral and content reference**. "Golden" does not mean pixel-identical output, infallible artistic quality, or gameplay authority. Within 3d-lab, optional first-party alternatives may be developed **one real consumer-needed capability at a time**, with a specific consumer issue, reference scene, supported subset, observable correctness and visual comparison, and demonstrated benefit. Unmatched capabilities remain explicitly unsupported. Browser games and asset-tooling continue using standard three.js (native games use standard glTF) without waiting for 3d-lab; any switch needs separate consumer approval and evidence. See [3d-lab #141](https://github.com/moritzbrantner/3d-lab/issues/141). Decision 7.1.2 still applies to bundle distribution and verification overhead.

#### Decision 7.1.4 — Experimental output is replaceable and review-first

**Approved by owner:** 2026-10-18 (experimental asset-tooling steering). **Refines** Decision 7.1.2 for work-in-progress output; existing format and operation compatibility contracts remain intact.

During experimentation, maintain one replaceable **current** output per asset family. Keep named alternatives only for an active visual comparison. Do not require a new release/tag, immutable output history, output version increment, per-file consumer checksum or historical byte-for-byte rebuild for every visual edit. An existing game-consumed bundle stays unchanged until that consumer deliberately adopts a new candidate.

**Review is the primary feedback loop:** generate → show the current result alongside meaningful alternatives → inspect at the intended game camera/size, animation time and equipment/material state → adjust → replace. Link directly to existing Pages review surfaces. A published review must identify which output it displays; do not claim a stale fixed-bundle viewer is showing the latest work. Approval for actual game distribution remains an explicit consumer-facing choice, not a consequence of saving a preview.

Remove redundant proof ceremonies from the disposable-output path, but keep source rights/attribution, safe acquisition, required resource/format checks and compatibility of public asset-operation schemas. Those checks protect reuse and user data; they do not require archiving every experiment. Internal tooling can be improved before expanding foundations when a specific quality or control gap has been demonstrated against an external reference; do not clone unrelated Blender, ComfyUI, renderer or workflow responsibilities.

#### Decision 7.1.5 — One rolling release per experimental bundle

**Approved by owner:** 2026-10-18 (live session). **Refines** Decision 7.1.4.

Experimental asset bundles are not published as numbered releases. Each bundle has **one rolling GitHub release named after the bundle**, for example `humanoid-ranger-male`. Every update replaces that release's assets in place ("don't create a million versions of some experimental asset"). Review surfaces such as the Pages Ranger comparison read that fixed name. Existing numbered releases (`humanoid-ranger-male-v1` … `-v9`, `humanoid-ranger-female-v7` … `-v9`, `greyhaven-starter-v1`, `greyhaven-inn-v1`) stay published because consumers may still pin them. No new numbered releases are made. Consumers switch to the rolling name in their own issues, when they deliberately adopt the current output.

#### Decision 7.1.6 — Show real consumer-camera art review before adoption

**Approved by owner:** 2026-10-20 (visual-review reconciliation). **Refines** Decisions 7.1.4–7.1.5 and the existing workbench [#127](https://github.com/moritzbrantner/asset-tooling/issues/127).

The initial review flow uses a small set of real current/candidate previews in the existing gallery, deeper 3D inspection when useful, and a **matched-camera, matched-time before/after from the actual consuming game** before adoption. First consumer: [MMORPG #346](https://github.com/moritzbrantner/mmorpg/issues/346). The game owns its actual scene and captures; asset-tooling owns generation, candidate identity, review/export and existing gallery. Provide directly viewable images from the GitHub issue/PR, usable on mobile, and identify exactly which output was rendered rather than claiming a stale Pages view is current.

Keep one replaceable working output with only meaningful active alternatives; a plain issue/PR reply selecting, adjusting or rejecting it is enough. No second viewer, approval database, new release per iteration or universal screenshot CI gate. A valid import and preview are not approval; only deliberate consumer adoption changes a game's accepted visual or runtime assets. Keep the existing ownership, rights and compatibility boundaries.

#### Decision 7.1.7 — Large atlas bundles use incremental budgets and explicit read snapshots

**Approved by owner:** 2026-11-03, [#453](https://github.com/moritzbrantner/asset-tooling/issues/453). **Refines** Decision 7.1.2 for the existing explicit verifier without adding release or consumer verification ceremony.

An approximately **3,600-sprite bundle across multiple atlases is a supported workload**, separate from the existing 512-sprite maximum **per atlas**. Investigate and adopt incremental unique-payload budget checks when reproducible 512/3,600 comparisons justify them, without changing size limits, error semantics or published output. Retain both independent payload reads and hashes in explicit bundle verification: its authority is the current pinned files, never a generation or consumer cache. A manifest read cache is allowed only through a validated, immutable snapshot or demonstrably complete invalidation/versioning for mutable inputs. An explicit snapshot retains the version it admitted; callers recreate it when their manifest changes, and every selected payload read continues to check current bytes. Benchmark these paths separately and keep expensive runs opt-in rather than unconditional CI gates.

#### Decision 7.1.8 — Pinned consumers follow immutable builds through Renovate

**Approved by owner:** 2026-11-14 (live session): Zoo "does not use exact build pins … I'd like it to get updated via renovate bot." **Refines** Decision 7.1.5; Decision 9.1's retention preference applies.

A consumer that pins a rolling release no longer holds up its publish with copied release files and hand-opened re-pin PRs. The rolling release stays the current output under its fixed name. A release whose consumer opts in (`"updates": "renovate"` in `consumers.json`) also gets each new build as an immutable `<release>-v<N>` GitHub release, created by the publish workflow, never by hand. The consumer pins one version by its tar URL and sha256 in a `<release>.pin.json`, and Renovate moves that pin through the shared [`renovate/asset-releases.json`](../../renovate/asset-releases.json) preset, merging on the consumer's green CI. These versions exist for consumer updates, not as per-iteration review history: keep the newest five plus every version a consumer still pins. Releases without such a consumer stay rolling-only, and exact re-pins remain for consumers that have not opted in.

#### Decision 7.1.9 — Production Studio candidates: composable profiles and hash-bound manifests

**Approved by owner:** 2026-12-02, campaign [moenarch-games/mmorpg#1431](https://github.com/moenarch-games/mmorpg/issues/1431) (implemented in [#895](https://github.com/moritzbrantner/asset-tooling/issues/895)). **Refines** Decision 7.1.6 for assets reviewed through the Production Studio; the gallery and issue/PR review stay available for other work.

asset-tooling owns generation, processing profiles, authored proxy geometry and receipts; the game-neutral review service in the consuming game's tooling owns review tasks, comments, human decisions and audit history. Processing profiles are **compositions of capability facets** (static scenery, movable rigid, articulated, skinned living beings, vegetation, modular equipment, deformable), not an inheritance hierarchy, and unsupported cases such as deformable levels of detail are declared explicitly. A submitted candidate carries a versioned manifest binding its logical asset ID, artifact, recipe and profile/config SHA-256s, producer receipts and baseline; changed bytes are a new candidate. The manifest and its technical checks are **evidence, not approval**: only an authenticated human reviewer approves, for that exact revision, and the game integrates it separately. Candidate collision is review evidence; each game keeps authority over its colliders. Previews stay disposable; only submitted candidates are retained, under Decision 9.1.1.

## 8. Non-humanoid asset families

### 8.1. Zoo-first animated rigid quadrupeds

#### Question 8.1.1 — Source and deformation model for the first non-humanoid family

In [#128](https://github.com/moritzbrantner/asset-tooling/issues/128), should the first non-humanoid pipeline proof reuse **A:** Zoo's existing animated zebra with named rigid pivot joints, or create **B:** a newly authored skinned quadruped, or switch to **C:** an MMORPG wolf first? This choice separates source/model authorship from shared import, validation and packaging.

**Answered by Decision 8.1.2.**

#### Decision 8.1.2 — Reuse Zoo's existing animated zebra and introduce quadruped-rigid

**Approved by owner:** 2026-10-26, [#128 Q1](https://github.com/moritzbrantner/asset-tooling/issues/128). **Answers Question 8.1.1 (A).**

Package the **existing recognizable low-poly Zoo zebra as authored**, through the shared import/inspection/bundle boundaries. Introduce the minimal **`quadruped-rigid`** profile for named pivoted joint nodes and rigid parts, required `idle` and in-place `walk` clips, valid references and bounds, source/license lineage and stable bundle identity. A newly modeled, skinned animal or a new source generator is not required. This proves the actual Zoo art/deformation contract, not generic skinned quadruped support; do not claim broad skinned compatibility without a separate proof.

#### Question 8.1.3 — Boundary between asset-tooling and Zoo runtime proof

For [#128](https://github.com/moritzbrantner/asset-tooling/issues/128), should the work **A:** deliver the reusable profile, validation, inspectable animal bundle and a second compatible variant, leaving in-Zoo runtime adoption to Zoo's own issue; or **B:** also require the actual Zoo exhibit/runtime integration in this issue?

**Answered by Decision 8.1.4.**

#### Decision 8.1.4 — Deliver asset-tooling proof first; Zoo owns the playable adoption

**Approved by owner:** 2026-10-26, [#128 Q2](https://github.com/moritzbrantner/asset-tooling/issues/128). **Answers Question 8.1.3 (A).**

This issue delivers only the asset-tooling side: profile selection and domain-specific validation, rejection of invalid pivot/clip references and bounds, source lineage, packaging of the existing **zebra** for inspection in the **existing animation viewer**, and an additional compatible Zoo variant (for example, **giraffe**) through the same path. It documents follow-on work. [Zoo #112](https://github.com/moenarch-games/zoo/issues/112) keeps its independent acceptance of animated animals in a real guest-viewable themed exhibit. Later MMORPG creatures and much-later mounts are separate consumers; neither delays this proof. This refines delivery boundaries without bypassing source rights, bundle contracts or required visual review.

## 9. Durable asset storage and distribution

### 9.1. Local-first masters, recovery and public bundles

#### Decision 9.1.1 — Keep local masters, mirror offsite and distribute eligible bundles through GitHub Releases

**Approved by owner:** 2026-11-12, [#613](https://github.com/moritzbrantner/asset-tooling/issues/613). **Combined selection** of local-first storage (A), offsite mirror (B), and GitHub Releases (C); these are complementary roles, not alternatives.

Authoritative authored/source masters and deliberately retained binary versions should be available **locally first** through durable content-identified storage, while metadata, catalog identities, licenses and text retain ordinary Git history. This durable storage must not be confused with the disposable `.asset-tooling/cache` or `.asset-tooling/objects`. Local asset work must function offline. Maintain an **offsite mirror** of selected retained bytes and manifests for disaster recovery, with verifiable restoration; an encrypted external-drive backup may provide another recovery copy. Prefer cost-effective/free infrastructure where practical, without making any one distribution service the only recoverable copy.

**Use the existing GitHub Releases publishing pipeline** for legally redistributable, consumer-ready packages. Continue Decision 7.1.5's **single replaceable rolling release per experimental bundle** and deliberate consumer adoption; preserve existing pinned numbered releases while consumers need them. GitHub Releases is a public **distribution channel, not a canonical backup**, and must not expose raw Mixamo or other restricted inputs.

Keep roughly **3–5 useful recent binary revisions by default** rather than unlimited provisional histories; exempt consumer-pinned, published or otherwise necessary revisions, and never prune the last recoverable copy. Disposable previews remain replaceable under Decision 7.1.4. This retention preference does not override licensing, stable asset identities or active consumer dependencies.

**Migration boundary:** Existing `assets/canonical/` Git LFS source storage and `catalog/storage.json` are implemented and remain authoritative until a reviewed, restore-tested transition proves parity. This Decision sets a future storage direction; it is **not evidence that a local durable store, offsite backup or LFS migration has shipped**, and does not authorize deleting current Git LFS objects or history. Implementation is tracked in [#613](https://github.com/moritzbrantner/asset-tooling/issues/613).


#### Decision 9.1.2 — Encrypt offsite recovery backups by default

**Approved by owner:** 2026-11-12, [#613](https://github.com/moritzbrantner/asset-tooling/issues/613). **Option A** for offsite-backup protection; refines Decision 9.1.1 without changing the storage/distribution channels.

Every offsite mirror or external offsite backup of retained source/master blobs and manifests must be **encrypted before the data leaves the local machine**. Encryption is a default safety boundary, not an optional provider setting; selection, deduplication, incremental transfer, and integrity verification must not expose restricted source assets or sensitive manifest contents in public/plaintext. Choose an established, locally usable backup/encryption tool during implementation rather than inventing cryptography or committing secrets.

Recovery keys remain under the owner's local control and **outside Git, GitHub Releases, backup payloads, and public services**. Provide an independently recoverable offline key-copy procedure so loss of the main computer does not make the offsite backup permanently unreadable. A clean-directory restore test must prove decryption, hash-verification and reconstruction of retained revisions/manifests. No provider, subscription, migration, destructive pruning, or new production service is approved by this decision.

Public, legally redistributable **GitHub Releases remain a separate distribution channel**, not an encrypted recovery backup; preserve licensing and the existing rolling-release workflow.
