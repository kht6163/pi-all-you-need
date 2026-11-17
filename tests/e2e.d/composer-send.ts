// Stage 4.9d (D248; after pi-pocket (MIT) 0.28.x a6053e8c / 923676c8 / de882e72 / f4bc61b7 / f1782983): a message on
// its way in either box. Words put into the session's box during a send (putInComposer: a queued message taken back to
// edit, the design system's scan prompt) wait for that send, so the sent words leave and the put ones stay (before, the
// box was rewritten under its read-only hold and the sent words stayed, ready to go twice). A send whose answer was lost
// keeps its request id: Send again goes with the same id and the server takes it once; a 2xx or changed words end it.
// PiP's box holds still while its own send is on its way (before, words typed meanwhile were wiped by the send's end),
// and keeps its id the same way. The page's fetch is wrapped for the steps (POST /messages held or its answer dropped
// after the server took it, as a network error would) and put back in each step's finally. The PiP step runs on the main
// server (ctx.srv), whose PiP no other module uses: the fragment server's PiP must start empty (pip.ts waits for its
// welcome). That PiP keeps the few messages the step sent it; the panel is closed at the end.
import { expect } from "bun:test";
import type { Page } from "../helpers/browser.ts";
import { freshSession, type E2EStep } from "../helpers/e2e.ts";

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
const type = (box: string, words: string) => `(() => { const x = document.getElementById(${JSON.stringify(box)}); x.value = ${JSON.stringify(words)}; x.dispatchEvent(new Event("input")); })()`;
const send = (form: string) => `document.getElementById(${JSON.stringify(form)}).requestSubmit()`;
const free = `!document.getElementById("form").hasAttribute("data-sending") && !sending`;
/** Session `sid`'s user messages (the server's own transcript) with exactly `words`. */
async function userCount(base: string, sid: string, words: string): Promise<number> {
  const st = (await (await fetch(`${base}/api/sessions/${sid}/state`)).json()) as { items?: { type: string; text?: string }[] };
  return (st.items ?? []).filter((x) => x.type === "user" && x.text === words).length;
}
/** Waits until the session is idle with `n` answers in its log. */
const answers = (page: Page, n: number) => page.until(`!busy && document.querySelectorAll("#col .msg-assistant").length === ${n}`, `${n} answer(s), idle`);

export default [
  {
    name: "composer-send (Stage 4.9d): words put into the box during a send wait for it; the sent words leave, the put ones stay",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await page.eval(WRAP);
      try {
        await page.eval(`window.__e2eHold = true`);
        await page.eval(type("text", "first words"));
        await page.eval(send("form"));
        await page.until(`typeof window.__e2eGo === "function" && document.getElementById("text").readOnly`, "the message on its way, the box held");
        // a queued message taken back to edit (takeQueued's putInComposer) while the send is on its way
        await page.eval(`putInComposer(${JSON.stringify(sid)}, { text: "taken back" })`);
        expect(await page.eval<string>(`document.getElementById("text").value`)).toBe("first words"); // (held: nothing changes it now)
        await page.eval(`window.__e2eGo()`);
        await page.until(`${free} && window.__e2eDone === 1`, "the send ended");
        expect(await page.eval<string>(`document.getElementById("text").value`)).toBe("taken back");
        await answers(page, 1);
        expect(await userCount(ctx.fragSrv.base, sid, "first words")).toBe(1);
      } finally {
        await page.eval(UNWRAP);
      }
    },
  },
  {
    name: "composer-send (Stage 4.9d): a send whose answer was lost keeps its request id; Send again goes once; a 2xx or changed words end it",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await page.eval(WRAP);
      try {
        await page.eval(`window.__e2eLose = true`);
        await page.eval(type("text", "only once"));
        await page.eval(send("form"));
        await page.until(`${free} && window.__e2eDone === 1`, "the server took it, the answer lost");
        expect(await page.eval<string>(`document.getElementById("text").value`)).toBe("only once"); // (kept for another try)
        await page.eval(`window.__e2eLose = false`);
        await page.eval(send("form"));
        await page.until(`${free} && window.__e2eDone === 2 && document.getElementById("text").value === ""`, "sent again: taken, the box empty");
        await answers(page, 1);
        const ids = await page.eval<string[]>(`window.__e2eIds`);
        expect(ids[1]).toBe(ids[0]);
        expect(await userCount(ctx.fragSrv.base, sid, "only once")).toBe(1);
        // taken: the same words later are a new message
        await page.eval(type("text", "only once"));
        await page.eval(send("form"));
        await page.until(`${free} && window.__e2eDone === 3 && document.getElementById("text").value === ""`, "the same words sent later");
        expect(await page.eval<string>(`window.__e2eIds[2]`)).not.toBe(ids[0]);
        await answers(page, 2);
        expect(await userCount(ctx.fragSrv.base, sid, "only once")).toBe(2);
        // lost again, then the words edited: a new id (the edited words are a new message)
        await page.eval(`window.__e2eLose = true`);
        await page.eval(type("text", "edit me"));
        await page.eval(send("form"));
        await page.until(`${free} && window.__e2eDone === 4`, "lost again");
        await page.eval(`window.__e2eLose = false`);
        await page.eval(type("text", "edit me too"));
        await page.eval(send("form"));
        await page.until(`${free} && window.__e2eDone === 5 && document.getElementById("text").value === ""`, "the edited words sent");
        const all = await page.eval<string[]>(`window.__e2eIds`);
        expect(all[4]).not.toBe(all[3]);
        expect(await page.eval<string | null>(`localStorage.getItem(PiaynLib.SEND_IDS_KEY)`)).toBeNull(); // (nothing kept once known sent)
        await answers(page, 4);
      } finally {
        await page.eval(UNWRAP);
      }
    },
  },
  {
    name: "composer-send (Stage 4.9d): PiP's box holds still while its send is on its way; a lost answer's retry goes with the same id",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx, ctx.srv); // (the main server's PiP: the fragment server's starts empty for pip.ts' welcome)
      await page.until(`document.getElementById("pip-btn") && !document.getElementById("pip-btn").hidden`, "the PiP button");
      await page.eval(`document.getElementById("pip-btn").click()`);
      await page.until(`!document.getElementById("pip").hidden && pipNow.id`, "the PiP panel on PiP's session");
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
        await page.until(`!pipSending && window.__e2eDone === 1 && document.getElementById("pip-text").value === "" && !document.getElementById("pip-text").readOnly && ${reply("pip words")}`, "taken: PiP's box empty and free, answered");
        // a lost answer: the same words go again with the same id
        await page.eval(`window.__e2eLose = true`);
        await page.eval(type("pip-text", "pip again"));
        await page.eval(send("pip-form"));
        await page.until(`!pipSending && window.__e2eDone === 2`, "the server took it, the answer lost");
        expect(await page.eval<string>(`document.getElementById("pip-text").value`)).toBe("pip again");
        await page.eval(`window.__e2eLose = false`);
        await page.eval(send("pip-form"));
        await page.until(`!pipSending && window.__e2eDone === 3 && document.getElementById("pip-text").value === "" && ${reply("pip again")}`, "sent again");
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
