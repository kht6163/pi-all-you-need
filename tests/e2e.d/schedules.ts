// Stage 5.0m (D268): the scheduled messages' sheet and its card editor (public/app.d/schedules.js). The launcher's entry
// opens the sheet over the app (a layer, the app inert); quick add in words makes a card and the header's #sched-chip
// counts it; a card opens its editor in its place (the message, When as aria-pressed buttons, the preview); Save edits it
// in place (PUT: the server's revision 1, the same id); the card's Pause marks it paused (badge, the server's paused);
// New makes a repeat every 2 hours from the editor (POST with the time as data); Esc leaves the editor, then the sheet;
// the chip opens it again and Back closes it. At 390 and 320 px the sheet sits at the bottom, full width, and nothing in
// it (a card, the open editor) is wider than the screen. The schedules are cancelled at the end. (Stage 5.0n) The chip and
// the cards count down (the value moves); with every schedule paused the chip says so and counts nothing. (Stage 5.5p,
// D289) Tab stays in the sheet, as in the other sheets over the app.
import { expect } from "bun:test";
import { freshSession, layers, tabStaysIn, tr, viewport, type E2EStep } from "../helpers/e2e.ts";

const shown = `!document.getElementById("sched-sheet").hidden`;
const card = (id: string) => `document.querySelector('#sch-list .sch-card[data-id="${id}"]')`;
const editor = `document.querySelector("#sch-list .sch-editing")`;
let sid = "";
/** Type into a field of the sheet (its value, then the input event its handler reads). */
const type = (sel: string, value: string) => `(() => { const n = document.querySelector(${JSON.stringify(sel)}); n.value = ${JSON.stringify(value)}; n.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`;
const schedules = async (base: string) => ((await (await fetch(`${base}/api/sessions/${sid}/state`)).json()) as { schedules?: any[] }).schedules ?? [];

