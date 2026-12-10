// Stage 4.8f (D242): a session deleted elsewhere (another tab, the test process) asks nothing more once this tab has
// forgotten it. 4.8c's failure under load 75: e2e-3's push step got `404 /api/sessions/<id>/changes` for the session
// pr-comment's cleanup had just deleted from the test process: a GET /api/sessions the page asked before the delete
// (the server listed the session still), answered after the session's `gone` had closed it, was taken as the newest
// list and refreshSessions opened its first row - the deleted session - again: its stream, /changes and the other
// opening requests answered 404 (console errors). Forced here: the answer to a list asked before the delete is held
// until the page has forgotten the session, then let go (fails on the old app.js every time). Second step: a badge
// count of the open session's changes asked again while one was under way (refreshChangeCount's `again`) is not asked
// once the session is deleted (the old code asked it after the delete: a 404).
import { expect } from "bun:test";
import { freshSession, laterSession, shown, type E2EStep } from "../helpers/e2e.ts";

/** Deletes the session from the test process (as another tab would). */
async function deleteElsewhere(base: string, sid: string): Promise<void> {
  const r = await fetch(`${base}/api/sessions/${sid}/delete`, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: "{}" });
  expect(r.status).toBe(200);
}
/** The page has forgotten `sid`: not open, not in its lists. */
const forgotten = (sid: string) => `__piayn.current !== ${JSON.stringify(sid)} && !__piayn.knownSessions().some((s) => s.id === ${JSON.stringify(sid)}) && location.hash !== ${JSON.stringify(`#${sid}`)}`;
/** From now on the page's requests are counted (resource timing: room for all of them; the time they count from). */
const COUNT_FROM_NOW = `(performance.setResourceTimingBufferSize(5000), window.__e2eGoneT0 = performance.now())`;
/** The page's requests for `sid`'s own endpoints started since COUNT_FROM_NOW (a stream opened before ends in the
 * list when it closes: by its start it is left out). */
const askedSince = (sid: string) => `performance.getEntriesByType("resource").filter((e) => e.startTime > window.__e2eGoneT0).map((e) => new URL(e.name).pathname).filter((p) => p.startsWith(${JSON.stringify(`/api/sessions/${sid}/`)}))`;
/** Lets every held answer go and puts fetch back (also after a failure). */
const unhold = `(() => { const h = window.__e2eGoneHold; if (h) { h.on = false; window.fetch = h.f0; for (const go of h.held.splice(0)) go(); } })()`;

export default [
  {
    name: "session-gone (Stage 4.8f): a list asked before the open session was deleted elsewhere does not open it again",
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx); // the newest session: the first row of any list that still has it
      try {
        await page.until(`!!document.querySelector('#sessions .s-row[data-id="${sid}"]')`, "its row");
        // a list asked now (the server lists the session) whose answer lands only after the page has forgotten it
        await page.eval(`(() => { const f0 = window.fetch, h = window.__e2eGoneHold = { on: true, held: [], f0, done: false };
          window.fetch = async (u, o) => { const r = await f0(u, o); if (h.on && String(u) === "/api/sessions") await new Promise((go) => h.held.push(go)); return r; };
          __piayn.refreshSessions().catch(() => {}).finally(() => { h.done = true; }); })()`);
        await page.until(`window.__e2eGoneHold.held.length > 0`, "the list's answer held");
        await deleteElsewhere(ctx.fragSrv.base, sid);
        await page.until(forgotten(sid), "the deleted session forgotten (its `gone`)");
        await page.eval(COUNT_FROM_NOW);
        // the old answer goes first (the refresh the `gone` asked stays held), then the rest
        await page.eval(`window.__e2eGoneHold.held.shift()()`);
        await page.until(`window.__e2eGoneHold.done`, "the old list taken");
        expect(await page.eval<boolean>(forgotten(sid))).toBe(true);
        expect(await page.eval<string>(shown)).not.toBe(sid);
        await page.eval(unhold);
        await page.until(`__piayn.listOrder.taken === __piayn.listOrder.asked`, "every held list taken");
        await Bun.sleep(300); // (what an opening would ask starts at once: none may come)
        expect(await page.eval<string[]>(askedSince(sid))).toEqual([]);
        expect(await page.eval<boolean>(forgotten(sid))).toBe(true);
        expect(page.errors).toEqual([]);
      } finally { await page.eval(unhold).catch(() => {}); }
    },
  },
  {
    name: "session-gone (Stage 4.8f): the changes count asked again during a look is not asked once the session is deleted",
    async run(ctx) {
      const { page } = ctx;
      const sid = await laterSession(ctx);
      const path = `/api/sessions/${sid}/changes`;
      try {
        // the opening's own count first (not held), then a look whose answer is held and a second ask meanwhile
        await page.until(`__piayn.changeLooks.size === 0`, "the opening's count done");
        await page.eval(COUNT_FROM_NOW);
        await page.eval(`(() => { const f0 = window.fetch, h = window.__e2eGoneHold = { on: true, held: [], f0 };
          window.fetch = async (u, o) => { const r = await f0(u, o); if (h.on && String(u) === ${JSON.stringify(path)}) await new Promise((go) => h.held.push(go)); return r; };
          __piayn.refreshChangeCount(${JSON.stringify(sid)}); __piayn.refreshChangeCount(${JSON.stringify(sid)}); })()`);
        await page.until(`window.__e2eGoneHold.held.length === 1 && __piayn.changeLooks.get(${JSON.stringify(sid)}).again`, "a look held, asked again meanwhile");
        await deleteElsewhere(ctx.fragSrv.base, sid);
        await page.until(forgotten(sid), "the deleted session forgotten (its `gone`)");
        await page.eval(unhold);
        await page.until(`__piayn.changeLooks.size === 0`, "the held look done");
        await Bun.sleep(300);
        expect(await page.eval<string[]>(askedSince(sid))).toEqual([path]); // (the held look only)
        expect(page.errors).toEqual([]);
      } finally { await page.eval(unhold).catch(() => {}); }
    },
  },
] satisfies E2EStep[];
