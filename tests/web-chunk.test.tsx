// Stage 8.8d (D435): a lazy chunk's import that fails (a tab opened before the server restarted with new web code, its
// bundle pruned since) is not an error: the notice line says "a new version" with a Reload button, once; a part in a
// lazy chunk (web/core/lazy-part.tsx) draws nothing until its chunk is there. Run: bun test tests/web-chunk.test.tsx
import { describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, render } = W;
const C = await import("../web/core/chunk.ts");
const { lazyPart } = await import("../web/core/lazy-part.tsx");

const g = globalThis as any;
type Said = [string, string | undefined, string];
/** Runs `f` with a page whose notice() is recorded. */
async function withNotice(f: (said: Said[]) => Promise<void>): Promise<void> {
  const said: Said[] = [];
  setPage({ notice: (msg: () => string, kind?: string, action?: { label: () => string; run: () => void }) => { said.push([msg(), kind, action ? action.label() : ""]); } });
  C.resetStaleTab();
  try { await f(said); } finally { setPage(null); C.resetStaleTab(); }
}
const ticks = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

describe("Stage 8.8d: a chunk's failed import", () => {
  test("chunk(): a loaded one is its module; a failed one says a new version once (the Reload button), never settles", async () => {
    await withNotice(async (said) => {
      expect(await C.chunk(Promise.resolve({ x: 1 }))).toEqual({ x: 1 });
      expect(said).toEqual([]);
      let settled = false;
      void C.chunk(Promise.reject(new TypeError("Failed to fetch dynamically imported module: /assets/web/Body-old.js"))).then(() => { settled = true; }, () => { settled = true; });
      void C.chunk(Promise.reject(new Error("x"))).finally(() => { settled = true; });
      await ticks();
      expect([settled, said]).toEqual([false, [[W.I18N.t("settings.newVersion"), "info", W.I18N.t("settings.newVersionReload")]]]);
    });
  });
  test("an unhandled failed dynamic import (Chrome's, Firefox's, Safari's message) says it too; any other rejection does not", async () => {
    expect(["Failed to fetch dynamically imported module: x", "error loading dynamically imported module", "Importing a module script failed."].map(C.importFailed)).toEqual([true, true, true]);
    expect([C.importFailed(new Error("network")), C.importFailed(undefined)]).toEqual([false, false]);
    await withNotice(async (said) => {
      const ev = (reason: unknown) => { const e = new Event("unhandledrejection", { cancelable: true }) as any; e.reason = reason; dispatchEvent(e); return e.defaultPrevented; };
      expect(ev(new Error("other"))).toBe(false);
      expect(said).toEqual([]);
      expect(ev(new TypeError("Failed to fetch dynamically imported module: /assets/web/x-1.js"))).toBe(true);
      expect(said.length).toBe(1);
    });
  });
  test("lazyPart: nothing drawn until its chunk is there, then the part with its props; a failed chunk draws nothing and says a new version", async () => {
    await withNotice(async (said) => {
      let done!: (C: (p: { n: number }) => any) => void;
      const Part = lazyPart(() => new Promise<(p: { n: number }) => any>((r) => { done = r; }));
      const Bad = lazyPart(() => Promise.reject(new TypeError("Failed to fetch dynamically imported module: y")));
      let r!: ReturnType<typeof render>;
      await act(async () => { r = render(<div><i id="a"><Part n={3} /></i><i id="b"><Bad /></i></div>); await ticks(); });
      expect([r.container.querySelector("#a")!.innerHTML, r.container.querySelector("#b")!.innerHTML]).toEqual(["", ""]);
      await act(async () => { done(({ n }) => <b>{n}</b>); await ticks(); });
      expect([r.container.querySelector("#a")!.innerHTML, r.container.querySelector("#b")!.innerHTML, said.length]).toEqual(["<b>3</b>", "", 1]);
    });
  });
});
