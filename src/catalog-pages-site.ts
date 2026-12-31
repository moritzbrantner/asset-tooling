import { createCatalogPagesModel } from "./catalog-pages.js";
import { CATALOG_PREVIEW_HINTS } from "./catalog-preview-hints.js";
import { pageHeadTags } from "./pages-head.js";
import { animationViewerHrefFromAssetPage, isAnimationViewerEligible } from "./animation-viewer-eligibility.js";

export { createCatalogPagesModel };

const MODEL_VIEWER_MODULE = "https://cdn.jsdelivr.net/npm/@google/model-viewer@4.3.1/dist/model-viewer.min.js";

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const STATE_MEANINGS = Object.freeze({
  recipe: "asset-tooling generates it on demand",
  canonical: "the verified file is stored in this repository",
  pinned: "downloaded from its provider, with the exact file recorded",
  candidate: "listed for possible use, exact file not recorded yet",
});

function cardAnchor(id) {
  return `asset-${id}`;
}

const POLY_HAVEN_MAP = /^https:\/\/dl\.polyhaven\.org\/file\/ph-assets\/(?:Textures|Models)\/jpg\/\w+\/([^/]+)\/([^/]+)_\d+k\.jpg$/;

/** Poly Haven serves its texture maps scaled down; the full 2K and 4K files run to several megabytes each. */
function scaledImageUrl(url, width) {
  const map = POLY_HAVEN_MAP.exec(url);
  return map ? `https://cdn.polyhaven.com/asset_img/map_previews/${map[1]}/${map[2]}_1k.jpg?width=${width}` : url;
}

function previewImage(url, alt, detail) {
  const scaled = scaledImageUrl(url, detail ? 1024 : 480);
  const original = scaled === url ? "" : ` data-original-src="${escapeHtml(url)}"`;
  return `<img src="${escapeHtml(scaled)}"${original} alt="${escapeHtml(alt)}" loading="lazy" decoding="async">`;
}

function assetPath(asset) {
  return `assets/${encodeURIComponent(asset.id)}/`;
}

function previewConfig(asset) {
  const hint = CATALOG_PREVIEW_HINTS[asset.id] ?? {};
  const metadata = asset.metadata ?? {};
  const configuredMembers = Array.isArray(metadata.previewMembers) ? metadata.previewMembers : hint.members;
  const members = Array.isArray(configuredMembers)
    ? configuredMembers.filter(
        (member) => member && typeof member === "object" && typeof member.url === "string" && member.url.length > 0,
      )
    : [];
  const previewUrl =
    typeof metadata.previewUrl === "string" && metadata.previewUrl.length > 0
      ? metadata.previewUrl
      : typeof hint.previewUrl === "string"
        ? hint.previewUrl
        : null;
  return { members, previewUrl };
}

function previewKind(asset) {
  if (asset.kind === "effect-sequence" || asset.kind === "feedback-kit" ||
      asset.mediaType === "application/zip" || asset.kind.includes("pack")) return "archive";
  if (asset.kind === "hdri" || asset.mediaType === "image/x-exr") return "hdri";
  if (asset.mediaType.startsWith("image/") || asset.kind === "image" || asset.kind === "texture") return "image";
  if (asset.mediaType.startsWith("audio/") || asset.kind === "audio") return "audio";
  if (asset.mediaType.startsWith("model/") || asset.kind === "mesh" || asset.kind === "animation") return "model";
  return "asset";
}

function memberKind(member) {
  const mediaType = typeof member.mediaType === "string" ? member.mediaType : "";
  if (mediaType.startsWith("image/")) return "image";
  if (mediaType.startsWith("audio/")) return "audio";
  if (mediaType.startsWith("model/")) return "model";
  return "asset";
}

function assetHasAudioPreview(asset) {
  if (previewKind(asset) === "audio" && (asset.source.url || previewConfig(asset).previewUrl)) return true;
  return previewConfig(asset).members.some((member) => memberKind(member) === "audio");
}

function assetHasModelPreview(asset) {
  if (previewKind(asset) === "model" && (asset.source.url || previewConfig(asset).previewUrl)) return true;
  return previewConfig(asset).members.some((member) => memberKind(member) === "model");
}

function assetHasCarousel(asset) {
  return previewKind(asset) === "archive" && previewConfig(asset).members.length > 0;
}

function assetHasHdriPreview(asset) {
  return previewKind(asset) === "hdri" && Boolean(previewConfig(asset).previewUrl);
}

const NO_PREVIEW = `<small>No preview available</small>`;

function iconFor(kind) {
  if (kind === "audio") {
    return `<svg viewBox="0 0 96 64" role="img" aria-label="Audio asset"><path d="M18 36h10l13 11V17L28 28H18z" fill="currentColor"/><path d="M53 26c5 5 5 11 0 16M61 19c9 9 9 23 0 32" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/></svg>`;
  }
  if (kind === "model") {
    return `<svg viewBox="0 0 96 64" role="img" aria-label="3D asset"><path d="M48 10 76 25 48 40 20 25zM20 25v20l28 15V40zm56 0v20L48 60V40z" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/></svg>`;
  }
  if (kind === "archive") {
    return `<svg viewBox="0 0 96 64" role="img" aria-label="Asset pack"><rect x="18" y="16" width="60" height="38" rx="5" fill="none" stroke="currentColor" stroke-width="4"/><path d="M28 28h40M28 39h26" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></svg>`;
  }
  if (kind === "hdri") {
    return `<svg viewBox="0 0 96 64" role="img" aria-label="HDRI asset"><ellipse cx="48" cy="32" rx="34" ry="22" fill="none" stroke="currentColor" stroke-width="4"/><path d="M14 32h68M48 10c11 12 11 32 0 44M48 10c-11 12-11 32 0 44" fill="none" stroke="currentColor" stroke-width="3"/></svg>`;
  }
  return `<svg viewBox="0 0 96 64" role="img" aria-label="Asset"><path d="M26 18h44v34H26zM34 26h28v18H34z" fill="none" stroke="currentColor" stroke-width="4"/></svg>`;
}

function muteToggle() {
  return `<button class="audio-mute-toggle" type="button" data-muted="true" aria-label="Unmute audio preview" title="Unmute audio preview">
    <svg class="icon-muted" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4h4l5 4V6L8 10H4zm12.2-.8 4.6 4.6m0-4.6-4.6 4.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
    <svg class="icon-volume" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4h4l5 4V6L8 10H4zm12-1.5c2 2 2 5 0 7m2.7-9.7c3.5 3.5 3.5 8.9 0 12.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
  </button>`;
}

