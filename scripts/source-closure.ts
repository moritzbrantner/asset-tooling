// The repository files a script or test reads, shared by the rolling-release plan (scripts/publish-release.ts)
// and the PR validation plan (scripts/ci-plan.ts).
import path from "node:path";
import { isBuiltin } from "node:module";
import { existsSync, readFileSync, statSync } from "node:fs";

// A repo path literal, such as the shrine kit's Blender recipe path; an unfinished template prefix ending in a slash is skipped.
// A path behind a relative ../ counts; a path inside a URL does not.
const PATH_LITERAL = /(?<![\w.-]|[\w-]\/)((?:adapters|assets|catalog|examples)\/[A-Za-z0-9._/-]*)/g;
// A Blender recipe named by its bare file name, as in readBlenderRecipeSource("tree.py") or runpy.run_path("kit_common.py").
const BLENDER_RECIPE = /["'`]([A-Za-z0-9_-]+\.py)["'`]/g;
// Joined, so this file's own text names no repo directory for the closures that include it.
const BLENDER_DIR = path.posix.join("adapters", "blender");
// A module loaded through a relative URL, as in import(new URL("./process-adapter.js", import.meta.url).href).
const RELATIVE_URL = /new URL\(\s*["'`](\.\.?\/[^"'`$]+)["'`]\s*,\s*import\.meta\.url\s*\)/g;

/** The text without comment lines and Python docstrings, where a bare recipe name is an example, not a load. */
function code(text: string): string {
  return text.replace(/"""[\s\S]*?"""|'''[\s\S]*?'''/g, "").replace(/^\s*(#|\/\/|\/\*|\*).*$/gm, "");
}

/** The package's own `exports` map, so `asset-tooling/operations` resolves like a relative import. */
function selfExports(root: string): { name: string; exports: Record<string, string> } {
  const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as { name?: string; exports?: Record<string, unknown> };
  const exports = Object.fromEntries(Object.entries(manifest.exports ?? {}).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  return { name: manifest.name ?? "", exports };
}

export type SourceReference = {
  rule: "path-literal" | "blender-recipe-name" | "local-import" | "relative-url";
  from: string;
};

export type SourceClosureTrace = {
  references?: Map<string, SourceReference>;
  packages?: Map<string, string>;
};

/**
 * The entries, their transitive local imports (relative, through the package's own name, or through a relative
 * `new URL`), and every repo path literal they name (Blender recipes, catalog manifests, descriptors). Blender
 * recipes are followed in turn, so the helpers they load at runtime count too. The modules in `unused`, which the
 * entries can import but never do, are left out with whatever only they reach.
 */
export function sourceClosure(entries: string[], root: string, external?: Set<string>, trace?: SourceClosureTrace, unused?: ReadonlySet<string>): string[] {
  const transpiler = new Bun.Transpiler({ loader: "ts" });
  const self = selfExports(root);
  const sources = new Set<string>();
  const trackExternal = external || trace?.packages;
  const recordReference = (file: string, from: string, rule: SourceReference["rule"]) => {
    if (trace?.references && !trace.references.has(file)) {
      trace.references.set(file, { from, rule });
    }
  };
  const recordPackage = (family: string, from: string) => {
    external?.add(family);
    if (trace?.packages && !trace.packages.has(family)) {
      trace.packages.set(family, from);
    }
  };
  const collectExternal = (specifier: string, from: string) => {
    if (!trackExternal || isBuiltin(specifier) || specifier === "bun" || specifier.startsWith("bun:")) return;
    if (specifier.startsWith(".") || specifier === self.name || specifier.startsWith(self.name + "/")) return;
    const match = /^(@[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+|[a-zA-Z0-9_-][a-zA-Z0-9._-]*)(?:\/|$)/.exec(specifier);
    recordPackage(match?.[1] ?? "*", from);
  };
  const pending = [...entries];
  const seen = new Set<string>();
  const recipe = (file: string, from: string, rule: SourceReference["rule"]) => {
    sources.add(file);
    recordReference(file, from, rule);
    if (file.startsWith(`${BLENDER_DIR}/`) && file.endsWith(".py") && existsSync(path.join(root, file))) pending.push(file);
  };
  while (pending.length) {
    const file = pending.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    sources.add(file);
    const text = readFileSync(path.join(root, file), "utf8");
    for (const match of text.matchAll(PATH_LITERAL)) {
      if (!/[/.]$/.test(match[1]!)) {
        recipe(match[1]!, file, "path-literal");
      }
    }
    for (const match of code(text).matchAll(BLENDER_RECIPE)) {
      if (existsSync(path.join(root, BLENDER_DIR, match[1]!))) {
        recipe(`${BLENDER_DIR}/${match[1]}`, file, "blender-recipe-name");
      }
    }
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
    const source = text.replace(/^#!.*/, "");
    const imports = new Set(transpiler.scanImports(source).map((entry) => entry.path));
    const relativeUrls = [...text.matchAll(RELATIVE_URL)].map((match) => match[1]!);
    if (trackExternal) {
      // Some scripts load package data directly rather than importing a module.
      // An unresolved dynamic loader is a conservative wildcard, never "no dependencies".
      // Bun normalizes call syntax and removes comments. A mention such as
      // "asset import (see docs)" does not become an unknown runtime import.
      const compiled = transpiler.transformSync(source);
      const constants = new Map([...compiled.matchAll(/\bconst ([A-Z_][A-Z_0-9]*) = "([^"]+)";/g)].map(m => [m[1]!, m[2]!] as const));
      // Spell the opening parenthesis as \x28 so this literal does not match itself.
      for (const match of compiled.matchAll(/\b(?:import|require|require\.resolve)\x28/g)) {
        const expression = compiled.slice(match.index! + match[0].length).trimStart();
        const literal = /^(?:"([^"]+)"|'([^']+)')\s*[,)]/.exec(expression);
        const template = /^\x60\$\{([A-Z_][A-Z_0-9]*)\}([^\x60]*)\x60\s*[,)]/.exec(expression);
        const relativeUrl = /^new URL\(\s*["'](\.\.?\/[^"']+)["']\s*,\s*import\.meta\.url\s*\)\.href\s*[,)]/.exec(expression);
        if (literal) {
          imports.add((literal[1] ?? literal[2])!);
        } else if (template && constants.has(template[1]!) && !template[2]!.includes("$")) {
          imports.add(constants.get(template[1]!)! + template[2]!);
        } else if (relativeUrl) {
          imports.add(relativeUrl[1]!);
        } else {
          recordPackage("*", file);
        }
      }
      for (const match of compiled.matchAll(/node_modules\/(@[\w.-]+\/[\w.-]+|[\w.-]+)/g)) {
        collectExternal(match[1]!, file);
      }
      for (const match of compiled.matchAll(/["']node_modules["']\s*,\s*["']([^"']+)["']/g)) {
        collectExternal(match[1]!, file);
      }
    }
    for (const specifier of new Set([...imports, ...relativeUrls])) {
      if (imports.has(specifier)) {
        collectExternal(specifier, file);
      }
      let target: string | undefined;
      if (specifier.startsWith(".")) target = path.posix.join(path.posix.dirname(file), specifier);
      else if (specifier === self.name || specifier.startsWith(`${self.name}/`)) {
        const exported = self.exports[`.${specifier.slice(self.name.length)}`];
        if (exported) target = path.posix.normalize(exported);
      }
      const resolved = target && resolveLocal(root, target);
      if (resolved && unused?.has(resolved)) continue;
      if (resolved) {
        pending.push(resolved);
        recordReference(resolved, file, imports.has(specifier) ? "local-import" : "relative-url");
      } else if (target && trackExternal && imports.has(specifier)) {
        recordPackage("*", file);
      }
    }
  }
  return [...sources].sort();
}

function resolveLocal(root: string, file: string): string | undefined {
  const candidates = [file, file.replace(/\.js$/, ".ts"), `${file}.ts`, `${file}/index.ts`];
  return candidates.find((candidate) => statSync(path.join(root, candidate), { throwIfNoEntry: false })?.isFile());
}

/** True when `changed` is one of `sources` or lies under one of them. */
export function touches(sources: string[], changed: string): boolean {
  return sources.some((source) => changed === source || changed.startsWith(`${source}/`));
}
