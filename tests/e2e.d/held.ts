// Stage 5.0d (D263): Stop holds the queue. A session works with two queued messages; Stop (POST /abort, as the Stop
// button) holds them: the queue bar's held group (Stage 5.6g: its first row; the toggle's row hidden while idle) says
// two are held; View lists them (who from, the mode; × says Cancel sending, as a queued message's); Edit puts one back
// into the composer (and out of the list); Send all sends the other, which is answered; the group and the bar go.
import { expect } from "bun:test";
import { freshSession, postFromPage, submit, tr, type E2EStep } from "../helpers/e2e.ts";

const BAR = `document.getElementById("held-group")`;
const QUEUE_BAR = `document.getElementById("queue-bar")`;
const ITEM = (text: string) => `[...document.querySelectorAll("#held-list .held-item")].find((n) => n.querySelector(".held-text").textContent === ${JSON.stringify(text)})`;

export default [
  {
    name: "held (Stage 5.0d): Stop holds the queued messages; View lists them, Edit puts one back, Send all sends the rest",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await submit(page, "STUB_LONG:3000@400");
      await page.until("busy && !sending", "working");
      for (const [text, whenBusy] of [["held one", "followUp"], ["held two", "steer"]]) {
        expect(await postFromPage(page, `/api/sessions/${sid}/messages`, { text, whenBusy, requestId: `e2e-held-${sid}-${text}` })).toBe(202);
      }
      await page.until(`document.querySelectorAll("#col .msg-user.queued").length === 2`, "both queued");
      expect(await page.eval<string>(`document.getElementById("stop").title`)).toBe(await tr(page, "stop.withQueue"));
      expect(await postFromPage(page, `/api/sessions/${sid}/abort`, {})).toBe(200);
      await page.until(`!busy && ${BAR} && !${BAR}.hidden && !document.querySelector("#col .msg-user.queued")`, "the held bar, nothing queued");
      expect(await page.eval<string>(`document.getElementById("held-count").textContent`)).toBe(await page.eval<string>(`PiaynI18n.t("held.count", { count: 2 })`));
      // (Stage 5.6g) the group is the queue bar's first row; idle with nothing queued the toggle's row is hidden and the
      // bar shows for the group alone
      expect(await page.eval<boolean>(`${BAR}.parentNode === ${QUEUE_BAR} && ${QUEUE_BAR}.firstElementChild === ${BAR}`)).toBe(true);
      expect(await page.eval<boolean>(`document.getElementById("queue-row").hidden`)).toBe(true);
      expect(await page.eval<string>(`getComputedStyle(${QUEUE_BAR}).display`)).not.toBe("none");
      await page.eval(`document.getElementById("held-view").click()`);
      await page.until(`${ITEM("held one")} && ${ITEM("held two")}`, "the list");
      expect(await page.eval<string>(`document.getElementById("held-view").getAttribute("aria-expanded")`)).toBe("true");
      expect(await page.eval<string>(`${ITEM("held two")}.querySelector(".held-meta").textContent`)).toBe(`${await tr(page, "held.from.person")} · ${await tr(page, "held.mode.steer")}`);
      expect(await page.eval<string>(`${ITEM("held two")}.querySelector(".held-drop").title`)).toBe(await tr(page, "queue.withdraw"));
      // Edit: back into the composer, out of the list
      await page.eval(`${ITEM("held one")}.querySelector(".held-edit").click()`);
      await page.until(`document.getElementById("text").value.includes("held one") && !${ITEM("held one")}`, "edited back into the composer");
      await page.eval(`document.getElementById("text").value = ""; document.getElementById("text").dispatchEvent(new Event("input"))`);
      // Send all: the other one goes and is answered; the bar goes
      await page.eval(`document.getElementById("held-send-all").click()`);
      await page.until(`${BAR}.hidden && !busy && [...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes("stub reply: held two"))`, "sent and answered, the bar gone");
      // nothing held, nothing queued, idle: the whole bar is gone (no empty margin)
      await page.until(`getComputedStyle(${QUEUE_BAR}).display === "none"`, "the queue bar hidden");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
