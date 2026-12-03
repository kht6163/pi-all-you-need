// Stage 3.6h (D129) and 3.6i (D130, second step: the thinking chip beside the model chip): "/thinking " in the composer lists the thinking levels the chip's model takes (the head names the
// model, each level its id, label and what it does, the current one marked "now"), filtered as a level is typed; Tab
// fills "/thinking <level>"; Esc closes it until the text changes. A model without levels: a note and the models that
// have them ("/model provider/id"). The step sets the model catalogue and the session's model in the page (the e2e
// server's stub has no reasoning models) and sends nothing; the composer is emptied and the catalogue reloaded after.
import { expect } from "bun:test";
import { freshSession, setValue, type E2EStep } from "../helpers/e2e.ts";

const ROWS = [
  { provider: "alpha", providerName: "Alpha", id: "deep", name: "Alpha Deep", reasoning: true, thinkingLevels: ["off", "low", "medium", "high"] },
  { provider: "zeta", providerName: "Zeta", id: "flat", name: "Zeta Flat", reasoning: false, thinkingLevels: ["off"] },
];
/** The popup as [head texts, option rows as "name|label|now?"], or null while hidden. */
const READ = `(() => {
  const box = document.getElementById("cmd");
  if (box.hidden) return null;
  return { heads: [...box.querySelectorAll(".cmd-head")].map((n) => n.textContent), note: box.querySelector(".cmd-note") ? box.querySelector(".cmd-note").textContent : "",
    rows: [...box.querySelectorAll(".cmd-opt")].map((o) => [o.querySelector(".cmd-name").textContent, o.querySelector(".cmd-level") ? o.querySelector(".cmd-level").textContent : "", o.querySelector(".cmd-now") ? "now" : "", o.getAttribute("aria-selected")].join("|")) };
})()`;

