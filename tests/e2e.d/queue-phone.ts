// Stage 5.8n (D317): a phone with its keyboard up (360 x 320, the layout cut to what the keyboard leaves), the agent at
// work, two messages queued and a draft of eight lines. The queue bar is one line in every language (a label never
// wraps: at 360 px "Steer" broke as "Stee / r" and "끼어들기" as "끼어들 / 기", and the bar took three lines' height),
// the text field shows two lines (the rest scrolls inside it), and the log keeps its room (it had none at 360 x 320,
// 40 px at 360 x 380); the document never scrolls. A tall phone (390 x 844) and a desktop keep the 200 px field. The
// held answer is stopped, the emulation and the language put back in any case. Stage 5.8w (D318): at 480 px tall or less
// the top bar is one row and the composer's chip line waits too, so the log has 120 px or more at 360 x 320 (76 before);
// at 390 x 844 both are as before.
import { expect } from "bun:test";
import { freshSession, postFromPage, submit, type E2EStep } from "../helpers/e2e.ts";
import type { Page } from "../helpers/browser.ts";

const UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36";
// a held stub answer whose flag never comes: it works until the step stops it
const HOLD = `STUB_HOLD:/nonexistent/piayn-e2e-queue-phone-${process.pid}`;
const DRAFT = Array.from({ length: 8 }, (_, i) => `line ${i + 1}`).join("\n");

async function size(page: Page, width: number, height: number, mobile: boolean): Promise<void> {
  await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await page.until(`innerWidth === ${width} && innerHeight === ${height}`, `${width} x ${height}`);
  await page.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 30))))`);
}
async function language(page: Page, loc: string): Promise<void> {
  await page.eval(`(async () => { PiaynI18n.setLocale(${JSON.stringify(loc)}, { persist: false }); await PiaynI18n.ready(); })()`);
  await page.until(`PiaynI18n.locale() === ${JSON.stringify(loc)} && document.getElementById("queue-count").textContent === PiaynI18n.t("queue.count", { count: 2 })`, `the bar in ${loc}`);
  await page.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
}

/** The bar's shown parts (text, wrapped, the vertical middle), the field's height, the log's, the document's overflow. */
const MEASURE = `(() => {
  const lines = (n) => { const r = document.createRange(); r.selectNodeContents(n); return new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top))).size; };
  const parts = [...document.querySelectorAll("#queue-row .seg-btn, #queue-count, #withdraw-all")].filter((n) => !n.hidden && n.textContent);
  const mid = parts.map((n) => { const b = n.getBoundingClientRect(); return b.top + b.height / 2; });
  const text = document.getElementById("text");
  return { parts: parts.map((n) => n.textContent), wrapped: parts.filter((n) => lines(n) > 1).map((n) => n.textContent),
    spread: Math.round(Math.max(...mid) - Math.min(...mid)), field: Math.round(text.getBoundingClientRect().height), scrolls: text.scrollHeight > text.clientHeight,
    log: Math.round(document.getElementById("log").getBoundingClientRect().height), over: document.scrollingElement.scrollHeight - innerHeight,
    bar: Math.round(document.querySelector(".topbar").getBoundingClientRect().height), meter: document.getElementById("meter").getClientRects().length > 0, chip: document.getElementById("model-chip").getClientRects().length > 0 };
})()`;

export default [
  {
    name: "queue-phone (Stage 5.8n): keyboard up, the agent at work, two queued: the bar is one line in every language, the field two lines, the log keeps its room; tall screens as before",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      await submit(page, HOLD);
      await page.until(`busy && !sending`, "at work");
      for (const t of ["q1", "q2"]) expect(await postFromPage(page, `/api/sessions/${sid}/messages`, { text: t, whenBusy: "followUp", requestId: `e2e-${sid}-${t}` })).toBe(202);
      await page.until(`document.querySelectorAll("#col .msg-user.queued").length === 2 && !document.getElementById("queue-row").hidden`, "two queued, the bar");
      await page.eval(`(() => { const x = document.getElementById("text"); x.focus(); x.value = ${JSON.stringify(DRAFT)}; x.dispatchEvent(new Event("input")); })()`);
      try {
        await page.send("Emulation.setUserAgentOverride", { userAgent: UA });
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        await size(page, 360, 320, true);
        for (const loc of ["ko", "en", "ja", "zh-CN"]) {
          await language(page, loc);
          const m = await page.eval<any>(MEASURE);
          // every part shown (Steer, Queue, Interrupt, the count, Cancel all), none wrapped, on one line
          expect([loc, m.parts.length, m.wrapped, m.spread <= 4]).toEqual([loc, 5, [], true]);
          // two lines of the draft (24 px each and the field's padding), the rest inside it; the log keeps room
          expect([loc, m.field <= 64, m.scrolls, m.log >= 120, m.over]).toEqual([loc, true, true, true, 0]);
          // (Stage 5.8w) the top bar one row (its meter row waits), the composer's chip line too
          expect([loc, m.bar <= 56, m.meter, m.chip]).toEqual([loc, true, false, false]);
        }
        await language(page, "ko");
        await size(page, 360, 380, true);
        expect((await page.eval<any>(MEASURE)).log).toBeGreaterThanOrEqual(120);
        // a tall phone and a desktop: the field as before (the draft's eight lines up to 200 px), the bar one line
        await size(page, 390, 844, true);
        const tall = await page.eval<any>(MEASURE);
        expect([tall.field >= 190, tall.wrapped, tall.spread <= 4, tall.over, tall.bar > 56, tall.meter, tall.chip]).toEqual([true, [], true, 0, true, true, true]);
      } finally {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await page.send("Emulation.setUserAgentOverride", { userAgent: "" });
        await page.send("Emulation.clearDeviceMetricsOverride", {});
        await page.eval(`(async () => { PiaynI18n.setLocale("ko", { persist: false }); await PiaynI18n.ready(); })()`).catch(() => {});
      }
      await page.until(`innerWidth > 899`, "the desktop size");
      await page.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
      const desk = await page.eval<any>(MEASURE);
      expect([desk.field >= 190, desk.wrapped, desk.spread <= 4]).toEqual([true, [], true]);
      expect(await postFromPage(page, `/api/sessions/${sid}/abort`, {})).toBe(200);
      await page.until(`!busy`, "stopped");
      await page.eval(`(() => { const x = document.getElementById("text"); x.value = ""; x.dispatchEvent(new Event("input")); x.blur(); })()`);
    },
  },
] satisfies E2EStep[];
