// Stage 9.9a (D464; design 9.8 §3c 9.9a, F4–F7, mock d5): the top bar's ring (#meter) opens the right panel on its
// "Overview" tab — three groups (now, this session, settings) — beside the conversation on a desktop (the main column,
// its top bar with the ring, ends before the panel: nothing covers the ring); Esc closes it with the focus back on the
// ring, and the ring's click closes it too. Old code: the ring opened the context panel, no overview.
import { expect } from "bun:test";
import { freshSession, submit, type E2EStep } from "../helpers/e2e.ts";

const OV = `document.getElementById("ov")`;

export default [
  {
    name: "overview (D464): the ring opens the Overview tab beside the conversation; its groups; Esc and the ring close it",
    timeout: 45000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await submit(page, "hello overview");
      await page.until(`!document.getElementById("meter").hidden && !document.querySelector("#status-dot.dot-busy") && innerWidth >= 900`, "the answer, the ring shown", 20000);
      await page.eval(`(() => { const m = document.getElementById("meter"); m.focus(); m.click(); })()`);
      await page.until(`!!${OV} && !document.getElementById("aside").hidden`, "the overview", 15000);
      expect(await page.eval(`[document.getElementById("meter").getAttribute("aria-expanded"), document.getElementById("aside-tab-overview").getAttribute("aria-selected"),
        [...document.querySelectorAll("#ov .ov-h")].length, !!document.getElementById("ov-context-compact"), !!document.getElementById("ov-changes-review"), !document.getElementById("ov-context-more")]`))
        .toEqual(["true", "true", 3, true, true, true]); // (Stage 10.4k, D501: no Details — the context's breakdown is drawn there)
      // beside the conversation: the main column ends before the panel, the ring is not under it
      const at = await page.eval<number[]>(`(() => { const a = document.getElementById("aside").getBoundingClientRect(), m = document.querySelector(".main").getBoundingClientRect(),
        r = document.getElementById("meter").getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return [m.right <= a.left + 1, r.right <= a.left, !!hit && document.getElementById("meter").contains(hit), a.right <= innerWidth].map(Number); })()`);
      expect(at).toEqual([1, 1, 1, 1]);
      // Esc in the panel closes it; the focus goes back to the ring
      await page.eval(`document.getElementById("aside-tab-overview").focus()`);
      await page.key("Escape", "Escape", 27);
      await page.until(`!${OV} && document.getElementById("aside").hidden && document.activeElement === document.getElementById("meter")`, "closed by Esc, the focus on the ring");
      expect(await page.eval(`document.getElementById("meter").getAttribute("aria-expanded")`)).toBe("false");
      // the ring opens it again and closes it again
      await page.eval(`document.getElementById("meter").click()`);
      await page.until(`!!${OV}`, "the overview again");
      await page.eval(`document.getElementById("meter").click()`);
      await page.until(`!${OV} && document.getElementById("aside").hidden`, "closed by the ring");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
