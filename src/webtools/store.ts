// The web tools' settings (Stage 12.4h, D637; design §2.1): $PIAYN_HOME/data/webtools.json (600, written atomically).
// { searxng?: { url, net, savedAt, tested? } } — SearXNG's base URL with the address class the owner saved it with
// (src/egress.ts: every request goes to that class only). No secret is kept here. (Stage 12.4l) The owner's own renderer
// path: { renderer?: { path } }. A file that cannot be read is logged and read as empty (nothing saved).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "../home.ts";
import { errLine } from "../mask.ts";
import type { SavedClass } from "../egress.ts";
import { webRefuse } from "./errors.ts";

export const WEBTOOLS_FILE = "webtools.json";
const NETS: readonly string[] = ["public", "loopback", "tailnet", "private"];

/** SearXNG as saved: its base URL (no trailing "/"), the class it was saved with, and the last [Test]. */
export type SavedSearxng = { url: string; net: SavedClass; savedAt: number; tested?: { at: number; results: number } };
/** (Stage 12.4l, D637 Q11) The owner's own renderer: an absolute path to an Obscura binary. */
export type SavedRenderer = { path: string };
type WebtoolsFile = { searxng?: SavedSearxng; renderer?: SavedRenderer };

export class WebtoolsStore {
  private data: WebtoolsFile = {};
  readonly file: string;
  constructor(private opts: { dataDir: string; log: (line: string) => void }) {
    this.file = join(opts.dataDir, WEBTOOLS_FILE);
    this.load();
  }

  private load(): void {
    if (!existsSync(this.file)) return;
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8"));
      const s = raw?.searxng;
      if (s && typeof s.url === "string" && /^https?:\/\//.test(s.url) && NETS.includes(s.net) && Number.isSafeInteger(s.savedAt)) {
        const tested = s.tested && Number.isSafeInteger(s.tested.at) && Number.isSafeInteger(s.tested.results) ? { at: s.tested.at, results: s.tested.results } : undefined;
        this.data.searxng = { url: s.url, net: s.net, savedAt: s.savedAt, ...(tested ? { tested } : {}) };
      }
      const r = raw?.renderer;
      if (r && typeof r.path === "string" && r.path.startsWith("/") && !r.path.includes("\0")) this.data.renderer = { path: r.path };
    } catch (e) { this.opts.log(`webtools: ${this.file} could not be read (${errLine(e, 200)}): nothing saved`); }
  }

  searxng(): SavedSearxng | undefined { return this.data.searxng; }

  /** Saves (or with undefined, forgets) SearXNG. */
  setSearxng(s: SavedSearxng | undefined): void {
    const next: WebtoolsFile = { ...this.data };
    if (s) next.searxng = s; else delete next.searxng;
    this.write(next);
  }
  /** (12.4l) The owner's own renderer path, saved or (undefined) forgotten. */
  rendererPath(): string | undefined { return this.data.renderer?.path; }
  setRendererPath(path: string | undefined): void {
    const next: WebtoolsFile = { ...this.data };
    if (path) next.renderer = { path }; else delete next.renderer;
    this.write(next);
  }
  /** Records a [Test] of the saved URL (left alone when the URL changed meanwhile). */
  tested(url: string, results: number, at = Date.now()): void {
    const s = this.data.searxng;
    if (!s || s.url !== url) return;
    this.write({ ...this.data, searxng: { ...s, tested: { at, results } } });
  }

  private write(next: WebtoolsFile): void {
    try { writeFileAtomic(this.file, `${JSON.stringify(next, null, 2)}\n`); }
    catch (e) {
      this.opts.log(`webtools save failed: ${errLine(e, 200)}`);
      throw webRefuse("web_save_failed", "could not save the web tools' settings (see the server log)");
    }
    this.data = next;
  }
}
