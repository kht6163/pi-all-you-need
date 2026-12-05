// Stage 5.2k (D276, D277): a workflow in the chat. The guide call's tool card says "Read the workflow guide" (folded);
// a run of a (at work), b (after a) and c (fails) shows one card: the head's counts, b "waiting for a", c failed with
// Retry; Retry makes c's second attempt (x2); Cancel run asks first (Esc keeps it), then stops a and the run is
// cancelled; a language switch redraws the card's words.
import { expect } from "bun:test";
import { freshSession, layers, submit, tr, type E2EStep } from "../helpers/e2e.ts";

const CARD = `document.querySelector("#log .wf-card")`;
const ROW = (id: string) => `${CARD}.querySelector('.wf-node[data-node="${id}"]')`;
const tool = (args: unknown) => `STUB_TOOL:subagent ${JSON.stringify({ action: "workflow", workflow: args })}`;

export default [
  {
    name: "workflow (Stage 5.2k): the guide card; a run's card with its rows, Retry, Cancel run (asked first), the language",
    timeout: 60_000,
    async run(ctx) {
      const { page } = ctx;
      await freshSession(ctx);
      // the guide: its card names it and stays folded
      await submit(page, tool({ op: "guide" }));
      await page.until(`!__piayn.busy && !__piayn.sending && document.querySelector('#log .tool[data-wf-guide="1"]')`, "the guide's card");
      const guide = `document.querySelector('#log .tool[data-wf-guide="1"]')`;
      expect(await page.eval<[string, boolean]>(`[${guide}.querySelector("summary .target").textContent, ${guide}.open]`)).toEqual([await tr(page, "wf.guideCard"), false]);
      // the run
      await submit(page, tool({ op: "start", name: "e2e run", nodes: [
        { id: "a", brief: `STUB_CALLS:${JSON.stringify([["bash", { command: "sleep 30" }]])}`, writes: ["scratch/**"] },
        { id: "b", brief: "after a", dependsOn: ["a"], toolset: "read-only" },
        { id: "c", brief: "STUB_FAIL:the check broke", toolset: "read-only" },
      ] }));
      await page.until(`!__piayn.busy && !__piayn.sending && ${CARD} && ${ROW("a")}?.dataset.state === "running" && ${ROW("c")}?.dataset.state === "failed"`, "the card: a at work, c failed");
      expect(await page.eval<string>(`${CARD}.querySelector(".wf-title").textContent`)).toBe(await tr(page, "wf.card", { name: "e2e run" }));
      const head = `${await tr(page, "wf.wave", { current: 1, total: 2 })} · ${await tr(page, "wf.done", { done: 0, total: 3 })}, ${await tr(page, "wf.running", { count: 1 })}, ${await tr(page, "wf.failed", { count: 1 })}`;
      expect(await page.eval<string>(`${CARD}.querySelector(".wf-sum").textContent`)).toBe(head);
      expect(await page.eval<string>(`${ROW("b")}.querySelector(".wf-line").textContent`)).toBe(await tr(page, "wf.needs", { ids: "a" }));
      expect(await page.eval<string>(`${ROW("c")}.querySelector(".wf-line-why").textContent`)).toBe("the check broke");
      // the rows' order: at work, waiting, failed; the symbol's meaning for screen readers
      expect(await page.eval<string[]>(`[...${CARD}.querySelectorAll(".wf-node")].map((n) => n.dataset.node)`)).toEqual(["a", "b", "c"]);
      expect(await page.eval<string>(`${ROW("c")}.querySelector(".wf-sr").textContent`)).toBe(await tr(page, "wf.state.failed"));
      // Retry c: its second attempt (it fails again)
      await page.eval(`${ROW("c")}.querySelector(".wf-retry").click()`);
      // (Stage 9.1b) and Retry's POST answered: the card's buttons wait while a request of the run goes (WorkflowCard
      // `asking`), and the stream's state for c's second attempt can come before that answer (under load it did): a click
      // on the still disabled Cancel run did nothing ("the confirmation" timed out, load 4.7)
      await page.until(`${ROW("c")}?.dataset.state === "failed" && ${ROW("c")}.querySelector(".wf-attempt")?.textContent === "x2" && ${CARD}.querySelector(".wf-cancel") && !${CARD}.querySelector(".wf-cancel").disabled`, "c's second attempt, Retry answered");
      // Cancel run: asked first; Esc keeps the run
      await page.eval(`${CARD}.querySelector(".wf-cancel").click()`);
      await page.until(`!document.getElementById("confirm").hidden`, "the confirmation");
      expect(await page.eval<string>(`document.getElementById("cf-title").textContent`)).toBe(await tr(page, "wf.cancelTitle", { name: "e2e run" }));
      await page.key("Escape", "Escape", 27);
      await page.until(`document.getElementById("confirm").hidden && ${layers(0)}`, "kept");
      expect(await page.eval<string>(`${CARD}.dataset.status`)).toBe("running");
      await page.eval(`${CARD}.querySelector(".wf-cancel").click()`);
      await page.until(`!document.getElementById("confirm").hidden`, "the confirmation again");
      await page.eval(`document.getElementById("cf-ok").click()`);
      await page.until(`${CARD}.dataset.status === "cancelled"`, "cancelled", 20_000);
      // over: the card keeps the failed rows; Show all brings the rest (a stopped)
      expect(await page.eval<string[]>(`[...${CARD}.querySelectorAll(".wf-node")].map((n) => n.dataset.node)`)).toEqual(["c"]);
      await page.eval(`${CARD}.querySelector(".wf-more").click()`);
      await page.until(`${ROW("a")}?.dataset.state === "cancelled"`, "a cancelled, shown");
      // the language: the card's words follow
      const was = await page.eval<string>(`PiaynI18n.locale()`);
      try {
        await page.eval(`PiaynI18n.setLocale("en")`);
        await page.until(`document.documentElement.lang === "en"`, "English");
        await page.until(`${CARD}.querySelector(".wf-badge").textContent === "Cancelled"`, "the badge in English");
        expect(await page.eval<string>(`${CARD}.querySelector(".wf-title").textContent`)).toBe("Workflow e2e run");
      } finally {
        await page.eval(`PiaynI18n.setLocale(${JSON.stringify(was)})`);
      }
      expect(page.errors).toEqual([]);
    },
  },
] satisfies E2EStep[];
