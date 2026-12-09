// #918: the strike and crossbow recipes each place the arms inside the joint limits with the same arm block (the
// candidates, the plan and the solve), and each must stay self-contained, so both carry it and it must not drift.
// #988: the ready recipe carries it too, for its two-handed families.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const block = async (recipe: string) => {
  const source = await readFile(new URL(`../adapters/blender/${recipe}`, import.meta.url), "utf8");
  const start = source.indexOf("# --- #918: the arms inside the joint limits");
  const end = source.indexOf("# --- #918: end of the arm block");
  assert.ok(start >= 0 && end > start, recipe);
  return source.slice(start, end);
};

test("the strike, crossbow and ready recipes carry the same arm block", async () => {
  const strike = await block("strike_clips.py");
  assert.equal(await block("crossbow_clips.py"), strike);
  assert.equal(await block("ready_clips.py"), strike);
});
