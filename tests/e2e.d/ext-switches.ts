// Stage 5.3k (review fe-perf §2, fe-dup §2): a stream's open reads the extension switches with one GET /api/extensions
// (public/app.d/extensions.js extSwitches), shared by every feature that reads its switch then (push, spend,
// session-tags, design, host-mode) and by Settings > Extensions when it shows; before, each sent its own (five on every
// session switch). The step forgets the five switches by hand, dispatches the stream's own `open` (as tests/e2e.test.ts
// does) and counts the page's GETs (sent while the handlers run, before any answer): one, and each switch is back as
// the server has it. With the tab shown the same: one GET, and design and host-mode know their switch too (before they
// read nothing while the tab showed).
// (Stage 5.4g) Each count starts when the session's stream is open (and the list's, while there is one) and no GET of
// the switches is under way (QUIET, checked in the same task as the dispatch): the real opens' GETs (the session
// stream's open can come after freshSession returns) are shared while they run, so a count made meanwhile saw 0 (2 of 24
// runs, three at once).
import { expect } from "bun:test";
import type { Page } from "../helpers/browser.ts";
import { freshSession, type E2EStep } from "../helpers/e2e.ts";

const FORGET = `pushOn = null; spendOn = null; tagsOn = null; dsnOn = null; hmOn = null;`;
const KNOWN = `[pushOn, spendOn, tagsOn, dsnOn, hmOn]`;
const COUNT = `(() => { const f = window.fetch; window.__e2eExtGets = 0; window.__e2eExtFetch = f;
  window.fetch = (u, i) => { if (String(u).endsWith("/api/extensions") && !(i && i.method && i.method !== "GET")) window.__e2eExtGets++; return f(u, i); }; })()`;
const UNCOUNT = `(() => { if (window.__e2eExtFetch) window.fetch = window.__e2eExtFetch; window.__e2eExtFetch = null; })()`;
const QUIET = `(events && events.readyState === 1 && (!listEvents || listEvents.readyState === 1) && !extSwitchesLoad)`;

/**
 * The session stream's `open` dispatched at a quiet moment (QUIET, in the same task: nothing can start a GET between the
 * check and the dispatch), `forget` the five switches first; the GETs the handlers sent.
 */
async function openCount(page: Page, forget: boolean): Promise<number> {
  for (const end = Date.now() + 10_000; ; await Bun.sleep(20)) {
    const n = await page.eval<number | null>(`(() => { if (!${QUIET}) return null; window.__e2eExtGets = 0; ${forget ? FORGET : ""} events.dispatchEvent(new Event("open")); return window.__e2eExtGets; })()`);
    if (n !== null) return n;
    if (Date.now() > end) throw new Error(`ext-switches: no quiet moment in 10 s (${JSON.stringify(await page.eval(`[events && events.readyState, listEvents && listEvents.readyState, !!extSwitchesLoad]`))})`);
  }
}

export default [
  {
    name: "ext switches (Stage 5.3k): one GET /api/extensions at a stream's open, for every feature and Settings > Extensions",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const server = await (await fetch(`${ctx.fragSrv.base}/api/extensions`)).json() as { extensions: { id: string; on: boolean }[] };
      const want = ["push", "spend", "session-tags", "design", "host-projects"].map((id) => server.extensions.find((e) => e.id === id)?.on);
      expect(want.every((x) => typeof x === "boolean")).toBe(true);
      await page.until(`${KNOWN}.every((x) => typeof x === "boolean")`, "the switches known after the load");
      try {
        await page.eval(COUNT);
        // the session's stream (re)opens: the five handlers ask at once, one request goes
        expect(await openCount(page, true)).toBe(1);
        await page.until(`${KNOWN}.every((x) => typeof x === "boolean")`, "the switches back");
        expect(await page.eval(KNOWN)).toEqual(want);
        // Settings > Extensions shows: its load joins the same request
        await page.eval(`openSettings("extensions")`);
        await page.until(`!document.getElementById("st-extensions").hidden && !!document.querySelector('#se-list [data-ext="spend"]')`, "the Extensions tab");
        expect(await openCount(page, true)).toBe(1);
        await page.until(`${KNOWN}.every((x) => typeof x === "boolean")`, "the switches back with the tab shown");
        expect(await page.eval(KNOWN)).toEqual(want);
        // the next open sends its own (a request is shared only while it is under way)
        expect(await openCount(page, false)).toBe(1);
        await page.until(`!extSwitchesLoad`, "that load done");
      } finally {
        await page.eval(UNCOUNT);
      }
      await page.eval(`document.getElementById("st-close").click()`);
      await page.until(`document.getElementById("settings").hidden`, "settings closed");
    },
  },
] satisfies E2EStep[];
