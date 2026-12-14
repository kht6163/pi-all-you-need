// Stage 3.7w (user decision 2026-10-23): app-wide 44 px touch targets in Settings on touch screens only, (pointer:
// coarse) (headless Chrome matches (hover: none) even with no touch). With touch emulated at 390 px, Settings' close
// button is 44 x 44 and every segment of the General and Extensions tabs (.st-seg .seg-btn: the tabs' own, MCP's .ui-seg
// among them) is at least 44 px high; with no touch at the default size the close button stays 36 x 36 and the segments
// under 40 px. The step puts the emulation back (touch off, the size cleared) in any case, and closes Settings.
// Stage 10.1a (D472, F7; mocks p1 and p2, sheet s3 Target size): at 390 x 844 with touch every target on the phone's
// scenes is at least 44 px both ways — a session (p1: messages, a group of steps, a code block, a queued chip, the
// composer, the one-row top bar), the home (p2: a question's card, the rows, the composer) and the open drawer. A
// target's touch area counts its ::before / ::after when it is absolutely placed around it (the mock's check.ts
// targets(44)); a link inside running text is not a target (WCAG 2.5.8's inline exception). The home's cards are 16 px
// from the screen's edges (mock p2).
// Stage 10.6ae: the drawer has a team's lead row of the step's own (Stage 11.3d, D570: its team's state squares, .st-team,
// since the list leaves the members out) (the "teams" switch on, left on as tests/e2e.d/teams.ts
// does; the stub's team tool starts a member), so its fold button (.st-toggle) is checked whatever ran before in the
// file (it was seen only after teams and sidebar-tree had left one); the drawer is checked in the Projects view too
// (the headers' fold, + and ⋯ buttons), then back on Recent.
// Stage 10.6ak (macOS run 48025276578): the home is the empty view, which lasts only until a list refresh on its way
// lands — refreshSessions then opens the newest session (web/core/page/sessions.ts). The question's send starts one; on
// a loaded runner it landed after the step had left the session, the asker opened again, and the home never showed
// (37.5 s). The step now holds that refresh until the card shows (a fixed order), lets it go and leaves the session only
// once no list request is on its way (DevTools Network) and the page took the newest answer.
import { expect } from "bun:test";
import { E2E_SLOW, freshSession, laterSession, listRequests, listsLanded, newSession, postFromPage, setValue, submit, viewport, type E2EStep, type ListRequests } from "../helpers/e2e.ts";
import { holdRequests, type Hold, type Page } from "../helpers/browser.ts";

