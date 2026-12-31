import test from "node:test";
import assert from "node:assert/strict";
import { firstAddedDays } from "../src/catalog-added-dates.ts";
import { renderCatalogAssetHtml, renderCatalogGalleryHtml } from "../src/catalog-pages-site.js";

test("an entry's day is that of the commit that first named its id", () => {
  const log = [
    "day 2026-09-11", "+++ b/catalog/sources.json", "@@ -0,0 +1,3 @@", '+    { "id": "a.one", "provider": "x" },', '+      "id": "b.two",',
    // Moved and edited later: the first day counts. A removed line names no new entry.
    "day 2026-10-02", "@@ -1 +1 @@", '-    { "id": "a.one", "provider": "x" },', '+    { "id": "a.one", "provider": "y" },', '-      "id": "c.gone",', '+      "id": "d.new",',
  ].join("\n");
  assert.deepEqual([...firstAddedDays(log)], [["a.one", "2026-09-11"], ["b.two", "2026-09-11"], ["d.new", "2026-10-02"]]);
});

test("the gallery shows when an entry was added and offers the newest first", () => {
  const entry = (id: string, addedAt?: string) => ({
    id, title: id, kind: "texture", mediaType: "image/png", state: "pinned", storage: null, tags: [], metadata: {}, ...(addedAt ? { addedAt } : {}),
    provider: { id: "p", label: "P", homepage: null, distribution: "shared" }, license: { spdx: "CC0-1.0", attribution: null, evidenceUrl: null },
    source: { url: null, upstreamId: null, revision: null, path: null, sha256: null, byteLength: null },
  });
  const assets = [entry("a.old", "2026-09-11"), entry("b.undated")];
  const html = renderCatalogGalleryHtml({ schemaVersion: 1, assets, providers: [{ id: "p", label: "P", distribution: "shared" }] });
  assert.match(html, /data-added="2026-09-11"/);
  assert.equal(html.match(/<p class="added">/g)?.length, 1, "an entry without a day shows none");
  assert.match(html, /<option value="newest">Newest first<\/option>/);
  assert.match(renderCatalogAssetHtml(assets[0]!), /<dt>Added<\/dt><dd>2026-09-11<\/dd>/);
});
