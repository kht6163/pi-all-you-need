// Stage 4.3d (D206): the session cache on the device (app.d/device-cache.js). A session shown once is stored in the
// browser's IndexedDB; after a reload it shows from there (#log[data-cached], the answer in the log) while its stream is
// held back by the DevTools Fetch domain, and the server's own state replaces it once the stream goes through. An
// /api/me answer of another build drops what is kept, and so does the login form once /api/me answers 401 (the
// fragment server runs with auth off: the 401 comes from a stand-in fetch in the page, put back at the end). Nothing
// is left behind: the module ends with the database deleted. (Stage 8.6b, D425: web/core/device-cache.ts; the first window, last step)
// Stage 4.5c (D210): the reload's stream names the kept state's cursor (?have=, from the index in localStorage), so its
// first state is only what is new (a delta: dcResumed), and what the log ends with is the server's full state.
// Stage 4.6a (D212): the stream also asks for every later state as only what changed (&delta=1; &delta=2 since Stage
// 5.7t6, D311: its streaming item as what it grew by): a streaming answer's
// pushes come as deltas (dcPushed), merged into the stream's last state, and the log ends with the server's full state.
// Stage 4.8c (D239): the stream is held with holdRequests (tests/helpers/browser.ts): paused for sure before the page is
// judged, let go by its id (a bare Fetch.disable can leave a request Chrome has not paused yet hung for good).
// Stage 4.9e: an IndexedDB open that never answers (every open of a reloaded document stubbed to a request that never
// fires) counts as nothing kept after app.d/device-cache.js DC_OPEN_MS: the stream that named the kept cursor opens
// again without it and the server's state shows (before, the log stayed empty for good). The stub is taken away and
// the page reloaded at the end of that step.
// Stage 5.5n: the page goes for the other server's origin while a state waits for its timer (Chrome keeps it frozen in
// its back/forward cache): what waited is stored as it goes, and the next page of its origin opens the database. Before,
// the pagehide's write waited for an answer a frozen page never gets: it was lost, and when it had to open the database
// first it froze in its upgrade, so no later page of the origin could open it (indexedDB.open answered nothing; the
// module files ran without the back/forward cache since Stage 5.4n for it). The module ends with the database deleted.
import { expect } from "bun:test";
import { holdRequests, type Page } from "../helpers/browser.ts";
import { freshSession, leave, postFromPage, submit, type E2EStep } from "../helpers/e2e.ts";

/** Two frames (the layout after a change). */
const FRAMES = `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`;
const kept = (sid: string) => `__piayn.dcRead(${JSON.stringify(sid)}, false).then((r) => !!r, () => false)`;
const hasDb = `indexedDB.databases().then((l) => l.some((d) => d.name === "piayn-sessions"))`;
/** Polls an expression whose value is a promise (page.until would take the promise itself as truthy). */
async function settles(page: Page, expr: string, what: string, ms = 8000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await page.eval<boolean>(expr))) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(15);
  }
}
const answered = `!__piayn.busy && [...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes("stub reply: keep me"))`;
/** (Stage 5.5n) The page goes to `url` (a new document) and has the app there. */
async function go(page: Page, url: string, what: string): Promise<void> {
  await page.eval(`window.__e2eDcAway = true`);
  await leave(page, url);
  await page.until(`!window.__e2eDcAway && document.readyState === "complete" && !document.getElementById("app").hidden && typeof __piayn.lastMe !== "undefined" && !!__piayn.lastMe && !!__piayn.lastMe.cache`, what);
}
/** A promise's answer in the page, or `none` if it has not answered in `ms`. */
const within = (expr: string, ms: number) => `new Promise((res) => { const t = setTimeout(() => res("none"), ${ms}); Promise.resolve(${expr}).then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); res(String(e)); }); })`;
const marked = (sid: string, n: number) => `__piayn.dcRead(${JSON.stringify(sid)}, false).then((r) => !!r && JSON.parse(r.json).e2eLeft === ${n}, () => false)`;

