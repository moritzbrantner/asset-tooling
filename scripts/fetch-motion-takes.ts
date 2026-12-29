// The recordings behind the animation kit's everyday clips, checked against their pins and kept in .artifacts/motion-takes:
//   bun scripts/fetch-motion-takes.ts          # fetch what is missing
//   bun scripts/fetch-motion-takes.ts --pin    # pin the takes src/everyday-clips.ts names and drop the others
// The kit's build calls `motionTakes`. A take is 100 to 1,500 kB; all of them are about 40 MB.
import path from "node:path";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import pLimit from "p-limit";
import { EVERYDAY_CLIPS } from "../src/everyday-clips.js";
import { sha256Bytes } from "../src/hash.js";
import { MOTION_TAKES, takeUrl, takesOf, type TakePins } from "../src/motion-takes.js";

const ROOT = path.resolve(import.meta.dir, ".."), STORE = path.join(ROOT, ".artifacts", "motion-takes");
const readPins = async () => JSON.parse(await readFile(path.join(ROOT, MOTION_TAKES), "utf8")) as TakePins;

async function fetched(pins: TakePins, take: string): Promise<Uint8Array> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const response = await fetch(takeUrl(pins, take), { signal: AbortSignal.timeout(60_000) });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      return new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      if (attempt === 4) throw new Error(`${takeUrl(pins, take)}: ${error instanceof Error ? error.message : String(error)}`);
      await Bun.sleep(1000 * 2 ** attempt);
    }
  }
}

/** Every take the everyday clips name, as text. */
export async function motionTakes(): Promise<Map<string, string>> {
  const pins = await readPins(), limit = pLimit(6);
  await mkdir(STORE, { recursive: true });
  return new Map(await Promise.all(takesOf(EVERYDAY_CLIPS).map((take) => limit(async () => {
    const pin = pins.files[take], file = path.join(STORE, `${take}.bvh`);
    if (!pin) throw new Error(`${take} has no pin in ${MOTION_TAKES}: run bun scripts/fetch-motion-takes.ts --pin`);
    let bytes: Uint8Array | undefined = await readFile(file).catch(() => undefined);
    if (!bytes || sha256Bytes(bytes) !== pin.sha256) {
      bytes = await fetched(pins, take);
      if (sha256Bytes(bytes) !== pin.sha256 || bytes.byteLength !== pin.byteLength) throw new Error(`${take} is not the pinned file`);
      await writeFile(`${file}.part`, bytes);
      await rename(`${file}.part`, file);
    }
    return [take, new TextDecoder().decode(bytes)] as const;
  }))));
}

if (import.meta.main) {
  if (process.argv[2] === "--pin") {
    const pins = await readPins(), limit = pLimit(6);
    pins.files = Object.fromEntries(await Promise.all(takesOf(EVERYDAY_CLIPS).map((take) => limit(async () => {
      const bytes = await fetched(pins, take);
      return [take, { sha256: sha256Bytes(bytes), byteLength: bytes.byteLength }] as const;
    }))));
    await writeFile(path.join(ROOT, MOTION_TAKES), `${JSON.stringify(pins, null, 2)}\n`);
  }
  console.log(`${(await motionTakes()).size} takes in ${STORE}`);
}
