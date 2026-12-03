// Stage 3.9u (D179): waiting out a provider limit. The stub answers "STUB_LIMIT:<json>" with a 429 and a retry-after
// until json.until (src/models.ts): the session shows the waiting line under its working row (what it waits for, when
// it tries again, Retry now: once every 30 s), its list row is "limited", the long wait (10 min or more) is told once in
// a notice; Stop ends the wait (Stage 4.7l: the line's own Stop beside Retry now); at a phone's width the line wraps inside the screen. Settings > Providers has the
// "Wait for a limit" card, with "Limits seen lately" under it (Stage 3.9u2). A stopped wait leaves its gate closed on the stub model: the last step turns waiting off and
// on again (setHours(0) drops every gate), so the next modules reach the stub at once; the setting ends at 6 h.
import { expect } from "bun:test";
import { freshSession, postFromPage, submit, tr, viewport, type E2EStep } from "../helpers/e2e.ts";

const LINE = `document.querySelector("#col .live-limit")`;
const ROW = (sid: string) => `document.querySelector('#sessions .s-row[data-id="${sid}"]')`;

export default [
  {
    name: "limits (Stage 3.9u): the waiting line, Retry now, the limited row and the notice; the line's Stop ends the wait",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      try {
        // (Stage 4.8d, D240: 4.7v's failure under load) a list answer the server made before the wait began, taken after
        // the `sessions` event that said limited, must not take the mark away (nothing is pushed again while a run
        // waits): the answer to a GET /api/sessions asked now is held until the page has had that event, then let go
        // (forced: fails on the old app.js every time)
        await page.eval(`(() => { const f0 = window.fetch, h = window.__e2eListHold = { on: true, held: [], f0, saw: false };
          window.fetch = async (u, o) => { const r = await f0(u, o); if (h.on && String(u) === "/api/sessions") await new Promise((go) => h.held.push(go)); return r; };
          __piayn.events.addEventListener("sessions", (e) => { try { if ((JSON.parse(e.data).limited || []).includes(${JSON.stringify(sid)})) h.saw = true; } catch {} });
          h.done = false; __piayn.refreshSessions().catch(() => {}).finally(() => { h.done = true; }); })()`);
        await page.until(`window.__e2eListHold.held.length > 0`, "the list's answer held");
        await submit(page, `STUB_LIMIT:${JSON.stringify({ until: Date.now() + 15 * 60_000 })}`);
        await page.until(`${LINE} && ${LINE}.querySelector(".live-limit-what").textContent`, "the waiting line shows", 15_000);
        expect(await page.eval<string>(`${LINE}.querySelector(".live-limit-what").textContent`)).toBe(await tr(page, "limits.waitRate", { name: "piayn-stub" }));
        expect(await page.eval<boolean>(`${LINE}.parentNode.dataset.key === "working"`)).toBe(true);
        expect(await page.eval<string>(`${LINE}.querySelector(".live-limit-next").textContent`)).toContain(await page.eval<string>(`PiaynI18n.t("limits.next", { time: "@", left: "@" }).split("@")[0]`));
        // (Stage 4.8b: 4.7v's cascade began with this wait timing out under load; on a timeout it says what the row knew)
        const rowKnew = (e: any) => page.eval<string>(`JSON.stringify((() => { const r = __piayn.knownSessions().find((x) => x.id === "${sid}"); return { state: ${ROW(sid)} && ${ROW(sid)}.dataset.state, busy: r && r.busy, limited: r && r.limited, line: !!${LINE}, isBusy: __piayn.busy }; })())`)
          .catch((x) => `unknown: ${x}`).then((knew) => { throw new Error(`${e.message}; the row knew ${knew}`); });
        await page.until(`window.__e2eListHold.saw && ${ROW(sid)} && ${ROW(sid)}.dataset.state === "limited"`, "the `sessions` event said limited, the row is").catch(rowKnew);
        // only that answer goes: lists asked later stay held (the newest list is taken; one made after the wait began
        // would mend the row on the old code too), until it was drawn
        await page.eval(`window.__e2eListHold.held.shift()()`);
        await page.until(`window.__e2eListHold.done`, "the held list taken");
        await page.until(`${ROW(sid)} && ${ROW(sid)}.dataset.state === "limited"`, "the list row is still limited after the older list", 1000).catch(rowKnew);
        // then the rest: the list the run's start asked for (made at the server while the run was busy, before the wait:
        // busy, not limited - 4.7v's own case, its answer slower than the event under load) is taken last
        await page.eval(`(() => { const h = window.__e2eListHold; h.on = false; window.fetch = h.f0; for (const go of h.held.splice(0)) go(); })()`);
        await page.until(`__piayn.listOrder.taken === __piayn.listOrder.asked`, "every held list taken");
        await page.until(`${ROW(sid)} && ${ROW(sid)}.dataset.state === "limited"`, "the list row is limited after the lists", 1000).catch(rowKnew);
        expect(await page.eval<string>(`${ROW(sid)}.querySelector(".s-state").getAttribute("aria-label")`)).toBe(await tr(page, "limits.row"));
        // a late joiner (a tab opened now): the list's own feed's first event and the list say limited
        expect(await page.eval<boolean>(`new Promise((ok) => { const s = new EventSource("/api/sessions/events"); s.addEventListener("sessions", (e) => { s.close(); ok((JSON.parse(e.data).limited || []).includes(${JSON.stringify(sid)})); }, { once: true }); setTimeout(() => { s.close(); ok(false); }, 5000); })`)).toBe(true);
        expect(await page.eval<boolean>(`fetch("/api/sessions").then((r) => r.json()).then((j) => j.sessions.some((s) => s.id === ${JSON.stringify(sid)} && s.busy && s.limited))`)).toBe(true);
        await page.until(`!document.getElementById("notice").hidden && document.getElementById("notice").textContent.includes("piayn-stub")`, "the long wait is told", 10_000);
        // Retry now: pressed, it goes (the stub refuses again) and cannot be pressed again for 30 s
        expect(await page.eval<boolean>(`${LINE}.querySelector(".live-retry").disabled`)).toBe(false);
        await page.eval(`${LINE}.querySelector(".live-retry").click()`);
        await page.until(`${LINE} && ${LINE}.querySelector(".live-retry").disabled && /\\d/.test(${LINE}.querySelector(".live-retry").title)`, "Retry now waits 30 s");
        // a phone's width: the line wraps inside the screen
        await viewport(page, { width: 360, height: 740, deviceScaleFactor: 1, mobile: true });
        try {
          await page.until(`innerWidth === 360`, "phone width");
          expect(await page.eval<boolean>(`${LINE}.querySelector(".live-retry").getBoundingClientRect().right <= innerWidth && ${LINE}.querySelector(".live-stop").getBoundingClientRect().right <= innerWidth && ${LINE}.getBoundingClientRect().right <= innerWidth`)).toBe(true);
        } finally { await viewport(page, null); }
        // (Stage 4.7l) Stop beside Retry now: the composer's Stop, the run and the wait end
        expect(await page.eval<string>(`${LINE}.querySelector(".live-stop").textContent`)).toBe(await tr(page, "limits.stop"));
        await page.eval(`${LINE}.querySelector(".live-stop").click()`);
        await page.until(`!__piayn.busy && !${LINE}`, "Stop ended the wait", 15_000);
        await page.until(`${ROW(sid)}.dataset.state !== "limited"`, "the row is no longer limited");
        expect(page.errors).toEqual([]);
      } finally {
        // (Stage 4.8d) a failure before Stop leaves no run waiting for the stub's 15-minute limit (4.8b's recovery is the
        // net); from the test, not the page: a step past its deadline has its page calls refused
        await page.eval(`(() => { const h = window.__e2eListHold; if (h) { h.on = false; window.fetch = h.f0; for (const go of h.held.splice(0)) go(); } })()`).catch(() => {});
        const srv = ctx.fragSrv;
        await fetch(`${srv.base}/api/sessions/${sid}/abort`, { method: "POST", headers: { origin: srv.base, "content-type": "application/json" }, body: "{}", signal: AbortSignal.timeout(3000) }).catch(() => {});
      }
    },
  },
  {
    name: "limits (Stage 3.9u): Settings > Providers' Wait for a limit card saves a choice",
    async run(ctx) {
      const { page } = ctx;
      await page.eval(`__piayn.openSettings("providers")`);
      const SEG = `document.querySelector("#lim-card .ui-seg")`;
      await page.until(`${SEG} && ${SEG}.querySelectorAll(".seg-btn").length === 5 && !${SEG}.querySelector(".seg-btn").disabled`, "the card with five choices");
      expect(await page.eval<string>(`document.getElementById("lim-h").textContent`)).toBe(await tr(page, "limits.title"));
      expect(await page.eval<string>(`${SEG}.querySelector('[aria-checked="true"]').dataset.value`)).toBe("6");
      // (Stage 3.9u2) "Limits seen lately": the 429s the first step met, newest first, with what the gate decided
      await page.until(`document.querySelector("#lim-card .lim-seen-row:not(.lim-seen-none)")`, "the limits seen lately");
      expect(await page.eval<string>(`document.getElementById("lim-seen-h").textContent`)).toBe(await tr(page, "limits.seenTitle"));
      const row = await page.eval<string>(`document.querySelector("#lim-card .lim-seen-row").textContent`);
      expect(row).toContain("piayn-stub/stub · HTTP 429 · ");
      expect(row).toContain(await page.eval<string>(`PiaynI18n.t("limits.seenWait", { time: "@" }).split("@")[0]`));
      expect(await page.eval<boolean>(`[...document.querySelectorAll("#lim-card .lim-seen-row")].every((r) => r.getBoundingClientRect().right <= document.getElementById("lim-card").getBoundingClientRect().right + 1)`)).toBe(true);
      await page.eval(`${SEG}.querySelector('[data-value="1"]').click()`);
      await page.until(`fetch("/api/limits").then((r) => r.json()).then((j) => j.hours === 1)`, "saved: 1 h");
      await page.until(`document.querySelector("#lim-card .lim-msg").textContent === PiaynI18n.t("limits.saved")`, "saved said");
      // off and on again: every gate goes (the stopped wait's), the setting back at 6 h
      expect(await postFromPage(page, "/api/limits", { hours: 0 })).toBe(200);
      expect(await postFromPage(page, "/api/limits", { hours: 6 })).toBe(200);
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
