// Stage 5.7f2 (D304; review R8 P11): the open session's stream rests while the tab is hidden (the SSE hub, web/core/sse.ts;
// public/app.d/stream-park.js until Stage 8.5c).
// The step makes the page hidden (document.hidden defined on the document, a visibilitychange sent) and ends the minute
// itself (streamPark()): the session's stream is closed and the list's feed open. A message sent meanwhile by another
// client (a POST from the test process) is answered with nothing drawn here. Shown again, the same session's stream opens
// by itself, asking ?have= (the device cache's cursor): the first state is only what is new (dcResumed), the log's nodes
// are the ones it had, no sessionOpen came, and the log ends with the server's state.
import { expect } from "bun:test";
import { freshSession, submit, type E2EStep } from "../helpers/e2e.ts";

const HIDE = (hidden: boolean) => `(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => ${hidden} });
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => ${hidden ? '"hidden"' : '"visible"'} });
  document.dispatchEvent(new Event("visibilitychange")); })()`;
const UNHIDE = `(() => { delete document.hidden; delete document.visibilityState; document.dispatchEvent(new Event("visibilitychange")); })()`;
const answered = (word: string) => `!__piayn.busy && [...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes(${JSON.stringify(word)}))`;

export default [
  {
    name: "stream park (Stage 5.7f2): hidden a minute, the session's stream rests and the list's feed is open; shown, it opens again with ?have=, only what is new, the same nodes, no sessionOpen",
    timeout: 45_000,
    async run(ctx) {
      const { page, fragSrv } = ctx;
      const sid = await freshSession(ctx);
      await submit(page, "first words");
      await page.until(answered("first words"), "the first answer", 15000);
      await page.until(`!__piayn.sending && !!__piayn.lastState && __piayn.lastState.items.length >= 2`, "the state with the answer");
      await page.eval(`(() => { window.__e2eOpens = 0; __piayn.App.on("sessionOpen", () => { window.__e2eOpens++; }, 999);
        window.__e2eUrls = []; const ES = window.EventSource; window.__e2eES = ES;
        window.EventSource = function (url, o) { window.__e2eUrls.push(String(url)); return new ES(url, o); }; window.EventSource.CLOSED = ES.CLOSED;
        document.querySelector("#col > [data-key]").__e2eMark = 1; window.__e2eResumed = __piayn.dcResumed; })()`);
      try {
        await page.eval(HIDE(true));
        await page.eval(`__piayn.streamPark()`);
        expect(await page.eval<any>(`({ events: __piayn.events === null, list: !!__piayn.listEvents && __piayn.listEvents.readyState !== EventSource.CLOSED, parked: __piayn.streamParked === __piayn.current })`)).toEqual({ events: true, list: true, parked: true });
        // another client's message, answered while the page has no stream of the session: nothing drawn here
        const drawn = await page.eval<number>(`document.querySelectorAll("#col > [data-key]").length`);
        const r = await fetch(`${fragSrv.base}/api/sessions/${sid}/messages`, { method: "POST", headers: { origin: fragSrv.base, "content-type": "application/json" }, body: JSON.stringify({ text: "while hidden" }) });
        expect(r.status).toBe(202);
        const end = Date.now() + 15000;
        for (;;) {
          const st = (await (await fetch(`${fragSrv.base}/api/sessions/${sid}/state`)).json()) as any;
          if (!st.busy && JSON.stringify(st.items).includes("stub reply: while hidden")) break;
          if (Date.now() > end) throw new Error("timed out waiting for the answer on the server");
          await Bun.sleep(50);
        }
        expect(await page.eval<number>(`document.querySelectorAll("#col > [data-key]").length`)).toBe(drawn);
        expect(await page.eval<boolean>(`__piayn.events === null`)).toBe(true);
        // shown: the stream again, by itself, with the cursor; what is new comes as a delta; the old nodes stay
        await page.eval(HIDE(false));
        await page.until(answered("while hidden"), "the answer drawn once shown", 10000);
        const got = await page.eval<any>(`({ url: window.__e2eUrls.at(-1), urls: window.__e2eUrls.filter((u) => u.startsWith("/api/sessions/${sid}/events")).length, feed: window.__e2eUrls.includes("/api/sessions/events"), resumed: __piayn.dcResumed - window.__e2eResumed, opens: window.__e2eOpens,
          mark: document.querySelector("#col > [data-key]").__e2eMark, list: !__piayn.listEvents, open: !!__piayn.events && __piayn.events.readyState !== EventSource.CLOSED })`);
        expect(got.url).toMatch(new RegExp(`^/api/sessions/${sid}/events\\?.*\\bhave=`));
        expect(got).toMatchObject({ urls: 1, feed: true, opens: 0, mark: 1, list: true, open: true });
        expect(got.resumed).toBeGreaterThan(0);
        // the log ends with the server's state
        const server = (await (await fetch(`${fragSrv.base}/api/sessions/${sid}/state`)).json()) as any;
        await page.until(`JSON.stringify(__piayn.lastState.items.map((i) => [i.type, i.text || ""])) === ${JSON.stringify(JSON.stringify(server.items.map((i: any) => [i.type, i.text || ""])))}`, "the server's items", 5000);
      } finally {
        await page.eval(`(() => { if (window.__e2eES) window.EventSource = window.__e2eES; })()`);
        await page.eval(UNHIDE);
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
