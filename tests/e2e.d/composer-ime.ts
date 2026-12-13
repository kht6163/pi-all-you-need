// Stage 8.7a (D427): the composer with a real IME composition (Chrome's own, over CDP Input.imeSetComposition and
// Input.insertText - Korean, as a Hangul IME types it: each syllable composed, then committed). The box is React's
// uncontrolled textarea (web/features/composer): a render never writes its value, so the composition is never broken
// under it. While a composition is open no key is the composer's - Ctrl+Enter does not send, Esc twice does not stop
// the agent (web/core/composer.ts keydown / escKey: isComposing or keyCode 229) - and once it is committed Ctrl+Enter
// sends exactly the committed words.
import { expect } from "bun:test";
import { freshSession, laterSession, MOD, postFromPage, submit, twoFrames, type E2ECtx, type E2EStep } from "../helpers/e2e.ts";

// (Stage 10.6n) the send chord's modifier is the platform's, MOD (⌘ on a Mac, Ctrl elsewhere: "Ctrl" below)
const CTRL = MOD;
type Page = E2ECtx["page"];
/** A key's down and up (CDP modifiers: Ctrl 2, Meta 4); `vk` the key code Blink reports (229 while an IME holds the key). */
async function press(page: Page, key: string, code: string, vk: number, modifiers = 0) {
  for (const type of ["rawKeyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
}
/** The IME's composition shows `text` (not yet in the box's value as committed words). */
const compose = (page: Page, text: string) => page.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
const value = (page: Page) => page.eval<string>(`document.getElementById("text").value`);
/** POST …/messages the page made (counted by a wrapped fetch, put back in the step's finally). */
const WRAP = `(() => { if (window.__imeFetch) return; window.__imeFetch = window.fetch; window.__imeSent = [];
  window.fetch = (u, o) => { if (String(u).endsWith("/messages") && o && o.method === "POST") { try { window.__imeSent.push(JSON.parse(o.body).text); } catch {} } return window.__imeFetch(u, o); }; })()`;
const UNWRAP = `if (window.__imeFetch) { window.fetch = window.__imeFetch; delete window.__imeFetch; delete window.__imeSent; }`;
const sent = (page: Page) => page.eval<string[]>(`window.__imeSent.slice()`);

export default [
  {
    name: "composer-ime (Stage 8.7a): while a Hangul composition is open Ctrl+Enter sends nothing and the words stay whole; committed, Ctrl+Enter sends exactly them",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.eval(WRAP);
      try {
        await page.eval(`document.getElementById("text").focus()`);
        await page.send("Input.insertText", { text: "안녕 " });
        // 하 → 한 → 한ㄱ → 한그 → 한글: the IME rewrites its composition at each key; the box keeps it
        for (const c of ["ㅎ", "하", "한", "한ㄱ", "한그", "한글"]) await compose(page, c);
        expect(await value(page)).toBe("안녕 한글");
        await press(page, "Enter", "Enter", 229, CTRL); // (what an IME's held Enter reports)
        await press(page, "Enter", "Enter", 13, CTRL); // (a Ctrl+Enter Blink marks isComposing: the composition is open)
        await twoFrames(page); // (a send starts in the key's task: data-sending, its POST)
        expect([await sent(page), await page.eval<boolean>(`document.getElementById("form").hasAttribute("data-sending")`)]).toEqual([[], false]);
        await page.send("Input.insertText", { text: "한글" }); // committed
        expect(await value(page)).toBe("안녕 한글");
        await press(page, "Enter", "Enter", 13, CTRL);
        await page.until(`window.__imeSent.length === 1 && !__piayn.sending`, "the committed words sent");
        expect(await sent(page)).toEqual(["안녕 한글"]);
        await page.until(`document.getElementById("text").value === ""`, "the box cleared once the server took it");
        expect(page.errors).toEqual([]);
      } finally {
        await page.eval(UNWRAP);
      }
    },
  },
  {
    name: "composer-ime (Stage 8.7a): while the agent works Esc inside a composition counts for nothing (Esc twice does not stop it); a plain Esc twice does",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await laterSession(ctx);
      try {
        await submit(page, "STUB_LONG:6000@400");
        await page.until(`__piayn.busy && !__piayn.sending`, "working");
        await page.eval(`document.getElementById("text").focus()`);
        await compose(page, "가");
        // Esc inside the composition (229, and one Blink marks isComposing), twice within a second: no hint, no stop
        await press(page, "Escape", "Escape", 229);
        await press(page, "Escape", "Escape", 27);
        await press(page, "Escape", "Escape", 229);
        await page.eval(`new Promise((r) => setTimeout(r, 200))`);
        expect([await page.eval<boolean>(`__piayn.busy`), await page.eval<boolean>(`document.getElementById("esc-hint").hidden`)]).toEqual([true, true]);
        await page.send("Input.insertText", { text: "가" });
        expect(await value(page)).toBe("가");
        // committed: a plain Esc shows the hint, the second stops the run
        await press(page, "Escape", "Escape", 27);
        await page.until(`!document.getElementById("esc-hint").hidden`, "the first Esc's hint");
        await press(page, "Escape", "Escape", 27);
        await page.until(`!__piayn.busy`, "Esc twice stopped the run");
        expect(await value(page)).toBe("가"); // (the box keeps its words)
        expect(page.errors).toEqual([]);
      } finally {
        if (await page.eval<boolean>(`!!__piayn.busy`)) await postFromPage(page, `/api/sessions/${sid}/abort`, {});
      }
    },
  },
] satisfies E2EStep[];