export default [
  {
    name: "device-cache (Stage 4.3d): a reload shows the session from the device before its stream, then the server's state",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await submit(page, "keep me");
      await page.until(answered, "answered");
      await page.eval(`__piayn.dcFlushAll()`); // (as a hidden tab does; else 2 s after the last state)
      await settles(page, kept(sid), "stored on the device");
      await page.until(`__piayn.dcIndexRead().get(${JSON.stringify(sid)}) === __piayn.dcMem.get(${JSON.stringify(sid)}).state.cursor && !!__piayn.dcMem.get(${JSON.stringify(sid)}).state.cursor`, "its cursor in the index");
      // the stream is held back: what shows after the reload comes from the device
      // (Stage 4.8c, holdRequests: the stream's request paused before the page is judged, and let go by its id; the step's
      // Fetch.disable used to go out as soon as the device's state showed, and under load (33-63) once before Chrome had
      // paused the request: that request hung for good, the server's state never came)
      const hold = await holdRequests(page, `*/api/sessions/${sid}/events*`);
      try {
        await page.eval(`window.__e2eDcStale = true`);
        await leave(page);
        await hold.paused();
        await page.until(`!window.__e2eDcStale && document.readyState === "complete" && __piayn.current === ${JSON.stringify(sid)} && document.getElementById("log").dataset.cached === "1" && ${answered.replace("!__piayn.busy && ", "")}`, "the answer from the device");
        expect(await page.eval<[unknown, string]>(`[__piayn.lastState, document.documentElement.dataset.view]`)).toEqual([null, "chat"]);
      } finally {
        await hold.release();
      }
      expect(hold.ids.length).toBe(1); // (one stream: held once, no reconnect while held)
      // the stream goes through: the server's state replaces it, the mark goes (on a timeout: what the page had)
      await page.until(`__piayn.lastState && document.getElementById("log").dataset.cached === undefined && ${answered}`, "the server's state").catch(async (e) => {
        const had = await page.eval<string>(`JSON.stringify({ lastState: !!__piayn.lastState, cached: document.getElementById("log").dataset.cached, busy: __piayn.busy, answers: document.querySelectorAll("#col .msg-assistant").length, stream: typeof __piayn.events !== "undefined" && __piayn.events ? __piayn.events.readyState : null, app: !document.getElementById("app").hidden, current: __piayn.current, noHave: [...__piayn.dcNoHave], resumed: __piayn.dcResumed })`).catch((x) => `unknown: ${x}`);
        throw new Error(`${e.message}; the page had ${had}`);
      });
      expect(await page.eval<number>(`[...document.querySelectorAll("#col .msg-assistant")].length`)).toBe(1);
      // (Stage 4.5c) it came as only what is new, merged into the device's state: the session's full items, as /state has them
      expect(await page.eval<number>(`__piayn.dcResumed`)).toBe(1);
      expect(await page.eval<boolean>(`fetch("/api/sessions/${sid}/state").then((r) => r.json()).then((st) => JSON.stringify(st.items) === JSON.stringify(__piayn.lastState.items) && !("delta" in __piayn.lastState) && typeof __piayn.lastState.cursor === "string")`)).toBe(true);
    },
  },
  {
    name: "device-cache (Stage 4.6a, 5.7t6): a streaming answer's pushes come as only what changed (its text as what it grew by), merged into the server's state",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await page.eval<string>(`__piayn.current`);
      expect(await page.eval<string>(`__piayn.events.url`)).toMatch(new RegExp(`/api/sessions/${sid}/events\\?have=1\\.[^&]+&delta=2&win=60$`));
      const before = await page.eval<number>(`__piayn.dcPushed`), grownBefore = await page.eval<number>(`__piayn.dcGrown`);
      await submit(page, "STUB_LONG:300@400");
      await page.until(`!__piayn.busy && [...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes("w300"))`, "the long answer");
      expect(await page.eval<number>(`__piayn.dcPushed`)).toBeGreaterThan(before + 2);
      // (Stage 5.7t6, D311) delta=2: the streaming answer came as what it grew by, push after push
      expect(await page.eval<number>(`__piayn.dcGrown`)).toBeGreaterThan(grownBefore + 2);
      expect(await page.eval<boolean>(`fetch("/api/sessions/${sid}/state").then((r) => r.json()).then((st) => JSON.stringify(st.items) === JSON.stringify(__piayn.lastState.items) && !("delta" in __piayn.lastState) && typeof __piayn.lastState.rev === "string" && !__piayn.dcNoHave.has(__piayn.current))`)).toBe(true);
      expect(await page.eval<number>(`[...document.querySelectorAll("#col .msg-assistant")].length`)).toBe(2);
    },
  },
  {
    name: "device-cache (Stage 4.9e): a database open that never answers counts as nothing kept: the session shows the server's state",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await page.eval<string>(`__piayn.current`);
      await page.eval(`__piayn.dcFlushAll()`);
      await settles(page, kept(sid), "stored on the device");
      await page.until(`__piayn.dcIndexRead().get(${JSON.stringify(sid)}) === __piayn.dcMem.get(${JSON.stringify(sid)}).state.cursor`, "its cursor in the index");
      // (after pi-pocket (MIT) 567aeaa3) some browsers never answer an IndexedDB open (old WebKit, storage being deleted):
      // here every open of the next document returns a request that never fires. The stream names the kept cursor, its
      // first state is only what is new and waits for the device's state, which never came: the log stayed empty
      const { identifier } = (await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `indexedDB.open = function () { window.__e2eIdbOpens = (window.__e2eIdbOpens || 0) + 1; return {}; };` })) as { identifier: string };
      try {
        await page.eval(`window.__e2eDcStale = true`);
        await leave(page);
        await page.until(`!window.__e2eDcStale && document.readyState === "complete" && __piayn.current === ${JSON.stringify(sid)} && window.__e2eIdbOpens > 0`, "the page again, the open asked");
        await page.until(`__piayn.lastState && document.getElementById("log").dataset.cached === undefined && document.querySelectorAll("#col .msg-assistant").length === 2`, "the server's state, without the device", 10_000).catch(async (e) => {
          const had = await page.eval<string>(`JSON.stringify({ lastState: !!__piayn.lastState, answers: document.querySelectorAll("#col .msg-assistant").length, noHave: [...__piayn.dcNoHave], resumed: __piayn.dcResumed, url: __piayn.events && __piayn.events.url })`).catch((x) => `unknown: ${x}`);
          throw new Error(`${e.message}; the page had ${had}`);
        });
      } finally {
        await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
      }
      // the device as usual again (the next step reads it)
      await page.eval(`window.__e2eDcStale = true`);
      await leave(page);
      await page.until(`!window.__e2eDcStale && document.readyState === "complete" && __piayn.current === ${JSON.stringify(sid)} && __piayn.lastState && !window.__e2eIdbOpens`, "the page with its own IndexedDB");
      await settles(page, kept(sid), "kept on the device");
    },
  },
  {
    name: "device-cache (Stage 4.3d): another build drops what is kept; the login form with a 401 deletes the database",
    async run(ctx) {
      const { page } = ctx;
      const sid = await page.eval<string>(`__piayn.current`);
      expect(await page.eval<boolean>(kept(sid))).toBe(true);
      // the server answers with another build (new code): what is kept goes
      await page.eval(`(() => { __piayn.lastMe = { ...__piayn.lastMe, cache: { ...__piayn.lastMe.cache, build: "ffffffffffffffff" } }; __piayn.dcBooted = false; __piayn.dcCtx(); })()`);
      await settles(page, `${kept(sid)}.then((k) => !k)`, "dropped for another build");
      await page.eval(`__piayn.dcSaw(__piayn.lastState); __piayn.dcFlushAll()`); // (stored again under the new build)
      await settles(page, kept(sid), "stored again");
      // the login form, and /api/me says 401: memory and the database go
      await page.eval(`(() => { window.__e2eFetch = window.fetch; window.fetch = (u, o) => String(u) === "/api/me" ? Promise.resolve(new Response("{}", { status: 401 })) : window.__e2eFetch(u, o); __piayn.showLogin(); })()`);
      try {
        await settles(page, `${hasDb}.then((h) => !h)`, "the database deleted");
        expect(await page.eval<[number, boolean]>(`[__piayn.dcMem.size, __piayn.dcCtx() === null]`)).toEqual([0, true]);
      } finally {
        await page.eval(`window.fetch = window.__e2eFetch`);
      }
    },
  },
  {
    name: "device-cache (Stage 5.5n): a page that goes for another origin while a state waits stores it, and leaves the next page of its origin the database",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx), here = ctx.fragSrv.base;
      await page.until(`__piayn.lastState && __piayn.current === ${JSON.stringify(sid)}`, "the session's state");
      // the database open (the load's boot opens it): the state that waits for its timer (2 s) is stored as the page goes
      // (Chrome keeps it frozen in its back/forward cache)
      await settles(page, `__piayn.dcOpen().then(() => true, () => false)`, "the database open");
      await page.eval(`__piayn.dcSaw({ ...__piayn.lastState, e2eLeft: 1 })`); // (marked: told from what was stored before)
      expect(await page.eval<boolean>(`__piayn.dcTimers.has(${JSON.stringify(sid)})`)).toBe(true);
      await go(page, `${ctx.srv.base}/`, "the other origin's page");
      await go(page, `${here}/#${sid}`, "a new page of the origin");
      // (Stage 10.6ar: on Linux CI under load the load's boot was reading in its own transaction as the page went, and what
      // waited was lost behind it; a timeout says what the device has)
      await settles(page, marked(sid, 1), "what waited, stored as the page went", 3000).catch(async (e) => {
        const had = await page.eval<string>(within(`__piayn.dcRead(${JSON.stringify(sid)}, false).then((r) => r ? JSON.stringify({ e2eLeft: JSON.parse(r.json).e2eLeft, items: JSON.parse(r.json).items.length, usedAt: r.info.usedAt }) : "nothing")`, 2000)).catch((x) => `unknown: ${x}`);
        throw new Error(`${e.message}; the device has ${had}, the index ${await page.eval<string>(`JSON.stringify(__piayn.dcIndexRead().get(${JSON.stringify(sid)}) ?? null)`).catch(() => "unknown")}`);
      });
      // nothing left behind (no store of this page's later states either: a timer's write would make it again; the frozen
      // page lets go of it)
      await page.eval(`__piayn.dcSignedOut(); __piayn.dcClear()`);
      await settles(page, `${hasDb}.then((h) => !h)`, "the database deleted");
      // a page that goes before its database is open (as in a load's first moments), on an origin that never had the
      // database (localhost): it opens nothing, and the next page of the origin opens the database at once (before, the
      // open its pagehide began froze in its upgrade: indexedDB.open answered nothing, dcOpen gave up after a second, and
      // no later page of the origin had a device cache). There its boot is held back and its opens never answer (as in
      // the Stage 4.9e step: given up after DC_OPEN_MS) until its pagehide: a listener of this script, before the app's,
      // lets them through there, so an open the app's pagehide makes is a real one (Stage 11.9e: the test let them through
      // before it went, and on Linux CI under load the state's 2 s timer fired in between: its write began the origin's
      // first open for real, the page froze before its upgrade ran, and Chrome held that upgrade, so the next page's open
      // answered nothing — not what this step is about)
      const fresh = `http://localhost:${ctx.fragSrv.port}`;
      const { identifier } = (await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `if (location.hostname === "localhost") { window.requestIdleCallback = () => 0; const open = indexedDB.open.bind(indexedDB); let going = false; addEventListener("pagehide", () => { going = true; }); indexedDB.open = (...a) => (window.__e2eDcOpens = (window.__e2eDcOpens || 0) + 1, going ? open(...a) : {}); }` })) as { identifier: string };
      let sid2 = "";
      try {
        await go(page, `${fresh}/`, "the app on a new origin");
        await page.until(`!document.getElementById("new").disabled`, "New");
        await page.eval(`document.getElementById("new").click()`);
        await page.until(`/^#\\d+$/.test(location.hash) && __piayn.current === location.hash.slice(1) && __piayn.lastState && __piayn.dcTimers.has(__piayn.current)`, "a new session there, its state waiting to be stored");
        sid2 = await page.eval<string>(`__piayn.current`);
        await page.until(`__piayn.dcOpening === null`, "its opens given up");
        await go(page, `${ctx.srv.base}/`, "the other origin's page");
      } finally {
        await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
      }
      await go(page, `${fresh}/#${sid2}`, "a new page of that origin");
      expect(await page.eval<string>(within(`__piayn.dcOpen().then(() => "open")`, 3000))).toBe("open");
      await page.eval(`__piayn.dcSignedOut(); __piayn.dcClear()`);
      await settles(page, `${hasDb}.then((h) => !h)`, "its database deleted");
    },
  },
  {
    // (Stage 8.6b, D425) the first window: the session's stream asks ?win=60, so a long session's states hold its newest
    // 60 items (whole entries) and say there are earlier ones; Load earlier brings the rest (GET /history) above them,
    // the place read where it was (read at the window's first item: the items put above it were drawn a frame later and
    // moved it by about 500 px before app.js keepMark); the log then holds every turn once
    name: "device-cache (Stage 8.6b): a long session's stream holds its newest 60 items (?win=60); Load earlier brings the rest above the place read",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      const TURNS = 36;
      for (let i = 0; i < TURNS; i++) {
        expect(await postFromPage(page, `/api/sessions/${sid}/messages`, { text: `window turn ${i}` })).toBe(202);
        await page.until(`(() => { const s = __piayn.lastState; if (!s || __piayn.busy) return false; const it = s.items, l = it[it.length - 1];
          return it.some((x) => x.type === "user" && x.text === "window turn ${i}") && !!l && l.type === "assistant" && !l.live && !it.some((x) => x.queued); })()`, `turn ${i} answered`);
      }
      expect(await page.eval<string>(`__piayn.events.url`)).toMatch(/&win=60$/);
      const st = await page.eval<{ n: number; earlier: boolean; first: number }>(`({ n: __piayn.lastState.items.length, earlier: __piayn.lastState.earlier, first: __piayn.lastState.items[0].entryId })`);
      expect(st.n).toBeLessThanOrEqual(60);
      expect(st.n).toBeGreaterThan(50);
      expect(st.earlier).toBe(true);
      await page.until(`!document.getElementById("earlier-btn").hidden && document.querySelectorAll("#hist > [data-key]").length === 0`, "Load earlier, nothing loaded yet");
      // the window's first item read: its place against the log's top, then Load earlier
      const top = `(() => { const n = document.querySelector('#col [data-eid="${st.first}"]'); return n.getBoundingClientRect().top - document.getElementById("log").getBoundingClientRect().top; })()`;
      await page.eval(`(() => { const l = document.getElementById("log"); l.dispatchEvent(new WheelEvent("wheel")); l.scrollTop += ${top} - 40; l.dispatchEvent(new Event("scroll")); })()`); // (a reader's: a wheel first, Stage 12.1u)
      await page.eval(FRAMES);
      const before = await page.eval<number>(top);
      await page.eval(`document.getElementById("earlier-btn").click()`);
      await page.until(`document.querySelectorAll("#hist > [data-key]").length > 0 && !__piayn.earlier.loading`, "the earlier items in #hist");
      await page.eval(FRAMES);
      expect(Math.abs((await page.eval<number>(top)) - before)).toBeLessThan(2);
      // every turn once: the history's above, the window's below; nothing more to load
      const users = await page.eval<string[]>(`[...document.querySelectorAll("#hist .msg-user, #col .msg-user")].map((n) => n.__text)`);
      expect(users).toEqual(Array.from({ length: TURNS }, (_, i) => `window turn ${i}`));
      await page.until(`document.getElementById("earlier-btn").hidden`, "no more to load");
      // (the module ends with the database deleted, as before this step)
      await page.eval(`(() => { for (const id of [...__piayn.dcTimers.keys()]) clearTimeout(__piayn.dcTimers.get(id).timer); __piayn.dcTimers.clear(); __piayn.dcClear(); })()`);
      await settles(page, `${hasDb}.then((h) => !h)`, "its database deleted");
    },
  },
] satisfies E2EStep[];
