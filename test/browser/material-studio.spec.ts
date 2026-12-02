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

  // #882: the fit reference is a baseline on the Pages site, and the panel measures the candidate as the CLI does.
  test("shows the reference fits and measures the candidate on screen like the CLI", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const presets = await (await page.request.get(`${ROUTE}presets.json`)).json() as { id: string }[];
    const preset = presets.find((p) => p.id === "stone.rock.fit.rock-face-03.bounded");
    await page.goto(`${ROUTE}?fit#${encodeURIComponent(JSON.stringify({ preset, shape: "field", layout: "split", reference: "fit.rock-face-03", camera: "game" }))}`);
    await expect(page.locator("#status")).toContainText("base colour sha256", { timeout: 120_000 });
    await expect(page.locator("#tag-current")).toContainText("Rock Face 03");
    const section = page.locator("#fit section", { hasText: "within plausibility bounds" });
    await expect(section).toContainText("36 evaluations");
    await section.getByRole("button", { name: "Measure candidate on screen" }).click();
    await expect(page.locator("#fit-state")).toContainText("Measured stone.rock.fit.rock-face-03.bounded");
    const report = await (await page.request.get(`${ROUTE}fits/fits.json`)).json() as { reports: { id: string; comparison: { role: string; train: { structure: number } }[] }[] };
    const fitted = report.reports.find((r) => r.id === "stone.rock.fit.rock-face-03.bounded")!.comparison.find((c) => c.role === "fitted")!;
    const structure = section.locator("table").first().locator("tr", { hasText: "Structure (searched)" }).locator("td");
    await expect(structure.nth(2)).toHaveText(fitted.train.structure.toFixed(3));
    await expect(structure.nth(3)).toHaveText(fitted.train.structure.toFixed(3));
    expect(errors).toEqual([]);
  });
});
