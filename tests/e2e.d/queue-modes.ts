// Stage 3.8b (D145): the queue bar's Interrupt. Only while the agent works; chosen, it is pressed (red) and the
// composer says so; a message sent with it stops the long answer at once and is answered; then the bar is back on the
// remembered mode (never saved as it). An unused Interrupt goes back when the agent stops.
import { expect } from "bun:test";
import { freshSession, postFromPage, submit, tr, type E2EStep } from "../helpers/e2e.ts";

const BTN = (mode: string) => `document.querySelector('#queue-bar [data-mode="${mode}"]')`;
const PRESSED = `[...document.querySelectorAll("#queue-bar .seg-btn")].filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.dataset.mode).join()`;

export default [
  {
    name: "queue-modes (Stage 3.8b): Interrupt shows while the agent works, stops the run for one message, then goes back",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      expect(await page.eval<boolean>(`${BTN("interrupt")}.hidden`)).toBe(true);
      await submit(page, "STUB_LONG:3000");
      await page.until(`busy && !${BTN("interrupt")}.hidden`, "Interrupt shows while it works");
      const saved = await page.eval<string | null>(`localStorage.getItem("piayn-busy-mode")`);
      await page.eval(`${BTN("interrupt")}.click()`);
      expect(await page.eval<string>(PRESSED)).toBe("interrupt");
      expect(await page.eval<string>(`document.getElementById("text").placeholder`)).toBe(await tr(page, "composer.busyInterrupt"));
      expect(await page.eval<string | null>(`localStorage.getItem("piayn-busy-mode")`)).toBe(saved); // never remembered
      await submit(page, "never mind");
      await page.until(`!busy && [...document.querySelectorAll("#col .msg-assistant")].some((n) => n.textContent.includes("stub reply: never mind"))`, "the message answered after the stop");
      expect(await page.eval<string>(PRESSED)).toBe(saved === "followUp" ? "followUp" : "steer");
      expect(await page.eval<boolean>(`${BTN("interrupt")}.hidden`)).toBe(true);
      // chosen but unused: back when the agent stops
      await submit(page, "STUB_LONG:3000");
      await page.until(`busy && !${BTN("interrupt")}.hidden`, "working again");
      await page.eval(`${BTN("interrupt")}.click()`);
      expect(await page.eval<string>(PRESSED)).toBe("interrupt");
      expect(await postFromPage(page, `/api/sessions/${sid}/abort`, {})).toBe(200);
      await page.until(`!busy && ${PRESSED} !== "interrupt"`, "an unused Interrupt goes back when idle");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
