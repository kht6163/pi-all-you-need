// The one model chip (Stage 9.9c, D466; was 3.6i's thinking chip, D130): "Model level ⌄" with the level's id, no thinking
// chip; a real click opens the model menu, Esc gives the focus back. The step sets the model catalogue and the session's
// model in the page (the e2e server's stub has no reasoning models); the catalogue is reloaded after. (Stage 11.7w) The
// "/thinking " list (3.6h, D129: the levels under the model's head, the current one marked, filtered; a model without
// levels names the ones with; Tab fills, Esc closes) is tests/web-page-me.test.ts "thinkingArgs: …" (the rows from the
// page's model state) and tests/web-commands.test.tsx "\"/thinking <level>\": …" (the popup drawn from them).
// Stage 12.9k: on a phone (360, 390, 412 px, touch) the row's five tools (+, the chip, Plan, the gauge, Send or Stop) stay
// inside it, 44 px tall, no words under 13 px, and "Claude Opus 5.5 xhigh" shows whole from 390 px (the chip had a 44vw cap);
// at 1280 px the row as before. (Stage 12.9n) measured beside a two-digit gauge (a big stub message: "21%"), 8 px to spare.
import { expect } from "bun:test";
import { freshSession, postFromPage, submit, viewport, type E2EStep } from "../helpers/e2e.ts";

// a held stub answer whose flag never comes: the agent at work (Stop shown) until the step stops it
const HOLD = `STUB_HOLD:/nonexistent/piayn-e2e-thinking-${process.pid}`;
/** The composer's tool row: each shown item's box, the chip's name cut or not, its font, the page's overflow. */
const ROW = `(() => {
  const row = document.querySelector("#form .composer-row"), rb = row.getBoundingClientRect();
  const items = [...row.querySelectorAll("#attach, #model-chip, #plan-chip, #composer-meter, #composer-send button")].filter((n) => n.getClientRects().length);
  const name = document.getElementById("model-chip-text");
  return { items: items.map((n) => { const b = n.getBoundingClientRect(); return [n.id || n.className, Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; }),
    out: items.filter((n) => { const b = n.getBoundingClientRect(); return b.left < rb.left - 0.5 || b.right > rb.right + 0.5; }).map((n) => n.id),
    name: name.clientWidth, cut: name.scrollWidth > name.clientWidth, short: name.scrollWidth - name.clientWidth,
    // (Stage 12.9n) the name's room: the row's free space (after the empty push, before the gauge), or minus what it is short
    spare: name.scrollWidth > name.clientWidth ? name.clientWidth - name.scrollWidth
      : document.getElementById("composer-meter").getBoundingClientRect().left - row.querySelector(".row-push").getBoundingClientRect().right - parseFloat(getComputedStyle(row).columnGap),
    pct: document.querySelector("#composer-meter .meter-pct").textContent,
    fonts: [...new Set([name, document.getElementById("model-chip-think"), document.getElementById("plan-chip")].filter(Boolean).map((n) => parseFloat(getComputedStyle(n).fontSize)))],
    over: document.scrollingElement.scrollWidth - innerWidth };
})()`;

