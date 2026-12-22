// The checks the tree and rock kits' Blender tests share on what they declare for the ivy and moss kits (#1135).
import assert from "node:assert/strict";

const SCALES = [2.2, 1.9, 1.6, 1.3, 1, 0.8, 0.6, 0.45, 0.35];

/** A solid rock entry's `mossSites`: up to three caps on near-level planes inside its bounds, apart from each other. */
export function assertMossSites(entry: { key: string; bounds: { min: number[]; max: number[] }; mossSites?: any }) {
  const declared = entry.mossSites;
  assert.ok(declared, `${entry.key} declares mossSites`);
  assert.equal(declared.cap, "moss.kit.top-cap");
  assert.ok(declared.sites.length <= 3, `${entry.key}: at most three sites`);
  for (const [index, site] of declared.sites.entries()) {
    assert.ok(SCALES.includes(site.scale), `${entry.key} site ${index}: a tried scale`);
    assert.ok(site.normal[1] >= 0.85 && Math.abs(Math.hypot(...site.normal) - 1) < 1e-3, `${entry.key} site ${index}: a near-level unit normal`);
    assert.ok(site.centre[1] >= 0.1 && site.centre[1] <= 6.1, `${entry.key} site ${index}: about 0.2-6 m up (the plane is fitted after the candidate is picked)`);
    for (const k of [0, 1, 2]) assert.ok(site.centre[k] >= entry.bounds.min[k]! && site.centre[k] <= entry.bounds.max[k]!, `${entry.key} site ${index}: inside the bounds`);
    for (const other of declared.sites.slice(0, index)) {
      assert.ok(Math.hypot(site.centre[0] - other.centre[0], site.centre[2] - other.centre[2]) >= 1.4 * other.scale - 1e-3, `${entry.key} site ${index}: apart`);
    }
  }
}

/** A tree entry's `trunk`, where it declares one: the bark's radii and the axis inside the collision's reach. */
export function assertTrunk(entry: { key: string; trunk?: { foot: number; middle: number; centre: number[] } }, required: boolean) {
  if (!entry.trunk) return assert.ok(!required, `${entry.key} declares its trunk`);
  const { foot, middle, centre } = entry.trunk;
  assert.ok(foot > 0.02 && foot < 1.2 && middle > 0.02 && middle <= foot, `${entry.key}: the trunk tapers (${foot}, ${middle})`);
  assert.ok(Math.hypot(centre[0]!, centre[1]!) < foot, `${entry.key}: the axis stands over the foot`);
}
