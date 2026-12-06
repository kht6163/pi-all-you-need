// Stage 4.1h (D196): quote reply (app.d/quote-reply.js). Text selected inside one answer offers Reply over the composer;
// Reply puts the passage in the strip, the message goes out with it first as "> " lines and the transcript shows it as
// a quote block; a command with a quote waiting is not sent (a notice; the quote and the text stay); x removes the
// quote; a selection over two answers offers nothing; a queued quote reply taken back to edit gives its passage back to
// the strip. 390 px with touch: the pill is inside the screen above the box and a tap on it makes the strip (no focus
// move). The step puts the emulation back (touch off, the size cleared) in any case. Stage 5.0t (D270): Reply twice
// stacks two strips (the same passage once), a reload keeps them, the message goes out with both as quote blocks in
// order and its card shows two; while it is on its way (the POST held) the x and "Remove all" are disabled.
import { expect } from "bun:test";
import { holdRequests } from "../helpers/browser.ts";
import { freshSession, leave, postFromPage, setValue, submit, tr, viewport, type E2EStep } from "../helpers/e2e.ts";

const OFFER = `document.querySelector(".qr-offer")`;
const STRIP = `document.querySelector(".qr-strips")`; // (Stage 5.0t: the strips' box, hidden with none)
const STRIPS = `[...document.querySelectorAll(".qr-strips .qr-strip")]`;
/** Select the text of answer `i` (the i-th .msg-assistant's answer text; -1: the last), or from answer i to answer j. */
const select = (i: number, j = i) => `(() => { const as = [...document.querySelectorAll("#col .msg-assistant")]; const pick = (k) => as.at(k).querySelector(".md") || as.at(k);
  const r = document.createRange(); r.setStart(pick(${i}).firstChild || pick(${i}), 0); const end = pick(${j}); r.setEnd(end, end.childNodes.length);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r); return s.toString(); })()`;
const answered = (text: string) => `!__piayn.busy && [...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes(${JSON.stringify(text)}))`;

