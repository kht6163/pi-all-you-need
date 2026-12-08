// Stage 3.3i: the PiP panel (D99). The header button opens a floating window on PiP's own aux stream: a message is
// answered there and never in the open session's log, its #id and [title](#id) links open that session beside the
// window, the main composer's Send and Stop stay clickable beside it (1280px, 1024px), Esc in the window closes it
// without counting as the main view's Esc-Esc stop (the main session works meanwhile); Alt+A and the launcher open it, a
// reload keeps it open. Then a long code block's fold and copy in an answer, Stop and Start fresh, /pip <text>, a
// session's ⋯ "Ask PiP about this", and a message PiP sends to a session showing "via PiP" there. Last, a reload on and
// a visit to #<PiP's id> open the panel and not a page (no page requests), the phone's bottom sheet closes by Back and
// by its scrim, and the "pip" switch off hides the button and closes the panel. Stage 4.7z (D236): the same while the page
// does not know PiP's id (none stored, GET /api/pip held): a reload on #<its id> and a hash change to it open no page
// and make none of its requests, and the panel opens once PiP's state is known. Stage 3.6b (D126): the head moves the
// window and its edges resize it in px (docked: only its free sides; a drag where it is capped keeps the stored size),
// Esc during a drag cancels it, a double click on the head or the dock button puts it back and one on the grip gives
// the default size, the grip's keys (arrows, Shift+arrows, Home), 3.4n's stored steps migrated, remembered across a
// reload, clamped under the top bar on a smaller screen, another tab's change followed, the composer's Send and Stop
// clear while docked; the phone's sheet ignores it. Stage 3.4o: PiP's model chip under its box opens PiP's own model menu inside the panel
// (a thinking level, Follow the default; Esc, a click outside and the launcher close only the menu), also in the sheet.
// Stage 3.4p: the meter at the foot's right end (PiP's context) opens the context dialog over the panel for PiP's own
// compaction (its outcome a line under PiP's log, the focus back on the meter), Esc closes the dialog only, "/compact
// <focus>" typed in PiP's box and "/pip /compact" from the composer compact PiP without the dialog and send it nothing;
// in the phone's sheet Back closes the dialog first. Stage 3.4q: PiP's bubbles and finished answers show their time; an
// answer's Copy copies its text (the panel's own button, also in the phone's sheet); a file dragged onto the panel (a
// CDP drag) or pasted into it gives a line (PiP takes none; the main composer gets nothing); Alt+A over an open
// session menu closes it. Stage 3.5r: with more than 8 models (rows of a provider of the step's own added to the page's
// model cache) PiP's model menu shows its search, focused on a desktop (not in the phone's sheet): it filters and says
// when nothing matches, Esc clears it and then closes the menu only, Enter picks the first model. Stage 3.5f (D118): an
// image dragged onto the panel (a CDP drag of a PNG the step writes) becomes a chip there (never the composer's), goes
// with PiP's next message (the stub's answer echoes a note naming no path) and shows in PiP's bubble; a pasted one and
// its ✕; the phone's sheet keeps chips and thumbnails inside its width. Stage 5.0s (#22): a long draft grows the main
// composer and the docked window rises above it (1024 x 768, 920 x 600, 1600 x 900 with the Files tile), down again
// once the draft is gone. Stage 5.0u (#17, D271): a passage of a session's answer asked about through Ask PiP beside
// Reply: the strip over PiP's box names the session, the message goes with the quote first, PiP's model reads where it
// comes from (a part the bubble does not show), the strip goes once sent. Stage 5.6n (D296): the pill is Send to PiP and
// passages stack (two strips, one "From #12" head; the part says "The quoted passages ..."), kept in localStorage
// piayn.pip.quotes; a tab's old one-quote store (sessionStorage piayn.pip.quote) shows in the list after a reload and its
// key goes; the composer's strips' Send to PiP moves them over PiP's box. The module leaves the switch at its default (on), the panel closed, its sessionStorage key and its size gone, PiP
// following the default model. PiP itself (one
// per server) stays on the fragment server with what these steps said to it. (Stage 10.6az) A step that does not reload
// on its own starts, after a step that passed, with a new session in the same document (nextSession): PiP's lazy panel
// stays drawn; after a failure, or alone, with freshSession.
import { expect } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { freshSession, layers, leave, MAC, newSession, postFromPage, pruneHistory, setValue, setValueAt, shown, submit, tr, viewport, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

const pipOpen = `!document.getElementById("pip").hidden`;
const pipClosed = `document.getElementById("pip").hidden`;
/** Is the main view's button `id` the element at its own centre (a click reaches it: not under the PiP window)? */
const reachable = (id: string) => `(() => { const b = document.getElementById("${id}").getBoundingClientRect(), n = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!n && !n.closest("#pip") && !!n.closest("#${id}"); })()`;
const altA = async (ctx: E2ECtx) => {
  for (const type of ["keyDown", "keyUp"]) await ctx.page.send("Input.dispatchKeyEvent", { type, key: "a", code: "KeyA", modifiers: 1, windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65 });
};
/** A CDP mouse event (the left button) at (x, y). */
const mouse = (ctx: E2ECtx, type: string, x: number, y: number, clickCount = 1) => ctx.page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount });
/** An element's rect, rounded: [left, top, width, height]. */
const rectOf = (ctx: E2ECtx, id: string) => ctx.page.eval<number[]>(`(() => { const b = document.getElementById("${id}").getBoundingClientRect(); return [b.left, b.top, b.width, b.height].map(Math.round); })()`);
/** A committed file for a CDP drag (Chrome reads it from this path). */
const dragFile = fileURLToPath(new URL("../fixtures/models-dev-mini.json", import.meta.url));
/** A 1×1 PNG (Stage 3.5f; written into the run's temp folder by the step, no committed binary). */
const PNG_1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
/** The window's width cap at the page's width: from 1200px 800px stay for the sidebar and the main column (pip.css --pip-max). */
const pipMax = (w: number) => (w >= 1200 ? Math.max(320, w - 800) : w - 32);
/** The window's corner on <body> (floating) and what this browser stores (Stage 3.6b). */
const geoNow = `[document.body.dataset.pipAx ?? null, document.body.dataset.pipAy ?? null, localStorage.getItem("piayn.pip.geo")]`;
/** Shift + a key (keyDown + keyUp) on the focused element. */
const shiftKey = async (ctx: E2ECtx, key: string, keyCode: number) => {
  for (const type of ["keyDown", "keyUp"]) await ctx.page.send("Input.dispatchKeyEvent", { type, key, code: key, modifiers: 8, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
};
/** The centre of the element `sel` matches: [x, y]. */
const centre = (ctx: E2ECtx, sel: string) => ctx.page.eval<[number, number]>(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; })()`);
/**
 * A mouse drag from [x, y] by [dx, dy] in `steps` moves; `held` runs before the release. It hovers there first, as a
 * hand does: a CDP press at the very spot of a just-finished double click, with no move between, loses its pointer
 * capture on the first move (Chrome 143; seen once the head's double click had docked the window).
 */
async function drag(ctx: E2ECtx, [x, y]: [number, number], [dx, dy]: [number, number], steps = 10, held?: () => Promise<void>): Promise<void> {
  await ctx.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", buttons: 0 });
  await mouse(ctx, "mousePressed", x, y);
  for (let i = 1; i <= steps; i++) await mouse(ctx, "mouseMoved", x + (dx * i) / steps, y + (dy * i) / steps);
  if (held) await held();
  await mouse(ctx, "mouseReleased", x + dx, y + dy);
}
/**
 * A 3.6b step's end, also after a failure (its finally): the mouse up (a drag held: committed, then cleared), nothing
 * stored, docked, the panel closed, so the next steps start from the default and fail only for their own reason. A dead
 * page here never hides the step's own error.
 */
async function geoReset(ctx: E2ECtx): Promise<void> {
  try {
    await mouse(ctx, "mouseReleased", 0, 0);
    await ctx.page.eval(`(localStorage.removeItem("piayn.pip.geo"), localStorage.removeItem("piayn.pip.size"), dispatchEvent(new StorageEvent("storage", { key: null })), document.getElementById("pip") && !document.getElementById("pip").hidden && document.getElementById("pip-close").click())`);
  } catch {}
}
/**
 * (Stage 4.7v) A page script recording each fetch of GET /changes or /files for PiP's id (a session page's requests,
 * which PiP must never get) in window.__e2ePipHits: the URL, the call path, and the route, the open session, PiP's id
 * as the page knew it and as this browser stored it then ("?": not declared yet, as at the document's start).
 */
const pipTrace = (pip: string) => `(() => {
  if (window.__e2ePipTrace) return;
  window.__e2ePipTrace = true;
  window.__e2ePipHits = [];
  const v = (f) => { try { return f(); } catch { return "?"; } };
  const was = window.fetch;
  window.fetch = function (u, o) {
    try {
      const s = String((u && u.url) || u);
      if (/\\/api\\/sessions\\/${pip}\\/(changes|files)/.test(s)) window.__e2ePipHits.push({ url: s, at: Math.round(performance.now()), hash: location.hash, current: v(() => __piayn.current), pip: v(() => __piayn.pipNow.id), stored: v(() => localStorage.getItem("piayn.pip.id")), shown: v(() => __piayn.pipShown ? 1 : 0), stack: String(new Error().stack).split("\\n").slice(2, 10).map((l) => l.trim()).join(" | ") });
    } catch {}
    return was.apply(this, arguments);
  };
})()`;
/**
 * (Stage 4.7z) A page script that holds every GET /api/pip of a document started while sessionStorage e2e.pipHold is
 * "1", until the step sets window.__e2ePipGo: the page does not know PiP's id (pipNow.id null) for as long as the step
 * wants, the race that opened #<PiP's id> as a page when it met a route (D236). (Stage 9.0a) While sessionStorage
 * e2e.projHold is "1" it holds GET /api/projects too, until window.__e2eProjGo: the boot stops between drawing the
 * lists (the open session's row active) and opening that session (showApp's openSession, whose syncHash writes #<it>).
 */
const pipHold = `(() => {
  if (sessionStorage.getItem("e2e.pipHold") !== "1") return;
  const was = window.fetch;
  window.fetch = function (u, o) {
    const s = String((u && u.url) || u).split("?")[0], self = this, args = arguments;
    if (/\\/api\\/projects$/.test(s) && sessionStorage.getItem("e2e.projHold") === "1") return new Promise((res) => { const t = setInterval(() => { if (window.__e2eProjGo) { clearInterval(t); res(); } }, 10); }).then(() => was.apply(self, args));
    if (!/\\/api\\/pip$/.test(s)) return was.apply(self, args);
    return new Promise((res) => { const t = setInterval(() => { if (window.__e2ePipGo) { clearInterval(t); res(); } }, 10); }).then(() => was.apply(self, args));
  };
})()`;
/**
 * (Stage 10.6az) `passed`: the step under way returned (set at its end; the export at the end of the file clears it
 * before each step's run); `chain`: the step before passed, as each step's run starts.
 */
let passed = false, chain = false;
/**
 * (Stage 10.6az) A later step's start: after a step of this module that passed, with the panel closed and no overlay, a
 * new session in the same document (New, as freshSession's end; the history emptied as there). A new document draws
 * PiP's lazy panel again at its first open, about 0.3 s of it React holding the Suspense boundary's content after its
 * fallback, and the load itself: 0.4-0.5 s a step here, 2-3 times that on the macOS runner. After a failure, or alone
 * (-t), freshSession. Steps that reload on their own (3.3i's #<PiP's id>, 4.7z, 3.6b's head) start with freshSession.
 */
async function nextSession(ctx: E2ECtx): Promise<string> {
  const { page } = ctx;
  if (!chain || !(await page.eval<boolean>(`!!document.getElementById("pip") && ${pipClosed} && ${layers(0)} && !document.getElementById("new").disabled && !matchMedia("(max-width: 899px)").matches`).catch(() => false))) return await freshSession(ctx);
  await pruneHistory(page);
  return await newSession(ctx);
}
/** PiP's id on the fragment server (made by the panel's first open). */
async function pipId(ctx: E2ECtx): Promise<string> {
  const r = await (await fetch(`${ctx.fragSrv.base}/api/pip`)).json() as { id?: string };
  if (!r.id) throw new Error("no PiP yet");
  return r.id;
}
/** One stub tool call in PiP's conversation from the test process (STUB_TOOL), waited for until PiP is idle again. */
async function pipTool(ctx: E2ECtx, id: string, name: string, args: unknown): Promise<void> {
  const base = ctx.fragSrv.base;
  const count = async () => { const s = await (await fetch(`${base}/api/sessions/${id}/state`)).json() as any; return { busy: !!s.busy, n: (s.items ?? []).filter((x: any) => x.type === "tool" && x.name === name && x.status !== "pending" && x.status !== "running").length }; };
  const before = (await count()).n;
  const r = await fetch(`${base}/api/sessions/${id}/messages`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ text: `STUB_TOOL:${name} ${JSON.stringify(args)}`, whenBusy: "followUp" }) });
  expect(r.status).toBe(202);
  for (const until = Date.now() + 15000; Date.now() < until; await Bun.sleep(20)) {
    const c = await count();
    if (!c.busy && c.n > before) return;
  }
  throw new Error(`PiP's ${name} call did not finish`);
}

