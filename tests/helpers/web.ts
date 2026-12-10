// The React side's component tests (Stage 8.1d, D415; design 8.0 §5.3): happy-dom as the page's globals, the i18n
// runtime with its four dictionaries (as index.html loads them), Testing Library's render, fresh stores and a fake
// api. happy-dom replaces document, window and friends for the whole process, so only tests/web-*.test.tsx use this,
// and its afterAll takes them away again (a serial `bun test` runs every file in one process).
//   const W = await webEnv();            // at the file's top level, before anything imports react-dom
//   W.fakeApi({ "/api/version": {...} }) // answers by path (an Error value: thrown)
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach } from "bun:test";
import { join } from "node:path";
import { I18N_LOCALES } from "../../src/static.ts";
import { domPrintOff, domPrintOn } from "./dom-print.ts";
import { ROOT } from "./env.ts";
import { changedNames, expectGlobalsBack, globalsNow } from "./globals-left.ts";

type Answer = unknown | Error | (() => unknown);

/**
 * (Stage 8.5a, D421; design 8.5 §6 "async render flake") React's "An update to X inside a test was not wrapped in
 * act(...)" warning fails a test: a component test reads the page only after what it waits for has been drawn. The files
 * that had such warnings when this began keep at most that many (a ratchet: lower a number when a file is fixed, delete
 * its line at 0); any other file fails on its first. Counted per file over all its tests.
 */
export const ACT_WARNINGS_KNOWN: Readonly<Record<string, number>> = {
  "web-agent-defs.test.tsx": 2,
  "web-background.test.tsx": 6,
  "web-cleanup.test.tsx": 4,
  "web-endpoints.test.tsx": 1,
  "web-files.test.tsx": 2,
  "web-mcp.test.tsx": 1,
  "web-pip.test.tsx": 14,
  "web-pr-comment.test.tsx": 1,
  "web-running.test.tsx": 3,
  "web-ssh.test.tsx": 24,
  "web-subagent-models.test.tsx": 7,
  "web-subagents.test.tsx": 23,
  "web-webhooks.test.tsx": 1,
};
const ACT_WARNING = "not wrapped in act(";
/** The test file that called webEnv (its base name), from the call stack. */
function callerFile(): string {
  const m = /([\w.-]+\.test\.tsx?)/.exec(new Error().stack ?? "");
  return m ? m[1]! : "";
}

/**
 * (Stage 11.1u) The page's modules (web/) and React's (react, react-dom, scheduler, Testing Library) are evaluated again
 * by the next file that imports them, as in a process of its own (a --parallel run): a serial `bun test` runs every
 * file in one process, and its module cache kept
 * - the registrations a feature's index makes at its load (part(), asideTab(), entry(), ...): the helper's afterAll
 *   forgets the places' parts (resetSlots), and a later file's import of a cached index made none (web-viewer drew
 *   nothing after a file that had imported the viewer; web-overview's "aside tab overview registered twice" after
 *   web-subagents' stand-in tab);
 * - what react-dom took from this file's happy-dom when it loaded: its setTimeout and queueMicrotask (react-dom's
 *   scheduleTimeout / scheduleMicrotask), which never run once that window is closed — React rendered nothing outside
 *   act() in any later web file (a lazy part's Suspense, an answer's redraw: web-viewer, web-waitfor, web-chunk).
 * Run after the unregister, so a later file's own imports (static ones included) get the fresh modules.
 */
const FRESH = [join(ROOT, "web") + "/", ...["react", "react-dom", "scheduler", "@testing-library"].map((m) => join(ROOT, "node_modules", m) + "/")];
function forgetPageModules(): void {
  for (const k of Object.keys(require.cache)) if (FRESH.some((p) => k.startsWith(p))) delete require.cache[k];
}

