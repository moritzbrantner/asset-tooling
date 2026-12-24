# Oracle parity

How a node of ours takes over from an external tool. The tool is the **oracle**: a pinned reference that is measured against, never a silent fallback.

1. **Pin the tool.** Version and hash, its licence in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md), fetched before the run. A missing tool is an error or a skipped test, not a pass.
2. **Run the real tool.** Not a copy, a stored picture of its output, or our own adapter's idea of it.
3. **Give both the same inputs,** over several seeds and sizes. Seeds don't match between tools, so compare what the shapes have in common (spread of heights, slopes, roughness, proportions, triangle use) and not point by point. Where the result is meant to be identical, compare bytes.
4. **Set each limit from the oracle itself.** Measure how much its own output varies between seeds. Our node has to stay within that spread.
5. **Prove the measurement.** A deliberately wrong shape, such as a flat plane or a sphere, must miss the limits.
6. **List what is missing** as known gaps with an issue each. [`parityProblems`](../test/oracle-parity.ts) judges the numbers: a gap may only shrink, and has to be removed once it is met.
7. **Switch last.** The tool's node stays until ours meets every limit without gaps, a side-by-side picture was looked at, and the graphs that use it were changed over. The tool then stays as the test's oracle.

**A decided difference.** Where the owner decides that a difference to the oracle stays, it is no gap. The comparison then says what it leaves out of the oracle's sample, or takes its limit from a named constant that carries the date and the reason and says that it is not the oracle's spread. A control still has to miss that limit. Where the difference is a setting of the node, as [Plant's](geometry-nodes.md#plant) Foot on Ground, the comparison runs with the setting as the oracle has it, and a test of its own checks the other way. The node's section in the docs lists the difference, as [Chair's](geometry-nodes.md#chair) does.

**Where the tests go.** A comparison against an outside tool goes under [`test/blender/oracles`](../test/blender/oracles), a suite of its own (#1310). Its [`suite.json`](../test/blender/oracles/suite.json) has `"worldSources": "infinigen"`, so its hosted job runs `bun scripts/fetch-world-sources.ts --infinigen` first: every pinned file and the Infinigen environment. A suite that needs less says `"mtree"` (Modular Tree's wheel alone) or `"all"` (every pinned file, no environment). A tool that is not there skips its test, so read the job's log for `(skip)` before calling a comparison passed.

**Licences.** Don't copy or translate a tool's code into a node when its licence doesn't allow ours. A.N.T. Landscape is GPL: run it as the reference, and write the node from the published method and the measurements.
