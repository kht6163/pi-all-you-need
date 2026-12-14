// Stage 9.9a (D464; design 9.8 §3c 9.9a, F4–F7, mock d5): the top bar's ring (#meter) opens the right panel on its
// "Overview" tab — three groups (now, this session, settings) — beside the conversation on a desktop (the main column,
// its top bar with the ring, ends before the panel: nothing covers the ring); Esc closes it with the focus back on the
// ring, and the ring's click closes it too. Old code: the ring opened the context panel, no overview.
import { expect } from "bun:test";
import { freshSession, submit, viewport, type E2EStep } from "../helpers/e2e.ts";

const OV = `document.getElementById("ov")`;
/** (Stage 12.3d) 45 made-up linked sessions as the user's (3 at work, 42 done; their first lines a long task). */
const MANY = JSON.stringify(Array.from({ length: 45 }, (_, i) => ({ name: `e2e-agent-${i}`, id: String(880000 + i), status: i < 3 ? "working" : "idle", asked: `TASK: wave 12.1 track ${i} — a long first line of what it was handed` })));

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
    },
  },
  {
    // (Stage 12.3d, D626; the user's screenshot 2026-12-14: 45 agents pushed "this session" far down) the agents are one
    // row of the overview: its context row in the first screen on a desktop and a phone; Open shows the Agents tab (At
    // work first), its Done segment 20 rows and More. Old code: every row in the overview, the context row below the screen.
    name: "overview (D626): many agents are one row — the context row in the first screen (1280×800, 390×844); Open shows the Agents tab, Done 20 and More",
    timeout: 45000,
    async run(ctx) {
      const { page } = ctx;
      const t = (k: string, p: object = {}) => page.eval<string>(`PiaynI18n.t(${JSON.stringify(k)}, ${JSON.stringify(p)})`);
      const many = `__piayn.saChildren.length === 45`; // (made up: a state of the session would put its own back)
      try {
        for (const size of [{ width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }]) {
          await viewport(page, size);
          await page.until(`!document.getElementById("meter").hidden`, "the ring");
          await page.eval(`__piayn.saChildren = ${MANY}`);
          await page.eval(`(() => { if (!document.getElementById("ov")) document.getElementById("meter").click(); })()`);
          await page.until(`${many} && document.getElementById("ov-agents-open") && document.getElementById("ov-context")`, `the overview with the agents' row (${size.width})`);
          expect(await page.eval(`(() => { const c = document.getElementById("ov-context").getBoundingClientRect(); return [c.top >= 0 && c.bottom <= innerHeight, document.querySelectorAll("#ov .sa-row").length, document.querySelector("#ov-agents .ov-v").firstChild.textContent, document.querySelector("#ov-agents .ov-v small").textContent]; })()`))
            .toEqual([true, 0, await t("sa.ovCounts", { active: 3, done: 42 }), await t("sa.ovNamesMore", { names: "e2e-agent-0, e2e-agent-1", count: 1 })]);
          // Open: the Agents tab (after Changes), At work picked; Done: the 20 last and More
          await page.eval(`document.getElementById("ov-agents-open").click()`);
          await page.until(`${many} && document.getElementById("aside-tab-agents").getAttribute("aria-selected") === "true" && document.querySelectorAll("#sa-tab #sa-rows .sa-row").length === 3`, "the Agents tab at work");
          expect(await page.eval(`[[...document.querySelectorAll("#aside .ph-tab")].map((b) => b.id), [...document.querySelectorAll("#sa-tab .sa-seg .seg-btn")].map((b) => b.getAttribute("aria-checked"))]`))
            .toEqual([["aside-tab-overview", "aside-tab-changes", "aside-tab-agents"], ["true", "false"]]);
          await page.eval(`document.querySelectorAll("#sa-tab .sa-seg .seg-btn")[1].click()`);
          await page.until(`${many} && document.querySelectorAll("#sa-tab #sa-rows .sa-row").length === 20 && document.getElementById("sa-done-more")`, "Done: 20 and More");
          expect(await page.eval(`[document.getElementById("sa-done-more").textContent, document.querySelector("#sa-tab #sa-rows .sa-row-link").getAttribute("href"), document.documentElement.scrollWidth <= innerWidth]`))
            .toEqual([await t("sa.doneMore", { count: 20 }), "#880044", true]);
          await page.eval(`document.querySelector("#aside .ph-close").click()`);
          await page.until(`document.getElementById("aside").hidden`, "the panel closed");
        }
      } finally {
        await page.eval(`__piayn.saChildren = []`);
        await viewport(page, null);
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
