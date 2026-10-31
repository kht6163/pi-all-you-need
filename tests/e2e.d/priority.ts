// Stage 4.1e (D193): the session list's Priority view. A session whose run waits on an Ask card is in Needs you (its
// line says the question, the view tab counts it); Answer unfolds its card in the row, a pick and Send answer take it
// out of Needs you (into Ready to read: its run ended unseen); Mark all read moves it to Quiet. At 390 px the drawer's
// list fits the screen. The module puts the side view back to Recent.
import { expect } from "bun:test";
import { freshSession, submit, type E2EStep } from "../helpers/e2e.ts";

const ASK = `STUB_TOOL:ask ${JSON.stringify({ questions: [{ header: "Scope", question: "How far should the cleanup go?", options: [{ label: "Small" }, { label: "Big" }] }] })}`;
const IN = (group: string, sid: string) => `(() => { let g = ""; for (const n of document.getElementById("sessions").children) { if (n.classList.contains("prio-group")) g = n.dataset.group; else if (n.dataset.id === ${JSON.stringify(sid)}) return g === ${JSON.stringify(group)}; } return false; })()`;

export default [
  {
    name: "priority (Stage 4.1e): Needs you with the question and the tab count; Answer in the row; Ready to read; Mark all read",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const asker = await freshSession(ctx);
      await submit(page, ASK);
      await page.until(`document.querySelector("#ask-dock .ask-card")`, "the card shows", 15_000);
      // another session open: the asking one waits in the list
      await page.eval(`document.getElementById("new").click()`);
      await page.until(`location.hash.slice(1) !== ${JSON.stringify(asker)}`, "another session");
      await page.eval(`document.querySelector('#side-view [data-side="priority"]').click()`);
      await page.until(`document.querySelector("#sessions .prio-group") && ${IN("needs", asker)}`, "the asker in Needs you", 15_000);
      await page.until(`!document.getElementById("prio-count").hidden && Number(document.getElementById("prio-count").textContent) >= 1`, "the tab counts it");
      const SUB = `document.querySelector('#sessions .prio-sub[data-for="${asker}"]')`;
      expect(await page.eval<string>(`${SUB}.dataset.need`)).toBe("ask");
      await page.eval(`${SUB}.querySelector(".prio-answer").click()`);
      const CARD = `document.querySelector('#sessions .prio-ask[data-for="${asker}"] .ask-card')`;
      await page.until(`${CARD} && ${SUB}.querySelector(".prio-why").textContent === "How far should the cleanup go?"`, "the card unfolds in the row", 10_000);
      await page.eval(`${CARD}.querySelector('.ask-opt[data-label="Big"]').click()`);
      await page.eval(`${CARD}.querySelector(".ask-send").click()`);
      await page.until(IN("ready", asker), "answered: Ready to read", 15_000);
      expect(await page.eval<boolean>(`!document.querySelector('#sessions .prio-ask[data-for="${asker}"]')`)).toBe(true);
      await page.eval(`document.querySelector("#sessions .prio-read").click()`);
      await page.until(IN("quiet", asker), "Mark all read: Quiet");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "priority (Stage 4.1e): at 390 px the view fits the drawer; back to Recent",
    async run(ctx) {
      const { page } = ctx;
      await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      try {
        await page.until(`innerWidth === 390`, "phone width");
        await page.eval(`setDrawer(true)`);
        await page.until(`document.querySelector("#sessions .prio-group") && document.getElementById("sessions").getBoundingClientRect().width > 0`, "the drawer shows the view");
        expect(await page.eval<boolean>(`[...document.querySelectorAll("#sessions > *"), document.getElementById("side-view")].every((n) => n.getBoundingClientRect().right <= innerWidth + 0.5)`)).toBe(true);
        await page.eval(`setDrawer(false)`);
      } finally { await page.send("Emulation.clearDeviceMetricsOverride", {}); }
      await page.eval(`document.querySelector('#side-view [data-side="recent"]').click()`);
      await page.until(`!document.querySelector("#sessions .prio-group") && localStorage.getItem("piayn.sideView") === "recent"`, "back to Recent");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