const steps = [
  {
    name: "pip (Stage 3.3i): the button opens the window on PiP's own stream; answered there, not in the session's log; its #id link opens the session beside it; Esc closes it (no Esc-Esc); Alt+A, the launcher, a reload",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      const a = await freshSession(ctx);
      await page.eval(`document.getElementById("new").click()`);
      await page.until(`/^#\\d+$/.test(location.hash) && location.hash !== "#${a}" && ${shown} === location.hash.slice(1) && ${layers(0)}`, "a second session open");
      const b = await page.eval<string>(`location.hash.slice(1)`);
      await page.until(`document.getElementById("pip-btn") && !document.getElementById("pip-btn").hidden`, "the PiP button");
      // (Stage 9.9a3, F6) the button is hidden in the bar: the session's ⋯ has "Open PiP"
      await page.eval(`(() => { const x = document.getElementById("top-more"); x.focus(); x.click(); })()`);
      await page.until(`!document.getElementById("session-menu").hidden && !document.querySelector('#session-menu [data-act="pip-window"]').hidden`, "the ⋯ menu with the PiP window");
      await page.eval(`document.querySelector('#session-menu [data-act="pip-window"]').click()`);
      await page.until(`${pipOpen} && document.getElementById("pip").dataset.form === "window" && document.querySelector("#pip-log .pip-welcome") && __piayn.App.auxList().some((h) => h.kind === "pip" && h.status === "open") && ${layers(0)}`, "the window, its welcome, its stream");
      expect(await page.eval(`document.getElementById("pip-btn").getAttribute("aria-expanded")`)).toBe("true");
      // a suggestion fills the box; the send button sends what is typed
      await page.eval(`document.querySelector("#pip-log .pip-suggest").click()`);
      expect(await page.eval(`document.getElementById("pip-text").value`)).toBe(await tr(page, "pip.suggest.status"));
      await page.eval(`(() => { ${setValue("#pip-text", `hello pip #${a} [Sess A](#${a})`)}; document.getElementById("pip-send").click(); })()`);
      await page.until(`[...document.querySelectorAll("#pip-log .pip-answer")].some((n) => n.textContent.includes("stub reply: hello pip")) && document.getElementById("pip-text").value === ""`, "PiP's answer in the window");
      // "[its title](#id)" (the form PiP's prompt and tools use) reads as the title, linked; a bare #id as itself
      expect(await page.eval(`[...document.querySelectorAll('#pip-log .pip-answer a.pip-ref[data-sid="${a}"]')].map((n) => n.textContent)`)).toEqual([`#${a}`, "Sess A"]);
      expect(await page.eval(`document.querySelector("#pip-log .pip-answer").textContent.includes("](")`)).toBe(false);
      expect(await page.eval(`[location.hash, document.getElementById("col").textContent.includes("hello pip"), [...document.querySelectorAll("#sessions .s-row")].some((r) => r.textContent.includes("hello pip"))]`)).toEqual([`#${b}`, false, false]);
      // its #a link: session a opens, the window stays
      await page.eval(`document.querySelector('#pip-log .pip-answer a.pip-ref[data-sid="${a}"]').click()`);
      await page.until(`location.hash === "#${a}" && ${shown} === "${a}" && ${pipOpen}`, "session a open beside the window");
      // the main composer's Send and Stop stay reachable beside the window (from 1200px the chat makes room)
      await page.until(`document.body.classList.contains("pip-window") && !document.getElementById("send").hidden && ${reachable("send")}`, "Send not under the window");
      // a's long answer runs; Esc in the window closes it and is not the first press of the main Esc-Esc stop
      // (long enough to be still streaming at the Esc below, which checks Stop is still shown; it is stopped after that)
      await submit(page, "STUB_LONG:3000@400");
      await page.until(`!document.getElementById("stop").hidden && ${reachable("stop")}`, "the session works; Stop not under the window");
      // narrower (900-1199px): the window sits above the composer instead
      await viewport(page, { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false });
      try {
        await page.until(`innerWidth === 1024 && ${pipOpen} && document.getElementById("pip").dataset.form === "window" && ${reachable("stop")}`, "Stop not under the window at 1024px");
      } finally { await viewport(page, null); }
      await page.until(`innerWidth !== 1024 && ${pipOpen}`, "the usual width again");
      await page.eval(`document.getElementById("pip-text").focus()`);
      await page.key("Escape", "Escape", 27);
      await page.until(`${pipClosed} && document.activeElement === document.getElementById("top-more") && !__piayn.App.auxList().length && !document.body.classList.contains("pip-window")`, "the window closed by Esc, the focus on the ⋯ that opened it, its stream closed");
      expect(await page.eval(`[document.getElementById("esc-hint").hidden, document.getElementById("stop").hidden, sessionStorage.getItem("piayn.pip.open")]`)).toEqual([true, false, null]);
      await page.eval(`document.getElementById("stop").click()`);
      await page.until(`document.getElementById("stop").hidden`, "the session stopped");
      // Alt+A opens it and closes it again; the launcher's entry opens it
      await altA(ctx);
      await page.until(`${pipOpen} && document.activeElement === document.getElementById("pip-text")`, "Alt+A opened it");
      await altA(ctx);
      if (MAC) {
        // (Stage 10.6n) on a Mac Option+A types a character in a text box, so it is no shortcut while typing
        // (web/lib/pip-first.ts pipShortcut): the window stays; from outside the box it closes it
        await page.eval(`new Promise((r) => setTimeout(r, 150))`);
        expect(await page.eval<boolean>(`${pipOpen} && document.activeElement === document.getElementById("pip-text")`)).toBe(true);
        await page.eval(`document.activeElement.blur()`);
        await altA(ctx);
      }
      await page.until(pipClosed, "Alt+A closed it");
      await page.eval(`document.getElementById("launch-btn").click()`);
      await page.until(`!document.getElementById("launcher").hidden && ${layers(1)}`, "the launcher");
      const label = await tr(page, "pip.title");
      await page.eval(`[...document.querySelectorAll("#ln-list .ln-opt")].find((li) => li.querySelector(".ln-label").textContent === ${JSON.stringify(label)}).click()`);
      await page.until(`document.getElementById("launcher").hidden && ${layers(0)} && ${pipOpen}`, "opened from the launcher");
      // a reload keeps it open (sessionStorage), on PiP's same conversation
      await page.eval(`window.__e2ePipStale = true`);
      await leave(page);
      await page.until(`!window.__e2ePipStale && document.readyState === "complete" && document.getElementById("pip") && ${pipOpen} && [...document.querySelectorAll("#pip-log .pip-answer")].some((n) => n.textContent.includes("stub reply: hello pip"))`, "open again after the reload");
      await page.eval(`document.getElementById("pip-close").click()`);
      await page.until(`${pipClosed} && sessionStorage.getItem("piayn.pip.open") === null`, "closed by its button");
      expect(page.errors).toEqual([]);
      passed = true;
    },
  },
  {
    name: "pip (Stage 3.3i): Stop and Start fresh in the window; /pip <text>; a session's ⋯ puts its #id in PiP's box; a message PiP sends shows \"via PiP\" in that session",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await nextSession(ctx);
      // (freshSession waits for the core app only: PiP's fragment shows its button once it has read the switch)
      await page.until(`document.getElementById("pip-btn") && !document.getElementById("pip-btn").hidden`, "the PiP button");
      // /pip <text> from the session's composer: the window opens and PiP gets the text
      await submit(page, "/pip hello command");
      await page.until(`${pipOpen} && [...document.querySelectorAll("#pip-log .pip-answer")].some((n) => n.textContent.includes("stub reply: hello command")) && document.getElementById("text").value === "" && !__piayn.pipSending`, "/pip opened the window and sent its text");
      // an answer's long code block: its fold and copy buttons work in the window (not only in the main log)
      const fence = ["code:", "```js", ...Array.from({ length: 60 }, (_, i) => `line ${i}`), "```"].join("\n");
      await page.eval(`(() => { ${setValue("#pip-text", fence)}; document.getElementById("pip-form").requestSubmit(); })()`);
      // (Stage 9.3c) and PiP's send answered: PiP takes no other message while its POST is on its way (the Stop send below)
      await page.until(`document.querySelector("#pip-log .pip-answer .codeblock[data-fold=closed] .cb-fold") && document.getElementById("pip-stop").hidden && !__piayn.pipSending`, "a folded code block in PiP's answer");
      await page.eval(`document.querySelector("#pip-log .codeblock .cb-fold").click()`);
      await page.until(`document.querySelector("#pip-log .codeblock").dataset.fold === "open"`, "unfolded by its button");
      await page.eval(`document.querySelector("#pip-log .codeblock .cb-copy").click()`);
      const copied = [await tr(page, "code.copied"), await tr(page, "code.copyFailed")];
      await page.until(`${JSON.stringify(copied)}.includes(document.querySelector("#pip-log .codeblock .cb-copy span").textContent)`, "its copy button answered");
      // Stop: a long answer in PiP stops (long enough to be still streaming when Stop is pressed, on an idle machine too)
      await page.eval(`(() => { ${setValue("#pip-text", "STUB_LONG:3000@400")}; document.getElementById("pip-form").requestSubmit(); })()`);
      await page.until(`!document.getElementById("pip-stop").hidden && document.querySelector("#pip-log .pip-working")`, "PiP works: Stop and the working row");
      await page.eval(`document.getElementById("pip-stop").click()`);
      await page.until(`document.getElementById("pip-stop").hidden && !document.querySelector("#pip-log .pip-working")`, "PiP stopped");
      // Start fresh: a confirmation, then PiP's context is new (its note says so). The reset note itself is waited for, not
      // a count of notes: the panel shows the active transcript, so after the reset only that note is left, and the
      // stopped answer's "Stopped." note (there or not when the count was read, as far as the answer had got under the
      // machine's load) is gone with the old context.
      const resetNotes = `[...document.querySelectorAll("#pip-log .pip-note")].filter((n) => n.textContent === ${JSON.stringify(await tr(page, "note.reset"))}).length`;
      expect(await page.eval<number>(resetNotes)).toBe(0);
      await page.eval(`document.getElementById("pip-fresh").click()`);
      await page.until(`!document.getElementById("confirm").hidden`, "the confirmation");
      await page.eval(`document.getElementById("cf-ok").click()`);
      await page.until(`document.getElementById("confirm").hidden && ${resetNotes} === 1 && ${pipOpen}`, "a new context");
      // a session's ⋯ → Ask PiP about this: its #id in PiP's box, the focus there
      await page.eval(setValue("#pip-text", ""));
      await page.eval(`document.querySelector('#sessions .s-row.active .s-more').click()`);
      await page.until(`!document.getElementById("session-menu").hidden && document.querySelector('#session-menu [data-act="pip"]') && !document.querySelector('#session-menu [data-act="pip"]').hidden`, "the session menu's PiP entry");
      await page.eval(`document.querySelector('#session-menu [data-act="pip"]').click()`);
      await page.until(`document.getElementById("session-menu").hidden && ${layers(0)} && document.getElementById("pip-text").value === "#${sid} " && document.activeElement === document.getElementById("pip-text")`, "its #id in PiP's box");
      // PiP reads the session and sends it a message (from the test process): "via PiP" over its bubble there
      const pip = await pipId(ctx);
      await pipTool(ctx, pip, "session_read", { session: sid });
      await pipTool(ctx, pip, "session_send", { session: sid, message: "from pip" });
      await page.until(`[...document.querySelectorAll("#col .msg-user")].some((n) => n.querySelector(":scope > .pip-via") && n.querySelector(":scope > .bubble") && n.querySelector(":scope > .bubble").textContent === "from pip")`, "the message PiP sent, marked");
      expect(await page.eval(`document.querySelector("#col .msg-user .pip-via").textContent`)).toBe(await tr(page, "pip.via"));
      expect(await page.eval(`document.querySelectorAll("#col .pip-via").length`)).toBe(1); // (the owner's own messages have none)
      await page.eval(`document.getElementById("pip-close").click()`);
      await page.until(pipClosed, "closed");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "pip (Stage 3.3i): #<PiP's id> opens the panel, not a page; on a phone a bottom sheet that Back and its scrim close; the switch off hides the button and closes the panel",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      const pip = await pipId(ctx);
      // (Stage 4.7v) seen once under load (4.7u), not since: 409s of GET /changes and /files for PiP's id (a page's
      // requests), then this step's and the next ones' page.errors. Every such request is recorded with its call path
      // and what the page knew then (in this document and in the reloaded one), and said when the step fails.
      const { identifier } = await page.send("Page.addScriptToEvaluateOnNewDocument", { source: pipTrace(pip) }) as { identifier: string };
      await page.eval(pipTrace(pip));
      try {
        // a reload on #<PiP's id> (this browser knows it): the panel, no page — and none of a page's requests (a 409 from
        // GET /changes would be a page error)
        await page.eval(`history.replaceState(history.state, "", "#${pip}"), window.__e2ePipStale = true`);
        await leave(page);
        await page.until(`!window.__e2ePipStale && document.readyState === "complete" && document.getElementById("pip") && ${pipOpen} && location.hash !== "#${pip}" && ${shown} !== "${pip}"`, "the panel after a reload on PiP's id");
        await page.eval(`document.getElementById("pip-close").click()`);
        await page.until(pipClosed, "closed");
        await page.eval(`location.hash = "#${pip}"`);
        await page.until(`${pipOpen} && location.hash !== "#${pip}" && ${shown} !== "${pip}" && !document.getElementById("col").textContent.includes("hello pip")`, "the panel instead of PiP's page"); // (!== : a session #171 holds PiP's "17")
        await page.eval(`document.getElementById("pip-close").click()`);
        await page.until(pipClosed, "closed");
        await page.eval(`location.hash = "#${sid}"`);
        await page.until(`${shown} === "${sid}"`, "back in the session");
        // a phone: the bottom sheet over a scrim, a Back entry of its own
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        try {
          await page.until(`matchMedia("(max-width: 899px)").matches`, "a phone's width");
          await page.eval(`document.getElementById("pip-btn").click()`);
          await page.until(`${pipOpen} && document.getElementById("pip").dataset.form === "sheet" && !document.getElementById("pip-scrim").hidden && ${layers(1)}`, "the sheet");
          const r = await page.eval<number[]>(`(() => { const b = document.getElementById("pip").getBoundingClientRect(); return [b.left, Math.round(b.right), document.documentElement.scrollWidth]; })()`);
          expect(r).toEqual([0, 390, 390]);
          await page.eval(`history.back()`);
          await page.until(`${pipClosed} && document.getElementById("pip-scrim").hidden && ${layers(0)} && ${shown} === "${sid}"`, "Back closed the sheet, the session stays");
          await page.eval(`document.getElementById("pip-btn").click()`);
          await page.until(`${pipOpen} && ${layers(1)}`, "the sheet again");
          await page.eval(`document.getElementById("pip-scrim").click()`);
          await page.until(`${pipClosed} && ${layers(0)}`, "its scrim closed it");
        } finally { await viewport(page, null); }
        await page.until(`!matchMedia("(max-width: 899px)").matches`, "the desktop width again");
        // the switch off: the panel closes and the button goes; on (its default) again: the button is back
        await page.eval(`document.getElementById("pip-btn").click()`);
        await page.until(pipOpen, "open");
        expect(await postFromPage(page, "/api/extensions", { id: "pip", on: false })).toBe(200);
        await page.until(`${pipClosed} && document.getElementById("pip-btn").hidden && sessionStorage.getItem("piayn.pip.open") === null`, "the switch off: no panel, no button");
        expect(await postFromPage(page, "/api/extensions", { id: "pip", on: null })).toBe(200);
        await page.until(`!document.getElementById("pip-btn").hidden && ${pipClosed}`, "the switch at its default (on): the button again");
        expect(page.errors).toEqual([]);
      } catch (e) {
        const hits = await page.eval<string>(`JSON.stringify(window.__e2ePipHits || null)`).catch((x) => `failed: ${String(x)}`);
        throw new Error(`${(e as Error).message}\n  a page's requests for PiP's id (#${pip}): ${hits}`);
      } finally { await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier }); }
    },
  },
  {
    name: "pip (Stage 4.7z): #<PiP's id> while the page does not know PiP's id (none stored, GET /api/pip held): no page and none of its requests; the panel once PiP's state is known",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      const pip = await pipId(ctx);
      // the races that opened PiP as a page (4.7u's one 409, D236), forced: GET /api/pip held by pipHold, so the page does
      // not know PiP's id when a route names it; before 4.7z both opened a page (GET /changes and /files: 409)
      const ids: string[] = [];
      for (const source of [pipTrace(pip), pipHold]) ids.push(((await page.send("Page.addScriptToEvaluateOnNewDocument", { source })) as { identifier: string }).identifier);
      const hits = `JSON.stringify(window.__e2ePipHits)`;
      try {
        // (1) a reload on #<PiP's id> in a browser that has not stored it (another device, cleared storage; a stale id
        // is the same): its /state says it is PiP, so the newest session opens instead and the panel waits for PiP's state
        await page.eval(`sessionStorage.setItem("e2e.pipHold", "1"), localStorage.removeItem("piayn.pip.id"), history.replaceState(history.state, "", "#${pip}"), window.__e2ePipStale = true`);
        await leave(page);
        await page.until(`!window.__e2ePipStale && document.readyState === "complete" && window.__e2ePipHits && location.hash === "#${sid}" && ${shown} === "${sid}" && __piayn.pipNow.id === null`, "the newest session open instead, PiP's id still unknown");
        expect(await page.eval<string>(hits)).toBe("[]");
        expect(await page.eval(`[!!document.getElementById("pip") && !document.getElementById("pip").hidden, sessionStorage.getItem("piayn.pip.open")]`)).toEqual([false, "1"]);
        await page.eval(`window.__e2ePipGo = true`);
        await page.until(`document.getElementById("pip") && ${pipOpen} && __piayn.pipNow.id === "${pip}" && localStorage.getItem("piayn.pip.id") === "${pip}" && location.hash === "#${sid}"`, "the panel once GET /api/pip answered");
        await page.eval(`document.getElementById("pip-close").click()`);
        await page.until(pipClosed, "closed");
        // (2) a hash change to #<PiP's id> before GET /api/pip has answered (pipRoute does not know the id yet)
        // (Stage 9.0a) the session's row shows active before the boot has opened it (the lists drawn, GET /api/projects
        // still on its way: held here, as a loaded machine delays it); a hash change then is undone by the boot's own
        // open (its syncHash writes #<sid> again, so the route's check finds the hash moved: "stale", no panel asked
        // for). So the step changes the hash once the boot has opened the session: its stream's first state.
        await page.eval(`window.__e2ePipStale = true, sessionStorage.setItem("e2e.projHold", "1")`);
        await leave(page);
        await page.until(`!window.__e2ePipStale && document.readyState === "complete" && window.__e2ePipHits && ${shown} === "${sid}" && __piayn.pipNow.id === null`, "the session's row again, PiP's id unknown");
        expect(await page.eval(`__piayn.lastState`)).toBeNull(); // (not opened yet: the boot waits for the projects)
        await page.eval(`sessionStorage.removeItem("e2e.projHold"), window.__e2eProjGo = true`);
        await page.until(`__piayn.lastState !== null && location.hash === "#${sid}" && ${shown} === "${sid}" && __piayn.pipNow.id === null`, "the session open again (its stream's state), PiP's id unknown");
        await page.eval(`location.hash = "#${pip}"`);
        await page.until(`location.hash === "#${sid}" && sessionStorage.getItem("piayn.pip.open") === "1"`, "the address back, the panel asked for");
        expect(await page.eval<string>(`[${shown}, __piayn.current, ${hits}].join(" ")`)).toBe(`${sid} ${sid} []`);
        await page.eval(`window.__e2ePipGo = true`);
        await page.until(`document.getElementById("pip") && ${pipOpen} && __piayn.pipNow.id === "${pip}" && location.hash === "#${sid}" && ${shown} === "${sid}"`, "the panel beside the session");
        expect(await page.eval<string>(hits)).toBe("[]");
        await page.eval(`document.getElementById("pip-close").click()`);
        await page.until(pipClosed, "closed");
        expect(page.errors).toEqual([]);
      } catch (e) {
        const h = await page.eval<string>(`JSON.stringify(window.__e2ePipHits || null)`).catch((x) => `failed: ${String(x)}`);
        throw new Error(`${(e as Error).message}\n  a page's requests for PiP's id (#${pip}): ${h}`);
      } finally {
        for (const identifier of ids) await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier }).catch(() => {});
        // (a failure leaves no hold, no panel and no reopen-on-load for the next steps)
        await page.eval(`sessionStorage.removeItem("e2e.pipHold"), sessionStorage.removeItem("e2e.projHold"), window.__e2ePipGo = true, window.__e2eProjGo = true, document.getElementById("pip") && !document.getElementById("pip").hidden && document.getElementById("pip-close").click(), sessionStorage.removeItem("piayn.pip.open")`).catch(() => {});
      }
    },
  },
  {
    name: "pip (Stage 3.6b): the head moves the window, its edges resize it in px (docked: the free sides; capped: the stored size kept), a double click on the head or the dock button puts it back, one on the grip the default size; 3.4n's steps migrated; remembered across a reload; clamped under the top bar; Send and Stop clear while docked",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.until(`document.getElementById("pip-btn") && !document.getElementById("pip-btn").hidden`, "the PiP button"); // (alone with -t, the step can start on a loading page)
      try {
        expect(await page.eval(geoNow)).toEqual([null, null, null]); // (the default: docked, nothing stored)
        const pad = () => page.eval<string>(`getComputedStyle(document.querySelector(".main > .composer-wrap")).paddingRight`);
        const padClosed = await pad();
        // 3.4n's stepped size in this browser (7 and 8: 600 x 680): moved to the new key at the load, the old one gone
        await page.eval(`localStorage.setItem("piayn.pip.size", '{"w":7,"h":8}'), window.__e2ePipStale = true`);
        await leave(page);
        await page.until(`!window.__e2ePipStale && document.readyState === "complete" && document.getElementById("pip-btn") && !document.getElementById("pip-btn").hidden`, "the page again");
        expect(await page.eval(`[localStorage.getItem("piayn.pip.geo"), localStorage.getItem("piayn.pip.size")]`)).toEqual(['{"w":600,"h":680}', null]);
        expect((await page.eval<unknown[]>(geoNow)).slice(0, 2)).toEqual([null, null]);
        await page.eval(`document.getElementById("pip-btn").click()`);
        await page.until(`${pipOpen} && document.getElementById("pip").dataset.form === "window" && document.getElementById("pip-grip").getClientRects().length`, "the window and its grip");
        const [iw, ih] = await page.eval<number[]>(`[innerWidth, innerHeight]`);
        const cap = pipMax(iw);
        expect((await rectOf(ctx, "pip"))[2]).toBe(Math.min(600, cap));
        expect(await page.eval(`[document.getElementById("pip-grip").getAttribute("aria-label"), document.getElementById("pip-grip").title]`)).toEqual([await tr(page, "pip.resize"), await tr(page, "pip.resizeHelp")]);
        // docked: only the free sides' strips (left, top) and the grip; no dock button
        expect(await page.eval(`["#pip-dock", ...["s", "e", "ne", "se", "sw", "n", "w"].map((k) => '.pip-edge[data-edge="' + k + '"]')].map((s) => document.querySelector(s).getClientRects().length)`)).toEqual([0, 0, 0, 0, 0, 0, 1, 1]);
        // narrower than 1200px an empty session's composer sits higher (18vh under it): the window rises above it, the
        // whole composer (its textarea and Send) clear; a wider screen: the stored 600px fits beside the main column
        // (Stage 10.6ba: from one size to the next, the window's own size once after the last; before, back to it between)
        try {
          for (const [w, h] of [[1024, 768], [1100, 1100], [1600, 900]]) {
            await viewport(page, { width: w, height: h, deviceScaleFactor: 1, mobile: false });
            await page.until(`innerWidth === ${w} && innerHeight === ${h} && ${w < 1200 ? `document.documentElement.dataset.view === "empty" && ` : ""}${pipOpen} && ${reachable("send")} && ${reachable("text")}`, `Send and the textarea reachable at ${w} x ${h}`);
            const [p, f] = [await rectOf(ctx, "pip"), await rectOf(ctx, "form")];
            expect(p[2]).toBe(600);
            if (w < 1200) expect(p[1]! + p[3]!).toBeLessThanOrEqual(f[1]!); // (the window ends above the composer)
          }
        } finally { await viewport(page, null); }
        await page.until(`innerWidth === ${iw} && ${pipOpen}`, "the usual width again");
        await page.until(`!document.getElementById("send").hidden && ${reachable("send")}`, "Send not under the docked window");
        await submit(page, "STUB_LONG:3000@400"); // (stopped below: long enough to be still streaming then)
        await page.until(`!document.getElementById("stop").hidden && ${reachable("stop")}`, "Stop not under the docked window");
        await page.eval(`document.getElementById("stop").click()`);
        await page.until(`document.getElementById("stop").hidden`, "the session stopped");
        // the cap (480 at 1280): widening the left strip keeps the stored 600, narrowing it starts from the drawn 480
        expect(cap).toBeLessThan(600);
        await drag(ctx, await centre(ctx, '.pip-edge[data-edge="w"]'), [-60, 0]);
        expect([await page.eval(`localStorage.getItem("piayn.pip.geo")`), (await rectOf(ctx, "pip"))[2]]).toEqual(['{"w":600,"h":680}', cap]);
        await drag(ctx, await centre(ctx, '.pip-edge[data-edge="w"]'), [cap - 440, 0]);
        await page.until(`localStorage.getItem("piayn.pip.geo") === '{"w":440,"h":680}'`, "the drawn width less the drag");
        expect((await rectOf(ctx, "pip"))[2]).toBe(440);
        expect(await page.eval(`document.body.dataset.pipAx ?? null`)).toBeNull();
        await page.until(reachable("send"), "Send clear of the docked window");
        if (iw >= 1200) expect(await pad()).toBe(`${440 + 16 + 12}px`);
        const padDocked = await pad();
        // the head: 10px does not take a docked window from its place (24px); a press on its buttons is no drag
        await drag(ctx, await centre(ctx, "#pip-title"), [10, 0], 2);
        expect(await page.eval(geoNow)).toEqual([null, null, '{"w":440,"h":680}']);
        const [left0, top0, , h0] = await rectOf(ctx, "pip");
        const fresh = await centre(ctx, "#pip-fresh");
        await mouse(ctx, "mousePressed", fresh[0], fresh[1]);
        await mouse(ctx, "mouseMoved", fresh[0] - 25, fresh[1]);
        await mouse(ctx, "mouseMoved", fresh[0] - 50, fresh[1]);
        expect(await page.eval(`document.body.classList.contains("pip-dragging")`)).toBe(false);
        await mouse(ctx, "mouseReleased", fresh[0] - 50, fresh[1]);
        expect(await rectOf(ctx, "pip")).toEqual([left0!, top0!, 440, h0!]);
        expect(await page.eval(`document.getElementById("confirm").hidden && ${layers(0)}`)).toBe(true);
        // dragged by its head: the main column keeps its room until the drop, then the window floats and the room goes
        // (10 moves, as the other drags: the window follows the pointer's distance from the press, geo.ts move; Stage
        // 10.6ba, before 30 — each a CDP round trip, about a frame)
        await drag(ctx, await centre(ctx, "#pip-title"), [-300, -150], 10, async () => {
          expect(await page.eval(`["pip-dragging", "pip-hold"].map((c) => document.body.classList.contains(c))`)).toEqual([true, true]);
          expect(await pad()).toBe(padDocked);
        });
        await page.until(`document.body.dataset.pipAx && !document.body.classList.contains("pip-dragging")`, "floating");
        const moved = await rectOf(ctx, "pip");
        expect(moved.map((v, i) => Math.abs(v - [left0! - 300, Math.max(52, top0! - 150), 440, h0!][i]!) <= 1)).toEqual([true, true, true, true]);
        await page.until(`getComputedStyle(document.querySelector(".main > .composer-wrap")).paddingRight === ${JSON.stringify(padClosed)}`, "no room kept beside a floating window");
        expect(await page.eval(`document.getElementById("pip-dock").getClientRects().length`)).toBe(1);
        // its bottom-right corner: wider and taller, its top-left corner in place
        await drag(ctx, await centre(ctx, '.pip-edge[data-edge="se"]'), [80, 40], 10, async () => {
          // (a floating window's drag holds no room for it: the column stays as with the panel closed)
          expect(await page.eval(`["pip-dragging", "pip-hold"].map((c) => document.body.classList.contains(c))`)).toEqual([true, false]);
          expect(await pad()).toBe(padClosed);
        });
        const grown = await rectOf(ctx, "pip");
        expect(grown).toEqual([moved[0]!, moved[1]!, 520, h0! + 40]);
        const stored = await page.eval<unknown[]>(geoNow);
        // a reload: the same place and size from the load on
        await page.eval(`window.__e2ePipStale = true`);
        await leave(page);
        await page.until(`!window.__e2ePipStale && document.readyState === "complete" && document.getElementById("pip") && ${pipOpen}`, "open again after the reload");
        expect(await page.eval(geoNow)).toEqual(stored);
        expect(await rectOf(ctx, "pip")).toEqual(grown);
        // smaller screens: inside them, under the top bar (its head reachable); the stored values stay
        // (Stage 10.6ba: as above, the window's own size once after the last)
        try {
          for (const [w, h] of [[1024, 768], [920, 600], [1280, 400]]) {
            await viewport(page, { width: w, height: h, deviceScaleFactor: 1, mobile: false });
            await page.until(`innerWidth === ${w} && innerHeight === ${h} && ${pipOpen}`, `${w} x ${h}`);
            const [l, t, rw, rh] = await rectOf(ctx, "pip");
            expect([w, h, l! >= 8, t! >= 52, l! + rw! <= w - 8, t! + rh! <= h - 8]).toEqual([w, h, true, true, true, true]);
            expect(await page.eval(geoNow)).toEqual(stored);
          }
        } finally { await viewport(page, null); }
        await page.until(`innerWidth === ${iw} && innerHeight === ${ih} && ${pipOpen}`, "the usual size again");
        expect(await rectOf(ctx, "pip")).toEqual(grown);
        // a real double click on its head: back in place, the size kept (the head's capture lets the dblclick through)
        const title = await centre(ctx, "#pip-title");
        for (const n of [1, 2]) { await mouse(ctx, "mousePressed", title[0], title[1], n); await mouse(ctx, "mouseReleased", title[0], title[1], n); }
        await page.until(`!document.body.dataset.pipAx && localStorage.getItem("piayn.pip.geo") === '{"w":520,"h":720}'`, "docked, the size kept");
        await page.until(reachable("send"), "Send clear again");
        // moved again, then the dock button: the same
        await drag(ctx, await centre(ctx, "#pip-title"), [-200, -100], 10);
        await page.until(`document.body.dataset.pipAx && !document.body.classList.contains("pip-dragging")`, "floating again");
        const sized = await page.eval<string>(`JSON.stringify((({ w, h }) => ({ w, h }))(JSON.parse(localStorage.getItem("piayn.pip.geo"))))`);
        const dock = await centre(ctx, "#pip-dock");
        await mouse(ctx, "mousePressed", dock[0], dock[1]);
        await mouse(ctx, "mouseReleased", dock[0], dock[1]);
        await page.until(`!document.body.dataset.pipAx && localStorage.getItem("piayn.pip.geo") === ${JSON.stringify(sized)}`, "the dock button put it back");
        expect(await page.eval(`document.activeElement === document.getElementById("pip-grip")`)).toBe(true); // (the hidden button's focus: on the grip, not <body>)
        expect(await page.eval(`document.getElementById("pip-dock").getClientRects().length`)).toBe(0);
        // a real double click on the grip: the default size, nothing stored
        const grip = await centre(ctx, "#pip-grip");
        for (const n of [1, 2]) { await mouse(ctx, "mousePressed", grip[0], grip[1], n); await mouse(ctx, "mouseReleased", grip[0], grip[1], n); }
        await page.until(`localStorage.getItem("piayn.pip.geo") === null`, "the default size");
        expect((await rectOf(ctx, "pip"))[2]).toBe(Math.min(400, cap));
        await page.eval(`document.getElementById("pip-close").click()`);
        await page.until(pipClosed, "closed");
        expect(page.errors).toEqual([]); // (also no CSP report: a blocked inline style is logged as a page error)
      } finally { await geoReset(ctx); }
    },
  },
  {
    name: "pip (Stage 3.6b): the grip's keys move the free edge (arrows), move it (Shift+arrows) and reset it (Home); Esc during a drag cancels it and keeps the panel; another tab's change and clear; the phone's sheet ignores it",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      await nextSession(ctx);
      try {
        await page.until(`document.getElementById("pip-btn") && !document.getElementById("pip-btn").hidden`, "the PiP button");
        await page.eval(`document.getElementById("pip-btn").click()`);
        await page.until(`${pipOpen} && document.getElementById("pip").dataset.form === "window"`, "the window");
        const geo = () => page.eval<string | null>(`localStorage.getItem("piayn.pip.geo")`);
        const other = (v: string | null) => page.eval(`(${v === null ? `localStorage.removeItem("piayn.pip.geo")` : `localStorage.setItem("piayn.pip.geo", ${JSON.stringify(v)})`}, dispatchEvent(new StorageEvent("storage", { key: ${v === null ? "null" : `"piayn.pip.geo"`} })))`);
        // the arrows on the grip move its free edge: docked, the left and the top one
        await page.eval(`document.getElementById("pip-grip").focus()`);
        await page.key("ArrowLeft", "ArrowLeft", 37);
        expect(await geo()).toBe('{"w":420}');
        await page.key("ArrowUp", "ArrowUp", 38);
        expect([await geo(), await page.eval(`document.body.dataset.pipAx ?? null`)]).toEqual(['{"w":420,"h":620}', null]);
        // Shift+arrow moves it: floating where it was drawn
        const before = await rectOf(ctx, "pip");
        await shiftKey(ctx, "ArrowUp", 38);
        expect(await page.eval(`[document.body.dataset.pipAx, document.body.dataset.pipAy]`)).toEqual(["r", "b"]);
        expect(await rectOf(ctx, "pip")).toEqual([before[0]!, before[1]! - 20, before[2]!, before[3]!]);
        // another tab moved it (its storage event): followed at once; the arrows then move the right and bottom edges
        await other('{"w":500,"h":500,"x":40,"y":80,"ax":"l","ay":"t"}');
        expect(await rectOf(ctx, "pip")).toEqual([40, 80, 500, 500]);
        await page.key("ArrowRight", "ArrowRight", 39);
        expect(await rectOf(ctx, "pip")).toEqual([40, 80, 520, 500]);
        await page.key("ArrowDown", "ArrowDown", 40);
        expect(await rectOf(ctx, "pip")).toEqual([40, 80, 520, 520]);
        await page.key("ArrowLeft", "ArrowLeft", 37);
        expect(await rectOf(ctx, "pip")).toEqual([40, 80, 500, 520]);
        // Esc during a drag: back where it was, nothing stored, the panel stays; the release after it changes nothing
        const kept = await geo();
        const t = await centre(ctx, "#pip-title");
        await mouse(ctx, "mousePressed", t[0], t[1]);
        for (let i = 1; i <= 5; i++) await mouse(ctx, "mouseMoved", t[0] + i * 20, t[1] + i * 20);
        await page.until(`document.body.classList.contains("pip-dragging")`, "dragging");
        await page.key("Escape", "Escape", 27);
        await page.until(`!document.body.classList.contains("pip-dragging")`, "the drag called off");
        expect([await rectOf(ctx, "pip"), await page.eval(pipOpen), await geo()]).toEqual([[40, 80, 500, 520], true, kept]);
        await mouse(ctx, "mouseReleased", t[0] + 100, t[1] + 100);
        expect([await rectOf(ctx, "pip"), await geo()]).toEqual([[40, 80, 500, 520], kept]);
        // the other tab cleared its storage (key null): docked at the default
        await other(null);
        await page.until(`!document.body.dataset.pipAx`, "docked");
        expect((await rectOf(ctx, "pip"))[2]).toBe(400);
        // Home on the grip: size and place back to the default, the key gone
        await other('{"w":500,"h":500,"x":40,"y":80,"ax":"l","ay":"t"}');
        await page.eval(`document.getElementById("pip-grip").focus()`);
        await page.key("Home", "Home", 36);
        expect([await geo(), await page.eval(`document.body.dataset.pipAx ?? null`)]).toEqual([null, null]);
        // the phone's sheet: full width, no handles, a drag and a double click on its head change nothing
        await other('{"w":500,"h":500,"x":40,"y":80,"ax":"l","ay":"t"}');
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        try {
          await page.until(`matchMedia("(max-width: 899px)").matches && ${pipClosed}`, "a phone's width (the window closed)");
          await page.eval(`document.getElementById("pip-btn").click()`);
          await page.until(`${pipOpen} && document.getElementById("pip").dataset.form === "sheet" && ${layers(1)}`, "the sheet");
          expect(await page.eval(`[Math.round(document.getElementById("pip").getBoundingClientRect().width), document.documentElement.scrollWidth, ...["#pip-grip", "#pip-dock", ".pip-edge"].map((s) => [...document.querySelectorAll(s)].reduce((n, x) => n + x.getClientRects().length, 0))]`)).toEqual([390, 390, 0, 0, 0]);
          const sheet = await rectOf(ctx, "pip");
          const head = await centre(ctx, "#pip-title");
          await drag(ctx, head, [-100, -100]);
          for (const n of [1, 2]) { await mouse(ctx, "mousePressed", head[0], head[1], n); await mouse(ctx, "mouseReleased", head[0], head[1], n); }
          expect([await rectOf(ctx, "pip"), await geo()]).toEqual([sheet, '{"w":500,"h":500,"x":40,"y":80,"ax":"l","ay":"t"}']);
          await page.eval(`history.back()`);
          await page.until(`${pipClosed} && ${layers(0)}`, "Back closed the sheet");
        } finally { await viewport(page, null); }
        await page.until(`!matchMedia("(max-width: 899px)").matches`, "the desktop width again");
        // the module leaves the default: nothing stored, docked, the panel closed
        await other(null);
        expect(await page.eval(geoNow)).toEqual([null, null, null]);
        expect(await page.eval(pipClosed)).toBe(true);
        expect(page.errors).toEqual([]);
      } finally { await geoReset(ctx); }
    },
  },
  {
    name: "pip (Stage 3.4o): PiP's model chip opens its own menu in the panel: a thinking level picks PiP's model (its GET /model says so), Esc and a click outside close the menu only, Follow the default; the phone's sheet",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      await nextSession(ctx);
      await page.until(`document.getElementById("pip-btn") && !document.getElementById("pip-btn").hidden`, "the PiP button");
      await page.eval(`document.getElementById("pip-btn").click()`);
      await page.until(`${pipOpen} && document.getElementById("pip").dataset.form === "window"`, "the window");
      const pip = await pipId(ctx), base = ctx.fragSrv.base;
      const model = async () => await (await fetch(`${base}/api/sessions/${pip}/model`)).json() as any;
      // (PiP follows the default: from the test process, with the origin the server asks of a POST)
      expect((await fetch(`${base}/api/sessions/${pip}/model`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ follow: true }) })).status).toBe(200);
      const before = await model();
      const ref = `${before.model.provider}/${before.model.modelId}`;
      const following = `${await tr(page, "pip.model", { model: ref })} · ${await tr(page, "model.following")}`;
      await page.until(`!document.getElementById("pip-model").hidden && document.getElementById("pip-model").title === ${JSON.stringify(following)} && !document.getElementById("pip-model").classList.contains("own")`, "PiP's model chip, following the default");
      const chip = await page.eval<number[]>(`(() => { const c = document.getElementById("pip-model").getBoundingClientRect(), p = document.getElementById("pip").getBoundingClientRect(), f = document.getElementById("pip-form").getBoundingClientRect(); return [c.left >= p.left, c.right <= p.right, c.top >= f.bottom, c.bottom <= p.bottom].map(Number); })()`);
      expect(chip).toEqual([1, 1, 1, 1]); // (in the foot under PiP's box)
      // its menu: inside the panel, above the chip, PiP following the default chosen; the arrows move between options
      await page.eval(`document.getElementById("pip-model").click()`);
      await page.until(`!document.getElementById("pip-model-menu").hidden && document.querySelector('#pip-model-list .pip-model-opt[data-key="${ref}"]') && document.getElementById("pip-model").getAttribute("aria-expanded") === "true"`, "PiP's model menu with the models");
      expect(await page.eval(`document.querySelector("#pip-model-list .pip-model-opt[data-follow]").getAttribute("aria-selected")`)).toBe("true");
      const inside = `(() => { const m = document.getElementById("pip-model-menu").getBoundingClientRect(), p = document.getElementById("pip").getBoundingClientRect(), c = document.getElementById("pip-model").getBoundingClientRect(), n = document.elementFromPoint(m.left + m.width / 2, m.top + Math.min(16, m.height / 2)); return [m.left >= p.left, m.right <= p.right, m.top >= p.top, m.bottom <= c.top, !!n && !!n.closest("#pip-model-menu")].map(Number); })()`;
      expect(await page.eval(inside)).toEqual([1, 1, 1, 1, 1]);
      await page.eval(`document.querySelector("#pip-model-list .pip-model-opt").focus()`);
      await page.key("ArrowDown", "ArrowDown", 40);
      expect(await page.eval(`document.activeElement === document.querySelectorAll("#pip-model-list .pip-model-opt")[1]`)).toBe(true);
      // a thinking level of the model PiP uses: PiP's own model at that level, the menu stays
      const lv = await page.eval<string>(`[...document.querySelectorAll("#pip-model-list .pip-model-level")].map((b) => b.dataset.level).filter((l) => l !== "off" && l !== ${JSON.stringify(before.thinkingLevel)}).pop() || ""`);
      expect(lv).not.toBe("");
      await page.eval(`document.querySelector('#pip-model-list .pip-model-level[data-level="${lv}"]').click()`);
      await page.until(`document.querySelector('#pip-model-list .pip-model-level[data-level="${lv}"]').getAttribute("aria-pressed") === "true" && document.querySelector('#pip-model-list .pip-model-opt[data-key="${ref}"]').getAttribute("aria-selected") === "true" && !document.getElementById("pip-model-menu").hidden`, "PiP's own model at that level");
      const own = await model();
      expect([own.modelSet, own.thinkingLevel, own.model]).toEqual([true, lv, before.model]);
      const levelText = lv; // (a level shows as its id in every language: Stage 3.6k)
      await page.until(`document.getElementById("pip-model").classList.contains("own") && !document.querySelector("#pip-model .pip-model-lv").hidden && document.querySelector("#pip-model .pip-model-lv").textContent === ${JSON.stringify(levelText)}`, "the chip: PiP's own model, its level");
      // Esc in the menu: the menu closes, the panel stays, the focus on the chip; Esc there again closes the panel
      await page.eval(`document.querySelector("#pip-model-list .pip-model-opt").focus()`);
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("pip-model-menu").hidden && ${pipOpen} && document.activeElement === document.getElementById("pip-model") && document.getElementById("esc-hint").hidden`, "Esc closed the menu only");
      // a click outside the menu (PiP's title) closes it; the panel stays
      await page.eval(`document.getElementById("pip-model").click()`);
      await page.until(`!document.getElementById("pip-model-menu").hidden`, "the menu again");
      const t = await rectOf(ctx, "pip-title");
      await mouse(ctx, "mousePressed", t[0]! + t[2]! / 2, t[1]! + t[3]! / 2);
      await mouse(ctx, "mouseReleased", t[0]! + t[2]! / 2, t[1]! + t[3]! / 2);
      await page.until(`document.getElementById("pip-model-menu").hidden && ${pipOpen}`, "a click outside closed the menu");
      // Follow the default: the menu closes, PiP follows again
      await page.eval(`document.getElementById("pip-model").click()`);
      await page.until(`!document.getElementById("pip-model-menu").hidden`, "the menu again");
      await page.eval(`document.querySelector("#pip-model-list .pip-model-opt[data-follow]").click()`);
      await page.until(`document.getElementById("pip-model-menu").hidden && !document.getElementById("pip-model").classList.contains("own") && document.activeElement === document.getElementById("pip-model")`, "following the default again");
      expect((await model()).modelSet).toBe(false);
      // the default changing under a following PiP (elsewhere: here from the test process): PiP's own state stays the
      // same until it runs, yet its chip follows once this tab reads /api/me again (a focus's catch-up), no menu opened
      const lvNow = `(() => { const l = document.querySelector("#pip-model .pip-model-lv"); return l.hidden ? "" : l.textContent; })()`;
      const lvBefore = await page.eval<string>(lvNow);
      const setDefault = async (body: unknown) => expect((await fetch(`${base}/api/models/default`, { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify(body) })).status).toBe(200);
      await setDefault({ provider: before.model.provider, modelId: before.model.modelId, thinkingLevel: lv });
      await page.eval(`dispatchEvent(new Event("focus"))`);
      await page.until(`${lvNow} === ${JSON.stringify(levelText)} && !document.getElementById("pip-model").classList.contains("own") && document.getElementById("pip-model-menu").hidden`, "PiP's chip: the new default's level");
      await setDefault({ model: null }); // (back to the automatic default: nothing but a sign-in saves one here)
      await page.eval(`dispatchEvent(new Event("focus"))`);
      await page.until(`${lvNow} === ${JSON.stringify(lvBefore)}`, "PiP's chip: the default as it was");
      expect((await model()).thinkingLevel).toBe(before.thinkingLevel);
      // (Stage 7.9a) a read of PiP's model that saw a newer default than this tab's last /api/me (here pipModelLoad by
      // hand; under load, the stream's state after Follow the default came late, after the default changed): the
      // default going back before the tab's next /api/me leaves its sig as it was, yet that /api/me reads PiP's again
      await setDefault({ provider: before.model.provider, modelId: before.model.modelId, thinkingLevel: lv });
      await page.eval(`__piayn.pipModelLoad()`);
      await page.until(`${lvNow} === ${JSON.stringify(levelText)} && !document.getElementById("pip-model").classList.contains("own")`, "PiP's chip: a read ahead of the tab's /api/me");
      await setDefault({ model: null });
      await page.eval(`dispatchEvent(new Event("focus"))`);
      await page.until(`${lvNow} === ${JSON.stringify(lvBefore)}`, "PiP's chip: the default as it was, after a read ahead of /api/me");
      // Tab out of the menu through the chip (Shift+Tab from its first option, then on) closes it
      await page.eval(`document.getElementById("pip-model").click()`);
      await page.until(`!document.getElementById("pip-model-menu").hidden && document.querySelector("#pip-model-list .pip-model-opt")`, "the menu again");
      await page.eval(`document.getElementById("pip-model").focus()`);
      await page.until(`!document.getElementById("pip-model-menu").hidden && document.activeElement === document.getElementById("pip-model")`, "the chip focused, the menu open");
      await page.eval(`document.getElementById("pip-text").focus()`);
      await page.until(`document.getElementById("pip-model-menu").hidden && ${pipOpen}`, "leaving the chip closed the menu");
      // another menu opening (the launcher) closes PiP's
      await page.eval(`document.getElementById("pip-model").click()`);
      await page.until(`!document.getElementById("pip-model-menu").hidden`, "the menu again");
      await page.eval(`document.getElementById("launch-btn").click()`);
      await page.until(`!document.getElementById("launcher").hidden && document.getElementById("pip-model-menu").hidden && ${pipOpen}`, "the launcher closed PiP's menu");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("launcher").hidden && ${layers(0)}`, "the launcher closed");
      await page.eval(`document.getElementById("pip-close").click()`);
      await page.until(pipClosed, "closed");
      // the phone's sheet: the chip and its menu fit (no sideways scroll); Back closes the sheet and the menu with it
      await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      try {
        await page.until(`matchMedia("(max-width: 899px)").matches`, "a phone's width");
        await page.eval(`document.getElementById("pip-btn").click()`);
        await page.until(`${pipOpen} && document.getElementById("pip").dataset.form === "sheet" && ${layers(1)} && !document.getElementById("pip-model").hidden`, "the sheet and its chip");
        await page.eval(`document.getElementById("pip-model").click()`);
        await page.until(`!document.getElementById("pip-model-menu").hidden && document.querySelector("#pip-model-list .pip-model-opt")`, "the menu in the sheet");
        expect(await page.eval(inside)).toEqual([1, 1, 1, 1, 1]);
        expect(await page.eval(`document.documentElement.scrollWidth`)).toBe(390);
        await page.eval(`history.back()`);
        await page.until(`${pipClosed} && ${layers(0)} && document.getElementById("pip-model-menu").hidden`, "Back closed the sheet and its menu");
      } finally { await viewport(page, null); }
      await page.until(`!matchMedia("(max-width: 899px)").matches`, "the desktop width again");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "pip (Stage 3.5r): PiP's model menu with more than 8 models: its search (shown and focused, filters, no match), Esc clears it then closes the menu only, Enter picks the first model; the phone's sheet does not focus it",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      await nextSession(ctx);
      await page.until(`document.getElementById("pip-btn") && !document.getElementById("pip-btn").hidden`, "the PiP button");
      await page.eval(`document.getElementById("pip-btn").click()`);
      await page.until(`${pipOpen} && document.getElementById("pip").dataset.form === "window"`, "the window");
      const pip = await pipId(ctx), base = ctx.fragSrv.base;
      const model = async () => await (await fetch(`${base}/api/sessions/${pip}/model`)).json() as any;
      const q = `document.getElementById("pip-model-q")`, menuShown = `!document.getElementById("pip-model-menu").hidden`;
      const opts = `[...document.querySelectorAll("#pip-model-list .pip-model-opt")]`;
      const typeIn = async (text: string) => { await page.eval(setValueAt(q, "")); await page.send("Input.insertText", { text }); };
      // the app's model list loaded once (the menu reads it); then 9 more rows of their own provider, kept fresh in the
      // page's cache (app.js modelRows / modelsAt) so that no reload replaces them: more than 8 models show the search
      await page.until(`!document.getElementById("pip-model").hidden`, "PiP's model chip (its stream's first state)");
      await page.eval(`document.getElementById("pip-model").click()`);
      await page.until(`${menuShown} && ${opts}.some((o) => o.dataset.key === "piayn-stub/stub") && !__piayn.modelsLoading`, "PiP's model menu, the models loaded");
      await page.eval(`(() => { window.__e2eRows = __piayn.modelRows; __piayn.modelRows = [...__piayn.modelRows, ...Array.from({ length: 9 }, (_, i) => ({ provider: "e2e-many", id: "e2e-many-" + i, name: "Many " + i }))]; __piayn.modelsAt = Date.now(); __piayn.pipModelFill(); })()`);
      await page.until(`!document.querySelector("#pip-model-menu .pip-model-search").hidden && ${opts}.some((o) => o.dataset.key === "e2e-many/e2e-many-8")`, "the search with the added rows");
      // opened again: the focus in the search (a desktop)
      await page.eval(`document.getElementById("pip-model").click()`);
      await page.until(`document.getElementById("pip-model-menu").hidden`, "the menu closed by its chip");
      await page.eval(`__piayn.modelsAt = Date.now(); document.getElementById("pip-model").click()`);
      await page.until(`${menuShown} && document.activeElement === ${q} && !document.querySelector("#pip-model-menu .pip-model-search").hidden`, "the search shown and focused");
      // "many 3": one option, no Follow the default (a search shows models only)
      await typeIn("many 3");
      await page.until(`${q}.value === "many 3" && ${opts}.length === 1`, "one option for “many 3”");
      expect(await page.eval(`[${opts}[0].dataset.key, !!document.querySelector("#pip-model-list .pip-model-opt[data-follow]"), !!document.querySelector("#pip-model-list .pip-model-empty")]`)).toEqual(["e2e-many/e2e-many-3", false, false]);
      // "zzz": no option, the menu's no-match line
      await typeIn("zzz");
      const none = await tr(page, "model.no_match", { query: "zzz" });
      await page.until(`${opts}.length === 0 && document.querySelector("#pip-model-list .pip-model-empty")?.textContent === ${JSON.stringify(none)}`, "no match for “zzz”");
      // Esc in the search: the text cleared, the menu stays (Follow the default back); Esc again: the menu closes, the panel stays
      expect(await page.eval(`document.activeElement === ${q}`)).toBe(true);
      await page.key("Escape", "Escape", 27);
      await page.until(`${q}.value === "" && ${menuShown} && document.querySelector("#pip-model-list .pip-model-opt[data-follow]") && document.activeElement === ${q}`, "Esc cleared the search");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("pip-model-menu").hidden && ${pipOpen} && document.activeElement === document.getElementById("pip-model") && document.getElementById("esc-hint").hidden`, "Esc again closed the menu only");
      // "piayn-stub" and Enter: the first model (a starred one also shows in the starred group: no count) becomes PiP's own
      await page.eval(`__piayn.modelsAt = Date.now(); document.getElementById("pip-model").click()`);
      await page.until(`${menuShown} && document.activeElement === ${q}`, "the search focused again");
      await typeIn("piayn-stub");
      await page.until(`${q}.value === "piayn-stub" && ${opts}.length > 0 && !${opts}.some((o) => o.dataset.key.startsWith("e2e-many/"))`, "the stub's models");
      expect(await page.eval(`document.querySelector("#pip-model-list .pip-model-opt:not([data-follow])").dataset.key`)).toBe("piayn-stub/stub");
      await page.key("Enter", "Enter", 13);
      await page.until(`document.getElementById("pip-model-menu").hidden && document.getElementById("pip-model").classList.contains("own") && document.activeElement === document.getElementById("pip-model")`, "Enter picked the first model");
      const own = await model();
      expect([own.modelSet, own.model?.provider, own.model?.modelId]).toEqual([true, "piayn-stub", "stub"]);
      // Follow the default again
      await page.eval(`__piayn.modelsAt = Date.now(); document.getElementById("pip-model").click()`);
      await page.until(`${menuShown} && document.querySelector("#pip-model-list .pip-model-opt[data-follow]")`, "the menu again");
      await page.eval(`document.querySelector("#pip-model-list .pip-model-opt[data-follow]").click()`);
      await page.until(`document.getElementById("pip-model-menu").hidden && !document.getElementById("pip-model").classList.contains("own")`, "following the default again");
      expect((await model()).modelSet).toBe(false);
      await page.eval(`document.getElementById("pip-close").click()`);
      await page.until(pipClosed, "closed");
      // the phone's sheet: the search shows but takes no focus (its keyboard would cover the menu)
      await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      try {
        await page.until(`matchMedia("(max-width: 899px)").matches`, "a phone's width");
        await page.eval(`document.getElementById("pip-btn").click()`);
        await page.until(`${pipOpen} && document.getElementById("pip").dataset.form === "sheet" && !document.getElementById("pip-model").hidden`, "the sheet and its chip");
        await page.eval(`__piayn.modelsAt = Date.now(); document.getElementById("pip-model").click()`);
        await page.until(`${menuShown} && document.querySelector("#pip-model-list .pip-model-opt")`, "the menu in the sheet");
        expect(await page.eval(`[!document.querySelector("#pip-model-menu .pip-model-search").hidden, document.activeElement === ${q}, document.documentElement.scrollWidth]`)).toEqual([true, false, 390]);
        await page.eval(`history.back()`);
        await page.until(`${pipClosed} && ${layers(0)} && document.getElementById("pip-model-menu").hidden`, "Back closed the sheet and its menu");
      } finally {
        await viewport(page, null);
        // the app's own list again (the next load reads it from the server)
        await page.eval(`(() => { if (window.__e2eRows) __piayn.modelRows = window.__e2eRows; delete window.__e2eRows; __piayn.modelsAt = 0; })()`);
      }
      await page.until(`!matchMedia("(max-width: 899px)").matches`, "the desktop width again");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "pip (Stage 3.4p): the meter under PiP's box opens the context dialog for PiP's own compaction (the outcome a line in the panel); Esc closes the dialog only; \"/compact\" in PiP's box and \"/pip /compact\" without it; the phone's sheet",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      await nextSession(ctx);
      await page.until(`document.getElementById("pip-btn") && !document.getElementById("pip-btn").hidden`, "the PiP button");
      await page.eval(`document.getElementById("pip-btn").click()`);
      await page.until(`${pipOpen} && document.getElementById("pip").dataset.form === "window" && document.querySelector("#pip-log .pip-welcome, #pip-log .pip-msg")`, "the window");
      // PiP answers once: its meter shows how full its context is (stub window 200k: a small percentage)
      await page.eval(`(() => { ${setValue("#pip-text", "hello meter")}; document.getElementById("pip-send").click(); })()`);
      await page.until(`[...document.querySelectorAll("#pip-log .pip-answer")].some((n) => n.textContent.includes("stub reply: hello meter")) && !document.getElementById("pip-meter").hidden && !__piayn.pipSending`, "PiP's answer and its meter");
      expect(await page.eval(`/^(<1|\\d+)%$/.test(document.querySelector("#pip-meter .pip-meter-pct").textContent)`)).toBe(true);
      const meterAt = await page.eval<number[]>(`(() => { const m = document.getElementById("pip-meter").getBoundingClientRect(), c = document.getElementById("pip-model").getBoundingClientRect(), p = document.getElementById("pip").getBoundingClientRect(), f = document.getElementById("pip-form").getBoundingClientRect(); return [m.left >= c.right, m.right <= p.right, m.top >= f.bottom, m.bottom <= p.bottom].map(Number); })()`);
      expect(meterAt).toEqual([1, 1, 1, 1]); // (the foot's right end, after the model chip)
      const pctLabel = await page.eval<string>(`document.querySelector("#pip-meter .pip-meter-pct").textContent`);
      expect(await page.eval(`document.getElementById("pip-meter").getAttribute("aria-label")`)).toBe(`${await tr(page, "pip.meter", { pct: pctLabel })} · ${await tr(page, "pip.compact")}`);
      const pip = await pipId(ctx), base = ctx.fragSrv.base;
      const userTexts = async () => ((await (await fetch(`${base}/api/sessions/${pip}/state`)).json() as any).items ?? []).filter((x: any) => x.type === "user").map((x: any) => x.text);
      const before = (await userTexts()).length;
      // the meter: the context dialog over the panel (#app inert under it), PiP's own texts; OK compacts PiP: nothing to
      // cut in a small context -> an info line in the panel, the dialog closed, the focus back on the meter
      await page.eval(`(() => { const m = document.getElementById("pip-meter"); m.focus(); m.click(); })()`);
      await page.until(`!document.getElementById("ctx-dialog").hidden && document.getElementById("app").inert && ${layers(1)}`, "the context dialog over the panel");
      expect(await page.eval(`[document.getElementById("cx-title").textContent, document.getElementById("cx-text").value, document.activeElement === document.getElementById("cx-text")]`)).toEqual([await tr(page, "pip.compactTitle"), "", true]);
      expect(await page.eval(`(() => { const p = document.getElementById("pip").getBoundingClientRect(), n = document.elementFromPoint(p.left + p.width / 2, p.top + p.height / 2); return !!n && !n.closest("#pip"); })()`)).toBe(true); // (covered by the dialog's backdrop)
      await page.eval(`(() => { ${setValue("#cx-text", "keep the plan")}; document.getElementById("cx-ok").click(); })()`);
      const nothing = await tr(page, "ctx.nothing");
      await page.until(`document.getElementById("ctx-dialog").hidden && !document.getElementById("app").inert && ${layers(0)} && !document.getElementById("pip-err").hidden && document.getElementById("pip-err").dataset.kind === "info" && document.getElementById("pip-err").textContent === ${JSON.stringify(nothing)}`, "PiP's outcome line, the dialog closed");
      expect(await page.eval(`[document.activeElement === document.getElementById("pip-meter"), document.getElementById("pip-err").getAttribute("role"), ${pipOpen}]`)).toEqual([true, "status", true]);
      // Esc in the dialog closes it only: the panel stays, the focus on the meter
      await page.eval(`document.getElementById("pip-meter").click()`);
      await page.until(`!document.getElementById("ctx-dialog").hidden`, "the dialog again");
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("ctx-dialog").hidden && ${layers(0)} && ${pipOpen} && document.activeElement === document.getElementById("pip-meter")`, "Esc closed the dialog only");
      // "/compact <focus>" in PiP's box: no dialog, the same line, the box emptied, nothing sent to PiP
      await page.eval(`(() => { ${setValue("#pip-text", "/compact keep this")}; document.getElementById("pip-err").hidden = true; document.getElementById("pip-form").requestSubmit(); })()`);
      await page.until(`document.getElementById("pip-text").value === "" && !document.getElementById("pip-err").hidden && document.getElementById("pip-err").textContent === ${JSON.stringify(nothing)}`, "/compact in PiP's box compacted PiP");
      expect(await page.eval(`document.getElementById("ctx-dialog").hidden`)).toBe(true);
      // "/pip /compact" from the session's composer: PiP's context too, not the open session's
      await submit(page, "/pip /compact");
      await page.until(`document.getElementById("text").value === "" && !document.getElementById("pip-err").hidden && document.getElementById("pip-err").textContent === ${JSON.stringify(nothing)} && document.getElementById("notice").hidden`, "/pip /compact compacted PiP");
      expect((await userTexts()).length).toBe(before);
      await page.eval(`document.getElementById("pip-close").click()`);
      await page.until(pipClosed, "closed");
      // the phone's sheet: the meter beside the chip (no sideways scroll); the dialog over the sheet, Back closes it first
      await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      try {
        await page.until(`matchMedia("(max-width: 899px)").matches`, "a phone's width");
        await page.eval(`document.getElementById("pip-btn").click()`);
        await page.until(`${pipOpen} && document.getElementById("pip").dataset.form === "sheet" && ${layers(1)} && !document.getElementById("pip-meter").hidden`, "the sheet and its meter");
        expect(await page.eval(`(() => { const m = document.getElementById("pip-meter").getBoundingClientRect(); return [m.right <= innerWidth, document.documentElement.scrollWidth]; })()`)).toEqual([true, 390]);
        await page.eval(`document.getElementById("pip-meter").click()`);
        await page.until(`!document.getElementById("ctx-dialog").hidden && ${layers(2)}`, "the dialog over the sheet");
        await page.eval(`history.back()`);
        await page.until(`document.getElementById("ctx-dialog").hidden && ${layers(1)} && ${pipOpen}`, "Back closed the dialog, the sheet stays");
        await page.eval(`history.back()`);
        await page.until(`${pipClosed} && ${layers(0)}`, "Back closed the sheet");
      } finally { await viewport(page, null); }
      await page.until(`!matchMedia("(max-width: 899px)").matches`, "the desktop width again");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "pip (Stage 3.4q): message times; an answer's Copy (window and sheet); a dragged or pasted file gives a line; Alt+A closes an open session menu",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      await nextSession(ctx);
      await page.until(`document.getElementById("pip-btn") && !document.getElementById("pip-btn").hidden`, "the PiP button");
      // Alt+A while the session's ⋯ menu is open (the focus in it): the menu closes, its history entry goes, the window opens
      await page.eval(`document.querySelector('#sessions .s-row.active .s-more').click()`);
      await page.until(`!document.getElementById("session-menu").hidden && ${layers(1)} && document.getElementById("session-menu").contains(document.activeElement)`, "the session menu");
      await altA(ctx);
      await page.until(`${pipOpen} && document.getElementById("session-menu").hidden && ${layers(0)} && document.activeElement === document.getElementById("pip-text")`, "Alt+A closed the menu and opened PiP");
      // a message and its answer: both show their time; the finished answer its Copy
      await page.eval(`(() => { ${setValue("#pip-text", "copy me **3.4q**")}; document.getElementById("pip-send").click(); })()`);
      const answer = `[...document.querySelectorAll("#pip-log .pip-answer")].find((n) => n.textContent.includes("stub reply: copy me"))`;
      await page.until(`(${answer}) && (${answer}).querySelector(".pip-acts .pip-copy") && document.getElementById("pip-stop").hidden`, "PiP's answer with its Copy");
      const times = await page.eval<string[]>(`[[...document.querySelectorAll("#pip-log .pip-user")].at(-1).querySelector(":scope > time.msg-time"), (${answer}).querySelector(".pip-acts time.msg-time")].map((n) => n ? n.dateTime : "")`);
      expect(times.map((x) => Number.isFinite(Date.parse(x)))).toEqual([true, true]);
      // Copy: the answer's own text (markdown as PiP wrote it) through the page's copyText; the label says so
      const text = await page.eval<string>(`(${answer}).__text`);
      expect(text).toContain("stub reply: copy me **3.4q**");
      await page.eval(`(() => { window.__realCopy = window.copyText; window.copyText = async (s) => { window.__copied = s; return true; }; (${answer}).querySelector(".pip-copy").click(); })()`);
      try {
        await page.until(`window.__copied !== undefined && (${answer}).querySelector(".pip-copy span").textContent === ${JSON.stringify(await tr(page, "code.copied"))}`, "Copy copied the answer");
        expect(await page.eval(`window.__copied`)).toBe(text);
      } finally { await page.eval(`(() => { window.copyText = window.__realCopy; delete window.__copied; delete window.__realCopy; })()`); }
      // a file that is no image dragged onto the panel (the browser's own drag: CDP, a real file) or pasted into its box:
      // the line says PiP takes images only (Stage 3.5f; 3.4q: no files); the main composer gets nothing (the drop
      // effect "none": no drop event, the drag just leaves)
      const noFiles = JSON.stringify(await tr(page, "pip.imagesOnly"));
      await page.eval(`__piayn.pipSetErr(null)`);
      const [lx, ly, lw, lh] = await rectOf(ctx, "pip-log");
      const drag = { items: [], files: [dragFile], dragOperationsMask: 1 | 2 | 16 };
      for (const type of ["dragEnter", "dragOver"]) await page.send("Input.dispatchDragEvent", { type, x: lx + lw / 2, y: ly + lh / 2, data: drag });
      await page.until(`!document.getElementById("pip-err").hidden && document.getElementById("pip-err").dataset.kind === "info" && document.getElementById("pip-err").textContent === ${noFiles}`, "the drag's line");
      await page.send("Input.dispatchDragEvent", { type: "drop", x: lx + lw / 2, y: ly + lh / 2, data: drag });
      expect(await page.eval(`[document.getElementById("attachments").hidden, document.getElementById("attachments").children.length, document.getElementById("form").classList.contains("dragover"), document.getElementById("pip-err").textContent === ${noFiles}]`)).toEqual([true, 0, false, true]);
      const file = `(() => { const dt = new DataTransfer(); dt.items.add(new File(["x"], "a.txt", { type: "text/plain" })); return dt; })()`;
      await page.eval(`(() => { __piayn.pipSetErr(null); document.getElementById("pip-text").dispatchEvent(new ClipboardEvent("paste", { clipboardData: ${file}, bubbles: true, cancelable: true })); })()`);
      await page.until(`!document.getElementById("pip-err").hidden && document.getElementById("pip-err").textContent === ${noFiles}`, "the paste's line");
      await page.eval(`document.getElementById("pip-close").click()`);
      await page.until(pipClosed, "closed");
      // the phone's sheet: the time and Copy in the answer's row, inside the width; Copy answers there too
      await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      try {
        await page.until(`matchMedia("(max-width: 899px)").matches`, "a phone's width");
        await page.eval(`document.getElementById("pip-btn").click()`);
        await page.until(`${pipOpen} && document.getElementById("pip").dataset.form === "sheet" && (${answer})`, "the sheet with the answer");
        expect(await page.eval(`(() => { const b = (${answer}).querySelector(".pip-copy").getBoundingClientRect(), m = (${answer}).querySelector(".pip-acts time").getBoundingClientRect(); return [b.right <= innerWidth, m.right <= innerWidth, b.width > 0, document.documentElement.scrollWidth]; })()`)).toEqual([true, true, true, 390]);
        await page.eval(`(${answer}).querySelector(".pip-copy").click()`);
        const said = [await tr(page, "code.copied"), await tr(page, "code.copyFailed")];
        await page.until(`${JSON.stringify(said)}.includes((${answer}).querySelector(".pip-copy span").textContent)`, "Copy answered in the sheet");
        await page.eval(`history.back()`);
        await page.until(`${pipClosed} && ${layers(0)}`, "Back closed the sheet");
      } finally { await viewport(page, null); }
      await page.until(`!matchMedia("(max-width: 899px)").matches`, "the desktop width again");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "pip images (Stage 3.5f): a dropped image is PiP's chip, goes with its message and shows in its bubble; a pasted one and its ✕; the phone's sheet",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      await nextSession(ctx);
      await page.until(`document.getElementById("pip-btn") && !document.getElementById("pip-btn").hidden`, "the PiP button");
      await page.eval(`document.getElementById("pip-btn").click()`);
      // the paperclip, labelled once PiP's model is read (the stub sees images)
      const attachLabel = JSON.stringify(await tr(page, "pip.attach"));
      await page.until(`${pipOpen} && !document.getElementById("pip-model").hidden && document.getElementById("pip-attach").title === ${attachLabel}`, "the panel with its paperclip");
      const png = join(ctx.tmp, "pip-3.5f-shot.png");
      writeFileSync(png, Buffer.from(PNG_1x1, "base64"));
      // a real drag (CDP) of an image onto PiP's log: the panel takes it (the drop mark), the composer gets nothing
      const [lx, ly, lw, lh] = await rectOf(ctx, "pip-log");
      const at = { x: lx + lw / 2, y: ly + lh / 2 }, drag = { items: [], files: [png], dragOperationsMask: 1 | 2 | 16 };
      for (const type of ["dragEnter", "dragOver"]) await page.send("Input.dispatchDragEvent", { type, ...at, data: drag });
      await page.until(`document.getElementById("pip").classList.contains("pip-drop")`, "the drop mark");
      await page.send("Input.dispatchDragEvent", { type: "drop", ...at, data: drag });
      const chip = `document.querySelector("#pip-atts .att-chip[data-status=done]")`;
      const loaded = (img: string) => `(${img}) && (${img}).complete && (${img}).naturalWidth > 0`;
      await page.until(`${chip} && ${loaded(`${chip}.querySelector("img.att-thumb")`)}`, "the dropped image's chip and its thumbnail");
      expect(await page.eval(`[document.getElementById("pip").classList.contains("pip-drop"), document.getElementById("attachments").children.length, document.getElementById("form").classList.contains("dragover"), ${chip}.querySelector(".att-name").textContent, document.getElementById("pip-send").disabled]`)).toEqual([false, 0, false, "pip-3.5f-shot.png", false]);
      // sent with a text: the chips go, PiP's bubble shows the image, the stub's answer echoes the note (no path)
      await page.eval(`(() => { ${setValue("#pip-text", "what is in it 3.5f")}; document.getElementById("pip-send").click(); })()`);
      const answer = `[...document.querySelectorAll("#pip-log .pip-answer")].find((n) => n.textContent.includes("stub reply: what is in it 3.5f"))`;
      await page.until(`(${answer}) && document.getElementById("pip-stop").hidden`, "PiP's answer");
      const said = await page.eval<string>(`(${answer}).__text`);
      expect(said).toContain('[Attached images: the owner attached these to this message]\n- "pip-3.5f-shot.png" (image/png, 70 bytes; shown to you as an image in this message)');
      for (const bad of ["uploads/", "data/pip", ctx.tmp]) expect([bad, said.includes(bad)]).toEqual([bad, false]);
      const thumb = `[...document.querySelectorAll("#pip-log .pip-user")].find((n) => n.textContent.includes("what is in it 3.5f")).querySelector(".pip-thumbs img.pip-thumb")`;
      await page.until(`document.getElementById("pip-atts").hidden && ${loaded(thumb)}`, "the bubble's thumbnail");
      expect(await page.eval(`(${thumb}).alt`)).toBe("pip-3.5f-shot.png");
      // a pasted image: a chip (its pasted name); its ✕ takes it off
      const paste = `(() => { const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob("${PNG_1x1}"), (c) => c.charCodeAt(0))], "image.png", { type: "image/png" })); document.getElementById("pip-text").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); })()`;
      await page.eval(paste);
      await page.until(`${chip} && ${loaded(`${chip}.querySelector("img.att-thumb")`)}`, "the pasted image's chip");
      expect(await page.eval(`${chip}.querySelector(".att-name").textContent.startsWith("paste-")`)).toBe(true);
      await page.eval(`${chip}.querySelector("button:last-child").click()`);
      await page.until(`document.getElementById("pip-atts").hidden && !document.querySelector("#pip-atts .att-chip")`, "the ✕ took it off");
      // no chips: the box keeps its line above it (the chips take it only while shown)
      expect(await page.eval(`getComputedStyle(document.getElementById("pip-form")).borderTopWidth`)).toBe("1px");
      await page.eval(`document.getElementById("pip-close").click()`);
      await page.until(pipClosed, "closed");
      // the phone's sheet: a pasted chip and the bubble's thumbnail inside its width (no sideways scroll)
      await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      try {
        await page.until(`matchMedia("(max-width: 899px)").matches`, "a phone's width");
        await page.eval(`document.getElementById("pip-btn").click()`);
        await page.until(`${pipOpen} && document.getElementById("pip").dataset.form === "sheet" && ${loaded(thumb)}`, "the sheet with the thumbnail");
        await page.eval(paste);
        await page.until(`${chip} && ${loaded(`${chip}.querySelector("img.att-thumb")`)}`, "the sheet's chip");
        expect(await page.eval(`(() => { const c = ${chip}.getBoundingClientRect(), x = ${chip}.querySelector("button:last-child").getBoundingClientRect(), t = (${thumb}).getBoundingClientRect(), a = document.getElementById("pip-attach").getBoundingClientRect(); return [c.left >= 0 && c.right <= innerWidth, x.right <= innerWidth && x.width > 0, t.right <= innerWidth, a.width > 0, document.documentElement.scrollWidth]; })()`)).toEqual([true, true, true, true, 390]);
        await page.eval(`${chip}.querySelector("button:last-child").click()`);
        await page.until(`document.getElementById("pip-atts").hidden`, "the sheet's ✕");
        await page.eval(`history.back()`);
        await page.until(`${pipClosed} && ${layers(0)}`, "Back closed the sheet");
      } finally { await viewport(page, null); }
      await page.until(`!matchMedia("(max-width: 899px)").matches`, "the desktop width again");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "pip (Stage 5.0s, #22): the docked window stays above a composer a long draft grew (1024 x 768, 920 x 600, 1600 x 900 with the Files tile), and comes down again once the draft is gone",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      await nextSession(ctx);
      await page.until(`document.getElementById("pip-btn") && !document.getElementById("pip-btn").hidden`, "the PiP button");
      const draft = (lines: number) => setValue("#text", Array.from({ length: lines }, (_, i) => "draft line " + (i + 1)).join("\n"));
      // the window ends above the composer's form (its textarea and Send reachable)
      const clear = `(() => { const p = document.getElementById("pip").getBoundingClientRect(), f = document.getElementById("form").getBoundingClientRect(); return p.bottom <= f.top; })()`;
      const bottom = async () => { const [, t, , h] = await rectOf(ctx, "pip"); return t! + h!; };
      // the lift written is the composer's as it is now (its top's px from the bottom in 8 px steps): nothing left from
      // the size or the draft before (the observer and the resize measure a frame later)
      const settled = `(() => { const w = document.querySelector(".main > .composer-wrap").getBoundingClientRect(); return getComputedStyle(document.documentElement).getPropertyValue("--pip-rise").trim() === Math.ceil(Math.ceil(innerHeight - w.top) / 8) * 8 + "px"; })()`;
      try {
        await page.eval(`document.getElementById("pip-btn").click()`);
        await page.until(`${pipOpen} && document.getElementById("pip").dataset.form === "window"`, "the window");
        for (const [w, h, files] of [[1024, 768, false], [920, 600, false], [1600, 900, true]] as const) {
          await viewport(page, { width: w, height: h, deviceScaleFactor: 1, mobile: false });
          try {
            await page.until(`innerWidth === ${w} && innerHeight === ${h} && ${pipOpen}`, `${w} x ${h}`);
            if (files) {
              await page.eval(`__piayn.openFiles({ quiet: true })`); // (Stage 5.0w: put there, not a person's open: no record for the session)
              await page.until(`document.body.classList.contains("files-open") && ${pipOpen}`, "the Files tile");
            }
            await page.eval(draft(0));
            await page.until(`${settled} && ${clear}`, `clear of the empty composer at ${w} x ${h}`);
            const low = await bottom();
            await page.eval(draft(12));
            await page.until(`document.getElementById("text").getBoundingClientRect().height > 150 && ${settled} && ${clear} && ${reachable("text")} && ${reachable("send")}`, `above the grown composer at ${w} x ${h}`);
            expect([w, (await bottom()) < low]).toEqual([w, true]);
            await page.eval(draft(0));
            await page.until(`${settled} && (() => { const p = document.getElementById("pip").getBoundingClientRect(); return Math.abs(p.bottom - ${low}) <= 1; })()`, `back down at ${w} x ${h}`);
            if (files) {
              await page.eval(`__piayn.closeFiles(false)`);
              await page.until(`!document.body.classList.contains("files-open")`, "the Files tile closed");
            }
          } finally { await viewport(page, null); }
        }
        expect(page.errors).toEqual([]);
      } finally {
        try { await page.eval(`(() => { ${draft(0)}; if (document.body.classList.contains("files-open")) __piayn.closeFiles(false); const p = document.getElementById("pip"); if (p && !p.hidden) document.getElementById("pip-close").click(); })()`); } catch {}
      }
    },
  },
  {
    name: "pip (Stage 5.0u, #17; 5.6n): passages sent to PiP: Send to PiP beside Reply stacks them over PiP's box with their session; sent first, PiP's model told where they come from, the bubble without that",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await nextSession(ctx);
      await page.until(`document.getElementById("pip-btn") && !document.getElementById("pip-btn").hidden`, "the PiP button");
      await submit(page, "ask about this 5.0u");
      await page.until(`!__piayn.busy && !__piayn.sending && [...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes("stub reply: ask about this 5.0u"))`, "answered");
      const title = await page.eval<string>(`document.getElementById("title").textContent`);
      // a part of the answer's text selected (`to`: its last character, or all): Reply and Send to PiP side by side
      const select = (to: number | null) => page.eval<string>(`(() => { const a = [...document.querySelectorAll("#col .msg-assistant")].at(-1), m = a.querySelector(".md") || a; const r = document.createRange(); const w = document.createTreeWalker(m, NodeFilter.SHOW_TEXT); const first = w.nextNode(); r.setStart(first, 0); if (${to === null ? "true" : "false"}) r.setEnd(m, m.childNodes.length); else r.setEnd(first, ${to ?? 0}); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return s.toString(); })()`);
      const ASK = `document.querySelector(".qr-offers .pip-ask")`;
      const QUOTE = `document.querySelector("#pip .pip-quote")`;
      const STRIPS = `[...document.querySelectorAll("#pip .pip-quote .qr-strip")]`;
      const one = (await select(11)).trim();
      await page.until(`!document.querySelector(".qr-offer").hidden && ${ASK} && !${ASK}.hidden`, "Send to PiP offered");
      expect(await page.eval<string>(`${ASK}.textContent`)).toBe(await tr(page, "pip.askQuote"));
      expect(await tr(page, "pip.askQuote")).not.toBe(await tr(page, "ext.ask.title"));
      await page.eval(`${ASK}.click()`);
      await page.until(`${pipOpen} && ${QUOTE} && !${QUOTE}.hidden && ${STRIPS}.length === 1 && ${ASK}.hidden && getSelection().isCollapsed`, "the first strip over PiP's box");
      // a second one: it stacks (was: it took the first one's place), under the one head of this session
      const passage = (await select(null)).trim();
      await page.until(`${ASK} && !${ASK}.hidden`, "offered again");
      await page.eval(`${ASK}.click()`);
      await page.until(`${STRIPS}.length === 2`, "two strips");
      expect(await page.eval(`[[...document.querySelectorAll("#pip .pip-quote .qr-from")].map((n) => n.textContent), ${STRIPS}.map((n) => n.querySelector(".qr-text").textContent)]`))
        .toEqual([[await tr(page, "pip.quoteFrom", { id: sid, title })], [one, passage]]);
      expect(await page.eval(`JSON.parse(localStorage.getItem("piayn.pip.quotes")).map((q) => [q.sid, q.text])`)).toEqual([[sid, one], [sid, passage]]);
      // sent: the quotes first in order, PiP's model got where they come from (the stub echoes every part), the bubble shows the words
      await page.eval(`(() => { ${setValue("#pip-text", "why 5.0u?")}; document.getElementById("pip-send").click(); })()`);
      const answer = `[...document.querySelectorAll("#pip-log .pip-answer")].find((n) => (n.__text || "").includes("why 5.0u?"))`;
      await page.until(`(${answer}) && document.getElementById("pip-stop").hidden && ${QUOTE}.hidden`, "PiP's answer, the strips gone");
      const said = await page.eval<string>(`(${answer}).__text`);
      expect(said.startsWith(`stub reply: > ${one}\n\n> ${passage.split("\n")[0]}`)).toBe(true);
      expect(said).toContain(`<piayn-context session="${sid}">The quoted passages at the start of this message come`);
      const bubble = await page.eval<string>(`[...document.querySelectorAll("#pip-log .pip-user")].find((n) => n.textContent.includes("why 5.0u?")).textContent`);
      expect([bubble.includes("piayn-context"), bubble.includes(passage.split("\n")[0]!)]).toEqual([false, true]);
      expect(await page.eval(`[localStorage.getItem("piayn.pip.quotes"), sessionStorage.getItem("piayn.pip.quote")]`)).toEqual([null, null]);
      await page.eval(`document.getElementById("pip-close").click()`);
      await page.until(pipClosed, "closed");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "pip (Stage 5.6n): a tab's old quote (sessionStorage piayn.pip.quote) moves into the list at the reload; the composer's strips' Send to PiP moves them over PiP's box",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await nextSession(ctx);
      const QUOTE = `document.querySelector("#pip .pip-quote")`;
      const STRIPS = `[...document.querySelectorAll("#pip .pip-quote .qr-strip")]`;
      try {
        // the 5.0u store, as a tab kept it: after the reload it is the list's (and the key is gone)
        await page.eval(`sessionStorage.setItem("piayn.pip.quote", JSON.stringify({ sid: ${JSON.stringify(sid)}, title: "old title", text: "the old one" }))`);
        await leave(page);
        await page.until(`document.readyState === "complete" && window.PiaynLib && document.getElementById("pip-btn") && !document.getElementById("pip-btn").hidden && location.hash === ${JSON.stringify(`#${sid}`)}`, "reloaded");
        expect(await page.eval(`[sessionStorage.getItem("piayn.pip.quote"), JSON.parse(localStorage.getItem("piayn.pip.quotes"))]`)).toEqual([null, [{ sid, title: "old title", text: "the old one" }]]);
        await page.eval(`__piayn.openPip()`);
        await page.until(`${pipOpen} && ${QUOTE} && !${QUOTE}.hidden && ${STRIPS}.length === 1 && ${STRIPS}[0].querySelector(".qr-text").textContent === "the old one"`, "the old quote over PiP's box");
        await page.eval(`document.getElementById("pip-close").click()`);
        await page.until(pipClosed, "closed");
        // the composer's strips: Send to PiP moves them all after PiP's, the composer's strips empty
        await submit(page, "move these 5.6n");
        await page.until(`!__piayn.busy && !__piayn.sending && [...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes("stub reply: move these 5.6n"))`, "answered");
        await page.eval(`(() => { const a = [...document.querySelectorAll("#col .msg-assistant")].at(-1), m = a.querySelector(".md") || a; const r = document.createRange(); r.setStart(m, 0); r.setEnd(m, m.childNodes.length); const s = getSelection(); s.removeAllRanges(); s.addRange(r); })()`);
        await page.until(`!document.querySelector(".qr-offer").hidden`, "Reply offered");
        await page.eval(`document.querySelector(".qr-offer").click()`);
        const TO = `document.querySelector(".qr-acts .pip-to-pip")`;
        await page.until(`document.querySelectorAll(".qr-strips .qr-strip").length === 1 && ${TO} && !${TO}.hidden`, "the composer's strip, Send to PiP beside it");
        expect(await page.eval<string>(`${TO}.textContent`)).toBe(await tr(page, "quote.toPip"));
        await page.eval(`${TO}.click()`);
        await page.until(`${pipOpen} && ${STRIPS}.length === 2 && document.querySelector(".qr-strips").hidden && !localStorage.getItem(${JSON.stringify(`piayn.quotes.${sid}`)})`, "moved over PiP's box");
        expect(await page.eval(`${STRIPS}.map((n) => n.querySelector(".qr-text").textContent)[0]`)).toBe("the old one");
        // Remove all: none left
        await page.eval(`document.querySelector("#pip .pip-quote .qr-clear").click()`);
        await page.until(`${QUOTE}.hidden && !localStorage.getItem("piayn.pip.quotes")`, "removed");
        expect(page.errors).toEqual([]);
      } finally {
        await page.eval(`(() => { localStorage.removeItem("piayn.pip.quotes"); sessionStorage.removeItem("piayn.pip.quote"); const p = document.getElementById("pip"); if (p && !p.hidden) document.getElementById("pip-close").click(); })()`).catch(() => {});
      }
    },
  },
] satisfies E2EStep[];

// (Stage 10.6az) nextSession's `chain` taken from `passed` as each step's run starts, `passed` set once the run returned
// (a failure throws past it; a step out of time is refused its later page calls, so its run never returns). The first
// step's run stays as it is (README rule 2: it starts with freshSession) and sets `passed` at its own end.
export default steps.map((s, i) => (i === 0 ? s : { ...s, async run(ctx: E2ECtx) { chain = passed; passed = false; await s.run(ctx); passed = true; } }));
