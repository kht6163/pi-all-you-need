// Stage 8.8d (D435): a lazy chunk's import that fails (a tab opened before the server restarted with new web code, its
// bundle pruned since) is not an error: the notice line says "a new version" with a Reload button, once; a part in a
// lazy chunk (web/core/lazy-part.tsx) draws nothing until its chunk is there. Run: bun test tests/web-chunk.test.tsx
import { describe, expect, test } from "bun:test";
import { page, setPage } from "../web/core/page-ref.ts";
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
  const p = { noticeMsg: "" as unknown, notice: (msg: "" | (() => string), kind?: string, action?: { label: () => string; run: () => void }) => { p.noticeMsg = msg; if (msg) said.push([msg(), kind, action ? action.label() : ""]); } };
  setPage(p);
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

describe("Stage 11.9i (D593): the server's web bundle is not this tab's", () => {
  /** A page named by its module script `own`, /api/me answering `web`, its reloads and notices recorded; `hidden` the tab's. */
  async function tab(f: (t: { said: Said[]; reloads: () => number; me: (web?: string) => void; hide: (h: boolean) => void; status: (s: number) => void; asked: () => number }) => Promise<void>, own = "main-aaa.js") {
    const box = document.createElement("div");
    box.innerHTML = `<script type="module" src="/assets/web/${own}"></script>`; // (parsed: happy-dom does not load it)
    const script = box.firstElementChild!;
    document.head.append(script);
    let web: string | undefined, hidden = false, reloads = 0, status = 200, asked = 0;
    const fetch0 = g.fetch, reload0 = location.reload, hidden0 = Object.getOwnPropertyDescriptor(document, "hidden");
    g.fetch = async (url: string) => {
      expect(url).toBe("/api/me");
      asked++;
      await new Promise((r) => setTimeout(r, 0));
      return status === 200 ? new Response(JSON.stringify({ ok: true, boot: "b", ...(web ? { web } : {}) })) : Response.json({ error: "starting", code: "server_starting", web }, { status, headers: { "retry-after": "1" } });
    };
    location.reload = () => { reloads++; };
    Object.defineProperty(document, "hidden", { get: () => hidden, configurable: true });
    sessionStorage.clear();
    try {
      await withNotice((said) => f({ said, reloads: () => reloads, me: (w) => { web = w; }, hide: (h) => { hidden = h; }, status: (s) => { status = s; }, asked: () => asked }));
    } finally {
      script.remove(); g.fetch = fetch0; location.reload = reload0; sessionStorage.clear();
      if (hidden0) Object.defineProperty(document, "hidden", hidden0); else delete (document as any).hidden;
    }
  }
  test("shown: another bundle reloads the tab once (a second reload by the restart button's poll is the same one); the same bundle, or none, does nothing", async () => {
    await tab(async ({ said, reloads, me }) => {
      await C.newWeb();
      me("main-aaa.js");
      await C.newWeb();
      expect(reloads()).toBe(0); // (no web: a server without a bundle; the same: only the server changed)
      me("main-bbb.js");
      await C.newWeb();
      C.reloadPage();
      await C.newWeb();
      expect([reloads(), said]).toEqual([1, []]);
    });
  });
  test("a server still starting (503 server_starting; or not JSON): nothing compared, nothing marked; reconnects close together ask once; the next 200 naming another bundle reloads", async () => {
    await tab(async ({ said, reloads, me, status, asked }) => {
      me("main-bbb.js");
      status(503);
      await Promise.all([C.newWeb(), C.newWeb(), C.newWeb()]);
      expect([asked(), reloads(), sessionStorage.getItem("piayn.reloadFor"), said]).toEqual([1, 0, null, []]);
      status(200);
      await C.newWeb();
      expect([asked(), reloads(), said]).toEqual([2, 1, []]);
    });
  });
  test("hidden: nothing until it shows; then the reload", async () => {
    await tab(async ({ reloads, me, hide }) => {
      me("main-bbb.js");
      hide(true);
      await C.newWeb();
      expect(reloads()).toBe(0);
      hide(false);
      await C.newWeb();
      expect(reloads()).toBe(1);
    });
  });
  test("(Stage 13.1i) words typed into a shown field, or what a feature says is unsaved: the notice, no reload, nothing marked; without any the next check reloads; the stored drafts' fields, a search, an untouched or a closed field do not count", async () => {
    const box = document.createElement("div");
    box.innerHTML = `<textarea id="text"></textarea><input type="search"><input data-ui-key="ask-other-0"><textarea id="prefilled">a title</textarea><div hidden><textarea id="closed"></textarea></div><textarea id="mine">a title</textarea>`;
    document.body.append(box);
    /** As a person's edit: beforeinput with the old value, the new one, input. */
    const type = (sel: string, v: string) => { const f = box.querySelector(sel) as HTMLTextAreaElement; f.dispatchEvent(new Event("beforeinput", { bubbles: true })); f.value = v; f.dispatchEvent(new Event("input", { bubbles: true })); };
    const more = () => true;
    try {
      await tab(async ({ said, reloads, me }) => {
        me("main-bbb.js");
        for (const s of ["#text", '[type="search"]', '[data-ui-key="ask-other-0"]', "#closed"]) type(s, "words");
        type("#mine", "a title, and why");
        await C.newWeb();
        expect([reloads(), said, sessionStorage.getItem("piayn.reloadFor")]).toEqual([0, [[W.I18N.t("settings.newVersion"), "info", W.I18N.t("settings.newVersionReload")]], null]);
        type("#mine", "a title"); // (as it was)
        C.unsaved.add(more);
        await C.newWeb();
        expect([reloads(), said.length]).toEqual([0, 1]); // (it shows: left as it is)
        page.notice(""); // (Stage 13.1q) a message sent cleared it: the next check says it again
        await C.newWeb();
        expect([reloads(), said.length, said[1]]).toEqual([0, 2, said[0]!]);
        // (Stage 13.2m) asked first: what is no longer there to lose goes, and the tab reloads
        const ask = async () => { C.unsaved.delete(more); };
        C.unsavedAsk.add(ask);
        try { await C.newWeb(); } finally { C.unsavedAsk.delete(ask); }
        expect([reloads(), said.length]).toEqual([1, 2]);
      });
    } finally { C.unsaved.delete(more); box.remove(); }
  });
  test("the reloaded page still older than the same bundle (the server serves the old one): the notice, no second reload", async () => {
    await tab(async ({ said, reloads, me }) => {
      me("main-bbb.js");
      await C.newWeb();
      C.resetStaleTab(); // (the reloaded page: a new module; sessionStorage is the tab's)
      await C.newWeb();
      expect([reloads(), said]).toEqual([1, [[W.I18N.t("settings.newVersion"), "info", W.I18N.t("settings.newVersionReload")]]]);
    });
  });
});
