// Stage 7.1a: an Android phone with its keyboard up. Android Chrome (viewport interactive-widget=resizes-content,
// public/index.html) resizes the layout viewport as its keyboard goes up and down: the page gets window resizes with
// the width as it was and only the height changed (iOS Safari changes the visual viewport only). Here a 360 x 740 touch
// phone (an Android user agent) gets a keyboard of its own: the test process hears each focus change of the page (a
// Runtime binding) and, while a text field has the focus, shrinks the viewport to 320 px high, else back to 740, in four
// steps (viewport(), the width kept; the first 40 ms after the focus moved, each next one once the step before had its
// resize and two frames: Stage 10.6az, before 85 ms later; the app takes each resize as it comes, nothing gathers them),
// while the app goes on. (Stage 7.8h) In four steps where the steps are what is checked (7.1b, D378: a menu that stays open
// through each resize of the height alone); in one elsewhere (7.1a, 7.3b: where the focus goes, the drawer's shape).
// Taps are touch events (Input.dispatchTouchEvent: the focus moves on the tap, as on a phone), each once the keyboard is
// still.
// With the keyboard up from the composer, the menu button opens the drawer, which stays open once the keyboard went down
// (the button took the focus); from the drawer's search field, the launcher's button opens the launcher, whose field
// keeps the keyboard up; /model sent from the composer opens the model menu, whose option takes the focus (the keyboard
// goes down) and which stays open with its option under a tap. The other way: a row menu's Rename and Find focus a field
// of theirs, the keyboard comes up, and that field keeps the focus and takes the typing.
// Stage 7.1b (D378): a menu that takes the focus from a text field sends the keyboard down, and the resizes (the height
// alone) and the list's or the log's scroll that follow it no longer close it on a touch screen: it moves to its opener
// (app.js onViewportResize's keyboard handler, followOpener). With the keyboard up from the drawer's search field, a
// row's ⋯, the project chooser and a Projects header's ⋯; from the composer, an answer's Fork and a message's Resend:
// each menu is open once the keyboard is down, inside the screen next to its button, and an item of it works under a
// tap. Before 7.1b each closed at the keyboard's first step. A turn of the phone (the width changes) and, with a mouse, a
// change of the height alone still close the fork menu (4.8e, D241).
// Stage 7.3b (D382): with the keyboard up from the drawer's search field (360 x 320), the drawer's head, its view tabs
// and its foot wait, so the list shows three rows or more (before: the head, New session, the search, the tabs and the
// foot took 259 px, the list 65 px, no row whole); typed, the results show as many. A row's ⋯ tapped then opens its
// menu (the focus leaves the field, the drawer keeps its shape until the keyboard is down: the tap's click lands on the
// ⋯), and the menu stays open next to it as the keyboard goes down; then the head, the tabs and the foot are back.
// Every step ends with the phone undone (the size, touch, the user agent, the binding), also when it fails.
import { expect } from "bun:test";
import type { Page } from "../helpers/browser.ts";
import { freshSession, layers, submit, viewport, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";
import { poll } from "../helpers/poll.ts";
import { TEST_PROJECT } from "../helpers/server.ts";

const W = 360, TALL = 740, LOW = 320;
const UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const size = (height: number, width = W) => ({ width, height, deviceScaleFactor: 2, mobile: true });

/**
 * The page's side of the keyboard (once per document): `typing()` (a text field has the focus) told to the test process
 * after each focus change, and the resizes the page got. The focus leaves the field it is in first: the keyboard starts
 * down.
 */
const KB_ARM = `(() => {
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
  if (window.__e2eKb) return;
  const typing = () => { const a = document.activeElement; return !!a && (a.isContentEditable || a.tagName === "TEXTAREA"
    || (a.tagName === "INPUT" && !/^(button|checkbox|radio|range|color|file|image|reset|submit|hidden)$/.test(a.type))); };
  let was = typing();
  const check = () => { const now = typing(); if (now !== was) { was = now; window.__e2eKbTell(now ? "up" : "down"); } };
  const later = () => setTimeout(check, 0);
  document.addEventListener("focusin", later, true);
  document.addEventListener("focusout", later, true);
  const iv = setInterval(check, 50); // (a focused field taken out of the page sends no focusout)
  const resizes = [];
  const onResize = () => resizes.push(innerWidth + "x" + innerHeight);
  addEventListener("resize", onResize);
  window.__e2eKb = { typing, resizes, off() { document.removeEventListener("focusin", later, true); document.removeEventListener("focusout", later, true); clearInterval(iv); removeEventListener("resize", onResize); } };
})()`;
/** `n` animation frames. */
const frames = (n: number) => `new Promise((r) => { let i = 0; const f = () => (++i >= ${n} ? r(true) : requestAnimationFrame(f)); requestAnimationFrame(f); })`;

type Keyboard = {
  /**
   * The keyboard still: where the page's focus says it is (`to`, when given: "up" a text field focused, "down" none;
   * waited for), done moving there, the page's resize at that height had, and two frames more.
   */
  settled: (what: string, to?: "up" | "down") => Promise<void>;
  /** The viewport's height the keyboard left: LOW (up) or TALL (down), between them while it moves. */
  height: () => number;
  stop: () => Promise<void>;
};

/**
 * The page as a 360 x 740 Android phone with a keyboard (above) that moves in `steps` resizes. stop() undoes it all
 * (the size, touch, the user agent, the binding); the step's finally calls it.
 */
async function androidPhone(page: Page, steps: 1 | 4): Promise<Keyboard> {
  let height = TALL, want = TALL, gen = 0, stopped = false, moving: Promise<void> = Promise.resolve();
  const move = async (g: number) => {
    // (a keyboard starts a moment after the tap; the last step at its full height)
    const from = height, to = want;
    for (let i = 1; i <= steps; i++) {
      // (each next step once the one before had its resize and two frames: viewport() waits for them)
      if (i === 1) await Bun.sleep(40);
      if (g !== gen || stopped) return;
      height = Math.round(from + ((to - from) * i) / steps);
      await viewport(page, size(height));
    }
  };
  const go = (to: number) => {
    if (to === want) return;
    want = to;
    const g = ++gen;
    moving = moving.then(() => move(g)).catch(() => {});
  };
  const off = page.on("Runtime.bindingCalled", (p) => { if (p.name === "__e2eKbTell") go(p.payload === "up" ? LOW : TALL); });
  const stop = async () => {
    stopped = true;
    off();
    await moving;
    await page.eval(`window.__e2eKb && (window.__e2eKb.off(), delete window.__e2eKb)`).catch(() => {});
    await page.send("Runtime.removeBinding", { name: "__e2eKbTell" }).catch(() => {});
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: false }).catch(() => {});
    await page.send("Emulation.setUserAgentOverride", { userAgent: "" }).catch(() => {});
    await viewport(page, null);
  };
  try {
    await page.send("Emulation.setUserAgentOverride", { userAgent: UA, platform: "Linux armv8l" });
    await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await viewport(page, size(TALL), { until: `matchMedia("(pointer: coarse)").matches && document.getElementById("sidebar").inert && !document.body.classList.contains("drawer-open")`, what: "a touch phone, the drawer closed" });
    await page.send("Runtime.addBinding", { name: "__e2eKbTell" });
    await page.eval(KB_ARM);
  } catch (e) {
    await stop();
    throw e;
  }
  return {
    height: () => height,
    stop,
    async settled(what, to) {
      // the page's focus as it is now (its own word may still be on its way: the same move, so no second one)
      if (to) await page.until(`window.__e2eKb.typing() === ${to === "up"}`, `${what}: a text field ${to === "up" ? "" : "no longer "}focused`);
      go((await page.eval<boolean>(`window.__e2eKb.typing()`)) ? LOW : TALL);
      // the moves under way (a focus change while one runs chains another): until the last one has run
      for (let m = moving; ; m = moving) { await m; if (m === moving) break; }
      const now = `${W}x${height}`;
      if (height !== want) throw new Error(`${what}: the keyboard stopped at ${now}`);
      // (its two frames more: viewport() waited for them after that resize; Stage 10.6ba, before two frames again here)
      await page.until(`innerWidth + "x" + innerHeight === ${JSON.stringify(now)} && (!window.__e2eKb.resizes.length || window.__e2eKb.resizes.at(-1) === ${JSON.stringify(now)})`, `${what}: the page's resize at ${now}`);
    },
  };
}

