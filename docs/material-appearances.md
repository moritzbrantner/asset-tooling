# Material appearance families

`asset-tooling/recipes/material-appearances` maps stable state ids to appearances of one [procedural material](procedural-materials.md), such as dry, damp and wet soil. It is the surface family slice of #141, using the same pattern as the [tree appearance family](tree-appearances.md): one declared base, explicit shared components and state-specific changes. Until #955 it was `asset-tooling/recipes/surface-appearances` over the retired surface-texture recipes.

```ts
import { MATERIAL_APPEARANCE_PRESETS, executeMaterialAppearanceFamily } from "asset-tooling/recipes/material-appearances";

const family = await executeMaterialAppearanceFamily(root, MATERIAL_APPEARANCE_PRESETS.soilMoisture);
// Rebuild one edited state only: the base's height and normal are stored once and the state's colour and roughness.
const wet = await executeMaterialAppearanceFamily(root, editedFamily, { states: ["wet"] });
```

## Contract

A family has exactly `schemaVersion: 1`, `id` (portable lowercase token), `base` (a complete [procedural material preset](procedural-materials.md#generators)) and 1–8 `states`. Each state has exactly `id` and `params`. State ids are unique and the result orders them by id, so declaration order never changes identities.

Invariants are explicit (`MATERIAL_APPEARANCE_INVARIANTS`): height and normal are shared, and only colour and roughness vary. A state may change only `colour`, `plantColour`, `gapColour`, `roughness` and `moisture` (`MATERIAL_APPEARANCE_PARAMS`), and only those its base's family has. None of them moves the relief; changing the relief means changing `base`, which changes every state. Every state is validated by the material's own preset validation before anything is stored.

The family generates the base once and stores its height and normal, then generates each state and stores its colour and roughness through [`storeProceduralMaterial`](procedural-materials.md#as-asset-objects). A state whose height or normal differs from the base's fails closed before any of it is stored. `states` builds only the named states. An AbortSignal is checked between states; a cancelled call returns no result.

## Preset and example

`MATERIAL_APPEARANCE_PRESETS.soilMoisture` (`soil.moisture`) derives `dry`, `damp` and `wet` from the shipped `ground.soil.fine` preset. Wetter states are darker and less rough (the ground's `moisture`). These are cosmetic appearances. The game decides when soil is wet, and switching appearance changes no collision, saved state or simulation RNG.

Run `bun examples/material-appearances/build.ts` with the configured FFmpeg codec. It cold-replays the family, checks that each single-state rebuild matches the full result, and writes the shared height/normal, per-state colour/roughness PNGs and `family.json` to the ignored `.artifacts/material-appearances/`.

Run `bun test test/material-appearances.test.ts`. It checks every stored map against the generator, the shared relief, id ordering, cold and single-state replay, rejected relief changes and cancellation.

#141 stays open for prop intact/damaged/repaired families, packaging selected states, workbench comparison and consumer-camera/game acceptance.
