// Parity with an external tool, the oracle (docs/oracle-parity.md). A case runs the pinned tool and our node on the same
// inputs and measures both with the same code; `parityProblems` judges the measurements. It never runs either side.

/** One measured difference to the oracle. `limit` is the most (`max`) or least (`min`) it may be. */
export type ParityMetric = { name: string; value: number; limit: number; bound: "max" | "min" };
/** A miss that is accepted for now: how far off it was when recorded, and the issue that closes it. */
export type KnownGap = { name: string; value: number; issue: string };

const misses = (value: number, { limit, bound }: ParityMetric) => (bound === "max" ? value > limit : value < limit);

/**
 * What keeps `metrics` from parity, one line each; empty is parity up to `gaps`. A gap may only shrink: one that got
 * worse than recorded is a problem, and so is one that is met by now, until its entry is removed.
 */
export function parityProblems(metrics: readonly ParityMetric[], gaps: readonly KnownGap[] = []): string[] {
  const problems: string[] = [], names = metrics.map((metric) => metric.name);
  if (!metrics.length) problems.push("nothing was measured");
  for (const name of new Set(names.filter((name, index) => names.indexOf(name) !== index))) problems.push(`${name} is measured twice`);
  for (const metric of metrics) {
    const gap = gaps.find(({ name }) => name === metric.name), limit = `${metric.bound === "max" ? "at most" : "at least"} ${metric.limit}`;
    if (!Number.isFinite(metric.value) || !Number.isFinite(metric.limit)) problems.push(`${metric.name}: ${metric.value} against ${metric.limit} is not a measurement`);
    else if (!misses(metric.value, metric)) { if (gap) problems.push(`${metric.name}: ${metric.value} is ${limit} now; remove its known gap (${gap.issue})`); }
    else if (!gap) problems.push(`${metric.name}: ${metric.value}, must be ${limit}`);
    else if (misses(metric.value, { ...metric, limit: gap.value })) problems.push(`${metric.name}: ${metric.value} is worse than its known gap of ${gap.value} (${gap.issue})`);
  }
  for (const gap of gaps) {
    if (!names.includes(gap.name)) problems.push(`${gap.name}: a known gap that nothing measures (${gap.issue})`);
    if (!/^#\d+$/.test(gap.issue)) problems.push(`${gap.name}: a known gap names the issue that closes it, like #12`);
  }
  return problems;
}