function renderWaveformPreview(asset, { detail, nested = false }) {
  const className = detail
    ? "asset-preview audio-preview waveform-preview"
    : nested
      ? "pack-member-preview audio-preview waveform-preview"
      : "thumbnail audio-preview waveform-preview";
  const label = `${asset.title} waveform`;
  const player = detail
    ? `<audio controls preload="none" src="${escapeHtml(asset.source.url)}"></audio>`
    : `<audio class="hover-audio" muted preload="metadata" src="${escapeHtml(asset.source.url)}"></audio>${muteToggle()}`;
  const hoverAttribute = detail ? "" : " data-hover-audio";
  return `<div class="${className}"${hoverAttribute}>
    <canvas class="waveform" data-waveform-src="${escapeHtml(asset.source.url)}" role="img" aria-label="${escapeHtml(label)}"></canvas>
    <span class="preview-status" aria-live="polite">Loading waveform…</span>
    ${player}
  </div>`;
}

function renderModelPreview(asset, { detail, nested = false }) {
  const className = detail
    ? "asset-preview model-preview interactive-model"
    : nested
      ? "pack-member-preview model-preview"
      : "thumbnail model-preview";
  const animated = asset.kind === "animation" || asset.tags?.includes("animation") || asset.metadata?.animated === true;
  const controls = detail ? " camera-controls" : "";
  const loading = detail ? "eager" : "lazy";
  const hint = animated
    ? detail
      ? "Drag to orbit · animation loops automatically"
      : "Animated 3D preview"
    : detail
      ? "Drag to orbit · model spins automatically"
      : "Spinning 3D preview";
  return `<div class="${className}">
    <model-viewer src="${escapeHtml(asset.source.url)}" alt="${escapeHtml(asset.title)} 3D preview" loading="${loading}" interaction-prompt="none" shadow-intensity="1" exposure="1" auto-rotate auto-rotate-delay="0" rotation-per-second="18deg" autoplay${controls}></model-viewer>
    <span class="preview-status">${hint}</span>
  </div>`;
}

function renderHdriPreview(asset, { detail }) {
  const config = previewConfig(asset);
  const className = detail ? "asset-preview hdri-preview" : "thumbnail hdri-preview";
  if (!config.previewUrl) {
    return `<div class="${className} fallback-preview preview-hdri">${iconFor("hdri")}<span>HDRI</span>${NO_PREVIEW}</div>`;
  }
  return `<div class="${className}" data-hdri-preview>
    <img class="hdri-panorama" src="${escapeHtml(config.previewUrl)}" alt="${escapeHtml(asset.title)} tonemapped HDRI preview" loading="lazy">
    <span class="preview-status">Tonemapped HDRI · move to pan</span>
  </div>`;
}

function pageMediaUrl(url, detail) {
  // The gallery lives at /; asset detail pages are two levels below it.
  return detail && typeof url === "string" && url.startsWith("previews/") ? "../../" + url : url;
}

function renderPackMember(member, { detail }) {
  const url = pageMediaUrl(member.url, detail);
  const title = typeof member.title === "string" && member.title.length > 0 ? member.title : "Pack member";
  const mediaType = typeof member.mediaType === "string" ? member.mediaType : "application/octet-stream";
  const kind = memberKind(member);
  if (kind === "image") {
    return `<div class="pack-member-preview image-preview">${previewImage(url, title, detail)}</div>`;
  }
  if (kind === "audio") {
    return renderWaveformPreview(
      { title, kind: "audio", mediaType, source: { url }, tags: [], metadata: {} },
      { detail: false, nested: true },
    );
  }
  if (kind === "model") {
    return renderModelPreview(
      {
        title,
        kind: typeof member.kind === "string" ? member.kind : "mesh",
        mediaType,
        source: { url },
        tags: Array.isArray(member.tags) ? member.tags : [],
        metadata: member.metadata ?? {},
      },
      { detail: false, nested: true },
    );
  }
  return `<div class="pack-member-preview fallback-preview">${iconFor("asset")}<span>${escapeHtml(title)}</span></div>`;
}

function renderPackPreview(asset, { detail }) {
  const members = previewConfig(asset).members;
  const className = detail ? "asset-preview pack-preview" : "thumbnail pack-preview";
  if (!members.length) {
    return `<div class="${className} fallback-preview preview-archive">${iconFor("archive")}<span>Asset pack</span>${NO_PREVIEW}</div>`;
  }
  const slides = members
    .map(
      (member, index) => `<div class="pack-slide" data-pack-slide data-title="${escapeHtml(member.title ?? `Member ${index + 1}`)}"${index === 0 ? "" : " hidden"}>${renderPackMember(member, { detail })}</div>`,
    )
    .join("");
  return `<div class="${className}" data-pack-carousel tabindex="0" aria-label="${escapeHtml(asset.title)} member previews">
    <div class="pack-slides">${slides}</div>
    <button class="pack-arrow pack-prev" type="button" data-pack-prev aria-label="Previous pack member">‹</button>
    <button class="pack-arrow pack-next" type="button" data-pack-next aria-label="Next pack member">›</button>
    <span class="pack-caption"><span data-pack-title>${escapeHtml(members[0].title ?? "Pack member")}</span><span aria-hidden="true"> · </span><span data-pack-index>1 / ${members.length}</span></span>
  </div>`;
}

function renderThumbnail(asset, { detail = false } = {}) {
  const kind = previewKind(asset);
  const className = detail ? "asset-preview" : "thumbnail";
  const config = previewConfig(asset);
  const url = pageMediaUrl(config.previewUrl || asset.source.url, detail);
  const preview = { ...asset, source: { ...asset.source, url } };
  if (kind === "archive" && config.members.length) return renderPackPreview(asset, { detail });
  // Single-image asset packs (e.g. a complete tile atlas) do not need carousel controls.
  if (kind === "archive" && (!url || !url.endsWith(".png"))) return renderPackPreview(asset, { detail });
  if (kind === "hdri") return renderHdriPreview(asset, { detail });
  if ((kind === "image" || kind === "archive") && url) {
    const recipeClass = asset.state === "recipe" ? " recipe-preview" : "";
    // The "off" intensity of an effect is a transparent image, which otherwise looks like a preview that failed to load.
    const note = asset.state === "recipe" && asset.id.endsWith(".off") ? `<span class="preview-status">Off: draws nothing</span>` : "";
    return `<div class="${className} image-preview${recipeClass}">${previewImage(url, `${asset.title} preview`, detail)}${note}</div>`;
  }
  if (kind === "audio" && url) return renderWaveformPreview(preview, { detail });
  if (kind === "model" && url) return renderModelPreview(preview, { detail });
  return `<div class="${className} fallback-preview preview-${kind}">${iconFor(kind)}<span>${escapeHtml(kind === "model" ? "3D model" : kind === "asset" ? asset.kind : kind)}</span>${NO_PREVIEW}</div>`;
}

