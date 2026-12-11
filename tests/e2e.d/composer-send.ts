// Stage 4.9d (D248; after pi-pocket (MIT) 0.28.x a6053e8c / 923676c8 / de882e72 / f4bc61b7 / f1782983): a message on
// its way in PiP's box. PiP's box holds still while its own send is on its way (before, words typed meanwhile were wiped
// by the send's end; the browser's own readOnly refuses the typed text), and a send whose answer was lost keeps its
// request id: Send again goes with the same id. The page's fetch is wrapped for the step (POST /messages held or its
// answer dropped after the server took it, as a network error would) and put back in its finally. The step runs on the
// main server (ctx.srv), whose PiP no other module uses: the fragment server's PiP must start empty (pip.ts waits for
// its welcome). That PiP keeps the few messages the step sent it; the panel is closed at the end. (Stage 11.7n, 11.7w)
// The session box's two (a put during a send waits for it; a lost answer's id kept, a 2xx or edited words end it) are
// tests/web-composer.test.tsx' "while its message is on its way …" and "a send whose answer was lost …".
import { expect } from "bun:test";
import { freshSession, setValue, type E2EStep } from "../helpers/e2e.ts";

/**
 * Wraps the page's fetch for POST …/messages: each body's requestId goes to __e2eIds; with __e2eHold the request waits
 * for __e2eGo(); with __e2eLose the server gets it and the page gets a network error instead of the answer.
 */
const WRAP = `(() => {
  if (window.__e2eFetch) return;
  window.__e2eFetch = window.fetch; window.__e2eIds = []; window.__e2eDone = 0;
  window.fetch = (u, o) => {
    if (!(String(u).endsWith("/messages") && o && o.method === "POST")) return window.__e2eFetch(u, o);
    try { window.__e2eIds.push(JSON.parse(o.body).requestId); } catch { window.__e2eIds.push(null); }
    const go = () => window.__e2eFetch(u, o).then((r) => { window.__e2eDone++; if (window.__e2eLose) throw new TypeError("Failed to fetch"); return r; });
    if (!window.__e2eHold) return go();
    return new Promise((r, j) => { window.__e2eGo = () => { window.__e2eGo = null; go().then(r, j); }; });
  };
})()`;
const UNWRAP = `if (window.__e2eFetch) { window.fetch = window.__e2eFetch; for (const k of ["__e2eFetch", "__e2eIds", "__e2eDone", "__e2eGo", "__e2eHold", "__e2eLose"]) delete window[k]; }`;
const type = (box: string, words: string) => setValue(`#${box}`, words);
const send = (form: string) => `document.getElementById(${JSON.stringify(form)}).requestSubmit()`;
export default [
  {
    name: "composer-send (Stage 4.9d): PiP's box holds still while its send is on its way; a lost answer's retry goes with the same id",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx, ctx.srv); // (the main server's PiP: the fragment server's starts empty for pip.ts' welcome)
      await page.until(`document.getElementById("pip-btn") && !document.getElementById("pip-btn").hidden`, "the PiP button");
      await page.eval(`document.getElementById("pip-btn").click()`);
      await page.until(`!document.getElementById("pip").hidden && __piayn.pipNow.id`, "the PiP panel on PiP's session");
      const reply = (w: string) => `[...document.querySelectorAll("#pip-log .pip-answer")].some((n) => n.textContent.includes(${JSON.stringify(`stub reply: ${w}`)}))`;
      await page.eval(WRAP);
      try {
        await page.eval(`window.__e2eHold = true`);
        await page.eval(type("pip-text", "pip words"));
        await page.eval(send("pip-form"));
        await page.until(`typeof window.__e2eGo === "function"`, "PiP's message on its way");
        // typing meanwhile changes nothing (before: the box took it, and the send's end wiped it)
        await page.eval(`document.getElementById("pip-text").focus()`);
        await page.send("Input.insertText", { text: " more" });
        expect(await page.eval<[string, boolean]>(`[document.getElementById("pip-text").value, document.getElementById("pip-text").readOnly]`)).toEqual(["pip words", true]);
        await page.eval(`window.__e2eHold = false, window.__e2eGo()`);
        await page.until(`!__piayn.pipSending && window.__e2eDone === 1 && document.getElementById("pip-text").value === "" && !document.getElementById("pip-text").readOnly && ${reply("pip words")}`, "taken: PiP's box empty and free, answered");
        // a lost answer: the same words go again with the same id
        await page.eval(`window.__e2eLose = true`);
        await page.eval(type("pip-text", "pip again"));
        await page.eval(send("pip-form"));
        await page.until(`!__piayn.pipSending && window.__e2eDone === 2`, "the server took it, the answer lost");
        expect(await page.eval<string>(`document.getElementById("pip-text").value`)).toBe("pip again");
        await page.eval(`window.__e2eLose = false`);
        await page.eval(send("pip-form"));
        await page.until(`!__piayn.pipSending && window.__e2eDone === 3 && document.getElementById("pip-text").value === "" && ${reply("pip again")}`, "sent again");
        const ids = await page.eval<string[]>(`window.__e2eIds`);
        expect(ids[2]).toBe(ids[1]);
        expect(ids[1]).not.toBe(ids[0]);
      } finally {
        await page.eval(UNWRAP);
        await page.eval(`document.getElementById("pip") && !document.getElementById("pip").hidden && document.getElementById("pip-close").click()`).catch(() => {});
      }
    },
  },
] satisfies E2EStep[];
