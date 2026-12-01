// Material Studio's comparison controls (#879, docs/procedural-materials.md#playground) in real Chromium against the built
// Pages site. The Pages site has no current textures or fetched bundles, so the baseline is a shipped preset; the crate
// view needs the local server (`bun scripts/material-playground.ts --from …`) and is not covered here.
import { expect, test, type Page } from "@playwright/test";

const ROUTE = "workbench/materials/";

async function open(page: Page, state: Record<string, unknown>) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const presets = await (await page.request.get(`${ROUTE}presets.json`)).json() as { id: string }[];
  const preset = presets.find((p) => p.id === "stone.cobble");
  await page.goto(`${ROUTE}#${encodeURIComponent(JSON.stringify({ preset, ...state }))}`);
  await expect(page.locator("#status")).toContainText("base colour sha256", { timeout: 120_000 });
  return errors;
}

test.describe("Material Studio comparison", () => {
  test.setTimeout(180_000);

  test("draws a shipped baseline and the candidate through one camera, and captures the matched pair", async ({ page }) => {
    const errors = await open(page, { shape: "field", layout: "split", reference: "preset:stone.slate", camera: "game" });
    await expect(page.locator("#tag-current")).toContainText("Baseline: preset stone.slate");
    await expect(page.locator("#tag-procedural")).toContainText("Candidate: stone.cobble");
    await expect(page.locator("#divider")).toBeVisible();
    await expect(page.locator("#cam-distance")).toHaveValue("12");
    await expect(page.locator("#cam-fov")).toHaveValue("50");
    await expect(page.locator("#flat-current-caption")).toContainText("Baseline preset stone.slate");

    // Exact camera: typing a yaw keeps the distance and is kept in the link.
    await page.locator("#cam-yaw").fill("40");
    await page.locator("#cam-yaw").dispatchEvent("change");
    const hash = JSON.parse(decodeURIComponent(await page.evaluate(() => location.hash.slice(1))));
    expect(hash.orbit).toMatchObject({ distance: 12, yaw: 40, fov: 50 });

    // Light and mip controls.
    await page.locator("#light-preset").selectOption("low");
    await expect(page.locator("#elevation")).toHaveValue("12");
    await page.locator("#mip").selectOption("2");
    await expect(page.locator("#flat-procedural-caption")).toContainText("level 2");

    const downloads: string[] = [];
    page.on("download", (download) => downloads.push(download.suggestedFilename()));
    await page.locator("#capture-pair").click();
    await expect.poll(() => downloads.length).toBe(3);
    expect(downloads.sort()).toEqual(["stone.cobble.field.baseline.png", "stone.cobble.field.candidate.png", "stone.cobble.field.capture.json"]);
    expect(errors).toEqual([]);
  });

  test("switches to the wipe layout and shows a style reference", async ({ page }) => {
    const errors = await open(page, { shape: "ground", layout: "scene", reference: "preset:stone.slate" });
    await expect(page.locator("#divider")).toBeHidden();
    await page.locator("#layout").selectOption("wipe");
    await expect(page.locator("#divider")).toBeVisible();
    await page.locator("#style").selectOption("fortress-gate");
    await expect(page.locator("#style-ref")).toBeVisible();
    const loaded = await page.locator("#style-img").evaluate((img) => new Promise<boolean>((resolve) => {
      const image = img as HTMLImageElement;
      if (image.complete) resolve(image.naturalWidth > 0); else { image.onload = () => resolve(true); image.onerror = () => resolve(false); }
    }));
    expect(loaded).toBe(true);
    expect(errors).toEqual([]);
  });
});
