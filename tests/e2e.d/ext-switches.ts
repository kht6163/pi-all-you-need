// Stage 5.3k (review fe-perf §2, fe-dup §2): a stream's open reads the extension switches with one GET /api/extensions
// (public/app.d/extensions.js extSwitches), shared by every feature that reads its switch then (push, spend,
// session-tags, design; host-mode's too until Stage 6.5a, D353) and by Settings > Extensions when it shows; before, each
// sent its own (five on every session switch). The step forgets the four switches by hand, dispatches the stream's own
// `open` (as tests/e2e.test.ts does) and counts the page's GETs (sent while the handlers run, before any answer): one,
// and each switch is back as the server has it. With the tab shown the same: one GET, and design knows its switch too
// (before it read nothing while the tab showed).
// (Stage 5.4g) Each count starts when the session's stream is open (and the list's, while there is one) and no GET of
// the switches is under way (QUIET, checked in the same task as the dispatch): the real opens' GETs (the session
// stream's open can come after freshSession returns) are shared while they run, so a count made meanwhile saw 0 (2 of 24
// runs, three at once).
// Stage 5.6k (D294): the GitHub card (pr-watch, push, pr-comment as three blocks of one card, each its own switch): push
// On by a click saves push alone (pr-comment stays off) and keeps the focus on push's chosen option, openExtension lands
// on pr-comment's block, nothing overflows at 390 px; the switch goes back to its default (also when the step fails).
// Stage 9.5l (D451): Antigravity's card has Settings… (the settings sheet #agy-set, a lazy chunk): agy found (the fake,
// tests/fixtures/fake-agy) with its models, a mode picked saved at once, Approve, the worker's Install showing its hook
// commands first, Remove; then a run's card on the antigravity call's tool card (a card for each run, on by default):
// Allow starts it. Everything goes back to its default (also when the step fails).
// Stage 9.9x: the sheet's buttons are pressed once enabled (press). An action (Approve, Install, Remove) shows its
// answer at once but keeps the sheet busy, every button disabled, until the view and the spec are read again
// (set-store.ts workerAct, approve); the step clicked Remove as soon as "installed" showed, and a click on a disabled
// button does nothing: under load the two GETs outlasted the round trip and the step waited 8 s for "removed" (9.8c,
// 9.8d, 9.9b at load 15-33; forced: 2 of 6 runs pinned to two CPUs with four busy loops, Remove disabled at the click
// in both). The step holds Install's GET /spec back (holdRequests) so that window is always there.
import { expect } from "bun:test";
import { holdRequests, type Page } from "../helpers/browser.ts";
import { agyEnv } from "../helpers/agy.ts";
import { freshSession, layers, postFromPage, setValue, submit, tr, viewport, type E2EStep } from "../helpers/e2e.ts";

/** (Stage 9.5l) The fragment server's agy is the fake (as tests/e2e.d/background.ts's). */
export const serverEnv = agyEnv();

const FORGET = `__piayn.pushOn = null; __piayn.spendOn = null; __piayn.tagsOn = null; __piayn.dsnOn = null;`;
const KNOWN = `[__piayn.pushOn, __piayn.spendOn, __piayn.tagsOn, __piayn.dsnOn]`;
const COUNT = `(() => { const f = window.fetch; window.__e2eExtGets = 0; window.__e2eExtFetch = f;
  window.fetch = (u, i) => { if (String(u).endsWith("/api/extensions") && !(i && i.method && i.method !== "GET")) window.__e2eExtGets++; return f(u, i); }; })()`;
const UNCOUNT = `(() => { if (window.__e2eExtFetch) window.fetch = window.__e2eExtFetch; window.__e2eExtFetch = null; })()`;
const QUIET = `(__piayn.events && __piayn.events.readyState === 1 && (!__piayn.listEvents || __piayn.listEvents.readyState === 1) && !__piayn.extSwitchesLoad)`;

/**
 * The session stream's `open` dispatched at a quiet moment (QUIET, in the same task: nothing can start a GET between the
 * check and the dispatch), `forget` the four switches first; the GETs the handlers sent.
 */
