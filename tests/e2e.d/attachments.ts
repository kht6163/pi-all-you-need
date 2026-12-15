// Stage 4.6b (D213; after pi-pocket (MIT) a02496d0): the composer's finished uploads come back after a reload (only the
// ones the server still has and that no message took: app.js restoreAttached, lib.js attachedBack), a removed chip
// leaves the stored list; while a message is on its way the box dims and holds still (read-only, its files dimmed and
// their ✕ off) and a file added meanwhile stays for the next message. (Stage 12.4p, D639) The files are tokens in the
// box's text ("[Image#1]"), drawn by a layer behind it whose spans sit over the words (real layout, checked here); a
// mouse over one opens its card (Remove takes the file and its token off); a sent message's bubble draws them too.
// (Stage 12.4x, D641) The caret on a token opens the same card (keys: Tab, Shift+Tab, Esc), Backspace takes a whole token.
import { expect } from "bun:test";
import { freshSession, laterSession, leave, postFromPage, setValue, tr, type E2EStep } from "../helpers/e2e.ts";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const CHIPS = `[...document.querySelectorAll("#form .att-mirror .att-tok")].map((s) => s.dataset.status + ":" + s.dataset.tok)`;
const KEPT = (sid: string) => `JSON.parse(localStorage.getItem("piayn.attached.${sid}") || "[]").map((a) => a.name)`;
/** Files through the composer's own path (addFiles: what a paste, a drop or the picker does). */
const ADD = (files: [string, string][]) => `__piayn.addFiles([${files.map(([name, type]) => (type === "image/png"
  ? `new File([Uint8Array.from(atob(${JSON.stringify(PNG)}), (c) => c.charCodeAt(0))], ${JSON.stringify(name)}, { type: "image/png" })`
  : `new File(["hello\\n"], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} })`)).join(", ")}], false)`;