function renderTags(tags, limit = tags.length) {
  return tags
    .slice(0, limit)
    .map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`)
    .join("");
}

function searchableText(asset) {
  return [
    asset.id,
    asset.title,
    asset.kind,
    asset.mediaType,
    asset.provider.label,
    asset.license.spdx,
    asset.license.attribution,
    asset.metadata.purpose,
    asset.metadata.recipe,
    asset.metadata.availability,
    ...asset.tags,
    ...(asset.members ?? []).flatMap((member) => [member.id, member.title, member.path]),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function renderMemberList(asset, { detail }) {
  const members = Array.isArray(asset.members) ? asset.members : [];
  if (!members.length) return "";
  const prefix = detail ? "../" : "assets/";
  const items = members
    .map(
      (member) => `<li><a href="${prefix}${encodeURIComponent(member.id)}/">${escapeHtml(member.title)}</a> <code>${escapeHtml(member.path)}</code> <span class="member-state">${escapeHtml(member.state)}</span></li>`,
    )
    .join("");
  const label = `${members.length} archive ${members.length === 1 ? "member" : "members"}`;
  return `<details class="archive-members"><summary>${escapeHtml(label)}</summary><ul>${items}</ul></details>`;
}

function renderCard(asset) {
  const purpose = asset.metadata.purpose
    ? `<p class="purpose">${escapeHtml(asset.metadata.purpose)}</p>`
    : "";
  const tags = asset.tags.length ? `<div class="tags">${renderTags(asset.tags, 4)}</div>` : "";
  return `<article class="asset-card" id="${escapeHtml(cardAnchor(asset.id))}" data-search="${escapeHtml(searchableText(asset))}" data-state="${escapeHtml(asset.state)}" data-kind="${escapeHtml(asset.kind)}" data-provider="${escapeHtml(asset.provider.id)}" data-added="${escapeHtml(asset.addedAt ?? "")}">
  ${renderThumbnail(asset)}
  <div class="card-body">
    <div class="card-heading">
      <div>
        <p class="eyebrow">${escapeHtml(asset.kind)} · ${escapeHtml(asset.provider.label)}</p>
        <h2><a href="${assetPath(asset)}">${escapeHtml(asset.title)}</a></h2>
      </div>
      <span class="state" title="${escapeHtml(STATE_MEANINGS[asset.state] ?? "")}">${escapeHtml(asset.state)}</span>
    </div>
    ${purpose}
    ${tags}
    ${renderMemberList(asset, { detail: false })}
    ${asset.addedAt ? `<p class="added">Added <time datetime="${escapeHtml(asset.addedAt)}">${escapeHtml(asset.addedAt)}</time></p>` : ""}
    <a class="details-link" href="${assetPath(asset)}">View asset</a>
  </div>
</article>`;
}

function selectOptions(values) {
  return values.map(({ value, label }) => `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`).join("");
}

/** One filter option per value the gallery's cards use, with the number of cards behind it. */
function countedOptions(cards, valueOf, labelOf = (value) => value) {
  const counts = new Map();
  for (const card of cards) counts.set(valueOf(card), (counts.get(valueOf(card)) ?? 0) + 1);
  return [...counts]
    .map(([value, count]) => ({ value, label: `${labelOf(value)} (${count})` }))
    .sort((left, right) => left.label.localeCompare(right.label, "en"));
}

/** Loading, failure and reduced-motion states of image and 3D previews. */
function previewStateScript() {
  return `<script>
(() => {
  function showMissing(image) {
    const note = document.createElement("p");
    note.className = "preview-missing";
    note.textContent = "Preview could not be loaded";
    image.replaceWith(note);
  }
  function imageFailed(image) {
    const original = image.dataset.originalSrc;
    if (!original) { showMissing(image); return; }
    delete image.dataset.originalSrc;
    image.src = original;
  }
  document.addEventListener("error", (event) => {
    if (event.target instanceof HTMLImageElement) imageFailed(event.target);
  }, true);
  for (const image of document.images) if (image.complete && image.currentSrc && !image.naturalWidth) imageFailed(image);

  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const models = [...document.querySelectorAll("model-viewer")];
  for (const model of models) {
    const status = model.parentElement.querySelector(".preview-status");
    const ready = still ? (model.hasAttribute("camera-controls") ? "Drag to orbit" : "3D preview") : status.textContent;
    if (still) { model.removeAttribute("auto-rotate"); model.removeAttribute("autoplay"); }
    status.textContent = "Loading 3D preview…";
    model.addEventListener("load", () => { status.textContent = ready; });
    model.addEventListener("error", () => { status.textContent = "3D preview could not be loaded"; });
  }
  addEventListener("load", () => {
    if (!models.length || customElements.get("model-viewer")) return;
    for (const model of models) model.parentElement.querySelector(".preview-status").textContent = "3D preview could not be loaded";
  });
})();
</script>`;
}

function modelViewerModuleScript(enabled) {
  return enabled ? `<script type="module" src="${MODEL_VIEWER_MODULE}"></script>` : "";
}

function waveformRuntimeScript(enabled) {
  if (!enabled) return "";
  return `<script>
(() => {
  const buffers = new Map();
  const rendered = new WeakMap();
  let activeHoverAudio = null;

  function decoder() {
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (Offline) return { context: new Offline(1, 1, 44100), close: false };
    const Realtime = window.AudioContext || window.webkitAudioContext;
    if (!Realtime) throw new Error("Web Audio API unavailable");
    return { context: new Realtime(), close: true };
  }

  function loadBuffer(source) {
    if (!buffers.has(source)) {
      buffers.set(source, (async () => {
        const response = await fetch(source, { mode: "cors" });
        if (!response.ok) throw new Error("Audio preview request failed");
        const bytes = await response.arrayBuffer();
        const { context, close } = decoder();
        try {
          return await context.decodeAudioData(bytes);
        } finally {
          if (close && typeof context.close === "function") context.close().catch(() => {});
        }
      })());
    }
    return buffers.get(source);
  }

  function formatDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return "Waveform";
    const total = Math.round(seconds);
    const minutes = Math.floor(total / 60);
    const remainder = String(total % 60).padStart(2, "0");
    return minutes + ":" + remainder;
  }

  function draw(canvas, buffer) {
    const width = Math.max(1, Math.floor(canvas.clientWidth));
    const height = Math.max(1, Math.floor(canvas.clientHeight));
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const pixelWidth = Math.max(1, Math.floor(width * ratio));
    const pixelHeight = Math.max(1, Math.floor(height * ratio));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.strokeStyle = getComputedStyle(canvas).color;
    context.lineWidth = Math.max(1, Math.min(2, width / 320));
    context.globalAlpha = 0.86;

    const bins = Math.max(1, Math.min(720, width));
    const samples = buffer.length;
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
    context.beginPath();
    for (let bin = 0; bin < bins; bin += 1) {
      const start = Math.floor((bin * samples) / bins);
      const end = Math.max(start + 1, Math.floor(((bin + 1) * samples) / bins));
      const stride = Math.max(1, Math.floor((end - start) / 160));
      let minimum = 1;
      let maximum = -1;
      for (const channel of channels) {
        for (let index = start; index < end; index += stride) {
          const sample = channel[index] || 0;
          if (sample < minimum) minimum = sample;
          if (sample > maximum) maximum = sample;
        }
      }
      const x = ((bin + 0.5) / bins) * width;
      context.moveTo(x, ((1 - maximum) * height) / 2);
      context.lineTo(x, ((1 - minimum) * height) / 2);
    }
    context.stroke();
    context.globalAlpha = 1;
  }

  async function hydrate(canvas) {
    if (canvas.dataset.waveformState) return;
    canvas.dataset.waveformState = "loading";
    const container = canvas.closest(".waveform-preview");
    const status = container && container.querySelector(".preview-status");
    try {
      const buffer = await loadBuffer(canvas.dataset.waveformSrc);
      rendered.set(canvas, buffer);
      draw(canvas, buffer);
      canvas.dataset.waveformState = "ready";
      if (container) container.dataset.previewState = "ready";
      if (status) status.textContent = formatDuration(buffer.duration);
    } catch {
      canvas.dataset.waveformState = "error";
      if (container) container.dataset.previewState = "error";
      if (status) status.textContent = "Waveform unavailable";
    }
  }

  function updateMuteButton(button, audio) {
    const muted = audio.muted;
    button.dataset.muted = String(muted);
    button.setAttribute("aria-label", muted ? "Unmute audio preview" : "Mute audio preview");
    button.title = muted ? "Unmute audio preview" : "Mute audio preview";
  }

  function stopHoverAudio(audio, reset) {
    audio.pause();
    if (reset) {
      try { audio.currentTime = 0; } catch {}
    }
    if (activeHoverAudio === audio) activeHoverAudio = null;
  }

  function playHoverAudio(audio) {
    if (activeHoverAudio && activeHoverAudio !== audio) stopHoverAudio(activeHoverAudio, true);
    activeHoverAudio = audio;
    const promise = audio.play();
    if (promise && typeof promise.catch === "function") promise.catch(() => {});
  }

  const canvases = [...document.querySelectorAll("canvas[data-waveform-src]")];
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        hydrate(entry.target);
      }
    }, { rootMargin: "240px" });
    for (const canvas of canvases) observer.observe(canvas);
  } else {
    for (const canvas of canvases) hydrate(canvas);
  }

  if ("ResizeObserver" in window) {
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const buffer = rendered.get(entry.target);
        if (buffer) draw(entry.target, buffer);
      }
    });
    for (const canvas of canvases) resizeObserver.observe(canvas);
  }

  for (const preview of document.querySelectorAll(".waveform-preview[data-hover-audio]")) {
    const audio = preview.querySelector(".hover-audio");
    const button = preview.querySelector(".audio-mute-toggle");
    if (!audio || !button) continue;
    audio.muted = true;
    updateMuteButton(button, audio);
    preview.addEventListener("pointerenter", () => playHoverAudio(audio));
    preview.addEventListener("pointerleave", () => stopHoverAudio(audio, true));
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      audio.muted = !audio.muted;
      updateMuteButton(button, audio);
      if (audio.paused) playHoverAudio(audio);
    });
  }
})();
</script>`;
}

function interactionRuntimeScript({ carousel, hdri }) {
  if (!carousel && !hdri) return "";
  return `<script>
