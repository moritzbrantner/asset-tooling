import test from "node:test";
import assert from "node:assert/strict";
import { renderCatalogAssetHtml, renderCatalogGalleryHtml } from "../src/catalog-pages-site.js";

function asset(overrides = {}) {
  return {
    id: "example.texture",
    title: "Example Texture",
    kind: "texture",
    mediaType: "image/png",
    provider: {
      id: "shared",
      label: "Shared Provider",
      homepage: "https://example.com/provider",
      distribution: "shared",
    },
    state: "pinned",
    license: {
      spdx: "CC0-1.0",
      attribution: "Example Artist",
      evidenceUrl: "https://example.com/license",
    },
    source: {
      url: "https://example.com/texture.png",
      upstreamId: "texture",
      revision: "abc123",
      path: "texture.png",
      sha256: "a".repeat(64),
      byteLength: 128,
    },
    storage: null,
    tags: ["material", "texture"],
    metadata: { purpose: "Gallery preview fixture" },
    ...overrides,
  };
}

function model(assets = [asset()]) {
  return {
    schemaVersion: 1,
    assets,
    providers: [{ id: "shared", label: "Shared Provider", distribution: "shared" }],
  };
}

test("gallery renders compact linked cards with image thumbnails and no provenance details", () => {
  const html = renderCatalogGalleryHtml(model());
  assert.match(html, /class="asset-card"/);
  assert.match(html, /class="thumbnail image-preview"/);
  assert.match(html, /src="https:\/\/example\.com\/texture\.png"/);
  assert.match(html, /href="assets\/example\.texture\/"/);
  assert.match(html, /View asset/);
  assert.match(html, /Gallery preview fixture/);
  assert.doesNotMatch(html, /SHA-256/);
  assert.doesNotMatch(html, /Source path/);
  assert.doesNotMatch(html, /abc123/);
});

test("gallery offers direct visual review of generated outputs", () => {
  const html = renderCatalogGalleryHtml(model());
  assert.match(html, /aria-label="Review generated assets"/);
  assert.match(html, /href="compare\/ranger\/"/);
  assert.match(html, /href="review\/warden-icons\/"/);
  assert.match(html, /512, 64, 48 and 32 px/);
});

test("gallery audio previews play on hover muted and expose an unmute control", () => {
  const html = renderCatalogGalleryHtml(model([
    asset({
      id: "example.audio",
      title: "Example Audio",
      kind: "audio",
      mediaType: "audio/wav",
      source: { ...asset().source, url: "https://example.com/audio.wav" },
    }),
  ]));
  assert.match(html, /<canvas class="waveform" data-waveform-src="https:\/\/example\.com\/audio\.wav"/);
  assert.match(html, /<audio class="hover-audio" muted preload="metadata" src="https:\/\/example\.com\/audio\.wav">/);
  assert.match(html, /class="audio-mute-toggle"/);
  assert.match(html, /aria-label="Unmute audio preview"/);
  assert.match(html, /pointerenter/);
  assert.match(html, /audio\.play\(\)/);
  assert.match(html, /decodeAudioData/);
});

test("gallery 3D models spin automatically while remaining lazy", () => {
  const html = renderCatalogGalleryHtml(model([
    asset({
      id: "example.mesh",
      title: "Example Mesh",
      kind: "mesh",
      mediaType: "model/gltf-binary",
      source: { ...asset().source, url: "https://example.com/model.glb" },
    }),
  ]));
  assert.match(html, /<model-viewer src="https:\/\/example\.com\/model\.glb"/);
  assert.match(html, /loading="lazy"/);
  assert.match(html, /auto-rotate auto-rotate-delay="0" rotation-per-second="18deg" autoplay/);
  assert.match(html, /Spinning 3D preview/);
  assert.match(html, /@google\/model-viewer@4\.3\.1\/dist\/model-viewer\.min\.js/);
});

test("animation-bearing 3D assets autoplay their embedded animation", () => {
  const html = renderCatalogGalleryHtml(model([
    asset({
      id: "example.animation",
      title: "Example Animation",
      kind: "mesh",
      mediaType: "model/gltf+json",
      tags: ["animation", "gltf"],
      source: { ...asset().source, url: "https://example.com/animated.gltf" },
    }),
  ]));
  assert.match(html, /autoplay/);
  assert.match(html, /Animated 3D preview/);
});

test("asset packs render a member carousel and classify audio packs as packs, not ZIP audio", () => {
  const html = renderCatalogGalleryHtml(model([
    asset({
      id: "example.audio-pack",
      title: "Example Audio Pack",
      kind: "audio-pack",
      mediaType: "application/zip",
      source: { ...asset().source, url: "https://example.com/archive.zip" },
      metadata: {
        purpose: "Pack fixture",
        previewMembers: [
          { title: "Click", mediaType: "audio/wav", url: "https://example.com/click.wav" },
          { title: "Hover", mediaType: "audio/wav", url: "https://example.com/hover.wav" },
        ],
      },
    }),
  ]));
  assert.match(html, /data-pack-carousel/);
  assert.match(html, /data-pack-prev/);
  assert.match(html, /data-pack-next/);
  assert.match(html, /1 \/ 2/);
  assert.match(html, /data-waveform-src="https:\/\/example\.com\/click\.wav"/);
  assert.doesNotMatch(html, /data-waveform-src="https:\/\/example\.com\/archive\.zip"/);
});