/** The middle of a token's span (its first line box), in the viewport. */
const TOK_AT = (sel: string, tok: string) => `(() => { const r = document.querySelector(${JSON.stringify(sel)} + ' [data-tok="${tok}"]').getClientRects()[0]; return [r.left + r.width / 2, r.top + r.height / 2]; })()`;
type Page = Parameters<E2EStep["run"]>[0]["page"];
/** The mouse moved there (CDP: the browser's own hover). */
async function hover(page: Page, [x, y]: number[]) { await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }); }
const VK: Record<string, number> = { ArrowLeft: 37, ArrowRight: 39, End: 35, Tab: 9, Escape: 27, Backspace: 8 };
/** A key's down and up as the browser's own (its default action too; CDP modifiers: Shift 8). */
async function press(page: Page, key: string, modifiers = 0, n = 1) {
  for (let i = 0; i < n; i++) for (const type of ["rawKeyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: VK[key], nativeVirtualKeyCode: VK[key], modifiers });
}
const CARET = `[document.activeElement === document.getElementById("text") ? "box" : document.activeElement.className, document.getElementById("text").selectionStart, document.querySelector(".att-pop .att-card-tok")?.textContent ?? null]`;

export default [
  {
    name: "attachments (Stage 4.6b): finished uploads come back after a reload, without one a message took or the server does not have",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await page.eval(ADD([["shot.png", "image/png"], ["notes.txt", "text/plain"]]));
      await page.until(`${CHIPS}.join() === "done:[Image#1],done:[File#1]"`, "two done tokens");
      expect(await page.eval<string>(`document.getElementById("text").value`)).toBe("[Image#1] [File#1] ");
      // the layer's token sits where the box draws the same characters: its text measured in the box's own font
      const fit = await page.eval<number[]>(`(() => { const t = document.getElementById("text"), s = document.querySelector('#form .att-mirror [data-tok="[File#1]"]'), r = s.getBoundingClientRect(), b = t.getBoundingClientRect(), cs = getComputedStyle(t);
        const c = document.createElement("canvas").getContext("2d"); c.font = cs.font; return [Math.round(r.left - b.left - parseFloat(cs.paddingLeft) - c.measureText("[Image#1] ").width), Math.round(r.width - c.measureText("[File#1]").width), getComputedStyle(s).color === "rgba(0, 0, 0, 0)" ? 1 : 0]; })()`);
      expect(fit.map((n) => Math.abs(n) <= 1 ? 0 : n)).toEqual([0, 0, 0]);
      expect(await page.eval<string[]>(KEPT(sid))).toEqual(["shot.png", "notes.txt"]); // kept as they finish
      // as if a reload came while a message was on its way: a file it took, and one the server never had, in the list
      expect(await postFromPage(page, `/api/sessions/${sid}/uploads`, { name: "sent.png", data: PNG })).toBe(201);
      expect(await postFromPage(page, `/api/sessions/${sid}/messages`, { text: "took it", requestId: `e2e-${sid}-att`, attachments: [{ name: "sent.png" }] })).toBe(202);
      await page.until(`[...document.querySelectorAll("#col .msg-user")].some((n) => n.querySelector("img"))`, "the message with its file");
      await page.eval(`localStorage.setItem("piayn.attached.${sid}", JSON.stringify([...JSON.parse(localStorage.getItem("piayn.attached.${sid}")), { name: "sent.png", display: "sent.png", size: 70, image: true }, { name: "gone.png", display: "gone.png", size: 5, image: true }]))`);
      await page.eval(`window.__e2eAttStale = true`);
      await leave(page);
      await page.until(`!window.__e2eAttStale && document.readyState === "complete" && __piayn.current === ${JSON.stringify(sid)} && ${CHIPS}.length === 2`, "the kept tokens back after the reload");
      expect(await page.eval<unknown[]>(`[${CHIPS}, document.getElementById("text").value]`)).toEqual([["done:[Image#1]", "done:[File#1]"], "[Image#1] [File#1] "]);
      expect(await page.eval<string[]>(KEPT(sid))).toEqual(["shot.png", "notes.txt"]); // the other two left the list
      expect(await page.eval<boolean>(`document.getElementById("send").disabled`)).toBe(false);
      // a mouse over a token: its card (the image's preview loaded), then over the other's; its Remove
      await hover(page, await page.eval<number[]>(TOK_AT("#form .att-mirror", "[Image#1]")));
      await page.until(`(() => { const i = document.querySelector(".att-pop img.att-preview"); return !!i && i.complete && i.naturalWidth > 0; })()`, "the image's card");
      await hover(page, await page.eval<number[]>(TOK_AT("#form .att-mirror", "[File#1]")));
      await page.until(`document.querySelector(".att-pop .att-card-tok")?.textContent === "[File#1]" && !document.querySelector(".att-pop img")`, "the file's card");
      expect(await page.eval<string>(`document.querySelector(".att-pop .att-name").lastChild.textContent`)).toBe("notes.txt");
      await page.eval(`document.querySelector(".att-pop .att-card-remove").click()`);
      await page.until(`${CHIPS}.join() === "done:[Image#1]" && !document.querySelector(".att-pop")`, "taken off");
      expect([await page.eval<string>(`document.getElementById("text").value`), await page.eval<string[]>(KEPT(sid))]).toEqual(["[Image#1] ", ["shot.png"]]);
      // deleting a token's text takes its file off too
      await page.eval(setValue("#text", "no file "));
      await page.until(`${KEPT(sid)}.length === 0 && !document.querySelector("#form .att-mirror")`, "the token's file off with its text");
    },
  },
  {
    name: "attachments (Stage 4.6b): while a message is on its way the box dims and holds still; a file added meanwhile stays for the next",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await laterSession(ctx);
      await page.eval(ADD([["shot.png", "image/png"]]));
      await page.until(`${CHIPS}.join() === "done:[Image#1]"`, "a done token");
      // the message's POST waits until the test lets it go
      await page.eval(`(() => { window.__e2eFetch = window.fetch; window.fetch = (u, o) => String(u).endsWith("/messages") && o && o.method === "POST" ? new Promise((r) => { window.__e2eGo = () => r(window.__e2eFetch(u, o)); }) : window.__e2eFetch(u, o); })()`);
      try {
        await page.eval(`(() => { ${setValue("#text", "look at this [Image#1]")}; document.getElementById("form").requestSubmit(); })()`);
        await page.until(`typeof window.__e2eGo === "function"`, "the message on its way");
        expect(await page.eval<unknown[]>(`[document.getElementById("form").hasAttribute("data-sending"), document.getElementById("form").getAttribute("aria-busy"), document.getElementById("text").readOnly]`)).toEqual([true, "true", true]);
        expect(await page.eval<string[]>(CHIPS)).toEqual(["done:[Image#1]"]);
        await page.until(`getComputedStyle(document.getElementById("text")).opacity === "0.5" && getComputedStyle(document.querySelector("#form .att-mirror")).opacity === "0.5"`, "the box and its tokens dimmed");
        // typing changes nothing, the going file's card has no Remove; a file added meanwhile waits for the send's end
        await page.eval(`document.getElementById("text").focus()`);
        await page.send("Input.insertText", { text: " more" });
        await hover(page, await page.eval<number[]>(TOK_AT("#form .att-mirror", "[Image#1]")));
        await page.until(`!!document.querySelector(".att-pop .att-card")`, "the going file's card");
        expect(await page.eval<number>(`document.querySelectorAll(".att-pop button").length`)).toBe(0);
        await page.eval(ADD([["later.txt", "text/plain"]]));
        await page.until(`${KEPT(sid)}.join() === "shot.png,later.txt"`, "the new file uploaded");
        expect(await page.eval<string>(`document.getElementById("text").value`)).toBe("look at this [Image#1]");
        await page.eval(`window.__e2eGo()`);
        await page.until(`!document.getElementById("form").hasAttribute("data-sending") && document.getElementById("text").value === "[File#1]" && ${CHIPS}.join() === "done:[File#1]"`, "taken: the box free, the new file's token in it");
        expect(await page.eval<unknown[]>(`[document.getElementById("text").readOnly, document.getElementById("form").getAttribute("aria-busy")]`)).toEqual([false, null]);
        expect(await page.eval<string[]>(KEPT(sid))).toEqual(["later.txt"]);
        // the bubble: its token drawn (no thumbnail row above it); a mouse over it opens the image's card
        const B = `[...document.querySelectorAll("#col .msg-user")].find((n) => n.querySelector(".bubble") && n.querySelector(".bubble").textContent === "look at this [Image#1]")`;
        await page.until(`!!(${B}) && !!(${B}).querySelector(".bubble .att-tok") && !(${B}).querySelector(".attach-row img")`, "sent with its file, its token in the text");
        await hover(page, await page.eval<number[]>(`(() => { const r = (${B}).querySelector(".att-tok").getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`));
        await page.until(`(() => { const i = document.querySelector(".att-pop img.att-preview"); return !!i && i.complete && i.naturalWidth > 0; })()`, "the sent image's card");
        await hover(page, [1, 1]);
      } finally {
        await page.eval(`if (window.__e2eFetch) { window.fetch = window.__e2eFetch; delete window.__e2eFetch; delete window.__e2eGo; }`);
      }
    },
  },
  {
    name: "attachments (Stage 12.4x, D641): the caret on a token opens its card over it (Tab to its button, Shift+Tab back, Esc closes it); not while an IME composes; Backspace after it takes the whole token, the undo brings it back",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await page.eval(ADD([["shot.png", "image/png"]]));
      await page.until(`${CHIPS}.join() === "done:[Image#1]"`, "a done token");
      await page.eval(`(() => { ${setValue("#text", "see [Image#1] x")}; const t = document.getElementById("text"); t.focus(); t.setSelectionRange(0, 0); })()`);
      await press(page, "ArrowRight", 0, 4); // (at its start)
      await page.until(`${CARET}[2] === "[Image#1]"`, "the caret's card");
      // where a mouse's opens: over the token (the box is low on the screen: above it), the focus still in the box
      const at = await page.eval<number[]>(`(() => { const s = document.querySelector('#form .att-mirror [data-tok="[Image#1]"]').getClientRects()[0], p = document.querySelector(".att-pop").getBoundingClientRect(); return [Math.round(s.top - p.bottom), Math.round(p.left - Math.max(8, s.left))]; })()`);
      expect([at, await page.eval<unknown[]>(CARET), await page.eval<string>(`document.querySelector("#form .att-live").textContent`)])
        .toEqual([[6, 0], ["box", 4, "[Image#1]"], await tr(page, "att.caretCard", { token: "[Image#1]", name: "shot.png", meta: await page.eval<string>(`document.querySelector(".att-pop .att-meta").textContent`) })]);
      await press(page, "Tab");
      await page.until(`${CARET}[0] === "icon-btn att-card-remove"`, "Tab: its Remove");
      await press(page, "Tab", 8);
      await page.until(`${CARET}.join() === "box,4,[Image#1]"`, "Shift+Tab: back at the same caret");
      await press(page, "Escape");
      await page.until(`${CARET}[2] === null`, "Esc: the card closed");
      expect(await page.eval<unknown[]>(`[${CARET}[0], document.getElementById("esc-hint").hidden]`)).toEqual(["box", true]);
      // an IME composing right after it: no card; committed, typing on: none either
      await press(page, "End");
      await press(page, "ArrowLeft", 0, 2);
      await page.until(`${CARET}.join() === "box,13,[Image#1]"`, "its end: the card");
      await page.send("Input.imeSetComposition", { text: "ㅎ", selectionStart: 1, selectionEnd: 1 });
      await page.until(`${CARET}[2] === null`, "composing: no card");
      await page.send("Input.insertText", { text: "하" });
      await press(page, "Backspace");
      expect(await page.eval<unknown[]>(`[document.getElementById("text").value, ${CARET}]`)).toEqual(["see [Image#1] x", ["box", 13, null]]);
      // Backspace right after it: the whole token, its file off; the browser's undo: both back
      await press(page, "Backspace");
      await page.until(`document.getElementById("text").value === "see  x" && ${CHIPS}.length === 0 && ${KEPT(sid)}.length === 0`, "the token and its file gone at once");
      await page.eval(`document.execCommand("undo")`);
      await page.until(`document.getElementById("text").value === "see [Image#1] x" && ${CHIPS}.join() === "done:[Image#1]"`, "the undo: the token and its file back");
    },
  },
] satisfies E2EStep[];
