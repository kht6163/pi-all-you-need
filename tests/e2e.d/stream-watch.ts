// Stage 6.0f (D331; after pi-pocket (MIT) 0.30.0 fdd0bd2a / a305b52e / 0860fde3 / 686bcef5): a session's stream that
// goes quiet is made again. The step stops the fragment server with SIGSTOP: its streams stay open and say nothing, as a
// half-open connection after a network change or a short sleep does (the browser's EventSource never errs). The page
// is told pings come every 500 ms (one ping event it dispatches on its own stream: the server's are 15 s apart, 2.5
// periods would be 37.5 s), so within 1.25 s of silence it closes the quiet stream and opens the session's stream again
// (that request waits while the server is stopped). The server goes on (SIGCONT): the new stream brings the state, its
// own first ping sets the server's period back, and a message another client sends is drawn. Before 6.0f no stream was
// opened while the server was stopped. The page's EventSource is wrapped to see what it opens (restored after).
// Stage 13.2g: an answer that is not a stream ends an EventSource for good in Chrome; the page makes the stream again.
import { expect } from "bun:test";
import { freshSession, setValue, submit, type E2EStep } from "../helpers/e2e.ts";

const answered = (word: string) => `!__piayn.busy && [...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes(${JSON.stringify(word)}))`;

