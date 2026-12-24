// The web tools' memory cache (Stage 12.4g, D637; design §5.5): a page's whole (masked) Markdown for 15 minutes, so a
// call that reads the next part, or the same URL again, does not fetch it again. Least recently used goes first past
// the total; nothing is written to disk (D634); a restart empties it. Failures are not kept, except that the same
// failure failRepeat times within failWindowMs is answered at once for failWindowMs (a model calling a failing URL in
// a loop).
import { WEBTOOLS_LIMITS } from "./limits.ts";

export type CacheLimits = Record<"cacheMs" | "cacheChars" | "entryChars" | "failRepeat" | "failWindowMs", number>;

export class WebCache<V extends { markdown: string }> {
  readonly #entries = new Map<string, { v: V; at: number; ms: number }>();
  readonly #aliases = new Map<string, string>();
  readonly #fails = new Map<string, { text: string; times: number[] }>();
  #chars = 0;
  constructor(readonly now: () => number = Date.now, readonly L: CacheLimits = WEBTOOLS_LIMITS) {}

  /** The value under `key` (or a key aliased to one) while fresh; it becomes the most recently used. */
  get(key: string): V | undefined {
    const k = this.#entries.has(key) ? key : this.#aliases.get(key);
    const e = k === undefined ? undefined : this.#entries.get(k);
    if (!e || k === undefined) return undefined;
    if (this.now() - e.at > e.ms) { this.#drop(k); return undefined; }
    this.#entries.delete(k);
    this.#entries.set(k, e);
    return e.v;
  }
  /** Keeps `v` under `key` for `ms`, `aliases` pointing at it (too large for an entry: not kept). */
  set(key: string, v: V, aliases: readonly string[] = [], ms = this.L.cacheMs): void {
    if (v.markdown.length > this.L.entryChars) return;
    if (this.#entries.has(key)) this.#drop(key);
    this.#entries.set(key, { v, at: this.now(), ms });
    this.#chars += v.markdown.length;
    for (const a of aliases) if (a !== key) this.#aliases.set(a, key);
    for (const [k] of this.#entries) {
      if (this.#chars <= this.L.cacheChars) break;
      this.#drop(k);
    }
  }
  #drop(key: string): void {
    const e = this.#entries.get(key);
    if (!e) return;
    this.#entries.delete(key);
    this.#chars -= e.v.markdown.length;
    for (const [a, k] of this.#aliases) if (k === key) this.#aliases.delete(a);
  }
  /** The characters kept now (tests). */
  get chars(): number { return this.#chars; }

  /** A failure of `key` now; its text is answered at once (repeatedFailure) once it came failRepeat times in the window. */
  failed(key: string, text: string): void {
    const t = this.now();
    const f = this.#fails.get(key);
    const times = (f?.text === text ? f.times : []).filter((x) => t - x < this.L.failWindowMs);
    times.push(t);
    this.#fails.set(key, { text, times });
    if (this.#fails.size > 1000) this.#fails.delete(this.#fails.keys().next().value!);
  }
  /** The failure to answer at once for `key`, if it failed the same way failRepeat times within the window. */
  repeatedFailure(key: string): string | undefined {
    const f = this.#fails.get(key);
    if (!f) return undefined;
    const t = this.now();
    const recent = f.times.filter((x) => t - x < this.L.failWindowMs);
    if (recent.length >= this.L.failRepeat) return f.text;
    if (!recent.length) this.#fails.delete(key);
    return undefined;
  }
}