(() => {
  ${carousel ? `
  function pauseHiddenAudio(slide) {
    for (const audio of slide.querySelectorAll("audio.hover-audio")) {
      audio.pause();
      try { audio.currentTime = 0; } catch {}
    }
  }

  for (const carousel of document.querySelectorAll("[data-pack-carousel]")) {
    const slides = [...carousel.querySelectorAll("[data-pack-slide]")];
    const title = carousel.querySelector("[data-pack-title]");
    const indexLabel = carousel.querySelector("[data-pack-index]");
    let index = 0;
    const show = (next) => {
      if (!slides.length) return;
      index = (next + slides.length) % slides.length;
      slides.forEach((slide, slideIndex) => {
        const hidden = slideIndex !== index;
        if (hidden && !slide.hidden) pauseHiddenAudio(slide);
        slide.hidden = hidden;
      });
      if (title) title.textContent = slides[index].dataset.title || "Pack member";
      if (indexLabel) indexLabel.textContent = String(index + 1) + " / " + String(slides.length);
    };
    carousel.querySelector("[data-pack-prev]")?.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      show(index - 1);
    });
    carousel.querySelector("[data-pack-next]")?.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      show(index + 1);
    });
    carousel.addEventListener("keydown", (event) => {
      if (event.key === "ArrowLeft") { event.preventDefault(); show(index - 1); }
      if (event.key === "ArrowRight") { event.preventDefault(); show(index + 1); }
    });
    show(0);
  }
  ` : ""}
  ${hdri ? `
  for (const preview of document.querySelectorAll("[data-hdri-preview]")) {
    const image = preview.querySelector(".hdri-panorama");
    if (!image) continue;
    preview.addEventListener("pointermove", (event) => {
      const bounds = preview.getBoundingClientRect();
      if (!bounds.width) return;
      const fraction = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
      image.style.objectPosition = String(fraction * 100) + "% 50%";
    });
    preview.addEventListener("pointerleave", () => { image.style.objectPosition = "50% 50%"; });
  }
  ` : ""}
})();
</script>`;
}

const sharedPreviewCss = `
    .waveform-preview { position: relative; color: color-mix(in srgb, CanvasText 74%, Canvas); background: linear-gradient(180deg, color-mix(in srgb, CanvasText 3%, Canvas), color-mix(in srgb, CanvasText 7%, Canvas)); }
    .waveform { display: block; width: 100%; height: 100%; min-height: 120px; }
    .preview-status { position: absolute; left: 10px; bottom: 9px; z-index: 3; padding: 3px 7px; border-radius: 999px; background: color-mix(in srgb, Canvas 82%, transparent); color: color-mix(in srgb, CanvasText 72%, Canvas); font-size: .7rem; line-height: 1.2; pointer-events: none; }
    .audio-mute-toggle { position: absolute; right: 10px; bottom: 9px; z-index: 5; width: 30px; height: 30px; display: grid; place-items: center; padding: 0; border: 1px solid color-mix(in srgb, CanvasText 20%, Canvas); border-radius: 999px; background: color-mix(in srgb, Canvas 86%, transparent); color: CanvasText; cursor: pointer; }
    .audio-mute-toggle svg { width: 17px; height: 17px; }
    .audio-mute-toggle .icon-volume { display: none; }
    .audio-mute-toggle[data-muted="false"] .icon-muted { display: none; }
    .audio-mute-toggle[data-muted="false"] .icon-volume { display: block; }
    .hover-audio { display: none; }
    .model-preview model-viewer { width: 100%; height: 100%; background: radial-gradient(circle at 50% 44%, color-mix(in srgb, CanvasText 8%, Canvas), color-mix(in srgb, CanvasText 3%, Canvas)); }
    .hdri-preview { position: relative; overflow: hidden; background: color-mix(in srgb, CanvasText 5%, Canvas); cursor: ew-resize; }
    .hdri-panorama { display: block; width: 150%; height: 100%; margin-left: -25%; object-fit: cover; object-position: 50% 50%; transition: object-position 90ms linear; }
    .pack-preview { position: relative; overflow: hidden; }
    .preview-missing { margin: 0; padding: 12px; color: color-mix(in srgb, CanvasText 68%, Canvas); font-size: .85rem; text-align: center; }
    .fallback-preview small { font-size: .78rem; }
    :is(a, button, input, select, summary, [tabindex]):focus-visible { outline: 3px solid Highlight; outline-offset: 2px; }
    @media (pointer: coarse) { .audio-mute-toggle { width: 44px; height: 44px; } .pack-arrow { width: 44px; height: 52px; } }
    .pack-slides, .pack-slide { position: absolute; inset: 0; }
    .pack-slide { display: grid; place-items: center; }
    .pack-member-preview { position: absolute; inset: 0; display: grid; place-items: center; overflow: hidden; }
    .pack-member-preview.image-preview img { max-width: 88%; max-height: 78%; object-fit: contain; }
    .pack-member-preview.waveform-preview { width: 100%; height: 100%; }
    .pack-preview .waveform-preview .preview-status { display: none; }
    .pack-arrow { position: absolute; top: 50%; z-index: 6; width: 34px; height: 42px; transform: translateY(-50%); border: 1px solid color-mix(in srgb, CanvasText 20%, Canvas); background: color-mix(in srgb, Canvas 84%, transparent); color: CanvasText; font: 700 1.55rem/1 system-ui, sans-serif; cursor: pointer; }
    .pack-prev { left: 8px; border-radius: 9px; }
    .pack-next { right: 8px; border-radius: 9px; }
    .pack-caption { position: absolute; left: 48px; right: 48px; bottom: 9px; z-index: 5; padding: 4px 8px; border-radius: 999px; background: color-mix(in srgb, Canvas 84%, transparent); color: color-mix(in srgb, CanvasText 78%, Canvas); font-size: .7rem; line-height: 1.2; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
`;

export function renderCatalogGalleryHtml(model) {
  // Archive members are listed on their archive's card rather than as separate cards.
  const listed = model.assets.filter((asset) => !asset.archive);
  const providerLabels = new Map(model.providers.map((provider) => [provider.id, provider.label]));
  const states = countedOptions(listed, (asset) => asset.state);
  const kinds = countedOptions(listed, (asset) => asset.kind);
  const providers = countedOptions(listed, (asset) => asset.provider.id, (id) => providerLabels.get(id) ?? id);
  const stateMeanings = [...new Set(listed.map((asset) => asset.state))]
    .sort()
    .map((state) => `<dt>${escapeHtml(state)}</dt><dd>${escapeHtml(STATE_MEANINGS[state] ?? "")}</dd>`)
    .join("");
  const cards = listed.map(renderCard).join("\n");
  const title = "Asset gallery · asset-tooling";
  const description = "Browse the textures, 3D models, sounds and effects that asset-tooling stores or generates, and open its review pages and workbenches.";
  const hasAudio = model.assets.some(assetHasAudioPreview);
  const hasModel = model.assets.some(assetHasModelPreview);
  const hasCarousel = model.assets.some(assetHasCarousel);
  const hasHdri = model.assets.some(assetHasHdriPreview);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${description}">
  ${pageHeadTags({ title, description, path: "" })}
  ${modelViewerModuleScript(hasModel)}
  <style>
    :root { color-scheme: light dark; font-family: ui-sans-serif, system-ui, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; background: Canvas; color: CanvasText; }
    a { color: inherit; }
    main { max-width: 1240px; margin: 0 auto; padding: 32px 24px 80px; }
    header { max-width: 760px; margin-bottom: 20px; }
    h1 { margin: 0 0 8px; font-size: clamp(2rem, 5vw, 3.5rem); letter-spacing: -0.04em; }
    header p { margin: 0; line-height: 1.55; color: color-mix(in srgb, CanvasText 70%, Canvas); }
    .review-shortcuts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin: 22px 0 16px; }
    .review-shortcuts a { display: block; padding: 15px; border: 1px solid color-mix(in srgb, CanvasText 20%, Canvas); border-radius: 12px; text-decoration: none; }
    .review-shortcuts a:hover, .review-shortcuts a:focus-visible { border-color: LinkText; }
    .review-shortcuts strong { display: block; margin-bottom: 5px; }
    .review-shortcuts span { display: block; font-size: .86rem; line-height: 1.45; color: color-mix(in srgb, CanvasText 68%, Canvas); }
    .toolbar { position: sticky; top: 0; z-index: 10; padding: 12px 0; background: Canvas; border-bottom: 1px solid color-mix(in srgb, CanvasText 12%, Canvas); }
    .controls { display: grid; grid-template-columns: minmax(240px, 2fr) repeat(4, minmax(130px, 1fr)); gap: 12px; }
    input, select { width: 100%; padding: 11px 12px; border: 1px solid color-mix(in srgb, CanvasText 20%, Canvas); border-radius: 10px; background: Canvas; color: CanvasText; font: inherit; }
    .summary-row { display: flex; align-items: center; gap: 16px; min-height: 40px; margin-top: 6px; }
    #summary { margin: 0; color: color-mix(in srgb, CanvasText 70%, Canvas); }
    #clear { min-height: 36px; padding: 6px 14px; border: 1px solid color-mix(in srgb, CanvasText 24%, Canvas); border-radius: 10px; background: Canvas; color: CanvasText; font: inherit; font-size: .9rem; cursor: pointer; }
    .to-filters { display: none; }
    .state-meanings { margin: 4px 0 10px; font-size: .9rem; }
    .state-meanings summary { padding: 10px 0; cursor: pointer; }
    .state-meanings dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 5px 14px; margin: 10px 0 0; }
    .state-meanings dt { font-weight: 650; }
    .state-meanings dd { margin: 0; }
    #results { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 20px; }
    .asset-card { min-width: 0; overflow: hidden; scroll-margin-top: 140px; border: 1px solid color-mix(in srgb, CanvasText 16%, Canvas); border-radius: 16px; background: color-mix(in srgb, CanvasText 2%, Canvas); }
    .asset-card:target { outline: 3px solid Highlight; outline-offset: 3px; }
    .thumbnail { cursor: pointer; position: relative; aspect-ratio: 4 / 3; border-bottom: 1px solid color-mix(in srgb, CanvasText 12%, Canvas); background: color-mix(in srgb, CanvasText 5%, Canvas); overflow: hidden; }
    .image-preview { display: grid; place-items: center; overflow: hidden; }
    .thumbnail.image-preview img { width: 100%; height: 100%; object-fit: cover; }
    .image-preview.recipe-preview { background: repeating-conic-gradient(from 45deg, color-mix(in srgb, CanvasText 5%, Canvas) 0% 25%, Canvas 0% 50%) 50% / 26px 26px; }
    .image-preview.recipe-preview img { object-fit: contain; padding: 12px; }
    .thumbnail.model-preview model-viewer { pointer-events: none; }
    ${sharedPreviewCss}
    .fallback-preview { display: grid; place-items: center; align-content: center; gap: 10px; color: color-mix(in srgb, CanvasText 68%, Canvas); }
    .fallback-preview svg { width: 78px; height: 56px; }
    .fallback-preview span { font-size: .78rem; text-transform: uppercase; letter-spacing: .08em; font-weight: 700; }
    .card-body { padding: 16px; }
    .card-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
    .card-heading > div { min-width: 0; }
    .eyebrow { margin: 0 0 5px; color: color-mix(in srgb, CanvasText 58%, Canvas); font-size: .76rem; text-transform: uppercase; letter-spacing: .06em; }
    h2 { margin: 0; font-size: 1.1rem; line-height: 1.25; overflow-wrap: anywhere; }
    h2 a { text-decoration: none; }
    h2 a:hover, .details-link:hover { text-decoration: underline; }
    .state { flex: 0 0 auto; padding: 3px 7px; border: 1px solid color-mix(in srgb, CanvasText 18%, Canvas); border-radius: 999px; font-size: .68rem; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; }
    .purpose { margin: 10px 0 0; color: color-mix(in srgb, CanvasText 74%, Canvas); line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
    .tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
    .tag { padding: 3px 7px; border: 1px solid color-mix(in srgb, CanvasText 15%, Canvas); border-radius: 999px; font-size: .72rem; }
    .added { margin: 12px 0 0; color: color-mix(in srgb, CanvasText 58%, Canvas); font-size: .82rem; }
    .details-link { display: inline-block; margin-top: 15px; font-size: .9rem; font-weight: 650; }
    .archive-members { margin-top: 12px; font-size: .85rem; }
    .archive-members ul { margin: 8px 0 0; padding-left: 18px; }
    .archive-members li { margin: 4px 0; overflow-wrap: anywhere; }
    .member-state { color: color-mix(in srgb, CanvasText 58%, Canvas); font-size: .75rem; }
    .empty { grid-column: 1 / -1; padding: 32px 0; color: color-mix(in srgb, CanvasText 62%, Canvas); }
    [hidden] { display: none !important; }
    @media (max-width: 760px) {
      main { padding: 20px 16px 64px; }
      .review-shortcuts { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin: 16px 0; }
      .review-shortcuts a { display: flex; align-items: center; min-height: 48px; padding: 8px 12px; }
      .review-shortcuts strong { margin: 0; font-size: .9rem; line-height: 1.25; }
      .review-shortcuts span { display: none; }
      /* Only the count stays in view while scrolling; the whole filter form would cover a third of the screen. */
      .toolbar { display: contents; }
      .controls { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; scroll-margin-top: 12px; }
      #search { grid-column: 1 / -1; }
      .summary-row { position: sticky; top: 0; z-index: 10; margin: 8px -16px 0; padding: 4px 16px; min-height: 48px; background: Canvas; border-bottom: 1px solid color-mix(in srgb, CanvasText 12%, Canvas); }
      #summary { flex: 1; font-size: .9rem; }
      #clear { min-height: 40px; }
      .to-filters { display: flex; align-items: center; min-height: 40px; font-size: .9rem; }
      .asset-card { scroll-margin-top: 64px; }
    }
    @media (max-width: 560px) {
      #results { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
      .card-body { padding: 10px; }
      .card-heading { flex-direction: column; gap: 8px; }
      .eyebrow { font-size: .7rem; letter-spacing: .02em; }
      h2 { font-size: .95rem; }
      h2 a { display: inline-block; padding-bottom: 4px; }
      .purpose, .tags, .details-link { display: none; }
      .thumbnail .pack-caption { left: 6px; right: 6px; }
    }
  </style>
</head>
<body>
<main>
  <header>
    <h1>Asset gallery</h1>
    <p>Textures, 3D models, sounds and effects that <a href="https://github.com/moritzbrantner/asset-tooling">asset-tooling</a> stores or generates for games. Open one for its preview, licence and source.</p>
  </header>
  <section class="review-shortcuts" aria-label="Review generated assets">
    <a href="animations/"><strong>Animation kit</strong><span>Play over 400 movements for people and the whole lives of 27 animals, blend them by speed and download what you need.</span></a>
    <a href="toy-people/"><strong>Toy people</strong><span>Meet the cartoon people of the zoo, the farm and the raids, watch them work, and fill a park with 300 of them.</span></a>
    <a href="compare/ranger/"><strong>Ranger animation comparison</strong><span>See the original character, its motion and the finished character side by side.</span></a>
    <a href="compare/young/"><strong>Young resident faces</strong><span>Shape the faces of the children and teenagers with live sliders.</span></a>
    <a href="review/warden-icons/"><strong>Warden icon review</strong><span>See the selected images and alternatives at 512, 64, 48 and 32 px.</span></a>
    <a href="workbench/materials/"><strong>Material Studio</strong><span>Adjust cloth, leather, metal, wood, stone and other materials, add dirt, moss or wear, and export the result.</span></a>
    <a href="workbench/terrain/"><strong>Terrain workbench</strong><span>Change the height, ground cover and details of a terrain patch and export its recipe.</span></a>
    <a href="workbench/feedback-kits/"><strong>Feedback kits</strong><span>Play the reward, harvest, impact and puzzle effects with their sounds, or stop at an exact time.</span></a>
    <a href="compare/limestone-surface/"><strong>Limestone surface trial</strong><span>Compare two ways to texture the same rocks, with their memory and frame times.</span></a>
  </section>
  <div class="toolbar">
    <section class="controls" id="filters" aria-label="Asset filters">
      <input id="search" type="search" placeholder="Search assets…" aria-label="Search assets" autocomplete="off">
      <select id="state" aria-label="Filter by state" autocomplete="off"><option value="">All states</option>${selectOptions(states)}</select>
      <select id="kind" aria-label="Filter by kind" autocomplete="off"><option value="">All kinds</option>${selectOptions(kinds)}</select>
      <select id="provider" aria-label="Filter by provider" autocomplete="off"><option value="">All providers</option>${selectOptions(providers)}</select>
      <select id="order" aria-label="Order" autocomplete="off"><option value="">Catalog order</option><option value="newest">Newest first</option></select>
    </section>
    <div class="summary-row">
      <p id="summary" role="status"></p>
      <button id="clear" type="button" hidden>Clear filters</button>
      <a class="to-filters" href="#filters">Filters</a>
    </div>
  </div>
  <details class="state-meanings"><summary>What the states mean</summary><dl>${stateMeanings}</dl></details>
  <section id="results" aria-label="Asset gallery">${cards}</section>
</main>
${previewStateScript()}
${waveformRuntimeScript(hasAudio)}
${interactionRuntimeScript({ carousel: hasCarousel, hdri: hasHdri })}
<script>
const filters = ["search", "state", "kind", "provider"].map((id) => document.getElementById(id));
const [search, state, kind, provider] = filters;
const order = document.getElementById("order");
const controls = [...filters, order];
const cards = [...document.querySelectorAll(".asset-card")];
// Newest first; entries of one day keep the catalog's order, and those without a day come last.
const newest = [...cards].sort((a, b) => b.dataset.added.localeCompare(a.dataset.added));
let shown = cards;
const summary = document.getElementById("summary");
const clear = document.getElementById("clear");
// The address holds the filters and the order, so a filtered view can be shared and survives a visit to an asset page.
function readAddress() {
  const parameters = new URLSearchParams(location.search);
  for (const control of controls) {
    control.value = parameters.get(control.id) ?? "";
    if (control.selectedIndex === -1) control.value = "";
  }
}
function writeAddress() {
  const url = new URL(location.href);
  for (const control of controls) {
    const value = control.value.trim();
    if (value) url.searchParams.set(control.id, value);
    else url.searchParams.delete(control.id);
  }
  url.hash = "";
  history.replaceState(history.state, "", url);
}
function render() {
  const wanted = order.value === "newest" ? newest : cards;
  if (wanted !== shown) document.getElementById("results").prepend(...(shown = wanted));
  const query = search.value.trim().toLowerCase();
  let visible = 0;
  for (const card of cards) {
    const show = (!query || card.dataset.search.includes(query)) &&
      (!state.value || card.dataset.state === state.value) &&
      (!kind.value || card.dataset.kind === kind.value) &&
      (!provider.value || card.dataset.provider === provider.value);
    card.hidden = !show;
    if (show) visible += 1;
  }
  const filtered = filters.some((control) => control.value.trim());
  summary.textContent = filtered ? visible + " of " + cards.length + " assets" : cards.length + (cards.length === 1 ? " asset" : " assets");
  clear.hidden = !filtered;
  let empty = document.getElementById("empty");
  if (!visible && !empty) {
    empty = document.createElement("p");
    empty.id = "empty";
    empty.className = "empty";
    empty.textContent = "No assets match these filters. Clear the filters to see all of them.";
    document.getElementById("results").append(empty);
  } else if (visible && empty) {
    empty.remove();
  }
}
for (const control of controls) control.addEventListener("input", () => { render(); writeAddress(); });
clear.addEventListener("click", () => {
  for (const control of filters) control.value = "";
  render();
  writeAddress();
  search.focus();
});
document.getElementById("results").addEventListener("click", (event) => {
  const thumbnail = event.target.closest(".thumbnail");
  if (!thumbnail || event.target.closest("button, a")) return;
  const { href } = thumbnail.closest(".asset-card").querySelector("h2 a");
  if (event.metaKey || event.ctrlKey) open(href, "_blank", "noopener");
  else location.assign(href);
});
readAddress();
render();
</script>
</body>
</html>
`;
}

