// List the rolling releases no active consumer in consumers.json fetches (README "Releases no active consumer fetches").
//   bun scripts/report-unconsumed-releases.ts
// It only reports: an unconsumed release is no error, and deleting one stays an owner action.
import { loadConsumers, type Consumer } from "./prepare-release.ts";
import { ROLLING_RELEASES } from "./publish-release.ts";

/** Consumers whose development is paused: their entries stay in consumers.json, but do not count as active. */
export const PAUSED_CONSUMERS: ReadonlySet<string> = new Set(["moenarch-games/arpg"]);

/** The releases without an active consumer, in the given order, each with the paused consumers that still list it. */
export function unconsumedReleases(releases: string[], consumers: Consumer[], paused = PAUSED_CONSUMERS): { release: string; paused: string[] }[] {
  return releases.flatMap((release) => {
    const repos = consumers.filter((consumer) => consumer.release === release).map((consumer) => consumer.repo);
    return repos.every((repo) => paused.has(repo)) ? [{ release, paused: repos }] : [];
  });
}

export async function report(): Promise<string> {
  const unconsumed = unconsumedReleases(ROLLING_RELEASES.map(({ name }) => name), await loadConsumers());
  return [
    `${unconsumed.length} of ${ROLLING_RELEASES.length} rolling releases have no active consumer:`,
    "",
    ...unconsumed.map(({ release, paused }) => `- \`${release}\`${paused.length ? ` (paused: ${paused.join(", ")})` : ""}`),
  ].join("\n");
}

if (import.meta.main) console.log(await report());
