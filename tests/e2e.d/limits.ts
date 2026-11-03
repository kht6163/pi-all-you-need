// Stage 3.9u (D179): waiting out a provider limit. The stub answers "STUB_LIMIT:<json>" with a 429 and a retry-after
// until json.until (src/models.ts): the session shows the waiting line under its working row (what it waits for, when
// it tries again, Retry now: once every 30 s), its list row is "limited", the long wait (10 min or more) is told once in
// a notice; Stop ends the wait (Stage 4.7l: the line's own Stop beside Retry now); at a phone's width the line wraps inside the screen. Settings > Providers has the
// "Wait for a limit" card, with "Limits seen lately" under it (Stage 3.9u2). A stopped wait leaves its gate closed on the stub model: the last step turns waiting off and
// on again (setHours(0) drops every gate), so the next modules reach the stub at once; the setting ends at 6 h.
import { expect } from "bun:test";
import { freshSession, postFromPage, submit, tr, type E2EStep } from "../helpers/e2e.ts";

const LINE = `document.querySelector("#col .live-limit")`;
const ROW = (sid: string) => `document.querySelector('#sessions .s-row[data-id="${sid}"]')`;

export default [
  {
    name: "limits (Stage 3.9u): the waiting line, Retry now, the limited row and the notice; the line's Stop ends the wait",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await submit(page, `STUB_LIMIT:${JSON.stringify({ until: Date.now() + 15 * 60_000 })}`);
      await page.until(`${LINE} && ${LINE}.querySelector(".live-limit-what").textContent`, "the waiting line shows", 15_000);
      expect(await page.eval<string>(`${LINE}.querySelector(".live-limit-what").textContent`)).toBe(await tr(page, "limits.waitRate", { name: "piayn-stub" }));
      expect(await page.eval<boolean>(`${LINE}.parentNode.dataset.key === "working"`)).toBe(true);
      expect(await page.eval<string>(`${LINE}.querySelector(".live-limit-next").textContent`)).toContain(await page.eval<string>(`PiaynI18n.t("limits.next", { time: "@", left: "@" }).split("@")[0]`));
      // (Stage 4.8b: 4.7v's cascade began with this wait timing out under load; on a timeout it says what the row knew)
      await page.until(`${ROW(sid)} && ${ROW(sid)}.dataset.state === "limited"`, "the list row is limited").catch(async (e) => {
        const knew = await page.eval<string>(`JSON.stringify((() => { const r = knownSessions().find((x) => x.id === "${sid}"); return { state: ${ROW(sid)} && ${ROW(sid)}.dataset.state, busy: r && r.busy, limited: r && r.limited, line: !!${LINE}, isBusy: busy }; })())`).catch((x) => `unknown: ${x}`);
        throw new Error(`${e.message}; the row knew ${knew}`);
      });
      expect(await page.eval<string>(`${ROW(sid)}.querySelector(".s-state").getAttribute("aria-label")`)).toBe(await tr(page, "limits.row"));
      await page.until(`!document.getElementById("notice").hidden && document.getElementById("notice").textContent.includes("piayn-stub")`, "the long wait is told", 10_000);
      // Retry now: pressed, it goes (the stub refuses again) and cannot be pressed again for 30 s
      expect(await page.eval<boolean>(`${LINE}.querySelector(".live-retry").disabled`)).toBe(false);
      await page.eval(`${LINE}.querySelector(".live-retry").click()`);
      await page.until(`${LINE} && ${LINE}.querySelector(".live-retry").disabled && /\\d/.test(${LINE}.querySelector(".live-retry").title)`, "Retry now waits 30 s");
      // a phone's width: the line wraps inside the screen
      await page.send("Emulation.setDeviceMetricsOverride", { width: 360, height: 740, deviceScaleFactor: 1, mobile: true });
      try {
        await page.until(`innerWidth === 360`, "phone width");
        expect(await page.eval<boolean>(`${LINE}.querySelector(".live-retry").getBoundingClientRect().right <= innerWidth && ${LINE}.querySelector(".live-stop").getBoundingClientRect().right <= innerWidth && ${LINE}.getBoundingClientRect().right <= innerWidth`)).toBe(true);
      } finally { await page.send("Emulation.clearDeviceMetricsOverride", {}); }
      // (Stage 4.7l) Stop beside Retry now: the composer's Stop, the run and the wait end
      expect(await page.eval<string>(`${LINE}.querySelector(".live-stop").textContent`)).toBe(await tr(page, "limits.stop"));
      await page.eval(`${LINE}.querySelector(".live-stop").click()`);
      await page.until(`!busy && !${LINE}`, "Stop ended the wait", 15_000);
      await page.until(`${ROW(sid)}.dataset.state !== "limited"`, "the row is no longer limited");
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "limits (Stage 3.9u): Settings > Providers' Wait for a limit card saves a choice",
    async run(ctx) {
      const { page } = ctx;
      await page.eval(`openSettings("providers")`);
      const SEG = `document.querySelector("#lim-card .ui-seg")`;
      await page.until(`${SEG} && ${SEG}.querySelectorAll(".seg-btn").length === 5 && !${SEG}.querySelector(".seg-btn").disabled`, "the card with five choices");
      expect(await page.eval<string>(`document.getElementById("lim-h").textContent`)).toBe(await tr(page, "limits.title"));
      expect(await page.eval<string>(`${SEG}.querySelector('[aria-checked="true"]').dataset.value`)).toBe("6");
      // (Stage 3.9u2) "Limits seen lately": the 429s the first step met, newest first, with what the gate decided
      await page.until(`document.querySelector("#lim-card .lim-seen-row:not(.lim-seen-none)")`, "the limits seen lately");
      expect(await page.eval<string>(`document.getElementById("lim-seen-h").textContent`)).toBe(await tr(page, "limits.seenTitle"));
      const row = await page.eval<string>(`document.querySelector("#lim-card .lim-seen-row").textContent`);
      expect(row).toContain("piayn-stub/stub · HTTP 429 · ");
      expect(row).toContain(await page.eval<string>(`PiaynI18n.t("limits.seenWait", { time: "@" }).split("@")[0]`));
      expect(await page.eval<boolean>(`[...document.querySelectorAll("#lim-card .lim-seen-row")].every((r) => r.getBoundingClientRect().right <= document.getElementById("lim-card").getBoundingClientRect().right + 1)`)).toBe(true);
      await page.eval(`${SEG}.querySelector('[data-value="1"]').click()`);
      await page.until(`fetch("/api/limits").then((r) => r.json()).then((j) => j.hours === 1)`, "saved: 1 h");
      await page.until(`document.querySelector("#lim-card .lim-msg").textContent === PiaynI18n.t("limits.saved")`, "saved said");
      // off and on again: every gate goes (the stopped wait's), the setting back at 6 h
      expect(await postFromPage(page, "/api/limits", { hours: 0 })).toBe(200);
      expect(await postFromPage(page, "/api/limits", { hours: 6 })).toBe(200);
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