/**
 * A tap (touch start + end) at the centre of the first element `sel` matches, once the keyboard is still, scrolled into
 * its list first (as a person scrolls until the row shows: with the keyboard up the drawer's list had room for about one
 * row; since Stage 7.3b three or more while its search has the focus); that element must be the one there (nothing over
 * it).
 */
async function tap(page: Page, kb: Keyboard, sel: string): Promise<void> {
  await kb.settled(`before a tap on ${sel}`);
  const at = await page.eval<{ x: number; y: number; hit: string } | null>(`(async () => {
    const n = document.querySelector(${JSON.stringify(sel)});
    if (!n || !n.getClientRects().length) return null;
    const was = JSON.stringify(n.getBoundingClientRect());
    n.scrollIntoView({ block: "nearest" });
    // (two frames when it scrolled: the list's scroll handlers have run; Stage 10.6ba, before also when it did not)
    if (JSON.stringify(n.getBoundingClientRect()) !== was) await ${frames(2)};
    const r = n.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
    return { x, y, hit: hit && (hit === n || n.contains(hit)) ? "" : (hit ? hit.tagName + "#" + hit.id + "." + hit.className : "nothing") + " at " + [x, y, innerWidth, innerHeight].map(Math.round).join(",") };
  })()`);
  if (!at) throw new Error(`tap: ${sel} is not shown`);
  if (at.hit) throw new Error(`tap: ${sel} is not the element at its centre (${at.hit})`);
  await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: at.x, y: at.y }] });
  await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

