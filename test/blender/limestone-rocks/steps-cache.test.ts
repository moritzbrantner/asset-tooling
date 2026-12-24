// The limestone kit's graph steps in the shared generation cache (#1261), which is all that GitHub keeps between two
// builds: a second build in a new folder, after the cleanup CI does, runs no step again and gives the same bytes, and a
// changed setting still runs, one saved in the kit's graph too (#1308). Blender still starts once per step to say which build it is. Runs with ASSET_TOOLING_BLENDER.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { LIMESTONE_KIT, LIMESTONE_LOD_CHAIN } from "../../../scripts/build-limestone-rocks.ts";
import { GENERATION_CACHE_DIRECTORY_ENV } from "../../../scripts/generation-cache.ts";
import { pruneGenerationCache } from "../../../src/cache.ts";
import { sha256Bytes } from "../../../src/hash.ts";
import { limestoneGraph, runLimestoneOutcrop } from "../../../src/limestone-outcrops.ts";

const blender = process.env.ASSET_TOOLING_BLENDER;

test("a second build takes the limestone graph steps from the shared cache", { skip: !blender && "ASSET_TOOLING_BLENDER is not set", timeout: 1_800_000 }, async () => {
  const work = await mkdtemp(path.join(os.tmpdir(), "limestone-steps-cache-"));
  const before = { ASSET_TOOLING_BLENDER: blender, [GENERATION_CACHE_DIRECTORY_ENV]: process.env[GENERATION_CACHE_DIRECTORY_ENV] };
  try {
    // Blender itself, noting every step it runs. Its other starts only ask which build it is (script_runner.py probe).
    const counter = path.join(work, "blender"), ran = path.join(work, "ran"), shared = path.join(work, "shared");
    await writeFile(counter, `#!/usr/bin/env bash\n[[ " $* " == *' -- generate '* ]] && echo run >> '${ran}'\nexec '${blender}' "$@"\n`, { mode: 0o755 });
    Object.assign(process.env, { ASSET_TOOLING_BLENDER: counter, [GENERATION_CACHE_DIRECTORY_ENV]: shared });
    const counted = async <T>(body: () => Promise<T>) => {
      await writeFile(ran, "");
      const value = await body();
      return { value, runs: (await readFile(ran, "utf8")).split("\n").length - 1 };
    };
    const build = (name: string) => counted(() => LIMESTONE_KIT.steps!.build("ledge", { directory: path.join(work, name, "steps"), cacheDirectory: path.join(work, name, "steps-cache"), log: () => {} }));
    const files = async (name: string) => {
      const root = path.join(work, name, "steps"), found = (await readdir(root, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile() && /\.(glb|geometry\.json)$/.test(entry.name));
      return Object.fromEntries(await Promise.all(found.map(async (entry) => {
        const file = path.join(entry.parentPath, entry.name);
        return [path.relative(root, file), sha256Bytes(await readFile(file))] as const;
      })).then((entries) => entries.sort(([a], [b]) => a.localeCompare(b))));
    };

    const since = new Date();
    const first = await build("first");
    assert.equal(first.runs, 7, "the first build lists the groups and runs the six steps");
    const kept = await pruneGenerationCache(shared, since);
    assert.equal(kept.removedBuilds + kept.removedOperations + kept.removedBlobs, 0, "CI's cleanup keeps what the steps wrote");

    const second = await build("second");
    assert.equal(second.runs, 0, "the second build runs no step again");
    assert.deepEqual(second.value.lineage, first.value.lineage);
    const made = await files("first");
    assert.ok(Object.keys(made).length >= 14, `${Object.keys(made).length} files compared`);
    assert.deepEqual(await files("second"), made);
    assert.equal(existsSync(path.join(work, "second", "steps-cache")), false, "nothing is kept in the build folder");

    // Another lod3 share: the levels and their check run again, the sculpt and its bake don't.
    const [one, two] = LIMESTONE_LOD_CHAIN.ratios;
    const changed = await counted(async () => runLimestoneOutcrop("ledge", { graph: await limestoneGraph(), directory: path.join(work, "changed", "steps"), cacheDirectory: shared, levels: [one, two, 0.09], distances: LIMESTONE_LOD_CHAIN.distances }));
    assert.equal(changed.runs, 2, "a changed setting runs its own steps again");
    assert.notEqual((await files("changed"))["levels/level-3.glb"], made["levels/level-3.glb"]);

    // Another seed saved in the graph is another ledge, from the sculpt on.
    const graph = await limestoneGraph();
    graph.nodes.find((node) => node.id === "ledge")!.data!.seed = 6111;
    const reseeded = await counted(() => runLimestoneOutcrop("ledge", { graph, directory: path.join(work, "reseeded", "steps"), cacheDirectory: shared, levels: LIMESTONE_LOD_CHAIN.ratios, distances: LIMESTONE_LOD_CHAIN.distances }));
    assert.equal(reseeded.runs, 6, "another seed runs every step again");
    const other = await files("reseeded");
    for (const file of ["sculpt/mesh.glb", "bake/mesh.glb", "levels/level-3.glb", "collision/mesh.glb"]) assert.notEqual(other[file], made[file], file);
    console.log(`limestone steps: ${first.runs} Blender runs, then ${second.runs}; ${changed.runs} after a changed level`);
  } finally {
    for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    await rm(work, { recursive: true, force: true });
  }
});