async function openCount(page: Page, forget: boolean): Promise<number> {
  for (const end = Date.now() + 10_000; ; await Bun.sleep(20)) {
    const n = await page.eval<number | null>(`(() => { if (!${QUIET}) return null; window.__e2eExtGets = 0; ${forget ? FORGET : ""} __piayn.events.dispatchEvent(new Event("open")); return window.__e2eExtGets; })()`);
    if (n !== null) return n;
    if (Date.now() > end) throw new Error(`ext-switches: no quiet moment in 10 s (${JSON.stringify(await page.eval(`[__piayn.events && __piayn.events.readyState, __piayn.listEvents && __piayn.listEvents.readyState, !!__piayn.extSwitchesLoad]`))})`);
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
      const want = ["push", "spend", "session-tags", "design"].map((id) => server.extensions.find((e) => e.id === id)?.on);
      expect(want.every((x) => typeof x === "boolean")).toBe(true);
      await page.until(`${KNOWN}.every((x) => typeof x === "boolean")`, "the switches known after the load");
      try {
        await page.eval(COUNT);
        // the session's stream (re)opens: the four handlers ask at once, one request goes
        expect(await openCount(page, true)).toBe(1);
        await page.until(`${KNOWN}.every((x) => typeof x === "boolean")`, "the switches back");
        expect(await page.eval(KNOWN)).toEqual(want);
        // Settings > Extensions shows: its load joins the same request
        await page.eval(`__piayn.openSettings("extensions")`);
        await page.until(`!document.getElementById("st-extensions").hidden && !!document.querySelector('#se-list [data-ext="spend"]')`, "the Extensions tab");
        expect(await openCount(page, true)).toBe(1);
        await page.until(`${KNOWN}.every((x) => typeof x === "boolean")`, "the switches back with the tab shown");
        expect(await page.eval(KNOWN)).toEqual(want);
        // the next open sends its own (a request is shared only while it is under way)
        expect(await openCount(page, false)).toBe(1);
        await page.until(`!__piayn.extSwitchesLoad`, "that load done");
      } finally {
        await page.eval(UNCOUNT);
      }
      await page.eval(`document.getElementById("st-close").click()`);
      await page.until(`document.getElementById("settings").hidden`, "settings closed");
    },
  },
  {
    name: "ext switches (Stage 5.6k): GitHub's four switches on one card, each saved on its own; openExtension lands on its block; 390 px",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const server = async () => new Map(((await (await fetch(`${ctx.fragSrv.base}/api/extensions`)).json()) as { extensions: { id: string; on: boolean }[] }).extensions.map((e) => [e.id, e.on]));
      const group = `document.querySelector('#se-list [data-ext-group="github"]')`;
      const block = (id: string) => `${group}.querySelector('.se-sub[data-ext="${id}"]')`;
      try {
        expect([...(await server())].filter(([id]) => ["pr-create", "pr-watch", "push", "pr-comment"].includes(id))).toEqual([["pr-create", false], ["pr-watch", false], ["push", false], ["pr-comment", false]]); // (Stage 9.9f: pr-create 34 first)
        await page.eval(`__piayn.openSettings("extensions")`);
        await page.until(`!!${group}`, "the GitHub card");
        // one card, its title, the four blocks in the server's order (each its own title, description and Off / On); no card of their own
        expect(await page.eval(`[${group}.querySelector("h3").textContent, [...${group}.querySelectorAll(".se-sub")].map((s) => [s.dataset.ext, s.querySelector("h4").textContent, s.querySelectorAll('[role="radio"]').length, s.querySelector(".field-hint").textContent.length > 0]),
          document.querySelectorAll('#se-list section[data-ext="push"], #se-list section[data-ext="pr-watch"], #se-list section[data-ext="pr-comment"], #se-list section[data-ext="pr-create"]').length]`))
          .toEqual([await tr(page, "ext.group.github.title"), await Promise.all(["pr-create", "pr-watch", "push", "pr-comment"].map(async (id) => [id, await tr(page, `ext.${id}.title`), 2, true])), 0]);
        // push On: push alone saved, the focus on push's chosen option after the render
        await page.eval(`(() => { const b = ${block("push")}.querySelector('[data-ext-opt="on"]'); b.focus(); b.click(); })()`); // (focused, as a tap leaves it)
        await page.until(`!PiaynBridge.provided.extensions.getState().busy && ${block("push")}.querySelector('[data-ext-opt="on"]').getAttribute("aria-checked") === "true"`, "push on");
        const after = await server();
        expect([after.get("pr-watch"), after.get("push"), after.get("pr-comment")]).toEqual([false, true, false]);
        await page.until(`document.activeElement === ${block("push")}.querySelector('[data-ext-opt="on"]')`, "push's On focused");
        // a link to pr-comment's switch: its block in view, its chosen option focused
        await page.eval(`__piayn.openExtension("pr-comment")`);
        await page.until(`document.activeElement === ${block("pr-comment")}.querySelector('[aria-checked="true"]')`, "pr-comment's switch focused");
        expect(await page.eval(`(() => { const r = ${block("pr-comment")}.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()`)).toBe(true);
        // a phone: nothing wider than the card or the page
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.until(`innerWidth === 390`, "390 px");
        await page.until(`(() => { const g = ${group}; return !!g && document.documentElement.scrollWidth <= innerWidth && g.scrollWidth <= g.clientWidth && [...g.querySelectorAll(".se-sub")].every((s) => s.scrollWidth <= s.clientWidth); })()`, "no overflow at 390 px");
      } finally {
        await viewport(page, null);
        expect(await postFromPage(page, "/api/extensions", { id: "push", on: null })).toBe(200);
      }
      expect((await server()).get("push")).toBe(false);
      // (the media query's change lands after innerWidth: wait for it, or it closes a menu the next module opens)
      await page.until(`innerWidth > 899 && document.getElementById("st-tabs").getAttribute("aria-orientation") === "vertical"`, "the desktop width again");
      await page.eval(`document.getElementById("st-close").click()`);
      await page.until(`document.getElementById("settings").hidden`, "settings closed");
    },
  },
  {
    name: "ext switches (Stage 9.5l): Antigravity's settings sheet (models, a mode, Approve, the worker's Install and Remove); a run's card, Allow",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      const view = () => page.eval<any>(`fetch("/api/antigravity").then((r) => r.json())`);
      const sheet = `document.getElementById("agy-set")`;
      const btn = (cls: string) => `document.querySelector("#agy-set .${cls}")`;
      const press = async (cls: string) => {
        await page.until(`${btn(cls)} && !${btn(cls)}.disabled`, `${cls} enabled`);
        await page.eval(`${btn(cls)}.click()`);
      };
      expect(await postFromPage(page, "/api/extensions", { id: "antigravity", on: true })).toBe(200);
      try {
        await page.eval(`__piayn.openSettings("extensions")`);
        await page.until(`!!document.getElementById("agy-set-open")`, "the card's Settings…");
        expect(await page.eval<string>(`document.getElementById("agy-set-open").textContent`)).toBe(await tr(page, "agy.set.open"));
        await page.eval(`document.getElementById("agy-set-open").click()`);
        await page.until(`${sheet} && !${sheet}.hidden && document.querySelectorAll("#agy-set-model option").length === 5`, "the sheet with agy's models", 20_000);
        expect(await page.eval<string>(`document.querySelector("#agy-set .agy-set-found").textContent`)).toContain("fake-agy");
        expect(await page.eval<string>(`document.querySelector("#agy-set .agy-set-approval").textContent`)).toBe(await tr(page, "agy.set.approval.none"));
        // a mode: saved at once
        await page.eval(setValue("#agy-set-mode", "accept-edits", { events: ["change"] }));
        await page.until(`document.querySelector("#agy-set .agy-set-argv").textContent.includes("accept-edits")`, "the spec read again");
        expect((await view()).settings.mode).toBe("accept-edits");
        // Approve: the spec shown
        await press("agy-set-approve");
        await page.until(`document.querySelector("#agy-set .agy-set-spec").dataset.approval === "approved"`, "approved");
        expect((await view()).approval).toBe("approved");
        // the worker: Install shows what it writes first; then Remove
        await press("agy-set-install");
        await page.until(`document.querySelectorAll("#agy-set .agy-set-confirm .agy-set-hooks li").length === 3`, "the confirm window with its hook commands");
        // (Install's GET /spec held back: "installed" shows while the sheet is still busy, Remove disabled)
        const hold = await holdRequests(page, "*/api/antigravity/spec*");
        try {
          await press("agy-set-install-ok");
          await page.until(`document.querySelector("#agy-set .agy-set-worker").dataset.state === "installed"`, "installed");
          await hold.paused();
          expect(await page.eval<boolean>(`${btn("agy-set-remove")}.disabled`)).toBe(true);
          const removing = press("agy-set-remove");
          await hold.release();
          await removing;
        } finally { await hold.release(); }
        await page.until(`document.querySelector("#agy-set .agy-set-worker").dataset.state === "none"`, "removed");
        await page.key("Escape", "Escape", 27);
        await page.until(`${sheet}.hidden`, "the sheet closed");
        await page.eval(`document.getElementById("st-close").click()`);
        await page.until(`document.getElementById("settings").hidden && ${layers(0)}`, "settings closed");
        // a run's card on the call's tool card: what would run; Allow starts it
        await submit(page, `STUB_TOOL:antigravity ${JSON.stringify({ action: "start", task: "Look around." })}`);
        await page.until(`!!document.querySelector(".agy-card .agy-card-allow")`, "the run's card", 20_000);
        expect(await page.eval<string>(`document.querySelector(".agy-card .agy-card-mode").textContent`)).toBe(await tr(page, "agy.set.modeName.accept-edits"));
        expect(await page.eval<string>(`document.querySelector(".agy-card .agy-card-pre").textContent`)).toBe("Look around.");
        await page.eval(`document.querySelector(".agy-card .agy-card-allow").click()`);
        await page.until(`!document.querySelector(".agy-card")`, "the card gone once allowed", 20_000);
        // (the fake's run ends by itself: nothing runs on)
        const runs = `fetch("/api/sessions/${sid}/antigravity").then((r) => r.json()).then((d) => d.runs.map((x) => x.status))`;
        for (let i = 0, s: string[] = []; ; i++, await Bun.sleep(100)) {
          s = await page.eval<string[]>(runs);
          if (s.length === 1 && s[0] !== "running" && s[0] !== "starting") break;
          if (i > 200) throw new Error(`the allowed run did not end: ${JSON.stringify(s)}`);
        }
      } finally {
        await postFromPage(page, "/api/antigravity/approve", { hash: null });
        await postFromPage(page, "/api/antigravity/settings", { mode: "plan" });
        await postFromPage(page, "/api/extensions", { id: "antigravity", on: null });
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
