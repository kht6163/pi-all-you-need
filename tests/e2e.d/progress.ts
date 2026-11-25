// Stage 5.2d (D274): plan progress. An answer with a checklist (the stub's echo) shows the head chip "1/3 · Now: b" and
// the row's "1/3"; a click opens the popover (the steps with their marks, focus on Hide), Esc closes it and gives the
// focus back to the chip; ko -> en rebuilds the chip's words; Hide (POST /progress {clear: true}) takes the chip and the
// row mark away.
import { expect } from "bun:test";
import { freshSession, layers, submit, tr, type E2EStep } from "../helpers/e2e.ts";

const CHIP = `document.getElementById("progress-chip")`;
const POP = `document.getElementById("progress-pop")`;
const ROW_MARK = (sid: string) => `document.querySelector('#sessions .s-row[data-id="${sid}"] .s-prog')`;

export default [
  {
    name: "progress (Stage 5.2d): a checklist answer shows the chip and the row mark; the popover lists the steps, Esc closes it; ko -> en; Hide",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await submit(page, "Plan:\n- [x] a\n- [ ] b\n- [~] c");
      await page.until(`!busy && !sending && !${CHIP}.hidden && ${ROW_MARK(sid)}`, "the chip and the row mark");
      expect(await page.eval<string>(`document.getElementById("progress-chip-count").textContent`)).toBe("1/3");
      expect(await page.eval<string>(`document.getElementById("progress-chip-now").textContent`)).toBe(await tr(page, "progress.now", { step: "b" }));
      expect(await page.eval<string>(`${ROW_MARK(sid)}.textContent`)).toBe("1/3");
      // the popover: three steps with their states, the focus on Hide; Esc closes it, the focus back on the chip
      await page.eval(`${CHIP}.click()`);
      await page.until(`!${POP}.hidden && document.activeElement === ${POP}.querySelector(".pp-hide")`, "the popover, Hide focused");
      expect(await page.eval<string[]>(`[...${POP}.querySelectorAll(".pp-step")].map((n) => n.dataset.state + ":" + n.querySelector(".pp-text").textContent)`)).toEqual(["done:a", "open:b", "blocked:c"]);
      expect(await page.eval<string>(`${CHIP}.getAttribute("aria-expanded")`)).toBe("true");
      await page.key("Escape", "Escape", 27);
      await page.until(`${POP}.hidden && document.activeElement === ${CHIP} && ${layers(0)}`, "closed, the chip focused");
      // ko -> en: the chip's words follow; back to the language it had
      const was = await page.eval<string>(`PiaynI18n.locale()`);
      try {
        await page.eval(`PiaynI18n.setLocale("en")`);
        await page.until(`document.documentElement.lang === "en"`, "English");
        expect(await page.eval<string>(`document.getElementById("progress-chip-now").textContent`)).toBe("Now: b");
        expect(await page.eval<string>(`${CHIP}.title`)).toContain("Plan progress: 1/3 · 1 blocked · Now: b");
      } finally {
        await page.eval(`PiaynI18n.setLocale(${JSON.stringify(was)})`);
      }
      // Hide: the chip and the row mark go
      await page.eval(`${CHIP}.click()`);
      await page.until(`!${POP}.hidden`, "the popover again");
      await page.eval(`${POP}.querySelector(".pp-hide").click()`);
      await page.until(`${CHIP}.hidden && ${POP}.hidden && !${ROW_MARK(sid)}`, "hidden: no chip, no row mark");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