export default [
  {
    name: "stream-watch (Stage 6.0f): the session's stream quiet 2.5 ping periods (its server stopped) is closed and opened again; the server back, the new one draws what comes",
    timeout: 30_000,
    async run(ctx) {
      const { page, fragSrv } = ctx;
      const sid = await freshSession(ctx);
      await submit(page, "before the quiet");
      await page.until(answered("before the quiet"), "the first answer", 15000);
      await page.until(`!__piayn.sending && !!__piayn.events && __piayn.events.readyState === 1`, "the session's stream open");
      await page.eval(`(() => { window.__e2eSwUrls = []; const ES = window.EventSource; window.__e2eSwES = ES;
        window.EventSource = class extends ES { constructor(url, o) { super(url, o); window.__e2eSwUrls.push(String(url)); } };
        window.__e2eSwOld = events; })()`);
      let stopped = false;
      try {
        // stopped first (no real ping can come after), then the period the page watches by: 500 ms (as a server pinging
        // that often would say)
        process.kill(fragSrv.pid, "SIGSTOP");
        stopped = true;
        await page.eval(`__piayn.events.dispatchEvent(new MessageEvent("ping", { data: JSON.stringify({ every: 500 }) }))`);
        await page.until(`window.__e2eSwUrls.some((u) => u.startsWith("/api/sessions/${sid}/events")) && window.__e2eSwOld.readyState === 2 && __piayn.events !== window.__e2eSwOld`,
          "a new stream of the session while the server is stopped (the quiet one closed)", 6000);
        process.kill(fragSrv.pid, "SIGCONT");
        stopped = false;
        await page.until(`!!__piayn.events && __piayn.events.readyState === 1 && __piayn.events !== window.__e2eSwOld`, "the new stream open", 10000);
        const url = await page.eval<string>(`window.__e2eSwUrls.filter((u) => u.startsWith("/api/sessions/${sid}/events")).at(-1)`);
        expect(url).toMatch(new RegExp(`^/api/sessions/${sid}/events(\\?|$)`));
        // another client's message, drawn through the new stream
        const r = await fetch(`${fragSrv.base}/api/sessions/${sid}/messages`, { method: "POST", headers: { origin: fragSrv.base, "content-type": "application/json" }, body: JSON.stringify({ text: "after the quiet" }) });
        expect(r.status).toBe(202);
        await page.until(answered("after the quiet"), "the answer drawn", 15000);
      } finally {
        if (stopped) process.kill(fragSrv.pid, "SIGCONT");
        await page.eval(`(() => { if (window.__e2eSwES) window.EventSource = window.__e2eSwES; })()`);
      }
    },
  },
  {
    name: "stream-watch (Stage 13.2g): a session's stream answered with an HTTP error (Chrome gives it up) is opened again by the page and draws; a proxy's own 404 to the page's question does not end it",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const a = await freshSession(ctx);
      await submit(page, "before the error");
      await page.until(answered("before the error"), "the first answer", 15000);
      await freshSession(ctx);
      // back to the first session: its first stream goes to a path that answers 404
      await page.eval(`(() => { window.__e2eSwMade = []; const ES = window.EventSource; window.__e2eSwES = ES;
        window.EventSource = class extends ES { constructor(url, o) { const miss = /^\\/api\\/sessions\\/\\d+\\/events/.test(url) && !window.__e2eSwMade.length; super(miss ? "/api/e2e-no-stream" : url, o); if (miss || window.__e2eSwMade.length) window.__e2eSwMade.push(this); } };
        // (13.2s) the page's question whether the session is there: a proxy's 404 page
        const f = window.fetch; window.__e2eSwFetch = f; window.__e2eSwAsked = 0;
        window.fetch = (u, o) => String(u) === "/api/sessions/${a}/state" ? (window.__e2eSwAsked++, Promise.resolve(new Response("<html>no such session</html>", { status: 404 }))) : f(u, o); })()`);
      try {
        await page.eval(`location.hash = "#${a}"`);
        await page.until(`__piayn.current === "${a}" && window.__e2eSwMade.length > 1 && window.__e2eSwMade[0].readyState === 2 && __piayn.events !== window.__e2eSwMade[0] && !!__piayn.events && __piayn.events.readyState === 1`, "the session's stream opened again", 15000);
        expect(await page.eval<unknown[]>(`[window.__e2eSwAsked >= 1, __piayn.current]`)).toEqual([true, a]);
        await submit(page, "after the error");
        await page.until(answered("after the error"), "the answer drawn", 15000);
        // the refused stream: the browser's network log entry, not the app's error
        const mine = page.errors.splice(0);
        expect(mine.filter((e) => !/^log \(network\): Failed to load resource: the server responded with a status of 404 \(Not Found\) \S+\/api\/e2e-no-stream$/.test(e))).toEqual([]);
      } finally {
        await page.eval(`(() => { window.EventSource = window.__e2eSwES; window.fetch = window.__e2eSwFetch; })()`);
      }
    },
  },
  {
    name: "stream-watch (Stage 13.2s): a session deleted elsewhere while its tab was hidden: shown, the tab says so and asks no more; the words in its box are kept; restored, it opens again",
    timeout: 45_000,
    async run(ctx) {
      const { page, fragSrv } = ctx;
      const post = (path: string) => fetch(`${fragSrv.base}${path}`, { method: "POST", headers: { origin: fragSrv.base, "content-type": "application/json" }, body: "{}" }).then((r) => r.status);
      const hide = (on: boolean) => page.eval(`(() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => ${on} }); document.dispatchEvent(new Event("visibilitychange")); })()`);
      const sid = await freshSession(ctx);
      await submit(page, "before the delete");
      await page.until(answered("before the delete"), "the answer", 15000);
      await page.eval(setValue("#text", "words not sent"));
      await page.eval(`(() => { window.__e2eSwUrls = []; const ES = window.EventSource; window.__e2eSwES = ES;
        window.EventSource = class extends ES { constructor(url, o) { super(url, o); window.__e2eSwUrls.push(String(url)); } };
        window.__e2eSwSaid = []; const n = document.getElementById("notice");
        window.__e2eSwMo = new MutationObserver(() => window.__e2eSwSaid.push(n.textContent)); window.__e2eSwMo.observe(n, { childList: true, characterData: true, subtree: true }); })()`);
      const streams = `window.__e2eSwUrls.filter((u) => u.startsWith("/api/sessions/${sid}/events")).length`;
      try {
        await hide(true);
        await page.eval(`__piayn.streamPark()`);
        expect(await post(`/api/sessions/${sid}/delete`)).toBe(200);
        expect(await page.eval<string>(`__piayn.current`)).toBe(sid);
        await hide(false);
        await page.until(`__piayn.current !== "${sid}" && window.__e2eSwSaid.some((s) => s.includes(PiaynI18n.t("session.deleted")))`, "the tab says the session was deleted", 10000);
        expect(await page.eval<number>(streams)).toBe(1);
        await page.until(`document.getElementById("text").value.includes("words not sent") || (localStorage.getItem("piayn.draft.new") || "").includes("words not sent")`, "the words kept", 5000);
        expect(await post(`/api/trash/${sid}/restore`)).toBe(200);
        await page.eval(`location.hash = "#${sid}"`);
        await page.until(`__piayn.current === "${sid}" && !!__piayn.events && __piayn.events.readyState === 1 && ${answered("before the delete")}`, "restored, opened again", 15000);
        // the refused stream and the question's 404: the browser's network log entries, not the app's errors
        const mine = page.errors.splice(0);
        expect(mine.filter((e) => !new RegExp(`^log \\(network\\): Failed to load resource: the server responded with a status of 404 \\(Not Found\\) \\S+/api/sessions/${sid}/(events|state)\\S*$`).test(e))).toEqual([]);
      } finally {
        await page.eval(`(() => { window.EventSource = window.__e2eSwES; window.__e2eSwMo.disconnect(); delete document.hidden; document.dispatchEvent(new Event("visibilitychange")); localStorage.removeItem("piayn.draft.new"); })()`);
        await page.eval(setValue("#text", ""));
      }
    },
  },
] satisfies E2EStep[];
