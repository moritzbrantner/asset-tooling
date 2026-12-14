import { Logger, NodeIO, type Material, type Primitive, type vec4 } from "@gltf-transform/core";
import { KHRTextureBasisu } from "@gltf-transform/extensions";
import { joinPrimitives, listTextureInfoByMaterial, prune, weld } from "@gltf-transform/functions";
import { storeAssetObject } from "./asset-store.js";
import type { KitPart } from "./kit-bundle.js";

const releaseLogger = new Logger(Logger.Verbosity.WARN);
const PALETTE_FIELDS = new Set(["name", "baseColorFactor"]);
type Palette = { name: string; ceiling: vec4 };

/** Move tints into the vertex stream so equal render states can share one material. */
export async function packSettlementRelease(root: string, parts: readonly KitPart[]) {
  // Compute groups before modifying any documents. The first member's name names
  // the palette across the release, including when a prop uses only one of its tints.
  const groups: { base: Material; members: Material[] }[] = [];
  for (const { document } of parts) {
    for (const material of document.getRoot().listMaterials()) {
      if (material.getAlphaMode() !== "OPAQUE" || material.getBaseColorFactor()[3] !== 1) continue;
      // Preserve the published Outpost texture materials' semantic names.
      if (listTextureInfoByMaterial(material).length && !material.getName().startsWith("outpost-hay-body-")) continue;
      const group = groups.find(candidate => candidate.base.equals(material, PALETTE_FIELDS));
      if (group) group.members.push(material);
      else groups.push({ base: material, members: [material] });
    }
  }
  const paletteGroups = new Map<Material, Palette>();
  for (const { base, members } of groups) {
    if (new Set(members.map(material => material.getName())).size <= 1) continue;
    const ceiling: vec4 = [0, 0, 0, 1];
    // Span only the authored tint range to minimize 8-bit color error.
    for (const material of members) {
      const tint = material.getBaseColorFactor();
      for (const channel of [0, 1, 2] as const) ceiling[channel] = Math.max(ceiling[channel], tint[channel]);
    }
    const group = { name: base.getName(), ceiling };
    for (const material of members) paletteGroups.set(material, group);
  }

  return Promise.all(parts.map(async ({ asset, document }) => {
    const palettes = new Map<Palette, Material>();
    for (const mesh of document.getRoot().listMeshes()) {
      const byPalette = new Map<Material, Map<string, Primitive[]>>();
      for (const primitive of mesh.listPrimitives()) {
        const material = primitive.getMaterial();
        if (!material) continue;
        const textureInfos = listTextureInfoByMaterial(material);
        for (const semantic of primitive.listSemantics()) {
          if (semantic.startsWith("TEXCOORD_") && !textureInfos.some(info => semantic === `TEXCOORD_${info.getTexCoord()}`)) {
            primitive.setAttribute(semantic, null);
          }
        }
        if (!material.getNormalTexture()) primitive.setAttribute("TANGENT", null);
        const paletteGroup = paletteGroups.get(material);
        if (!paletteGroup) continue;
        const { name, ceiling } = paletteGroup;
        let palette = palettes.get(paletteGroup);
        if (!palette) {
          palette = material.clone().setName(name).setBaseColorFactor(ceiling);
          palettes.set(paletteGroup, palette);
        }
        const original = primitive.getAttribute("COLOR_0");
        const position = primitive.getAttribute("POSITION")!;
        const count = position.getCount();
        const tint = material.getBaseColorFactor();
        const multipliers = tint.map((factor, channel) => factor / (ceiling[channel] || 1));
        const color = document.createAccessor()
          .setType("VEC4")
          .setArray(new Uint8Array(count * 4))
          .setNormalized(true)
          .setBuffer(position.getBuffer());
        const values = [1, 1, 1, 1];
        const shown = [1, 1, 1, 1];
        for (let i = 0; i < count; i++) {
          original?.getElement(i, values);
          for (let channel = 0; channel < 4; channel++) {
            shown[channel] = (values[channel] ?? 1) * multipliers[channel]!;
          }
          color.setElement(i, shown);
        }
        primitive.setAttribute("COLOR_0", color).setMaterial(palette);
        let streams = byPalette.get(palette);
        if (!streams) {
          streams = new Map();
          byPalette.set(palette, streams);
        }
        const layout = primitive.listSemantics().sort().map(semantic => {
          const accessor = primitive.getAttribute(semantic)!;
          return `${semantic}:${accessor.getType()}:${accessor.getComponentType()}:${accessor.getNormalized()}`;
        }).join(",");
        const key = `${primitive.getMode()}:${layout}`;
        const group = streams.get(key);
        if (group) group.push(primitive);
        else streams.set(key, [primitive]);
      }
      for (const streams of byPalette.values()) {
        for (const primitives of streams.values()) {
          if (primitives.length < 2) continue;
          const combined = joinPrimitives(primitives);
          for (const primitive of primitives) primitive.dispose();
          mesh.addPrimitive(combined);
        }
      }
    }
    await document.setLogger(releaseLogger).transform(weld(), prune({ keepAttributes: true, keepLeaves: true, keepSolidTextures: true }));
    return (await storeAssetObject(root, {
      bytes: await new NodeIO().registerExtensions([KHRTextureBasisu]).writeBinary(document), kind: asset.kind, mediaType: asset.mediaType,
    })).asset;
  }));
}
