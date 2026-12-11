// Stage 8.8m (D429): the boot is the module bundle's (web/core/boot.ts), which runs once the bundle is parsed; /api/me
// starts before that through the page's <link rel="preload" as="fetch" href="/api/me" crossorigin> (public/index.html),
// and boot's fetch (cors, same-origin credentials: the preload's mode) takes that response. The step counts the
// requests for /api/me the reloaded document sends to the server (DevTools Network requestWillBeSent, by the new
// document's loader; the old page's own, an ended stream's sign-in check, is not counted): one, the preload's. A fetch
// that did not match it would be a second one (and Chrome would warn that the preload went unused).
// Stage 9.1a (D441): an #id the person goes to while the page boots is where the boot ends. A reload's boot draws the
// lists (the open session's row active), waits for GET /api/projects, then opens the #id the page loaded on (showApp's
// openSession, whose syncHash writes #<it>). A hash change in that window was undone by that open: the hashchange's own
// resolution (waiting for its lists) found the address moved ("stale") and did nothing, so the first session stayed
// (9.0a found it: tests/e2e.d/pip.ts waits for the boot's open before its hash change). Forced here: GET /api/projects
// held (sessionStorage e2e.bootHold) while the hash changes. Another session's #id: that session opens and the address
// stays; an #id that does not exist: the boot's session stays open, its address back; PiP's id (the page not knowing it
// yet, GET /api/pip held too): no page, the address back to the boot's session, the panel once PiP's state is known.
// Stage 9.2a (D441's addition): the person's last move wins. An #id changed, then another session's row clicked in that
// window (the click writes its #id with no hashchange): the boot's keepAsked put the changed #id back and its
// resolution opened it; now the click is newer than that resolution and the clicked session stays.
import { expect } from "bun:test";
import { freshSession, laterSession, leave, shown, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";
import { poll } from "../helpers/poll.ts";

/**
 * Holds GET /api/projects of a document started while sessionStorage e2e.bootHold is "1" (window.__e2eBootHeld once
 * one is held, window.__e2eBootPassed once its answer came) until window.__e2eBootGo; with e2e.bootPip "1" GET /api/pip
 * too, until window.__e2eBootPipGo. (Stage 10.6az) window.__e2eNet: the page's fetches not answered yet (n) and when
 * the last fetch or hashchange came or ended (at, performance.now()): `quiet`.
 */
const hold = `(() => {
  if (sessionStorage.getItem("e2e.bootHold") !== "1") return;
  const was = window.fetch, net = window.__e2eNet = { n: 0, at: performance.now() };
  const wait = (go) => new Promise((res) => { const t = setInterval(() => { if (window[go]) { clearInterval(t); res(); } }, 10); });
  const counted = (p) => { net.n++; net.at = performance.now(); const end = () => { net.n--; net.at = performance.now(); }; p.then(end, end); return p; };
  addEventListener("hashchange", () => { net.at = performance.now(); });
  window.fetch = function (u, o) {
    const s = String((u && u.url) || u).split("?")[0], self = this, args = arguments;
    if (/\\/api\\/projects$/.test(s) && sessionStorage.getItem("e2e.bootHold") === "1") { window.__e2eBootHeld = true; return counted(wait("__e2eBootGo").then(() => was.apply(self, args)).then((r) => { window.__e2eBootPassed = true; return r; })); }
    if (/\\/api\\/pip$/.test(s) && sessionStorage.getItem("e2e.bootPip") === "1") return counted(wait("__e2eBootPipGo").then(() => was.apply(self, args)));
    return counted(was.apply(self, args));
  };
})()`;
/**
 * (Stage 10.6az) Nothing more on its way that could turn the page back: no fetch of the page's unanswered, none and no
 * hashchange for 100 ms (a resolution that reopens another session starts its fetch at once, as the hashchange that
 * starts it: 9.1a's and 9.2a's "before"). It replaced sleeps of 300-500 ms after the page had shown what it should.
 */
const quiet = `window.__e2eNet.n === 0 && performance.now() - window.__e2eNet.at > 100`;

/**
 * A reload on #`boot` with the projects held: the boot stopped with the lists drawn (the row active, nothing opened),
 * then the hash goes to #`to` (its hashchange heard), then `after` (the boot still waiting), then the projects go.
 */
async function bootThenHash(ctx: E2ECtx, boot: string, to: string, pip = false, after?: () => Promise<void>): Promise<void> {
  const { page } = ctx;
  await page.eval(`sessionStorage.setItem("e2e.bootHold", "1"), ${pip ? `sessionStorage.setItem("e2e.bootPip", "1"), localStorage.removeItem("piayn.pip.id"), ` : ""}history.replaceState(history.state, "", "#${boot}"), window.__e2eBootStale = true`);
  await leave(page);
  await page.until(`!window.__e2eBootStale && document.readyState === "complete" && window.__e2eBootHeld && ${shown} === "${boot}" && location.hash === "#${boot}"`, "the boot stopped at the projects, the row active");
  expect(await page.eval(`__piayn.lastState`)).toBeNull(); // (not opened yet: the boot waits for the projects)
  await page.eval(`addEventListener("hashchange", () => { window.__e2eBootHash = location.hash; }, { once: true }), location.hash = "#${to}"`);
  await page.until(`window.__e2eBootHash === "#${to}"`, "the hashchange heard");
  if (after) await after();
  await page.eval(`sessionStorage.removeItem("e2e.bootHold"), window.__e2eBootGo = true`);
}
const release = `sessionStorage.removeItem("e2e.bootHold"), sessionStorage.removeItem("e2e.bootPip"), window.__e2eBootGo = true, window.__e2eBootPipGo = true`;
/**
 * (Stage 11.7n) The module's three sessions, made once and shared by the steps (each step booted on its own two or three
 * new ones: seven loads and News for three sessions): a, the first step's; b, the 9.1a step's; c, the 9.2a step's. A step
 * makes the ones it needs that an earlier step did not (one that failed early).
 */
let a = "", b = "", c = "";

export default [
  {
    name: "boot-preload (Stage 8.8m): one /api/me request per load reaches the server (the head's preload, taken by boot's fetch); the app shows",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      a = await freshSession(ctx);
      const sent: { loader: string; type: string }[] = [];
      const off = page.on("Network.requestWillBeSent", (p: any) => { if (new URL(p.request.url).pathname === "/api/me") sent.push({ loader: p.loaderId, type: p.type }); });
      await page.send("Network.enable", {});
      let loader = "";
      try {
        await leave(page);
        await page.until(`document.readyState === "complete" && !document.getElementById("app").hidden && !!window.__piayn`, "the app after the reload");
        loader = (await page.send("Page.getFrameTree", {}) as any).frameTree.frame.loaderId;
        // (Stage 10.6az, was a 200 ms sleep) the preload's request heard and its answer in: the app showed after boot took
        // it, so a fetch of its own would have been sent before
        await page.until(`performance.getEntriesByType("resource").some((e) => new URL(e.name).pathname === "/api/me")`, "/api/me's answer in");
        await poll("the preload's request heard", () => sent.some((s) => s.loader === loader), { ms: 5000 });
      } finally { off(); await page.send("Network.disable", {}); }
      expect(sent.filter((s) => s.loader === loader).map((s) => s.type)).toEqual(["Other"]); // (a link preload: "Other"; a fetch of its own: "Fetch")
      // what ended: the preload (a fetch of its own would be a second entry, "fetch")
      expect(await page.eval<string[]>(`performance.getEntriesByType("resource").filter((e) => new URL(e.name).pathname === "/api/me").map((e) => e.initiatorType)`)).toEqual(["link"]);
      // (RV6 #5) the list and the projects too: their preloads, taken by boot's own asks (no second fetch of either)
      await page.until(`["/api/sessions", "/api/projects"].every((p) => performance.getEntriesByType("resource").some((e) => { const u = new URL(e.name); return u.pathname + u.search === p; }))`, "the list's and the projects' answers in");
      expect(await page.eval<string[][]>(`["/api/sessions", "/api/projects"].map((p) => performance.getEntriesByType("resource").filter((e) => { const u = new URL(e.name); return u.pathname + u.search === p; }).map((e) => e.initiatorType))`)).toEqual([["link"], ["link"]]);
    },
  },
  {
    name: "boot-preload (Stage 9.1a, D441): an #id changed while the boot waits for the projects is opened, its address kept; one that does not exist leaves the boot's session, its address back",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      if (!a) a = await laterSession(ctx);
      b = await laterSession(ctx);
      const id = ((await page.send("Page.addScriptToEvaluateOnNewDocument", { source: hold })) as { identifier: string }).identifier;
      try {
        // another session: opened, #<it> stays (before: the boot's open wrote #b back, the route "stale", b open)
        await bootThenHash(ctx, b, a);
        await page.until(`__piayn.lastState !== null && __piayn.current === "${a}" && ${shown} === "${a}" && location.hash === "#${a}"`, "the session the address names open, its address kept");
        await page.until(quiet, "nothing more on its way"); // (nothing on its way turns it back)
        expect(await page.eval<string>(`[__piayn.current, ${shown}, location.hash].join(" ")`)).toBe(`${a} ${a} #${a}`);
        // an #id that does not exist: the boot's session open, the address back to it (as after the boot)
        expect(page.errors).toEqual([]);
        await bootThenHash(ctx, b, "987654321");
        await page.until(`__piayn.lastState !== null && __piayn.current === "${b}" && ${shown} === "${b}" && location.hash === "#${b}"`, "the boot's session open, its address back");
        await page.until(quiet, "nothing more on its way");
        expect(await page.eval<string>(`[__piayn.current, ${shown}, location.hash].join(" ")`)).toBe(`${b} ${b} #${b}`);
        // the route's /state check of that id answered 404 (asked for): the browser's network log entry, not the app's error
        const mine = page.errors.splice(0);
        expect(mine.filter((e) => !/^log \(network\): Failed to load resource: the server responded with a status of 404 \(Not Found\) \S+\/api\/sessions\/987654321\/state$/.test(e))).toEqual([]);
      } finally {
        await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: id }).catch(() => {});
        await page.eval(release).catch(() => {});
      }
    },
  },
  {
    name: "boot-preload (Stage 9.2a): an #id changed, then another session's row clicked while the boot waits for the projects: the clicked one stays open, its address too",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      if (!a) a = await laterSession(ctx);
      if (!b) b = await laterSession(ctx);
      c = await laterSession(ctx);
      const id = ((await page.send("Page.addScriptToEvaluateOnNewDocument", { source: hold })) as { identifier: string }).identifier;
      try {
        await bootThenHash(ctx, c, a, false, async () => {
          await page.eval(`document.querySelector('#sessions .s-row[data-id="${b}"] a.session').click()`);
          await page.until(`__piayn.current === "${b}" && location.hash === "#${b}" && !window.__e2eBootPassed`, "the clicked row's session and address, the boot still waiting");
        });
        await page.until(`window.__e2eBootPassed && __piayn.lastState !== null && __piayn.current === "${b}" && ${shown} === "${b}"`, "the boot past the projects");
        // (before: the boot's keepAsked put #a back and a's resolution opened it, some ms after the projects came)
        await page.until(quiet, "nothing more on its way");
        expect(await page.eval<string>(`[__piayn.current, ${shown}, location.hash].join(" ")`)).toBe(`${b} ${b} #${b}`);
        expect(page.errors).toEqual([]);
      } finally {
        await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: id }).catch(() => {});
        await page.eval(release).catch(() => {});
      }
    },
  },
  {
    name: "boot-preload (Stage 9.1a, D441): PiP's id while the boot waits for the projects (the page not knowing it yet): no page, the address back to the boot's session, the panel once PiP's state is known",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      if (!b) b = await laterSession(ctx);
      const base = ctx.fragSrv.base;
      const r = await fetch(`${base}/api/pip/open`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: "{}" });
      expect(r.status).toBe(200);
      const pip = String(((await r.json()) as { id: unknown }).id);
      const id = ((await page.send("Page.addScriptToEvaluateOnNewDocument", { source: hold })) as { identifier: string }).identifier;
      try {
        await bootThenHash(ctx, b, pip, true);
        // (before: the boot's open wrote #b back and the route was "stale": no panel asked for)
        await page.until(`__piayn.lastState !== null && sessionStorage.getItem("piayn.pip.open") === "1" && location.hash === "#${b}"`, "the address back, the panel asked for");
        expect(await page.eval<string>(`[__piayn.current, ${shown}, __piayn.pipNow.id].join(" ")`)).toBe(`${b} ${b} `);
        await page.eval(`window.__e2eBootPipGo = true`);
        await page.until(`document.getElementById("pip") && !document.getElementById("pip").hidden && __piayn.pipNow.id === "${pip}" && location.hash === "#${b}" && ${shown} === "${b}"`, "the panel beside the session");
        await page.eval(`document.getElementById("pip-close").click()`);
        await page.until(`document.getElementById("pip").hidden`, "the panel closed");
        expect(page.errors).toEqual([]);
      } finally {
        await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: id }).catch(() => {});
        await page.eval(`${release}, document.getElementById("pip") && !document.getElementById("pip").hidden && document.getElementById("pip-close").click(), sessionStorage.removeItem("piayn.pip.open")`).catch(() => {});
      }
    },
  },
] satisfies E2EStep[];