export default [
  {
    name: "schedules (Stage 5.0m): the launcher opens the sheet; quick add, the chip; a card's editor saves in place; Pause; New makes a repeat; Esc leaves the editor then the sheet; the chip and Back",
    timeout: 40000,
    async run(ctx) {
      const { page, fragSrv } = ctx;
      sid = await freshSession(ctx);
      // the launcher's entry
      await page.eval(`document.getElementById("launch-btn").click()`);
      await page.until(`!document.getElementById("launcher").hidden && ${layers(1)}`, "the launcher");
      const label = await tr(page, "sched.launcher");
      await page.eval(`[...document.querySelectorAll("#ln-list .ln-opt")].find((li) => li.querySelector(".ln-label").textContent === ${JSON.stringify(label)}).click()`);
      await page.until(`${shown} && document.getElementById("launcher").hidden && ${layers(1)} && document.getElementById("app").inert && document.activeElement === document.getElementById("sch-quick-text") && document.querySelector("#sch-list .sch-empty")`, "the empty sheet, the quick field focused");
      // quick add: a card and the chip
      await page.eval(type("#sch-quick-text", "in 30m e2e first check"));
      await page.eval(`document.getElementById("sch-add").click()`);
      await page.until(`${card("1")} && ${card("1")}.querySelector(".sch-text").textContent === "e2e first check" && !document.getElementById("sched-chip").hidden && document.getElementById("sch-quick-text").value === ""`, "the card and the chip");
      // (Stage 5.0n) the chip and the card count down (the value changes; its exact value is not checked)
      const cd = `document.getElementById("sched-chip-count")`;
      await page.until(`!${cd}.hidden && /^\\d+:\\d\\d$/.test(${cd}.textContent) && /^\\d+:\\d\\d$/.test(${card("1")}.querySelector(".sch-count").textContent)`, "a countdown on the chip and the card");
      const first = await page.eval<string>(`${cd}.textContent`);
      await page.until(`${cd}.textContent !== ${JSON.stringify(first)}`, "the chip's countdown moved", 5000);
      // the card opens its editor in its place: the text, Once pressed, a preview
      await page.eval(`${card("1")}.querySelector(".sch-card-main").click()`);
      await page.until(`${editor} && ${editor}.querySelector(".sch-ed-text").value === "e2e first check" && document.activeElement === ${editor}.querySelector(".sch-ed-text") && ${editor}.querySelector('[data-ui-key="sch-kind:once"]').getAttribute("aria-pressed") === "true" && ${editor}.querySelector(".sch-ed-preview").textContent.length > 0`, "the editor in the card's place");
      expect(await page.eval<number>(`${editor}.querySelector(".sch-ed-text").rows`)).toBe(6);
      // Save: the same schedule, its new text, the server's revision 1
      await page.eval(type("#sch-list .sch-editing .sch-ed-text", "e2e first check, edited"));
      await page.eval(`${editor}.querySelector(".sch-save").click()`);
      await page.until(`!${editor} && ${card("1")} && ${card("1")}.querySelector(".sch-text").textContent === "e2e first check, edited"`, "saved in place");
      let list = await schedules(fragSrv.base);
      expect(list.map((s) => [s.id, s.text, s.revision])).toEqual([["1", "e2e first check, edited", 1]]);
      // Pause: the badge, the server's paused
      await page.eval(`${card("1")}.querySelector(".sch-pause").click()`);
      const paused = await tr(page, "sched.paused");
      await page.until(`${card("1")}.hasAttribute("data-paused") && ${card("1")}.querySelector(".sch-badge") && ${card("1")}.querySelector(".sch-badge").textContent === ${JSON.stringify(paused)}`, "the paused badge");
      expect(typeof (await schedules(fragSrv.base))[0].paused).toBe("number");
      // (Stage 5.0n) every schedule paused: the chip says so and counts nothing down
      await page.until(`document.getElementById("sched-chip-count").hidden && document.getElementById("sched-chip-text").textContent === ${JSON.stringify(await tr(page, "sched.chipPaused", { count: 1 }))} && !${card("1")}.querySelector(".sch-count")`, "the chip: 1 paused");
      // New: every 2 hours from the editor (the time as data)
      await page.eval(`document.getElementById("sch-new").click()`);
      await page.until(`${editor} && !${editor}.dataset.id`, "a new card's editor at the top");
      await page.eval(type("#sch-list .sch-editing .sch-ed-text", "e2e repeat"));
      await page.eval(`${editor}.querySelector('[data-ui-key="sch-kind:every"]').click()`);
      await page.until(`${editor}.querySelector('[data-ui-key="sch-kind:every"]').getAttribute("aria-pressed") === "true" && ${editor}.querySelector('[data-ui-key="sch-amount"]')`, "Every pressed");
      await page.eval(type('#sch-list .sch-editing [data-ui-key="sch-amount"]', "2"));
      await page.eval(`${editor}.querySelector('[data-ui-key="sch-unit:hours"]').click()`);
      await page.until(`${editor}.querySelector('[data-ui-key="sch-unit:hours"]').getAttribute("aria-pressed") === "true" && !${editor}.querySelector(".sch-ed-preview").classList.contains("bad") && !${editor}.querySelector(".sch-save").disabled`, "every 2 hours, a preview");
      // (Stage 6.0p, D335) a repeat may compact first (a one-time message's editor has no such box)
      await page.eval(`${editor}.querySelector('[data-ui-key="sch-compact"]').click()`);
      await page.until(`${editor}.querySelector('[data-ui-key="sch-compact"]').checked`, "Compact first checked");
      await page.eval(`${editor}.querySelector(".sch-save").click()`);
      await page.until(`!${editor} && ${card("2")} && ${card("2")}.querySelector(".sch-compacts") && !${card("1")}.querySelector(".sch-compacts")`, "the new card, compacting first");
      list = await schedules(fragSrv.base);
      expect(list.find((s) => s.id === "2")).toMatchObject({ text: "e2e repeat", every: { minutes: 120 }, compactBefore: true });
      // Esc leaves an open editor first (its card focused), then the sheet
      await page.eval(`${card("2")}.querySelector(".sch-card-main").click()`);
      await page.until(`${editor} && ${editor}.querySelector('[data-ui-key="sch-kind:every"]').getAttribute("aria-pressed") === "true"`, "the repeat's editor");
      await page.key("Escape", "Escape", 27);
      await page.until(`${shown} && !${editor} && document.activeElement === ${card("2")}.querySelector(".sch-card-main")`, "Esc left the editor");
      await page.key("Escape", "Escape", 27);
      await page.until(`!${shown} && ${layers(0)} && !document.getElementById("app").inert`, "Esc closed the sheet");
      // the chip opens it again; Back closes it
      await page.eval(`document.getElementById("sched-chip").click()`);
      await page.until(`${shown} && ${layers(1)} && ${card("1")} && ${card("2")}`, "the chip opened it");
      await page.eval(`history.back()`);
      await page.until(`!${shown} && ${layers(0)} && location.hash === "#${sid}"`, "Back closed it");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "schedules (Stage 5.0m): at 390 and 320 px the sheet is at the bottom, full width, nothing wider; the schedules cancelled",
    async run(ctx) {
      const { page } = ctx;
      try {
        for (const width of [390, 320]) {
          await viewport(page, { width, height: 760, deviceScaleFactor: 1, mobile: true });
          await page.until(`window.innerWidth === ${width}`, `${width} px`);
          await page.eval(`document.getElementById("sched-chip").click()`);
          await page.until(`${shown} && ${card("2")}`, "the sheet");
          await page.eval(`${card("2")}.querySelector(".sch-card-main").click()`);
          await page.until(`${editor} && ${editor}.querySelector('[data-ui-key="sch-amount"]')`, "the editor");
          const m = await page.eval<any>(`(() => {
            const p = document.querySelector("#sched-sheet .sch-pnl").getBoundingClientRect();
            const wide = [...document.querySelectorAll("#sched-sheet .sch-pnl *")].filter((n) => n.getClientRects().length && n.getBoundingClientRect().right > ${width} + 1).map((n) => n.className || n.tagName);
            return { panel: [Math.round(p.left), Math.round(p.width), Math.round(p.bottom) >= window.innerHeight - 1], wide, scroll: document.querySelector("#sched-sheet .sch-pnl").scrollWidth <= ${width} };
          })()`);
          expect(m).toEqual({ panel: [0, width, true], wide: [], scroll: true });
          await page.key("Escape", "Escape", 27);
          await page.key("Escape", "Escape", 27);
          await page.until(`!${shown} && ${layers(0)}`, "closed");
        }
      } finally {
        await viewport(page, null);
      }
      for (const id of ["1", "2"]) expect(await page.eval<number>(`fetch("/api/sessions/${sid}/schedules/${id}", { method: "DELETE", headers: { "content-type": "application/json" } }).then((r) => r.status)`)).toBe(200);
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "schedules (Stage 5.5p, D289): Tab stays in the sheet: past its last stop to the first, Shift+Tab back to the last",
    async run(ctx) {
      const { page } = ctx;
      const id = await freshSession(ctx);
      await page.eval(`openSchedules(${JSON.stringify(id)})`);
      await page.until(`${shown} && ${layers(1)} && document.activeElement === document.getElementById("sch-quick-text")`, "the sheet, the quick field focused");
      await tabStaysIn(page, "#sched-sheet .sch-pnl");
      await page.key("Escape", "Escape", 27);
      await page.until(`!${shown} && ${layers(0)}`, "closed");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