test("known catalog packs use presentation-only member hints", () => {
  const html = renderCatalogGalleryHtml(model([
    asset({
      id: "kenney.boardgame-pack-v1",
      title: "Board Game Pack",
      kind: "asset-pack",
      mediaType: "application/zip",
      source: { ...asset().source, url: "https://example.com/boardgame.zip" },
      metadata: { purpose: "Board game fixture" },
    }),
  ]));
  assert.match(html, /data-pack-carousel/);
  assert.match(html, /Ace of hearts/);
  assert.match(html, /cardHeartsA\.png/);
});

test("HDRI assets use a tonemapped pannable preview when one is available", () => {
  const html = renderCatalogGalleryHtml(model([
    asset({
      id: "example.hdri",
      title: "Example HDRI",
      kind: "hdri",
      mediaType: "image/x-exr",
      source: { ...asset().source, url: "https://example.com/studio.exr" },
      metadata: { previewUrl: "https://example.com/studio-preview.jpg" },
    }),
  ]));
  assert.match(html, /class="thumbnail hdri-preview" data-hdri-preview/);
  assert.match(html, /src="https:\/\/example\.com\/studio-preview\.jpg"/);
  assert.match(html, /Tonemapped HDRI · move to pan/);
  assert.match(html, /pointermove/);
});

test("individual audio pages render waveform plus native playback and hidden provenance details", () => {
  const audio = asset({
    id: "example.audio",
    title: "Example Audio",
    kind: "audio",
    mediaType: "audio/wav",
    source: { ...asset().source, url: "https://example.com/audio.wav" },
    storage: { kind: "git-lfs", path: "assets/canonical/example.audio/audio.wav" },
  });
  const html = renderCatalogAssetHtml(audio);
  assert.match(html, /Asset details/);
  assert.match(html, /SHA-256/);
  assert.match(html, /Source path/);
  assert.match(html, /abc123/);
  assert.match(html, /git-lfs · assets\/canonical\/example\.audio\/audio\.wav/);
  assert.match(html, /<canvas class="waveform" data-waveform-src="https:\/\/example\.com\/audio\.wav"/);
  assert.match(html, /<audio controls preload="none" src="https:\/\/example\.com\/audio\.wav"><\/audio>/);
  assert.match(html, /href="\.\.\/\.\.\/#asset-example\.audio">← Back to gallery<\/a>/);
});

test("individual 3D pages remain interactive while rotating and animating", () => {
  const mesh = asset({
    id: "example.mesh",
    title: "Example Mesh",
    kind: "mesh",
    mediaType: "model/gltf-binary",
    source: { ...asset().source, url: "https://example.com/model.glb" },
  });
  const html = renderCatalogAssetHtml(mesh);
  assert.match(html, /@google\/model-viewer@4\.3\.1\/dist\/model-viewer\.min\.js/);
  assert.match(html, /<model-viewer src="https:\/\/example\.com\/model\.glb"/);
  assert.match(html, /loading="eager"/);
  assert.match(html, /auto-rotate auto-rotate-delay="0" rotation-per-second="18deg" autoplay camera-controls/);
  assert.match(html, /Drag to orbit · model spins automatically/);
});

test("archive assets without preview members retain a deterministic fallback visualization", () => {
  const html = renderCatalogGalleryHtml(model([
    asset({
      id: "example.pack",
      title: "Example Pack",
      kind: "asset-pack",
      mediaType: "application/zip",
      source: { ...asset().source, url: "https://example.com/archive.zip" },
      metadata: { previewMembers: [] },
    }),
  ]));
  assert.match(html, /preview-archive/);
  assert.match(html, />Asset pack</);
});

test("gallery and asset pages escape catalog strings in HTML attributes and text", () => {
  const hostile = asset({
    id: "example.hostile",
    title: '"><script>alert(1)</script>',
    metadata: { purpose: '<img src=x onerror="alert(2)">' },
  });
  const gallery = renderCatalogGalleryHtml(model([hostile]));
  const detail = renderCatalogAssetHtml(hostile);
  for (const html of [gallery, detail]) {
    assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
    assert.doesNotMatch(html, /<img src=x onerror=/);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  }
});

