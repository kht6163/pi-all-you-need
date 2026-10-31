// Stage 4.1h (D196): quote reply (app.d/quote-reply.js). Text selected inside one answer offers Reply over the composer;
// Reply puts the passage in the strip, the message goes out with it first as "> " lines and the transcript shows it as
// a quote block; a command with a quote waiting is not sent (a notice; the quote and the text stay); x removes the
// quote; a selection over two answers offers nothing; a queued quote reply taken back to edit gives its passage back to
// the strip. 390 px with touch: the pill is inside the screen above the box and a tap on it makes the strip (no focus
// move). The step puts the emulation back (touch off, the size cleared) in any case.
import { expect } from "bun:test";
import { freshSession, postFromPage, submit, tr, type E2EStep } from "../helpers/e2e.ts";

const OFFER = `document.querySelector(".qr-offer")`;
const STRIP = `document.querySelector(".qr-strip")`;
/** Select the text of answer `i` (the i-th .msg-assistant's answer text; -1: the last), or from answer i to answer j. */
const select = (i: number, j = i) => `(() => { const as = [...document.querySelectorAll("#col .msg-assistant")]; const pick = (k) => as.at(k).querySelector(".md") || as.at(k);
  const r = document.createRange(); r.setStart(pick(${i}).firstChild || pick(${i}), 0); const end = pick(${j}); r.setEnd(end, end.childNodes.length);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r); return s.toString(); })()`;
const answered = (text: string) => `!busy && [...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes(${JSON.stringify(text)}))`;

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
      await page.eval(`${STRIP}.querySelector(".qr-remove").click()`);
      await page.until(`${STRIP}.hidden`, "removed");
      // a queued quote reply taken back to edit: the passage to the strip, the words to the box
      await submit(page, "STUB_LONG:3000");
      await page.until(`busy`, "working");
      expect(await postFromPage(page, `/api/sessions/${sid}/messages`, { text: "> a passage\n> of two lines\n\nmy reply", whenBusy: "followUp", requestId: `e2e-${sid}-q` })).toBe(202);
      const Q = `[...document.querySelectorAll("#col .msg-user.queued")].find((n) => n.querySelector(".qr-quote"))`;
      await page.until(Q, "queued, shown with its quote block");
      await page.eval(`${Q}.querySelector(".q-more").click()`);
      await page.until(`${Q}.querySelector(".q-edit")`, "Edit");
      await page.eval(`${Q}.querySelector(".q-edit").click()`);
      await page.until(`!${STRIP}.hidden && ${STRIP}.querySelector(".qr-text").textContent === "a passage\\nof two lines" && document.getElementById("text").value.startsWith("my reply")`, "the passage back in the strip");
      expect(await postFromPage(page, `/api/sessions/${sid}/abort`, {})).toBe(200);
      await page.until(`!busy`, "stopped");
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
        await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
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
        await page.send("Emulation.clearDeviceMetricsOverride", {});
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
