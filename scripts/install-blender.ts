// Resolve the official stable Linux Blender archive and verify it through the
// existing installer. Explicit historical versions remain available for replay.
import { readFile, mkdir, lstat, readlink, symlink, rename, rm, mkdtemp } from "node:fs/promises";
import path from "node:path";
import { installPinnedBlender, type Release } from "./blender-installation.ts";

const BASE = "https://download.blender.org/release/";
const EXACT = /^\d+\.\d+\.\d+$/;
type ResolvedRelease = Release & { version: string };

function descending(a: string, b: string): number {
  const av = a.split(".").map(Number), bv = b.split(".").map(Number);
  for (let i = 0; i < Math.max(av.length, bv.length); i++) {
    const difference = (bv[i] ?? 0) - (av[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

function series(version: string): string {
  return version.split(".").slice(0, 2).join(".");
}

function archiveName(version: string): string {
  return "blender-" + version + "-linux-x64.tar.xz";
}

export function stableSeries(index: string): string[] {
  return [...new Set([...index.matchAll(/href=["']Blender(\d+\.\d+)\/["']/g)].map(m => m[1]!))].sort(descending);
}

export function stableVersions(index: string, releaseSeries: string): string[] {
  return [...new Set([...index.matchAll(/href=["']blender-(\d+\.\d+\.\d+)-linux-x64\.tar\.xz["']/g)]
    .map(m => m[1]!).filter(v => series(v) === releaseSeries))].sort(descending);
}

export function archiveDigest(checksums: string, filename: string): string {
  const matches = checksums.split(/\r?\n/).map(line => /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line.trim()))
    .filter(match => match?.[2] === filename);
  if (matches.length !== 1) throw new Error("Missing or ambiguous official Blender SHA-256 for " + filename);
  return matches[0]![1]!.toLowerCase();
}

function validateRelease(value: unknown): ResolvedRelease {
  if (!value || typeof value !== "object") throw new Error("invalid Blender release");
  const release = value as ResolvedRelease;
  if (typeof release.version !== "string" || !EXACT.test(release.version)
      || release.url !== BASE + "Blender" + series(release.version) + "/" + archiveName(release.version)
      || release.executable !== "blender-" + release.version + "-linux-x64/blender"
      || !/^[0-9a-f]{64}$/.test(release.sha256)) throw new Error("invalid official Blender release metadata");
  return release;
}

async function officialText(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok || !response.url.startsWith(BASE)) throw new Error("Official Blender metadata unavailable: " + url);
  return response.text();
}

export async function resolveBlender(version?: string, read = officialText): Promise<ResolvedRelease> {
  if (version !== undefined && !EXACT.test(version)) throw new Error("Blender replay needs an exact release version");
  if (version === undefined) {
    // The official stable-release archive is not the daily/nightly build index.
    const allSeries = stableSeries(await read(BASE));
    for (const candidate of allSeries) {
      const versions = stableVersions(await read(BASE + "Blender" + candidate + "/"), candidate);
      if (versions.length) { version = versions[0]; break; }
    }
    if (!version) throw new Error("No stable Blender Linux x64 archive found");
  }
  const directory = BASE + "Blender" + series(version) + "/";
  const filename = archiveName(version);
  const sha256 = archiveDigest(await read(directory + "blender-" + version + ".sha256"), filename);
  return validateRelease({ version, url: directory + filename, sha256, executable: filename.replace(".tar.xz", "/blender") });
}

async function managedInstall(directory: string, release: ResolvedRelease): Promise<string> {
  const destination = path.resolve(directory);
  // Keep old installations independently addressable. Never replace an unrelated
  // directory or mutate the checkout's historical release pin.
  const relative = path.relative(destination, process.cwd());
  if (relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep))) throw new Error("Unsafe Blender storage");
  await mkdir(destination, { recursive: true });
  if (!(await lstat(destination)).isDirectory()) throw new Error("Blender storage must be a real directory");
  const current = path.join(destination, "current");
  const previous = await lstat(current).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  if (previous && !previous.isSymbolicLink()) throw new Error("Refusing to overwrite unmanaged Blender current path");
  if (previous) {
    const target = await readlink(current);
    if (!/^[0-9a-f]{64}\/blender-\d+\.\d+\.\d+-linux-x64\/blender$/.test(target)) throw new Error("Invalid managed Blender link");
  }
  const executable = await installPinnedBlender(path.join(destination, release.sha256), release);
  const staging = await mkdtemp(path.join(destination, ".current-"));
  try {
    await symlink(path.relative(destination, executable), path.join(staging, "current"));
    await rename(path.join(staging, "current"), current);
  } finally { await rm(staging, { recursive: true, force: true }); }
  // CI gets an immutable path; mise uses the managed current link for new work.
  return executable;
}

async function main(args: string[]): Promise<void> {
  if (process.platform !== "linux" || process.arch !== "x64") throw new Error("Managed Blender acquisition currently supports Linux x64");
  if (args[0] === "--resolve" && args.length <= 2) {
    console.log(JSON.stringify(await resolveBlender(args[1])));
    return;
  }
  if (args.length > 3 || (args.length > 1 && (args.length !== 3 || !["--metadata", "--version"].includes(args[1]!)))) {
    throw new Error("usage: install-blender.ts [directory] [--version MAJOR.MINOR.PATCH | --metadata file] | --resolve [version]");
  }
  const release = args[1] === "--metadata"
    ? validateRelease(JSON.parse(await readFile(args[2]!, "utf8")))
    : await resolveBlender(args[1] === "--version" ? args[2] : undefined);
  console.error("Blender " + release.version + " archive SHA-256 " + release.sha256);
  console.log(await managedInstall(args[0] ?? ".blender", release));
}

if (import.meta.main) await main(process.argv.slice(2));
