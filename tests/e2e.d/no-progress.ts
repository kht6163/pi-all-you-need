// Stage 5.6d (D255 and D265 supplement): Settings > Extensions' "No progress" card. It stands at the top of the tab,
// before the switches' list (and outside it); its two rows are listboxes with the times read from the server: the
// subagents' and team members' stalled time (30 minutes) and background tasks' quiet limit (1 hour). A pick saves each at
// once (the server's routes say so), the subagents' and the background switch's cards carry neither any more. Both are
// put back at their defaults at the end.
import { expect } from "bun:test";
import { freshSession, layers, tr, type E2EStep } from "../helpers/e2e.ts";

const pick = (key: string) => `document.querySelector('#np-card [data-ui-key="${key}"]')`;

export default [
  {
    name: "no-progress (Stage 5.6d): the card at the top of Settings > Extensions; its two listboxes save the stalled time and the quiet limit",
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      const post = (path: string, body: unknown) => page.eval<number>(`fetch(${JSON.stringify(path)}, { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.status)`).catch(() => 0);
      const value = (key: string) => page.eval<string>(`${pick(key)}.querySelector(".smc-select-value").textContent`);
      const reset: number[] = [];
      try {
        await page.eval(`__piayn.openSettings("extensions")`);
        await page.until(`!document.getElementById("settings").hidden && ${pick("sb-stall")} && !${pick("sb-stall")}.disabled && ${pick("bg-quiet")} && !${pick("bg-quiet")}.disabled && document.querySelector("#se-list .se-card")`, "the card with both times read, the list drawn");
        // at the top of the tab, before the switches' list and not in it; the switches' cards carry neither time
        expect(await page.eval(`[document.getElementById("np-card").nextElementSibling === document.getElementById("se-list"), !document.querySelector('#se-list [data-ui-key="sb-stall"], #se-list [data-ui-key="bg-quiet"]'), document.getElementById("np-title").textContent]`)).toEqual([true, true, await tr(page, "np.title")]);
        expect([await value("sb-stall"), await value("bg-quiet")]).toEqual([await tr(page, "np.minutes", { count: 30 }), await tr(page, "np.hours", { count: 1 })]);
        // the stalled time: one hour
        await page.eval(`${pick("sb-stall")}.click()`);
        await page.until(`document.querySelector('#np-card .smc-listbox [role="option"][data-value="60"]')`, "the stalled time's listbox open");
        expect(await page.eval(`[...document.querySelectorAll('#np-card .smc-listbox [role="option"]')].map((o) => o.dataset.value)`)).toEqual(["10", "15", "30", "60", "120", "240"]);
        await page.eval(`document.querySelector('#np-card .smc-listbox [role="option"][data-value="60"]').click()`);
        const hour = await tr(page, "np.hours", { count: 1 });
        await page.until(`${pick("sb-stall")}.querySelector(".smc-select-value").textContent === ${JSON.stringify(hour)} && !document.querySelector('#np-card .smc-listbox')`, "saved: one hour");
        expect(await page.eval(`fetch("/api/subagents/settings").then((r) => r.json())`)).toEqual({ stalledMinutes: 60 });
        // the quiet limit: never (the focus stays on its listbox's button)
        await page.eval(`${pick("bg-quiet")}.click()`);
        await page.until(`document.querySelector('#np-card .smc-listbox [role="option"][data-value="0"]')`, "the quiet limit's listbox open");
        expect(await page.eval(`[...document.querySelectorAll('#np-card .smc-listbox [role="option"]')].map((o) => o.dataset.value)`)).toEqual(["0", "15", "30", "60", "120", "240", "480"]);
        await page.eval(`document.querySelector('#np-card .smc-listbox [role="option"][data-value="0"]').click()`);
        const never = await tr(page, "np.never");
        await page.until(`${pick("bg-quiet")}.querySelector(".smc-select-value").textContent === ${JSON.stringify(never)} && !document.querySelector('#np-card .smc-listbox') && document.activeElement === ${pick("bg-quiet")}`, "saved: never, the focus on its button");
        expect(await page.eval(`fetch("/api/background").then((r) => r.json()).then((j) => j.quietMinutes)`)).toBe(0);
        expect(await page.eval<boolean>(`document.getElementById("np-msg").hidden`)).toBe(true);
      } finally {
        reset.push(await post("/api/subagents/settings", { stalledMinutes: 30 }), await post("/api/background", { quietMinutes: 60 }));
        await page.eval(`document.getElementById("st-close").click()`).catch(() => {});
      }
      expect(reset).toEqual([200, 200]);
      await page.until(`document.getElementById("settings").hidden && ${layers(0)}`, "settings closed");
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
