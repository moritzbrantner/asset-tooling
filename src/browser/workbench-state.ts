// Pure state helpers shared by the workbench pages (#127): URL-safe state, undo/redo and the latest-request gate. No
// DOM access, so tests import them directly. The texture workbench they came with was retired by #955; the terrain
// workbench and the workbench runner use them.
import { canonicalJson } from "../canonical.js";

export function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
export function fromBase64Url(value: string): string {
  const padded = value.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
}

/** Linear undo/redo over valid recipes (canonical JSON identity); pushing after an undo drops the redo branch. */
export class RecipeHistory<Recipe> {
  #entries: Recipe[];
  #index = 0;
  constructor(initial: Recipe) {
    this.#entries = [initial];
  }
  get current(): Recipe {
    return this.#entries[this.#index]!;
  }
  get canUndo(): boolean {
    return this.#index > 0;
  }
  get canRedo(): boolean {
    return this.#index < this.#entries.length - 1;
  }
  /** Records a new current recipe; returns false when it equals the current one. */
  push(recipe: Recipe): boolean {
    if (canonicalJson(recipe) === canonicalJson(this.current)) return false;
    this.#entries = [...this.#entries.slice(0, this.#index + 1), recipe].slice(-200);
    this.#index = this.#entries.length - 1;
    return true;
  }
  undo(): Recipe | undefined {
    if (!this.canUndo) return undefined;
    this.#index -= 1;
    return this.current;
  }
  redo(): Recipe | undefined {
    if (!this.canRedo) return undefined;
    this.#index += 1;
    return this.current;
  }
}

/** Hands out request ids; only the latest one may update the page, so a late result never replaces a newer one. */
export class LatestRequest {
  #latest = 0;
  next(): number {
    this.#latest += 1;
    return this.#latest;
  }
  isCurrent(id: number): boolean {
    return id === this.#latest;
  }
}