/** Every shown target inside `root` (and the screen) smaller than `min` either way: "<label> <w>x<h>". */
const small = (root: string, min = 44) => `(() => {
  const out = [], root = ${root};
  for (const el of root.querySelectorAll("button, a, summary, [role=button], [role=tab], [role=radio], [role=menuitem], [role=menuitemradio], [role=checkbox], [role=option]")) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) continue;
    if (el.closest("[hidden], [inert]") || getComputedStyle(el).visibility === "hidden") continue;
    if (el.tagName === "A" && getComputedStyle(el).display === "inline") continue;
    let w = r.width, h = r.height;
    for (const ps of ["::before", "::after"]) {
      const a = getComputedStyle(el, ps), [t, b, l, rt] = [a.top, a.bottom, a.left, a.right].map(parseFloat);
      if (a.content === "none" || a.position !== "absolute" || [t, b, l, rt].some(isNaN)) continue;
      h = Math.max(h, r.height - t - b); w = Math.max(w, r.width - l - rt);
    }
    if (Math.min(w, h) < ${min} - 0.5) out.push(\`\${(el.id ? "#" + el.id : "") || el.getAttribute("aria-label") || el.textContent.trim().slice(0, 16)} .\${String(el.className).split(" ")[0]} \${Math.round(w)}x\${Math.round(h)}\`);
  }
  return out;
})()`;
const HOLD = `STUB_HOLD:/nonexistent/piayn-e2e-touch-targets-${process.pid}`;
const ASK = `STUB_TOOL:ask ${JSON.stringify({ questions: [{ header: "Scope", question: "Phone: how far should it go?", options: [{ label: "Small" }, { label: "Big" }] }] })}`;
const settle = (page: Page) => page.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60))))`);

/** #st-close's size and the visible tab's segment heights. */
const sizes = `(() => { const c = document.getElementById("st-close").getBoundingClientRect();
  const segs = [...document.querySelectorAll(".st-pane:not([hidden]) .st-seg .seg-btn")].filter((b) => b.getClientRects().length > 0).map((b) => Math.round(b.getBoundingClientRect().height));
  return { close: [Math.round(c.width), Math.round(c.height)], segs }; })()`;
const coarse = `matchMedia("(pointer: coarse)").matches`;
/**
 * (Stage 10.6ak) What the home showed when its card for `asker` did not come (macOS run 48025276578: 37.5 s with no
 * card, the server not stalled): the view and the open session, Needs you's and Running's rows, the list rows' marks
 * (`asker`'s and every asking one), the two streams, and the server's own answer (its row, its waiting cards).
 */
const homeState = (asker: string) => `(async () => {
  const id = ${JSON.stringify(asker)}, row = __piayn.knownSessions().find((r) => r.id === id);
  const mark = (r) => r && { busy: !!r.busy, asking: !!r.asking, failed: typeof r.failed === "string", stalled: !!r.stalled, updatedAt: r.updatedAt, archived: !!r.archived };
  const kids = (sel) => [...document.querySelectorAll(sel)].map((n) => n.className.split(" ")[0] + ":" + (n.dataset.for || n.dataset.id || ""));
  const srv = await fetch("/api/sessions?all=1").then((r) => r.json()).then((a) => mark(a.sessions.find((r) => r.id === id)), (e) => String(e));
  const asks = await fetch("/api/sessions/" + id + "/ask").then((r) => r.json()).then((a) => a.asks.length, (e) => String(e));
  return JSON.stringify({ view: document.documentElement.dataset.view, current: __piayn.current, hash: location.hash, home: !!document.getElementById("home"),
    needs: kids("#hm-needs > *"), running: kids("#hm-running .hm-row"), row: mark(row), asking: __piayn.knownSessions().filter((r) => r.asking).map((r) => r.id),
    streams: [__piayn.events && __piayn.events.readyState, __piayn.listEvents && __piayn.listEvents.readyState], server: { row: srv, asks } });
})()`;

export default [
  {
    name: "touch targets (Stage 10.1a, D472, F7): at 390 x 844 with touch, every target of a session (p1), the home (p2) and the drawer is 44 px or more",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      // a team's lead and its member: the lead's row has its team's squares (Stage 11.3d; the fold button before)
      const lead = await freshSession(ctx);
      expect(await postFromPage(page, "/api/extensions", { id: "teams", on: true })).toBe(200);
      expect(await postFromPage(page, `/api/sessions/${lead}/messages`, { text: `STUB_TOOL:team ${JSON.stringify({ action: "start", name: "e2e-touch", message: "hi" })}` })).toBe(202);
      await page.until(`!__piayn.busy && document.querySelector('#sessions .s-row[data-id="${lead}"] .st-team')`, "the lead's team squares", 15_000);
      // (Stage 12.1b) the lead's squares came in this document: the session under test needs no load of its own
      const sid = await newSession(ctx);
      await submit(page, "STUB_READ_EDIT:a.txt");
      await page.until(`!__piayn.busy && !!document.querySelector("#col .tool-group")`, "the steps", 15_000);
      await submit(page, "Phone:\n\n```ts\nconst a = 1;\n```");
      await page.until(`!__piayn.busy && !!document.querySelector("#col .codeblock")`, "a code block", 15_000);
      await submit(page, HOLD);
      await page.until(`__piayn.busy && !__piayn.sending`, "at work");
      expect(await postFromPage(page, `/api/sessions/${sid}/messages`, { text: "later", whenBusy: "followUp", requestId: `e2e-${sid}-tt` })).toBe(202);
      await page.until(`document.querySelectorAll("#queue-chips .q-chip").length === 1`, "the queued chip");
      let asker = "", hold: Hold | undefined, net: ListRequests | undefined;
      const found: Record<string, string[]> = {};
      try {
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await page.until(`innerWidth === 390 && matchMedia("(pointer: coarse)").matches && document.getElementById("sidebar").inert`, "390 px with touch");
        await settle(page);
        for (const top of [0, 1e6]) { // the log's start and its end
          // (a reader's scroll: a wheel first — a scroll of no hand does not stop the log's following, Stage 12.3v)
          await page.eval(`(() => { const l = document.getElementById("log"); l.dispatchEvent(new WheelEvent("wheel")); l.scrollTop = ${top}; })()`);
          await settle(page);
          found[`p1@${top}`] = await page.eval<string[]>(small(`document.getElementById("app")`));
        }
        // the drawer, open
        await page.eval(`document.getElementById("menu").click()`);
        await page.until(`document.body.classList.contains("drawer-open") && !document.getElementById("sidebar").inert`, "the drawer");
        // (Stage 12.1b) its slide over: the page's finite animations and transitions finished (was a 350 ms sleep; the
        // working ring turns forever)
        await page.eval(`Promise.all(document.getAnimations().filter((a) => a.effect && a.effect.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {}))).then(() => true)`);
        found.drawer = await page.eval<string[]>(small(`document.getElementById("sidebar")`));
        found.toggle = [String(await page.eval<boolean>(`(() => { const r = document.querySelector('#sessions .s-row[data-id="${lead}"] .st-team').getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.bottom <= innerHeight; })()`))];
        await page.eval(`document.querySelector('.seg-btn[data-side="projects"]').click()`);
        await page.until(`document.getElementById("sessions").dataset.grouped === "1" && !!document.querySelector("#sessions .proj-head .proj-more") && document.body.classList.contains("drawer-open")`, "the drawer's Projects view");
        await settle(page);
        found.projects = await page.eval<string[]>(small(`document.getElementById("sidebar")`));
        await page.eval(`document.querySelector('.seg-btn[data-side="recent"]').click()`);
        await page.until(`document.getElementById("sessions").dataset.grouped === undefined`, "the Recent view again");
        await page.key("Escape", "Escape", 27);
        await page.until(`!document.body.classList.contains("drawer-open")`, "the drawer closed");
        // the home with a question waiting
        expect(await postFromPage(page, `/api/sessions/${sid}/abort`, {})).toBe(200);
        await page.until(`!__piayn.busy`, "stopped");
        // (Stage 10.6ak) the empty view lasts only until a list refresh on its way lands (it opens the newest session):
        // the one the sent question started is held until the card shows, and the page is left only once it landed
        net = await listRequests(page);
        asker = await freshSession(ctx);
        hold = await holdRequests(page, "*/api/sessions");
        await submit(page, ASK);
        await page.until(`document.querySelector("#ask-dock .ask-card")`, "the question", 15_000);
        await hold.paused(1, 15_000 * E2E_SLOW);
        found.held = [String(net.pending().includes("/api/sessions"))]; // (seen on its way while held)
        await hold.release();
        await listsLanded(page, net);
        await page.eval(`__piayn.App.emit("sessionClose", __piayn.current); __piayn.syncHash(); __piayn.syncHeader(null)`);
        await page.until(`document.documentElement.dataset.view === "empty" && !!document.querySelector('#home .hm-ask[data-for="${asker}"] .ask-card')`, "the home with its card", 15_000).catch(async (e: any) => {
          throw new Error(`${e?.message ?? e}; the home: ${await page.eval<string>(homeState(asker)).catch((x: any) => `(no answer: ${x?.message ?? x})`)}`);
        });
        await settle(page);
        found.p2 = await page.eval<string[]>(small(`document.getElementById("app")`));
        // (mock p2) the home's cards 16 px from the screen's edges, as the log's column
        found.edges = await page.eval<string[]>(`(() => { const r = document.querySelector('#home .hm-ask[data-for="${asker}"] .ask-card').getBoundingClientRect(); return [String(Math.round(r.left)), String(Math.round(innerWidth - r.right))]; })()`);
      } finally {
        await hold?.release().catch(() => {});
        await net?.stop();
        await page.eval(`document.querySelector('.seg-btn[data-side="recent"]').click()`);
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await viewport(page, null);
        await postFromPage(page, `/api/sessions/${sid}/abort`, {});
        if (asker) {
          const card = `document.querySelector('#home .hm-ask[data-for="${asker}"] .ask-card') || document.querySelector("#ask-dock .ask-card")`;
          if (await page.eval<boolean>(`!document.querySelector('#home .hm-ask[data-for="${asker}"]')`)) await page.eval(`__piayn.openSession(${JSON.stringify(asker)})`);
          await page.until(`!!(${card})`, "the card again", 15_000);
          await page.eval(`(${card}).querySelector('.ask-opt[data-label="Big"]').click()`);
          await page.until(`!(${card}).querySelector(".ask-send").disabled`, "Send answer ready");
          await page.eval(`(${card}).querySelector(".ask-send").click()`);
          await page.until(`!document.querySelector('#home .hm-ask[data-for="${asker}"]')`, "answered", 15_000);
          if (await page.eval<boolean>(`location.hash.slice(1) !== ${JSON.stringify(asker)}`)) await page.eval(`__piayn.openSession(${JSON.stringify(asker)})`);
        }
        await page.eval(`(() => { ${setValue("#text", "")} })()`);
      }
      expect(found).toEqual({ "p1@0": [], "p1@1000000": [], drawer: [], toggle: ["true"], projects: [], held: ["true"], p2: [], edges: ["16", "16"] });
    },
  },
  {
    name: "touch targets (Stage 3.7w): Settings' close button and the tabs' segments 44 px on a touch screen, unchanged without touch",
    async run(ctx) {
      const { page } = ctx;
      const sid = await laterSession(ctx);
      const openTab = async (tab: string) => {
        await page.eval(`location.hash = "#settings/${tab}"`);
        await page.until(`!document.getElementById("settings").hidden && !document.getElementById("st-${tab}").hidden && document.querySelectorAll("#st-${tab} .st-seg .seg-btn").length > 0`, `Settings > ${tab} with its segments`);
      };
      const close = async () => {
        await page.eval(`document.getElementById("st-close").click()`);
        await page.until(`document.getElementById("settings").hidden && location.hash === ${JSON.stringify(`#${sid}`)}`, "settings closed");
      };
      try {
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await page.until(`window.innerWidth === 390 && ${coarse}`, "390 px with touch");
        for (const tab of ["general", "extensions"]) {
          await openTab(tab);
          const s = await page.eval<{ close: number[]; segs: number[] }>(sizes);
          expect([tab, s.close, s.segs.length > 0, s.segs.filter((h) => h < 44)]).toEqual([tab, [44, 44], true, []]);
        }
        await close();
      } finally {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await viewport(page, null);
      }
      // no touch at the desktop's size: as before
      await page.until(`window.innerWidth > 899 && !${coarse}`, "the desktop size with no touch");
      await openTab("general");
      const d = await page.eval<{ close: number[]; segs: number[] }>(sizes);
      // (Stage 9.8c, D458: an icon button is --control-h, 28 at the desktop's size)
    expect([d.close, d.segs.length > 0, d.segs.filter((h) => h >= 40)]).toEqual([[28, 28], true, []]);
      await close();
    },
  },
] satisfies E2EStep[];
