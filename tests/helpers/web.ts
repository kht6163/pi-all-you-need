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
import { ROOT } from "./env.ts";

type Answer = unknown | Error | (() => unknown);

export async function webEnv() {
  // The locale the process had before (a serial `bun test` shares the i18n runtime between files): when this file is
  // the first to load the runtime, it starts under happy-dom, whose navigator says en-US, so the locale would stay "en"
  // for every later file (Stage 8.1k: tests/unit-ui-lib.test.ts's Korean texts became English). afterAll puts it back.
  const before: string = (globalThis as any).PiaynI18n?.locale?.() ?? "ko";
  if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register({ url: "http://localhost/" });
  // the dictionaries, then the runtime (once per process: require's cache; a file before may have loaded them)
  for (const f of I18N_LOCALES) require(join(ROOT, "public", "i18n", `${f}.js`));
  require(join(ROOT, "public", "i18n.js"));
  // (Stage 8.2a, D417) the page's lib (window.PiaynLib, read by web/core/globals.ts pageLib), as lib.js gives the page
  const lib = (await import("../../web/lib/index.ts")).PiaynLib;
  (globalThis as any).PiaynLib = lib;
  // Testing Library reads document when it loads: after register
  const rtl = await import("@testing-library/react");
  const { setStores } = await import("../../web/core/store.ts");
  const { setApi } = await import("../../web/core/api.ts");
  const calls: string[] = [];
  afterEach(() => {
    rtl.cleanup();
    setApi(null);
    setStores(null);
    calls.length = 0;
  });
  afterAll(async () => {
    // (Stage 8.2j) the islands a feature mounted itself (a sheet's frame in the body) end before the page goes
    const { resetBridge } = await import("../../web/core/bridge.ts");
    await rtl.act(async () => { resetBridge(); });
    // React's scheduler may still hold a task of a last render outside act (an answer that came late): it runs now,
    // while the page's globals are still there
    await new Promise((r) => setTimeout(r, 30));
    await GlobalRegistrator.unregister();
    delete (globalThis as any).PiaynLib;
    (globalThis as any).PiaynI18n.setLocale(before, { persist: false });
  });
  return {
    ...rtl,
    I18N: (globalThis as any).PiaynI18n,
    /** Paths the fake api was asked for, in order (emptied after each test). */
    calls,
    /** Fresh stores for the test (also after each test). */
    stores: () => setStores(null),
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