/**
 * What is wrong with menu `id` (an empty list when nothing is): open, inside the screen, next to its opener `btn` when
 * given (under or above it, 4 px away, as placeUnder puts it; or from 8 px when it does not fit above it either), and
 * its first item the element at that item's centre.
 */
const menuLooks = (id: string, btn: string | null) => `(() => {
  const m = document.getElementById(${JSON.stringify(id)}), bad = [];
  if (m.hidden) return ["closed"];
  const r = m.getBoundingClientRect();
  if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) bad.push("outside the screen " + [r.left, r.top, r.right, r.bottom, innerWidth, innerHeight].map(Math.round).join(","));
  const b = ${btn ? `document.querySelector(${JSON.stringify(btn)})` : "null"}, o = b && b.getBoundingClientRect();
  if (${btn ? "true" : "false"} && (!o || !o.width)) bad.push("its opener not shown");
  else if (o && Math.abs(r.top - (o.bottom + 4)) > 1.5 && Math.abs(r.bottom - (o.top - 4)) > 1.5 && !(Math.abs(r.top - 8) <= 1.5 && r.bottom >= o.top)) bad.push("not next to its opener " + [r.top, r.bottom, o.top, o.bottom].map(Math.round).join(","));
  const it = [...m.querySelectorAll('[role^="menuitem"], [role="option"]')].find((n) => !n.hidden && n.getClientRects().length);
  if (!it) bad.push("no item");
  else { const q = it.getBoundingClientRect(), hit = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); if (!hit || !(hit === it || it.contains(hit))) bad.push("its item covered"); }
  return bad;
})()`;

