import { readdirSync, readFileSync } from "node:fs";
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

/** The warm Blenders `parent` started, by process id (Linux). */
export function warmProcesses(parent: number): number[] {
  return readdirSync("/proc").filter((name) => /^\d+$/.test(name)).map(Number).filter((pid) => {
    try {
      return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("warm_runner.py") && Number(/^PPid:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))![1]) === parent;
    } catch { return false; }
  });
}

/** Wait until every process in `pids` is gone; fail after two seconds. */
export async function waitForExit(pids: number[]) {
  const deadline = performance.now() + 2000;
  // A zombie has ended; its new parent has yet to collect it.
  const running = (pid: number) => { try { return !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, "utf8")); } catch { return false; } };
  while (pids.some(running)) {
    if (performance.now() >= deadline) throw new Error(`still running: ${pids.filter(running).join(", ")}`);
    await Bun.sleep(20);
  }
}
