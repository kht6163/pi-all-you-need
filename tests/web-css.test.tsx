// Stage 8.8w (D432): a feature's lazy stylesheet (web/core/css.ts). The first stylesheet names the file on :root
// (--piayn-css-<f>: "<place> <file>"); loadCss links it once, in the order of the places, and resolves on its load; a
// lazy part loaded withCss draws only after both its chunk and its stylesheet are there; a stylesheet that fails says
// "a new version" (D435) like a failed chunk. Run: bun test tests/web-css.test.tsx
import { describe, expect, test } from "bun:test";
import { setPage } from "../web/core/page-ref.ts";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, render } = W;
const C = await import("../web/core/chunk.ts");
const S = await import("../web/core/css.ts");
const { lazyPart } = await import("../web/core/lazy-part.tsx");

const g = globalThis as any;
const ticks = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
const root = () => document.documentElement;
// (happy-dom does not load stylesheets: it says each link failed, or loaded. The test page drops that event before the link
// sees it; the test says when a link loaded or failed: `fire`.)
if (g.happyDOM?.settings) g.happyDOM.settings.handleDisabledFileLoadingAsSuccess = true;
for (const t of ["load", "error"]) document.addEventListener(t, (e) => { if (!(e as any).byTest) e.stopImmediatePropagation(); }, true);
const fire = (l: Element, type: "load" | "error") => { const e = new Event(type) as any; e.byTest = true; l.dispatchEvent(e); };
const links = () => [...document.querySelectorAll<HTMLLinkElement>("link[data-css-place]")];
/** Names feature `f`'s lazy file on :root as the first stylesheet does (here: an inline property of the test page). */
const name = (f: string, v: string) => root().style.setProperty(`--piayn-css-${f}`, v);
function reset() {
  for (const l of links()) l.remove();
  for (const f of ["a", "b", "c", "bad"]) root().style.removeProperty(`--piayn-css-${f}`);
  S.resetCss();
}

describe("Stage 8.8w: loadCss", () => {
  test("no file named (no build, or its rules are in the first file): resolves at once, links nothing", async () => {
    reset();
    expect(S.cssEntry("a")).toBeUndefined();
    await S.loadCss("a");
    expect(links().length).toBe(0);
  });
  test("links the file once (one promise for every call), in the order of the places; resolves on its load, not before", async () => {
    reset();
    name("a", '"12 css-a-x1.css"');
    name("b", '"3 css-b-y2.css"');
    name("c", '"20 css-c-z3.css"');
    expect(S.cssEntry("a")).toEqual([12, "css-a-x1.css"]);
    let a = false;
    const pa = S.loadCss("a").then(() => { a = true; });
    expect(S.loadCss("a")).toBe(S.loadCss("a"));
    void S.loadCss("c");
    void S.loadCss("b");
    await ticks();
    expect([a, links().map((l) => [l.getAttribute("href"), l.rel])]).toEqual([false, [["/assets/web/css-b-y2.css", "stylesheet"], ["/assets/web/css-a-x1.css", "stylesheet"], ["/assets/web/css-c-z3.css", "stylesheet"]]]);
    expect(links().every((l) => l.parentElement === document.head && !l.hasAttribute("style"))).toBe(true);
    fire(links()[1]!, "load");
    await pa;
    expect(a).toBe(true);
    reset();
  });
  test("a lazy part loaded withCss draws after its chunk and its stylesheet: the chunk first draws nothing", async () => {
    reset();
    name("a", '"1 css-a-x1.css"');
    let done!: (m: { P: (p: { n: number }) => any }) => void;
    const Part = lazyPart(() => S.withCss("a", new Promise<{ P: (p: { n: number }) => any }>((r) => { done = r; })).then((m) => m.P));
    let r!: ReturnType<typeof render>;
    await act(async () => { r = render(<div id="w"><Part n={4} /></div>); await ticks(); });
    await act(async () => { done({ P: ({ n }) => <b>{n}</b> }); await ticks(); });
    expect(r.container.querySelector("#w")!.innerHTML).toBe(""); // (the chunk is there, its stylesheet not yet)
    await act(async () => { fire(links()[0]!, "load"); await ticks(); });
    expect(r.container.querySelector("#w")!.innerHTML).toBe("<b>4</b>");
    r.unmount();
    reset();
  });
  test("a stylesheet that fails (an old tab's, pruned): its link goes, the part draws nothing, the notice says a new version once", async () => {
    reset();
    const said: string[] = [];
    setPage({ notice: (msg: () => string) => { said.push(msg()); } });
    C.resetStaleTab();
    try {
      name("bad", '"2 css-bad-q9.css"');
      const Part = lazyPart(() => S.withCss("bad", Promise.resolve({ P: () => <b>x</b> })).then((m) => m.P));
      let r!: ReturnType<typeof render>;
      await act(async () => { r = render(<div id="w"><Part /></div>); await ticks(); });
      await act(async () => { fire(links()[0]!, "error"); await ticks(); });
      expect([r.container.querySelector("#w")!.innerHTML, links().length, said]).toEqual(["", 0, [W.I18N.t("settings.newVersion")]]);
      expect(C.importFailed(new Error("a stylesheet did not load: css-bad-q9.css"))).toBe(true); // (a loader outside chunk(): the page's unhandledrejection)
      r.unmount();
    } finally { setPage(null); C.resetStaleTab(); reset(); }
  });
});
