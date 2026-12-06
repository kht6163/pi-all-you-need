// Stage 3.6h (D129) and the one model chip (Stage 9.9c, D466; second step — was 3.6i's thinking chip, D130): "/thinking " in the composer lists the thinking levels the chip's model takes (the head names the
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
    name: "one model chip (Stage 9.9c, D466, F14; was the thinking chip of Stage 3.6i): \"Model level ⌄\" with the level's id, no thinking chip; a click opens the model menu, its levels the row under the current model",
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
        const chip = await page.eval<any>(`(() => { const c = document.getElementById("model-chip"); return { text: document.getElementById("model-chip-text").textContent, word: document.getElementById("model-chip-think").textContent, wordShown: !document.getElementById("model-chip-think").hidden, think: !!document.getElementById("think-chip"), border: getComputedStyle(c).borderTopWidth }; })()`);
        expect(chip).toEqual({ text: "Alpha Deep", word: "medium", wordShown: true, think: false, border: "0px" });
        // a real click opens the model menu: the current model's row of levels, medium pressed
        const [x, y] = await page.eval<number[]>(`(() => { const r = document.getElementById("model-chip").getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
        for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
        // (opening asks the server for the rows and the session's model again: the row is the server's then, ids and one pressed)
        await page.until(`!document.getElementById("model-menu").hidden && document.querySelectorAll("#model-menu .mm-level").length > 1`, "the menu with the levels' row");
        const lv = await page.eval<string[][]>(`[...document.querySelectorAll("#model-menu .mm-level")].map((b) => [b.dataset.level, b.textContent, b.getAttribute("aria-pressed")])`);
        expect([lv.every(([id, text]) => id === text), lv.filter((x) => x[2] === "true").length]).toEqual([true, 1]);
        await page.key("Escape", "Escape", 27);
        await page.until(`document.getElementById("model-menu").hidden && document.activeElement === document.getElementById("model-chip")`, "Esc closed it, the focus back on the chip");
        // a model without levels: no word
        await use(`{ provider: "zeta", modelId: "flat" }`, "");
        expect(await page.eval<boolean>(`document.getElementById("model-chip-think").hidden`)).toBe(true);
      } finally {
        await page.eval(`(() => { __piayn.closeModelMenu && __piayn.closeModelMenu(false); __piayn.modelsAt = 0; __piayn.refreshSessionModel(); })()`);
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