test("generated recipe GLBs and PNGs preview on both gallery and detail routes", () => {
  const generatedMesh = asset({
    id: "rock.rounded", title: "Rock", state: "recipe", kind: "mesh", mediaType: "model/gltf-binary",
    source: { ...asset().source, url: null, sha256: null }, 
    metadata: { purpose: "Preview fixture", previewUrl: "previews/rock.rounded.glb" },
  });
  const generatedImage = asset({
    id: "surface.soil-fine", title: "Soil", state: "recipe",
    source: { ...asset().source, url: null, sha256: null },
    metadata: { purpose: "Preview fixture", previewUrl: "previews/surface.soil-fine.png" },
  });
  const gallery = renderCatalogGalleryHtml(model([generatedMesh, generatedImage]));
  assert.match(gallery, /<model-viewer src="previews\/rock\.rounded\.glb"/);
  assert.match(gallery, /src="previews\/surface\.soil-fine\.png"/);
  assert.match(gallery, /class="thumbnail image-preview recipe-preview"/);
  assert.doesNotMatch(gallery, /preview-model/);
  assert.match(renderCatalogAssetHtml(generatedMesh), /src="\.\.\/\.\.\/previews\/rock\.rounded\.glb"/);
  assert.match(renderCatalogAssetHtml(generatedImage), /src="\.\.\/\.\.\/previews\/surface\.soil-fine\.png"/);
});

test("generated effect sequences, feedback audio and tile kits use the existing previews", () => {
  const sequence = asset({
    id: "effect-sequence.ring.strong", state: "recipe", kind: "effect-sequence", mediaType: "",
    source: { ...asset().source, url: null },
    metadata: { purpose: "Animated artwork", previewMembers: [
      { title: "Frame 1", mediaType: "image/png", url: "previews/effect-sequence.ring.strong.frame-000.png" },
      { title: "Frame 2", mediaType: "image/png", url: "previews/effect-sequence.ring.strong.frame-001.png" },
    ] },
  });
  const feedback = asset({
    id: "feedback.ui.reward-pulse", state: "recipe", kind: "feedback-kit", mediaType: "",
    source: { ...asset().source, url: null },
    metadata: { purpose: "Sound and animation", previewMembers: [
      { title: "Visual", mediaType: "image/png", url: "previews/feedback.ui.reward-pulse.strong.png" },
      { title: "Sound", mediaType: "audio/wav", url: "previews/feedback.ui.reward-pulse.strong.wav" },
    ] },
  });
  const transition = asset({
    id: "transition.grass-soil-corners", state: "recipe", kind: "asset-pack", mediaType: "",
    source: { ...asset().source, url: null },
    metadata: { purpose: "Tile kit", previewUrl: "previews/transition.grass-soil-corners.png" },
  });
  const gallery = renderCatalogGalleryHtml(model([sequence, feedback, transition]));
  assert.match(gallery, /data-pack-carousel/);
  assert.match(gallery, /data-waveform-src="previews\/feedback\.ui\.reward-pulse\.strong\.wav"/);
  assert.match(gallery, /src="previews\/transition\.grass-soil-corners\.png"/);
  const detail = renderCatalogAssetHtml(feedback);
  assert.match(detail, /data-waveform-src="\.\.\/\.\.\/previews\/feedback\.ui\.reward-pulse\.strong\.wav"/);
  assert.match(detail, /src="\.\.\/\.\.\/previews\/feedback\.ui\.reward-pulse\.strong\.png"/);
});

test("texture maps load scaled previews and keep the original as the fallback", () => {
  const original = "https://dl.polyhaven.org/file/ph-assets/Textures/jpg/2k/broken_wall/broken_wall_nor_gl_2k.jpg";
  const texture = asset({ source: { ...asset().source, url: original } });
  const scaled = "https://cdn.polyhaven.com/asset_img/map_previews/broken_wall/broken_wall_nor_gl_1k.jpg?width=";
  assert.ok(renderCatalogGalleryHtml(model([texture])).includes(`<img src="${scaled}480" data-original-src="${original}"`));
  const detail = renderCatalogAssetHtml(texture);
  assert.ok(detail.includes(`<img src="${scaled}1024" data-original-src="${original}"`));
  assert.ok(detail.includes(`<a href="${original}" rel="noreferrer">Open source asset</a>`));
});

test("every card can be linked to and each filter says how many cards it holds", () => {
  const html = renderCatalogGalleryHtml(model([asset(), asset({ id: "example.audio", kind: "audio", mediaType: "audio/wav" })]));
  assert.match(html, /<article class="asset-card" id="asset-example\.texture"/);
  assert.match(html, /<option value="texture">texture \(1\)<\/option>/);
  assert.match(html, /<option value="shared">Shared Provider \(2\)<\/option>/);
});

test("gallery and asset pages carry an icon and link-preview tags", () => {
  const detail = renderCatalogAssetHtml(asset());
  for (const html of [renderCatalogGalleryHtml(model()), detail]) assert.match(html, /<link rel="icon" href="data:image\/svg\+xml,/);
  assert.match(detail, /<meta property="og:title" content="Example Texture">/);
  assert.match(detail, /<meta property="og:url" content="https:\/\/moritzbrantner\.github\.io\/asset-tooling\/assets\/example\.texture\/">/);
  assert.match(detail, /<meta property="og:image" content="https:\/\/example\.com\/texture\.png">/);
});
