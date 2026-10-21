// Stage 3.3i: the PiP panel (D99). The header button opens a floating window on PiP's own aux stream: a message is
// answered there and never in the open session's log, its #id and [title](#id) links open that session beside the
// window, the main composer's Send and Stop stay clickable beside it (1280px, 1024px), Esc in the window closes it
// without counting as the main view's Esc-Esc stop (the main session works meanwhile); Alt+A and the launcher open it, a
// reload keeps it open. Then a long code block's fold and copy in an answer, Stop and Start fresh, /pip <text>, a
// session's ⋯ "Ask PiP about this", and a message PiP sends to a session showing "via PiP" there. Last, a reload on and
// a visit to #<PiP's id> open the panel and not a page (no page requests), the phone's bottom sheet closes by Back and
// by its scrim, and the "pip" switch off hides the button and closes the panel.
// The module leaves the switch at its default (on), the panel closed and its sessionStorage key gone. PiP itself (one
// per server) stays on the fragment server with what these steps said to it.
import { expect } from "bun:test";
import { freshSession, layers, postFromPage, shown, submit, tr, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

const pipOpen = `!document.getElementById("pip").hidden`;
const pipClosed = `document.getElementById("pip").hidden`;
/** Is the main view's button `id` the element at its own centre (a click reaches it: not under the PiP window)? */
const reachable = (id: string) => `(() => { const b = document.getElementById("${id}").getBoundingClientRect(), n = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!n && !n.closest("#pip") && !!n.closest("#${id}"); })()`;
const altA = async (ctx: E2ECtx) => {
  for (const type of ["keyDown", "keyUp"]) await ctx.page.send("Input.dispatchKeyEvent", { type, key: "a", code: "KeyA", modifiers: 1, windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65 });
};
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

export default [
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
      await page.eval(`(() => { const x = document.getElementById("pip-btn"); x.focus(); x.click(); })()`);
      await page.until(`${pipOpen} && document.getElementById("pip").dataset.form === "window" && document.querySelector("#pip-log .pip-welcome") && App.auxList().some((h) => h.kind === "pip" && h.status === "open") && ${layers(0)}`, "the window, its welcome, its stream");
      expect(await page.eval(`document.getElementById("pip-btn").getAttribute("aria-expanded")`)).toBe("true");
      // a suggestion fills the box; the send button sends what is typed
      await page.eval(`document.querySelector("#pip-log .pip-suggest").click()`);
      expect(await page.eval(`document.getElementById("pip-text").value`)).toBe(await tr(page, "pip.suggest.status"));
      await page.eval(`(() => { const x = document.getElementById("pip-text"); x.value = "hello pip #${a} [Sess A](#${a})"; x.dispatchEvent(new Event("input")); document.getElementById("pip-send").click(); })()`);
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
      await submit(page, "STUB_LONG:300");
      await page.until(`!document.getElementById("stop").hidden && ${reachable("stop")}`, "the session works; Stop not under the window");
      // narrower (900-1199px): the window sits above the composer instead
      await page.send("Emulation.setDeviceMetricsOverride", { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false });
      try {
        await page.until(`innerWidth === 1024 && ${pipOpen} && document.getElementById("pip").dataset.form === "window" && ${reachable("stop")}`, "Stop not under the window at 1024px");
      } finally { await page.send("Emulation.clearDeviceMetricsOverride", {}); }
      await page.until(`innerWidth !== 1024 && ${pipOpen}`, "the usual width again");
      await page.eval(`document.getElementById("pip-text").focus()`);
      await page.key("Escape", "Escape", 27);
      await page.until(`${pipClosed} && document.activeElement === document.getElementById("pip-btn") && !App.auxList().length && !document.body.classList.contains("pip-window")`, "the window closed by Esc, the focus on the button, its stream closed");
      expect(await page.eval(`[document.getElementById("esc-hint").hidden, document.getElementById("stop").hidden, sessionStorage.getItem("piayn.pip.open")]`)).toEqual([true, false, null]);
      await page.eval(`document.getElementById("stop").click()`);
      await page.until(`document.getElementById("stop").hidden`, "the session stopped");
      // Alt+A opens it and closes it again; the launcher's entry opens it
      await altA(ctx);
      await page.until(`${pipOpen} && document.activeElement === document.getElementById("pip-text")`, "Alt+A opened it");
      await altA(ctx);
      await page.until(pipClosed, "Alt+A closed it");
      await page.eval(`document.getElementById("launch-btn").click()`);
      await page.until(`!document.getElementById("launcher").hidden && ${layers(1)}`, "the launcher");
      const label = await tr(page, "pip.title");
      await page.eval(`[...document.querySelectorAll("#ln-list .ln-opt")].find((li) => li.querySelector(".ln-label").textContent === ${JSON.stringify(label)}).click()`);
      await page.until(`document.getElementById("launcher").hidden && ${layers(0)} && ${pipOpen}`, "opened from the launcher");
      // a reload keeps it open (sessionStorage), on PiP's same conversation
      await page.eval(`window.__e2ePipStale = true`);
      await page.send("Page.reload", {});
      await page.until(`!window.__e2ePipStale && document.readyState === "complete" && document.getElementById("pip") && ${pipOpen} && [...document.querySelectorAll("#pip-log .pip-answer")].some((n) => n.textContent.includes("stub reply: hello pip"))`, "open again after the reload");
      await page.eval(`document.getElementById("pip-close").click()`);
      await page.until(`${pipClosed} && sessionStorage.getItem("piayn.pip.open") === null`, "closed by its button");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "pip (Stage 3.3i): Stop and Start fresh in the window; /pip <text>; a session's ⋯ puts its #id in PiP's box; a message PiP sends shows \"via PiP\" in that session",
    timeout: 40000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      // /pip <text> from the session's composer: the window opens and PiP gets the text
      await submit(page, "/pip hello command");
      await page.until(`${pipOpen} && [...document.querySelectorAll("#pip-log .pip-answer")].some((n) => n.textContent.includes("stub reply: hello command")) && document.getElementById("text").value === ""`, "/pip opened the window and sent its text");
      // an answer's long code block: its fold and copy buttons work in the window (not only in the main log)
      const fence = ["code:", "```js", ...Array.from({ length: 60 }, (_, i) => `line ${i}`), "```"].join("\n");
      await page.eval(`(() => { const x = document.getElementById("pip-text"); x.value = ${JSON.stringify(fence)}; x.dispatchEvent(new Event("input")); document.getElementById("pip-form").requestSubmit(); })()`);
      await page.until(`document.querySelector("#pip-log .pip-answer .codeblock[data-fold=closed] .cb-fold") && document.getElementById("pip-stop").hidden`, "a folded code block in PiP's answer");
      await page.eval(`document.querySelector("#pip-log .codeblock .cb-fold").click()`);
      await page.until(`document.querySelector("#pip-log .codeblock").dataset.fold === "open"`, "unfolded by its button");
      await page.eval(`document.querySelector("#pip-log .codeblock .cb-copy").click()`);
      const copied = [await tr(page, "code.copied"), await tr(page, "code.copyFailed")];
      await page.until(`${JSON.stringify(copied)}.includes(document.querySelector("#pip-log .codeblock .cb-copy span").textContent)`, "its copy button answered");
      // Stop: a long answer in PiP stops
      await page.eval(`(() => { const x = document.getElementById("pip-text"); x.value = "STUB_LONG:300"; x.dispatchEvent(new Event("input")); document.getElementById("pip-form").requestSubmit(); })()`);
      await page.until(`!document.getElementById("pip-stop").hidden && document.querySelector("#pip-log .pip-working")`, "PiP works: Stop and the working row");
      await page.eval(`document.getElementById("pip-stop").click()`);
      await page.until(`document.getElementById("pip-stop").hidden && !document.querySelector("#pip-log .pip-working")`, "PiP stopped");
      // Start fresh: a confirmation, then PiP's context is new (a note says so)
      const notes = await page.eval<number>(`document.querySelectorAll("#pip-log .pip-note").length`);
      await page.eval(`document.getElementById("pip-fresh").click()`);
      await page.until(`!document.getElementById("confirm").hidden`, "the confirmation");
      await page.eval(`document.getElementById("cf-ok").click()`);
      await page.until(`document.getElementById("confirm").hidden && document.querySelectorAll("#pip-log .pip-note").length > ${notes} && ${pipOpen}`, "a new context");
      // a session's ⋯ → Ask PiP about this: its #id in PiP's box, the focus there
      await page.eval(`(() => { const x = document.getElementById("pip-text"); x.value = ""; x.dispatchEvent(new Event("input")); })()`);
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
      // a reload on #<PiP's id> (this browser knows it): the panel, no page — and none of a page's requests (a 409 from
      // GET /changes would be a page error)
      await page.eval(`history.replaceState(history.state, "", "#${pip}"), window.__e2ePipStale = true`);
      await page.send("Page.reload", {});
      await page.until(`!window.__e2ePipStale && document.readyState === "complete" && document.getElementById("pip") && ${pipOpen} && location.hash !== "#${pip}" && ${shown} !== "${pip}"`, "the panel after a reload on PiP's id");
      await page.eval(`document.getElementById("pip-close").click()`);
      await page.until(pipClosed, "closed");
      await page.eval(`location.hash = "#${pip}"`);
      await page.until(`${pipOpen} && !location.hash.includes("${pip}") && ${shown} !== "${pip}" && !document.getElementById("col").textContent.includes("hello pip")`, "the panel instead of PiP's page");
      await page.eval(`document.getElementById("pip-close").click()`);
      await page.until(pipClosed, "closed");
      await page.eval(`location.hash = "#${sid}"`);
      await page.until(`${shown} === "${sid}"`, "back in the session");
      // a phone: the bottom sheet over a scrim, a Back entry of its own
      await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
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
      } finally { await page.send("Emulation.clearDeviceMetricsOverride", {}); }
      await page.until(`!matchMedia("(max-width: 899px)").matches`, "the desktop width again");
      // the switch off: the panel closes and the button goes; on (its default) again: the button is back
      await page.eval(`document.getElementById("pip-btn").click()`);
      await page.until(pipOpen, "open");
      expect(await postFromPage(page, "/api/extensions", { id: "pip", on: false })).toBe(200);
      await page.until(`${pipClosed} && document.getElementById("pip-btn").hidden && sessionStorage.getItem("piayn.pip.open") === null`, "the switch off: no panel, no button");
      expect(await postFromPage(page, "/api/extensions", { id: "pip", on: null })).toBe(200);
      await page.until(`!document.getElementById("pip-btn").hidden && ${pipClosed}`, "the switch at its default (on): the button again");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