/** The drawer open (from the menu button) with its search field focused: the keyboard up. */
async function drawerTyping(page: Page, kb: Keyboard): Promise<void> {
  if (!(await page.eval<boolean>(`document.body.classList.contains("drawer-open")`))) {
    await tap(page, kb, "#menu");
    await page.until(`document.body.classList.contains("drawer-open") && !document.getElementById("sidebar").inert && !document.getElementById("sidebar").getAnimations().length`, "the drawer open");
  }
  await tap(page, kb, "#search");
  await kb.settled("the drawer's search field", "up");
  expect(["the drawer with the keyboard up", await page.eval<string>(`innerHeight + ":" + document.body.classList.contains("drawer-open") + ":" + (document.activeElement === document.getElementById("search"))`)]).toEqual(["the drawer with the keyboard up", `${LOW}:true:true`]);
}

/** The composer focused (the drawer closed first): the keyboard up. */
async function composerTyping(page: Page, kb: Keyboard): Promise<void> {
  if (await page.eval<boolean>(`document.body.classList.contains("drawer-open")`)) {
    await tap(page, kb, "#scrim");
    await page.until(`!document.body.classList.contains("drawer-open") && !document.getElementById("sidebar").getAnimations().length`, "the drawer closed");
  }
  await tap(page, kb, "#text");
  await kb.settled("the composer", "up");
  expect(["the composer with the keyboard up", await page.eval<string>(`innerHeight + ":" + (document.activeElement === document.getElementById("text"))`)]).toEqual(["the composer with the keyboard up", `${LOW}:true`]);
}

/**
 * A few frames more: a close that comes late (a scroll the resize caused, a list drawn again) lands before a look. Until
 * three frames in a row went by with no scroll, no resize and no change of the page's DOM, at most ten (Stage 10.6ba,
 * before ten always: about 0.55 s on the macOS runner, whose frames took about 55 ms, 13 times in the module).
 */
const LATER = `new Promise((r) => {
  let n = 0, quiet = 0, hit = false;
  const mark = () => { hit = true; };
  const mo = new MutationObserver(mark);
  mo.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  addEventListener("scroll", mark, true);
  addEventListener("resize", mark);
  const f = () => {
    n++; quiet = hit ? 0 : quiet + 1; hit = false;
    if (quiet < 3 && n < 10) return requestAnimationFrame(f);
    mo.disconnect(); removeEventListener("scroll", mark, true); removeEventListener("resize", mark); r(n);
  };
  requestAnimationFrame(f);
})`;
const later = (page: Page) => page.eval(LATER);

/** Taps opener `btn`, waits for the keyboard to have gone down (the menu took the focus), and returns menuLooks(id, btn). */
async function openTyped(page: Page, kb: Keyboard, id: string, btn: string, what: string): Promise<string[]> {
  await tap(page, kb, btn);
  await kb.settled(what, "down");
  await later(page);
  return await page.eval<string[]>(menuLooks(id, btn));
}
/** Taps the menu item `item` (a checkbox item: it flips, the menu stays) and waits for it to show the other state. */
async function flip(page: Page, kb: Keyboard, item: string, menu: string): Promise<void> {
  const was = await page.eval<string>(`document.querySelector(${JSON.stringify(item)}).getAttribute("aria-checked")`);
  await tap(page, kb, item);
  await page.until(`document.querySelector(${JSON.stringify(item)}).getAttribute("aria-checked") !== ${JSON.stringify(was)} && !document.getElementById(${JSON.stringify(menu)}).hidden`, `${item} flipped, ${menu} open`);
}
/**
 * (Stage 7.3b) The drawer as it shows: the rows whole inside the list, the list's height, and which of its parts show
 * (the head, New session's row, the search row, the view tabs, the foot).
 */
const drawerLooks = `(() => {
  const b = document.getElementById("sessions").getBoundingClientRect();
  const rows = [...document.querySelectorAll("#sessions .s-row")].filter((r) => { const q = r.getBoundingClientRect(); return q.height > 0 && q.top >= b.top - 0.5 && q.bottom <= b.bottom + 0.5; }).length;
  const parts = Object.fromEntries([".side-head", ".new-row", ".search-row", "#side-view", ".side-foot"].map((s) => [s, document.querySelector(s).getClientRects().length > 0]));
  return { size: innerWidth + "x" + innerHeight, list: Math.round(b.height), rows, ...parts };
})()`;
/** The field `id` has the focus, inside the screen (not under the keyboard). */
const fieldShown = (id: string) => `(() => { const q = document.getElementById(${JSON.stringify(id)}), r = q.getBoundingClientRect(); return document.activeElement === q && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight; })()`;

