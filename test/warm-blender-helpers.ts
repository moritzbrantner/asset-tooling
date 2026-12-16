import type { WarmBlender } from "../src/blender-warm.ts";

/** Cancellation must interrupt a worker, not a gap between component runs.
 * Each test owns a pool and starts one request on an otherwise idle server. */
export async function waitForBusyWorker(pool: WarmBlender) {
  const deadline = performance.now() + 10_000;
  while (!pool.status().busy) {
    if (performance.now() >= deadline) throw new Error(`No active warm Blender worker: ${JSON.stringify(pool.status())}`);
    await Bun.sleep(20);
  }
}