export async function webEnv() {
  // The locale the process had before (a serial `bun test` shares the i18n runtime between files): when this file is
  // the first to load the runtime, it starts under happy-dom, whose navigator says en-US, so the locale would stay "en"
  // for every later file (Stage 8.1k: tests/unit-ui-lib.test.ts's Korean texts became English). afterAll puts it back.
  const before: string = (globalThis as any).PiaynI18n?.locale?.() ?? "ko";
  const file = callerFile(), allowed = ACT_WARNINGS_KNOWN[file] ?? 0;
  let actWarnings = 0, actSeen = 0;
  const consoleError = console.error;
  console.error = (...a: unknown[]) => {
    if (a.some((x) => typeof x === "string" && x.includes(ACT_WARNING))) actWarnings++;
    consoleError.apply(console, a as []);
  };
  // (Stage 11.1t) the globals before happy-dom: the ones its register replaces must be these again after the file's
  // hooks (tests/helpers/globals-left.ts, checked by tests/helpers/preload.ts)
  // (Stage 11.1u) a web file before that stopped at its load (its afterAll never ran) left its happy-dom: a fresh one
  if (GlobalRegistrator.isRegistered) await GlobalRegistrator.unregister();
  const globalsBefore = globalsNow();
  GlobalRegistrator.register({ url: "http://localhost/" });
  const replaced = changedNames(globalsBefore, globalsNow());
  const atEnd: (() => void)[] = [];
  // (Stage 8.8y6) a failed expect with a node inside prints it short, not happy-dom's whole graph (tests/helpers/dom-print.ts)
  domPrintOn();
  // the dictionaries, then the runtime (once per process: require's cache; a file before may have loaded them)
  for (const f of I18N_LOCALES) require(join(ROOT, "public", "i18n", `${f}.js`));
  require("./i18n.ts");
  // (Stage 8.2a, D417) the page's lib (window.PiaynLib, read by web/core/globals.ts pageLib), as lib.js gives the page
  // (Stage 11.1t, 11.1u) one a file before made (tests/helpers/source.ts loadLib) is put back at the end; meanwhile none,
  // so the fresh web/lib (forgetPageModules) makes its own: on an old one its install is skipped (index.ts
  // `root.PiaynLib || make()`) and the fresh modules' core api stayed empty (no mathAt: web-viewer's Markdown math)
  const libBefore = Object.getOwnPropertyDescriptor(globalThis, "PiaynLib");
  delete (globalThis as any).PiaynLib;
  const lib = (await import("../../web/lib/index.ts")).PiaynLib;
  (globalThis as any).PiaynLib = lib;
  // Testing Library reads document when it loads: after register
  const rtl = await import("@testing-library/react");
  const { setStores } = await import("../../web/core/store.ts");
  const { setApi, setApiBase } = await import("../../web/core/api.ts");
  // (Stage 8.8p; design 8.8 §4) no network: a path no fake answers and no stand-in page takes throws
  setApiBase(async (path) => { throw new Error(`no fake api for ${path} (tests/helpers/web.ts)`); });
  const calls: string[] = [];
  const kept: (() => void)[] = [];
  let appRootMod: typeof import("../../web/core/app-root.tsx") | undefined;
  const fileRoots: { unmount(): void }[] = []; // (Stage 8.9g: W.partsKept)
  afterEach(() => {
    rtl.cleanup();
    if (appRootMod?.appRoot().root) rtl.act(() => { appRootMod!.unmountApp(); }); // (W.shell's root: one per test)
    setApi(null);
    setStores(null);
    for (const k of kept) k();
    calls.length = 0;
    // a file with no known warnings: this test fails on its own (one that came after the last test: afterAll below)
    if (!allowed && actWarnings > actSeen) { const n = actWarnings - actSeen; actSeen = actWarnings; throw new Error(`${file}: ${n} React act(...) warning(s) in this test (tests/helpers/web.ts ACT_WARNINGS_KNOWN)`); }
    actSeen = actWarnings;
  });
  afterAll(async () => {
    // (Stage 8.9e, D438) the app's root (W.shell), the places' parts, the ports, the exposed names, the small roots
    const { unmountApp } = await import("../../web/core/app-root.tsx");
    const { resetSlots } = await import("../../web/core/slots.ts");
    const { resetPorts } = await import("../../web/core/ports.ts");
    const { domUnmountAll } = await import("../../web/core/dom-root.ts");
    const { resetExposed } = await import("../../web/core/test-window.ts");
    await rtl.act(async () => { for (const r of fileRoots.splice(0)) r.unmount(); unmountApp(); domUnmountAll(); resetSlots(); resetPorts(); resetExposed(); });
    // (Stage 8.8p) the file's stand-in page (web/core/page-ref.ts setPage) and the no-network api base go with it
    const { setPage } = await import("../../web/core/page-ref.ts");
    setPage(null);
    setApiBase(null);
    // React's scheduler may still hold a task of a last render outside act (an answer that came late): it runs now,
    // while the page's globals are still there
    await new Promise((r) => setTimeout(r, 30));
    // (Stage 11.1t) the file's own changes to globals go back first (the last made first), while happy-dom is there:
    // a file's afterAll would run after this one and bring back happy-dom's value it had read
    for (const f of atEnd.splice(0).reverse()) f();
    domPrintOff();
    await GlobalRegistrator.unregister();
    forgetPageModules();
    if (libBefore) Object.defineProperty(globalThis, "PiaynLib", libBefore); else delete (globalThis as any).PiaynLib;
    (globalThis as any).PiaynI18n.setLocale(before, { persist: false });
    console.error = consoleError;
    expectGlobalsBack(file, globalsBefore, replaced, consoleError);
    if (actWarnings > allowed) throw new Error(`${file}: ${actWarnings} React act(...) warning(s), at most ${allowed} allowed (tests/helpers/web.ts ACT_WARNINGS_KNOWN)`);
  });
  // (Stage 9.4d) RTL's waitFor gives the page 1 s to show what the test waits for; a lazy chunk on its way (its import:
  // the module read and compiled — more than 1 s on a loaded machine) is not in that second: its end comes first
  // (web/core/chunk.ts chunksIn), then RTL's waitFor (the lazy parts' Suspense redraws in it). A chunk asked for while RTL
  // waited (an answer drew a lazy part): its end, then RTL's waitFor again (at most 10 rounds). So the second covers the
  // page's own work only (the fake api's answers, React's redraw); an app timer is the test's to drive (a fake clock, the
  // app's promise). All of it in RTL's async wrapper (not act: what comes meanwhile draws as in RTL's waitFor). The web
  // tests take waitFor from here (W.waitFor), never from @testing-library itself (tests/lint-web-waitfor.test.ts).
  const chunks = await import("../../web/core/chunk.ts");
  let chunksCame = chunks.chunksIn; // the chunks.chunksIn that settled last (a chunk asked for since: another)
  const chunksHere = async () => {
    while (chunksCame !== chunks.chunksIn) {
      const all = chunks.chunksIn;
      await all;
      chunksCame = all;
    }
  };
  const waitFor: typeof rtl.waitFor = (cb, opts) => rtl.getConfig().asyncWrapper(async () => {
    for (let n = 0; ; n++) {
      await chunksHere();
      try { return await rtl.waitFor(cb, opts); } catch (e) { if (n >= 9 || chunksCame === chunks.chunksIn) throw e; }
    }
  });
  return {
    ...rtl,
    waitFor,
    I18N: (globalThis as any).PiaynI18n,
    /** Paths the fake api was asked for, in order (emptied after each test). */
    calls,
    /**
     * (Stage 11.1t) Puts back a global the file changed (`g.fetch = realFetch`, `console.error = realError`, a
     * defineProperty), at the file's end before happy-dom goes — not in the file's own afterAll, which bun runs after
     * this helper's (it would bring back happy-dom's value for the files after it; tests/helpers/globals-left.ts).
     */
    atEnd(fn: () => void) { atEnd.push(fn); },
    /** Fresh stores for the test (also after each test). */
    stores: () => setStores(null),
    /** (Stage 8.8r) Store state the whole file stands on (the open session's sid, ...): `fn` runs now and after each
     *  test's fresh stores. */
    keep(fn: () => void) { kept.push(fn); fn(); },
    /**
     * (Stage 8.9e, D438) The page's frame in one root, as the boot draws it (web/core/app-root.tsx drawApp, then
     * drawParts): the parts of the features this file imported are in their places. Into `el` (default: a new #root in
     * the body, and #layers after it). Call it after importing the features' index files.
     */
    async shell(el?: Element) {
      appRootMod = await import("../../web/core/app-root.tsx");
      const { drawApp, drawParts, appRoot } = appRootMod;
      let root = el;
      if (!root) {
        document.body.innerHTML = '<div id="root"></div><div id="layers"></div>';
        root = document.getElementById("root")!;
      }
      await rtl.act(async () => { drawApp(root!); drawParts(); });
      return appRoot();
    },
    /** (Stage 8.9e) Place `place`'s host alone (no frame): a HostPart `tag` with `attrs` (id, className, ...), its parts drawn. */
    async place(place: string, attrs: Record<string, unknown> = {}, tag = "div") {
      const { HostPart } = await import("../../web/core/places.tsx");
      const { createElement } = await import("react");
      return rtl.render(createElement(HostPart, { tag, place, ...attrs }));
    },
    /**
     * (Stage 8.9e) Place `place`'s parts drawn into `host`, an element of the test's own page (portals from a root of
     * their own, as the app's root draws them): what a feature's index used to mount there.
     */
    async partsIn(place: string, host: Element) {
      const { HostParts } = await import("../../web/core/places.tsx");
      const { createElement } = await import("react");
      const box = document.createElement("div");
      return rtl.render(createElement(HostParts, { place, host: host as HTMLElement }), { container: box });
    },
    /**
     * (Stage 8.9g) Place `place`'s parts drawn into `host` (default: the body — place "layers", whose sheets portal
     * themselves to the body's end) for the rest of the file, as a feature's index drew its island at import (rtl's
     * cleanup after each test does not end it; afterAll does). Call it after importing the features' index files.
     */
    async partsKept(place: string, host: Element = document.body) {
      const { HostParts } = await import("../../web/core/places.tsx");
      const { createElement } = await import("react");
      const { createRoot } = await import("react-dom/client");
      const root = createRoot(document.createElement("div"));
      fileRoots.push(root);
      await rtl.act(async () => { root.render(createElement(HostParts, { place, host: host as HTMLElement })); });
    },
    /** (Stage 8.9e) What the features exposed (window.PiaynBridge.provided: web/core/test-window.ts expose). */
    async exposed() { return (await import("../../web/core/test-window.ts")).exposed(); },
    /** (Stage 8.7g) A settings tab's registered pane drawn in the page's #st-<tab>, as the settings dialog draws it (a
     *  root of its own until the file ends: web/core/dom-root.ts, Stage 8.9i). */
    async mountPane(tab: string) {
      const { paneHost } = await import("../../web/core/settings.tsx");
      const { domRender } = await import("../../web/core/dom-root.ts");
      const el = document.getElementById(`st-${tab}`);
      if (!el) throw new Error(`no #st-${tab} in the test's page`);
      await rtl.act(async () => { domRender(el, paneHost(tab)); });
    },
    /** The api answers by path; a path not given: Error("HTTP 404"). An answer may be a function (called each time). */
    fakeApi(answers: Record<string, Answer>) {
      setApi(async (path) => {
        calls.push(path);
        const a = answers[path];
        const v = typeof a === "function" ? (a as () => unknown)() : a;
        if (v instanceof Error) throw v;
        if (v === undefined) throw new Error("HTTP 404");
        return v;
      });
    },
  };
}