const ROWS = [
  { provider: "alpha", providerName: "Alpha", id: "deep", name: "Alpha Deep", reasoning: true, thinkingLevels: ["off", "low", "medium", "high"] },
  { provider: "zeta", providerName: "Zeta", id: "flat", name: "Zeta Flat", reasoning: false, thinkingLevels: ["off"] },
];
export default [
  {
    name: "one model chip (Stage 9.9c, D466, F14; was the thinking chip of Stage 3.6i): \"Model level ⌄\" with the level's id, no thinking chip; a click opens the model menu, its levels the row under the current model",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.until(`__piayn.current && __piayn.sessionInfo && __piayn.sessionInfo.sid === __piayn.current`, "the session's model state");
      // (a model answer of the step before can still land: the chip is set again until it shows ours)
      const set = (ref: string, level: string) => `(__piayn.modelRows = ${JSON.stringify(ROWS)}, __piayn.modelsAt = Date.now(),
        __piayn.sessionInfo = { ...__piayn.sessionInfo, model: ${ref}, thinkingLevel: ${JSON.stringify(level)}, modelSet: true, pinned: false }, __piayn.renderChip())`;
      const shows = (ref: string, level: string, text: string, word: string) => page.until(`(${set(ref, level)}, document.getElementById("model-chip-text").textContent === ${JSON.stringify(text)} && document.getElementById("model-chip-think").textContent === ${JSON.stringify(word)} && document.getElementById("model-chip-think").hidden === ${!word})`, `the chip: ${text} ${word}`);
      try {
        await shows(`{ provider: "alpha", modelId: "deep" }`, "medium", "Alpha Deep", "medium");
        expect(await page.eval<any>(`[!!document.getElementById("think-chip"), getComputedStyle(document.getElementById("model-chip")).borderTopWidth, document.querySelectorAll("#model-chip use").length]`)).toEqual([false, "0px", 1]);
        // a real click opens the model menu (its levels: the row under the current model, tests/web-model-chip.test.tsx); Esc back on the chip
        const [x, y] = await page.eval<number[]>(`(() => { const r = document.getElementById("model-chip").getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
        for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
        await page.until(`!document.getElementById("model-menu").hidden && document.getElementById("model-chip").getAttribute("aria-expanded") === "true"`, "the model menu");
        await page.until(`document.getElementById("model-menu").contains(document.activeElement)`, "the focus in the menu");
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("model-menu").hidden && document.activeElement === document.getElementById("model-chip")`, "Esc closed it, the focus back on the chip");
        // a model without levels: no word
        await shows(`{ provider: "zeta", modelId: "flat" }`, "", "Zeta Flat", "");
      } finally {
        await page.eval(`(() => { __piayn.closeModelMenu && __piayn.closeModelMenu(false); __piayn.modelsAt = 0; __piayn.refreshSessionModel(); })()`);
      }
    },
  },
  {
    name: "the model chip fits a phone's row (Stage 12.9k): \"Claude Opus 5.5 xhigh\" uncut at 390 and 412 px, idle and at work; nothing leaves the row; the desktop row as before",
    timeout: 40_000,
    async run(ctx) {
      const { page } = ctx;
      const sid = await freshSession(ctx);
      const rows = [{ provider: "anthropic", providerName: "Anthropic", id: "claude-opus-5-5", name: "Claude Opus 5.5", reasoning: true, thinkingLevels: ["off", "low", "medium", "high", "xhigh"] }];
      const set = `(__piayn.modelRows = ${JSON.stringify(rows)}, __piayn.modelsAt = Date.now(),
        __piayn.sessionInfo = { ...__piayn.sessionInfo, model: { provider: "anthropic", modelId: "claude-opus-5-5" }, thinkingLevel: "xhigh", modelSet: true, pinned: false }, __piayn.renderChip())`;
      const shows = () => page.until(`(${set}, document.getElementById("model-chip-text").textContent === "Claude Opus 5.5" && document.getElementById("model-chip-think").textContent === "xhigh")`, "the chip: Claude Opus 5.5 xhigh");
      try {
        await submit(page, `STUB_BIG:${"lorem ipsum ".repeat(12000)}`);
        await page.until(`!__piayn.busy && document.getElementById("composer-meter")?.hidden === false`, "answered, the row's gauge");
        // the desktop row as before: the chip's cap 300 px (min(300px, 44vw) at 1280 px), 13 px words, 8 px between the tools
        await viewport(page, { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
        await shows();
        const desk = await page.eval<any>(ROW);
        expect([desk.cut, desk.fonts, desk.over, await page.eval(`[getComputedStyle(document.getElementById("model-chip")).maxWidth, getComputedStyle(document.querySelector("#form .composer-row")).columnGap]`)])
          .toEqual([false, [13], 0, ["300px", "8px"]]);
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
        for (const busy of [false, true]) {
          if (busy) { await submit(page, HOLD); await page.until(`__piayn.busy && document.querySelector("#composer-send .stop")`, "at work, Stop"); }
          for (const width of [360, 390, 412]) {
            await viewport(page, { width, height: 844, deviceScaleFactor: 2, mobile: true });
            await shows();
            const m = await page.eval<any>(ROW);
            // nothing leaves the row, the page never scrolls sideways; no text under 13 px, every tool 44 px tall
            expect([width, busy, m.items.map((x: any[]) => x[0]).length, m.out, m.over, Math.min(...m.fonts) >= 13, m.items.every((x: any[]) => x[4] >= 44)]).toEqual([width, busy, 5, [], 0, true, true]);
            // the name uncut at 390 px and wider, with 8 px to spare beside a two-digit gauge (Stage 12.9n: a phone's own font
            // may be wider than headless Chrome's); 360: an ellipsis may show
            expect([width, busy, /^\d\d%$/.test(m.pct)]).toEqual([width, busy, true]);
            if (width >= 390) expect([width, busy, m.cut, m.spare >= 8 ? "8+" : m.spare]).toEqual([width, busy, false, "8+"]);
          }
        }
      } finally {
        await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
        await viewport(page, null);
        if (await page.eval<boolean>(`!!__piayn.busy`)) { await postFromPage(page, `/api/sessions/${sid}/abort`, {}); await page.until(`!__piayn.busy`, "stopped"); }
        await page.eval(`(() => { __piayn.modelsAt = 0; __piayn.refreshSessionModel(); })()`);
      }
    },
  },
] satisfies E2EStep[];