export default [
  {
    name: "thinking (Stage 3.6h): \"/thinking \" lists the model's levels with the current one, filters, Tab fills, Esc closes; a model without levels names the ones with",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.until(`__piayn.current && __piayn.sessionInfo && __piayn.sessionInfo.sid === __piayn.current`, "the session's model state");
      const use = (ref: string, level: string) => page.eval(`(() => {
        __piayn.modelRows = ${JSON.stringify(ROWS)}; __piayn.modelsAt = Date.now();
        __piayn.sessionInfo = { ...__piayn.sessionInfo, model: ${ref}, thinkingLevel: ${JSON.stringify(level)}, modelSet: true, pinned: false };
      })()`);
      const type = async (s: string) => { await page.eval(setValue("#text", "", { focus: true })); await page.send("Input.insertText", { text: s }); };
      try {
        await use(`{ provider: "alpha", modelId: "deep" }`, "high");
        await type("/thinking ");
        await page.until(`!document.getElementById("cmd").hidden && document.querySelectorAll("#cmd .cmd-opt").length === 4`, "the four levels");
        let r = await page.eval<any>(READ);
        expect(r.heads[0]).toContain("Alpha Deep");
        expect(r.rows.map((x: string) => x.split("|")[0])).toEqual(["off", "low", "medium", "high"]);
        expect(r.rows[3].split("|").slice(2)).toEqual(["now", "true"]); // the current level, picked first
        // typing filters (by id or label); Tab fills the box without sending
        await page.send("Input.insertText", { text: "me" });
        await page.until(`document.querySelectorAll("#cmd .cmd-opt").length === 1`, "one level left");
        await page.key("Tab", "Tab", 9);
        await page.until(`document.getElementById("text").value === "/thinking medium"`, "Tab filled the level");
        // Esc closes it, and it stays closed while the text is the same
        await type("/thinking ");
        await page.until(`!document.getElementById("cmd").hidden`, "open again");
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("cmd").hidden`, "Esc closed it");
        await page.eval(`__piayn.updateCommands()`);
        expect(await page.eval<boolean>(`document.getElementById("cmd").hidden`)).toBe(true);
        // a model without levels: why, and the models that have them
        await use(`{ provider: "zeta", modelId: "flat" }`, "");
        await type("/t"); // (a changed text: the popup Esc closed may show again)
        await type("/thinking ");
        await page.until(`!document.getElementById("cmd").hidden && document.querySelector("#cmd .cmd-note")`, "the note");
        r = await page.eval<any>(READ);
        expect(r.note).toContain("Zeta Flat");
        expect(r.rows).toEqual(["/model|Alpha Deep||true"]);
        await page.key("Tab", "Tab", 9);
        await page.until(`document.getElementById("text").value === "/model alpha/deep"`, "Tab filled /model");
      } finally {
        await page.eval(`(() => { ${setValue("#text", "")}; __piayn.closeCommands(); __piayn.modelsAt = 0; __piayn.refreshSessionModel(); })()`);
      }
      expect(page.errors).toEqual([]);
    },
  },
  {
    name: "thinking chip (Stage 3.6i): beside the model chip for a model with levels (word + bars), a click lists the levels with the current one checked, arrows move, Esc closes; hidden for a model without levels, disabled when pinned",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.until(`__piayn.current && __piayn.sessionInfo && __piayn.sessionInfo.sid === __piayn.current`, "the session's model state");
      const use = (ref: string, level: string, pinned = false) => page.eval(`(() => {
        __piayn.modelRows = ${JSON.stringify(ROWS)}; __piayn.modelsAt = Date.now();
        __piayn.sessionInfo = { ...__piayn.sessionInfo, model: ${ref}, thinkingLevel: ${JSON.stringify(level)}, modelSet: true, pinned: ${pinned} };
        __piayn.renderChip();
      })()`);
      try {
        await use(`{ provider: "alpha", modelId: "deep" }`, "medium");
        const chip = await page.eval<any>(`(() => { const c = document.getElementById("think-chip"); return { hidden: c.hidden, text: document.getElementById("think-chip-text").textContent, on: c.querySelectorAll(".tc-bar[data-on]").length, bars: c.querySelectorAll(".tc-bar").length, label: c.getAttribute("aria-label"), think: document.getElementById("model-chip-think").hidden }; })()`);
        expect(chip.hidden).toBe(false);
        expect([chip.on, chip.bars, chip.think]).toEqual([2, 3, true]);
        expect(chip.label).toContain(chip.text);
        // a real click opens the menu: the four levels, the current one checked and focused
        const [x, y] = await page.eval<number[]>(`(() => { const r = document.getElementById("think-chip").getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
        for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
        await page.until(`!document.getElementById("think-menu").hidden && document.activeElement && document.activeElement.dataset.level === "medium"`, "the menu, medium focused");
        expect(await page.eval<string[]>(`[...document.querySelectorAll("#think-menu button")].map((b) => b.dataset.level + ":" + b.getAttribute("aria-checked"))`)).toEqual(["off:false", "low:false", "medium:true", "high:false"]);
        expect(await page.eval<string>(`document.getElementById("think-chip").getAttribute("aria-expanded")`)).toBe("true");
        // (Stage 5.3a) its head: the title over the model, under class names of its own (not the team card's .tm-head)
        expect(await page.eval<string[]>(`(() => { const h = document.querySelector("#think-menu .tcm-head"); return [getComputedStyle(h).flexDirection, h.firstChild.className, h.lastChild.className]; })()`)).toEqual(["column", "tcm-title", "tcm-sub"]);
        await page.key("ArrowDown", "ArrowDown", 40);
        expect(await page.eval<string>(`document.activeElement.dataset.level`)).toBe("high");
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("think-menu").hidden && document.activeElement === document.getElementById("think-chip")`, "Esc closed it, the focus back on the chip");
        // a model without levels: no chip; a pinned model: the chip disabled
        await use(`{ provider: "zeta", modelId: "flat" }`, "");
        expect(await page.eval<boolean>(`document.getElementById("think-chip").hidden`)).toBe(true);
        await use(`{ provider: "alpha", modelId: "deep" }`, "high", true);
        expect(await page.eval<any>(`[document.getElementById("think-chip").hidden, document.getElementById("think-chip").disabled]`)).toEqual([false, true]);
      } finally {
        await page.eval(`(() => { __piayn.tcClose(false); __piayn.modelsAt = 0; __piayn.refreshSessionModel(); })()`);
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