function detailRow(name, value, { code = false, href = null } = {}) {
  if (value === null || value === undefined || value === "") return "";
  const rendered = href
    ? `<a href="${escapeHtml(href)}" rel="noreferrer">${escapeHtml(value)}</a>`
    : code
      ? `<code>${escapeHtml(value)}</code>`
      : escapeHtml(value);
  return `<dt>${escapeHtml(name)}</dt><dd>${rendered}</dd>`;
}

export function renderCatalogAssetHtml(asset) {
  const details = [
    detailRow("Asset id", asset.id, { code: true }),
    detailRow("Added", asset.addedAt),
    detailRow("Kind", asset.kind),
    detailRow("Media type", asset.mediaType, { code: true }),
    detailRow("State", STATE_MEANINGS[asset.state] ? `${asset.state}: ${STATE_MEANINGS[asset.state]}` : asset.state),
    detailRow("Provider", `${asset.provider.label} · ${asset.provider.distribution}`),
    detailRow("License", asset.license.spdx, { code: true }),
    detailRow("Attribution", asset.license.attribution),
    detailRow("Purpose", asset.metadata.purpose),
    detailRow("Recipe", asset.metadata.recipe, { code: true }),
    detailRow("Availability", asset.metadata.availability),
    detailRow("Variants", Array.isArray(asset.metadata.variants) ? asset.metadata.variants.join(", ") : null),
    detailRow("Tile count", asset.metadata.tileCount),
    asset.archive ? detailRow("Archive", asset.archive.title, { href: `../${encodeURIComponent(asset.archive.id)}/` }) : "",
    asset.archive ? detailRow("Archive member path", asset.archive.memberPath, { code: true }) : "",
    asset.archive ? detailRow("Archive SHA-256", asset.archive.sha256, { code: true }) : "",
    detailRow("Revision", asset.source.revision, { code: true }),
    detailRow("Source path", asset.source.path, { code: true }),
    detailRow("SHA-256", asset.source.sha256, { code: true }),
    detailRow("Byte length", asset.source.byteLength, { code: true }),
    asset.storage ? detailRow("Canonical storage", `${asset.storage.kind} · ${asset.storage.path}`, { code: true }) : "",
    asset.source.url ? detailRow("Source", "Open source asset", { href: asset.source.url }) : "",
    asset.license.evidenceUrl ? detailRow("License evidence", "Open license evidence", { href: asset.license.evidenceUrl }) : "",
    asset.provider.homepage ? detailRow("Provider", "Open provider", { href: asset.provider.homepage }) : "",
  ].join("");
  const tags = asset.tags.length ? `<div class="tags">${renderTags(asset.tags)}</div>` : "";
  const viewerLink = isAnimationViewerEligible(asset)
    ? `<p class="page-actions"><a href="${escapeHtml(animationViewerHrefFromAssetPage(asset.id))}">Inspect animation</a></p>`
    : "";
  const hasAudio = assetHasAudioPreview(asset);
  const hasModel = assetHasModelPreview(asset);
  const hasCarousel = assetHasCarousel(asset);
  const hasHdri = assetHasHdriPreview(asset);
  const description = asset.state === "recipe"
    ? `Preview and generation recipe details for ${asset.title}.`
    : `Preview and provenance details for ${asset.title}.`;
  const previewUrl = previewConfig(asset).previewUrl || asset.source.url;
  const image = previewKind(asset) === "image" && previewUrl ? scaledImageUrl(previewUrl, 1024) : null;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(asset.title)} · asset-tooling</title>
  <meta name="description" content="${escapeHtml(description)}">
  ${pageHeadTags({ title: asset.title, description, path: assetPath(asset), image })}
  ${modelViewerModuleScript(hasModel)}
  <style>
    :root { color-scheme: light dark; font-family: ui-sans-serif, system-ui, sans-serif; }
    * { box-sizing: border-box; }
    body { margin: 0; background: Canvas; color: CanvasText; }
    main { max-width: 920px; margin: 0 auto; padding: 36px 24px 80px; }
    a { color: LinkText; }
    .back { display: inline-block; margin-bottom: 18px; padding: 10px 0; }
    .page-actions { margin: 18px 0 0; }
    .page-actions a { font-weight: 700; }
    .hero { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(260px, .8fr); gap: 28px; align-items: start; }
    h1 { margin: 0 0 6px; font-size: clamp(2rem, 5vw, 3rem); letter-spacing: -0.035em; }
    .id { margin: 0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: color-mix(in srgb, CanvasText 58%, Canvas); overflow-wrap: anywhere; }
    .asset-preview { position: relative; aspect-ratio: 4 / 3; border: 1px solid color-mix(in srgb, CanvasText 16%, Canvas); border-radius: 16px; overflow: hidden; background: color-mix(in srgb, CanvasText 5%, Canvas); }
    .image-preview { display: grid; place-items: center; overflow: hidden; }
    .asset-preview.image-preview img { width: 100%; height: 100%; object-fit: contain; }
    .image-preview.recipe-preview { background: repeating-conic-gradient(from 45deg, color-mix(in srgb, CanvasText 5%, Canvas) 0% 25%, Canvas 0% 50%) 50% / 26px 26px; }
    .image-preview.recipe-preview img { padding: 12px; }
    ${sharedPreviewCss}
    .fallback-preview { display: grid; place-items: center; align-content: center; gap: 12px; color: color-mix(in srgb, CanvasText 68%, Canvas); }
    .fallback-preview svg { width: 108px; height: 74px; }
    .fallback-preview span { font-size: .82rem; text-transform: uppercase; letter-spacing: .08em; font-weight: 700; }
    .waveform-preview.asset-preview { display: grid; grid-template-rows: minmax(0, 1fr) auto; padding: 18px; gap: 12px; }
    .waveform-preview.asset-preview .waveform { min-height: 150px; }
    .waveform-preview.asset-preview audio[controls] { width: 100%; }
    .waveform-preview.asset-preview .preview-status { top: 14px; right: 14px; left: auto; bottom: auto; }
    .model-preview.interactive-model .preview-status { left: 14px; bottom: 12px; }
    .state { display: inline-block; margin-top: 16px; padding: 4px 8px; border: 1px solid color-mix(in srgb, CanvasText 18%, Canvas); border-radius: 999px; font-size: .72rem; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; }
    .details { margin-top: 34px; padding-top: 26px; border-top: 1px solid color-mix(in srgb, CanvasText 16%, Canvas); }
    h2 { margin: 0 0 18px; font-size: 1.15rem; }
    dl { display: grid; grid-template-columns: 170px minmax(0, 1fr); gap: 9px 18px; margin: 0; }
    dt { color: color-mix(in srgb, CanvasText 58%, Canvas); }
    dd { margin: 0; overflow-wrap: anywhere; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .86em; }
    .tags { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 18px; }
    .tag { padding: 3px 8px; border: 1px solid color-mix(in srgb, CanvasText 16%, Canvas); border-radius: 999px; font-size: .76rem; }
    .archive-members { margin-top: 22px; }
    .archive-members ul { margin: 10px 0 0; padding-left: 20px; }
    .archive-members li { margin: 5px 0; overflow-wrap: anywhere; }
    .member-state { color: color-mix(in srgb, CanvasText 58%, Canvas); font-size: .8rem; }
    [hidden] { display: none !important; }
    @media (max-width: 720px) { .hero { grid-template-columns: 1fr; } dl { grid-template-columns: 120px minmax(0, 1fr); } }
    @media (max-width: 480px) { main { padding-inline: 16px; } dl { grid-template-columns: 1fr; gap: 3px; } dd { margin-bottom: 10px; } }
  </style>
