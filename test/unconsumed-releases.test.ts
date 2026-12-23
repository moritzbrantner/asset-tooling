import { expect, test } from "bun:test";
import { loadConsumers } from "../scripts/prepare-release.ts";
import { MANUAL_RELEASES, ROLLING_RELEASES } from "../scripts/publish-release.ts";
import { report, unconsumedReleases } from "../scripts/report-unconsumed-releases.ts";

test("reports releases with no consumer or only paused ones", async () => {
  const consumers = [
    { repo: "o/game", release: "used", pinned: false },
    { repo: "o/paused", release: "used", pinned: false },
    { repo: "o/paused", release: "waiting", pinned: false },
  ];
  expect(unconsumedReleases(["used", "waiting", "unused"], consumers, new Set(["o/paused"]))).toEqual([
    { release: "waiting", paused: ["o/paused"] },
    { release: "unused", paused: [] },
  ]);
  // Report only: a new kit starts without a consumer, so the committed list is printed, not asserted.
  console.log(await report());
});

test("the committed register names each consumer's release once, and only releases this repository publishes", async () => {
  const consumers = await loadConsumers();
  const known = new Set([...ROLLING_RELEASES.map(({ name }) => name), ...Object.keys(MANUAL_RELEASES)]);
  expect(consumers.filter(({ release }) => !known.has(release))).toEqual([]);
  const pairs = consumers.map(({ repo, release }) => `${repo} ${release}`);
  expect(pairs).toEqual([...new Set(pairs)]);
});
