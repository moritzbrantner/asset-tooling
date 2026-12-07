// The workbench pages' shared state helpers (#127): undo/redo, URL-safe encoding and the latest-request gate.
import { expect, test } from "bun:test";
import { LatestRequest, RecipeHistory, fromBase64Url, toBase64Url } from "../src/browser/workbench-state.js";

test("undo and redo walk recipes by value; a new edit drops the redo branch", () => {
  const a = { seed: "0", size: 4 }, b = { ...a, seed: "1" }, c = { ...a, seed: "2" }, d = { ...a, seed: "3" };
  const history = new RecipeHistory(a);
  expect(history.push(structuredClone(a))).toBe(false);
  history.push(b);
  history.push(c);
  expect(history.undo()).toEqual(b);
  expect(history.undo()).toEqual(a);
  expect(history.canUndo).toBe(false);
  expect(history.redo()).toEqual(b);
  history.push(d);
  expect(history.canRedo).toBe(false);
  expect(history.undo()).toEqual(b);
});

test("URL-safe base64 round-trips UTF-8 without padding", () => {
  for (const text of ["", "{\"a\":1}", "grün ✓ ?&=+/"]) {
    const encoded = toBase64Url(text);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]*$/);
    expect(fromBase64Url(encoded)).toBe(text);
  }
});

test("only the latest request may update the page", () => {
  const latest = new LatestRequest();
  const first = latest.next(), second = latest.next();
  expect(latest.isCurrent(first)).toBe(false);
  expect(latest.isCurrent(second)).toBe(true);
});
