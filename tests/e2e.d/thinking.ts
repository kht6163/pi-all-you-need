// The one model chip (Stage 9.9c, D466; was 3.6i's thinking chip, D130): "Model level ⌄" with the level's id, no thinking
// chip; a real click opens the model menu, Esc gives the focus back. The step sets the model catalogue and the session's
// model in the page (the e2e server's stub has no reasoning models); the catalogue is reloaded after. (Stage 11.7w) The
// "/thinking " list (3.6h, D129: the levels under the model's head, the current one marked, filtered; a model without
// levels names the ones with; Tab fills, Esc closes) is tests/web-page-me.test.ts "thinkingArgs: …" (the rows from the
// page's model state) and tests/web-commands.test.tsx "\"/thinking <level>\": …" (the popup drawn from them).
import { expect } from "bun:test";
import { freshSession, type E2EStep } from "../helpers/e2e.ts";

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
] satisfies E2EStep[];