export default [
  {
    name: "quote-reply (Stage 4.1h): a passage of one answer replied to: the strip, the quote block, a command refused, x, two answers offer nothing",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await submit(page, "first");
      await page.until(answered("stub reply: first"), "answered");
      await submit(page, "second");
      await page.until(answered("stub reply: second"), "answered again");
      // over two answers: nothing offered
      await page.eval(select(-2, -1));
      await new Promise((ok) => setTimeout(ok, 350));
      expect(await page.eval<boolean>(`${OFFER}.hidden`)).toBe(true);
      const passage = (await page.eval<string>(select(-1))).trim();
      expect(passage).toContain("stub reply: second");
      await page.until(`!${OFFER}.hidden`, "Reply offered");
      expect(await page.eval<string>(`${OFFER}.textContent`)).toBe(await tr(page, "quote.reply"));
      await page.eval(`${OFFER}.click()`);
      await page.until(`!${STRIP}.hidden && ${OFFER}.hidden && getSelection().isCollapsed`, "the strip");
      expect(await page.eval<string>(`${STRIP}.querySelector(".qr-text").textContent`)).toBe(passage);
      // a command with the quote waiting: not sent, said so, both stay
      await submit(page, "/help");
      await page.until(`document.getElementById("notice").textContent === ${JSON.stringify(await tr(page, "quote.noCommand"))}`, "the notice");
      expect(await page.eval<[string, boolean]>(`[document.getElementById("text").value, ${STRIP}.hidden]`)).toEqual(["/help", false]);
      // the reply goes out with the passage first; the strip empties
      await submit(page, "why <b>so</b>?");
      await page.until(`${STRIP}.hidden && [...document.querySelectorAll("#col .msg-user .bubble .qr-quote")].length === 1`, "sent with the quote");
      const shown = await page.eval<[string, string, number]>(`(() => { const b = [...document.querySelectorAll("#col .msg-user .bubble")].at(-1); return [b.querySelector(".qr-quote").textContent, b.querySelector(".qr-rest").textContent, b.querySelectorAll("b").length]; })()`);
      expect(shown).toEqual([passage, "why <b>so</b>?", 0]); // (text, never markup)
      const st = await page.eval<any>(`fetch("/api/sessions/${sid}/state").then((r) => r.json())`);
      const users = st.items.filter((i: any) => i.type === "user").map((i: any) => i.text);
      expect(users.at(-1)).toBe(`> ${passage.split("\n").join("\n> ").replace(/^> $/gm, ">")}\n\nwhy <b>so</b>?`);
      await page.until(answered("stub reply: >"), "answered");
      // x removes a quote
      await page.eval(select(-1));
      await page.until(`!${OFFER}.hidden`, "Reply offered again");
      await page.eval(`${OFFER}.click()`);
      await page.until(`!${STRIP}.hidden`, "the strip again");
      await page.eval(`${STRIP}.querySelector(".qr-remove").click()`); // (the one strip's x)
      await page.until(`${STRIP}.hidden`, "removed");
      // a queued quote reply taken back to edit: the passage to the strip, the words to the box
      await submit(page, "STUB_LONG:3000@400");
      await page.until(`__piayn.busy`, "working");
      expect(await postFromPage(page, `/api/sessions/${sid}/messages`, { text: "> a passage\n> of two lines\n\nmy reply", whenBusy: "followUp", requestId: `e2e-${sid}-q` })).toBe(202);
      // (Stage 9.9q) its chip in the composer: the passage as a quote mark before its words (no bubble in the log)
      const Q = `[...document.querySelectorAll("#queue-chips .q-chip")].find((n) => n.querySelector(".q-quote"))`;
      await page.until(`${Q} && ${Q}.querySelector(".q-quote").title === "a passage\\nof two lines" && ${Q}.querySelector(".q-text").textContent === "my reply"`, "queued, its chip with its quote");
      expect(await page.eval<number>(`document.querySelectorAll("#col .msg-user.queued").length`)).toBe(0);
      await page.eval(`${Q}.querySelector(".q-mode").click()`);
      await page.until(`${Q}.querySelector('.q-menu [data-to="edit"]')`, "Edit");
      await page.eval(`${Q}.querySelector('.q-menu [data-to="edit"]').click()`);
      await page.until(`!${STRIP}.hidden && ${STRIP}.querySelector(".qr-text").textContent === "a passage\\nof two lines" && document.getElementById("text").value.startsWith("my reply")`, "the passage back in the strip");
      expect(await postFromPage(page, `/api/sessions/${sid}/abort`, {})).toBe(200);
      await page.until(`!__piayn.busy`, "stopped");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "quote-reply (Stage 4.1h): 390 px with touch: the pill inside the screen above the box, a tap makes the strip",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await submit(page, "phone");
      await page.until(answered("stub reply: phone"), "answered");
      try {
        await viewport(page, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await page.until(`window.innerWidth === 390 && matchMedia("(pointer: coarse)").matches`, "390 px with touch");
        await page.eval(`document.getElementById("text").blur()`);
        await page.eval(select(-1));
        await page.until(`!${OFFER}.hidden`, "Reply offered");
        const box = await page.eval<number[]>(`(() => { const o = ${OFFER}.getBoundingClientRect(), t = document.getElementById("text").getBoundingClientRect(); return [o.left, o.right, o.top, o.bottom, o.height, t.top]; })()`);
        expect(box[0]!).toBeGreaterThanOrEqual(0);
        expect(box[1]!).toBeLessThanOrEqual(390);
        expect(box[3]!).toBeLessThanOrEqual(box[5]! + 0.5); // above the box
        expect(box[4]!).toBeGreaterThanOrEqual(44); // a touch target
        const x = Math.round((box[0]! + box[1]!) / 2), y = Math.round((box[2]! + box[3]!) / 2);
        await page.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        await page.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await page.until(`!${STRIP}.hidden && ${OFFER}.hidden`, "the strip");
        expect(await page.eval<boolean>(`document.activeElement === document.getElementById("text")`)).toBe(false); // (the keyboard stays down)
        const sb = await page.eval<number[]>(`(() => { const r = ${STRIP}.getBoundingClientRect(); return [r.left, r.right]; })()`);
        expect([sb[0]! >= 0, sb[1]! <= 390]).toEqual([true, true]);
      } finally {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await viewport(page, null);
      }
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "quote-reply (Stage 5.0t): two replies stack two strips (the same passage once), a reload keeps them, the message carries both in order; x disabled while it goes",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await submit(page, "alpha");
      await page.until(answered("stub reply: alpha"), "answered");
      await submit(page, "beta");
      await page.until(answered("stub reply: beta"), "answered again");
      const reply = async (i: number, n: number) => {
        await page.eval(select(i));
        await page.until(`!${OFFER}.hidden`, "Reply offered");
        await page.eval(`${OFFER}.click()`);
        await page.until(`${OFFER}.hidden && ${STRIPS}.length === ${n}`, `${n} strip(s)`);
      };
      await reply(-2, 1);
      await reply(-1, 2);
      await reply(-1, 2); // (the same passage again: still two)
      const texts = await page.eval<string[]>(`${STRIPS}.map((s) => s.querySelector(".qr-text").textContent)`);
      expect([texts.length, texts[0]!.includes("alpha"), texts[1]!.includes("beta")]).toEqual([2, true, true]);
      expect(await page.eval<boolean>(`!document.querySelector(".qr-clear").hidden`)).toBe(true);
      // a reload keeps them (localStorage piayn.quotes.<id>)
      await page.eval(`window.__e2eQr = 1`);
      await leave(page);
      await page.until(`!window.__e2eQr && document.readyState === "complete" && typeof __piayn.current !== "undefined" && __piayn.current === ${JSON.stringify(sid)} && ${STRIPS}.length === 2`, "two strips after the reload");
      // on its way (the POST held): the x and "Remove all" disabled; once taken, both leave and the card shows two blocks
      const hold = await holdRequests(page, `*/api/sessions/${sid}/messages*`);
      try {
        await page.eval(`(() => { ${setValue("#text", "both?")}; document.getElementById("form").requestSubmit(); })()`);
        await hold.paused();
        await page.until(`${STRIPS}.length === 2 && ${STRIPS}.every((s) => s.querySelector(".qr-remove").disabled) && document.querySelector(".qr-clear").disabled`, "disabled while it goes");
        await page.eval(`${STRIPS}[0].querySelector(".qr-remove").click()`);
        expect(await page.eval<number>(`${STRIPS}.length`)).toBe(2);
      } finally { await hold.release(); }
      await page.until(`${STRIP}.hidden && localStorage.getItem("piayn.quotes.${sid}") === null`, "sent: the strips gone");
      const card = `[...document.querySelectorAll("#col .msg-user .bubble")].at(-1)`;
      await page.until(`(${card}) && (${card}).querySelectorAll(".qr-quote").length === 2`, "the card's two blocks");
      expect(await page.eval<string[]>(`[...(${card}).querySelectorAll(".qr-quote")].map((q) => q.textContent).concat((${card}).querySelector(".qr-rest").textContent)`)).toEqual([...texts, "both?"]);
      const st = await page.eval<any>(`fetch("/api/sessions/${sid}/state").then((r) => r.json())`);
      expect(st.items.filter((i: any) => i.type === "user").at(-1).text).toBe(`${texts.map((t) => `> ${t.split("\n").join("\n> ").replace(/^> $/gm, ">")}`).join("\n\n")}\n\nboth?`);
      await page.until(`!__piayn.busy && !__piayn.sending`, "answered");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
