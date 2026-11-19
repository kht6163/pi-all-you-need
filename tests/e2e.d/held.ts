// Stage 5.0d (D263): Stop holds the queue. A session works with two queued messages; Stop (POST /abort, as the Stop
// button) holds them: the bar above the queue bar says two are held; View lists them (who from, the mode); Edit puts
// one back into the composer (and out of the list); Send all sends the other, which is answered; the bar goes.
import { expect } from "bun:test";
import { freshSession, postFromPage, submit, tr, type E2EStep } from "../helpers/e2e.ts";

const BAR = `document.getElementById("held-bar")`;
const ITEM = (text: string) => `[...document.querySelectorAll("#held-list .held-item")].find((n) => n.querySelector(".held-text").textContent === ${JSON.stringify(text)})`;

export default [
  {
    name: "held (Stage 5.0d): Stop holds the queued messages; View lists them, Edit puts one back, Send all sends the rest",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await submit(page, "STUB_LONG:3000");
      await page.until("busy && !sending", "working");
      for (const [text, whenBusy] of [["held one", "followUp"], ["held two", "steer"]]) {
        expect(await postFromPage(page, `/api/sessions/${sid}/messages`, { text, whenBusy, requestId: `e2e-held-${sid}-${text}` })).toBe(202);
      }
      await page.until(`document.querySelectorAll("#col .msg-user.queued").length === 2`, "both queued");
      expect(await page.eval<string>(`document.getElementById("stop").title`)).toBe(await tr(page, "stop.withQueue"));
      expect(await postFromPage(page, `/api/sessions/${sid}/abort`, {})).toBe(200);
      await page.until(`!busy && ${BAR} && !${BAR}.hidden && !document.querySelector("#col .msg-user.queued")`, "the held bar, nothing queued");
      expect(await page.eval<string>(`document.getElementById("held-count").textContent`)).toBe(await page.eval<string>(`PiaynI18n.t("held.count", { count: 2 })`));
      // the bar sits before the queue bar, in the composer's column
      expect(await page.eval<boolean>(`${BAR}.nextElementSibling === document.getElementById("queue-bar")`)).toBe(true);
      await page.eval(`document.getElementById("held-view").click()`);
      await page.until(`${ITEM("held one")} && ${ITEM("held two")}`, "the list");
      expect(await page.eval<string>(`document.getElementById("held-view").getAttribute("aria-expanded")`)).toBe("true");
      expect(await page.eval<string>(`${ITEM("held two")}.querySelector(".held-meta").textContent`)).toBe(`${await tr(page, "held.from.person")} · ${await tr(page, "held.mode.steer")}`);
      // Edit: back into the composer, out of the list
      await page.eval(`${ITEM("held one")}.querySelector(".held-edit").click()`);
      await page.until(`document.getElementById("text").value.includes("held one") && !${ITEM("held one")}`, "edited back into the composer");
      await page.eval(`document.getElementById("text").value = ""; document.getElementById("text").dispatchEvent(new Event("input"))`);
      // Send all: the other one goes and is answered; the bar goes
      await page.eval(`document.getElementById("held-send-all").click()`);
      await page.until(`${BAR}.hidden && !busy && [...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes("stub reply: held two"))`, "sent and answered, the bar gone");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