</head>
<body>
<main>
  <a class="back" href="../../#${escapeHtml(encodeURIComponent(cardAnchor(asset.archive?.id ?? asset.id)))}">← Back to gallery</a>
  <section class="hero">
    ${renderThumbnail(asset, { detail: true })}
    <div>
      <h1>${escapeHtml(asset.title)}</h1>
      <p class="id">${escapeHtml(asset.id)}</p>
      <span class="state">${escapeHtml(asset.state)}</span>
      ${tags}
      ${viewerLink}
    </div>
  </section>
  <section class="details" aria-labelledby="details-heading">
    <h2 id="details-heading">Asset details</h2>
    <dl>${details}</dl>
    ${renderMemberList(asset, { detail: true })}
  </section>
</main>
<script>
// Coming from the gallery, "back" returns to the same filters and scroll position; otherwise the link opens this asset's card.
document.querySelector(".back").addEventListener("click", (event) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || history.length < 2 || !document.referrer) return;
  const from = new URL(document.referrer);
  if (from.origin !== location.origin || from.pathname !== new URL("../../", location.href).pathname) return;
  event.preventDefault();
  history.back();
});
</script>
${previewStateScript()}
${waveformRuntimeScript(hasAudio)}
${interactionRuntimeScript({ carousel: hasCarousel, hdri: hasHdri })}
</body>
</html>
`;
}
