// List the rolling releases no consumer in consumers.json reads (README "Releases no consumer reads").
//   bun scripts/report-unconsumed-releases.ts
// It only reports: an unconsumed release is no error, and deleting one stays an owner action.
import { ROLLING_RELEASES } from "./publish-release.ts";
import { loadConsumers } from "./release-data.ts";

export async function report(): Promise<string> {
  const read = new Set((await loadConsumers()).map(({ release }) => release)), unread = ROLLING_RELEASES.filter(({ name }) => !read.has(name));
  return [`${unread.length} of ${ROLLING_RELEASES.length} rolling releases have no consumer:`, "", ...unread.map(({ name }) => `- \`${name}\``)].join("\n");
}

if (import.meta.main) console.log(await report());
