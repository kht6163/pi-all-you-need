// Stage 3.6h (D129): "/thinking " in the composer lists the thinking levels the chip's model takes (the head names the
// model, each level its id, label and what it does, the current one marked "now"), filtered as a level is typed; Tab
// fills "/thinking <level>"; Esc closes it until the text changes. A model without levels: a note and the models that
// have them ("/model provider/id"). The step sets the model catalogue and the session's model in the page (the e2e
// server's stub has no reasoning models) and sends nothing; the composer is emptied and the catalogue reloaded after.
import { expect } from "bun:test";
import { freshSession, type E2EStep } from "../helpers/e2e.ts";

const ROWS = [
  { provider: "alpha", providerName: "Alpha", id: "deep", name: "Alpha Deep", reasoning: true, thinkingLevels: ["off", "low", "medium", "high"] },
  { provider: "zeta", providerName: "Zeta", id: "flat", name: "Zeta Flat", reasoning: false, thinkingLevels: ["off"] },
];
/** The popup as [head texts, option rows as "name|label|now?"], or null while hidden. */
const READ = `(() => {
  const box = document.getElementById("cmd");
  if (box.hidden) return null;
  return { heads: [...box.querySelectorAll(".cmd-head")].map((n) => n.textContent), note: box.querySelector(".cmd-note") ? box.querySelector(".cmd-note").textContent : "",
    rows: [...box.querySelectorAll(".cmd-opt")].map((o) => [o.querySelector(".cmd-name").textContent, o.querySelector(".cmd-level").textContent, o.querySelector(".cmd-now") ? "now" : "", o.getAttribute("aria-selected")].join("|")) };
})()`;

export default [
  {
    name: "thinking (Stage 3.6h): \"/thinking \" lists the model's levels with the current one, filters, Tab fills, Esc closes; a model without levels names the ones with",
    timeout: 30_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      await page.until(`current && sessionInfo && sessionInfo.sid === current`, "the session's model state");
      const use = (ref: string, level: string) => page.eval(`(() => {
        modelRows = ${JSON.stringify(ROWS)}; modelsAt = Date.now();
        sessionInfo = { ...sessionInfo, model: ${ref}, thinkingLevel: ${JSON.stringify(level)}, modelSet: true, pinned: false };
      })()`);
      const type = async (s: string) => { await page.eval(`(() => { const t = document.getElementById("text"); t.value = ""; t.focus(); })()`); await page.send("Input.insertText", { text: s }); };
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
        await page.eval(`updateCommands()`);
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
        await page.eval(`(() => { const t = document.getElementById("text"); t.value = ""; closeCommands(); modelsAt = 0; refreshSessionModel(); })()`);
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