export default [
  {
    name: "phone-keyboard (Stage 7.1a): with the keyboard up, the menu button's drawer stays open, the launcher keeps its field, /model's menu stays open; Rename and Find in a row's menu keep their field as the keyboard comes up",
    timeout: 60_000,
    async run(ctx: E2ECtx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      // (a session with a message: an empty one shows no log, and no find bar)
      await submit(page, "hello phone keyboard");
      await page.until(`document.querySelector("#col .msg-assistant") && document.getElementById("stop").hidden`, "an answer");
      const kb = await androidPhone(page, 1);
      try {
        // the composer's keyboard up (the low screen: the top bar is one row), then the menu button: the drawer opens and
        // stays open once the keyboard went down (the button took the focus)
        await composerTyping(page, kb);
        await tap(page, kb, "#menu");
        await kb.settled("the menu button", "down");
        await later(page);
        expect(["the drawer", await page.eval<boolean>(`document.body.classList.contains("drawer-open") && !document.getElementById("sidebar").inert`)]).toEqual(["the drawer", true]);
        // the launcher's button with the search field's keyboard up: the launcher's field has the focus, the keyboard up
        await drawerTyping(page, kb);
        await tap(page, kb, "#launch-btn");
        await kb.settled("the launcher", "up");
        await later(page);
        expect(["the launcher", await page.eval<string>(`[!document.getElementById("launcher").hidden, ${fieldShown("ln-q")}, document.body.classList.contains("drawer-open")].join()`)]).toEqual(["the launcher", "true,true,false"]);
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("launcher").hidden && ${layers(0)}`, "the launcher closed");
        // /model from the composer: the model menu's option takes the focus, the keyboard goes down, the menu stays
        await composerTyping(page, kb);
        await submit(page, "/model");
        await kb.settled("/model", "down");
        await later(page);
        expect(["/model's menu", await page.eval<string[]>(menuLooks("model-menu", null))]).toEqual(["/model's menu", []]);
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("model-menu").hidden && ${layers(0)}`, "the model menu closed");
        // the other way: the row menu's Rename focuses the row's field; the keyboard comes up and the field keeps the focus
        // and the typing (Enter saves)
        await tap(page, kb, "#menu");
        await page.until(`document.body.classList.contains("drawer-open") && !document.getElementById("sidebar").getAnimations().length`, "the drawer open");
        const more = `#sessions .s-row[data-id="${sid}"] .s-more`;
        await tap(page, kb, more);
        // (two layers: the drawer's and the menu's)
        await page.until(`!document.getElementById("session-menu").hidden && ${layers(2)}`, "the row's session menu");
        await tap(page, kb, `#session-menu [data-act="rename"]`);
        await kb.settled("Rename", "up");
        await later(page);
        const field = `document.querySelector('#sessions .s-row[data-id="${sid}"] input')`;
        // (focused, in the open drawer, and on the screen: the element where its text starts)
        expect(["Rename's field", await page.eval<boolean>(`!!${field} && document.activeElement === ${field} && document.body.classList.contains("drawer-open") && (() => { const r = ${field}.getBoundingClientRect(); return r.bottom <= innerHeight && document.elementFromPoint(r.left + 20, r.top + r.height / 2) === ${field}; })()`)]).toEqual(["Rename's field", true]);
        await page.send("Input.insertText", { text: "kb renamed" });
        await page.key("Enter", "Enter", 13, "\r");
        await page.until(`!${field} && document.querySelector('#sessions .s-row[data-id="${sid}"]').textContent.includes("kb renamed")`, "the row renamed");
        // Find: the find bar's field focused, the keyboard up, the bar open on the screen and taking the typing
        await tap(page, kb, more);
        await page.until(`!document.getElementById("session-menu").hidden && ${layers(2)}`, "the row's session menu again");
        await tap(page, kb, `#session-menu [data-act="find"]`);
        await kb.settled("Find", "up");
        await later(page);
        expect(["Find's field", await page.eval<string>(`[!document.getElementById("find").hidden, ${fieldShown("find-q")}].join()`)]).toEqual(["Find's field", "true,true"]);
        await page.send("Input.insertText", { text: "phone" });
        await page.until(`document.activeElement === document.getElementById("find-q") && document.getElementById("find-q").value === "phone"`, "the typing in the find field");
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("find").hidden && ${layers(0)}`, "find closed");
        expect(page.errors).toEqual([]);
      } finally {
        await kb.stop();
      }
    },
  },
  {
    name: "phone-keyboard (Stage 7.1b, D378): with the keyboard up from the drawer's search, a row's ⋯, the project chooser and a project header's ⋯ open menus that stay open next to their button once it went down, their items working under a tap",
    timeout: 60_000,
    async run(ctx: E2ECtx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      const kb = await androidPhone(page, 4);
      const found: Record<string, string[]> = {};
      try {
        // a row's ⋯: the session menu; its (the e2e fragment's) item runs under a tap
        await drawerTyping(page, kb);
        found["a row's ⋯"] = await openTyped(page, kb, "session-menu", `#sessions .s-row[data-id="${sid}"] .s-more`, "a row's ⋯");
        if (!(await page.eval<boolean>(`document.getElementById("session-menu").hidden`))) {
          await tap(page, kb, `#session-menu [data-act="e2e"]`);
          await page.until(`document.getElementById("session-menu").hidden && e2eFragment.ran.includes("menu:${sid}")`, "the row menu's item ran");
        }
        // the project chooser: its "Add project…" item runs under a tap (the folder picker; its × closes it) — Stage 10.3d:
        // its "Own git worktree" checkbox (flipped here before) went, a project's own setting now
        await drawerTyping(page, kb);
        found["the project chooser"] = await openTyped(page, kb, "project-menu", "#new-pick", "the project chooser");
        if (!(await page.eval<boolean>(`document.getElementById("project-menu").hidden`))) {
          await tap(page, kb, `#project-menu [data-act="add"]`);
          await page.until(`document.getElementById("project-menu").hidden && !document.getElementById("picker").hidden && !!document.getElementById("pk-close")`, "the chooser's item ran: the folder picker");
          await page.eval(`document.getElementById("pk-close").click()`);
          await page.until(`document.getElementById("picker").hidden`, "the folder picker closed");
          await tap(page, kb, "#menu"); // (the picker closed the drawer: open again, the keyboard down)
          await page.until(`document.body.classList.contains("drawer-open") && !document.getElementById("sidebar").inert && !document.getElementById("sidebar").getAnimations().length`, "the drawer open again");
        }
        // a project header's ⋯ in the Projects view: its (the e2e fragment's) item runs under a tap
        await tap(page, kb, `#side-view [data-side="projects"]`);
        await page.until(`document.querySelector("#sessions .proj-head .proj-more")`, "the Projects view");
        const pid = await page.eval<string>(`document.querySelector("#sessions .proj-head").dataset.project`);
        await drawerTyping(page, kb);
        found["a project header's ⋯"] = await openTyped(page, kb, "project-head-menu", `#sessions .proj-head[data-project="${pid}"] .proj-more`, "a project header's ⋯");
        if (!(await page.eval<boolean>(`document.getElementById("project-head-menu").hidden`))) {
          await tap(page, kb, `#project-head-menu [data-act="e2e"]`);
          await page.until(`document.getElementById("project-head-menu").hidden && e2eFragment.ran.includes("head:${pid}")`, "the header menu's item ran");
        }
        await tap(page, kb, `#side-view [data-side="recent"]`);
        await page.until(`document.querySelector('#side-view [data-side="recent"]').getAttribute("aria-checked") === "true"`, "the Recent view again");
        expect(found).toEqual({ "a row's ⋯": [], "the project chooser": [], "a project header's ⋯": [] });
        expect(page.errors).toEqual([]);
      } finally {
        await kb.stop();
      }
    },
  },
  {
    name: "phone-keyboard (Stage 7.1b, D378): with the keyboard up from the composer, an answer's Fork and a message's Resend open the fork menu, which stays open next to its button once it went down, its option under a tap; a turn of the phone and, with a mouse, a change of the height close it",
    timeout: 60_000,
    async run(ctx: E2ECtx) {
      const { page } = ctx;
      await freshSession(ctx);
      await submit(page, "hello phone keyboard fork");
      const fork = "#col .msg-assistant .ans-fork", resend = "#col .msg-user .msg-resend", shut = `document.getElementById("fork-menu").hidden`;
      await page.until(`document.querySelector(${JSON.stringify(fork)}) && document.querySelector(${JSON.stringify(resend)}) && document.getElementById("stop").hidden`, "a forkable answer, a message's Resend");
      const kb = await androidPhone(page, 4);
      const found: Record<string, string[]> = {};
      try {
        for (const [what, btn] of [["Fork", fork], ["Resend", resend]] as const) {
          await composerTyping(page, kb);
          found[what] = await openTyped(page, kb, "fork-menu", btn, what);
          if (await page.eval<boolean>(shut)) continue;
          // its "Own git worktree" option flips under a tap (this fork only), the menu stays
          await flip(page, kb, `#fork-menu [data-act="worktree"]`, "fork-menu");
          await page.key("Escape", "Escape", 27);
          await page.until(`${shut} && ${layers(0)}`, `${what}: the fork menu closed`);
        }
        expect(found).toEqual({ Fork: [], Resend: [] });
        // the phone turned (the width changes): the menu closes, as on a desktop (4.8e, D241)
        await tap(page, kb, fork);
        await page.until(`!${shut} && ${layers(1)}`, "the fork menu open");
        await viewport(page, size(W, TALL), { until: `${shut} && ${layers(0)}`, what: "the fork menu closed by the turn" });
        await viewport(page, size(TALL));
        expect(page.errors).toEqual([]);
      } finally {
        await kb.stop();
      }
      // with a mouse (no touch: kb.stop) a change of the height alone closes it too
      await page.until(`!matchMedia("(pointer: coarse)").matches`, "no touch");
      await page.eval(`document.querySelector(${JSON.stringify(fork)}).click()`);
      await page.until(`!${shut} && ${layers(1)}`, "the fork menu open with a mouse");
      const [w, h] = await page.eval<number[]>(`[innerWidth, innerHeight]`);
      try {
        await viewport(page, { width: w, height: h - 120, deviceScaleFactor: 1, mobile: false }, { until: `${shut} && ${layers(0)}`, what: "the fork menu closed by a lower window" });
      } finally {
        await viewport(page, null);
      }
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "phone-keyboard (Stage 7.3b, D382): with the keyboard up from the drawer's search, the list shows three rows or more, typed or not; a result's ⋯ opens its menu, which stays open as the keyboard goes down; then the drawer's head, tabs and foot are back",
    timeout: 60_000,
    async run(ctx: E2ECtx) {
      const { page } = ctx;
      const base = ctx.fragSrv.base;
      // five sessions with a message each (over HTTP), their titles there before the page loads (a session made while the
      // page's stream still connects may not come into its list), then a new one open above them
      const ids: string[] = [];
      for (let i = 1; i <= 5; i++) {
        const r = await fetch(`${base}/api/sessions`, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify({ projectId: TEST_PROJECT }) });
        expect(r.status).toBe(201);
        const id = String(((await r.json()) as { id: string | number }).id);
        ids.push(id);
        expect((await fetch(`${base}/api/sessions/${id}/messages`, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify({ text: `kbdrawer row ${i}` }) })).status).toBe(202);
      }
      const titled = async () => {
        const r = await fetch(`${base}/api/sessions?all=1`);
        const rows = ((await r.json()) as { sessions: { id: string; title?: string; endedAt?: number }[] }).sessions;
        return ids.every((id, i) => rows.some((s) => String(s.id) === id && s.title === `kbdrawer row ${i + 1}` && s.endedAt));
      };
      await poll("the five sessions titled and answered", titled, { ms: 15_000 });
      await freshSession(ctx);
      await page.until(`${JSON.stringify(ids)}.every((id, i) => { const r = document.querySelector('#sessions .s-row[data-id="' + id + '"]'); return r && r.textContent.includes("kbdrawer row " + (i + 1)); })`, "the five sessions listed with their titles");
      const kb = await androidPhone(page, 1);
      const found: Record<string, unknown> = {};
      try {
        // the keyboard up from the drawer's search: the list's rows, the parts that wait
        await drawerTyping(page, kb);
        await later(page);
        const up = await page.eval<Record<string, unknown>>(drawerLooks);
        found["the search focused"] = { rows: (up.rows as number) >= 3, ".side-head": up[".side-head"], ".new-row": up[".new-row"], ".search-row": up[".search-row"], "#side-view": up["#side-view"], ".side-foot": up[".side-foot"] };
        page.events.push(`7.3b the search focused: ${JSON.stringify(up)}`);
        // typed: the results (the five) as many
        await page.send("Input.insertText", { text: "kbdrawer" });
        await page.until(`document.getElementById("search").value === "kbdrawer" && document.querySelectorAll("#sessions .s-row").length === 5`, "the five results");
        await later(page);
        const typed = await page.eval<Record<string, unknown>>(drawerLooks);
        found["typed"] = { rows: (typed.rows as number) >= 3, "#side-view": typed["#side-view"], ".side-foot": typed[".side-foot"] };
        page.events.push(`7.3b typed: ${JSON.stringify(typed)}`);
        // the third result's ⋯: the tap opens its menu (the drawer did not move under it), which follows it as the keyboard
        // goes down; its (the e2e fragment's) item runs under a tap
        const third = await page.eval<string>(`document.querySelectorAll("#sessions .s-row")[2].dataset.id`);
        found["the third result's ⋯"] = await openTyped(page, kb, "session-menu", `#sessions .s-row[data-id="${third}"] .s-more`, "the third result's ⋯");
        // the keyboard down: the head, the tabs and the foot back, the results as they were
        const down = await page.eval<Record<string, unknown>>(drawerLooks);
        found["the keyboard down"] = { size: down.size, ".side-head": down[".side-head"], "#side-view": down["#side-view"], ".side-foot": down[".side-foot"], rows: down.rows };
        if (!(await page.eval<boolean>(`document.getElementById("session-menu").hidden`))) {
          await tap(page, kb, `#session-menu [data-act="e2e"]`);
          await page.until(`document.getElementById("session-menu").hidden && e2eFragment.ran.includes("menu:${third}")`, "the row menu's item ran");
        }
        expect(found).toEqual({
          "the search focused": { rows: true, ".side-head": false, ".new-row": true, ".search-row": true, "#side-view": false, ".side-foot": false },
          typed: { rows: true, "#side-view": false, ".side-foot": false },
          "the third result's ⋯": [],
          "the keyboard down": { size: `${W}x${TALL}`, ".side-head": true, "#side-view": true, ".side-foot": true, rows: 5 },
        });
        // the search emptied and the drawer closed (Esc in the field)
        await tap(page, kb, "#search");
        await kb.settled("the search again", "up");
        await page.key("Escape", "Escape", 27);
        await page.until(`!document.body.classList.contains("drawer-open") && document.getElementById("search").value === ""`, "the search emptied, the drawer closed");
        await kb.settled("Esc", "down");
        expect(page.errors).toEqual([]);
      } finally {
        await kb.stop();
      }
    },
  },
] satisfies E2EStep[];
