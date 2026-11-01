// Stage 4.6b (D213; after pi-pocket (MIT) a02496d0): the composer's finished uploads come back after a reload (only the
// ones the server still has and that no message took: app.js restoreAttached, lib.js attachedBack), a removed chip
// leaves the stored list; while a message is on its way the box dims and holds still (read-only, its files dimmed and
// their ✕ off) and a file added meanwhile stays for the next message.
import { expect } from "bun:test";
import { freshSession, postFromPage, type E2EStep } from "../helpers/e2e.ts";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const CHIPS = `[...document.querySelectorAll("#attachments .att-chip")].map((li) => li.dataset.status + ":" + li.querySelector(".att-name").textContent + (li.hasAttribute("data-going") ? ":going" : ""))`;
const KEPT = (sid: string) => `JSON.parse(localStorage.getItem("piayn.attached.${sid}") || "[]").map((a) => a.name)`;
/** Files through the composer's own path (addFiles: what a paste, a drop or the picker does). */
const ADD = (files: [string, string][]) => `addFiles([${files.map(([name, type]) => (type === "image/png"
  ? `new File([Uint8Array.from(atob(${JSON.stringify(PNG)}), (c) => c.charCodeAt(0))], ${JSON.stringify(name)}, { type: "image/png" })`
  : `new File(["hello\\n"], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} })`)).join(", ")}], false)`;
const CHIP_X = (name: string) => `[...document.querySelectorAll("#attachments .att-chip")].find((li) => li.querySelector(".att-name").textContent === ${JSON.stringify(name)}).querySelector(".icon-btn:last-of-type").click()`;

export default [
  {
    name: "attachments (Stage 4.6b): finished uploads come back after a reload, without one a message took or the server does not have",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await page.eval(ADD([["shot.png", "image/png"], ["notes.txt", "text/plain"]]));
      await page.until(`${CHIPS}.join() === "done:shot.png,done:notes.txt"`, "two done chips");
      expect(await page.eval<string[]>(KEPT(sid))).toEqual(["shot.png", "notes.txt"]); // kept as they finish
      // as if a reload came while a message was on its way: a file it took, and one the server never had, in the list
      expect(await postFromPage(page, `/api/sessions/${sid}/uploads`, { name: "sent.png", data: PNG })).toBe(201);
      expect(await postFromPage(page, `/api/sessions/${sid}/messages`, { text: "took it", requestId: `e2e-${sid}-att`, attachments: [{ name: "sent.png" }] })).toBe(202);
      await page.until(`[...document.querySelectorAll("#col .msg-user")].some((n) => n.querySelector("img"))`, "the message with its file");
      await page.eval(`localStorage.setItem("piayn.attached.${sid}", JSON.stringify([...JSON.parse(localStorage.getItem("piayn.attached.${sid}")), { name: "sent.png", display: "sent.png", size: 70, image: true }, { name: "gone.png", display: "gone.png", size: 5, image: true }]))`);
      await page.eval(`window.__e2eAttStale = true`);
      await page.send("Page.reload", {});
      await page.until(`!window.__e2eAttStale && document.readyState === "complete" && current === ${JSON.stringify(sid)} && ${CHIPS}.length === 2`, "the kept chips back after the reload");
      expect(await page.eval<string[]>(CHIPS)).toEqual(["done:shot.png", "done:notes.txt"]);
      expect(await page.eval<boolean>(`!!document.querySelector("#attachments .att-chip img.att-thumb")`)).toBe(true);
      expect(await page.eval<string[]>(KEPT(sid))).toEqual(["shot.png", "notes.txt"]); // the other two left the list
      expect(await page.eval<boolean>(`document.getElementById("send").disabled`)).toBe(false);
      await page.eval(CHIP_X("notes.txt"));
      expect([await page.eval<string[]>(CHIPS), await page.eval<string[]>(KEPT(sid))]).toEqual([["done:shot.png"], ["shot.png"]]);
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "attachments (Stage 4.6b): while a message is on its way the box dims and holds still; a file added meanwhile stays for the next",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await page.eval(ADD([["shot.png", "image/png"]]));
      await page.until(`${CHIPS}.join() === "done:shot.png"`, "a done chip");
      // the message's POST waits until the test lets it go
      await page.eval(`(() => { window.__e2eFetch = window.fetch; window.fetch = (u, o) => String(u).endsWith("/messages") && o && o.method === "POST" ? new Promise((r) => { window.__e2eGo = () => r(window.__e2eFetch(u, o)); }) : window.__e2eFetch(u, o); })()`);
      try {
        await page.eval(`(() => { const x = document.getElementById("text"); x.value = "look at this"; x.dispatchEvent(new Event("input")); document.getElementById("form").requestSubmit(); })()`);
        await page.until(`typeof window.__e2eGo === "function"`, "the message on its way");
        expect(await page.eval<unknown[]>(`[document.getElementById("form").hasAttribute("data-sending"), document.getElementById("form").getAttribute("aria-busy"), document.getElementById("text").readOnly]`)).toEqual([true, "true", true]);
        expect(await page.eval<string[]>(CHIPS)).toEqual(["done:shot.png:going"]);
        await page.until(`getComputedStyle(document.getElementById("text")).opacity === "0.5"`, "the box dimmed");
        // typing and the going chip's ✕ change nothing; a file added meanwhile is not dimmed
        await page.eval(`document.getElementById("text").focus()`);
        await page.send("Input.insertText", { text: " more" });
        await page.eval(CHIP_X("shot.png"));
        await page.eval(ADD([["later.txt", "text/plain"]]));
        await page.until(`${CHIPS}.join() === "done:shot.png:going,done:later.txt"`, "the new chip next to the going one");
        expect(await page.eval<string>(`document.getElementById("text").value`)).toBe("look at this");
        await page.eval(`window.__e2eGo()`);
        await page.until(`!document.getElementById("form").hasAttribute("data-sending") && document.getElementById("text").value === "" && ${CHIPS}.join() === "done:later.txt"`, "taken: the box empty and free, the new file left");
        expect(await page.eval<unknown[]>(`[document.getElementById("text").readOnly, document.getElementById("form").getAttribute("aria-busy")]`)).toEqual([false, null]);
        expect(await page.eval<string[]>(KEPT(sid))).toEqual(["later.txt"]);
        await page.until(`[...document.querySelectorAll("#col .msg-user")].some((n) => n.querySelector(".bubble") && n.querySelector(".bubble").textContent === "look at this" && n.querySelector("img"))`, "sent with its file");
      } finally {
        await page.eval(`if (window.__e2eFetch) { window.fetch = window.__e2eFetch; delete window.__e2eFetch; delete window.__e2eGo; }`);
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
